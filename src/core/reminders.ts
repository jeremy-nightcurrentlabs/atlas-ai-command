// Reminders and scheduled requests: something a person asked to be told, or asked a brain to do, at a set time.
//
// A reminder's text IS kept in the database until the reminder is deleted: that is its whole purpose.
// (Everything else people ask is wiped once answered.) The answer a brain gives to a scheduled
// request is never stored.
import crypto from 'node:crypto';
import type { Store } from './store.ts';

export type Repeat = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly';
export type ReminderKind = 'remind' | 'ask';
export type Reminder = {
  id: string; userId: string; kind: ReminderKind; text: string; dueAt: number; repeat: Repeat;
  space: string; brainId: string | null; createdAt: number; lastFiredAt: number | null; done: boolean; paused: boolean;
};
/** One reminder that has just come due. `dueAt` is the time it was meant for. */
export type Due = { reminder: Reminder; late: boolean; dueAt: number };

class ReminderError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const REPEATS: Repeat[] = ['none', 'daily', 'weekdays', 'weekly', 'monthly'];
const MAX_TEXT = 2000;
const MAX_OPEN = 200;                          // open reminders per person
const MAX_AHEAD = 5 * 366 * 86_400_000;        // five years
const LATE_AFTER = 60_000;                     // a reminder delivered more than a minute after its time is called late
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n: number) => String(n).padStart(2, '0');

/** "Thursday 24 December 2026 at 09:00", in the PC's own time. */
export function plainWhen(ms: number): string {
  const d = new Date(ms);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} at ${two(d.getHours())}:${two(d.getMinutes())}`;
}
/** "2026-12-24T09:00", in the PC's own time. */
export function localIso(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}
/** Reads a local date and time such as "2026-12-24T09:00" (a date alone means 9 in the morning). No time zone may be given. */
export function parseLocal(v: unknown): number {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(v.trim()) : null;
  if (!m) throw new ReminderError(400, 'Give the time like 2026-12-24T09:00, in this PC\'s own time, with no time zone after it.');
  const [y, mo, day, h, mi, s] = [m[1], m[2], m[3], m[4] ?? '09', m[5] ?? '00', m[6] ?? '00'].map(Number);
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
export function nextDue(dueAt: number, repeat: Repeat, now: number, monthDay?: number): number {
  const d = new Date(dueAt);
  const step = () => {
    if (repeat === 'weekly') d.setDate(d.getDate() + 7);
    else if (repeat === 'monthly') {
      const want = monthDay ?? d.getDate();
      d.setDate(1); d.setMonth(d.getMonth() + 1);
      d.setDate(Math.min(want, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    } else {
      d.setDate(d.getDate() + 1);
      if (repeat === 'weekdays') while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    }
  };
  // Working with calendar days (not a fixed number of hours) keeps "9 in the morning" at 9 when the clocks change.
  if (repeat === 'daily' || repeat === 'weekdays') {
    // Jump most of a long gap at once, then walk the last few days.
    const days = Math.floor((now - d.getTime()) / 86_400_000) - 3;
    if (days > 0) d.setDate(d.getDate() + days);
    if (repeat === 'weekdays' && days > 0) while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  }
  for (let i = 0; i < 5000; i++) { step(); if (d.getTime() > now) return d.getTime(); }
  return now + 86_400_000;   // never reached with sensible dates
}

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
      CREATE INDEX IF NOT EXISTS reminders_due ON reminders(done, due_at);`);
    if (!this.s.all<{ name: string }>('PRAGMA table_info(reminders)').some(c => c.name === 'paused')) this.s.db.exec('ALTER TABLE reminders ADD COLUMN paused INTEGER NOT NULL DEFAULT 0');
  }

  private row(r: any): Reminder {
    return { id: r.id, userId: r.user_id, kind: r.kind === 'ask' ? 'ask' : 'remind', text: r.text, dueAt: r.due_at, repeat: REPEATS.includes(r.repeat) ? r.repeat : 'none',
      space: r.space, brainId: r.brain_id ?? null, createdAt: r.created_at, lastFiredAt: r.last_fired_at ?? null, done: !!r.done, paused: !!r.paused };
  }

  // ---------- checking what arrives from a screen or a brain

  private text(v: unknown): string {
    if (typeof v !== 'string' || !v.trim()) throw new ReminderError(400, 'A reminder needs some words saying what it is about.');
    if (v.length > MAX_TEXT) throw new ReminderError(400, `A reminder can be up to ${MAX_TEXT} letters long.`);
    return v.trim();
  }
  private repeat(v: unknown): Repeat {
    if (v === undefined || v === null || v === '') return 'none';
    if (!REPEATS.includes(v as Repeat)) throw new ReminderError(400, 'A reminder can repeat daily, on weekdays, weekly or monthly, or not at all.');
    return v as Repeat;
  }
  /** The time asked for: `when` (local date and time), `inMinutes`, or `dueAt` (a moment as a number, from a screen). */
  private due(b: any): number {
    const given = ['when', 'inMinutes', 'dueAt'].filter(k => b?.[k] !== undefined && b?.[k] !== null);
    if (given.length !== 1) throw new ReminderError(400, 'Say when: either a date and time, or a number of minutes from now.');
    let at: number;
    if (given[0] === 'when') at = parseLocal(b.when);
    else if (given[0] === 'inMinutes') {
      if (typeof b.inMinutes !== 'number' || !Number.isFinite(b.inMinutes) || b.inMinutes <= 0) throw new ReminderError(400, 'The number of minutes must be more than zero.');
      at = this.now() + Math.round(b.inMinutes * 60_000);
    } else {
      if (!Number.isInteger(b.dueAt)) throw new ReminderError(400, 'That is not a time.');
      at = b.dueAt;
    }
    if (at <= this.now()) throw new ReminderError(400, `That time (${plainWhen(at)}) has already passed. It is now ${plainWhen(this.now())}.`);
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

  // ---------- making, changing, removing

  create(userId: string, b: any): Reminder {
    if (!this.s.get('SELECT 1 AS x FROM users WHERE id = ?', userId)) throw new ReminderError(404, 'That person does not exist.');
    const text = this.text(b?.text), repeat = this.repeat(b?.repeat), dueAt = this.due(b), kind = this.kind(b);
    if (this.open(userId).length >= MAX_OPEN) throw new ReminderError(409, `There are already ${MAX_OPEN} reminders waiting. Cancel some first.`);
    const id = crypto.randomBytes(6).toString('hex');
    this.s.run('INSERT INTO reminders (id, user_id, kind, text, due_at, repeat, space, brain_id, created_at, last_fired_at, done, month_day) VALUES (?,?,?,?,?,?,?,?,?,NULL,0,?)',
      id, userId, kind, text, dueAt, repeat, this.space(b?.space), this.brain(b?.brainId), this.now(), new Date(dueAt).getDate());
    return this.get(id)!;
  }
  update(id: string, b: any): Reminder {
    const old = this.get(id); if (!old) throw new ReminderError(404, 'That reminder does not exist.');
    const text = b?.text === undefined ? old.text : this.text(b.text);
    const repeat = b?.repeat === undefined ? old.repeat : this.repeat(b.repeat);
    const kind = b?.kind === undefined && b?.ask === undefined ? old.kind : this.kind(b);
    const brainId = b?.brainId === undefined ? old.brainId : this.brain(b.brainId);
    const moved = ['when', 'inMinutes', 'dueAt'].some(k => b?.[k] !== undefined && b?.[k] !== null);
    if (b?.paused !== undefined && typeof b.paused !== 'boolean') throw new ReminderError(400, 'Yes or no is needed.');
    const paused = b?.paused ?? (moved ? false : old.paused);
    let dueAt = moved ? this.due(b) : old.dueAt;
    // Going on after a pause: what was missed meanwhile is not told all at once.
    if (old.paused && !paused && dueAt <= this.now()) { if (repeat === 'none') throw new ReminderError(400, 'Give it a new time first: its time has already passed.'); dueAt = nextDue(dueAt, repeat, this.now(), this.s.get<{ d: number | null }>('SELECT month_day AS d FROM reminders WHERE id = ?', id)?.d ?? undefined); }
    if (b?.done !== undefined && typeof b.done !== 'boolean') throw new ReminderError(400, 'Yes or no is needed.');
    // Given a new time, a finished reminder is waiting again.
    const done = b?.done ?? (moved ? false : old.done);
    if (!done && old.done) {
      if (dueAt <= this.now()) throw new ReminderError(400, 'Give it a new time first: its time has already passed.');
      if (this.open(old.userId).length >= MAX_OPEN) throw new ReminderError(409, `There are already ${MAX_OPEN} reminders waiting. Cancel some first.`);
    }
    this.s.run('UPDATE reminders SET text = ?, repeat = ?, kind = ?, brain_id = ?, due_at = ?, done = ?, month_day = CASE WHEN ? THEN ? ELSE month_day END, paused = ? WHERE id = ?', text, repeat, kind, brainId, dueAt, done ? 1 : 0, moved ? 1 : 0, new Date(dueAt).getDate(), paused ? 1 : 0, id);
    return this.get(id)!;
  }
  remove(id: string): boolean {
    const n = Number(this.s.run('DELETE FROM reminders WHERE id = ?', id).changes);
    if (n) this.s.scrub();   // the words are gone from the database file as well
    return n > 0;
  }
  /** Everything a person had is deleted with them. */
  removeFor(userId: string) { this.s.run('DELETE FROM reminders WHERE user_id = ?', userId); this.s.scrub(); }

  get(id: string): Reminder | null { const r = this.s.get<any>('SELECT * FROM reminders WHERE id = ?', id); return r ? this.row(r) : null; }
  /** Reminders still waiting, soonest first: one person's, or everyone's. */
  open(userId?: string): Reminder[] {
    return (userId === undefined ? this.s.all<any>('SELECT * FROM reminders WHERE done = 0 ORDER BY due_at')
      : this.s.all<any>('SELECT * FROM reminders WHERE done = 0 AND user_id = ? ORDER BY due_at', userId)).map(r => this.row(r));
  }
  /** For the owner's screen: every reminder, with the person's name. Finished ones are listed last and only the latest of them. */
  all(): (Reminder & { userName: string })[] {
    return this.s.all<any>(`SELECT * FROM (SELECT r.*, COALESCE(u.name, 'Someone who was removed') AS user_name FROM reminders r LEFT JOIN users u ON u.id = r.user_id WHERE r.done = 0 ORDER BY r.due_at LIMIT 5000)
      UNION ALL SELECT * FROM (SELECT r.*, COALESCE(u.name, 'Someone who was removed') AS user_name FROM reminders r LEFT JOIN users u ON u.id = r.user_id WHERE r.done = 1 ORDER BY r.last_fired_at DESC LIMIT 200)`)
      .map(r => ({ ...this.row(r), userName: r.user_name as string }));
  }
  nextAt(userId: string): number | null { return this.s.get<{ t: number | null }>('SELECT MIN(due_at) AS t FROM reminders WHERE done = 0 AND paused = 0 AND user_id = ?', userId)?.t ?? null; }

  // ---------- the clock

  /** Looks for reminders whose time has come. Each is marked (or moved to its next time) before anyone is told, so nothing is told twice. */
  tick(): Due[] {
    const now = this.now();
    const out: Due[] = [];
    for (const r of this.s.all<any>('SELECT * FROM reminders WHERE done = 0 AND paused = 0 AND due_at <= ? ORDER BY due_at LIMIT 500', now)) {
      const rem = this.row(r);
      if (rem.repeat === 'none') this.s.run('UPDATE reminders SET done = 1, last_fired_at = ? WHERE id = ?', now, rem.id);
      else this.s.run('UPDATE reminders SET due_at = ?, last_fired_at = ? WHERE id = ?', nextDue(rem.dueAt, rem.repeat, now, r.month_day ?? undefined), now, rem.id);
      out.push({ reminder: { ...rem, lastFiredAt: now, done: rem.repeat === 'none' }, late: rem.dueAt < this.startedAt || now - rem.dueAt > LATE_AFTER, dueAt: rem.dueAt });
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
