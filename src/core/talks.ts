// The owner's own conversations, kept on this PC so that they are there again after Atlas was closed: those of Try it, of Home and of each
// workspace. What people you invited and chat apps say never comes here.
//
//   - One file for each conversation, in the data folder under spaces/conversations, for the owner's account only and not encrypted. An
//     earlier version of Atlas looks at the top of the data folder only, and never at these, so it opens the same folder as before.
//   - Words, and the names of files that went along. Never what stood in a file. Pictures Atlas made are named by their number, and the
//     picture itself goes when its own time is over. What private.ts knows as private is blacked out before anything is written.
//   - A file that cannot be read, or that a later version wrote, is left alone: it is not shown, not changed and not counted away.
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import path from 'node:path';
import { log } from './log.ts';
import { writeFileAtomic } from './paths.ts';
import { clean } from './private.ts';

const VERSION = 1;
/** The oldest go only when there are more than this. */
export const MOST = 2000, MOST_BYTES = 500_000_000;
const MOST_TEXT = 200_000, MOST_NAME = 80, UNDO_MS = 10 * 60_000;
const CUT = '\n\n[The rest was too long to keep.]';

/** How words of strangers came into a conversation: a tool read some, or the owner handed some over. Then what goes out or lasts is asked about, also later. */
export type Outside = '' | 'read' | 'given';
/** The stronger of two marks: one is never taken away again. */
export const wider = (a: Outside = '', b: Outside = ''): Outside => (a === 'given' || b === 'given' ? 'given' : a || b);
export type KeptTurn = {
  role: 'you' | 'atlas'; text: string; at?: number;
  /** Names only. lost: pictures of the person's own that went along, as a number. */
  files?: string[]; lost?: number;
  /** Pictures Atlas made, by number. */
  pictures?: string[];
  job?: string; state?: string; brain?: string; ranOn?: string; error?: string; note?: string;
  /** In a workspace: the way of working, its number, what was pointed at and added, and which files were changed and undone. */
  kind?: string; flow?: string; seen?: string[]; added?: string[]; changed?: { path: string; change: string }[];
  undone?: { undone: string[]; left: { path: string; why: string }[]; again: boolean };
};
/** place: 'try', 'home' or 'ws:' and the number of a workspace. folder: that of the workspace, so that its conversations are found when it is added anew. */
export type KeptTalk = { version: number; id: string; place: string; folder?: string; name: string; named?: boolean; made: number; at: number; outside?: Outside; turns: KeptTurn[] };
type Row = Omit<KeptTalk, 'turns' | 'version' | 'made' | 'outside'> & { bytes: number; questions: number };
export type Listed = { id: string; name: string; at: number; questions: number; hit?: string };

export class TalkError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

const ID = /^[\da-f]{12}$/, PLACE = /^(?:try|home|ws:[\w-]{1,60})$/;
const KEY = /-----BEGIN [^-\n]+-----[\s\S]*?(?:-----END [^-\n]+-----|$)/g;

/** A text without what private.ts knows as private. It is looked through in pieces, so that a very long one takes no time worth mentioning. */
export function withoutPrivate(text: string): string {
  const out: string[] = [];
  for (const part of text.replace(KEY, '[hidden]').split(/(\s{40,})/)) {
    if (!part.trim()) { out.push(part); continue; }
    let rest = part;
    while (rest.length > 4000) {
      const head = rest.slice(0, 4000), line = head.lastIndexOf('\n'), gap = line > 1000 ? line : head.lastIndexOf(' '), at = gap > 1000 ? gap + 1 : 4000;
      out.push(clean(rest.slice(0, at))); rest = rest.slice(at);
    }
    out.push(clean(rest));
  }
  return out.join('');
}

const words = (v: unknown, most = MOST_TEXT): string => { const s = typeof v === 'string' ? v : ''; return withoutPrivate(s.length > most ? s.slice(0, most) + (most === MOST_TEXT ? CUT : '') : s); };
const list = <T>(v: unknown, read: (x: any) => T | null, most = 200): T[] => (Array.isArray(v) ? v.slice(0, most).map(read).filter((x): x is Awaited<T> & {} => x !== null && x !== undefined) : []);
const name = (v: unknown) => (typeof v === 'string' && v ? words(v, 300) : null);
const code = (v: unknown) => (typeof v === 'string' && /^[\w-]{1,80}$/.test(v) ? v : undefined);

/** One turn, as it may be written: only what is named here, and nothing private. */
export function readTurn(v: any): KeptTurn {
  if (!v || typeof v !== 'object' || (v.role !== 'you' && v.role !== 'atlas')) throw new TalkError(400, 'That is not a part of a conversation.');
  const t: KeptTurn = { role: v.role, text: words(v.text) };
  if (Number.isFinite(v.at) && v.at > 0) t.at = v.at;
  for (const k of ['job', 'flow', 'kind', 'state'] as const) { const c = code(v[k]); if (c) t[k] = c; }
  for (const k of ['brain', 'ranOn'] as const) if (typeof v[k] === 'string' && v[k]) t[k] = words(v[k], 120);
  for (const k of ['error', 'note'] as const) if (typeof v[k] === 'string' && v[k]) t[k] = words(v[k], 2000);
  for (const k of ['files', 'seen'] as const) { const l = list(v[k], name); if (l.length) t[k] = l; }
  const added = list(v.added, x => (typeof x === 'string' ? words(x, 20_000) : null)), pictures = list(v.pictures, x => code(x) ?? null), changed = list(v.changed, x => (typeof x?.path === 'string' && ['made', 'changed', 'deleted'].includes(x.change) ? { path: x.path.slice(0, 1000), change: x.change as string } : null), 2000);
  if (added.length) t.added = added; if (pictures.length) t.pictures = pictures; if (changed.length) t.changed = changed;
  if (Number.isInteger(v.lost) && v.lost > 0) t.lost = Math.min(v.lost, 100);
  if (v.undone && typeof v.undone === 'object') t.undone = { undone: list(v.undone.undone, x => (typeof x === 'string' ? x.slice(0, 1000) : null), 2000), left: list(v.undone.left, x => (typeof x?.path === 'string' && typeof x.why === 'string' ? { path: x.path.slice(0, 1000), why: x.why.slice(0, 300) } : null), 2000), again: v.undone.again === true };
  return t;
}

/** A conversation is called by its first question, until the owner calls it something else. */
export function nameFrom(turns: KeptTurn[]): string {
  const s = (turns.find(t => t.role === 'you' && t.text.trim())?.text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= MOST_NAME) return s;
  const cut = s.slice(0, MOST_NAME - 3), at = cut.lastIndexOf(' ');
  return `${(at > 30 ? cut.slice(0, at) : cut).replace(/[\ud800-\udbff]$/, '')}...`;
}

export class Talks {
  private dir: string; private keep: () => boolean; private now: () => number; private most: number; private mostBytes: number;
  private rows?: Map<string, Row>; private unread = new Set<string>();
  private at?: Record<string, string>;
  /** Deleted since Atlas was opened: a window that did not hear of it must not write them anew. */
  private deleted = new Set<string>();
  private gone = new Map<string, { talk: KeptTalk; current: boolean; timer: NodeJS.Timeout }>();
  private listeners: ((ids: string[] | 'all') => void)[] = [];

  constructor(o: { dir: string; on: () => boolean; now?: () => number; most?: number; mostBytes?: number }) {
    this.dir = o.dir; this.keep = o.on; this.now = o.now ?? Date.now; this.most = o.most ?? MOST; this.mostBytes = o.mostBytes ?? MOST_BYTES;
  }

  on(): boolean { return this.keep(); }
  /** Who shows a conversation is told when it was deleted. */
  onGone(f: (ids: string[] | 'all') => void) { this.listeners.push(f); }
  stop() { for (const g of this.gone.values()) clearTimeout(g.timer); this.gone.clear(); }

  // ---------- on disk

  private file(id: string) { if (!ID.test(id)) throw new TalkError(400, 'Which conversation?'); return path.join(this.dir, `${id}.json`); }
  private read(id: string): KeptTalk | null {
    try {
      const v = JSON.parse(fs.readFileSync(this.file(id), 'utf8'));
      if (v?.version !== VERSION || v.id !== id || !PLACE.test(v.place) || typeof v.name !== 'string' || !Number.isFinite(v.at) || !Array.isArray(v.turns) || !v.turns.every((t: any) => (t?.role === 'you' || t?.role === 'atlas') && typeof t.text === 'string')) return null;
      return v;
    } catch { return null; }
  }
  private row(t: KeptTalk, bytes: number): Row { return { id: t.id, place: t.place, folder: t.folder, name: t.name, named: t.named, at: t.at, bytes, questions: t.turns.filter(x => x.role === 'you').length }; }
  private all(): Map<string, Row> {
    if (this.rows) return this.rows;
    const rows = this.rows = new Map<string, Row>(); let names: string[] = [];
    try { names = fs.readdirSync(this.dir); } catch { return rows; }
    for (const n of names) {
      const id = /^([\da-f]{12})\.json$/.exec(n)?.[1]; if (!id) continue;
      const t = this.read(id);
      if (t) { let bytes = 0; try { bytes = fs.statSync(this.file(id)).size; } catch { /* only for the count */ } rows.set(id, this.row(t, bytes)); } else this.unread.add(id);
    }
    if (this.unread.size) log('talks', `${this.unread.size} kept conversations could not be read and were left as they are`);
    return rows;
  }
  private write(t: KeptTalk) {
    const rows = this.all(); if (this.unread.has(t.id)) throw new TalkError(409, 'That conversation cannot be read, so it was left as it is.');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const text = JSON.stringify(t); writeFileAtomic(this.file(t.id), text); rows.set(t.id, this.row(t, Buffer.byteLength(text)));
  }
  private get currents(): Record<string, string> {
    if (this.at) return this.at;
    let v: any = null; try { v = JSON.parse(fs.readFileSync(path.join(this.dir, 'current.json'), 'utf8')); } catch { /* nothing was open */ }
    this.at = Object.fromEntries(Object.entries(v?.version === VERSION && v.open && typeof v.open === 'object' ? v.open : {}).filter((e): e is [string, string] => PLACE.test(e[0]) && typeof e[1] === 'string' && ID.test(e[1])));
    return this.at;
  }
  /** Beyond a generous limit the oldest go. One that is open anywhere stays. */
  private prune() {
    const rows = this.all(), open = new Set(Object.values(this.currents)); let bytes = [...rows.values()].reduce((n, r) => n + r.bytes, 0), left = rows.size, n = 0;
    if (left <= this.most && bytes <= this.mostBytes) return;
    for (const r of [...rows.values()].sort((a, b) => a.at - b.at)) {
      if (left <= this.most && bytes <= this.mostBytes) break;
      if (open.has(r.id)) continue;
      fs.rmSync(this.file(r.id), { force: true }); rows.delete(r.id); left--; bytes -= r.bytes; n++;
    }
    if (n) log('talks', `the oldest ${n} kept conversations were deleted, because there were more than Atlas keeps`);
  }

  // ---------- what the screens do

  newId(): string { return crypto.randomBytes(6).toString('hex'); }
  /** What is open in a place. '' : nothing. */
  current(place: string): string { const id = this.currents[place] ?? ''; return id && this.all().has(id) ? id : ''; }
  open(place: string, id: string) {
    if (!PLACE.test(place)) throw new TalkError(400, 'Which screen?');
    const now = this.currents; if ((now[place] ?? '') === id) return;
    if (id) { if (!this.all().has(id)) throw new TalkError(404, 'That conversation is not there any more.'); now[place] = id; } else delete now[place];
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 }); writeFileAtomic(path.join(this.dir, 'current.json'), JSON.stringify({ version: VERSION, open: now }));
  }
  /**
   * Writes the turns of a conversation from number `from` on: what stood there and after it is replaced. Without `from` they are added at the end.
   * False while the owner does not want conversations kept: then nothing is written at all.
   * had: how many turns the window believes are kept. 409 when there are others, because another window wrote too; 410 when it was deleted.
   */
  put(id: string, place: string, turns: unknown, o: { from?: number; had?: number; folder?: string; outside?: Outside } = {}): boolean {
    if (!this.keep()) return false;
    const file = this.file(id); if (!PLACE.test(place)) throw new TalkError(400, 'Which screen?');
    if (!Array.isArray(turns) || turns.length > 5000) throw new TalkError(400, 'That is not a part of a conversation.');
    if (this.deleted.has(id)) throw new TalkError(410, 'That conversation is not there any more.');
    const had = this.all().has(id) ? this.read(id) : null, from = o.from ?? had?.turns.length ?? 0;
    if (!had && fs.existsSync(file)) { this.unread.add(id); this.rows!.delete(id); throw new TalkError(409, 'That conversation cannot be read, so it was left as it is.'); }
    if (had && had.place !== place && !(o.folder && had.folder === o.folder)) throw new TalkError(409, 'That conversation belongs to another screen.');
    if (o.had !== undefined && o.had !== (had?.turns.length ?? 0)) throw new TalkError(409, 'The whole conversation is needed.');
    if (!Number.isInteger(from) || from < 0 || from > (had?.turns.length ?? 0)) throw new TalkError(409, 'The whole conversation is needed.');
    const all = [...(had?.turns.slice(0, from) ?? []), ...turns.map(readTurn)]; if (!all.length) throw new TalkError(400, 'There is nothing in it.');
    const now = this.now(), outside = wider(had?.outside, o.outside);
    this.write({ ...(had ?? { version: VERSION, id, made: now, name: '' }), place, ...(o.folder ? { folder: o.folder } : {}), ...(outside ? { outside } : {}), name: had?.named ? had.name : nameFrom(all), at: now, turns: all });
    this.open(place, id); this.prune(); return true;
  }
  get(id: string): KeptTalk { const t = this.all().has(id) ? this.read(id) : null; if (!t) throw new TalkError(404, 'That conversation is not there any more.'); return t; }
  /** Changes one turn of a conversation that was written already, such as when its answer is there. */
  change(id: string, which: (t: KeptTurn) => boolean, to: (t: KeptTurn) => KeptTurn | null): boolean {
    if (!this.keep() || !this.all().has(id)) return false;
    const t = this.read(id), i = t?.turns.findLastIndex(which) ?? -1; if (!t || i < 0) return false;
    const now = to(t.turns[i]); if (!now) return false;
    t.turns[i] = readTurn(now); t.at = this.now(); this.write(t); return true;
  }
  /** Words of strangers came into it, also while no window showed it. */
  mark(id: string, outside: Outside) { const t = this.keep() && this.all().has(id) ? this.read(id) : null, to = wider(t?.outside, outside); if (t && to !== (t.outside ?? '')) this.write({ ...t, outside: to }); }
  /** How words of strangers came into it. */
  outside(id: string): Outside { return (this.all().has(id) && this.read(id)?.outside) || ''; }
  rename(id: string, to: unknown) {
    const t = this.get(id); if (typeof to !== 'string' || !to.trim()) throw new TalkError(400, 'Type a name first.');
    t.name = words(to.replace(/\s+/g, ' ').trim(), MOST_NAME); t.named = true; this.write(t);
  }
  /** Those of a place, the newest first. With words to look for, those that have all of them in their name or in what was said. */
  async list(place: string, o: { find?: string; folder?: string } = {}): Promise<Listed[]> {
    const find = (o.find ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 12), out: Listed[] = [];
    for (const r of [...this.all().values()].filter(x => x.place === place || (!!o.folder && x.folder === o.folder)).sort((a, b) => b.at - a.at)) {
      const row: Listed = { id: r.id, name: r.name, at: r.at, questions: r.questions };
      if (!find.length || find.every(w => r.name.toLowerCase().includes(w))) { out.push(row); continue; }
      let t: KeptTalk; try { t = JSON.parse(await fs.promises.readFile(this.file(r.id), 'utf8')); } catch { continue; }
      const text = [r.name, ...t.turns.flatMap(x => [x.text, ...(x.added ?? []), ...(x.files ?? [])])].join('\n'), low = text.toLowerCase(); if (!find.every(w => low.includes(w))) continue;
      const word = find.find(w => !r.name.toLowerCase().includes(w))!, at = text.toLowerCase().indexOf(word, r.name.length), a = Math.max(0, at - 40);
      out.push({ ...row, hit: `${a ? '...' : ''}${text.slice(a, at + 80).replace(/\s+/g, ' ').trim()}${at + 80 < text.length ? '...' : ''}` });
    }
    return out;
  }
  count(): number { return this.all().size; }
  /** Files that are there and cannot be read. */
  unreadable(): number { this.all(); return this.unread.size; }

  // ---------- deleting

  /** Deletes one. It can be brought back for ten minutes, from memory only. */
  remove(id: string) {
    const talk = this.get(id), current = this.currents[talk.place] === id;
    fs.rmSync(this.file(id), { force: true }); this.all().delete(id); this.deleted.add(id); if (current) this.open(talk.place, '');
    clearTimeout(this.gone.get(id)?.timer); const timer = setTimeout(() => this.gone.delete(id), UNDO_MS); timer.unref(); this.gone.set(id, { talk, current, timer });
    for (const f of this.listeners) f([id]);
  }
  /** Brings a deleted one back. Says whether it was the one that was open. */
  restore(id: string): boolean {
    const g = this.gone.get(id); if (!g) throw new TalkError(409, 'That cannot be undone any more.');
    this.write(g.talk); this.deleted.delete(id); clearTimeout(g.timer); this.gone.delete(id); return g.current;
  }
  /** Its words stand in another one now ("New conversation" was taken back). */
  merged(id: string) { if (!this.all().has(id)) return; fs.rmSync(this.file(id), { force: true }); this.all().delete(id); }
  /** All of them, also those that cannot be read. */
  clear(): number {
    const n = this.count() + this.unread.size; this.stop();
    for (const id of [...this.all().keys(), ...this.unread]) this.deleted.add(id);
    fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }); this.rows = new Map(); this.unread.clear(); this.at = {};
    for (const f of this.listeners) f('all');
    return n;
  }
}
