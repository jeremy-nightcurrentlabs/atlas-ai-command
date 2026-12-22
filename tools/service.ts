// Sets up, checks or removes "Atlas as a background service under its own account".
//
//   npm run service -- status              (anyone)
//   npm run service -- install [--owner <account>]   (administrator or root, once)
//   npm run service -- remove              (administrator or root)
//
// The service runs from the moment the computer starts, before anyone signs in, under an account that
// cannot read your own files. Your own account may read exactly two files in its data folder (the
// sign-in key and the address), so the desktop app can open its screens. This tool only ever touches
// its own service, its own account and group, and its own folders. See docs/STARTUP.md.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import {
  SYS, SERVICE, PROGRAM_DIR, CORE_SCRIPT, serviceDataDir, serviceAccount, serviceSid, readMarker, windowsAcl, sddlProblem,
  windowsTrusted, unixProblem, winTool, POWERSHELL, systemdUnit, launchDaemonPlist, windowsServiceConf, winQuote, type ServicePlan,
} from '../src/core/startup.ts';

const say = (...lines: string[]) => { for (const l of lines) console.log(l); };
const args = process.argv.slice(2);
const action = args[0] ?? 'status';
const ownerArg = (() => { const i = args.indexOf('--owner'); return i >= 0 ? args[i + 1] ?? '' : ''; })();

type Ran = { code: number; out: string; err: string };
function run(program: string, list: string[], o: { timeout?: number; env?: NodeJS.ProcessEnv } = {}): Promise<Ran> {
  return new Promise(resolve => execFile(program, list, { windowsHide: true, timeout: o.timeout ?? 60000, encoding: 'utf8', env: o.env ?? process.env, maxBuffer: 8 << 20 },
    (e, out, err) => resolve({ code: e ? (typeof (e as any).code === 'number' ? (e as any).code : 1) : 0, out: String(out ?? ''), err: String(err ?? '') })));
}
async function must(program: string, list: string[], what: string, o: { timeout?: number } = {}): Promise<Ran> {
  const r = await run(program, list, o);
  if (r.code !== 0) throw new Error(`${what} did not work (${program} said: ${(r.err || r.out).trim().slice(0, 400) || 'code ' + r.code}).`);
  return r;
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const DATA = serviceDataDir();
const MARKER = path.join(DATA, SERVICE.marker);
const done: string[] = [];
const did = (s: string) => { done.push(s); say('  - ' + s); };

// ---------- who is running this

async function isAdmin(): Promise<boolean> {
  if (SYS !== 'win32') return process.getuid?.() === 0;
  // High (S-1-16-12288) or System (S-1-16-16384) integrity means "run as administrator".
  const r = await run(winTool('whoami.exe'), ['/groups', '/fo', 'csv', '/nh']);
  return /S-1-16-(12288|16384)/.test(r.out);
}

function howToBeAdmin(): void {
  const cmd = `npm run service -- ${args.join(' ')}`.trim();
  if (SYS === 'win32') {
    say('', 'This needs administrator rights, and this window does not have them. Nothing was changed.', '',
      'To do it:',
      '  1. Open the Start menu and type: PowerShell',
      '  2. Right-click "Windows PowerShell" and choose "Run as administrator". Say Yes when Windows asks.',
      '  3. In that window, type these two lines, pressing Enter after each:',
      `       cd ${winQuote(PROGRAM_DIR)}`,
      `       ${cmd}`, '');
  } else {
    say('', 'This needs administrator (root) rights. Nothing was changed.', '',
      'To do it, run this in a terminal (it will ask for your password):',
      `  cd '${PROGRAM_DIR.replace(/'/g, "'\\''")}' && sudo env "PATH=$PATH" ${cmd}`, '');
  }
}

// ---------- Windows

const WIN_SERVICE_DIR = path.win32.join(process.env.ProgramFiles || 'C:\\Program Files', 'Atlas AI Command Service');
const WIN_EXE = path.win32.join(WIN_SERVICE_DIR, 'AtlasService.exe');
const WIN_CONF = path.win32.join(WIN_SERVICE_DIR, 'AtlasService.conf');
const SVC_SID = serviceSid(SERVICE.name);
const CSC = path.win32.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

async function winState(): Promise<'missing' | string> {
  const r = await run(winTool('sc.exe'), ['query', SERVICE.name]);
  if (r.code === 1060 || /1060/.test(r.out) && !/STATE/.test(r.out)) return 'missing';
  const m = /STATE\s*:\s*\d+\s+(\w+)/.exec(r.out);
  return m ? m[1].toLowerCase() : r.code === 0 ? 'unknown' : 'missing';
}

async function winMe(): Promise<{ name: string; sid: string }> {
  const r = await must(winTool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], 'Finding your account');
  const m = /"([^"]+)","(S-1-[\d-]+)"/.exec(r.out);
  if (!m) throw new Error('Your account could not be found.');
  return { name: m[1], sid: m[2] };
}

async function winSidOf(account: string): Promise<string> {
  if (/^S-1-[\d-]+$/.test(account)) return account;
  const r = await run(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command',
    '(New-Object System.Security.Principal.NTAccount($env:ATLAS_WHO)).Translate([System.Security.Principal.SecurityIdentifier]).Value'],
    { env: { ...process.env, ATLAS_WHO: account } });
  const sid = r.out.trim();
  if (r.code !== 0 || !/^S-1-[\d-]+$/.test(sid)) throw new Error(`There is no account called "${account}" on this PC.`);
  return sid;
}

/** Only a real person's account may be an owner: never a group such as Everyone or Users, nor the guest account. */
async function isPerson(sid: string, me: string): Promise<boolean> {
  if (!/^S-1-(5-21|12-1)(-\d+)+$/.test(sid) || /-(501|503|504)$/.test(sid)) return false;
  if (sid === me) return true;
  const r = await run(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', "@(Get-CimInstance Win32_UserAccount -Filter \"SID='$env:ATLAS_WHO'\").Count"], { env: { ...process.env, ATLAS_WHO: sid } });
  return r.code === 0 && Number(r.out.trim()) > 0;
}

async function winProgramProblem(ownerSid: string): Promise<string | null> {
  const items = [PROGRAM_DIR, path.join(PROGRAM_DIR, 'src'), path.join(PROGRAM_DIR, 'src', 'core'), CORE_SCRIPT, path.dirname(process.execPath), process.execPath];
  const acls = await windowsAcl(items);
  // The owner may change their own program; so may the system and administrators. "Creator owner" only matters if someone else can create files.
  const trusted = [...windowsTrusted(), ownerSid, 'CO'];
  for (let i = 0; i < items.length; i++) {
    const why = acls[i] ? sddlProblem(acls[i], trusted) : 'its permissions could not be read';
    if (why) return `${items[i]}: ${why}`;
  }
  return null;
}

async function winInstall() {
  if ((await winState()) !== 'missing') { say('The Atlas service is already set up. To set it up again, run "npm run service -- remove" first (your data is kept).'); process.exitCode = 1; return; }
  const me = await winMe();
  const ownerSid = ownerArg ? await winSidOf(ownerArg) : me.sid;
  if (!(await isPerson(ownerSid, me.sid))) throw new Error('The owner must be one person\'s own account, not a group such as Everyone or Users.');
  if (!fs.existsSync(CSC)) throw new Error(`The C# compiler that is part of Windows was not found at ${CSC}. It is needed to build the small service program.`);
  const bad = await winProgramProblem(ownerSid);
  if (bad) {
    say('', 'The service was NOT set up, because another account on this PC could change the Atlas program, and the service would then run their changes:', `  ${bad}`, '',
      'To make the Atlas folder private to you, the system and administrators, run this in this administrator window, then run the install again:',
      `  icacls ${winQuote(PROGRAM_DIR)} /inheritance:r /grant:r "*${ownerSid}:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F"`, '',
      'If the problem is with Node.js itself, install Node.js for all users (it then goes in Program Files).', '');
    process.exitCode = 1; return;
  }
  const plan: ServicePlan = { node: process.execPath, script: CORE_SCRIPT, program: PROGRAM_DIR, dataDir: DATA, account: SERVICE.winAccount, owners: [ownerSid], runAsNode: !!process.versions.electron };
  say('Setting up the Atlas background service:');
  try {
    // 1. The service program, built here from tools/service/AtlasService.cs, in a folder only administrators can change.
    fs.mkdirSync(WIN_SERVICE_DIR, { recursive: true });
    const [dirAcl] = await windowsAcl([WIN_SERVICE_DIR]);
    const dirBad = dirAcl ? sddlProblem(dirAcl, [...windowsTrusted(), 'CO']) : 'its permissions could not be read';
    if (dirBad) throw new Error(`The folder ${WIN_SERVICE_DIR} is not safe: ${dirBad}.`);
    await must(CSC, ['/nologo', '/target:exe', '/optimize+', '/r:System.ServiceProcess.dll', `/out:${WIN_EXE}`, path.join(PROGRAM_DIR, 'tools', 'service', 'AtlasService.cs')], 'Building the service program', { timeout: 120000 });
    fs.writeFileSync(WIN_CONF, windowsServiceConf(plan), 'utf8');
    await must(WIN_EXE, ['--check'], 'Checking the service program');
    did(`Built the service program in ${WIN_SERVICE_DIR}`);

    // 2. The service itself, under its own built-in account (no password, nobody new on the sign-in screen).
    await must(winTool('sc.exe'), ['create', SERVICE.name, 'binPath=', winQuote(WIN_EXE), 'start=', 'delayed-auto', 'obj=', SERVICE.winAccount, 'DisplayName=', SERVICE.display], 'Registering the service');
    await must(winTool('sc.exe'), ['sidtype', SERVICE.name, 'unrestricted'], 'Giving the service its own account');
    await run(winTool('sc.exe'), ['description', SERVICE.name, 'Runs Atlas AI Command in the background, under its own account, from the moment the computer starts.']);
    await run(winTool('sc.exe'), ['failure', SERVICE.name, 'reset=', '3600', 'actions=', 'restart/60000/restart/60000//']);
    did(`Registered the service "${SERVICE.display}" (${SERVICE.name}), running as ${SERVICE.winAccount}, starting with the computer`);

    // 3. The shared data folder: owned by administrators; only the system, administrators and the service may change it.
    //    The owner may read its permissions (so the desktop app can check them) and, below, two files.
    fs.mkdirSync(DATA, { recursive: true });
    await must(winTool('icacls.exe'), [DATA, '/setowner', '*S-1-5-32-544', '/T', '/C', '/Q'], 'Making administrators the owner of the data folder');
    await must(winTool('icacls.exe'), [DATA, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '/grant:r', '*S-1-5-32-544:(OI)(CI)F', '/grant:r', `*${SVC_SID}:(OI)(CI)M`, '/grant:r', `*${ownerSid}:(RC)`], 'Locking down the data folder');
    if (fs.readdirSync(DATA).length) await run(winTool('icacls.exe'), [path.join(DATA, '*'), '/reset', '/T', '/C', '/Q']);   // anything already inside takes the folder's permissions
    did(`Made the data folder ${DATA}; only the system, administrators and the service can change it`);

    // 4. The service may read (not change) the Atlas program.
    await must(winTool('icacls.exe'), [PROGRAM_DIR, '/grant', `*${SVC_SID}:(OI)(CI)RX`], 'Letting the service read the Atlas program');
    did(`Let the service read (not change) the Atlas program in ${PROGRAM_DIR}`);

    // 5. The marker that tells the desktop app to use the service. Owned by administrators; the owner may read it.
    writeMarker([ownerSid]);
    await must(winTool('icacls.exe'), [MARKER, '/setowner', '*S-1-5-32-544', '/Q'], 'Setting the owner of the service file');
    await must(winTool('icacls.exe'), [MARKER, '/grant', `*${ownerSid}:(R)`], 'Letting you read the service file');
    did(`Wrote ${MARKER}, which tells the desktop app to use the service`);

    await must(winTool('sc.exe'), ['start', SERVICE.name], 'Starting the service');
    did('Started the service');
  } catch (e) {
    say('', 'Something went wrong: ' + (e as Error).message, 'Undoing what was done so far...');
    await winRemove(true);
    process.exitCode = 1; return;
  }
  await waitForCore();
  say('', `Done. ${owners([ownerSid])} can now use Atlas through the desktop app; it attaches to the service by itself.`,
    'Folders you work in must be shared with the service: the desktop app asks you about each one.', 'To undo all of this: npm run service -- remove (in an administrator window).');
}

async function winRemove(quiet = false) {
  if (!quiet) say('Removing the Atlas background service:');
  const state = await winState();
  if (state !== 'missing') {
    if (state !== 'stopped') {
      await run(winTool('sc.exe'), ['stop', SERVICE.name]);
      for (let i = 0; i < 90 && (await winState()) !== 'stopped'; i++) await sleep(500);
    }
    await must(winTool('sc.exe'), ['delete', SERVICE.name], 'Removing the service');
    did('Stopped and removed the service');
  }
  let program = PROGRAM_DIR;
  try { program = /^program=(.*)$/m.exec(fs.readFileSync(WIN_CONF, 'utf8'))?.[1].trim() || PROGRAM_DIR; } catch { /* not there */ }
  const r = await run(winTool('icacls.exe'), [program, '/remove', `*${SVC_SID}`]);
  if (r.code === 0) did(`Took back the service's permission to read ${program}`);
  if (fs.existsSync(WIN_SERVICE_DIR)) { fs.rmSync(WIN_SERVICE_DIR, { recursive: true, force: true }); did(`Deleted ${WIN_SERVICE_DIR}`); }
  if (fs.existsSync(MARKER)) { fs.rmSync(MARKER, { force: true }); did(`Deleted ${MARKER}; the desktop app goes back to running Atlas itself`); }
  if (!quiet) say('', `Your Atlas data was kept in ${DATA}. Delete that folder yourself if you no longer want it.`,
    `Folders you shared with the service still mention its old account. That is harmless; to tidy one up: icacls "<folder>" /remove "*${SVC_SID}" /T`);
}

// ---------- Linux

const UNIT_FILE = `/etc/systemd/system/${SERVICE.unit}`;

async function exists(kind: 'passwd' | 'group', name: string) { return (await run('getent', [kind, name])).code === 0; }
async function idOf(name: string): Promise<number | null> { const r = await run('id', ['-u', name]); return r.code === 0 ? Number(r.out.trim()) : null; }

async function linuxInstall() {
  const sys = (await run('systemctl', ['is-system-running'])).out.trim();
  if (!sys || /offline|unknown/.test(sys)) { say('This computer is not run by systemd, so the background service cannot be set up here. Use "Start Atlas when I sign in" instead.'); process.exitCode = 1; return; }
  if (fs.existsSync(UNIT_FILE)) { say('The Atlas service is already set up. To set it up again, run "npm run service -- remove" first (your data is kept).'); process.exitCode = 1; return; }
  const owner = ownerArg || process.env.SUDO_USER || '';
  if (!/^[a-z_][a-z0-9_.-]{0,31}$/i.test(owner)) { say('Say whose account may use Atlas: npm run service -- install --owner <your account name>'); process.exitCode = 1; return; }
  const ownerUid = await idOf(owner);
  if (ownerUid === null || ownerUid === 0) { say(`"${owner}" is not an ordinary account on this computer.`); process.exitCode = 1; return; }
  // Nobody but the owner and the system administrator may be able to change the program the service runs.
  for (const p of [PROGRAM_DIR, path.join(PROGRAM_DIR, 'src'), path.join(PROGRAM_DIR, 'src', 'core'), CORE_SCRIPT, process.execPath]) {
    const why = unixProblem(p, ownerUid, Infinity);
    if (why) {
      say('', `The service was NOT set up, because another account could change the program it would run: ${p}: ${why}.`,
        'Put Atlas in a folder only you (or the system administrator) can change, such as /opt/atlas-ai-command, and run the install from there.', '');
      process.exitCode = 1; return;
    }
  }
  const nologin = ['/usr/sbin/nologin', '/sbin/nologin', '/bin/false'].find(f => fs.existsSync(f))!;
  const extraGroups: string[] = [];
  for (const g of ['video', 'render']) if (await exists('group', g)) extraGroups.push(g);
  say('Setting up the Atlas background service:');
  try {
    if (!(await exists('group', SERVICE.group))) { await must('groupadd', ['--system', SERVICE.group], 'Making the owners group'); did(`Made the group ${SERVICE.group}`); }
    if (!(await exists('passwd', SERVICE.linuxUser))) {
      await must('useradd', ['--system', '--gid', SERVICE.group, '--no-create-home', '--home-dir', '/nonexistent', '--shell', nologin, '--comment', 'Atlas AI Command service', SERVICE.linuxUser], 'Making the service account');
      did(`Made the account ${SERVICE.linuxUser} (no password, no sign-in, no home folder)`);
    }
    // The service account must be able to read the program (but not change it).
    const canRead = await run('runuser', ['-u', SERVICE.linuxUser, '--', process.execPath, '-e', `require('fs').accessSync(${JSON.stringify(CORE_SCRIPT)}, 4)`]);
    if (canRead.code !== 0) throw new Error(`The service account cannot read the Atlas program in ${PROGRAM_DIR}. Put Atlas in a folder everyone may read, such as /opt/atlas-ai-command.`);
    await must('usermod', ['-a', '-G', SERVICE.group, owner], 'Adding you to the owners group');
    did(`Added ${owner} to the group ${SERVICE.group} (sign out and in again for this to take effect)`);
    fs.mkdirSync(DATA, { recursive: true });
    const gid = Number((await must('getent', ['group', SERVICE.group], 'Finding the owners group')).out.split(':')[2]);
    fs.chownSync(DATA, (await idOf(SERVICE.linuxUser))!, gid);
    fs.chmodSync(DATA, 0o710);
    writeMarker([owner]);
    fs.chownSync(MARKER, 0, 0); fs.chmodSync(MARKER, 0o644);
    did(`Made the data folder ${DATA}; your group may pass through it to the two files it is given, nothing else`);
    fs.writeFileSync(UNIT_FILE, systemdUnit({ node: process.execPath, script: CORE_SCRIPT, program: PROGRAM_DIR, dataDir: DATA, account: SERVICE.linuxUser, group: SERVICE.group, extraGroups }), { mode: 0o644 });
    await must('systemctl', ['daemon-reload'], 'Reloading the service list');
    await must('systemctl', ['enable', '--now', SERVICE.unit], 'Starting the service');
    did(`Registered and started ${SERVICE.unit}${extraGroups.length ? ` (with the ${extraGroups.join(' and ')} group${extraGroups.length > 1 ? 's' : ''}, for the graphics card)` : ''}`);
  } catch (e) {
    say('', 'Something went wrong: ' + (e as Error).message, 'Undoing what was done so far...');
    await linuxRemove(true);
    process.exitCode = 1; return;
  }
  await waitForCore();
  say('', `Done. ${owner} can use Atlas through the desktop app after signing out and in again.`, 'To undo all of this: sudo npm run service -- remove');
}

async function linuxRemove(quiet = false) {
  if (!quiet) say('Removing the Atlas background service:');
  if (fs.existsSync(UNIT_FILE)) {
    await run('systemctl', ['disable', '--now', SERVICE.unit], { timeout: 60000 });
    fs.rmSync(UNIT_FILE, { force: true });
    await run('systemctl', ['daemon-reload']);
    did(`Stopped and removed ${SERVICE.unit}`);
  }
  if (fs.existsSync(MARKER)) { fs.rmSync(MARKER, { force: true }); did(`Deleted ${MARKER}`); }
  if (await exists('passwd', SERVICE.linuxUser)) { await run('userdel', [SERVICE.linuxUser]); did(`Removed the account ${SERVICE.linuxUser}`); }
  if (await exists('group', SERVICE.group)) { await run('groupdel', [SERVICE.group]); did(`Removed the group ${SERVICE.group}`); }
  if (!quiet) say('', `Your Atlas data was kept in ${DATA}. Delete that folder yourself if you no longer want it (sudo rm -r ${DATA}).`);
}

// ---------- macOS (NOT TESTED: there was no Mac to test on)

const DAEMON_FILE = `/Library/LaunchDaemons/${SERVICE.daemonLabel}.plist`;

async function macInstall() {
  if (fs.existsSync(DAEMON_FILE)) { say('The Atlas service is already set up. To set it up again, run "npm run service -- remove" first (your data is kept).'); process.exitCode = 1; return; }
  const owner = ownerArg || process.env.SUDO_USER || '';
  const ownerUid = /^[a-z_][a-z0-9_.-]{0,31}$/i.test(owner) ? await idOf(owner) : null;
  if (ownerUid === null || ownerUid === 0) { say('Say whose account may use Atlas: sudo npm run service -- install --owner <your account name>'); process.exitCode = 1; return; }
  for (const p of [PROGRAM_DIR, CORE_SCRIPT, process.execPath]) {
    const why = unixProblem(p, ownerUid, Infinity);
    if (why) { say(`The service was NOT set up, because another account could change the program it would run: ${p}: ${why}.`); process.exitCode = 1; return; }
  }
  say('Setting up the Atlas background service (this has not been tested on a Mac):');
  try {
    if ((await run('dseditgroup', ['-o', 'read', SERVICE.group])).code !== 0) { await must('dseditgroup', ['-o', 'create', '-r', 'Atlas AI Command owners', SERVICE.group], 'Making the owners group'); did(`Made the group ${SERVICE.group}`); }
    const gid = /PrimaryGroupID:\s*(\d+)/.exec((await must('dscl', ['.', '-read', `/Groups/${SERVICE.group}`, 'PrimaryGroupID'], 'Reading the group')).out)?.[1];
    if (!gid) throw new Error('The owners group has no number.');
    if ((await idOf(SERVICE.macUser)) === null) {
      const used = new Set((await must('dscl', ['.', '-list', '/Users', 'UniqueID'], 'Listing accounts')).out.split('\n').map(l => Number(l.trim().split(/\s+/)[1])));
      let uid = 300; while (used.has(uid) && uid < 499) uid++;
      const u = `/Users/${SERVICE.macUser}`;
      for (const [k, v] of [['UniqueID', String(uid)], ['PrimaryGroupID', gid], ['UserShell', '/usr/bin/false'], ['NFSHomeDirectory', '/var/empty'], ['RealName', 'Atlas AI Command service'], ['IsHidden', '1']]) {
        if (k === 'UniqueID') await must('dscl', ['.', '-create', u], 'Making the service account');
        await must('dscl', ['.', '-create', u, k, v], 'Setting up the service account');
      }
      did(`Made the hidden account ${SERVICE.macUser} (no password, no sign-in)`);
    }
    await must('dseditgroup', ['-o', 'edit', '-a', owner, '-t', 'user', SERVICE.group], 'Adding you to the owners group');
    did(`Added ${owner} to the group ${SERVICE.group}`);
    fs.mkdirSync(DATA, { recursive: true });
    fs.chownSync(DATA, (await idOf(SERVICE.macUser))!, Number(gid));
    fs.chmodSync(DATA, 0o710);
    writeMarker([owner]);
    fs.chownSync(MARKER, 0, 0); fs.chmodSync(MARKER, 0o644);
    did(`Made the data folder ${DATA}`);
    fs.writeFileSync(DAEMON_FILE, launchDaemonPlist({ node: process.execPath, script: CORE_SCRIPT, program: PROGRAM_DIR, dataDir: DATA, account: SERVICE.macUser, group: SERVICE.group, runAsNode: !!process.versions.electron }), { mode: 0o644 });
    fs.chownSync(DAEMON_FILE, 0, 0);
    await must('launchctl', ['bootstrap', 'system', DAEMON_FILE], 'Starting the service');
    did(`Registered and started ${SERVICE.daemonLabel}`);
  } catch (e) {
    say('', 'Something went wrong: ' + (e as Error).message, 'Undoing what was done so far...');
    await macRemove(true);
    process.exitCode = 1; return;
  }
  await waitForCore();
  say('', 'Done. To undo all of this: sudo npm run service -- remove');
}

async function macRemove(quiet = false) {
  if (!quiet) say('Removing the Atlas background service (this has not been tested on a Mac):');
  if (fs.existsSync(DAEMON_FILE)) {
    await run('launchctl', ['bootout', `system/${SERVICE.daemonLabel}`]);
    fs.rmSync(DAEMON_FILE, { force: true });
    did(`Stopped and removed ${SERVICE.daemonLabel}`);
  }
  if (fs.existsSync(MARKER)) { fs.rmSync(MARKER, { force: true }); did(`Deleted ${MARKER}`); }
  if ((await idOf(SERVICE.macUser)) !== null) { await run('dscl', ['.', '-delete', `/Users/${SERVICE.macUser}`]); did(`Removed the account ${SERVICE.macUser}`); }
  if ((await run('dseditgroup', ['-o', 'read', SERVICE.group])).code === 0) { await run('dseditgroup', ['-o', 'delete', SERVICE.group]); did(`Removed the group ${SERVICE.group}`); }
  if (!quiet) say('', `Your Atlas data was kept in ${DATA}. Delete that folder yourself if you no longer want it.`);
}

// ---------- shared

function writeMarker(owners: string[]) {
  const tmp = MARKER + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ dataDir: DATA, account: serviceAccount(), owners, installedAt: new Date().toISOString() }, null, 2));
  fs.renameSync(tmp, MARKER);
}
function owners(list: string[]) { return list.length === 1 ? 'Your account' : 'The owner accounts'; }

/** Waits for the core to say where it listens, then proves it answers and knows its key. */
async function waitForCore(ms = 60000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await reach();
    if (r.ok) { say(`  - Atlas is running and answering at ${r.url}`); return true; }
    await sleep(1000);
  }
  say(`  - Atlas has not answered yet. It may still be starting; see ${path.join(DATA, 'logs', 'service.log')} or run: npm run service -- status`);
  return false;
}

async function reach(): Promise<{ ok: boolean; url?: string; why: string }> {
  let rt: any, token = '';
  try { rt = JSON.parse(fs.readFileSync(path.join(DATA, 'runtime.json'), 'utf8')); } catch (e) { return { ok: false, why: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'it has not said where it listens yet' : 'its address cannot be read by this account' }; }
  try { token = fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim(); } catch { return { ok: false, why: 'its sign-in key cannot be read by this account' }; }
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(rt?.url ?? '')) return { ok: false, why: 'its address is not on this PC' };
  try {
    const nonce = crypto.randomBytes(24).toString('base64url');
    const r = await fetch(`${rt.url}/api/hello?nonce=${nonce}`, { signal: AbortSignal.timeout(2000) });
    const ok = r.ok && (await r.json() as any).proof === crypto.createHmac('sha256', token).update(nonce).digest('hex');
    return ok ? { ok, url: rt.url, why: '' } : { ok: false, why: 'something answers, but it does not know the key' };
  } catch { return { ok: false, why: 'it is not answering' }; }
}

async function status() {
  let state = 'not set up';
  if (SYS === 'win32') { const s = await winState(); state = s === 'missing' ? 'not set up' : s; }
  else if (SYS === 'linux') { state = fs.existsSync(UNIT_FILE) ? (await run('systemctl', ['is-active', SERVICE.unit])).out.trim() || 'unknown' : 'not set up'; }
  else { state = fs.existsSync(DAEMON_FILE) ? ((await run('launchctl', ['print', `system/${SERVICE.daemonLabel}`])).code === 0 ? 'running' : 'set up, not running') : 'not set up'; }
  const marker = await readMarker();
  say('Atlas background service', '',
    `  Service:        ${state === 'not set up' ? 'not set up on this PC' : state === 'running' || state === 'active' ? 'set up and running' : `set up, ${state}`}`,
    `  Account:        ${serviceAccount()}`,
    `  Data folder:    ${DATA}${fs.existsSync(DATA) ? '' : ' (not made yet)'}`,
    `  Desktop app:    ${marker.state === 'ok' ? 'uses the service' : marker.state === 'none' ? 'runs Atlas itself (no service file)' : 'IGNORES the service file: ' + marker.why}`);
  if (state !== 'not set up') { const r = await reach(); say(`  Reachable by you: ${r.ok ? 'yes, at ' + r.url : 'no, ' + r.why}`); }
  say('', state === 'not set up' ? 'To set it up (needs administrator rights once): npm run service -- install' : 'To remove it: npm run service -- remove');
}

// ---------- start

try {
  if (action === 'status') await status();
  else if (action === 'install' || action === 'remove') {
    if (!(await isAdmin())) { howToBeAdmin(); process.exitCode = 1; }
    else if (action === 'install') await (SYS === 'win32' ? winInstall() : SYS === 'linux' ? linuxInstall() : macInstall());
    else await (SYS === 'win32' ? winRemove() : SYS === 'linux' ? linuxRemove() : macRemove());
  } else {
    say('Use one of:', '  npm run service -- status', '  npm run service -- install [--owner <account>]', '  npm run service -- remove');
    process.exitCode = 1;
  }
} catch (e) {
  say('', 'Stopped: ' + (e as Error).message, done.length ? 'What was done before this is listed above.' : 'Nothing was changed.');
  process.exitCode = 1;
}
