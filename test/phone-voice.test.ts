// Speaking to Atlas from the owner's phone: the recording on its way in, the speech on its way out, and who may use the microphone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { deskList, deskTakes } from '../src/core/phone-desk/desk.ts';
import { MOST_SOUND } from '../src/core/home/voice.ts';
import { makeRig, ROOT, textCfg, until, type Rig } from './helpers.ts';
// @ts-expect-error a page of the screens, without types
import { wav } from '../src/ui/home-voice-say.js';
// @ts-ignore: plain JavaScript, run by the builds
import { manifest } from '../mobile/prepare.mjs';

const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const tone = (seconds: number, loud = 0.3) => Buffer.from(wav([Float32Array.from({ length: Math.round(seconds * 16_000) }, (_, i) => Math.sin(i / 6) * loud)], 16_000));
const sound = (b: Buffer) => ({ sound: b.toString('base64') });
const phone = { id: 'a'.repeat(12), name: 'My phone', addedAt: 0, lastUsed: 0 };
const asker = (rig: Rig) => (ask: string, body?: unknown): Promise<any> => {
  const [method, at] = ask.split(' '), u = new URL('http://x' + at);
  return rig.core.parts.phones.answer(method, u.pathname, async () => body ?? {}, phone, undefined, u.searchParams);
};
const no = (status: number, words = /./) => (e: any) => e.status === status && words.test(e.message);
const ears = (rig: Rig, hears: string) => rig.core.brains.add({ name: 'Good Listener', kind: 'builtin-text', config: { ...textCfg(900, ['--delay', '5', '--words', '5', '--hears', hears]), hears: true } }).row.id;

test('a recording from the phone is written down on the PC, and nothing else can be asked for there', async t => {
  const rig = await makeRig(), ask = asker(rig); t.after(() => rig.close());
  let v = await ask('GET /pc/home-voice'); assert.equal(v.hears, false); assert.equal(v.speaks, false); await assert.rejects(ask('POST /pc/home-voice/hear', sound(tone(1))), no(409, /Nothing on this PC/));
  ears(rig, 'Put milk on the shopping list|.yes'); v = await ask('GET /pc/home-voice'); assert.equal(v.hears, true);
  for (const k of ['listener', 'own', 'models', 'offers', 'talker']) assert.ok(!(k in v), k);
  assert.deepEqual(await ask('POST /pc/home-voice/hear', sound(tone(60))), { text: 'Put milk on the shopping list', silent: false });
  assert.deepEqual(await ask('POST /pc/home-voice/hear', sound(tone(1))), { text: 'yes', silent: false }, 'no command can be spoken');
  assert.deepEqual(await ask('POST /pc/home-voice/hear', sound(tone(2, 0))), { text: '', silent: true });
  await assert.rejects(ask('POST /pc/home-voice/hear', { ...sound(tone(1)), brain: 'x' }), no(403)); await assert.rejects(ask('POST /pc/home-voice/hear', sound(Buffer.from('RIFF'))), no(400));
  assert.equal((await ask('POST /pc/home-voice/warm', {})).hears, true);
  // Getting and removing the models, and the live conversation, stay on the PC.
  for (const p of ['get', 'get/stop', 'get/remove', 'talker/get', 'talker/stop', 'talker/remove', 'turn']) await assert.rejects(ask(`POST /pc/home-voice/${p}`, {}), no(404), p);
  await assert.rejects(ask('POST /pc/home/say', { text: 'x', voice: true, live: true }), no(403));
  await ask('POST /pc/home/say', { text: '.remind me in 5 minutes to jump', voice: true }); await until(async () => (await ask('GET /pc/home')).talk.some((l: any) => l.text === 'remind me in 5 minutes to jump'));
});

test('spoken words from the phone never answer a question', async t => {
  const rig = await makeRig({ words: 5 }), ask = asker(rig), T = rig.core.tools; t.after(() => rig.close());
  T.register({ name: 'pretend_buy', title: 'Buy', group: 'Shop', risk: 'change', description: 'x', parameters: { type: 'object', properties: {} }, run: async () => 'bought' } as any);
  const p = T.call({ id: '1', name: 'pretend_buy', args: {} }, { userId: 'owner', isOwner: true, space: 'home:pc', jobId: 'j1', signal: AbortSignal.timeout(20_000) } as any); await until(() => T.approvals().length === 1);
  await assert.rejects(ask('POST /pc/home/say', { text: 'yes', voice: true }), no(409, /buttons/)); assert.equal(T.approvals().length, 1);
  T.answer(T.approvals()[0].id, false); assert.equal((await p).ok, false);
});

test('speech comes as sound, and only there', async t => {
  const rig = await makeRig(), ask = asker(rig), { talker } = rig.core.parts.voice, asked: any[] = []; t.after(() => rig.close());
  await assert.rejects(ask('POST /pc/home-voice/say', { text: 'Hello.' }), no(409, /not on this PC yet/));
  Object.assign(talker, { installed: () => true, say: async (x: any) => { asked.push(x); return tone(1); } });
  const out = await ask('POST /pc/home-voice/say', { text: 'Hello there.', lang: 'en-US' }); assert.equal(out.type, 'audio/wav'); assert.ok(out.bytes.equals(tone(1))); assert.equal(asked[0].text, 'Hello there.');
  await assert.rejects(ask('POST /pc/home-voice/say', { text: 'Guten Tag.', lang: 'de' }), no(409, /does not speak this language/)); await assert.rejects(ask('POST /pc/home-voice/say', { text: 'x'.repeat(601) }), no(400)); await assert.rejects(ask('POST /pc/home-voice/say', { text: 'Hi.', who: 'am_adam' }), no(403));
  // The one place where something else than a picture may come back.
  assert.equal(read('src', 'core', 'phone-desk', 'home.ts').match(/sound: true/g)?.length, 1); for (const f of ['workspace.ts', 'control.ts']) assert.doesNotMatch(read('src', 'core', 'phone-desk', f), /sound: true/);
});

test('at the door: a minute of speech fits, guests get none of it, and only the owner\'s page may ask for the microphone', async t => {
  const rig = await makeRig(), { core } = rig; t.after(() => rig.close()); ears(rig, 'Hello');
  core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
  const { link } = await core.door.set({ mode: 'tailscale', port: 20_000 + Math.floor(Math.random() * 30_000) });
  const ask = (p: string, body?: unknown, cookie = '') => new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((yes, bad) => {
    const q = http.request(new URL(p, link), { method: body === undefined ? 'GET' : 'POST', agent: false, headers: { ...(cookie ? { cookie } : {}), 'content-type': 'application/json' } }, r => { let text = ''; r.on('data', x => { text += x; }); r.on('end', () => yes({ status: r.statusCode!, headers: r.headers, text })); });
    q.on('error', bad); q.end(body === undefined ? undefined : JSON.stringify(body));
  });
  const may = async (p: string, who = '') => String((await ask(p, undefined, who)).headers['permissions-policy']);
  assert.match(String((await ask('/')).headers['content-security-policy']), /script-src 'self'/); assert.equal((await ask('/home-voice.js')).status, 404, 'the other files of the PC stay there');
  const key = async (code: string) => String((await ask('/api/join', { code })).headers['set-cookie']).split(';')[0];
  const mine = await key(core.parts.phones.newCode('My phone').code), guest = await key(core.people.invite({ name: 'Sam' }).code), hear = '/api/owner/pc/home-voice/hear';
  for (const p of ['/', '/index.html']) { assert.match(await may(p, mine), /camera=\(\), microphone=\(self\)/); for (const who of [guest, '']) assert.match(await may(p, who), /microphone=\(\)/); }
  for (const p of ['/voice.js', '/icon.svg', '/home-voice-mic.js', '/home-voice-say.js', '/api/hello']) assert.match(await may(p, mine), /microphone=\(\)/, p);
  const r = await ask(hear, sound(tone(60)), mine); assert.equal(r.status, 200, r.text); assert.deepEqual(JSON.parse(r.text), { text: 'Hello', silent: false });
  for (const who of [guest, '']) assert.ok([401, 404].includes((await ask(hear, sound(tone(1)), who)).status));
  assert.ok(Number(deskTakes('/home-voice/hear')) >= sound(Buffer.alloc(MOST_SOUND)).sound.length); assert.equal((await ask(hear, { sound: 'A'.repeat(3_000_000) }, mine).catch(() => ({ status: 413 }))).status, 413);
  assert.ok(deskList().includes('POST /home-voice/say'));
});

test('no speech goes to a company, and the app gives the microphone to nobody unasked', () => {
  const page = read('src', 'ui', 'member', 'voice.js'), ear = read('mobile', 'android', 'Ear.kt'), main = read('mobile', 'android', 'MainActivity.kt'), rust = read('mobile', 'src-tauri', 'src', 'lib.rs');
  for (const text of [page, ear, main]) assert.doesNotMatch(text, /SpeechRecognition|webkitSpeech|SpeechRecognizer|RecognizerIntent/);
  const xml = manifest('<manifest>\n    <uses-permission android:name="android.permission.INTERNET" />\n    <application android:usesCleartextTraffic="${usesCleartextTraffic}">\n    </application></manifest>');
  assert.match(xml, /permission\.RECORD_AUDIO/); assert.match(xml, /hardware\.microphone" android:required="false"/); assert.match(read('mobile', 'src-tauri', 'Info.ios.plist'), /NSMicrophoneUsageDescription/);
  // The web view would give the microphone to any page by itself. The app decides, by the page that is shown, a touch, and a yes for that PC.
  assert.match(rust, /PermissionKind::Microphone if cfg!\(target_os = "android"\) => PermissionResponse::Deny/); assert.match(rust, /on_permission_request\(\|_, kind\| may_use\(kind\)\)/);
  assert.match(main, /!byHand\(\) -> \{\s*Log\.w\("Atlas", "The page wanted to listen/); assert.match(main, /location\.origin === '\$pc'/);
  // The names that the page, on-pc.js, lib.rs and the app call each other by.
  for (const text of [page, main]) assert.match(text, /atlasHeard/); for (const text of [page, rust]) assert.match(text, /atlas-mic/); assert.match(read('mobile', 'src-tauri', 'src', 'on-pc.js'), /window\.atlasMic =/); assert.match(read('mobile', 'prepare.mjs'), /void atlasMic\(java\.lang\.String\)/); assert.match(read('mobile', 'prepare.mjs'), /'Ear\.kt'/);
});
