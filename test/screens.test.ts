// The owner's look of the screens (text size, colours, column widths) stays after Atlas is closed and opened again.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, ROOT, type Rig } from './helpers.ts';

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
  const dir = path.join(ROOT, 'src', 'ui');
  for (const f of fs.readdirSync(dir, { recursive: true }) as string[]) {
    if (/\.(js|html)$/.test(f)) assert.ok(!/\b(local|session)Storage\b/.test(fs.readFileSync(path.join(dir, f), 'utf8')), f);
  }
});
