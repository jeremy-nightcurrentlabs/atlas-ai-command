// Reminders and scheduled requests. The clock is a pretend one, so nothing here waits for real time to pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, tmpDir, until } from './helpers.ts';
import { Conversations } from '../src/core/channels/conversations.ts';
import { nextDue, parseLocal, plainWhen, localIso } from '../src/core/reminders.ts';

const J = { 'Content-Type': 'application/json' };
const api = (rig: any) => async (p: string, body?: unknown, method?: string, ticket?: string) => {
  const r = await fetch(rig.core.url + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const ctx = (userId = 'owner', space = 'dashboard') => ({ userId, isOwner: userId === 'owner', space, signal: new AbortController().signal });
const MIN = 60_000, DAY = 86_400_000;
let n = 0;
const use = (rig: any, name: string, args: any, c = ctx()) => rig.core.tools.call({ id: String(++n), name, args }, c);
const join = async (rig: any, name: string, groupId?: string) => (await rig.core.people.accept(rig.core.people.invite({ name, groupId }).code)).person;
/** A pretend clock the test moves by hand. */
function clock(rig: any, start = Date.now()) { const c = { t: start }; rig.core.parts.reminders.setClock(() => c.t); return c; }

test('a reminder a brain sets for a person fires when its time comes, and reaches a listener with that person and place', async () => {
  const rig = await makeRig(); const R = rig.core.parts.reminders;
  try {
    const c = clock(rig);
    const sam = await join(rig, 'Sam');
    const got: any[] = []; R.onDue((x: any) => got.push(x));
    const set = await use(rig, 'set_reminder', { text: 'Water the tomatoes', inMinutes: 20 }, ctx(sam.id, 'chat:garden-room'));
    assert.equal(set.ok, true, set.text);
    assert.ok(set.text.includes(`Reminder set for ${plainWhen(c.t + 20 * MIN)}`), set.text);
    assert.match(set.text, /set for (Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day \d{1,2} [A-Z][a-z]+ \d{4} at \d\d:\d\d/);
    R.tick(); assert.equal(got.length, 0, 'not before its time');
    c.t += 19 * MIN; R.tick(); assert.equal(got.length, 0);
    c.t += MIN + 1000; R.tick();
    assert.equal(got.length, 1);
    assert.equal(got[0].reminder.userId, sam.id); assert.equal(got[0].reminder.space, 'chat:garden-room');
    assert.equal(got[0].reminder.text, 'Water the tomatoes'); assert.equal(got[0].late, false); assert.equal(got[0].answer, undefined);
    R.tick(); c.t += DAY; R.tick();
    assert.equal(got.length, 1, 'a reminder that does not repeat fires once');
    // A date and time in the PC's own time works as well, and the owner's screen shows what was delivered.
    const when = localIso(c.t + 2 * DAY);
    const set2 = await use(rig, 'set_reminder', { text: 'Bins out', when }, ctx(sam.id, 'chat:garden-room'));
    assert.ok(set2.text.includes(plainWhen(parseLocal(when))), set2.text);
    const seen = (await api(rig)('/api/reminders')).body;
    assert.equal(seen.reminders.find((r: any) => r.text === 'Bins out').userName, 'Sam');
    assert.equal(seen.delivered.length, 1); assert.equal(seen.delivered[0].text, 'Water the tomatoes'); assert.equal(seen.delivered[0].userId, sam.id);
    // The summary every screen gets holds counts for the owner only, never the words.
    const state = (await api(rig)('/api/state')).body;
    assert.deepEqual(state.parts.reminders, { open: 0, nextAt: null });
    assert.ok(!JSON.stringify(state).includes('Bins out'));
  } finally { await rig.close(); }
});

test('a repeating reminder moves forward, and a PC that was off for a week reminds once, not seven times', async () => {
  const rig = await makeRig(); const R = rig.core.parts.reminders;
  try {
    const c = clock(rig);
    const got: any[] = []; R.onDue((x: any) => got.push(x));
    const first = c.t + 60 * MIN;
    await use(rig, 'set_reminder', { text: 'Take the tablets', inMinutes: 60, repeat: 'daily' });
    c.t += 7 * DAY + 2 * 60 * MIN;
    R.tick(); R.tick();
    assert.equal(got.length, 1); assert.equal(got[0].late, true); assert.equal(got[0].dueAt, first);
    const [open] = R.open('owner');
    assert.ok(open.dueAt > c.t && open.dueAt <= c.t + DAY, 'the next one is within a day from now');
    assert.equal(new Date(open.dueAt).getMinutes(), new Date(first).getMinutes(), 'at the same time of day');
    assert.equal(new Date(open.dueAt).getHours(), new Date(first).getHours());
    c.t = open.dueAt + 1000; R.tick();
    assert.equal(got.length, 2); assert.equal(got[1].late, false);
    assert.equal(R.open('owner').length, 1, 'and it is still waiting for the day after');
    assert.match((await use(rig, 'list_reminders', {})).text, /repeats daily: Take the tablets/);
  } finally { await rig.close(); }
});

test('the next time of a repeating reminder: weekdays skip the weekend, and "the 31st" stays the 31st after a short month', () => {
  const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h, 0).getTime();
  assert.equal(nextDue(at(2026, 12, 18), 'weekdays', at(2026, 12, 18, 10)), at(2026, 12, 21), 'Friday to Monday');
  assert.equal(nextDue(at(2026, 12, 14), 'weekdays', at(2026, 12, 19, 12)), at(2026, 12, 21), 'a week missed, then the next working day');
  assert.equal(nextDue(at(2026, 12, 18), 'weekly', at(2027, 1, 9, 10)), at(2027, 1, 15));
  assert.equal(nextDue(at(2026, 12, 18), 'daily', at(2027, 6, 1, 8)), at(2027, 6, 1), 'half a year missed: today, later on');
  assert.equal(nextDue(at(2026, 12, 18), 'daily', at(2027, 6, 1, 10)), at(2027, 6, 2));
  const feb = nextDue(at(2027, 1, 31), 'monthly', at(2027, 1, 31, 10), 31);
  assert.equal(feb, at(2027, 2, 28));
  assert.equal(nextDue(feb, 'monthly', feb + 1000, 31), at(2027, 3, 31));
  assert.equal(parseLocal('2026-12-24T09:00'), at(2026, 12, 24));
  assert.equal(parseLocal('2026-12-24'), at(2026, 12, 24), 'a date alone means nine in the morning');
  for (const bad of ['2026-12-24T09:00Z', '2026-12-24T09:00+01:00', '2027-02-30T10:00', '2026-12-24T25:00', 'tomorrow', 5]) assert.throws(() => parseLocal(bad), /time/, String(bad));
});

test('a reminder that came due while Atlas was closed fires once at the next start, marked as late', async () => {
  const dir = tmpDir('reminders-late');
  let rig = await makeRig({ dir });
  let dueAt = 0;
  try {
    // Made an hour ago, for a minute later: its time passes while Atlas is closed.
    const c = clock(rig, Date.now() - 60 * MIN);
    dueAt = rig.core.parts.reminders.create('owner', { text: 'Ring the plumber', inMinutes: 1, space: 'chat:home' }).dueAt;
    assert.equal(dueAt, c.t + MIN);
  } finally { await rig.close(); }
  rig = await makeRig({ dir });
  try {
    const R = rig.core.parts.reminders;
    const got: any[] = []; R.onDue((x: any) => got.push(x));
    R.tick(); R.tick();
    assert.equal(got.length, 1);
    assert.equal(got[0].late, true); assert.equal(got[0].dueAt, dueAt); assert.equal(got[0].reminder.text, 'Ring the plumber'); assert.equal(got[0].reminder.space, 'chat:home');
    assert.equal(R.open().length, 0);
  } finally { await rig.close(); }
});

test('a person only ever sees and cancels their own reminders', async () => {
  const rig = await makeRig(); const R = rig.core.parts.reminders;
  try {
    clock(rig);
    const sam = await join(rig, 'Sam');
    const mine = await use(rig, 'set_reminder', { text: 'Call the dentist', inMinutes: 30 });
    const id = /id is ([0-9a-f]{12})/.exec(mine.text)![1];
    await use(rig, 'set_reminder', { text: 'Feed the cat', inMinutes: 45 }, ctx(sam.id, 'chat:sam'));
    const samSees = await use(rig, 'list_reminders', {}, ctx(sam.id));
    assert.match(samSees.text, /Feed the cat/); assert.ok(!samSees.text.includes('dentist'));
    const byId = await use(rig, 'cancel_reminder', { id }, ctx(sam.id));
    assert.equal(byId.ok, false); assert.match(byId.text, /No waiting reminder/);
    assert.equal((await use(rig, 'cancel_reminder', { text: 'dentist' }, ctx(sam.id))).ok, false);
    assert.equal(R.open('owner').length, 1, 'the owner\'s reminder is untouched');
    const ownerSees = await use(rig, 'list_reminders', {});
    assert.match(ownerSees.text, /Call the dentist/); assert.ok(!ownerSees.text.includes('Feed the cat'));
    // Their own: by some of its words, unless that is not clear enough.
    await use(rig, 'set_reminder', { text: 'Feed the fish', inMinutes: 50 }, ctx(sam.id));
    const unclear = await use(rig, 'cancel_reminder', { text: 'feed' }, ctx(sam.id));
    assert.equal(unclear.ok, false); assert.match(unclear.text, /2 reminders match/);
    const gone = await use(rig, 'cancel_reminder', { text: 'the CAT' }, ctx(sam.id));
    assert.equal(gone.ok, true, gone.text); assert.match(gone.text, /Cancelled the reminder "Feed the cat"/);
    assert.deepEqual(R.open(sam.id).map((r: any) => r.text), ['Feed the fish']);
    assert.equal((await use(rig, 'cancel_reminder', {}, ctx(sam.id))).ok, false);
    // When a person is removed, what they left is removed with them.
    rig.core.people.remove(sam.id);
    assert.equal(R.open(sam.id).length, 0); assert.equal(R.open().length, 1);
  } finally { await rig.close(); }
});

test('a scheduled request is given to a brain at its time, and the answer is delivered to the same place', async () => {
  const rig = await makeRig({ words: 6 }); const R = rig.core.parts.reminders; const call = api(rig);
  try {
    const c = clock(rig);
    const got: any[] = []; R.onDue((x: any) => got.push(x));
    const made = await call('/api/reminders', { text: 'Look for a second-hand estate car', inMinutes: 10, kind: 'ask', brainId: rig.text2, space: 'chat:cars' });
    assert.equal(made.status, 200, JSON.stringify(made.body)); assert.equal(made.body.kind, 'ask');
    c.t += 11 * MIN; R.tick();
    assert.equal(got.length, 0, 'nothing is delivered until the brain has answered');
    await until(() => got.length === 1, 15000, 'the answer');
    assert.match(got[0].answer, /^w1 w2 w3/); assert.equal(got[0].reminder.space, 'chat:cars'); assert.equal(got[0].reminder.text, 'Look for a second-hand estate car');
    const job = rig.core.jobs.recent()[0];
    assert.equal(job.brainId, rig.text2); assert.equal(job.userId, 'owner'); assert.equal(job.space, 'chat:cars'); assert.equal(job.result, 'ok');
    // Set through the tool with no brain named: the first text brain the person may use answers.
    // A brain cannot make a scheduled request by itself: the plain reminder tool does not take one, and the tool that does always asks the owner first.
    const sneaky = await use(rig, 'set_reminder', { text: 'Do something later', inMinutes: 5, ask: true }, ctx('owner', 'chat:news'));
    assert.doesNotMatch(sneaky.text, /^Scheduled request/); assert.ok(!R.open('owner').some((r: any) => r.kind === 'ask' && r.text === 'Do something later'));
    for (const r of R.open('owner')) if (r.text === 'Do something later') R.remove(r.id);
    assert.throws(() => rig.core.tools.setPolicy('schedule_request', 'allow'), /always asks/);
    const asking = use(rig, 'schedule_request', { text: 'Summarise the news', inMinutes: 5 }, ctx('owner', 'chat:news'));
    await until(() => rig.core.tools.approvals().length === 1, 5000, 'the owner to be asked');
    assert.match(rig.core.tools.approvals()[0].summary, /in 5 minutes, once.*"Summarise the news"/);
    rig.core.tools.answer(rig.core.tools.approvals()[0].id, true);
    const viaTool = await asking;
    assert.match(viaTool.text, /^Scheduled request set for /);
    c.t += 6 * MIN; R.tick();
    await until(() => got.length === 2, 15000, 'the second answer');
    assert.match(got[1].answer, /^w1 w2/); assert.equal(rig.core.jobs.recent()[0].brainId, rig.text);
    // A person whose group may use no brain is told so plainly, at once.
    const none = rig.core.people.addGroup({ name: 'No brains', brains: [] });
    const kit = await join(rig, 'Kit', none.id);
    assert.ok(!rig.core.tools.offer(ctx(kit.id, 'chat:kit')).some((t: any) => t.name === 'schedule_request'), 'only the owner\'s brain is offered scheduling');
    R.create(kit.id, { text: 'Anything', inMinutes: 5, ask: true, space: 'chat:kit' });
    c.t += 6 * MIN; R.tick();
    assert.equal(got.length, 3); assert.match(got[2].answer, /no brain you may use/); assert.equal(got[2].reminder.userId, kit.id);
    // A brain that fails: the reason is delivered in plain words instead of an answer.
    rig.core.store.setSetting('safety.reach', 'pc');
    const away = rig.core.brains.add({ name: 'Far away', kind: 'ollama', config: { url: 'http://8.8.8.8:11434', model: 'm' } }).row.id;
    await call('/api/reminders', { text: 'Will not work', inMinutes: 5, kind: 'ask', brainId: away });
    c.t += 6 * MIN; R.tick();
    await until(() => got.length === 4, 15000, 'the failure');
    assert.match(got[3].answer, /could not be answered: .*safety setting/);
  } finally { await rig.close(); }
});

test('reminders have limits: 200 waiting per person, a time in the future within five years, 2,000 letters', async () => {
  const rig = await makeRig(); const R = rig.core.parts.reminders;
  try {
    const c = clock(rig);
    const refused = async (args: any, why: RegExp) => { const r = await use(rig, 'set_reminder', args); assert.equal(r.ok, false, JSON.stringify(args)); assert.match(r.text, why, JSON.stringify(args)); };
    await refused({ text: 'Too late', when: '2020-01-01T09:00' }, /already passed/);
    await refused({ text: 'Too late', when: localIso(c.t - 5 * MIN) }, /already passed/);
    await refused({ text: 'Too late', inMinutes: 0 }, /more than zero/);
    await refused({ text: 'Too far', inMinutes: 6 * 366 * 24 * 60 }, /five years/);
    await refused({ text: 'Which', when: localIso(c.t + DAY), inMinutes: 5 }, /Say when/);
    await refused({ text: 'No time' }, /Say when/);
    await refused({ text: 'Zone', when: '2030-01-01T09:00Z' }, /no time zone/);
    await refused({ text: 'x'.repeat(2001), inMinutes: 5 }, /2000 letters/);
    await refused({ text: '   ', inMinutes: 5 }, /needs some words/);
    await refused({ text: 'Odd', inMinutes: 5, repeat: 'hourly' }, /repeat/);
    assert.equal(R.open().length, 0, 'nothing refused was kept');
    for (let i = 0; i < 200; i++) R.create('owner', { text: 'Reminder ' + i, inMinutes: 10 + i });
    await refused({ text: 'One too many', inMinutes: 5 }, /200 reminders waiting/);
    const sam = await join(rig, 'Sam');
    assert.equal((await use(rig, 'set_reminder', { text: 'Sam has room', inMinutes: 5 }, ctx(sam.id))).ok, true, 'the limit is each person\'s own');
  } finally { await rig.close(); }
});

test('the owner\'s screen can make, change and delete reminders, and needs the PIN to do so when one is set', async () => {
  const rig = await makeRig(); const call = api(rig); const R = rig.core.parts.reminders;
  try {
    const c = clock(rig);
    const sam = await join(rig, 'Sam');
    const made = await call('/api/reminders', { text: 'Pay the window cleaner', inMinutes: 30, userId: sam.id, repeat: 'monthly' });
    assert.equal(made.status, 200); assert.equal(made.body.userId, sam.id); assert.equal(made.body.repeat, 'monthly');
    assert.equal((await call('/api/reminders', { text: 'Nobody', inMinutes: 30, userId: 'p-000000000000' })).status, 404);
    assert.equal((await call('/api/reminders', { text: 'Past', dueAt: c.t - 1000 })).status, 400);
    const changed = await call(`/api/reminders/${made.body.id}`, { text: 'Pay the gardener', inMinutes: 90, repeat: 'none' }, 'PATCH');
    assert.equal(changed.body.text, 'Pay the gardener'); assert.equal(changed.body.dueAt, c.t + 90 * MIN); assert.equal(changed.body.repeat, 'none');
    assert.equal((await call('/api/reminders/000000000000', { text: 'x' }, 'PATCH')).status, 404);
    // With a PIN set, the three routes that change something are refused until it is entered.
    const pin = await call('/api/safety/pin', { pin: '4071' });
    assert.equal((await call('/api/reminders', { text: 'Locked', inMinutes: 5 })).status, 423);
    assert.equal((await call(`/api/reminders/${made.body.id}`, { text: 'Locked' }, 'PATCH')).status, 423);
    assert.equal((await call(`/api/reminders/${made.body.id}`, undefined, 'DELETE')).status, 423);
    assert.equal((await call('/api/reminders')).status, 200, 'looking does not need the PIN');
    assert.equal(R.open(sam.id)[0].text, 'Pay the gardener');
    assert.equal((await call(`/api/reminders/${made.body.id}`, undefined, 'DELETE', pin.body.ticket)).status, 200);
    assert.equal((await call(`/api/reminders/${made.body.id}`, undefined, 'DELETE', pin.body.ticket)).status, 404);
    assert.equal(R.open().length, 0);
  } finally { await rig.close(); }
});

test('in a chat others can read or write in, a brain lists and cancels only what was set there', async () => {
  const rig = await makeRig(); const R = rig.core.parts.reminders, room = 'matrix:!shared:home.test';
  try {
    R.create('owner', { text: 'see the doctor', inMinutes: 90, space: 'home:pc' }); R.create('owner', { text: 'bring chairs', inMinutes: 80, space: room });
    const l = await use(rig, 'list_reminders', {}, ctx('owner', room)); assert.match(l.text, /bring chairs/); assert.ok(!l.text.includes('doctor')); assert.match(l.text, /1 more was set somewhere else/);
    const no = await use(rig, 'cancel_reminder', { text: 'doctor' }, ctx('owner', room)); assert.equal(no.ok, false); assert.match(no.text, /No waiting reminder/); assert.equal(R.open('owner').length, 2);
    assert.equal((await use(rig, 'cancel_reminder', { text: 'chairs' }, ctx('owner', room))).ok, true);
    assert.match((await use(rig, 'list_reminders', {}, ctx('owner', 'home:pc'))).text, /doctor/);
    // A room where this person is alone shows all of theirs, but only while they are there to ask.
    const ch = rig.core.parts.channels, shared = ch.shared; ch.shared = (_s: string, later?: boolean) => later === true; assert.match((await use(rig, 'list_reminders', {}, ctx('owner', room))).text, /doctor/);
    assert.ok(!(await use(rig, 'list_reminders', {}, { ...ctx('owner', room), later: true } as any)).text.includes('doctor')); ch.shared = shared;
  } finally { await rig.close(); }
});

test('an answer made for a private room is not said there when somebody else came in meanwhile', async () => {
  const rig = await makeRig(); const { core } = rig, R = core.parts.reminders, room = 'matrix:!mine:home.test';
  const said: string[] = [], conv = new Conversations(core); conv.addChannel('matrix', () => ({ say: async (t: string) => { said.push(t); } }));
  try {
    const c = clock(rig), got: any[] = []; R.onDue((x: any) => got.push(x)); let alone = true; core.parts.channels.private = async () => alone;
    const go = async (then: boolean) => { alone = true; const had = got.length; R.create('owner', { text: 'the secret plan', inMinutes: 1, ask: true, space: room }); c.t += 61_000; R.tick(); await new Promise(r => { setImmediate(r); }); alone = then; await until(() => got.length > had, 15_000, 'the answer'); return got.at(-1); };
    let x = await go(true); assert.equal(x.held, undefined); assert.match(said.at(-1)!, /the secret plan[^]*w1 w2/);
    x = await go(false); assert.equal(x.held, true); assert.match(said.at(-1)!, /only on the Atlas screens/); assert.ok(!/secret|w1/.test(said.at(-1)!)); assert.match(R.delivered().at(-1).answer, /w1 w2/, 'the screens have it');
  } finally { conv.stop(); await rig.close(); }
});

test('"Done" ends one time of a reminder that repeats, or all of it, and can be taken back exactly as it was', async () => {
  const rig = await makeRig(); const call = api(rig), R = rig.core.parts.reminders;
  try {
    const c = clock(rig); c.t = new Date(2026, 0, 31, 8, 0).getTime();
    const day = (ms: number) => { const d = new Date(ms); return `${d.getMonth() + 1}-${d.getDate()} ${d.getHours()}`; }, post = (r: any, end: string, b: unknown = {}, pin?: string) => call(`/api/reminders/${r.id}/${end}`, b, 'POST', pin);
    const bins = R.create('owner', { text: 'Bins', when: '2026-01-31T09:00', repeat: 'monthly', times: 3 }), once = R.create('owner', { text: 'Dentist', inMinutes: 30 });
    assert.equal((await post(bins, 'undo')).status, 409, 'nothing was done yet');
    let r = (await post(bins, 'done')).body; assert.deepEqual([r.done, day(r.dueAt), r.times], [false, '2-28 9', 2]);
    r = (await post(bins, 'undo')).body; assert.deepEqual([r.done, day(r.dueAt), r.times], [false, '1-31 9', 3]);
    await post(bins, 'done'); r = (await post(bins, 'done')).body; assert.equal(day(r.dueAt), '3-31 9', 'the 31st is kept through a short month'); assert.equal(r.times, 1);
    r = (await post(bins, 'done')).body; assert.equal(r.done, true, 'that was the last time'); r = (await post(bins, 'undo')).body; assert.deepEqual([r.done, r.times], [false, 1]);
    r = (await post(bins, 'done', { all: true })).body; assert.equal(r.done, true); assert.equal((await post(bins, 'undo')).body.done, false);
    assert.equal((await post(once, 'done')).body.done, true); assert.deepEqual(rig.core.parts.reminders.open('owner').map((x: any) => x.text), ['Bins']);
    c.t += 11 * MIN; assert.equal((await post(once, 'undo')).status, 409, 'only for ten minutes');
    await post(bins, 'done'); R.update(bins.id, { inMinutes: 5, repeat: 'none' }); assert.equal((await post(bins, 'undo')).status, 409, 'changed by hand since');
    assert.equal((await post(bins, 'done', { all: 'yes' })).status, 400); assert.equal((await call('/api/reminders/000000000000/done', {})).status, 404);
    const pin = await call('/api/safety/pin', { pin: '4071' });
    assert.equal((await post(bins, 'done')).status, 423); assert.equal((await post(bins, 'done', {}, pin.body.ticket)).status, 200); assert.equal((await post(bins, 'undo')).status, 423);
  } finally { await rig.close(); }
});

test('what was told lately is still there after Atlas was closed, without the answer of a brain, and goes with its reminder', async () => {
  const dir = tmpDir('told'), rig = await makeRig({ dir }); let again: any;
  try {
    const c = clock(rig), R = rig.core.parts.reminders, a = R.create('owner', { text: 'Water the plants', inMinutes: 1 }), b = R.create('owner', { text: 'Bins out', inMinutes: 2, repeat: 'daily' });
    R.create('owner', { text: '.stats', inMinutes: 3, kind: 'ask' }); c.t += 3 * MIN + 1000; R.tick(); await until(() => R.delivered().length === 3);
    const answered = R.delivered().find((x: any) => x.kind === 'ask'); assert.ok(answered.answer); await rig.close();
    again = await makeRig({ dir }); const view = (await api(again)('/api/reminders')).body.delivered; assert.deepEqual(view.map((x: any) => x.text).sort(), ['.stats', 'Bins out', 'Water the plants']); assert.ok(view.every((x: any) => x.answer === undefined)); assert.equal(view.find((x: any) => x.id === a.id).dueAt, a.dueAt);
    assert.equal((await api(again)(`/api/reminders/${b.id}`, undefined, 'DELETE')).status, 200); assert.equal(again.core.parts.reminders.delivered().length, 2); assert.equal(again.core.store.get("SELECT COUNT(*) n FROM reminders_told WHERE text = 'Bins out'").n, 0);
    const more = again.core.parts.reminders, t = clock(again, c.t); for (let i = 0; i < 60; i++) more.create('owner', { text: `Number ${i}`, inMinutes: 1 }); t.t += 2 * MIN; more.tick();
    assert.equal(more.delivered().length, 50); assert.equal(again.core.store.get('SELECT COUNT(*) n FROM reminders_told').n, 50); await again.close(); again = await makeRig({ dir }); assert.equal(again.core.parts.reminders.delivered().at(-1).text, 'Number 59');
  } finally { await again?.close(); }
});
