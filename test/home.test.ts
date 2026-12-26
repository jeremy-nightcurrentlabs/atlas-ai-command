// The Home part: reminders in plain words, looking for things and cars, and games. The search services and the shops are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { makeRig, opensslPath, tmpDir, until, type Rig } from './helpers.ts';
import { readReminder } from '../src/core/home/when.ts';
import { fits, links, pageFacts, readSearch, sameModel, sayWords } from '../src/core/home/search.ts';
import { readQuestions, readTrivia } from '../src/core/home/games.ts';
import { readShop } from '../src/core/home/page.ts';
import { Conversations } from '../src/core/channels/conversations.ts';

const api = (rig: Rig) => async (p: string, body?: unknown, method?: string) => {
  const r = await fetch(rig.core.url + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const shop = (name: string, price: unknown, more = '') => `<html><head><title>x</title><script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name, offers: { '@type': 'Offer', price, priceCurrency: 'USD', availability: 'https://schema.org/InStock' } })}</script>${more}</head><body></body></html>`;

/** A pretend search service and pretend shops. */
function world(rig: Rig) {
  const w = { asked: [] as { url: URL; headers: any }[], pages: {} as Record<string, string>, cars: [] as any[], code: 200, read: [] as string[] };
  const hooks = rig.core.parts.home.hooks;
  (rig.core.safety as any).allowUrl = async () => { if (rig.core.safety.reach() !== 'internet') throw Object.assign(new Error('That address is on the internet. Your safety setting allows this PC only.'), { status: 403 }); return 'internet'; };
  hooks.fetch = async (u: string, o: any) => {
    const url = new URL(u); w.asked.push({ url, headers: o.headers });
    const body = url.hostname === 'api.marketcheck.com' ? { num_found: w.cars.length, listings: w.cars } : { web: { results: Object.keys(w.pages).map(x => ({ title: 't', url: x })) } };
    return new Response(JSON.stringify(body), { status: w.code });
  };
  hooks.page = async (u: string) => { w.read.push(u); if (!w.pages[u]) throw new Error('gone'); return { url: u, html: w.pages[u] }; };
  return w;
}
const online = (rig: Rig) => rig.core.store.setSetting('safety.reach', 'internet');

test('reminders in plain words are read exactly, and what is not certain is refused', () => {
  const now = new Date(2026, 11, 24, 15, 0).getTime();              // a Thursday
  const at = (y: number, m: number, d: number, h: number, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();
  const good: [string, number, string, string][] = [
    ['me friday 3pm call the vet', at(2026, 12, 25, 15), 'none', 'call the vet'],
    ['me in 20 minutes to stretch', now + 20 * 60_000, 'none', 'stretch'],
    ['me every monday 9am bins', at(2026, 12, 28, 9), 'weekly', 'bins'],
    ['me to call Sam tomorrow at 3:30 pm', at(2026, 12, 25, 15, 30), 'none', 'call Sam'],
    ['me tomorrow to buy milk', at(2026, 12, 25, 9), 'none', 'buy milk'],
    ['me dec 31 at 9am pay rent', at(2026, 12, 31, 9), 'none', 'pay rent'],
    ['every weekday at 07:15 take pills', at(2026, 12, 25, 7, 15), 'weekdays', 'take pills'],
    ['me to feed the cat every day at 6pm', at(2026, 12, 24, 18), 'daily', 'feed the cat'],
    ['me at 2pm go', at(2026, 12, 25, 14), 'none', 'go'],
    ['me jan 5 dentist', at(2027, 1, 5, 9), 'none', 'dentist'],
    ['me monday morning call', at(2026, 12, 28, 8), 'none', 'call'],
    ['me thursday 10am swim', at(2026, 12, 31, 10), 'none', 'swim'],
    ['"in 5 minutes" in 2 hours', now + 2 * 3_600_000, 'none', 'in 5 minutes'],
  ];
  for (const [said, due, repeat, text] of good) assert.deepEqual(readReminder(said, now), { text, dueAt: due, repeat }, said);
  const more: [string, number, string, string][] = [
    ['me tonight at 9pm movie', at(2026, 12, 24, 21), 'none', 'movie'], ['me tonight at 9 movie', at(2026, 12, 24, 21), 'none', 'movie'],
    ['me tomorrow morning at 10am call', at(2026, 12, 25, 10), 'none', 'call'], ['me every morning at 7am pills', at(2026, 12, 25, 7), 'daily', 'pills'], ['me every night at 10pm lock up', at(2026, 12, 24, 22), 'daily', 'lock up'],
    ['me tomorrow evening at 7:30 dinner', at(2026, 12, 25, 19, 30), 'none', 'dinner'], ['me every weekday morning at 6 gym', at(2026, 12, 25, 6), 'weekdays', 'gym'], ['me every sunday night bins', at(2026, 12, 27, 20), 'weekly', 'bins'],
    ['me tomorrow at 7 in the morning swim', at(2026, 12, 25, 7), 'none', 'swim'], ['me in 1 hour 30 minutes to check oven', now + 90 * 60_000, 'none', 'check oven'], ['me in an hour and a half to go', now + 90 * 60_000, 'none', 'go'],
    ['me to call Bob the day after tomorrow', at(2026, 12, 26, 9), 'none', 'call Bob'], ['me every month on the 15th at 9am pay rent', at(2027, 1, 15, 9), 'monthly', 'pay rent'], ['me to pay rent on the 31st every month', at(2026, 12, 31, 9), 'monthly', 'pay rent'],
    ['me at midnight open the door', at(2026, 12, 25, 0), 'none', 'open the door'], ['me at 4pm that the match starts at 5', at(2026, 12, 24, 16), 'none', 'the match starts at 5'],
    ['me tomorrow to ask about friday', at(2026, 12, 25, 9), 'none', 'ask about friday'], ['me friday and take the 2 boxes', at(2026, 12, 25, 9), 'none', 'and take the 2 boxes'],
  ];
  for (const [said, due, repeat, text] of more) assert.deepEqual(readReminder(said, now), { text, dueAt: due, repeat }, said);
  // A time that is only half understood is asked about again, never guessed.
  for (const said of ['me tomorrow at 5 to call mom', 'me every day at 8 take pills', 'me to submit the report by 5 tomorrow', 'me to go a week from friday', 'me to pack 2 days before friday', 'me to leave 10 minutes before 5pm', 'me at midnight friday call', 'me midnight on dec 31 toast', 'me every monday and thursday 9am bins',
    'me bins every monday and thursday at 9am', '"x" at 5 on friday', 'me every other day water the plants', 'me friday 9-10am dentist', 'me every 2 hours drink', 'me tomorrow until 5pm focus', 'me to water plants every week or monthly', 'me tonight at 2 go', 'me at 5:30 go home', 'me tomorrow at half past 5 go', 'me in 2 hours at 5pm go']) assert.throws(() => readReminder(said, now), { status: 400 }, said);
  for (const said of ['me to watch the sun', 'me to call mom at 5', 'me saturday', 'me feb 30 x', 'me 25:00 x', 'me 13pm x', '', 'me today at 9am x', 'me today x']) assert.throws(() => readReminder(said, now), { status: 400 }, said);
});

test('a search in one line is read into words, price, years, miles and place', () => {
  assert.deepEqual(readSearch('item', 'for a 12-14 inch laptop $200-400 on bestbuy.com or amazon.com'), { words: '12-14 inch laptop', min: 200, max: 400, sites: ['bestbuy.com', 'amazon.com'] });
  assert.deepEqual(readSearch('item', 'standing desk under 300'), { words: 'standing desk', max: 300 });
  assert.deepEqual(readSearch('item', 'lego set for 10 year old'), { words: 'lego set for 10 year old' });
  const car = readSearch('car', '2015-2020 honda civic under 15k under 80,000 miles within 50 miles of 19103');
  assert.deepEqual(car, { words: 'Honda civic', make: 'Honda', model: 'civic', yearMin: 2015, yearMax: 2020, max: 15000, maxMiles: 80000, zip: '19103', radius: 50 });
  assert.equal(sayWords('car', car), '2015 to 2020 Honda civic, up to $15,000, up to 80,000 miles, within 50 miles of 19103');
  assert.equal(readSearch('car', 'chevy silverado 1500 2018 or newer', { zip: '10001' }).model, 'silverado 1500');
  assert.throws(() => readSearch('car', 'camry near 10001'), /make of the car/); assert.throws(() => readSearch('car', 'honda civic'), /ZIP/);
  assert.throws(() => readSearch('item', ' '), { status: 400 }); assert.throws(() => readSearch('item', 'x'.repeat(301)), { status: 400 });
  for (const l of links('item', readSearch('item', 'a&b="c" under 5'))) assert.ok(new URL(l.url).protocol === 'https:' && !/["<>]/.test(l.url));
});

test('a price counts only when the page is about one thing and says so itself', () => {
  assert.deepEqual(pageFacts(shop('Oak Desk', '249.99')), { title: 'Oak Desk', price: 249.99, money: 'USD', gone: false });
  assert.equal(pageFacts('<script type="application/ld+json">[{"@type":"Product","name":"A","offers":{"price":1}},{"@type":"Product","name":"B","offers":{"price":2}}]</script>'), null, 'a list of things');
  assert.equal(pageFacts(shop('Desk', 'call us')), null); assert.equal(pageFacts('<p>Only $5!</p>'), null); assert.equal(pageFacts('<script type="application/ld+json">{bad</script>'), null);
  assert.equal(pageFacts(shop('Desk', 10).replace('InStock', 'OutOfStock'))!.gone, true);
  assert.equal(pageFacts('<meta property="og:title" content="Lamp &amp; shade"><meta property="product:price:amount" content="1,234.50">')!.price, 1234.5);
  assert.equal(pageFacts(shop('A\u202eB <b>x</b>', 3))!.title, 'A B x');
  assert.ok(fits('FlexiSpot Electric Standing Desk 48"', 'standing desk')); assert.ok(!fits('Apple iPhone 13 128GB', 'iphone 15')); assert.ok(!fits('Desk lamp', 'red leather armchair'));
});

test('without a key nothing is sent, and the person gets pages to open', async () => {
  const rig = await makeRig(); const w = world(rig), call = api(rig);
  try {
    online(rig);
    const r = await call('/api/home/look', { kind: 'item', text: 'standing desk under 300' });
    assert.equal(r.status, 200); assert.equal(r.body.finds, null); assert.equal(r.body.links.length, 3); assert.equal(w.asked.length, 0);
    assert.equal((await call('/api/home-searches', { kind: 'item', text: 'standing desk' })).status, 409);
  } finally { await rig.close(); }
});

test('things are searched, checked on the shop\'s page and sorted; the key stays out of answers, and the safety setting is obeyed', async () => {
  const rig = await makeRig(); const w = world(rig), call = api(rig);
  try {
    w.pages = { 'https://a.example/desk': shop('Standing Desk A', 280), 'https://b.example/desk': shop('Standing Desk B', 199), 'https://c.example/desk': shop('Standing Desk C', 320), 'https://d.example/lamp': shop('Lamp', 20), 'https://e.example/list': '<p>$10 standing desk</p>', 'http://f.example/desk': shop('Standing Desk F', 1) };
    assert.equal((await call('/api/home/key', { kind: 'item', key: 'secret-key-123' })).status, 200);
    const no = await call('/api/home/look', { kind: 'item', text: 'standing desk under 300' });
    assert.equal(no.status, 403, 'this PC only'); assert.equal(w.asked.length, 0);
    online(rig);
    const r = await call('/api/home/look', { kind: 'item', text: 'standing desk under 300' });
    assert.deepEqual(r.body.finds.map((f: any) => [f.title, f.price]), [['Standing Desk B', 199], ['Standing Desk A', 280]]);
    assert.deepEqual(r.body.near.map((f: any) => f.title), ['Standing Desk C']); assert.match(r.body.note, /1 of the 5/);
    assert.equal(w.asked[0].headers['X-Subscription-Token'], 'secret-key-123'); assert.ok(!w.asked[0].url.href.includes('secret'));
    assert.ok(!JSON.stringify((await call('/api/home')).body).includes('secret-key-123'));
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(rig.dir, 'home-keys.json')).mode & 0o777, 0o600);
    // The number of searches a month is a hard stop.
    await call('/api/home/settings', { kind: 'item', cap: 1 });
    const stop = await call('/api/home/look', { kind: 'item', text: 'desk' }); assert.equal(stop.status, 429); assert.equal(w.asked.length, 1);
    await call('/api/home/settings', { kind: 'item', cap: 50 }); w.code = 401;
    const bad = await call('/api/home/look', { kind: 'item', text: 'desk' }); assert.equal(bad.status, 409); assert.match(bad.body.error, /did not accept the key/);
  } finally { await rig.close(); }
});

const civic = (vin: string, price: number, more: any = {}) => ({ id: vin, vin, heading: '2018 Honda Civic LX', price, miles: 40000, vdp_url: 'https://dealer.example/' + vin, dist: 12.4, build: { year: 2018, make: 'Honda', model: 'Civic' }, dealer: { name: 'Example Honda', city: 'Philadelphia', state: 'PA' }, ...more });
const V = (n: number) => '1HGFC2F59JH00000' + n;

test('a watched car search tells only what is new or cheaper, checks every limit itself, and says when it keeps failing', async () => {
  const rig = await makeRig(); const w = world(rig), call = api(rig), home = rig.core.parts.home;
  try {
    online(rig); await call('/api/home/key', { kind: 'car', key: 'secret-key-123' });
    let t = Date.now(); rig.core.parts.reminders.setClock(() => t);
    w.cars = [civic(V(1), 14000), civic(V(2), 16000), civic(V(3), 9000, { miles: 90000 }), civic(V(4), 9000, { build: { year: 2012, model: 'Civic' } }), civic(V(5), 9000, { heading: '2018 Honda Fit', build: { year: 2018, model: 'Fit' } }), civic(V(6), 9000, { vdp_url: 'javascript:alert(1)' }), civic(V(7), 9000, { miles: undefined })];
    const s = await call('/api/home-searches', { kind: 'car', text: '2015-2020 honda civic under 15000 under 80000 miles near 19103' });
    assert.equal(s.status, 200, s.body?.error);
    await until(() => !home.finds.running(s.body.id));
    const view = async () => (await call('/api/home')).body;
    let v = await view();
    assert.deepEqual(v.searches[0].found.map((f: any) => f.price), [14000]);
    assert.equal(v.talk.length, 1, 'told once in the Home chat'); assert.match(v.talk[0].text, /Something new for .*\n\n2018 Honda Civic LX\n\$14,000, Example Honda, Philadelphia, PA, 40,000 miles, 12 miles away\nhttps:/);
    // A little wider than asked, for the near misses. What fits is decided here.
    assert.equal(w.asked[0].url.searchParams.get('year_range'), '2014-2021'); assert.equal(w.asked[0].url.searchParams.get('zip'), '19103');
    const cars = () => w.asked.filter(x => x.url.hostname === 'api.marketcheck.com').length;
    await home.finds.tick(); assert.equal(cars(), 1, 'not before its time');
    t += 9 * 3_600_000; await home.finds.tick(); assert.equal((await view()).talk.length, 1, 'nothing new, nothing said');
    w.cars[0].price = 12500; w.cars.push(civic(V(8), 13000)); t += 9 * 3_600_000; await home.finds.tick();
    v = await view(); assert.equal(v.talk.length, 2); assert.match(v.talk[1].text, /2 new things/); assert.match(v.talk[1].text, /\$12,500 \(was \$14,000\)/);
    w.code = 500; for (let i = 0; i < 5; i++) { t += 9 * 3_600_000; await home.finds.tick(); }
    v = await view(); assert.equal(v.talk.length, 3, 'said once'); assert.match(v.talk[2].text, /three times in a row/); assert.ok(!JSON.stringify(v).includes('secret-key'));
    assert.equal((await call(`/api/home-searches/${s.body.id}`, { paused: true }, 'PATCH')).body.paused, true);
    const asked = w.asked.length; t += 9 * 3_600_000; await home.finds.tick(); assert.equal(w.asked.length, asked);
    assert.equal((await call(`/api/home-searches/${s.body.id}`, undefined, 'DELETE')).status, 200); assert.equal((await view()).searches.length, 0);
  } finally { await rig.close(); }
});

test('a shop\'s page cannot hold Atlas up, the monthly limit holds for searches at the same moment, and a model of a car is matched by whole words', async () => {
  const t = performance.now();
  for (const h of ['<script '.repeat(300_000), '<script type=application/ld+json>'.repeat(80_000), shop('<'.repeat(2_000_000), 5), '<meta '.repeat(300_000), shop('x', '9'.repeat(1_000_000))]) pageFacts(h);
  assert.ok(performance.now() - t < 5000);
  for (const [said, make, model, yes] of [['2013 Mazda CX-5', 'Mazda', '3', false], ['CX-30', 'Mazda', '3', false], ['MAZDA3 Sport', 'Mazda', '3', true], ['Mazda6', 'Mazda', '3', false], ['F-150 XLT', 'Ford', 'f150', true], ['Super Duty F-250', 'Ford', 'F-250', true], ['2018 Honda Civic LX', 'Honda', 'civic', true], ['Civic LX', 'Honda', 'civic lx', true], ['Civic', 'Honda', 'accord', false]] as const) assert.equal(sameModel(said, make, model), yes, `${said} / ${model}`);
  const rig = await makeRig();
  try {
    const w = world(rig), s = rig.core.parts.home.search; online(rig); s.setKey('item', 'secret-key-123'); s.setCap('item', 3);
    const got = await Promise.allSettled(Array.from({ length: 10 }, () => s.look('item', { words: 'desk' }, new AbortController().signal)));
    assert.equal(w.asked.length, 3); assert.equal(got.filter(x => x.status === 'fulfilled').length, 3);
  } finally { await rig.close(); }
});

test('the numbers of a list stay those the person saw, a question is not a reminder, and a game never shows its answers at the door', async () => {
  const rig = await makeRig({ words: 6 }); const c = await chat(rig), R = rig.core.parts.reminders, home = rig.core.parts.home;
  try {
    let t = Date.now(); R.setClock(() => t);
    for (const [n, x] of [[5, 'AAA'], [50, 'BBB'], [90, 'CCC']]) await c.hear('@o', `.remind me in ${n} minutes to ${x}`);
    await c.hear('@o', '.reminders'); t += 6 * 60_000; R.tick();
    assert.match(await c.hear('@o', '.reminders done 2'), /BBB/); assert.match(await c.hear('@o', '.reminders done 1'), /not waiting any more/);
    const asker = { person: rig.core.people.get('owner')!, space: 'x', solo: true, say: async () => {} };
    for (const q of ['remind me what time the meeting is tomorrow', 'remind me how we met on friday']) assert.equal(home.plainly(q, asker), null, q);
    const seen: string[] = []; rig.core.jobs.on('finished', (j: any) => seen.push(j.id));
    await c.hear('@s', '.trivia space'); await until(() => seen.length > 0);
    assert.throws(() => (rig.core.door as any).mine(c.sam, seen[0]), /not found/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('questions a model wrote count only when they are complete', () => {
  const q = { question: 'Largest planet?', choices: ['Mars', 'Jupiter', 'Venus', 'Saturn'], answer: 'Jupiter', why: 'By far.' };
  assert.equal(readQuestions('Here you go:\n```json\n' + JSON.stringify([q]) + '\n```')[0].right, 1);
  assert.equal(readQuestions(JSON.stringify([{ ...q, answer: 'B' }]))[0].right, 1);
  for (const bad of [{ ...q, answer: 'Pluto' }, { ...q, choices: ['a', 'A', 'b', 'c'], answer: 'a' }, { ...q, choices: ['a', 'b'] }, { ...q, question: '' }, null, 5]) assert.equal(readQuestions(JSON.stringify([bad])).length, 0);
  assert.equal(readQuestions('no list').length, 0); assert.equal(readQuestions('[{]').length, 0);
  assert.deepEqual(readTrivia('about space 10 easy'), { topic: 'space', count: 10, level: 'easy' }); assert.deepEqual(readTrivia('apollo 11').topic, 'apollo 11'); assert.equal(readTrivia('world war 2 easy').topic, 'world war 2'); assert.deepEqual(readTrivia('easy listening 10 questions'), { topic: 'easy listening', count: 10, level: 'medium' }); assert.deepEqual(readTrivia(''), { topic: 'general knowledge', count: 5, level: 'medium' }); assert.throws(() => readTrivia('x 50 questions'), { status: 400 });
});

/** A chat network with the owner and Sam in it. */
async function chat(rig: Rig) {
  const { core } = rig, sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person;
  core.people.link('owner', 'pretend', '@o'); core.people.link(sam.id, 'pretend', '@s');
  const said: string[] = [], reply = { say: async (t: string) => { said.push(t); } }, conv = new Conversations(core);
  conv.addChannel('pretend', () => reply);
  let n = 0;
  const hear = async (from: string, text: string, direct = false) => { const had = said.length; await conv.handle({ channel: 'pretend', room: 'r', from, text, direct, mentioned: false, id: 'm' + ++n, at: Date.now(), encrypted: true }, reply); return said.slice(had).join('\n'); };
  return { said, hear, sam, conv };
}
const four = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ question: `Question about ${i}?`, choices: ['right', 'w1', 'w2', 'w3'], answer: 'right', why: '' })));

test('trivia in a shared room: the first right answer scores, one try each, and the answer never leaks early', async () => {
  const rig = await makeRig(); const c = await chat(rig), g = rig.core.parts.home.games;
  try {
    g.d.write = async (a: any) => { assert.match(a.user, /Topic: "space"/); return four(5); };
    assert.match(await c.hear('@o', '.trivia space 3 easy'), /Writing the questions/);
    await until(() => c.said.length === 2);
    assert.match(c.said[1], /Question 1 of 3/);
    const game = () => g.on.get('pretend:r'), right = () => 'abcd'[game().questions[game().at].right], wrong = () => 'abcd'[(game().questions[game().at].right + 1) % 4];
    assert.ok(!JSON.stringify(g.view('pretend:r')).includes('"right":'));
    assert.match(await c.hear('@s', '.' + wrong()), /^Not .*Anyone else/); assert.match(await c.hear('@s', '.' + right()), /had your try/);
    assert.match(await c.hear('@o', '.' + right()), /^Right, .* 5 points.*[\s\S]*Question 2 of 3/);
    assert.match(await c.hear('@s', '.answer ' + right()), /Right, Sam/);
    assert.match(await c.hear('@o', '.next'), /The answer is [A-D]: right[\s\S]*last question/);
    assert.match(await c.hear('@s', '.scores'), /5 \(trivia 5, prices 0\)[\s\S]*5 \(trivia 5/);
    assert.match(await c.hear('@o', '.a'), /No trivia question is open/);
    // Asked before, so they are not used again; a model that has nothing new gives no game, and leaves none half open.
    await c.hear('@o', '.trivia space 3 questions'); await until(() => /did not write/.test(c.said.at(-1)!)); assert.equal(g.playing('pretend:r'), null);
    assert.equal(await c.hear('@o', 'just talking to Sam'), '', 'a shared room is left alone');
  } finally { c.conv.stop(); await rig.close(); }
});

test('the price game: closest without going over wins, a guess each, and the title does not give it away', async () => {
  const rig = await makeRig(); const c = await chat(rig), w = world(rig), g = rig.core.parts.home.games;
  try {
    online(rig); w.pages = { 'https://shop.example/pan': shop('Iron Pan, only $40!', 40) };
    assert.match(await c.hear('@o', '.price https://shop.example/pan'), /Looking/); await until(() => c.said.length === 2);
    assert.match(c.said[1], /Iron Pan, only \$\?/); assert.ok(!c.said[1].includes('40'));
    await c.hear('@o', '.guess 41'); assert.match(await c.hear('@s', '.price 30'), /Sam guesses \$30/); assert.match(await c.hear('@s', '.guess 40'), /already/);
    assert.match(await c.hear('@o', '.done'), /It costs \$40\. Sam wins 10 points with \$30/);
    assert.match(await c.hear('@o', '.price'), /Looking/); await until(() => /needs a key/.test(c.said.at(-1)!));
    // Alone: points by how close.
    await g.price('home:pc', 'https://shop.example/pan', 'owner', true); assert.match(g.guess('home:pc', 'owner', '38'), /5% off\. 15 points/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('reminders by chat: set, listed, moved, snoozed and taken off, each person their own', async () => {
  const rig = await makeRig(); const c = await chat(rig), R = rig.core.parts.reminders;
  try {
    let t = Date.now(); R.setClock(() => t);
    assert.match(await c.hear('@o', '.remind me in 20 minutes to stretch'), /^Set for .*: stretch$/);
    assert.match(await c.hear('@o', 'please remind me in 2 hours to call Sam', true), /^Set for .*: call Sam$/);
    assert.match(await c.hear('@s', '.reminders'), /no reminders/);
    assert.match(await c.hear('@o', '.reminders'), /1\. .*stretch\n2\. .*call Sam/);
    assert.match(await c.hear('@o', '.reminders move 2 in 3 hours'), /Moved to .*call Sam/); assert.equal(R.open('owner')[1].dueAt, t + 3 * 3_600_000);
    assert.match(await c.hear('@o', '.reminders done 2'), /Taken off/); assert.match(await c.hear('@s', '.reminders done 1'), /no reminder number 1/);
    t += 21 * 60_000; R.tick(); await until(() => c.said.includes('Reminder: stretch'));
    assert.match(await c.hear('@s', '.snooze'), /no reminder of yours/); assert.match(await c.hear('@o', '.snooze 15 minutes'), /again .*stretch/); assert.equal(R.open('owner')[0].dueAt, t + 15 * 60_000);
    assert.match(await c.hear('@o', '.help car'), /Looking for a car/); assert.match(await c.hear('@o', '.help'), /Around the house/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('people other than the owner: a limit a day, their own watch list, and nothing while paused', async () => {
  const rig = await makeRig(); const c = await chat(rig), w = world(rig), call = api(rig);
  try {
    online(rig); await call('/api/home/key', { kind: 'item', key: 'secret-key-123' }); w.pages = { 'https://a.example/desk': shop('Desk', 100) };
    rig.core.parts.channels.speak = async (space: string, text: string) => { assert.equal(space, 'pretend:r'); c.said.push(text); };
    await c.hear('@s', '.find desk under 200'); await until(() => /One thing for "desk/.test(c.said.at(-1)!)); await call('/api/home/settings', { zip: '19103' }); assert.match(await c.hear('@s', '.car honda civic'), /I need a ZIP code/, 'the ZIP of the owner is not used for others');
    assert.match(await c.hear('@s', '.watch last'), /I am watching for 1\. desk/); await until(() => /Something new/.test(c.said.at(-1)!));
    assert.match(await c.hear('@o', '.watchlist'), /not watching/); assert.match(await c.hear('@o', '.watchlist remove 1'), /no number 1/); assert.match(await c.hear('@s', '.watchlist'), /1\. desk/);
    for (let i = 0; i < 25; i++) await c.hear('@s', '.find desk');
    await until(() => c.said.filter(x => /all for one person/.test(x)).length >= 5);
    assert.match(await c.hear('@s', '.watch lamp'), /all for one person/);
    rig.core.people.update(c.sam.id, { paused: true }); const calls = w.asked.length; rig.core.store.run('UPDATE home_searches SET tried_at = 0'); await rig.core.parts.home.finds.tick(); assert.equal(w.asked.length, calls, 'nothing is looked for while a person is paused'); assert.match(await c.hear('@s', '.find desk'), /paused/);
    rig.core.people.remove(c.sam.id); assert.equal(rig.core.parts.home.finds.list().length, 0);
  } finally { c.conv.stop(); await rig.close(); }
});

test('the Home screen talks like a chat room, asks for the PIN where something changes, and keeps tools behind a question', async () => {
  const rig = await makeRig({ words: 6 }); const call = api(rig);
  try {
    const talk = async () => (await call('/api/home')).body.talk;
    assert.equal((await call('/api/home/say', { text: 'remind me in 30 minutes to stretch' })).status, 200);
    await until(async () => (await talk()).length === 2); assert.match((await talk())[1].text, /^Set for/); assert.equal((await call('/api/home')).body.reminders.length, 1);
    await call('/api/home/say', { text: 'hello there' }); await until(async () => /w1 w2/.test((await talk()).at(-1).text));
    rig.core.safety.setPin('7392');
    for (const text of ['remind me in 5 minutes to go', '.pause', '.yes', '.watch desk', '.remind me tomorrow x']) assert.equal((await call('/api/home/say', { text })).status, 423, text);
    assert.equal((await call('/api/home/say', { text: '.scores' })).status, 200); assert.equal((await call('/api/home/key', { kind: 'item', key: 'abcdefgh1' })).status, 423);
    assert.equal((await fetch(rig.core.url + '/api/home')).status, 401);
    rig.core.parts.home.search.setKey('item', 'secret-key-123');
    const ctx = (userId: string) => ({ userId, isOwner: userId === 'owner', space: 'x', signal: new AbortController().signal });
    assert.equal(rig.core.tools.wouldAsk('find_items', ctx('owner')), true); assert.ok(!rig.core.tools.offer(ctx('owner')).some(t => t.name === 'find_cars'), 'no key, no tool');
  } finally { await rig.close(); }
});

test('a shop\'s page is read from the internet only, whatever its name or a redirect leads to', { skip: !opensslPath() }, async () => {
  const dir = tmpDir('shop'), key = path.join(dir, 'k.pem'), cert = path.join(dir, 'c.pem');
  execFileSync(opensslPath()!, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=shop.example', '-addext', 'subjectAltName=DNS:shop.example,DNS:inside.example'], { stdio: 'ignore' });
  let hits = 0;
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (q, s) => {
    hits++; const port = (server.address() as AddressInfo).port;
    if (q.url === '/go') { s.writeHead(302, { location: '/desk' }); return s.end(); }
    if (q.url === '/in') { s.writeHead(302, { location: `https://inside.example:${port}/desk` }); return s.end(); }
    if (q.url === '/loop') { s.writeHead(302, { location: '/loop' }); return s.end(); }
    if (q.url === '/file') { s.writeHead(200, { 'content-type': 'application/zip' }); return s.end('x'); }
    if (q.url === '/big') { s.writeHead(200, { 'content-type': 'text/html' }); s.on('error', () => {}); return s.end(Buffer.alloc(8_000_000, 97)); }
    s.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }); s.end(zlib.gzipSync(shop('Desk', 5)));
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const at = `https://shop.example:${(server.address() as AddressInfo).port}`, sig = new AbortController().signal, ca = fs.readFileSync(cert, 'utf8');
  // shop.example counts as public here and inside.example does not; both really are this test's server.
  const seen: Record<string, string> = { 'shop.example': '127.0.0.1', 'inside.example': '127.0.0.2' };
  const o = { ca, public: (ip: string) => ip === '127.0.0.1', lookup: (h: string, done: any) => done(null, [{ address: seen[h], family: 4 }]) };
  try {
    assert.match((await readShop(at + '/go', sig, o)).html, /"Desk"/); assert.equal((await readShop(at + '/big', sig, o)).html.length, 3_000_000);
    await assert.rejects(readShop(at + '/in', sig, o), /not on the internet/); await assert.rejects(readShop(at + '/loop', sig, o), /keeps sending/); await assert.rejects(readShop(at + '/file', sig, o));
    const before = hits;
    await assert.rejects(readShop(at + '/desk', sig, { ca, lookup: o.lookup }), /not on the internet/, 'the real rule');
    for (const u of ['http://shop.example/', 'https://127.0.0.1/', 'https://[::1]/', 'https://a:b@shop.example/', 'https://shop.example:8443/', 'file:///etc/passwd']) await assert.rejects(readShop(u, sig), u);
    assert.equal(hits, before);
  } finally { server.closeAllConnections(); server.close(); }
});
