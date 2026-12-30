// The owner's look of the screens (text size, colours, column widths) stays after Atlas is closed and opened again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, ROOT, type Rig } from './helpers.ts';
import { tooSoon } from '../src/ui/stop-guard.js';
import { GUARDS } from '../src/core/guards.ts';

const auth = (r: Rig) => ({ Authorization: 'Bearer ' + r.core.token, 'Content-Type': 'application/json' });
const put = (r: Rig, body: unknown) => fetch(r.core.url + '/api/screens', { method: 'POST', headers: auth(r), body: JSON.stringify(body) });
const kept = async (r: Rig) => { const t = await (await fetch(r.core.url + '/kept.js', { headers: auth(r) })).text(); return JSON.parse(/^window\.atlasKept = (.*);\n$/s.exec(t)![1]); };

test('text size and the other looks are still there after Atlas starts again on another port', async () => {
  let rig = await makeRig();
  const dir = rig.dir;
  try {
    assert.deepEqual(await kept(rig), {});
    assert.equal((await put(rig, { 'atlas-size': 'small', 'atlas-theme': 'day', 'atlas.split.try': '512' })).status, 200);
    assert.equal((await put(rig, { 'atlas-size': 'larger' })).status, 200);
    assert.equal((await put(rig, { 'atlas-theme': null })).status, 200);
  } finally { await rig.close(); }
  rig = await makeRig({ dir });
  try { assert.deepEqual(await kept(rig), { 'atlas-size': 'larger', 'atlas.split.try': '512' }); } finally { await rig.close(); }
});

test('only the signed-in owner reads or changes the looks, and only looks are taken', async () => {
  const rig = await makeRig();
  try {
    assert.equal((await fetch(rig.core.url + '/kept.js')).status, 401);
    assert.equal((await fetch(rig.core.url + '/api/screens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    for (const bad of [{ 'safety.pin': 'x' }, { 'atlas-size': 5 }, { 'atlas-size': 'small', '__proto__x': 'y' }, [], { 'atlas-size': 'x'.repeat(200_001) }]) assert.equal((await put(rig, bad)).status, 400);
    assert.equal((await put(rig, Object.fromEntries(Array.from({ length: 101 }, (_, i) => ['atlas.n' + i, '1'])))).status, 400);
    assert.deepEqual(await kept(rig), {}, 'a refused request keeps nothing');
  } finally { await rig.close(); }
});

test('no screen uses the storage of the browser, which is lost when the port changes', () => {
  // The page for phones is the exception: its address stays the same, and what it keeps belongs on that phone.
  const dir = path.join(ROOT, 'src', 'ui');
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    if (/\.(js|html)$/.test(f) && !/^member[\\/]/.test(f)) assert.ok(!/\b(local|session)Storage\b/.test(fs.readFileSync(path.join(dir, f), 'utf8')), f);
  }
});

test('every safeguard has its place on the Safeguards tab, and every way to a screen or a setting leads to one that exists', () => {
  const dir = path.join(ROOT, 'src', 'ui'), read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
  const groups = /const GROUPS = \[([\s\S]*?)\n\];/.exec(read('guards.js'))![1];
  const placed = [...groups.matchAll(/ids: \[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/'(\w+)'/g)].map(x => x[1]));
  assert.deepEqual([...placed].sort(), GUARDS.map(g => g.id).sort(), 'each safeguard once');
  // Every address in the screens: an item of the menu, one of its tabs, or one setting on the Settings screen.
  const app = read('app.js'), screens = /const SCREENS = \{([\s\S]*?)\n\};/.exec(app)![1], known = new Set<string>();
  for (const [, name, body] of screens.matchAll(/^ {2}(\w+): \{([\s\S]*?)(?=^ {2}\w+: \{|(?![\s\S]))/gm)) {
    known.add(name);
    for (const [, id] of body.matchAll(/\{ id: '([\w-]+)'/g)) known.add(`${name}/${id}`);
  }
  for (const [, id] of read('settings.js').matchAll(/\bat\('(\w+)'/g)) known.add(`settings/${id}`);
  for (const [, old, now] of /const MOVED = \{([\s\S]*?)\};/.exec(app)![1].matchAll(/'?([\w/-]+)'?: '([\w/-]+)'/g)) { assert.ok(known.has(now), now); known.add(old); }
  assert.ok(known.has('settings/safeguards') && known.has('settings/reach') && known.has('people/limits'));
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js'))) {
    for (const [, to] of read(f).matchAll(/'#\/([\w-]+(?:\/[\w-]+)?)'/g)) assert.ok(known.has(to), `${f}: ${to}`);
  }
  for (const [, to] of read('safety.js').matchAll(/\brow\('([\w/]+)', '[^']+', (?!ask)/g)) assert.ok(known.has(to) || to.startsWith('tidy'), to);
  for (const [, to] of read('settings.js').matchAll(/\bpage\('([\w/]+)'/g)) assert.ok(known.has(to), to);
  // The button that turns a setting on leads to a setting that has a place of its own.
  for (const [, key, id] of /const ON = \{([\s\S]*?)\n\};/.exec(read('page-settings.js'))![1].matchAll(/(\w+): \['[^']+', [^,\]]+(?:, '(\w+)')?\]/g)) assert.ok(known.has(`settings/${id ?? key}`), key);
});

test('the second click of a double-click on Send does not stop the request, and a later one does', () => {
  assert.equal(tooSoon(1000, 1550), true);
  assert.equal(tooSoon(1000, 2300), false);
  const read = (f: string) => fs.readFileSync(path.join(ROOT, 'src', 'ui', f), 'utf8');
  assert.match(read('workspace.js'), /'ask-stop', onclick: e => tooSoon\(st\.ask\.stopSince\)/);
  assert.match(read('try.js'), /async function stopChat\(\) \{[^}]*tooSoon\(chat\.stopSince\)/);
});

test('the Proof screen hands work a model wrote over as a download only, and its buttons keep the keyboard', () => {
  const text = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'proof.js'), 'utf8');
  assert.doesNotMatch(text, /iframe|srcdoc|window\.open|innerHTML|target: *'_blank'|createObjectURL/);
  const links = [...text.matchAll(/h\('a', \{([^}]*)\}/g)].map(m => m[1]).filter(a => !/href: '#\//.test(a));
  assert.equal(links.length, 1); assert.match(links[0], /download: ''/);
  // Whatever draws the screen anew goes through press(), which puts the keyboard at the new heading or back on the button.
  for (const [, how, what] of text.matchAll(/\b(act|press)\([^\n]*?api\(url\(id(?:, '\/(\w+)')?\), \{ method/g)) assert.equal(how, 'press', what);
  assert.doesNotMatch(text, /n\.addEventListener\('focus'/, 'passing the number of tries with Tab does not choose it');
});
