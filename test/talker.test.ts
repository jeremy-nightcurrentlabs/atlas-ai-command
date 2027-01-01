// The voice Atlas answers with: getting it, saying one thing after another beside the listening, and what it never does.
// The model and the program are stand-ins. The real ones were tried by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { START } from '../src/core/home/voice.ts';
import { engineFolder } from '../src/core/engines/fetch.ts';
import { makePaths } from '../src/core/paths.ts';
import { speechOpts, talkerOpts } from '../src/core/parts/voice.ts';
import { wavOf, wordsIn } from '../src/core/speech/sound.ts';
import { type SpeechModel, type SpeechOpts } from '../src/core/speech/speech.ts';
import { LANGUAGES, LineFull, MOST_WAITING, sayable, type Say, Talker, TALKER, tongue } from '../src/core/speech/talker.ts';
import { FIRST, isSpeaker, placeOf, SPEAKERS } from '../src/core/speech/voices.ts';
import { makeRig, ROOT, sleep, tmpDir, until } from './helpers.ts';
// @ts-expect-error a page of the screens, without types
import { wav } from '../src/ui/home-voice-say.js';

const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex'), PACKED = Buffer.from('packed '.repeat(5000)), INSIDE = 'what is inside';
/** Instead of a sound it gives back what it was asked, with the number of the program and of the turn. Some words make it slow, or end. */
function standIn(dir: string) {
  const f = path.join(dir, 'worker.ts');
  fs.writeFileSync(f, `import fs from 'node:fs';
let n = 0; process.on('disconnect', () => process.exit(0));
const out = (m: any) => process.send!({ id: m.id, wav: Buffer.from(JSON.stringify({ ...m.say, n: ++n, pid: process.pid, env: Object.keys(process.env) })) });
process.on('message', (m: any) => {
  if (m.unpack) { for (const f of Object.keys(m.unpack.want)) fs.writeFileSync(m.unpack.dest + '/' + f, ${JSON.stringify(INSIDE)}); process.send!({ done: true }); }
  else if (m.load) process.send!({ done: true });
  else if (m.sound) setTimeout(() => process.send!({ id: m.id, text: 'heard by ' + process.pid }), 300);
  else if (m.say.text.startsWith('end')) process.exit(3);
  else if (m.say.text.startsWith('bad')) process.send!({ id: m.id, bad: 'no sound was made' });
  else if (m.say.text.startsWith('slow')) { const end = Date.now() + (m.say.text === 'slowest' ? 3000 : 400); while (Date.now() < end); out(m); }
  else out(m);
});
`); return f;
}
async function make(more: Partial<SpeechOpts> = {}) {
  const seen: string[] = [], srv = http.createServer((q, s) => { seen.push(q.url!); s.writeHead(200); s.end(PACKED); }); await new Promise<void>(r => { srv.listen(0, '127.0.0.1', r); });
  const dir = tmpDir('talker'), paths = makePaths(path.join(dir, 'data')), build = { engine: 'speech', build: 'test', backend: 'cpu', platform: 'any', exe: 'sherpa-onnx.node', files: [] } as any;
  const at = path.join(paths.engines, engineFolder(build)); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, '.installed'), ''); fs.writeFileSync(path.join(at, build.exe), 'x');
  const model: SpeechModel = { id: 'tiny', name: 'Tiny', licence: 'none', url: `http://127.0.0.1:${(srv.address() as any).port}/m`, bytes: PACKED.length, sha256: sha(PACKED), files: { 'voice.bin': { bytes: INSIDE.length, sha256: sha(INSIDE) } } };
  const opts: SpeechOpts = { paths, may: () => true, open: () => true, model, build, worker: standIn(dir), free: () => 8e9, ...more };
  return { opts, seen, root: path.join(paths.root, 'talker'), close: () => { srv.closeAllConnections(); srv.close(); } };
}
const what = (text: string): Say => ({ text, lang: 'en', speaker: FIRST, speed: 1 }), never = new AbortController().signal, read = (b: Buffer) => JSON.parse(b.toString()) as Say & { n: number; pid: number; env: string[] };

test('the language is seen in the letters, and one the voice does not speak is not read as another', () => {
  const all: [text: string, said: string, is: string][] = [
    ['Hello there.', '', 'en'], ['Guten Tag.', 'de-DE', 'de'], ['Hei på deg.', 'no', 'no'], ['Olá.', 'pt_BR', 'pt'], ['Hello there.', 'he', 'en'], ['Hello there.', 'ja', 'en'], ['3:30', 'fr', 'fr'], ['3:30', '', 'en'],
    ['안녕하세요, Atlas 입니다.', 'en', 'ko'], ['GitHubの設定を開きます。', 'en', 'ja'], ['東京', 'ja', 'ja'], ['今天天气很好', 'en', 'zh'], ['مرحبا كيف حالك', '', 'ar'], ['چطور هستید', '', 'fa'], ['سلام', 'fa', 'fa'], ['नमस्ते', '', 'hi'], ['Καλημέρα', '', 'el'],
    ['שלום', 'en', 'he'], ['สวัสดี', '', 'th'], ['Добрый день', '', 'ru'], ['Добрий день, як її справи', 'ru', 'uk'], ['Добър ден', '', 'bg'], ['Как сте', 'bg', 'bg'], ['Объявление', '', 'ru'], ['Љубав', '', 'sr'], ['გამარჯობა', 'en', ''], ['Open the file Привет.txt and read all of it.', '', 'en'],
  ];
  for (const [text, said, is] of all) assert.equal(tongue(text, said), is, text);
  assert.deepEqual(LANGUAGES, ['en']);
});

test('there are 54 voices, in the order of the file they come in', () => {
  assert.equal(SPEAKERS.length, 54); assert.equal(new Set(SPEAKERS.map(s => s.id)).size, 54); for (const [id, at] of [['af_alloy', 0], [FIRST, 3], ['am_adam', 11], ['bf_alice', 20], ['ff_siwis', 30], ['zf_xiaobei', 45], ['em_santa', 53]] as const) assert.equal(placeOf(id), at, id);
  assert.deepEqual(SPEAKERS[3], { id: FIRST, name: 'Heart', accent: 'American', kind: 'woman' }); assert.ok(SPEAKERS.every(s => /^[A-Z][a-z]+$/.test(s.accent)));
  for (const v of [3, '', 'pc', 'af_', '../x', null]) assert.ok(!isSpeaker(v), String(v));
});

test('what an earlier version got and this one does not use is deleted', async () => {
  const m = await make(); try {
    fs.mkdirSync(path.join(m.root, 'supertonic-old'), { recursive: true }); fs.writeFileSync(path.join(m.root, 'supertonic-old', 'voice.bin'), 'x'); fs.writeFileSync(path.join(m.root, 'download'), 'x'); fs.writeFileSync(path.join(m.root, 'tiny.part'), PACKED.subarray(0, 9));
    const t = new Talker(m.opts); assert.deepEqual(fs.readdirSync(m.root), ['tiny.part'], 'a download that is not finished stays'); t.stop();
  } finally { m.close(); }
});

test('signs that control something are taken out, and a text without a word is not spoken', () => {
  assert.equal(sayable(' One\u0000 two\n\nthree\u202E\u200B four\u2028five '), 'One two three four five'); assert.equal(sayable('It\u00AD is 5'), 'It is 5');
  for (const s of ['', ' \n', '...', '🎉', '\u200B', '"—"', '\uD800']) assert.equal(sayable(s), '', JSON.stringify(s));
});

test('the sound is a WAV file without the long silence at its ends', () => {
  const rate = 44_100, s = new Float32Array(rate * 3); for (let i = rate; i < rate * 2; i++) s[i] = Math.sin(i / 20) * 0.5; s[5] = 0.02;
  const [from, to] = wordsIn(s, rate); assert.ok(Math.abs(from / rate - 0.95) < 0.02, String(from / rate)); assert.ok(Math.abs(to / rate - 2.2) < 0.02, String(to / rate));
  const b = wavOf(s, rate); assert.equal(b.toString('latin1', 0, 4) + b.toString('latin1', 8, 16) + b.toString('latin1', 36, 40), 'RIFFWAVEfmt data'); assert.equal(b.readUInt32LE(4), b.length - 8); assert.equal(b.readUInt32LE(40), (to - from) * 2);
  assert.deepEqual([b.readUInt16LE(20), b.readUInt16LE(22), b.readUInt32LE(24), b.readUInt16LE(34)], [1, 1, rate, 16]);
  assert.equal(wavOf(new Float32Array(100), rate).length, 244); assert.equal(wavOf(new Float32Array(0), rate).length, 44); const loud = wavOf(new Float32Array(1000).fill(9), rate); assert.equal(loud.readInt16LE(44 + 1000), 32_767); assert.equal(loud.readInt16LE(44), 0, 'no click'); assert.equal(wavOf(new Float32Array(1000).fill(NaN), rate).readInt16LE(544), 0);
});

test('one thing is said after another, whoever leaves is out of the line, and a fault does not stop the rest', async () => {
  const m = await make(), t = new Talker(m.opts);
  try {
    assert.equal(t.installed(), false); await t.install(); assert.equal(t.installed(), true); assert.deepEqual(m.seen, ['/m']); assert.deepEqual(fs.readdirSync(m.root), ['tiny']);
    const done: string[] = [], ask = (text: string, signal = never) => t.say(what(text), signal).then(b => { done.push(text); return read(b); }), leave = new AbortController();
    const first = ask('slow 1'), left = ask('2', leave.signal), rest = Array.from({ length: MOST_WAITING - 1 }, (_, i) => ask(String(i + 3)));
    await assert.rejects(t.say(what('one too many'), never), LineFull); leave.abort(); await assert.rejects(left); const again = ask('8');
    const all = await Promise.all([first, ...rest, again]); assert.deepEqual(done, ['slow 1', '3', '4', '5', '6', '7', '8']); assert.deepEqual(all.map(x => x.n), [1, 2, 3, 4, 5, 6, 7], 'what nobody waits for is never made');
    // It gets nothing of what Atlas knows.
    if (process.platform !== 'win32') assert.deepEqual(all[0].env.filter(e => !['ELECTRON_RUN_AS_NODE', 'NODE_NO_WARNINGS'].includes(e)), []);
    // Somebody leaves while it speaks: the model stays loaded for the next one.
    const stop = new AbortController(), p = ask('slow 9', stop.signal).catch(() => {}); await sleep(100); stop.abort(); assert.equal((await ask('10')).pid, all[0].pid); await p;
    const bad = [ask('bad'), ask('end'), ask('after')]; await assert.rejects(bad[0], /no sound/); await assert.rejects(bad[1], /ended/); assert.notEqual((await bad[2]).pid, all[0].pid);
    // Taken away while some still wait: it does not come back by itself.
    const last = [ask('slow'), ask('x'), ask('y')].map(q => assert.rejects(q)); await sleep(50); await t.remove(); await Promise.all(last); assert.equal(fs.existsSync(m.root), false); assert.equal(t.view().loaded, false);
    const full = new Talker({ ...m.opts, free: () => 1e8 }); await full.install(); await assert.rejects(full.say(what('x'), never), /0.9 GB of ordinary memory/); full.stop();
  } finally { t.stop(); m.close(); }
});

test('on hold nothing is said, and what waits does not start it again', async () => {
  let open = true; const m = await make({ open: () => open }), t = new Talker(m.opts);
  try {
    await t.install(); await t.say(what('x'), never); const w = [t.say(what('slowest'), never), t.say(what('y'), never)].map(q => assert.rejects(q)); await sleep(50); open = false; await Promise.all(w); await until(() => !t.view().loaded, 3000, 'it to end'); await assert.rejects(t.say(what('z'), never), /on hold/); await assert.rejects(t.warm(), /on hold/); assert.equal(t.view().loaded, false);
    open = true; assert.equal(read(await t.say(what('z'), never)).n, 1);
  } finally { t.stop(); m.close(); }
});

test('the page gets it, hears it while Atlas listens, and is told plainly what is missing', async () => {
  const m = await make(), ears = await make(), { may: _m, open: _o, ...opts } = m.opts, { may: _n, open: _p, ...hearing } = ears.opts; Object.assign(talkerOpts, opts); Object.assign(speechOpts, hearing); const rig = await makeRig();
  const raw = (p: string, body?: unknown, signal?: AbortSignal, headers: Record<string, string> = { Authorization: 'Bearer ' + rig.core.token }) => fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', signal, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const call = async (p: string, body?: unknown) => { const r = await raw(p, body); return { status: r.status, body: await r.json() as any }; }, say = (b: unknown) => call('/api/home-voice/say', b);
  const events: any[] = [], quiet = new AbortController(), es = await raw('/api/events', undefined, quiet.signal);
  void (async () => { let buf = ''; for await (const c of es.body!) { buf += Buffer.from(c).toString(); for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) if (buf.startsWith('event: talker\n')) events.push(JSON.parse(buf.slice(buf.indexOf('data: ') + 6, i))); } })().catch(() => {});
  try {
    let r = await say({ text: 'Hello.' }); assert.equal(r.status, 409); assert.equal(r.body.code, 'none'); assert.equal(r.body.error, 'The voice of Atlas is not on this PC yet.');
    let v = (await call('/api/home-voice')).body; assert.deepEqual(v.settings, START); assert.equal(v.settings.who, FIRST); const { speakers, languages, ...t } = v.talker; assert.deepEqual(speakers, SPEAKERS); assert.deepEqual(languages, LANGUAGES);
    assert.deepEqual(t, { possible: true, installed: false, loaded: false, name: 'Tiny', licence: 'none', bytes: PACKED.length, doing: '', percent: null, problem: '' });
    rig.core.store.setSetting('safety.modelDownloads', false); r = await call('/api/home-voice/talker/get', {}); assert.equal(r.status, 409); assert.match(r.body.error, /turned off/); assert.deepEqual(m.seen, []); rig.core.store.setSetting('safety.modelDownloads', true);
    assert.equal((await call('/api/home-voice/talker/get', {})).status, 200); assert.equal((await call('/api/home-voice/talker/stop', {})).status, 200); await until(async () => !(await call('/api/home-voice')).body.talker.doing); assert.match((await call('/api/home-voice')).body.talker.problem, /was stopped/);
    await call('/api/home-voice/talker/get', {}); await call('/api/home-voice/get', {}); await until(async () => { v = (await call('/api/home-voice')).body; return v.talker.installed && v.own.installed && !v.talker.doing && !v.own.doing; }); assert.equal(v.talker.problem, '');
    await until(() => events.some(e => e.installed && !e.doing), 3000, 'the screens to be told'); assert.deepEqual(events.at(-1).speakers, SPEAKERS);
    // Loaded together only when a live conversation begins.
    await call('/api/home-voice/warm', {}); v = (await call('/api/home-voice')).body; assert.equal(v.talker.loaded, false); assert.equal(v.own.loaded, true); v = (await call('/api/home-voice/warm', { live: true })).body; assert.equal(v.talker.loaded, true);
    assert.equal((await call('/api/home-voice/settings', { who: 'bm_george', speed: 1.2 })).body.settings.who, 'bm_george');
    const one = await raw('/api/home-voice/say', { text: ' The secret\u0000 word\nis marmalade. ', lang: 'en-US' }), sound = Buffer.from(await one.arrayBuffer()), was = read(sound); assert.equal(one.status, 200); assert.equal(one.headers.get('content-type'), 'audio/wav'); assert.equal(one.headers.get('cache-control'), 'no-store'); assert.equal(one.headers.get('x-content-type-options'), 'nosniff'); assert.equal(Number(one.headers.get('content-length')), sound.length);
    assert.deepEqual([was.text, was.lang, was.speaker, was.speed], ['The secret word is marmalade.', 'en', 'bm_george', 1.2]);
    assert.equal(read(Buffer.from(await (await raw('/api/home-voice/say', { text: 'Hello.', who: 'af_sky' })).arrayBuffer())).speaker, 'af_sky', 'to hear one first');
    await call('/api/home-voice/settings', { who: 'pc' }); assert.equal(read(Buffer.from(await (await raw('/api/home-voice/say', { text: 'Hello.' })).arrayBuffer())).speaker, FIRST); assert.equal((await raw('/api/home-voice/say', { text: 'x'.repeat(600) })).status, 200);
    for (const [text, lang] of [['Hei på deg.', 'no'], ['שלום', 'en'], ['今天天气很好', null], ['こんにちは', 'en'], ['Guten Tag.', 'de']]) { r = await say({ text, lang }); assert.equal(r.status, 409, text!); assert.equal(r.body.code, 'language'); }
    for (const bad of [{}, [], null, 'x', { text: 5 }, { text: '' }, { text: '🎉' }, { text: 'x'.repeat(601) }, { text: 'x', lang: 5 }, { text: 'x', who: 3 }, { text: 'x', who: 'pc' }, { text: 'x', who: '' }, { text: 'x', lang: '../../x' }, { text: 'x', lang: 'x'.repeat(99) }]) assert.equal((await say(bad)).status, 400, JSON.stringify(bad)?.slice(0, 40));
    // It listens and speaks at once, in two programs.
    const tone = Buffer.from(wav([Float32Array.from({ length: 16_000 }, (_, i) => Math.sin(i / 6) * 0.3)], 16_000)).toString('base64'), order: string[] = [];
    const [heard, said] = await Promise.all([call('/api/home-voice/hear', { sound: tone }).then(x => { order.push('heard'); return x; }), raw('/api/home-voice/say', { text: 'Hello.' }).then(async x => { order.push('said'); return read(Buffer.from(await x.arrayBuffer())); })]);
    assert.deepEqual(order, ['said', 'heard']); assert.match(heard.body.text, /^heard by \d+/); assert.ok(!heard.body.text.endsWith(' ' + said.pid));
    // Too many at once, and a page that leaves.
    const first = raw('/api/home-voice/say', { text: 'slow' }); await sleep(100); const gone = new AbortController(), waiting = Array.from({ length: MOST_WAITING }, () => raw('/api/home-voice/say', { text: 'in line' }, gone.signal).catch(() => null)); await sleep(100); r = await say({ text: 'one more' }); assert.equal(r.status, 429); gone.abort(); await waiting[0]; await sleep(50);
    const n = read(Buffer.from(await (await first).arrayBuffer())).n; assert.equal(read(Buffer.from(await (await raw('/api/home-voice/say', { text: 'next' })).arrayBuffer())).n, n + 1, 'skipped');
    r = await say({ text: 'end of marmalade' }); assert.equal(r.status, 502); assert.ok(!r.body.error.includes('marmalade')); assert.equal((await raw('/api/home-voice/say', { text: 'again' })).status, 200);
    rig.core.governor.setOpen(false); r = await say({ text: 'x' }); assert.equal(r.status, 409); assert.match(r.body.error, /on hold/); await until(async () => !(await call('/api/home-voice')).body.talker.loaded, 3000, 'it to end'); await call('/api/home-voice/warm', { live: true }); assert.equal((await call('/api/home-voice')).body.talker.loaded, false); rig.core.governor.setOpen(true);
    // Not on the graphics card, not on disk, not in a log.
    assert.deepEqual(rig.sup.started, []); const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? files(path.join(d, e.name)) : e.isFile() ? [path.join(d, e.name)] : [])); for (const f of [...files(rig.dir), ...files(m.opts.paths.root)]) assert.ok(!fs.readFileSync(f).includes('marmalade'), f);
    // Nobody without a session, and changes only behind the PIN.
    for (const p of ['say', 'warm', 'talker/get', 'talker/stop', 'talker/remove']) { assert.equal((await raw('/api/home-voice/' + p, { text: 'x' }, undefined, {})).status, 401, p); assert.equal((await raw('/api/home-voice/' + p, { text: 'x' }, undefined, { Authorization: 'Bearer ' + rig.core.token, Origin: 'http://127.0.0.1:1' })).status, 403, p); }
    assert.equal((await call('/api/safety/pin', { pin: '835264' })).status, 200); for (const p of ['get', 'remove']) assert.equal((await call('/api/home-voice/talker/' + p, {})).status, 423, p); assert.equal((await call('/api/home-voice/settings', { who: 'am_adam' })).status, 423);
    assert.equal((await rig.core.parts.voice.talker.remove(), (await say({ text: 'x' })).body.code), 'none'); assert.equal((await call('/api/home-voice')).body.own.installed, true, 'listening stays');
  } finally { quiet.abort(); for (const o of [speechOpts, talkerOpts]) for (const k of Object.keys(o)) delete (o as any)[k]; await rig.close(); m.close(); ears.close(); }
});

test('the real one is pinned file by file, and named with its maker and its licence', () => {
  assert.ok(TALKER.url.startsWith('https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/')); for (const x of [TALKER, ...Object.values(TALKER.files)]) { assert.match(x.sha256, /^[0-9a-f]{64}$/); assert.ok(x.bytes > 0); }
  assert.equal(Object.keys(TALKER.files).length, 6); assert.ok(TALKER.files.LICENSE, 'its licence stays beside it'); assert.match(TALKER.licence, /^Apache 2\.0/, 'open source, without rules for those who use it');
  const n = fs.readFileSync(path.join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8'); for (const w of ['Kokoro 82M', 'hexgrad', 'huggingface.co/hexgrad/Kokoro-82M', 'Koniwa', 'SIWIS', 'misaki']) assert.ok(n.includes(w), w);
  const app = fs.readFileSync(path.join(ROOT, 'src/ui/app.js'), 'utf8'); assert.match(app, /talker: \[\]/); assert.match(app, /'talker'/);
});
