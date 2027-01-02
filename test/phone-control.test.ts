// The Control page of the owner's phone: what it may ask the PC, and what it is never told (src/core/phone-desk/control.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir, type Rig } from './helpers.ts';
import { pairs } from '../src/core/phone-desk/control.ts';

/** A phone that was let in, asking through the same code as at the door. */
function phoneOf(rig: Rig) {
  const phones = rig.core.parts.phones, phone = { id: 'a'.repeat(12), name: 'My phone', addedAt: 0, lastUsed: 0 };
  return (ask: string, body?: unknown, ticket?: string) => { const [method, at] = ask.split(' '), u = new URL('http://x/pc' + at); return phones.answer(method, u.pathname, async () => body ?? {}, phone, ticket, u.searchParams); };
}
async function open(t: { after(fn: () => unknown): void }) { const rig = await makeRig(); t.after(() => rig.close()); return { rig, core: rig.core as any, ask: phoneOf(rig) }; }
const no = (status: number) => (e: any) => e.status === status;
const PRINT = 'scrypt-mark-of-the-pin';
function use(core: any, id: string, user: string, kind: string, result: string, detail: string) {
  core.store.run('INSERT INTO usage (job_id, at, user_id, space, kind, brain_id, brain_name, rig, place, tokens_in, tokens_out, pictures, wait_ms, run_ms, result, detail, pauses, cost) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, Date.now(), user, 'x', kind, 'b', 'Model', 'PC', 'this PC', 1, 1, 0, 0, 1, result, detail, 0, 0);
}

test('models are told without their files, addresses and keys, and only one that writes can be the usual one', async t => {
  const { rig, core, ask } = await open(t), b = core.brains.list()[0] ?? null;
  const { models } = await ask('GET /models'); assert.equal(models.length, core.brains.list().length);
  assert.ok(!/config|"url"|"args"|"file"|apiKey|127\.0\.0\.1/.test(JSON.stringify(models)));
  for (const id of ['nothing', 7, undefined]) await assert.rejects(ask('POST /models/usual', { id }), no(400));
  const writer = core.brains.list().find((x: any) => x.caps.text); if (writer) { await ask('POST /models/usual', { id: writer.row.id }); assert.equal((await ask('GET /models')).usual, writer.row.id); }
  rig.core.safety.setPin('4071'); await assert.rejects(ask('POST /models/usual', { id: '' }), no(423));
  assert.ok(b === null || typeof b.row.id === 'string');
});

test('records: no value of a setting, and no word about what other people did', async t => {
  const { core, ask } = await open(t);
  core.store.run('INSERT INTO change_log (at, who, what, before, after) VALUES (?,?,?,?,?)', Date.now(), 'owner', 'setting channels.defaultBrain', PRINT, PRINT);
  const c = await ask('GET /changes'); assert.ok(c.changes.length); assert.ok(!JSON.stringify(c).includes(PRINT)); assert.deepEqual(Object.keys(c.changes[0]).sort(), ['at', 'id', 'what', 'who']);
  use(core, 'mine', 'owner', 'text', 'failed', 'own reason'); use(core, 'theirs', 'ann', 'text', 'failed', 'their reason');
  const out = JSON.stringify(await ask('GET /activity?counts=1')); assert.match(out, /own reason/); assert.ok(!out.includes('their reason'));
});

test('pictures: only those of the owner', async t => {
  const { core, ask } = await open(t), dir = path.join(core.paths.spaces, 'dashboard', 'pictures'); fs.mkdirSync(dir, { recursive: true });
  for (const id of ['mine', 'theirs']) { fs.writeFileSync(path.join(dir, `${id}.png`), 'png'); use(core, id, id === 'mine' ? 'owner' : 'ann', 'image', 'ok', ''); }
  assert.deepEqual((await ask('GET /pictures')).pictures.map((p: any) => p.id), ['mine']); assert.equal((await ask('GET /pictures/mine')).type, 'image/png');
  await assert.rejects(ask('GET /pictures/theirs'), no(404)); await assert.rejects(ask('POST /pictures/theirs/keep'), no(404));
});

test('conversations are found and read, and one of a workspace that is gone is not', async t => {
  const { core, ask } = await open(t), kept = core.parts.talks, dir = tmpDir('control'), ws = core.workspaces.add(dir, true, 'Garden');
  kept.put('a'.repeat(12), 'try', [{ role: 'you', text: 'About moss' }, { role: 'atlas', text: 'Rake it.' }]); kept.put('b'.repeat(12), `ws:${ws.id}`, [{ role: 'you', text: 'Count' }, { role: 'atlas', text: 'Three.' }]); kept.put('c'.repeat(12), 'ws:0123456789ab', [{ role: 'you', text: 'Gone' }]);
  const all = await ask('GET /talks'); assert.deepEqual(all.list.map((x: any) => x.id[0]).sort(), ['a', 'b']); assert.ok(!JSON.stringify(all).includes(dir));
  assert.deepEqual((await ask('GET /talks?find=moss')).list.map((x: any) => x.id[0]), ['a']);
  const one = await ask(`GET /talks/${'a'.repeat(12)}`); assert.equal(one.turns[0].a, 'Rake it.');
  await assert.rejects(ask(`GET /talks/${'c'.repeat(12)}`), no(404)); await assert.rejects(ask('GET /talks/nothing'), no(404));
});

test('questions and answers are put together, also where one of them is missing', () => {
  assert.deepEqual(pairs([{ role: 'atlas', text: 'Good morning' }, { role: 'you', text: 'Hi' }, { role: 'atlas', text: 'One' }, { role: 'atlas', text: 'Two' }, { role: 'you', text: 'And?' }] as any), [{ q: '', a: 'Good morning' }, { q: 'Hi', a: 'One\n\nTwo' }, { q: 'And?', a: '' }]);
});

test('from a phone: the automatic stop stays on, no email goes out without a PIN, and nothing unseen is touched', async t => {
  const { core, ask } = await open(t);
  await assert.rejects(ask('POST /heat', { gpu: { auto: false } }), no(403)); assert.equal(core.heat.limits().gpu.auto, true);
  await assert.rejects(ask('POST /email/drafts/1/send', { print: 'x' }), no(403)); core.safety.setPin('4071'); await assert.rejects(ask('POST /email/drafts/1/send', { print: 'x' }), no(423));
  for (const a of ['resume', 'restore', 'leave']) await assert.rejects(ask(`POST /tasks/nothing/${a}`), no(404));
  for (const a of ['go', 'again', 'stop']) await assert.rejects(ask(`POST /flows/nothing/${a}`), no(404));
});

test('a new version is installed only when nobody is needed at the PC', async t => {
  const { core, ask } = await open(t), u = core.parts.updates; let did = 0; u.install = async () => { did++; return u.view(); };
  u.kind = 'deb'; await assert.rejects(ask('POST /updates/install'), no(403));
  u.kind = 'setup'; core.jobs.live.set('x', { id: 'x', state: 'running' }); await assert.rejects(ask('POST /updates/install'), no(409)); core.jobs.live.delete('x'); assert.equal(did, 0);
  await ask('POST /updates/install'); assert.equal(did, 1);
  u.problem = 'EACCES: /home/you/Downloads/atlas.deb'; const v = await ask('GET /updates'); assert.ok(!('line' in v) && !JSON.stringify(v).includes('/home/ann'));
});
