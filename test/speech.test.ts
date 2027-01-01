// Atlas's own speech to text: opening the archive, getting the model once and in one piece, and the program beside Atlas that does the work.
// The archive is a small one made for this test, and the program a stand-in. The real model was tried by hand (docs/TESTED.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { engineFolder, engineLock } from '../src/core/engines/fetch.ts';
import { BUILDS } from '../src/core/engines/manifest.ts';
import { makePaths } from '../src/core/paths.ts';
import { speechOpts } from '../src/core/parts/voice.ts';
import { takeOut } from '../src/core/speech/bunzip.ts';
import { MODEL, Speech, type SpeechModel, type SpeechOpts } from '../src/core/speech/speech.ts';
import { makeRig, ROOT, textCfg, tmpDir, until } from './helpers.ts';
// @ts-expect-error a page of the screens, without types
import { wav } from '../src/ui/home-voice-say.js';

// Made with Python's bz2 and tarfile: two blocks, long rows of the same byte, and a third file that wants to get out of the folder.
const ARCHIVE = Buffer.from('QlpoOTFBWSZTWZm303sEtnFdwu3AQAP/4ASIfm+ecAKAAAgICFAE3mBZoBQAVgNTxEwpVPUAANB6nqAADVPxpUqaA0AD1AAAAYA00NGjEZANABoYYA00NGjEZANABoYIoinlJ5E9JoTTRhoRo2aR6mnH4OloecknlAD/oBARWl1FFFd/d2VP+7TuYC2q3U3DWOeUigornVSQjWTBh632ejqvOJLto1KKaVU0LDMjUpNLWjMCZOOsxCMzrAmTumzBwugDzcrDQEayykebhtpRXjl2sWcl5z0ur0lQsRUDPGUekqM1Kw0NnpHVDMZDaU2edRnpHWbQ2Q4qzWOuGe2WVcrM6qijNt18fLjp08Hsry+DVHi4gnOFHcwgbDbllG6ImlazMUKVpNJgKeABPvr7ez5wfT+W/HmKQVAOg1yfb0tEMzmRdV6dpW4q6B26mbRlGpvtz3vZvsR0rGK70QTq6uqbcucqkctZw5KJg313IMJ8OOBEOEwUGHExMSYZGTbFkcZF0sxAm76xN4xhnqJ5yiJI6WRcu43bsHZMdaOi0MNYuS1zTerl6uBnPW87I88p4ZXkLV3wOA0q4yKIqKTqxubF9AtIu3O5tXu5pUaM7Tx9fbW6OlcISTQQZKBQJQLZs8sirXBTl0Z1buMGkRFzSLLBMij0nUMINoQWTbD5hWINISVksUbxWby6u6rAsY7iRg0OyGEQaQ6RNoGubdNYiU0Y4UqJhIVyVCTlBwGKSyxHLNdnJdqUDIVdHeukmWCZOIWcPTpROI8d1nbzbGqvXy7UEHFe4+kkbVtkeAibQ6XY6ZoPOlQxLnsLgABmoYy1BVoNTnfO7tuzy+3EyOnm4omqrMzBqmVunsQy7dnmnaVnCJWRV2TgSYgIophQIcKAk0VATQcIpwICKTgkJuBdSKfofMkjLyEmWeyTMl6DsWCyeT3UszzLFrUDk+cSipbEeJVrIynzwiMhtoGOlGO+CGGl1wsO2hu08xN9Y691xzSLlDLMsXs5favdiW67e7SMwxR5kLkwa/GPO55s5LZ8LwPoaklmY12lyA7ruZeOPJOHRoIvupxEPSSEZrqyBgOXpXV2uUSuPncm5I+eXaN7hy0UGQjkqESizCJcCAikxATcCRY19151zW9sZU912ibxW97YXwMJtOBS+srab2vqjoNg8FVFUEENW19wAVUEEMzj4hm/0OTwxzrpsOHDD0H0ZeTQm89ORZyee/Fx3b3Dotpz00eJbFwriaO+18SDs5P5zfrSWgoKKx9i7kinChITNvpvYA==', 'base64');
const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const FILES: Record<string, Buffer> = {
  'encoder.int8.onnx': Buffer.concat([Buffer.alloc(1_000_000), Buffer.from(Array.from({ length: 300 }, (_, i) => `${i * i} `).join('')), Buffer.from('ab'.repeat(300_000))]),
  'tokens.txt': Buffer.from('hello hello hello xxxxyyyyy' + 'z'.repeat(259) + 'end'),
};
const sizes = Object.fromEntries(Object.entries(FILES).map(([f, b]) => [f, b.length]));
const tone = Buffer.from(wav([Float32Array.from({ length: 16_000 }, (_, i) => Math.sin(i / 6) * 0.3)], 16_000));

/** A program that opens archives like the real one and says what it is told to. A sound with a mark in it makes it slow, or end. */
function standIn(dir: string) {
  const f = path.join(dir, 'worker.ts');
  fs.writeFileSync(f, `import fs from 'node:fs';
import { takeOut } from ${JSON.stringify(new URL('../src/core/speech/bunzip.ts', import.meta.url).href)};
process.on('disconnect', () => process.exit(0));
process.on('message', (m: any) => {
  if (m.unpack) { takeOut(m.unpack.archive, m.unpack.dest, m.unpack.want, percent => process.send!({ percent })); process.send!({ done: true }); }
  else if (m.load) setTimeout(() => process.send!({ done: true }), fs.existsSync(m.load.dir + '/slow') ? 1500 : 0);
  else if (m.sound[44] === 1) process.exit(3);
  else if (m.sound[44] === 3) setTimeout(() => process.send!({ id: m.id, text: 'late' }), 400);
  else if (m.sound[44] !== 2) process.send!({ id: m.id, text: '.yes ' + m.sound.length + ' ' + Object.keys(process.env).sort().join(',') });
});
`); return f;
}
async function shop() {
  const seen: (string | undefined)[] = [], how = { cut: 0, body: ARCHIVE, code: 200 };
  const srv = http.createServer((q, s) => {
    seen.push(q.headers.range); if (how.code !== 200) { s.writeHead(how.code); s.end(); return; }
    const from = Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0), rest = how.body.subarray(from); s.writeHead(from ? 206 : 200, { 'Content-Length': rest.length });
    if (how.cut) { const n = how.cut; how.cut = 0; s.write(rest.subarray(0, n), () => { setTimeout(() => s.destroy(), 50); }); } else s.end(rest);
  });
  await new Promise<void>(r => { srv.listen(0, '127.0.0.1', r); });
  return { seen, how, url: `http://127.0.0.1:${(srv.address() as any).port}/m`, close: () => { srv.closeAllConnections(); srv.close(); } };
}
function make(url: string, more: Partial<SpeechOpts> = {}) {
  const dir = tmpDir('speech'), paths = makePaths(path.join(dir, 'data')), build = { engine: 'speech', build: 'test', backend: 'cpu', platform: 'any', exe: 'sherpa-onnx.node', files: [] } as any;
  const at = path.join(paths.engines, engineFolder(build)); fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, '.installed'), ''); fs.writeFileSync(path.join(at, build.exe), 'x');
  const model: SpeechModel = { id: 'tiny', name: 'Tiny', licence: 'none', url, bytes: ARCHIVE.length, sha256: sha(ARCHIVE), files: Object.fromEntries(Object.entries(FILES).map(([f, b]) => [f, { bytes: b.length, sha256: sha(b) }])) };
  const opts: SpeechOpts = { paths, may: () => true, open: () => true, model, build, worker: standIn(dir), free: () => 8e9, ...more };
  return { paths, opts, speech: new Speech(opts), root: path.join(paths.root, 'speech') };
}
const never = new AbortController().signal, marked = (n: number) => { const b = Buffer.from(tone); b[44] = n; return b; };

test('the archive is opened exactly, only the wanted files come out, and a broken one is refused', () => {
  const dir = tmpDir('bz'), a = path.join(dir, 'a'), out = path.join(dir, 'out'); fs.writeFileSync(a, ARCHIVE); fs.mkdirSync(out);
  const told: number[] = []; takeOut(a, out, sizes, p => told.push(p)); assert.equal(told.at(-1), 100);
  assert.deepEqual(fs.readdirSync(out).sort(), Object.keys(FILES).sort()); assert.deepEqual(fs.readdirSync(dir).sort(), ['a', 'out']);
  for (const [f, b] of Object.entries(FILES)) assert.equal(sha(fs.readFileSync(path.join(out, f))), sha(b), f);
  let n = 0; const bad = (b: Buffer, want: Record<string, number> = sizes) => { const to = path.join(dir, 'bad' + n++); fs.mkdirSync(to); fs.writeFileSync(a, b); assert.throws(() => takeOut(a, to, want), /damaged/); };
  bad(Buffer.alloc(0)); bad(Buffer.from('BZh0')); bad(Buffer.from('PK\x03\x04 something else')); bad(ARCHIVE.subarray(0, 900)); bad(Buffer.concat([ARCHIVE.subarray(0, 60), Buffer.alloc(400, 255)])); bad(ARCHIVE, { ...sizes, 'more.txt': 5 }); bad(ARCHIVE, { ...sizes, 'tokens.txt': 5 });
});

test('it is downloaded once, carries on after a break, and a wrong file is never used', async () => {
  const s = await shop();
  try {
    const { speech, root } = make(s.url); assert.equal(speech.installed(), false); s.how.cut = 500;
    const both = [speech.install(), speech.install()]; await Promise.all(both); assert.equal(speech.installed(), true); assert.deepEqual(s.seen, [undefined, 'bytes=500-']); assert.deepEqual(fs.readdirSync(root), ['tiny'], 'the archive is not kept');
    assert.equal(speech.view().doing, ''); await speech.install(); assert.equal(s.seen.length, 2, 'nothing more is downloaded');
    fs.appendFileSync(path.join(root, 'tiny', 'tokens.txt'), 'x'); assert.equal(speech.installed(), false, 'a file that is not whole does not count'); await speech.remove(); assert.equal(fs.existsSync(root), false);
    s.how.body = Buffer.from(ARCHIVE); s.how.body[700] ^= 1; await assert.rejects(speech.install(), /refused and deleted/); assert.equal(speech.installed(), false); assert.deepEqual(fs.readdirSync(root), []); assert.match(speech.view().problem, /refused/);
    s.how.body = Buffer.concat([ARCHIVE, ARCHIVE]); await assert.rejects(speech.install(), /larger than it should be/); s.how.code = 404; await assert.rejects(speech.install(), /answered 404/); speech.stop();
    await assert.rejects(make(s.url, { may: () => false }).speech.install(), /turned off/); await assert.rejects(make(s.url, { build: null }).speech.install(), /no speech to text/);
  } finally { s.close(); }
});

test('the program beside Atlas knows nothing, ends when it is not needed, and starts again after a fault', async () => {
  const s = await shop(); let open = true;
  try {
    const { speech } = make(s.url, { idleMs: 1200, open: () => open }); await speech.install(); assert.equal(speech.view().loaded, false);
    const text = await speech.write(tone, never); assert.match(text, new RegExp(`^\\.yes ${tone.length} `)); 
    // Windows cannot start a program without these, so Node.js adds them by itself.
    const own = process.platform === 'win32' ? /^(?:HOMEDRIVE|HOMEPATH|LOGONSERVER|PATH|SYSTEMDRIVE|SYSTEMROOT|TEMP|USERDOMAIN|USERNAME|USERPROFILE|WINDIR)$/i : /^$/;
    assert.deepEqual(text.split(' ')[2].split(',').filter(n => !own.test(n) && !['ELECTRON_RUN_AS_NODE', 'NODE_NO_WARNINGS', 'SystemRoot'].includes(n)), [], text);
    assert.equal(speech.view().loaded, true);
    await assert.rejects(speech.write(marked(1), never), /ended/); assert.match(await speech.write(tone, never), /yes/);
    const stop = new AbortController(), p = speech.write(marked(3), stop.signal); setTimeout(() => stop.abort(), 100); await p.catch(() => {}); assert.equal(speech.view().loaded, true, 'whoever goes on talking does not make it load again');
    await speech.write(tone, never); await until(() => !speech.view().loaded, 5000, 'it to end by itself');
    const held = speech.write(marked(2), never); setTimeout(() => { open = false; }, 100); await assert.rejects(held, /ended/); assert.equal(speech.view().loaded, false); speech.stop(); await assert.rejects(speech.write(tone, never), /closing/);
    const slow = make(s.url); await slow.speech.install(); fs.writeFileSync(path.join(slow.root, 'tiny', 'slow'), ''); const t = Date.now(); await assert.rejects(slow.speech.write(tone, AbortSignal.timeout(200))); assert.ok(Date.now() - t < 1000, 'whoever leaves does not wait for the model'); assert.match(await slow.speech.write(tone, never), /yes/); slow.speech.stop();
    const full = make(s.url, { free: () => 5e8 }); await full.speech.install(); await assert.rejects(full.speech.write(tone, never), /1.3 GB of ordinary memory/); full.speech.stop();
  } finally { s.close(); }
});

test('the microphone uses it before any other model, unless the owner chose one, and never the graphics card', async () => {
  const s = await shop(), { opts } = make(s.url), { paths: _, may: _m, open: _o, ...rest } = opts, rig = await makeRig();
  Object.assign(speechOpts, rest, { paths: opts.paths }); await rig.close(); const r = await makeRig();
  const call = async (p: string, body?: unknown) => { const a = await fetch(r.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + r.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: a.status, body: await a.json() as any }; };
  try {
    const sound = { sound: tone.toString('base64') };
    assert.equal((await call('/api/home-voice')).body.listener, null); assert.equal((await call('/api/home-voice/hear', sound)).status, 409);
    r.core.store.setSetting('safety.modelDownloads', false); assert.equal((await call('/api/home-voice/get', {})).status, 409); assert.equal(s.seen.length, 0); r.core.store.setSetting('safety.modelDownloads', true);
    const ears = r.core.brains.add({ name: 'Good Listener', kind: 'builtin-text', config: { ...textCfg(900, ['--hears', 'from the card']), hears: true } }).row.id;
    assert.equal((await call('/api/home-voice/get', {})).status, 200); await until(async () => (await call('/api/home-voice')).body.own.installed, 8000, 'the download');
    const v = (await call('/api/home-voice')).body; assert.equal(v.listener.id, 'atlas'); assert.equal(v.listener.processor, true); assert.equal((await call('/api/home-voice/warm', {})).body.listener.id, 'atlas');
    const heard = (await call('/api/home-voice/hear', sound)).body; assert.match(heard.text, /^yes \d+/, 'no command can be spoken'); assert.deepEqual(r.sup.started, []);
    r.core.governor.setOpen(false); assert.equal((await call('/api/home-voice/hear', sound)).status, 409); r.core.governor.setOpen(true);
    await call('/api/home-voice/settings', { brain: ears }); assert.equal((await call('/api/home-voice/hear', sound)).body.text, 'from the card'); await call('/api/home-voice/settings', { brain: '' });
    assert.equal((await call('/api/safety/pin', { pin: '835264' })).status, 200); for (const p of ['get', 'get/remove']) assert.equal((await call('/api/home-voice/' + p, {})).status, 423, p);
  } finally { for (const k of Object.keys(speechOpts)) delete (speechOpts as any)[k]; await r.close(); s.close(); }
});

test('every kind of computer has the engine, with the fingerprint of each file, and the model is named with its maker', () => {
  const lock = engineLock(), all = BUILDS.filter(b => b.engine === 'speech'); assert.deepEqual(all.map(b => b.platform).sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-arm64', 'win32-x64']);
  for (const b of all) assert.ok(Object.keys(lock[`${b.platform}/${engineFolder(b)}`] ?? {}).some(f => f.endsWith('/' + b.exe)), b.platform);
  assert.ok(MODEL.url.startsWith('https://github.com/k2-fsa/sherpa-onnx/releases/')); for (const x of Object.values(MODEL.files)) assert.match(x.sha256, /^[0-9a-f]{64}$/);
  const notices = fs.readFileSync(path.join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8'); for (const w of ['sherpa-onnx', 'ONNX Runtime', 'Parakeet', 'CC BY 4.0']) assert.ok(notices.includes(w), w);
});

test('in the Workspace spoken words wait in the box, and a spoken yes starts no plan', () => {
  const ws = fs.readFileSync(path.join(ROOT, 'src/ui/workspace.js'), 'utf8'), box = /askVoice = talkBox\(\{(.*?)\}, live\)/.exec(ws)![1];
  assert.ok(!/\bsend\b/.test(box), 'the box is never sent by the microphone'); assert.match(ws, /askVoice\.heard\(\) && flows\.waiting\(st\.ask\) && saysGo\(input\.value\)/); assert.match(ws, /heard: askVoice\.heard\(\) \}\);/); assert.match(ws, /askVoice\.mark\(was\?\.heard\)/); assert.ok(!/onsubmit = [^\n]*\bask\(/.test(ws), 'both ways to send go through that check');
});
