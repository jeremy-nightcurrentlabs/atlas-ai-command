// The Home part, every day: the calendar, parcels from the mail, the weather, and schedules in plain words.
// Nothing here reaches a real service: calendars, the weather and the mail server are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { fakeMail, letter, madeUpCertificate } from '../tools/dev/fake-mail.ts';
import { mailTest } from '../src/core/mail/wire.ts';
import { Conversations } from '../src/core/channels/conversations.ts';
import { between, readCalendar } from '../src/core/home/ics.ts';
import { readDays } from '../src/core/home/calendar.ts';
import { dhlOk, fedexOk, numbers, postOk, readParcels, stateOf, upsOk, uspsOk } from '../src/core/home/packages.ts';
import { readWeather } from '../src/core/home/weather.ts';
import { asCommand, readTimed } from '../src/core/home/plain.ts';
import { readShop } from '../src/core/home/page.ts';
import { MatrixChannel } from '../src/core/channels/matrix.ts';
import { makeRig, opensslPath, tmpDir, until, type Rig } from './helpers.ts';

const ssl = opensslPath(), DAY = 86_400_000, NOW = new Date(2026, 11, 24, 7, 0).getTime();        // a Thursday
const ics = (...l: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...l, 'END:VCALENDAR', ''].join('\r\n');
const ev = (...l: string[]) => ['BEGIN:VEVENT', ...l, 'END:VEVENT'];
/** The days (in world time) a repeat falls on. */
const days = (start: string, rule: string, from = '2026-01-01', to = '2030-01-01', ...more: string[]) => between(readCalendar(ics(...ev('UID:x', 'SUMMARY:x', `DTSTART:${start}`, `RRULE:${rule}`, ...more)))!, Date.parse(from), Date.parse(to)).entries.map(e => new Date(e.start).toISOString().slice(0, 10));
const utc = (at: number) => new Date(at).toISOString().slice(0, 16);

async function chat(rig: Rig, direct = true) {
  const { core } = rig, sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person;
  core.people.link('owner', 'pretend', '@o'); core.people.link(sam.id, 'pretend', '@s');
  const said: string[] = [], reply = { say: async (t: string) => { said.push(t); } }, conv = new Conversations(core), room = { direct, encrypted: true, private: true };
  conv.addChannel('pretend', () => reply); core.parts.channels.speak = (s: string, t: string) => conv.speak(s, t); core.parts.channels.private = async () => room.private;
  let n = 0;
  const hear = async (from: string, text: string) => { const had = said.length; await conv.handle({ channel: 'pretend', room: 'r', from, text, direct: room.direct, mentioned: true, id: 'm' + ++n, at: Date.now(), encrypted: room.encrypted }, reply); return said.slice(had).join('\n'); };
  const jobs: any[] = []; (core.jobs as any).submitText = (a: any) => { jobs.push(a); throw new Error('no model here'); };
  return { said, hear, sam, conv, room, jobs };
}
function world(rig: Rig) {
  const w = { now: NOW, feeds: {} as Record<string, string | Error>, read: 0, asked: [] as { url: URL; headers: any }[], alerts: [] as any[] | null };
  (rig.core.safety as any).allowUrl = async () => { if (rig.core.safety.reach() !== 'internet') throw Object.assign(new Error('Your safety setting allows this PC only.'), { status: 403 }); };
  rig.core.store.setSetting('safety.reach', 'internet'); rig.core.parts.reminders.setClock(() => w.now);
  const H = rig.core.parts.home.hooks;
  H.feed = async (u: string) => { w.read++; const f = w.feeds[u]; if (typeof f === 'string') return f; throw f ?? new Error('ENOTFOUND ' + u); };
  H.fetch = async (u: string, o: any) => {
    const url = new URL(u); w.asked.push({ url, headers: o.headers }); const json = (v: unknown) => new Response(JSON.stringify(v));
    if (url.host === 'geocoding-api.open-meteo.com') { const q = url.searchParams.get('name')!; return json(/^austin/i.test(q) ? { results: [{ name: 'Austin', admin1: 'Minnesota', country_code: 'US', latitude: 43.66, longitude: -92.97, country: 'United States' }, { name: 'Austin', admin1: 'Texas', country_code: 'US', latitude: 30.26715, longitude: -97.74306, country: 'United States' }].slice(/texas/i.test(q) ? 0 : 1) } : /^paris/i.test(q) ? { results: [{ name: 'Paris', admin1: 'Ile-de-France', country: 'France', country_code: 'FR', latitude: 48.85, longitude: 2.35 }] } : {}); }
    if (url.host === 'api.weather.gov') { if (!w.alerts) return new Response('no', { status: 500 }); return json({ features: w.alerts.map(properties => ({ properties })) }); }
    const t = Array.from({ length: 8 }, (_, i) => `2026-12-${24 + i}`); return json({ current: { temperature_2m: 50.4, weather_code: 2 }, daily: { time: t, weather_code: t.map((_, i) => (i === 1 ? 63 : 0)), temperature_2m_max: t.map((_, i) => 60 + i), temperature_2m_min: t.map((_, i) => 40 + i), precipitation_probability_max: t.map(() => 20), wind_speed_10m_max: t.map(() => 12) } });
  };
  return w;
}

test('repeats fall on the days the standard names', () => {
  assert.deepEqual(days('20260105T090000Z', 'FREQ=DAILY;COUNT=3'), ['2026-01-05', '2026-01-06', '2026-01-07']);
  assert.deepEqual(days('20260105T090000Z', 'FREQ=DAILY;INTERVAL=10;UNTIL=20260125T090000Z'), ['2026-01-05', '2026-01-15', '2026-01-25']);
  assert.deepEqual(days('20260106T090000Z', 'FREQ=WEEKLY;BYDAY=TU,TH;COUNT=4'), ['2026-01-06', '2026-01-08', '2026-01-13', '2026-01-15']);
  // The two examples of the standard for the first day of the week.
  assert.deepEqual(days('19970805T090000Z', 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO', '1997-01-01'), ['1997-08-05', '1997-08-10', '1997-08-19', '1997-08-24']);
  assert.deepEqual(days('19970805T090000Z', 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU', '1997-01-01'), ['1997-08-05', '1997-08-17', '1997-08-19', '1997-08-31']);
  assert.deepEqual(days('20260105T090000Z', 'FREQ=MONTHLY;BYDAY=1MO;COUNT=3'), ['2026-01-05', '2026-02-02', '2026-03-02']);
  assert.deepEqual(days('20260130T090000Z', 'FREQ=MONTHLY;BYDAY=-1FR;COUNT=3'), ['2026-01-30', '2026-02-27', '2026-03-27']);
  assert.deepEqual(days('20260131T090000Z', 'FREQ=MONTHLY;COUNT=3'), ['2026-01-31', '2026-03-31', '2026-05-31']);
  assert.deepEqual(days('20260131T090000Z', 'FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3'), ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.deepEqual(days('20260130T090000Z', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3'), ['2026-01-30', '2026-02-27', '2026-03-31']);
  assert.deepEqual(days('20260213T090000Z', 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13;COUNT=3'), ['2026-02-13', '2026-03-13', '2026-11-13']);
  assert.deepEqual(days('20261126T090000Z', 'FREQ=YEARLY;BYMONTH=11;BYDAY=4TH;COUNT=3'), ['2026-11-26', '2027-11-25', '2028-11-23']);
  assert.deepEqual(days('20240229T090000Z', 'FREQ=YEARLY', '2024-01-01', '2033-01-01'), ['2024-02-29', '2028-02-29', '2032-02-29']);
  assert.deepEqual(days('19900501T090000Z', 'FREQ=YEARLY', '2026-01-01', '2028-01-01'), ['2026-05-01', '2027-05-01']);
  assert.deepEqual(days('20000103T090000Z', 'FREQ=WEEKLY;INTERVAL=2', '2026-01-01', '2026-02-01'), ['2026-01-12', '2026-01-26'].map(d => new Date(Date.parse(d) - ((Date.parse(d) - Date.parse('2000-01-03')) % (14 * DAY))).toISOString().slice(0, 10)).filter(d => d >= '2026-01-01'));
});

test('left out, added, moved and called off days, time zones, whole days and lengths', () => {
  const c = readCalendar(ics('BEGIN:VTIMEZONE', 'TZID:Somewhere Own', 'BEGIN:STANDARD', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0600', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'TZOFFSETFROM:-0600', 'TZOFFSETTO:-0500', 'END:DAYLIGHT', 'END:VTIMEZONE',
    ...ev('UID:a', 'SUMMARY:Stand', ' up\\, team\\; all', 'DTSTART;TZID=America/Chicago:20260306T090000', 'DURATION:PT1H30M', 'RRULE:FREQ=DAILY;COUNT=6', 'EXDATE;TZID=America/Chicago:20260307T090000', 'RDATE;TZID=America/Chicago:20260320T100000', 'BEGIN:VALARM', 'DURATION:PT5M', 'DESCRIPTION:no', 'END:VALARM'),
    ...ev('UID:a', 'SUMMARY:Moved', 'RECURRENCE-ID:20260309T140000Z', 'DTSTART;TZID=America/Chicago:20260309T150000', 'DTEND;TZID=America/Chicago:20260309T160000'), ...ev('UID:a', 'SUMMARY:x', 'RECURRENCE-ID;TZID=America/Chicago:20260310T090000', 'DTSTART;TZID=America/Chicago:20260310T090000', 'STATUS:CANCELLED'),
    ...ev('UID:o', 'SUMMARY:Own zone', 'DTSTART;TZID="Somewhere Own":20260701T090000', 'DTEND;TZID="Somewhere Own":20260701T100000'), ...ev('UID:o2', 'SUMMARY:Own winter', 'DTSTART;TZID=Somewhere Own:20261201T090000'), ...ev('UID:w', 'SUMMARY:Windows name', 'DTSTART;TZID=Central Standard Time:20260702T090000'),
    ...ev('UID:gone', 'SUMMARY:Gone', 'DTSTART:20260703T090000Z', 'STATUS:CANCELLED'), ...ev('UID:v', 'SEQUENCE:2', 'SUMMARY:New', 'DTSTART:20260704T090000Z'), ...ev('UID:v', 'SEQUENCE:1', 'SUMMARY:Old', 'DTSTART:20260705T090000Z')))!;
  const got = between(c, Date.parse('2026-01-01'), Date.parse('2027-01-01')); assert.equal(got.odd, 0);
  // Nine in the morning stays nine when the clocks change on March 8.
  assert.deepEqual(got.entries.map(e => [e.title, utc(e.start), (e.end - e.start) / 60_000]), [['Standup, team; all', '2026-03-06T15:00', 90], ['Standup, team; all', '2026-03-08T14:00', 90], ['Moved', '2026-03-09T20:00', 60], ['Standup, team; all', '2026-03-11T14:00', 90], ['Standup, team; all', '2026-03-20T15:00', 90],
    ['Own zone', '2026-07-01T14:00', 60], ['Windows name', '2026-07-02T14:00', 0], ['New', '2026-07-04T09:00', 0], ['Own winter', '2026-12-01T15:00', 0]]);
  // Whole days are this PC's days, and the last one is not counted in.
  const d = readCalendar(ics(...ev('UID:t', 'SUMMARY:Trip', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261227'), ...ev('UID:b', 'SUMMARY:Birthday', 'DTSTART;VALUE=DATE:20001226', 'RRULE:FREQ=YEARLY;UNTIL=20261226T000000Z'), ...ev('UID:f', 'SUMMARY:Local', 'DTSTART:20261226T100000')))!;
  assert.deepEqual(between(d, new Date(2026, 11, 26).getTime(), new Date(2026, 11, 27).getTime()).entries.map(e => [e.title, e.start, e.end]), [['Trip', new Date(2026, 11, 24).getTime(), new Date(2026, 11, 27).getTime()], ['Birthday', new Date(2026, 11, 26).getTime(), new Date(2026, 11, 27).getTime()], ['Local', new Date(2026, 11, 26, 10).getTime(), new Date(2026, 11, 26, 10).getTime()]]);
  assert.deepEqual(between(d, new Date(2026, 11, 27).getTime(), new Date(2026, 11, 28).getTime()).entries, []);
});

test('hostile, endless and damaged calendars end soon, and what is missing is said', () => {
  assert.equal(readCalendar('<html>sign in</html>'), null);
  const quick = (name: string, text: string, odd = true) => { const t = Date.now(), c = readCalendar(text)!, r = between(c, Date.parse('2026-12-24'), Date.parse('2027-12-24')); assert.ok(Date.now() - t < 6000, `${name} took ${Date.now() - t} ms`); if (odd) assert.ok(r.odd > 0, name); return r; };
  const many = (n: number, f: (i: number) => string[]) => ics(...Array.from({ length: n }, (_, i) => ev(`UID:${i}`, 'SUMMARY:x', ...f(i))).flat());
  quick('never', many(3000, () => ['DTSTART:16000101T000000Z', 'RRULE:FREQ=DAILY;COUNT=999999;BYMONTH=2;BYMONTHDAY=31']));
  quick('daily', many(10_000, () => ['DTSTART:20000101T000000Z', 'RRULE:FREQ=DAILY']));
  quick('setpos', many(5000, () => ['DTSTART:16000101T000000Z', `RRULE:FREQ=YEARLY;COUNT=99999;BYDAY=${'MO,TU,WE,TH,FR,'.repeat(60)}SA;BYSETPOS=-1`]));
  quick('dates', ics(...ev('UID:1', 'SUMMARY:x', 'DTSTART:20261224T000000Z', `EXDATE:${'20261225T000000Z,'.repeat(200_000)}`, 'RRULE:FREQ=DAILY'))); quick('each second', many(10, () => ['DTSTART:20261225T000000Z', 'RRULE:FREQ=SECONDLY'])); quick('cut off', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20261225T000000Z');
  quick('own zones', ics(...Array.from({ length: 60 }, (_, i) => ['BEGIN:VTIMEZONE', `TZID:z${i}`, ...Array.from({ length: 50 }, () => ['BEGIN:STANDARD', 'DTSTART:16010101T000000', 'RRULE:FREQ=DAILY', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'END:STANDARD']).flat(), 'END:VTIMEZONE']).flat(), ...Array.from({ length: 5000 }, (_, i) => ev(`UID:${i}`, `DTSTART;TZID=z${i % 60}:20270101T0${i % 10}0000`)).flat()));
  quick('odd lines', ics(...ev('SUMMARY', ':', ';;;=:', `X${';A=B'.repeat(5000)}:1`, 'DTSTART:20261332T000000Z'), ' '.repeat(300_000), `SUMMARY:${'"'.repeat(100_000)}`));
  assert.equal(quick('a rule half understood', ics(...ev('UID:1', 'SUMMARY:x', 'DTSTART:20261225T000000Z', 'RRULE:FREQ=YEARLY;BYWEEKNO=20'))).entries.length, 1);
});

test('.calendar: today, days, a search, and the same entry in two calendars once', async () => {
  const rig = await makeRig(); const c = await chat(rig), w = world(rig), C = rig.core.parts.home.calendars, A = 'https://cal.example/private-abc123/basic.ics', B = 'https://cal.example/private-def456/basic.ics';
  const call = async (method: string, at: string, body?: unknown) => { const r = await fetch(rig.core.url + at, { method, headers: { Authorization: `Bearer ${rig.core.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }), text = await r.text(); return { status: r.status, text, data: JSON.parse(text) }; };
  try {
    const dentist = ev('UID:d1', 'SUMMARY:Dentist', 'LOCATION:Main St', 'DTSTART:20261225T090000', 'DTEND:20261225T100000'), concert = (uid: string) => ev(`UID:${uid}`, 'SUMMARY:School concert', 'DTSTART:20261225T183000', 'DTEND:20261225T200000');
    w.feeds = { [A]: ics(...dentist, ...concert('c1'), ...ev('UID:y', 'SUMMARY:Yoga', 'DTSTART:20261201T070000', 'RRULE:FREQ=WEEKLY;BYDAY=TU')), [B]: ics(...concert('other'), ...ev('UID:t', 'SUMMARY:Trip', 'DTSTART;VALUE=DATE:20261226', 'DTEND;VALUE=DATE:20261228'), ...ev('UID:far', 'SUMMARY:Dentist again', 'DTSTART:20270601T090000')) };
    assert.match(await c.hear('@o', '.calendar'), /No calendar has been added yet/);
    // The address is checked by reading it once, and never shown again.
    for (const [a, why] of [['http://cal.example/x.ics', /ordinary https/], ['nonsense', /not a web address/], ['https://cal.example/none.ics', /could not be reached/]] as const) { const r = await call('POST', '/api/home-calendar', { label: 'x', address: a }); assert.ok(r.status >= 400); assert.match(r.text, why); assert.ok(!r.text.includes('none.ics')); }
    assert.equal((await call('POST', '/api/home-calendar', { label: 'Personal', address: A.replace('https', 'webcal') })).status, 200); assert.equal((await call('POST', '/api/home-calendar', { label: 'Family', address: B })).status, 200); assert.equal((await call('POST', '/api/home-calendar', { label: 'Again', address: B })).status, 409);
    const view = await call('GET', '/api/home-calendar'); assert.deepEqual(view.data.calendars.map((x: any) => x.label), ['Personal', 'Family']); assert.equal(view.data.entries[1].labels.length, 2); assert.ok(!view.text.includes('private-'));
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(rig.core.paths.root, 'home-calendars.json')).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify(rig.core.store.all('SELECT * FROM change_log')).includes('private-'));
    assert.equal(await c.hear('@o', '.calendar'), 'Today, Thursday, December 24: nothing on your calendar.');
    assert.equal(await c.hear('@o', '.calendar tomorrow'), 'Tomorrow, Friday, December 25:\n9:00 AM to 10:00 AM: Dentist, Main St [Personal]\n6:30 PM to 8:00 PM: School concert [Personal, Family]');
    assert.equal(await c.hear('@o', '.calendar friday'), await c.hear('@o', "what's on my calendar tomorrow?"));
    const week = await c.hear('@o', '.calendar week'); assert.match(week, /Saturday, December 26:\nAll day: Trip \[Family\]\n\nSunday, December 27:\nAll day: Trip \[Family\]\n\nTuesday, December 29:\n7:00 AM: Yoga/); assert.equal(week.match(/School concert/g)!.length, 1);
    assert.match(await c.hear('@o', '.calendar dentist'), /^"dentist" on your calendar:\nTomorrow, Friday, December 25, 9:00 AM.*\nTuesday, June 1, 2027, 9:00 AM: Dentist again/); assert.match(await c.hear('@o', '.calendar plumber'), /nothing with "plumber" in the coming year/);
    assert.equal(w.read, 3, 'read when added, and then kept a few minutes'); assert.equal(c.jobs.length, 0, 'no model sees any of it');
    // One does not answer: the last copy is used, and that is said. Without a copy, it is never "nothing".
    w.now += 10 * 60_000; w.feeds[B] = new Error('The page answered with code 404.'); assert.match(await c.hear('@o', '.calendar tomorrow'), /School concert \[Personal, Family\]\n\nFamily is as it was at 7:00 AM\. Its service refused the address \(code 404\)/); const n = w.read; await c.hear('@o', '.calendar tomorrow'); assert.equal(w.read, n, 'not asked again at once');
    (C as any).copies.clear(); w.now += 10 * 60_000; assert.match(await c.hear('@o', '.calendar'), /nothing on the calendars I could read\.\n\nNot included: Family/); (C as any).copies.clear(); w.feeds[A] = '<html>Sign in</html>'; w.now += 10 * 60_000; const none = await c.hear('@o', '.calendar'); assert.match(none, /could not read any of your calendars/); assert.ok(!/nothing on/.test(none) && !none.includes('private-'));
    assert.equal((await call('DELETE', `/api/home-calendar/${C.list()[0].id}`)).status, 200); assert.deepEqual(C.list().map((x: any) => x.label), ['Family']);
  } finally { c.conv.stop(); await rig.close(); }
});

test('private things stay private: who asks, where, and again at the time they are delivered', async () => {
  const rig = await makeRig(); const c = await chat(rig), w = world(rig), H = rig.core.parts.home, A = 'https://cal.example/a.ics';
  try {
    w.feeds[A] = ics(...ev('UID:1', 'SUMMARY:Secret dinner', 'DTSTART:20261224T190000')); await H.calendars.add('Mine', A);
    for (const q of ['.calendar', '.packages']) assert.match(await c.hear('@s', q), /Only the owner/); await c.hear('@s', "what's on my calendar today?"); assert.ok(!c.said.join().includes('Secret'));
    assert.match(await c.hear('@s', '.schedule every day 8am .calendar'), /Only the owner/);
    assert.match(await c.hear('@o', '.calendar'), /7:00 PM: Secret dinner/); assert.match(await c.hear('@o', '.schedule every day 8am .calendar'), /every day: \.calendar/);
    for (const change of [{ direct: false }, { encrypted: false }, { private: false }]) { Object.assign(c.room, { direct: true, encrypted: true, private: true }, change); for (const q of ['.calendar', '.packages', 'what is on my calendar today', '.schedule every day 8am .calendar', 'every day at 8am show my calendar']) assert.match(await c.hear('@o', q), /private, so I do not say it here/, JSON.stringify(change) + q); }
    assert.equal(rig.core.parts.reminders.open('owner').length, 1);
    // Somebody else came into the room since.
    Object.assign(c.room, { direct: true, encrypted: true, private: false }); w.now += 3_600_000; rig.core.parts.reminders.tick(); await until(() => /at this time: \.calendar/.test(c.said.at(-1)!)); assert.match(c.said.at(-1)!, /private, so I do not say it here/);
    c.room.private = true; w.now += DAY; w.feeds[A] = ics(...ev('UID:1', 'SUMMARY:Secret dinner', 'DTSTART:20261225T190000')); rig.core.parts.reminders.tick(); await until(() => /Today, Friday, December 25:\n7:00 PM: Secret dinner/.test(c.said.at(-1)!));
    rig.core.store.setSetting('safety.reach', 'pc'); w.now += DAY; assert.match(await c.hear('@o', '.calendar'), /safety setting/);
    // The real check of a room: nothing is known of one that is not a Matrix room.
    const other = await makeRig(); try { assert.equal(await other.core.parts.channels.private('matrix:!x:y'), false); assert.equal(await other.core.parts.channels.private('pretend:r'), false); } finally { await other.close(); }
  } finally { c.conv.stop(); await rig.close(); }
});

test('days in plain words', () => {
  const d = (s: string) => { const r = readDays(s, NOW), f = (x: number) => { const t = new Date(x); return `${t.getMonth() + 1}-${t.getDate()}`; }; return [f(r.from), f(r.to), r.words]; };
  assert.deepEqual(d(''), ['12-24', '12-25', '']); assert.deepEqual(d('tomorrow'), ['12-25', '12-26', '']); assert.deepEqual(d('week'), ['12-24', '12-31', '']); assert.deepEqual(d('friday'), ['12-25', '12-26', '']); assert.deepEqual(d('this weekend'), ['12-26', '12-28', '']); assert.deepEqual(d('next week'), ['12-28', '1-4', '']); assert.deepEqual(d('december 31'), ['12-31', '1-1', '']); assert.deepEqual(d('dentist next week'), ['12-28', '1-4', 'dentist']); assert.equal(d('lunch in Houston')[2], 'lunch in Houston');
});

test('parcel numbers count only when they are built right', () => {
  assert.ok(upsOk('1Z999AA10123456784') && !upsOk('1Z999AA10123456785')); assert.ok(uspsOk('9400100000000000000006') && !uspsOk('9400100000000000000001')); assert.ok(postOk('RB123456785US') && !postOk('RB123456784US')); assert.ok(fedexOk('568838414941') && fedexOk('449044304137821') && !fedexOk('568838414942')); assert.ok(dhlOk('1234567891') === (123456789 % 7 === 1));
  assert.deepEqual(numbers('Order 568838414941. 1Z999AA10123456784, 1z 999 aa1 01 2345 6784, USPS 9400 1000 0000 0000 0000 06').map(x => [x.carrier, x.number]), [['UPS', '1Z999AA10123456784'], ['USPS', '9400100000000000000006']]);
  assert.deepEqual(numbers('FedEx tracking number 568838414941, phone 555 0100').map(x => x.number), ['568838414941']); assert.deepEqual(numbers('FedEx invoice 568838414941'), []);
  for (const [s, want] of [['Delivered: your package', 'delivered'], ['Your package will be delivered Friday', ''], ['Your package was delivered', 'delivered'], ['Out for delivery', 'out'], ['Your order has shipped', 'moving'], ['We will email you when it has shipped', ''], ['It could not be delivered', 'trouble'], ['A label has been created', 'soon'], ['Your weekly news', '']] as const) assert.equal(stateOf(s), want, s);
  for (const bad of ['1Z ' + '1 '.repeat(100_000), '9'.repeat(100_000), 'FedEx tracking ' + '1234 '.repeat(30_000), 'delivered '.repeat(20_000)]) { const t = Date.now(); numbers(bad, 'fedex'); stateOf(bad); assert.ok(Date.now() - t < 1000, bad.slice(0, 12)); }
});

test('.packages: the newest word on each parcel, and the mail is not touched', { skip: ssl ? false : 'openssl is needed for the stand-in mail service' }, async () => {
  const cert = madeUpCertificate(tmpDir('daily-cert'), ssl!); mailTest.ca = cert.cert;
  const mail = await fakeMail(cert), rig = await makeRig(), c = await chat(rig), now = Date.now(), H = 3_600_000;
  try {
    const put = (id: string, ago: number, from: string, subject: string, text: string, more?: string[], where = 'INBOX') => mail.put(where, letter({ id: `${id}@x.example`, from, subject, text, at: now - ago * H, more }), [], now - ago * H);
    assert.match(await c.hear('@o', '.packages'), /no mailbox has been added/);
    await rig.core.parts.email.addAccount({ address: mail.user, name: 'Rosa', password: mail.password, imap: mail.imap, smtp: mail.smtp });
    put('1', 60, 'Desk Shop <hi@desks.example>', 'Your order has shipped', 'It goes with UPS: 1Z999AA10123456784. See https://evil.example/pay'); put('2', 5, 'UPS <info@ups.com>', 'UPS Update: Out for delivery', 'Number 1Z999AA10123456784. Expected delivery: Thursday, December 24');
    put('3', 50, 'USPS <auto@usps.com>', 'Item shipped', '9400 1000 0000 0000 0000 06', undefined, 'Archive'); put('4', 20, 'USPS <auto@usps.com>', 'Your item was delivered', '9400100000000000000006');
    put('5', 4, 'UPS <info@ups.com>', 'Delivery problem', '1Z999AA10123456784 pay now', ['Authentication-Results: mx.home.example; dmarc=fail']); put('6', 3, 'Lamp Shop <a@lamps.example>', 'Your lamp has shipped www.evil.example', 'Thanks'); put('7', 900, 'UPS <info@ups.com>', 'Out for delivery', '1Z999AA10123456784'); put('8', 2, 'Ann <ann@x.example>', 'Dinner', 'I delivered the cake');
    await c.hear('@o', 'what packages are coming?'); const out = c.said.at(-1)!;
    assert.match(out, /^On the way:\n- UPS 1Z999AA10123456784, from Desk Shop: out for delivery \(email of .*\)\. On .* the email said it comes: Thursday, December 24\n {2}https:\/\/www\.ups\.com\/track\?tracknum=1Z999AA10123456784\n\nDelivered in the last three days:\n- USPS 9400100000000000000006: delivered/);
    assert.match(out, /without a number I could check:\n- Lamp Shop, .*: "Your lamp has shipped"/); assert.match(out, /left out one email that did not really come/); assert.ok(!/evil|cake|Dinner/.test(out)); assert.equal(c.jobs.length, 0);
    assert.ok([...mail.folders.values()].every(f => f.mails.every(m => m.flags.size === 0)), 'nothing is marked as read'); assert.ok(mail.orders.every(o => !/^(?:UID )?(?:SELECT|STORE|MOVE|COPY|APPEND)/.test(o)));
    await mail.close(); (rig.core.parts.email as any).close(); await c.hear('@o', '.packages'); await until(() => /I could not read rosa@home\.example/.test(c.said.at(-1)!)); assert.ok(!/no parcel/.test(c.said.at(-1)!));
    assert.deepEqual(readParcels([]), { parcels: [], loose: [], forged: 0 });
  } finally { delete mailTest.ca; c.conv.stop(); await rig.close(); await mail.close().catch(() => {}); }
});

test('.weather: the place, the days, the credit and the warnings', async () => {
  for (const [s, place, when] of [['', '', ''], ['Austin tomorrow', 'Austin', 'tomorrow'], ['week', '', 'week'], ['for Dallas TX on friday', 'Dallas TX', 'friday'], ['tomorrow in Austin', 'Austin', 'tomorrow'], ['Friday Harbor', 'Friday Harbor', ''], ['Austin this weekend', 'Austin', 'weekend'], ['Austin, Texas for the week?', 'Austin, Texas', 'week'], ['19103 tonight', '19103', 'today']]) assert.deepEqual(readWeather(s), { place, when }, s);
  const rig = await makeRig(); const c = await chat(rig, false), w = world(rig), ask = async (who: string, q: string) => { await c.hear(who, q); await until(() => c.said.at(-1) !== 'Looking at the weather...'); return c.said.at(-1)!; };
  try {
    w.alerts = [{ event: 'Winter Storm Warning', severity: 'Severe', headline: 'Snow until Friday', status: 'Actual', messageType: 'Alert', ends: '2026-12-26T00:00:00-06:00' }, { event: 'Old', status: 'Actual', ends: '2026-12-01T00:00:00Z' }, { event: 'Drill', status: 'Test' }];
    const t = await ask('@s', '.weather Austin TX tomorrow'); assert.equal(t, 'Weather for Austin, Texas\nTomorrow, Friday, Dec 25: rain, 41 to 61 °F, 20% chance of rain or snow, wind up to 12 mph\n\nWarnings of the National Weather Service:\n- Winter Storm Warning (severe): Snow until Friday\n\nWeather data by Open-Meteo.com (https://open-meteo.com/), CC BY 4.0. Places from GeoNames.');
    // Only the place is sent, and the program's name.
    assert.deepEqual(w.asked.map(a => a.url.host), ['geocoding-api.open-meteo.com', 'api.open-meteo.com', 'api.weather.gov']); assert.equal(w.asked[0].url.searchParams.get('name'), 'austin, texas'); assert.ok(w.asked.every(a => a.headers['User-Agent'] === 'atlas-ai-command')); assert.equal(w.asked[2].url.search, '?point=30.2671,-97.7431'.replace('30.2671', (30.26715).toFixed(4)));
    w.alerts = null; assert.match(await ask('@s', '.weather Austin TX'), /^Weather for Austin, Texas\nNow: partly cloudy, 50 °F\nToday, Thursday[\s\S]*could not check for weather warnings/); assert.equal((await ask('@s', '.weather Austin TX week')).match(/chance of/g)!.length, 7); assert.match(await ask('@s', '.weather Austin TX weekend'), /Texas\nSaturday, Dec 26.*\nSunday, Dec 27[^\n]*\n\n/);
    const p = await ask('@s', '.weather Paris, France'); assert.match(p, /Weather for Paris, Ile-de-France, France[\s\S]*°C.*km\/h/); assert.ok(!/warnings/.test(p)); assert.match(await ask('@s', '.weather Nowhereville'), /I know no place called/);
    // The saved town is the owner's own.
    rig.core.store.setSetting('home.place', { town: 'Austin' }); assert.match(await ask('@o', '.weather'), /Weather for Austin/); assert.match(await ask('@s', '.weather'), /^Which town\?/); assert.match(await ask('@s', 'what is the weather in Austin tomorrow?'), /Tomorrow, Friday/);
    rig.core.parts.home.hooks.fetch = async () => { throw new Error('secret detail'); }; w.now += DAY; const bad = await ask('@s', '.weather Austin TX'); assert.match(bad, /could not be reached/); rig.core.store.setSetting('safety.reach', 'pc'); assert.match(await ask('@s', '.weather Austin TX'), /safety setting/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('requests with a time are told from ordinary words', () => {
  const t = (s: string) => { const r = readTimed(s, NOW); return r && [r.when, r.what, r.command]; };
  assert.deepEqual(t('Atlas, every weekday at 6:30am give me the weather for Austin'), ['every weekday at 6:30am', 'weather for Austin', true]); assert.deepEqual(t('every day at 8am show my calendar'), ['every day at 8am', 'calendar', true]); assert.deepEqual(t('every friday at 5pm what is on in Austin this weekend'), ['every friday at 5pm', 'events in Austin this weekend', true]);
  assert.deepEqual(t('Can you give me the weather for Austin tomorrow every day at 8 pm?'), ['every day at 8 pm', 'weather for Austin tomorrow', true]); assert.deepEqual(t('every day at 8pm give me the weather for Austin tomorrow'), ['every day at 8pm', 'weather for Austin tomorrow', true]); assert.deepEqual(t('every day at 7am tell me a joke about cats.'), ['every day at 7am', 'tell me a joke about cats.', false]); assert.deepEqual(t('every day at 9am, show my packages'), ['every day at 9am', 'packages', true]);
  for (const s of ['every day I walk the dog, is that enough?', 'every day at 8am I walk the dog, is that enough?', 'every day at 8am is too early for school', 'I take the bus every day at 8am', 'tomorrow at 8am show my calendar', 'every day show my calendar', 'show me the weather for Austin', 'every night at 3am what is that noise in the attic?', 'why does my cat wake me every day at 5am', 'every monday at 9am my computer restarts, tell me why', 'He said "every day at 8am show my calendar"']) assert.equal(t(s), null, s);
  assert.throws(() => t('every day at 6:30 give me the weather for Austin'), /am or pm/); assert.equal(t('every day at 18:30 show my calendar')![1], 'calendar'); assert.throws(() => t('every day at 8 show my calendar'), /am or pm/);
  for (const s of ['what is the weather like on Mars and why', 'how is the weather usually in Austin', 'what is on my mind', 'is the weather in Austin good for a dog', 'my calendar is full, what do I do', 'where is my package from the 1990s', 'weather app for Austin', 'what is on tv tonight']) assert.equal(asCommand(s, NOW), null, s);
  for (const s of ['every '.repeat(400), 'every day at 8am ' + 'give me '.repeat(200), 'at '.repeat(700) + 'every']) { const a = Date.now(); t(s); asCommand(s, NOW); assert.ok(Date.now() - a < 1000); }
});

test('a schedule in plain words: said back, undone, and as strict as .schedule', async () => {
  const rig = await makeRig(); const c = await chat(rig), w = world(rig), R = rig.core.parts.reminders;
  try {
    await c.hear('@s', '.remind me tomorrow at 5pm cake'); const said = await c.hear('@s', 'Atlas, every weekday at 6:30am give me the weather for Austin'); assert.match(said, /by myself Friday 25 December 2026 at 06:30, every weekday: \.weather for Austin\n\nIf that is not what you meant, send \.reminders done 1 to undo it\./);
    w.now = new Date(2026, 11, 25, 6, 31).getTime(); R.tick(); await until(() => /at this time: \.weather for Austin\n\n?Weather for Austin/.test(c.said.at(-1)!) || /at this time: \.weather[\s\S]*Weather for Austin/.test(c.said.at(-1)!)); assert.equal(c.jobs.length, 0);
    await c.hear('@s', '.reminders'); assert.match(await c.hear('@s', '.reminders done 2'), /Taken off the list: \.weather/);
    assert.match(await c.hear('@o', 'every day at 7am tell me a joke'), /every day: tell me a joke/); c.room.encrypted = false; assert.match(await c.hear('@o', 'every day at 7am tell me a joke'), /encrypted room/); assert.match(await c.hear('@o', 'every day at 7 give me the weather for Austin'), /am or pm/); c.room.encrypted = true;
    const n = R.open().length; await c.hear('@o', 'every day at 8am I walk the dog, is that enough?'); assert.equal(R.open().length, n); assert.equal(c.jobs.length, 1, 'that is a question for a brain');
    // On the Home screen setting one asks for the PIN, as .schedule does, and reading does not.
    const say = async (text: string) => (await fetch(rig.core.url + '/api/home/say', { method: 'POST', headers: { Authorization: `Bearer ${rig.core.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })).status;
    assert.ok((await fetch(rig.core.url + '/api/safety/pin', { method: 'POST', headers: { Authorization: `Bearer ${rig.core.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '4071' }) })).ok); const before = R.open().length;
    for (const x of ['every day at 8am show me the weather in Austin', '.ask every day at 8am show me the weather in Austin', '.schedule every day at 8am .weather Austin']) assert.equal(await say(x), 423, x); assert.equal(R.open().length, before); for (const x of ['.weather Austin', '.calendar', '.packages', 'what is the weather in Austin']) assert.equal(await say(x), 200, x);
    for (const [method, at] of [['POST', '/api/home-calendar'], ['DELETE', '/api/home-calendar/0123456789ab']]) assert.equal((await fetch(rig.core.url + at, { method, headers: { Authorization: `Bearer ${rig.core.token}`, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}) })).status, 423);
    for (const x of ['weather', 'calendar', 'packages']) assert.ok(rig.core.parts.home.topic(x)); assert.match(await c.hear('@s', '.help'), /\.weather <town>/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('a calendar file is taken whole or not at all, and only over a safe line', { skip: ssl ? false : 'openssl is needed' }, async () => {
  const c = madeUpCertificate(tmpDir('feed-cert'), ssl!), big = 'x'.repeat(3_500_000);
  const srv = https.createServer({ key: c.key, cert: c.cert }, (req, res) => { if (req.url === '/no') { res.writeHead(404); return res.end(); } res.setHeader('content-type', 'text/calendar'); res.end(req.url === '/big' ? big : 'BEGIN:VCALENDAR'); }); await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
  const at = `https://localhost:${(srv.address() as AddressInfo).port}`, sig = AbortSignal.timeout(10_000), o = { ca: c.cert, public: () => true, lookup: (_: string, done: any) => done(null, [{ address: '127.0.0.1', family: 4 }]), file: { accept: 'text/calendar', most: 4_000_000 } };
  try {
    assert.equal((await readShop(at + '/a', sig, o)).html, 'BEGIN:VCALENDAR'); assert.equal((await readShop(at + '/big', sig, o)).html.length, big.length);
    await assert.rejects(readShop(at + '/big', sig, { ...o, file: { accept: 'x', most: 1_000_000 } }), /too large/); await assert.rejects(readShop(at + '/no', sig, o), /code 404/); await assert.rejects(readShop(at + '/a', sig, { ...o, public: undefined }), /not on the internet/); await assert.rejects(readShop(at + '/a', sig, { ...o, file: undefined }));
  } finally { srv.closeAllConnections(); await new Promise<void>(r => srv.close(() => r())); }
});

test('a room is private only when it is encrypted and holds nobody but the owner and Atlas', async () => {
  const m = new MatrixChannel({ dataDir: tmpDir('room'), knows: () => true, rooms: () => [] }) as any, owner = (id: string) => id === '@o:x';
  Object.assign(m, { ac: new AbortController(), d: { userId: '@atlas:x' }, joined: new Set(['!r:x']) }); Object.defineProperty(m, 'ready', { value: true });
  const is = (encrypted: boolean, members: [string, string][]) => { m.rooms.set('!r:x', { id: '!r:x', loaded: true, encrypted, members: new Map([['@atlas:x', 'join'], ...members]), sending: Promise.resolve() }); return m.private('!r:x', owner); };
  assert.equal(await is(true, [['@o:x', 'join']]), true); assert.equal(await is(false, [['@o:x', 'join']]), false); assert.equal(await is(true, [['@o:x', 'join'], ['@s:x', 'invite']]), false); assert.equal(await is(true, [['@o:x', 'join'], ['@s:x', 'join']]), false); assert.equal(await is(true, [['@s:x', 'join']]), false); assert.equal(await is(true, []), false); assert.equal(await m.private('!other:x', owner), false);
  m.http = async () => { throw new Error('gone'); }; m.rooms.set('!r:x', { id: '!r:x', loaded: false, encrypted: true, members: new Map(), sending: Promise.resolve() }); assert.equal(await m.private('!r:x', owner), false, 'not known is not private');
});

test('what an independent look found: joined rooms, long lines, other sentences, numbers in the change log', async () => {
  const { readTimed, asCommand } = await import('../src/core/home/plain.ts'), { readReminder } = await import('../src/core/home/when.ts'), { stateOf } = await import('../src/core/home/packages.ts');
  const now = new Date(2026, 11, 24, 15).getTime(), rem = (s: string) => readReminder(s, now);
  for (const s of ['find me a gym that opens every day at 5am', 'can you tell me what happens every day at 5pm?', 'write me a poem about a man who runs every day at 6am']) assert.equal(readTimed(s, now), null, s);
  assert.equal(readTimed('tell me a joke every day at 7am', now)?.what, 'tell me a joke');
  const t = Date.now(); asCommand('?'.repeat(60_000) + 'x', now); assert.ok(Date.now() - t < 200);
  for (const s of ['the 1st of every month to pay rent', 'on the 1st of each month pay rent']) { const r = rem(s); assert.deepEqual([r.repeat, r.text, new Date(r.dueAt).getDate()], ['monthly', 'pay rent', 1], s); }
  for (const s of ['monday to friday 9am standup', 'every day at noon for 2 weeks lunch', 'every day 8am for a week pills']) assert.throws(() => rem(s), { status: 400 }, s);
  assert.equal(new Date(rem('every 2 hours starting at 9am until 5pm water').until!).getHours(), 17);
  assert.equal(stateOf('Has your package been delivered?'), ''); assert.equal(stateOf('Your package was delivered.'), 'delivered');
  const rig = await makeRig(), { core } = rig, H = core.parts.home;
  try {
    const sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person.id; H.hooks.fetch = async () => { throw new Error('no'); };
    const as = (id: string, over: any = {}) => ({ person: core.people.get(id), space: 'matrix:!a:x', solo: true, encrypted: true, wait: true, say: async () => {}, ...over });
    await H.command('find', 'home 19103', as(sam)); await H.command('find', 'home off', as(sam)); assert.ok(!JSON.stringify(core.store.all('SELECT * FROM change_log')).includes('19103'));
    // A reminder set in private is counted in a shared room, and not read out.
    await H.command('remind', 'me tomorrow 9am ask the doctor', as('owner')); const there = await H.command('reminders', '', as('owner', { space: 'matrix:!b:x', solo: false })); assert.ok(!there.includes('doctor')); assert.match(there, /1 more, set somewhere else/);
    assert.match(await H.command('reminders', '', as('owner')), /doctor/);
    // After words of strangers from the web, a reminder is asked about, and looking on is not.
    const def = (n: string) => core.tools.get(n)!; assert.ok(def('look_up').theirs && def('look_up').onlyLooks && def('set_reminder').lasts && def('cancel_reminder').lasts);
  } finally { await rig.close(); }
});
