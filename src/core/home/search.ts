// Looking for things to buy: what was asked, read from plain words, and the services that answer.
//
//   - Things are looked up with a web search service, and cars with a service that keeps the listings of car dealers.
//     Both need a key of the owner's own. Without a key nothing is sent anywhere: Atlas then only gives links to press.
//   - A price counts only when it is written on the shop's own page, in the part shops fill in for search engines.
//     A price in the words of a search result can be old, or belong to something else.
//   - Every address is checked against the owner's choice of where work may be sent, also when a page sends us on.
//   - Pages and listings are written by others. They are only ever read as text, and never given to a model from here.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Store } from '../store.ts';
import { writeFileAtomic } from '../paths.ts';
import { carAsk, carsOf, detailsOf, FIND, FRESH, ITEM, itemAsk, itemsOf, type CarDetails } from './ebay.ts';
import { badTitle } from './cars.ts';
import { eventsOf, MARKET, marketAsk, marketCar, marketCars, marketItems, ONE, PLACE, SEARCH, spotOf, TOWN, townPage, type Spot } from './facebook.ts';
import type { Ask, Happening } from './events.ts';

export type ServiceKind = 'item' | 'car' | 'ebay' | 'reader' | 'market';
/** page: one page of a shop that is looked at again and again. It needs no service. */
export type Kind = 'item' | 'car' | 'page';
export type Spec = { words: string; url?: string; min?: number; max?: number; sites?: string[];
  make?: string; model?: string; yearMin?: number; yearMax?: number; maxMiles?: number; zip?: string; radius?: number;
  /** mine: the ZIP code is the saved one of the person, so it is not said aloud. near: only things around it. name: what a watched page calls the thing. */
  cond?: 'new' | 'used'; near?: boolean; mine?: boolean; name?: string };
/** One thing that was found. key: the same thing is known again by it. price is in whole units of `money`. */
export type Find = { key: string; title: string; url: string; where: string; price: number | null; money: string; note: string;
  /** from: only for a seller on eBay. off: in what a car misses what was asked by a little. says: the title of a car, as stated. */
  cond?: 'new' | 'used'; from?: 'ebay' | 'facebook'; way?: 'ships' | 'near' | 'pickup'; dist?: number; off?: string; vin?: string; car?: { year: number; make: string; model: string }; says?: string; stock?: true };
type Service = { id: ServiceKind; name: string; host: string; monthly: number; daily?: number; signUp: string; what: string; two?: [string, string]; credits?: true };

export const SERVICES: Record<ServiceKind, Service> = {
  item: { id: 'item', name: 'Brave Search', host: 'https://api.search.brave.com', monthly: 900, signUp: 'https://brave.com/search/api', what: 'The words you search for are sent to Brave, and Atlas then opens the pages of the shops it finds.' },
  car: { id: 'car', name: 'MarketCheck', host: 'https://api.marketcheck.com', monthly: 450, signUp: 'https://www.marketcheck.com/apis', what: 'The kind of car, the limits you set and your ZIP code are sent to MarketCheck. It knows cars at dealers in the United States, not private sellers. For a car that is new to you, Atlas also asks NHTSA, the road safety office, about its VIN and about recalls.' },
  ebay: { id: 'ebay', name: 'eBay', host: 'https://api.ebay.com', monthly: 0, daily: 1000, two: ['App ID', 'Cert ID'], signUp: 'https://developer.ebay.com/', what: 'New and used things, and cars, from sellers. The words you search for, your price limits, and the ZIP code you saved or typed are sent to eBay. You need an App ID and a Cert ID for production. eBay asks how you handle account deletion notices: Atlas keeps nothing about its members.' },
  reader: { id: 'reader', name: 'Firecrawl', host: 'https://api.firecrawl.dev', monthly: 800, credits: true, signUp: 'https://www.firecrawl.dev/', what: 'Not needed to start. When a shop does not answer Atlas, or its page shows no price, Firecrawl opens that one page instead. Only the address of that page is sent to Firecrawl. It can also search the web when Brave Search has no key or does not answer: then the words of the search go there too. A page costs one credit of your plan, a search two or more.' },
  market: { id: 'market', name: 'ScrapeCreators', host: 'https://api.scrapecreators.com', monthly: 0, daily: 150, credits: true, signUp: 'https://scrapecreators.com/', what: 'Facebook Marketplace, cars there, and events of a town. The words you search for, your price limits and roughly where you are, are sent to ScrapeCreators. Know this first: the rules of Facebook do not allow programs to collect its pages, and this service does that for you. It is off until you add a key, and that is your decision.' },
};
/** Places whose rules keep programs out, or that Atlas asks in their own way. Their pages are never sent to the page reader. */
const NOT_READ = /(?:^|\.)(?:facebook|fb|instagram|threads|tiktok|linkedin|x|twitter|pinterest|craigslist|ebay)\.com$/;
/** The search service for the web, as it is called when there is none yet. */
export const WEB = `${SERVICES.item.name} or ${SERVICES.reader.name}`;
const AUTO = 0.8, CARS_READ = 6;  // the part of a day that searches which run by themselves may use, and the car listings opened for one look
/** Under this number of credits the owner is told, and under the second one Facebook is asked only when somebody asks. */
const LOW = 300, LAST = 50;
const HELPED = 3;                 // pages of one search that the page reader may open
export class HomeError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }
const bad = (m: string) => new HomeError(400, m);

// ---------- reading what was asked

const amount = (s: string, k?: string) => Math.round(Number(s.replace(/,/g, '')) * (k ? 1000 : 1));
const NUM = '\\$? ?(\\d[\\d,]*(?:\\.\\d+)?) ?(k\\b)?';
const MAKES = ['Alfa Romeo', 'Aston Martin', 'Land Rover', 'Mercedes-Benz', 'Rolls-Royce', 'Acura', 'Audi', 'Bentley', 'BMW', 'Buick', 'Cadillac', 'Chevrolet', 'Chrysler', 'Dodge', 'Ferrari', 'Fiat', 'Ford', 'Genesis', 'GMC', 'Honda', 'Hyundai', 'Infiniti',
  'Jaguar', 'Jeep', 'Kia', 'Lamborghini', 'Lexus', 'Lincoln', 'Lucid', 'Maserati', 'Mazda', 'McLaren', 'MINI', 'Mitsubishi', 'Nissan', 'Polestar', 'Pontiac', 'Porsche', 'RAM', 'Rivian', 'Saab', 'Saturn', 'Scion', 'smart', 'Subaru', 'Suzuki', 'Tesla', 'Toyota', 'Volkswagen', 'Volvo'];
const NICK: Record<string, string> = { chevy: 'Chevrolet', vw: 'Volkswagen', mercedes: 'Mercedes-Benz', benz: 'Mercedes-Benz' };

/** "standing desk under 300 on ikea.com", "2015-2020 honda civic under 15k under 80000 miles within 50 miles of 19103". */
export function readSearch(kind: Kind, input: unknown, home: { zip?: string; radius?: number } = {}): Spec {
  if (typeof input !== 'string' || !input.trim()) throw bad(kind === 'car' ? 'Say which car, for example: 2015-2020 honda civic under 15000 under 80000 miles.' : 'Say what to look for, for example: standing desk under 300.');
  if (input.length > 300) throw bad('That is too long. Use up to 300 letters.');
  let s = ' ' + input.replace(/[\x00-\x1f<>"“”]/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const spec: Spec = { words: '' };
  const take = (re: string, use: (m: RegExpExecArray) => void) => { const m = new RegExp(re, 'i').exec(s); if (m) { use(m); s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); } };
  let close = false;                // near a place: said, and not only known
  take(' within (\\d{1,3}) ?(?:miles|mi)\\b(?: (?:of|from) (?:me|here|home|us)(?= ))?', m => { spec.radius = Number(m[1]); close = true; });
  take(kind === 'car' ? ' (?:of|near|around|in|from) (\\d{5})(?= )' : ' (?:of|near|around) (\\d{5})(?= )', m => { spec.zip = m[1]; close = true; });
  take(' (?:nearby|(?:near|around) (?:me|here|home|us)|(?:for )?local pickup)(?= )', () => { close = true; });
  if (kind === 'car') {
    take(` (?:under|below|less than|up to|max) ${NUM} ?(?:miles|mi)\\b`, m => { spec.maxMiles = amount(m[1], m[2]); });
    take(' ((?:19|20)\\d\\d) ?(?:-|to) ?((?:19|20)\\d\\d)(?= )', m => { [spec.yearMin, spec.yearMax] = [Number(m[1]), Number(m[2])].sort((a, b) => a - b); });
    take(' (?:((?:19|20)\\d\\d) ?(?:or newer|and newer|and up|\\+)|(?:after|since|from) ((?:19|20)\\d\\d))(?= )', m => { spec.yearMin ??= Number(m[1] ?? m[2]); });
    if (spec.yearMin === undefined) take(' ((?:19|20)\\d\\d)(?= )', m => { spec.yearMin = spec.yearMax = Number(m[1]); });
  } else {
    // "New balance" is a name, so "new" counts only where it cannot be one.
    take(' (?:used|second[- ]hand|pre-?owned|refurbished)(?= )(?! (?:for|by|in|as|to) )', () => { spec.cond = 'used'; });
    if (!spec.cond) take(' brand new(?= )|^ new(?= )(?! (?:balance|era|york|jersey|england|orleans|hampshire|mexico|zealand|holland|wave|world|testament|year|born)\\b)| new(?= $)', () => { spec.cond = 'new'; });
  }
  // Two numbers are a price only with a dollar sign, "between" or "from": "12-14 inch" is not one.
  const range = (m: RegExpExecArray) => { [spec.min, spec.max] = [amount(m[1], m[2]), amount(m[3], m[4])].sort((a, b) => a - b); };
  const TWO = `(\\d[\\d,]*(?:\\.\\d+)?) ?(k\\b)? ?(?:-|to|and) ?${NUM}(?: dollars)?(?= )`;
  take(` (?:(?:between|from) )?\\$ ?${TWO}`, range);
  if (spec.max === undefined) take(` (?:between|from) ${TWO}`, range);
  take(` (?:(?:under|below|less than|up to|max) \\$?|for \\$) ?(\\d[\\d,]*(?:\\.\\d+)?) ?(k\\b)?(?: dollars)?(?= )`, m => { spec.max ??= amount(m[1], m[2]); });
  take(` (?:over|above|more than|at least|min) ${NUM}(?: dollars)?(?= )`, m => { spec.min ??= amount(m[1], m[2]); });
  if (kind === 'item') take(' (?:on|at|from) ((?:[a-z0-9-]+\\.)+[a-z]{2,}(?:(?: ?,| or| and) ?(?:[a-z0-9-]+\\.)+[a-z]{2,})*)(?= )', m => { spec.sites = [...new Set(m[1].toLowerCase().split(/[ ,]+(?:or |and )?/).filter(x => x.includes('.')))].slice(0, 5); });
  const words = s.replace(/\s+/g, ' ').trim().replace(/^(?:for |me |an? |the |used |some )+/i, '').replace(/[ ,.]+$/, '');
  if (kind === 'car') {
    const low = ' ' + words.toLowerCase().replace(/-/g, ' ') + ' ';
    const nick = Object.keys(NICK).find(n => low.includes(` ${n} `));
    const make = MAKES.find(x => low.includes(` ${x.toLowerCase().replace(/-/g, ' ')} `)) ?? (nick && NICK[nick]);
    if (!make) throw bad('I need the make of the car, for example Honda or Ford: 2015-2020 honda civic under 15000.');
    const said = low.includes(` ${make.toLowerCase().replace(/-/g, ' ')} `) ? make.toLowerCase().replace(/-/g, ' ') : nick!;
    const at = low.indexOf(` ${said} `);
    spec.make = make;
    const model = (words.slice(0, Math.max(0, at)) + ' ' + words.slice(at + said.length + 1)).replace(/\b(?:cars?|trucks?|suv|used)\b/gi, ' ').replace(/\s+/g, ' ').trim();
    if (model) spec.model = model.slice(0, 40);
    if (!spec.zip && home.zip) { spec.zip = home.zip; spec.mine = true; } spec.radius = Math.min(100, spec.radius ?? home.radius ?? 50);
    if (!spec.zip) throw bad('I need a ZIP code to look around, for example: honda civic near 19103. You can also save yours, with .find home 19103.');
    spec.words = `${make}${spec.model ? ' ' + spec.model : ''}`;
  } else {
    if (!words) throw bad('Say what to look for, for example: standing desk under 300.');
    const town = / near (?!mint|new|perfect)([\p{L}][\p{L} .']{2,40})$/u.exec(words); if (town) throw bad(`I can only look around a ZIP code, not around "${town[1]}". For example: kayak within 60 miles of 19103.`);
    if (!spec.zip && home.zip) { spec.zip = home.zip; spec.mine = true; }
    if (close) { if (!spec.zip) throw bad('I need a ZIP code to look around, for example: kayak near 19103. You can also save yours, with .find home 19103.'); spec.near = true; spec.radius = Math.max(1, Math.min(200, spec.radius ?? home.radius ?? 50)); }
    spec.words = words.slice(0, 120);
  }
  return spec;
}

/** The search in words, to read back to a person. */
export function sayWords(kind: Kind, p: Spec): string {
  if (kind === 'page') return p.words;
  const n = (v: number) => v.toLocaleString('en-US');
  const price = p.min !== undefined && p.max !== undefined ? `$${n(p.min)} to $${n(p.max)}` : p.max !== undefined ? `up to $${n(p.max)}` : p.min !== undefined ? `from $${n(p.min)}` : '';
  const years = p.yearMin === undefined ? '' : p.yearMax === undefined ? `${p.yearMin} or newer ` : p.yearMin === p.yearMax ? `${p.yearMin} ` : `${p.yearMin} to ${p.yearMax} `;
  const place = p.zip && (kind === 'car' || p.near) ? `within ${p.radius} miles of ${p.mine ? 'home' : p.zip}` : '';
  return [(p.cond ? p.cond + ' ' : '') + years + p.words, price, p.maxMiles !== undefined ? `up to ${n(p.maxMiles)} miles` : '', place, p.sites?.length ? `on ${p.sites.join(', ')}` : ''].filter(Boolean).join(', ');
}

/** Pages with this search on the big sites. Nothing is sent until a person opens one, in their own browser. */
export function links(kind: Kind, p: Spec): { name: string; url: string }[] {
  if (kind === 'page') return [{ name: new URL(p.url!).hostname.replace(/^www\./, ''), url: p.url! }];
  const q = encodeURIComponent([p.yearMin !== undefined && p.yearMin === p.yearMax ? p.yearMin : '', p.words].filter(Boolean).join(' '));
  const lo = p.min, hi = p.max;
  return [
    { name: 'eBay', url: `https://www.ebay.com/sch/i.html?_nkw=${q}${lo !== undefined ? `&_udlo=${lo}` : ''}${hi !== undefined ? `&_udhi=${hi}` : ''}` },
    { name: 'Facebook Marketplace', url: `https://www.facebook.com/marketplace/search/?query=${q}${lo !== undefined ? `&minPrice=${lo}` : ''}${hi !== undefined ? `&maxPrice=${hi}` : ''}` },
    { name: 'Google Shopping', url: `https://www.google.com/search?tbm=shop&q=${q}` },
  ];
}

// ---------- what a shop's page says about price

// Cut first: a page may hold megabytes in one name, and these patterns would take minutes over them.
export const letters = (s: unknown, max = 200) => String(s ?? '').slice(0, 1000).replace(/<[^>]*>/g, ' ').replace(/&(?:amp|#38);/g, '&').replace(/&(?:quot|#34);/g, '"').replace(/&(?:apos|#39|#x27);/gi, "'").replace(/&nbsp;/g, ' ')
  .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const money = (v: unknown): number | null => { const n = typeof v === 'number' ? v : Number(String(v ?? '').slice(0, 40).replace(/[,\s$]/g, '')); return Number.isFinite(n) && n > 0 && n < 1e8 ? Math.round(n * 100) / 100 : null; };
export type PageFacts = { title: string; price: number | null; money: string; gone: boolean };

/** The product a page is about, from the data shops put in it for search engines (schema.org), or its price tags in the head. */
export function pageFacts(html: string): PageFacts | null { const f = factsOf(html); return f && { title: f.title, price: f.price, money: f.money, gone: f.gone }; }
/** The same, and what the page says about new or used and about being in stock. A price alone is not "in stock". */
export function factsOf(html: string): (PageFacts & { cond?: 'new' | 'used'; stock?: boolean }) | null {
  const products: any[] = [];
  let looked = 0;
  const walk = (v: any, deep = 0) => {
    if (!v || typeof v !== 'object' || deep > 6 || ++looked > 3000) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, 200)) walk(x, deep + 1); return; }
    const t = ([] as unknown[]).concat(v['@type'] ?? []).map(String);
    if (t.some(x => /^(?:https?:\/\/schema\.org\/)?(Product|ProductGroup|Vehicle|Car|IndividualProduct)$/.test(x)) && v.name) { products.push(v); return; }
    for (const k of ['@graph', 'mainEntity', 'item']) walk(v[k], deep + 1);
  };
  // Walked through from front to back once: one pattern over the whole page could take minutes on a page made for that.
  const open = /<script\b/gi, close = /<\/script/gi;
  for (let m: RegExpExecArray | null; (m = open.exec(html));) {
    const head = html.slice(m.index, m.index + 1000), end = head.indexOf('>');
    close.lastIndex = m.index; const c = close.exec(html); if (!c) break;
    open.lastIndex = c.index + 8;
    if (end > 0 && /type\s*=\s*["']?application\/ld\+json/i.test(head.slice(0, end))) { try { walk(JSON.parse(html.slice(m.index + end + 1, c.index).trim())); } catch { /* damaged data says nothing */ } }
  }
  const names = new Set(products.map(p => letters(p.name).toLowerCase()));
  // A page with several different products is a list: no single price belongs to it.
  if (names.size > 1) return null;
  for (const p of products) {
    const offers = ([] as any[]).concat(p.offers ?? p.hasVariant?.[0]?.offers ?? []).flatMap(o => (Array.isArray(o?.offers) && o.price === undefined && o.lowPrice === undefined ? o.offers : [o])).filter(Boolean);
    const priced = offers.map(o => ({ cond: /Used|Refurbished|Damaged/i.test(String(o.itemCondition ?? p.itemCondition ?? '')) ? 'used' as const : /New/i.test(String(o.itemCondition ?? p.itemCondition ?? '')) ? 'new' as const : undefined, stock: /InStock|LimitedAvailability|OnlineOnly/i.test(String(o.availability ?? '')), price: money(o.price ?? o.lowPrice ?? ([] as any[]).concat(o.priceSpecification ?? [])[0]?.price), money: letters(o.priceCurrency ?? ([] as any[]).concat(o.priceSpecification ?? [])[0]?.priceCurrency, 3).toUpperCase(), gone: /OutOfStock|SoldOut|Discontinued/i.test(String(o.availability ?? '')) })).filter(o => o.price !== null);
    if (!priced.length) continue;
    const best = priced.filter(o => !o.gone).sort((a, b) => a.price! - b.price!)[0] ?? priced[0];
    return { title: letters(p.name), price: best.price, money: best.money || 'USD', gone: priced.every(o => o.gone), cond: best.cond, stock: best.stock };
  }
  const meta = (name: string) => { for (const t of html.slice(0, 500_000).matchAll(/<meta\b[^>]{0,2000}>/gi)) if (new RegExp(`(?:property|name|itemprop)\\s*=\\s*["']${name}["']`, 'i').test(t[0])) return letters(/content\s*=\s*["']([^"']*)["']/i.exec(t[0])?.[1]); return ''; };
  const price = money(meta('product:price:amount') || meta('og:price:amount'));
  // Many shops leave the price out when a thing is sold out.
  const only = products.length === 1 ? ([] as any[]).concat(products[0].offers ?? []).filter(Boolean) : [];
  if (price === null && only.length && only.every(o => /OutOfStock|SoldOut|Discontinued/i.test(String(o?.availability ?? '')))) return { title: letters(products[0].name), price: null, money: 'USD', gone: true };
  return price === null ? null : { title: meta('og:title'), price, money: (meta('product:price:currency') || meta('og:price:currency') || 'USD').slice(0, 3).toUpperCase(), gone: /oos|out ?of ?stock/i.test(meta('product:availability') || meta('og:availability')), stock: /^in ?stock$/i.test((meta('product:availability') || meta('og:availability')).trim()) };
}

/** Is this title about what was asked? Most of the words must be in it, and every number among them ("iphone 15" is not an iPhone 13). */
export function fits(title: string, words: string): boolean {
  const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const t = plain(title), tight = t.replace(/ /g, '');
  const w = [...new Set(plain(words).split(' '))].filter(x => x && !['a', 'an', 'the', 'for', 'with', 'and', 'or', 'of', 'in', 'to', 'new', 'used', 'cheap', 'good', 'best'].includes(x));
  if (!w.length) return true;
  const has = (x: string) => /\d/.test(x) ? new RegExp(`(^|[^0-9])${x}([^0-9]|$)`).test(t) || (x.length > 2 && tight.includes(x)) : t.includes(x.length > 3 ? x.replace(/(?:es|s)$/, '') : x);
  return w.every(x => !/\d/.test(x) || has(x)) && w.filter(has).length >= Math.ceil(w.length * 0.6);
}
/** Is this the model that was asked for? By whole words, so that a Mazda 3 is not a CX-30, and "f150" is an "F-150". */
export function sameModel(said: string, make: string, model: string): boolean {
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), mk = words(make).join(''), want = words(model).join('');
  let s = words(said).join(' ').replace(/^(?:19|20)\d\d /, '');
  const first = words(make).join(' '); s = (s.startsWith(first) ? s.slice(first.length) : s.startsWith(mk) ? s.slice(mk.length) : s).trim();
  const w = s.split(' ');
  // A name of one or two signs ("3", "Q5") counts only right after the make.
  for (let i = 0; i < (want.length > 2 ? w.length : 1); i++) for (let run = '', j = i; j < w.length && run.length < want.length; j++) { run += w[j]; if (run === want) return true; }
  return false;
}
const over = (v: number, most: number) => v > most && v <= most * 1.1;
/** '' when a car is what was asked, words when it misses in one thing and by a little, null when it is something else. miles undefined: not known yet. */
export function offBy(p: Spec, c: { price: number; year: number; miles?: number | null; dist?: number }): string | null {
  const off: string[] = [], n = (v: number) => v.toLocaleString('en-US');
  if (p.min !== undefined && c.price < p.min) return null;
  if (p.max !== undefined && c.price > p.max) { if (!over(c.price, p.max)) return null; off.push(`$${n(Math.round(c.price - p.max))} over your price`); }
  if (p.yearMin !== undefined && !(c.year >= p.yearMin)) { if (c.year !== p.yearMin - 1) return null; off.push('one year older than you asked for'); }
  if (p.yearMax !== undefined && !(c.year <= p.yearMax)) { if (c.year !== p.yearMax + 1) return null; off.push('one year newer than you asked for'); }
  if (p.maxMiles !== undefined && c.miles !== undefined && !(c.miles !== null && c.miles <= p.maxMiles)) { if (c.miles === null || !over(c.miles, p.maxMiles)) return null; off.push(`${n(c.miles - p.maxMiles)} miles more than you asked for`); }
  const r = p.radius ?? 50; if (c.dist !== undefined && c.dist > r + 1) { if (c.dist > r + 26) return null; off.push(`${n(Math.max(1, Math.round(c.dist - r)))} miles farther away than you asked for`); }
  return off.length > 1 ? null : off[0] ?? '';
}
const inRange = (f: { price: number | null }, p: Spec) => f.price !== null && (p.max === undefined || f.price <= p.max) && (p.min === undefined || f.price >= p.min);

// ---------- asking the services

type Deps = { store: Store; root: string; allowUrl: (url: string) => Promise<unknown>; page: (url: string, signal: AbortSignal) => Promise<{ url: string; html: string }>; fetch?: typeof fetch; now?: () => number;
  /** The credits of a service are running out. Told once, until there are plenty again. */
  low?: (text: string) => void };
/** trouble: what went wrong with one of several sources. got: how much each source sent, before anything was sorted out. */
export type Looked = { finds: Find[]; near: Find[]; note: string; title?: string; trouble?: string[]; got?: Partial<Record<ServiceKind, number>> };
type One = { finds: Find[]; near: Find[]; note: string; got: number };
const PAGES = 8;

export class Search {
  private d: Deps; private token: { for: string; is: string; until: number } | null = null; private getting: Promise<string> | null = null; private seen = new Map<string, { at: number; is: CarDetails }>();
  constructor(d: Deps) {
    this.d = d;
    d.store.db.exec('CREATE TABLE IF NOT EXISTS home_calls (service TEXT NOT NULL, month TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (service, month)); CREATE TABLE IF NOT EXISTS home_left (service TEXT PRIMARY KEY, n INTEGER NOT NULL, low INTEGER NOT NULL, at INTEGER NOT NULL, told INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS home_listing (id TEXT PRIMARY KEY, at INTEGER NOT NULL, is_what TEXT NOT NULL);');
  }
  // The keys lie in a file of their own that only this user can read. They are never sent to a screen again.
  private file() { return path.join(this.d.root, 'home-keys.json'); }
  private keys(): Partial<Record<ServiceKind, string>> { try { const k = JSON.parse(fs.readFileSync(this.file(), 'utf8')); return k && typeof k === 'object' ? k : {}; } catch { return {}; } }
  setKey(kind: ServiceKind, key: unknown, secret?: unknown) {
    const all = this.keys(), looks = (k: unknown): k is string => typeof k === 'string' && /^[\x21-\x39\x3b-\x7e]{8,300}$/.test(k.trim());
    if (kind === 'ebay') this.token = null;
    if (kind === 'reader' || kind === 'market') this.d.store.run('DELETE FROM home_left WHERE service = ?', kind);
    if (key === null) delete all[kind];
    else if (kind === 'ebay') { if (!looks(key) || !looks(secret)) throw bad('eBay gives you two keys: an App ID and a Cert ID. Copy both once more, without spaces.'); all.ebay = `${key.trim()}:${secret.trim()}`; }
    else { if (typeof key !== 'string' || !/^[\x21-\x7e]{8,300}$/.test(key.trim())) throw bad('That does not look like a key. Copy it once more, without spaces.'); all[kind] = key.trim(); }
    writeFileAtomic(this.file(), JSON.stringify(all));
    this.d.store.logChange('owner', key === null ? `The key for ${SERVICES[kind].name} was removed` : `A key for ${SERVICES[kind].name} was saved`, null, null);
  }
  private now() { return (this.d.now ?? Date.now)(); }
  /** The month, or the day for a service that counts by the day. */
  private month(kind: ServiceKind) { const n = new Date(this.now()); return `${n.getFullYear()}-${n.getMonth() + 1}${SERVICES[kind].daily ? '-' + n.getDate() : ''}`; }
  used(kind: ServiceKind): number { return this.d.store.get<{ n: number }>('SELECT n FROM home_calls WHERE service = ? AND month = ?', kind, this.month(kind))?.n ?? 0; }
  cap(kind: ServiceKind): number { const n = this.d.store.getSetting<Record<string, number>>('home.caps', {})[kind]; return Number.isInteger(n) ? n : SERVICES[kind].daily ?? SERVICES[kind].monthly; }
  setCap(kind: ServiceKind, n: unknown) {
    if (!Number.isInteger(n) || (n as number) < 0 || (n as number) > 100_000) throw bad('Give a whole number from 0 to 100,000.');
    this.d.store.setSetting('home.caps', { ...this.d.store.getSetting('home.caps', {}), [kind]: n });
  }
  /** Is there a key for this service? */
  private has(kind: ServiceKind): boolean { return !!this.keys()[kind]; }
  /** Things can be looked up with either of the two services that search the web. */
  ready(kind: Kind | ServiceKind): boolean { return kind === 'page' || this.has(kind) || (kind === 'item' && this.has('reader')); }
  /** Is there any source for things, or for cars? */
  can(kind: Kind): boolean { return this.ready(kind) || this.has('ebay') || this.has('market'); }
  view() { return (Object.keys(SERVICES) as ServiceKind[]).map(k => ({ id: k, name: SERVICES[k].name, signUp: SERVICES[k].signUp, what: SERVICES[k].what, ready: this.has(k), used: this.used(k), cap: this.cap(k), per: SERVICES[k].daily ? 'day' : 'month', two: SERVICES[k].two ?? null, credits: !!SERVICES[k].credits, left: this.left(k)?.n ?? null, low: !!this.left(k)?.isLow })); }

  /** The credits a service said are left, the last time it said so. */
  left(kind: ServiceKind): { n: number; at: number; isLow: boolean } | null { const r = this.has(kind) ? this.d.store.get<{ n: number; low: number; at: number }>('SELECT n, low, at FROM home_left WHERE service = ?', kind) : null; return r ? { n: r.n, at: r.at, isLow: r.n < r.low } : null; }
  private setLeft(kind: ServiceKind, n: unknown, low: number) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return;
    const was = this.d.store.get<{ told: number }>('SELECT told FROM home_left WHERE service = ?', kind)?.told ?? 0, left = Math.max(0, Math.floor(n)), step = left < 1 ? 2 : left < low ? 1 : 0;
    this.d.store.run('INSERT INTO home_left (service, n, low, at, told) VALUES (?,?,?,?,?) ON CONFLICT(service) DO UPDATE SET n = excluded.n, low = excluded.low, at = excluded.at, told = excluded.told', kind, left, low, this.now(), step);
    if (step > was) this.d.low?.(this.sayLeft(kind));
  }
  private sayLeft(kind: ServiceKind) { const l = this.left(kind)!; return l.n < 1 ? `Your credits at ${SERVICES[kind].name} are used up. What needs them does not work until you add more there.` : `Only ${l.n.toLocaleString('en-US')} ${l.n === 1 ? 'credit is' : 'credits are'} left at ${SERVICES[kind].name}. Add more there, or what needs them stops.`; }
  /** What the owner should know about credits, for the check at night. */
  lowOnes(): string[] { return (Object.keys(SERVICES) as ServiceKind[]).filter(k => this.left(k)?.isLow).map(k => this.sayLeft(k)); }
  /** Firecrawl says what is left only when it is asked, which costs nothing. Looked at now and then, after it was used. */
  private async balance() {
    const l = this.left('reader'); if (l && this.now() - l.at < (l.isLow ? 3_600_000 : 6 * 3_600_000)) return;
    try {
      const r = await (this.d.fetch ?? fetch)(SERVICES.reader.host + '/v2/team/credit-usage', { redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json', 'User-Agent': 'atlas-ai-command', Authorization: `Bearer ${this.keys().reader}` } });
      if (!r.ok) return; const j: any = JSON.parse((await r.text()).slice(0, 100_000)), plan = Number(j?.data?.planCredits) || 0; this.setLeft('reader', j?.data?.remainingCredits, Math.max(50, Math.min(1000, Math.round(plan / 10))));
    } catch { /* it says so another time */ }
  }

  /** The last time a service did not do what was asked, and whether it has worked since. In memory only, never with a key in it. */
  readonly last = new Map<ServiceKind, { at: number; text: string; since: boolean }>();
  private async ask(kind: ServiceKind, pathAndQuery: string, params: Record<string, string>, signal: AbortSignal, zip = '', send?: object): Promise<any> {
    try { const j = await this.asking(kind, pathAndQuery, params, signal, zip, send).catch(e => { if (kind !== 'market' || !(e as any)?.again || signal.aborted) throw e; return this.asking(kind, pathAndQuery, params, signal, zip, send); }), was = this.last.get(kind); if (was) was.since = true; return j; }
    catch (e) { if (!signal.aborted && this.has(kind)) this.last.set(kind, { at: (this.d.now ?? Date.now)(), text: String((e as Error).message).slice(0, 300), since: false }); throw e; }
  }
  private async asking(kind: ServiceKind, pathAndQuery: string, params: Record<string, string>, signal: AbortSignal, zip: string, send?: object): Promise<any> {
    const sv = SERVICES[kind], key = this.keys()[kind];
    if (!key) throw new HomeError(409, `Searching for ${kind === 'car' ? 'cars' : 'things'} needs a key for ${sv.name} first. The owner can add it on the Home screen, under Searches.`);
    const u = new URL(sv.host + pathAndQuery);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    await this.d.allowUrl(sv.host);
    const token = kind === 'ebay' ? await this.signIn(key, signal) : '';
    // Looked at and counted in one go, with nothing waited for in between, so searches at the same moment cannot pass the limit together.
    if (this.used(kind) >= this.cap(kind)) throw new HomeError(429, `${sv.daily ? `Today's ${this.cap(kind)} requests to ${sv.name} are used up, so Atlas stopped.` : `This month's ${this.cap(kind)} searches with ${sv.name} are used up, so Atlas stopped, to keep you from extra costs.`} The owner can change this number on the Home screen.`);
    if (kind === 'car') u.searchParams.set('api_key', key);
    this.d.store.run('INSERT INTO home_calls (service, month, n) VALUES (?,?,1) ON CONFLICT(service, month) DO UPDATE SET n = n + 1', kind, this.month(kind));
    if (sv.daily) this.d.store.run('DELETE FROM home_calls WHERE service = ? AND month <> ?', kind, this.month(kind));
    let r: Response, body: string;
    try {
      r = await (this.d.fetch ?? fetch)(u.href, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(kind === 'market' ? 60_000 : 30_000)]), ...(send ? { method: 'POST', body: JSON.stringify(send) } : {}), headers: { Accept: 'application/json', 'User-Agent': 'atlas-ai-command', ...(send ? { 'Content-Type': 'application/json' } : {}), ...(kind === 'market' ? { 'x-api-key': key } : {}), ...(kind === 'reader' ? { Authorization: `Bearer ${key}` } : {}), ...(kind === 'item' ? { 'X-Subscription-Token': key } : {}), ...(kind === 'ebay' ? { Authorization: `Bearer ${token}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US', ...(zip ? { 'X-EBAY-C-ENDUSERCTX': `contextualLocation=${encodeURIComponent(`country=US,zip=${zip}`)}` } : {}) } : {}) } });
      body = await r.text();
    } catch { if (signal.aborted) throw new HomeError(409, 'Stopped.'); throw new HomeError(502, `${sv.name} could not be reached. Try again in a while.`); }     // never the error itself: the address in it can hold the key
    if (kind === 'ebay' && r.status === 401) this.token = null;
    // An answer that went wrong costs nothing there, so it does not count here.
    if (kind === 'market' && !r.ok) this.d.store.run('UPDATE home_calls SET n = MAX(0, n - 1) WHERE service = ? AND month = ?', kind, this.month(kind));
    if (r.status === 402) { if (sv.credits) this.setLeft(kind, 0, kind === 'market' ? LOW : 50); throw new HomeError(429, `Your credits at ${sv.name} are used up, or the key has reached its own limit there.`); }
    if (r.status === 401 || (r.status === 403 && kind !== 'market') || (kind === 'item' && r.status === 422 && /TOKEN/.test(body))) throw new HomeError(409, `${sv.name} did not accept the key. The owner can enter it again on the Home screen, under Searches.`);
    if (r.status === 429) throw new HomeError(429, `${sv.name} says it was asked too often, or your plan is used up. Try again later.`);
    if (!r.ok) throw Object.assign(new HomeError(502, `${sv.name} had a problem (code ${r.status}). Try again in a while.`), { again: r.status >= 500, code: r.status });
    if (body.length > 5_000_000) throw new HomeError(502, `${sv.name} sent too much at once.`);
    try { const j = JSON.parse(body); if (sv.credits) this.spent(kind, j, pathAndQuery); return j; } catch { throw new HomeError(502, `${sv.name} did not answer in the expected way.`); }
  }

  /** Some answers cost more than one credit, and say so. */
  private spent(kind: ServiceKind, j: any, what: string) {
    const more = Math.min(100, Number(j?.credits_charged ?? j?.creditsUsed) || (what === '/v2/search' ? 2 : 1)) - 1;
    if (more > 0) this.d.store.run('UPDATE home_calls SET n = n + ? WHERE service = ? AND month = ?', Math.ceil(more), kind, this.month(kind));
    if (kind === 'market') this.setLeft(kind, j?.credits_remaining, LOW); else void this.balance();
  }
  /** The results of a web search, from the first service that has a key and answers. */
  private async found(q: string, count: number, lately: boolean, signal: AbortSignal, sites?: string[]): Promise<any[]> {
    const brave = async () => this.hits(await this.ask('item', '/res/v1/web/search', { q: q + (sites?.length ? ` (${sites.map(s => `site:${s}`).join(' OR ')})` : ''), count: String(count), country: 'US', text_decorations: 'false', safesearch: 'strict', ...(lately ? { freshness: 'pw' } : {}) }, signal));
    if (!this.has('reader') || (this.has('item') && this.used('reader') >= this.cap('reader'))) return brave();
    if (this.has('item')) { try { return await brave(); } catch (e) { if (signal.aborted) throw e; } }
    const j = await this.ask('reader', '/v2/search', {}, signal, '', { query: q.slice(0, 480), limit: 10, sources: [{ type: 'web' }], country: 'US', safe: true, highlights: false, ignoreInvalidURLs: true, ...(lately ? { tbs: 'qdr:w' } : {}), ...(sites?.length ? { includeDomains: sites } : {}) });
    if (!Array.isArray(j?.data?.web)) { if (j?.success === true) return []; throw new HomeError(502, 'Firecrawl answered in a way Atlas does not know, so I cannot say what is there.'); }
    return j.data.web.slice(0, 50);
  }

  /** What a shop's page says. The page reader is asked only when Atlas cannot read the page itself: help says whether it may be, and for one page alone also when no price is found. */
  private async facts<T extends { title: string; price: number | null; gone?: boolean }>(url: string, read: (html: string) => T | null, signal: AbortSignal, help: () => boolean, alone = false): Promise<T | null> {
    let f: T | null = null, wrong: any = null;
    try { f = read((await this.d.page(url, signal)).html); } catch (e) { wrong = e; }
    if (signal.aborted) throw new HomeError(409, 'Stopped.');
    if (wrong ? wrong.shy !== true : !alone || (f?.title && (f.price !== null || f.gone))) { if (wrong) throw wrong; return f; }
    const u = new URL(url); u.hash = '';
    if (this.has('reader') && this.used('reader') < this.cap('reader') && u.protocol === 'https:' && !u.username && !u.password && !NOT_READ.test(u.hostname) && help()) {
      try { const again = read(await this.byReader(u.href, signal)); if (again) return again; } catch { if (signal.aborted) throw new HomeError(409, 'Stopped.'); /* what went wrong stands in .status. The first answer counts */ }
    }
    if (wrong) throw wrong; return f;
  }
  /** Plain reading only: Atlas does not ask Firecrawl to look like somebody else, so a shop that keeps programs out stays closed. */
  private async byReader(url: string, signal: AbortSignal): Promise<string> {
    const j = await this.ask('reader', '/v2/scrape', {}, signal, '', { url, formats: ['rawHtml'], onlyMainContent: false, proxy: 'basic', timeout: 25_000, maxAge: 3_600_000, storeInCache: false }), code = j?.data?.metadata?.statusCode;
    if (typeof j?.data?.rawHtml !== 'string' || (typeof code === 'number' && (code < 200 || code > 299))) throw new HomeError(502, 'Firecrawl could not read that page either.');
    return j.data.rawHtml.slice(0, 3_000_000);
  }
  /** One product's page that somebody chose. */
  product(url: string, signal: AbortSignal): Promise<PageFacts | null> { return this.facts(url, pageFacts, signal, () => true, true); }

  /** The App ID and Cert ID are changed for a pass that is good for two hours. It is kept in memory only. */
  private signIn(key: string, signal: AbortSignal): Promise<string> {
    if (this.token?.for === key && this.token.until > this.now()) return Promise.resolve(this.token.is);
    // Whoever stops waiting does not stop it for the others.
    this.getting ??= (async () => {
      let r: Response, j: any;
      try {
        r = await (this.d.fetch ?? fetch)(SERVICES.ebay.host + '/identity/v1/oauth2/token', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { Authorization: 'Basic ' + Buffer.from(key).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': 'atlas-ai-command' }, body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'https://api.ebay.com/oauth/api_scope' }).toString() });
        j = JSON.parse((await r.text()).slice(0, 100_000));
      } catch { throw new HomeError(502, 'eBay could not be reached. Try again in a while.'); }
      if (r.status === 400 || r.status === 401 || r.status === 403) throw new HomeError(409, 'eBay did not accept the App ID and Cert ID. They have to be the ones for production, and switched on at eBay. The owner can enter them again on the Home screen, under Searches.');
      if (!r.ok || typeof j?.access_token !== 'string' || !/^[\x21-\x7e]{10,10000}$/.test(j.access_token)) throw new HomeError(502, `eBay had a problem (code ${r.status}). Try again in a while.`);
      this.token = { for: key, is: j.access_token, until: this.now() + Math.max(60, (Number(j.expires_in) || 7200) - 300) * 1000 };
      return this.token.is;
    })().finally(() => { this.getting = null; });
    const got = this.getting; if (signal.aborted) { got.catch(() => {}); return Promise.reject(new HomeError(409, 'Stopped.')); }
    return got;
  }

  /** loose: anything in that direction will do, as for a game. own: without eBay and Facebook, whose listings never reach a model. auto: it runs by itself. */
  look(kind: Kind, p: Spec, signal: AbortSignal, loose = false, own = loose, auto = false): Promise<Looked> { return kind === 'page' ? this.shopPage(p, signal) : this.everywhere(kind, p, signal, loose, own, auto); }
  /** Asks every source that is ready, at the same time. One that fails is named, and the others still count. */
  private async everywhere(kind: 'item' | 'car', p: Spec, signal: AbortSignal, loose: boolean, own: boolean, auto: boolean): Promise<Looked> {
    const asks: [ServiceKind, () => Promise<One>][] = [], onEbay = (s: string) => /(?:^|\.)ebay\.com$/.test(s), onFace = (s: string) => /(?:^|\.)facebook\.com$/.test(s), ebay = !own && this.has('ebay'), notes: string[] = [];
    let face = !own && this.has('market') && (!p.sites?.length || p.sites.some(onFace));
    if (face && !p.zip) { face = false; notes.push('For Facebook Marketplace I need your ZIP code. Save it with .find home 19103, or on the Home screen.'); }
    else if (face && auto && (this.used('market') >= this.cap('market') * AUTO || (this.left('market')?.n ?? LAST) < LAST)) { face = false; notes.push('Facebook was left out this time, to keep some of your credits for searches you type yourself.'); }
    if (kind === 'car') { if (this.has('car') || (!ebay && !face)) asks.push(['car', () => this.cars(p, signal)]); if (ebay) asks.push(['ebay', () => this.ebayCars(p, signal)]); if (face) asks.push(['market', () => this.faceCars(p, signal)]); }
    else {
      const shops = p.sites?.filter(s => (!ebay || !onEbay(s)) && !onFace(s)), local = !!p.near && (ebay || face);
      if (p.near && !local) notes.push('Shops do not say what is near you. That needs a key for eBay or ScrapeCreators, which the owner adds on the Home screen under Searches.');
      if (!local && (shops === undefined || shops.length) && (this.ready('item') || (!ebay && !face))) asks.push(['item', () => this.items({ ...p, ...(shops ? { sites: shops } : {}) }, signal, loose, this.has('ebay'))]);
      if (ebay && (!p.sites?.length || p.sites.some(onEbay))) asks.push(['ebay', () => this.ebayItems(p, signal)]);
      if (face) asks.push(['market', () => this.faceItems(p, signal)]);
      if (!asks.length) throw new HomeError(409, `Looking in ${p.sites!.join(', ')} needs a key for ${p.sites!.every(onFace) ? SERVICES.market.name : WEB}, which the owner adds on the Home screen under Searches.`);
    }
    const done = await Promise.allSettled(asks.map(a => a[1]())), out: Looked = { finds: [], near: [], note: '', got: {} }, wrong: any[] = [];
    if (signal.aborted) throw new HomeError(409, 'Stopped.');
    done.forEach((r, i) => { if (r.status === 'rejected') { wrong.push(r.reason); return; } out.finds.push(...r.value.finds); out.near.push(...r.value.near); out.got![asks[i][0]] = r.value.got; if (r.value.note) notes.push(r.value.note); });
    if (wrong.length === asks.length) { const first = wrong[0]; if (wrong.length > 1 && wrong.every(e => e?.status) && first.message !== wrong[1].message) throw new HomeError(first.status, wrong.map(e => e.message).join(' ')); throw first; }
    if (wrong.length) out.trouble = wrong.map((e, i) => (e?.status ? String(e.message) : `${SERVICES[asks[done.findIndex(d => d.status === 'rejected' && d.reason === wrong[i])][0]].name} had a problem.`));
    const by = (a: Find, b: Find) => a.price! - b.price!; out.finds.sort(by); out.near.sort(by); out.note = notes.join(' ');
    return out;
  }
  private async ebayItems(p: Spec, signal: AbortSignal): Promise<One> {
    const out: One = { finds: [], near: [], note: '', got: 0 }, zip = p.zip ?? '';
    // What is sent to you, and what stands around you, are two questions there.
    const got = await Promise.all((p.near ? [true] : zip ? [false, true] : [false]).map(async local => itemsOf(await this.ask('ebay', FIND, itemAsk(p, local), signal, zip), p, local)));
    for (const g of got) { out.got += g.got; for (const k of ['finds', 'near'] as const) for (const f of g[k]) { const had = out[k].find(x => x.key === f.key); if (!had) out[k].push(f); else if (f.way === 'near' && had.way === 'ships' && f.dist !== undefined) { had.note += `, or to pick up ${f.dist} ${f.dist === 1 ? 'mile' : 'miles'} away`; had.dist = f.dist; } } }
    return out;
  }
  // ---------- Facebook, through ScrapeCreators
  private spots = new Map<string, Spot | null>();
  /** A place is asked for once, and kept in memory only. */
  private async spot(place: string, signal: AbortSignal): Promise<Spot | null> {
    const k = place.toLowerCase(); if (this.spots.has(k)) return this.spots.get(k)!;
    const is = spotOf(await this.ask('market', PLACE, { query: place }, signal), place); if (this.spots.size > 200) this.spots.clear(); this.spots.set(k, is); return is;
  }
  private async here(p: Spec, signal: AbortSignal): Promise<Spot> { const at = await this.spot(p.zip!, signal); if (!at) throw new HomeError(404, 'Facebook does not know that ZIP code.'); return at; }
  private async faceItems(p: Spec, signal: AbortSignal): Promise<One> {
    const at = await this.here(p, signal), out: One = { finds: [], near: [], note: '', got: 0 };
    // Around you, and what sellers send from anywhere, are two questions there, and two credits.
    for (const ship of p.near ? [false] : [false, true]) { const g = marketItems(await this.ask('market', MARKET, marketAsk(p, at, false, ship), signal), p, ship); out.got += g.got; for (const k of ['finds', 'near'] as const) for (const f of g[k]) if (!out[k].some(x => x.key === f.key)) out[k].push(f); }
    return out;
  }
  private async faceCars(p: Spec, signal: AbortSignal): Promise<One> {
    const st = this.d.store, at = await this.here(p, signal); let opened = 0, unread = 0; st.run('DELETE FROM home_listing WHERE at < ?', this.now() - 30 * 86_400_000);
    // The page of a car is opened once. Its miles do not change much, and each time costs a credit.
    const detail = async (id: string) => {
      const had = st.get<{ is_what: string }>('SELECT is_what FROM home_listing WHERE id = ?', id); if (had) { const d = JSON.parse(had.is_what); return { ...d, year: d.year ?? NaN }; }
      if (opened >= CARS_READ) return null; opened++;
      try { const is = marketCar(await this.ask('market', ONE, { id }, signal)); st.run('INSERT OR REPLACE INTO home_listing (id, at, is_what) VALUES (?,?,?)', id, this.now(), JSON.stringify(is)); return is; } catch (e) { if (signal.aborted) throw e; if ((e as any)?.status === 429) opened = CARS_READ; unread++; return null; }
    };
    const r = await marketCars(await this.ask('market', MARKET, marketAsk(p, at, true, false), signal), p, detail), wait = r.later - unread;
    return { finds: r.finds, near: r.near, got: r.got, note: [r.dropped ? `Left out on Facebook: ${r.dropped} with a salvage, rebuilt or similar title.` : '', wait > 0 ? `${wait} more ${wait === 1 ? 'car' : 'cars'} on Facebook I have not opened yet. I read ${CARS_READ} each time, to save credits.` : '', unread ? `Facebook did not show ${unread} of its cars.` : ''].filter(Boolean).join(' ') };
  }
  /** What a town has on, as Facebook lists it. */
  async townEvents(a: Ask, signal: AbortSignal): Promise<Happening[]> {
    const at = await this.spot(a.place, signal), out: Happening[] = [], day = new Date(this.now()), today = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`; let worked = false;
    if (at?.page) {
      let cursor = '';
      try { for (let n = 0; n < 2; n++) { const j = await this.ask('market', TOWN, { url: townPage(at.name || a.place, at.page), ...(a.from === today && a.to === today ? { time: 'today' } : {}), ...(cursor ? { cursor } : {}) }, signal); worked = true; out.push(...eventsOf(j, a, true)); if (typeof j.cursor !== 'string' || !j.cursor || j.cursor.length > 4000 || !j.events.length) break; cursor = j.cursor; } }
      catch (e) { if (signal.aborted || (e as any)?.status === 429) throw e; }
    }
    if (!worked || a.what) out.push(...eventsOf(await this.ask('market', SEARCH, { query: `${a.what || 'events'} ${a.place}` }, signal), a, false));
    return out;
  }
  private async ebayCars(p: Spec, signal: AbortSignal): Promise<One> {
    const detail = async (id: string) => {
      const had = this.seen.get(id); if (had && this.now() - had.at < FRESH) return had.is;
      const is = detailsOf(await this.ask('ebay', ITEM + encodeURIComponent(id), {}, signal)); if (this.seen.size > 500) this.seen.clear(); this.seen.set(id, { at: this.now(), is }); return is;
    };
    const r = await carsOf(await this.ask('ebay', FIND, carAsk(p), signal, p.zip), p, detail);
    return { finds: r.finds, near: r.near, got: r.got, note: [r.dropped ? `Left out on eBay: ${r.dropped} with a salvage, rebuilt or similar title.` : '', r.unread ? `eBay did not open ${r.unread} of its cars.` : ''].filter(Boolean).join(' ') };
  }
  /** An answer without results has no "web" in it, but says that it is a search. Anything else is not an answer Atlas knows. */
  private hits(j: any): any[] { if (Array.isArray(j?.web?.results)) return j.web.results; if (j?.type === 'search' && !j.web) return []; throw new HomeError(502, `${SERVICES.item.name} answered in a way Atlas does not know, so I cannot say what is there.`); }
  /** Any page of the web about something, best first. */
  async web(q: string, signal: AbortSignal, lately = false): Promise<{ url: string; title: string; about: string }[]> {
    const list = await this.found(q.slice(0, 380), 10, lately, signal), out: { url: string; title: string; about: string }[] = [];
    for (const r of list) { let u: URL; try { u = new URL(r.url); } catch { continue; } if (u.protocol === 'https:' && !u.username && !u.password && !/\.pdf$/i.test(u.pathname) && !out.some(x => x.url === u.href)) out.push({ url: u.href, title: letters(r.title) || u.hostname, about: letters(r.description, 300) }); }
    return out;
  }
  /** One page: what it sells and for how much. No finds means it is sold out right now. */
  private async shopPage(p: Spec, signal: AbortSignal): Promise<Looked> {
    await this.d.allowUrl(p.url!);
    let f: PageFacts | null; try { f = await this.product(p.url!, signal); } catch (e) { if (signal.aborted) throw new HomeError(409, 'Stopped.'); throw (e as any)?.status ? e : new HomeError(502, 'That page could not be read. Some shops only let people in.'); }
    if (!f?.title || (f.price === null && !f.gone) || f.money !== 'USD') throw new HomeError(422, 'I could not find one price in dollars on that page. Use the page of a single product.');
    const host = new URL(p.url!).hostname.replace(/^www\./, '');
    return { finds: f.gone ? [] : [{ key: 'page', title: f.title, url: p.url!, where: host, price: f.price, money: f.money, note: '' }], near: [], note: f.gone ? 'It is sold out right now.' : '', title: f.title };
  }

  private async items(p: Spec, signal: AbortSignal, loose: boolean, noEbay = false): Promise<One> {
    const list = await this.found(`${p.cond === 'used' ? 'used ' : ''}${p.words} buy${p.max !== undefined ? ` under $${p.max}` : ''}`, 20, false, signal, p.sites);
    const seen = new Set<string>(), pages: { url: string; host: string }[] = [];
    for (const r of list) {
      let u: URL; try { u = new URL(r.url); } catch { continue; }
      if (u.protocol !== 'https:' || u.username || u.password || seen.has(u.hostname + u.pathname)) continue;
      if (noEbay && /(?:^|\.)ebay\.com$/.test(u.hostname)) continue;          // asked at the source itself
      if (p.sites?.length && !p.sites.some(s => u.hostname === s || u.hostname.endsWith('.' + s))) continue;
      seen.add(u.hostname + u.pathname); pages.push({ url: u.href, host: u.hostname.replace(/^www\./, '') });
    }
    const finds: Find[] = [], near: Find[] = []; let unread = 0, got = 0, helped = 0;
    const read = async (pg: { url: string; host: string }) => {
      let f: ReturnType<typeof factsOf> = null;
      try { f = await this.facts(pg.url, factsOf, signal, () => helped++ < HELPED); } catch { /* a page that cannot be read says nothing */ }
      if (signal.aborted) return;
      if (!f || !f.title || f.price === null) { unread++; return; }
      got++; const cond = f.cond ?? (/\b(?:used|refurbished|renewed|pre-?owned|open[- ]box)\b/i.test(f.title) ? 'used' as const : undefined);
      if (p.cond === 'used' ? cond !== 'used' : p.cond === 'new' && cond === 'used') return;
      if (f.gone || (!loose && !fits(f.title, p.words))) return;
      const one: Find = { key: pg.host + new URL(pg.url).pathname, title: f.title, url: pg.url, where: pg.host, price: f.price, money: f.money, way: 'ships', ...(cond ? { cond } : {}), ...(f.stock ? { stock: true as const } : {}), note: [cond ?? '', f.stock ? 'in stock' : ''].filter(Boolean).join(', ') };
      if (f.money === 'USD' && inRange(f, p)) finds.push(one); else if (f.money === 'USD' && p.max !== undefined && f.price > p.max && f.price <= p.max * 1.15) near.push(one);
    };
    const queue = pages.slice(0, PAGES);
    await Promise.all(Array.from({ length: 4 }, async () => { for (let g; (g = queue.shift()) && !signal.aborted;) await read(g); }));
    if (signal.aborted) throw new HomeError(409, 'Stopped.');
    const by = (a: Find, b: Find) => a.price! - b.price!;
    return { finds: finds.sort(by), near: near.sort(by), note: unread ? `${unread} of the ${Math.min(PAGES, pages.length)} shop pages did not show a price Atlas could read.` : '', got };
  }

  private async cars(p: Spec, signal: AbortSignal): Promise<One> {
    const year = new Date().getFullYear() + 1, r = p.radius ?? 50;
    // Asked a little wider than wanted, so that a near miss can be told as one, and a car that gets cheaper is known.
    const wide = (w: boolean): Record<string, string> => ({ make: p.make!, car_type: 'used', zip: p.zip!, radius: String(w ? Math.max(r, Math.min(100, r + 25)) : r), rows: '50', start: '0', sort_by: 'price', sort_order: 'asc',
      ...(p.yearMin !== undefined ? { year_range: `${p.yearMin - (w ? 1 : 0)}-${p.yearMax === undefined ? year : p.yearMax + (w ? 1 : 0)}` } : {}), ...(p.min !== undefined || p.max !== undefined ? { price_range: `${p.min ?? 1}-${p.max === undefined ? 9_999_999 : Math.round(p.max * (w ? 1.1 : 1))}` } : {}), ...(p.maxMiles !== undefined ? { miles_range: `0-${Math.round(p.maxMiles * (w ? 1.1 : 1))}` } : {}) });
    const has = (j: any): any[] => { if (Array.isArray(j?.listings) && !(j.num_found > 0 && !j.listings.length)) return j.listings; if (j?.num_found === 0) return []; throw new HomeError(502, 'MarketCheck answered in a way Atlas does not know, so I cannot say what is there.'); };
    const get = async (o: Record<string, string>) => { const j = await this.ask('car', '/v2/search/car/active', o, signal); return { list: has(j), all: Number(j.num_found) || 0 }; };
    const model: Record<string, string> = p.model ? { model: p.model } : {}; let a = await get({ ...wide(true), ...model });
    // The service wants the model exactly as it writes it ("F-150"). When that finds nothing, the whole make is looked through here.
    if (p.model && !a.list.length) { a = await get(wide(true)); delete model.model; }
    // More than one page: then what was really asked for comes first, so that a near miss never takes its place.
    if (a.all > a.list.length && a.list.length >= 50) a.list = [...(await get({ ...wide(false), ...model })).list, ...a.list];
    const finds: Find[] = [], near: Find[] = [], seen = new Set<string>(); let ok = 0, dropped = 0;
    for (const c of a.list) {
      const b = c?.build ?? {}, d = c?.dealer ?? {}, price = money(c?.price), miles = Number.isFinite(c?.miles) ? c.miles : null, y = Number(b.year);
      const title = letters(c?.heading) || letters([b.year, b.make, b.model, b.trim].filter(Boolean).join(' '));
      let u: URL; try { u = new URL(c.vdp_url); } catch { continue; }
      if (!/^https?:$/.test(u.protocol) || u.username || !title || price === null) continue;
      ok++;
      // What was asked is checked here once more: a service may be generous with what it calls a match.
      if (p.model && !sameModel(`${b.model ?? ''} ${b.trim ?? ''}`, p.make!, p.model) && !sameModel(title, p.make!, p.model)) continue;
      const off = offBy(p, { price, year: y, miles, ...(Number.isFinite(c.dist) ? { dist: c.dist } : {}) }); if (off === null) continue;
      const key = /^[A-HJ-NPR-Z0-9]{17}$/i.test(c.vin ?? '') ? String(c.vin).toUpperCase() : letters(c.id, 80) || u.href;
      if (seen.has(key)) continue; seen.add(key);
      if (badTitle(`${title} . ${letters(c.seller_comments, 1000)}`) || badTitle(letters(c.title_type ?? c.title_status, 60), true)) { dropped++; continue; }
      (off ? near : finds).push({ key, title, url: u.href, where: letters([d.name, [d.city, d.state].filter(Boolean).join(', ')].filter(Boolean).join(', '), 120) || u.hostname, price, money: 'USD', car: { year: y || 0, make: letters(b.make, 40) || p.make!, model: letters(b.model, 60) }, ...(/^[A-HJ-NPR-Z0-9]{17}$/.test(key) ? { vin: key } : {}), ...(off ? { off } : {}), ...(c.carfax_clean_title === true ? { says: 'Clean title, says the dealer' } : c.carfax_clean_title === false ? { says: 'The dealer does not say that the title is clean. Ask' } : {}),
        note: [miles !== null ? `${miles.toLocaleString('en-US')} miles` : 'miles not given', Number.isFinite(c.dist) ? `${Math.round(c.dist)} miles away` : '', c.carfax_1_owner === true ? 'one owner, says the dealer' : ''].filter(Boolean).join(', ') });
    }
    if (a.list.length && !ok) throw new HomeError(502, 'MarketCheck sent cars, but none with a price and a link I could read, so I cannot say what is there.');
    const by = (x: Find, z: Find) => x.price! - z.price!;
    return { finds: finds.sort(by), near: near.sort(by), got: a.list.length, note: dropped ? `Left out: ${dropped} with a salvage, rebuilt or similar title.` : '' };
  }
}
