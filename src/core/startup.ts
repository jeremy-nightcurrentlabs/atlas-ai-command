// Two ways for Atlas to start by itself, and the checks that keep them safe.
//  1. "Start Atlas when I sign in": for the owner's own account only. No administrator rights.
//  2. "Run Atlas as a background service under its own account": from the moment the computer
//     starts, before anyone signs in, under an account that cannot read the owner's own files.
//     Set up once by an administrator with tools/service.ts.
// Everything system-specific about both is here, so the core, the desktop app and the
// command-line tool all agree. Node built-ins only.
import { names as fs } from './rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, execFileSync } from './programs.ts';
import { fileURLToPath } from 'node:url';

export type Sys = 'win32' | 'linux' | 'darwin';
export const SYS: Sys = process.platform === 'win32' ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';
export const PROGRAM_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CORE_SCRIPT = path.join(PROGRAM_DIR, 'src', 'core', 'main.ts');

export const SIGN_IN = {
  runKey: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
  value: 'Atlas AI Command',
  desktopFile: 'atlas-ai-command.desktop',
  agentLabel: 'com.atlas-ai-command.app',
};
export const SERVICE = {
  name: 'AtlasAICommand',
  display: 'Atlas AI Command',
  winAccount: 'NT SERVICE\\AtlasAICommand',
  unit: 'atlas-ai-command.service',
  linuxUser: 'atlas-ai',
  macUser: '_atlasai',
  group: 'atlas-ai-owners',
  daemonLabel: 'com.atlas-ai-command.service',
  marker: 'service.json',
};

/**
 * Windows: system programs are always run from the Windows folder by their full name, never found
 * through the search path, where another program of the same name could be waiting.
 */
export const winTool = (exe: string) => path.win32.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', exe);
export const POWERSHELL = () => path.win32.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

const run = (program: string, args: string[], timeout = 15000, env?: Record<string, string>) => new Promise<{ code: number; out: string; err: string }>(resolve => {
  execFile(program, args, { windowsHide: true, timeout, encoding: 'utf8', maxBuffer: 16 << 20, env: env ? { ...process.env, ...env } : process.env }, (e, out, err) => {
    resolve({ code: e ? (typeof (e as any).code === 'number' ? (e as any).code : 1) : 0, out: String(out ?? ''), err: String(err ?? '') });
  });
});

// ---------- writing a command line for each system

/** One argument for a Windows command line, as Windows programs read it back. Paths with spaces are certain. */
export function winQuote(a: string): string {
  if (/[\0\r\n]/.test(a)) throw new Error('A part of the command holds a line break');
  if (a && !/[\s"]/.test(a)) return a;
  let out = '"', slashes = 0;
  for (const ch of a) {
    if (ch === '\\') { slashes++; continue; }
    if (ch === '"') { out += '\\'.repeat(slashes * 2 + 1) + '"'; slashes = 0; continue; }
    out += '\\'.repeat(slashes) + ch; slashes = 0;
  }
  return out + '\\'.repeat(slashes * 2) + '"';
}
export const winCommandLine = (cmd: string[]) => cmd.map(winQuote).join(' ');

/** One argument for the Exec line of a Linux .desktop file (the Desktop Entry rules). */
export function desktopQuote(a: string): string {
  if (/[\0\r\n]/.test(a)) throw new Error('A part of the command holds a line break');
  let s = a === '' || /[\s"'\\><~|&;$*?#()`]/.test(a) ? '"' + a.replace(/(["`$\\])/g, '\\$1') + '"' : a;
  s = s.replace(/\\/g, '\\\\');           // the file's own rule for backslashes applies on top of the quoting rule
  return s.replace(/%/g, '%%');
}

/** One argument for a systemd unit file line such as ExecStart=. */
export function systemdQuote(a: string): string {
  if (/[\0\r\n]/.test(a)) throw new Error('A part of the command holds a line break');
  const e = a.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$');
  return a === '' || /[\s"'\\;]/.test(a) ? `"${e}"` : e;
}

export const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const PLIST_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n';
const plistArgs = (cmd: string[]) => `  <key>ProgramArguments</key>\n  <array>\n${cmd.map(a => `    <string>${xml(a)}</string>`).join('\n')}\n  </array>\n`;

/** The Linux sign-in file. */
export function desktopEntry(cmd: string[]): string {
  return ['[Desktop Entry]', 'Type=Application', 'Name=Atlas AI Command', 'Comment=Starts Atlas AI Command when you sign in',
    `Exec=${cmd.map(desktopQuote).join(' ')}`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n');
}

/** The macOS sign-in file. NOT TESTED ON A MAC: there was none to test on. */
export function launchAgentPlist(cmd: string[]): string {
  return PLIST_HEAD + `  <key>Label</key>\n  <string>${SIGN_IN.agentLabel}</string>\n` + plistArgs(cmd)
    + '  <key>RunAtLoad</key>\n  <true/>\n  <key>ProcessType</key>\n  <string>Interactive</string>\n</dict>\n</plist>\n';
}

export type ServicePlan = { node: string; script: string; program: string; dataDir: string; account: string; group?: string; owners?: string[]; extraGroups?: string[]; runAsNode?: boolean };

/** The Linux service. */
export function systemdUnit(p: ServicePlan): string {
  const env = (k: string, v: string) => `Environment=${systemdQuote(`${k}=${v}`)}`;
  return [
    '# Atlas AI Command as a background service. Written by tools/service.ts; remove with "npm run service -- remove".',
    '[Unit]',
    'Description=Atlas AI Command',
    'After=network-online.target',
    'Wants=network-online.target',
    // At most five restarts an hour, then it stays stopped until someone looks.
    'StartLimitIntervalSec=3600',
    'StartLimitBurst=5',
    '',
    '[Service]',
    'Type=simple',
    `User=${p.account}`,
    `Group=${p.group ?? SERVICE.group}`,
    ...(p.extraGroups?.length ? [`SupplementaryGroups=${p.extraGroups.join(' ')}`] : []),
    `WorkingDirectory=${p.program.replace(/%/g, '%%')}`,
    `ExecStart=${[p.node, p.script].map(systemdQuote).join(' ')}`,
    env('ATLAS_DATA_DIR', p.dataDir),
    env('ATLAS_SERVICE', '1'),
    env('ATLAS_SERVICE_ACCOUNT', p.account),
    env('ATLAS_OWNER_GROUP', p.group ?? SERVICE.group),
    env('NODE_NO_WARNINGS', '1'),
    // The account has no home folder. Without another place the graphics driver keeps nothing it has worked out for the
    // card (Mesa's shader cache), and does that work again at every start of an engine.
    env('XDG_CACHE_HOME', path.posix.join(p.dataDir, 'cache')),
    // The data folder: made and owned by the service account; the owners group may pass through
    // it to the two files it is given, and nothing else (new files are private to the service).
    'StateDirectory=atlas-ai-command',
    'StateDirectoryMode=0710',
    'UMask=0077',
    // The engines need the card: /dev/dri (through the groups above), /sys/class/drm, and the driver's files in /usr and /etc.
    // These settings leave all of it in place: "full" makes /usr and /etc read-only and does not touch /dev and /sys. Never
    // add PrivateDevices, DevicePolicy, DeviceAllow or MemoryDenyWriteExecute here: the first ones hide the card,
    // and the last one stops drivers that make their programs while they run (systemd.exec and systemd.resource-control).
    'NoNewPrivileges=yes',
    'ProtectSystem=full',
    'PrivateTmp=yes',
    'Restart=on-failure',
    'RestartSec=10',
    // The stop request goes to the core alone, which stops its own engines; the rest are ended after 30 seconds.
    'KillMode=mixed',
    'TimeoutStopSec=30',
    '',
    '[Install]',
    'WantedBy=multi-user.target',
    '',
  ].join('\n');
}

/** The macOS service. NOT TESTED ON A MAC: there was none to test on. */
export function launchDaemonPlist(p: ServicePlan): string {
  const envs: [string, string][] = [['ATLAS_DATA_DIR', p.dataDir], ['ATLAS_SERVICE', '1'], ['ATLAS_SERVICE_ACCOUNT', p.account], ['ATLAS_OWNER_GROUP', p.group ?? SERVICE.group], ['NODE_NO_WARNINGS', '1'], ...(p.runAsNode ? [['ELECTRON_RUN_AS_NODE', '1'] as [string, string]] : [])];
  return PLIST_HEAD
    + `  <key>Label</key>\n  <string>${SERVICE.daemonLabel}</string>\n`
    + `  <key>UserName</key>\n  <string>${xml(p.account)}</string>\n`
    + `  <key>GroupName</key>\n  <string>${xml(p.group ?? SERVICE.group)}</string>\n`
    + plistArgs([p.node, p.script])
    + `  <key>WorkingDirectory</key>\n  <string>${xml(p.program)}</string>\n`
    + `  <key>EnvironmentVariables</key>\n  <dict>\n${envs.map(([k, v]) => `    <key>${k}</key>\n    <string>${xml(v)}</string>`).join('\n')}\n  </dict>\n`
    + '  <key>RunAtLoad</key>\n  <true/>\n'
    + '  <key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key>\n    <false/>\n  </dict>\n'
    + '  <key>ThrottleInterval</key>\n  <integer>60</integer>\n'
    + '  <key>Umask</key>\n  <integer>63</integer>\n'
    + '  <key>ExitTimeOut</key>\n  <integer>30</integer>\n'
    + `  <key>StandardErrorPath</key>\n  <string>${xml(path.posix.join(p.dataDir, 'logs', 'service.log'))}</string>\n`
    + '</dict>\n</plist>\n';
}

/** The settings file the small Windows service program reads (tools/service/AtlasService.cs). */
export function windowsServiceConf(p: ServicePlan): string {
  for (const v of [p.node, p.script, p.program, p.dataDir, p.account, ...(p.owners ?? [])]) if (/[\r\n]/.test(v)) throw new Error('A setting holds a line break');
  return ['# Settings for the Atlas background service. Written by tools/service.ts; run it again to change them.',
    `node=${p.node}`, `script=${p.script}`, `program=${p.program}`, `data=${p.dataDir}`, `account=${p.account}`,
    `owners=${(p.owners ?? []).join(';')}`, `runAsNode=${p.runAsNode ? 1 : 0}`, ''].join('\r\n');
}

// ---------- "Start Atlas when I sign in"

export type SignInOpts = { sys?: Sys; env?: NodeJS.ProcessEnv; home?: string; testDir?: string; valueName?: string };

function resolve(o: SignInOpts) {
  const env = o.env ?? process.env;
  const testDir = o.testDir ?? env.ATLAS_STARTUP_TEST_DIR ?? '';
  const sys: Sys = o.sys ?? (testDir && ['win32', 'linux', 'darwin'].includes(env.ATLAS_STARTUP_TEST_SYSTEM ?? '') ? env.ATLAS_STARTUP_TEST_SYSTEM as Sys : SYS);
  return { env, testDir, sys, home: o.home ?? os.homedir(), value: o.valueName ?? SIGN_IN.value };
}

/** Where the sign-in entry lives. null means the Windows registry (the real thing, not a test). */
export function signInFile(o: SignInOpts = {}): string | null {
  const { env, testDir, sys, home, value } = resolve(o);
  if (testDir) return path.join(testDir, sys === 'win32' ? `${value}.run.txt` : sys === 'darwin' ? `${SIGN_IN.agentLabel}.plist` : SIGN_IN.desktopFile);
  if (sys === 'win32') return null;
  if (sys === 'darwin') return path.join(home, 'Library', 'LaunchAgents', `${SIGN_IN.agentLabel}.plist`);
  // Flatpak gives each app a settings folder of its own. What starts at sign-in is read from the owner's.
  const config = env.FLATPAK_ID === FLATPAK.id ? env.HOST_XDG_CONFIG_HOME : env.XDG_CONFIG_HOME;
  return path.join(config || path.join(home, '.config'), 'autostart', SIGN_IN.desktopFile);
}

/** The text that is put in place for a command. */
export function signInText(sys: Sys, cmd: string[]): string {
  return sys === 'win32' ? winCommandLine(cmd) : sys === 'darwin' ? launchAgentPlist(cmd) : desktopEntry(cmd);
}

/** What is in place now, read from the system each time: the command line text, or null when there is none. */
export async function readSignIn(o: SignInOpts = {}): Promise<string | null> {
  const file = signInFile(o);
  if (file) { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } }
  const { value } = resolve(o);
  const r = await run(winTool('reg.exe'), ['query', SIGN_IN.runKey, '/v', value]);
  if (r.code !== 0) return null;
  for (const line of r.out.split(/\r?\n/)) {
    const m = /^\s+(.+?)\s{4}REG_(?:EXPAND_)?SZ\s{4}(.*)$/.exec(line);
    if (m && m[1].toLowerCase() === value.toLowerCase()) return m[2];
  }
  return null;
}

/** Puts the entry in place (a command) or takes it away (null). */
export async function writeSignIn(o: SignInOpts, cmd: string[] | null): Promise<void> {
  const { sys, value } = resolve(o);
  const file = signInFile(o);
  if (file) {
    if (!cmd) { fs.rmSync(file, { force: true }); return; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, signInText(sys, cmd), { mode: 0o644 });
    fs.renameSync(tmp, file);
    return;
  }
  const r = cmd
    ? await run(winTool('reg.exe'), ['add', SIGN_IN.runKey, '/v', value, '/t', 'REG_SZ', '/d', winCommandLine(cmd), '/f'])
    : await run(winTool('reg.exe'), ['delete', SIGN_IN.runKey, '/v', value, '/f']);
  // Removing a value that is not there is not a fault.
  if (r.code !== 0 && cmd) throw new Error('Windows did not accept the change: ' + (r.err || r.out).trim().slice(0, 200));
}

/** Where a snap lies. The number of its revision is in the path and changes with every update; its name in the "bin" folder stays. */
export const SNAP = /^((?:\/var\/lib\/snapd)?\/snap)\/atlas-ai-command\/[^/]+\//;

/**
 * The Flatpak (flatpak/): every program in it lies under /app, and Flatpak leaves a file at the root that says so. There a window
 * is opened by a start script, because Chromium has to ask Flatpak for its sandbox. Without a window the program itself runs.
 */
export const FLATPAK = { id: 'com.atlasaicommand.Atlas', start: '/app/bin/atlas-ai-command' };
export const inFlatpak = (root = PROGRAM_DIR, there = fs.existsSync('/.flatpak-info')) => there && root.startsWith('/app/');

/**
 * What starts at sign-in. The desktop app tells the core how it was itself started (ATLAS_APP_COMMAND,
 * a JSON list); a core started without the app is started again the same way it runs now.
 */
export function signInCommand(env: NodeJS.ProcessEnv = process.env): { how: 'app' | 'core'; cmd: string[] } {
  try {
    const list = JSON.parse(env.ATLAS_APP_COMMAND ?? '');
    if (Array.isArray(list) && list.length && list.every(x => typeof x === 'string' && x && !/[\0\r\n]/.test(x)) && path.isAbsolute(list[0])) { if (list[0] === FLATPAK.start) return { how: 'app', cmd: ['flatpak', 'run', FLATPAK.id, ...list.slice(1)] }; const at = SNAP.exec(list[0])?.[1]; return { how: 'app', cmd: at ? [`${at}/bin/atlas-ai-command`, ...list.slice(1)] : list }; }
  } catch { /* not started by the app */ }
  return { how: 'core', cmd: [process.execPath, CORE_SCRIPT] };
}

// ---------- the background service, seen from inside the core

export const inServiceMode = (env: NodeJS.ProcessEnv = process.env) => env.ATLAS_SERVICE === '1';

/** Windows: the accounts (SIDs or plain names) that may read the sign-in key. Anything odd is left out. */
export function ownerAccounts(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.ATLAS_OWNER_ACCOUNTS ?? '').split(/[;,]/).map(s => s.trim())
    .filter(s => /^S-1-/i.test(s) ? /^S-1-(5-21|12-1)(-\d+)+$/.test(s) : /^[A-Za-z0-9 ._-]{1,64}(\\[A-Za-z0-9 ._-]{1,64})?$/.test(s));
}

function groupId(name: string): number | null {
  try {
    for (const line of fs.readFileSync('/etc/group', 'utf8').split('\n')) { const f = line.split(':'); if (f[0] === name && /^\d+$/.test(f[2] ?? '')) return Number(f[2]); }
  } catch { /* no such file */ }
  return null;
}
function userId(name: string): number | null {
  try {
    for (const line of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) { const f = line.split(':'); if (f[0] === name && /^\d+$/.test(f[2] ?? '')) return Number(f[2]); }
  } catch { /* no such file */ }
  return null;
}

/**
 * In service mode the owner's own window must be able to read exactly two files: the sign-in key and
 * runtime.json (where the core is listening). Called each time the core writes either of them, because a
 * newly written file starts with the folder's permissions only.
 */
export function shareWithOwners(files: string[], env: NodeJS.ProcessEnv = process.env, note: (m: string) => void = () => {}) {
  if (!inServiceMode(env)) return;
  if (SYS === 'win32') {
    const who = ownerAccounts(env);
    for (const f of files) for (const w of who) {
      if (!fs.existsSync(f)) continue;
      try { execFileSync(winTool('icacls.exe'), [f, '/grant', `${w.startsWith('S-1-') ? '*' + w : w}:(R)`], { windowsHide: true, stdio: 'ignore', timeout: 10000 }); }
      catch (e) { note(`could not let ${w} read ${path.basename(f)}: ${(e as Error).message}`); }
    }
    return;
  }
  const group = env.ATLAS_OWNER_GROUP;
  if (!group || !/^[a-z_][a-z0-9_-]{0,31}$/.test(group)) return;
  const gid = groupId(group);
  if (gid === null) { note(`the group ${group} was not found`); return; }
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    try { fs.chownSync(f, -1, gid); fs.chmodSync(f, 0o640); } catch (e) { note(`could not let the ${group} group read ${path.basename(f)}: ${(e as Error).message}`); }
  }
}

const accessSeen = new Map<string, number>();
/** Can the core itself read (and, if needed, change) this folder? Only a refusal counts: a missing folder is not a need. */
export function canUseFolder(dir: string, write: boolean): boolean {
  if ((accessSeen.get(dir + '|' + write) ?? 0) > Date.now() - 10 * 60_000) return true;
  const denied = (e: unknown) => ['EACCES', 'EPERM'].includes((e as NodeJS.ErrnoException).code ?? '');
  try { fs.readdirSync(dir); } catch (e) { return !denied(e); }
  if (write) {
    if (SYS !== 'win32') { try { fs.accessSync(dir, fs.constants.W_OK); } catch (e) { return !denied(e); } }
    else {
      // On Windows the only true answer is to try: a tiny empty folder, made and removed at once.
      try { fs.rmdirSync(fs.mkdtempSync(path.join(dir, '.atlas-access-check-'))); } catch (e) { return !denied(e); }
    }
  }
  accessSeen.set(dir + '|' + write, Date.now());
  return true;
}

// ---------- the background service, seen from the owner's desktop app

/** The shared data folder for service mode. */
export function serviceDataDir(sys: Sys = SYS, env: NodeJS.ProcessEnv = process.env): string {
  if (sys === 'win32') return path.win32.join(env.ProgramData || env.ALLUSERSPROFILE || 'C:\\ProgramData', 'Atlas AI Command');
  if (sys === 'darwin') return '/Library/Application Support/Atlas AI Command';
  return '/var/lib/atlas-ai-command';
}
export const serviceAccount = (sys: Sys = SYS) => sys === 'win32' ? SERVICE.winAccount : sys === 'darwin' ? SERVICE.macUser : SERVICE.linuxUser;

/** The security number Windows gives the account of a service (NT SERVICE\<name>): worked out, not looked up. */
export function serviceSid(name: string): string {
  const h = crypto.createHash('sha1').update(Buffer.from(name.toUpperCase(), 'utf16le')).digest();
  return 'S-1-5-80-' + [0, 4, 8, 12, 16].map(i => h.readUInt32LE(i)).join('-');
}
export const TRUSTED_INSTALLER = 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464';
/** Who may own or change the shared data folder on Windows: the system, administrators, Windows' installer, and the service. */
export const windowsTrusted = () => ['SY', 'S-1-5-18', 'BA', 'S-1-5-32-544', TRUSTED_INSTALLER, serviceSid(SERVICE.name)];

const RIGHTS: Record<string, number> = {
  GA: 0x10000000, GR: 0x80000000, GW: 0x40000000, GX: 0x20000000, RC: 0x20000, SD: 0x10000, WD: 0x40000, WO: 0x80000,
  CC: 0x1, DC: 0x2, LC: 0x4, SW: 0x8, RP: 0x10, WP: 0x20, DT: 0x40, LO: 0x80, CR: 0x100,
  FA: 0x1f01ff, FR: 0x120089, FW: 0x120116, FX: 0x1200a0,
};
// Writing data, adding files or folders, changing attributes, deleting, changing permissions or owner, and the "all"/"write" forms.
const WRITE = 0x2 | 0x4 | 0x10 | 0x40 | 0x100 | 0x10000 | 0x40000 | 0x80000 | 0x10000000 | 0x40000000 | 0x2000000 | 0x1000000;

function rightsMask(r: string): number | null {
  if (/^0x[0-9a-f]+$/i.test(r)) return parseInt(r, 16);
  if (r.length % 2) return null;
  let m = 0;
  for (let i = 0; i < r.length; i += 2) { const v = RIGHTS[r.slice(i, i + 2).toUpperCase()]; if (v === undefined) return null; m |= v; }
  return m >>> 0;
}

/**
 * Windows: reads a permission description (SDDL, as Get-Acl gives it). Answers a plain reason when the
 * item is owned by, or can be changed by, anyone other than the trusted accounts; null when it is safe.
 */
export function sddlProblem(sddl: string, trusted: string[] = windowsTrusted()): string | null {
  const ok = (sid: string) => trusted.some(t => t.toUpperCase() === sid.toUpperCase());
  const owner = /^O:([A-Z]{2}|S-1-[\d-]+)/i.exec(sddl.trim());
  if (!owner) return 'its owner could not be read';
  if (!ok(owner[1])) return 'it is owned by an account that is not the system, the administrators or the Atlas service';
  const d = /D:([A-Z]*)((?:\([^)]*\))*)/i.exec(sddl);
  if (!d || /NO_ACCESS_CONTROL/i.test(sddl)) return 'it has no permissions set, so anyone may change it';
  for (const ace of d[2].match(/\([^)]*\)/g) ?? []) {
    const f = ace.slice(1, -1).split(';');
    if (f.length < 6) return 'its permissions could not be read';
    const [type, , rights, , , sid] = f;
    if (/^(D|OD|XD|AU|AL|OU|OL|ML)$/i.test(type)) continue;              // refusals, auditing and labels give nobody anything
    const mask = rightsMask(rights);
    if (mask === null) return 'its permissions could not be read';
    if ((mask & WRITE) && !ok(sid)) return 'another account on this PC may change it';
  }
  return null;
}

/** Windows: the permission descriptions of some files or folders, in the same order. Empty text for one that could not be read. */
export async function windowsAcl(paths: string[]): Promise<string[]> {
  const script = "$ErrorActionPreference='SilentlyContinue'; foreach ($p in ($env:ATLAS_ACL_PATHS -split '\\|')) { $a = Get-Acl -LiteralPath $p; if ($a) { $a.Sddl } else { '-' } }";
  return new Promise(resolve => {
    execFile(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 20000, encoding: 'utf8', env: { ...process.env, ATLAS_ACL_PATHS: paths.join('|') } },
      (_e, out) => { const lines = String(out ?? '').split(/\r?\n/).filter(Boolean); resolve(paths.map((_, i) => lines[i] && lines[i] !== '-' ? lines[i] : '')); });
  });
}

/**
 * Linux and macOS: a file or folder is safe when it, and every folder above it, is owned by the system
 * administrator (or, for the item itself, by the service account) and cannot be written by groups or others.
 */
export function unixProblem(p: string, serviceUid: number | null, serviceLevels = 1): string | null {
  let cur = path.resolve(p), level = 0;
  for (;;) {
    let st: fs.Stats;
    try { st = fs.lstatSync(cur); } catch { return 'it could not be checked'; }
    if (st.isSymbolicLink()) return 'it goes through a link to somewhere else';
    // The service account may own the data folder (and what is in it); every folder above must belong to the system administrator.
    const ownerOk = st.uid === 0 || (level < serviceLevels && serviceUid !== null && st.uid === serviceUid);
    if (!ownerOk) return level === 0 ? 'it is owned by an account that is not the system administrator or the Atlas service' : `the folder ${cur} above it is owned by an ordinary account`;
    if (st.mode & 0o022) return level === 0 ? 'other accounts on this PC may change it' : `other accounts on this PC may change the folder ${cur} above it`;
    const up = path.dirname(cur);
    if (up === cur) return null;
    cur = up; level++;
  }
}

export type Marker = { dataDir: string; account: string; owners: string[]; installedAt: string };
export type MarkerAnswer = { state: 'none' } | { state: 'ok'; marker: Marker } | { state: 'unsafe'; why: string };

/**
 * The desktop app asks: does this PC run Atlas as a background service? The answer is believed only when
 * the marker file and its folder cannot have been put there or changed by an ordinary account, because a
 * planted marker could otherwise point the owner's window at a different program.
 */
export async function readMarker(o: { sys?: Sys; env?: NodeJS.ProcessEnv; dir?: string; acl?: (paths: string[]) => Promise<string[]> } = {}): Promise<MarkerAnswer> {
  const sys = o.sys ?? SYS;
  const dir = o.dir ?? serviceDataDir(sys, o.env);
  const file = path.join(dir, SERVICE.marker);
  if (!fs.existsSync(file)) return { state: 'none' };
  let m: Marker;
  try { m = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { state: 'unsafe', why: 'The service file could not be read.' }; }
  if (!m || typeof m.dataDir !== 'string' || path.resolve(m.dataDir).toLowerCase() !== path.resolve(dir).toLowerCase()) return { state: 'unsafe', why: 'The service file names a different data folder.' };
  if (m.account !== serviceAccount(sys)) return { state: 'unsafe', why: 'The service file names an unexpected account.' };
  if (sys === 'win32') {
    const [folder, marker] = await (o.acl ?? windowsAcl)([dir, file]);
    const why = !folder || !marker ? 'its permissions could not be read' : sddlProblem(folder) ?? sddlProblem(marker);
    if (why) return { state: 'unsafe', why: `The service folder ${dir} was not used because ${why}.` };
  } else {
    const uid = userId(serviceAccount(sys));
    const why = unixProblem(dir, uid, 1) ?? unixProblem(file, uid, 2);
    if (why) return { state: 'unsafe', why: `The service folder ${dir} was not used because ${why}.` };
  }
  return { state: 'ok', marker: { dataDir: dir, account: m.account, owners: Array.isArray(m.owners) ? m.owners.map(String) : [], installedAt: String(m.installedAt ?? '') } };
}

const same = (a: string, b: string, win: boolean) => win ? a.toLowerCase() === b.toLowerCase() : a === b;
const within = (parent: string, child: string, win: boolean) => {
  const rel = (win ? path.win32 : path.posix).relative(win ? parent.toLowerCase() : parent, win ? child.toLowerCase() : child);
  return rel === '' || (!rel.startsWith('..') && !(win ? path.win32 : path.posix).isAbsolute(rel));
};

/**
 * Folders the Atlas service is never given, whatever the owner answers: whole drives, the user folder
 * itself and the folder of all users, system folders, hidden settings folders, and Atlas's own data.
 * Answers a plain reason, or null when the folder may be offered.
 */
export function folderRefusal(folder: string, o: { sys?: Sys; home?: string; env?: NodeJS.ProcessEnv; dataDir?: string; usersRoot?: string } = {}): string | null {
  const sys = o.sys ?? SYS, win = sys === 'win32', P = win ? path.win32 : path.posix, env = o.env ?? process.env;
  if (typeof folder !== 'string' || !folder || folder.length > 1024 || /[\0\r\n]/.test(folder) || !P.isAbsolute(folder) || /^[\\/]{2}/.test(folder) || folder.split(/[\\/]/).includes('..')) return 'That is not a folder on this PC.';
  const f = P.resolve(folder);
  // The homes to protect: this account's own, and (for the service, whose own home is not the owner's)
  // whichever person's folder this one is inside, under the folder that holds every user's folder.
  const homes = [P.resolve(o.home ?? os.homedir())];
  const users = o.usersRoot ? P.resolve(o.usersRoot) : null;
  if (users && within(users, f, win) && !same(users, f, win)) homes.push(P.join(users, P.relative(users, f).split(P.sep)[0]));
  if (P.parse(f).root === f || (win && /^[a-z]:\\?$/i.test(f))) return 'A whole drive cannot be given to the Atlas service. Choose a folder inside it.';
  for (const home of homes) {
    if (same(f, home, win)) return 'A whole user folder cannot be given to the Atlas service. Choose a folder inside it.';
    if (same(f, P.dirname(home), win)) return 'That folder holds every user folder on this PC. Choose a folder of your own.';
  }
  const system = win
    ? [env.SystemRoot || env.windir || 'C:\\Windows', env.ProgramFiles || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env.ProgramData || 'C:\\ProgramData', ...homes.map(h => P.join(h, 'AppData'))]
    : ['/bin', '/sbin', '/usr', '/etc', '/boot', '/dev', '/proc', '/sys', '/lib', '/lib32', '/lib64', '/var', '/run', '/root', '/snap', '/opt', '/srv', '/System', '/Library', '/private', '/Applications', ...homes.map(h => P.join(h, 'Library'))];
  for (const s of system) if (within(P.resolve(s), f, win)) return 'That is a system folder. The Atlas service is never given system folders.';
  for (const home of homes) if (within(home, f, win) && P.relative(home, f).split(P.sep)[0].startsWith('.')) return 'That is a hidden settings folder, where programs keep keys and passwords. It cannot be given to the Atlas service.';
  if (o.dataDir && (within(P.resolve(o.dataDir), f, win) || within(f, P.resolve(o.dataDir), win))) return "That folder holds Atlas's own data. Choose a different folder.";
  return null;
}

/** The folder that holds every person's own folder: C:\\Users on Windows, /Users on a Mac, /home on Linux. */
export function usersRoot(sys: Sys = SYS, env: NodeJS.ProcessEnv = process.env): string {
  if (sys === 'win32') return path.win32.dirname(env.PUBLIC || path.win32.join((env.SystemDrive || 'C:') + '\\', 'Users', 'Public'));
  return sys === 'darwin' ? '/Users' : '/home';
}

/**
 * The commands that give the Atlas service one folder (and what is inside it). Run as the owner, never as
 * an administrator. Linux also needs the service to be allowed to pass through the folders above it
 * (without looking inside them); those are listed separately.
 */
export function grantCommands(folder: string, write: boolean, sys: Sys = SYS): { program: string; args: string[] }[] {
  if (sys === 'win32') return [{ program: winTool('icacls.exe'), args: [folder, '/grant', `${SERVICE.winAccount}:(OI)(CI)${write ? 'M' : 'RX'}`] }];
  if (sys === 'darwin') {
    const perms = (write ? 'list,add_file,search,add_subdirectory,delete_child,readattr,writeattr,readextattr,writeextattr,readsecurity,read,write,append,execute,delete' : 'list,search,readattr,readextattr,readsecurity,read,execute') + ',file_inherit,directory_inherit';
    return [{ program: 'chmod', args: ['-R', '+a', `user:${SERVICE.macUser} allow ${perms}`, folder] }];
  }
  const p = `u:${SERVICE.linuxUser}:${write ? 'rwX' : 'rX'}`;
  return [{ program: 'setfacl', args: ['-R', '-P', '-m', p, folder] }, { program: 'find', args: [folder, '-type', 'd', '-exec', 'setfacl', '-d', '-m', p, '{}', '+'] }];
}

/** Linux: folders above a workspace the service account would have to pass through, and cannot yet. */
export function passThroughNeeded(folder: string): string[] {
  const out: string[] = [];
  let cur = path.dirname(path.resolve(folder));
  for (;;) {
    try { const st = fs.statSync(cur); if (!(st.mode & 0o001)) out.push(cur); } catch { out.push(cur); }
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return out;
}

/**
 * Something that names one folder exactly: its real path, and the numbers the system uses for it.
 * born: when it was made, on Linux and macOS only. There a new folder often gets the file number of one just deleted, so the
 * number alone would let a folder made in its place pass for the old one. Where a disk does not keep this time it is 0, and says nothing.
 */
export type FolderId = { real: string; dev: string; ino: string; born?: string };

/** The same folder as before? (Device, file number and the time it was made on Linux and macOS; volume serial number and file index on Windows.) */
export function sameFolder(a: FolderId, real: string): boolean {
  try {
    const st = fs.statSync(real, { bigint: true });
    return st.isDirectory() && String(st.dev) === a.dev && String(st.ino) === a.ino && st.ino !== 0n && (a.born === undefined || String(st.birthtimeNs) === a.born);
  } catch { return false; }
}

/** Is any part of this path a link, junction or mount point (other than the drive or the top of the file system)? */
export function linkOnPath(p: string): string | null {
  const parts: string[] = [];
  let cur = path.resolve(p);
  for (;;) { const up = path.dirname(cur); if (up === cur) break; parts.unshift(cur); cur = up; }
  for (const part of parts) {
    try { if (fs.lstatSync(part).isSymbolicLink()) return part; } catch { return part; }
  }
  return null;
}

/**
 * Before the owner is asked about a folder: find the real folder behind the text the core sent, and refuse
 * unless the text already names it exactly (no links or junctions anywhere on the way), it is not one of
 * the folders that are never shared, and it can be told apart from any other folder. The question then shows
 * the real path, and the grant goes to exactly that folder.
 */
export function prepareGrant(text: string, o: { sys?: Sys; dataDir?: string } = {}): { ok: true; id: FolderId; through: string[] } | { ok: false; message: string } {
  const sys = o.sys ?? SYS, win = sys === 'win32';
  if (typeof text !== 'string' || !text || text.length > 1024 || /[\0\r\n]/.test(text) || !path.isAbsolute(text)) return { ok: false, message: 'That is not a folder on this PC.' };
  let real: string;
  try { real = fs.realpathSync.native(text); } catch { return { ok: false, message: `The folder ${text} was not found.` }; }
  const given = path.resolve(text);
  // Windows ignores capitals in names, so only those may differ; anything else means the text is not the real folder.
  if (win ? given.toLowerCase() !== real.toLowerCase() : given !== real) return { ok: false, message: `The folder ${text} is really ${real}, through a link or a shortcut. Atlas only shares a folder named exactly as it is. Add the real folder as the workspace instead.` };
  const link = linkOnPath(real);
  if (link) return { ok: false, message: `The way to ${real} goes through a link or junction (${link}). Atlas does not share such folders. Add the real folder as the workspace instead.` };
  const no = folderRefusal(real, { sys, dataDir: o.dataDir, usersRoot: usersRoot(sys) });
  if (no) return { ok: false, message: no };
  let st: fs.BigIntStats;
  try { st = fs.statSync(real, { bigint: true }); } catch { return { ok: false, message: `The folder ${real} cannot be checked.` }; }
  if (!st.isDirectory() || st.ino === 0n) return { ok: false, message: `${real} is not a folder Atlas can tell apart from others, so it is not shared.` };
  return { ok: true, id: { real, dev: String(st.dev), ino: String(st.ino), ...(win ? {} : { born: String(st.birthtimeNs) }) }, through: sys === 'linux' ? passThroughNeeded(real) : [] };
}

/** Linux: the plain sentence the owner must read before the service is let through the folders above a workspace. */
export function passThroughWords(through: string[]): string {
  if (!through.length) return '';
  return `To reach it, the Atlas service must also be let through ${through.length === 1 ? 'the folder' : 'these folders'} above it: ${through.join(', ')}. It cannot list ${through.length === 1 ? 'that folder' : 'them'}, but it can then open, by name, any file in ${through.length === 1 ? 'it' : 'them'} that every account on this PC may read. Keeping folders for the service outside your home folder avoids this.`;
}

/** Gives the Atlas service one folder, after the owner said yes to exactly this folder. Answers what happened, in plain words. */
export async function grantFolder(id: FolderId, write: boolean, o: { sys?: Sys; dataDir?: string } = {}): Promise<{ ok: boolean; message: string }> {
  const sys = o.sys ?? SYS;
  const real = id.real;
  // Checked again just before: still the very same folder, still no link on the way, still allowed.
  const again = prepareGrant(real, { sys, dataDir: o.dataDir });
  if (!again.ok) return { ok: false, message: again.message };
  if (!sameFolder(id, real) || again.id.real !== real) return { ok: false, message: `The folder ${real} changed while you were being asked, so nothing was shared. Try again.` };
  const steps = grantCommands(real, write, sys);
  const typed = (s: { program: string; args: string[] }) => [s.program, ...s.args].map(a => /[\s"'$`\\]/.test(a) ? `'${a.replace(/'/g, "'\\''")}'` : a).join(' ');
  if (sys === 'linux') {
    const which = await run('setfacl', ['--version']);
    if (which.code !== 0) {
      const through = again.through.map(up => typed({ program: 'setfacl', args: ['-m', `u:${SERVICE.linuxUser}:x`, up] }));
      return { ok: false, message: 'The setfacl program is not installed, so Atlas cannot do this for you. Install the "acl" package, or run these commands yourself'
        + (through.length ? ' (the first ones let the service pass through the folders above, without looking inside them; a folder you do not own needs sudo in front)' : '') + ':\n\n' + [...through, ...steps.map(typed)].join('\n') };
    }
    for (const up of again.through) {
      const r = await run('setfacl', ['-m', `u:${SERVICE.linuxUser}:x`, up]);
      if (r.code !== 0) return { ok: false, message: `The Atlas service cannot pass through the folder ${up}, and Atlas could not allow it. Run this yourself (it lets the service pass through, not look inside):\n\nsudo setfacl -m u:${SERVICE.linuxUser}:x '${up}'` };
    }
  }
  for (const s of steps) {
    // Windows: the folder is held open (so it cannot be renamed or replaced) and checked to be the same one while it is shared.
    // Linux and macOS: the commands act on the path just after the identity check (a few milliseconds).
    const r = sys === 'win32' ? await runOnHeldFolder(id, s.program, s.args).then(x => ({ code: x.code, out: x.out, err: '' })) : await run(s.program, s.args, 120000);
    if (r.code !== 0) {
      const why = /NOT-SAME|IS-LINK|NOT-OPENED|NO-INFO/.test(r.out) ? `The folder ${real} changed or could not be held while it was being shared, so nothing was shared. Try again.` : `That did not work: ${(r.err || r.out).trim().slice(0, 300)}`;
      return { ok: false, message: `${why}\n\nThe command was:\n${typed(s)}` };
    }
  }
  return { ok: true, message: `The Atlas service may now ${write ? 'read and change' : 'read'} files in ${real}.` };
}

// ---------- the data folder of the background service, when it is set up

/** What a previous Atlas service install leaves at the top of its data folder. Anything else means someone else put it there. */
export const DATA_FILES = new Set(['token', 'runtime.json', 'service.json', 'atlas.db', 'atlas.db-shm', 'atlas.db-wal', 'atlas.db-journal', 'core.lock', 'engine-key',
  'engines-running.json', '.private', 'catalog.json', 'downloads.json', 'connector-keys.json', 'home-keys.json', 'paper-keys.json', 'connector-signins.json', 'chatgpt-signin.json', 'online-keys.json', 'flows.json', 'pool-keys.json', 'matrix.json', 'chat-keys.json', 'chat-apps.json', 'reset-pin', 'reset-pin.txt']);
export const DATA_FOLDERS = new Set(['engines', 'models', 'spaces', 'logs', 'connectors', 'workspace-kept', 'codemap', 'confine', 'cache', 'helpers', 'grok']);
const DATA_TEMP = /^(?:[\w.-]+\.\d+\.tmp|acl-\d+\.tmp|service\.json\.tmp)$/;

/** The top of an existing data folder: only what Atlas leaves, each a plain file or folder, never a link. */
export function dataContentsProblem(dir: string): string | null {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return 'what is in it could not be read'; }
  for (const n of names) {
    let st: fs.Stats;
    try { st = fs.lstatSync(path.join(dir, n)); } catch { return `"${n}" in it could not be checked`; }
    if (st.isSymbolicLink()) return `"${n}" in it is a link or junction`;
    if (DATA_FOLDERS.has(n)) { if (!st.isDirectory()) return `"${n}" in it is not a folder`; continue; }
    if (DATA_FILES.has(n) || DATA_TEMP.test(n)) { if (!st.isFile()) return `"${n}" in it is not a plain file`; continue; }
    return `it holds "${n}", which an Atlas service does not make`;
  }
  return null;
}

const WELL: Record<string, string> = { SY: 'S-1-5-18', BA: 'S-1-5-32-544', WD: 'S-1-1-0', AU: 'S-1-5-11', BU: 'S-1-5-32-545', CO: 'S-1-3-0', OW: 'S-1-3-4', IU: 'S-1-5-4' };
const sidOf = (s: string) => (WELL[s.toUpperCase()] ?? s).toUpperCase();

/** Windows: the permission list that replaces everything on a fresh data folder. */
export function windowsDataSddl(svcSid: string, ownerSid: string): string {
  return `O:BAD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;${svcSid})(A;;RC;;;${ownerSid})`;
}
/** Windows: the permission list of the service file: the service and the owner may read it, nobody else but the system and administrators. */
export function windowsMarkerSddl(svcSid: string, ownerSid: string): string {
  return `O:BAD:PAI(A;;FA;;;SY)(A;;FA;;;BA)(A;;FR;;;${svcSid})(A;;FR;;;${ownerSid})`;
}

function parseAcl(sddl: string): { owner: string; protectedList: boolean; aces: string[] } | null {
  const owner = /O:([A-Z]{2}|S-1-[\d-]+)/i.exec(sddl);
  const d = /D:([A-Z]*)((?:\([^)]*\))*)/i.exec(sddl);
  if (!owner || !d) return null;
  const aces: string[] = [];
  for (const ace of d[2].match(/\([^)]*\)/g) ?? []) {
    const f = ace.slice(1, -1).split(';');
    if (f.length < 6) return null;
    const mask = rightsMask(f[2]);
    if (mask === null) return null;
    const flags = (f[1].match(/../g) ?? []).map(x => x.toUpperCase()).sort().join('');
    aces.push(`${f[0].toUpperCase()};${flags};${mask >>> 0};${sidOf(f[5])}`);
  }
  return { owner: sidOf(owner[1]), protectedList: /P/i.test(d[1]), aces: aces.sort() };
}

/** Is a permission list read back from Windows exactly the one that was set (same owner, protected, the same entries and nothing else)? */
export function sameAcl(actual: string, expected: string): boolean {
  const a = parseAcl(actual), e = parseAcl(expected);
  if (!a || !e) return false;
  return a.owner === e.owner && a.protectedList === e.protectedList && a.aces.length === e.aces.length && a.aces.every((x, i) => x === e.aces[i]);
}

/**
 * Windows: an existing data folder may only be used again when it is owned by the system, administrators or the
 * service, and nobody else has any entry at all in its permission list, except the owner's right to read it.
 */
export function dataAclProblem(sddl: string, svcSid: string, ownerSid: string): string | null {
  const a = parseAcl(sddl);
  if (!a) return 'its permissions could not be read';
  const keep = new Set(['S-1-5-18', 'S-1-5-32-544', svcSid.toUpperCase()]);
  if (!keep.has(a.owner)) return 'it is owned by an account that is not the system, the administrators or the Atlas service';
  for (const ace of a.aces) {
    const [type, , mask, sid] = ace.split(';');
    if (keep.has(sid)) continue;
    if (sid === ownerSid.toUpperCase() && type === 'A' && (Number(mask) & WRITE) === 0) continue;
    return `the account ${sid} has an entry in its permission list`;
  }
  return null;
}

/** Windows: replaces the whole permission list of one file or folder, then answers it as read back. */
export async function setExactAcl(p: string, sddl: string, isDir = true): Promise<string> {
  // Only the right to change permissions is needed (the item is never opened for anything else), then they are read back.
  const script = "$ErrorActionPreference='Stop'; $parts = [System.Security.AccessControl.AccessControlSections]'Owner,Access'; "
    + "if ($env:ATLAS_ACL_DIR -eq '1') { $s = New-Object System.Security.AccessControl.DirectorySecurity; $s.SetSecurityDescriptorSddlForm($env:ATLAS_ACL_SDDL, $parts); [System.IO.Directory]::SetAccessControl($env:ATLAS_ACL_PATH, $s) } "
    + "else { $s = New-Object System.Security.AccessControl.FileSecurity; $s.SetSecurityDescriptorSddlForm($env:ATLAS_ACL_SDDL, $parts); [System.IO.File]::SetAccessControl($env:ATLAS_ACL_PATH, $s) }; "
    + "(Get-Acl -LiteralPath $env:ATLAS_ACL_PATH).Sddl";
  return new Promise(resolve => execFile(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 30000, encoding: 'utf8', env: { ...process.env, ATLAS_ACL_PATH: p, ATLAS_ACL_SDDL: sddl, ATLAS_ACL_DIR: isDir ? '1' : '0' } },
    (e, out) => resolve(e ? '' : String(out ?? '').trim().split(/\r?\n/).pop() ?? '')));
}

/** Windows: the permission lists of many files and folders at once, in the same order (empty text for one that could not be read). */
export async function windowsAclMany(paths: string[]): Promise<string[]> {
  if (!paths.length) return [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-acl-'));
  const list = path.join(tmp, 'list.txt');
  try {
    fs.writeFileSync(list, paths.join('\r\n'), 'utf8');
    const r = await run(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command',
      "Get-Content -LiteralPath $env:ATLAS_LIST -Encoding UTF8 | ForEach-Object { try { (Get-Acl -LiteralPath $_ -ErrorAction Stop).Sddl } catch { '-' } }"], 600000, { ATLAS_LIST: list });
    const lines = r.out.split(/\r?\n/).filter(Boolean);
    return paths.map((_, i) => lines[i] && lines[i] !== '-' ? lines[i] : '');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

function nameOf(file: string, id: number): string | null {
  try { for (const line of fs.readFileSync(file, 'utf8').split('\n')) { const f = line.split(':'); if (f[2] === String(id)) return f[0]; } } catch { /* none */ }
  return null;
}

/** Every item inside a folder, at every level, never following a link; past the limit the answer is a refusal. */
export function walkInside(dir: string, cap = 100000): { items: string[] } | { problem: string } {
  const items: string[] = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop()!;
    let names: string[];
    try { names = fs.readdirSync(d); } catch { return { problem: `${path.relative(dir, d) || 'it'} could not be read` }; }
    for (const n of names) {
      const p = path.join(d, n);
      if (items.length >= cap) return { problem: `it holds more than ${cap} files and folders, so it could not all be checked` };
      let st: fs.Stats;
      try { st = fs.lstatSync(p); } catch { return { problem: `"${path.relative(dir, p)}" in it could not be checked` }; }
      if (st.isSymbolicLink()) return { problem: `"${path.relative(dir, p)}" in it is a link or junction` };
      if (!st.isFile() && !st.isDirectory()) return { problem: `"${path.relative(dir, p)}" in it is not a plain file or folder` };
      items.push(p);
      if (st.isDirectory()) stack.push(p);
    }
  }
  return { items };
}

/**
 * An existing data folder is used again only if no ordinary account could have made it or put anything in it:
 * the folder and every item inside it, at every level, must belong to the system, administrators or the service,
 * with no permission for anyone else (the owner may only read), and nothing may be a link or junction.
 * Answers a plain reason to refuse, or null. Nothing is changed.
 */
export async function existingDataProblem(dir: string, o: { sys?: Sys; svcSid?: string; ownerSid?: string; serviceUid?: number | null; ownersGid?: number | null; acl?: (p: string[]) => Promise<string[]>; cap?: number } = {}): Promise<string | null> {
  const sys = o.sys ?? SYS;
  let st: fs.Stats;
  try { st = fs.lstatSync(dir); } catch { return 'it could not be checked'; }
  if (st.isSymbolicLink()) return 'it is a link or junction to somewhere else';
  if (!st.isDirectory()) return 'it is not a folder';
  try { const real = fs.realpathSync.native(dir); if (sys === 'win32' ? real.toLowerCase() !== path.resolve(dir).toLowerCase() : real !== path.resolve(dir)) return 'it leads somewhere else'; } catch { return 'it could not be checked'; }
  const top = dataContentsProblem(dir);
  if (top) return top;
  const walked = walkInside(dir, o.cap);
  if ('problem' in walked) return walked.problem;
  const label = (p: string) => p === dir ? 'it' : `"${path.relative(dir, p)}" in it`;
  if (sys === 'win32') {
    const all = [dir, ...walked.items];
    const acls = await (o.acl ?? windowsAclMany)(all);
    for (let i = 0; i < all.length; i++) {
      const why = acls[i] ? dataAclProblem(acls[i], o.svcSid ?? serviceSid(SERVICE.name), o.ownerSid ?? '') : 'its permissions could not be read';
      if (why) return all[i] === dir ? why : `${label(all[i])}: ${why}`;
    }
    return null;
  }
  const up = unixProblem(path.dirname(path.resolve(dir)), null, 0);
  if (up) return `the folder above it is not safe: ${up}`;
  // Owned by the system administrator or the service; an earlier service's account that no longer exists counts as the service.
  const uidOk = (uid: number) => uid === 0 || (o.serviceUid != null && uid === o.serviceUid) || (uid < 1000 && nameOf('/etc/passwd', uid) === null);
  const gidOk = (gid: number) => gid === 0 || (o.ownersGid != null && gid === o.ownersGid) || nameOf('/etc/group', gid) === null;
  if (!uidOk(st.uid)) return 'it is owned by an account that is not the system administrator or the Atlas service';
  if ((st.mode & 0o077) & ~0o010) return 'other accounts on this PC have rights to it';
  for (const p of walked.items) {
    const s2 = fs.lstatSync(p);
    if (!uidOk(s2.uid)) return `${label(p)} belongs to another account`;
    if (s2.mode & 0o027) return `${label(p)}: other accounts on this PC have rights to it`;
    if ((s2.mode & 0o050) && !gidOk(s2.gid)) return `${label(p)}: another group may read it`;
  }
  return null;
}

/**
 * Windows: makes a folder with its complete permission list in the same step, so there is no moment in which
 * it has any other permissions. Fails if anything is already there. Answers the list as read back, or a reason.
 */
export async function makeFolderWithAcl(p: string, sddl: string): Promise<{ ok: true; sddl: string } | { ok: false; why: string }> {
  const script = WIN_HELPER + "$r = [AtlasWin]::MakeFolder($env:ATLAS_PATH, $env:ATLAS_SDDL); if ($r -ne 0) { 'FAILED ' + $r; exit 1 }; (Get-Acl -LiteralPath $env:ATLAS_PATH).Sddl";
  const r = await run(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', script], 120000, { ATLAS_PATH: p, ATLAS_SDDL: sddl });
  const last = r.out.trim().split(/\r?\n/).pop() ?? '';
  if (r.code !== 0 || !last.startsWith('O:')) return { ok: false, why: /FAILED 183/.test(r.out) ? 'something is already there' : `Windows said: ${(r.out + r.err).trim().slice(0, 300)}` };
  return { ok: true, sddl: last };
}

/**
 * After a failed install: a data folder this run made is removed if it still holds only what this run put in it;
 * otherwise it is renamed to a clearly marked "untrusted" name, so that no later install would trust it.
 */
export function undoNewFolder(dir: string, made: string[]): { how: 'removed' | 'renamed' | 'left'; where: string } {
  try {
    const names = fs.readdirSync(dir);
    if (names.every(n => made.includes(n))) {
      for (const n of names) { const st = fs.lstatSync(path.join(dir, n)); if (!st.isFile() || st.isSymbolicLink()) throw new Error('not ours'); }
      for (const n of names) fs.unlinkSync(path.join(dir, n));
      fs.rmdirSync(dir);
      return { how: 'removed', where: dir };
    }
  } catch { /* renamed below */ }
  const to = `${dir} (untrusted ${new Date().toISOString().replace(/[:.]/g, '-')})`;
  try { fs.renameSync(dir, to); return { how: 'renamed', where: to }; } catch { return { how: 'left', where: dir }; }
}

/** Windows, small native helpers compiled by PowerShell itself from this text (nothing is downloaded). */
const WIN_HELPER = `Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices; using System.Diagnostics; using Microsoft.Win32.SafeHandles;
public static class AtlasWin {
  [StructLayout(LayoutKind.Sequential)] struct SA { public int n; public IntPtr sd; public int inherit; }
  [StructLayout(LayoutKind.Sequential)] public struct INFO { public uint attr; public uint c1, c2, a1, a2, w1, w2; public uint vol; public uint sizeHi, sizeLo, links, idxHi, idxLo; }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptorW(string s, uint rev, out IntPtr sd, IntPtr size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateDirectoryW(string p, ref SA sa);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern SafeFileHandle CreateFileW(string n, uint access, uint share, IntPtr sa, uint disp, uint flags, IntPtr t);
  [DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetFileInformationByHandle(SafeFileHandle h, out INFO i);
  public static int MakeFolder(string p, string sddl) {
    IntPtr sd; if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(sddl, 1, out sd, IntPtr.Zero)) return Marshal.GetLastWin32Error();
    try { SA sa = new SA(); sa.n = Marshal.SizeOf(typeof(SA)); sa.sd = sd; return CreateDirectoryW(p, ref sa) ? 0 : Marshal.GetLastWin32Error(); } finally { LocalFree(sd); }
  }
}
"@; `;

/**
 * Windows: runs one program on a folder while holding it open so that it cannot be renamed, moved or replaced,
 * after checking that the open folder is exactly the expected one (volume serial number and file index).
 */
export async function runOnHeldFolder(id: FolderId, program: string, args: string[]): Promise<{ code: number; out: string }> {
  const script = WIN_HELPER
    // Reading its list is asked for, so that the sharing rules apply; rename and delete are not shared, so they are refused meanwhile.
    + "$h = [AtlasWin]::CreateFileW($env:ATLAS_PATH, 0x81, 3, [IntPtr]::Zero, 3, 0x02200000, [IntPtr]::Zero); if ($h.IsInvalid) { 'NOT-OPENED'; exit 90 }; "
    + "try { $i = New-Object AtlasWin+INFO; if (-not [AtlasWin]::GetFileInformationByHandle($h, [ref]$i)) { 'NO-INFO'; exit 91 }; "
    + "if ($i.attr -band 0x400) { 'IS-LINK'; exit 92 }; $idx = ([uint64]$i.idxHi -shl 32) -bor [uint64]$i.idxLo; "
    + "if ([string]$i.vol -ne $env:ATLAS_DEV -or [string]$idx -ne $env:ATLAS_INO) { 'NOT-SAME'; exit 93 }; "
    + "$a = $env:ATLAS_ARGS | ConvertFrom-Json; & $env:ATLAS_PROGRAM @a; exit $LASTEXITCODE } finally { $h.Dispose() }";
  const r = await run(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', script], 300000, { ATLAS_PATH: id.real, ATLAS_DEV: id.dev, ATLAS_INO: id.ino, ATLAS_PROGRAM: program, ATLAS_ARGS: JSON.stringify(args) });
  return { code: r.code, out: (r.out + r.err).trim() };
}

// ---------- the program the background service runs

/** Everything the service loads: the folders and files under the program folder it runs from. */
export function programRoots(program = PROGRAM_DIR): { path: string; whole: boolean }[] {
  const roots = [{ path: program, whole: false }, { path: path.join(program, 'package.json'), whole: false }];
  for (const d of ['src', path.join('tools', 'service'), path.join('tools', 'confine'), path.join('tools', 'card'), 'node_modules', 'engines']) {
    const p = path.join(program, d);
    if (fs.existsSync(p)) roots.push({ path: p, whole: true });
  }
  return roots;
}

/**
 * Lists every file and folder the service would load, up to a limit; past the limit the answer is a refusal,
 * never a partial list. On Windows any link or junction is refused; on Linux and macOS a link is allowed only
 * when it stays inside the program folder (packages use such links), and what it points to is checked anyway.
 */
export function programTree(roots: { path: string; whole: boolean }[], o: { sys?: Sys; cap?: number; inside?: string } = {}): { items: string[] } | { problem: string } {
  const sys = o.sys ?? SYS, cap = o.cap ?? 50000, inside = o.inside ?? PROGRAM_DIR;
  const items: string[] = [];
  const stack = roots.map(r => ({ p: r.path, whole: r.whole }));
  while (stack.length) {
    const { p, whole } = stack.pop()!;
    if (items.length >= cap) return { problem: `the Atlas program has more than ${cap} files and folders, so it could not all be checked` };
    let st: fs.Stats;
    try { st = fs.lstatSync(p); } catch { return { problem: `${p} could not be checked` }; }
    items.push(p);
    if (st.isSymbolicLink()) {
      if (sys === 'win32') return { problem: `${p} is a link or junction, which could lead the service to run something else` };
      let target: string;
      try { target = fs.realpathSync(p); } catch { return { problem: `${p} is a link that leads nowhere` }; }
      const rel = path.relative(fs.realpathSync(inside), target);
      if (rel.startsWith('..') || path.isAbsolute(rel)) return { problem: `${p} is a link that leads outside the Atlas program folder` };
      continue;
    }
    if (whole && st.isDirectory()) {
      let names: string[];
      try { names = fs.readdirSync(p); } catch { return { problem: `${p} could not be read` }; }
      for (const n of names) stack.push({ p: path.join(p, n), whole: true });
    }
  }
  return { items };
}
