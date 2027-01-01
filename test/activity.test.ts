// The Activity screen: it reads on past the newest rows, counts every day whole, and narrows by words, by what failed and by person.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeRig } from './helpers.ts';
import { joined } from '../src/ui/activity.js';

test('the record of activity is read page by page, with the whole count of each day', async () => {
  const rig = await makeRig();
  try {
    const noon = new Date(); noon.setHours(12, 0, 0, 0); noon.setDate(noon.getDate() - 1);
    rig.core.store.run("INSERT INTO users (id, name, role, priority) VALUES ('maya', 'Maya', 'member', 3)");
    const add = (id: string, at: number, user = 'owner', result = 'ok', detail = '', kind = 'text') => rig.core.store.run(
      'INSERT INTO usage (job_id, at, user_id, space, kind, brain_id, brain_name, rig, place, tokens_in, tokens_out, pictures, wait_ms, run_ms, result, detail, pauses, cost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, at, user, 'dashboard', kind, 'b', 'Writer 9B', 'PC', 'on this PC', 1, 1, 0, 0, 1, result, detail, 0, 0);
    // All at the same moment in pairs, so that a page that ends between two of them loses neither.
    for (let i = 0; i < 620; i++) add('j' + String(i).padStart(4, '0'), noon.getTime() - Math.floor(i / 2) * 1000, i % 10 ? 'owner' : 'maya');
    add('bad', noon.getTime() + 1000, 'maya', 'failed', 'The disk is 100% full', 'image');
    const get = async (q: string) => { const r = await fetch(rig.core.url + '/api/activity' + q, { headers: { Authorization: 'Bearer ' + rig.core.token } }); assert.equal(r.status, 200); return r.json() as Promise<any>; };
    const seen = new Set<string>();
    let before = '';
    for (let n = 0; n < 10; n++) {
      const out = await get(`?counts=1&limit=100${before ? `&before=${encodeURIComponent(before)}` : ''}`);
      assert.equal(out.total, 621);
      assert.deepEqual(Object.values(out.days), [621]);
      if (!out.rows.length) break;
      for (const r of out.rows) { assert.ok(!seen.has(r.jobId)); seen.add(r.jobId); }
      before = `${out.rows.at(-1).at}:${out.rows.at(-1).jobId}`;
    }
    assert.equal(seen.size, 621);
    const total = async (q: string) => (await get('?counts=1' + q)).total;
    assert.equal(await total('&result=failed'), 1);
    assert.equal(await total('&user=maya'), 63);
    assert.equal(await total('&find=' + encodeURIComponent('100% FULL')), 1);
    assert.equal(await total('&find=' + encodeURIComponent('9% disk')), 0, 'a percent sign is a percent sign');
    assert.equal(await total('&find=maya+picture'), 1);
    assert.equal(await total('&find=' + encodeURIComponent("' OR 1=1 --")), 0);
    assert.deepEqual((await get('?counts=1&result=failed')).people.map((p: any) => p.name), ['Maya', 'Owner'], 'the choice of persons stays whole');
    assert.equal((await get('?limit=5')).length, 5, 'without counts it answers the plain list as before');
    assert.equal((await fetch(rig.core.url + '/api/activity?counts=1')).status, 401);
  } finally { await rig.close(); }
});

test('new rows are put above the older ones that were read before', () => {
  const row = (n: number) => ({ jobId: 'j' + n, at: n });
  const ids = (l: any[]) => l.map(r => r.at);
  assert.deepEqual(ids(joined([row(9), row(8), row(7)], [row(8), row(7), row(6), row(5)], 5)), [9, 8, 7, 6, 5]);
  assert.deepEqual(ids(joined([row(9), row(8)], [row(3), row(2)], 9)), [9, 8], 'with a gap between them the older ones go');
  assert.deepEqual(ids(joined([row(2)], [row(2), row(1)], 1)), [2], 'rows that were deleted go');
  assert.deepEqual(ids(joined([], [row(2)], 0)), []);
});

test('the search of the Settings screen knows ordinary words', () => {
  const text = fs.readFileSync(new URL('../src/ui/settings.js', import.meta.url), 'utf8').toLowerCase();
  for (const w of ['color', 'theme', 'dark', 'light', 'font', 'text size', 'password', 'pin', 'update', 'notification', 'privacy', 'storage', 'language', 'startup', 'microphone']) assert.ok(text.includes(w), w);
  assert.doesNotMatch(text, /colour/);
  const ids = [...text.matchAll(/\b(?:at|page)\('([\w/-]+)'/g)].map(m => m[1]), also = /const also = \{([\s\S]*?)\n\};/.exec(text)![1];
  for (const [, id] of also.matchAll(/^ {2}'?([\w/-]+)'?: '/gm)) assert.ok(ids.includes(id), id);
});
