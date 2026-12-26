// The Home part, shopping: sellers on eBay beside the shops, several things at once, near me, the watch list, cars with their papers, and events by town and day.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, until, type Rig } from './helpers.ts';
import { nameFor, sameThing, severalThings } from '../src/core/home/answer.ts';
import { badTitle, mismatch, reviewCars } from '../src/core/home/cars.ts';
import { carAsk, itemAsk, itemsOf } from '../src/core/home/ebay.ts';
import { minutes, pageEvents, planDay, readEvents, readPlan } from '../src/core/home/events.ts';
import { offBy, readSearch, sayWords } from '../src/core/home/search.ts';
import { Conversations } from '../src/core/channels/conversations.ts';

const ld = (v: unknown) => `<html><head><script type="application/ld+json">${JSON.stringify(v)}</script></head><body><p>Hello</p></body></html>`;
const shop = (name: string, price: number, more: object = {}) => ld({ '@type': 'Product', name, offers: { price, priceCurrency: 'USD', availability: 'https://schema.org/InStock', ...more } });
const seller = (id: string, title: string, price: number, more: object = {}) => ({ itemId: `v1|${id}|0`, legacyItemId: id, title, price: { value: String(price), currency: 'USD' }, conditionId: '3000', condition: 'Used', itemWebUrl: `https://www.ebay.com/itm/${id}?hash=x`, shippingOptions: [{ shippingCost: { value: '12.50', currency: 'USD' } }], seller: { username: 'somebody-private' }, ...more });
const V = (n: number) => '1HGFC2F59JH00000' + n;
const civic = (n: number, price: number, more: any = {}) => ({ id: V(n), vin: V(n), heading: '2018 Honda Civic LX', price, miles: 40000, vdp_url: 'https://dealer.example/' + n, dist: 12, build: { year: 2018, make: 'Honda', model: 'Civic' }, dealer: { name: 'Example Honda' }, ...more });

/** A chat room with the owner and Sam, and a pretend internet: shops, eBay, a car service and the road safety office. */
async function world(rig: Rig) {
  const { core } = rig, sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person, H = core.parts.home;
  core.people.link('owner', 'pretend', '@o'); core.people.link(sam.id, 'pretend', '@s');
  const said: string[] = [], reply = { say: async (t: string) => { said.push(t); } }, conv = new Conversations(core); conv.addChannel('pretend', () => reply); core.parts.channels.speak = (s: string, t: string) => conv.speak(s, t);
  const w = { sam, said, conv, now: new Date(2026, 11, 24, 15, 0).getTime(), pages: {} as Record<string, string>, ebay: [] as any[], near: [] as any[], details: {} as Record<string, any>, cars: [] as any[], recalls: [] as any[], vin: { ErrorCode: '0', Make: 'HONDA', Model: 'Civic', ModelYear: '2018' } as any,
    asked: [] as { url: URL; o: any }[], down: new Set<string>(), body: {} as Record<string, unknown>, model: [] as any[], say: (_: any): string => '', at: (host: string) => w.asked.filter(x => x.url.hostname === host) };
  (core.safety as any).allowUrl = async () => { if (core.safety.reach() !== 'internet') throw Object.assign(new Error('Your safety setting allows this PC only.'), { status: 403 }); };
  H.hooks.fetch = async (u: string, o: any) => {
    const url = new URL(u), host = url.hostname; w.asked.push({ url, o }); if (w.down.has(host)) return new Response('no', { status: 500 });
    const body = host in w.body ? w.body[host] : host === 'api.search.brave.com' ? { web: { results: Object.keys(w.pages).map(x => ({ url: x, title: 'Page Austin Waco', description: '' })) } } : host === 'api.marketcheck.com' ? { num_found: w.cars.length, listings: w.cars }
      : host === 'vpic.nhtsa.dot.gov' ? { Results: [w.vin] } : host === 'api.nhtsa.gov' ? { Count: w.recalls.length, results: w.recalls }
        : url.pathname.endsWith('/token') ? { access_token: 'pass-'.repeat(3), expires_in: 7200 } : url.pathname.startsWith('/buy/browse/v1/item/') ? w.details[decodeURIComponent(url.pathname.split('/').at(-1)!)] : (l => ({ total: l.length, ...(l.length ? { itemSummaries: l } : {}) }))(/pickupPostalCode/.test(url.searchParams.get('filter')!) ? w.near : w.ebay);
    return new Response(JSON.stringify(body), { status: 200 });
  };
  H.hooks.page = async (u: string) => { if (w.pages[u] === undefined) throw new Error('gone'); return { url: u, html: w.pages[u] }; };
  core.parts.reminders.setClock(() => w.now); core.store.setSetting('safety.reach', 'internet');
  const jobs = core.jobs as any, real = jobs.submitText.bind(jobs); let id = 0; core.mesh.can = () => true;
  jobs.submitText = (a: any) => { if (a.space !== 'home game') return real(a); w.model.push(a); return { id: 'x' + ++id, result: 'ok', partial: w.say(a), space: a.space }; };
  let n = 0; const hear = async (from: string, text: string, o: any = {}) => { const had = said.length; await conv.handle({ channel: 'pretend', room: 'r', from, text, direct: false, mentioned: false, id: 'm' + ++n, at: Date.now(), encrypted: true, ...o }, reply); return said.slice(had).join('\n'); };
  /** Sends a command and waits for the answer that comes later. */
  const ask = async (from: string, text: string) => { const had = said.length; await hear(from, text); await until(() => said.length >= had + 2); return said.at(-1)!; };
  return Object.assign(w, { hear, ask, H, close: async () => { conv.stop(); await rig.close(); } });
}
const keys = (H: any) => { H.search.setKey('item', 'brave-key-1'); H.search.setKey('ebay', 'Owner-App-ID-1', 'PRD-cert-id-1'); };

test('one line is read into several things, and new, used and near are understood', () => {
  assert.deepEqual(severalThings('desk under $1,200, floor lamp, on ikea.com, target.com, chair near 19103'), ['desk under $1,200', 'floor lamp on ikea.com, target.com', 'chair near 19103']); assert.throws(() => severalThings('a, b, c, d, e'), /up to 4/);
  const r = (s: string, home = {}) => readSearch('item', s, home);
  assert.deepEqual(r('used kayak within 60 miles of 19103 under 300'), { words: 'kayak', cond: 'used', radius: 60, zip: '19103', near: true, max: 300 }); assert.deepEqual(r('new desk near me', { zip: '19103' }), { words: 'desk', cond: 'new', zip: '19103', mine: true, near: true, radius: 50 });
  assert.equal(r('new balance shoes').cond, undefined); assert.equal(r('new balance shoes').words, 'new balance shoes'); assert.deepEqual(r('desk on a.com, b.com').sites, ['a.com', 'b.com']); assert.throws(() => r('desk near me'), /ZIP code/); assert.throws(() => r('desk near Dallas'), /only look around a ZIP/);
  assert.ok(!sayWords('car', readSearch('car', 'honda civic near me', { zip: '19103' })).includes('19103'), 'a saved ZIP is not said aloud');
  const t = Date.now(); for (const s of [' used'.repeat(60), 'a, '.repeat(150), ' near a'.repeat(40), ' within 5 miles of'.repeat(16)]) { try { severalThings(s); r(s); } catch { /* refused is fine */ } } assert.ok(Date.now() - t < 300);
});

test('what eBay is asked, and what of its answer counts', () => {
  assert.deepEqual(itemAsk({ words: 'desk (oak, pine) -red*', max: 100, cond: 'used' }, false), { q: 'desk oak pine red', limit: '50', filter: 'price:[..115],priceCurrency:USD,conditions:{USED},itemLocationCountry:US' });
  assert.match(itemAsk({ words: 'desk', zip: '19103', radius: 60 }, true).filter, /deliveryOptions:\{SELLER_ARRANGED_LOCAL_PICKUP\},pickupCountry:US,pickupPostalCode:19103,pickupRadius:60,pickupRadiusUnit:mi$/); assert.equal(carAsk({ words: 'x', make: 'Honda', model: 'civic', zip: '19103' }).category_ids, '6001');
  const p = { words: 'oak desk', max: 100 }, far = itemsOf({ total: 9, itemSummaries: [seller('1', 'Oak Desk', 90), seller('2', 'Oak Desk', 110), seller('3', 'Oak Desk', 300), seller('4', 'Car', 5), seller('5', 'Oak Desk for parts', 5, { conditionId: '7000' }), seller('6', 'Oak Desk', 5, { itemWebUrl: 'https://evil.example/ebay.com' }), seller('7', 'Oak Desk', 5, { price: { value: '5', currency: 'EUR' } }), seller('8', 'Oak Desk', 80, { conditionId: '1000', condition: 'New', shippingOptions: [{ shippingCost: { value: '0.00' } }] })] }, p, false);
  assert.deepEqual(far.finds.map(f => [f.price, f.note, f.cond, f.url]), [[90, 'used, plus $12.5 shipping', 'used', 'https://www.ebay.com/itm/1'], [80, 'new, free shipping', 'new', 'https://www.ebay.com/itm/8']]); assert.deepEqual(far.near.map(f => f.price), [110]); assert.ok(!JSON.stringify(far).includes('private'));
  for (const odd of [{}, null, { total: 5 }, { itemSummaries: 'x' }, { itemSummaries: [{ name: 'other shape' }] }]) assert.throws(() => itemsOf(odd, p, false), { status: 502 }); assert.deepEqual(itemsOf({ total: 0 }, p, false).finds, []);
});

test('shops and eBay are asked together: best prices, lists apart, and a source that fails is named', async () => {
  const rig = await makeRig(), w = await world(rig);
  try {
    keys(w.H); w.pages = { 'https://a.example/desk': shop('Oak Desk', 379), 'https://b.example/desk': shop('Oak Desk refurbished', 250), 'https://c.example/desk': shop('Oak Desk', 10, { availability: 'OutOfStock' }), 'https://www.ebay.com/itm/9': shop('Oak Desk', 1) }; w.ebay = [seller('1', 'Oak Desk', 310)];
    const got = await w.ask('@s', '.find oak desk'); assert.match(got, /^3 things for "oak desk", cheapest first:\n\nBest new price: \$379 at a\.example \(the shop does not say if it is new\)\nBest used price: \$250 at b\.example\n\nIn shops:\n\nOak Desk refurbished\n\$250, b\.example, used, in stock[\s\S]*From sellers on eBay:\n\nOak Desk\n\$310, eBay, used, plus \$12\.5 shipping\nhttps:\/\/www\.ebay\.com\/itm\/1/); assert.ok(!got.includes('$10,') && !got.includes('$1,'));
    // Signed in once, with both keys, and no ZIP code sent as none is known.
    const token = w.asked.find(x => x.url.pathname.endsWith('/token'))!; assert.equal(token.o.headers.Authorization, 'Basic ' + Buffer.from('Owner-App-ID-1:PRD-cert-id-1').toString('base64')); assert.match(token.o.body, /^grant_type=client_credentials&scope=https%3A%2F%2Fapi\.ebay\.com%2Foauth%2Fapi_scope$/);
    const seen = w.at('api.ebay.com').at(-1)!; assert.equal(seen.o.headers.Authorization, 'Bearer pass-pass-pass-'); assert.equal(seen.o.headers['X-EBAY-C-ENDUSERCTX'], undefined); assert.ok(!/ostal/.test(seen.url.search)); await w.ask('@s', '.find oak desk used'); assert.equal(w.asked.filter(x => x.url.pathname.endsWith('/token')).length, 1);
    w.down.add('api.ebay.com'); assert.match(await w.ask('@s', '.find oak desk'), /Best new price[\s\S]*Not everything worked: eBay had a problem \(code 500\)/); w.down.add('api.search.brave.com'); assert.match(await w.ask('@s', '.find oak desk'), /^Brave Search had a problem.*eBay had a problem/); w.down.clear();
    // Several things in one line, and one of them kept.
    assert.match(await w.ask('@s', '.find oak desk, unicorn saddle'), /things for "oak desk"[\s\S]*found nothing for "unicorn saddle"[\s\S]*\.watch last 1/); assert.match(await w.hear('@s', '.watch last'), /That were 2 things/); assert.match(await w.ask('@s', '.watch last 1'), /new things for "oak desk"/);
    // The limit is for a day, and a tool for a model never sees eBay.
    const before = w.at('api.ebay.com').length; const p = rig.core.people.get('owner')!, tool = await (rig.core.tools as any).get('find_items').run({ search: 'oak desk' }, { userId: p.id, signal: new AbortController().signal }); assert.match(tool, /Oak Desk/); assert.ok(!/ebay/i.test(tool)); assert.equal(w.at('api.ebay.com').length, before);
    w.H.search.setCap('ebay', 0); assert.match(await w.ask('@o', '.find oak desk'), /Today's 0 requests to eBay are used up/); assert.equal(w.H.search.view().find((s: any) => s.id === 'ebay').per, 'day'); assert.ok(!JSON.stringify(w.H.search.view()).includes('PRD-cert')); w.now += 86_400_000; assert.equal(w.H.search.used('ebay'), 0);
    assert.throws(() => w.H.search.setKey('ebay', 'only-one-key'), /App ID and a Cert ID/); w.H.search.setKey('ebay', null); const without = await w.ask('@o', '.find oak desk near 19103'); assert.match(without, /needs a key for eBay/);
  } finally { await w.close(); }
});

test('near me: each person has a ZIP code of their own, which only they see', async () => {
  const rig = await makeRig(), w = await world(rig);
  try {
    keys(w.H); w.near = [seller('5', 'Kayak', 200, { shippingOptions: undefined, distanceFromPickupLocation: { value: '12.3', unitOfMeasure: 'mi' } }), seller('6', 'Kayak', 100, { distanceFromPickupLocation: { value: '900', unitOfMeasure: 'mi' } })];
    rig.core.store.setSetting('home.place', { zip: '10001' }); await w.hear('@s', '.find kayak near me'); assert.match(w.said.at(-1)!, /I need a ZIP code/);
    assert.match(await w.hear('@s', '.find home 19103', { direct: true }), /around 19103/); assert.match(await w.hear('@s', '.find home', { direct: true }), /is 19103/); assert.ok(!(await w.hear('@s', '.find home')).includes('19103'), 'not in a shared room'); assert.ok(!(await w.hear('@o', '.find home')).includes('10001'));
    const got = await w.ask('@s', '.find kayak near me'); assert.match(got, /within 50 miles of home[\s\S]*\$200, eBay, used, to pick up, 12 miles away/); assert.ok(!got.includes('$100') && !w.said.at(-2)!.includes('19103')); assert.equal(w.at('api.search.brave.com').length, 0, 'a shop cannot say what is near'); assert.match(w.at('api.ebay.com').at(-1)!.url.searchParams.get('filter')!, /pickupPostalCode:19103/);
    // On the owner's screens the search of somebody else stands without the ZIP code.
    await w.ask('@s', '.watch kayak near me'); const view = await (await fetch(rig.core.url + '/api/home', { headers: { Authorization: 'Bearer ' + rig.core.token } })).text(); assert.ok(view.includes('kayak') && !view.includes('19103'));
    assert.match(await w.hear('@o', '.find home 19104', { encrypted: false }), /encrypted room/); await w.hear('@o', '.find home 19104'); assert.equal(rig.core.store.getSetting<any>('home.place', {}).zip, '19104'); assert.match(await w.hear('@s', '.schedule tomorrow 9am .find home'), /by myself/); w.now += 2 * 86_400_000; rig.core.parts.reminders.tick(); await until(() => /where you and I are alone/.test(w.said.at(-1)!));
    rig.core.people.remove(w.sam.id); assert.deepEqual(rig.core.store.getSetting('home.places', {}), {});
    const call = async (p: string, body: unknown) => (await fetch(rig.core.url + p, { method: 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status; await call('/api/safety/pin', { pin: '835264' });
    for (const text of ['.find home 19103', '.search  home  off', '.car watch honda civic', '.car remove 1', '.car pause', '.car review off', '.watchlist remove 1', '.watchlist x']) assert.equal(await call('/api/home/say', { text }), 423, text); for (const text of ['.find home', '.car list', '.watchlist', '.watchlist changes', '.watchlist find 1', '.events more 2']) assert.equal(await call('/api/home/say', { text }), 200, text);
  } finally { await w.close(); }
});

test('the watch list: what changed, the same thing in stock elsewhere, and eBay listings are not kept past six hours', async () => {
  const rig = await makeRig(), w = await world(rig), F = w.H.finds, url = 'https://shop.example/vac';
  try {
    keys(w.H); w.pages[url] = shop('Acme Robot Vacuum X10 | Shop Example', 300); assert.match(await w.ask('@s', `.watchlist add ${url} the vacuum`), /watching number 1/); assert.match(await w.hear('@s', '.watchlist changes'), /Nothing has changed/);
    w.pages[url] = shop('Acme Robot Vacuum X10', 260); w.now += 9 * 3_600_000; await F.run(F.list()[0].id); assert.match(await w.hear('@s', '.watchlist changes'), /newest first:\n.*Dec 25.*: the vacuum: \$260, was \$300\nhttps:\/\/shop/); assert.match(await w.hear('@o', '.watchlist changes'), /Nothing has/, 'each person their own');
    w.pages = { [url]: w.pages[url], 'https://a.example/v': shop('Acme X10 Robot Vacuum', 240), 'https://b.example/v': shop('Acme X20 Robot Vacuum', 99), 'https://c.example/v': shop('Acme Robot Vacuum X10', 200, { availability: '' }), 'https://d.example/v': shop('Acme Robot Vacuum X10', 150, { availability: 'SoldOut' }) };
    const other = await w.ask('@s', '.watchlist find 1'); assert.match(other, /^"Acme Robot Vacuum X10" elsewhere, in stock[\s\S]*\$240, a\.example, in stock[\s\S]*1 more shop shows a price but does not say whether it is in stock: https:\/\/c\.example/); assert.ok(!/b\.example|d\.example|shop\.example/.test(other)); assert.ok(sameThing('LEGO 75192 Falcon', 'lego falcon 75192') && !sameThing('LEGO 75193 Falcon', 'lego falcon 75192')); assert.equal(nameFor('Desk, oak | Shop'), 'Desk oak');
    w.ebay = [seller('1', 'Oak Lamp', 50)]; w.pages = {}; await w.ask('@s', '.watch oak lamp'); await until(() => !F.running(F.list()[1].id)); const lamp = F.list()[1].id; assert.equal(F.found(lamp).length, 1); assert.match(await w.hear('@s', '.watchlist changes'), /Oak Lamp: new, \$50/);
    w.now += 7 * 3_600_000; assert.equal(F.found(lamp).length, 0); assert.ok(!(await w.hear('@s', '.watchlist changes')).includes('Oak Lamp')); assert.equal(rig.core.store.get<any>('SELECT title FROM home_found WHERE search_id = ?', lamp).title, ''); const n = w.said.length; await F.run(lamp); assert.equal(w.said.length, n, 'known again, not new'); w.ebay[0].price.value = '40'; await F.run(lamp); assert.match(w.said.at(-1)!, /\$40 \(was \$50\)/);
  } finally { await w.close(); }
});

test('a source that falls silent or changes its shape is trouble, not "nothing found"', async () => {
  const rig = await makeRig(), w = await world(rig), F = w.H.finds;
  try {
    w.H.search.setKey('car', 'car-key-12'); w.cars = [1, 2, 3, 4].map(n => civic(n, 14000 + n)); await w.ask('@s', '.car watch honda civic under 15000 near 19103'); const id = F.list()[0].id; await until(() => !F.running(id));
    w.cars = []; assert.match(await w.ask('@s', '.car now 1'), /MarketCheck sent nothing at all, and the last time it sent 4/); assert.match(await w.hear('@s', '.car list'), /did not work: MarketCheck sent nothing/); await F.run(id); assert.match(w.said.at(-1)!, /three times|sent nothing/); await F.run(id); assert.match(w.said.at(-1)!, /three times in a row\. MarketCheck sent nothing/); const n = w.said.length; await F.run(id); assert.equal(w.said.length, n, 'said once');
    w.body['api.marketcheck.com'] = { num_found: 12, cars: [] }; assert.match(await w.ask('@s', '.car honda civic near 19103'), /in a way Atlas does not know/); w.body['api.marketcheck.com'] = { num_found: 1, listings: [{ other: 1 }] }; assert.match(await w.ask('@s', '.car honda civic near 19103'), /none with a price and a link/);
    delete w.body['api.marketcheck.com']; w.cars = [civic(1, 14001)]; await F.run(id); assert.equal(F.list()[0].trouble, '');
  } finally { await w.close(); }
});

test('cars: titles, near misses and the VIN are judged by code', () => {
  for (const bad of ['2018 Civic SALVAGE', 'rebuilt title, runs great', 'Branded title', 'title is rebuilt']) assert.ok(badTitle(bad), bad); for (const ok of ['2018 Civic, never salvage', 'no salvage title', 'rebuilt engine, clean title', 'not a salvaged car']) assert.ok(!badTitle(ok), ok); assert.ok(badTitle('Rebuilt, Rebuildable & Reconstructed', true) && badTitle('Flood, Water Damage', true) && !badTitle('Clean', true));
  const p = { words: '', yearMin: 2015, yearMax: 2020, max: 15000, maxMiles: 80000, radius: 50 }, c = { price: 14000, year: 2018, miles: 40000, dist: 10 };
  assert.equal(offBy(p, c), ''); assert.equal(offBy(p, { ...c, price: 15900 }), '$900 over your price'); assert.equal(offBy(p, { ...c, price: 16600 }), null); assert.match(offBy(p, { ...c, year: 2014 })!, /one year older/); assert.match(offBy(p, { ...c, miles: 85000 })!, /5,000 miles more/); assert.match(offBy(p, { ...c, dist: 70 })!, /20 miles farther/); assert.equal(offBy(p, { ...c, year: 2014, price: 15900 }), null, 'two things off'); assert.equal(offBy(p, { ...c, miles: null }), null); assert.equal(offBy(p, { ...c, year: NaN }), null);
  const car = { year: 2018, make: 'Honda', model: 'Civic' }, d = (make: string, model: string, year: number, sure = true) => ({ make, model, year, sure });
  assert.equal(mismatch(car, d('HONDA', 'Civic', 2018)), ''); assert.match(mismatch(car, d('HONDA', 'Civic', 2014)), /belongs to a 2014 HONDA Civic/); assert.match(mismatch(car, d('HONDA', 'Accord', 2018)), /Accord/); assert.match(mismatch(car, d('', '', 0, false)), /does not add up/); assert.equal(mismatch({ year: 2018, make: 'Mercedes-Benz', model: 'C 300' }, d('MERCEDES-BENZ', 'C-Class', 2018)), ''); assert.equal(mismatch({ year: 2010, make: 'Dodge', model: '1500' }, d('RAM', '1500', 2010)), '');
});

test('a watched car comes with its title, VIN and recalls, near misses are marked, and one that drops into range is news', async () => {
  const rig = await makeRig(), w = await world(rig), F = w.H.finds;
  try {
    w.H.search.setKey('car', 'car-key-12'); w.recalls = [{ NHTSACampaignNumber: '1', Component: 'AIR BAGS:FRONTAL', parkIt: true }, { NHTSACampaignNumber: '2', Component: 'STEERING' }];
    w.cars = [civic(1, 14000, { carfax_clean_title: true }), civic(2, 15900), civic(3, 9000, { heading: '2018 Honda Civic LX salvage title' }), ...[4, 5, 6, 7].map(n => civic(n, 15900 + n))];
    w.say = a => { assert.ok(!/\bVIN\b|1HGFC/.test(a.messages[1].content)); return '[{"n":1,"say":"At $14,000 it is a fair price. It needs $900 of work. Ask about the service history. See https://evil.example"},{"n":2,"say":"x"}]'; };
    const got = await w.ask('@s', '.car watch 2018 honda civic under 15000 near 19103');
    assert.match(got, /^Something new for "2018 Honda civic, up to \$15,000, within 50 miles of 19103":\n\n2018 Honda Civic LX\n\$14,000,.*\nhttps:\/\/dealer\.example\/1\nClean title, says the dealer\. The VIN belongs to this kind of car\. 2 recalls on record for the 2018 HONDA Civic \(air bags, steering\)\. nhtsa\.gov\/recalls tells by VIN if this one still needs any\. At least one says not to drive/);
    assert.equal(got.match(/over your price/g)!.length, 3, 'a few near misses, not all'); assert.match(got, /Worth a look, though not quite what you asked for:\n\n\$900 over your price:\n2018 Honda Civic/); assert.ok(!got.includes('$9,000') && !got.includes('evil')); assert.equal(w.at('api.nhtsa.gov').length, 1, 'the same kind is asked for once'); assert.ok(w.at('vpic.nhtsa.dot.gov').every(x => !x.url.search.includes('19103')));
    const n = w.said.length, id = F.list()[0].id; await F.run(id); assert.equal(w.said.length, n, 'nothing told twice'); assert.equal(F.found(id).length, 1);
    w.say = () => '[{"n":1,"say":"The price of $14,800 is above the $14,000 of another. It has 3 problems."}]'; w.cars[1].price = 14800; w.recalls = []; w.now += 2 * 86_400_000; await F.run(id); assert.match(w.said.at(-1)!, /This one was not quite what you asked for, and now it is:\n[\s\S]*\$14,800 \(was \$15,900\)[\s\S]*No recalls on record under "2018 HONDA Civic"/); assert.ok(!w.said.at(-1)!.includes('3 problems'));
    // What could not be checked is said to be so, and no more than ten looks by a model a day.
    w.down.add('vpic.nhtsa.dot.gov').add('api.nhtsa.gov'); w.now += 2 * 86_400_000; rig.core.store.setSetting('home.reviews', { on: new Date(w.now).toDateString(), n: 10 }); const asked = w.model.length; w.cars.push(civic(8, 13000)); await F.run(id); assert.match(w.said.at(-1)!, /VIN could not be checked this time\. Recalls could not be checked this time/); assert.equal(w.model.length, asked);
    // Short ways to the list.
    assert.match(await w.hear('@s', '.car list'), /^Watching for:\n1\. 2018 Honda civic/); assert.match(await w.hear('@s', '.car pause'), /Paused/); assert.match(await w.hear('@s', '.car resume 1'), /again/); assert.match(await w.hear('@s', '.car review off'), /Only the owner/); w.H.finds.add(w.sam.id, 'car', readSearch('car', 'ford f-150 near 19103'), { space: '', everyHours: 24 }); assert.deepEqual(F.list().map((s: any) => s.everyHours), [24, 24], 'one interval for all cars'); assert.match(await w.hear('@s', '.car remove'), /Which one/); assert.match(await w.hear('@s', '.car remove 2'), /No longer/); assert.match(await w.hear('@o', '.car now'), /not watching for a car/);
  } finally { await w.close(); }
});

test('a model may only say what the data of the cars says', async () => {
  const f = { key: 'a', title: '2018 Honda Civic', url: '', where: '', price: 14000, money: 'USD', note: '40,000 miles' }, r = (say: unknown) => reviewCars([f], [14000, 15000, 16000], async () => JSON.stringify([{ n: 1, say }]));
  assert.equal((await r('Cheaper than the middle one of $15,000. A repair is $700.')).get('a'), 'Cheaper than the middle one of $15,000.'); for (const bad of ['It has 90,000 miles.', 'See www.x.example', '', 5, 'x'.repeat(500)]) assert.equal((await r(bad)).size, 0); assert.equal((await reviewCars([f], [], async () => 'no list')).size, 0);
});

test('cars from sellers on eBay: miles and title from the page of the car, and never to a model', async () => {
  const rig = await makeRig(), w = await world(rig);
  try {
    keys(w.H); const car = (id: string, title: string, price: number) => seller(id, title, price, { distanceFromPickupLocation: { value: 20, unitOfMeasure: 'mi' } }), page = (miles: string, title: string) => ({ localizedAspects: [{ name: 'Mileage', value: miles }, { name: 'Vehicle Title', value: title }, { name: 'VIN', value: V(1) }] });
    w.near = [car('1', '2017 Honda Civic EX', 12000), car('2', '2017 Honda Civic EX', 8000), car('3', '2017 Honda Civic floor mats', 40), car('4', 'Honda Civic wheel', 50), car('5', '2017 Honda Civic LX', 11000)]; w.details = { 'v1|1|0': page('61,000', 'Clean'), 'v1|2|0': page('50000', 'Salvage'), 'v1|3|0': {}, 'v1|5|0': page('120000', 'Clean') };
    const got = await w.ask('@s', '.car honda civic 2015-2020 under 15000 under 80000 miles near 19103'); assert.match(got, /^One thing for[\s\S]*From sellers on eBay:\n\n2017 Honda Civic EX\n\$12,000, eBay, 61,000 miles, 20 miles away\nhttps:\/\/www\.ebay\.com\/itm\/1\nTitle as the seller states it: clean\. Careful: the VIN belongs to a 2018[\s\S]*Left out on eBay: 1 with a salvage/);
    const asked = w.asked.filter(x => x.url.pathname.startsWith('/buy/browse/v1/item/')).length; await w.ask('@s', '.car honda civic 2015-2020 under 15000 under 80000 miles near 19103'); assert.equal(w.asked.filter(x => x.url.pathname.startsWith('/buy/browse/v1/item/')).length, asked, 'a page is opened once in six hours');
    await w.ask('@s', '.car watch honda civic under 15000 near 19103'); await until(() => /new/.test(w.said.at(-1)!)); assert.equal(w.model.length, 0);
  } finally { await w.close(); }
});

const ev = (name: string, startDate: string, more: object = {}) => ({ '@type': 'Event', name, startDate, location: { name: 'Hall', address: { addressLocality: 'Austin' } }, url: '/' + name.replace(/ /g, '-'), ...more });
test('events: several towns, free, for kids and without are read, and so is a day out', () => {
  const thu = new Date(2026, 11, 24, 15).getTime(), r = (s: string) => { const { what, places, free, kids, avoid, fresh, from } = readEvents(s, thu); return [what, places.join('/'), !!free, !!kids, (avoid ?? []).join('/'), !!fresh, from.slice(5)]; };
  assert.deepEqual(r('free events for kids in Austin and Waco this weekend'), ['', 'Austin/Waco', true, true, '', false, '12-26']); assert.deepEqual(r('live music in Austin, TX, Dallas TX saturday without country, rap'), ['live music', 'Austin TX/Dallas TX', false, false, 'country/rap', false, '12-26']); assert.deepEqual(r('new in Houston and Waco TX tomorrow'), ['', 'Houston TX/Waco TX', false, false, '', true, '12-25']); assert.deepEqual(r('new music in Austin tomorrow').slice(0, 1), ['new music']); assert.throws(() => r('in Austin, Dallas, Houston, Waco'), /three towns/);
  const p = (s: string) => { const x = readPlan(s, thu, 'Waco'); return [x.ask.place, x.ask.from.slice(5), x.start, x.back, !!x.ask.kids]; }; assert.deepEqual(p('saturday with the kids, back by 2pm'), ['Waco', '12-26', 480, 840, true]); assert.deepEqual(p('in Austin saturday from 10am, home by 6:30 pm'), ['Austin', '12-26', 600, 1110, false]); assert.deepEqual(p('today back by 9pm').slice(2, 4), [900, 1260]); assert.throws(() => p('this weekend'), /Which day/); assert.throws(() => p('saturday back by 9'), /morning or in the evening/); assert.throws(() => p('today back by 2pm'), /no time/);
  const got = pageEvents(ld([ev('Story time', '2026-12-26T09:00', { endDate: '2026-12-26T10:00' }), ev('Adults only show', '2026-12-26T10:15', { description: 'No kids. Not for the family.' }), ev('Market', '2026-12-26T10:15'), ev('Puppets', '2026-12-26T10:30', { endDate: '2026-12-26T11:30', isAccessibleForFree: true }), ev('Late show', '2026-12-26T13:30'), ev('Some time', '2026-12-26')]), 'https://x.example/austin');
  assert.deepEqual(got.map(e => [e.end ?? '', !!e.kids, e.price]), [['10 AM', true, ''], ['', false, ''], ['', false, ''], ['11:30 AM', true, 'free'], ['', false, ''], ['', false, '']]); assert.equal(minutes('12:30 PM'), 750); assert.equal(minutes('12 AM'), 0);
  const plan = planDay(readPlan('saturday back by 2pm in Austin', thu), got); assert.deepEqual(plan.picks.map(e => e.name), ['Story time', 'Puppets']); assert.ok(plan.others.every(e => e.name !== 'Late show')); assert.equal(plan.timeless, 1);
});

test('events: details of a number, a town that fails is named, a plan with links, and only what is new', async () => {
  const rig = await makeRig(), w = await world(rig);
  try {
    w.H.search.setKey('item', 'brave-key-1'); w.pages = { 'https://x.example/austin': ld([ev('Story time', '2026-12-26T09:00', { endDate: '2026-12-26T10:00', description: 'Stories for children.', offers: { price: 0, priceCurrency: 'USD' } }), ev('Rap night', '2026-12-26T20:00')]) };
    assert.match(await w.ask('@s', '.events in Austin this weekend'), /1\. Story time, 9 AM, Hall, free\nhttps:\/\/x\.example\/Story-time\n2\. Rap night/); assert.match(await w.hear('@s', '.events more 1'), /^Story time\nSaturday, December 26, 9 AM to 10 AM\nHall, Austin\nPrice: free\nStories for children\.\nhttps/); assert.match(await w.hear('@s', '.events more 9'), /1 to 2/); assert.match(await w.hear('@o', '.events more 1'), /no list/);
    assert.match(await w.ask('@s', '.events for kids in Austin this weekend'), /Events for kids in Austin[\s\S]*1\. Story time[\s\S]*1 more does not say that it is for children/); assert.ok(!(await w.ask('@s', '.events in Austin this weekend without rap')).includes('Rap night,')); assert.match(await w.ask('@s', '.events free in Austin this weekend'), /1 more does not say what it costs/);
    assert.match(await w.ask('@s', '.events plan saturday with the kids, back by 2pm in Austin'), /^Saturday, December 26 in Austin with the kids, back by 2 PM:\n\n1\. 9 AM to 10 AM: Story time, Hall, free\nhttps:\/\/x\.example\/Story-time/); assert.equal(w.model.length, 0);
    assert.match(await w.ask('@o', '.events new in Austin this weekend'), /1\. Story time/); assert.match(await w.ask('@o', '.events new in Austin this weekend'), /^Nothing new in Austin/); w.pages['https://x.example/austin'] = ld([ev('Story time', '2026-12-26T09:00'), ev('Jazz', '2026-12-27T19:00')]); const fresh = await w.ask('@o', '.events new in Austin this weekend'); assert.match(fresh, /1\. Jazz/); assert.ok(!fresh.includes('Story'));
    const real = w.H.hooks.fetch; w.H.hooks.fetch = (u: string, o: any) => (/Waco/.test(decodeURIComponent(u)) ? Promise.resolve(new Response('', { status: 500 })) : real(u, o)); assert.match(await w.ask('@s', '.events in Austin and Waco this weekend'), /Jazz, 7 PM, Hall, Austin[\s\S]*Looking in Waco did not work/); w.pages['https://x.example/austin'] = undefined as any; delete w.pages['https://x.example/austin']; w.H.hooks.page = async () => { throw new Error('closed'); }; w.pages['https://y.example/z'] = 'x'; assert.match(await w.ask('@s', '.events in Austin this weekend'), /None of the 1 pages/);
  } finally { await w.close(); }
});

test('a page a shop does not hand out: Firecrawl opens it, with its own key and limit, and never for social networks', async () => {
  const rig = await makeRig(), { core } = rig, H = core.parts.home, S = H.search, sent: any[] = [];
  const html = `<html><script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Walnut Desk', offers: { price: 249, priceCurrency: 'USD', availability: 'InStock' } })}</script></html>`;
  try {
    core.store.setSetting('safety.reach', 'internet'); (core.safety as any).allowUrl = async () => 'internet';
    let shy = true, plain = '<html></html>', status = 200, there = 200; const go = () => S.look('page', { words: '', url: 'https://shop.example/a?x=1#top' }, AbortSignal.timeout(5000));
    H.hooks.page = async (url: string) => { if (plain === 'no') throw Object.assign(new Error('The page answered with code 403.'), { shy }); return { url, html: plain }; };
    H.hooks.fetch = async (u: string, o: any) => { sent.push({ u, body: JSON.parse(o.body), key: o.headers.Authorization }); return new Response(JSON.stringify({ success: true, data: { rawHtml: html, metadata: { statusCode: there } } }), { status }); };
    plain = 'no'; await assert.rejects(go(), /could not be read/); assert.equal(sent.length, 0, 'without a key nothing is asked');
    S.setKey('reader', 'made-up-for-this-test'); assert.equal((await go()).finds[0].price, 249);
    assert.equal(sent[0].u, 'https://api.firecrawl.dev/v2/scrape'); assert.equal(sent[0].key, 'Bearer made-up-for-this-test'); assert.equal(sent[0].body.url, 'https://shop.example/a?x=1'); assert.equal(sent[0].body.proxy, 'basic');
    plain = '<html></html>'; assert.equal((await go()).finds[0].title, 'Walnut Desk'); assert.equal(S.used('reader'), 2);
    plain = html; await go(); assert.equal(sent.length, 2, 'not asked when the page can be read');
    plain = 'no'; shy = false; await assert.rejects(go()); assert.equal(sent.length, 2, 'an address that Atlas itself refused is not passed on');
    shy = true; there = 403; await assert.rejects(go(), /could not be read/); there = 200; status = 402; await assert.rejects(go(), /could not be read/); assert.match(S.last.get('reader')!.text, /used up/); status = 200;
    for (const url of ['https://www.facebook.com/marketplace/item/1', 'https://www.ebay.com/itm/1']) await assert.rejects(S.look('page', { words: '', url }, AbortSignal.timeout(5000)));
    assert.equal(sent.length, 4); S.setCap('reader', 4); await assert.rejects(go()); assert.equal(sent.length, 4, 'the limit holds');
    // A search with many shut shops asks for three pages only.
    S.setCap('reader', 50); S.setKey('item', 'made-up-for-this-test'); const f = H.hooks.fetch;
    H.hooks.fetch = async (u: string, o: any) => (u.includes('brave') ? new Response(JSON.stringify({ type: 'search', web: { results: [1, 2, 3, 4, 5, 6].map(n => ({ url: `https://s${n}.example/walnut-desk`, title: 'Walnut desk' })) } })) : f(u, o));
    assert.equal((await S.look('item', { words: 'walnut desk' }, AbortSignal.timeout(5000))).finds.length, 3); assert.equal(sent.length, 7);
  } finally { await rig.close(); }
});
