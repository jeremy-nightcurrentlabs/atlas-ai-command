// Reminders beyond the simple ones: finer repeats and their end, a word ahead of time, for somebody else or a whole room, and time zones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, type Rig } from './helpers.ts';
import { readReminder } from '../src/core/home/when.ts';
import { goodRepeat, moment, nextTime, readZone, sayRepeat, wall } from '../src/core/home/zone.ts';
import { readWhom } from '../src/core/home/whom.ts';
import { withMention } from '../src/core/channels/matrix.ts';
import { plainWhen } from '../src/core/reminders.ts';
import { Conversations } from '../src/core/channels/conversations.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const at = (y: number, m: number, d: number, h = 9, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();
const now = at(2026, 12, 24, 15);              // a Thursday

/** A room with the owner, Sam and Alex in it, and a clock that is moved by hand. */
async function room(rig: Rig) {
  const { core } = rig, join = async (name: string, handle: string) => { const p = (await core.people.accept(core.people.invite({ name }).code)).person; core.people.link(p.id, 'pretend', handle); return p; };
  core.people.update('owner', { name: 'Pat' }); core.people.link('owner', 'pretend', '@o'); const sam = await join('Sam', '@s'), alex = await join('Alex', '@a');
  const said: string[] = [], calls: any[] = [], here = { ids: null as string[] | null };
  const reply = { say: async (t: string, m?: any) => { said.push(t.replace('\n(This was due while I was closed.)', '')); if (m) calls.push(m); }, members: () => here.ids }, conv = new Conversations(core);
  conv.addChannel('pretend', () => reply); core.parts.channels.present = (s: string) => conv.present(s);
  let n = 0; const c = { t: now }; core.parts.reminders.setClock(() => c.t);
  const hear = async (from: string, text: string, o: { direct?: boolean; encrypted?: boolean; mentioned?: boolean; room?: string } = {}) => { const had = said.length; await conv.handle({ channel: 'pretend', room: o.room ?? 'r', from, text, direct: !!o.direct, mentioned: !!o.mentioned, id: 'm' + ++n, at: Date.now(), encrypted: o.encrypted ?? true }, reply); return said.slice(had).join('\n'); };
  const pass = (ms: number) => { const had = said.length; c.t += ms; core.parts.reminders.tick(); return said.slice(had).join('\n'); };
  return { said, calls, here, hear, pass, sam, alex, conv, c, R: core.parts.reminders };
}

test('finer repeats are read exactly', () => {
  const good: [string, number, string, string, object?][] = [
    ['every mon, wed and fri 7am gym', at(2026, 12, 25, 7), 'on:1,3,5', 'gym'], ['me every tue/thu 7pm class', at(2026, 12, 24, 19), 'on:2,4', 'class'], ['me bins every monday and thursday at 9am', at(2026, 12, 28), 'on:1,4', 'bins'], ['me every mon-fri 6am run', at(2026, 12, 25, 6), 'weekdays', 'run'],
    ['me every other friday 6pm bins', at(2026, 12, 25, 18), 'weeks:2', 'bins'], ['me every other friday starting jan 8 9am bins', at(2027, 1, 8), 'weeks:2', 'bins'], ['me every 2 weeks on tuesday 9am trash', at(2026, 12, 29), 'weeks:2', 'trash'], ['me every other day water the plants', at(2026, 12, 25), 'days:2', 'water the plants'],
    ['me water the plants every 3 days at 8am', at(2026, 12, 25, 8), 'days:3', 'water the plants'], ['me every 2 hours drink', now + 2 * HOUR, 'hours:2', 'drink'], ['me every 2 hours starting at 9am drink', at(2026, 12, 25), 'hours:2', 'drink'], ['me hourly stretch', now + HOUR, 'hours:1', 'stretch'], ['me every 30 minutes stretch', now + 30 * MIN, 'minutes:30', 'stretch'],
    ['every month on the 1st pay rent', at(2027, 1, 1), 'monthly', 'pay rent'], ['me every other month on the 5th filter', at(2027, 1, 5), 'months:2', 'filter'], ['me every dec 25 call mom', at(2026, 12, 25), 'months:12', 'call mom'],
    ['me every day 8am pills until dec 31', at(2026, 12, 25, 8), 'daily', 'pills', { until: at(2027, 1, 1, 0) - 1 }], ['me every day 8am until jan 3 pills', at(2026, 12, 25, 8), 'daily', 'pills', { until: at(2027, 1, 4, 0) - 1 }], ['me every 2 hours until 8pm drink', now + 2 * HOUR, 'hours:2', 'drink', { until: at(2026, 12, 24, 20) }],
    ['me every day 8am pills, 5 times', at(2026, 12, 25, 8), 'daily', 'pills', { times: 5 }], ['me drink every 2 hours 5 times', now + 2 * HOUR, 'hours:2', 'drink', { times: 5 }], ['me every day 8am 5 times pills', at(2026, 12, 25, 8), 'daily', 'pills', { times: 5 }],
    ['sat 6pm dinner, 1 hour before', at(2026, 12, 26, 18), 'none', 'dinner', { ahead: 'minutes:60' }], ['sat 6pm dinner, a day before', at(2026, 12, 26, 18), 'none', 'dinner', { ahead: 'days:1' }], ['every friday 5pm happy hour until jan 31, 30 minutes before', at(2026, 12, 25, 17), 'weekly', 'happy hour', { until: at(2027, 2, 1, 0) - 1, ahead: 'minutes:30' }],
  ];
  for (const [said, dueAt, repeat, text, more] of good) assert.deepEqual(readReminder(said, now), { text, dueAt, repeat, ...more }, said);
  // What could mean two things, or nothing, is asked about again.
  for (const said of ['me every 10 minutes x', 'me every 2nd friday x', 'me every weekend mow', 'me every day 8am pills 5 times', 'me 5 times pills every day', 'me every day pills 3 times a day', 'me every day 9am pills for 2 weeks', 'sat 6pm dinner 1 hour before', 'me every day until friday 5pm x', 'me every day 9am until dec 1 2025 x', 'me every 3 days on friday x', 'me every week on the 5th x', 'me every monday wed 6am run',
    'me every 0 days x', 'me every 400 days x', 'me every day from 9am to 5pm x', 'me every 2 hours until 1pm x', 'me every 2 hours 9am x', 'me every monday except jan 5 x', 'me tomorrow 9am x, 5 weeks before', 'me every day until feb 30 9am x', 'me every other monday and friday 9am x']) assert.throws(() => readReminder(said, now), { status: 400 }, said);
  for (const bad of ['every ' + '1 '.repeat(1100), 'me ' + ', 1 hour before'.repeat(150), 'every ' + 'mon, '.repeat(450), 'me every day ' + 'until '.repeat(380), 'a '.repeat(1150), 'every day ' + '5 times '.repeat(280)]) { const t = Date.now(); try { readReminder(bad, now); } catch { /* refused is fine */ } assert.ok(Date.now() - t < 500, bad.slice(0, 20)); }
});

test('the next time is right over clock changes, long gaps and months of every length', () => {
  const z = 'America/Chicago', t = (y: number, m: number, d: number, h = 9, mi = 0) => moment(y, m - 1, d, h, mi, z);
  assert.equal(new Date(t(2027, 3, 13)).toISOString(), '2027-03-13T15:00:00.000Z'); assert.equal(new Date(t(2027, 3, 14)).toISOString(), '2027-03-14T14:00:00.000Z', 'the day the clocks go forward');
  assert.equal(nextTime(t(2027, 3, 13), 'daily', t(2027, 3, 13), { zone: z }), t(2027, 3, 14)); assert.equal(nextTime(t(2026, 10, 30), 'weeks:2', t(2026, 10, 30), { zone: z }), t(2026, 11, 13), 'nine stays nine');
  // 2:30 does not exist that night: once at 3:30, and then 2:30 again.
  const gap = nextTime(t(2027, 3, 13, 2, 30), 'daily', t(2027, 3, 13, 2, 30), { zone: z, minute: 150 }); assert.equal(plainWhen(gap, z), 'Sunday 14 March 2027 at 03:30'); assert.equal(nextTime(gap, 'daily', gap, { zone: z, minute: 150 }), t(2027, 3, 15, 2, 30));
  assert.equal(new Date(moment(2026, 10, 1, 1, 30, z)).toISOString(), '2026-11-01T06:30:00.000Z', 'of an hour that comes twice, the first');
  assert.equal(nextTime(t(2027, 3, 14, 0), 'hours:2', t(2027, 3, 14, 0), { zone: z }), t(2027, 3, 14, 0) + 2 * HOUR);
  // Off for a long time: the rhythm stays, and it is told once.
  assert.equal(nextTime(at(2026, 12, 25), 'weeks:2', at(2027, 2, 1)), at(2027, 2, 5)); assert.equal(nextTime(at(2026, 12, 25), 'days:3', at(2027, 1, 1)), at(2027, 1, 3)); assert.equal(nextTime(at(2026, 12, 25, 7), 'on:1,3,5', at(2026, 12, 25, 8)), at(2026, 12, 28, 7)); assert.equal(nextTime(at(2026, 12, 25), 'hours:2', at(2026, 12, 25, 14, 10)), at(2026, 12, 25, 15));
  let d = at(2027, 1, 31); const seen: string[] = []; for (let i = 0; i < 4; i++) { d = nextTime(d, 'monthly', d, { monthDay: 31 }); seen.push(new Date(d).toDateString().slice(4, 10)); } assert.deepEqual(seen, ['Feb 28', 'Mar 31', 'Apr 30', 'May 31']);
  assert.equal(new Date(nextTime(at(2028, 2, 29), 'months:12', at(2028, 3, 1), { monthDay: 29 })).toDateString(), 'Wed Feb 28 2029'); assert.equal(nextTime(at(2026, 11, 30), 'months:3', at(2027, 1, 1), { monthDay: 30 }), at(2027, 2, 28));
  for (const r of ['daily', 'weekdays', 'on:0,6', 'weeks:3', 'months:5', 'minutes:15']) { const x = nextTime(at(2020, 1, 31), r, now); assert.ok(x > now, r); assert.ok(x < now + 200 * DAY, r); }
  for (const no of ['minutes:14', 'hours:0', 'on:', 'on:1,1', 'on:7', 'days:367', 'weeks:x', 'minutes:15;', 5, null]) assert.equal(goodRepeat(no), false, String(no));
  assert.equal(sayRepeat('on:0,1,3'), 'every Monday, Wednesday and Sunday'); assert.equal(sayRepeat('weeks:2'), 'every other week'); assert.equal(sayRepeat('hours:1'), 'every hour');
});

test('time zones: common names and real ones, and nothing else', () => {
  assert.equal(readZone('central'), 'America/Chicago'); assert.equal(readZone('Central Time'), 'America/Chicago'); assert.equal(readZone('US eastern'), 'America/New_York'); assert.equal(readZone('america/chicago'), 'America/Chicago'); assert.equal(readZone('europe/london'), 'Europe/London'); assert.equal(readZone('UTC'), 'UTC');
  for (const no of ['', 'nowhere', 'Mars/Base', '+05:00', 'constructor', '../etc', 'a'.repeat(5000)]) assert.equal(readZone(no), null, no.slice(0, 20));
  const z = 'America/Chicago', utc = Date.UTC(2026, 11, 26, 4), r = readReminder('me tomorrow 9am call', utc, z);       // there it is still the evening of the 25th
  assert.equal(new Date(r.dueAt).toISOString(), '2026-12-26T15:00:00.000Z'); assert.deepEqual(wall(utc, z), { y: 2026, mo: 11, d: 25, h: 22, mi: 0, wd: 5 });
});

test('a series ends after so many times or on its last day, and a word ahead survives moving and pausing', async () => {
  const rig = await makeRig(); const c = await room(rig), { R } = c;
  try {
    assert.match(await c.hear('@s', '.remind me every day 8am pills, 3 times'), /^Set for Friday 25 December 2026 at 08:00, every day, 3 times: pills$/);
    assert.equal(c.pass(17 * HOUR), 'Reminder: pills'); assert.equal(R.open(c.sam.id)[0].times, 2); assert.equal(c.pass(DAY), 'Reminder: pills'); assert.equal(c.pass(DAY), 'Reminder: pills\n(That was the last time.)'); assert.equal(R.open(c.sam.id).length, 0); assert.equal(c.pass(5 * DAY), '');
    c.c.t = now; await c.hear('@s', '.remind me every day 8am drops until dec 26'); c.pass(17 * HOUR); assert.match(c.pass(DAY), /last time/); assert.equal(R.open(c.sam.id).length, 0);
    // Ahead of time: told twice, for each time it comes back.
    c.c.t = now; assert.match(await c.hear('@s', '.remind me saturday 6pm dinner, 1 hour before'), /at 18:00, and 1 hour before: dinner/); assert.equal(c.pass(2 * DAY + HOUR), ''); assert.equal(c.pass(HOUR), 'Reminder, ahead of time. Saturday 26 December 2026 at 18:00: dinner'); assert.equal(c.pass(MIN), ''); assert.equal(c.pass(HOUR), 'Reminder: dinner');
    c.c.t = now; await c.hear('@s', '.remind me every friday 5pm call, a day before'); await c.hear('@s', '.reminders'); assert.match(await c.hear('@s', '.reminders move 1 saturday 5pm'), /Saturday 26 .* at 17:00, every week, and 1 day before/);
    assert.match(c.pass(DAY + 2 * HOUR), /ahead of time/); await c.hear('@s', '.reminders pause 1'); assert.equal(c.pass(3 * DAY), ''); assert.match(await c.hear('@s', '.reminders resume 1'), /Saturday 2 January 2027 at 17:00/);
    assert.match(c.pass(4 * DAY), /ahead of time/); assert.equal(c.pass(DAY), 'Reminder: call'); assert.match(c.pass(6 * DAY), /ahead of time/);
    // Both missed while the PC was off: only the reminder itself. A new end with a new repeat, and an ended one is not started again by accident.
    assert.equal(c.pass(3 * DAY), 'Reminder: call'); assert.match(await c.hear('@s', '.reminders move 1 every other monday 9am until feb 28'), /every other week until Sunday 28 February 2027, and 1 day before/);
    assert.match(await c.hear('@s', '.remind me in 20 minutes go, 1 hour before'), /already passed/); assert.match(await c.hear('@s', '.remind me every day 9am go, a day before'), /too often/); assert.match(await c.hear('@s', '.schedule tomorrow 9am what should I cook, 1 hour before'), /Only a reminder can be told ahead/);
    const one = R.create(c.sam.id, { text: 'x', inMinutes: 5, repeat: 'days:2', times: 1 }); c.pass(6 * MIN); assert.equal(R.update(one.id, { inMinutes: 5 }).repeat, 'none');
    for (const b of [{ times: 3 }, { until: 5, repeat: 'daily' }, { repeat: 'minutes:5' }, { repeat: 'daily', times: 0 }, { ahead: 'years:1' }, { zone: 'Mars/Base' }, { forId: 'nobody' }]) assert.throws(() => R.create('owner', { text: 'x', inMinutes: 5, ...b }), JSON.stringify(b));
  } finally { c.conv.stop(); await rig.close(); }
});

test('for somebody else or for everyone: told in the room by name, and taken off by the right people only', async () => {
  const rig = await makeRig(); const c = await room(rig), { R } = c;
  try {
    assert.match(await c.hear('@s', '.remind Alex in 1 hour to push the branch'), /^Set for .* at 16:00, for Alex: push the branch$/); assert.match(await c.hear('@s', '.remind us friday 5pm happy hour'), /for everyone here: happy hour/); assert.match(await c.hear('@s', '.remind zed in 1 hour to push'), /do not know anyone called "zed"/); assert.match(await c.hear('@s', '.remind Zed to push in 1 hour'), /do not know anyone/);
    assert.match(await c.hear('@a', '.reminders'), /1\. .*from Sam: push the branch\n2\. .*for everyone here, from Sam: happy hour/); assert.match(await c.hear('@a', '.reminders rename 1 x'), /Only Sam or the owner can change/); assert.match(await c.hear('@a', '.reminders done 2'), /Only Sam or the owner/);
    assert.equal(c.pass(HOUR), 'Alex, a reminder (from Sam): push the branch'); assert.deepEqual(c.calls.at(-1), { ids: ['@a'], name: 'Alex' }); assert.equal(c.pass(DAY + HOUR), 'Reminder for everyone (from Sam): happy hour'); assert.deepEqual(c.calls.at(-1), { ids: [], room: true });
    assert.match(await c.hear('@a', '.snooze 10 minutes'), /happy hour/);
    // The person it is for can take it off, and so can the owner, but not somebody who only writes in the owner's name.
    await c.hear('@s', '.remind Alex tomorrow 9am one'); await c.hear('@a', '.reminders'); assert.match(await c.hear('@a', '.reminders done 2'), /Taken off the list: one/); await c.hear('@s', '.remind Alex tomorrow 9am two');
    assert.match(await c.hear('@o', '.reminders', { encrypted: false }), /no reminders/); assert.match(await c.hear('@o', '.reminders'), /1\. .*for Alex, from Sam: two/); assert.match(await c.hear('@o', '.reminders done 1', { encrypted: false }), /no reminder|Only Sam|not waiting/); await c.hear('@o', '.reminders'); assert.match(await c.hear('@o', '.reminders done 1'), /Taken off/);
    // Somewhere else, nobody sees what was set here for another.
    await c.hear('@s', '.remind Alex tomorrow 9am three'); assert.match(await c.hear('@o', '.reminders', { room: 'other' }), /no reminders/);
    // Not where that person would not hear it, and nothing in a talk of two.
    c.here.ids = ['@s', '@o', '@stranger']; assert.match(await c.hear('@s', '.remind Alex tomorrow 9am x'), /not in this room/); assert.match(await c.hear('@s', '.remind Alex tomorrow 9am x', { direct: true }), /Only you hear me/); c.here.ids = null;
    assert.match(await c.hear('@s', '.remind us tomorrow 9am x', { direct: true }), /^Set for [^,]*: x$/);
    // In plain words too, when Atlas is spoken to. Otherwise a shared room is left alone.
    assert.equal(await c.hear('@s', 'remind Alex in 1 hour to eat'), ''); assert.match(await c.hear('@s', 'Atlas, remind Alex in 1 hour to eat', { mentioned: true }), /for Alex: eat/); assert.match(await c.hear('@s', 'atlas remind us in 2 hours to eat', { mentioned: true }), /for everyone here: eat/);
    rig.core.people.remove(c.alex.id); assert.equal(R.forOthers().filter((r: any) => r.forId === c.alex.id).length, 0);
  } finally { c.conv.stop(); await rig.close(); }
});

test('nobody can bury somebody else in reminders', async () => {
  const rig = await makeRig(); const c = await room(rig);
  try {
    assert.match(await c.hear('@s', '.remind Alex every hour x'), /once a day at most/); assert.match(await c.hear('@s', '.remind us every 2 hours x'), /once a day at most/);
    for (let i = 0; i < 5; i++) assert.match(await c.hear('@s', `.remind Alex tomorrow 9am x${i}`), /^Set for/); assert.match(await c.hear('@s', '.remind Alex tomorrow 9am y'), /5 reminders of yours are waiting/);
    await c.hear('@s', '.reminders'); assert.match(await c.hear('@s', '.reminders move 1 every 15 minutes'), /once a day at most/);
    for (let i = 0; i < 5; i++) { await c.hear('@s', '.reminders'); await c.hear('@s', '.reminders done 1'); await c.hear('@s', '.remind Alex in 1 minute z'); } assert.match(await c.hear('@s', '.reminders'), /1\./); await c.hear('@s', '.reminders done 1'); assert.match(await c.hear('@s', '.remind Alex in 1 minute z'), /today, which is all/); await c.hear('@s', '.reminders'); assert.match(await c.hear('@s', '.reminders move 1 in 2 minutes'), /today, which is all/);
    assert.match(await c.hear('@s', '.remind me in 1 hour x'), /^Set for/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('a name is known, or it is not a name', () => {
  const people = [{ id: 'a', name: 'Sam Smith' }, { id: 'b', name: 'Sam Jones' }, { id: 'c', name: 'May' }, { id: 'd', name: 'Jo' }], who = (s: string, l = people) => { const w = readWhom(s, 'd', l, now); return [w.forId, w.rest]; };
  assert.deepEqual(who('Sam Smith in 1 hour go'), ['a', 'in 1 hour go']); assert.throws(() => who('Sam in 1 hour go'), /more than one person/); assert.deepEqual(who('may 5 dentist'), [null, 'may 5 dentist']); assert.deepEqual(who('@may tomorrow go'), ['c', 'tomorrow go']); assert.deepEqual(who('jo tomorrow go'), [null, 'tomorrow go']);
  assert.deepEqual(who('everyone friday 5pm x'), ['room', 'friday 5pm x']); assert.deepEqual(who('friday 3pm call Sam'), [null, 'friday 3pm call Sam']); assert.deepEqual(who('me tomorrow to call Sam Smith'), [null, 'me tomorrow to call Sam Smith']); assert.throws(() => who('Sam x', [{ id: '1', name: 'Sam' }, { id: '2', name: 'sam' }]), /more than one/);
});

test('each person has a time zone of their own, and what was set before stays at its moment', async () => {
  const rig = await makeRig(); const c = await room(rig), { R } = c;
  try {
    c.c.t = Date.parse('2026-12-24T18:00:00Z'); await c.hear('@s', '.remind me in 2 hours tea');
    assert.match(await c.hear('@s', '.remind zone'), /the ones of the PC/); assert.match(await c.hear('@s', '.remind zone central'), /America\/Chicago, where it is 12:00/); assert.match(await c.hear('@s', '.remind zone nowhere'), /do not know that time zone/);
    assert.match(await c.hear('@s', '.remind me every day 9am pills'), /Friday 25 December 2026 at 09:00( \(America\/Chicago\))?, every day: pills/); assert.equal(R.open(c.sam.id)[1].dueAt, Date.parse('2026-12-25T15:00:00Z')); assert.match(await c.hear('@s', '.reminders'), /at 14:00.*tea/);
    // Summer time begins in that zone: still nine there.
    c.c.t = Date.parse('2027-03-13T16:00:00Z'); R.tick(); R.tick(); assert.equal(R.open(c.sam.id)[0].dueAt, Date.parse('2027-03-14T14:00:00Z'));
    await c.hear('@s', '.reminders'); assert.match(await c.hear('@s', '.reminders move 1 10am'), /10:00/); assert.equal(R.open(c.sam.id)[0].dueAt, Date.parse('2027-03-14T15:00:00Z')); assert.equal(R.zoneOf('owner'), '', 'only their own');
    const ctx = { userId: c.sam.id, isOwner: false, space: 'pretend:r', signal: new AbortController().signal }, use = (name: string, args: any) => rig.core.tools.call({ id: name + Math.random(), name, args }, ctx);
    assert.match((await use('current_time', {})).text, /America\/Chicago[\s\S]*2027-03-13T10:00/); assert.match((await use('set_reminder', { text: 'x', when: '2027-03-15T09:00' })).text, /15 March 2027 at 09:00/); assert.ok(R.open(c.sam.id).some((r: any) => r.dueAt === Date.parse('2027-03-15T14:00:00Z')));
    assert.match(await c.hear('@s', '.remind zone off'), /ones of the PC again/); await c.hear('@s', '.remind zone central'); rig.core.people.remove(c.sam.id); assert.deepEqual(rig.core.store.getSetting('reminders.zones', {}), {});
  } finally { c.conv.stop(); await rig.close(); }
});

test('rows from before keep working, and a mention is a link that cannot break out of its message', async () => {
  const rig = await makeRig(), R = rig.core.parts.reminders, s = rig.core.store;
  try {
    R.setClock(() => at(2027, 1, 31, 10)); s.run("INSERT INTO reminders (id, user_id, kind, text, due_at, repeat, space, created_at, done, month_day) VALUES ('0123456789ab','owner','remind','rent',?,'monthly','dashboard',1,0,31)", at(2027, 1, 31));
    R.tick(); assert.equal(R.open('owner')[0].dueAt, at(2027, 2, 28)); assert.equal(R.open('owner')[0].forId, null); s.run("UPDATE reminders SET repeat = 'nonsense'"); assert.equal(R.open('owner')[0].repeat, 'none');
  } finally { await rig.close(); }
  const m: any = withMention('Sam <b>, a reminder: go & see', { ids: ['@sam:example.org'], name: 'Sam <b>' });
  assert.equal(m.formatted_body, '<p><a href="https://matrix.to/#/%40sam%3Aexample.org">Sam &lt;b&gt;</a>, a reminder: go &amp; see</p>'); assert.deepEqual(m['m.mentions'], { user_ids: ['@sam:example.org'] }); assert.equal(m.body, 'Sam <b>, a reminder: go & see');
  const all: any = withMention('Reminder for everyone: x', { ids: ['"><img src=x>'], room: true }); assert.deepEqual(all['m.mentions'], { room: true }); assert.equal(all.formatted_body, undefined);
});
