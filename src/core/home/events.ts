// What is on near you: concerts, markets and the like, from the dates that pages about events put in themselves for search engines.
// No model takes part: a day and a place that are not on the page are never made up.
import type { Store } from '../store.ts';
import { HomeError } from './search.ts';
import { entities, type Hit } from './research.ts';

/** places: each town by itself. fresh: only what was not told before. */
export type Ask = { what: string; place: string; from: string; to: string; when: string; places: string[]; free?: boolean; kids?: boolean; avoid?: string[]; fresh?: boolean };      // days as 2026-12-24
export type Happening = { name: string; day: string; time: string; until: string; place: string; town: string; url: string; price: string;
  /** Only there when the page says so. asked: the town it was found for, when several were asked for. */
  end?: string; about?: string; address?: string; kids?: true; asked?: string };
const DAY = 86_400_000, WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (now: number, n: number) => { const d = new Date(now); return iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
export const dayWords = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }); };
const HELP = 'Say it like this: .events in Austin this weekend, or .events jazz near Dallas TX next 14 days';

const MONTH = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'], COUNT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const STATES = 'AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'.split(',').map(x => [x.slice(0, 2).toLowerCase(), x.slice(3).toLowerCase()]);
/** "Austin TX", "austin, texas": the town, and the state in two letters when one is said. A town with the name of a state stays a town. */
export function townOf(place: string): { town: string; state: string } {
  const t = plain(place).replace(/ (?:usa?|united states)$/, '');
  if (STATES.some(([, b]) => b === t)) return { town: t, state: '' };
  const hit = STATES.filter(([a, b]) => t.endsWith(' ' + a) || t.endsWith(' ' + b)).sort((x, y) => (t.endsWith(' ' + y[1]) ? y[1].length : 0) - (t.endsWith(' ' + x[1]) ? x[1].length : 0))[0];
  return hit ? { town: t.slice(0, -(t.endsWith(' ' + hit[1]) ? hit[1] : hit[0]).length).trim(), state: hit[0] } : { town: t, state: '' };
}
const DAYNAME = '(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thurs?|thu|fri|sat)s?', MONTHNAME = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.?';
const PART = '(?: (?:in the )?(?:morning|afternoon|evening|night)s?)?', LEAD = ' (?:(?:over|on|for|during|in|from|the|coming|this) )*';

const NOT_A_TOWN = 'in|near|around|at|on|this|next|today|tonight|tomorrow|free|for|with|during|over|from';
/** "Austin and Waco TX", "Austin, TX, Waco": each town, with its state where one is said. */
export function townsOf(place: string): string[] {
  const out: string[] = [];
  for (const x of place.split(/\s+(?:and|or)\s+|\s*[,;&/]\s*/i).map(t => t.replace(/^(?:the|and|or|in|near) /i, '').trim()).filter(Boolean)) {
    if (out.length && !townOf(out.at(-1)!).state && STATES.some(([a, b]) => plain(x) === a || (plain(x) === b && b !== 'new york' && b !== 'washington'))) out[out.length - 1] += ' ' + x; else out.push(x);
  }
  const state = out.length > 1 ? /\s(\S+(?: \S+)?)$/.exec(out.at(-1)!) : null, last = out.length > 1 ? townOf(out.at(-1)!).state : '';
  // "Austin and Waco TX": the state belongs to both.
  return state && last ? out.map(t => (townOf(t).state ? t : `${t} ${last.toUpperCase()}`)) : out;
}
/** "jazz in Austin TX this weekend": what, where and which days. Without days it is the next seven. */
export function readEvents(input: string, now: number, home = ''): Ask {
  let s = ' ' + input.slice(0, 300).replace(/[\p{Cc}"<>]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[?.!]+$/, '') + ' ', from = 0, to = 6, when = 'in the next seven days';
  const d0 = new Date(now), today = d0.getDay(), ahead = (day: string) => (WEEK.findIndex(w => w.startsWith(day.toLowerCase().slice(0, 3))) - today + 7) % 7, monday = (n: number) => n <= (7 - today) % 7;      // is it still in this week?
  const away = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m, d) - Date.UTC(d0.getFullYear(), d0.getMonth(), d0.getDate())) / DAY), month = (w: string) => MONTH.findIndex(x => x.startsWith(w.toLowerCase().slice(0, 3)));
  const take = (re: string, use: (m: RegExpExecArray) => void) => { const m = new RegExp(`${re}(?= )`, 'i').exec(s); if (!m) return false; use(m); s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`; return true; };
  const date = (mo: string, d: string) => { const m = month(mo); let n = away(d0.getFullYear(), m, Number(d)); if (new Date(d0.getFullYear(), m, Number(d)).getMonth() !== m) throw new HomeError(400, 'That date does not exist.'); if (n < 0) n = away(d0.getFullYear() + 1, m, Number(d)); return n; };
  const ask: Pick<Ask, 'free' | 'kids' | 'avoid' | 'fresh'> = {};
  const until = (a: number, b: number, w: string) => { from = a; to = Math.max(a, b); when = w; }, day = (n: number) => dayWords(plus(now, n));
  s = s.replace(new RegExp(` (${DAYNAME}|today|tonight|tomorrow|weekend|kids|children|family),(?= )`, 'gi'), ' $1');
  if (/^ (?:only |just |what is |what's |whats |anything )?new(?: (?:ones?|events?|things))?(?= (?:in|near|around|at|this|next|for|free|on|today|tonight|tomorrow) )/i.test(s)) { ask.fresh = true; s = s.replace(/^ (?:only |just |what is |what's |whats |anything )?new(?: (?:ones?|events?|things))?/i, ''); }
  if (take(' (?:only|just)(?: the| what is| what\'s)? new(?: ones?| events?)?', () => {})) ask.fresh = true;
  take(` (?:without|avoid(?:ing)?|excluding|but no|but not)((?: (?!(?:${NOT_A_TOWN}|${DAYNAME}) )[^ ]{1,40}){1,8})`, m => { ask.avoid = m[1].split(/,| and | or |&/i).map(x => plain(x).replace(/^(?:any|the|all) /, '')).filter(x => x.length > 1).slice(0, 6); });
  while (take(' (?:(?:good|fun|stuff|things|something|events|activities) )?(?:for|with) (?:the |my |our )?(?:kids|children|family|little ones|toddlers)', () => {}) || take(' (?:kids?|family)(?:[- ]friendly| (?:stuff|things|events|activities))', () => {})) ask.kids = true;
  if (take(' (?<!(?:gluten|sugar|alcohol|smoke|drug) )(?:for )?free(?! (?:jazz|form|fall|style|running))(?: (?:stuff|things|ones|events))?', () => {})) ask.free = true;
  s = s.replace(/ and (?:in|near|around) /gi, ' and ').replace(/^ and /i, ' ');
  take(`${LEAD}next (\\d{1,2}|${COUNT.slice(1).join('|')}) (days?|weeks?)`, m => { const n = Number(m[1]) || COUNT.indexOf(m[1].toLowerCase()); until(0, Math.max(1, Math.min(60, n * (/^w/i.test(m[2]) ? 7 : 1))) - 1, ''); when = `in the next ${to + 1} days`; })
  // On a Sunday "this weekend" is today.
  || take(`${LEAD}(next )?weekend`, m => { const next = !!m[1], sat = (6 - today + 7) % 7; if (today === 0) until(next ? 6 : 0, next ? 7 : 0, ''); else until(sat + (next ? 7 : 0), sat + (next ? 8 : 1), ''); when = next ? 'next weekend' : 'this weekend'; })
  || take(`${LEAD}(today|tonight|tomorrow)${PART}`, m => { const n = /tom/i.test(m[1]) ? 1 : 0; until(n, n, m[1].toLowerCase()); })
  || take(`${LEAD}(next )?week`, m => { const left = (7 - today) % 7; if (m[1]) until(left + 1, left + 7, 'next week'); else until(0, left, 'this week'); })
  || take(`${LEAD}(next )?month`, m => { const y = d0.getFullYear(), mo = d0.getMonth(); if (m[1]) until(away(y, mo + 1, 1), away(y, mo + 2, 0), 'next month'); else until(0, away(y, mo + 1, 0), 'this month'); })
  || take(`${LEAD}(new year'?s eve|new year'?s(?: day)?|valentine'?s(?: day)?|(?:the )?(?:4th|fourth) of july|independence day|halloween|christmas eve|christmas(?: day)?)`, m => { const [mo, d] = /eve/i.test(m[1]) ? ['dec', /^new/i.test(m[1]) ? '31' : '24'] : /^new/i.test(m[1]) ? ['jan', '1'] : /^v/i.test(m[1]) ? ['feb', '14'] : /^h/i.test(m[1]) ? ['oct', '31'] : /^c/i.test(m[1]) ? ['dec', '25'] : ['jul', '4']; const a = date(mo, d); until(a, a, `on ${day(a)}`); })
  || take(`${LEAD}${MONTHNAME} (\\d{1,2})(?:st|nd|rd|th)?(?: ?(?:-|to|until|through) ?(?:${MONTHNAME} )?(\\d{1,2})(?:st|nd|rd|th)?)?(?:,? 20\\d\\d)?`, m => { const a = date(m[1], m[2]), b = m[4] ? date(m[3] ?? m[1], m[4]) : a; until(a, Math.min(b, a + 60), b > a ? `from ${day(a)}` : `on ${day(a)}`); })
  || take(`${LEAD}(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTHNAME}(?:,? 20\\d\\d)?`, m => { const a = date(m[2], m[1]); until(a, a, `on ${day(a)}`); })
  || take(` (?:in|during|this|next) ${MONTHNAME}(?:,? 20\\d\\d)?`, m => { const mo = month(m[1]), y = d0.getFullYear() + (mo < d0.getMonth() ? 1 : 0); until(Math.max(0, away(y, mo, 1)), away(y, mo + 1, 0), `in ${MONTH[mo][0].toUpperCase()}${MONTH[mo].slice(1)}`); })
  || take(`${LEAD}(next )?${DAYNAME}${PART} ?(?:-|to|and|or|until|through) ?${DAYNAME}${PART}`, m => { let a = ahead(m[2]); if (m[1] && monday(a)) a += 7; const b = a + ((ahead(m[3]) - ahead(m[2]) + 7) % 7); until(a, b, `from ${day(a)}`); })
  || take(`${LEAD}(next )?${DAYNAME}${PART}`, m => { let a = ahead(m[2]); if (m[1] && monday(a)) a += 7; until(a, a, `on ${day(a)}`); });
  s = s.replace(/\s+/g, ' ').trim().replace(/^(?:find|search|show)(?: me)? /i, '').replace(/ (?:on|in|at|for|over|during)$/i, '');
  // The last "in" or "near" is the town: "concerts at the Hall in Austin".
  const at = [...s.matchAll(/(?:^| )(?:in|near|around|at)(?= )/gi)].at(-1), said = at ? s.slice(at.index + at[0].length).trim() : '', place = (/^(?:me|here|us|town)?$/i.test(said) ? home : said).replace(/^the /i, '').trim();
  if (!place || place.length < 2) throw new HomeError(400, `Which town? ${HELP}`);
  if (/\d/.test(place)) throw new HomeError(400, `I need the name of the town, not a number. ${HELP}`);
  if (new RegExp(`(?:^| )(?:next|last|weekends?|weeks?|days?|months?|today|tonight|tomorrow|morning|evening|night|over|${DAYNAME})(?: |$)`, 'i').test(place)) throw new HomeError(400, `I am not sure which days you mean. ${HELP}`);
  const what = (at ? s.slice(0, at.index) : s).trim().replace(/^(?:any |some |the )?(?:events?|things to do|whats on|what's on|what is on|whats happening|what's happening)$/i, '').replace(/ events?$/i, '');
  const places = townsOf(place.slice(0, 200)); if (!places.length) throw new HomeError(400, `Which town? ${HELP}`); if (places.length > 3) throw new HomeError(400, 'I can look in up to three towns at once.');
  return { ...ask, places, what: what.replace(/^[ ,]+|[ ,]+$/g, '').slice(0, 80), place: places.length > 1 ? `${places.slice(0, -1).join(', ')} and ${places.at(-1)}` : places[0].slice(0, 60), from: plus(now, from), to: plus(now, to), when };
}
export const queriesFor = (a: Ask): string[] => {
  const [y, m] = a.from.split('-').map(Number), month = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  const what = [a.free ? 'free' : '', a.what, a.kids ? 'family kids' : ''].filter(Boolean).join(' ');
  return [`${what ? what + ' ' : ''}events in ${a.place} ${/^(?:in|from|on) /.test(a.when) ? (a.from === a.to ? dayWords(a.from) : month) : `${a.when} ${month}`}`, `${what || 'things to do'} ${a.place} ${month} calendar tickets`];
};

const line = (v: unknown, max = 160) => entities(String(v ?? '').slice(0, 1000).replace(/<[^>]*>/g, ' ')).replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** A day and time as they are written on the page. A time in world time is turned into this PC's. */
function readDate(v: unknown): { day: string; time: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|\+00:?00)?)?/.exec(String(v ?? '').trim()); if (!m) return null;
  if (m[4] && m[6] && !(m[4] === '00' && m[5] === '00')) { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])); return Number.isNaN(d.getTime()) ? null : { day: iso(d), time: clock(d.getHours(), d.getMinutes()) }; }
  const d = new Date(+m[1], +m[2] - 1, +m[3]); if (iso(d) !== `${m[1]}-${m[2]}-${m[3]}`) return null;
  return { day: iso(d), time: m[4] && !(m[4] === '00' && m[5] === '00') ? clock(+m[4], +m[5]) : '' };
}
const clock = (h: number, m: number) => `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;

const FOR_KIDS = /\b(?:kids?|child(?:ren)?|family|families|toddlers?|story ?times?|puppets?|all ages|petting zoo)\b/i, GROWN = /\b(?:adults? only|21 ?(?:\+|and (?:up|over))|18 ?\+|(?:no|not for|without) (?:kids|children))/i;
/** A time as it is written here, in minutes of the day. */
export const minutes = (time: string): number => { const m = /^(\d{1,2})(?::(\d{2}))? (AM|PM)$/.exec(time); return m ? (Number(m[1]) % 12 + (m[3] === 'PM' ? 12 : 0)) * 60 + Number(m[2] ?? 0) : NaN; };
/** The events a page tells search engines about (schema.org). */
export function pageEvents(html: string, page: string): Happening[] {
  const out: Happening[] = []; let looked = 0;
  const add = (v: any) => {
    const start = readDate(v.startDate), name = line(v.name); if (!start || !name || /Cancelled|Postponed/i.test(String(v.eventStatus ?? '')) || /OnlineEventAttendanceMode/.test(String(v.eventAttendanceMode ?? ''))) return;
    const l = ([] as any[]).concat(v.location ?? [])[0] ?? {}, ad = l.address ?? (typeof l === 'string' && l.includes(',') ? l : ''), town = typeof ad === 'string' ? line(ad) : line([ad.addressLocality, ad.addressRegion].filter(x => typeof x === 'string').join(', '));
    const offers = ([] as any[]).concat(v.offers ?? []), prices = offers.map(o => Number(o?.lowPrice ?? o?.price)).filter(n => Number.isFinite(n) && n >= 0), money = String(offers[0]?.priceCurrency ?? 'USD');
    let url = page; try { const u = new URL(String(v.url ?? ''), page); if (u.protocol === 'https:' && !u.username) url = u.href; } catch { /* the page itself */ }
    const end = readDate(v.endDate);
    const about = line(v.description, 700), types = String(v['@type'] ?? ''), age = Number(/^\d{1,2}/.exec(String(v.typicalAgeRange ?? ''))?.[0] ?? NaN), words = `${name} ${about} ${line(([] as any[]).concat(v.audience ?? [])[0]?.audienceType)}`, kids = !GROWN.test(words) && (/Childrens/.test(types) || age <= 12 || FOR_KIDS.test(words));
    if (!prices.length && v.isAccessibleForFree === true) prices.push(0);
    const street = typeof ad === 'object' ? line(ad.streetAddress, 120) : '', more = { ...(end?.time && end.day === start.day && minutes(end.time) > minutes(start.time) ? { end: end.time } : {}), ...(about ? { about } : {}), ...(street ? { address: street } : {}), ...(kids ? { kids: true as const } : {}) };
    out.push({ ...more, name, day: start.day, time: start.time, until: end && end.day > start.day ? end.day : '', place: typeof l === 'string' ? line(l, 100) : line(l.name, 100), town, url, price: !prices.length ? '' : Math.min(...prices) === 0 ? 'free' : money === 'USD' ? `from $${Math.min(...prices)}` : '' });
  };
  const walk = (v: any, deep = 0) => {
    if (!v || typeof v !== 'object' || deep > 7 || ++looked > 5000 || out.length >= 200) return;
    if (Array.isArray(v)) { for (const x of v.slice(0, 300)) walk(x, deep + 1); return; }
    if (([] as unknown[]).concat(v['@type'] ?? []).some(t => /(?:^|\/)(?:[A-Z][A-Za-z]*Event|Event|Festival)$/.test(String(t))) && v.startDate) add(v);
    for (const k of ['@graph', 'mainEntity', 'itemListElement', 'item', 'event', 'events', 'subEvent']) walk(v[k], deep + 1);
  };
  const open = /<script\b/gi, close = /<\/script/gi;
  for (let m: RegExpExecArray | null; (m = open.exec(html));) {
    const head = html.slice(m.index, m.index + 1000), end = head.indexOf('>'); close.lastIndex = m.index; const c = close.exec(html); if (!c) break; open.lastIndex = c.index + 8;
    if (end > 0 && /type\s*=\s*["']?application\/ld\+json/i.test(head.slice(0, end))) { try { walk(JSON.parse(html.slice(m.index + end + 1, c.index).trim())); } catch { /* damaged data says nothing */ } }
  }
  return out;
}
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** Is it there and then? A page about the town may leave the town out of each event; otherwise the event has to name it. */
export function fitsEvent(e: Happening, a: Ask, pageIsLocal: boolean): boolean {
  const { town, state } = townOf(a.place), last = e.until && (Date.parse(e.until) - Date.parse(e.day)) / DAY <= 60 ? e.until : e.day;
  if (e.day > a.to || last < a.from) return false;
  if (!e.town) return pageIsLocal;
  const there = plain(e.town).replace(/(?: \d{5}(?: \d{4})?)?(?: usa?| united states)?$/, ''), its = townOf(there).state;
  return ` ${there} `.includes(` ${town} `) && !(state && its && its !== state);
}
export type WhatsOn = { events: Happening[]; pages: Hit[]; left?: string };
/** The same event of the same day, whatever page it stands on. */
export const sameEvent = (e: Happening) => plain(e.name).slice(0, 40) + e.day;
export async function whatsOn(a: Ask, d: { web: ((q: string, s: AbortSignal) => Promise<Hit[]>) | null; town?: ((a: Ask, s: AbortSignal) => Promise<Happening[]>) | null; page: (u: string, s: AbortSignal) => Promise<{ url: string; html: string }> }, signal: AbortSignal): Promise<WhatsOn> {
  const towns: WhatsOn[] = [], left: string[] = []; let failed: unknown = null;
  // One town after the other. When only one of them works, that is said.
  for (const place of a.places) { try { const got = await inTown({ ...a, place, places: [place] }, d, signal); if (a.places.length > 1) for (const e of got.events) e.asked = place; if (got.left) left.push(got.left); towns.push(got); } catch (e) { if (signal.aborted) throw e; failed = e; left.push(`Looking in ${place} did not work: ${(e as any)?.status ? (e as Error).message : 'something went wrong.'}`); } }
  if (!towns.length) throw failed;
  let events = once(towns.flatMap(t => t.events));
  const drop = (keep: (e: Happening) => boolean) => { const n = events.length; events = events.filter(keep); return n - events.length; };
  if (a.avoid?.length) drop(e => { const w = ` ${plain([e.name, e.place, e.about ?? ''].join(' '))} `; return !a.avoid!.some(x => w.includes(' ' + (x.length > 3 ? x.replace(/s$/, '') : x))); });
  if (a.free) { const priced = events.filter(e => e.price && e.price !== 'free').length, n = drop(e => e.price === 'free') - priced; if (n) left.push(`${n} more ${n === 1 ? 'does' : 'do'} not say what ${n === 1 ? 'it costs' : 'they cost'}.`); }
  if (a.kids) { const n = drop(e => !!e.kids); if (n) left.push(`${n} more ${n === 1 ? 'does' : 'do'} not say that ${n === 1 ? 'it is' : 'they are'} for children or families.`); }
  return { events, pages: towns.flatMap(t => t.pages.slice(0, towns.length > 1 ? 2 : 4)), ...(left.length ? { left: left.join(' ') } : {}) };
}
const once = (l: Happening[]) => { const seen = new Set<string>(); return l.sort((x, y) => (x.day + String(minutes(x.time) || 9999).padStart(4, '0')).localeCompare(y.day + String(minutes(y.time) || 9999).padStart(4, '0'))).filter(e => { const k = sameEvent(e); if (seen.has(k)) return false; seen.add(k); return true; }); };
async function inTown(a: Ask, d: Parameters<typeof whatsOn>[1], signal: AbortSignal): Promise<WhatsOn> {
  const hits: Hit[] = []; let trouble: unknown = null, worked = false;
  const events: Happening[] = [], from = d.town ? d.town(a, signal).then(l => { events.push(...l); return ''; }, e => { if (signal.aborted) throw e; return `Facebook did not answer: ${e?.status ? e.message : 'something went wrong.'}`; }) : Promise.resolve('');
  from.catch(() => {});
  if (d.web) for (const q of queriesFor(a)) { try { for (const h of await d.web(q, signal)) if (!hits.some(x => x.url === h.url)) hits.push(h); worked = true; } catch (e) { trouble = e; } }
  const face = await from; if (signal.aborted) throw new HomeError(409, 'Stopped.');
  if (!worked && (d.web ? !events.length : face)) throw trouble ?? new HomeError(502, face);
  const queue = hits.slice(0, 12), most = queue.length; let unread = 0; const { town } = townOf(a.place);
  await Promise.all(Array.from({ length: 4 }, async () => { for (let h; !signal.aborted && (h = queue.shift());) { try { const pg = await d.page(h.url, signal), local = ` ${plain(h.title + ' ' + h.url)} `.includes(` ${town} `); for (const e of pageEvents(pg.html, pg.url)) if (fitsEvent(e, a, local)) events.push(e); } catch { unread++; } } }));
  if (signal.aborted) throw new HomeError(409, 'Stopped.');
  return { events: once(events), pages: hits.slice(0, 4), ...((left => (left ? { left } : {}))([most && unread === most && !events.length ? `None of the ${most} pages I found for ${a.place} could be opened, so I cannot say what is on there.` : '', face].filter(Boolean).join(' '))) };
}
export function sayEvents(a: Ask, got: WhatsOn, most = 12): string {
  const what = `${a.fresh ? 'New: ' : ''}${[a.free ? 'free' : '', a.what || 'events', a.kids ? 'for kids' : ''].filter(Boolean).join(' ').replace(/^./, c => c.toUpperCase())} in ${a.place} ${a.when} (${dayWords(a.from)}${a.to === a.from ? '' : ` to ${dayWords(a.to)}`})`, pages = got.pages.length ? `Pages to look at yourself:\n${got.pages.map(p => `${p.title}: ${p.url}`).join('\n')}` : '';
  if (!got.events.length) return a.fresh && !got.left ? `Nothing new ${a.what ? `for ${a.what} ` : ''}in ${a.place} ${a.when} since I last told you.` : `${what}: ${a.fresh ? 'nothing that I have not told you before.' : 'I found no event with a date I could check.'}${got.left ? ` ${got.left}` : ''}${pages ? `\n\n${pages}` : ''}`;
  let day = '', no = 0; const out: string[] = [`${what}:`];
  for (const e of got.events.slice(0, most)) { const d = e.day < a.from ? 'Already going on' : dayWords(e.day); if (d !== day) { day = d; out.push('', d); } out.push(`${++no}. ${e.name}${e.time && e.day >= a.from ? `, ${e.time}` : ''}${e.until ? `, until ${dayWords(e.until)}` : ''}${e.place ? `, ${e.place}` : ''}${e.asked ? `, ${e.asked}` : ''}${e.price ? `, ${e.price}` : ''}\n${e.url}`); }
  if (got.events.length > most) out.push('', `And ${got.events.length - most} more. Ask for one day, or say what you like, to see less.`);
  if (got.left) out.push('', got.left);
  out.push('', 'Send .events more 1 for more about number 1.');
  return out.join('\n') + (pages && got.events.length < 4 ? `\n\n${pages}` : '');
}

/** Everything the page says about one event. */
export function sayMore(e: Happening): string {
  return [e.name, `${dayWords(e.day)}${e.time ? `, ${e.time}${e.end ? ` to ${e.end}` : ''}` : ', the page gives no time'}${e.until ? `, until ${dayWords(e.until)}` : ''}`, [e.place, e.address, e.town].filter(Boolean).join(', ') || 'The page does not say where.',
    e.price ? `Price: ${e.price}` : 'The page does not say what it costs.', e.about ? (e.about.length >= 700 ? e.about.replace(/\s+\S*$/, '...') : e.about) : '', e.url].filter(Boolean).join('\n');
}

// ---------- a day out

const HOUR = '(noon|midnight|\\d{1,2}(?::\\d{2})?(?: ?(?:am|pm|a\\.m\\.?|p\\.m\\.?))?)';
export type Plan = { ask: Ask; start: number; back: number };
/** "saturday with the kids, back by 2pm in Austin". An hour that could be morning or evening is asked about. */
export function readPlan(input: string, now: number, home = ''): Plan {
  let s = ` ${input.slice(0, 300).replace(/\s+/g, ' ')} `, start = 8 * 60, back = 23 * 60; const asked = new Set<string>();
  const at = (w: string, late: boolean): number => {
    if (/^noon/i.test(w)) return 720; if (/^mid/i.test(w)) return 1439;
    const m = /^(\d{1,2})(?::(\d{2}))? ?([ap])?/i.exec(w)!, h = Number(m[1]), min = Number(m[2] ?? 0); if (min > 59 || h > 23 || h < (m[3] ? 1 : 0) || (m[3] && h > 12)) throw new HomeError(400, 'That time does not exist.');
    if (m[3]) return (h % 12 + (/p/i.test(m[3]) ? 12 : 0)) * 60 + min; if (h > 12 || h === 0) return h * 60 + min; if (h === 12) return 720 + min;
    if (late ? h >= 8 : h === 7 || h === 6) throw new HomeError(400, `Is that ${w} in the morning or in the evening? Write ${h}am or ${h}pm.`);
    return (late || h < 6 ? h + 12 : h) * 60 + min;
  };
  const take = (re: string, key: string, use: (w: string) => void) => { const m = new RegExp(re + '(?=[ ,.])', 'i').exec(s); if (m) { asked.add(key); use(m[1]); s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`; } };
  take(`,? (?:and )?(?:(?:be|to be|we are|we have to be) )?(?:back|home|done|finished)(?: home)? (?:by|before|at) ${HOUR}`, 'back', w => { back = at(w, true); });
  take(`,? (?:from|after|starting(?: at)?|not before) ${HOUR}`, 'start', w => { start = at(w, false); });
  const ask = readEvents(s.replace(/ ,/g, ' ').replace(/\s+/g, ' ').replace(/[ ,]+$/, ''), now, home);
  if (ask.from !== ask.to) throw new HomeError(400, 'Which day? For example: .events plan saturday with the kids, back by 2pm in Austin');
  const d = new Date(now); if (ask.from === iso(d)) start = Math.max(start, d.getHours() * 60 + d.getMinutes());
  if (back <= start) throw new HomeError(400, 'That leaves no time for anything. Give a later time to be back.');
  return { ask, start, back };
}
const GAP = 30, LONG = 120;
/** Which events fit one after the other: a checked day, a checked time, over before it is time to go home, and half an hour in between. */
export function planDay(p: Plan, events: Happening[], most = 4): { picks: Happening[]; others: Happening[]; timeless: number } {
  const day = events.filter(e => e.day === p.ask.from && !e.until), timed = day.filter(e => e.time), ends = (e: Happening) => (e.end ? minutes(e.end) : minutes(e.time) + LONG);
  const fit = timed.filter(e => minutes(e.time) >= p.start && ends(e) <= p.back), picks: Happening[] = []; let free = p.start;
  // The one that is over first leaves the most room for the next.
  for (const e of [...fit].sort((a, b) => ends(a) - ends(b))) if (picks.length < most && minutes(e.time) >= free && (!picks.length || !e.asked || e.asked === picks[0].asked)) { picks.push(e); free = ends(e) + GAP; }
  return { picks, others: fit.filter(e => !picks.includes(e)).slice(0, 4), timeless: day.length - timed.length };
}
export function sayPlan(p: Plan, got: WhatsOn): { text: string; list: Happening[] } {
  const r = planDay(p, got.events), head = `${dayWords(p.ask.from)} in ${p.ask.place}${p.ask.kids ? ' with the kids' : ''}${p.back < 23 * 60 ? `, back by ${clock(Math.floor(p.back / 60), p.back % 60)}` : ''}`, list = [...r.picks, ...r.others];
  const one = (e: Happening, i: number) => `${i + 1}. ${e.time}${e.end ? ` to ${e.end}` : ''}: ${e.name}${e.place ? `, ${e.place}` : ''}${e.asked ? `, ${e.asked}` : ''}${e.price ? `, ${e.price}` : ''}\n${e.url}`;
  const notes = [r.picks.some(e => !e.end) ? 'Where the page gives no end, I counted two hours.' : '', r.picks.length > 1 ? 'I left half an hour between two of them. I do not know how far apart they are.' : '', r.timeless ? `${r.timeless} more that day ${r.timeless === 1 ? 'gives' : 'give'} no time, so I left ${r.timeless === 1 ? 'it' : 'them'} out.` : '', got.left ?? ''].filter(Boolean).join(' ');
  if (!r.picks.length) return { list: [], text: [`${head}: I found nothing with a day and a time I could check that fits.`, notes, got.pages.length ? `Pages to look at yourself:\n${got.pages.slice(0, 4).map(x => `${x.title}: ${x.url}`).join('\n')}` : ''].filter(Boolean).join('\n\n') };
  return { list, text: [`${head}:`, ...r.picks.map(one), r.others.length ? 'These would fit in place of one of them:' : '', ...r.others.map((e, i) => one(e, i + r.picks.length)), notes, 'Send .events more 1 for more about number 1. Look at the page before you go: times can change.'].filter(Boolean).join('\n\n') };
}

/** What was told to whom, for "only new". One line for each request of a person in a room. */
export class Told {
  private s: Store; private now: () => number;
  constructor(store: Store, now: () => number) { this.s = store; this.now = now; store.db.exec('CREATE TABLE IF NOT EXISTS home_told (user_id TEXT NOT NULL, request TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, request, key));'); }
  fresh(userId: string, request: string, l: Happening[]): Happening[] { const had = new Set(this.s.all<{ key: string }>('SELECT key FROM home_told WHERE user_id = ? AND request = ?', userId, request).map(r => r.key)); return l.filter(e => !had.has(sameEvent(e))); }
  told(userId: string, request: string, l: Happening[]) {
    for (const e of l) this.s.run('INSERT OR REPLACE INTO home_told (user_id, request, key, at) VALUES (?,?,?,?)', userId, request, sameEvent(e), this.now());
    this.s.run('DELETE FROM home_told WHERE at < ?', this.now() - 120 * DAY);
  }
  removeFor(userId: string) { this.s.run('DELETE FROM home_told WHERE user_id = ?', userId); }
}
