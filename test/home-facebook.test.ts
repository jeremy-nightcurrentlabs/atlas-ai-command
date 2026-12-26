import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from './helpers.ts';
import { eventsOf, marketCar } from '../src/core/home/facebook.ts';

const KEY = 'made-up-for-this-test', now = new Date(2027, 4, 5, 12).getTime();
const listing = (id: string, title: string, amount: number, more = {}) => ({ id, title, price: { formatted_amount: `$${amount}`, amount }, location: { city: 'Austin', state: 'TX', display_name: 'Austin, Texas' }, is_sold: false, is_pending: false, is_hidden: false, is_live: true, delivery_types: ['IN_PERSON'], ...more });
const places = { locations: [{ name: 'Austin, Texas', latitude: 30.26771, longitude: -97.74752, page_id: '106224666074625', postal_code: '19103' }] };
/** A pretend ScrapeCreators and Firecrawl. */
async function world() {
  const rig = await makeRig(), { core } = rig, H = core.parts.home, S = H.search, asked: { path: string; q: URLSearchParams; body: any; headers: any }[] = [], w = { left: 23_000, status: 200, answers: {} as Record<string, any>, crawl: 5000 };
  core.store.setSetting('safety.reach', 'internet'); (core.safety as any).allowUrl = async () => 'internet';
  H.hooks.page = async () => { throw new Error('no page'); };
  H.hooks.fetch = async (href: string, o: any = {}) => {
    const u = new URL(href); asked.push({ path: u.pathname, q: u.searchParams, body: o.body ? JSON.parse(o.body) : null, headers: o.headers });
    if (u.pathname.endsWith('/credit-usage')) return new Response(JSON.stringify({ success: true, data: { remainingCredits: w.crawl, planCredits: 5000 } }));
    if (w.status !== 200) return new Response('{}', { status: w.status });
    if (u.hostname === 'api.firecrawl.dev') return new Response(JSON.stringify({ success: true, creditsUsed: 2, data: { web: w.answers.web ?? [] } }));
    const key = u.pathname.replace('/v1/facebook/', ''), a = w.answers[key], is = typeof a === 'function' ? a(u.searchParams) : a; w.left--;
    return new Response(JSON.stringify({ success: true, credits_remaining: w.left, credits_charged: 1, ...(is ?? (key.endsWith('location/search') ? places : { listings: [], events: [] })) }));
  };
  return { rig, core, H, S, asked, w, sig: () => AbortSignal.timeout(5000), of: (p: string) => asked.filter(a => a.path.endsWith(p)) };
}

test('Facebook Marketplace is off without a key, stands in a list of its own, and never reaches a model', async () => {
  const { rig, S, H, core, asked, w, sig, of } = await world();
  try {
    const p = { words: 'walnut desk', max: 200, zip: '19103', radius: 50 };
    await assert.rejects(S.look('item', p, sig())); assert.equal(asked.length, 0);
    S.setKey('market', KEY);
    w.answers['marketplace/search'] = (q: URLSearchParams) => (q.get('delivery_method') ? { listings: [listing('1000004', 'Walnut desk, ships', 150)] } : { listings: [listing('1000001', 'Walnut desk', 120), listing('1000002', 'Walnut desk', 1), listing('1000003', 'Old lamp', 20), listing('1000005', 'Walnut desk sold', 90, { is_sold: true }), listing('1000006', 'Big walnut desk', 220)] });
    const l = await S.look('item', p, sig()); assert.deepEqual(l.finds.map((f: any) => [f.url, f.price, f.from]), [['https://www.facebook.com/marketplace/item/1000001/', 120, 'facebook'], ['https://www.facebook.com/marketplace/item/1000004/', 150, 'facebook']]); assert.equal(l.near.length, 1);
    const q = of('marketplace/search')[0]; assert.deepEqual([q.q.get('lat'), q.q.get('lng'), q.q.get('radius_km'), q.headers['x-api-key']], ['30.27', '-97.75', '80', KEY]);
    assert.equal(S.used('market'), 3); await S.look('item', p, sig()); assert.equal(of('location/search').length, 1, 'a place is asked for once');
    const n = asked.length; await assert.rejects(S.look('item', p, sig(), false, true)); assert.equal(asked.length, n, 'for a model it is not even asked');
    assert.match((await S.look('item', { ...p, zip: undefined, sites: undefined }, sig()).catch((e: Error) => ({ note: e.message }))).note, /ZIP|needs a key/);
    const said = await H.command('find', 'walnut desk under 200 near 19103', { person: core.people.get('owner'), space: 'home:pc', solo: true, encrypted: true, wait: true, say: async () => {} }); assert.match(said, /On Facebook Marketplace:/);
    w.answers['marketplace/search'] = { something: 1 }; await assert.rejects(S.look('item', p, sig()), /does not know/);
  } finally { await rig.close(); }
});

test('cars on Facebook: the page of a car is opened once, a few at a time, and what is written there is judged by code', async () => {
  const d = marketCar({ title: '2016 Honda Civic', description: 'Runs great, 82,500 miles, clean title. VIN 2HGFC2F59GH500000', attributes: [] }); assert.deepEqual([d.miles, d.title, d.vin], [82_500, 'clean', '2HGFC2F59GH500000']);
  assert.equal(marketCar({ title: 'a', description: 'about 120k miles' }).miles, 120_000); assert.equal(marketCar({ title: 'a', description: '$9500 firm' }).miles, null); assert.equal(marketCar({ title: 'a', description: 'It has a rebuilt title' }).title, 'salvage or rebuilt'); assert.equal(marketCar({ title: 'a', description: 'No salvage title, never' }).title, '');
  const { rig, S, w, sig, of } = await world();
  try {
    S.setKey('market', KEY); const p = { words: 'Honda Civic', make: 'Honda', model: 'Civic', yearMin: 2015, max: 15_000, maxMiles: 100_000, zip: '19103', radius: 50 };
    w.answers['marketplace/search'] = { listings: [...Array.from({ length: 8 }, (_, i) => listing(`20000${i}`, '2016 Honda Civic EX', 9000 + i)), listing('300001', '2016 Honda Civic', 1234567), listing('300002', '2016 Honda Accord', 9000), listing('300003', 'Honda Civic wheels', 900)] };
    w.answers['marketplace/item'] = (q: URLSearchParams) => ({ title: 'x', is_live: true, description: q.get('id') === '200000' ? '80,000 miles. Salvage title' : q.get('id') === '200001' ? '180,000 miles' : '80,000 miles', attributes: [] });
    const a = await S.look('car', p, sig()); assert.equal(of('marketplace/item').length, 6); assert.equal(a.finds.length, 4); assert.match(a.note, /1 with a salvage/); assert.match(a.note, /2 more cars on Facebook/);
    const b = await S.look('car', p, sig()); assert.equal(of('marketplace/item').length, 8, 'only the two that were left'); assert.equal(b.finds.length, 6);
  } finally { await rig.close(); }
});

test('events of a town: day and hour in the time of the place, cancelled and online ones left out', async () => {
  const at = Date.UTC(2027, 4, 8, 16) / 1000, ask = { what: '', place: 'Austin TX', places: ['Austin TX'], from: '2027-05-08', to: '2027-05-09', when: 'this weekend' };
  const e = (id: string, name: string, said: string, more = {}) => ({ id, name, day_time_sentence: said, start_timestamp: at, event_place: { contextual_name: 'Mirror Park' }, is_online: false, is_past: false, ticketing_context_row: { price_range_text: null }, ...more });
  const list = eventsOf({ events: [e('100001', 'Flea market', 'Sat, May 8 at 12:00 PM CDT'), e('100002', 'Dog days', 'Fri, May 7 - May 9'), e('100003', 'Webinar', 'Sat, May 8 at 1 PM CDT', { is_online: true }), e('100004', 'Later', 'Mon, May 10 at 1 PM CDT'), e('100005', 'No day', 'Happening now')] }, ask, true);
  assert.deepEqual(list.map(x => [x.name, x.day, x.time, x.until]), [['Flea market', '2027-05-08', '12:00 PM', ''], ['Dog days', '2027-05-07', '', '2027-05-09']]);
  assert.equal(eventsOf({ events: [e('100001', 'Flea market', 'Sat, May 8 at 12:00 PM CDT')] }, ask, false).length, 0, 'found by words alone, it has to name the town');
  const { rig, H, S, core, w, of } = await world();
  try {
    core.parts.reminders.setClock(() => now); S.setKey('market', KEY); w.answers.events = { events: [e('100001', 'Flea market', 'Sat, May 8 at 12:00 PM CDT')] };
    const said = await H.command('events', 'in Austin TX this weekend', { person: core.people.get('owner'), space: 'home:pc', solo: true, encrypted: true, wait: true, say: async () => {} });
    assert.match(said, /Flea market, 12:00 PM, Mirror Park/); assert.equal(of('facebook/events')[0].q.get('url'), 'https://www.facebook.com/events/explore/austin-texas/106224666074625');
  } finally { await rig.close(); }
});

test('credits: a limit a day, some kept for searches that are typed, and one warning before they run out', async () => {
  const { rig, S, H, core, w, sig, of } = await world(), told: string[] = []; const p = { words: 'desk', zip: '19103', radius: 50 };
  try {
    S.d.low = (t: string) => told.push(t); S.setKey('market', KEY); S.setCap('market', 10);
    const auto = () => S.look('item', p, sig(), false, false, true);
    await auto(); await auto(); await auto(); await auto(); assert.equal(S.used('market'), 9); S.setKey('item', KEY); w.answers.web = [];
    const n = of('marketplace/search').length; await auto().catch(() => {}); assert.equal(of('marketplace/search').length, n, 'by itself it stops before the end of the day'); S.setKey('item', null);
    S.setCap('market', 100); w.left = 250; await S.look('item', p, sig()); await S.look('item', p, sig()); assert.equal(told.length, 1); assert.match(told[0], /Only 249 credits are left at ScrapeCreators/); assert.match(S.lowOnes()[0], /247|246/);
    w.status = 402; const u = S.used('market'); await assert.rejects(S.look('item', p, sig()), /used up/); assert.equal(told.length, 2); assert.equal(S.used('market'), u, 'an answer that went wrong does not count');
    w.status = 500; const m = of('marketplace/search').length; await assert.rejects(S.look('item', p, sig()), /code 500/); assert.equal(of('marketplace/search').length, m + 2, 'asked once more');
    assert.match(await H.command('check', 'now', { person: core.people.get('owner'), space: 'home:pc', solo: true, encrypted: true, wait: true, say: async () => {} }), /credits at ScrapeCreators are used up/);
    // Firecrawl searches the web when Brave has no key, and says what is left.
    w.status = 200; w.crawl = 40; S.setKey('market', null); S.setKey('reader', KEY); w.answers.web = [{ url: 'https://shop.example/a', title: 'A desk', description: 'about' }];
    assert.deepEqual((await S.web('desks', sig(), true)).map((x: any) => x.title), ['A desk']); const c = of('/v2/search')[0]; assert.deepEqual([c.body.query, c.body.safe, c.body.tbs, c.headers.Authorization], ['desks', true, 'qdr:w', 'Bearer ' + KEY]);
    assert.equal(S.used('reader'), 2); await new Promise(r => setTimeout(r, 20)); assert.match(told.at(-1)!, /Only 40 credits are left at Firecrawl/); assert.equal(S.ready('item'), true); assert.equal(S.view().find((x: any) => x.id === 'item').ready, false);
  } finally { await rig.close(); }
});
