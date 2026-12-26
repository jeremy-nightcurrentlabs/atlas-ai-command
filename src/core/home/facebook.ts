// Things and cars on Facebook Marketplace, and the events of a town, through ScrapeCreators, a paid service that reads public pages.
//
//   - The rules of Facebook do not allow programs to collect its pages. So this is off until the owner adds a key of their own,
//     and the Home screen says so beside it. Atlas itself never opens Facebook and never signs in there.
//   - What people write in a listing never reaches a model. Who sells is not kept and not shown.
//   - Each answer costs one credit, so everything here asks as little as it can.
import { fits, HomeError, letters, offBy, sameModel, type Find, type Spec } from './search.ts';
import { badTitle } from './cars.ts';
import { townOf, type Ask, type Happening } from './events.ts';
import type { CarDetails } from './ebay.ts';

export const MARKET = '/v1/facebook/marketplace/search', ONE = '/v1/facebook/marketplace/item', PLACE = '/v1/facebook/marketplace/location/search', TOWN = '/v1/facebook/events', SEARCH = '/v1/facebook/events/search';
const VEHICLES = '807311116002614', LOWEST_CAR = 500;
export type Spot = { lat: number; lng: number; page: string; name: string };
const strange = () => new HomeError(502, 'ScrapeCreators answered in a way Atlas does not know, so I cannot say what is there.');

/** Where a ZIP code or a town is. Two digits after the point is about half a mile, which is enough to look around. */
export function spotOf(j: any, asked: string): Spot | null {
  if (!Array.isArray(j?.locations)) throw strange();
  const zip = /^\d{5}$/.test(asked), { town, state } = townOf(asked);
  const good = j.locations.slice(0, 50).filter((l: any) => typeof l?.latitude === 'number' && typeof l?.longitude === 'number' && Math.abs(l.latitude) <= 90 && Math.abs(l.longitude) <= 180);
  const hit = zip ? good.find((l: any) => String(l.postal_code ?? '').startsWith(asked)) ?? good[0]
    : good.find((l: any) => { const is = townOf(letters(l.name)); return is.town === town && (!state || !is.state || is.state === state); });
  return hit ? { lat: Math.round(hit.latitude * 100) / 100, lng: Math.round(hit.longitude * 100) / 100, page: /^\d{5,25}$/.test(String(hit.page_id ?? '')) ? String(hit.page_id) : '', name: letters(hit.name, 80) } : null;
}
/** car: a little wider than asked, for the near misses. ship: what sellers send, from anywhere. */
export function marketAsk(p: Spec, at: Spot, car: boolean, ship: boolean): Record<string, string> {
  const max = p.max === undefined ? undefined : Math.round(p.max * (car ? 1.1 : 1.15));
  return { query: letters(car ? [p.make, p.model].filter(Boolean).join(' ') || p.words : p.words, 100), lat: String(at.lat), lng: String(at.lng), radius_km: String(Math.round(((p.radius ?? 50) + (car ? 25 : 0)) * 1.609)), availability: 'available', ...(car ? { category_id: VEHICLES, sort_by: 'creation_time_descend' } : {}),
    ...(p.min === undefined ? {} : { min_price: String(p.min) }), ...(max === undefined ? {} : { max_price: String(max) }), ...(p.cond === 'new' && !car ? { condition: 'new' } : {}), ...(ship ? { delivery_method: 'shipping' } : {}) };
}
type Listing = { id: string; title: string; price: number; where: string; url: string };
/** The listings of an answer that can be bought now. all: how many there were at all. */
function listed(j: any): { all: number; good: Listing[] } {
  if (!Array.isArray(j?.listings)) throw strange();
  const good: Listing[] = []; let read = 0;
  for (const r of j.listings.slice(0, 200)) {
    const id = String(r?.id ?? ''), title = letters(r?.title), price = r?.price?.amount;
    if (!/^\d{5,25}$/.test(id) || !title || typeof price !== 'number' || !Number.isFinite(price)) continue;
    read++;
    // A price of nothing or of one dollar is not a price: it means "ask me".
    if (price < 2 || price > 1e8 || !/^(?:US)?\$/.test(String(r.price.formatted_amount ?? '$')) || r.is_sold === true || r.is_pending === true || r.is_hidden === true || r.is_live === false) continue;
    good.push({ id, title, price, where: letters(r.location?.display_name ?? r.location?.city, 60), url: `https://www.facebook.com/marketplace/item/${id}/` });
  }
  if (j.listings.length && !read) throw strange();
  return { all: j.listings.length, good };
}
type Read = { finds: Find[]; near: Find[]; got: number };
export function marketItems(j: any, p: Spec, ship: boolean): Read {
  const finds: Find[] = [], near: Find[] = [], { all, good } = listed(j);
  for (const l of good) {
    // What fits is decided here: the list is filled up with other things.
    if (!fits(l.title, p.words) || (p.cond === 'used' && /\bbrand new\b|\bnew in box\b/i.test(l.title)) || (p.min !== undefined && l.price < p.min)) continue;
    const f: Find = { key: 'fb:' + l.id, title: l.title, url: l.url, where: 'Facebook Marketplace', price: l.price, money: 'USD', from: 'facebook', ...(p.cond ? { cond: p.cond } : {}), way: ship ? 'ships' : 'near', note: ship ? 'the seller ships it' : l.where ? `to pick up in ${l.where}` : 'near you' };
    if (p.max === undefined || l.price <= p.max) finds.push(f); else if (l.price <= p.max * 1.15) near.push(f);
  }
  return { finds, near, got: all };
}

/** What the seller filled in or wrote about one car. */
export function marketCar(j: any): CarDetails & { gone: boolean } {
  if (typeof j?.title !== 'string' && typeof j?.description !== 'string') throw strange();
  const out = { miles: null as number | null, title: '', vin: '', year: NaN, gone: j.is_sold === true || j.is_live === false }, about = ` ${letters(j.title, 300)} ${String(j.description ?? '').slice(0, 5000).replace(/\s+/g, ' ')} `;
  const miles = (s: string) => { const m = /(?<![\d.$])(\d{1,3}(?:,\d{3})+|\d{4,6}|\d{1,3}(?:\.\d)? ?k) ?(?:original |actual |highway )?(?:miles|mi\b)/i.exec(s) ?? /\b(?:mileage|odometer|miles)(?: is)?:? ?(\d{1,3}(?:,\d{3})+|\d{4,6}|\d{1,3}(?:\.\d)? ?k\b)/i.exec(s); if (!m) return null; const n = /k$/i.test(m[1]) ? Math.round(parseFloat(m[1]) * 1000) : Number(m[1].replace(/,/g, '')); return n >= 10 && n < 1_000_000 ? n : null; };
  for (const x of Array.isArray(j.attributes) ? j.attributes.slice(0, 60) : []) {
    const name = letters(x?.attribute_name, 60).toLowerCase(), v = letters(x?.label ?? x?.value, 80);
    if (/mileage|odometer|^miles/.test(name)) out.miles ??= miles(`${v.replace(/ ?(?:miles|mi)$/i, '')} miles`); else if (/title/.test(name)) out.title = v; else if (/^vin\b/.test(name) && /^[A-HJ-NPR-Z0-9]{17}$/i.test(v)) out.vin = v.toUpperCase(); else if (/^(?:model )?year$/.test(name)) out.year = Number(v);
  }
  out.miles ??= miles(about);
  if (!out.vin) out.vin = /(?<![A-Z0-9])(?=[A-Z]*\d)([A-HJ-NPR-Z0-9]{17})(?![A-Z0-9])/i.exec(about)?.[1].toUpperCase() ?? '';
  if (!out.title) out.title = badTitle(about) ? 'salvage or rebuilt' : /\bclean title\b/i.test(about) ? 'clean' : '';
  return out;
}
/** detail: opens one listing, or gives null when that has to wait for the next look. */
export async function marketCars(j: any, p: Spec, detail: (id: string) => Promise<(CarDetails & { gone?: boolean }) | null>): Promise<Read & { dropped: number; later: number }> {
  const finds: Find[] = [], near: Find[] = [], { all, good } = listed(j); let dropped = 0, later = 0;
  for (const l of good) {
    const y = Number(/\b(19[2-9]\d|20[0-4]\d)\b/.exec(l.title)?.[1]);
    if (!y || l.price < LOWEST_CAR || (p.model && !sameModel(l.title.slice(l.title.indexOf(String(y))), p.make!, p.model)) || offBy(p, { price: l.price, year: y, miles: undefined }) === null) continue;
    if (badTitle(l.title)) { dropped++; continue; }
    const d = await detail(l.id); if (!d) { later++; continue; }
    if (d.gone) continue; if (badTitle(d.title, true)) { dropped++; continue; }
    const year = d.year || y, off = offBy(p, { price: l.price, year, miles: d.miles }); if (off === null) continue;
    (off ? near : finds).push({ key: 'fb:' + l.id, title: l.title, url: l.url, where: 'Facebook Marketplace', price: l.price, money: 'USD', from: 'facebook', car: { year, make: p.make!, model: p.model ?? '' }, ...(d.vin ? { vin: d.vin } : {}), ...(d.title ? { says: `Title as the seller states it: ${d.title.toLowerCase()}` } : {}), ...(off ? { off } : {}),
      note: [d.miles === null ? 'miles not given' : `${d.miles.toLocaleString('en-US')} miles`, l.where].filter(Boolean).join(', ') });
  }
  return { finds, near, got: all, dropped, later };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], two = (n: number) => String(n).padStart(2, '0');
/** The page of a town's events, from its name and its number. */
export const townPage = (place: string, page: string) => `https://www.facebook.com/events/explore/${place.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}/${page}`;
/** Events with a day. The day and the hour are read from the words, which are in the time of the place itself. */
export function eventsOf(j: any, a: Ask, local: boolean): Happening[] {
  if (!Array.isArray(j?.events)) throw strange();
  const out: Happening[] = [], { town } = townOf(a.place);
  for (const e of j.events.slice(0, 100)) {
    const name = letters(e?.name, 160), id = String(e?.id ?? ''), at = Number(e?.start_timestamp), said = letters(e?.day_time_sentence, 120), place = letters(e?.event_place?.contextual_name, 120);
    const m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2})(?:, \d{4})?(?: at (\d{1,2})(?::(\d\d))? ?([ap]m))?(?:.*?[-\u2013] ?(?:[a-z]+, )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* (\d{1,2}))?/i.exec(said);
    if (!name || !/^\d{5,25}$/.test(id) || !m || !(at > 1e9) || e.is_online === true || e.is_past === true || e.is_canceled === true) continue;
    if (!local && !` ${`${name} ${place}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `.includes(` ${town} `)) continue;
    // The number gives the year. Half a day of difference between two places cannot matter there, except around New Year.
    const month = MONTHS.indexOf(m[1].toLowerCase()), near = new Date(at * 1000), year = [near.getUTCFullYear() - 1, near.getUTCFullYear(), near.getUTCFullYear() + 1].sort((x, y) => Math.abs(Date.UTC(x, month, Number(m[2])) - at * 1000) - Math.abs(Date.UTC(y, month, Number(m[2])) - at * 1000))[0];
    const day = `${year}-${two(month + 1)}-${two(Number(m[2]))}`, last = m[6] ? MONTHS.indexOf(m[6].toLowerCase()) : -1, until = last < 0 ? '' : `${year + (last < month ? 1 : 0)}-${two(last + 1)}-${two(Number(m[7]))}`;
    if (day > a.to || (day < a.from && until < a.from)) continue;
    const price = letters(e.ticketing_context_row?.price_range_text, 40);
    out.push({ name, day, time: m[3] ? `${Number(m[3])}:${m[4] ?? '00'} ${m[5].toUpperCase()}` : '', until: until > day ? until : '', place, town: '', url: `https://www.facebook.com/events/${id}/`, price: /^free$/i.test(price) ? 'free' : price });
  }
  return out;
}
