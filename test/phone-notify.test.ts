// What Atlas tells the owner's phone by itself: reminders, the summary of the day and what it keeps an eye on, and the quiet hours.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from './helpers.ts';
import { quietEnd, quietHours, setQuiet } from '../src/core/quiet.ts';

const at = (d: number, h: number, mi = 0) => new Date(2027, 0, d, h, mi).getTime(), MIN = 60_000;
const no = (status: number) => (e: any) => e.status === status;
async function world(t: { after(fn: () => unknown): void }, start = at(4, 12)) {
  const rig = await makeRig(), { core } = rig, { phones, reminders } = core.parts, w = { now: start }; t.after(() => rig.close());
  phones.now = () => w.now; reminders.setClock(() => w.now);
  const ask = (line: string, body?: unknown, ticket?: string): Promise<any> => {
    const [method, to] = line.split(' '), u = new URL('http://x' + to);
    return phones.answer(method, u.pathname, async () => body ?? {}, { id: 'a'.repeat(12), name: 'My phone' }, ticket, u.searchParams);
  };
  const news = (since = 0) => ask(`GET /news?since=${since}`);
  /** A reminder that comes due one minute from now. */
  const due = (who: string, b: any) => { const r = reminders.create(who, { inMinutes: 1, ...b }); w.now += MIN; reminders.tick(); return r; };
  return { core, w, ask, news, due, phones, reminders };
}

test('when it is quiet: over midnight, within a day, and never with two equal times', async t => {
  const { core } = await world(t), q = { on: true, from: '22:00', until: '07:00' };
  assert.equal(quietEnd(q, at(4, 21, 59)), 0); assert.equal(quietEnd(q, at(4, 22)), at(5, 7)); assert.equal(quietEnd(q, at(5, 6, 59)), at(5, 7)); assert.equal(quietEnd(q, at(5, 7)), 0);
  assert.equal(quietEnd({ ...q, on: false }, at(4, 23)), 0);
  const noon = { on: true, from: '13:00', until: '14:30' }; assert.equal(quietEnd(noon, at(4, 14, 29)), at(4, 14, 30)); assert.equal(quietEnd(noon, at(4, 12, 59)), 0); assert.equal(quietEnd(noon, at(4, 14, 30)), 0);
  assert.deepEqual(quietHours(core.store), { on: false, from: '22:00', until: '07:00' });
  for (const bad of [null, [], {}, { on: 'yes' }, { from: '24:00' }, { from: '7:00' }, { from: '07:00' }, { other: 1 }]) assert.throws(() => setQuiet(core.store, bad), no(400), JSON.stringify(bad));
  core.store.setSetting('quiet.hours', 'broken'); assert.equal(quietHours(core.store).on, false);
});

test('a reminder that is due is told once, and only to whom it is for', async t => {
  const { news, due, core, reminders } = await world(t);
  const r = due('owner', { text: 'Water\nthe plants' }), n = await news(); assert.equal((await news(n.at)).told.length, 0);
  assert.deepEqual(n.told.map(({ at: _, ...x }: any) => x), [{ id: r.id, kind: 'reminder', title: 'Reminder', text: 'Water the plants', buttons: true }]); assert.deepEqual(n.done, []); assert.equal(n.quiet, false);
  assert.deepEqual((await news(n.at)).told, []);
  // In the same moment as the last answer: it still counts as later.
  const next = reminders.create('owner', { text: 'Second', inMinutes: 1 }); core.parts.phones.reminded({ reminder: next, late: false, dueAt: next.dueAt }); assert.deepEqual((await news(n.at)).told.map((x: any) => x.text), ['Second']);
  // What others asked for, and what the owner set for others, is not for this phone.
  const words = async () => (await news()).told.map((x: any) => x.text);
  for (const [userId, forId] of [['ann', null], ['owner', 'ann'], ['ann', 'room']]) core.parts.phones.reminded({ reminder: { ...next, id: 'a'.repeat(12), userId, forId, text: 'Not yours' }, late: false, dueAt: 0 });
  assert.ok(!(await words()).includes('Not yours'));
  core.parts.phones.reminded({ reminder: { ...next, id: 'b'.repeat(12), userId: 'ann', forId: 'owner', text: 'From Ann' }, late: false, dueAt: 0 }); assert.ok((await words()).includes('From Ann'));
  reminders.remove(r.id); assert.ok(!(await words()).includes('Water the plants'), 'deleted words are told to nobody');
});

test('the buttons: ten minutes later, and done. One that repeats keeps its times', async t => {
  const { news, due, ask, reminders, w, core } = await world(t), open = () => reminders.open('owner');
  const r = due('owner', { text: 'Water the plants' }); assert.equal(open().length, 0);
  await ask(`POST /told/${r.id}`, { later: true }); assert.deepEqual(open().map((x: any) => [x.id, x.dueAt]), [[r.id, w.now + 10 * MIN]]); await assert.rejects(ask(`POST /told/${r.id}`, { later: true }), no(404));
  w.now += 10 * MIN; reminders.tick(); assert.equal((await news()).told.length, 1); await ask(`POST /told/${r.id}`, { later: false }); assert.equal(open().length, 0); assert.equal((await news()).told.length, 0);
  const daily = due('owner', { text: 'Feed the cat', repeat: 'daily' }), [{ dueAt }] = open();
  await ask(`POST /told/${daily.id}`, { later: true }); assert.deepEqual(open().map((x: any) => [x.repeat, x.dueAt]), [['none', w.now + 10 * MIN], ['daily', dueAt]]);
  for (const x of open()) reminders.remove(x.id);
  // Told ahead of time and done already: it is not told again at its time.
  const early = reminders.create('owner', { text: 'Dentist', inMinutes: 120, ahead: 'minutes:60' }); w.now += 60 * MIN; reminders.tick(); assert.match((await news()).told[0].text, /^Dentist\nAhead of time: this is for /);
  await ask(`POST /told/${early.id}`, { later: false }); assert.equal(open().length, 0);
  // With a PIN there are no buttons, and the way behind them is closed too.
  const last = due('owner', { text: 'Lock the door' }); core.safety.setPin('4071'); assert.equal((await news()).told[0].buttons, undefined);
  await assert.rejects(ask(`POST /told/${last.id}`, { later: true }), no(423)); await assert.rejects(ask(`POST /told/${'f'.repeat(12)}`, { later: true }), no(423));
  const { ticket } = await ask('POST /unlock', { pin: '4071' }); await assert.rejects(ask(`POST /told/${last.id}`, {}, ticket), no(400)); await ask(`POST /told/${last.id}`, { later: true }, ticket); assert.equal(open().length, 1);
});

test('the summary and what Atlas keeps an eye on are told when they came by themselves', async t => {
  const { news, core } = await world(t), C = core.parts.checkins;
  C.brief = async () => 'Good morning\n\nWeather\nSunny\nWarm\n\nReminders\nCall Sam';
  await C.briefNow(); assert.equal((await news()).told.length, 0, 'asked for at the PC');
  await C.briefNow(0, 'summary'); await C.briefNow(0, 'summary');
  const [s, ...more] = (await news()).told; assert.equal(more.length, 0, 'the newest takes the place of the one before'); assert.deepEqual([s.kind, s.title, s.text], ['summary', 'Your summary is here', 'Weather Sunny\nReminders Call Sam']);
  C.look = async () => 'You wanted to know:\n- Rain is coming at 3 PM'; C.add('rain'); C.setEye({ on: true }); await C.lookQuietly(); await C.lookQuietly();
  assert.deepEqual((await news(s.at)).told.map((x: any) => [x.kind, x.title, x.text]), Array.from({ length: 2 }, () => ['eye', 'Something you wanted to know', 'Rain is coming at 3 PM']));
});

test('in the quiet hours all but reminders waits, and nothing is lost', async t => {
  const { news, due, ask, phones, w, core } = await world(t, at(4, 21)), before = (await news()).at;
  const v = await ask('POST /pc/home-checkins/quiet', { on: true }); assert.deepEqual(v.quiet, { on: true, from: '22:00', until: '07:00' });
  assert.ok(core.store.get('SELECT 1 AS x FROM change_log WHERE what = ?', 'setting quiet.hours'), 'it stands in the list of changes');
  w.now = at(4, 23); phones.happened('job', 'Herbs for a balcony', true); phones.say('eye', 'Something you wanted to know', ['Rain']); phones.say('summary', 'Your summary is here', ['Old']); phones.say('summary', 'Your summary is here', ['New']);
  const r = due('owner', { text: 'Take the pill' }), n = await news(before); assert.equal(n.quiet, true); assert.deepEqual(n.done, []); assert.deepEqual(n.told.map((x: any) => x.id), [r.id]);
  w.now = at(5, 7); let rang = 0; phones.on('news', () => { rang++; }); phones.wake(); assert.equal(rang, 3);
  const m = await news(n.at); assert.equal(m.quiet, false); assert.deepEqual(m.done.map((x: any) => x.id), ['job']); assert.deepEqual(m.told.map((x: any) => x.text), ['Rain', 'New']);
  assert.deepEqual((await news(m.at)).told, []);
  // Switched off in the middle of the night: what waited comes at once.
  w.now = at(5, 23); phones.happened('two', 'Bread', true); assert.equal((await news(m.at)).done.length, 0); await ask('POST /pc/home-checkins/quiet', { on: false }); assert.deepEqual((await news(m.at)).done.map((x: any) => x.id), ['two']);
});

test('in the quiet hours the PC reads only reminders aloud by itself', async t => {
  const { core } = await world(t), two = (n: number) => String(n).padStart(2, '0'), clock = (ms: number) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
  const turn = async (id: string) => (await (await fetch(core.url + '/api/home-voice/turn', { method: 'POST', headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })).json() as any).mine;
  assert.equal(await turn('line-1'), true); setQuiet(core.store, { on: true, from: clock(Date.now() - 60 * MIN), until: clock(Date.now() + 60 * MIN) });
  assert.equal(await turn('line-2'), false); assert.equal(await turn('rem-abc:1:0'), true);
  // A reminder from the Home chat is read as a line there.
  core.parts.reminders.setClock(() => Date.now()); core.parts.reminders.create('owner', { text: 'Tea', inMinutes: 1, space: 'home:pc' }); core.parts.reminders.setClock(() => Date.now() + 61_000); core.parts.reminders.tick(); assert.equal(await turn('line-3'), true);
});
