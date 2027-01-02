// Careful commands: running a command with fewer rights than the owner's account has, so that a command
// a brain asked for cannot change most of the owner's files: only its own workspace and scratch folders.
//
// How, on each kind of PC (none of it needs administrator rights, and nothing is downloaded):
//   - Windows: the command runs at LOW integrity level, started by a small launcher (tools/confine/AtlasLow.cs)
//     that Atlas compiles once with the C# compiler that ships with Windows. A low program cannot change
//     ordinary folders or the registry, and cannot send messages to ordinary windows. It CAN still read most
//     files. The workspace and scratch folders are marked so a low program may change them; Atlas's own data
//     folder is marked so a low program can neither read nor change it. That mark is the same for every workspace,
//     so each workspace also has a made-up account number for "outsiders", which its folder refuses: a command
//     carries the numbers of all workspaces but its own.
//   - Linux: bubblewrap (bwrap), when installed and allowed: the system is seen read only, the home folder is
//     empty, the Atlas data folder is hidden, and only the workspace and scratch folders can be changed.
//     In a Flatpak bubblewrap cannot work, so Flatpak itself is asked for a second, empty box (flatpak-spawn --sandbox):
//     it holds only the programs of the Flatpak, the workspace, the scratch folder and the tool places of the home folder.
//   - macOS: sandbox-exec with a profile that refuses changes outside the workspace, the scratch folder and the
//     usual temporary places, and refuses reading the Atlas data folder. NOT TESTED: there is no Mac here.
//
// If careful running is wanted but this PC cannot do it, the command runs as before and the Commands screen
// says why. If careful running was set up and then fails, the command is NOT run with full rights.
import { execFile, execFileSync } from './programs.ts';
import crypto from 'node:crypto';
import { names as fs } from './rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inFlatpak } from './startup.ts';
import type { Store } from './store.ts';

export type How = 'windows-low' | 'bubblewrap' | 'flatpak' | 'mac-sandbox' | 'none';
export type CarefulMode = 'brains' | 'all' | 'off';
export type CanInfo = { can: boolean; how: How; why?: string };
export type Plan = {
  program: string; args: string[]; cwd: string; env: Record<string, string>;
  show?: string;                 // Linux: one more folder outside the workspace that the command may read
  workspace: string; scratch: string; dataDir: string;
  /** Windows: the line is handed over exactly as given (the way cmd.exe needs it). */
  verbatim?: boolean;
  /** Windows: the compiled launcher. */
  launcher?: string;
  /** Windows: the numbers of the workspaces this command is an outsider to. */
  outside?: string;
  /** Linux and macOS: the workspace can only be looked at, because the command works in a copy of it in the scratch folder. */
  lookOnly?: boolean;
  /** Linux: the home folder the command is told of. */
  home?: string;
  /** Linux and macOS: the command gets no network at all (for a model on another PC). Windows cannot do this at low integrity. */
  noNetwork?: boolean;
};
export type Confined = { program: string; args: string[]; env: Record<string, string>; how: How; note: string };

export const CAREFUL_MODES: CarefulMode[] = ['brains', 'all', 'off'];
/** Said to a brain (and kept on the run) when a careful command ends with a problem. One sentence. */
export const CAREFUL_NOTE = 'This command ran with reduced rights, so it could not change most files outside its workspace folder; if it needs more, the owner can allow full rights for this workspace on the Workspace screen.';
/** Shown while a workspace folder is made ready the first time. */
export const PREPARING_NOTE = 'Getting this workspace folder ready for careful commands. This is done once, and can take a while for a big folder.';
/** Shown while a careful command waits for one of Atlas's own version history actions in that folder to end. */
export const WAITING_NOTE = 'Getting ready: waiting for Atlas to finish a version history action in this folder.';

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
export function bwrapArgs(p: { program: string; args: string[]; cwd: string; workspace: string; scratch: string; dataDir: string; home: string; uid?: number; exists?: (p: string) => boolean; real?: (p: string) => string; noNetwork?: boolean; show?: string; lookOnly?: boolean; tellHome?: string }): string[] {
  const exists = p.exists ?? ((x: string) => fs.existsSync(x));
  const uid = p.uid ?? (typeof process.getuid === 'function' ? process.getuid() : 0);
  const a = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp'];
  // No local connections to the owner's programs. Each place once and by its real name: /var/run is a link to /run on most
  // systems, and bubblewrap refuses to put anything behind a link. With Docker there, nothing could be run at all.
  const real = p.real ?? (p.exists ? (x: string) => x : (x: string) => { try { return fs.realpathSync(x); } catch { return x; } });
  const there = (l: string[]) => new Set(l.filter(exists).map(real));
  for (const d of there(SOCKET_DIRS(uid))) a.push('--tmpfs', d);
  for (const f of there(SOCKET_FILES)) a.push('--ro-bind', '/dev/null', f);
  if (p.home && p.home !== '/' && exists(p.home)) {
    a.push('--tmpfs', p.home);                                             // an empty home folder
    for (const t of HOME_TOOLS) { const full = path.posix.join(p.home, t); if (exists(full)) a.push('--ro-bind', full, full); }   // with its tool places, read only
  }
  a.push('--tmpfs', p.dataDir);                                            // Atlas's own data: not even seen
  if (p.show && exists(p.show)) a.push('--ro-bind', p.show, p.show);
  a.push('--bind', p.scratch, p.scratch, p.lookOnly ? '--ro-bind' : '--bind', p.workspace, p.workspace);
  a.push('--setenv', 'HOME', p.tellHome ? p.tellHome : p.home && exists(p.home) ? p.home : '/tmp');
  if (p.noNetwork) a.push('--unshare-net');                                // a network of its own with nothing on it but itself
  a.push('--unshare-pid', '--die-with-parent', '--new-session', '--chdir', p.cwd, '--', p.program, ...p.args);
  return a;
}

/** In a Flatpak: what flatpak-spawn is asked for. It starts from nothing, so only what is named here can be seen. */
export function flatpakArgs(p: { program: string; args: string[]; cwd: string; workspace: string; scratch: string; home: string; exists?: (p: string) => boolean; noNetwork?: boolean; show?: string; lookOnly?: boolean }): string[] {
  const exists = p.exists ?? ((x: string) => fs.existsSync(x)), a = ['--sandbox', '--watch-bus', '--clear-env', `--directory=${p.cwd}`];
  if (p.noNetwork) a.push('--no-network');
  if (p.home && p.home !== '/') for (const t of HOME_TOOLS) { const full = path.posix.join(p.home, t); if (exists(full)) a.push(`--sandbox-expose-path-ro=${full}`); }
  if (p.show && exists(p.show)) a.push(`--sandbox-expose-path-ro=${p.show}`);
  a.push(`--sandbox-expose-path=${p.scratch}`, `--sandbox-expose-path${p.lookOnly ? '-ro' : ''}=${p.workspace}`);
  return [...a, p.program, ...p.args];
}
/**
 * The new box gets the environment through an open file, never on a command line, which every account can read. bash hands
 * over what it was given itself. The line to Flatpak ($1) is only for flatpak-spawn: the command gets none.
 */
const FLATPAK_LINE = 'bus=$1; shift; exec 9< <(exec env -0); DBUS_SESSION_BUS_ADDRESS=$bus exec flatpak-spawn --env-fd=9 "$@"';
export const flatpakCall = (args: string[]) => ['-c', FLATPAK_LINE, 'atlas', process.env.DBUS_SESSION_BUS_ADDRESS ?? '', ...args];

const sbString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
/** macOS: the sandbox profile. Later rules win over earlier ones. UNTESTED: there is no Mac here. */
export function macProfile(p: { workspace: string; scratch: string; dataDir: string; temp?: string[]; noNetwork?: boolean; lookOnly?: boolean }): string {
  const temp = p.temp ?? ['/private/tmp', '/private/var/folders'];
  return [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    `(allow file-write*${p.lookOnly ? '' : ` (subpath ${sbString(p.workspace)})`} (subpath ${sbString(p.scratch)})${temp.map(t => ` (subpath ${sbString(t)})`).join('')} (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (regex #"^/dev/tty") (regex #"^/dev/fd/"))`,
    `(deny file-read* file-write* (subpath ${sbString(p.dataDir)}))`,
    `(allow file-read* file-write* (subpath ${sbString(p.scratch)}))`,
    ...(p.noNetwork ? ['(deny network*)'] : []),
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
    return { program: launcher, args: [], env: { ...env, ATLAS_LOW_APP: app, ATLAS_LOW_LINE: windowsLine(app, plan.args, plan.verbatim), ...(plan.outside ? { ATLAS_LOW_OUTSIDE: plan.outside, ...gitOwnTls(plan.env) } : {}) }, how,
      note: 'Runs at low integrity level: it can change only this workspace and its scratch folder, and cannot read Atlas\'s own data.' };
  }
  if (how !== 'bubblewrap' && how !== 'flatpak' && how !== 'mac-sandbox') throw new Error('Careful commands are not possible on this PC.');
  // Looked up first, so a missing program is said plainly rather than as a failure inside the box.
  const found = findPosixProgram(plan.program, plan.cwd, plan.env);
  if (!found) throw Object.assign(new Error(`The program "${plan.program.slice(0, 80)}" was not found on this PC.`), { code: 'ENOENT' });
  plan = { ...plan, program: found };
  if (how === 'bubblewrap') {
    return { program: confineTest.breakStart ? '/nonexistent/bwrap' : 'bwrap', args: bwrapArgs({ ...plan, home: realHome(), tellHome: plan.home }), env, how,
      note: `Runs in a bubblewrap box: the system is read only, the home folder is empty, and Atlas's own data is hidden.${plan.noNetwork ? ' It has no network.' : ''}` };
  }
  if (how === 'flatpak') {
    // The home folder there is empty and cannot be written to, so programs get the scratch folder for that.
    return { program: confineTest.breakStart ? '/nonexistent/bash' : '/bin/bash', args: flatpakCall(flatpakArgs({ ...plan, home: realHome() })), env: { ...env, HOME: plan.home ?? plan.scratch }, how,
      note: `Runs in a box of its own made by Flatpak: only this workspace and its scratch folder are in it.${plan.noNetwork ? ' It has no network.' : ''}` };
  }
  return { program: confineTest.breakStart ? '/nonexistent/sandbox-exec' : '/usr/bin/sandbox-exec', args: ['-p', macProfile(plan), plan.program, ...plan.args], env, how,
    note: `Runs in a macOS sandbox: changes only in the workspace, scratch and temporary folders, and Atlas's own data cannot be read.${plan.noNetwork ? ' It has no network.' : ''}` };
}

// ---------- version history in a folder where careful commands have run
//
// A careful command can change anything in its workspace, git's own files included, and a git file can name a
// program for git to run. So in such a folder Atlas never runs git with full rights: its own git calls there run with
// reduced rights. Sending and getting the latest need the owner's saved sign-in, so they go through a private copy
// of the history that Atlas keeps in its own data folder (the "relay"), to an address Atlas itself remembered. The
// pieces that decide what is accepted are here; the work is done in workspace.ts.

/** A remote address Atlas sends to and fetches from: https, ssh, git or user@host:path; never a path on this PC, another kind, or a host starting with a dash. */
export function plainGitUrl(u: unknown): u is string {
  if (typeof u !== 'string' || !u || u.length > 1000 || u.startsWith('-') || u.includes('::') || /[\0-\x20\x7f"'`\\]/.test(u)) return false;
  const net = /^(?:https|ssh|git):\/\/(?:[^@/?#]*@)?([^/?#]+)(?:[/?#].*)?$/i.exec(u);
  if (net) return !/^\[?-/.test(net[1]);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) return false;                       // any other kind (http, file, ext...)
  // user@host:path. Never a path on this PC: a repository there brings its own hooks.
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9.-]+):(.*)$/.exec(u);
  return !!scp && !scp[1].startsWith('-');
}

/** A branch name as git's own rules allow it, and never one that could be read as an option. */
export function gitBranchOk(b: unknown): b is string {
  if (typeof b !== 'string' || !b || b.length > 200 || b.startsWith('-') || b === '@' || b === 'HEAD') return false;
  if (/[\0-\x20\x7f~^:?*[\\]/.test(b) || b.includes('..') || b.includes('@{') || b.includes('//') || b.startsWith('/') || b.endsWith('/') || b.endsWith('.')) return false;
  return b.split('/').every(c => !!c && !c.startsWith('.') && !c.toLowerCase().endsWith('.lock'));
}

/** The address of the remote called origin in the text of a git settings file, when it is a plain one; otherwise null. Read by Atlas itself, never by git. */
export function originInConfig(text: string): string | null {
  let inOrigin = false, url: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[')) {
      const head = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"([^"\\]*)")?\s*\]\s*(?:[#;].*)?$/.exec(line);
      inOrigin = !!head && head[1].toLowerCase() === 'remote' && head[2] === 'origin';
      continue;
    }
    const kv = /^url\s*=\s*(.*)$/i.exec(line);
    if (inOrigin && kv && url === null) url = kv[1].replace(/\s+[#;].*$/, '').trim();
  }
  if (url && /^"[^"\\]*"$/.test(url)) url = url.slice(1, -1);
  return plainGitUrl(url) ? url : null;
}

/** The origin address in a folder's own .git/config, read as text, or null when there is none or it is not plain. */
export function readOrigin(folder: string): string | null {
  try {
    const dot = path.join(folder, '.git');
    const st = fs.lstatSync(dot);
    if (!st.isDirectory() || st.isSymbolicLink()) return null;
    const cfg = path.join(dot, 'config');
    const c = fs.lstatSync(cfg);
    if (!c.isFile() || c.size > 256 * 1024) return null;
    return originInConfig(fs.readFileSync(cfg, 'utf8'));
  } catch { return null; }
}

/** Where Atlas sends to for each workspace (by id): an address, null when none is known, missing when never recorded. Kept in Atlas's own store. */
export const SEND_TO = 'git.sendTo';
export function sendAddress(store: Store, workspaceId: string): string | null | undefined {
  const v = store.getSetting<unknown>(SEND_TO, {});
  if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.hasOwn(v, workspaceId)) return undefined;
  const a = (v as Record<string, unknown>)[workspaceId];
  return plainGitUrl(a) ? a : null;
}
export function setSendAddress(store: Store, workspaceId: string, url: string | null, who = 'atlas') {
  const v = store.getSetting<unknown>(SEND_TO, {});
  const all: Record<string, string | null> = v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Record<string, string | null>) } : {};
  all[workspaceId] = url !== null && plainGitUrl(url) ? url : null;
  store.setSetting(SEND_TO, all, who);
}

/** A folder path as the file system really spells it (links followed, short names made long), or the path itself when it is not there. */
export function realNative(p: string): string { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } }
const foldCase = (p: string) => (WIN || MAC ? p.toLowerCase() : p);
/** a is b, or inside b, whatever the capitals on Windows and macOS. */
export function insideFolder(a: string, b: string): boolean {
  const r = path.relative(foldCase(path.resolve(b)), foldCase(path.resolve(a)));
  return r === '' || (!r.startsWith('..') && !path.isAbsolute(r));
}
/** One folder is the other, or inside it, or around it. */
export const overlapping = (a: string, b: string) => insideFolder(a, b) || insideFolder(b, a);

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
/** Can a careful command be kept off the network on this PC? Not on Windows: a program at low integrity can still use it. */
export const cutsNetwork = (how: How = canConfine().how) => how === 'bubblewrap' || how === 'flatpak' || how === 'mac-sandbox';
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
  const flatpak = inFlatpak();
  // In a Flatpak the temporary folder is its own, and nothing in it can be shown to another box.
  const trialDir = fs.mkdtempSync(path.join(flatpak ? process.env.XDG_CACHE_HOME || os.homedir() : os.tmpdir(), 'atlas-careful-check-'));
  try {
    if (MAC) {
      if (!fs.existsSync('/usr/bin/sandbox-exec')) return { can: false, how: 'mac-sandbox', why: 'This Mac does not have the sandbox program Atlas uses for careful commands.' };
      const profile = macProfile({ workspace: trialDir, scratch: trialDir, dataDir: path.join(trialDir, 'data') });
      try { execFileSync('/usr/bin/sandbox-exec', ['-p', profile, '/usr/bin/true'], { timeout: 10_000, stdio: 'ignore' }); return { can: true, how: 'mac-sandbox' }; }
      catch { return { can: false, how: 'mac-sandbox', why: 'The macOS sandbox did not work on this Mac, so careful commands are not possible here.' }; }
    }
    if (process.platform !== 'linux') return { can: false, how: 'none', why: 'Careful commands are not possible on this kind of computer.' };
    if (flatpak) {
      const args = flatpakCall(flatpakArgs({ program: '/bin/sh', args: ['-c', 'true'], cwd: trialDir, workspace: trialDir, scratch: trialDir, home: realHome() }));
      try { execFileSync('/bin/bash', args, { timeout: 20_000, stdio: 'ignore' }); return { can: true, how: 'flatpak' }; }
      catch { return { can: false, how: 'flatpak', why: 'This version of Flatpak does not give Atlas a second box, so careful commands are not possible here.' }; }
    }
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

/** Goes up when folders have to be opened again, because an earlier version did not keep outsiders out well enough. */
const FENCE_VERSION = 2;
type Fences = { v: number; base: string; at: Record<string, number>; done: string[] };
type Prepared = Record<string, string>;     // workspace id -> the folder that was opened for careful commands

/**
 * Windows gives a command that is an outsider to something no secure connections of its own ("No credentials are
 * available in the security package"). Git brings another way along and is told to use it. npm, pip and node have their own.
 */
function gitOwnTls(env: NodeJS.ProcessEnv): Record<string, string> {
  const n = /^\d{1,3}$/.test(env.GIT_CONFIG_COUNT ?? '') ? Number(env.GIT_CONFIG_COUNT) : 0;
  return { GIT_CONFIG_COUNT: String(n + 1), [`GIT_CONFIG_KEY_${n}`]: 'http.sslBackend', [`GIT_CONFIG_VALUE_${n}`]: 'openssl' };
}
/** Windows: how many workspaces can be kept apart. Every command knows all the numbers beforehand, so one prepared while it runs is closed to it too. */
export const MAX_FENCES = 200;
/** The name that the folder of the lending program has among the workspaces. No workspace can have it. */
const LENDING = '=loan';
/** How many marked folders are kept at most. None is ever forgotten: at this many, no new folder is marked. */
export const MAX_MARKED_FOLDERS = 100_000;
/** Atlas's own full-rights git calls in workspace folders (see Workspaces.git). */
export type FullGit = { busy(folder: string): boolean; idle(folder: string): Promise<void> };

/** Keeps the launcher, the scratch folders and the folder marks of one data folder. */
export class Careful {
  private d: { store: Store; dataDir: string; fullGit?: FullGit };
  private launcherP: Promise<string> | null = null;
  private dataP: Promise<void> | null = null;
  private scratchDone = new Set<string>();
  private chains = new Map<string, Promise<unknown>>();    // one change at a time per workspace
  /** Folders where a careful command is being made ready: from that moment Atlas's own git there runs with reduced rights only. */
  private starting = new Map<string, number>();
  constructor(d: { store: Store; dataDir: string; fullGit?: FullGit }) { this.d = d; }
  /** Whether a careful command is being made ready in this folder, or in one inside or around it. */
  startingIn(folder: string): boolean { const real = realNative(folder); return [...this.starting.keys()].some(f => overlapping(real, f)); }

  get root() { return path.join(this.d.dataDir, 'confine'); }
  scratchOf(workspaceId: string) { return path.join(this.root, 'scratch', workspaceId.replace(/[^0-9A-Za-z_-]/g, '_')); }
  prepared(): Prepared { const v = this.d.store.getSetting<unknown>('commands.prepared', {}); return v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as Prepared) } : {}; }
  private setPrepared(p: Prepared) { this.d.store.setSetting('commands.prepared', p, 'atlas'); }

  /**
   * Windows: which outsider number each prepared workspace has. The numbers start with a random part of this data
   * folder's own, made once. They let nobody in anywhere: they are only ever refused.
   */
  private fences(): Fences {
    const v = this.d.store.getSetting<any>('commands.fences', null);
    if (v && /^S-1-5-21(-\d{1,10}){3}$/.test(v.base) && v.at && typeof v.at === 'object' && !Array.isArray(v.at)) return { base: v.base, at: { ...v.at }, v: FENCE_VERSION,
      done: Array.isArray(v.done) && v.v === FENCE_VERSION ? [...v.done] : [] };
    const f: Fences = { v: FENCE_VERSION, base: 'S-1-5-21-' + [0, 0, 0].map(() => crypto.randomInt(1_000_000_000, 4_000_000_000)).join('-'), at: {}, done: [] };
    this.d.store.setSetting('commands.fences', f, 'atlas');
    return f;
  }
  private fenceOf(id: string): string | undefined { const f = this.fences(), n = f.at[id]; return n ? `${f.base}-${n}` : undefined; }
  private takeFence(id: string): string {
    const f = this.fences();
    if (!f.at[id]) {
      const used = new Set(Object.values(f.at)); let n = 1; while (used.has(n)) n++;
      if (n > MAX_FENCES) throw new Error('too many workspaces are ready for careful commands. Remove one you no longer use');
      f.at[id] = n; this.d.store.setSetting('commands.fences', f, 'atlas');
    }
    return `${f.base}-${f.at[id]}`;
  }
  /** Opens a folder for careful commands of its own workspace only. */
  private async open(id: string, folder: string) {
    await run(await this.launcher(), ['--open', folder, this.takeFence(id)], 60 * 60_000);
    const f = this.fences(); if (!f.done.includes(id)) { f.done.push(id); this.d.store.setSetting('commands.fences', f, 'atlas'); }      // only now does the folder really refuse outsiders
    this.setPrepared({ ...this.prepared(), [id]: folder });
  }
  /**
   * Things made in, or moved into, a folder after it was opened may have a list of rights of their own that lets this
   * command in. So before each careful command the folders are looked at again: everything the first time after Atlas starts,
   * and after that only what changed since the last look (40,000 files: about 0.7 and 0.1 seconds).
   */
  private lookAgain(): Promise<void> {
    return this.looking = this.looking.catch(() => undefined).then(async () => {
      const f = this.fences(), began = Date.now(), all = Object.entries(this.prepared()).filter(([id, dir]) => f.done.includes(id) && fs.existsSync(dir));
      const exe = await this.launcher();
      // Two seconds earlier, for clocks that are not exact. Windows counts from 1601, in ten millionths of a second.
      const since = (id: string) => String((BigInt(Math.max(0, (this.looked.get(`${id} ${this.prepared()[id]}`) ?? 0) - 2000)) + 11_644_473_600_000n) * 10_000n);
      for (let i = 0; i < all.length; i += 40) await run(exe, ['--again', ...all.slice(i, i + 40).flatMap(([id, dir]) => [dir, `${f.base}-${f.at[id]}`, since(id)])], 10 * 60_000);
      for (const [id, dir] of all) this.looked.set(`${id} ${dir}`, began);
    });
  }
  private looking: Promise<void> = Promise.resolve();
  private looked = new Map<string, number>();
  /** The numbers a command in this workspace carries: every workspace but its own and those inside or around it. */
  private outsideOf(id: string, folder: string): string {
    const f = this.fences(), mine = new Set([f.at[id]]), real = realNative(folder);
    for (const [other, dir] of Object.entries(this.prepared())) if (overlapping(real, realNative(dir))) mine.add(f.at[other]);
    return Array.from({ length: MAX_FENCES }, (_, i) => i + 1).filter(n => !mine.has(n)).map(n => `${f.base}-${n}`).join(',');
  }

  /**
   * Windows: Atlas's data is closed to programs at low integrity, but this one program may read the folders `look` and change the
   * folder `change` in it. It is an outsider to every workspace, and commands are outsiders to `change`.
   */
  async lowProgram(look: string[], change: string): Promise<{ launcher: string; outside: string }> {
    const exe = await this.launcher();
    if (!this.dataP) { this.dataP = run(exe, ['--protect', this.d.dataDir], 30 * 60_000).then(() => undefined); this.dataP.catch(() => { this.dataP = null; }); }
    await this.dataP;
    // A folder outside Atlas's data can be read as it is.
    for (const d of look) if (insideFolder(d, this.d.dataDir)) await run(exe, ['--look', d], 10 * 60_000);
    await run(exe, ['--open', change, this.takeFence(LENDING)], 10 * 60_000);
    for (const [id, dir] of Object.entries(this.prepared())) if (!this.fences().done.includes(id) && fs.existsSync(dir)) await this.open(id, dir);
    await this.lookAgain();
    return { launcher: exe, outside: this.outsideOf(LENDING, change) };
  }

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
   * folder itself has to be marked (the first time only: that is the part that can take a while). `waiting` is called
   * if it must first wait for one of Atlas's own git calls with full rights to end in that folder.
   */
  prepare(w: { id: string; path: string }, slow: () => void, waiting?: () => void): Promise<{ scratch: string; folder: string; launcher?: string; outside?: string }> {
    // From now on no new full-rights git call starts in this folder (it counts as marked), and those already
    // running are waited for, so nothing with reduced rights can change git's files under them.
    const key = realNative(w.path);
    this.starting.set(key, (this.starting.get(key) ?? 0) + 1);
    const done = () => { const n = (this.starting.get(key) ?? 1) - 1; if (n > 0) this.starting.set(key, n); else this.starting.delete(key); };
    const out = this.chain(w.id, async () => {
      if (this.d.fullGit?.busy(w.path)) { waiting?.(); await this.d.fullGit.idle(w.path); }
      // The folder must still be the one that was checked when it was added; that checked path is used from here on.
      let folder: string;
      try { folder = fs.realpathSync(w.path); } catch { throw new Error(`the folder ${w.path} is no longer there`); }
      if (!sameFolder(folder, w.path)) throw new Error('the workspace folder was moved or replaced by a link since it was added');
      folder = w.path;
      // The first time: the address to send to is read from the folder's own settings now, before anything with
      // reduced rights has run there, and kept by Atlas. Not when a folder inside or around it was marked before:
      // then those settings may already have been changed.
      if (!this.marked().includes(w.id)) {
        const real = realNative(folder);
        const before = this.markedFolders().some(f => overlapping(real, f));
        const found = before ? null : readOrigin(folder);
        // An address the owner set through Atlas earlier is kept when the folder's own settings give no plain one.
        if (found || !sendAddress(this.d.store, w.id)) setSendAddress(this.d.store, w.id, found);
      }
      this.mark(w.id, folder);
      const scratch = this.scratchOf(w.id);
      fs.mkdirSync(scratch, { recursive: true, mode: 0o700 });
      for (const s of SCRATCH_DIRS) fs.mkdirSync(path.join(scratch, s), { recursive: true });
      if (!WIN) return { scratch, folder };
      const exe = await this.launcher();
      if (!this.dataP) { this.dataP = run(exe, ['--protect', this.d.dataDir], 30 * 60_000).then(() => undefined); this.dataP.catch(() => { this.dataP = null; }); }
      await this.dataP;
      // Folders opened by an earlier version of Atlas did not refuse outsiders yet. They do before anything runs.
      for (const [id, dir] of Object.entries(this.prepared())) if (id !== w.id && !this.fences().done.includes(id) && fs.existsSync(dir)) { slow(); await this.open(id, dir); }
      const before = this.prepared()[w.id], fenced = this.fences().done.includes(w.id);
      if (!before || !fenced || !sameFolder(before, folder)) {
        if (before && !sameFolder(before, folder)) await this.closeFolder(w.id, before);
        slow();
        await this.open(w.id, folder);
      }
      if (!this.scratchDone.has(w.id)) { await run(exe, ['--open', scratch, this.takeFence(w.id)], 10 * 60_000); this.scratchDone.add(w.id); }
      if (Object.keys(this.prepared()).length > 1) await this.lookAgain();
      return { scratch, folder, launcher: exe, outside: this.outsideOf(w.id, folder) };
    });
    void out.then(done, done);
    return out;
  }

  /**
   * Workspaces where a command has run with reduced rights. Such a command could have left anything in the folder,
   * so Atlas's own git calls there run with reduced rights from then on. Kept until the workspace is removed.
   */
  marked(): string[] { const v = this.d.store.getSetting<unknown>('commands.marked', []); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; }
  mark(workspaceId: string, folder?: string) {
    const m = this.marked(); if (!m.includes(workspaceId)) this.d.store.setSetting('commands.marked', [...m, workspaceId], 'atlas');
    // The folder is remembered too, and never forgotten: removing a workspace and adding the same folder again does not make it trusted.
    // It is kept as the file system really spells it, so another spelling of the same folder is still found.
    if (folder) { const real = realNative(folder); const f = this.markedFolders(); if (!f.some(x => foldCase(x) === foldCase(real))) {
      // Never forgotten: at the ceiling, no new folder is marked (so no careful command runs in it) rather than an old one dropped.
      if (f.length >= MAX_MARKED_FOLDERS) throw new Error('Atlas already keeps track of too many folders where commands with reduced rights have run, so it does not start one in a new folder');
      this.d.store.setSetting('commands.markedFolders', [...f, real], 'atlas');
    } }
  }
  /** The marked folders, each as the file system really spells it. Entries kept in another spelling (by older versions) are resolved again here, and the new spelling is kept as well. */
  markedFolders(): string[] {
    const v = this.d.store.getSetting<unknown>('commands.markedFolders', []);
    const stored = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    const out: string[] = [];
    for (const f of stored) for (const p of [realNative(f), f]) if (!out.some(x => foldCase(x) === foldCase(p))) out.push(p);
    if (out.length !== stored.length || out.some((p, i) => p !== stored[i])) this.d.store.setSetting('commands.markedFolders', out, 'atlas');
    return out;
  }
  /** Only for workspaces that were removed: their mark, their remembered address and their private copy of the history are forgotten. */
  forgetMarks(keep: Set<string>) {
    const m = this.marked(); const next = m.filter(id => keep.has(id)); if (next.length !== m.length) this.d.store.setSetting('commands.marked', next, 'atlas');
    const v = this.d.store.getSetting<unknown>(SEND_TO, {});
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const gone = Object.keys(v).filter(id => !keep.has(id));
      if (gone.length) {
        this.d.store.setSetting(SEND_TO, Object.fromEntries(Object.entries(v).filter(([id]) => keep.has(id))), 'atlas');
        for (const id of gone) if (/^[0-9a-f]{12}$/.test(id)) fs.rmSync(path.join(this.d.dataDir, 'git-relay', id), { recursive: true, force: true });
      }
    }
  }

  /** The real path of a workspace's scratch folder, checked to be the one Atlas made. */
  ownScratch(workspaceId: string): string {
    const scratch = this.scratchOf(workspaceId);
    const st = fs.lstatSync(scratch);
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error('the scratch folder is not the folder Atlas made');
    const real = fs.realpathSync.native(scratch);
    const expected = path.join(fs.realpathSync.native(path.join(this.root, 'scratch')), path.basename(scratch));
    if (foldCase(real) !== foldCase(expected)) throw new Error('the scratch folder is not the folder Atlas made');
    return real;
  }

  /**
   * A new, empty file in a workspace's scratch folder, for Atlas to write into with full rights. A careful command can
   * change the scratch folder, so the folder is checked to be the real one Atlas made (not a link), and the file is
   * made under a fresh random name and must not exist yet, so nothing planted there can send the writing elsewhere.
   */
  freshScratchFile(workspaceId: string, prefix: string): { file: string; fd: number } {
    const real = this.ownScratch(workspaceId);
    const file = path.join(real, `${prefix}-${crypto.randomBytes(8).toString('hex')}.bundle`);
    const fd = fs.openSync(file, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | (fs.constants.O_NOFOLLOW ?? 0), 0o600);
    return { file, fd };
  }

  /** How the folders of trials in the temporary folder begin: each data folder of Atlas has a name of its own, so that nobody sweeps another's. */
  private get trialName() { return `atlas-trial-${sha(Buffer.from(foldCase(realNative(this.d.dataDir)))).slice(0, 8)}-`; }
  /**
   * A new folder for a copy of the project, where a command with these rights can work (see parts/trials.ts). In a box on Linux only
   * the scratch folder can be written to. Elsewhere it lies in the temporary folder: Node looks at every folder above a program, and
   * on Windows and macOS a command with reduced rights may not look at Atlas's own.
   */
  async trialFolder(w: { id: string; path: string }, reduced: boolean): Promise<string> {
    const how = canConfine().how;
    if (reduced) await this.prepare(w, () => { /* the first time only */ });
    if (reduced && (how === 'bubblewrap' || how === 'flatpak')) return fs.mkdtempSync(path.join(this.ownScratch(w.id), 'trial-'));
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), this.trialName)));
    // Opened while it is empty: what is copied into it gets the same marks.
    if (reduced && WIN) { try { await run(await this.launcher(), ['--open', dir, this.takeFence(w.id)], 60_000); } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; } }
    return dir;
  }
  /** Folders of trials that were left when Atlas was cut off. */
  oldTrials(): string[] {
    const list = (dir: string, start: string) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory() && e.name.startsWith(start)).map(e => path.join(dir, e.name)); } catch { return []; } };
    return [...list(os.tmpdir(), this.trialName), ...list(path.join(this.root, 'scratch'), '').flatMap(d => list(d, 'trial-'))];
  }

  private async closeFolder(id: string, folder: string) {
    if (!WIN || !fs.existsSync(folder)) return;
    const n = this.fenceOf(id);
    await run(await this.launcher(), ['--close', folder, ...(n ? [n] : [])], 60 * 60_000);
  }

  /** Puts a workspace folder back the way it was. Nothing happens if it was never made ready. */
  undo(workspaceId: string): Promise<void> {
    return this.chain(workspaceId, async () => {
      const folder = this.prepared()[workspaceId];
      if (!folder) return;
      await this.closeFolder(workspaceId, folder);
      const p = this.prepared(); delete p[workspaceId]; this.setPrepared(p);
      // The number is free again only when its scratch folder, which has it too, is gone or was never made.
      const f = this.fences(); f.done = f.done.filter(x => x !== workspaceId);
      if (!fs.existsSync(this.scratchOf(workspaceId))) delete f.at[workspaceId];
      this.d.store.setSetting('commands.fences', f, 'atlas');
    });
  }
  /** Waits for any marks still being changed. */
  async settle() { await Promise.all([...this.chains.values()].map(p => p.catch(() => undefined))); }
}

export { FAILED as LAUNCHER_FAILED };
