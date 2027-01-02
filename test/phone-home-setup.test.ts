// The set-up and the settings of the home assistant from the owner's phone: what gets through, and what stays on the PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from './helpers.ts';

async function world(t: { after(fn: () => unknown): void }) {
  const rig = await makeRig(); t.after(() => rig.close());
  const ask = (line: string, body?: unknown, ticket?: string): Promise<any> => {
    const [method, at] = line.split(' '), u = new URL('http://x' + at);
    return rig.core.parts.phones.answer(method, u.pathname, async () => body ?? {}, { id: 'a'.repeat(12), name: 'My phone' }, ticket, u.searchParams);
  };
  return { rig, ask };
}
const no = (status: number) => (e: any) => e.status === status;

test('the set-up: answered on the phone, the plan changed, turned on, and taken back', async t => {
  const { rig, ask } = await world(t);
  await ask('POST /pc/home-setup/answer', { id: 'chores', value: { what: ['bins'], binsDays: [2], binsAt: '19:00' } });
  const v = await ask('GET /pc/home-setup'); assert.equal(v.plan.length, 1); assert.equal(v.counts.done, 1);
  await ask('POST /pc/home-setup/item', { id: v.plan[0].id, at: '18:30', days: [3] });
  const done = await ask('POST /pc/home-setup/go', {}); assert.equal(done.results[0].ok, true);
  assert.match(JSON.stringify(rig.core.parts.reminders.open('owner')), /Put the bins out/);
  await ask('POST /pc/home-setup/undo', {}); assert.equal(rig.core.parts.reminders.open('owner').length, 0);
  assert.equal(Object.keys((await ask('POST /pc/home-setup?as=delete', {})).answers).length, 0);
  // Without a town and the internet it is said what is missing, so that the page can offer it.
  await assert.rejects(ask('POST /pc/home-setup/town', { town: 'Austin' }), no(409));
});

test('the settings: the town and the voice are changed, keys, limits and the model that listens are not', async t => {
  const { rig, ask } = await world(t);
  const s = await ask('POST /pc/home/settings', { town: 'Austin', zip: '78701' });
  assert.deepEqual(s, { place: { town: 'Austin', zip: '78701' }, calendars: [], mailboxes: [] }); assert.deepEqual(await ask('GET /pc/home/settings'), s);
  for (const b of [{ cap: 9999, kind: 'web' }, { town: 'Waco', cap: 1 }, []]) await assert.rejects(ask('POST /pc/home/settings', b), no(403));
  assert.equal((await ask('GET /pc/home/settings')).place.town, 'Austin');
  const v = await ask('POST /pc/home-voice/settings', { aloud: true, speed: 1.2 }); assert.equal(v.settings.aloud, true); assert.equal(v.settings.speed, 1.2);
  assert.deepEqual(Object.keys(v).sort(), ['hears', 'settings', 'speakers', 'speaks', 'speeds']);
  for (const b of [{ brain: '' }, { voice: 'x' }, { alone: true }]) await assert.rejects(ask('POST /pc/home-voice/settings', b), no(403));
  for (const a of ['get', 'get/remove', 'talker/get', 'turn']) await assert.rejects(ask('POST /pc/home-voice/' + a, {}), no(404), a);
  rig.core.safety.setPin('4071'); await assert.rejects(ask('POST /pc/home/settings', { town: 'Waco' }), no(423));
});

test('what Atlas sees is not sent to another model from a phone, and a chat must be a private one', async t => {
  const { ask } = await world(t);
  const { eye } = await ask('POST /pc/home-checkins/eye', { on: true, every: 120, from: 7, to: 22 }); assert.deepEqual([eye.on, eye.every, eye.from, eye.to], [true, 120, 7, 22]);
  await assert.rejects(ask('POST /pc/home-checkins/eye', { brainId: 'x', sent: true }), no(403));
  await assert.rejects(ask('POST /pc/home-checkins/chat', { space: 'matrix:!nobody' }), no(400));
  const { brief } = await ask('POST /pc/home-checkins/brief', { on: true, at: '06:45', days: [1, 2], also: null }); assert.equal(brief.at, '06:45'); assert.deepEqual(brief.days, [1, 2]);
});

test('memories are kept, changed and deleted, and nothing is told about those of others', async t => {
  const { ask } = await world(t);
  const a = await ask('POST /pc/home-memory', { text: 'The bins go out on Tuesday' }); assert.deepEqual(Object.keys(a).sort(), ['had', 'mine', 'most']);
  const { id } = a.mine[0];
  assert.equal((await ask(`POST /pc/home-memory/${id}?as=patch`, { text: 'The bins go out on Monday' })).mine[0].text, 'The bins go out on Monday');
  assert.equal((await ask(`POST /pc/home-memory/${id}?as=delete`, {})).mine.length, 0);
  await assert.rejects(ask('POST /pc/home-memory/delete-all', { userId: 'owner' }), no(404));
});
