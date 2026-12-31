// What a command changed. The file tools say themselves what they do to a file (see answers.ts); a command does not. So before a
// command that a model runs, Atlas notes how every file of the workspace is, and copies those a command may change. When the
// command has ended, also when it was stopped, what differs goes into the memory of the answer, and can be undone like the rest.
//
//   - Only while the answer is at work: its copies lie in before-command/ in Atlas's data folder and go when it ends.
//   - The copies of one answer are one file (pack), because thousands of small files take long to make. index.json says what is where.
//   - Links are not followed. Files that usually hold passwords are not copied, nor is anything of Atlas's own.
//   - What cannot be restored is named with the reason: too large, private, or in a folder Atlas does not follow.
//   - Atlas cannot tell who changed a file while a command ran. That is taken for the command. What was found changed after a crash
//     is only 'unsure': the person may have done it since.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Answers, By } from './answers.ts';
import { log } from './log.ts';
import { writeFileAtomic } from './paths.ts';
import type { ToolCtx } from './tools/types.ts';
import { GIT_PART, Workspaces } from './workspace.ts';

/** Folders that are made anew by programs: not looked into, as in workspace.ts. The first ones are named when they come, go or change. */
const TOLD = new Set(['node_modules', '.venv', 'venv', 'dist', 'build', 'target', '.next']), SKIP = new Set([...TOLD, '__pycache__', '.cache']);
/** files: so many are noted. one: the largest file that is copied. all: the copies of one answer together. ms: the time a look, and the copying after it, may take. */
export type Limits = { files: number; one: number; all: number; ms: number };
export const LIMITS: Limits = { files: 20_000, one: 8 * 1024 * 1024, all: 256 * 1024 * 1024, ms: 4000 };
/** So many files are entered in one go. */
const AT_ONCE = 100;
/** How long the core works at this in one go, before anything else gets its turn. */
const TURN_MS = 20;

/** sig: what the disk says about it without reading. print and at: only when it was copied. why: it was not, and the reason. */
type Entry = { sig: string; size: number; mode: number; print?: string; at?: number; why?: string };
type Look = { files: Map<string, Entry>; dirs: Set<string>; folders: Map<string, string>; git: string; blind: string[]; whole: boolean };
type Snap = { answer: string; ws: string; dir: string; now?: Look; used: number; running: number; queue: Promise<unknown> };

const PRIVATE = 'files like this usually hold passwords or keys, so Atlas keeps no copy of it', LINK = 'it is a link, and Atlas does not follow or copy links';
const BIG = 'it is too large, so Atlas had no copy of it', FULL = 'there were too many or too large files to copy them all, and this is one Atlas had no copy of';
const UNREAD = 'Atlas could not read it before the command ran, so it has no copy of it', FOLDER = 'Atlas does not follow what programs do inside this folder';
const HISTORY = 'the version history was changed by a command, and Atlas does not take that back';
const NOT_ALL = 'this project has more files than Atlas can look through before a command, so not everything a command changed is known';
const FAILED = 'Atlas could not look at the project before or after a command, so what that command changed is not known';

const NAME = /^[\w-]{1,64}$/;
const up = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const turn = () => new Promise<void>(r => { setImmediate(r); });
const read = (file: string) => { try { return fs.readFileSync(file, 'utf8').trim().slice(0, 300); } catch { return ''; } };
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

export class BeforeCommand {
  private d: { root: string; workspaces: Workspaces; answers: () => Answers; limits: Limits };
  private snaps = new Map<string, Snap>();
  constructor(d: { root: string; workspaces: Workspaces; answers: () => Answers; limits?: Partial<Limits> }) { this.d = { ...d, limits: { ...LIMITS, ...d.limits } }; }
  private get base() { return path.join(this.d.root, 'before-command'); }

  /** One thing after another for each answer: two helpers may run commands at the same time. */
  private inLine<T>(s: Snap, fn: () => Promise<T>): Promise<T> { const next = s.queue.then(fn, fn); s.queue = next.catch(() => {}); return next; }

  /** Call right before the command starts. Answers what after() needs, or null when there is nothing to remember it for. Never throws. */
  async before(ctx: Pick<ToolCtx, 'jobId' | 'root'>, ws: string): Promise<Snap | null> {
    const answer = ctx.root ?? ctx.jobId; if (!answer || !NAME.test(answer) || !NAME.test(ws)) return null;
    const key = `${answer} ${ws}`; let s = this.snaps.get(key);
    if (!s) this.snaps.set(key, s = { answer, ws, dir: path.join(this.base, answer, ws), used: 0, running: 0, queue: Promise.resolve() });
    const snap = s;
    await this.inLine(snap, async () => {
      try {
        // Another command is at work: what differs by now is its doing. Otherwise it was the file tools or the person.
        if (snap.running && snap.now) await this.compare(snap, 'command'); else await this.note(snap);
        if (!snap.now!.whole) this.lost(snap, '.', NOT_ALL);
        fs.writeFileSync(path.join(snap.dir, 'running'), '');
      } catch (e) { snap.now = undefined; this.failed(snap, e); }
      snap.running++;
    });
    return snap;
  }

  /** Call when the command has ended, however it ended. Never throws. */
  async after(s: Snap | null): Promise<void> {
    if (!s) return;
    await this.inLine(s, async () => {
      try { if (s.now) await this.compare(s, 'command', s.running > 1); else this.lost(s, '.', FAILED); } catch (e) { this.failed(s, e); }
      if (--s.running) return;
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

  /** The answer is over: its copies go. */
  async ended(answer: string): Promise<void> {
    if (!NAME.test(answer)) return;
    for (const [k, s] of [...this.snaps]) if (s.answer === answer) { this.snaps.delete(k); await s.queue; }
    this.gone(path.join(this.base, answer));
  }

  /** At the start of Atlas: a command that was cut off by a crash. What differs may be its doing or the person's. held: the answers that can still be resumed. */
  async recover(held: Iterable<string>): Promise<void> {
    const keep = new Set(held);
    for (const answer of list(this.base)) {
      let wait = false;
      for (const ws of list(path.join(this.base, answer))) {
        const dir = path.join(this.base, answer, ws);
        if (!NAME.test(answer) || !NAME.test(ws) || !fs.existsSync(path.join(dir, 'running')) || this.snaps.has(`${answer} ${ws}`)) continue;
        const w = this.d.workspaces.list().find(x => x.id === ws), s: Snap = { answer, ws, dir, used: 0, running: 0, queue: Promise.resolve() };
        // A folder that is not there now, such as one on a drive that is not connected: another time.
        if (w && !w.exists) { wait = keep.has(answer); continue; }
        if (!w) continue;
        try { s.now = this.saved(dir); await this.compare(s, 'unsure'); } catch (e) { this.failed(s, e); }
      }
      if (!wait) this.gone(path.join(this.base, answer));
    }
  }

  // ---------- looking

  private folder(ws: string) { return fs.realpathSync.native(this.d.workspaces.get(ws).path); }

  /** How everything in the workspace is now. Nothing is read, only named and measured. */
  private async look(ws: string): Promise<Look> {
    const root = this.folder(ws), own = fs.realpathSync.native(this.d.root), { files: most, ms } = this.d.limits, until = Date.now() + ms;
    const out: Look = { files: new Map(), dirs: new Set(['']), folders: new Map(), git: this.history(root), blind: [], whole: true }, todo = ['']; let since = Date.now();
    while (todo.length) {
      const at = todo.pop()!, dir = path.join(root, at); let all: fs.Dirent[];
      try { all = fs.readdirSync(dir, { withFileTypes: true }); } catch { if (fs.existsSync(dir)) out.blind.push(at); continue; }
      for (const e of all) {
        const p = at ? `${at}/${e.name}` : e.name, full = path.join(root, p);
        if (GIT_PART(e.name)) continue;
        if (e.isDirectory()) {
          if (full === own) continue;
          if (!SKIP.has(e.name)) { out.dirs.add(p); todo.push(p); } else if (TOLD.has(e.name)) { try { out.folders.set(p, String(fs.lstatSync(full).mtimeMs)); } catch { /* gone just now */ } }
        } else if (e.isFile() || e.isSymbolicLink()) {
          if (out.files.size >= most || Date.now() > until) { out.whole = false; return out; }
          const f = entry(full, e.name); if (f) out.files.set(p, f);
        }
        if (Date.now() - since > TURN_MS) { await turn(); since = Date.now(); }
      }
    }
    return out;
  }
  /** Where the version history stands: what is saved last, and on which branch. */
  private history(root: string): string {
    const head = read(path.join(root, '.git', 'HEAD')), ref = /^ref: (refs\/[\w./-]+)$/.exec(head)?.[1];
    return !ref || ref.includes('..') ? head : `${head} ${read(path.join(root, '.git', ref))}`;
  }

  // ---------- copying

  /** Notes how all is now, and copies what is not copied yet. */
  private async note(s: Snap) {
    const next = await this.look(s.ws), had = s.now?.files;
    if (had) for (const [p, f] of next.files) { const old = had.get(p); if (old?.sig === f.sig && old.at !== undefined) next.files.set(p, old); }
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
  /** What is in a file. A link that took its place meanwhile is not followed. */
  private bytes(full: string, most: number): Buffer {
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
      if (!f || f.sig === had?.sig || had?.print === print) continue;
      files.set(p, f); news.set(p, f); for (let d = up(p); d; d = up(d)) s.now!.dirs.add(d);
    }
    if (news.size) await this.copy(s, news); else this.save(s);
  }

  private save(s: Snap) {
    const n = s.now!;
    writeFileAtomic(path.join(s.dir, 'index.json'), JSON.stringify({ files: [...n.files], dirs: [...n.dirs], folders: [...n.folders], git: n.git, blind: n.blind, whole: n.whole }));
  }
  private saved(dir: string): Look {
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    return { files: new Map(j.files), dirs: new Set(j.dirs), folders: new Map(j.folders), git: String(j.git), blind: j.blind, whole: j.whole === true };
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
    for (const [p, f] of was.files) {
      await rest();
      if (now.files.has(p) || there(p) && !now.dirs.has(p)) continue;
      if (said.has(p) && said.get(p) === null) continue;
      enter.push([p, () => { if (f.at === undefined) this.lost(s, p, f.why ?? UNREAD, 'deleted'); else ledger.deleted(s.answer, s.ws, p, this.kept(s, p, f, 'deleted'), false, by); }]);
    }
    for (const [p, f] of now.files) {
      await rest();
      const old = was.files.get(p);
      if (old?.sig === f.sig) { now.files.set(p, old); continue; }
      let print: string | undefined;
      if (f.why === undefined && (old?.print || said.has(p))) { try { print = sha(this.bytes(path.join(root, p), Infinity)); } catch { /* it cannot be read now: it counts as changed */ } }
      if (print !== undefined && (said.get(p) === print)) continue;
      // Written again with the same words: nothing changed.
      if (old?.print && old.print === print) { now.files.set(p, { ...old, sig: f.sig, mode: f.mode }); continue; }
      if (!old && unseen(p)) continue;
      enter.push([p, () => {
        if (f.why) this.lost(s, p, f.why);
        else if (!old) ledger.wrote(s.answer, s.ws, { path: p, created: true, was: null, folders: this.news(was, p), by });
        else if (old.at === undefined) this.lost(s, p, old.why ?? UNREAD);
        else ledger.wrote(s.answer, s.ws, { path: p, kept: this.kept(s, p, old, 'changed'), created: false, was: old.print, by });
      }]);
    }
    for (let n = 0; n < enter.length; n += AT_ONCE) {
      // The ledger is written down once for all of them.
      ledger.together(() => { for (const [p, fn] of enter.slice(n, n + AT_ONCE)) this.enter(s, p, fn); });
      await turn();
    }
    for (const [p, at] of now.folders) if (was.folders.get(p) !== at && (was.folders.has(p) || !unseen(p))) this.lost(s, p, FOLDER);
    for (const p of was.folders.keys()) if (!now.folders.has(p) && !there(p)) this.lost(s, p, FOLDER);
    if (!now.whole) this.lost(s, '.', NOT_ALL);
    if (was.git !== now.git) this.lost(s, '.git', HISTORY);
    s.now = now;
    if (more && by === 'command') await this.copy(s, now.files);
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
    return { ...about, sig: `${st.size} ${st.mtimeMs} ${st.ctimeMs} ${st.ino}`, ...(Workspaces.describe(name, 0).sensitive ? { why: PRIVATE } : {}) };
  } catch { return undefined; }
}
