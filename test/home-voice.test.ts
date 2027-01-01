// Talking to the home assistant and hearing its answers: the check of a recording, the way to the model that writes it down, what spoken words
// may never do, and the parts of the page that need no screen. The models are stand-ins, and the recordings are made here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { canHear, earsOf } from '../src/core/hears.ts';
import { heardWords, isSilence, MOST_SOUND, noCommand, RATE, readSound, settingsFrom, START } from '../src/core/home/voice.ts';
import { BuiltinTextBrain } from '../src/core/brains/adapters.ts';
import { Governor } from '../src/core/governor.ts';
import { hearsSpeech } from '../src/core/catalog.ts';
import { canSee } from '../src/core/shown.ts';
import { FakeGpu, makeRig, PretendSupervisor, ROOT, sleep, textCfg, tmpDir, until, type Rig } from './helpers.ts';
// @ts-expect-error a page of the screens, without types
import { loudness, pieces, speakable, Turn, wav } from '../src/ui/home-voice-say.js';

/** A tone of this many seconds, as the page would send it. */
const tone = (seconds = 1, loud = 0.3, rate = RATE) => Buffer.from(wav([Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => Math.sin(i * 440 * 2 * Math.PI / rate) * loud)], rate));
const sound = (b = tone()) => ({ sound: b.toString('base64') });
const api = (rig: Rig, headers: Record<string, string> = {}) => async (p: string, body?: unknown, signal?: AbortSignal) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', signal, headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const ears = (rig: Rig, hears: string, more: string[] = [], config = {}) => rig.core.brains.add({ name: 'Good Listener', kind: 'builtin-text', config: { ...textCfg(900, ['--delay', '5', '--words', '5', '--hears', hears, ...more]), hears: true, ...config } }).row.id;

test('only a recording as the page makes it gets through', () => {
  const good = readSound(tone(2)); assert.ok(Math.abs(good.seconds - 2) < 0.01); assert.ok(good.loudest > 0.2); assert.equal(isSilence(good), false);
  assert.equal(isSilence(readSound(tone(1, 0))), true); assert.equal(isSilence(readSound(tone(1, 0.003))), true);
  // A short word in a long silence is heard.
  const word = tone(3, 0); tone(0.3).copy(word, 44 + 32_000, 44); assert.equal(isSilence(readSound(word)), false);
  const broken = (f: (b: Buffer) => Buffer | void) => { const b = tone(); const r = f(b) ?? b; assert.throws(() => readSound(r), (e: any) => e.status === 400 && /did not arrive whole/.test(e.message)); };
  broken(() => Buffer.alloc(0)); broken(b => b.subarray(0, 30)); broken(b => b.subarray(0, -10)); broken(b => { b.write('OggS', 0); }); broken(b => { b.writeUInt16LE(2, 22); }); broken(b => { b.writeUInt32LE(48_000, 24); });
  broken(b => { b.writeUInt16LE(3, 20); }); broken(b => { b.writeUInt32LE(0xFFFFFFFF, 40); }); broken(b => { b.writeUInt32LE(0xFFFFFFFF, 16); }); broken(b => Buffer.concat([b, Buffer.from('<script>')]));
  assert.throws(() => readSound(tone(0.1)), /too short/); assert.throws(() => readSound(tone(62)), (e: any) => e.status === 413 && /up to 60 seconds/.test(e.message)); assert.equal(Math.round(readSound(tone(60)).seconds), 60); assert.ok(MOST_SOUND < 2_000_000);
});

test('what a model writes down becomes one line of plain words, and never a command', () => {
  assert.equal(heardWords(' "Turn on\n the  lights." '), 'Turn on the lights.'); assert.equal(heardWords('<|en|>Hello<|endoftext|>'), 'Hello');
  for (const s of ['.yes', ' . yes', '...yes', '…yes', '\u200B.yes', '\u202E.yes', '".yes"', '. . .yes', '\n.device yes']) assert.match(heardWords(s), /^(device )?yes"?$/, JSON.stringify(s));
  for (const s of ['.yes', '\u200B .yes', '.\u2060.yes']) assert.equal(noCommand(s), 'yes');
  assert.equal(heardWords(null), ''); assert.equal(heardWords({}), ''); assert.equal(heardWords('x'.repeat(9000)).length, 4000);
  assert.deepEqual(settingsFrom({ aloud: 'yes', reminders: 1, alone: true, speed: 9, voice: 5, brain: 'x'.repeat(99), other: 1 }), { ...START, alone: true }); assert.deepEqual(settingsFrom('x'), START);
});

test('answers are read without links, code and signs, and in pieces', () => {
  const s = speakable('# Dinner\n\n**Two** ideas from [Good Food](https://food.example/a?b=1), see https://food.example/x:\n\n- *Soup* with `leeks`\n- Pie 🥧\n\n```js\nalert(1)\n```\n\n| Day | What |\n|---|---|\n| Monday | Soup |\n\n5 * 3 is 15 and snake_case_name stays.\n\nPages I read for this:\nhttps://food.example/a');
  assert.ok(!/[*#`|]\s?[A-Z]|https?:|food\.example|alert|🥧|Pages I read/.test(s), s); for (const w of ['Dinner.', 'Two ideas from Good Food', 'Soup with leeks', 'Pie', 'There is code here', 'Monday, Soup', '5 * 3 is 15', 'snake_case_name']) assert.ok(s.includes(w), w + ' in ' + s);
  assert.equal(speakable('```\nnever closed'), 'There is code here. It is on the screen.'); assert.equal(speakable(null), ''); assert.equal(speakable('***\n---\n🎉'), '');
  const long = Array.from({ length: 40 }, (_, i) => `This is sentence number ${i}, and it is quite long.`).join(' '), p = pieces(long); assert.ok(p.length > 5); assert.ok(p.every((x: string) => x.length <= 220 && /\.$/.test(x))); assert.equal(p.join(' '), long);
  const one = 'word '.repeat(200).trim(); assert.equal(pieces(one).join(' '), one); assert.ok(pieces('x'.repeat(1000)).every((x: string) => x.length <= 220)); assert.equal(pieces('x'.repeat(1000)).join('').length, 1000); assert.deepEqual(pieces(''), []);
  // Hostile text must not hang the page.
  const t = Date.now(); for (const x of ['*'.repeat(30_000), '_a'.repeat(15_000), '[('.repeat(15_000), '|-'.repeat(15_000), '`'.repeat(30_000), '- '.repeat(15_000), ' '.repeat(30_000)]) pieces(speakable(x)); assert.ok(Date.now() - t < 3000, `${Date.now() - t} ms`);
});

test('the page records as the core wants it, and knows when somebody has stopped', () => {
  for (const rate of [48_000, 44_100, 16_000]) { const s = readSound(tone(1.5, 0.3, rate)); assert.ok(Math.abs(s.seconds - 1.5) < 0.01); assert.ok(s.loudest > 0.15); }
  assert.ok(Math.abs(loudness(new Float32Array(100).fill(0.5)) - 0.5) < 0.001); assert.equal(loudness(new Float32Array(0)), 0);
  const run = (steps: [number, number][]) => { const t = new Turn(); let at = 0; for (const [level, ms] of steps) for (let k = 0; k < ms; k += 100) { at += 100; const r = t.feed(level, 100); if (r) return [r, at]; } return ['', at]; };
  assert.deepEqual(run([[0.002, 1000], [0.2, 2000], [0.002, 5000]]), ['done', 4700]); assert.equal(run([[0.002, 1000], [0.2, 1000], [0.002, 900], [0.2, 1000], [0.002, 900]])[0], '', 'a breath is not the end');
  assert.deepEqual(run([[0.002, 20_000]]), ['nothing', 8000]); assert.equal(run([[0.002, 3000], [0.3, 100], [0.002, 3000]])[0], '', 'a click is not speech'); assert.equal(run([[0.02, 4000], [0.2, 2000], [0.02, 4000]])[0], 'done', 'a fan in the room');
});

test('spoken words are written down by a model on this PC, and nothing of the sound is kept', async () => {
  const rig = await makeRig(), call = api(rig);
  try {
    // Nothing that can hear yet: said plainly, with what to look for.
    let v = (await call('/api/home-voice')).body; assert.equal(v.listener, null); assert.deepEqual(v.settings, START); assert.ok(v.offers.length && v.offers.every((o: any) => o.name && o.licence && o.bytes > 1e8)); assert.equal(v.small, false);
    let r = await call('/api/home-voice/hear', sound()); assert.equal(r.status, 409); assert.match(r.body.error, /Nothing on this PC can write down/);
    const id = ears(rig, 'Which day do the bins go out?|.yes', ['--hear-ms', '300']); v = (await call('/api/home-voice')).body; assert.equal(v.listener.id, id); assert.equal(v.listener.processor, false);
    // A model that is shared out over several PCs would send the sound to them.
    const { people } = rig.core, far = people.far; people.far = b => b.row.id === id; const shared = (await call('/api/home-voice')).body; assert.equal(shared.listener, null); assert.deepEqual(shared.models, []); people.far = far;
    assert.deepEqual(v.models.map((m: any) => m.id), [id]);
    // Two at once: the second is told to wait.
    const first = call('/api/home-voice/hear', sound()); await until(() => rig.sup.started.includes('Good Listener')); assert.equal((await call('/api/home-voice/hear', sound())).status, 429);
    r = await first; assert.equal(r.status, 200, JSON.stringify(r.body)); assert.deepEqual(r.body, { text: 'Which day do the bins go out?', silent: false }); assert.equal(rig.core.governor.snapshotLease(id), 'idle', 'its turn is over');
    assert.deepEqual((await call('/api/home-voice/hear', sound())).body, { text: 'yes', silent: false }, 'no command can be spoken');
    // Silence never gets to a model.
    assert.deepEqual((await call('/api/home-voice/hear', sound(tone(2, 0)))).body, { text: '', silent: true });
    for (const bad of [{}, { sound: 5 }, { sound: '' }, { sound: '<b>' }, { sound: Buffer.from('RIFFxxxx').toString('base64') }, [], 'x', null]) assert.equal((await call('/api/home-voice/hear', bad)).status, 400, JSON.stringify(bad));
    r = await call('/api/home-voice/hear', { sound: 'A'.repeat(3_000_000) }); assert.equal(r.status, 413); assert.match(r.body.error, /up to 60 seconds/); assert.equal((await call('/api/home-voice/hear', sound())).status, 200, 'it is free again after a refusal');
    // Not on disk, not in the log, not in the talk, not in the count of used work.
    const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : []));
    for (const f of files(rig.dir)) { const b = fs.readFileSync(f); assert.ok(!b.includes('WAVEfmt') && !b.includes(sound().sound.slice(0, 60)), f); if (/log/.test(f)) assert.ok(!b.includes('bins go out'), f); }
    // On hold, nothing runs.
    rig.core.governor.setOpen(false); r = await call('/api/home-voice/hear', sound()); assert.equal(r.status, 409); assert.match(r.body.error, /on hold/);
  } finally { await rig.close(); }
});

test('a model that cannot do it, and a person who goes away, leave nothing hanging', async () => {
  const rig = await makeRig(), call = api(rig);
  try {
    const deaf = ears(rig, 'x', ['--deaf', '501']); let r = await call('/api/home-voice/hear', sound()); assert.equal(r.status, 502); assert.match(r.body.error, /Choose another model/); rig.core.brains.remove(deaf);
    const slow = ears(rig, 'late', ['--hear-ms', '3000']), stop = new AbortController(), p = call('/api/home-voice/hear', sound(), stop.signal).catch(e => e.name);
    await until(() => rig.core.governor.snapshotLease(slow) === 'busy'); stop.abort(); assert.equal(await p, 'AbortError'); await until(() => rig.core.governor.snapshotLease(slow) !== 'busy', 2000, 'the turn to end');
    // The recording waits in line like any other work, and leaves the line too.
    const g = await rig.core.governor.acquire({ id: 'other', brainId: rig.text, userId: 'owner', priority: 5 }); const stop2 = new AbortController(); rig.gpu.externalMb = 2500;
    const q = call('/api/home-voice/hear', sound(), stop2.signal).catch(e => e.name); await sleep(300); stop2.abort(); assert.equal(await q, 'AbortError'); await until(() => rig.core.governor.snapshot().queue.length === 0, 3000, 'an empty line'); g.release();
  } finally { await rig.close(); }
});

test('a spoken yes never answers a question to the owner', async () => {
  const rig = await makeRig({ words: 5 }), call = api(rig), T = rig.core.tools; let ran = 0;
  try {
    T.register({ name: 'pretend_buy', title: 'Buy', group: 'Shop', risk: 'change', description: 'x', parameters: { type: 'object', properties: {} }, run: async () => { ran++; return 'bought'; } } as any);
    const p = T.call({ id: '1', name: 'pretend_buy', args: {} }, { userId: 'owner', isOwner: true, space: 'home:pc', jobId: 'j1', signal: AbortSignal.timeout(20_000) } as any); await until(() => T.approvals().length === 1);
    for (const text of ['yes', '.yes', 'Yes.', '\u200B.yes', '.device yes', 'yes to everything', '.yes always', 'What time is it?']) { const r = await call('/api/home/say', { text, voice: true }); assert.equal(r.status, 409, text); assert.match(r.body.error, /buttons/); }
    assert.equal(T.approvals().length, 1); assert.equal(ran, 0); T.answer(T.approvals()[0].id, false); assert.equal((await p).ok, false); assert.equal(ran, 0);
    // With no question open, a spoken command is only words, and they are the owner's.
    const r = await call('/api/home/say', { text: '.remind me in 5 minutes to jump', voice: true }); assert.equal(r.status, 200, JSON.stringify(r.body)); await until(async () => (await call('/api/home')).body.talk.some((t: any) => t.text === 'remind me in 5 minutes to jump'));
    for (const text of ['.', ' ... ', '\u200B']) assert.equal((await call('/api/home/say', { text, voice: true })).status, 400);
  } finally { await rig.close(); }
});

test('the choices are off at first, checked, behind the PIN, and still there after a restart', async () => {
  let rig = await makeRig(), call = api(rig);
  try {
    const id = ears(rig, 'x'), set = (b: unknown) => call('/api/home-voice/settings', b);
    for (const bad of [{ aloud: 1 }, { reminders: 'on' }, { alone: null }, { speed: 3 }, { speed: '1' }, { patience: 'never' }, { patience: 2 }, { who: 10 }, { who: '' }, { who: 'af_' }, { who: null }, { speaker: 2 }, { voice: 5 }, { voice: 'a\nb' }, { voice: 'x'.repeat(301) }, { brain: rig.text }, { brain: 'nobody' }, { more: true }, { __proto__x: 1 }, [], null, 'x']) assert.equal((await set(bad)).status, 400, JSON.stringify(bad));
    assert.deepEqual((await call('/api/home-voice')).body.settings, START); const want = { aloud: true, reminders: true, alone: true, voice: 'Pretend Voice (en-US)', speed: 1.2, brain: id, who: 'am_michael', patience: 'patient' };
    assert.deepEqual((await set(want)).body.settings, want); assert.equal((await call('/api/safety/pin', { pin: '835264' })).status, 200); assert.equal((await set({ aloud: false })).status, 423); assert.equal((await call('/api/home/say', { text: '.remind me in 5 minutes to jump', voice: true })).status, 423, 'the voice does not get around the PIN');
    const dir = rig.dir; await rig.close(); rig = await makeRig({ dir }); call = api(rig); const v = (await call('/api/home-voice')).body; assert.deepEqual(v.settings, want); assert.equal(v.listener.id, id);
    // The chosen model is gone: another one that can hear is used, or it is said that there is none.
    rig.core.brains.remove(id); assert.equal((await call('/api/home-voice')).body.listener, null);
    // Read aloud once, whatever number of windows is open.
    assert.deepEqual((await call('/api/home-voice/turn', { id: 'a1' })).body, { mine: true }); assert.deepEqual((await call('/api/home-voice/turn', { id: 'a1' })).body, { mine: false }); for (const bad of [{}, { id: 5 }, { id: 'x'.repeat(121) }]) assert.equal((await call('/api/home-voice/turn', bad)).status, 400);
  } finally { await rig.close(); }
});

const freePort = () => new Promise<number>(done => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => done(p)); }); });

test('guests, other pages and frames get neither the microphone nor the model', async () => {
  const rig = await makeRig(), call = api(rig);
  try {
    ears(rig, 'x');
    for (const p of ['/api/home-voice', '/api/home-voice/hear', '/api/home-voice/settings', '/api/home-voice/turn']) for (const headers of [{ Authorization: '' }, { Authorization: 'Bearer made-up-for-this-test' }]) assert.equal((await api(rig, headers)(p, p === '/api/home-voice' ? undefined : sound())).status, 401, p);
    assert.equal((await api(rig, { Origin: 'https://evil.example' })('/api/home-voice/hear', sound())).status, 403);
    const at = async (u: string) => (await fetch(u, { headers: { Authorization: 'Bearer ' + rig.core.token } })).headers.get('permissions-policy') ?? '', MAY = /microphone=\(self\)/, NOT = /microphone=\(\)/;
    for (const p of ['/', '/index.html']) { const h = await at(rig.core.url + p); assert.match(h, MAY); assert.match(h, /camera=\(\).*geolocation=\(\)/); }
    for (const p of ['/app.js', '/home-voice.js', '/api/state', '/api/home-voice', '/preview/' + 'k'.repeat(43) + '/index.html', '/nothing']) assert.match(await at(rig.core.url + p), NOT, p);
    // Guests come through a door of their own, which has none of this.
    const home = { address: '127.0.0.1', name: 'Pretend', kind: 'home' } as any; rig.core.door.nets = () => [home]; const ann = (await call('/api/people/invite', { name: 'Maya' })).body, s = await rig.core.door.set({ mode: 'address', address: home.address, port: await freePort() } as any); assert.equal(s.open, true, JSON.stringify(s)); assert.ok(ann.code);
    const web = `http://127.0.0.1:${s.port}/`; for (const p of ['', 'api/hello']) { const r = await fetch(web + p); assert.match(r.headers.get('permissions-policy') ?? '', NOT); assert.ok(!/microphone=\(self\)/.test(r.headers.get('permissions-policy') ?? '')); }
    for (const [p, method] of [['api/home-voice', 'GET'], ['api/home-voice/hear', 'POST'], ['api/home-voice/settings', 'POST'], ['home-voice.js', 'GET']]) assert.ok((await fetch(web + p, { method, headers: { Authorization: 'Bearer ' + rig.core.token }, body: method === 'POST' ? '{}' : undefined })).status >= 400, p);
  } finally { await rig.close(); }
  // The desktop window: the microphone alone, for the main window alone, for its own address alone, and never in a frame.
  const main = fs.readFileSync(path.join(ROOT, 'src/desktop/main.cjs'), 'utf8'), rule = /const ours = (\(wc, perm, kinds, from, d\) => .*);/.exec(main)![1], win = { webContents: {} }, may = new Function('win', 'core', `return ${rule}`)(win, { url: 'http://127.0.0.1:4000' }), ok = { isMainFrame: true }, U = 'http://127.0.0.1:4000/';
  assert.equal(may(win.webContents, 'media', ['audio'], U, ok), true); assert.equal(may(win.webContents, 'media', ['audio'], U.slice(0, -1), ok), true);
  for (const [wc, perm, kinds, from, d] of [[{}, 'media', ['audio'], U, ok], [win.webContents, 'geolocation', ['audio'], U, ok], [win.webContents, 'media', ['video'], U, ok], [win.webContents, 'media', ['audio', 'video'], U, ok], [win.webContents, 'media', [], U, ok], [win.webContents, 'media', [undefined], U, ok],
    [win.webContents, 'media', ['audio'], U, { isMainFrame: false }], [win.webContents, 'media', ['audio'], U, {}], [win.webContents, 'media', ['audio'], 'http://127.0.0.1:40001/', ok], [win.webContents, 'media', ['audio'], 'https://evil.example/http://127.0.0.1:4000', ok], [win.webContents, 'media', ['audio'], undefined, ok]] as any[]) assert.equal(may(wc, perm, kinds, from, d), false, JSON.stringify([perm, kinds, from, d]));
});

// ---------- which models can hear

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }, str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
/** The head of a model file, with one small part in it. */
const gguf = (meta: Record<string, string | boolean>) => { const head = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(1), u64(Object.keys(meta).length), ...Object.entries(meta).map(([k, v]) => Buffer.concat([str(k), u32(typeof v === 'string' ? 8 : 7), typeof v === 'string' ? str(v) : Buffer.from([v ? 1 : 0])])), str('a.weight'), u32(1), u64(8), u32(0), u64(0)]); return Buffer.concat([head, Buffer.alloc(32 - head.length % 32 + 32)]); };

test('a model file says itself whether the model hears, sees or only writes down speech', async () => {
  const dir = tmpDir('ears'), put = (n: string, meta: Record<string, string | boolean>) => { const f = path.join(dir, n); fs.writeFileSync(f, gguf(meta)); return f; };
  const chat = put('chat.gguf', { 'general.architecture': 'llama', 'tokenizer.chat_template': 'hello' }), scribe = put('scribe.gguf', { 'general.architecture': 'llama', 'tokenizer.chat_template': 'x <asr_text> y' });
  const eyes = put('eyes.gguf', { 'general.architecture': 'clip', 'clip.has_vision_encoder': true }), both = put('both.gguf', { 'general.architecture': 'clip', 'clip.has_vision_encoder': true, 'clip.has_audio_encoder': true }), only = put('ears.gguf', { 'general.architecture': 'clip', 'clip.has_audio_encoder': true });
  assert.deepEqual(earsOf(chat, undefined), { hears: false, sees: false, only: false }); assert.deepEqual(earsOf(chat, eyes), { hears: false, sees: true, only: false }); assert.deepEqual(earsOf(chat, both), { hears: true, sees: true, only: false }); assert.deepEqual(earsOf(chat, only), { hears: true, sees: false, only: false }); assert.deepEqual(earsOf(scribe, only), { hears: true, sees: false, only: true });
  assert.equal(earsOf(chat, path.join(dir, 'gone.gguf')), null); fs.writeFileSync(path.join(dir, 'junk.gguf'), 'junk'); assert.equal(earsOf(chat, path.join(dir, 'junk.gguf')), null);
  const make = (modelPath: string, mmprojPath?: string) => new BuiltinTextBrain({ id: 'b', name: 'b', kind: 'builtin-text', config: { modelPath, mmprojPath } } as any), env = { resolveExe: async () => '/x/llama-server', logDir: dir } as any;
  const s = make(scribe, only), g = make(chat, both), l = make(chat, only), e = make(chat, eyes), plain = make(chat);
  assert.deepEqual([s, g, l, e, plain].map(canHear), [true, true, true, false, false]); assert.deepEqual([s, g, l, e, plain].map(canSee), [false, true, false, true, false]); assert.deepEqual([s, g, l, e, plain].map(b => b.caps.text), [false, true, true, true, true], 'one that only writes down speech is never asked a question'); assert.deepEqual([s, g, l, e, plain].map(b => b.usesLocalGpu), [false, true, true, true, true]);
  const small = (await s.engineSpec(env)).args.join(' '), usual = (await g.engineSpec(env)).args.join(' '); assert.match(small, /--device none/); assert.match(small, /--no-mmproj-offload/); assert.ok(!small.includes('-ngl')); assert.match(usual, /-ngl 999/); assert.ok(!/--device|--no-mmproj/.test(usual));
  assert.equal(canHear({ ...g, caps: g.caps, row: g.row, pool: { peerName: 'Other PC' } } as any), false, 'speech goes to no other PC');
});

test('a small speech model on the processor leaves the graphics card alone', async () => {
  const gpu = new FakeGpu(8000), sup = new PretendSupervisor(gpu), make = (id: string, vram: number, more = {}) => new BuiltinTextBrain({ id, name: id, kind: 'builtin-text', config: { engineCmd: ['x', ...(vram ? ['--vram', String(vram)] : [])], vramEstimateMb: vram || 200, ...more } } as any);
  const brains = new Map<string, any>([['big', make('big', 7000)], ['pic', make('pic', 6500)], ['ears', make('ears', 0, { hears: true, scribe: true })], ['giant', make('giant', 0, { hears: true, scribe: true, vramEstimateMb: 90_000_000 })]]);
  const gov = new Governor({ gpu, supervisor: sup, env: { resolveExe: async () => 'x', logDir: '.' } as any, brain: id => brains.get(id), opts: { settleMs: 5, idleUnloadMs: 0, marginMb: 300 } }); let n = 0; const ask = (brainId: string) => gov.acquire({ id: 't' + ++n, brainId, userId: 'u', priority: 5 });
  try {
    const big = await ask('big'), next = ask('pic'); await sleep(40);           // the card is full, and the next one waits for it
    const ears = await ask('ears'); assert.deepEqual(sup.started, ['big', 'ears'], 'it needs no room there, and waits for nobody'); assert.equal(gpu.used(), 7000); ears.release(); await assert.rejects(ask('giant'), /ordinary memory/);
    big.release(); const pic = await next; assert.ok(sup.live.has('ears'), 'it is not sent away to make room on the card'); assert.ok(gpu.peakUsedMb <= 8000); pic.release();
  } finally { gov.setOpen(false); await sup.stopAll(); }
});

test('Refresh finds the small speech models, keeps them apart, and shows a changed or missing one as nothing', async () => {
  const MB = 1e6, tree = [{ type: 'file', path: 'Speech-Q8_0.gguf', size: 640 * MB, lfs: { oid: 'ab'.repeat(32), size: 640 * MB } }, { type: 'file', path: 'mmproj-Speech-Q8_0.gguf', size: 210 * MB, lfs: { oid: 'cd'.repeat(32), size: 210 * MB } }], seen: string[] = [];
  const srv = http.createServer((q, s) => { const p = new URL(q.url!, 'http://x').pathname; seen.push(p);
    if (p === '/api/models') return s.end('[]');
    if (p === '/api/models/ggml-org/Qwen3-ASR-0.6B-GGUF') return s.end(JSON.stringify({ id: 'ggml-org/Qwen3-ASR-0.6B-GGUF', downloads: 5, tags: ['gguf', 'license:apache-2.0'] })); if (p === '/api/models/ggml-org/Qwen3-ASR-0.6B-GGUF/tree/main') return s.end(JSON.stringify(tree));
    if (p === '/api/models/ggml-org/Qwen3-ASR-1.7B-GGUF') return s.end(JSON.stringify({ id: 'somebody/Else', tags: [] }));
    s.writeHead(404); s.end(); });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r)); const rig = await makeRig({ hf: `http://127.0.0.1:${(srv.address() as any).port}` }), call = api(rig);
  try {
    const r = await call('/api/catalog/refresh', {}); assert.equal(r.status, 200, JSON.stringify(r.body)); const c = (await call('/api/catalog')).body, m = c.models.filter((x: any) => /ASR/.test(x.id)); assert.deepEqual(m.map((x: any) => x.id), ['ggml-org/Qwen3-ASR-0.6B-GGUF']);
    assert.equal(m[0].hears, true); assert.equal(m[0].readsPictures, false); assert.deepEqual(m[0].tasks, ['listening']); assert.ok(!JSON.stringify(c.recommended).includes('ASR'), 'never recommended for answering');
    const v = (await call('/api/home-voice')).body; assert.equal(v.small, true); assert.equal(v.offers[0].id, m[0].id); assert.equal(v.offers[0].only, true); assert.equal(v.offers[0].licence, 'apache-2.0'); assert.equal(v.offers[0].bytes, 850 * MB); assert.ok(!seen.some(p => /resolve/.test(p)), 'nothing is downloaded by itself');
  } finally { await rig.close(); srv.closeAllConnections(); srv.close(); }
  assert.equal(hearsSpeech({ id: 'google/gemma-4-E2B-it-qat-q4_0-gguf', kind: 'text', mmproj: {} as any }), true); assert.equal(hearsSpeech({ id: 'x/gemma-4-12B-GGUF', kind: 'text', mmproj: {} as any }), false); assert.equal(hearsSpeech({ id: 'x/gemma-4-E2B-GGUF', kind: 'text' }), false, 'without its second file it is deaf');
});

test('a built-in model is told to leave the thinking out in the words its own template takes', async () => {
  const dir = tmpDir('switch'), told: any[] = [], srv = http.createServer(async (q, s) => { let b = ''; for await (const c of q) b += c; told.push(JSON.parse(b).chat_template_kwargs); s.end('data: [DONE]\n\n'); }); await new Promise<void>(r => { srv.listen(0, '127.0.0.1', r); });
  const ask = async (template: string) => { const f = path.join(dir, `m${told.length}.gguf`); fs.writeFileSync(f, gguf({ 'general.architecture': 'llama', 'tokenizer.chat_template': template })); await new BuiltinTextBrain({ id: 'b', name: 'b', kind: 'builtin-text', config: { modelPath: f } } as any).chat({ messages: [{ role: 'user', content: 'x' }], partial: '', think: false }, { signal: AbortSignal.timeout(5000), engineUrl: `http://127.0.0.1:${(srv.address() as any).port}` }); return told.at(-1); };
  try {
    // Qwen4 knows both, and refuses a level beside "no thinking". Mistral 5 Nano knows only levels.
    assert.deepEqual(await ask("{%- if reasoning_effort not in ('xhigh', 'high', 'low', 'off') -%}{{ raise_exception('x') }}{%- endif -%}{%- if enable_thinking is false -%}{%- endif -%}"), { enable_thinking: false });
    assert.deepEqual(await ask("{%- if reasoning_effort not in ('low', 'high', 'max') -%}{%- endif -%}"), { enable_thinking: false, reasoning_effort: 'low' }); assert.deepEqual(await ask('{{ messages }}'), { enable_thinking: false });
  } finally { srv.close(); }
});
