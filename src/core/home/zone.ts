// Times in a person's own time zone, and what comes after a time that repeats. Node knows the zones itself (Intl).
// An empty zone means the PC's own.

export type Wall = { y: number; mo: number; d: number; h: number; mi: number; wd: number };       // mo from 0, wd 0 is Sunday
const DAY = 86_400_000;
const formats = new Map<string, Intl.DateTimeFormat>();
const format = (zone: string) => { let f = formats.get(zone); if (!f) { f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }); formats.set(zone, f); } return f; };

/** What the clock on the wall says in a zone at this moment. */
export function wall(ms: number, zone = ''): Wall {
  if (!zone) { const d = new Date(ms); return { y: d.getFullYear(), mo: d.getMonth(), d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), wd: d.getDay() }; }
  const p: Record<string, number> = {}; for (const x of format(zone).formatToParts(ms)) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year, mo: p.month - 1, d: p.day, h: p.hour, mi: p.minute, wd: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
}
/** The moment a wall clock shows this. An hour the clocks skip becomes the hour after it; of an hour that comes twice, it is the first. */
export function moment(y: number, mo: number, d: number, h: number, mi: number, zone = ''): number {
  if (!zone) return new Date(y, mo, d, h, mi).getTime();
  const want = Date.UTC(y, mo, d, h, mi), off = (t: number) => { const w = wall(t, zone); return Date.UTC(w.y, w.mo, w.d, w.h, w.mi) - Math.floor(t / 60_000) * 60_000; };
  const before = want - off(want - DAY), after = want - off(want + DAY);
  return before === after || off(before) === want - before || off(after) !== want - after ? before : after;
}
/** Days counted in a row, so that "three days later" never depends on the clocks. */
export const dayNo = (y: number, mo: number, d: number) => Math.floor(Date.UTC(y, mo, d) / DAY);
export const fromDay = (n: number) => { const d = new Date(n * DAY); return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay() }; };
export const today = (ms: number, zone = '') => { const w = wall(ms, zone); return dayNo(w.y, w.mo, w.d); };
export const onDay = (n: number, minute: number, zone = '') => { const x = fromDay(n); return moment(x.y, x.mo, x.d, Math.floor(minute / 60), minute % 60, zone); };
export const monthDays = (y: number, mo: number) => new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();

const SHORT: Record<string, string> = { eastern: 'America/New_York', central: 'America/Chicago', mountain: 'America/Denver', arizona: 'America/Phoenix', pacific: 'America/Los_Angeles', alaska: 'America/Anchorage', hawaii: 'Pacific/Honolulu', utc: 'UTC' };
/** "central", "Central time", "america/chicago": the zone, or null. */
export function readZone(said: string): string | null {
  const t = said.slice(0, 60).trim().toLowerCase().replace(/[.!]+$/, '').replace(/ (?:standard |daylight )?time(?: ?zone)?$/, '').replace(/^us[ /]/, '').replace(/ /g, '_');
  if (Object.hasOwn(SHORT, t)) return SHORT[t];
  if (!/^[a-z]+(?:\/[a-z0-9_+-]+){1,2}$/.test(t)) return null;
  const known = Intl.supportedValuesOf('timeZone').find(z => z.toLowerCase() === t); if (known) return known;
  try { return new Intl.DateTimeFormat('en-US', { timeZone: t }).resolvedOptions().timeZone; } catch { return null; }
}
export const goodZone = (v: unknown): v is string => { if (v === '') return true; if (typeof v !== 'string' || v.length > 60 || !/^[A-Za-z]/.test(v)) return false; try { format(v); return true; } catch { return false; } };

// ---------- what repeats

/**
 * How a reminder repeats, as one word that is kept with it: none, daily, weekdays, weekly, monthly, "on:1,3,5" for chosen days of the
 * week (0 is Sunday), or every so many: "minutes:30", "hours:2", "days:3", "weeks:2", "months:2".
 */
const MOST: Record<string, [number, number]> = { minutes: [15, 1440], hours: [1, 168], days: [1, 366], weeks: [1, 52], months: [1, 24] };
export function goodRepeat(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 20) return false;
  if (['none', 'daily', 'weekdays', 'weekly', 'monthly'].includes(v)) return true;
  if (/^on:[0-6](?:,[0-6]){0,6}$/.test(v)) return new Set(v.slice(3).split(',')).size === v.slice(3).split(',').length;
  const m = /^(minutes|hours|days|weeks|months):(\d{1,4})$/.exec(v); return !!m && Number(m[2]) >= MOST[m[1]][0] && Number(m[2]) <= MOST[m[1]][1];
}
const parts = (repeat: string): { unit: string; n: number; days?: number[] } => {
  if (repeat === 'daily') return { unit: 'days', n: 1 }; if (repeat === 'weekly') return { unit: 'days', n: 7 }; if (repeat === 'monthly') return { unit: 'months', n: 1 };
  if (repeat === 'weekdays') return { unit: 'on', n: 1, days: [1, 2, 3, 4, 5] }; if (repeat.startsWith('on:')) return { unit: 'on', n: 1, days: repeat.slice(3).split(',').map(Number) };
  const [unit, n] = repeat.split(':'); return unit === 'weeks' ? { unit: 'days', n: Number(n) * 7 } : { unit, n: Number(n) };
};
/** The shortest time between two of them, for what must not come too often. */
export function shortest(repeat: string): number {
  const p = parts(repeat); if (p.unit !== 'on') return p.n * ({ minutes: 60_000, hours: 3_600_000, days: DAY, months: 28 * DAY } as Record<string, number>)[p.unit];
  const l = p.days!.toSorted((a, b) => a - b); return Math.min(...l.map((d, i) => (l[(i + 1) % l.length] - d + 7) % 7 || 7)) * DAY;
}

/** monthDay and minute: the day of the month and the minute of the day first asked for, so "the 31st" and "2:30" come back after a short month or a change of the clocks. */
export type Wanted = { monthDay?: number; minute?: number; zone?: string };
/** The next time after `now`. What is already in the past is skipped, so a PC that was off for a week reminds once, not seven times. */
export function nextTime(dueAt: number, repeat: string, now: number, w: Wanted = {}): number {
  const { unit, n, days } = parts(repeat), zone = w.zone ?? '', was = wall(dueAt, zone), minute = w.minute ?? was.h * 60 + was.mi, rest = dueAt % 60_000, first = dayNo(was.y, was.mo, was.d);
  if (unit === 'minutes' || unit === 'hours') { const step = n * (unit === 'hours' ? 3_600_000 : 60_000); return dueAt + step * Math.max(1, Math.floor((now - dueAt) / step) + 1); }
  // Counted in days on the calendar, not in hours, so that nine in the morning stays nine when the clocks change.
  const at = (day: number) => onDay(day, minute, zone) + rest, late = today(Math.max(now, dueAt), zone), after = Math.max(now, dueAt);
  if (unit === 'days') for (let k = Math.max(1, Math.floor((late - first) / n)); ; k++) { const t = at(first + k * n); if (t > after) return t; }
  if (unit === 'on') for (let day = Math.max(first + 1, late); ; day++) { if (!days!.includes(fromDay(day).wd)) continue; const t = at(day); if (t > after) return t; }
  const l = wall(after, zone);
  for (let k = Math.max(1, Math.floor(((l.y - was.y) * 12 + l.mo - was.mo) / n)); ; k++) { const m = was.mo + k * n, y = was.y + Math.floor(m / 12), mo = m % 12, t = at(dayNo(y, mo, Math.min(w.monthDay ?? was.d, monthDays(y, mo)))); if (t > after) return t; }
}

const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const list = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
/** "every Monday, Wednesday and Friday", "every other week", "every 3 days". */
export function sayRepeat(repeat: string): string {
  const old = ({ none: '', daily: 'every day', weekdays: 'every weekday', weekly: 'every week', monthly: 'every month', 'months:12': 'every year' } as Record<string, string>)[repeat]; if (old !== undefined) return old;
  if (repeat.startsWith('on:')) return `every ${list(repeat.slice(3).split(',').map(Number).sort((a, b) => ((a || 7) - (b || 7))).map(d => NAMES[d]))}`;
  const [unit, n] = repeat.split(':'), one = unit.slice(0, -1); return n === '1' ? `every ${one}` : n === '2' && !/^(?:hours|minutes)$/.test(unit) ? `every other ${one}` : `every ${n} ${unit}`;
}

// ---------- a word ahead of time

/** "days:1", "minutes:60": how long before. Whole days are days on the calendar. */
export function goodAhead(v: unknown): v is string { const m = typeof v === 'string' ? /^(minutes|days):(\d{1,5})$/.exec(v) : null; return !!m && Number(m[2]) > 0 && Number(m[2]) <= (m[1] === 'days' ? 28 : 40_320); }
export function aheadOf(dueAt: number, ahead: string, zone = ''): number { const [unit, n] = ahead.split(':'); if (unit === 'minutes') return dueAt - Number(n) * 60_000; const w = wall(dueAt, zone); return onDay(dayNo(w.y, w.mo, w.d) - Number(n), w.h * 60 + w.mi, zone); }
export function sayAhead(ahead: string): string {
  const [unit, x] = ahead.split(':'), n = Number(x), some = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  return unit === 'days' ? (n % 7 ? some(n, 'day') : some(n / 7, 'week')) : n % 60 ? some(n, 'minute') : some(n / 60, 'hour');
}
