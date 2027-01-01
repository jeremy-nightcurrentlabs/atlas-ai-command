// Reminders and scheduled requests: something a person asked to be told, or asked a brain to do, at a set time.
//
// A reminder's text IS kept in the database until the reminder is deleted: that is its whole purpose.
// (Everything else people ask is wiped once answered.) The answer a brain gives to a scheduled
// request is never stored.
import crypto from 'node:crypto';
import type { Store } from './store.ts';
import { aheadOf, goodAhead, goodRepeat, goodZone, moment, nextTime, sayAhead, shortest, wall } from './home/zone.ts';

/** none, daily, weekdays, weekly, monthly, or one of the finer ones that home/zone.ts knows, such as "on:1,3,5" and "weeks:2". */
export type Repeat = string;
export type ReminderKind = 'remind' | 'ask';
export type Reminder = {
  id: string; userId: string; kind: ReminderKind; text: string; dueAt: number; repeat: Repeat;
  space: string; brainId: string | null; createdAt: number; lastFiredAt: number | null; done: boolean; paused: boolean;
  until: number | null;          // no repeat after this moment
  times: number | null;          // how many more times it is told, this one included
  ahead: string | null;          // told a first time this long before, for example "minutes:60" or "days:1"
  forId: string | null;          // another person it is for, or 'room' for everyone in the room. null: the one who made it
  zone: string;                  // the time zone its time was given in. '': the PC's own
};
/** One reminder that has just come due. `dueAt` is the time it was meant for. early: this is the word ahead of time. */
export type Due = { reminder: Reminder; late: boolean; dueAt: number; early?: boolean };

/** One that was told. */
export type Told = { id: string; userId: string; kind: string; text: string; space: string; late: boolean; dueAt: number; at: number; early?: boolean; forId?: string };
export const MOST_TOLD = 50;

class ReminderError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const MAX_TEXT = 2000;
const MAX_OPEN = 200;                          // open reminders per person
const MAX_AHEAD = 5 * 366 * 86_400_000;        // five years
const LATE_AFTER = 60_000;                     // a reminder delivered more than a minute after its time is called late
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n: number) => String(n).padStart(2, '0');

/** "Thursday 24 December 2026 at 09:00", in the PC's own time or in the zone given. */
export function plainWhen(ms: number, zone = ''): string {
  const d = wall(ms, zone);
  return `${DAYS[d.wd]} ${d.d} ${MONTHS[d.mo]} ${d.y} at ${two(d.h)}:${two(d.mi)}`;
}
/** "2026-12-24T09:00", in the PC's own time or in the zone given. */
export function localIso(ms: number, zone = ''): string {
  const d = wall(ms, zone);
  return `${d.y}-${two(d.mo + 1)}-${two(d.d)}T${two(d.h)}:${two(d.mi)}`;
}
/** Reads a local date and time such as "2026-12-24T09:00" (a date alone means 9 in the morning). No time zone may be given. */
export function parseLocal(v: unknown, zone = ''): number {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v.trim()) : null;
  if (!m) throw new ReminderError(400, 'Give the time like 2026-12-24T09:00, in this PC\'s own time, with no time zone after it.');
  const [y, mo, day, h, mi, s] = [m[1], m[2], m[3], m[4] ?? '09', m[5] ?? '00', m[6] ?? '00'].map(Number);
  if (zone) {
    const t = moment(y, mo - 1, day, h, mi, zone), w = wall(t, zone);
    if (mo < 1 || mo > 12 || w.y !== y || w.mo !== mo - 1 || w.d !== day || w.h !== h || w.mi !== mi) throw new ReminderError(400, 'That date or time does not exist.');
    return t + s * 1000;
  }
  const d = new Date(y, mo - 1, day, h, mi, s);
  // A date that does not exist (30 February, 25 o'clock) would quietly roll over to another day: refuse it instead.
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== day || d.getHours() !== h || d.getMinutes() !== mi) throw new ReminderError(400, 'That date or time does not exist.');
  return d.getTime();
}

/**
 * The next time a repeating reminder is due after `now`. Every occurrence already in the past is
 * skipped, so a PC that was off for a week reminds once, not seven times.
 * `monthDay` is the day of the month first asked for, so "the 31st" stays the 31st after a short month.
 */
export function nextDue(dueAt: number, repeat: Repeat, now: number, monthDay?: number, minute?: number, zone = ''): number { return nextTime(dueAt, repeat, now, { monthDay, minute, zone }); }

type Deps = { store: Store; now?: () => number };

export class Reminders {
  private s: Store;
  now: () => number;
  private timer: NodeJS.Timeout | null = null;
  private first: NodeJS.Timeout | null = null;
  private startedAt: number;           // anything due before this came due while Atlas was off
  private onDue: (d: Due) => void = () => {};

  constructor(d: Deps) {
    this.s = d.store; this.now = d.now ?? Date.now; this.startedAt = this.now();
    this.s.db.exec(`CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, due_at INTEGER NOT NULL,
      repeat TEXT NOT NULL, space TEXT NOT NULL, brain_id TEXT, created_at INTEGER NOT NULL, last_fired_at INTEGER,
      done INTEGER NOT NULL DEFAULT 0, month_day INTEGER);
      CREATE INDEX IF NOT EXISTS reminders_due ON reminders(done, due_at);
      CREATE TABLE IF NOT EXISTS reminders_told (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL, space TEXT NOT NULL, late INTEGER NOT NULL, due_at INTEGER NOT NULL, at INTEGER NOT NULL, early INTEGER NOT NULL, for_id TEXT);`);
    if (!this.s.all<{ name: string }>('PRAGMA table_info(reminders)').some(c => c.name === 'paused')) this.s.db.exec('ALTER TABLE reminders ADD COLUMN paused INTEGER NOT NULL DEFAULT 0');
    // Added later: an end, a word ahead of time, whom it is for, and the zone and time of day it was asked for in.
    const has = new Set(this.s.all<{ name: string }>('PRAGMA table_info(reminders)').map(c => c.name));
    for (const [name, kind] of [['until_at', 'INTEGER'], ['times_left', 'INTEGER'], ['ahead', 'TEXT'], ['ahead_at', 'INTEGER'], ['for_id', 'TEXT'], ['zone', "TEXT NOT NULL DEFAULT ''"], ['day_minute', 'INTEGER']]) if (!has.has(name)) this.s.db.exec(`ALTER TABLE reminders ADD COLUMN ${name} ${kind}`);
  }

  private row(r: any): Reminder {
    return { id: r.id, userId: r.user_id, kind: r.kind === 'ask' ? 'ask' : 'remind', text: r.text, dueAt: r.due_at, repeat: goodRepeat(r.repeat) ? r.repeat : 'none',
      space: r.space, brainId: r.brain_id ?? null, createdAt: r.created_at, lastFiredAt: r.last_fired_at ?? null, done: !!r.done, paused: !!r.paused,
      until: r.until_at ?? null, times: r.times_left ?? null, ahead: goodAhead(r.ahead) ? r.ahead : null, forId: r.for_id ?? null, zone: goodZone(r.zone) ? r.zone : '' };
  }

  // ---------- checking what arrives from a screen or a brain

  private text(v: unknown): string {
    if (typeof v !== 'string' || !v.trim()) throw new ReminderError(400, 'A reminder needs some words saying what it is about.');
    if (v.length > MAX_TEXT) throw new ReminderError(400, `A reminder can be up to ${MAX_TEXT} letters long.`);
    return v.trim();
  }
  private repeat(v: unknown): Repeat {
    if (v === undefined || v === null || v === '') return 'none';
    if (!goodRepeat(v)) throw new ReminderError(400, 'A reminder can repeat daily, on weekdays, weekly or monthly, or not at all.');
    return v;
  }
  /** The time asked for: `when` (local date and time), `inMinutes`, or `dueAt` (a moment as a number, from a screen). */
  private due(b: any, zone = ''): number {
    const given = ['when', 'inMinutes', 'dueAt'].filter(k => b?.[k] !== undefined && b?.[k] !== null);
    if (given.length !== 1) throw new ReminderError(400, 'Say when: either a date and time, or a number of minutes from now.');
    let at: number;
    if (given[0] === 'when') at = parseLocal(b.when, zone);
    else if (given[0] === 'inMinutes') {
      if (typeof b.inMinutes !== 'number' || !Number.isFinite(b.inMinutes) || b.inMinutes <= 0) throw new ReminderError(400, 'The number of minutes must be more than zero.');
      at = this.now() + Math.round(b.inMinutes * 60_000);
    } else {
      if (!Number.isInteger(b.dueAt)) throw new ReminderError(400, 'That is not a time.');
      at = b.dueAt;
    }
    if (at <= this.now()) throw new ReminderError(400, `That time (${plainWhen(at, zone)}) has already passed. It is now ${plainWhen(this.now(), zone)}.`);
    if (at > this.now() + MAX_AHEAD) throw new ReminderError(400, 'A reminder can be set up to five years ahead.');
    return at;
  }
  private space(v: unknown): string {
    if (v === undefined || v === null) return 'dashboard';
    if (typeof v !== 'string' || !v || v.length > 80 || /[\0-\x1f]/.test(v)) throw new ReminderError(400, 'That is not a place a reminder can be sent to.');
    return v;
  }
  private brain(v: unknown): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string' || !/^[\w-]{1,64}$/.test(v)) throw new ReminderError(400, 'That brain does not exist.');
    return v;
  }
  private kind(b: any): ReminderKind {
    if (b?.kind !== undefined && b.kind !== 'remind' && b.kind !== 'ask') throw new ReminderError(400, 'Choose a reminder or a scheduled request.');
    if (b?.ask !== undefined && typeof b.ask !== 'boolean') throw new ReminderError(400, 'Yes or no is needed.');
    return b?.kind === 'ask' || b?.ask === true ? 'ask' : 'remind';
  }

  /** The end of what repeats, and the word ahead of time. What does not fit together is refused. */
  private end(until: unknown, times: unknown, repeat: Repeat, dueAt: number): { until: number | null; times: number | null } {
    if (until === null || until === undefined) until = null; else if (!Number.isInteger(until)) throw new ReminderError(400, 'That is not a day to end on.');
    if (times === null || times === undefined) times = null; else if (!Number.isInteger(times) || (times as number) < 1 || (times as number) > 1000) throw new ReminderError(400, 'It can come from 1 to 1,000 times.');
    if (repeat === 'none' && (until !== null || times !== null)) throw new ReminderError(400, 'Only a reminder that repeats can have an end.');
    if (until !== null && (until as number) < dueAt) throw new ReminderError(400, 'That end is before the first time.');
    return { until: until as number | null, times: times as number | null };
  }
  private ahead(v: unknown, kind: ReminderKind, repeat: Repeat, dueAt: number, zone: string): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (!goodAhead(v)) throw new ReminderError(400, 'I can tell you up to four weeks ahead.');
    if (kind === 'ask') throw new ReminderError(400, 'Only a reminder can be told ahead of time, not a request that is answered at its time.');
    if (repeat !== 'none' && dueAt - aheadOf(dueAt, v, zone) >= shortest(repeat)) throw new ReminderError(400, `It comes back too often to tell you ${sayAhead(v)} before each time.`);
    return v;
  }
  private person(v: unknown, maker: string): string | null {
    if (v === undefined || v === null || v === '' || v === maker) return null;
    if (v !== 'room' && !this.s.get('SELECT 1 AS x FROM users WHERE id = ?', v as string)) throw new ReminderError(404, 'That person does not exist.');
    return v as string;
  }
  /** When the word ahead of time is due, or null when there is none or its time has passed. */
  private aheadAt(dueAt: number, ahead: string | null, zone: string): number | null { if (!ahead) return null; const t = aheadOf(dueAt, ahead, zone); return t > this.now() ? t : null; }
  private next(r: Reminder, from = r.dueAt): number { const x = this.s.get<{ d: number | null; m: number | null }>('SELECT month_day AS d, day_minute AS m FROM reminders WHERE id = ?', r.id); return nextDue(from, r.repeat, this.now(), x?.d ?? undefined, x?.m ?? undefined, r.zone); }

  // ---------- making, changing, removing

  create(userId: string, b: any): Reminder {
    if (!this.s.get('SELECT 1 AS x FROM users WHERE id = ?', userId)) throw new ReminderError(404, 'That person does not exist.');
    const zone = b?.zone ?? ''; if (!goodZone(zone)) throw new ReminderError(400, 'I do not know that time zone.');
    const text = this.text(b?.text), repeat = this.repeat(b?.repeat), dueAt = this.due(b, zone), kind = this.kind(b), end = this.end(b?.until, b?.times, repeat, dueAt), ahead = this.ahead(b?.ahead, kind, repeat, dueAt, zone), forId = this.person(b?.forId, userId);
    if (ahead && !this.aheadAt(dueAt, ahead, zone)) throw new ReminderError(400, `${sayAhead(ahead)} before that has already passed.`);
    if (this.open(userId).length >= MAX_OPEN) throw new ReminderError(409, `There are already ${MAX_OPEN} reminders waiting. Cancel some first.`);
    const id = crypto.randomBytes(6).toString('hex');
    const w = wall(dueAt, zone);
    this.s.run('INSERT INTO reminders (id, user_id, kind, text, due_at, repeat, space, brain_id, created_at, last_fired_at, done, month_day, day_minute, until_at, times_left, ahead, ahead_at, for_id, zone) VALUES (?,?,?,?,?,?,?,?,?,NULL,0,?,?,?,?,?,?,?,?)',
      id, userId, kind, text, dueAt, repeat, this.space(b?.space), this.brain(b?.brainId), this.now(), w.d, w.h * 60 + w.mi, end.until, end.times, ahead, this.aheadAt(dueAt, ahead, zone), forId, zone);
    return this.get(id)!;
  }
  update(id: string, b: any): Reminder {
    this.before.delete(id);          // changed by hand since: there is nothing to go back to
    const old = this.get(id); if (!old) throw new ReminderError(404, 'That reminder does not exist.');
    const text = b?.text === undefined ? old.text : this.text(b.text);
    let repeat = b?.repeat === undefined ? old.repeat : this.repeat(b.repeat);
    const zone = b?.zone ?? old.zone; if (!goodZone(zone)) throw new ReminderError(400, 'I do not know that time zone.');
    const kind = b?.kind === undefined && b?.ask === undefined ? old.kind : this.kind(b);
    const brainId = b?.brainId === undefined ? old.brainId : this.brain(b.brainId);
    const moved = ['when', 'inMinutes', 'dueAt'].some(k => b?.[k] !== undefined && b?.[k] !== null);
    if (b?.paused !== undefined && typeof b.paused !== 'boolean') throw new ReminderError(400, 'Yes or no is needed.');
    const paused = b?.paused ?? (moved ? false : old.paused);
    let dueAt = moved ? this.due(b, b.zone ?? '') : old.dueAt;
    // Going on after a pause: what was missed meanwhile is not told all at once.
    if (old.paused && !paused && dueAt <= this.now()) { if (repeat === 'none') throw new ReminderError(400, 'Give it a new time first: its time has already passed.'); dueAt = this.next({ ...old, repeat }); if (old.until !== null && b?.until === undefined && dueAt > old.until) throw new ReminderError(400, 'Its last time has passed while it was paused. Take it off the list, or give it a new time and end.'); }
    if (b?.done !== undefined && typeof b.done !== 'boolean') throw new ReminderError(400, 'Yes or no is needed.');
    // Given a new time, a finished reminder is waiting again.
    const done = b?.done ?? (moved ? false : old.done);
    if (!done && old.done) {
      if (dueAt <= this.now()) throw new ReminderError(400, 'Give it a new time first: its time has already passed.');
      if (this.open(old.userId).length >= MAX_OPEN) throw new ReminderError(409, `There are already ${MAX_OPEN} reminders waiting. Cancel some first.`);
    }
    // One that has come to its end is told once more when it gets a new time, unless a new repeat is given with it.
    const over = old.done && !done && (old.times !== null || old.until !== null); if (over && b?.repeat === undefined) repeat = 'none';
    const keep = repeat !== 'none' && !over, end = done ? { until: old.until, times: old.times } : this.end(b?.until === undefined ? (keep ? old.until : null) : b.until, b?.times === undefined ? (keep ? old.times : null) : b.times, repeat, dueAt);
    const ahead = done ? old.ahead : this.ahead(b?.ahead === undefined ? old.ahead : b.ahead, kind, repeat, dueAt, zone), anew = moved || dueAt !== old.dueAt || b?.ahead !== undefined || (old.paused && !paused), w = wall(dueAt, zone);
    if (b?.ahead && !this.aheadAt(dueAt, ahead, zone)) throw new ReminderError(400, `${sayAhead(b.ahead)} before that has already passed.`);
    this.s.run('UPDATE reminders SET text = ?, repeat = ?, kind = ?, brain_id = ?, due_at = ?, done = ?, month_day = CASE WHEN ? THEN ? ELSE month_day END, day_minute = CASE WHEN ? THEN ? ELSE day_minute END, paused = ?, until_at = ?, times_left = ?, ahead = ?, ahead_at = CASE WHEN ? THEN ? ELSE ahead_at END, zone = ? WHERE id = ?',
      text, repeat, kind, brainId, dueAt, done ? 1 : 0, moved ? 1 : 0, w.d, moved ? 1 : 0, w.h * 60 + w.mi, paused ? 1 : 0, end.until, end.times, ahead, anew ? 1 : 0, this.aheadAt(dueAt, ahead, zone), zone, id);
    return this.get(id)!;
  }
  // What stood in a row before "Done" was pressed: numbers only, in memory only, for a short while.
  private before = new Map<string, { at: number; row: any }>();
  /** "Done": a reminder that repeats goes on to its next time, unless `all` ends it. Anything else is finished. It can be taken back for ten minutes. */
  finish(id: string, all = false): Reminder {
    const old = this.get(id); if (!old) throw new ReminderError(404, 'That reminder does not exist.');
    if (old.done) return old;
    const now = this.now(), row = this.s.get<any>('SELECT due_at, done, times_left, ahead_at, last_fired_at, paused FROM reminders WHERE id = ?', id);
    this.before.delete(id); this.before.set(id, { at: now, row }); while (this.before.size > 50) this.before.delete(this.before.keys().next().value!);
    const next = all || old.repeat === 'none' || old.times === 1 ? null : this.next(old);
    if (next === null || (old.until !== null && next > old.until)) this.s.run('UPDATE reminders SET done = 1, last_fired_at = ? WHERE id = ?', now, id);
    else this.s.run('UPDATE reminders SET due_at = ?, ahead_at = ?, times_left = times_left - 1 WHERE id = ?', next, this.aheadAt(next, old.ahead, old.zone), id);
    return this.get(id)!;
  }
  /** Takes the last "Done" of this reminder back, exactly as it was. */
  unfinish(id: string): Reminder {
    const old = this.get(id), was = this.before.get(id); if (!old) throw new ReminderError(404, 'That reminder does not exist.');
    if (!was || this.now() - was.at > 600_000) throw new ReminderError(409, 'That cannot be undone any more.');
    if (old.done && this.open(old.userId).length >= MAX_OPEN) throw new ReminderError(409, `There are already ${MAX_OPEN} reminders waiting. Cancel some first.`);
    this.before.delete(id); const w = was.row;
    this.s.run('UPDATE reminders SET due_at = ?, done = ?, times_left = ?, ahead_at = ?, last_fired_at = ?, paused = ? WHERE id = ?', w.due_at, w.done, w.times_left, w.ahead_at, w.last_fired_at, w.paused, id);
    return this.get(id)!;
  }
  remove(id: string): boolean {
    const n = Number(this.s.run('DELETE FROM reminders WHERE id = ?', id).changes);
    this.s.run('DELETE FROM reminders_told WHERE id = ?', id);
    if (n) this.s.scrub();   // the words are gone from the database file as well
    return n > 0;
  }
  /** Everything a person had is deleted with them, and what others set for them. */
  removeFor(userId: string) { this.s.run('DELETE FROM reminders WHERE user_id = ? OR for_id = ?', userId, userId); this.s.run('DELETE FROM reminders_told WHERE user_id = ? OR for_id = ?', userId, userId); this.s.scrub(); }

  get(id: string): Reminder | null { const r = this.s.get<any>('SELECT * FROM reminders WHERE id = ?', id); return r ? this.row(r) : null; }
  /** Reminders still waiting, soonest first: one person's, or everyone's. */
  open(userId?: string): Reminder[] {
    return (userId === undefined ? this.s.all<any>('SELECT * FROM reminders WHERE done = 0 ORDER BY due_at')
      : this.s.all<any>('SELECT * FROM reminders WHERE done = 0 AND user_id = ? ORDER BY due_at', userId)).map(r => this.row(r));
  }
  /** Waiting for somebody other than the one who made it, or for a whole room. */
  forOthers(): Reminder[] { return this.s.all<any>('SELECT * FROM reminders WHERE done = 0 AND for_id IS NOT NULL ORDER BY due_at').map(r => this.row(r)); }
  /** For the owner's screen: every reminder, with the person's name. Finished ones are listed last and only the latest of them. */
  all(): (Reminder & { userName: string })[] {
    return this.s.all<any>(`SELECT * FROM (SELECT r.*, COALESCE(u.name, 'Someone who was removed') AS user_name FROM reminders r LEFT JOIN users u ON u.id = r.user_id WHERE r.done = 0 ORDER BY r.due_at LIMIT 5000)
      UNION ALL SELECT * FROM (SELECT r.*, COALESCE(u.name, 'Someone who was removed') AS user_name FROM reminders r LEFT JOIN users u ON u.id = r.user_id WHERE r.done = 1 ORDER BY r.last_fired_at DESC LIMIT 200)`)
      .map(r => ({ ...this.row(r), userName: r.user_name as string }));
  }
  nextAt(userId: string): number | null { return this.s.get<{ t: number | null }>('SELECT MIN(due_at) AS t FROM reminders WHERE done = 0 AND paused = 0 AND user_id = ?', userId)?.t ?? null; }

  // ---------- what was told lately: the last fifty, kept when Atlas closes. What a brain answered is never in it.

  noteTold(t: Told) {
    this.s.run('INSERT INTO reminders_told (id, user_id, kind, text, space, late, due_at, at, early, for_id) VALUES (?,?,?,?,?,?,?,?,?,?)', t.id, t.userId, t.kind, t.text, t.space, t.late ? 1 : 0, t.dueAt, t.at, t.early ? 1 : 0, t.forId ?? null);
    this.s.run('DELETE FROM reminders_told WHERE n <= (SELECT MAX(n) FROM reminders_told) - ?', MOST_TOLD);
  }
  /** The oldest first. */
  told(): Told[] { return this.s.all<any>('SELECT * FROM reminders_told ORDER BY n').map(r => ({ id: r.id, userId: r.user_id, kind: r.kind, text: r.text, space: r.space, late: !!r.late, dueAt: r.due_at, at: r.at, ...(r.early ? { early: true } : {}), ...(r.for_id ? { forId: r.for_id } : {}) })); }

  // ---------- the clock

  /** Looks for reminders whose time has come. Each is marked (or moved to its next time) before anyone is told, so nothing is told twice. */
  tick(): Due[] {
    const now = this.now();
    const out: Due[] = [];
    for (const r of this.s.all<any>('SELECT * FROM reminders WHERE done = 0 AND paused = 0 AND due_at <= ? ORDER BY due_at LIMIT 500', now)) {
      const rem = this.row(r), next = rem.repeat === 'none' || rem.times === 1 ? null : this.next(rem), done = next === null || (rem.until !== null && next > rem.until);
      if (done) this.s.run('UPDATE reminders SET done = 1, last_fired_at = ?, ahead_at = NULL, times_left = CASE WHEN times_left IS NULL THEN NULL ELSE 0 END WHERE id = ?', now, rem.id);
      else this.s.run('UPDATE reminders SET due_at = ?, last_fired_at = ?, ahead_at = ?, times_left = times_left - 1 WHERE id = ?', next, now, this.aheadAt(next, rem.ahead, rem.zone), rem.id);
      out.push({ reminder: { ...rem, lastFiredAt: now, done }, late: rem.dueAt < this.startedAt || now - rem.dueAt > LATE_AFTER, dueAt: rem.dueAt });
    }
    // The words ahead of time. One whose reminder itself is due by now is not told any more.
    for (const r of this.s.all<any>('SELECT * FROM reminders WHERE done = 0 AND paused = 0 AND ahead_at IS NOT NULL AND ahead_at <= ? AND due_at > ? ORDER BY ahead_at LIMIT 500', now, now)) {
      this.s.run('UPDATE reminders SET ahead_at = NULL WHERE id = ?', r.id);
      out.push({ reminder: this.row(r), late: r.ahead_at < this.startedAt || now - r.ahead_at > LATE_AFTER, dueAt: r.due_at, early: true });
    }
    // Finished reminders are not kept for ever: beyond the latest thousand, the oldest go.
    if (out.length) this.s.run('DELETE FROM reminders WHERE done = 1 AND id NOT IN (SELECT id FROM reminders WHERE done = 1 ORDER BY last_fired_at DESC LIMIT 1000)');
    for (const d of out) { try { this.onDue(d); } catch { /* one listener's trouble must not stop the others' reminders */ } }
    return out;
  }
  /** Starts checking. The first look waits a moment so that everything that wants to hear about reminders is ready. */
  start(onDue: (d: Due) => void, everyMs = 15_000, firstMs = 3000) {
    this.onDue = onDue;
    this.stop();
    this.first = setTimeout(() => { try { this.tick(); } catch { /* next time */ } }, firstMs); this.first.unref();
    this.timer = setInterval(() => { try { this.tick(); } catch { /* next time */ } }, everyMs); this.timer.unref();
  }
  stop() { if (this.timer) clearInterval(this.timer); if (this.first) clearTimeout(this.first); this.timer = this.first = null; }
}
