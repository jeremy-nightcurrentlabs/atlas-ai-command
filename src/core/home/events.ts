// What is on near you: concerts, markets and the like, from the dates that pages about events put in themselves for search engines.
// No model takes part: a day and a place that are not on the page are never made up.
import { HomeError } from './search.ts';
import { entities, type Hit } from './research.ts';

export type Ask = { what: string; place: string; from: string; to: string; when: string };      // days as 2026-12-24
export type Happening = { name: string; day: string; time: string; until: string; place: string; town: string; url: string; price: string };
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

/** "jazz in Austin TX this weekend": what, where and which days. Without days it is the next seven. */
export function readEvents(input: string, now: number, home = ''): Ask {
  let s = ' ' + input.slice(0, 300).replace(/[\p{Cc}"<>]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[?.!]+$/, '') + ' ', from = 0, to = 6, when = 'in the next seven days';
  const d0 = new Date(now), today = d0.getDay(), ahead = (day: string) => (WEEK.findIndex(w => w.startsWith(day.toLowerCase().slice(0, 3))) - today + 7) % 7, monday = (n: number) => n <= (7 - today) % 7;      // is it still in this week?
  const away = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m, d) - Date.UTC(d0.getFullYear(), d0.getMonth(), d0.getDate())) / DAY), month = (w: string) => MONTH.findIndex(x => x.startsWith(w.toLowerCase().slice(0, 3)));
  const take = (re: string, use: (m: RegExpExecArray) => void) => { const m = new RegExp(`${re}(?= )`, 'i').exec(s); if (!m) return false; use(m); s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`; return true; };
  const date = (mo: string, d: string) => { const m = month(mo); let n = away(d0.getFullYear(), m, Number(d)); if (new Date(d0.getFullYear(), m, Number(d)).getMonth() !== m) throw new HomeError(400, 'That date does not exist.'); if (n < 0) n = away(d0.getFullYear() + 1, m, Number(d)); return n; };
  const until = (a: number, b: number, w: string) => { from = a; to = b < a ? a : b; when = w; }, day = (n: number) => dayWords(plus(now, n));
  take(`${LEAD}next (\\d{1,2}|${COUNT.slice(1).join('|')}) (days?|weeks?)`, m => { const n = Number(m[1]) || COUNT.indexOf(m[1].toLowerCase()); until(0, Math.max(1, Math.min(60, n * (/^w/i.test(m[2]) ? 7 : 1))) - 1, ''); when = `in the next ${to + 1} days`; })
  // On a Sunday "this weekend" is today.
  || take(`${LEAD}(next )?weekend`, m => { const next = !!m[1], sat = (6 - today + 7) % 7; if (today === 0) until(next ? 6 : 0, next ? 7 : 0, ''); else until(sat + (next ? 7 : 0), sat + (next ? 8 : 1), ''); when = next ? 'next weekend' : 'this weekend'; })
  || take(`${LEAD}(today|tonight|tomorrow)${PART}`, m => { const n = /tom/i.test(m[1]) ? 1 : 0; until(n, n, m[1].toLowerCase()); })
  || take(`${LEAD}(next )?week`, m => { const left = (7 - today) % 7; if (m[1]) until(left + 1, left + 7, 'next week'); else until(0, left, 'this week'); })
  || take(`${LEAD}(next )?month`, m => { const y = d0.getFullYear(), mo = d0.getMonth(); if (m[1]) until(away(y, mo + 1, 1), away(y, mo + 2, 0), 'next month'); else until(0, away(y, mo + 1, 0), 'this month'); })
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
  return { what: what.slice(0, 80), place: place.slice(0, 60), from: plus(now, from), to: plus(now, to), when };
}
export const queriesFor = (a: Ask): string[] => {
  const [y, m] = a.from.split('-').map(Number), month = new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  return [`${a.what ? a.what + ' ' : ''}events in ${a.place} ${/^(?:in|from|on) /.test(a.when) ? (a.from === a.to ? dayWords(a.from) : month) : `${a.when} ${month}`}`, `${a.what || 'things to do'} ${a.place} ${month} calendar tickets`];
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

/** The events a page tells search engines about (schema.org). */
export function pageEvents(html: string, page: string): Happening[] {
  const out: Happening[] = []; let looked = 0;
  const add = (v: any) => {
    const start = readDate(v.startDate), name = line(v.name); if (!start || !name || /Cancelled|Postponed/i.test(String(v.eventStatus ?? '')) || /OnlineEventAttendanceMode/.test(String(v.eventAttendanceMode ?? ''))) return;
    const l = ([] as any[]).concat(v.location ?? [])[0] ?? {}, ad = l.address ?? (typeof l === 'string' && l.includes(',') ? l : ''), town = typeof ad === 'string' ? line(ad) : line([ad.addressLocality, ad.addressRegion].filter(x => typeof x === 'string').join(', '));
    const offers = ([] as any[]).concat(v.offers ?? []), prices = offers.map(o => Number(o?.lowPrice ?? o?.price)).filter(n => Number.isFinite(n) && n >= 0), money = String(offers[0]?.priceCurrency ?? 'USD');
    let url = page; try { const u = new URL(String(v.url ?? ''), page); if (u.protocol === 'https:' && !u.username) url = u.href; } catch { /* the page itself */ }
    const end = readDate(v.endDate);
    out.push({ name, day: start.day, time: start.time, until: end && end.day > start.day ? end.day : '', place: typeof l === 'string' ? line(l, 100) : line(l.name, 100), town, url, price: !prices.length ? '' : Math.min(...prices) === 0 ? 'free' : money === 'USD' ? `from $${Math.min(...prices)}` : '' });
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
  if (!` ${there} `.includes(` ${town} `) || (state && its && its !== state)) return false;
  return true;
}
export async function whatsOn(a: Ask, d: { web: (q: string, s: AbortSignal) => Promise<Hit[]>; page: (u: string, s: AbortSignal) => Promise<{ url: string; html: string }> }, signal: AbortSignal): Promise<{ events: Happening[]; pages: Hit[] }> {
  const hits: Hit[] = []; let trouble: unknown = null, worked = false;
  for (const q of queriesFor(a)) { try { for (const h of await d.web(q, signal)) if (!hits.some(x => x.url === h.url)) hits.push(h); worked = true; } catch (e) { trouble = e; } }
  if (!worked) throw trouble;
  const events: Happening[] = [], queue = hits.slice(0, 12), { town } = townOf(a.place);
  await Promise.all(Array.from({ length: 4 }, async () => { for (let h; !signal.aborted && (h = queue.shift());) { try { const pg = await d.page(h.url, signal), local = ` ${plain(h.title + ' ' + h.url)} `.includes(` ${town} `); for (const e of pageEvents(pg.html, pg.url)) if (fitsEvent(e, a, local)) events.push(e); } catch { /* a page that cannot be read says nothing */ } } }));
  if (signal.aborted) throw new HomeError(409, 'Stopped.');
  const seen = new Set<string>(), one = events.sort((x, y) => (x.day + (x.time ? '0' : '1')).localeCompare(y.day + (y.time ? '0' : '1'))).filter(e => { const k = plain(e.name).slice(0, 40) + e.day; if (seen.has(k)) return false; seen.add(k); return true; });
  return { events: one, pages: hits.slice(0, 4) };
}
export function sayEvents(a: Ask, got: { events: Happening[]; pages: Hit[] }, most = 12): string {
  const what = `${a.what || 'Events'} in ${a.place} ${a.when} (${dayWords(a.from)}${a.to === a.from ? '' : ` to ${dayWords(a.to)}`})`, pages = got.pages.length ? `Pages to look at yourself:\n${got.pages.map(p => `${p.title}: ${p.url}`).join('\n')}` : '';
  if (!got.events.length) return `${what}: I found no event with a date I could check.${pages ? `\n\n${pages}` : ''}`;
  let day = ''; const out: string[] = [`${what}:`];
  for (const e of got.events.slice(0, most)) { const d = e.day < a.from ? 'Already going on' : dayWords(e.day); if (d !== day) { day = d; out.push('', d); } out.push(`${e.name}${e.time && e.day >= a.from ? `, ${e.time}` : ''}${e.until ? `, until ${dayWords(e.until)}` : ''}${e.place ? `, ${e.place}` : ''}${e.price ? `, ${e.price}` : ''}\n${e.url}`); }
  if (got.events.length > most) out.push('', `And ${got.events.length - most} more. Ask for one day, or say what you like, to see less.`);
  return out.join('\n') + (pages && got.events.length < 4 ? `\n\n${pages}` : '');
}
