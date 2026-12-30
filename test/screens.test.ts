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

test('every safeguard has its place on the Safety screen, and every way there leads to a tab that exists', () => {
  const dir = path.join(ROOT, 'src', 'ui'), read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8');
  const groups = /const GROUPS = \[([\s\S]*?)\n\];/.exec(read('guards.js'))![1];
  const placed = [...groups.matchAll(/ids: \[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/'(\w+)'/g)].map(x => x[1]));
  assert.deepEqual([...placed].sort(), GUARDS.map(g => g.id).sort(), 'each safeguard once');
  const tabs = [.../id: '(\w*)', key: 'safety/g[Symbol.matchAll](read('app.js'))].map(m => m[1]);
  assert.ok(tabs.length > 1);
  for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js'))) {
    for (const [, id] of read(f).matchAll(/'#\/safety\/(\w+)'/g)) assert.ok(tabs.includes(id), `${f}: ${id}`);
  }
  for (const [, id] of read('safety.js').matchAll(/\brow\('(\w+)', '[^']+', (?!ask)/g)) assert.ok(tabs.includes(id) || id.startsWith('tidy'), id);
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
