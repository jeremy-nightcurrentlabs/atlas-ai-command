// Searches Atlas keeps looking for: every few hours it looks again, and says so when something new turns up or a price drops.
import crypto from 'node:crypto';
import type { Store } from '../store.ts';
import { HomeError, readSearch, sayWords, type Find, type Kind, type Looked, type Spec } from './search.ts';

export type Saved = { id: string; no: number; userId: string; kind: Kind; spec: Spec; space: string; everyHours: number; paused: boolean; createdAt: number; lastAt: number | null; trouble: string };
/** state: only for one page that is watched. */
export type News = { find: Find; was: number | null; state?: 'gone' | 'back' };
type Row = { key: string; title: string; url: string; place: string; price: number; money: string; note: string; first_at: number; last_at: number; was: number | null };

const MAX_EACH = 10, MAX_ALL = 40, KEEP = 300, HOUR = 3_600_000;
export const EVERY = [4, 8, 12, 24];
type Deps = { store: Store; look: (kind: Kind, p: Spec, signal: AbortSignal) => Promise<Looked>; now?: () => number; news: (s: Saved, n: News[], looked: Looked) => void; trouble: (s: Saved) => void; changed: () => void; may: (userId: string, space?: string) => boolean };

export class Finds {
  private d: Deps; private timer: NodeJS.Timeout | null = null; private busy = new Map<string, Promise<News[]>>(); private halt = new AbortController();
  constructor(d: Deps) {
    this.d = d;
    d.store.db.exec(`CREATE TABLE IF NOT EXISTS home_searches (id TEXT PRIMARY KEY, no INTEGER NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, spec TEXT NOT NULL, space TEXT NOT NULL,
        every_hours INTEGER NOT NULL, paused INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_at INTEGER, tried_at INTEGER, trouble TEXT NOT NULL DEFAULT '', failed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS home_found (search_id TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL, url TEXT NOT NULL, place TEXT NOT NULL, price REAL NOT NULL, money TEXT NOT NULL, note TEXT NOT NULL,
        first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, was REAL, PRIMARY KEY (search_id, key));`);
  }
  private now() { return (this.d.now ?? Date.now)(); }
  private row(r: any): Saved { return { id: r.id, no: r.no, userId: r.user_id, kind: r.kind === 'car' || r.kind === 'page' ? r.kind : 'item', spec: JSON.parse(r.spec), space: r.space, everyHours: r.every_hours, paused: !!r.paused, createdAt: r.created_at, lastAt: r.last_at ?? null, trouble: r.trouble }; }
  list(userId?: string): Saved[] { return (userId === undefined ? this.d.store.all('SELECT * FROM home_searches ORDER BY no') : this.d.store.all('SELECT * FROM home_searches WHERE user_id = ? ORDER BY no', userId)).map(r => this.row(r)); }
  get(id: string): Saved | null { const r = this.d.store.get('SELECT * FROM home_searches WHERE id = ?', id); return r ? this.row(r) : null; }
  running(id: string) { return this.busy.has(id); }
  found(id: string, most = 12): Find[] {
    return this.d.store.all<Row>('SELECT * FROM home_found WHERE search_id = ? ORDER BY last_at DESC, price LIMIT ?', id, most).map(r => ({ key: r.key, title: r.title, url: r.url, where: r.place, price: r.price, money: r.money, note: [r.note, r.was !== null ? `was $${r.was.toLocaleString('en-US')}` : ''].filter(Boolean).join(', ') }));
  }

  add(userId: string, kind: Kind, spec: Spec, o: { space: string; everyHours?: unknown }): Saved {
    const every = o.everyHours ?? (kind === 'item' ? 12 : 8);
    if (!EVERY.includes(every as number)) throw new HomeError(400, 'Choose every 4, 8, 12 or 24 hours.');
    const all = this.list();
    if (all.some(s => s.userId === userId && s.kind === kind && (kind === 'page' ? s.spec.url === spec.url : sayWords(kind, s.spec) === sayWords(kind, spec)))) throw new HomeError(409, 'You are already watching for exactly that.');
    if (all.length >= MAX_ALL || all.filter(s => s.userId === userId).length >= MAX_EACH) throw new HomeError(409, `Up to ${MAX_EACH} searches for each person can be watched. Remove one first.`);
    const id = crypto.randomBytes(6).toString('hex'), used = new Set(all.map(s => s.no)); let no = 1; while (used.has(no)) no++;
    this.d.store.run('INSERT INTO home_searches (id, no, user_id, kind, spec, space, every_hours, created_at) VALUES (?,?,?,?,?,?,?,?)', id, no, userId, kind, JSON.stringify(spec), o.space, every, this.now());
    this.d.changed();
    return this.get(id)!;
  }
  update(id: string, b: any, home: { zip?: string; radius?: number }): Saved {
    const s = this.get(id); if (!s) throw new HomeError(404, 'That search does not exist.');
    if (b?.paused !== undefined && typeof b.paused !== 'boolean') throw new HomeError(400, 'Yes or no is needed.');
    if (b?.everyHours !== undefined && !EVERY.includes(b.everyHours)) throw new HomeError(400, 'Choose every 4, 8, 12 or 24 hours.');
    const spec = b?.text === undefined || s.kind === 'page' ? s.spec : readSearch(s.kind, b.text, home);
    this.d.store.run('UPDATE home_searches SET paused = ?, every_hours = ?, spec = ?, space = ? WHERE id = ?', (b?.paused ?? s.paused) ? 1 : 0, b?.everyHours ?? s.everyHours, JSON.stringify(spec), typeof b?.space === 'string' ? b.space : s.space, id);
    if (b?.text !== undefined && s.kind !== 'page') this.d.store.run('DELETE FROM home_found WHERE search_id = ?', id);
    this.d.changed();
    return this.get(id)!;
  }
  remove(id: string) { this.d.store.run('DELETE FROM home_found WHERE search_id = ?', id); const n = Number(this.d.store.run('DELETE FROM home_searches WHERE id = ?', id).changes); this.d.store.scrub(); this.d.changed(); return n > 0; }
  removeFor(userId: string) { for (const s of this.list(userId)) this.remove(s.id); }

  /** What of these is new, or cheaper than before. Everything is remembered, so nothing is told twice. */
  private remember(s: Saved, finds: Find[], now: number): News[] {
    const news: News[] = [];
    if (s.kind === 'page' && s.lastAt !== null) {
      // The one thing on that page: gone, there again, or at another price, up as well as down.
      const old = this.d.store.get<Row>('SELECT * FROM home_found WHERE search_id = ?', s.id), f = finds[0], there = !!old && old.last_at >= s.lastAt;
      if (!f) { if (old && there) news.push({ find: { key: old.key, title: old.title, url: old.url, where: old.place, price: old.price, money: old.money, note: '' }, was: null, state: 'gone' }); return news; }
      if (old && Math.abs(f.price! - old.price) >= 0.01) news.push({ find: f, was: old.price, ...(there ? {} : { state: 'back' as const }) });
      else if (!old || !there) news.push({ find: f, was: null, state: 'back' });
    }
    for (const f of finds) {
      const old = this.d.store.get<Row>('SELECT * FROM home_found WHERE search_id = ? AND key = ?', s.id, f.key);
      const cheaper = !!old && f.price! < old.price * 0.99;
      if (s.kind === 'page') { /* told above */ } else if (!old) news.push({ find: f, was: null }); else if (cheaper) news.push({ find: f, was: old.price });
      this.d.store.run(`INSERT INTO home_found (search_id, key, title, url, place, price, money, note, first_at, last_at, was) VALUES (?,?,?,?,?,?,?,?,?,?,NULL)
        ON CONFLICT(search_id, key) DO UPDATE SET title = excluded.title, url = excluded.url, place = excluded.place, price = excluded.price, note = excluded.note, last_at = excluded.last_at, was = ?`,
        s.id, f.key, f.title, f.url, f.where, f.price, f.money, f.note, now, now, cheaper || (s.kind === 'page' && old && old.price !== f.price) ? old!.price : old?.was ?? null);
    }
    this.d.store.run('DELETE FROM home_found WHERE search_id = ? AND key NOT IN (SELECT key FROM home_found WHERE search_id = ? ORDER BY last_at DESC LIMIT ?)', s.id, s.id, KEEP);
    return news;
  }
  /** What was just read, for a search that was added a moment ago. */
  first(s: Saved, looked: Looked) { const now = this.now(); this.remember(s, looked.finds, now); this.d.store.run('UPDATE home_searches SET last_at = ?, tried_at = ? WHERE id = ?', now, now, s.id); this.d.changed(); }
  /** Looks now. Two at once for the same search are one. */
  run(id: string): Promise<News[]> {
    const s = this.get(id); if (!s) return Promise.reject(new HomeError(404, 'That search does not exist.'));
    const same = this.busy.get(id); if (same) return same;
    const p = (async () => {
      this.d.store.run('UPDATE home_searches SET tried_at = ? WHERE id = ?', this.now(), id);
      try {
        const looked = await this.d.look(s.kind, s.spec, this.halt.signal);
        // It may have been removed, or changed to look for something else, in the meantime.
        const still = this.get(id); if (!still || JSON.stringify(still.spec) !== JSON.stringify(s.spec)) return [];
        const now = this.now(), news = this.remember(still, looked.finds, now);
        this.d.store.run("UPDATE home_searches SET last_at = ?, trouble = '', failed = 0 WHERE id = ?", now, id);
        if (news.length) this.d.news(still, news, looked);
        return news;
      } catch (e) {
        if (!this.halt.signal.aborted) {
          this.d.store.run('UPDATE home_searches SET trouble = ?, failed = failed + 1 WHERE id = ?', String((e as Error).message).slice(0, 300), id);
          // Said once, the third time in a row: one bad moment of a service is nobody's worry.
          const failed = this.d.store.get<{ failed: number }>('SELECT failed FROM home_searches WHERE id = ?', id)?.failed;
          const at = this.get(id); if (failed === 3 && at) this.d.trouble(at);
        }
        throw e;
      }
    })().finally(() => { this.busy.delete(id); if (!this.halt.signal.aborted) this.d.changed(); });
    this.busy.set(id, p); this.d.changed();
    return p;
  }
  /** One search at a time, the one that has waited longest. */
  async tick() {
    if (this.busy.size) return;
    const now = this.now();
    const due = this.d.store.all<{ id: string; user_id: string; space: string }>('SELECT id, user_id, space FROM home_searches WHERE paused = 0 AND COALESCE(tried_at, 0) + every_hours * ? <= ? ORDER BY COALESCE(tried_at, 0)', HOUR, now).find(s => this.d.may(s.user_id, s.space));
    if (due) await this.run(due.id).catch(() => { /* kept with the search, and shown */ });
  }
  start(everyMs = 60_000) { this.timer = setInterval(() => { this.tick().catch(() => {}); }, everyMs); this.timer.unref(); }
  async stop() { if (this.timer) clearInterval(this.timer); this.halt.abort(); await Promise.allSettled([...this.busy.values()]); }
}

/** One thing that was found, as two lines for a chat. */
export const findLine = (f: Find, was: number | null = null) => `${f.title}\n$${f.price!.toLocaleString('en-US')}${was !== null ? ` (was $${was.toLocaleString('en-US')})` : ''}, ${[f.where, f.note].filter(Boolean).join(', ')}\n${f.url}`;
