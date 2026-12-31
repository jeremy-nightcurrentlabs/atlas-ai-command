// The one database file. SQLite is built into Node.js, so nothing is installed.
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- How the owner likes the screens: text size, colours, column widths (parts/screens.ts).
CREATE TABLE IF NOT EXISTS screens (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS brains (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, config TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 5
);
-- A job in flight. "checkpoint" holds what is needed to continue it (for a text answer: the
-- request and the words so far). It is cleared when the job ends: content is not kept.
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT NOT NULL, space TEXT NOT NULL,
  brain_id TEXT NOT NULL, priority INTEGER NOT NULL, state TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, checkpoint TEXT
);
-- One row per finished job. Counts only, never content.
CREATE TABLE IF NOT EXISTS usage (
  job_id TEXT PRIMARY KEY, at INTEGER NOT NULL, user_id TEXT NOT NULL, space TEXT NOT NULL,
  kind TEXT NOT NULL, brain_id TEXT NOT NULL, brain_name TEXT NOT NULL, rig TEXT NOT NULL,
  place TEXT NOT NULL, tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL,
  pictures INTEGER NOT NULL, wait_ms INTEGER NOT NULL, run_ms INTEGER NOT NULL,
  result TEXT NOT NULL, detail TEXT NOT NULL, pauses INTEGER NOT NULL, cost REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS usage_at ON usage(at);
CREATE TABLE IF NOT EXISTS change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, who TEXT NOT NULL,
  what TEXT NOT NULL, before TEXT, after TEXT
);
-- Graphics memory a model really took when loaded, remembered for next time.
CREATE TABLE IF NOT EXISTS measured (brain_id TEXT PRIMARY KEY, vram_mb INTEGER NOT NULL, at INTEGER NOT NULL);
`;

/** What people other than the owner chose for themselves. That it changed is noted, never what it is. */
const PRIVATE = ['home.places', 'reminders.zones', 'channels.brainChoice', 'academy.probeHistory.v1'];     // the last one is from versions up to 0.1.0-beta.8, and may still be there
export class Store {
  db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    // secure_delete: a deleted row is overwritten with zeros, so a finished job's request cannot be
    // read back out of the file afterwards.
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
    this.db.exec(SCHEMA);
    // An earlier version noted these with their values.
    this.run(`UPDATE change_log SET before = NULL, after = NULL WHERE what IN (${PRIVATE.map(() => '?').join(',')}) AND (before IS NOT NULL OR after IS NOT NULL)`, ...PRIVATE.map(k => `setting ${k}`));
    const n = this.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n;
    if (n === 0) this.run('INSERT INTO users (id, name, role, priority) VALUES (?,?,?,?)', 'owner', 'Owner', 'owner', 9);
  }
  /** Fold the write-ahead file back into the database and empty it, so no old copy of a row lingers there. */
  scrub() { try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* busy: the next call will do it */ } }
  close() { this.scrub(); this.db.close(); }
  run(sql: string, ...args: any[]) { return this.db.prepare(sql).run(...args); }
  get<T = any>(sql: string, ...args: any[]): T | undefined { return this.db.prepare(sql).get(...args) as T | undefined; }
  all<T = any>(sql: string, ...args: any[]): T[] { return this.db.prepare(sql).all(...args) as T[]; }

  getSetting<T>(key: string, fallback: T): T {
    const row = this.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
    if (!row) return fallback;
    try { return JSON.parse(row.value) as T; } catch { return fallback; }
  }
  /** Every settings change is recorded: who, when, before, after. */
  setSetting(key: string, value: unknown, who = 'owner') {
    const before = this.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
    const after = JSON.stringify(value);
    if (before === after) return;
    this.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, after);
    // Long values (lists the owner edits) are noted as changed, without a copy of the whole list each time.
    const short = (v: string | null) => (PRIVATE.includes(key) || (v !== null && v.length > 2000) ? null : v);
    this.logChange(who, `setting ${key}`, short(before), short(after));
  }
  logChange(who: string, what: string, before: string | null, after: string | null) {
    this.run('INSERT INTO change_log (at, who, what, before, after) VALUES (?,?,?,?,?)', Date.now(), who, what, before, after);
    this.logged?.();
  }
  /** Something the owner chose is being changed: a setting, a workspace or a model. It is in force a moment later. */
  logged: (() => void) | null = null;
}
