// The app in other languages: the translations fit their English text, and the translator changes only what it should.
// New English text does not make a test fail. It stays English until someone translates it: node tools/words.ts tells what is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, ROOT } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { bestLang, LANGS, translator } from '../src/ui/words.js';
import { load, pieces, wrong } from '../tools/words.ts';

const CODES = LANGS.map(l => l.code).filter(c => c !== 'en');
const own = (code: string) => translator(load(code), code);

test('24 languages beside English, each with its own name, and each with its words', () => {
  assert.equal(CODES.length, 24); assert.equal(new Set(LANGS.map(l => l.name)).size, 25);
  const files = fs.readdirSync(path.join(ROOT, 'src/ui/words')).sort(); assert.deepEqual(files, CODES.map(c => `${c}.json`).sort());
  for (const c of CODES) assert.ok(Object.keys(load(c)).length > 5000, c);
});

test('every translation keeps the changing parts and the marks of its English text', () => {
  for (const c of CODES) for (const guest of [false, true, 'owner'] as const) for (const [en, to] of Object.entries(load(c, guest))) assert.equal(wrong(en, to, c), '', `${c}: ${en}`);
});

test('the page for guests says the same as the screens', () => {
  for (const c of CODES) { const all = load(c), guest = Object.entries(load(c, true)); assert.ok(guest.length > 50, c); for (const [en, to] of guest) assert.deepEqual(to, all[en], `${c}: ${en}`);
    for (const [en, to] of Object.entries(load(c, 'owner'))) { assert.deepEqual(to, all[en], `${c}: ${en}`); assert.ok(!(en in load(c, true)), `${c}: ${en} twice`); } }
});

test('the first language of the computer that Atlas speaks is taken', () => {
  assert.equal(bestLang(['nb-NO', 'en']), 'no'); assert.equal(bestLang(['zh-CN']), 'zh'); assert.equal(bestLang(['pt-PT']), 'pt'); assert.equal(bestLang(['iw']), 'he');
  assert.equal(bestLang(['el', 'fr-CA', 'de']), 'fr'); assert.equal(bestLang(['el']), 'en'); assert.equal(bestLang([]), 'en');
});

test('the question before a website is opened is there in every language, with the address as it is', () => {
  for (const c of CODES) for (const rest of ['It runs a script of the model there, and Atlas asks you about each one.', 'This answer has read words that others wrote, so Atlas asks you each time.', 'Atlas asks you each time.',
    'Your yes counts for atlasaicommand.com for the rest of this answer. Only for a script, or after an email was read, does Atlas ask again.']) {
    const said = own(c)(`Open https://atlasaicommand.com/open/Settings?q=Models,Files in a closed browser. ${rest}`) ?? '';
    assert.ok(said.includes('https://atlasaicommand.com/open/Settings?q=Models,Files'), `${c}: ${said}`); assert.doesNotMatch(said, /closed browser|asks you|script of|Your yes|ask again/, c);
    if (rest.startsWith('Your')) assert.ok(said.replace('https://atlasaicommand.com', '').includes('atlasaicommand.com'), c);
  }
});

test('numbers, names and lists find their place in a sentence', () => {
  const say = translator({
    '{1} tool': '{1} Werkzeug', '{1} tools': '{1} Werkzeuge', '{1} allowed without asking': '{1} ohne Fragen erlaubt', '{1} ask you first': '{1} fragen zuerst', 'Saved: "{1}" is off.': 'Gespeichert: „{1}“ ist aus.',
    'Tools': 'Werkzeuge', 'Nothing is running.': 'Nichts läuft.', 'Atlas is ready.': 'Atlas ist bereit.', 'Connectors': 'Connectors', 'model downloads': 'Modell-Downloads', '{1} and {2}': '{1} und {2}',
  }, 'de');
  assert.equal(say('7 tools allowed without asking, 8 tools ask you first.'), '7 Werkzeuge ohne Fragen erlaubt, 8 Werkzeuge fragen zuerst.');
  assert.equal(say('Atlas is ready. Nothing is running.'), 'Atlas ist bereit. Nichts läuft.');
  assert.equal(say('Nothing is running'), 'Nichts läuft', 'with and without its full stop');
  assert.equal(say('Model downloads, GitHub and connectors'), 'Modell-Downloads, GitHub und Connectors');
  assert.equal(say('Saved: "Tools" is off.'), 'Gespeichert: „Tools“ ist aus.', 'what stands in quotation marks is a name');
  assert.equal(say('Something nobody translated'), null); assert.equal(say('42'), null);
});

test('each language counts in its own way', () => {
  const ru = translator({ '{1} files': { one: '{1} файл', few: '{1} файла', many: '{1} файлов', other: '{1} файла' } }, 'ru');
  assert.deepEqual(['1 files', '3 files', '5 files', '21 files'].map(ru), ['1 файл', '3 файла', '5 файлов', '21 файл']);
  const ja = translator({ '{1} tools': 'ツール{1}件', '{1} off': '{1}件オフ' }, 'ja'); assert.equal(ja('7 tools off'), 'ツール7件オフ'); assert.equal(ja('7 off'), '7件オフ');
  assert.equal(translator({ 'Pauses at {1} °C.': 'يتوقف عند {1} °C.' }, 'ar')('Pauses at 83 °C.'), 'يتوقف عند 83 \u2066°C\u2069.', 'the sign and the letter keep their order');
});

test('the switch, the menu and the days are there in every language', () => {
  for (const c of CODES) {
    const say = own(c);
    for (const en of ['Safety', 'Pause', 'Atlas is ready. Nothing is running.', 'Monday', '12 tools', '2 tools allowed without asking, 3 tools ask you first.']) assert.ok(say(en), `${c}: ${en}`);
  }
});

test('the core hands out the words, and the door only those for guests', async () => {
  const rig = await makeRig(), port = await freePort();
  try {
    const app = await fetch(rig.core.url + '/words/de.json', { headers: { Authorization: 'Bearer ' + rig.core.token } });
    assert.equal(app.status, 200); assert.match(app.headers.get('content-type')!, /json/); assert.equal((await app.json() as any).Safety, load('de').Safety);
    rig.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
    const set = await fetch(rig.core.url + '/api/door', { method: 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'tailscale', port }) });
    const link = (await set.json() as any).link.replace(/\/$/, ''), get = async (p: string) => { const r = await fetch(link + p); await r.arrayBuffer(); return r.status; };
    const page = await (await fetch(link + '/')).text(), base = /(?:src|href)="([^"]*)member-words\.js"/.exec(page); assert.ok(base, 'the page starts its words');
    const from = new URL(base[1], link + '/').pathname;
    assert.equal(await get(from + 'words.js'), 200); assert.equal(await get(from + 'words-de.json'), 200);
    for (const p of ['app.js', 'util.js', 'words/de.json', '..%2Fapp.js', '..%2Fwords%2Fde.json']) assert.equal(await get(from + p), 404, p);
  } finally { await rig.close(); }
});

test('what a screen shows of files that mostly speak to a model is translated, and the rest of them is not', () => {
  const all = pieces();
  for (const t of ['Choose what to ask for', 'That conversation is not there any more.', 'Only a page can be opened here.', 'Send this email from {1} to {2}.', 'Alpaca could not be reached. Try again in a while.', 'Set a reminder: "{1}"']) assert.ok(all.has(t), t);
  assert.ok(!all.has('Words in the subject.'), 'what a tool takes is for the model');
  for (const t of all.keys()) assert.doesNotMatch(t, /^(?:FROM \w|window\.|mg-)|\b(?:find_email|read_email|send_email)\b/);
});
