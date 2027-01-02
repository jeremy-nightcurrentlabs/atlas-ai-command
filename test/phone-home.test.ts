// The Home page of the owner's phone: what it may ask for of reminders, devices, routines and the talk (src/core/phone-desk/home.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, until, type Rig } from './helpers.ts';

const phone = { id: 'a'.repeat(12), name: 'My phone', addedAt: 0, lastUsed: 0 };
function asker(rig: Rig) {
  return (ask: string, body?: unknown, ticket?: string): Promise<any> => {
    const [method, at] = ask.split(' '), u = new URL('http://x' + at);
    return rig.core.parts.phones.answer(method, u.pathname, async () => body ?? {}, phone, ticket, u.searchParams);
  };
}
async function open(t: { after(fn: () => unknown): void }) { const rig = await makeRig(); t.after(() => rig.close()); return { rig, ask: asker(rig) }; }
const no = (status: number) => (e: any) => e.status === status;

test('a phone sees and changes only reminders of the owner', async t => {
  const { rig, ask } = await open(t), { core } = rig, rem = core.parts.reminders;
  const sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person;
  const theirs = rem.create(sam.id, { text: 'A secret of Sam', inMinutes: 5 }), forOwner = rem.create(sam.id, { text: 'Call Sam back', inMinutes: 6, forId: 'owner' });
  const mine = await ask('POST /pc/reminders', { text: 'Water the plants', inMinutes: 7 });
  const seen = await ask('GET /pc/reminders'); assert.deepEqual(seen.reminders.map((r: any) => r.text), ['Call Sam back', 'Water the plants']); assert.ok(!JSON.stringify(seen).includes('secret'));
  for (const [a, b] of [['PATCH', { text: 'x' }], ['DELETE', {}]] as const) await assert.rejects(ask(`POST /pc/reminders/${theirs.id}?as=${a.toLowerCase()}`, b), no(404));
  await assert.rejects(ask(`POST /pc/reminders/${theirs.id}/done`, {}), no(404)); await assert.rejects(ask('POST /pc/reminders/0123456789ab/undo', {}), no(404));
  for (const b of [{ userId: sam.id }, { forId: sam.id }, { forId: 'room' }, { space: 'matrix:!x' }]) await assert.rejects(ask('POST /pc/reminders', { text: 'x', inMinutes: 5, ...b }), no(403));
  await ask(`POST /pc/reminders/${forOwner.id}/done`, {}); assert.equal((await ask(`POST /pc/reminders/${mine.id}/done`, {})).done, true);
  assert.equal((await ask(`POST /pc/reminders/${mine.id}/undo`, {})).done, false); assert.equal(rem.open(sam.id).length, 1, 'the one of Sam is still waiting');
  rem.setClock(() => Date.now() + 3_600_000); rem.tick(); assert.ok(!JSON.stringify(await ask('GET /pc/reminders')).includes('secret'), 'nor when it was told');
});

test('the talk comes without what the rooms, games and people hold, and can be begun anew and brought back', async t => {
  const { ask } = await open(t);
  await ask('POST /pc/home/say', { text: 'put milk on the shopping list' });
  await until(async () => (await ask('GET /pc/home')).talk.length > 1);
  const v = await ask('GET /pc/home'); assert.deepEqual(Object.keys(v).sort(), ['internet', 'now', 'talk', 'typing', 'zone']); assert.equal(v.zone, Intl.DateTimeFormat().resolvedOptions().timeZone);
  assert.equal(v.talk[0].from, 'you'); assert.match(v.talk[1].text, /milk/); assert.deepEqual(v.talk[1].files, []);
  const lists = await ask('GET /pc/home-lists'); assert.match(JSON.stringify(lists), /milk/);
  await assert.rejects(ask(`GET /pc/home?picture=${v.talk[1].id}`), no(404)); await assert.rejects(ask('GET /pc/home?picture=../x'), no(404));
  await ask('POST /pc/home/clear', {}); assert.equal((await ask('GET /pc/home')).talk.length, 0);
  await ask('POST /pc/home/clear/undo', {}); assert.equal((await ask('GET /pc/home')).talk.length, v.talk.length);
});

test('the phone gets a picture of the talk by the number of its line', async t => {
  const { rig, ask } = await open(t), png = Buffer.from('iVBORw0KGgo=', 'base64');
  // The PC's own answer holds the talk itself, so a line can be put there.
  const pc = await rig.core.local!('GET', new URL('http://127.0.0.1/api/home'), { headers: {} } as any, {} as any) as any;
  pc.out.talk.push({ id: 7, from: 'atlas', text: 'A rose', at: 1, picture: `data:image/png;base64,${png.toString('base64')}` }, { id: 8, from: 'atlas', text: '', at: 2, picture: '/api/pictures/gone.png', made: '../../gone' });
  const line = (await ask('GET /pc/home')).talk.find((l: any) => l.id === 7); assert.equal(line.picture, true); await assert.rejects(ask('GET /pc/home?picture=8'), no(404));
  assert.equal((await ask(`GET /pc/home?picture=${line.id}`)).picture, `data:image/png;base64,${png.toString('base64')}`);
});

test('devices: no address, no hidden ones. What guards the home has to be agreed to', async t => {
  const { rig, ask } = await open(t), sm = rig.core.parts.devices, told: unknown[] = [];
  const d = (id: string, kind: string, use: string, guarded = false) => ({ id, kind, name: id, area: '', use, guarded, state: 'off', on: false, reachable: true, dims: false, pct: null, target: null, step: null });
  const all = [d('light.a', 'light', 'use'), d('lock.b', 'lock', 'use', true), d('light.c', 'light', 'hidden'), d('switch.d', 'switch', 'look')];
  Object.assign(sm, { ready: () => true, address: () => 'http://10.1.2.3:8123', look: async () => all, devices: () => all, tell: async (...x: unknown[]) => { told.push(x); } });
  const v = await ask('GET /pc/home-devices'); assert.deepEqual(v.devices.map((x: any) => x.id), ['light.a', 'lock.b', 'switch.d']); assert.ok(!JSON.stringify(v).includes('10.1.2.3') && !JSON.stringify(v).includes('light.c'));
  const after = await ask('POST /pc/home-devices/set', { id: 'light.a', op: 'on' }); assert.equal(told.length, 1); assert.ok(!JSON.stringify(after).includes('10.1.2.3'));
  await assert.rejects(ask('POST /pc/home-devices/set', { id: 'lock.b', op: 'unlock' }), no(409)); await assert.rejects(ask('POST /pc/home-devices/set', { id: 'light.c', op: 'on' }), no(404)); await assert.rejects(ask('POST /pc/home-devices/set', { id: 'switch.d', op: 'on' }), no(403)); assert.equal(told.length, 1);
  // Without a PIN anybody who holds the phone could open the door, also by saying yes in the talk. Locking is always possible.
  await assert.rejects(ask('POST /pc/home-devices/set', { id: 'lock.b', op: 'unlock', sure: true }), no(403)); await assert.rejects(ask('POST /pc/home/say', { text: '.device yes' }), no(403)); assert.equal(told.length, 1);
  await ask('POST /pc/home-devices/set', { id: 'lock.b', op: 'lock', sure: true }); assert.equal(told.length, 2);
  rig.core.safety.setPin('4071'); const { ticket } = await ask('POST /unlock', { pin: '4071' }); await ask('POST /pc/home-devices/set', { id: 'lock.b', op: 'unlock', sure: true }, ticket); assert.equal(told.length, 3);
  for (const a of ['GET /pc/home-devices/use', 'POST /pc/home-devices/use', 'POST /pc/home-devices/test', 'POST /pc/home-devices?as=delete']) await assert.rejects(ask(a, {}), no(404));
});

test('routines are written and switched, but who else may run one is for the PC', async t => {
  const { ask } = await open(t), r = await ask('POST /pc/home-routines', { name: 'tidy up', steps: '1. Say what to tidy.' });
  await assert.rejects(ask('POST /pc/home-routines', { name: 'two', steps: '1. x', who: 'all' }), no(403)); await assert.rejects(ask(`POST /pc/home-routines/${r.id}?as=patch`, { who: 'all' }), no(403));
  assert.equal((await ask(`POST /pc/home-routines/${r.id}?as=patch`, { on: false })).on, false); assert.equal((await ask('GET /pc/home-routines')).routines[0].who, 'me');
});
