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
import os from 'node:os';
import { execFile } from 'node:child_process';
import {
  SYS, SERVICE, PROGRAM_DIR, CORE_SCRIPT, serviceDataDir, serviceAccount, serviceSid, readMarker, windowsAcl, sddlProblem,
  windowsTrusted, unixProblem, winTool, POWERSHELL, programRoots, programTree, existingDataProblem, setExactAcl, makeFolderWithAcl, undoNewFolder, windowsAclMany, sameAcl, windowsDataSddl, windowsMarkerSddl, systemdUnit, launchDaemonPlist, windowsServiceConf, winQuote, type ServicePlan,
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
let madeData = false;      // this run made the data folder (so a failed run must not leave it for a later install to trust)
/** After a failed install: the data folder this run made is removed, or renamed as untrusted, never left to be trusted later. */
function undoData() {
  if (!madeData) return;
  const u = undoNewFolder(DATA, ['service.json', 'service.json.tmp']);
  if (u.how === 'removed') say(`  - Removed the data folder ${DATA} made by this attempt`);
  else if (u.how === 'renamed') say(`  - The data folder made by this attempt held other things, so it was renamed to ${u.where}. Atlas will never use it. Look at it, then delete it.`);
  else say(`  - The data folder ${DATA} made by this attempt could not be removed or renamed. Move it away yourself before you try again: a later install would refuse it anyway if it is not exactly Atlas's own.`);
}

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
const WIN_LOW = path.win32.join(WIN_SERVICE_DIR, 'atlas-low.exe');
const CSC = path.win32.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

/** Is the no-read-up mark on this folder? (Read from the permission list Windows saves, which is the same in every language.) */
async function hasLowMark(dir: string): Promise<boolean> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-mark-'));
  try {
    const r = await run(winTool('icacls.exe'), [dir, '/save', path.join(tmp, 'acl.txt')]);
    return r.code === 0 && /\(ML;[^)]*NR[^)]*;;;(ME|S-1-16-8192)\)/i.test(fs.readFileSync(path.join(tmp, 'acl.txt'), 'utf16le'));
  } catch { return false; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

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

/**
 * Nobody but the owner, the system and administrators may be able to change anything the service loads:
 * the whole program tree and the Node.js program. Answers a refusal, or whether the owner can change it.
 */
async function winProgramCheck(ownerSid: string): Promise<{ problem: string } | { ownerCanChange: boolean }> {
  const tree = programTree([...programRoots(), { path: path.dirname(process.execPath), whole: false }, { path: process.execPath, whole: false }]);
  if ('problem' in tree) return tree;
  const acls = await windowsAclMany(tree.items);
  let ownerCanChange = false;
  for (let i = 0; i < tree.items.length; i++) {
    if (!acls[i]) return { problem: `${tree.items[i]}: its permissions could not be read` };
    // "Creator owner" only matters if someone else can create files, which the same check finds.
    const why = sddlProblem(acls[i], [...windowsTrusted(), ownerSid, 'CO']);
    if (why) return { problem: `${tree.items[i]}: ${why}` };
    if (sddlProblem(acls[i], [...windowsTrusted(), 'CO'])) ownerCanChange = true;
  }
  return { ownerCanChange };
}

async function winIsAdmin(sid: string): Promise<boolean | null> {
  const r = await run(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', 'Get-LocalGroupMember -SID S-1-5-32-544 | ForEach-Object { $_.SID.Value }']);
  if (r.code !== 0) return null;
  return r.out.split(/\r?\n/).map(x => x.trim()).includes(sid);
}

const notAdminWarning = (who: string) => ['',
  `Please note: ${who} is not an administrator, and it can change the Atlas program files. Anyone using that account can therefore change what the`,
  'service runs, and so control the service. If that matters to you, keep the Atlas program in a folder only administrators can change.', ''];

const looseFolder = (why: string) => ['', `The service was NOT set up, because the data folder ${DATA} already exists and ${why}.`,
  'Someone may have made it before you, to read what Atlas keeps there. Nothing was changed.', '',
  'Look at that folder. If you do not need it, move it somewhere else (or delete it), then run the install again.', ''];

async function winInstall() {
  if ((await winState()) !== 'missing') { say('The Atlas service is already set up. To set it up again, run "npm run service -- remove" first (your data is kept).'); process.exitCode = 1; return; }
  const me = await winMe();
  const ownerSid = ownerArg ? await winSidOf(ownerArg) : me.sid;
  if (!(await isPerson(ownerSid, me.sid))) throw new Error('The owner must be one person\'s own account, not a group such as Everyone or Users.');
  if (!fs.existsSync(CSC)) throw new Error(`The C# compiler that is part of Windows was not found at ${CSC}. It is needed to build the small service program.`);
  const checked = await winProgramCheck(ownerSid);
  if ('problem' in checked) {
    say('', 'The service was NOT set up, because another account on this PC could change the Atlas program, and the service would then run their changes:', `  ${checked.problem}`, '',
      'To make the Atlas folder private to you, the system and administrators, run this in this administrator window, then run the install again:',
      `  icacls ${winQuote(PROGRAM_DIR)} /inheritance:r /grant:r "*${ownerSid}:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F"`, '',
      'If the problem is with Node.js itself, install Node.js for all users (it then goes in Program Files).', '');
    process.exitCode = 1; return;
  }
  // A data folder that is already there is used again only if no ordinary account could have made it or put anything in it.
  const existed = fs.existsSync(DATA) || (() => { try { fs.lstatSync(DATA); return true; } catch { return false; } })();
  if (existed) {
    const why = await existingDataProblem(DATA, { sys: 'win32', svcSid: SVC_SID, ownerSid });
    if (why) { say(...looseFolder(why)); process.exitCode = 1; return; }
  }
  const plan: ServicePlan = { node: process.execPath, script: CORE_SCRIPT, program: PROGRAM_DIR, dataDir: DATA, account: SERVICE.winAccount, owners: [ownerSid], runAsNode: !!process.versions.electron };
  if (checked.ownerCanChange && (await winIsAdmin(ownerSid)) !== true) say(...notAdminWarning(ownerArg || me.name));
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
    // The careful-commands launcher, used here once to mark the data folder so that programs started with reduced rights cannot read it.
    await must(CSC, ['/nologo', '/target:exe', '/optimize+', `/out:${WIN_LOW}`, path.join(PROGRAM_DIR, 'tools', 'confine', 'AtlasLow.cs')], 'Building the careful-commands launcher', { timeout: 120000 });
    did(`Built the service program in ${WIN_SERVICE_DIR}`);

    // 2. The service itself, under its own built-in account (no password, nobody new on the sign-in screen).
    await must(winTool('sc.exe'), ['create', SERVICE.name, 'binPath=', winQuote(WIN_EXE), 'start=', 'delayed-auto', 'obj=', SERVICE.winAccount, 'DisplayName=', SERVICE.display], 'Registering the service');
    await must(winTool('sc.exe'), ['sidtype', SERVICE.name, 'unrestricted'], 'Giving the service its own account');
    // It keeps one right only (to pass through folders); none of the rights a service could use to become the system.
    await must(winTool('sc.exe'), ['privs', SERVICE.name, 'SeChangeNotifyPrivilege'], 'Limiting the rights of the service');
    await run(winTool('sc.exe'), ['description', SERVICE.name, 'Runs Atlas AI Command in the background, under its own account, from the moment the computer starts.']);
    await run(winTool('sc.exe'), ['failure', SERVICE.name, 'reset=', '3600', 'actions=', 'restart/60000/restart/60000//']);
    did(`Registered the service "${SERVICE.display}" (${SERVICE.name}), running as ${SERVICE.winAccount}, starting with the computer`);

    // 3. The shared data folder: owned by administrators; only the system, administrators and the service may change it.
    //    The owner may read its permissions (so the desktop app can check them) and, below, two files.
    //    A new folder gets one complete permission list that replaces everything, read back and compared.
    if (!existed) {
      // Made together with its complete permission list in one step: there is no moment in which it has ProgramData's
      // permissions, under which other accounts could add things to it. Fails if anything is already there.
      const want = windowsDataSddl(SVC_SID, ownerSid);
      const made = await makeFolderWithAcl(DATA, want);
      if (!made.ok) throw new Error(`The data folder could not be made (${made.why}).`);
      madeData = true;
      const got = made.sddl;
      if (!sameAcl(got, want)) throw new Error(`The data folder did not get the expected permissions (it has: ${got || 'unknown'}).`);
      if (fs.readdirSync(DATA).length) throw new Error(`Something was put into ${DATA} while it was being made. Look at that folder, move it away, and run the install again.`);
      await must(WIN_LOW, ['--protect', DATA], 'Marking the data folder');
      did(`Made the data folder ${DATA} with exactly these permissions: ${want}`);
    } else {
      did(`Used the existing data folder ${DATA}: it is owned by administrators and nobody else can change it`);
      if (!(await hasLowMark(DATA))) say('  - Note: the data folder has no mark against programs started with reduced rights. Careful commands will be refused until the service is set up with a new data folder.');
    }

    // 4. The service may read (not change) the Atlas program.
    await must(winTool('icacls.exe'), [PROGRAM_DIR, '/grant', `*${SVC_SID}:(OI)(CI)RX`], 'Letting the service read the Atlas program');
    did(`Let the service read (not change) the Atlas program in ${PROGRAM_DIR}`);

    // 5. The marker that tells the desktop app to use the service. Owned by administrators; the owner may read it.
    writeMarker([ownerSid]);
    const markerWant = windowsMarkerSddl(SVC_SID, ownerSid);
    if (!sameAcl(await setExactAcl(MARKER, markerWant, false), markerWant)) throw new Error('The service file did not get the expected permissions.');
    did(`Wrote ${MARKER}, which tells the desktop app to use the service`);

    await must(winTool('sc.exe'), ['start', SERVICE.name], 'Starting the service');
    did('Started the service');
  } catch (e) {
    say('', 'Something went wrong: ' + (e as Error).message, 'Undoing what was done so far...');
    await winRemove(true);
    undoData();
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
  const checked = unixProgramCheck(ownerUid);
  if ('problem' in checked) {
    say('', `The service was NOT set up, because another account could change the program it would run: ${checked.problem}.`,
      'Put Atlas in a folder only you (or the system administrator) can change, such as /opt/atlas-ai-command, and run the install from there.', '');
    process.exitCode = 1; return;
  }
  const existed = (() => { try { fs.lstatSync(DATA); return true; } catch { return false; } })();
  if (existed) {
    const gr = await run('getent', ['group', SERVICE.group]);
    const why = await existingDataProblem(DATA, { sys: 'linux', serviceUid: await idOf(SERVICE.linuxUser), ownersGid: gr.code === 0 ? Number(gr.out.split(':')[2]) : null });
    if (why) { say(...looseFolder(why)); process.exitCode = 1; return; }
  } else {
    const up = unixProblem(path.dirname(DATA), null, 0);
    if (up) { say('', `The service was NOT set up, because the folder above ${DATA} is not safe: ${up}. Nothing was changed.`, ''); process.exitCode = 1; return; }
  }
  if (checked.ownerCanChange && !(await unixIsAdmin(owner))) say(...notAdminWarning(owner));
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
    const gid = Number((await must('getent', ['group', SERVICE.group], 'Finding the owners group')).out.split(':')[2]);
    makeOrKeepData(existed, (await idOf(SERVICE.linuxUser))!, gid);
    writeMarker([owner]);
    fs.chownSync(MARKER, 0, 0); fs.chmodSync(MARKER, 0o644);
    fs.writeFileSync(UNIT_FILE, systemdUnit({ node: process.execPath, script: CORE_SCRIPT, program: PROGRAM_DIR, dataDir: DATA, account: SERVICE.linuxUser, group: SERVICE.group, extraGroups }), { mode: 0o644 });
    await must('systemctl', ['daemon-reload'], 'Reloading the service list');
    await must('systemctl', ['enable', '--now', SERVICE.unit], 'Starting the service');
    did(`Registered and started ${SERVICE.unit}${extraGroups.length ? ` (with the ${extraGroups.join(' and ')} group${extraGroups.length > 1 ? 's' : ''}, for the graphics card)` : ''}`);
  } catch (e) {
    say('', 'Something went wrong: ' + (e as Error).message, 'Undoing what was done so far...');
    await linuxRemove(true);
    undoData();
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
  keepDataForLater();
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
  const checked = unixProgramCheck(ownerUid);
  if ('problem' in checked) { say(`The service was NOT set up, because another account could change the program it would run: ${checked.problem}.`); process.exitCode = 1; return; }
  const existed = (() => { try { fs.lstatSync(DATA); return true; } catch { return false; } })();
  if (existed) {
    const why = await existingDataProblem(DATA, { sys: 'darwin', serviceUid: await idOf(SERVICE.macUser) });
    if (why) { say(...looseFolder(why)); process.exitCode = 1; return; }
  } else {
    const up = unixProblem(path.dirname(DATA), null, 0);
    if (up) { say(`The service was NOT set up, because the folder above ${DATA} is not safe: ${up}. Nothing was changed.`); process.exitCode = 1; return; }
  }
  if (checked.ownerCanChange && !(await unixIsAdmin(owner))) say(...notAdminWarning(owner));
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
    makeOrKeepData(existed, (await idOf(SERVICE.macUser))!, Number(gid));
    writeMarker([owner]);
    fs.chownSync(MARKER, 0, 0); fs.chmodSync(MARKER, 0o644);
    fs.writeFileSync(DAEMON_FILE, launchDaemonPlist({ node: process.execPath, script: CORE_SCRIPT, program: PROGRAM_DIR, dataDir: DATA, account: SERVICE.macUser, group: SERVICE.group, runAsNode: !!process.versions.electron }), { mode: 0o644 });
    fs.chownSync(DAEMON_FILE, 0, 0);
    await must('launchctl', ['bootstrap', 'system', DAEMON_FILE], 'Starting the service');
    did(`Registered and started ${SERVICE.daemonLabel}`);
  } catch (e) {
    say('', 'Something went wrong: ' + (e as Error).message, 'Undoing what was done so far...');
    await macRemove(true);
    undoData();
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
  keepDataForLater();
  if ((await idOf(SERVICE.macUser)) !== null) { await run('dscl', ['.', '-delete', `/Users/${SERVICE.macUser}`]); did(`Removed the account ${SERVICE.macUser}`); }
  if ((await run('dseditgroup', ['-o', 'read', SERVICE.group])).code === 0) { await run('dseditgroup', ['-o', 'delete', SERVICE.group]); did(`Removed the group ${SERVICE.group}`); }
  if (!quiet) say('', `Your Atlas data was kept in ${DATA}. Delete that folder yourself if you no longer want it.`);
}

// ---------- shared

/** Linux and macOS: the whole program tree, every file owned by the owner or the system administrator and changeable by nobody else. */
function unixProgramCheck(ownerUid: number): { problem: string } | { ownerCanChange: boolean } {
  const up = unixProblem(path.dirname(PROGRAM_DIR), ownerUid, Infinity);
  if (up) return { problem: `${path.dirname(PROGRAM_DIR)}: ${up}` };
  const tree = programTree([...programRoots(), { path: process.execPath, whole: false }]);
  if ('problem' in tree) return tree;
  let ownerCanChange = false;
  for (const p of tree.items) {
    const st = fs.lstatSync(p);
    if (st.uid !== 0 && st.uid !== ownerUid) return { problem: `${p}: it belongs to another account` };
    if (!st.isSymbolicLink() && (st.mode & 0o022)) return { problem: `${p}: other accounts may change it` };
    if (st.uid === ownerUid) ownerCanChange = true;
  }
  return { ownerCanChange };
}
async function unixIsAdmin(user: string): Promise<boolean> {
  const r = await run('id', ['-nG', user]);
  return r.code === 0 && /\b(sudo|wheel|admin|root)\b/.test(r.out);
}

/** Linux and macOS: a new data folder is made (never through a link), or the one that passed the checks is kept. */
function makeOrKeepData(existed: boolean, uid: number, gid: number) {
  if (!existed) {
    // One step: mkdir as root with mode 700 makes the folder already private to root, so nobody else can add anything to it.
    // Not recursive: the folder above is always there.
    fs.mkdirSync(DATA, { mode: 0o700 });
    madeData = true;
    const st = fs.lstatSync(DATA);
    if (st.isSymbolicLink() || !st.isDirectory() || st.uid !== 0 || fs.readdirSync(DATA).length) throw new Error(`The data folder ${DATA} was changed while it was being made.`);
  }
  // Only the folder itself is changed; what was inside before is never touched (systemd gives it to the service account safely).
  fs.lchownSync(DATA, uid, gid);
  fs.chmodSync(DATA, 0o710);
  did(existed ? `Used the existing data folder ${DATA}` : `Made the data folder ${DATA}; your group may pass through it to the two files it is given, nothing else`);
}
/** Linux and macOS, on remove: the kept data folder is given to the system administrator, so a later install can trust it again. */
function keepDataForLater() {
  try { const st = fs.lstatSync(DATA); if (st.isDirectory() && !st.isSymbolicLink()) { fs.lchownSync(DATA, 0, 0); fs.chmodSync(DATA, 0o700); } } catch { /* not there */ }
}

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
