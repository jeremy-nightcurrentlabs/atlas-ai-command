// Workspaces: folders on this PC the owner has chosen to let Atlas work in.
//
//   - Atlas sees nothing on disk until the owner adds a folder. Each folder is "look only" or "look and change".
//   - Every path is checked to be inside the chosen folder, links that lead out of it included.
//   - Nothing is lost by accident: a changed file's earlier version, and anything deleted, is kept in Atlas's own folder.
//   - Version history uses the git program already on the PC, and GitHub through git's own sign-in.
import fs, { chooser, forMoment, give } from './rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn, type ChildProcess } from './programs.ts';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gitRefusal, gitBranchOk, plainGitUrl, sendAddress, setSendAddress, readOrigin, realNative, overlapping } from './confine.ts';
import type { Store } from './store.ts';
import type { Paths } from './paths.ts';
import { inServiceMode, folderRefusal, usersRoot } from './startup.ts';
import { globOf, linesOf, linesWith, Pattern, type Asked, type Found, type Glob } from './search.ts';

/**
 * wide: a whole drive, system folder or the like, added while the owner had lifted that safeguard. It can only be used while it is lifted.
 * waiting: only when Atlas runs as a background service. The owner added a folder the service cannot see yet;
 * it was only checked as text, and is never used until it can be seen and has passed every normal check.
 */
export type Workspace = { id: string; name: string; path: string; write: boolean; addedAt: number; waiting?: boolean; wide?: boolean;
  free?: boolean };                // the owner lets their own models change files and run commands here without asking each time (see guards.ts)
export const WAITING_WORDS = 'Atlas is waiting for your permission to use this folder. Answer the question in the Atlas window.';
export const WIDE_WORDS = 'This is a whole drive or a protected folder, and the safeguard against those is on again. Lift it in Settings, under Safeguards, to use this workspace.';
/** Where something really is: links followed, and on Windows short names (ATLASD~1) written out, so that no other spelling passes for another place. */
const realPath = fs.realpathSync.native;
class WsError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const MAX_TEXT = 2 * 1024 * 1024;          // the largest file opened as text
/** The largest picture that is put into a project. */
const MAX_PICTURE = 20 * 1024 * 1024;
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', 'target', '.next', '.cache']);   // not searched; still shown
// Files that usually hold passwords or keys. They can be opened by the owner, but are never handed to a brain.
const PRIVATE_NAMES = ['\\.env([._-].*)?', '.*\\.env', '\\.envrc', '.*\\.(pem|key|pfx|p12|p8|kdbx|ppk|jks|keystore|tfvars|tfstate)', '.*\\.tfvars\\.json', 'id_(rsa|ed25519|ecdsa|dsa)(_sk)?',
  '\\.npmrc', '[._]netrc', '\\.pypirc', '\\.pgpass', '\\.my\\.cnf', '\\.htpasswd', '\\.git-credentials', '\\.dockercfg', '\\.vault-token', '\\.s3cfg', '\\.boto',
  '\\.?credentials(\\.(json|ya?ml|toml|ini|csv|txt))?', 'client[_-]?secrets?.*\\.json', '.*service[_-]?account.*\\.json', '\\.?secrets?\\.(json|ya?ml|toml|ini|txt)'];
// A copy somebody kept beside it (.bak, .old, ~ and so on) is just as private.
const PRIVATE = new RegExp(`(^|[\\\\/])(${PRIVATE_NAMES.join('|')})(~|[._-](bak|backup|old|orig|save|copy|swp|tmp|\\d+))*$`, 'i');
/** A second one of the same name, such as "secrets (2).json", is private as well. */
const SENSITIVE = { test: (name: string) => PRIVATE.test(name) || PRIVATE.test(name.replace(/ \((?:my copy )?\d+\)/g, '')) };
/** A name without the characters some file systems ignore (zero-width joiners and the like), so a look-alike cannot pass for another name. */
export const withoutIgnorable = (s: string) => s.replace(/\p{Default_Ignorable_Code_Point}/gu, '');
/** One part of a path that is git's own folder, however it is spelled (Windows and macOS ignore case, Windows has short names such as GIT~1, and macOS ignores some invisible characters). */
export const GIT_PART = (s: string) => { const t = withoutIgnorable(s); return /^\.git$/i.test(t) || /^git~\d+$/i.test(t); };
const IMAGES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.avif': 'image/avif' };
/** What is put into a workspace from outside, or copied in it, at once. */
const MOST_ADD = 200 * 1024 * 1024, MOST_COPY = { files: 20_000, bytes: 1024 * 1024 * 1024 };
const LANG: Record<string, string> = { '.md': 'markdown', '.markdown': 'markdown', '.html': 'html', '.htm': 'html', '.css': 'css', '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript', '.json': 'json', '.py': 'python', '.rs': 'rust', '.go': 'go', '.java': 'java', '.cs': 'csharp', '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.hpp': 'cpp', '.php': 'php', '.rb': 'ruby',
  '.sh': 'shell', '.ps1': 'powershell', '.bat': 'batch', '.sql': 'sql', '.yml': 'yaml', '.yaml': 'yaml', '.toml': 'toml', '.xml': 'xml', '.txt': 'text', '.csv': 'csv', '.ini': 'ini', '.swift': 'swift', '.kt': 'kotlin', '.lua': 'lua', '.vue': 'html', '.svelte': 'html' };


const MOST_HITS = 300, MOST_NAMES = 50;   // in one search
/** near: the lines around it, itself included, as they are in the file. */
export type Hit = { path: string; line: number; text: string; near?: { line: number; text: string }[] };
/** files: only these, such as "src/*.js". context: lines before and after each match. perFile: at most so many matches of one file. */
export type SearchOptions = { matchCase?: boolean; files?: string; context?: number; perFile?: number };
type Seen = { files: number; stopped: boolean; until: number };
/** A line for in an answer. Of a very long one the part around the match, which is at x. */
const around = (line: string, x: number, trim = true) => {
  const t = trim ? line.trim() : line.trimEnd(), at = trim ? x - (line.length - line.trimStart().length) : x;
  return at < 200 ? t.slice(0, 240) + (!trim && t.length > 240 ? '...' : '') : `...${t.slice(at - 60, at + 180)}${!trim && t.length > at + 180 ? '...' : ''}`;
};

/** For tests only: when set to a list, the arguments of every git call Atlas makes are added to it. */
export const gitTest: { calls: string[][] | null } = { calls: null };

/** Names that, made together at the top of a workspace, would make git take the whole folder for its own files. */
const REPO_PART = /^(head|objects|refs)$/i;
const REPO_PART_WORDS = 'Atlas does not make a file or folder called HEAD, objects or refs at the top of a workspace, because together they would make git take the whole folder for its own files. Use another name, or put it inside a folder.';
// Sending and getting the latest in a folder where commands with reduced rights have run (see confine.ts).
const MAX_BUNDLE = 2 * 1024 * 1024 * 1024;
const TOO_BIG = 'This is too big to send or get this way (over 2 GB), so Atlas stopped.';
const NO_ADDRESS = 'Atlas has no address to send to for this folder, so it cannot send or get the latest here. Connect the folder to its repository on the Workspace screen, and Atlas will remember that address.';
const RELAY_BUSY = 'Atlas cannot send or get the latest right now, because a command with reduced rights is running in this folder or in a folder inside or around it. Try again when it has ended.';
const differs = (own: string, kept: string) => `This folder's own settings name a different address (${own}), which Atlas ignores: it sends to ${kept}, the address it remembered, until you connect the folder again on the Workspace screen.`;
/** An address as shown: never a name or key kept in it. */
const shown = (u: string) => u.replace(/\/\/[^/@]+@/, '//');

const inside = (root: string, p: string) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const same = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** Is there anything at that name? A link counts, also one that leads nowhere, and so does what cannot be looked at. */
const present = (full: string): boolean => { try { fs.lstatSync(full); return true; } catch (e) { return !['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? ''); } };
const linkTo = (full: string): string | null => { try { return fs.lstatSync(full).isSymbolicLink() ? fs.readlinkSync(full) : null; } catch { return null; } };
const UNREADABLE = 'unreadable ', PIECE = 1024 * 1024, LARGE = 64 * PIECE;
/** Two names that differ only in capitals, and there is one file behind them: asked of the disk, because it depends on the disk and not on the system.
 *  Only for giving a file other capitals. Whether a path may be used is never decided with this. */
export function oneFile(a: string, b: string): boolean {
  if (a.toLowerCase() !== b.toLowerCase()) return false;
  const id = (p: string) => { const st = fs.lstatSync(p, { bigint: true }); return `${st.dev} ${st.ino}`; }, x = path.basename(a), y = path.basename(b);
  try {
    if (id(a) !== id(b) || id(path.dirname(a)) !== id(path.dirname(b))) return false;
    // Two names of one file can also stand side by side (hard links). Then both are in the list of the folder.
    const names = x === y ? [] : fs.readdirSync(path.dirname(a)); return !(names.includes(x) && names.includes(y));
  } catch { return false; }
}
/** What stands for something that is there and cannot be read. It is another one each time, so it never equals one that was written down. */
export const unreadable = () => UNREADABLE + crypto.randomBytes(8).toString('hex');
export const isUnreadable = (print: string | null) => !!print?.startsWith(UNREADABLE);
/** Large files that did not change since they were read are not read again. */
const largeKnown = new Map<string, { as: string; print: string }>();
/** A fingerprint of a file as it is now, whatever its size. A folder is only known to be there, and a link by where it leads. null: nothing is there. */
export function printOf(full: string): string | null {
  let fd: number | undefined;
  try {
    const st = fs.lstatSync(full, { bigint: true });
    if (st.isDirectory()) return 'folder';
    if (st.isSymbolicLink()) return `link:${fs.readlinkSync(full)}`;
    if (!st.isFile()) return unreadable();               // a pipe or a device: reading it might never end
    const as = [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(' '), had = largeKnown.get(full); if (had?.as === as) return had.print;
    const hash = crypto.createHash('sha256'), piece = Buffer.allocUnsafe(Math.min(PIECE, Number(st.size) + 1));
    fd = fs.openSync(full, 'r');
    for (let n; (n = fs.readSync(fd, piece, 0, piece.length, null)) > 0;) hash.update(piece.subarray(0, n));
    const print = hash.digest('hex');
    if (st.size > LARGE) { largeKnown.delete(full); largeKnown.set(full, { as, print }); if (largeKnown.size > 50) largeKnown.delete(largeKnown.keys().next().value!); }
    return print;
  } catch { return present(full) ? unreadable() : null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}
export class Workspaces {
  private d: { store: Store; paths: Paths; allowRemote: () => boolean; git?: string; wide?: () => boolean };
  constructor(d: { store: Store; paths: Paths; allowRemote: () => boolean; git?: string; wide?: () => boolean }) { this.d = d; this.openRooms(d.store.getSetting<Workspace[]>('workspaces', [])); }
  /** Each folder of the owner has a helper that can open this one folder, for as long as it is in the list (rooms/fs.ts). One that waits for permission has none. */
  private openRooms(list: readonly Workspace[]) { give(this, list.filter(w => !w.waiting).map(w => ({ path: w.path, write: w.write }))); }
  private dataReal = '';
  /** Atlas's own data folder: never read or changed through a workspace, however wide that is. */
  private get data() { return this.dataReal ||= realPath(this.d.paths.root); }
  private seen(w: Workspace): Workspace & { exists: boolean; why?: string } { return w.wide && !this.d.wide?.() ? { ...w, exists: false, why: WIDE_WORDS } : { ...w, exists: fs.existsSync(w.path) }; }

  // ---------- which folders

  list(): (Workspace & { exists: boolean; why?: string })[] {
    const stored = this.d.store.getSetting<Workspace[]>('workspaces', []);
    if (!stored.some(w => w.waiting)) return stored.map(w => this.seen(w));
    // A folder waiting for permission is looked at again: once the service can see it, every normal check
    // runs on its real path before it is ever used. Until then, or if a check fails, it cannot be used.
    let changed = false;
    const out = stored.map(w => {
      if (!w.waiting) return this.seen(w);
      const seen = this.visible(w.path);
      if (!seen) return { ...w, exists: false, why: WAITING_WORDS };
      let real: string;
      try {
        real = this.checkFolder(w.path);
        if (stored.some(x => x !== w && !x.waiting && same(x.path, real))) throw new WsError(409, 'That folder is already a workspace');
      } catch (e) { return { ...w, exists: false, why: `This folder cannot be used: ${(e as Error).message}` }; }   // stays waiting, so it is checked again
      w.path = real; delete w.waiting; changed = true;
      return { ...w, exists: true };
    });
    if (changed) this.save(stored);
    return out;
  }
  /** Can this core see the folder at all (as opposed to being refused)? */
  private visible(p: string): boolean {
    try { chooser.realpath(p); chooser.readdirSync(p); return true; } catch { return false; }
  }
  /** Atlas ends: no folder stays open. */
  close() { give(this, []); }
  /** Set by core.ts: called after a folder was added, changed or removed. */
  onSaved: (() => void) | null = null;
  /** Set by the terminal part: is an answer or a command at work in this workspace, or in one inside or around it? */
  atWork: ((id: string) => boolean) | null = null;
  /** Something in the files of a workspace was made, changed, renamed, deleted or put back through Atlas. */
  onFiles: ((id: string) => void) | null = null;
  private save(list: Workspace[]) { this.d.store.setSetting('workspaces', list.map(({ id, name, path: p, write, addedAt, waiting, wide, free }) => ({ id, name, path: p, write, addedAt, ...(free && write ? { free: true } : {}), ...(wide ? { wide: true } : {}), ...(waiting ? { waiting: true } : {}) }))); this.openRooms(list); this.onSaved?.(); }
  get(id: string): Workspace {
    const w = this.list().find(x => x.id === id);
    if (!w) throw new WsError(404, 'That workspace does not exist');
    if (w.waiting) throw new WsError(403, w.why ?? WAITING_WORDS);
    if (w.wide && !w.exists && w.why) throw new WsError(403, w.why);
    if (!w.exists) throw new WsError(404, w.why ? `"${w.name}" cannot be used: ${w.why}` : `The folder ${w.path} is no longer there`);
    return w;
  }

  /** Is this a folder Atlas may be given? Whole drives, system folders and Atlas's own data are refused. */
  private checkFolder(input: unknown, strict = false): string {
    if (typeof input !== 'string' || !input.trim() || input.length > 1024 || /[\0\r\n]/.test(input)) throw new WsError(400, 'Choose a folder');
    const typed = input.trim();
    if (/^[\\/]{2}/.test(typed) || !path.isAbsolute(typed)) throw new WsError(400, 'Choose a folder on this PC, with its full path');
    let real: string;
    try { real = chooser.realpath(typed); if (!chooser.statSync(real).isDirectory()) throw new Error('not a folder'); } catch { throw new WsError(400, 'That folder was not found'); }
    if (inside(this.data, real)) throw new WsError(400, "That folder holds Atlas's own data (or is inside it). Choose a different folder.");
    if (this.d.wide?.() && !strict) return real;                  // the owner lifted this safeguard
    if (path.parse(real).root === real) throw new WsError(400, 'A whole drive cannot be a workspace. Choose a folder inside it.');
    const home = os.homedir();
    if (same(real, home)) throw new WsError(400, 'Your whole user folder cannot be a workspace. Choose a folder inside it, such as a projects folder.');
    if (inside(real, home)) throw new WsError(400, 'That folder holds every user folder on this PC. Choose a folder of your own.');
    const system = process.platform === 'win32'
      ? [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].filter(Boolean) as string[]
      : ['/bin', '/sbin', '/usr', '/etc', '/boot', '/dev', '/proc', '/sys', '/lib', '/lib64', '/System', '/Library'];
    for (const dir of system) if (inside(path.resolve(dir), real)) throw new WsError(400, 'That is a system folder. Choose a folder of your own.');
    if (inside(real, this.data)) throw new WsError(400, "That folder holds Atlas's own data (or is inside it). Choose a different folder.");
    // Hidden folders at the top of the user folder (.ssh, .aws and the like) are where programs keep keys and settings.
    const top = path.relative(home, real).split(path.sep)[0];
    if (inside(home, real) && top.startsWith('.')) throw new WsError(400, 'That is a hidden settings folder, where programs keep keys and passwords. It cannot be a workspace.');
    // A background service's own home is not the owner's: the owner's (and every other person's) folder is protected too.
    if (inServiceMode()) { const no = folderRefusal(real, { dataDir: this.d.paths.root, usersRoot: usersRoot() }); if (no) throw new WsError(400, no); }
    return real;
  }

  /** For choosing a folder on screen: the folders inside a folder (names only, no files). With no path: good places to start.
   *  models: for choosing a model file, and then these files are named too, and no others. */
  browse(input?: string | null, models = false) {
    const home = os.homedir();
    if (!input) {
      const starts = [['Documents', path.join(home, 'Documents')], ['Desktop', path.join(home, 'Desktop')], ['Your user folder', home]].filter(([, p]) => chooser.existsSync(p)).map(([name, p]) => ({ name, path: p }));
      if (process.platform === 'win32') { for (const l of 'CDEFGHIJ') if (chooser.existsSync(l + ':\\')) starts.push({ name: `Drive ${l}:`, path: l + ':\\' }); }
      else starts.push({ name: 'This computer', path: '/' });
      return { path: '', parent: null, folders: starts, canChoose: false, ...(models ? { files: [] } : {}) };
    }
    if (input.length > 1024 || /[\0\r\n]/.test(input) || /^[\\/]{2}/.test(input) || !path.isAbsolute(input)) throw new WsError(400, 'Choose a folder on this PC');
    let real: string; let list: fs.Dirent[];
    try { real = chooser.realpath(input); list = chooser.readdirSync(real, { withFileTypes: true }); } catch { throw new WsError(400, 'That folder cannot be opened'); }
    const folders = list.filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$')).slice(0, 1000).map(e => ({ name: e.name, path: path.join(real, e.name) }))
      .sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' }));
    let why = ''; try { this.checkFolder(real); } catch (e) { why = (e as Error).message; }
    const up = path.dirname(real), files: { name: string; path: string; bytes: number }[] = [];
    if (models) for (const e of list) {
      if (files.length >= 1000 || e.name.startsWith('.') || !/\.(?:gguf|safetensors)$/i.test(e.name)) continue;
      const full = path.join(real, e.name); try { const s = chooser.statSync(full); if (s.isFile()) files.push({ name: e.name, path: full, bytes: s.size }); } catch { /* a link that leads nowhere */ }
    }
    files.sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { path: real, parent: up === real ? '' : up, folders, canChoose: !why, why, ...(models ? { files } : {}) };
  }

  /** Makes a new, empty folder inside one the owner is looking at in the folder chooser. Only where a workspace would be allowed. */
  newFolder(parent: unknown, nameIn: unknown) {
    if (typeof parent !== 'string' || !parent || parent.length > 1024 || /[\0\r\n]/.test(parent) || /^[\\/]{2}/.test(parent) || !path.isAbsolute(parent)) throw new WsError(400, 'Open the folder the new one should go in first');
    const name = typeof nameIn === 'string' ? nameIn.trim() : '';
    if (!name || name.length > 60 || /[\\/:*?"<>|\0-\x1f]/.test(name) || /^[.$]/.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) throw new WsError(400, 'A folder name is up to 60 characters, without \\ / : * ? " < > | and not starting with a dot');
    let real: string;
    try { real = chooser.realpath(parent); } catch { throw new WsError(400, 'That folder cannot be opened'); }
    const made = path.join(real, name);
    if (chooser.existsSync(made)) throw new WsError(409, 'There is already something with that name there');
    try { forMoment(real, () => { fs.mkdirSync(made); }); } catch { throw new WsError(403, 'A folder cannot be made there. Choose a place inside your own user folder.'); }
    // The new folder must be one Atlas would accept as a workspace; if not, it is taken away again.
    try { this.checkFolder(made); } catch (e) { try { forMoment(real, () => { fs.rmdirSync(made); }); } catch { /* left empty */ } throw e; }
    return this.browse(made);
  }

  add(input: unknown, write = false, name?: unknown): Workspace {
    const waiting = this.waitingFolder(input);
    const real = waiting ?? this.checkFolder(input);
    this.list();
    const list = this.d.store.getSetting<Workspace[]>('workspaces', []);   // saved as stored, never as listed
    if (list.some(w => same(w.path, real))) throw new WsError(409, 'That folder is already a workspace');
    if (list.length >= 30) throw new WsError(409, 'That is a lot of workspaces. Remove one first.');
    const w: Workspace = { id: crypto.randomBytes(6).toString('hex'), name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : path.basename(real), path: real, write: write === true, addedAt: Date.now(), ...(!waiting && this.isWide(real) ? { wide: true } : {}), ...(waiting ? { waiting: true } : {}) };
    this.save([...list, w]);
    return waiting ? { ...w, exists: false, why: WAITING_WORDS } as Workspace : w;
  }
  private isWide(real: string) { try { this.checkFolder(real, true); return false; } catch { return true; } }
  /**
   * Background service only: a folder this service cannot see is accepted as "waiting for permission",
   * after the checks that need no disk (a full path, no "..", never one of the folders that are never shared).
   * Answers the path to store, or null when the normal checks apply (not a service, or the folder can be seen).
   */
  private waitingFolder(input: unknown): string | null {
    if (!inServiceMode() || typeof input !== 'string' || !input.trim()) return null;
    const typed = input.trim();
    if (!path.isAbsolute(typed) || /^[\\/]{2}/.test(typed)) return null;     // the normal checks give the plain refusal
    if (this.visible(typed)) return null;
    let gone = false;
    try { if (!chooser.statSync(chooser.realpath(typed)).isDirectory()) return null; } catch (e) { gone = (e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR'; }
    // A folder that is really not there is refused as usual; only a folder this service is kept out of may wait.
    if (gone) return null;
    const no = folderRefusal(typed, { dataDir: this.d.paths.root, usersRoot: usersRoot() });
    if (no) throw new WsError(400, no);
    return path.resolve(typed);
  }
  update(id: string, b: { write?: unknown; name?: unknown; free?: unknown }): Workspace {
    this.list();                                                  // a waiting folder that can now be seen is checked first
    const list = this.d.store.getSetting<Workspace[]>('workspaces', []); const w = list.find(x => x.id === id);   // saved as stored, never as listed
    if (!w) throw new WsError(404, 'That workspace does not exist');
    if (b.write !== undefined) { if (typeof b.write !== 'boolean') throw new WsError(400, 'Yes or no is needed'); w.write = b.write; if (!w.write) delete w.free; }
    if (b.free !== undefined) {
      if (typeof b.free !== 'boolean') throw new WsError(400, 'Yes or no is needed');
      if (b.free && !w.write) throw new WsError(400, 'Allow changes in this workspace first');
      if (b.free && w.wide) throw new WsError(400, 'Atlas always asks in a whole drive or a system folder. Choose an ordinary folder for this.');
      if (b.free) w.free = true; else delete w.free;
    }
    if (b.name !== undefined) { if (typeof b.name !== 'string' || !b.name.trim()) throw new WsError(400, 'A name is needed'); w.name = b.name.trim().slice(0, 60); }
    this.save(list);
    return this.list().find(x => x.id === id) ?? w;
  }
  /** Atlas forgets the folder. The folder and everything in it stay exactly as they are. */
  remove(id: string) { const list = this.d.store.getSetting<Workspace[]>('workspaces', []); if (!list.some(w => w.id === id)) throw new WsError(404, 'That workspace does not exist'); this.save(list.filter(w => w.id !== id)); fs.rmSync(this.draftDir({ id }), { recursive: true, force: true }); }

  // ---------- paths

  /** Turns a path inside a workspace into a real path, and refuses anything that leads outside the folder. */
  resolve(w: Workspace, rel: unknown, o: { mustExist?: boolean } = {}): string {
    if (typeof rel !== 'string' || rel.length > 1024 || /[\0\r\n]/.test(rel)) throw new WsError(400, 'That is not a file path');
    const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (path.isAbsolute(clean) || /^[a-zA-Z]:/.test(clean) || clean.split('/').some(s => s === '..')) throw new WsError(400, 'That path leads outside the workspace');
    if (process.platform === 'win32' && clean.split('/').some(s => /[<>:"|?*]/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) || /[. ]$/.test(s) && s !== '.')) throw new WsError(400, 'That name cannot be used on Windows');
    const full = path.resolve(w.path, clean);
    if (!inside(w.path, full)) throw new WsError(400, 'That path leads outside the workspace');
    // A link inside the folder may point anywhere: follow the part that exists and check where it really is.
    let probe = full;
    while (!fs.existsSync(probe)) { const up = path.dirname(probe); if (up === probe) break; probe = up; }
    const real = realPath(probe);
    if (!inside(realPath(w.path), real)) throw new WsError(403, 'That path is a link that leads outside the workspace. Atlas does not follow it.');
    if (inside(this.data, real) || inside(this.data, full)) throw new WsError(403, "Those are Atlas's own files. They are never opened or changed through a workspace.");
    if (o.mustExist && !fs.existsSync(full)) throw new WsError(404, 'That file was not found');
    return full;
  }
  private rel(w: Workspace, full: string) { return path.relative(w.path, full).replace(/\\/g, '/'); }
  private canWrite(w: Workspace, full: string) {
    if (!w.write) throw new WsError(403, `"${w.name}" is set to look only. Allow changes for this workspace first.`);
    // The name as asked for, and the name the file system really gives it: both are checked.
    const parts = this.rel(w, full).split('/');
    let probe = full; while (!fs.existsSync(probe)) { const up = path.dirname(probe); if (up === probe) break; probe = up; }
    try { parts.push(...path.relative(fs.realpathSync.native(w.path), fs.realpathSync.native(probe)).split(/[\\/]/)); } catch { /* the asked-for name is still checked */ }
    if (parts.some(GIT_PART)) throw new WsError(403, "Git's own files are not changed by hand. Use the version history buttons.");
    // HEAD, objects and refs at the top of the folder, together, would make git take the folder itself for its own
    // files (with a settings file there that can run programs). So none of them is made there when it is not there yet.
    // The file tools a brain uses and the owner's editor come through here alike, so this holds for both.
    const top = withoutIgnorable(this.rel(w, full).split('/')[0]);
    if (top && REPO_PART.test(top) && !fs.existsSync(path.join(w.path, top))) throw new WsError(403, REPO_PART_WORDS);
  }

  // ---------- looking

  /** Is this path inside git's own folder? Those files can hold sign-in details and settings that start programs. */
  static inGit(p: string) { return p.split(/[\\/]/).some(GIT_PART); }
  static describe(name: string, size: number) {
    const ext = path.extname(name).toLowerCase();
    return { kind: IMAGES[ext] ? 'image' : ext === '.pdf' ? 'pdf' : LANG[ext] ? 'text' : 'unknown', language: LANG[ext] ?? (IMAGES[ext] ? 'image' : 'text'), sensitive: SENSITIVE.test(name), size };
  }

  /** One folder's contents: folders first, then files, by name. */
  tree(id: string, rel = '') {
    const w = this.get(id); const dir = this.resolve(w, rel, { mustExist: true });
    if (!fs.statSync(dir).isDirectory()) throw new WsError(400, 'That is a file, not a folder');
    const all = fs.readdirSync(dir, { withFileTypes: true });
    const entries = all.slice(0, 3000).map(e => {
      const full = path.join(dir, e.name);
      let st: fs.Stats | null = null; try { st = fs.statSync(full); } catch { /* a broken link */ }
      const isDir = st?.isDirectory() ?? false;
      return { name: e.name, path: this.rel(w, full), dir: isDir, link: e.isSymbolicLink(), size: isDir ? 0 : st?.size ?? 0, changedAt: st?.mtimeMs ?? 0,
        ...(isDir ? { quiet: SKIP.has(e.name) } : Workspaces.describe(e.name, st?.size ?? 0)) };
    }).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { workspace: { id: w.id, name: w.name, write: w.write }, path: this.rel(w, dir), entries, more: all.length > 3000 };
  }

  /** A file, ready to show: text as text, pictures by address, anything else described. */
  read(id: string, rel: unknown) {
    const w = this.get(id); const full = this.resolve(w, rel, { mustExist: true });
    const st = fs.statSync(full);
    if (st.isDirectory()) throw new WsError(400, 'That is a folder');
    const info = { path: this.rel(w, full), name: path.basename(full), changedAt: st.mtimeMs, write: w.write, ...Workspaces.describe(path.basename(full), st.size) };
    if (info.kind === 'image' || info.kind === 'pdf') return { ...info, raw: `/api/workspaces/${w.id}/raw?path=${encodeURIComponent(info.path)}` };
    if (st.size > MAX_TEXT) return { ...info, kind: 'large', message: 'This file is too large to open here (over 2 MB).' };
    const buf = fs.readFileSync(full), text = buf.toString('utf8');
    if (buf.subarray(0, 8000).includes(0)) return { ...info, kind: 'binary', message: 'This is not a text file, so there is nothing to read in it.' };
    return { ...info, kind: 'text', text, lineEnding: (text.split('\r\n').length - 1) * 2 > text.split('\n').length - 1 ? 'crlf' : 'lf' };      // what most lines have
  }

  /** For pictures and PDFs: the file itself and the type to send it as. */
  raw(id: string, rel: unknown): { file: string; type: string; size: number } {
    const w = this.get(id); const full = this.resolve(w, rel, { mustExist: true });
    const ext = path.extname(full).toLowerCase();
    const type = IMAGES[ext] ?? (ext === '.pdf' ? 'application/pdf' : null);
    if (!type) throw new WsError(400, 'Only pictures and PDFs are sent this way');
    const st = fs.statSync(full);
    if (!st.isFile() || st.size > 100 * 1024 * 1024) throw new WsError(400, 'That file cannot be shown');
    return { file: full, type, size: st.size };
  }

  /** The files a search looks at, one after the other. Links, git's own folder and Atlas's own files are never among them, and big and generated folders only when `glob` names them. */
  private *walk(w: Workspace, seen: Seen, glob?: Glob, dir = w.path, depth = 0): Generator<{ full: string; path: string; name: string }> {
    if (seen.stopped || depth > 12) return;
    let list: fs.Dirent[]; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (seen.files > 20_000 || Date.now() > seen.until) { seen.stopped = true; return; }
      if (e.isSymbolicLink() || GIT_PART(e.name)) continue;
      const full = path.join(dir, e.name), rel = this.rel(w, full);
      if (e.isDirectory()) {
        const low = e.name.toLowerCase();
        if ((!SKIP.has(low) || glob?.named.has(low)) && !same(full, this.data) && !same(path.resolve(full), path.resolve(this.d.paths.root)) && (!glob || glob.enter(rel))) yield* this.walk(w, seen, glob, full, depth + 1);
        if (seen.stopped) return;
      } else if (e.isFile() && (!glob || glob.test(rel))) { seen.files++; yield { full, path: rel, name: e.name }; }
    }
  }
  /** The text of a file for a search. undefined: private, a picture, too big, or not text. */
  private textFor(f: { full: string; name: string }): string | undefined {
    if (IMAGES[path.extname(f.name).toLowerCase()] || SENSITIVE.test(f.name)) return;
    try {
      if (fs.statSync(f.full).size > 1024 * 1024) return;
      const buf = fs.readFileSync(f.full);
      return buf.subarray(0, 4000).includes(0) ? undefined : buf.toString('utf8');
    } catch { return; }
  }
  private begin(id: string, query: unknown, o: SearchOptions) {
    const w = this.get(id);
    if (typeof query !== 'string' || query.length < 2 || query.length > 200) throw new WsError(400, 'Type at least two letters to search for');
    const seen: Seen = { files: 0, stopped: false, until: Date.now() + 4000 }, most = Math.min(o.perFile ?? MOST_HITS, MOST_HITS);
    const hits: Hit[] = [], names: string[] = [], more: { path: string; count: number }[] = [];
    const take = (f: { path: string }, text: string, found: Found) => {
      if (!found.total) return;
      const lines = linesOf(text), some = found.at.slice(0, MOST_HITS - hits.length), n = o.context ?? 0;
      for (const [i, x] of some) hits.push({ path: f.path, line: i + 1, text: around(lines[i], x), ...(n ? { near: lines.slice(Math.max(0, i - n), i + n + 1).map((t, k) => ({ line: Math.max(0, i - n) + k + 1, text: k === Math.min(i, n) ? around(t, x, false) : around(t, 0, false) })) } : {}) });
      if (found.total > some.length) more.push({ path: f.path, count: found.total - some.length });
      if (hits.length >= MOST_HITS) seen.stopped = true;
    };
    return { w, query, seen, most, hits, names, take, glob: o.files === undefined ? undefined : globOf(o.files), result: (slow = false) => ({ query, names, hits, more, filesLooked: seen.files, complete: !seen.stopped && !slow, slow }) };
  }

  /** Finds text in the workspace's files. Plain text, not patterns; big and generated folders are left out. */
  search(id: string, query: unknown, o: SearchOptions = {}) {
    const s = this.begin(id, query, o), needle = o.matchCase ? s.query : s.query.toLowerCase();
    const where = (t: string) => (o.matchCase ? t : t.toLowerCase()).indexOf(needle);
    for (const f of this.walk(s.w, s.seen, s.glob)) {
      if (where(f.name) >= 0 && s.names.length < MOST_NAMES) s.names.push(f.path);
      const text = this.textFor(f);
      if (text !== undefined && where(text) >= 0) s.take(f, text, linesWith(text, where, s.most));
    }
    return s.result();
  }
  /** The same for a pattern (a regular expression), tried on one line at a time. It is ended when it takes too long: then `slow` is true and what it found so far is given. */
  async searchPattern(id: string, query: unknown, o: SearchOptions & { signal?: AbortSignal } = {}) {
    const s = this.begin(id, query, o), pattern = await Pattern.start(s.query, { matchCase: o.matchCase, most: s.most, signal: o.signal });
    s.seen.until = Date.now() + 4000;                               // starting the other program does not count
    let batch: (Asked & { path: string })[] = [], letters = 0, slow = false;
    const look = async () => {
      const files = batch; batch = []; letters = 0;
      const r = await pattern.look(files.map(f => ({ name: f.name, text: f.text })));
      r.found.forEach((x, i) => { const f = files[i]; if (x.name && s.names.length < MOST_NAMES) s.names.push(f.path); if (f.text !== undefined && s.hits.length < MOST_HITS) s.take(f, f.text, x); });
      slow = r.slow;
    };
    try {
      for (const f of this.walk(s.w, s.seen, s.glob)) {
        const text = this.textFor(f); batch.push({ path: f.path, name: f.name, text }); letters += text?.length ?? 0;
        if (letters > 1_000_000 || batch.length >= 500) { await look(); if (slow) break; }
      }
      if (batch.length && !slow) await look();
    } finally { pattern.stop(); }
    return s.result(slow);
  }
  /** Files by where they are and what they are called, the last changed first. */
  findFiles(id: string, files: string) {
    const w = this.get(id), seen: Seen = { files: 0, stopped: false, until: Date.now() + 4000 };
    const found: { path: string; size: number; changedAt: number; sensitive: boolean }[] = [];
    for (const f of this.walk(w, seen, globOf(files))) try { const st = fs.statSync(f.full); found.push({ path: f.path, size: st.size, changedAt: st.mtimeMs, sensitive: SENSITIVE.test(f.name) }); } catch { /* it has just gone */ }
    return { files: found.sort((a, b) => b.changedAt - a.changedAt || a.path.localeCompare(b.path)), complete: !seen.stopped };
  }

  // ---------- changing (only where the owner allowed it; earlier versions are kept)

  private keepDir(w: Workspace) { return path.join(this.d.paths.root, 'workspace-kept', w.id); }
  /** Keeps a copy of a file before Atlas changes or deletes it. */
  private keep(w: Workspace, full: string, why: 'changed' | 'deleted'): string | undefined { return present(full) ? this.store(w, full, full, why) : undefined; }
  /** A kept version from a copy that was made earlier: from is that copy, rel the name the file has in the workspace. */
  keepCopy(id: string, rel: string, from: string, why: 'changed' | 'deleted' = 'changed'): string { const w = this.get(id); return this.store(w, this.resolve(w, rel), from, why); }
  private store(w: Workspace, full: string, from: string, why: 'changed' | 'deleted'): string {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(this.keepDir(w), `${stamp}-${crypto.randomBytes(3).toString('hex')}`);
    fs.mkdirSync(dest, { recursive: true });
    try {
      const st = fs.lstatSync(from), link = linkTo(from);
      // Of a link only where it leads is noted: what it leads to is another file.
      if (link !== null) { /* noted below */ } else if (st.isDirectory()) fs.cpSync(from, path.join(dest, 'item'), { recursive: true, verbatimSymlinks: true });
      else if (st.isFile()) fs.copyFileSync(from, path.join(dest, 'item'));
      else throw new Error('it is not a usual file');
      fs.writeFileSync(path.join(dest, 'about.json'), JSON.stringify({ path: this.spelled(w, full), why, at: Date.now(), dir: st.isDirectory(), size: link === null ? st.size : 0, ...(link === null ? {} : { link, ...(fs.statSync(from, { throwIfNoEntry: false })?.isDirectory() ? { toFolder: true } : {}) }) }));
    } catch (e) { fs.rmSync(dest, { recursive: true, force: true }); throw new WsError(500, `Atlas could not keep a copy of it first, so it was left as it is: ${(e as Error).message}`); }
    return path.basename(dest);
  }
  /** Its path in the capitals it really has: a model may ask for readme.md and mean README.md. */
  private spelled(w: Workspace, full: string): string {
    const asked = this.rel(w, full);
    try { const real = path.relative(fs.realpathSync.native(w.path), fs.realpathSync.native(full)).replace(/\\/g, '/'); return real.toLowerCase() === asked.toLowerCase() ? real : asked; } catch { return asked; }
  }
  /** What has been kept for this workspace, newest first. */
  kept(id: string) {
    const w = this.get(id);
    let names: string[] = []; try { names = fs.readdirSync(this.keepDir(w)); } catch { /* nothing kept yet */ }
    return names.sort().reverse().slice(0, 2000).map(n => { try { return { id: n, ...JSON.parse(fs.readFileSync(path.join(this.keepDir(w), n, 'about.json'), 'utf8')) }; } catch { return null; } }).filter(Boolean);
  }
  /** The fingerprint of a kept version. there: only whether it is still there. null: it is gone. */
  keptPrint(id: string, keptId: string, there = false): string | null {
    if (!/^[\w-]+$/.test(keptId)) return null;
    const dir = path.join(this.keepDir(this.get(id)), keptId), item = path.join(dir, 'item');
    if (present(item)) return there ? 'there' : printOf(item);
    try { const { link } = JSON.parse(fs.readFileSync(path.join(dir, 'about.json'), 'utf8')); return typeof link === 'string' ? `link:${link}` : null; } catch { return null; }
  }
  /** The text of a kept version, for a look at what changed. null: it is gone, a folder, too large, or not text. */
  keptText(id: string, keptId: string, most = 300_000): string | null {
    if (!/^[\w-]+$/.test(keptId)) return null;
    try { const f = path.join(this.keepDir(this.get(id)), keptId, 'item'), st = fs.lstatSync(f); if (!st.isFile() || st.size > most) return null; const t = fs.readFileSync(f); return t.includes(0) ? null : t.toString('utf8'); } catch { return null; }
  }
  /** Puts a kept version back where it was. What is there now is kept first, so this can be undone too. again: what is there now has been kept already. */
  restore(id: string, keptId: unknown, again = false) {
    const w = this.get(id);
    if (typeof keptId !== 'string' || !/^[\w-]+$/.test(keptId)) throw new WsError(400, 'That kept version does not exist');
    const dir = path.join(this.keepDir(w), keptId);
    let about: { path: string; dir: boolean; link?: string; toFolder?: boolean }; try { about = JSON.parse(fs.readFileSync(path.join(dir, 'about.json'), 'utf8')); } catch { throw new WsError(404, 'That kept version does not exist'); }
    const full = this.resolve(w, about.path); this.canWrite(w, full);
    if (!again) this.keep(w, full, 'changed');
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (about.dir) { fs.rmSync(full, { recursive: true, force: true }); fs.cpSync(path.join(dir, 'item'), full, { recursive: true, verbatimSymlinks: true }); }
    else {
      // Made beside it and moved into place: a link that is there now is replaced, and what it leads to is not touched.
      const tmp = `${full}.atlas-${crypto.randomBytes(4).toString('hex')}.tmp`;
      try {
        if (typeof about.link === 'string') fs.symlinkSync(about.link, tmp, about.toFolder ? (path.isAbsolute(about.link) ? 'junction' : 'dir') : 'file'); else fs.copyFileSync(path.join(dir, 'item'), tmp);
        fs.renameSync(tmp, full);
      } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    }
    // Where capitals make no difference, what was there may have passed its own on: the file gets back those it had.
    const folder = path.dirname(full), name = path.basename(full), names = fs.readdirSync(folder), other = names.includes(name) ? undefined : names.find(n => oneFile(path.join(folder, n), full));
    if (other) fs.renameSync(path.join(folder, other), full);
    this.onFiles?.(id);
    return { path: about.path };
  }

  /** What "Show in folder" shows: the real place of a file or folder in the workspace, or the workspace folder itself. */
  toShow(id: string, rel: unknown): { path: string; folder: boolean } {
    const real = realPath(this.resolve(this.get(id), rel ?? '', { mustExist: true }));
    return { path: real, folder: fs.statSync(real).isDirectory() };
  }
  /** What "Open in your browser" opens: a web page, by the name asked for and by what it really is when that is a link. */
  toOpen(id: string, rel: unknown): string {
    const w = this.get(id), full = this.resolve(w, rel, { mustExist: true }), real = realPath(full);
    if (![full, real].every(p => /\.html?$/i.test(p)) || !fs.statSync(real).isFile()) throw new WsError(400, 'Only web pages (.html) are opened in the browser');
    if (Workspaces.inGit(this.rel(w, full)) || Workspaces.inGit(path.relative(realPath(w.path), real))) throw new WsError(403, "Git's own files are not opened from here.");
    return real;
  }

  /** Saves a text file. If the file changed on disk since it was opened, nothing is written and the screen is told. */
  write(id: string, rel: unknown, text: unknown, o: { expectChangedAt?: unknown; create?: boolean } = {}) {
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_TEXT) { const w = this.get(id); this.canWrite(w, this.resolve(w, rel)); throw new WsError(400, 'That is too large to save from here (over 2 MB)'); }
    return this.put(id, rel, text, o);
  }
  /** Saves a picture Atlas made, or one the person chose, under the same rules as a text file. */
  writePicture(id: string, rel: unknown, bytes: Buffer) {
    if (typeof rel !== 'string' || !/\.png$/i.test(rel) || bytes.length > MAX_PICTURE) throw new WsError(400, 'That picture cannot be saved here');
    return this.put(id, rel, bytes);
  }
  private put(id: string, rel: unknown, text: string | Buffer, o: { expectChangedAt?: unknown; create?: boolean } = {}) {
    const w = this.get(id); let full = this.resolve(w, rel); this.canWrite(w, full);
    const exists = fs.existsSync(full), there = present(full);       // there and not exists: a link that leads nowhere
    if (exists && fs.statSync(full).isDirectory()) throw new WsError(400, 'That is a folder');
    if (o.create && there) throw new WsError(409, 'A file with that name is already there');
    if (exists && typeof o.expectChangedAt === 'number' && Math.abs(fs.statSync(full).mtimeMs - o.expectChangedAt) > 2) throw new WsError(409, 'This file was changed by another program since you opened it. Open it again to see the newer version.');
    if (exists) full = path.join(w.path, this.spelled(w, full));          // it keeps the capitals it has
    const kept = there ? this.keep(w, full, 'changed') : undefined, was = there ? printOf(full) : undefined, folders = this.missing(w, path.dirname(full));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const tmp = `${full}.atlas-${crypto.randomBytes(4).toString('hex')}.tmp`;
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, full); } catch (e) { fs.rmSync(tmp, { force: true }); throw new WsError(500, `The file could not be saved: ${(e as Error).message}`); }
    this.onFiles?.(id);
    return { path: this.rel(w, full), changedAt: fs.statSync(full).mtimeMs, kept, created: !there, was, folders };
  }
  /** The folders that will be made on the way to this one, the outermost first. */
  private missing(w: Workspace, dir: string): string[] {
    const out: string[] = [];
    for (let d = dir; inside(w.path, d) && !same(d, w.path) && !fs.existsSync(d); d = path.dirname(d)) out.unshift(this.rel(w, d));
    return out;
  }
  /** other: when the name is taken, it is made under another one, such as "pictures (2)". */
  makeFolder(id: string, rel: unknown, other = false) {
    const w = this.get(id); let full = this.resolve(w, rel); this.canWrite(w, full);
    if (other) { full = path.join(path.dirname(full), this.freeName(path.dirname(full), path.basename(full), true)); this.canWrite(w, full); }
    if (fs.existsSync(full)) throw new WsError(409, 'Something with that name is already there');
    const folders = this.missing(w, full);
    fs.mkdirSync(full, { recursive: true });
    this.onFiles?.(id);
    return { path: this.rel(w, full), folders };
  }
  rename(id: string, from: unknown, to: unknown) {
    const w = this.get(id); const a = this.resolve(w, from, { mustExist: true }), b = this.resolve(w, to);
    this.canWrite(w, a); this.canWrite(w, b);
    if (inside(realPath(a), this.data)) throw new WsError(403, "That folder holds Atlas's own data, so it is not renamed from here.");
    if (same(a, w.path)) throw new WsError(400, 'The workspace folder itself is not renamed from here');
    if (present(b) && !same(a, b) && !oneFile(a, b)) throw new WsError(409, 'Something with that name is already there');
    const folders = this.missing(w, path.dirname(b));
    fs.mkdirSync(path.dirname(b), { recursive: true });
    fs.renameSync(a, b);
    this.draftsFollow(w, this.rel(w, a), this.rel(w, b));
    this.onFiles?.(id);
    return { path: this.rel(w, b), folders };
  }

  /** The name itself when it is free in that folder, or else the next one that is: "a.txt", "a (2).txt", "a (3).txt". */
  private freeName(dir: string, name: string, folder: boolean): string {
    if (!present(path.join(dir, name))) return name;
    const ext = folder ? '' : path.extname(name), stem = name.slice(0, name.length - ext.length), had = / \((\d{1,2})\)$/.exec(stem), plain = had ? stem.slice(0, had.index) : stem;
    for (let n = had ? Math.max(2, Number(had[1]) + 1) : 2; n < 1000; n++) { const next = `${plain} (${n})${ext}`; if (!present(path.join(dir, next))) return next; }
    throw new WsError(409, 'Something with that name is already there');
  }
  /** What is moved or copied, and the folder it goes into: both in this workspace, and neither of them git's or Atlas's own. */
  private between(id: string, from: unknown, into: unknown) {
    const w = this.get(id), a = this.resolve(w, from, { mustExist: true }), dir = this.resolve(w, into, { mustExist: true });
    this.canWrite(w, a); this.canWrite(w, path.join(dir, path.basename(a)));
    if (same(a, w.path)) throw new WsError(400, 'The workspace folder itself is not moved or copied from here');
    if (!fs.statSync(dir).isDirectory()) throw new WsError(400, 'Choose a folder to put it in');
    if (inside(realPath(a), this.data)) throw new WsError(403, "That folder holds Atlas's own data, so it is not moved or copied from here.");
    const st = fs.lstatSync(a);
    if (st.isDirectory() && inside(realPath(a), realPath(dir))) throw new WsError(400, 'A folder cannot go inside itself');
    return { w, a, dir, st };
  }
  /** Puts a file or folder into another folder of the workspace. What is there is never replaced: an equal name gets a number. */
  move(id: string, from: unknown, into: unknown) {
    const { w, a, dir, st } = this.between(id, from, into);
    if (same(realPath(path.dirname(a)), realPath(dir))) return { path: this.rel(w, a) };      // it is there already
    const b = path.join(dir, this.freeName(dir, path.basename(a), st.isDirectory())); this.canWrite(w, b);
    try { fs.renameSync(a, b); } catch (e) { throw new WsError(500, `It could not be moved: ${(e as Error).message}`); }
    this.draftsFollow(w, this.rel(w, a), this.rel(w, b));
    this.onFiles?.(id);
    return { path: this.rel(w, b) };
  }
  /** The same with a copy. Links, which may lead anywhere, and git's own folders are not copied along; `left` says how many were left out. */
  async copy(id: string, from: unknown, into: unknown) {
    const { w, a, dir, st } = this.between(id, from, into);
    if (st.isSymbolicLink()) throw new WsError(400, 'This is a link to something else, so it is not copied');
    if (!st.isDirectory() && !st.isFile()) throw new WsError(400, 'This is not a usual file, so it is not copied');
    const files: string[] = [], folders: string[] = []; let bytes = st.isFile() ? st.size : 0, left = 0;
    const look = (rel: string) => {
      for (const e of fs.readdirSync(path.join(a, rel), { withFileTypes: true })) {
        const at = path.join(rel, e.name);
        if (e.isSymbolicLink() || GIT_PART(e.name) || !(e.isDirectory() || e.isFile())) { left++; continue; }
        if (e.isDirectory()) { folders.push(at); look(at); } else { files.push(at); bytes += fs.statSync(path.join(a, at)).size; }
        if (files.length + folders.length > MOST_COPY.files || bytes > MOST_COPY.bytes) throw new WsError(413, 'This is too much to copy at once (over 1 GB or 20,000 files). Use "Show in folder" and copy it there.');
      }
    };
    if (st.isDirectory()) look('');
    if (bytes > MOST_COPY.bytes) throw new WsError(413, 'This is too much to copy at once (over 1 GB or 20,000 files). Use "Show in folder" and copy it there.');
    const b = path.join(dir, this.freeName(dir, path.basename(a), st.isDirectory())); this.canWrite(w, b);
    const one = (x: string, y: string) => fs.promises.copyFile(x, y, fs.constants.COPYFILE_EXCL);
    let made = false;
    try {
      if (st.isFile()) await one(a, b);
      else {
        fs.mkdirSync(b); made = true;      // it stops here when something has taken the name meanwhile
        for (const f of folders) fs.mkdirSync(path.join(b, f));
        for (const f of files) await one(path.join(a, f), path.join(b, f));
      }
    } catch (e) { if (made) fs.rmSync(b, { recursive: true, force: true }); throw new WsError(500, `It could not be copied: ${(e as Error).message}`); }
    this.onFiles?.(id);
    return { path: this.rel(w, b), left };
  }

  /** Files that are about to come from outside the workspace, each by the one address it may be sent to. */
  private coming = new Map<string, { id: string; rel: string; bytes: number; until: number }>();
  /** The first half of adding a file: may it come, and where to. rel: its path in the workspace. */
  addBegin(id: string, rel: unknown, bytes: unknown) {
    const w = this.get(id), full = this.resolve(w, rel); this.canWrite(w, full);
    if (same(full, w.path) || !Number.isSafeInteger(bytes) || (bytes as number) < 0) throw new WsError(400, 'That is not a file');
    if ((bytes as number) > MOST_ADD) throw new WsError(413, `"${path.basename(full)}" is over 200 MB, so it was not added. Use "Show in folder" and copy it there.`);
    for (const [k, c] of this.coming) if (c.until < Date.now()) this.coming.delete(k);
    if (this.coming.size >= 100) throw new WsError(429, 'Too many files at once. Try again in a moment.');
    const key = crypto.randomBytes(18).toString('base64url'); this.coming.set(key, { id, rel: this.rel(w, full), bytes: bytes as number, until: Date.now() + 600_000 });
    return { id: key };
  }
  /** The second half: the file itself. An equal name gets a number. */
  async addFile(id: string, key: string, from: Readable) {
    const c = this.coming.get(key); this.coming.delete(key);
    if (!c || c.id !== id || c.until < Date.now()) throw new WsError(409, 'This took too long. Add the file again.');
    const w = this.get(id), asked = this.resolve(w, c.rel); this.canWrite(w, asked);
    const dir = path.dirname(asked); fs.mkdirSync(dir, { recursive: true });
    // Left from an upload in the middle of which Atlas was ended, more than a day ago.
    for (const n of fs.readdirSync(dir)) if (/^\.atlas-[\da-f]{12}\.tmp$/.test(n)) try { const st = fs.lstatSync(path.join(dir, n)); if (st.isFile() && Date.now() - st.mtimeMs > 86_400_000) fs.rmSync(path.join(dir, n)); } catch { /* it stays */ }
    const tmp = path.join(dir, `.atlas-${crypto.randomBytes(6).toString('hex')}.tmp`), out = fs.createWriteStream(tmp, { flags: 'wx' }), shut = new Promise<void>(r => { out.once('close', () => { r(); }); }); let got = 0;
    const whole = () => new WsError(400, 'The file did not arrive whole. Try again.');
    try {
      await pipeline(from, new Transform({ transform(x, _e, next) { got += x.length; next(got > c.bytes ? whole() : null, x); } }), out);
      if (got !== c.bytes) throw whole();
      const full = path.join(dir, this.freeName(dir, path.basename(asked), false)); this.canWrite(w, full);
      fs.renameSync(tmp, full);
      this.onFiles?.(id);
      return { path: this.rel(w, full) };
    } catch (e) { throw e instanceof WsError ? e : new WsError(500, `The file could not be added: ${(e as Error).message}`); }
    // Broken off right away, the file may only be made now: it is taken away once it is closed.
    finally { out.destroy(); await shut; fs.rmSync(tmp, { force: true }); }
  }

  // Text that was typed and not saved yet. It is kept in Atlas's own folder and never over the file, so that it is still there after a crash.
  private draftDir(w: { id: string }) { return path.join(this.d.paths.root, 'workspace-drafts', w.id); }
  private draftFile(w: Workspace, rel: string) { return path.join(this.draftDir(w), `${crypto.createHash('sha256').update(rel).digest('hex')}.json`); }
  /** Nothing of a private file is kept: neither by the name asked for nor by what it really is. */
  private draftMay(full: string) { try { return ![full, realPath(full)].some(p => SENSITIVE.test(path.basename(p))); } catch { return false; } }
  draft(id: string, rel: unknown): { text: string; at: number; changedAt: number } | null {
    const w = this.get(id), full = this.resolve(w, rel); if (!this.draftMay(full)) return null;
    try { const d = JSON.parse(fs.readFileSync(this.draftFile(w, this.rel(w, full)), 'utf8')); return typeof d.text === 'string' ? { text: d.text, at: Number(d.at), changedAt: Number(d.changedAt) } : null; } catch { return null; }
  }
  /** changedAt: when the file that was being changed had last been changed on disk. */
  keepDraft(id: string, rel: unknown, text: unknown, changedAt: unknown) {
    const w = this.get(id), full = this.resolve(w, rel, { mustExist: true }); this.canWrite(w, full);
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_TEXT) throw new WsError(400, 'That is too large to keep');
    if (!this.draftMay(full)) throw new WsError(403, 'Nothing of a private file is kept');
    const at = this.rel(w, full), file = this.draftFile(w, at), tmp = `${file}.tmp`;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, JSON.stringify({ path: at, text, changedAt: Number(changedAt) || 0, at: Date.now() }), { mode: 0o600 }); fs.renameSync(tmp, file);
    return { ok: true };
  }
  dropDraft(id: string, rel: unknown) { const w = this.get(id); fs.rmSync(this.draftFile(w, this.rel(w, this.resolve(w, rel))), { force: true }); return { ok: true }; }
  /** A file or folder has another name or place: what was typed in it goes along, unless the new name is one of a private file. */
  private draftsFollow(w: Workspace, from: string, to: string) {
    let names: string[]; try { names = fs.readdirSync(this.draftDir(w)).filter(n => n.endsWith('.json')); } catch { return; }
    for (const n of names) try {
      const file = path.join(this.draftDir(w), n), d = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (d.path !== from && !String(d.path).startsWith(`${from}/`)) continue;
      const at = to + d.path.slice(from.length);
      if (!SENSITIVE.test(path.posix.basename(at))) fs.writeFileSync(this.draftFile(w, at), JSON.stringify({ ...d, path: at }), { mode: 0o600 });
      if (this.draftFile(w, at) !== file || SENSITIVE.test(path.posix.basename(at))) fs.rmSync(file, { force: true });
    } catch { /* not readable: it stays as it is */ }
  }
  /** What was typed in a file, or in the files of a folder, that is deleted: a new file of the same name does not get it. */
  private draftsGo(w: Workspace, gone: string[]) {
    let names: string[]; try { names = fs.readdirSync(this.draftDir(w)).filter(n => n.endsWith('.json')); } catch { return; }
    for (const n of names) try {
      const file = path.join(this.draftDir(w), n), at = String(JSON.parse(fs.readFileSync(file, 'utf8')).path);
      if (gone.some(g => at === g || at.startsWith(`${g}/`))) fs.rmSync(file, { force: true });
    } catch { /* not readable: it stays as it is */ }
  }
  /** Deleting keeps a copy in Atlas's own folder first, so it can be put back. */
  delete(id: string, rel: unknown) {
    const w = this.get(id); const full = this.resolve(w, rel); this.canWrite(w, full);
    if (!present(full)) throw new WsError(404, 'That file was not found');
    if (same(full, w.path)) throw new WsError(400, 'The workspace folder itself is not deleted from here');
    if (fs.existsSync(full) && inside(realPath(full), this.data)) throw new WsError(403, "That folder holds Atlas's own data, so it is not deleted from here.");
    const kept = this.keep(w, full, 'deleted'), names = [this.rel(w, full), this.spelled(w, full)];
    fs.rmSync(full, { recursive: true, force: true });
    this.draftsGo(w, names);
    this.onFiles?.(id);
    return { kept };
  }

  // ---------- version history (git) and GitHub

  /**
   * Set by the terminal part. A command with reduced rights could leave anything in its workspace, including git
   * settings and hooks that run programs. So once that has happened in a workspace ("marked"), Atlas never runs git
   * with full rights on that folder again: every one of its own git calls there runs with reduced rights through here,
   * or is refused. Sending and getting the latest go through a private copy of the history in Atlas's own data
   * folder, to an address Atlas remembered (see relaySend and relayGet). Unmarked workspaces: git as always.
   */
  gitGuard: null | {
    marked(cwd: string): boolean;
    run(cwd: string, program: string, args: string[], o: { timeout: number; env: Record<string, string>; token?: object; out?: { fd: number; max: number } }): Promise<{ code: number | null; stdout: string; stderr: string; refused?: string; tooBig?: boolean }>;
    /** Runs fn while no reduced-rights command or git call can run in that folder, or in one inside or around it; null when one is running now. */
    exclusive<T>(cwd: string, fn: (token: object) => Promise<T>): Promise<T> | null;
    /** A new file, made by Atlas, in the workspace's scratch folder (which reduced-rights commands can read). */
    scratchFile(cwd: string, prefix: string): Promise<{ file: string; fd: number }>;
  } = null;

  /**
   * git calls with full rights running now, by the folder they run in. A reduced-rights command that is about to mark a
   * folder for the first time waits until none runs in that folder or one inside or around it (see Careful.prepare),
   * and from the moment it starts waiting, git there runs with reduced rights only (the folder counts as marked).
   */
  private fullGit = new Map<string, number>();
  private fullGitEnded = new Set<() => void>();
  /** Whether a full-rights git call runs now in this folder, or in one inside or around it. */
  fullGitBusy(folder: string): boolean { const real = realNative(folder); return [...this.fullGit.keys()].some(f => overlapping(real, f)); }
  /** Resolves once no full-rights git call runs in this folder, or in one inside or around it. */
  async fullGitIdle(folder: string): Promise<void> { while (this.fullGitBusy(folder)) await new Promise<void>(r => this.fullGitEnded.add(r)); }

  private static gitEnv() { return { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', GIT_PAGER: 'cat', GIT_EDITOR: 'true', GIT_ASKPASS: process.env.GIT_ASKPASS ?? '' }; }
  private static lastLines(text: string) { return shown(text.trim().split('\n').filter(l => !/^hint:/.test(l)).slice(-4).join(' ')).slice(0, 600) || 'Git could not do that'; }

  /** Runs the git program with fixed arguments. No shell is involved, and settings inside a folder cannot make git run other programs for a look. */
  private git(cwd: string, args: string[], o: { timeout?: number; ok?: number[]; token?: object; out?: { fd: number; max: number } } = {}): Promise<string> {
    const safe = ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', '-c', 'credential.interactive=auto', '-c', 'protocol.ext.allow=never', '-c', 'protocol.file.allow=user',
      // Atlas never runs a project's git hooks: a hook is a program, and a project (or a brain editing it) could plant one.
      '-c', `core.hooksPath=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`];
    gitTest.calls?.push([...safe, ...args]);
    if (this.gitGuard?.marked(cwd)) {
      return this.gitGuard.run(cwd, this.d.git ?? 'git', [...safe, ...args], { timeout: o.timeout ?? 20_000, env: Workspaces.gitEnv(), token: o.token, out: o.out }).then(r => {
        if (r.refused) throw new WsError(403, gitRefusal(r.refused));
        if (r.tooBig) throw new WsError(413, TOO_BIG);
        if (r.code !== 0 && !(o.ok ?? []).includes(r.code as number)) throw new WsError(400, Workspaces.lastLines(String(r.stderr || r.stdout)));
        return r.stdout;
      });
    }
    if (o.out) return Promise.reject(new WsError(500, 'Atlas meant to run this with reduced rights, so it did not run it'));
    const key = realNative(cwd);
    this.fullGit.set(key, (this.fullGit.get(key) ?? 0) + 1);
    const ended = () => {
      const n = (this.fullGit.get(key) ?? 1) - 1;
      if (n > 0) this.fullGit.set(key, n); else this.fullGit.delete(key);
      const wake = [...this.fullGitEnded]; this.fullGitEnded.clear(); for (const r of wake) r();
    };
    return new Promise<string>((resolve, reject) => {
      execFile(this.d.git ?? 'git', [...safe, ...args], { cwd, timeout: o.timeout ?? 20_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
        env: { ...process.env, ...Workspaces.gitEnv() } },
        (err, stdout, stderr) => {
          if (err && (err as any).code === 'ENOENT') return reject(new WsError(501, 'Git is not installed on this PC. Install "Git" (git-scm.com) to use version history and GitHub.'));
          if (err && !(o.ok ?? []).includes((err as any).code)) return reject(new WsError(400, Workspaces.lastLines(String(stderr || stdout || err.message))));
          resolve(String(stdout));
        });
    }).finally(ended);
  }

  /**
   * The workspace's own version history: a real .git folder (not a file, not a link) at the top of the workspace that
   * has what git needs. Git is always told to use exactly that folder, so it never takes anything else for one (such
   * as files called HEAD, config, objects and refs at the top of the workspace).
   */
  private repoOf(w: Workspace): { ok: true; gitDir: string } | { ok: false; message: string } {
    const gitDir = path.join(w.path, '.git');
    let st: fs.Stats | null = null;
    try { st = fs.lstatSync(gitDir); } catch { /* none */ }
    if (!st) {
      for (let up = path.dirname(w.path); up !== path.dirname(up); up = path.dirname(up)) if (fs.existsSync(path.join(up, '.git'))) return { ok: false, message: 'This folder is part of a larger project with its own history. Add that whole project as the workspace to use version history.' };
      return { ok: false, message: 'This folder has no version history yet.' };
    }
    if (!st.isDirectory() || st.isSymbolicLink()) return { ok: false, message: 'This folder\'s version history is kept somewhere else (its .git is a file or a link, not a folder), and Atlas does not use it from here. Add the folder that holds the history itself as the workspace to use version history.' };
    const is = (name: string, dir: boolean) => { try { const s = fs.lstatSync(path.join(gitDir, name)); return !s.isSymbolicLink() && (dir ? s.isDirectory() : s.isFile()); } catch { return false; } };
    if (!is('HEAD', false) || !is('config', false) || !is('objects', true) || !is('refs', true)) return { ok: false, message: 'This folder\'s .git folder is missing parts of a version history, so Atlas does not use it.' };
    return { ok: true, gitDir };
  }
  /** git on a workspace's own history, named exactly (see repoOf). */
  private gitIn(w: Workspace, args: string[], o: { timeout?: number; ok?: number[]; token?: object; out?: { fd: number; max: number } } = {}): Promise<string> {
    const r = this.repoOf(w);
    if (!r.ok) return Promise.reject(new WsError(400, r.message));
    return this.git(w.path, [`--git-dir=${r.gitDir}`, `--work-tree=${w.path}`, ...args], o);
  }
  private marked(w: Workspace) { return !!this.gitGuard?.marked(w.path); }

  /** Where the folder stands: branch, what changed, and how it compares with GitHub. */
  /** Without asking git: is there a version history at all? */
  hasHistory(id: string): boolean { return this.repoOf(this.get(id)).ok; }
  async gitStatus(id: string) {
    const w = this.get(id);
    const r = this.repoOf(w);
    if (!r.ok) return { repo: false as const, message: r.message };
    let out: string;
    try { out = await this.gitIn(w, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']); }
    catch (e) { if ((e as WsError).status === 501 || (e as WsError).status === 403) throw e; return { repo: false as const, message: 'This folder has no version history yet.' }; }
    const info = { repo: true as const, branch: '', upstream: '', ahead: 0, behind: 0, remote: '', github: '', sendsTo: '', sendsToNote: null as string | null, who: await this.gitWho(w), files: [] as { path: string; staged: string; unstaged: string; was?: string }[] };
    const parts = out.split('\0');
    for (let i = 0; i < parts.length; i++) {
      const l = parts[i]; if (!l) continue;
      if (l.startsWith('# branch.head ')) info.branch = l.slice(14);
      else if (l.startsWith('# branch.upstream ')) info.upstream = l.slice(18);
      else if (l.startsWith('# branch.ab ')) { const m = /\+(\d+) -(\d+)/.exec(l); if (m) { info.ahead = Number(m[1]); info.behind = Number(m[2]); } }
      else if (l[0] === '1') { const f = l.split(' '); info.files.push({ path: f.slice(8).join(' '), staged: f[1][0], unstaged: f[1][1] }); }
      else if (l[0] === '2') { const f = l.split(' '); info.files.push({ path: f.slice(9).join(' '), staged: f[1][0], unstaged: f[1][1], was: parts[++i] }); }
      else if (l[0] === 'u') { const f = l.split(' '); info.files.push({ path: f.slice(10).join(' '), staged: 'U', unstaged: 'U' }); }
      else if (l[0] === '?') info.files.push({ path: l.slice(2), staged: '.', unstaged: '?' });
    }
    info.remote = shown((await this.gitIn(w, ['remote', 'get-url', 'origin']).catch(() => '')).trim()).slice(0, 300);   // never show a name or key kept in the address
    // Where "Send" goes. In a folder where reduced-rights commands have run: the address Atlas remembered, never the folder's own setting.
    if (this.marked(w)) {
      const kept = sendAddress(this.d.store, w.id);
      info.sendsTo = kept ? shown(kept) : '';
      info.sendsToNote = !kept ? NO_ADDRESS : info.remote && info.remote !== info.sendsTo ? differs(info.remote, info.sendsTo) : null;
    } else info.sendsTo = info.remote;
    const gh = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(\.git)?$/.exec(info.sendsTo);
    if (gh) info.github = `https://github.com/${gh[1]}/${gh[2]}`;
    return info;
  }
  /**
   * Where this workspace sends to and the branch it is on, at once and without running git: the folder's own files are
   * only read as text (and where reduced-rights commands have run, the address is the one Atlas remembered). Used for
   * deciding which GitHub project a workspace belongs to, and for telling the owner before anything is sent.
   */
  sendsNow(id: string): { repo: boolean; address: string; branch: string } {
    const w = this.get(id); const r = this.repoOf(w);
    if (!r.ok) return { repo: false, address: '', branch: '' };
    let branch = '';
    try { const b = /^ref: refs\/heads\/(.+)$/.exec(fs.readFileSync(path.join(r.gitDir, 'HEAD'), 'utf8').slice(0, 400).trim())?.[1]; if (gitBranchOk(b)) branch = b; } catch { /* not on a branch */ }
    return { repo: true, address: shown((this.marked(w) ? sendAddress(this.d.store, w.id) : readOrigin(w.path)) ?? ''), branch };
  }
  /** Every address git itself would send this branch to (or get it from), whatever the folder's settings say: a project can name another place for that than the one shown. */
  async gitPlaces(id: string, send: boolean): Promise<string[]> {
    const w = this.get(id), now = this.sendsNow(id);
    if (this.marked(w)) return [now.address];                       // there, only the remembered address is ever used
    const [up, push] = (await this.gitIn(w, ['for-each-ref', '--format=%(upstream:remotename)%09%(push:remotename)', `refs/heads/${now.branch}`])).replace(/\r?\n$/, '').split('\t');
    const name = (up && send ? push : up) || 'origin';
    return (await this.gitIn(w, ['remote', 'get-url', ...(send ? ['--push'] : []), '--all', name])).split(/\r?\n/).filter(Boolean).map(shown);
  }
  /** Files kept in the version history whose names say they hold passwords: sending the project would send them too. */
  async gitPrivateFiles(id: string): Promise<string[]> {
    return (await this.gitIn(this.get(id), ['ls-files', '-z'])).split('\0').filter(f => f && SENSITIVE.test(f)).slice(0, 50);
  }
  /**
   * The same, at once and without running git, for the question to the owner: names read from git's own list of files.
   * An unusual list is not understood and gives none; gitPrivateToSend, asked before sending, does not depend on this.
   */
  privateFilesNow(id: string): string[] {
    const r = this.repoOf(this.get(id)); if (!r.ok) return [];
    try {
      const file = path.join(r.gitDir, 'index'), st = fs.lstatSync(file);
      if (!st.isFile() || st.size > 64 * 1024 * 1024) return [];
      const b = fs.readFileSync(file), version = b.readUInt32BE(4), out: string[] = [];
      if (b.toString('latin1', 0, 4) !== 'DIRC' || (version !== 2 && version !== 3)) return [];
      for (let n = b.readUInt32BE(8), at = 12; n > 0; n--) {
        const name = at + (b.readUInt16BE(at + 60) & 0x4000 ? 64 : 62), end = b.indexOf(0, name);
        if (end < 0) break;
        const f = b.toString('utf8', name, end); if (SENSITIVE.test(f)) out.push(f);
        at += (end - at + 8) & ~7;                 // each entry is filled up to a multiple of eight, with at least one zero
      }
      return out;
    } catch { return []; }
  }
  /** Such files in the saved versions of this branch that have not been sent yet, also ones a later version took out again: those are sent all the same. */
  async gitPrivateToSend(id: string): Promise<string[]> {
    const w = this.get(id), b = this.sendsNow(id).branch;
    if (!b) return [];
    const there = (await this.gitIn(w, ['for-each-ref', '--format=%(refname)', `refs/remotes/origin/${b}`])).trim();
    const out = await this.gitIn(w, ['log', '-m', '--no-renames', '--diff-filter=d', '--name-only', '--format=', '-z', `refs/heads/${b}`, ...(there ? [`^refs/remotes/origin/${b}`] : []), '--'], { timeout: 60_000 });
    return [...new Set(out.split(/[\0\n]/).filter(f => f && SENSITIVE.test(f)))];
  }
  async gitDiff(id: string, rel: unknown, staged = false) {
    const w = this.get(id); const full = this.resolve(w, rel);
    const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', ...(staged ? ['--cached'] : []), '--', this.rel(w, full)];
    let diff = await this.gitIn(w, args);
    if (!diff && fs.existsSync(full) && !staged) diff = await this.gitIn(w, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-index', '--', process.platform === 'win32' ? 'NUL' : '/dev/null', this.rel(w, full)], { ok: [1] }).catch(() => '');
    return { path: this.rel(w, full), diff: diff.slice(0, 400_000), cut: diff.length > 400_000 };
  }
  /** The name and email address git writes into the versions of this folder, as far as it was told them. */
  private async gitWho(w: Workspace): Promise<{ name: string; email: string }> {
    const out = await this.gitIn(w, ['config', '--get-regexp', '^user\\.(name|email)$'], { ok: [1] }).catch(() => '');
    const last = (k: string) => out.split(/\r?\n/).filter(l => l.startsWith(`user.${k} `)).at(-1)?.slice(6 + k.length).trim() ?? '';
    return { name: last('name'), email: last('email') };
  }
  private async setWho(w: Workspace, name: unknown, email: unknown) {
    const text = (v: unknown, most: number) => (typeof v === 'string' && v.trim().length <= most && !/[\p{Cc}<>]|^-/u.test(v.trim()) ? v.trim() : '');
    const n = text(name, 100), e = text(email, 200);
    if (!/[\p{L}\p{N}]/u.test(n)) throw new WsError(400, 'Type a name. It may not have < or > in it.');
    if (!/^[^\s@]+@[^\s@]+$/.test(e)) throw new WsError(400, 'Type an email address, such as name@example.com.');
    // In this folder's own settings only. What git knows for the rest of the PC stays as it is.
    await this.gitIn(w, ['config', '--local', 'user.name', n]); await this.gitIn(w, ['config', '--local', 'user.email', e]);
  }
  private commitOf(v: unknown): string { if (typeof v !== 'string' || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(v)) throw new WsError(400, 'Choose a saved version'); return v; }
  /** What one saved version changed, compared with the one before it, file by file. */
  async gitVersion(id: string, hashIn: unknown) {
    const w = this.get(id), hash = this.commitOf(hashIn), most = 200, room = 400_000;
    const show = (...how: string[]) => this.gitIn(w, ['show', '--format=', '--first-parent', '-m', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', ...how, hash, '--']);
    const names = (await show('--name-status', '-z')).split('\0'), all: { path: string; state: string }[] = [];
    for (let i = 0; i + 1 < names.length; i += 2) all.push({ state: names[i][0], path: names[i + 1] });
    // A line of a file always begins with a sign or a space, so this only parts the files. A very large version is not shown line by line.
    const parts = (await show('-p').catch(() => '')).split(/^(?=diff --git )/m).filter(p => p.startsWith('diff --git '));
    let at = 0, used = 0;
    const files = all.map(f => {
      const diff = parts.slice(at, at += f.state === 'T' ? 2 : 1).join(''), cut = !diff || used + diff.length > room;      // T: a file that became a link, told as two
      used += diff.length;
      return { path: f.path, change: f.state === 'A' ? 'made' : f.state === 'D' ? 'deleted' : 'changed', diff: cut ? '' : diff, cut };
    });
    return { hash, files: files.slice(0, most), more: Math.max(0, files.length - most) };
  }
  /**
   * Makes the files as they were in a saved version, as a new version on top: nothing in the history is changed or taken away.
   * What is there now is saved as a version first. A file that is not in the history (because git was told to leave it out) and
   * would be written over is kept under "Older copies of files", and so is one that git was told not to look at. Nothing is
   * written while an answer or a command is at work here, or when something changed since it was saved.
   */
  private async goBack(w: Workspace, hashIn: unknown) {
    const hash = this.commitOf(hashIn), r = this.repoOf(w); if (!r.ok) throw new WsError(400, r.message);
    if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'].some(n => present(path.join(r.gitDir, n)))) throw new WsError(409, 'Something else is being done with the history of this folder in another program. Finish that first.');
    const quiet = () => { if (this.atWork?.(w.id)) throw new WsError(409, 'Atlas is at work in this workspace. Wait until that is finished.'); };
    quiet();
    await this.gitIn(w, ['merge-base', '--is-ancestor', hash, 'HEAD']).catch(e => { if ((e as WsError).status === 400) throw new WsError(404, 'That version is not in this history'); throw e; });
    const subject = (await this.gitIn(w, ['log', '-1', '--pretty=format:%s', hash])).trim().slice(0, 200);
    const changed = async () => !!(await this.gitIn(w, ['diff', '--cached', '--name-only', '-z', 'HEAD', '--']));
    const commit = (words: string) => this.gitIn(w, ['commit', '-m', words], { timeout: 60_000 });
    await this.gitIn(w, ['add', '-A']);
    const saved = await changed(); if (saved) await commit(`Before going back to: ${subject}`);
    const tree = async (of: string) => (await this.gitIn(w, ['ls-tree', '-r', '--name-only', '-z', of])).split('\0').filter(Boolean);
    const now = new Set(await tree('HEAD')), kept = new Map<string, string | null>();
    // Files git was told to take for unchanged (a small letter) or to leave alone (S): what stands in them is in no version.
    const unseen = new Set((await this.gitIn(w, ['ls-files', '-v', '-z'])).split('\0').filter(l => /^[a-zS] /.test(l)).map(l => l.slice(2)));
    for (const f of [...unseen, ...await tree(hash)]) {
      if (now.has(f) && !unseen.has(f)) continue;
      // What stands at that name, or a file where one of its folders must come.
      const steps = f.split('/');
      for (let i = 1; i <= steps.length; i++) {
        const p = steps.slice(0, i).join('/'), full = path.join(w.path, p), st = fs.lstatSync(full, { throwIfNoEntry: false });
        if (!st) break;
        if (i < steps.length && st.isDirectory()) continue;
        if ((!now.has(p) || unseen.has(p)) && !kept.has(p)) { kept.set(p, printOf(full)); this.keep(w, full, 'changed'); }
        break;
      }
    }
    const write = (from: string) => this.gitIn(w, ['restore', `--source=${from}`, '--staged', '--worktree', '--no-overlay', '--', ':/'], { timeout: 60_000 });
    // Where capitals make no difference, git writes README.md and then takes Readme.md away, which is the same file. What is missing is written again.
    const put = async (from: string) => { await write(from); if (await this.gitIn(w, ['ls-files', '--deleted', '-z'])) await write(from); };
    // Another program may have written something since all of it was saved.
    const since = await this.gitIn(w, ['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=dirty']);
    quiet();
    if (since || [...kept].some(([p, print]) => printOf(path.join(w.path, p)) !== print)) throw new WsError(409, 'Files here changed just now, so Atlas did not go back. Nothing is lost. Try again.');
    try { await put(hash); if (await changed()) await commit(`Back to: ${subject}`); }
    catch (e) { await put('HEAD').catch(() => { /* what was there is saved as a version, so nothing is lost */ }); throw e; }
  }
  async gitLog(id: string, limit = 50) {
    const w = this.get(id);
    const out = await this.gitIn(w, ['log', `-${Math.max(1, Math.min(200, limit))}`, '--pretty=format:%H%x1f%an%x1f%at%x1f%s%x1e']).catch(() => '');
    return out.split('\x1e').map(s => s.trim()).filter(Boolean).map(s => { const [hash, author, at, subject] = s.split('\x1f'); return { hash, short: hash.slice(0, 7), author, at: Number(at) * 1000, subject }; });
  }
  async gitBranches(id: string) {
    const w = this.get(id);
    return (await this.gitIn(w, ['branch', '--format=%(refname:short)%09%(HEAD)'])).split('\n').filter(Boolean).map(l => { const [name, head] = l.split('\t'); return { name, current: head === '*' }; });
  }

  /** Changes to the history. Sending to and fetching from GitHub can be turned off in Settings. */
  async gitDo(id: string, b: any): Promise<unknown> {
    const w = this.get(id);
    if (!w.write) throw new WsError(403, `"${w.name}" is set to look only. Allow changes for this workspace first.`);
    const files = (v: unknown) => { if (!Array.isArray(v) || !v.length || v.length > 2000) throw new WsError(400, 'Choose the files'); return v.map(f => this.rel(w, this.resolve(w, f))); };
    const branch = (v: unknown) => { if (typeof v !== 'string' || !/^(?!-)[\w./-]{1,100}$/.test(v) || v.includes('..') || !gitBranchOk(v)) throw new WsError(400, 'A branch name may use letters, numbers, dashes, dots and slashes'); return v; };
    // A folder so wide that Atlas's own data is in it: its keys must never end up in a version that could be sent somewhere.
    if (inside(realPath(w.path), this.data) && ['start', 'stage', 'stage-all', 'save', 'back'].includes(b?.action)) throw new WsError(403, "This folder holds Atlas's own data, with its keys, so Atlas does not save versions of it. Use a smaller folder.");
    const remote = () => { if (!this.d.allowRemote()) throw new WsError(403, 'Sending to and fetching from GitHub is turned off in Settings.'); };
    switch (b?.action) {
      case 'start': {
        // Only ever a .git folder at the top of the workspace, made new or made again.
        let st: fs.Stats | null = null; try { st = fs.lstatSync(path.join(w.path, '.git')); } catch { /* none yet */ }
        if (st && (!st.isDirectory() || st.isSymbolicLink())) throw new WsError(400, 'This folder\'s version history is kept somewhere else (its .git is a file or a link, not a folder), so Atlas does not start one here.');
        await this.git(w.path, [`--git-dir=${path.join(w.path, '.git')}`, `--work-tree=${w.path}`, 'init', '-b', 'main']);
        return this.gitStatus(id);
      }
      case 'stage': await this.gitIn(w, ['add', '--', ...files(b.files)]); return this.gitStatus(id);
      case 'stage-all': await this.gitIn(w, ['add', '-A']); return this.gitStatus(id);
      case 'unstage': await this.gitIn(w, ['reset', '-q', '--', ...files(b.files)], { ok: [1] }); return this.gitStatus(id);
      case 'save': {      // a commit: a saved point in the history
        if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 5000) throw new WsError(400, 'Write a short note saying what changed');
        if (b.all === true) await this.gitIn(w, ['add', '-A']);
        await this.gitIn(w, ['commit', '-m', b.message.trim()], { timeout: 60_000 });
        return this.gitStatus(id);
      }
      case 'who': await this.setWho(w, b.name, b.email); return this.gitStatus(id);
      case 'back': await this.goBack(w, b.hash); return this.gitStatus(id);
      case 'undo-file': {  // back to the last saved point; the present version is kept first
        for (const f of files(b.files)) { const full = this.resolve(w, f); this.keep(w, full, 'changed'); await this.gitIn(w, ['checkout', 'HEAD', '--', f]); }
        return this.gitStatus(id);
      }
      case 'branch': await this.gitIn(w, ['switch', '-c', branch(b.name)]); return this.gitStatus(id);
      case 'switch': await this.gitIn(w, ['switch', branch(b.name)]); return this.gitStatus(id);
      case 'fetch':
        remote();
        if (this.marked(w)) return this.relayGet(w, false);
        await this.gitIn(w, ['fetch', '--prune', '--no-recurse-submodules', 'origin'], { timeout: 120_000 });
        return this.gitStatus(id);
      case 'pull':         // get the latest: fetched, then moved forward
        remote();
        if (this.marked(w)) return this.relayGet(w, true);
        await this.gitIn(w, ['pull', '--ff-only', '--no-recurse-submodules'], { timeout: 180_000 });
        return this.gitStatus(id);
      case 'push': {
        remote();
        if (this.marked(w)) return this.relaySend(w);
        const s = await this.gitStatus(id); if (!s.repo) throw new WsError(400, s.message);
        await this.gitIn(w, s.upstream ? ['push', '--no-recurse-submodules'] : ['push', '--no-recurse-submodules', '-u', 'origin', branch(s.branch)], { timeout: 180_000 });
        return this.gitStatus(id);
      }
      case 'connect': return this.setRemote(w, this.remoteUrl(b.url));   // point this folder at a GitHub repository
      default: throw new WsError(400, 'Unknown action');
    }
  }

  /** The owner sets where this workspace sends to: https, ssh, git or user@host:path. Atlas remembers it, and sets it in the folder's own history too. */
  async gitSetAddress(id: string, urlIn: unknown) {
    const w = this.get(id);
    if (!w.write) throw new WsError(403, `"${w.name}" is set to look only. Allow changes for this workspace first.`);
    const url = typeof urlIn === 'string' ? urlIn.trim() : '';
    if (!plainGitUrl(url)) throw new WsError(400, 'Use an address that starts with https://, ssh:// or git://, or one like git@github.com:name/project.git');
    return this.setRemote(w, url);
  }
  private async setRemote(w: Workspace, url: string) {
    if (this.repoOf(w).ok) {
      const has = await this.gitIn(w, ['remote']).then(r => r.split(/\r?\n/).includes('origin'));
      await this.gitIn(w, has ? ['remote', 'set-url', 'origin', url] : ['remote', 'add', 'origin', url]);
    } else if (!this.marked(w)) throw new WsError(400, 'This folder has no version history yet. Start it first.');
    setSendAddress(this.d.store, w.id, url, 'owner');
    return this.gitStatus(w.id);
  }

  // ---------- sending and getting the latest where reduced-rights commands have run
  //
  // The folder's history is untrusted, so git with full rights (needed for the owner's saved sign-in) works only in
  // a private copy of the history kept in Atlas's own data folder, which reduced-rights commands can neither read
  // nor change. What moves between that copy and the folder moves as a "bundle" file, made or read in the folder by
  // git with reduced rights. The address is the one Atlas remembered, never one read from the folder at the time.

  private relayBase() { return path.join(this.d.paths.root, 'git-relay'); }
  /** An empty folder Atlas made, given to git as the place for hooks, so it finds none. */
  private noHooks(): string {
    const d = path.join(this.relayBase(), 'no-hooks');
    let ok = false;
    try { const st = fs.lstatSync(d); ok = st.isDirectory() && !st.isSymbolicLink() && fs.readdirSync(d).length === 0; } catch { /* not made yet */ }
    if (!ok) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
    return d;
  }
  /** git with full rights, only ever in Atlas's private copy: named exactly, never with the workspace as its folder, hooks and submodules off. */
  private relayGit(dir: string, args: string[], o: { timeout?: number; bundle?: boolean; out?: { fd: number; max: number } } = {}): Promise<string> {
    const full = ['-c', `core.hooksPath=${this.noHooks()}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', '-c', `protocol.file.allow=${o.bundle ? 'user' : 'never'}`,
      '-c', 'credential.interactive=auto', '-c', 'core.pager=cat', '-c', 'submodule.recurse=false', '-c', 'fetch.recurseSubmodules=false', '-c', 'push.recurseSubmodules=no', `--git-dir=${dir}`, ...args];
    gitTest.calls?.push(full);
    const env: Record<string, string | undefined> = { ...process.env, ...Workspaces.gitEnv() };
    for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|CEILING_DIRECTORIES|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+)$/i.test(k)) delete env[k];
    return new Promise((resolve, reject) => {
      let child: ChildProcess;
      try { child = spawn(this.d.git ?? 'git', full, { cwd: dir, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return reject(new WsError(500, (e as Error).message)); }
      let stdout = '', stderr = '', written = 0, tooBig = false, failed = '', live = true;
      child.stdout!.on('data', (b: Buffer) => {
        if (!o.out) { if (stdout.length < 1024 * 1024) stdout += b.toString('utf8'); return; }
        if (tooBig || failed) return;
        written += b.length;
        if (written > o.out.max) { tooBig = true; child.kill(); return; }
        try { for (let at = 0; at < b.length;) at += fs.writeSync(o.out.fd, b, at, b.length - at); } catch (e) { failed = (e as Error).message; child.kill(); }
      });
      child.stderr!.on('data', (b: Buffer) => { if (stderr.length < 64 * 1024) stderr += b.toString('utf8'); });
      const timer = setTimeout(() => { stderr += '\nGit took too long and was stopped.'; child.kill(); }, o.timeout ?? 120_000);
      child.once('error', (err: NodeJS.ErrnoException) => { if (!live) return; live = false; clearTimeout(timer); reject(err.code === 'ENOENT' ? new WsError(501, 'Git is not installed on this PC. Install "Git" (git-scm.com) to use version history and GitHub.') : new WsError(500, err.message)); });
      child.once('close', code => {
        if (!live) return; live = false; clearTimeout(timer);
        if (tooBig) return reject(new WsError(413, TOO_BIG));
        if (failed) return reject(new WsError(500, `Atlas could not write what git sent: ${failed}`));
        if (code !== 0) return reject(new WsError(400, Workspaces.lastLines(stderr || stdout)));
        resolve(stdout);
      });
    });
  }
  /** The private copy for this workspace, made the first time: a bare repository with no hooks, its settings written by Atlas's own git init only. */
  private async relayRepo(w: Workspace): Promise<string> {
    if (!/^[0-9a-f]{12}$/.test(w.id)) throw new WsError(400, 'This workspace cannot send from here');
    const dir = path.join(this.relayBase(), w.id);
    let st: fs.Stats | null = null; try { st = fs.lstatSync(dir); } catch { /* not made yet */ }
    if (st && (!st.isDirectory() || st.isSymbolicLink())) { fs.rmSync(dir, { recursive: true, force: true }); st = null; }
    if (!st || !fs.existsSync(path.join(dir, 'HEAD'))) {
      fs.mkdirSync(dir, { recursive: true });
      await this.relayGit(dir, ['init', '--bare', '-q', `--template=${this.noHooks()}`]);
    }
    return dir;
  }
  /** The address Atlas remembered for this workspace, or the plain refusal. */
  private keptAddress(w: Workspace): string {
    const a = sendAddress(this.d.store, w.id);
    if (!a) throw new WsError(400, NO_ADDRESS);
    return a;
  }
  /** The branch the workspace is on, checked by git's own rules, because it comes from the untrusted folder. */
  private async relayBranch(w: Workspace): Promise<string> {
    const s = await this.gitStatus(w.id);
    if (!s.repo) throw new WsError(400, s.message);
    if (!gitBranchOk(s.branch)) throw new WsError(400, 'Atlas can send and get the latest only on a branch, and this folder is not on one with a plain name. Switch to a branch first.');
    return s.branch;
  }
  private async relayLocked(w: Workspace, fn: (token: object) => Promise<void>) {
    const p = this.gitGuard?.exclusive(w.path, fn);
    if (!p) throw new WsError(409, RELAY_BUSY);
    await p;
    return this.gitStatus(w.id);
  }

  /** Send: the branch is bundled with reduced rights, checked and taken into the private copy, and sent from there to the remembered address. */
  private async relaySend(w: Workspace) {
    const url = this.keptAddress(w);
    const b = await this.relayBranch(w);
    return this.relayLocked(w, async token => {
      const dir = await this.relayRepo(w);
      const incoming = path.join(this.relayBase(), 'incoming');
      fs.mkdirSync(incoming, { recursive: true });
      const file = path.join(incoming, `${w.id}-${crypto.randomBytes(8).toString('hex')}.bundle`);
      const fd = fs.openSync(file, 'wx', 0o600);
      try {
        // What the folder's git prints is the bundle: it goes straight into Atlas's own folder, never through a file the folder could change.
        try { await this.gitIn(w, ['bundle', 'create', '-q', '-', `refs/heads/${b}`], { token, out: { fd, max: MAX_BUNDLE }, timeout: 600_000 }); }
        finally { fs.closeSync(fd); }
        await this.relayGit(dir, ['bundle', 'verify', '-q', file], { bundle: true });
        await this.relayGit(dir, ['fetch', '--no-recurse-submodules', '--no-write-fetch-head', '--no-tags', '--', file, `+refs/heads/${b}:refs/heads/${b}`], { bundle: true, timeout: 600_000 });
        await this.relayGit(dir, ['push', '--no-recurse-submodules', '--', url, `refs/heads/${b}:refs/heads/${b}`], { timeout: 600_000 });
        // The folder is told where the remote now stands, so it shows nothing left to send.
        const sha = (await this.relayGit(dir, ['rev-parse', '--verify', '-q', `refs/heads/${b}^{commit}`]).catch(() => '')).trim();
        if (/^[0-9a-f]{40,64}$/.test(sha)) await this.gitIn(w, ['update-ref', `refs/remotes/origin/${b}`, sha], { token }).catch(() => '');
      } finally { fs.rmSync(file, { force: true }); }
    });
  }
  /** Get the latest (or only fetch): fetched into the private copy, bundled into the scratch folder, and taken into the folder with reduced rights. */
  private async relayGet(w: Workspace, merge: boolean) {
    const url = this.keptAddress(w);
    const b = await this.relayBranch(w);
    return this.relayLocked(w, async token => {
      const dir = await this.relayRepo(w);
      await this.relayGit(dir, ['fetch', '--no-recurse-submodules', '--no-write-fetch-head', '--no-tags', '--', url, `+refs/heads/${b}:refs/remotes/origin/${b}`], { timeout: 600_000 });
      let f: { file: string; fd: number };
      try { f = await this.gitGuard!.scratchFile(w.path, 'in'); } catch (e) { throw new WsError(403, gitRefusal((e as Error).message)); }
      try {
        try { await this.relayGit(dir, ['bundle', 'create', '-q', '-', `refs/remotes/origin/${b}`], { out: { fd: f.fd, max: MAX_BUNDLE }, timeout: 600_000 }); }
        finally { fs.closeSync(f.fd); }
        await this.gitIn(w, ['fetch', '--no-recurse-submodules', '--no-tags', '--', f.file, `+refs/remotes/origin/${b}:refs/remotes/origin/${b}`], { token, timeout: 600_000 });
        if (merge) await this.gitIn(w, ['merge', '--ff-only', 'FETCH_HEAD'], { token, timeout: 120_000 });
      } finally { try { fs.unlinkSync(f.file); } catch { /* already gone */ } }
    });
  }

  private remoteUrl(v: unknown): string {
    if (typeof v !== 'string' || v.length > 300) throw new WsError(400, 'Paste the address of the repository');
    const short = /^([\w.-]+)\/([\w.-]+)$/.exec(v.trim());
    const url = short ? `https://github.com/${short[1]}/${short[2]}.git` : v.trim();
    if (!/^https:\/\/[\w.-]+(:\d+)?\/[\w./~-]+$/.test(url)) throw new WsError(400, 'Use an https address, such as https://github.com/name/project');
    return url;
  }
  /** Copies a repository from GitHub into a new folder inside a folder the owner chose, and adds it as a workspace. */
  async clone(urlIn: unknown, parentIn: unknown, nameIn?: unknown): Promise<Workspace> {
    if (!this.d.allowRemote()) throw new WsError(403, 'Sending to and fetching from GitHub is turned off in Settings.');
    const url = this.remoteUrl(urlIn);
    if (typeof parentIn !== 'string' || !path.isAbsolute(parentIn) || /^[\\/]{2}/.test(parentIn) || !chooser.existsSync(parentIn) || !chooser.statSync(parentIn).isDirectory()) throw new WsError(400, 'Choose the folder to put it in');
    const name = typeof nameIn === 'string' && nameIn.trim() ? nameIn.trim() : url.split('/').pop()!.replace(/\.git$/, '');
    if (!/^[\w.-]{1,80}$/.test(name) || name.startsWith('.')) throw new WsError(400, 'That folder name cannot be used');
    const dest = path.join(chooser.realpath(parentIn), name);
    if (chooser.existsSync(dest)) throw new WsError(409, `There is already a folder called ${name} there`);
    forMoment(path.dirname(dest), () => { fs.mkdirSync(dest); });
    try { this.checkFolder(dest); await this.git(dest, ['clone', '--', url, '.'], { timeout: 600_000 }); }
    catch (e) { forMoment(path.dirname(dest), () => { fs.rmSync(dest, { recursive: true, force: true }); }); throw e; }
    return this.add(dest, true);
  }
  /** Is git here, and who is it set up as? */
  async gitInfo() {
    try {
      const version = (await this.git(os.homedir(), ['--version'])).trim().replace(/^git version /, '');
      const name = (await this.git(os.homedir(), ['config', '--global', 'user.name']).catch(() => '')).trim();
      return { installed: true, version, named: !!name, remoteAllowed: this.d.allowRemote(),
        signIn: 'Sending uses the sign-in that git already has on this PC. The first time you send to GitHub, git opens its own sign-in window.' };
    } catch { return { installed: false, remoteAllowed: this.d.allowRemote(), message: 'Git is not installed on this PC. Install "Git" (git-scm.com) to use version history and GitHub.' }; }
  }
}
