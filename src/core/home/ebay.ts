// Things and cars from sellers, through the official Browse API of eBay (item_summary/search and item/{id}).
//
//   - The rules of eBay for that service are kept here and in finds.ts: its listings stand in a part of their own, are not shown
//     when they are more than six hours old, never reach a model, and are never used to work out what something is worth.
//   - Nothing about a seller is kept or shown. A link always goes to the page of the listing on eBay itself.
//   - Only things with a price to buy at. An auction has no price yet, so auctions are not asked for.
import { fits, HomeError, letters, money, offBy, sameModel, type Find, type Spec } from './search.ts';
import { badTitle } from './cars.ts';

export const FIND = '/buy/browse/v1/item_summary/search', ITEM = '/buy/browse/v1/item/', CARS = '6001';
export const FRESH = 6 * 3_600_000;
/** Words only: a comma, a bracket or a star means something else to the service. */
const plain = (s: string) => s.replace(/[^\p{L}\p{N}.'-]+/gu, ' ').replace(/(^| )[.'-]+/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 100);
const priceOf = (min?: number, max?: number) => (min === undefined && max === undefined ? [] : [max === undefined ? `price:[${min}]` : `price:[${min ?? ''}..${max}]`, 'priceCurrency:USD']);
const around = (zip: string, miles: number) => ['deliveryOptions:{SELLER_ARRANGED_LOCAL_PICKUP}', 'pickupCountry:US', `pickupPostalCode:${zip}`, `pickupRadius:${miles}`, 'pickupRadiusUnit:mi'];

/** near: only what can be picked up around the ZIP code. Otherwise what is sent to an address in the United States. */
export function itemAsk(p: Spec, near: boolean): Record<string, string> {
  const filter = [...priceOf(p.min, p.max === undefined ? undefined : Math.round(p.max * 1.15)), ...(p.cond ? [`conditions:{${p.cond.toUpperCase()}}`] : []),
    ...(near ? around(p.zip!, p.radius ?? 50) : ['itemLocationCountry:US', ...(p.zip ? ['deliveryCountry:US', `deliveryPostalCode:${p.zip}`] : [])])];
  return { q: plain(p.words), limit: '50', filter: filter.join(',') };
}
/** A little wider than asked, for the near misses. What fits is decided here afterwards. */
export function carAsk(p: Spec): Record<string, string> {
  return { q: plain([p.make, p.model].filter(Boolean).join(' ')), category_ids: CARS, limit: '100', sort: 'price', filter: [...priceOf(p.min, p.max === undefined ? undefined : Math.round(p.max * 1.1)), 'conditions:{USED}', 'buyingOptions:{FIXED_PRICE|CLASSIFIED_AD}', ...around(p.zip!, (p.radius ?? 50) + 25)].join(',') };
}
/** The listings in an answer. An answer of another shape is trouble, never "nothing found". */
function listed(j: any): any[] {
  if (Array.isArray(j?.itemSummaries)) return j.itemSummaries.slice(0, 200);
  if (j?.total === 0) return [];
  throw new HomeError(502, 'eBay answered in a way Atlas does not know, so I cannot say what is there.');
}
const linkOf = (v: unknown): string => { try { const u = new URL(String(v)); return u.protocol === 'https:' && !u.username && /(?:^|\.)ebay\.com$/.test(u.hostname) ? 'https://www.ebay.com' + u.pathname : ''; } catch { return ''; } };
const unreadable = () => new HomeError(502, 'eBay sent listings, but none with a price and a link I could read, so I cannot say what is there.');
const milesOff = (r: any): number | undefined => { const d = Number(r?.distanceFromPickupLocation?.value); return r?.distanceFromPickupLocation && Number.isFinite(d) && d >= 0 ? Math.round(/^k/i.test(String(r.distanceFromPickupLocation.unitOfMeasure ?? 'mi')) ? d / 1.609 : d) : undefined; };
type Read = { finds: Find[]; near: Find[]; got: number };

export function itemsOf(j: any, p: Spec, local: boolean): Read {
  const finds: Find[] = [], near: Find[] = [], all = listed(j); let ok = 0;
  for (const r of all) {
    const price = r?.price?.currency === 'USD' ? money(r.price.value) : null, url = linkOf(r?.itemWebUrl), title = letters(r?.title), id = letters(r?.legacyItemId ?? r?.itemId, 80);
    if (price === null || !url || !title || !id) continue;
    ok++;
    const code = Number(r.conditionId) || 0, cond = code ? (code < 2000 ? 'new' : 'used') : undefined;
    if ((code >= 7000 && !/\b(?:parts|broken|repair)\b/i.test(p.words)) || (p.cond && cond !== p.cond) || !fits(title, p.words)) continue;
    const dist = local ? milesOff(r) : undefined; if (dist !== undefined && dist > (p.radius ?? 50) + 1) continue;
    const ship = Array.isArray(r.shippingOptions) ? r.shippingOptions : [], cost = Number(ship[0]?.shippingCost?.value), pickup = !local && !ship.length && Array.isArray(r.pickupOptions) && r.pickupOptions.length > 0;
    // Without a ZIP code nobody can say how far that is, and with one the search around it finds it.
    if (pickup && p.zip) continue;
    const said = letters(r.condition, 40), f: Find = { key: 'ebay:' + id, title, url, where: 'eBay', price, money: 'USD', from: 'ebay', ...(cond ? { cond } : {}), stock: true, way: local ? 'near' : pickup ? 'pickup' : 'ships', ...(dist === undefined ? {} : { dist }),
      note: [cond === undefined ? said : new RegExp(`\\b${cond}\\b`, 'i').test(said) ? cond : [cond, said].filter(Boolean).join(': '), local ? dist === undefined ? 'near you, the distance is not given' : `to pick up, ${dist} ${dist === 1 ? 'mile' : 'miles'} away` : pickup ? 'pickup only' : ship[0]?.shippingCost && Number.isFinite(cost) ? cost === 0 ? 'free shipping' : `plus $${cost.toLocaleString('en-US')} shipping` : 'shipping not given'].filter(Boolean).join(', ') };
    if (p.min !== undefined && price < p.min) continue;
    if (p.max === undefined || price <= p.max) finds.push(f); else if (price <= p.max * 1.15) near.push(f);
  }
  if (all.length && !ok) throw unreadable();
  return { finds, near, got: all.length };
}

export type CarDetails = { miles: number | null; title: string; vin: string; year: number };
/** What the seller filled in on the page of one car. */
export function detailsOf(j: any): CarDetails {
  const out: CarDetails = { miles: null, title: '', vin: '', year: NaN };
  for (const x of Array.isArray(j?.localizedAspects) ? j.localizedAspects.slice(0, 100) : []) {
    const name = letters(x?.name, 60).toLowerCase(), v = letters(x?.value, 80);
    if (/^(?:mileage|miles)$/.test(name)) { const n = Number(v.replace(/[, ]|miles?$/gi, '')); if (Number.isInteger(n) && n > 0 && n < 2_000_000) out.miles = n; }
    else if (/^(?:vehicle )?title$/.test(name)) out.title = v;
    else if (/^vin\b/.test(name) && /^[A-HJ-NPR-Z0-9]{17}$/i.test(v)) out.vin = v.toUpperCase();
    else if (/^(?:model )?year$/.test(name)) out.year = Number(v);
  }
  return out;
}
/** detail: opens one listing, for the miles and the title. Left out for cars that cannot fit anyway. */
export async function carsOf(j: any, p: Spec, detail: (id: string) => Promise<CarDetails>, most = 12): Promise<Read & { dropped: number; unread: number }> {
  const all = listed(j), maybe: { r: any; price: number; url: string; title: string }[] = []; let ok = 0, dropped = 0, unread = 0, failed: unknown = null;
  for (const r of all) {
    const price = r?.price?.currency === 'USD' ? money(r.price.value) : null, url = linkOf(r?.itemWebUrl), title = letters(r?.title); if (price === null || !url || !title || !r.itemId) continue;
    ok++;
    // Parts and toys stand among the cars. A car has its year in the title.
    const y = Number(/\b(19[2-9]\d|20[0-4]\d)\b/.exec(title)?.[1]);
    if (!y || Number(r.conditionId) >= 7000 || (p.model && !sameModel(title.slice(title.indexOf(String(y))), p.make!, p.model)) || offBy(p, { price, year: y, miles: undefined, dist: milesOff(r) }) === null) continue;
    if (badTitle(title)) { dropped++; continue; }
    maybe.push({ r, price, url, title });
  }
  if (all.length && !ok) throw unreadable();
  const finds: Find[] = [], near: Find[] = [], queue = maybe.slice(0, most);
  await Promise.all(Array.from({ length: 3 }, async () => { for (let m; (m = queue.shift());) {
    let d: CarDetails; try { d = await detail(String(m.r.itemId)); } catch (e) { unread++; failed = e; if (p.maxMiles !== undefined) continue; d = { miles: null, title: '', vin: '', year: NaN }; }
    if (badTitle(d.title, true)) { dropped++; continue; }
    const year = d.year || Number(/\b(19[2-9]\d|20[0-4]\d)\b/.exec(m.title)![1]), dist = milesOff(m.r), off = offBy(p, { price: m.price, year, miles: d.miles, dist }); if (off === null) continue;
    const f: Find = { key: 'ebay:' + letters(m.r.legacyItemId ?? m.r.itemId, 80), title: m.title, url: m.url, where: 'eBay', price: m.price, money: 'USD', from: 'ebay', car: { year, make: p.make!, model: p.model ?? '' }, ...(d.vin ? { vin: d.vin } : {}), ...(d.title ? { says: `Title as the seller states it: ${d.title.toLowerCase()}` } : {}), ...(off ? { off } : {}),
      note: [d.miles === null ? 'miles not given' : `${d.miles.toLocaleString('en-US')} miles`, dist === undefined ? 'distance not given' : `${dist} ${dist === 1 ? 'mile' : 'miles'} away`].join(', ') };
    (off ? near : finds).push(f);
  } }));
  if (unread && !finds.length && !near.length) throw failed;
  return { finds, near, got: all.length, dropped, unread };
}
