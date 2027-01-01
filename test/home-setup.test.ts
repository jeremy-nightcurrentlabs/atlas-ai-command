// The home assistant wizard: the answers, the plan that is set up, and taking it back. The weather is a stand-in, and no real service is reached.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readEvents } from '../src/core/home/events.ts';
import { dayNo, onDay, today, wall } from '../src/core/home/zone.ts';
import { makeRig, type Rig } from './helpers.ts';
import { checked, plan } from '../src/core/home/setup.ts';

const NOW = new Date(2026, 11, 24, 9, 30).getTime(), DAY = 86_400_000;        // a Thursday
type Call = { status: number; data: any };

async function world(rig: Rig, reach = 'internet') {
  const { core } = rig, w = { now: NOW, broken: false, sent: [] as string[], home: [] as string[], asked: 0 };
  core.parts.reminders.setClock(() => w.now); core.store.setSetting('safety.reach', reach);
  const allow = core.safety.allowUrl.bind(core.safety); (core.safety as any).allowUrl = async (u: string) => (core.safety.reach() === 'internet' ? 'internet' : allow(u.replace(/\/\/[^/]+/, '//93.184.216.34')));
  core.parts.home.hooks.fetch = async (u: string) => {
    w.sent.push(u); const url = new URL(u), json = (v: unknown) => Response.json(v); if (w.broken) throw new Error('ENOTFOUND');
    if (url.host.startsWith('geocoding')) return json({ results: url.searchParams.get('name') === 'Nowhere' ? [] : [{ name: url.searchParams.get('name'), admin1: 'Texas', country_code: 'US', latitude: 30.2, longitude: -97.7 }] });
    if (url.host === 'api.weather.gov') return json({ features: [] });
    return json({ current: { temperature_2m: 50, weather_code: 2 }, daily: { time: ['2026-12-24', '2026-12-25'], weather_code: [0, 63], temperature_2m_max: [60, 61], temperature_2m_min: [40, 41], precipitation_probability_max: [20, 20], wind_speed_10m_max: [12, 12] } });
  };
  const { speak } = core.parts.channels; core.parts.channels.speak = async (s: string, t: string) => { if (s === 'home:pc') w.home.push(t); return speak(s, t); };
  (core.jobs as any).submitText = () => { w.asked++; return { id: 'x', result: 'failed', detail: 'no' }; };
  const call = async (method: string, at: string, body?: unknown): Promise<Call> => { const r = await fetch(core.url + '/api/home-setup' + at, { method, headers: { Authorization: `Bearer ${core.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json() }; };
  const answer = async (id: string, value: unknown) => { const r = await call('POST', '/answer', { id, value }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
  const go = async () => { const r = await call('POST', '/go', {}); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
  const of = (d: any, id: string) => d.results.find((x: any) => x.id === id);
  const open = (): any[] => core.parts.reminders.open('owner'), named = (t: string) => open().filter(r => r.text.includes(t));
  const quick = async (town = 'Austin') => { await answer('place', { town }); await answer('morning', { at: '06:30', weekend: 'same' }); return answer('summary', { what: ['weather', 'reminders'] }); };
  return { w, call, answer, go, of, open, named, quick, core, C: core.parts.checkins, memory: () => core.store.all<{ text: string }>('SELECT text FROM home_memory ORDER BY n').map(r => r.text) };
}
const at = (r: any) => { const x = wall(r.dueAt, r.zone); return `${x.h}:${String(x.mi).padStart(2, '0')}`; };
/** Is one of these words anywhere in the database, in old pages or in the write-ahead file too? */
const inFiles = (dir: string, words: string[]) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile() && /\.(?:db|sqlite)/.test(f.name) && !/-shm$/.test(f.name)).flatMap(f => { const b = fs.readFileSync(path.join(f.parentPath, f.name)); return words.filter(x => b.includes(x)).map(x => `${f.name}: ${x}`); });

test('a few questions: a summary with the weather right away, without a model, and the one of the day still comes', async () => {
  const rig = await makeRig(), { w, call, answer, go, of, quick, core, C } = await world(rig);
  for (const b of core.brains.list()) core.brains.remove(b.row.id);
  try {
    let v = (await call('GET', '')).data; assert.deepEqual(v.counts, { done: 0, all: v.asks.length }); assert.ok(v.asks.length < v.questions.length && !v.asks.includes('kids')); assert.deepEqual(v.day, { week: [], free: [] }); assert.equal(v.at, ''); assert.deepEqual(v.plan, []); assert.equal(v.ready.model, false); assert.equal(v.starting.morning.at, '07:00');
    assert.equal((await call('POST', '/go', {})).status, 400, 'nothing in the plan yet');
    assert.equal((await answer('name', null)).at, 'place'); assert.equal((await answer('place', { town: 'Austin' })).at, 'people'); assert.equal((await answer('morning', { at: '06:30', weekend: 'same' })).at, 'people'); v = await answer('summary', { what: ['weather', 'calendar', 'reminders'] }); assert.equal(v.at, 'people'); assert.equal(v.counts.done, 4); assert.deepEqual(v.day.week.map((x: any) => [x.at, x.id]), [['06:30', 'summary']]); assert.deepEqual(v.plan.map((i: any) => i.id), ['summary']);
    assert.deepEqual(w.sent, [], 'nothing left this PC so far'); assert.equal(core.store.getSetting('home.place', null), null);
    assert.equal((await call('POST', '/at', { at: 'work' })).data.at, 'work');
    const d = await go(); assert.match(d.summary, /Weather for Austin, Texas:\nNow: partly cloudy, 50 °F/); assert.deepEqual(w.home, [d.summary], 'in the chat once'); assert.equal(w.asked, 0);
    assert.match(of(d, 'summary').words, /^Every day at 6:30 AM\. This comes with it once it is set up: your calendar\.$/); assert.equal(d.view.made, 1); assert.equal(d.view.doneAt, NOW); assert.deepEqual(core.store.getSetting('home.place', null), { town: 'Austin' });
    assert.deepEqual([C.state.brief.on, C.state.brief.minute, C.state.brief.days.length], [true, 390, 7]);
    // Again: nothing new, and no second summary. The regular one comes the next morning.
    const again = await go(); assert.equal(again.summary, ''); assert.equal(w.home.length, 1); await C.tick(); assert.equal(w.home.length, 1); w.now = new Date(2026, 11, 25, 6, 31).getTime(); await C.tick(); assert.equal(w.home.length, 2);
    const s = await (await fetch(core.url + '/api/state', { headers: { Authorization: `Bearer ${core.token}` } })).json() as any; assert.deepEqual(s.parts.homeSetup, { done: true, at: '' }); assert.ok(!JSON.stringify(s).includes('Austin'));
    assert.ok(!JSON.stringify(core.store.all('SELECT * FROM change_log')).includes('Austin')); await quick();
  } finally { await rig.close(); }
});

test('the whole plan: each line becomes the right thing, and a second time changes instead of doubling', async () => {
  const rig = await makeRig(), { call, answer, go, of, open, named, quick, core, C, memory } = await world(rig);
  try {
    core.store.setSetting('home.place', { zip: '78701', town: 'Waco' }); core.parts.reminders.create('owner', { text: 'My own', dueAt: NOW + DAY });
    await quick(); await answer('work', { kind: 'out' }); await answer('way', { leave: '08:00', back: '17:00', how: 'bike' }); await answer('evening', { want: 'yes', at: '20:00' }); await answer('people', { who: ['partner', 'pets'] });
    await answer('chores', { what: ['bins'], binsDays: [2, 5] }); await answer('bills', { what: ['rent'], rentDay: 31 }); await answer('health', { what: ['water'] }); await answer('own', { text: 'every Sunday 5pm call Mum\nremind me every monday 9am to call Ann\ndo the thing' });
    const own = (await call('GET', '')).data.plan.filter((x: any) => x.from === 'own' && x.deed.do === 'own'); assert.equal(own[0].title, 'Call Mum'); assert.match(own[0].said, /^Every week, next on Sunday .* at 5:00 PM\.$/); assert.ok(own[2].trouble, 'no time in it, and the plan says so');
    await answer('likes', { what: ['music'] }); await answer('watch', { what: ['rain', 'mail'] }); await answer('voice', { how: 'all' }); await answer('devices', { kind: 'none' }); assert.equal((await answer('notes', { text: 'we do not eat meat\nmy PIN is 4711' })).at, 'name');
    const d = await go(), bad = d.results.filter((r: any) => !r.ok).map((r: any) => r.id); assert.deepEqual(bad, ['own-2', 'likes-music', 'eye-mail', 'note-1'], JSON.stringify(d.results));
    assert.match(of(d, 'likes-music').words, /Needs a key for web search/); assert.match(of(d, 'own-2').words, /When should I remind you/); assert.match(of(d, 'note-1').words, /did not keep it/);
    const [back, leave] = named('.weather Austin today'); assert.equal(at(back), '16:45'); assert.deepEqual([at(leave), leave.repeat, leave.kind, leave.space], ['7:30', 'weekdays', 'ask', 'home:pc']); assert.equal(at(named('.weather Austin tomorrow')[0]), '20:00');
    const [bins] = named('bins'); assert.deepEqual([bins.repeat, bins.kind, at(bins), wall(bins.dueAt).wd], ['on:2,5', 'remind', '19:00', 5]);
    assert.deepEqual(named('glass of water').map(at).sort(), ['10:00', '12:00', '14:00', '16:00', '18:00']); assert.match(of(d, 'water').words, /^Every day at 10:00 AM, 12:00 PM, 2:00 PM, 4:00 PM and 6:00 PM\.$/); assert.ok(open().every(r => r.dueAt > NOW));
    assert.equal(named('call Mum')[0].repeat, 'weekly'); assert.equal(named('call Ann')[0].text, 'call Ann');
    assert.deepEqual(C.state.eye.list.map((i: any) => i.text), ['Tell me when rain, snow or ice is likely around 8:00 AM or 5:00 PM, when I am on my way', 'Tell me when rain or snow is coming in the next hours']); assert.deepEqual([C.state.eye.on, C.state.eye.from, C.state.eye.to], [true, 6, 21]);
    assert.deepEqual(memory(), ['At home with me: a partner, pets', 'we do not eat meat']); assert.equal(core.store.getSetting<any>('home.voice', null).aloud, true); assert.deepEqual(core.store.getSetting('home.place', null), { zip: '78701', town: 'Austin' });
    const ids = open().map(r => r.id).sort(), n = d.view.made; assert.equal((await go()).view.made, n); assert.deepEqual(open().map(r => r.id).sort(), ids); assert.equal(C.state.eye.list.length, 2); assert.equal(memory().length, 2);
    // Other answers: the same things move, what is not wanted goes, and the rest is left alone.
    await answer('chores', { what: ['bins'], binsDays: [2], binsAt: '18:00' }); await answer('health', null); await answer('own', { text: 'remind me every monday 9am to call Ann' }); await answer('people', { who: ['me'] }); await answer('place', { town: 'Dallas' });
    const e = await go(); assert.deepEqual(named('bins').map(r => [at(r), r.repeat]), [['18:00', 'weekly']]); assert.equal(named('water').length, 0); assert.equal(named('Mum').length, 0); assert.ok(ids.includes(named('Ann')[0].id)); assert.equal(named('Austin').length, 0); assert.equal(named('Dallas').length, 3); assert.deepEqual(memory(), ['we do not eat meat']); assert.equal(named('My own').length, 1); assert.match(e.summary, /Dallas/);
    // In the plan itself.
    assert.equal((await call('POST', '/item', { id: 'bins', at: '17:15', days: [3, 1] })).data.plan.find((i: any) => i.id === 'bins').at, '17:15'); await call('POST', '/item', { id: 'evening', on: false }); const f = await go(); assert.deepEqual(named('bins').map(r => [at(r), r.repeat]), [['17:15', 'on:1,3']]); assert.equal(named('tomorrow').length, 0); assert.match(of(f, 'evening').words, /Taken away/);
    // A new answer wins over a time that was moved in the plan before.
    const p = (await answer('chores', { what: ['bins'], binsDays: [2], binsAt: '20:00' })).plan.find((i: any) => i.id === 'bins'); assert.deepEqual([p.at, p.days], ['20:00', [1, 3]]);
    await answer('watch', null); await answer('work', null); await go(); assert.equal(C.state.eye.list.length, 0); assert.equal(C.state.eye.on, false);
  } finally { await rig.close(); }
});

test('the 31st in short months, and times in the zone of the owner', async () => {
  const rig = await makeRig(), { w, answer, go, named, core } = await world(rig), Z = 'Pacific/Honolulu';
  try {
    core.parts.reminders.setZone('owner', Z); w.now = onDay(dayNo(2027, 1, 3), 600, Z);
    await answer('morning', { at: '09:30', weekend: 'same' }); await answer('summary', { what: [] }); await answer('bills', { what: ['rent'], rentDay: 31 }); await answer('health', { what: ['pills'] }); await go();
    const days = () => named('rent').map(r => { const x = wall(r.dueAt, Z); return [x.mo + 1, x.d, x.h, r.repeat]; }); assert.deepEqual(days(), [[2, 28, 9, 'none'], [3, 31, 9, 'monthly']]);
    const [pills] = named('medicine'); assert.equal(pills.zone, Z); assert.equal(at(pills), '10:00'); assert.equal(today(pills.dueAt, Z), today(w.now, Z) + 1, 'ten o\'clock is now, so it begins tomorrow');
    w.now = onDay(dayNo(2027, 3, 1), 600, Z); core.parts.reminders.tick(); assert.deepEqual(days(), [[4, 30, 9, 'monthly']]); await go(); assert.deepEqual(days(), [[4, 30, 9, 'monthly']]);
  } finally { await rig.close(); }
});

test('what was changed or taken away by hand stays so, until its line changes', async () => {
  const rig = await makeRig(), { call, answer, go, of, named, quick, core, C } = await world(rig), R = core.parts.reminders;
  try {
    await quick(); await answer('chores', { what: ['bins', 'plants'] }); await answer('health', { what: ['water'] }); await answer('watch', { what: ['rain'] }); await go();
    R.update(named('bins')[0].id, { text: 'Put the blue bins out' }); R.remove(named('plants')[0].id); R.remove(named('glass')[0].id); C.setBrief({ at: '09:00' }); C.setEye({ on: false });
    let d = await go(); assert.equal(named('bins')[0].text, 'Put the blue bins out'); assert.equal(named('bins').length, 1); assert.equal(named('plants').length, 0); assert.equal(named('glass').length, 4); assert.equal(C.state.brief.minute, 540); assert.equal(C.state.eye.on, false); assert.match(of(d, 'bins').words, /changed this yourself/); assert.match(of(d, 'plants').words, /not made again/);
    // Their lines change.
    await answer('chores', { what: ['bins', 'plants'], binsAt: '18:00', plantsDays: [0] }); await answer('morning', { at: '07:15', weekend: 'same' }); d = await go(); assert.deepEqual(named('bins').map(r => [r.text, at(r)]), [['Put the bins out', '18:00']]); assert.equal(named('plants').length, 1); assert.equal(C.state.brief.minute, 435); assert.equal(C.state.eye.on, false);
    // Not wanted any more, but changed by hand: it stays, and only once, also when it is wanted again.
    R.update(named('bins')[0].id, { text: 'Bins, both of them' }); await call('POST', '/item', { id: 'bins', on: false }); d = await go(); assert.equal(of(d, 'bins').ok, false); assert.equal(named('ins').length, 1);
    await call('POST', '/item', { id: 'bins', on: true }); await go(); assert.deepEqual(named('ins').map(r => r.text), ['Put the bins out']);
    // Taken away by hand, and then turned on once more here.
    R.remove(named('plants')[0].id); await call('POST', '/item', { id: 'plants', on: false }); await call('POST', '/item', { id: 'plants', on: true }); await go(); assert.equal(named('plants').length, 1);
    // What the person has already is theirs: not doubled, and not taken away.
    R.create('owner', { text: 'Feed the pets', dueAt: onDay(today(NOW) + 1, 1080), repeat: 'daily' }); await answer('people', { who: ['pets'] }); await answer('pets', { what: ['evening'] }); await go(); assert.equal(named('pets').length, 1); await call('POST', '/undo', {}); assert.equal(named('pets').length, 1);
  } finally { await rig.close(); }
});

test('undo puts everything back, and deleting leaves nothing of the answers in the file', async () => {
  const rig = await makeRig(), { call, answer, go, open, named, quick, core, C, memory } = await world(rig); let closed = false;
  try {
    core.store.setSetting('home.place', { town: 'Waco' }); C.setBrief({ on: true, at: '09:10', days: [1], off: ['mail'] }); C.add('tell me about the boiler'); core.store.setSetting('home.voice', { aloud: false, reminders: false, speed: 1.2 });
    const before = JSON.stringify([C.state.brief.minute, C.state.brief.days, C.state.brief.off, C.state.brief.on, C.state.eye.on, C.state.eye.from, C.state.eye.list]), now = () => JSON.stringify([C.state.brief.minute, C.state.brief.days, C.state.brief.off, C.state.brief.on, C.state.eye.on, C.state.eye.from, C.state.eye.list]);
    await quick('Zanzibartown'); await answer('chores', { what: ['bins'] }); await answer('health', { what: ['pills'] }); await answer('own', { text: 'every Sunday 5pm call Grizelda' }); await answer('watch', { what: ['rain'] }); await answer('voice', { how: 'all' }); await answer('notes', { text: 'we like Xylophones' });
    await go(); assert.notEqual(now(), before); assert.equal(C.state.eye.on, true); assert.equal(core.store.getSetting<any>('home.voice', null).speed, 1.2);
    let v = (await call('POST', '/undo', {})).data; assert.equal(now(), before); assert.equal(open().length, 0); assert.deepEqual(memory(), []); assert.deepEqual(core.store.getSetting('home.place', null), { town: 'Waco' }); assert.equal(core.store.getSetting<any>('home.voice', null).aloud, false); assert.equal(v.made, 0); assert.equal(v.doneAt, 0); assert.equal(v.at, 'plan'); assert.equal(v.answers.place.town, 'Zanzibartown');
    // Deleted after it was set up: that stays, and can be changed and taken back later.
    await go(); v = (await call('DELETE', '')).data; assert.deepEqual([v.answers, v.plan, v.at], [{}, [], '']); assert.equal(named('bins').length, 1); assert.ok(v.made > 3);
    const row = core.store.get<{ state: string }>('SELECT state FROM home_setup')!.state; for (const x of ['Zanzibartown', 'Grizelda', 'Xylophones', '06:30']) assert.ok(!row.includes(x), x);
    core.parts.reminders.remove(named('medicine')[0].id); await call('GET', ''); assert.ok(!core.store.get<{ state: string }>('SELECT state FROM home_setup')!.state.includes('pills'));
    await quick('Zanzibartown'); await go(); assert.equal(named('bins').length, 1, 'no answer spoke about it, so it stays'); await answer('chores', { what: ['bins'], binsAt: '17:00' }); await go(); assert.deepEqual(named('bins').map(at), ['17:00']);
    await call('POST', '/undo', {}); assert.equal(open().length, 0); assert.equal(now(), before); await call('DELETE', '');
    await rig.close(); closed = true; assert.ok(inFiles(rig.dir, ['boiler']).length > 0, 'this does look into the file'); assert.deepEqual(inFiles(rig.dir, ['Zanzibartown', 'Grizelda', 'Xylophones', '"pills"', '06:30']), []);
  } finally { if (!closed) await rig.close(); }
});

test('without the internet nothing is sent, and the rest works; a yes on the screen allows it', async () => {
  const rig = await makeRig(), { w, call, answer, go, of, named, quick, core } = await world(rig, 'pc');
  try {
    const no = await call('POST', '/town', { town: 'Austin' }); assert.equal(no.status, 409); assert.equal(no.data.need, 'internet'); assert.ok(no.data.error);
    await quick(); await answer('evening', { want: 'yes' }); await answer('chores', { what: ['bins'] }); const d = await go(); assert.deepEqual(w.sent, []); assert.equal(of(d, 'evening').ok, false); assert.match(of(d, 'evening').words, /may not use the internet/); assert.equal(named('bins').length, 1); assert.match(d.summary, /^Your summary for/); assert.match(of(d, 'summary').words, /once it is set up: the weather/);
    assert.equal((await call('POST', '/internet', {})).data.internet, true); assert.equal(core.safety.reach(), 'internet'); const e = await go(); assert.equal(of(e, 'evening').ok, true); assert.match(e.summary, /Austin, Texas/, 'the first one had no weather, so there is another'); assert.equal(named('tomorrow').length, 1);
    assert.deepEqual((await call('POST', '/town', { town: 'Dallas' })).data, { name: 'Dallas, Texas', now: 'Partly cloudy, 50 °F now' }); assert.deepEqual(core.store.getSetting('home.place', null), { town: 'Austin' }); const bad = await call('POST', '/town', { town: 'Nowhere' }); assert.equal(bad.status, 404); assert.ok(!bad.data.error.includes('.weather'));
    // The weather cannot be reached: everything is set up all the same.
    w.broken = true; await answer('place', { town: 'Waco' }); const f = await go(); assert.match(f.summary, /Weather: this did not work just now/); assert.equal(named('Waco').length, 1);
  } finally { await rig.close(); }
});

test('skipped questions add nothing, bad input is refused, and changes ask for the PIN', async () => {
  const rig = await makeRig(), { call, answer, open, core, C } = await world(rig);
  try {
    for (const q of (await call('GET', '')).data.questions) await answer(q.id, null); const v = (await call('GET', '')).data; assert.equal(v.at, 'plan'); assert.deepEqual(v.plan, []); assert.equal((await call('POST', '/go', {})).status, 400);
    for (const [id, value] of [['nonsense', {}], ['__proto__', null], ['constructor', null]]) assert.equal((await call('POST', '/answer', { id, value })).status, 404, String(id));
    for (const [id, value] of [['morning', { at: '7:00' }], ['chores', { binsDays: [] }], ['morning', 'seven'], ['morning', undefined], ['bills', { rentDay: 32 }], ['watch', { what: ['all'] }], ['place', { town: '<b>' }], ['notes', { text: 'x'.repeat(1501) }]]) assert.equal((await call('POST', '/answer', { id, value })).status, 400, JSON.stringify(value));
    await answer('chores', { what: ['bins'] }); await answer('bills', { what: ['rent'] });
    for (const b of [{ id: 'bins' }, { id: 'bins', on: 1 }, { id: 'bins', at: '25:00' }, { id: 'bins', days: [] }, { id: 'bins', days: [7] }, { id: 'bins', days: 'all' }, { id: 'bill-rent', days: [1] }]) assert.equal((await call('POST', '/item', b)).status, 400, JSON.stringify(b));
    assert.equal((await call('POST', '/item', { id: 'plants', on: true })).status, 404); for (const at of ['nonsense', 'enough', 'kids', 5, null]) assert.equal((await call('POST', '/at', { at })).status, 400); assert.equal((await call('POST', '/at', [])).status, 400); assert.equal((await call('POST', '/town', { town: '' })).status, 400);
    const [a, b] = await Promise.all([call('POST', '/go', {}), call('POST', '/go', {})]); assert.deepEqual(a.data.results, b.data.results); assert.equal(open().length, 2);
    assert.equal((await fetch(core.url + '/api/safety/pin', { method: 'POST', headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '835264' }) })).status, 200);
    for (const [m, p, x] of [['POST', '/answer', { id: 'place', value: null }], ['POST', '/at', { at: 'plan' }], ['POST', '/item', { id: 'bins', on: false }], ['POST', '/internet', {}], ['POST', '/go', {}], ['POST', '/undo', {}], ['DELETE', '']] as const) assert.equal((await call(m, p, x)).status, 423, p); assert.equal((await call('GET', '')).status, 200);
    assert.equal(open().length, 2); assert.equal(C.state.brief.on, false); assert.equal((await fetch(core.url + '/api/home-setup')).status, 401);
  } finally { await rig.close(); }
});

test('the commands in the plan are ones Atlas can read', () => {
  for (const k of ['live music', 'food', 'sports', 'outdoor', 'theater', 'art', 'for kids']) for (const town of ['Austin', 'Austin, Texas', 'San Antonio TX']) { const a = readEvents(`new ${k} in ${town} next 14 days`, NOW) as any; assert.ok(JSON.stringify(a.places).includes(town.split(/,| TX/)[0]), JSON.stringify(a)); }
});

test('the plan leaves out what fits nobody at home any more', () => {
  const ready = { internet: false, calendar: false, email: false, search: true, model: true, devices: false };
  const a = { place: checked('place', { town: 'Austin' }), people: checked('people', { who: ['kids'] }), kids: checked('kids', { what: ['bags'] }), chores: checked('chores', { what: ['bins'] }), likes: checked('likes', { what: ['music'] }) };
  const ids = (x: Parameters<typeof plan>[0]) => plan(x, {}, ready).map(i => i.id);
  assert.ok(ids(a).includes('kids-bags')); assert.ok(!ids({ ...a, people: checked('people', { who: ['me'] }) }).includes('kids-bags')); assert.ok(ids({ ...a, people: null }).includes('bins')); assert.equal(plan(a, {}, ready).find(i => i.id === 'likes-music')!.needs, 'internet');
});

test('the interview: questions come and go with the answers, and what the first version saved does no harm', async () => {
  const rig = await makeRig(), { call, answer, go, core } = await world(rig);
  try {
    core.store.run('INSERT INTO home_setup (id, state) VALUES (1, ?)', JSON.stringify({ answers: { place: { town: 'Austin' }, morning: { at: '06:30', days: [1, 2] }, often: { what: ['bins'], own: 'x' }, people: { who: ['me'], meal: 'x' }, work: { kind: 'out', leave: '08:00', how: 'bike' } }, tweaks: { bins: { on: false } }, at: 'enough' }));
    let v = (await call('GET', '')).data; assert.equal(v.at, 'name'); assert.deepEqual(v.plan.map((i: any) => i.id), ['summary']); assert.ok(v.asks.includes('way') && !v.asks.includes('breaks')); assert.equal(v.starting.way.leave, '07:30', 'an hour after getting up'); assert.deepEqual(v.counts, { done: 4, all: v.asks.length }); assert.equal(v.many, 12); await go();
    v = await answer('name', { name: 'Sam' }); assert.equal(v.at, 'summary'); v = await answer('people', { who: ['kids'] }); assert.equal(v.at, 'kids'); v = await answer('work', { kind: 'home', days: [1, 2] }); assert.ok(!v.asks.includes('way') && v.asks.includes('breaks'));
    v = await answer('kids', { what: ['go'], goAt: '07:45', days: [1] }); assert.deepEqual(v.day.week.map((x: any) => x.at), ['06:30', '07:30'], 'the next working day is a Monday'); assert.deepEqual(v.day.free.map((x: any) => x.at), ['06:30']);
  } finally { await rig.close(); }
});

test('the summary greets by name and comes later at the weekend, and undo puts both back', async () => {
  const rig = await makeRig(), { w, call, answer, go, of, named, C } = await world(rig);
  try {
    C.setBrief({ name: 'Rosa', also: { at: '10:10', days: [6] } }); await answer('name', { name: 'Sam' }); await answer('place', { town: 'Austin' }); await answer('morning', { at: '06:30', weekend: 'later', weekendAt: '09:00' }); await answer('start', { what: ['breakfast'] }); await answer('night', { at: '22:30', what: ['doors'] }); await answer('watch', { what: ['rain'] });
    const d = await go(); assert.match(d.summary, /^Good morning, Sam\. Your summary for/); assert.match(of(d, 'summary').words, /^Every weekday at 6:30 AM, and every Saturday and Sunday at 9:00 AM\./); assert.deepEqual([C.state.brief.minute, C.state.brief.days.length, C.state.brief.also], [390, 7, { minute: 540, days: [0, 6] }]); assert.deepEqual([C.state.eye.from, C.state.eye.to], [6, 22]);
    assert.deepEqual(named('breakfast').map(r => [at(r), r.repeat]).sort(), [['7:05', 'weekdays'], ['9:35', 'on:0,6']]); assert.equal((await go()).view.made, d.view.made); assert.equal(named('breakfast').length, 2);
    w.now = new Date(2026, 11, 26, 8, 0).getTime(); const n = w.home.length; await C.tick(); assert.equal(w.home.length, n, 'a Saturday'); w.now += 3_600_000; await C.tick(); assert.equal(w.home.length, n + 1);
    // All seven days in the plan: then the first time counts for all of them, and nothing comes twice.
    await call('POST', '/item', { id: 'start-breakfast', days: [0, 1, 2, 3, 4, 5, 6] }); await go(); assert.deepEqual(named('breakfast').map(r => [at(r), r.repeat]), [['7:05', 'daily']]);
    await call('POST', '/undo', {}); assert.deepEqual([C.state.brief.name, C.state.brief.also, C.state.brief.on], ['Rosa', { minute: 610, days: [6] }, false]); assert.equal(named('').length, 0);
  } finally { await rig.close(); }
});

test('birthdays: every year and three days before, also on February 29 and when it is very soon; every other week', async () => {
  const rig = await makeRig(), { w, answer, go, of, named, core } = await world(rig), R = core.parts.reminders; const day = (r: any) => { const x = wall(r.dueAt); return `${x.y}-${x.mo + 1}-${x.d} ${r.repeat} ${r.ahead}`; };
  try {
    await answer('dates', { days: 'Mum, March 12\nLeo, 29 February\nAnn, December 26\nsomebody' }); await answer('chores', { what: ['sheets'] }); const d = await go(); assert.equal(of(d, 'date-3').ok, false); assert.match(of(d, 'date-3').words, /Write the name and the day/);
    assert.deepEqual(named('Birthday: Mum').map(day), ['2027-3-12 months:12 days:3']); assert.deepEqual(named('Birthday: Leo').map(day), ['2027-2-28 none days:3', '2028-2-29 months:12 days:3']); assert.deepEqual(named('Birthday: Ann').map(day), ['2026-12-26 none null', '2027-12-26 months:12 days:3']);
    assert.deepEqual(named('sheets').map(r => [r.repeat, wall(r.dueAt).wd, at(r)]), [['weeks:2', 0, '10:30']]);
    w.now = new Date(2028, 2, 1, 9, 0).getTime(); R.tick(); assert.deepEqual(named('Birthday: Leo').map(day), ['2029-2-28 months:12 days:3']); const n = named('').length; await go(); assert.equal(named('').length, n, 'nothing is doubled a year later');
    await answer('dates', { days: 'Mum, March 13' }); await go(); assert.deepEqual(named('Birthday').map(r => wall(r.dueAt).d), [13]);
  } finally { await rig.close(); }
});

test('dinners: the ready-made routine and its time, and only what was made here goes again', async () => {
  const rig = await makeRig(), { call, answer, go, of, named, core } = await world(rig), all = () => core.store.all<{ id: string; name: string; steps: string }>('SELECT id, name, steps FROM home_routines');
  const api = (method: string, p: string, body?: unknown) => fetch(core.url + p, { method, headers: { Authorization: `Bearer ${core.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(r => r.json() as any);
  try {
    await answer('dinner', { help: ['plan'], many: '4' }); let d = await go(); assert.match(of(d, 'meals').words, /^Every Sunday at 10:00 AM\.$/); assert.equal(d.view.made, 1); assert.equal(all().length, 1); assert.deepEqual(named('.run').map(r => [r.text, r.kind, r.repeat]), [['.run weekly meal plan: people = 4', 'ask', 'weekly']]);
    const [{ id }] = all(); await answer('dinner', { help: ['plan'], many: '2' }); await go(); assert.deepEqual(named('.run').map(r => r.text), ['.run weekly meal plan: people = 2']); assert.equal(all()[0].id, id);
    // Deleted by hand it stays away, until the line changes.
    await api('DELETE', `/api/home-routines/${id}`); d = await go(); assert.equal(all().length, 0); assert.match(of(d, 'meals').words, /not made again/); await answer('dinner', { help: ['plan'], many: '3' }); await go(); assert.equal(all().length, 1); assert.equal(named('people = 3').length, 1);
    await call('POST', '/undo', {}); assert.equal(all().length, 0); assert.equal(named('.run').length, 0);
    // Changed by the person: only the time goes.
    await go(); await api('PATCH', `/api/home-routines/${all()[0].id}`, { steps: 'Plan dinners for {people} people, all with fish.' }); await call('POST', '/undo', {}); assert.equal(all().length, 1); assert.equal(named('.run').length, 0);
    // It is theirs now, and is used as it is.
    await go(); assert.equal(all().length, 1); assert.equal(named('people = 3').length, 1); await call('POST', '/item', { id: 'meals', on: false }); await go(); assert.equal(all().length, 1); assert.equal(named('.run').length, 0);
  } finally { await rig.close(); }
});

test('things to buy: a kept search with its price, once, and gone after undo', async () => {
  const rig = await makeRig(), { call, answer, go, of, core } = await world(rig), { finds, search } = core.parts.home, ran: string[] = []; finds.run = async (id: string) => { ran.push(id); return []; };
  try {
    await answer('buy', { text: 'standing desk under 300\nred kettle' }); let d = await go(); assert.equal(of(d, 'buy-0').ok, false); assert.equal(finds.list().length, 0);
    search.setKey('reader', 'made-up-key-for-this-test'); finds.add('owner', 'item', { words: 'red kettle' }, { space: 'home:pc', everyHours: 24 }); await answer('buy', { text: 'standing desk under 300\nred kettle\nhttps://shop.example/x' });
    d = await go(); assert.equal(of(d, 'buy-0').ok, true); assert.match(of(d, 'buy-1').words, /had this already/); assert.equal(of(d, 'buy-2').ok, false); assert.deepEqual(finds.list('owner').map((s: any) => [s.spec.words, s.spec.max]), [['red kettle', undefined], ['standing desk', 300]]); assert.equal(ran.length, 1); await go(); assert.equal(finds.list().length, 2);
    await call('POST', '/undo', {}); assert.deepEqual(finds.list().map((s: any) => s.spec.words), ['red kettle']);
  } finally { await rig.close(); }
});
