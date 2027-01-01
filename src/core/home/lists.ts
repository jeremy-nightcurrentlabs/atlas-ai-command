// Plain lists: things to do, things to buy, and any other by name. Each person has their own.
//
//   - What stands on a list IS kept in the database until it is taken off: that is its purpose.
//   - What was taken off can be put back for ten minutes. Until then it is in memory only, never in the file.
import crypto from 'node:crypto';
import type { Store } from '../store.ts';
import { HomeError } from './search.ts';

export type Item = { id: string; text: string; done: boolean; space: string; at: number };
/** own: the person gave it its name, so the screens never translate it. */
export type List = { id: string; name: string; own: boolean; items: Item[] };
export const MOST_LISTS = 30, MOST_ITEMS = 500, LONGEST = 300, LONGEST_NAME = 40;
/** What everybody begins with. */
const FIRST: [kind: string, name: string][] = [['todo', 'To-do list'], ['shopping', 'Shopping list']];
const BACK = 600_000, KEPT = 50;
const bad = (m: string, status = 400) => new HomeError(status, m);
const newId = () => crypto.randomBytes(6).toString('hex');

function words(v: unknown, most: number, what: string): string {
  const s = typeof v === 'string' ? v.replace(/[\p{Cc}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!s) throw bad(`Write ${what} first.`);
  if (s.length > most) throw bad(`That is too long. Use up to ${most} letters.`);
  return s;
}
/** "my To do list" and "to-do" are the same list. */
const flat = (s: string) => {
  const t = s.normalize('NFKC').toLowerCase().replace(/^(?:my|the|our) /, '').replace(/\blists?\b/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  return /^(?:groceries|grocery)$/.test(t) ? 'shopping' : /^(?:todos|tasks|task)$/.test(t) ? 'todo' : t;
};

type Gone = { userId: string; at: number; list?: any; items: any[] };
type Deps = { store: Store; now: () => number; changed: () => void };
/** Which items count: all of a person's, or only those put there from one room. */
export type Near = string | null;

export class Lists {
  private s: Store; private d: Deps;
  private gone = new Map<string, Gone>();
  constructor(d: Deps) {
    this.d = d; this.s = d.store;
    this.s.db.exec(`CREATE TABLE IF NOT EXISTS home_lists (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, n INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS home_list_items (id TEXT PRIMARY KEY, list_id TEXT NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, n INTEGER NOT NULL, space TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS home_lists_begun (user_id TEXT PRIMARY KEY);
      CREATE INDEX IF NOT EXISTS home_lists_user ON home_lists(user_id);
      CREATE INDEX IF NOT EXISTS home_list_items_list ON home_list_items(list_id, n);`);
  }
  /** All of it, or nothing. */
  private all<T>(what: () => T): T { this.s.db.exec('BEGIN'); let out: T; try { out = what(); this.s.db.exec('COMMIT'); } catch (e) { this.s.db.exec('ROLLBACK'); throw e; } this.d.changed(); return out; }
  private begin(userId: string) {
    if (this.s.get('SELECT 1 AS x FROM home_lists_begun WHERE user_id = ?', userId)) return;
    if (!this.s.get('SELECT 1 AS x FROM users WHERE id = ?', userId)) throw bad('That person does not exist.', 404);
    this.s.db.exec('BEGIN');
    try {
      this.s.run('INSERT INTO home_lists_begun (user_id) VALUES (?)', userId);
      for (const [i, [kind, name]] of FIRST.entries()) this.s.run('INSERT INTO home_lists (id, user_id, kind, name, n) VALUES (?,?,?,?,?)', newId(), userId, kind, name, i);
      this.s.db.exec('COMMIT');
    } catch (e) { this.s.db.exec('ROLLBACK'); throw e; }
  }

  // ---------- reading

  of(userId: string, near: Near = null): List[] {
    this.begin(userId);
    return this.s.all<any>('SELECT * FROM home_lists WHERE user_id = ? ORDER BY n', userId).map(l => ({ id: l.id, name: l.name, own: !l.kind,
      items: this.s.all<any>('SELECT * FROM home_list_items WHERE list_id = ? ORDER BY n', l.id).filter(x => near === null || x.space === near).map(x => ({ id: x.id, text: x.text, done: !!x.done, space: x.space, at: x.at })) }));
  }
  /** The list somebody means by a name, or null. */
  named(userId: string, name: string, near: Near = null): List | null {
    const want = flat(name); if (!want) return null;
    this.begin(userId);
    const l = this.s.all<any>('SELECT * FROM home_lists WHERE user_id = ? ORDER BY n', userId), hit = l.find(x => flat(x.name) === want) ?? l.find(x => x.kind === want);
    return hit ? this.of(userId, near).find(x => x.id === hit.id)! : null;
  }
  private list(userId: string, id: string): any { const l = this.s.get<any>('SELECT * FROM home_lists WHERE id = ? AND user_id = ?', id, userId); if (!l) throw bad('That list does not exist any more.', 404); return l; }
  private item(userId: string, id: string): any {
    const x = this.s.get<any>('SELECT i.* FROM home_list_items i JOIN home_lists l ON l.id = i.list_id WHERE i.id = ? AND l.user_id = ?', id, userId); if (!x) throw bad('That is not on the list any more.', 404); return x;
  }

  // ---------- lists

  private freeName(userId: string, v: unknown, but = ''): string {
    const name = words(v, LONGEST_NAME, 'a name'), same = flat(name) || name;
    if (this.s.all<any>('SELECT id, name FROM home_lists WHERE user_id = ?', userId).some(l => l.id !== but && (flat(l.name) || l.name) === same)) throw bad('There is a list with that name already.', 409);
    return name;
  }
  make(userId: string, name: unknown): List {
    this.begin(userId); const n = this.freeName(userId, name), { c, top } = this.s.get<any>('SELECT COUNT(*) AS c, MAX(n) AS top FROM home_lists WHERE user_id = ?', userId);
    if (c >= MOST_LISTS) throw bad(`There can be up to ${MOST_LISTS} lists.`, 409);
    const id = newId(); this.all(() => this.s.run("INSERT INTO home_lists (id, user_id, kind, name, n) VALUES (?,?,'',?,?)", id, userId, n, (top ?? -1) + 1));
    return this.of(userId).find(l => l.id === id)!;
  }
  rename(userId: string, id: string, name: unknown) {
    const l = this.list(userId, id), to = this.freeName(userId, name, id); if (to === l.name) return;
    this.all(() => this.s.run("UPDATE home_lists SET name = ?, kind = '' WHERE id = ?", to, id)); this.s.scrub();
  }
  /** Gives what brings it back. */
  drop(userId: string, id: string): string {
    const list = this.list(userId, id), items = this.s.all<any>('SELECT * FROM home_list_items WHERE list_id = ?', id);
    this.all(() => { this.s.run('DELETE FROM home_list_items WHERE list_id = ?', id); this.s.run('DELETE FROM home_lists WHERE id = ?', id); });
    return this.keep({ userId, at: this.d.now(), list, items });
  }

  // ---------- what stands on them

  /** Puts these at the end of a list. What stands there and is not ticked yet is not put there twice. */
  add(userId: string, id: string, texts: unknown[], space: string, near: Near = null): { added: string[]; had: string[] } {
    this.list(userId, id); const now = this.s.all<any>('SELECT * FROM home_list_items WHERE list_id = ? ORDER BY n', id), open = new Set(now.filter(x => !x.done && (near === null || x.space === near)).map(x => x.text.toLowerCase()));
    const added: string[] = [], had: string[] = [];
    for (const v of texts) { const t = words(v, LONGEST, 'something'); if (open.has(t.toLowerCase())) had.push(t); else { open.add(t.toLowerCase()); added.push(t); } }
    if (now.length + added.length > MOST_ITEMS) throw bad(`A list can hold up to ${MOST_ITEMS} things. Clear some first.`, 409);
    let n = (now.at(-1)?.n ?? -1) + 1;
    if (added.length) this.all(() => { for (const t of added) this.s.run('INSERT INTO home_list_items (id, list_id, text, done, n, space, at) VALUES (?,?,?,0,?,?,?)', newId(), id, t, n++, space.slice(0, 80), this.d.now()); });
    return { added, had };
  }
  /** text: other words. done: ticked or not. before: the item it goes in front of, or null for the end. */
  change(userId: string, id: string, b: { text?: unknown; done?: unknown; before?: unknown }) {
    const x = this.item(userId, id), text = b?.text === undefined ? x.text : words(b.text, LONGEST, 'something');
    if (b?.done !== undefined && typeof b.done !== 'boolean') throw bad('Yes or no is needed.');
    let order: string[] | null = null;
    if (b?.before !== undefined) {
      order = this.s.all<any>('SELECT id FROM home_list_items WHERE list_id = ? ORDER BY n', x.list_id).map(y => y.id).filter(y => y !== id);
      const at = b.before === null ? order.length : order.indexOf(b.before as string); if (at < 0) { if (b.before === id) order = null; else throw bad('The list has changed meanwhile. Try again.', 409); } else order.splice(at, 0, id);
    }
    this.all(() => {
      this.s.run('UPDATE home_list_items SET text = ?, done = ? WHERE id = ?', text, (b?.done ?? !!x.done) ? 1 : 0, id);
      order?.forEach((y, n) => this.s.run('UPDATE home_list_items SET n = ? WHERE id = ?', n, y));
    });
    if (text !== x.text) this.s.scrub();          // the words that stood there are gone from the file as well
  }
  /** Ticks, unticks and takes off several at once. Gives what brings back those taken off, or ''. */
  several(userId: string, o: { tick?: string[]; untick?: string[]; off?: string[] }): string {
    for (const id of [...(o.tick ?? []), ...(o.untick ?? [])]) this.item(userId, id);
    const items = [...new Set(o.off ?? [])].map(id => this.item(userId, id));
    this.all(() => {
      for (const id of o.tick ?? []) this.s.run('UPDATE home_list_items SET done = 1 WHERE id = ?', id);
      for (const id of o.untick ?? []) this.s.run('UPDATE home_list_items SET done = 0 WHERE id = ?', id);
      for (const x of items) this.s.run('DELETE FROM home_list_items WHERE id = ?', x.id);
    });
    return items.length ? this.keep({ userId, at: this.d.now(), items }) : '';
  }
  /** Takes the ticked ones off. */
  clear(userId: string, id: string, near: Near = null): { count: number; undo: string } {
    this.list(userId, id); const off = this.s.all<any>('SELECT id, space FROM home_list_items WHERE list_id = ? AND done = 1', id).filter(x => near === null || x.space === near).map(x => x.id);
    return { count: off.length, undo: off.length ? this.several(userId, { off }) : '' };
  }

  // ---------- the way back, in memory only

  private keep(g: Gone): string {
    this.s.scrub(); const key = newId(); this.sweep(); this.gone.set(key, g);
    while (this.gone.size > KEPT) this.gone.delete(this.gone.keys().next().value!);
    return key;
  }
  private sweep() { for (const [k, g] of this.gone) if (this.d.now() - g.at > BACK) this.gone.delete(k); }
  undo(userId: string, key: string) {
    this.sweep(); const g = this.gone.get(key); if (!g || g.userId !== userId) throw bad('That cannot be undone any more.', 409);
    if (g.list) { this.freeName(userId, g.list.name); if (this.of(userId).length >= MOST_LISTS) throw bad(`There can be up to ${MOST_LISTS} lists.`, 409); }
    for (const id of new Set(g.items.map(x => x.list_id))) if (id !== g.list?.id) {
      this.list(userId, id); if (this.s.get<any>('SELECT COUNT(*) AS n FROM home_list_items WHERE list_id = ?', id).n + g.items.length > MOST_ITEMS) throw bad(`A list can hold up to ${MOST_ITEMS} things. Clear some first.`, 409);
    }
    this.all(() => {
      if (g.list) this.s.run('INSERT INTO home_lists (id, user_id, kind, name, n) VALUES (?,?,?,?,?)', g.list.id, userId, g.list.kind, g.list.name, g.list.n);
      for (const x of g.items) this.s.run('INSERT INTO home_list_items (id, list_id, text, done, n, space, at) VALUES (?,?,?,?,?,?,?)', x.id, x.list_id, x.text, x.done, x.n, x.space, x.at);
    });
    this.gone.delete(key);
  }
  /** Everything a person had is deleted with them. */
  removeFor(userId: string) {
    for (const [k, g] of this.gone) if (g.userId === userId) this.gone.delete(k);
    this.all(() => { this.s.run('DELETE FROM home_list_items WHERE list_id IN (SELECT id FROM home_lists WHERE user_id = ?)', userId); this.s.run('DELETE FROM home_lists WHERE user_id = ?', userId); this.s.run('DELETE FROM home_lists_begun WHERE user_id = ?', userId); });
    this.s.scrub();
  }
}

// ---------- plain words that can be read for certain

const ASK = String.raw`^(?:(?:hey |hi |ok )?@?atlas[,:!]? +)?(?:please |(?:can|could|would|will) you (?:please )?)?`;
const PUT = new RegExp(ASK + String.raw`(?:put|add|write) (.{1,300}) (?:on|to|onto) (?:my|the|our) (.{1,60}?\blist)(?:,? please)?[.!?]*$`, 'i');
const SEE = new RegExp(ASK + String.raw`(?:(?:what(?:['’]?s| is| are| do i have)?(?: still| left)? on)|show(?: me)?|read(?: me)?|open|tell me what(?:['’]?s| is) on) (?:(my) (lists?)|(?:my|the|our) (.{1,60}?\blist))(?:,? please)?[.!?]*$`, 'i');
/** "Put milk on the shopping list." What only points at something said before is for a model. */
export function readPut(text: string): { what: string; list: string } | null {
  const m = text.length > 400 ? null : PUT.exec(text.trim()); if (!m) return null;
  return /^(?:it|this|that|these|those|them|everything|all|some|something|the (?:following|above|same|rest))\b/i.test(m[1]) || /[?:\n]/.test(m[1]) ? null : { what: m[1].trim().replace(/^["“](.*)["”]$/, '$1'), list: m[2] };
}
/** "What is on my shopping list?" list: '' for all of them. */
export function readSee(text: string): { list: string } | null { const m = text.length > 200 ? null : SEE.exec(text.trim()); return m ? { list: m[3] ?? '' } : null; }
