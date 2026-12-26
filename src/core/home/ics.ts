// Reads a calendar file (.ics, RFC 5545) without a package: which events fall into a stretch of time.
//
// A calendar may hold entries of strangers, such as invitations. So nothing here throws on odd input, and rules that
// never end, or never fit any day, run out of steps instead of time. What could not be read is counted, never hidden.
//
// "Wall" is a time as a clock on the wall shows it, kept as if it were world time. Repeats are counted on the wall, so
// nine in the morning stays nine when the clocks change. Only then it becomes a moment.
import { clean } from '../github.ts';

const DAY = 86_400_000, WEEK = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const STEPS = 1_500_000, MOST_EVENTS = 40_000, MOST_DATES = 5000, MOST_FOUND = 20_000, LONGEST = 366 * DAY;

type Line = { name: string; set: Record<string, string>; value: string; cut?: boolean };
type Time = { wall: number; zone: string; day: boolean };          // zone: '' is this PC's own time
type Rule = { freq: string; every: number; count: number; until: Time | null; by: { n: number; d: number }[]; monthDays: number[]; months: number[]; pos: number[]; first: number };
type Observance = { from: number; rule: Rule | null; before: number; after: number };
type Raw = { uid: string; title: string; place: string; start: Time; end: Time | null; length: number; off: boolean; rule: Rule | null; except: Time[]; more: Time[]; instead: Time | null; seq: number; strange: boolean; always: boolean };
/** start and end are moments. For a whole-day entry they are the midnights of this PC around its days. */
export type Entry = { uid: string; title: string; place: string; start: number; end: number; day: boolean };
export type Calendar = { events: Raw[]; zones: Map<string, Observance[]>; left: number; changed: Map<string, Raw[]>; offsets: Map<string, number>; work: { left: number } };

// ---------- time zones

const WINDOWS: Record<string, string> = { 'eastern standard time': 'America/New_York', 'us eastern standard time': 'America/Indiana/Indianapolis', 'central standard time': 'America/Chicago', 'mountain standard time': 'America/Denver', 'us mountain standard time': 'America/Phoenix', 'pacific standard time': 'America/Los_Angeles', 'alaskan standard time': 'America/Anchorage', 'hawaiian standard time': 'Pacific/Honolulu', 'atlantic standard time': 'America/Halifax', 'gmt standard time': 'Europe/London', 'w. europe standard time': 'Europe/Berlin', 'romance standard time': 'Europe/Paris', 'central europe standard time': 'Europe/Budapest', 'central european standard time': 'Europe/Warsaw', 'e. europe standard time': 'Europe/Chisinau', 'fle standard time': 'Europe/Kyiv', 'gtb standard time': 'Europe/Bucharest', 'india standard time': 'Asia/Kolkata', 'china standard time': 'Asia/Shanghai', 'tokyo standard time': 'Asia/Tokyo', 'aus eastern standard time': 'Australia/Sydney', utc: 'UTC' };
const clocks = new Map<string, Intl.DateTimeFormat | null>(), known = new Map<string, number>();
function clock(zone: string): Intl.DateTimeFormat | null {
  if (!clocks.has(zone)) {
    if (clocks.size > 300) clocks.clear();
    let c: Intl.DateTimeFormat | null = null;
    try { c = new Intl.DateTimeFormat('en-US', { ...(zone ? { timeZone: zone } : {}), hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short' }); } catch { /* no such zone */ }
    clocks.set(zone, c);
  }
  return clocks.get(zone)!;
}
/** The name this PC knows a zone by, or null. */
function zoneName(said: string): string | null {
  const s = said.trim().replace(/^"|"$/g, '').slice(0, 200); if (!s) return '';
  const p = s.split('/').filter(Boolean);
  for (const x of [WINDOWS[s.toLowerCase()], s, p.slice(-3).join('/'), p.slice(-2).join('/')]) if (x && (x === 'UTC' || x.includes('/')) && clock(x)) return x;
  return /^(?:utc|gmt|z|etc\/utc)$/i.test(s) ? 'UTC' : null;
}
/** How far the clocks of a zone are ahead of world time at a moment. */
function ahead(zone: string, at: number, c: Calendar): number {
  if (zone === 'UTC') return 0;
  const own = c.zones.get(zone);
  if (own) {
    const key = `${zone} ${Math.floor(at / 900_000)}`, had = c.offsets.get(key); if (had !== undefined) return had;
    let best = -Infinity, off = own[0]?.before ?? 0;
    for (const o of own) { const wall = at + o.before, on = o.rule ? lastOf(o, wall, c) : o.from <= wall ? o.from : null; if (on !== null && on - o.before > best) { best = on - o.before; off = o.after; } }
    if (c.offsets.size > 50_000) c.offsets.clear(); c.offsets.set(key, off); return off;
  }
  if (!zone) return -new Date(at).getTimezoneOffset() * 60_000;
  const key = `${zone} ${Math.floor(at / 900_000)}`; let v = known.get(key);
  if (v === undefined) {
    const f = clock(zone); if (!f || !Number.isFinite(at)) return 0;
    const t = Math.floor(at / 900_000) * 900_000, p: Record<string, number> = {}; for (const x of f.formatToParts(t)) p[x.type] = Number(x.value);
    v = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
    if (known.size > 50_000) known.clear(); known.set(key, v);
  }
  return v;
}
/** The last change of the clocks that a rule of a calendar's own zone names, up to a wall time. */
function lastOf(o: Observance, wall: number, c: Calendar): number | null {
  if (wall < o.from) return null;
  let last = o.from; for (const w of repeats({ wall: o.from, zone: 'UTC', day: false }, o.rule!, wall - 400 * DAY, wall, c, c.work)) if (w <= wall && w > last) last = w;
  return last;
}
/** A wall time as a moment. An hour that comes twice is its first, and one that is left out counts on from before the change. */
function moment(t: { wall: number; zone: string }, c: Calendar): number {
  const a = ahead(t.zone, t.wall - ahead(t.zone, t.wall, c) - DAY, c), b = ahead(t.zone, t.wall - a + DAY, c);
  if (ahead(t.zone, t.wall - a, c) === a) return t.wall - a;
  return ahead(t.zone, t.wall - b, c) === b ? t.wall - b : t.wall - a;
}
/** Midnight of this PC on a day that is kept as a wall time. */
const midnight = (wall: number) => { const d = new Date(wall); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime(); };
const at = (t: Time, c: Calendar) => (t.day ? midnight(t.wall) : moment(t, c));

// ---------- the file as lines and entries

function lines(text: string): Line[] {
  const out: Line[] = [];
  for (const whole of text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n')) {
    const l = whole.slice(0, 200_000); if (!l) continue;
    // Settings may hold a colon inside quotes.
    let i = 0, quoted = false; const cuts: number[] = [];
    for (; i < l.length; i++) { const ch = l[i]; if (ch === '"') quoted = !quoted; else if (!quoted && ch === ';') cuts.push(i); else if (!quoted && ch === ':') break; }
    if (i >= l.length || cuts.length > 50) continue;
    const set: Record<string, string> = Object.create(null);
    cuts.forEach((s, n) => { const p = l.slice(s + 1, cuts[n + 1] ?? i), e = p.indexOf('='); if (e > 0) set[p.slice(0, e).toUpperCase()] = p.slice(e + 1).replace(/^"|"$/g, ''); });
    out.push({ name: l.slice(0, cuts[0] ?? i).toUpperCase(), set, value: l.slice(i + 1), ...(l.length < whole.length ? { cut: true } : {}) });
  }
  return out;
}
const words = (v: string, max: number) => clean(v.slice(0, max * 4).replace(/\\n/gi, ' ').replace(/\\([\\;,])/g, '$1'), max * 4).replace(/\s+/g, ' ').trim().slice(0, max);

function readTime(v: string, zone: string): Time | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v.trim()); if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? 0, m[5] ?? 0, m[6] ?? 0].map(Number);
  if (y < 1600 || mo < 1 || mo > 12 || d < 1 || h > 23 || mi > 59 || s > 60 || new Date(Date.UTC(y, mo, 0)).getUTCDate() < d) return null;
  return { wall: Date.UTC(y, mo - 1, d, h, mi, Math.min(s, 59)), zone: m[4] === undefined ? '' : m[7] ? 'UTC' : zone, day: m[4] === undefined };
}
function readLength(v: string): number | null {
  const m = /^([+-])?P(?:(\d{1,4})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,6})H)?(?:(\d{1,7})M)?(?:(\d{1,8})S)?)?$/.exec(v.trim()); if (!m || m[1] === '-') return null;
  return ((Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 86_400 + Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) * 1000;
}
/** null: a rule that is not understood in full. It is never followed by half. */
function readRule(v: string, zone: string): Rule | null {
  const p: Record<string, string> = Object.create(null); for (const x of v.trim().toUpperCase().slice(0, 2000).split(';')) { const i = x.indexOf('='); if (i > 0) p[x.slice(0, i)] = x.slice(i + 1); }
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(p.FREQ) || Object.keys(p).some(k => !['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'WKST'].includes(k) && !k.startsWith('X-'))) return null;
  let bad = false;
  const list = (k: string, max: number, below = true) => (p[k] ?? '').split(',').filter(Boolean).slice(0, 400).map(x => { const n = /^[+-]?\d{1,3}$/.test(x) ? Number(x) : 0; if (!n || Math.abs(n) > max || (n < 0 && !below)) bad = true; return n; });
  const one = (k: string, usual: number) => { if (p[k] === undefined) return usual; if (!/^\d{1,6}$/.test(p[k]) || !Number(p[k])) bad = true; return Number(p[k]); };
  const by = (p.BYDAY ?? '').split(',').filter(Boolean).slice(0, 400).map(x => { const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x); if (!m || (m[1] && !Number(m[1]))) { bad = true; return { n: 0, d: 0 }; } return { n: Number(m[1] ?? 0), d: WEEK.indexOf(m[2]) }; });
  const until = p.UNTIL === undefined ? null : readTime(p.UNTIL, zone); if (p.UNTIL !== undefined && !until) bad = true;
  if (p.WKST !== undefined && !WEEK.includes(p.WKST)) bad = true;
  const r: Rule = { freq: p.FREQ, every: one('INTERVAL', 1), count: one('COUNT', 0), until, by, monthDays: list('BYMONTHDAY', 31), months: list('BYMONTH', 12, false), pos: list('BYSETPOS', 366), first: p.WKST ? WEEK.indexOf(p.WKST) : 1 };
  return bad ? null : r;
}

/** Reads the file, or null when it is none. */
export function readCalendar(text: string): Calendar | null {
  if (!/^\ufeff?\s*BEGIN:VCALENDAR/i.test(text.slice(0, 200))) return null;
  const c: Calendar = { events: [], zones: new Map(), left: 0, changed: new Map(), offsets: new Map(), work: { left: STEPS } }, blocks: Line[][] = [], zoned: Line[][] = [];
  // A piece inside an event, such as an alarm, has dates of its own that are not the event's.
  let now: Line[] | null = null, deep = 0;
  for (const l of lines(text)) {
    const what = l.value.trim().toUpperCase();
    if (!now) { if (l.name === 'BEGIN' && (what === 'VEVENT' || what === 'VTIMEZONE')) { now = [{ ...l, value: what }]; deep = 0; } continue; }
    if (l.name === 'BEGIN') deep++;
    if (l.name === 'END' && !deep) { if (now[0].value === 'VEVENT') { if (blocks.length < MOST_EVENTS) blocks.push(now); else c.left++; } else if (zoned.length < 200) zoned.push(now); now = null; continue; }
    if (now[0].value === 'VTIMEZONE' || !deep) now.push(l);
    if (l.name === 'END') deep--;
  }
  if (now) c.left++;                                    // the file broke off in the middle
  for (const b of zoned) {
    const id = b.find(l => l.name === 'TZID')?.value.trim() ?? ''; if (!id || zoneName(id) !== null) continue;
    const list: Observance[] = []; let o: Line[] | null = null;
    for (const l of b.slice(1)) {
      if (l.name === 'BEGIN') { o = []; continue; }
      if (l.name === 'END' && o) {
        const get = (n: string) => o!.find(x => x.name === n)?.value ?? '', off = (v: string) => { const m = /^([+-])(\d{2})(\d{2})(\d{2})?$/.exec(v.trim()); return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4] ?? 0)) * 1000 : null; };
        const from = readTime(get('DTSTART'), 'UTC'), before = off(get('TZOFFSETFROM')), after = off(get('TZOFFSETTO')), rule = get('RRULE') ? readRule(get('RRULE'), 'UTC') : null;
        if (from && before !== null && after !== null && list.length < 200) list.push({ from: from.wall, before, after, rule });
        o = null; continue;
      }
      o?.push(l);
    }
    if (list.length) c.zones.set(id, list);
  }
  const newest = new Map<string, Raw>();
  for (const b of blocks) {
    let strange = b.some(l => l.cut && /^(?:EXDATE|RDATE|RRULE)$/.test(l.name));
    const get = (n: string) => b.find(l => l.name === n), zone = (l: Line) => { const id = l.set.TZID ?? ''; if (!id) return ''; if (c.zones.has(id)) return id; const z = zoneName(id); if (z === null) { strange = true; return ''; } return z; };
    const time = (n: string) => { const l = get(n); return l ? readTime(l.value, zone(l)) : null; };
    const many = (n: string) => { const out: Time[] = []; for (const l of b) if (l.name === n) { const z = zone(l); for (const v of l.value.split(',')) { const t = out.length < MOST_DATES ? readTime(v.split('/')[0], z) : null; if (t) out.push(t); else strange = true; } } return out; };
    const start = time('DTSTART'); if (!start) { c.left++; continue; }
    const end = time('DTEND'), said = get('DURATION') ? readLength(get('DURATION')!.value) : null, ruled = b.filter(l => l.name === 'RRULE'), rule = ruled.length === 1 ? readRule(ruled[0].value, start.zone) : null, instead = time('RECURRENCE-ID');
    if (ruled.length && !rule) strange = true;
    const always = ruled.length > 0 || !!get('EXRULE') || !!get('RECURRENCE-ID')?.set.RANGE;
    if (get('EXRULE') || get('RECURRENCE-ID')?.set.RANGE || (get('RECURRENCE-ID') && !instead)) strange = true;
    // Between two time zones the clocks on the wall can be wrong by a day. The exact length is worked out when it is needed.
    const length = end ? end.wall - start.wall : said ?? (start.day ? DAY : 0);
    const e: Raw = { uid: (get('UID')?.value ?? '').trim().slice(0, 500), title: words(get('SUMMARY')?.value ?? '', 200) || '(no title)', place: words(get('LOCATION')?.value ?? '', 120), start, end: start.day ? null : end, length: Math.max(start.day ? DAY : 0, length), off: /^CANCELLED$/i.test(get('STATUS')?.value.trim() ?? ''), rule, except: many('EXDATE'), more: many('RDATE'), instead, seq: Number(/^\d{1,9}/.exec(get('SEQUENCE')?.value.trim() ?? '')?.[0] ?? 0), strange, always };
    const key = e.uid ? `${e.uid} ${instead ? `${instead.wall} ${instead.zone}` : ''}` : `? ${newest.size}`, had = newest.get(key);
    if (!had || e.seq >= had.seq) newest.set(key, e);
  }
  c.events = [...newest.values()];
  for (const e of c.events) if (e.instead && e.uid) { const l = c.changed.get(e.uid); if (l) l.push(e); else c.changed.set(e.uid, [e]); }
  return c;
}

// ---------- repeats

/** The wall times a rule names between two others, oldest first. */
function* repeats(head: Time, r: Rule, from: number, to: number, c: Calendar, budget: { left: number }): Generator<number> {
  const start = head.wall;
  const s = new Date(start), clockOf = start - Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()), first = start - clockOf, y0 = s.getUTCFullYear(), m0 = s.getUTCMonth(), d0 = s.getUTCDate();
  const until = !r.until ? Infinity : r.until.day || head.day ? Math.floor(r.until.wall / DAY) * DAY + DAY - 1 : r.until.zone === 'UTC' ? r.until.wall + ahead(head.zone, r.until.wall, c) : r.until.wall, end = Math.min(to, until);
  const weekday = (t: number) => (Math.floor(t / DAY) % 7 + 11) % 7, inMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const months = new Set(r.months), monthDays = new Set(r.monthDays);
  const onDay = (t: number) => { const d = new Date(t), dd = d.getUTCDate(); return monthDays.has(dd) || monthDays.has(dd - inMonth(d.getUTCFullYear(), d.getUTCMonth()) - 1); };
  /** The days "1MO", "-1FR" or "every TU" between two days. */
  const named = (a: number, b: number): number[] => { const out: number[] = []; for (const { n, d } of r.by) { const f = a + ((d - weekday(a) + 7) % 7) * DAY, l = b - ((weekday(b) - d + 7) % 7) * DAY; if (!n) for (let t = f; t <= b; t += 7 * DAY) out.push(t); else { const t = n > 0 ? f + (n - 1) * 7 * DAY : l + (n + 1) * 7 * DAY; if (t >= a && t <= b) out.push(t); } } return out; };
  const month = (y: number, m: number): number[] => {
    const a = Date.UTC(y, m, 1), b = Date.UTC(y, m, inMonth(y, m));
    if (r.by.length) return named(a, b).filter(t => !monthDays.size || onDay(t));
    if (!monthDays.size) return d0 <= inMonth(y, m) ? [a + (d0 - 1) * DAY] : [];
    return Array.from({ length: inMonth(y, m) }, (_, i) => a + i * DAY).filter(onDay);
  };
  const week0 = first - ((weekday(first) - r.first + 7) % 7) * DAY;
  // Without a count nothing has to be counted, so years that are over are skipped.
  const skip = (unit: number) => (r.count || from <= start ? 0 : Math.max(0, Math.floor((from - start) / (unit * r.every)) - 1));
  let k = r.freq === 'DAILY' ? skip(DAY) : r.freq === 'WEEKLY' ? skip(7 * DAY) : r.freq === 'MONTHLY' ? skip(31 * DAY) : skip(366 * DAY), n = 0;
  if (k === 0) { n = 1; if (start <= until) yield start; if (r.count === 1) return; }      // the event itself is always the first
  for (let i = 0; i < 200_000; i++, k++) {
    let set: number[], base: number;
    if (r.freq === 'DAILY') { base = first + k * r.every * DAY; set = (!months.size || months.has(new Date(base).getUTCMonth() + 1)) && (!monthDays.size || onDay(base)) && (!r.by.length || r.by.some(x => x.d === weekday(base))) ? [base] : []; }
    else if (r.freq === 'WEEKLY') { base = week0 + k * r.every * 7 * DAY; set = (r.by.length ? r.by.map(x => base + ((x.d - r.first + 7) % 7) * DAY) : [base + ((weekday(first) - r.first + 7) % 7) * DAY]).filter(t => (!months.size || months.has(new Date(t).getUTCMonth() + 1)) && (!monthDays.size || onDay(t))); }
    else if (r.freq === 'MONTHLY') { base = Date.UTC(y0, m0 + k * r.every, 1); const d = new Date(base); set = !months.size || months.has(d.getUTCMonth() + 1) ? month(d.getUTCFullYear(), d.getUTCMonth()) : []; }
    else {
      const y = y0 + k * r.every; base = Date.UTC(y, 0, 1); if (y > 9000) return;
      if (months.size) set = [...months].flatMap(m => month(y, m - 1));
      else if (monthDays.size) set = Array.from({ length: 12 }, (_, m) => month(y, m)).flat();
      else if (r.by.length) set = named(base, Date.UTC(y, 11, 31));
      else set = d0 <= inMonth(y, m0) ? [Date.UTC(y, m0, d0)] : [];
    }
    if ((budget.left -= 1 + set.length) < 0) return;
    if (!(base <= end)) return;
    set = [...new Set(set)].sort((a, b) => a - b);
    if (r.pos.length) set = [...new Set(r.pos.map(p => set[p > 0 ? p - 1 : set.length + p]))].filter(x => x !== undefined).sort((a, b) => a - b);
    for (const d of set) {
      const t = d + clockOf; if (t <= start) continue;
      if (t > end || (r.count && ++n > r.count)) return;
      yield t;
    }
  }
}

/** All entries that touch the time between two moments, soonest first. odd: entries that are missing or may be at a wrong time. */
export function between(c: Calendar, from: number, to: number): { entries: Entry[]; odd: number } {
  const out: Entry[] = [], budget = { left: STEPS }; let odd = c.left;
  const add = (e: Raw, t: Time) => {
    if (e.end) { e.length = Math.max(0, at(e.end, c) - at(e.start, c)); e.end = null; }
    const start = at(t, c), end = t.day ? midnight(t.wall + Math.max(DAY, e.length)) : start + e.length;
    if (start < to && (end > from || (end === start && start >= from)) && out.length < MOST_FOUND) out.push({ uid: e.uid, title: e.title, place: e.place, start, end, day: t.day });
  };
  const gone = new Set(c.events.filter(e => e.off && !e.instead && e.uid).map(e => e.uid));
  for (const e of c.events) {
    if (e.off || gone.has(e.uid)) continue;
    if (e.strange && (e.always || e.more.length || Math.abs(e.start.wall - from) < to - from + e.length + 2 * DAY)) odd++;
    if (e.instead || (!e.rule && !e.more.length)) { if (e.start.wall < to + 2 * DAY && e.start.wall + e.length > from - 2 * DAY) add(e, e.start); continue; }
    if (budget.left < 0) { odd++; continue; }
    // What was moved or called off by itself is told by its own entry.
    const not = new Set<number>(), notDay = new Set<number>();
    const seen = new Set<number>(), look = Math.min(e.length, LONGEST) + 2 * DAY, close = (t: Time) => t.wall > from - look - 2 * DAY && t.wall < to + 4 * DAY;
    for (const x of [...e.except, ...(c.changed.get(e.uid) ?? []).map(y => y.instead!)]) if (close(x)) { if (x.day && !e.start.day) notDay.add(x.wall); else not.add(e.start.day ? Math.floor(x.wall / DAY) * DAY : at(x, c)); }
    const put = (t: Time) => { const id = t.day ? t.wall : at(t, c); if (seen.has(id) || not.has(id) || notDay.has(Math.floor(t.wall / DAY) * DAY)) return; seen.add(id); add(e, t); };
    if (e.rule) { for (const wall of repeats(e.start, e.rule, from - look, to + 2 * DAY, c, budget)) if (wall >= from - look) put({ ...e.start, wall }); }
    else put(e.start);
    for (const t of e.more) if (t.day === e.start.day && close(t)) put(t);
    if (budget.left < 0) odd++;
  }
  if (c.work.left < 0) { odd++; c.work.left = STEPS; }
  return { entries: out.sort((a, b) => a.start - b.start || a.end - b.end || a.title.localeCompare(b.title)), odd };
}
