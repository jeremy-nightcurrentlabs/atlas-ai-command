// Careful commands: running a command with fewer rights than the owner's account has, so that a command
// a brain asked for can change files only in its workspace folder and in a scratch folder.
//
// How, on each kind of PC (none of it needs administrator rights, and nothing is downloaded):
//   - Windows: the command runs at LOW integrity level, started by a small launcher (tools/confine/AtlasLow.cs)
//     that Atlas compiles once with the C# compiler that ships with Windows. A low program cannot change
//     ordinary folders or the registry, and cannot send messages to ordinary windows. It CAN still read most
//     files. The workspace and scratch folders are marked so a low program may change them; Atlas's own data
//     folder is marked so a low program can neither read nor change it.
//   - Linux: bubblewrap (bwrap), when installed and allowed: the system is seen read only, the home folder is
//     empty, the Atlas data folder is hidden, and only the workspace and scratch folders can be changed.
//   - macOS: sandbox-exec with a profile that refuses changes outside the workspace, the scratch folder and the
//     usual temporary places, and refuses reading the Atlas data folder. NOT TESTED: there is no Mac here.
//
// If careful running is wanted but this PC cannot do it, the command runs as before and the Commands screen
// says why. If careful running was set up and then fails, the command is NOT run with full rights.
import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Store } from './store.ts';

export type How = 'windows-low' | 'bubblewrap' | 'mac-sandbox' | 'none';
export type CarefulMode = 'brains' | 'all' | 'off';
export type CanInfo = { can: boolean; how: How; why?: string };
export type Plan = {
  program: string; args: string[]; cwd: string; env: Record<string, string>;
  workspace: string; scratch: string; dataDir: string;
  /** Windows: the line is handed over exactly as given (the way cmd.exe needs it). */
  verbatim?: boolean;
  /** Windows: the compiled launcher. */
  launcher?: string;
};
export type Confined = { program: string; args: string[]; env: Record<string, string>; how: How; note: string };

export const CAREFUL_MODES: CarefulMode[] = ['brains', 'all', 'off'];
/** Said to a brain (and kept on the run) when a careful command ends with a problem. One sentence. */
export const CAREFUL_NOTE = 'This command ran with reduced rights, so it could change files only in its workspace folder; if it needs more, the owner can allow full rights for this workspace on the Workspace screen.';
/** Shown while a workspace folder is made ready the first time. */
export const PREPARING_NOTE = 'Getting this workspace folder ready for careful commands. This is done once, and can take a while for a big folder.';
/** Shown while a careful command waits for Atlas to finish fetching or sending version history with full rights. */
export const WAITING_NOTE = 'Getting ready: waiting for Atlas to finish fetching or sending version history in this folder.';

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const PROGRAM_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LAUNCHER_SOURCE = path.join(PROGRAM_DIR, 'tools', 'confine', 'AtlasLow.cs');
const FAILED = 125;   // the launcher's exit code when it could not start the command (see AtlasLow.cs)

/** For tests only: pretend this PC can or cannot run careful commands, or break the start of a confined command. */
export const confineTest: { can: CanInfo | null; breakStart: boolean } = { can: null, breakStart: false };

// ---------- pure pieces (tested on every kind of PC)

/** One argument quoted the way Windows programs read their command line (the same rule Node itself uses). */
export function quoteWinArg(a: string): string {
  if (a === '') return '""';
  if (!/[ \t"]/.test(a)) return a;
  if (!/["\\]/.test(a)) return `"${a}"`;
  let out = '"', slashes = 0;
  for (const ch of a) {
    if (ch === '\\') { slashes++; continue; }
    if (ch === '"') { out += '\\'.repeat(slashes * 2 + 1) + '"'; slashes = 0; continue; }
    out += '\\'.repeat(slashes) + ch; slashes = 0;
  }
  return out + '\\'.repeat(slashes * 2) + '"';
}

/** The whole command line for a Windows program: the program first, then its arguments. */
export function windowsLine(program: string, args: string[], verbatim = false): string {
  return [quoteWinArg(program), ...args.map(a => (verbatim ? a : quoteWinArg(a)))].join(' ');
}

/** Windows: where a program named without a folder is found, the way Node finds it (working folder, then PATH; .com and .exe). */
export function findWindowsProgram(program: string, cwd: string, env: Record<string, string>): string | null {
  const isFile = (p: string) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const tries = (base: string) => [...(path.extname(base) ? [base] : []), base + '.com', base + '.exe'];
  if (/[\\/]/.test(program) || path.win32.isAbsolute(program)) {
    for (const t of tries(path.win32.resolve(cwd, program))) if (isFile(t)) return t;
    return null;
  }
  const pathVar = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
  for (const dir of [cwd, ...pathVar.split(';').map(d => d.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean)]) {
    for (const t of tries(path.win32.join(dir, program))) if (isFile(t)) return t;
  }
  return null;
}

/** Linux and macOS: where a program is found (a name with a slash from the working folder, otherwise along PATH). */
export function findPosixProgram(program: string, cwd: string, env: Record<string, string>): string | null {
  const runnable = (p: string) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };
  if (program.includes('/')) { const p = path.posix.resolve(cwd, program); return runnable(p) ? p : null; }
  for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) { const p = path.posix.join(path.posix.resolve(cwd, dir), program); if (runnable(p)) return p; }
  return null;
}

/** The environment with temporary and cache folders moved into the scratch folder, so builds and installs have somewhere to write. */
export function scratchEnv(env: Record<string, string>, scratch: string, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const j = platform === 'win32' ? path.win32.join : path.posix.join;
  const set: Record<string, string> = {
    TEMP: j(scratch, 'tmp'), TMP: j(scratch, 'tmp'),
    npm_config_cache: j(scratch, 'npm'), PIP_CACHE_DIR: j(scratch, 'pip'), GOCACHE: j(scratch, 'go-build'),
    NUGET_PACKAGES: j(scratch, 'nuget'), YARN_CACHE_FOLDER: j(scratch, 'yarn'),
  };
  if (platform !== 'win32') { set.TMPDIR = j(scratch, 'tmp'); set.XDG_CACHE_HOME = j(scratch, 'cache'); }
  const names = new Set(Object.keys(set).map(k => (platform === 'win32' ? k.toUpperCase() : k)));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (!names.has(platform === 'win32' ? k.toUpperCase() : k)) out[k] = v;
  return { ...out, ...set };
}

/** The folders a careful command needs made: the scratch folder and those inside it named by scratchEnv. */
export const SCRATCH_DIRS = ['tmp', 'npm', 'pip', 'go-build', 'nuget', 'yarn', 'cache'];

/**
 * Linux: places in the home folder where programmers' tools live, shown read only inside the box so those tools
 * still work. Nothing else from home is shown: never keys, passwords or sign-ins (.ssh, .aws, .npmrc, .netrc,
 * .git-credentials, .config as a whole).
 */
export const HOME_TOOLS = ['.nvm', '.volta', '.pyenv', '.rustup', '.cargo/bin', '.local/bin', '.local/share/pnpm', 'go/bin', '.deno/bin', '.bun/bin', '.gitconfig', '.config/git/config'];

/** Linux: folders where programs of this account listen for local connections (the session bus, key agents, containers). Hidden in the box. */
export const SOCKET_DIRS = (uid: number) => [`/run/user/${uid}`, '/run/podman', '/run/containerd', '/run/dbus', '/run/incus', '/run/libvirt', '/var/run/libvirt', '/var/snap/lxd/common/lxd'];
/** Linux: single listening files. Covered with an empty file in the box. */
export const SOCKET_FILES = ['/var/run/docker.sock', '/run/docker.sock', '/run/lxd.socket'];
/** Names taken out of a careful command's environment: they point at programs that would act for the owner. */
export const HIDDEN_ENV: Record<'linux' | 'other', string[]> = {
  linux: ['DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'SSH_AUTH_SOCK', 'SSH_AGENT_PID', 'GPG_AGENT_INFO', 'DOCKER_HOST', 'WAYLAND_DISPLAY', 'DISPLAY', 'XAUTHORITY'],
  other: ['SSH_AUTH_SOCK', 'DOCKER_HOST'],
};
export function withoutHidden(env: Record<string, string>, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const hide = new Set(HIDDEN_ENV[platform === 'linux' ? 'linux' : 'other'].map(k => k.toUpperCase()));
  return Object.fromEntries(Object.entries(env).filter(([k]) => !hide.has(k.toUpperCase())));
}
/** The real path of the home folder, or '' when it does not exist (a service account's home is often /nonexistent). */
export function realHome(home = os.homedir()): string { try { return fs.realpathSync(home); } catch { return ''; } }

/** Linux: the bubblewrap arguments. Later mounts are laid over earlier ones, so the order matters. `home` is its real path, or '' when there is none. */
export function bwrapArgs(p: { program: string; args: string[]; cwd: string; workspace: string; scratch: string; dataDir: string; home: string; uid?: number; exists?: (p: string) => boolean }): string[] {
  const exists = p.exists ?? ((x: string) => fs.existsSync(x));
  const uid = p.uid ?? (typeof process.getuid === 'function' ? process.getuid() : 0);
  const a = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp'];
  for (const d of SOCKET_DIRS(uid)) if (exists(d)) a.push('--tmpfs', d);                 // no local connections to the owner's programs
  for (const f of SOCKET_FILES) if (exists(f)) a.push('--ro-bind', '/dev/null', f);
  if (p.home && p.home !== '/' && exists(p.home)) {
    a.push('--tmpfs', p.home);                                             // an empty home folder
    for (const t of HOME_TOOLS) { const full = path.posix.join(p.home, t); if (exists(full)) a.push('--ro-bind', full, full); }   // with its tool places, read only
  }
  a.push('--tmpfs', p.dataDir);                                            // Atlas's own data: not even seen
  a.push('--bind', p.scratch, p.scratch, '--bind', p.workspace, p.workspace);
  a.push('--setenv', 'HOME', p.home && exists(p.home) ? p.home : '/tmp');
  a.push('--unshare-pid', '--die-with-parent', '--new-session', '--chdir', p.cwd, '--', p.program, ...p.args);
  return a;
}

const sbString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** macOS: the sandbox profile. Later rules win over earlier ones. UNTESTED: there is no Mac here. */
export function macProfile(p: { workspace: string; scratch: string; dataDir: string; temp?: string[] }): string {
  const temp = p.temp ?? ['/private/tmp', '/private/var/folders'];
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(allow file-write* (subpath ${sbString(p.workspace)}) (subpath ${sbString(p.scratch)})${temp.map(t => ` (subpath ${sbString(t)})`).join('')} (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (regex #"^/dev/tty") (regex #"^/dev/fd/"))`,
    `(deny file-read* file-write* (subpath ${sbString(p.dataDir)}))`,
    `(allow file-read* file-write* (subpath ${sbString(p.scratch)}))`,
    '',
  ].join('\n');
}

/** Folders that are never opened up for careful commands. Answers why in plain words, or null when the folder is fine. */
export function refuseFolder(folder: string, o: { home?: string; dataDir: string; programDir?: string; platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv } ): string | null {
  const platform = o.platform ?? process.platform;
  const P = platform === 'win32' ? path.win32 : path.posix;
  const fold = (p: string) => { const r = P.resolve(p).replace(/[\\/]+$/, ''); return platform === 'linux' ? r : r.toLowerCase(); };
  const f = fold(folder) || (platform === 'win32' ? '' : '/');
  const sep = platform === 'win32' ? '\\' : '/';
  const inside = (a: string, b: string) => a === b || a.startsWith(b + sep);       // a is b or inside b
  const env = o.env ?? process.env;
  const home = o.home ?? os.homedir();
  const full = P.resolve(folder);
  if (full === P.parse(full).root || f === '' || f === '/') return 'This workspace is a whole drive, so commands here cannot be limited to it.';
  if (home && fold(home) === f) return 'This workspace is your whole user folder, so commands here cannot be limited to it.';
  // Never this folder, nor any folder that holds it.
  const keep: [string | undefined, string][] = [
    [home, 'This workspace holds your whole user folder, so commands here cannot be limited to it.'],
    [o.dataDir, 'This workspace holds Atlas\'s own data, so commands here cannot be limited to it.'],
    [o.programDir ?? PROGRAM_DIR, 'This workspace holds Atlas itself, so commands here cannot be limited to it.'],
  ];
  if (platform === 'win32' && home) keep.push([P.join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup'), 'This workspace holds the folder of programs that start with Windows, so commands here cannot be limited to it.']);
  for (const [k, why] of keep) if (k && inside(fold(k), f)) return why;
  // Never this folder, nor anything inside it.
  const sys = platform === 'win32'
    ? [env.SystemRoot ?? env.windir ?? 'C:\\Windows', env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ProgramData]
    : platform === 'darwin' ? ['/System', '/Library', '/Applications', '/usr', '/bin', '/sbin', '/etc', '/private/etc', '/private/var/db']
    : ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/etc', '/boot', '/root', '/proc', '/sys', '/dev', '/run'];
  for (const s of sys) if (s && inside(f, fold(s))) return 'This workspace is inside a system folder, so commands here cannot be limited to it.';
  for (const [k, why] of keep.slice(1, 3)) if (k && inside(f, fold(k))) return why.replace('holds', 'is inside');
  return null;
}

/** The program, arguments and environment that run `plan` confined. Throws when it cannot be done. */
export function confine(plan: Plan, how: How = canConfine().how): Confined {
  const env = withoutHidden(scratchEnv(plan.env, plan.scratch));
  if (how === 'windows-low') {
    if (!plan.launcher) throw new Error('the launcher is missing');
    const app = findWindowsProgram(plan.program, plan.cwd, plan.env);
    if (!app) throw Object.assign(new Error(`The program "${plan.program.slice(0, 80)}" was not found on this PC.`), { code: 'ENOENT' });
    const launcher = confineTest.breakStart ? plan.launcher + '.missing.exe' : plan.launcher;
    return { program: launcher, args: [], env: { ...env, ATLAS_LOW_APP: app, ATLAS_LOW_LINE: windowsLine(app, plan.args, plan.verbatim) }, how,
      note: 'Runs at low integrity level: it can change only the workspace and scratch folders, and cannot read Atlas\'s own data.' };
  }
  if (how !== 'bubblewrap' && how !== 'mac-sandbox') throw new Error('Careful commands are not possible on this PC.');
  // Looked up first, so a missing program is said plainly rather than as a failure inside the box.
  const found = findPosixProgram(plan.program, plan.cwd, plan.env);
  if (!found) throw Object.assign(new Error(`The program "${plan.program.slice(0, 80)}" was not found on this PC.`), { code: 'ENOENT' });
  plan = { ...plan, program: found };
  if (how === 'bubblewrap') {
    return { program: confineTest.breakStart ? '/nonexistent/bwrap' : 'bwrap', args: bwrapArgs({ ...plan, home: realHome() }), env, how,
      note: 'Runs in a bubblewrap box: the system is read only, the home folder is empty, and Atlas\'s own data is hidden.' };
  }
  return { program: confineTest.breakStart ? '/nonexistent/sandbox-exec' : '/usr/bin/sandbox-exec', args: ['-p', macProfile(plan), plan.program, ...plan.args], env, how,
    note: 'Runs in a macOS sandbox: changes only in the workspace, scratch and temporary folders, and Atlas\'s own data cannot be read.' };
}

// ---------- a project's own git settings
//
// A careful command can change its workspace, and so the file .git/config in it. That file can name programs git
// runs (a filter, an ssh command, a sign-in helper, an alias, an include...). Atlas's own git calls run with full
// rights, so before each one the settings are read here, by Atlas itself, and only a short list of harmless
// settings is accepted. Anything else means the call is run with reduced rights, or not at all.

const GIT_ALLOWED: Record<string, { sub: boolean; keys: string[]; urls?: string[] }> = {
  core: { sub: false, keys: ['repositoryformatversion', 'filemode', 'bare', 'logallrefupdates', 'symlinks', 'ignorecase', 'precomposeunicode', 'autocrlf', 'eol', 'safecrlf', 'longpaths'] },
  remote: { sub: true, keys: ['url', 'fetch', 'pushurl'], urls: ['url', 'pushurl'] },
  branch: { sub: true, keys: ['remote', 'merge', 'rebase', 'vscode-merge-base', 'github-pr-owner-number', 'description'], urls: ['remote'] },
  user: { sub: false, keys: ['name', 'email'] },
  init: { sub: false, keys: ['defaultbranch'] },
  pull: { sub: false, keys: ['rebase', 'ff'] },
  push: { sub: false, keys: ['default', 'autosetupremote'] },
  fetch: { sub: false, keys: ['prune'] },
  submodule: { sub: true, keys: ['url', 'active'], urls: ['url'] },
};
const GIT_CONFIG_MAX = 200 * 1024;

/** A remote address Atlas may fetch from or send to with full rights: https, ssh, git or user@host:path; never a path on this PC, file://, another transport, or a leading dash. */
export function plainGitUrl(u: string): boolean {
  if (!u || u.startsWith('-') || u.includes('::') || /[\0\r\n]/.test(u)) return false;
  if (/^(https|ssh|git):\/\/[^\s]+$/i.test(u)) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return false;                       // any other scheme (http, file, ext...)
  // user@host:path. Never a path on this PC: a repository there brings its own hooks.
  return /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]*$/.test(u);
}

/** Checks the text of one git settings file. Answers null when every setting is on the short list, otherwise the first other one, by name. */
export function gitConfigFirstProblem(text: string): string | null {
  let section: string | null = null, sub: string | null = null, bad: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const head = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]\s*(?:[#;].*)?$/.exec(line);
    if (head) {
      if (bad) return bad;
      const name = head[1].toLowerCase();
      section = name; sub = head[2] ?? null;
      const rule = GIT_ALLOWED[section];
      // Not on the list (or the old dotted way of naming a part): named with its first setting, as git would name it.
      if (name.includes('.') || !rule || rule.sub !== (sub !== null)) bad = sub !== null ? `${head[1]}.${sub}` : head[1];
      continue;
    }
    if (line.startsWith('[')) return line.slice(0, 60);
    if (!section) return line.slice(0, 60);
    const kv = /^([A-Za-z][A-Za-z0-9-]*)\s*(?:=\s*(.*))?$/.exec(line);
    const name = `${section}${sub !== null ? `.${sub}` : ''}`;
    if (bad) return kv ? `${bad}.${kv[1]}` : bad;
    if (!kv) return `${name} (a line Atlas cannot read)`;
    const key = kv[1].toLowerCase(), value = (kv[2] ?? '').replace(/\s+[#;].*$/, '').trim();
    const rule = GIT_ALLOWED[section];
    if (!rule.keys.includes(key)) return `${name}.${kv[1]}`;
    if (value.endsWith('\\')) return `${name}.${kv[1]} (a line Atlas cannot read)`;
    if (rule.urls?.includes(key)) {
      // Quotes and escapes other than a doubled backslash are not accepted in an address.
      if (value.includes('"') || /\\(?!\\)/.test(value.replace(/\\\\/g, ''))) return `${name}.${kv[1]}`;
      const url = value.replace(/\\\\/g, '\\');
      // A branch may name its remote by name ("origin") or by address.
      if (!(section === 'branch' && /^[A-Za-z0-9._-]+$/.test(url)) && !plainGitUrl(url)) return `${name}.${kv[1]}`;
    }
  }
  return bad;
}

/**
 * Whether the git settings that apply in this folder are plain (only the short list). Looks for the repository
 * the way git does, from the folder upward. Answers { plain: true }, or { plain: false, first } naming what was found.
 */
export function gitSettingsCheck(folder: string): { plain: true } | { plain: false; first: string } {
  let dir = path.resolve(folder);
  for (;;) {
    const dotgit = path.join(dir, '.git');
    let st: fs.Stats | null = null;
    try { st = fs.lstatSync(dotgit); } catch { /* not here */ }
    // git also takes a folder that itself looks like its own folder (HEAD, objects, refs) as the repository.
    if (!st && looksLikeGitFolder(dir)) return { plain: false, first: `the folder ${dir} itself is laid out as a version history folder` };
    if (st) {
      if (!st.isDirectory()) return { plain: false, first: '.git is a file or link, not a folder' };
      for (const extra of ['commondir', 'config.worktree']) if (fs.existsSync(path.join(dotgit, extra))) return { plain: false, first: `.git/${extra}` };
      const cfg = path.join(dotgit, 'config');
      if (!fs.existsSync(cfg)) return { plain: true };
      let text: string;
      try { if (fs.statSync(cfg).size > GIT_CONFIG_MAX) return { plain: false, first: 'a .git/config file that is too big' }; text = fs.readFileSync(cfg, 'utf8'); }
      catch { return { plain: false, first: 'a .git/config file Atlas cannot read' }; }
      const first = gitConfigFirstProblem(text);
      if (first) return { plain: false, first };
      // A project inside the project (a "submodule") makes git run inside it too, with its own settings.
      const links = gitlinksIn(path.join(dotgit, 'index'));
      if (links === null) return { plain: false, first: 'a .git/index file Atlas cannot read' };
      if (links > 0) return { plain: false, first: 'a project inside this project (a submodule)' };
      return { plain: true };
    }
    const up = path.dirname(dir);
    if (up === dir) return { plain: true };
    dir = up;
  }
}

/** git's own test for a folder that is a repository folder: HEAD, objects and refs. */
export function looksLikeGitFolder(dir: string): boolean {
  try { return fs.statSync(path.join(dir, 'HEAD')).isFile() && fs.statSync(path.join(dir, 'objects')).isDirectory() && fs.statSync(path.join(dir, 'refs')).isDirectory(); } catch { return false; }
}

/** How many entries of git's index are projects inside the project (type 160000). 0 when there is no index; null when it cannot be told. */
export function gitlinksIn(indexFile: string): number | null {
  let b: Buffer;
  try { if (!fs.existsSync(indexFile)) return 0; if (fs.statSync(indexFile).size > 256 * 1024 * 1024) return null; b = fs.readFileSync(indexFile); } catch { return null; }
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'DIRC') return null;
  const version = b.readUInt32BE(4), count = b.readUInt32BE(8);
  if (version !== 2 && version !== 3) return null;               // version 4 packs names differently: not read here
  let at = 12, links = 0;
  for (let i = 0; i < count; i++) {
    if (at + 62 > b.length) return null;
    const mode = b.readUInt32BE(at + 24);
    if ((mode & 0o170000) === 0o160000) links++;
    const flags = b.readUInt16BE(at + 60);
    const head = version === 3 && (flags & 0x4000) ? 64 : 62;
    let nameLen = flags & 0x0fff;
    if (nameLen === 0x0fff) { const end = b.indexOf(0, at + head); if (end < 0) return null; nameLen = end - at - head; }
    at += Math.floor((head + nameLen + 8) / 8) * 8;
  }
  return links;
}

/** The plain refusal when one of Atlas's own git calls must run with reduced rights and cannot. */
export function gitRefusal(why: string): string {
  return `Commands with reduced rights have been used in this folder, so Atlas no longer trusts its version history and uses it only with reduced rights. That is not possible right now: ${why.replace(/\.?$/, '.')} Atlas did not run git here.`;
}

// ---------- can this PC do it?

let cached: CanInfo | null = null;
const onPath = (name: string) => (process.env.PATH ?? '').split(path.delimiter).map(d => path.join(d, name)).find(p => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } });
export function cscPath(): string | null {
  const win = process.env.WINDIR ?? process.env.SystemRoot ?? 'C:\\Windows';
  for (const fw of ['Framework64', 'Framework']) { const p = path.join(win, 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe'); if (fs.existsSync(p)) return p; }
  return null;
}

/** Whether careful commands can be run on this PC, and how. Checked once (on Linux and macOS with a tiny trial run). */
export function canConfine(): CanInfo {
  if (confineTest.can) return confineTest.can;
  if (cached) return cached;
  cached = check();
  return cached;
}
/** After a failure that shows careful commands cannot work here after all. */
export function cannotConfine(why: string) { const how = canConfine().how; cached = { can: false, how, why }; }

function check(): CanInfo {
  if (WIN) {
    if (!fs.existsSync(LAUNCHER_SOURCE)) return { can: false, how: 'windows-low', why: 'A part of Atlas that careful commands need is missing. Installing Atlas again should bring it back.' };
    if (!cscPath()) return { can: false, how: 'windows-low', why: 'This copy of Windows does not have the program Atlas uses to set up careful commands (the .NET Framework 4 compiler).' };
    return { can: true, how: 'windows-low' };
  }
  const trialDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-careful-check-'));
  try {
    if (MAC) {
      if (!fs.existsSync('/usr/bin/sandbox-exec')) return { can: false, how: 'mac-sandbox', why: 'This Mac does not have the sandbox program Atlas uses for careful commands.' };
      const profile = macProfile({ workspace: trialDir, scratch: trialDir, dataDir: path.join(trialDir, 'data') });
      try { execFileSync('/usr/bin/sandbox-exec', ['-p', profile, '/usr/bin/true'], { timeout: 10_000, stdio: 'ignore' }); return { can: true, how: 'mac-sandbox' }; }
      catch { return { can: false, how: 'mac-sandbox', why: 'The macOS sandbox did not work on this Mac, so careful commands are not possible here.' }; }
    }
    if (process.platform !== 'linux') return { can: false, how: 'none', why: 'Careful commands are not possible on this kind of computer.' };
    if (!onPath('bwrap')) return { can: false, how: 'bubblewrap', why: 'Install the program bubblewrap to turn this on.' };
    const data = path.join(trialDir, 'data'); fs.mkdirSync(data);
    const args = bwrapArgs({ program: '/bin/sh', args: ['-c', 'true'], cwd: trialDir, workspace: trialDir, scratch: trialDir, dataDir: data, home: realHome() });
    try { execFileSync('bwrap', args, { timeout: 10_000, stdio: 'ignore' }); return { can: true, how: 'bubblewrap' }; }
    catch { return { can: false, how: 'bubblewrap', why: 'The program bubblewrap is installed but this system does not allow it to work, so careful commands are not possible here.' }; }
  } finally { fs.rmSync(trialDir, { recursive: true, force: true }); }
}

// ---------- getting folders ready (Windows marks; elsewhere only the scratch folder is made)

const sha = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const run = (program: string, args: string[], timeout: number) => new Promise<string>((resolve, reject) => {
  execFile(program, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) reject(new Error(String(stderr || stdout || err.message).trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 400) || err.message)); else resolve(String(stdout));
  });
});
const sameFolder = (a: string, b: string) => (WIN || MAC ? a.toLowerCase() === b.toLowerCase() : a === b);

type Prepared = Record<string, string>;     // workspace id -> the folder that was opened for careful commands

/** Keeps the launcher, the scratch folders and the folder marks of one data folder. */
export class Careful {
  private d: { store: Store; dataDir: string };
  private launcherP: Promise<string> | null = null;
  private dataP: Promise<void> | null = null;
  private scratchDone = new Set<string>();
  private chains = new Map<string, Promise<unknown>>();    // one change at a time per workspace
  constructor(d: { store: Store; dataDir: string }) { this.d = d; }

  get root() { return path.join(this.d.dataDir, 'confine'); }
  scratchOf(workspaceId: string) { return path.join(this.root, 'scratch', workspaceId.replace(/[^0-9A-Za-z_-]/g, '_')); }
  prepared(): Prepared { const v = this.d.store.getSetting<unknown>('commands.prepared', {}); return v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Prepared) } : {}; }
  private setPrepared(p: Prepared) { this.d.store.setSetting('commands.prepared', p, 'atlas'); }

  /** Why careful commands cannot be limited to this folder, or null. */
  folderWhy(folder: string): string | null { return refuseFolder(folder, { dataDir: this.d.dataDir }); }

  private chain<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.chains.get(id) ?? Promise.resolve()).catch(() => undefined).then(fn);
    this.chains.set(id, next);
    void next.finally(() => { if (this.chains.get(id) === next) this.chains.delete(id); }).catch(() => undefined);
    return next;
  }

  /** Windows: the compiled launcher, built once and checked before every use. */
  launcher(): Promise<string> {
    const p = this.launcherP ??= this.build();
    return p.then(
      exe => {
        if (this.exeFine(exe)) return exe;
        // Changed since it was built: built again, never used as it is.
        if (this.launcherP === p) this.launcherP = this.build();
        return this.launcherP!;
      },
      e => { if (this.launcherP === p) this.launcherP = null; throw e; });
  }
  private wanted(): { source?: string; exe?: string } { const v = this.d.store.getSetting<unknown>('commands.launcher', {}); return v && typeof v === 'object' ? v as { source?: string; exe?: string } : {}; }
  private exeFine(exe: string, source?: string): boolean {
    const w = this.wanted();
    if (source !== undefined && w.source !== source) return false;
    try { return !!w.exe && sha(fs.readFileSync(exe)) === w.exe; } catch { return false; }
  }
  private build(): Promise<string> {
    const exe = path.join(this.root, 'atlas-low.exe');
    return (async () => {
      const source = fs.readFileSync(LAUNCHER_SOURCE);
      const sum = sha(source);
      if (this.exeFine(exe, sum)) return exe;
      const csc = cscPath();
      if (!csc) throw new Error('the .NET Framework 4 compiler is missing');
      fs.mkdirSync(this.root, { recursive: true });
      const fresh = path.join(this.root, `atlas-low-${crypto.randomBytes(4).toString('hex')}.exe`);
      try {
        await run(csc, ['-nologo', '-target:exe', '-optimize+', `-out:${fresh}`, LAUNCHER_SOURCE], 120_000);
        fs.rmSync(exe, { force: true });
        fs.renameSync(fresh, exe);
      } finally { fs.rmSync(fresh, { force: true }); }
      this.d.store.setSetting('commands.launcher', { source: sum, exe: sha(fs.readFileSync(exe)) }, 'atlas');
      return exe;
    })();
  }

  /**
   * Everything a careful command in this workspace needs, made ready. `slow` is called first if the workspace
   * folder itself has to be marked (the first time only: that is the part that can take a while).
   */
  prepare(w: { id: string; path: string }, slow: () => void): Promise<{ scratch: string; folder: string; launcher?: string }> {
    return this.chain(w.id, async () => {
      // The folder must still be the one that was checked when it was added; that checked path is used from here on.
      let folder: string;
      try { folder = fs.realpathSync(w.path); } catch { throw new Error(`the folder ${w.path} is no longer there`); }
      if (!sameFolder(folder, w.path)) throw new Error('the workspace folder was moved or replaced by a link since it was added');
      folder = w.path;
      this.mark(w.id, folder);
      const scratch = this.scratchOf(w.id);
      fs.mkdirSync(scratch, { recursive: true, mode: 0o700 });
      for (const s of SCRATCH_DIRS) fs.mkdirSync(path.join(scratch, s), { recursive: true });
      if (!WIN) return { scratch, folder };
      const exe = await this.launcher();
      if (!this.dataP) { this.dataP = run(exe, ['--protect', this.d.dataDir], 30 * 60_000).then(() => undefined); this.dataP.catch(() => { this.dataP = null; }); }
      await this.dataP;
      if (!this.scratchDone.has(w.id)) { await run(exe, ['--open', scratch], 10 * 60_000); this.scratchDone.add(w.id); }
      const before = this.prepared()[w.id];
      if (!before || !sameFolder(before, folder)) {
        if (before) await this.closeFolder(before);
        slow();
        await run(exe, ['--open', folder], 60 * 60_000);
        this.setPrepared({ ...this.prepared(), [w.id]: folder });
      }
      return { scratch, folder, launcher: exe };
    });
  }

  /**
   * Workspaces where a command has run with reduced rights. Such a command could have left anything in the folder,
   * so Atlas's own git calls there run with reduced rights from then on. Kept until the workspace is removed.
   */
  marked(): string[] { const v = this.d.store.getSetting<unknown>('commands.marked', []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; }
  mark(workspaceId: string, folder?: string) {
    const m = this.marked(); if (!m.includes(workspaceId)) this.d.store.setSetting('commands.marked', [...m, workspaceId], 'atlas');
    // The folder is remembered too, and never forgotten: removing a workspace and adding the same folder again does not make it trusted.
    if (folder) { const f = this.markedFolders(); if (!f.includes(folder)) this.d.store.setSetting('commands.markedFolders', [...f, folder].slice(-1000), 'atlas'); }
  }
  markedFolders(): string[] { const v = this.d.store.getSetting<unknown>('commands.markedFolders', []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; }
  /** Only for workspaces that were removed. */
  forgetMarks(keep: Set<string>) { const m = this.marked(); const next = m.filter(id => keep.has(id)); if (next.length !== m.length) this.d.store.setSetting('commands.marked', next, 'atlas'); }

  private async closeFolder(folder: string) {
    if (!WIN || !fs.existsSync(folder)) return;
    await run(await this.launcher(), ['--close', folder], 60 * 60_000);
  }

  /** Puts a workspace folder back the way it was. Nothing happens if it was never made ready. */
  undo(workspaceId: string): Promise<void> {
    return this.chain(workspaceId, async () => {
      const folder = this.prepared()[workspaceId];
      if (!folder) return;
      await this.closeFolder(folder);
      const p = this.prepared(); delete p[workspaceId]; this.setPrepared(p);
    });
  }
  /** Waits for any marks still being changed. */
  async settle() { await Promise.all([...this.chains.values()].map(p => p.catch(() => undefined))); }
}

export { FAILED as LAUNCHER_FAILED };
