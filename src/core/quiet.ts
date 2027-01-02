// Quiet hours: one setting for the whole of Atlas, kept on this PC and by the clock of this PC.
//
// Meanwhile the phones of the owner are told of finished work, the summary of the day and what Atlas keeps an eye on only when the
// quiet ends (phones.ts). Questions come without a sound. Reminders come as always, because a person chose that very minute.
// The screens of this PC read nothing aloud by themselves but reminders (parts/voice.ts).
import type { Store } from './store.ts';
import { onDay, today, wall } from './home/zone.ts';

export type Quiet = { on: boolean; from: string; until: string };
class QuietError extends Error { status = 400; }

const KEY = 'quiet.hours', START: Quiet = { on: false, from: '22:00', until: '07:00' };
const good = (v: unknown): v is string => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export function quietHours(store: Store): Quiet {
  const s = store.getSetting<any>(KEY, null), from = good(s?.from) ? s.from : START.from, until = good(s?.until) ? s.until : START.until;
  return { on: s?.on === true && from !== until, from, until };
}
/** Changes only what is given. The store writes it into the list of changes. */
export function setQuiet(store: Store, v: any): Quiet {
  const next = quietHours(store);
  if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.keys(v).length || Object.keys(v).some(k => !Object.hasOwn(START, k))) throw new QuietError('Nothing to change.');
  if (v.on !== undefined) { if (typeof v.on !== 'boolean') throw new QuietError('Yes or no is needed.'); next.on = v.on; }
  for (const k of ['from', 'until'] as const) if (v[k] !== undefined) { if (!good(v[k])) throw new QuietError('Give the time like 22:00.'); next[k] = v[k]; }
  if (next.from === next.until) throw new QuietError('Quiet hours need two different times.');
  store.setSetting(KEY, next); return next;
}
/** When the quiet that holds at this moment ends, or 0 when it is not quiet. */
export function quietEnd(q: Quiet, now: number): number {
  if (!q.on) return 0;
  const w = wall(now), m = w.h * 60 + w.mi, a = minutes(q.from), z = minutes(q.until), night = a > z;
  if (night ? m < a && m >= z : m < a || m >= z) return 0;
  // An hour that the clocks skip or repeat must not make this a moment that has passed.
  return Math.max(onDay(today(now) + (night && m >= a ? 1 : 0), z), now + 1000);
}
