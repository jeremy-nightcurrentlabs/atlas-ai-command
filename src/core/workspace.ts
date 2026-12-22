// Workspaces: folders on this PC the owner has chosen to let Atlas work in.
//
//   - Atlas sees nothing on disk until the owner adds a folder. Each folder is "look only" or "look and change".
//   - Every path is checked to be inside the chosen folder, links that lead out of it included.
//   - Nothing is lost by accident: a changed file's earlier version, and anything deleted, is kept in Atlas's own folder.
//   - Version history uses the git program already on the PC, and GitHub through git's own sign-in. Atlas holds no GitHub password.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { gitSettingsCheck, gitRefusal } from './confine.ts';

/** Said when a fetch or send had to run with reduced rights and did not work. */
const SIGN_IN_NOTE = 'With reduced rights git cannot use your saved sign-in, which may be why this did not work.';
import type { Store } from './store.ts';
import type { Paths } from './paths.ts';
import { inServiceMode, folderRefusal, usersRoot } from './startup.ts';

/**
 * waiting: only when Atlas runs as a background service. The owner added a folder the service cannot see yet;
 * it was only checked as text, and is never used until it can be seen and has passed every normal check.
 */
export type Workspace = { id: string; name: string; path: string; write: boolean; addedAt: number; waiting?: boolean };
export const WAITING_WORDS = 'Atlas is waiting for your permission to use this folder. Answer the question in the Atlas window.';
class WsError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const MAX_TEXT = 2 * 1024 * 1024;          // the largest file opened as text
const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', 'target', '.next', '.cache']);   // not searched; still shown
// Files that usually hold passwords or keys. They can be opened by the owner, but are never handed to a brain.
const SENSITIVE = /(^|[\\/])(\.env(\..*)?|.*\.env|\.envrc|.*\.(pem|key|pfx|p12|kdbx|ppk|jks|keystore|tfvars|tfstate)|.*\.tfstate\.backup|id_(rsa|ed25519|ecdsa|dsa)|\.npmrc|\.netrc|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/i;
/** One part of a path that is git's own folder, however it is spelled (Windows and macOS ignore case, and Windows has short names such as GIT~1). */
const GIT_PART = (s: string) => /^\.git$/i.test(s) || /^git~\d+$/i.test(s);
const IMAGES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.avif': 'image/avif' };
const LANG: Record<string, string> = { '.md': 'markdown', '.markdown': 'markdown', '.html': 'html', '.htm': 'html', '.css': 'css', '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript', '.json': 'json', '.py': 'python', '.rs': 'rust', '.go': 'go', '.java': 'java', '.cs': 'csharp', '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.hpp': 'cpp', '.php': 'php', '.rb': 'ruby',
  '.sh': 'shell', '.ps1': 'powershell', '.bat': 'batch', '.sql': 'sql', '.yml': 'yaml', '.yaml': 'yaml', '.toml': 'toml', '.xml': 'xml', '.txt': 'text', '.csv': 'csv', '.ini': 'ini', '.swift': 'swift', '.kt': 'kotlin', '.lua': 'lua', '.vue': 'html', '.svelte': 'html' };

const inside = (root: string, p: string) => { const r = path.relative(root, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
const same = (a: string, b: string) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

export class Workspaces {
  private d: { store: Store; paths: Paths; allowRemote: () => boolean; git?: string };
  constructor(d: { store: Store; paths: Paths; allowRemote: () => boolean; git?: string }) { this.d = d; }

  // ---------- which folders

  list(): (Workspace & { exists: boolean; why?: string })[] {
    const stored = this.d.store.getSetting<Workspace[]>('workspaces', []);
    if (!stored.some(w => w.waiting)) return stored.map(w => ({ ...w, exists: fs.existsSync(w.path) }));
    // A folder waiting for permission is looked at again: once the service can see it, every normal check
    // runs on its real path before it is ever used. Until then, or if a check fails, it cannot be used.
    let changed = false;
    const out = stored.map(w => {
      if (!w.waiting) return { ...w, exists: fs.existsSync(w.path) };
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
    try { fs.realpathSync(p); fs.readdirSync(p); return true; } catch { return false; }
  }
  private save(list: Workspace[]) { this.d.store.setSetting('workspaces', list.map(({ id, name, path: p, write, addedAt, waiting }) => ({ id, name, path: p, write, addedAt, ...(waiting ? { waiting: true } : {}) }))); }
  get(id: string): Workspace {
    const w = this.list().find(x => x.id === id);
    if (!w) throw new WsError(404, 'That workspace does not exist');
    if (w.waiting) throw new WsError(403, w.why ?? WAITING_WORDS);
    if (!w.exists) throw new WsError(404, w.why ? `"${w.name}" cannot be used: ${w.why}` : `The folder ${w.path} is no longer there`);
    return w;
  }

  /** Is this a folder Atlas may be given? Whole drives, system folders and Atlas's own data are refused. */
  private checkFolder(input: unknown): string {
    if (typeof input !== 'string' || !input.trim() || input.length > 1024 || /[\0\r\n]/.test(input)) throw new WsError(400, 'Choose a folder');
    const typed = input.trim();
    if (/^[\\/]{2}/.test(typed) || !path.isAbsolute(typed)) throw new WsError(400, 'Choose a folder on this PC, with its full path');
    let real: string;
    try { real = fs.realpathSync(typed); if (!fs.statSync(real).isDirectory()) throw new Error('not a folder'); } catch { throw new WsError(400, 'That folder was not found'); }
    if (path.parse(real).root === real) throw new WsError(400, 'A whole drive cannot be a workspace. Choose a folder inside it.');
    const home = os.homedir();
    if (same(real, home)) throw new WsError(400, 'Your whole user folder cannot be a workspace. Choose a folder inside it, such as a projects folder.');
    if (inside(real, home)) throw new WsError(400, 'That folder holds every user folder on this PC. Choose a folder of your own.');
    const system = process.platform === 'win32'
      ? [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].filter(Boolean) as string[]
      : ['/bin', '/sbin', '/usr', '/etc', '/boot', '/dev', '/proc', '/sys', '/lib', '/lib64', '/System', '/Library'];
    for (const dir of system) if (inside(path.resolve(dir), real)) throw new WsError(400, 'That is a system folder. Choose a folder of your own.');
    const data = fs.realpathSync(this.d.paths.root);
    if (inside(data, real) || inside(real, data)) throw new WsError(400, "That folder holds Atlas's own data (or is inside it). Choose a different folder.");
    // Hidden folders at the top of the user folder (.ssh, .aws and the like) are where programs keep keys and settings.
    const top = path.relative(home, real).split(path.sep)[0];
    if (inside(home, real) && top.startsWith('.')) throw new WsError(400, 'That is a hidden settings folder, where programs keep keys and passwords. It cannot be a workspace.');
    // A background service's own home is not the owner's: the owner's (and every other person's) folder is protected too.
    if (inServiceMode()) { const no = folderRefusal(real, { dataDir: this.d.paths.root, usersRoot: usersRoot() }); if (no) throw new WsError(400, no); }
    return real;
  }

  /** For choosing a folder on screen: the folders inside a folder (names only, no files). With no path: good places to start. */
  browse(input?: string | null) {
    const home = os.homedir();
    if (!input) {
      const starts = [['Documents', path.join(home, 'Documents')], ['Desktop', path.join(home, 'Desktop')], ['Your user folder', home]].filter(([, p]) => fs.existsSync(p)).map(([name, p]) => ({ name, path: p }));
      if (process.platform === 'win32') { for (const l of 'CDEFGHIJ') if (fs.existsSync(l + ':\\')) starts.push({ name: `Drive ${l}:`, path: l + ':\\' }); }
      else starts.push({ name: 'This computer', path: '/' });
      return { path: '', parent: null, folders: starts, canChoose: false };
    }
    if (input.length > 1024 || /[\0\r\n]/.test(input) || /^[\\/]{2}/.test(input) || !path.isAbsolute(input)) throw new WsError(400, 'Choose a folder on this PC');
    let real: string; let list: fs.Dirent[];
    try { real = fs.realpathSync(input); list = fs.readdirSync(real, { withFileTypes: true }); } catch { throw new WsError(400, 'That folder cannot be opened'); }
    const folders = list.filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$')).slice(0, 1000).map(e => ({ name: e.name, path: path.join(real, e.name) }))
      .sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' }));
    let why = ''; try { this.checkFolder(real); } catch (e) { why = (e as Error).message; }
    const up = path.dirname(real);
    return { path: real, parent: up === real ? '' : up, folders, canChoose: !why, why };
  }

  /** Makes a new, empty folder inside one the owner is looking at in the folder chooser. Only where a workspace would be allowed. */
  newFolder(parent: unknown, nameIn: unknown) {
    if (typeof parent !== 'string' || !parent || parent.length > 1024 || /[\0\r\n]/.test(parent) || /^[\\/]{2}/.test(parent) || !path.isAbsolute(parent)) throw new WsError(400, 'Open the folder the new one should go in first');
    const name = typeof nameIn === 'string' ? nameIn.trim() : '';
    if (!name || name.length > 60 || /[\\/:*?"<>|\0-\x1f]/.test(name) || /^[.$]/.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) throw new WsError(400, 'A folder name is up to 60 characters, without \\ / : * ? " < > | and not starting with a dot');
    let real: string;
    try { real = fs.realpathSync(parent); } catch { throw new WsError(400, 'That folder cannot be opened'); }
    const made = path.join(real, name);
    if (fs.existsSync(made)) throw new WsError(409, 'There is already something with that name there');
    try { fs.mkdirSync(made); } catch { throw new WsError(403, 'A folder cannot be made there. Choose a place inside your own user folder.'); }
    // The new folder must be one Atlas would accept as a workspace; if not, it is taken away again.
    try { this.checkFolder(made); } catch (e) { try { fs.rmdirSync(made); } catch { /* left empty */ } throw e; }
    return this.browse(made);
  }

  add(input: unknown, write = false, name?: unknown): Workspace {
    const waiting = this.waitingFolder(input);
    const real = waiting ?? this.checkFolder(input);
    this.list();
    const list = this.d.store.getSetting<Workspace[]>('workspaces', []);   // saved as stored, never as listed
    if (list.some(w => same(w.path, real))) throw new WsError(409, 'That folder is already a workspace');
    if (list.length >= 30) throw new WsError(409, 'That is a lot of workspaces. Remove one first.');
    const w: Workspace = { id: crypto.randomBytes(6).toString('hex'), name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 60) : path.basename(real), path: real, write: write === true, addedAt: Date.now(), ...(waiting ? { waiting: true } : {}) };
    this.save([...list, w]);
    return waiting ? { ...w, exists: false, why: WAITING_WORDS } as Workspace : w;
  }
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
    try { if (!fs.statSync(fs.realpathSync(typed)).isDirectory()) return null; } catch (e) { gone = (e as NodeJS.ErrnoException).code === 'ENOENT' || (e as NodeJS.ErrnoException).code === 'ENOTDIR'; }
    // A folder that is really not there is refused as usual; only a folder this service is kept out of may wait.
    if (gone) return null;
    const no = folderRefusal(typed, { dataDir: this.d.paths.root, usersRoot: usersRoot() });
    if (no) throw new WsError(400, no);
    return path.resolve(typed);
  }
  update(id: string, b: { write?: unknown; name?: unknown }): Workspace {
    this.list();                                                  // a waiting folder that can now be seen is checked first
    const list = this.d.store.getSetting<Workspace[]>('workspaces', []); const w = list.find(x => x.id === id);   // saved as stored, never as listed
    if (!w) throw new WsError(404, 'That workspace does not exist');
    if (b.write !== undefined) { if (typeof b.write !== 'boolean') throw new WsError(400, 'Yes or no is needed'); w.write = b.write; }
    if (b.name !== undefined) { if (typeof b.name !== 'string' || !b.name.trim()) throw new WsError(400, 'A name is needed'); w.name = b.name.trim().slice(0, 60); }
    this.save(list);
    return this.list().find(x => x.id === id) ?? w;
  }
  /** Atlas forgets the folder. The folder and everything in it stay exactly as they are. */
  remove(id: string) { const list = this.d.store.getSetting<Workspace[]>('workspaces', []); if (!list.some(w => w.id === id)) throw new WsError(404, 'That workspace does not exist'); this.save(list.filter(w => w.id !== id)); }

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
    const real = fs.realpathSync(probe);
    if (!inside(fs.realpathSync(w.path), real)) throw new WsError(403, 'That path is a link that leads outside the workspace. Atlas does not follow it.');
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
    const buf = fs.readFileSync(full);
    if (buf.subarray(0, 8000).includes(0)) return { ...info, kind: 'binary', message: 'This is not a text file, so there is nothing to read in it.' };
    return { ...info, kind: 'text', text: buf.toString('utf8'), lineEnding: buf.includes('\r\n') ? 'crlf' : 'lf' };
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

  /** Finds text in the workspace's files. Plain text, not patterns; big and generated folders are left out. */
  search(id: string, query: unknown, o: { matchCase?: boolean } = {}) {
    const w = this.get(id);
    if (typeof query !== 'string' || query.length < 2 || query.length > 200) throw new WsError(400, 'Type at least two letters to search for');
    const needle = o.matchCase ? query : query.toLowerCase();
    const hits: { path: string; line: number; text: string }[] = []; const names: string[] = [];
    let files = 0; const started = Date.now(); let stopped = false;
    const walk = (dir: string, depth: number) => {
      if (stopped || depth > 12) return;
      let list: fs.Dirent[]; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of list) {
        if (hits.length >= 300 || files > 20_000 || Date.now() - started > 4000) { stopped = true; return; }
        const full = path.join(dir, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) { if (!SKIP.has(e.name.toLowerCase())) walk(full, depth + 1); continue; }
        if (!e.isFile()) continue;
        files++;
        if ((o.matchCase ? e.name : e.name.toLowerCase()).includes(needle) && names.length < 50) names.push(this.rel(w, full));
        const ext = path.extname(e.name).toLowerCase();
        if (IMAGES[ext] || SENSITIVE.test(e.name)) continue;
        let buf: Buffer; try { if (fs.statSync(full).size > 1024 * 1024) continue; buf = fs.readFileSync(full); } catch { continue; }
        if (buf.subarray(0, 4000).includes(0)) continue;
        const text = buf.toString('utf8');
        if (!(o.matchCase ? text : text.toLowerCase()).includes(needle)) continue;
        const lines = text.split(/\r?\n/);
        for (let i = 0; i < lines.length && hits.length < 300; i++) if ((o.matchCase ? lines[i] : lines[i].toLowerCase()).includes(needle)) hits.push({ path: this.rel(w, full), line: i + 1, text: lines[i].trim().slice(0, 240) });
      }
    };
    walk(w.path, 0);
    return { query, names, hits, filesLooked: files, complete: !stopped };
  }

  // ---------- changing (only where the owner allowed it; earlier versions are kept)

  private keepDir(w: Workspace) { return path.join(this.d.paths.root, 'workspace-kept', w.id); }
  /** Keeps a copy of a file before Atlas changes or deletes it. */
  private keep(w: Workspace, full: string, why: 'changed' | 'deleted'): string | undefined {
    if (!fs.existsSync(full)) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(this.keepDir(w), `${stamp}-${crypto.randomBytes(3).toString('hex')}`);
    fs.mkdirSync(dest, { recursive: true });
    const st = fs.statSync(full);
    if (st.isDirectory()) fs.cpSync(full, path.join(dest, 'item'), { recursive: true, verbatimSymlinks: true });
    else fs.copyFileSync(full, path.join(dest, 'item'));
    fs.writeFileSync(path.join(dest, 'about.json'), JSON.stringify({ path: this.rel(w, full), why, at: Date.now(), dir: st.isDirectory(), size: st.size }));
    return path.basename(dest);
  }
  /** What has been kept for this workspace, newest first. */
  kept(id: string) {
    const w = this.get(id);
    let names: string[] = []; try { names = fs.readdirSync(this.keepDir(w)); } catch { /* nothing kept yet */ }
    return names.sort().reverse().slice(0, 200).map(n => { try { return { id: n, ...JSON.parse(fs.readFileSync(path.join(this.keepDir(w), n, 'about.json'), 'utf8')) }; } catch { return null; } }).filter(Boolean);
  }
  /** Puts a kept version back where it was. What is there now is kept first, so this can be undone too. */
  restore(id: string, keptId: unknown) {
    const w = this.get(id);
    if (typeof keptId !== 'string' || !/^[\w-]+$/.test(keptId)) throw new WsError(400, 'That kept version does not exist');
    const dir = path.join(this.keepDir(w), keptId);
    let about: { path: string; dir: boolean }; try { about = JSON.parse(fs.readFileSync(path.join(dir, 'about.json'), 'utf8')); } catch { throw new WsError(404, 'That kept version does not exist'); }
    const full = this.resolve(w, about.path); this.canWrite(w, full);
    this.keep(w, full, 'changed');
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (about.dir) { fs.rmSync(full, { recursive: true, force: true }); fs.cpSync(path.join(dir, 'item'), full, { recursive: true, verbatimSymlinks: true }); }
    else fs.copyFileSync(path.join(dir, 'item'), full);
    return { path: about.path };
  }

  /** Saves a text file. If the file changed on disk since it was opened, nothing is written and the screen is told. */
  write(id: string, rel: unknown, text: unknown, o: { expectChangedAt?: unknown; create?: boolean } = {}) {
    const w = this.get(id); const full = this.resolve(w, rel); this.canWrite(w, full);
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_TEXT) throw new WsError(400, 'That is too large to save from here (over 2 MB)');
    const exists = fs.existsSync(full);
    if (exists && fs.statSync(full).isDirectory()) throw new WsError(400, 'That is a folder');
    if (o.create && exists) throw new WsError(409, 'A file with that name is already there');
    if (exists && typeof o.expectChangedAt === 'number' && Math.abs(fs.statSync(full).mtimeMs - o.expectChangedAt) > 2) throw new WsError(409, 'This file was changed by another program since you opened it. Open it again to see the newer version.');
    const kept = exists ? this.keep(w, full, 'changed') : undefined;
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const tmp = `${full}.atlas-${crypto.randomBytes(4).toString('hex')}.tmp`;
    try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, full); } catch (e) { fs.rmSync(tmp, { force: true }); throw new WsError(500, `The file could not be saved: ${(e as Error).message}`); }
    return { path: this.rel(w, full), changedAt: fs.statSync(full).mtimeMs, kept, created: !exists };
  }
  makeFolder(id: string, rel: unknown) {
    const w = this.get(id); const full = this.resolve(w, rel); this.canWrite(w, full);
    if (fs.existsSync(full)) throw new WsError(409, 'Something with that name is already there');
    fs.mkdirSync(full, { recursive: true });
    return { path: this.rel(w, full) };
  }
  rename(id: string, from: unknown, to: unknown) {
    const w = this.get(id); const a = this.resolve(w, from, { mustExist: true }), b = this.resolve(w, to);
    this.canWrite(w, a); this.canWrite(w, b);
    if (same(a, w.path)) throw new WsError(400, 'The workspace folder itself is not renamed from here');
    if (fs.existsSync(b) && !same(a, b)) throw new WsError(409, 'Something with that name is already there');
    fs.mkdirSync(path.dirname(b), { recursive: true });
    fs.renameSync(a, b);
    return { path: this.rel(w, b) };
  }
  /** Deleting keeps a copy in Atlas's own folder first, so it can be put back. */
  delete(id: string, rel: unknown) {
    const w = this.get(id); const full = this.resolve(w, rel, { mustExist: true }); this.canWrite(w, full);
    if (same(full, w.path)) throw new WsError(400, 'The workspace folder itself is not deleted from here');
    const kept = this.keep(w, full, 'deleted');
    fs.rmSync(full, { recursive: true, force: true });
    return { kept };
  }

  // ---------- version history (git) and GitHub

  /**
   * Set by the terminal part. A command with reduced rights could leave anything in its workspace, including git
   * settings and hooks that run programs. So once that has happened in a workspace ("marked"), every one of Atlas's
   * own git calls there runs with reduced rights through here, or is refused. Unmarked workspaces: git as always.
   */
  gitGuard: null | {
    marked(cwd: string): boolean;
    run(cwd: string, program: string, args: string[], o: { timeout: number; env: Record<string, string> }): Promise<{ code: number | null; stdout: string; stderr: string; refused?: string }>;
    /** Runs fn with full rights while no reduced-rights command or git call can run in that folder; null when one is running now. */
    exclusive<T>(cwd: string, fn: () => Promise<T>): Promise<T> | null;
  } = null;

  /** Runs the git program with fixed arguments. No shell is involved, and settings inside a folder cannot make git run other programs for a look. */
  private git(cwd: string, args: string[], o: { timeout?: number; ok?: number[]; full?: boolean } = {}): Promise<string> {
    const safe = ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', '-c', 'credential.interactive=auto', '-c', 'protocol.ext.allow=never', '-c', 'protocol.file.allow=user',
      // Atlas never runs a project's git hooks: a hook is a program, and a project (or a brain editing it) could plant one.
      '-c', `core.hooksPath=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`];
    const gitEnv = { GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', GIT_PAGER: 'cat', GIT_EDITOR: 'true', GIT_ASKPASS: process.env.GIT_ASKPASS ?? '' };
    if (!o.full && this.gitGuard?.marked(cwd)) {
      return this.gitGuard.run(cwd, this.d.git ?? 'git', [...safe, ...args], { timeout: o.timeout ?? 20_000, env: gitEnv }).then(r => {
        if (r.refused) throw new WsError(403, gitRefusal(r.refused));
        if (r.code !== 0 && !(o.ok ?? []).includes(r.code as number)) throw new WsError(400, (String(r.stderr || r.stdout).trim().split('\n').filter(l => !/^hint:/.test(l)).slice(-4).join(' ') || 'Git could not do that').slice(0, 600));
        return r.stdout;
      });
    }
    return new Promise((resolve, reject) => {
      execFile(this.d.git ?? 'git', [...safe, ...args], { cwd, timeout: o.timeout ?? 20_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
        env: { ...process.env, ...gitEnv } },
        (err, stdout, stderr) => {
          if (err && (err as any).code === 'ENOENT') return reject(new WsError(501, 'Git is not installed on this PC. Install "Git" (git-scm.com) to use version history and GitHub.'));
          if (err && !(o.ok ?? []).includes((err as any).code)) return reject(new WsError(400, (String(stderr || stdout || err.message).trim().split('\n').filter(l => !/^hint:/.test(l)).slice(-4).join(' ') || 'Git could not do that').slice(0, 600)));
          resolve(String(stdout));
        });
    });
  }

  /** Where the folder stands: branch, what changed, and how it compares with GitHub. */
  async gitStatus(id: string) {
    const w = this.get(id);
    let out: string;
    try { out = await this.git(w.path, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']); }
    catch (e) { if ((e as WsError).status === 501 || (e as WsError).status === 403) throw e; return { repo: false as const, message: 'This folder has no version history yet.' }; }
    const top = (await this.git(w.path, ['rev-parse', '--show-toplevel'])).trim();
    if (!same(path.resolve(top), fs.realpathSync(w.path)) && !same(path.resolve(top), w.path)) return { repo: false as const, message: 'This folder is part of a larger project with its own history. Add that whole project as the workspace to use version history.' };
    const info = { repo: true as const, branch: '', upstream: '', ahead: 0, behind: 0, remote: '', github: '', files: [] as { path: string; staged: string; unstaged: string; was?: string }[] };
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
    info.remote = (await this.git(w.path, ['remote', 'get-url', 'origin']).catch(() => '')).trim().replace(/\/\/[^/@]+@/, '//');   // never show a name or key kept in the address
    const gh = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(\.git)?$/.exec(info.remote);
    if (gh) info.github = `https://github.com/${gh[1]}/${gh[2]}`;
    return info;
  }
  async gitDiff(id: string, rel: unknown, staged = false) {
    const w = this.get(id); const full = this.resolve(w, rel);
    const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', ...(staged ? ['--cached'] : []), '--', this.rel(w, full)];
    let diff = await this.git(w.path, args);
    if (!diff && fs.existsSync(full) && !staged) diff = await this.git(w.path, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-index', '--', process.platform === 'win32' ? 'NUL' : '/dev/null', this.rel(w, full)], { ok: [1] }).catch(() => '');
    return { path: this.rel(w, full), diff: diff.slice(0, 400_000), cut: diff.length > 400_000 };
  }
  async gitLog(id: string, limit = 50) {
    const w = this.get(id);
    const out = await this.git(w.path, ['log', `-${Math.max(1, Math.min(200, limit))}`, '--pretty=format:%H%x1f%an%x1f%at%x1f%s%x1e']).catch(() => '');
    return out.split('\x1e').map(s => s.trim()).filter(Boolean).map(s => { const [hash, author, at, subject] = s.split('\x1f'); return { hash, short: hash.slice(0, 7), author, at: Number(at) * 1000, subject }; });
  }
  async gitBranches(id: string) {
    const w = this.get(id);
    return (await this.git(w.path, ['branch', '--format=%(refname:short)%09%(HEAD)'])).split('\n').filter(Boolean).map(l => { const [name, head] = l.split('\t'); return { name, current: head === '*' }; });
  }

  /** Changes to the history. Sending to and fetching from GitHub can be turned off on the Safety screen. */
  async gitDo(id: string, b: any): Promise<unknown> {
    const w = this.get(id);
    if (!w.write) throw new WsError(403, `"${w.name}" is set to look only. Allow changes for this workspace first.`);
    const files = (v: unknown) => { if (!Array.isArray(v) || !v.length || v.length > 2000) throw new WsError(400, 'Choose the files'); return v.map(f => this.rel(w, this.resolve(w, f))); };
    const branch = (v: unknown) => { if (typeof v !== 'string' || !/^(?!-)[\w./-]{1,100}$/.test(v) || v.includes('..')) throw new WsError(400, 'A branch name may use letters, numbers, dashes, dots and slashes'); return v; };
    const remote = () => { if (!this.d.allowRemote()) throw new WsError(403, 'Sending to and fetching from GitHub is turned off on the Safety screen.'); };
    switch (b?.action) {
      case 'start': await this.git(w.path, ['init', '-b', 'main']); return this.gitStatus(id);
      case 'stage': await this.git(w.path, ['add', '--', ...files(b.files)]); return this.gitStatus(id);
      case 'stage-all': await this.git(w.path, ['add', '-A']); return this.gitStatus(id);
      case 'unstage': await this.git(w.path, ['reset', '-q', '--', ...files(b.files)], { ok: [1] }); return this.gitStatus(id);
      case 'save': {      // a commit: a saved point in the history
        if (typeof b.message !== 'string' || !b.message.trim() || b.message.length > 5000) throw new WsError(400, 'Write a short note saying what changed');
        if (b.all === true) await this.git(w.path, ['add', '-A']);
        await this.git(w.path, ['commit', '-m', b.message.trim()], { timeout: 60_000 });
        return this.gitStatus(id);
      }
      case 'undo-file': {  // back to the last saved point; the present version is kept first
        for (const f of files(b.files)) { const full = this.resolve(w, f); this.keep(w, full, 'changed'); await this.git(w.path, ['checkout', 'HEAD', '--', f]); }
        return this.gitStatus(id);
      }
      case 'branch': await this.git(w.path, ['switch', '-c', branch(b.name)]); return this.gitStatus(id);
      case 'switch': await this.git(w.path, ['switch', branch(b.name)]); return this.gitStatus(id);
      case 'fetch': remote(); await this.gitRemote(w, ['fetch', '--prune', '--no-recurse-submodules', 'origin'], 120_000); return this.gitStatus(id);
      case 'pull': {       // get the latest: fetched (with the saved sign-in where that is safe), then moved forward
        remote();
        if (!this.gitGuard?.marked(w.path)) { await this.git(w.path, ['pull', '--ff-only', '--no-recurse-submodules'], { timeout: 180_000 }); return this.gitStatus(id); }
        await this.gitRemote(w, ['fetch', '--no-recurse-submodules'], 180_000);
        await this.git(w.path, ['merge', '--ff-only', '@{u}'], { timeout: 60_000 });
        return this.gitStatus(id);
      }
      case 'push': {
        remote();
        const s = await this.gitStatus(id); if (!s.repo) throw new WsError(400, s.message);
        await this.gitRemote(w, s.upstream ? ['push', '--no-recurse-submodules'] : ['push', '--no-recurse-submodules', '-u', 'origin', branch(s.branch)], 180_000);
        return this.gitStatus(id);
      }
      case 'connect': {    // point this folder at a GitHub repository
        const url = this.remoteUrl(b.url);
        const has = await this.git(w.path, ['remote']).then(r => r.split('\n').includes('origin'));
        await this.git(w.path, has ? ['remote', 'set-url', 'origin', url] : ['remote', 'add', 'origin', url]);
        return this.gitStatus(id);
      }
      default: throw new WsError(400, 'Unknown action');
    }
  }
  /**
   * Fetching and sending. In a marked workspace they keep the owner's saved sign-in (full rights) only when the
   * settings are plain (which also means every remote address is https, ssh, git or user@host:path, never a folder on
   * this PC), submodules are not followed, hooks are off as always, and no reduced-rights command or git call is
   * running there (none can start until it ends). Otherwise they run with reduced rights.
   */
  private async gitRemote(w: Workspace, args: string[], timeout: number): Promise<string> {
    const guard = this.gitGuard;
    if (!guard || !guard.marked(w.path)) return this.git(w.path, args, { timeout });
    if (args.includes('--no-recurse-submodules') && gitSettingsCheck(w.path).plain) {
      const full = guard.exclusive(w.path, () => this.git(w.path, args, { timeout, full: true }));
      if (full) return full;
    }
    return this.git(w.path, args, { timeout }).catch((e: WsError) => { throw e.status === 400 ? new WsError(400, `${e.message} ${SIGN_IN_NOTE}`.slice(0, 800)) : e; });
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
    if (!this.d.allowRemote()) throw new WsError(403, 'Sending to and fetching from GitHub is turned off on the Safety screen.');
    const url = this.remoteUrl(urlIn);
    if (typeof parentIn !== 'string' || !path.isAbsolute(parentIn) || /^[\\/]{2}/.test(parentIn) || !fs.existsSync(parentIn) || !fs.statSync(parentIn).isDirectory()) throw new WsError(400, 'Choose the folder to put it in');
    const name = typeof nameIn === 'string' && nameIn.trim() ? nameIn.trim() : url.split('/').pop()!.replace(/\.git$/, '');
    if (!/^[\w.-]{1,80}$/.test(name) || name.startsWith('.')) throw new WsError(400, 'That folder name cannot be used');
    const dest = path.join(fs.realpathSync(parentIn), name);
    if (fs.existsSync(dest)) throw new WsError(409, `There is already a folder called ${name} there`);
    fs.mkdirSync(dest);
    try { this.checkFolder(dest); await this.git(dest, ['clone', '--', url, '.'], { timeout: 600_000 }); }
    catch (e) { fs.rmSync(dest, { recursive: true, force: true }); throw e; }
    return this.add(dest, true);
  }
  /** Is git here, and who is it set up as? */
  async gitInfo() {
    try {
      const version = (await this.git(os.homedir(), ['--version'])).trim().replace(/^git version /, '');
      const name = (await this.git(os.homedir(), ['config', '--global', 'user.name']).catch(() => '')).trim();
      return { installed: true, version, named: !!name, remoteAllowed: this.d.allowRemote(),
        signIn: 'Atlas uses the sign-in that git already has on this PC. The first time you send to GitHub, git opens its own sign-in window. Atlas never sees or keeps your GitHub password.' };
    } catch { return { installed: false, remoteAllowed: this.d.allowRemote(), message: 'Git is not installed on this PC. Install "Git" (git-scm.com) to use version history and GitHub.' }; }
  }
}
