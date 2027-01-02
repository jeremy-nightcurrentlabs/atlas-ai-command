// What a command changed. The file tools say themselves what they do to a file (see answers.ts); a command does not. So before a
// command that a model runs, Atlas notes how every file of the workspace is, and copies those a command may change. When the
// command has ended, also when it was stopped, what differs goes into the memory of the answer, and can be undone like the rest.
//
//   - Only while the answer is at work: its copies lie in before-command/ in Atlas's data folder and go when it ends.
//   - The copies of one answer are one file (pack), because thousands of small files take long to make. index.json says what is where.
//   - Links are not followed. Files that usually hold passwords are not copied, nor is anything of Atlas's own.
//   - What cannot be restored is named with the reason: too large, private, or in a folder Atlas does not follow.
//   - Atlas cannot tell who changed a file while a command ran. That is taken for the command. What was found changed after a crash,
//     or while only programs were tried in a copy (parts/trials.ts), is 'unsure': the person may well have done it.
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import path from 'node:path';
import type { Answers, By } from './answers.ts';
import { log } from './log.ts';
import { writeFileAtomic } from './paths.ts';
import type { ToolCtx } from './tools/types.ts';
import { GIT_PART, Workspaces } from './workspace.ts';

/** Folders that programs fill: not copied, as in workspace.ts. MADE: what a build makes, looked over by name, size and date. PARTS: what was installed, only its top and the files that say what is in it. */
const MADE = new Set(['dist', 'build', 'target', '.next']), PARTS = new Set(['node_modules', '.venv', 'venv']), SKIP = new Set([...MADE, ...PARTS, '__pycache__', '.cache']);
const MARKS = ['.package-lock.json', '.yarn-state.yml', '.yarn-integrity', '.modules.yaml', 'pyvenv.cfg'];
/** files: so many are noted. inside: so many are looked over in folders that builds fill. one: the largest file that is copied. all: the copies of one answer together. ms: the time a look, and the copying after it, may take. */
export type Limits = { files: number; inside: number; one: number; all: number; ms: number };
export const LIMITS: Limits = { files: 20_000, inside: 5000, one: 8 * 1024 * 1024, all: 256 * 1024 * 1024, ms: 4000 };
/** So many files are entered in one go. */
const AT_ONCE = 100;
/** How long the core works at this in one go, before anything else gets its turn. */
const TURN_MS = 20;

/** sig: what the disk says about it without reading. late: it was written so shortly before that look that one more change could get the same sig, so only reading it tells. print and at: only when it was copied. why: it was not, and the reason. */
type Entry = { sig: string; size: number; mode: number; late?: boolean; print?: string; at?: number; why?: string };
type Look = { files: Map<string, Entry>; dirs: Set<string>; folders: Map<string, string>; git: string; blind: string[]; whole: boolean; at: number };      // at: when the look began. folders: those that are not followed, and what they look like from outside
type Snap = { answer: string; ws: string; dir: string; now?: Look; running: number; /** so many of them are trials in a copy */ trials: number; queue: Promise<unknown> };

const PRIVATE = 'files like this usually hold passwords or keys, so Atlas keeps no copy of it', LINK = 'it is a link, and Atlas does not follow or copy links';
const BIG = 'it is too large, so Atlas had no copy of it', FULL = 'there were too many or too large files to copy them all, and this is one Atlas had no copy of';
const UNREAD = 'Atlas could not read it before the command ran, so it has no copy of it', FOLDER = 'Atlas does not follow what programs do inside this folder';
/** What stands for a folder with more in it than is looked over. */
const MORE = 'more';
const HISTORY = 'the version history was changed by a command, and Atlas does not take that back';
const NOT_ALL = 'this project has more files than Atlas can look through before a command, so not everything a command changed is known';
const FAILED = 'Atlas could not look at the project before or after a command, so what that command changed is not known';

const NAME = /^[\w-]{1,64}$/;
const up = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const turn = () => new Promise<void>(r => { setImmediate(r); });
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

export class BeforeCommand {
  private d: { root: string; workspaces: Workspaces; answers: () => Answers; limits: Limits };
  private snaps = new Map<string, Snap>();
  private taking = new Map<string, Promise<boolean>>();
  constructor(d: { root: string; workspaces: Workspaces; answers: () => Answers; limits?: Partial<Limits> }) { this.d = { ...d, limits: { ...LIMITS, ...d.limits } }; }
  private get base() { return path.join(this.d.root, 'before-command'); }

  /** One thing after another for each answer: two helpers may run commands at the same time. */
  private inLine<T>(s: Snap, fn: () => Promise<T>): Promise<T> { const next = s.queue.then(fn, fn); s.queue = next.catch(() => {}); return next; }

  private doer(s: Snap): By { return s.running > s.trials ? 'command' : 'unsure'; }
  /** Call right before the command starts. trial: it works in a copy. Answers what after() needs, or null when there is nothing to remember it for. Never throws. */
  async before(ctx: Pick<ToolCtx, 'jobId' | 'root'>, ws: string, trial = false): Promise<Snap | null> {
    const answer = ctx.root ?? ctx.jobId; if (!answer || !NAME.test(answer) || !NAME.test(ws)) return null;
    const key = `${answer} ${ws}`; let s = this.snaps.get(key);
    if (!s) this.snaps.set(key, s = { answer, ws, dir: path.join(this.base, answer, ws), running: 0, trials: 0, queue: Promise.resolve() });
    const snap = s;
    await this.inLine(snap, async () => {
      try {
        // Left by a command that was cut off: that is entered first, or its copies would be written over.
        if (!snap.now && !snap.running && !await this.takeUp(answer, ws, true)) throw new Error('what an earlier command changed could not be looked at yet');
        // Another command is at work: what differs by now is its doing. Otherwise it was the file tools or the person.
        if (snap.running && snap.now) await this.compare(snap, this.doer(snap)); else await this.note(snap);
        if (!snap.now!.whole) this.lost(snap, '.', NOT_ALL);
        fs.writeFileSync(path.join(snap.dir, 'running'), '');
      } catch (e) { snap.now = undefined; this.failed(snap, e); }
      snap.running++; if (trial) snap.trials++;
    });
    return snap;
  }

  /** Call when the command has ended, however it ended. Never throws. */
  async after(s: Snap | null, trial = false): Promise<void> {
    if (!s) return;
    await this.inLine(s, async () => {
      try { if (s.now) await this.compare(s, this.doer(s), s.running > 1); else this.lost(s, '.', FAILED); } catch (e) { this.failed(s, e); }
      if (trial) s.trials--;
      if (--s.running || !s.now) return;
      try { fs.rmSync(path.join(s.dir, 'running'), { force: true }); } catch (e) { this.failed(s, e); }
    });
  }

  /** A file tool was used in an answer, perhaps while a command of it runs: what the tool did is in the ledger already, and is not the command's. */
  used(answer: string | undefined) {
    for (const s of this.snaps.values()) if (s.answer === answer && s.running) {
      // Noted at once, before the command can change it further.
      const mine = this.known(s);
      void this.inLine(s, async () => { try { if (s.now && s.running) await this.renew(s, mine); } catch (e) { this.failed(s, e); } });
    }
  }

  /** The answer is over: its copies go, unless they are still needed for a folder that cannot be reached now. */
  async ended(answer: string): Promise<void> {
    if (!NAME.test(answer)) return;
    for (const [k, s] of [...this.snaps]) if (s.answer === answer) { await s.queue; this.snaps.delete(k); }
    await this.recoverOne(answer);
  }

  /** At the start of Atlas: commands that were cut off by a crash. What differs may be their doing or the person's. */
  async recover(_held?: Iterable<string>): Promise<void> { for (const answer of list(this.base)) await this.recoverOne(answer); }
  /** The same for one answer, right before anybody looks at what it changed. true: nothing is left to find out. false: its folder is not there now, such as one on a drive that is not connected. */
  async recoverOne(answer: string): Promise<boolean> {
    if (!NAME.test(answer)) return true;
    let all = true;
    for (const ws of list(path.join(this.base, answer))) if (!await this.takeUp(answer, ws)) all = false;
    // Only when nothing is in it.
    try { fs.rmdirSync(path.join(this.base, answer)); } catch { /* something is in it, or it is gone */ }
    return all;
  }
  /** Enters what a command that was cut off had changed, and takes its copies away. mine: before() itself asks. A look that is in use is left alone. */
  private takeUp(answer: string, ws: string, mine = false): Promise<boolean> {
    const key = `${answer} ${ws}`, going = this.taking.get(key); if (going) return going;
    if (!mine && this.snaps.has(key)) return Promise.resolve(true);
    const dir = path.join(this.base, answer, ws), work = (async () => {
      if (fs.existsSync(path.join(dir, 'running'))) {
        const place = () => this.d.workspaces.list().find(x => x.id === ws), w = place(), s: Snap = { answer, ws, dir, running: 0, trials: 0, queue: Promise.resolve() };
        if (w && !w.exists) return false;
        if (w) { try { s.now = this.saved(dir); await this.compare(s, 'unsure'); } catch (e) { if (place()?.exists === false) return false; this.failed(s, e); } }
      }
      this.gone(dir); return true;
    })().finally(() => this.taking.delete(key));
    this.taking.set(key, work); return work;
  }

  // ---------- looking

  private folder(ws: string) { return fs.realpathSync.native(this.d.workspaces.get(ws).path); }

  /** How everything in the workspace is now. Nothing is read, only named and measured. */
  private async look(ws: string): Promise<Look> {
    const root = this.folder(ws), own = fs.realpathSync.native(this.d.root), { files: most, ms } = this.d.limits, until = Date.now() + ms;
    const out: Look = { files: new Map(), dirs: new Set(['']), folders: new Map(), git: this.history(root), blind: [], whole: true, at: Date.now() }, room = { n: this.d.limits.inside, until: Date.now() + ms / 4 }, todo = ['']; let since = Date.now();
    while (todo.length) {
      const at = todo.pop()!, dir = path.join(root, at); let all: fs.Dirent[];
      try { all = fs.readdirSync(dir, { withFileTypes: true }); } catch { if (fs.existsSync(dir)) out.blind.push(at); continue; }
      for (const e of all) {
        const p = at ? `${at}/${e.name}` : e.name, full = path.join(root, p);
        if (GIT_PART(e.name)) continue;
        if (e.isDirectory()) {
          if (full === own) continue;
          if (!SKIP.has(e.name)) { out.dirs.add(p); todo.push(p); } else if (e.name !== '__pycache__') out.folders.set(p, MADE.has(e.name) ? await this.outside(full, room) : PARTS.has(e.name) ? parts(full) : '');
        } else if (e.isFile() || e.isSymbolicLink()) {
          if (out.files.size >= most || Date.now() > until) { out.whole = false; return out; }
          const f = entry(full, e.name); if (f) out.files.set(p, f);
        }
        if (Date.now() - since > TURN_MS) { await turn(); since = Date.now(); }
      }
    }
    return out;
  }
  /** What a folder that builds fill looks like: names, sizes and dates of all in it, as far as there is room and time. */
  private async outside(dir: string, room: { n: number; until: number }): Promise<string> {
    const h = crypto.createHash('sha256'), todo = ['']; let since = Date.now();
    while (todo.length) {
      const at = todo.pop()!; let all: fs.Dirent[];
      try { all = fs.readdirSync(path.join(dir, at), { withFileTypes: true }); } catch { h.update(`${at}?\n`); continue; }
      for (const e of all.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (--room.n < 0 || Date.now() > room.until) return MORE;
        const p = at ? `${at}/${e.name}` : e.name;
        if (e.isDirectory()) { h.update(`${p}/\n`); todo.push(p); } else h.update(`${p} ${signOf(path.join(dir, p))}\n`);
        if (Date.now() - since > TURN_MS) { await turn(); since = Date.now(); }
      }
    }
    return h.digest('hex');
  }
  /** Where the version history stands: what is saved last, and on which branch. */
  private history(root: string): string {
    // Read only where it really is, and only when it is an ordinary small file.
    const read = (p: string) => { try { const full = path.join(root, '.git', p); return fs.realpathSync.native(full) === full ? this.bytes(full, 4096).toString('utf8').trim().slice(0, 300) : ''; } catch { return ''; } };
    const head = read('HEAD'), ref = /^ref: (refs\/[\w./-]+)$/.exec(head)?.[1];
    return !ref || ref.includes('..') ? head : `${head} ${read(ref)}`;
  }

  // ---------- copying

  /** Notes how all is now, and copies what is not copied yet. */
  private async note(s: Snap) {
    const next = await this.look(s.ws), had = s.now?.files;
    let since = Date.now();
    if (had) for (const [p, f] of next.files) {
      const old = had.get(p); if (old?.sig !== f.sig || old.at === undefined) continue;
      if (!old.late || this.printNow(s, p) === old.print) next.files.set(p, { ...old, late: f.late });
      if (Date.now() - since > TURN_MS) { await turn(); since = Date.now(); }
    }
    s.now = next;
    // Copies of versions that are gone fill the pack: it begins anew before they take the room of the others.
    const pack = path.join(s.dir, 'pack'), size = fs.statSync(pack, { throwIfNoEntry: false })?.size ?? 0, live = [...next.files.values()].reduce((n, f) => n + (f.at === undefined ? 0 : f.size), 0);
    if (size > this.d.limits.all / 2 && live < size / 2) { fs.rmSync(pack); for (const f of next.files.values()) f.at = f.print = undefined; }
    await this.copy(s, next.files);
  }
  private async copy(s: Snap, files: Map<string, Entry>) {
    const root = this.folder(s.ws), { one, all, ms } = this.d.limits, until = Date.now() + ms;
    fs.mkdirSync(s.dir, { recursive: true, mode: 0o700 });
    const fd = fs.openSync(path.join(s.dir, 'pack'), 'a', 0o600); let since = Date.now();
    try {
      let end = fs.fstatSync(fd).size;
      for (const [p, f] of files) {
        if (f.at !== undefined || f.why === PRIVATE || f.why === LINK) continue;
        if (f.size > one) { f.why = BIG; continue; }
        if (end + f.size > all || Date.now() > until) { f.why = FULL; continue; }
        try {
          const b = this.bytes(path.join(root, p), one);
          fs.writeSync(fd, b); f.at = end; end += b.length; f.size = b.length; f.print = sha(b); f.why = undefined;
        } catch { f.why = UNREAD; end = fs.fstatSync(fd).size; }
        if (Date.now() - since > TURN_MS) { await turn(); since = Date.now(); }
      }
    } finally { fs.closeSync(fd); }
    this.save(s);
  }
  /** The print of a file as it is now, or undefined when it cannot be read. */
  private printNow(s: Snap, p: string): string | undefined { try { return sha(this.bytes(path.join(this.folder(s.ws), p), Infinity)); } catch { return undefined; } }
  /** What is in a file. A link that took its place meanwhile is not followed. */
  private bytes(full: string, most: number): Buffer {
    if (!fs.lstatSync(full).isFile()) throw new Error('not a file that can be copied');
    const fd = fs.openSync(full, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    try {
      const st = fs.fstatSync(fd), name = fs.lstatSync(full);
      if (!st.isFile() || !name.isFile() || st.ino !== name.ino || st.size > most) throw new Error('not a file that can be copied');
      return fs.readFileSync(fd);
    } finally { fs.closeSync(fd); }
  }
  /** Only these files are noted anew: null, it is gone. */
  private async renew(s: Snap, paths: Map<string, string | null>) {
    const root = this.folder(s.ws), files = s.now!.files, news = new Map<string, Entry>();
    for (const [p, print] of paths) {
      if (print === null) { files.delete(p); continue; }
      const had = files.get(p), f = entry(path.join(root, p), p.split('/').pop()!);
      if (!f || (f.sig === had?.sig && !had.late) || had?.print === print) continue;
      files.set(p, f); news.set(p, f); for (let d = up(p); d; d = up(d)) s.now!.dirs.add(d);
    }
    if (news.size) await this.copy(s, news); else this.save(s);
  }

  private save(s: Snap) {
    const n = s.now!;
    writeFileAtomic(path.join(s.dir, 'index.json'), JSON.stringify({ files: [...n.files], dirs: [...n.dirs], folders: [...n.folders], git: n.git, blind: n.blind, whole: n.whole, at: n.at }));
  }
  private saved(dir: string): Look {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    return { files: new Map(j.files), dirs: new Set(j.dirs), folders: new Map(j.folders), git: String(j.git), blind: j.blind, whole: j.whole === true, at: Number(j.at) || 0 };
  }

  // ---------- comparing

  /** Enters all that differs from what was noted, and goes on from how it is now. more: another command still runs, so new files are copied at once. */
  private async compare(s: Snap, by: By, more = true) {
    const root = this.folder(s.ws), was = s.now!, now = await this.look(s.ws), said = by === 'unsure' ? this.known(s) : new Map<string, string | null>();
    const there = (p: string) => { try { fs.lstatSync(path.join(root, p)); return true; } catch (e) { return !['ENOENT', 'ENOTDIR'].includes(String((e as NodeJS.ErrnoException).code)); } };
    // Not everything was looked at: a file that is not on the list may have been there all the time.
    const unseen = (p: string) => !was.whole || was.blind.some(b => b === '' || p.startsWith(b + '/'));
    const enter: [string, () => void][] = [], ledger = this.d.answers();
    let since = Date.now(); const rest = async () => { if (Date.now() - since > TURN_MS) { await turn(); since = Date.now(); } };
    this.capitals(s, was, now, there, by, enter);
    // What another answer did with the file tools meanwhile is in its own ledger.
    const others: string[] = [], theirs = (p: string) => { if (!ledger.wroteSince(s.ws, p, was.at, s.answer)) return false; others.push(p); return true; };
    for (const [p, f] of was.files) {
      await rest();
      if (now.files.has(p) || there(p) && !now.dirs.has(p)) continue;
      if ((said.has(p) && said.get(p) === null) || theirs(p)) continue;
      enter.push([p, () => { if (f.at === undefined) this.lost(s, p, f.why ?? UNREAD, 'deleted'); else ledger.deleted(s.answer, s.ws, p, this.kept(s, p, f, 'deleted'), false, by); }]);
    }
    for (const [p, f] of now.files) {
      await rest();
      const old = was.files.get(p), same = old?.sig === f.sig;
      if (same && !(old.late && old.print)) { now.files.set(p, old); continue; }
      let print: string | undefined;
      if (f.why === undefined && (old?.print || said.has(p))) { try { print = sha(this.bytes(path.join(root, p), Infinity)); } catch { /* it cannot be read now: it counts as changed */ } }
      if (same && print === undefined) { now.files.set(p, old); continue; }
      if (print !== undefined && (said.get(p) === print)) continue;
      // Written again with the same words: nothing changed.
      if (old?.print && old.print === print) { now.files.set(p, { ...old, sig: f.sig, mode: f.mode, late: f.late }); continue; }
      if ((!old && unseen(p)) || theirs(p)) continue;
      enter.push([p, () => {
        if (f.why) this.lost(s, p, f.why);
        else if (!old) ledger.wrote(s.answer, s.ws, { path: p, created: true, was: null, folders: this.news(was, p), by });
        else if (old.at === undefined) this.lost(s, p, old.why ?? UNREAD);
        else ledger.wrote(s.answer, s.ws, { path: p, kept: this.kept(s, p, old, 'changed'), created: false, was: old.print, by });
      }]);
    }
    await this.enterAll(s, enter);
    const empty = this.empty(s, was, now, there, p => unseen(p) || others.some(o => o.startsWith(p + '/')) || theirs(p), by);
    await this.enterAll(s, empty);
    for (const [p, is] of now.folders) { const had = was.folders.get(p); if (is && (had === undefined ? !unseen(p) : had !== is || is === MORE)) this.lost(s, p, FOLDER); }
    for (const p of was.folders.keys()) if (!now.folders.has(p) && !there(p)) this.lost(s, p, FOLDER);
    if (!now.whole) this.lost(s, '.', NOT_ALL);
    if (was.git !== now.git) this.lost(s, '.git', HISTORY);
    s.now = now;
    if (more && s.running) await this.copy(s, now.files);
  }
  /** Where capitals make no difference, a file or folder whose name got others is still the same one: moved, not made. */
  private capitals(s: Snap, was: Look, now: Look, there: (p: string) => boolean, by: By, enter: [string, () => void][]) {
    const ledger = this.d.answers(), low = (p: string) => p.toLowerCase(), names = (l: Iterable<string>, not: { has(p: string): boolean }) => new Map([...l].filter(p => !not.has(p) && there(p)).map(p => [low(p), p]));
    const done = by === 'unsure' ? new Set(ledger.review(s.answer, s.ws).map(f => `${f.was} ${f.path}`)) : undefined;
    const move = (from: string, to: string, dir: boolean) => { if (!done?.has(`${from} ${to}`)) enter.push([to, () => ledger.moved(s.answer, s.ws, from, to, dir, [], by)]); };
    for (const to of [...now.dirs].filter(p => !was.dirs.has(p)).sort((a, b) => a.length - b.length)) {
      if (was.dirs.has(to)) continue;              // it went along with the folder it is in
      const from = [...was.dirs].find(p => low(p) === low(to) && !now.dirs.has(p)); if (from === undefined || !there(from)) continue;
      move(from, to, true);
      const at = (p: string) => (p === from || p.startsWith(from + '/') ? to + p.slice(from.length) : p);
      was.dirs = new Set([...was.dirs].map(at)); was.files = new Map([...was.files].map(([p, f]) => [at(p), f])); was.folders = new Map([...was.folders].map(([p, f]) => [at(p), f])); was.blind = was.blind.map(at);
    }
    const news = [...now.files.keys()].filter(p => !was.files.has(p)); if (!news.length) return;
    const olds = names(was.files.keys(), now.files);
    for (const to of news) {
      const from = olds.get(low(to)), f = from === undefined ? undefined : was.files.get(from), is = now.files.get(to)!; if (from === undefined || !f) continue;
      // Written as well: that comes first, under the name it had, so that both can be taken back one after the other.
      let print: string | undefined; try { print = is.why ? undefined : sha(this.bytes(path.join(this.folder(s.ws), to), Infinity)); } catch { /* it counts as changed */ }
      if (f.at === undefined ? f.sig !== is.sig : f.print !== print) enter.push([from, () => { if (f.at === undefined) this.lost(s, from, f.why ?? UNREAD); else ledger.wrote(s.answer, s.ws, { path: from, kept: this.kept(s, from, f, 'changed'), created: false, was: f.print, by }); }]);
      move(from, to, false); was.files.delete(from); was.files.set(to, { ...is, why: f.why, at: undefined, print: undefined });
    }
  }
  /** Folders without a file in them that a command made or took away. Those with files come and go with the files. */
  private empty(s: Snap, was: Look, now: Look, there: (p: string) => boolean, not: (p: string) => boolean, by: By): [string, () => void][] {
    const ledger = this.d.answers(), made = [...now.dirs].filter(p => !was.dirs.has(p)).sort((a, b) => a.length - b.length), out: [string, () => void][] = [];
    const full = new Set(['']); for (const p of was.files.keys()) for (let d = up(p); d && !full.has(d); d = up(d)) full.add(d);
    const less = [...was.dirs].filter(p => !now.dirs.has(p) && !full.has(p) && !there(p)), gone = less.filter(p => !less.includes(up(p)));
    if (!made.length && !gone.length) return out;
    const known = new Set(ledger.review(s.answer, s.ws).filter(f => f.dir).map(f => `${f.change} ${f.path}`));
    for (const p of made) if (!known.has(`made ${p}`) && !not(p)) out.push([p, () => ledger.madeFolder(s.answer, s.ws, p, [p], by)]);
    for (const p of gone) if (!known.has(`deleted ${p}`) && !not(p)) out.push([p, () => {
      const copy = path.join(s.dir, 'folder');
      try { for (const d of less) if (d === p || d.startsWith(p + '/')) fs.mkdirSync(path.join(copy, d.slice(p.length)), { recursive: true }); ledger.deleted(s.answer, s.ws, p, this.d.workspaces.keepCopy(s.ws, p, copy, 'deleted'), true, by); } finally { this.gone(copy); }
    }]);
    return out;
  }
  private async enterAll(s: Snap, all: [string, () => void][]) {
    for (let n = 0; n < all.length; n += AT_ONCE) {
      // The ledger is written down once for all of them.
      this.d.answers().together(() => { for (const [p, fn] of all.slice(n, n + AT_ONCE)) this.enter(s, p, fn); });
      await turn();
    }
  }
  /** The folders that were not there before, on the way to this file, the outermost first. Each is made only once. */
  private news(was: Look, p: string): string[] { const out: string[] = []; for (let d = up(p); d && !was.dirs.has(d); d = up(d)) { out.unshift(d); was.dirs.add(d); } return out; }
  /** One file that cannot be entered is named, and the others still are. */
  private enter(s: Snap, p: string, fn: () => void) { try { fn(); } catch (e) { log('terminal', 'a file a command changed could not be kept: ' + (e as Error).message.slice(0, 160)); this.lost(s, p, 'no copy of how it was could be kept'); } }
  /** Takes one copy out of the pack and makes it a kept version, as before any other change. */
  private kept(s: Snap, p: string, f: Entry, why: 'changed' | 'deleted'): string {
    const b = Buffer.alloc(f.size), out = path.join(s.dir, 'one'), fd = fs.openSync(path.join(s.dir, 'pack'), 'r');
    try { fs.readSync(fd, b, 0, f.size, f.at!); } finally { fs.closeSync(fd); }
    if (sha(b) !== f.print) throw new Error('the copy is damaged');
    try { fs.writeFileSync(out, b, { mode: 0o600 }); fs.chmodSync(out, f.mode | 0o600); return this.d.workspaces.keepCopy(s.ws, p, out, why); } finally { fs.rmSync(out, { force: true }); }
  }
  /** What the ledger says of files that are as the answer left them: their print, or null when it deleted them. */
  private known(s: Snap): Map<string, string | null> {
    const out = new Map<string, string | null>();
    try {
      const root = this.folder(s.ws);
      for (const f of this.d.answers().review(s.answer, s.ws)) {
        if (f.dir || f.lost) continue;
        if (f.was) out.set(f.was, null);
        if (f.state !== 'here') continue;
        if (f.change === 'deleted') out.set(f.path, null); else { try { out.set(f.path, sha(fs.readFileSync(path.join(root, f.path)))); } catch { /* gone just now */ } }
      }
    } catch (e) { this.failed(s, e); }
    return out;
  }

  private lost(s: Snap, p: string, why: string, change?: 'deleted') { try { this.d.answers().lost(s.answer, s.ws, p, why, change); } catch (e) { log('terminal', 'what a command changed could not be noted: ' + (e as Error).message.slice(0, 160)); } }
  private failed(s: Snap, e: unknown) { log('terminal', 'the look at the project around a command failed: ' + (e as Error).message.slice(0, 160)); this.lost(s, '.', FAILED); }
  private gone(dir: string) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { log('terminal', 'the copies from before a command could not be deleted: ' + (e as Error).message.slice(0, 160)); } }
}

function list(dir: string): string[] { try { return fs.readdirSync(dir); } catch { return []; } }
function entry(full: string, name: string): Entry | undefined {
  try {
    const st = fs.lstatSync(full), about = { size: st.size, mode: st.mode & 0o777 };
    if (st.isSymbolicLink()) return { ...about, sig: 'link ' + fs.readlinkSync(full), why: LINK };
    // Disks note the time in steps: many of a few thousandths of a second, old kinds of two seconds.
    const time = Math.max(st.mtimeMs, st.ctimeMs), late = Date.now() - time < (st.mtimeMs % 1000 ? 50 : 2000);
    return { ...about, ...(late ? { late } : {}), sig: `${st.size} ${st.mtimeMs} ${st.ctimeMs} ${st.ino}`, ...(Workspaces.describe(name, 0).sensitive ? { why: PRIVATE } : {}) };
  } catch { return undefined; }
}
/** What the disk says about a file without reading it. */
function signOf(full: string): string { try { const st = fs.lstatSync(full); return `${st.size} ${st.mtimeMs} ${st.ctimeMs} ${st.ino}`; } catch { return ''; } }
/** What a folder of installed parts looks like: its own date, and the files in it that say what is installed. */
function parts(full: string): string { let top = '-'; try { top = String(fs.lstatSync(full).mtimeMs); } catch { /* gone just now */ } return [top, ...MARKS.map(m => signOf(path.join(full, m)))].join(' '); }
