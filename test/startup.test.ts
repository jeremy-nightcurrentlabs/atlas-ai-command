// Starting by itself: at sign-in (for the owner's account), and as a background service under its own account.
// Nothing here touches the real sign-in start-up list: every test writes into a scratch folder instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { makeRig, tmpDir, until, ROOT, type Rig } from './helpers.ts';
import {
  signInCommand, signInFile, readSignIn, writeSignIn, winQuote, winCommandLine, desktopQuote, desktopEntry, systemdQuote, systemdUnit,
  launchAgentPlist, launchDaemonPlist, windowsServiceConf, serviceSid, TRUSTED_INSTALLER, sddlProblem, readMarker, folderRefusal,
  grantCommands, ownerAccounts, shareWithOwners, windowsAcl, unixProblem, winTool, CORE_SCRIPT, SERVICE, type Sys,
  existingDataProblem, dataAclProblem, dataContentsProblem, setExactAcl, sameAcl, windowsDataSddl, windowsMarkerSddl, prepareGrant, sameFolder, linkOnPath,
  passThroughWords, programTree, programRoots, makeFolderWithAcl, undoNewFolder, runOnHeldFolder, walkInside,
} from '../src/core/startup.ts';

const WIN = process.platform === 'win32';
const SYS_HERE: Sys = WIN ? 'win32' : process.platform === 'darwin' ? 'darwin' : 'linux';
const J = { 'Content-Type': 'application/json' };
const api = (rig: Rig) => async (p: string, body?: unknown) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};

// Every test in this file uses the scratch folder, never the registry or the real autostart folders.
const SCRATCH = tmpDir('startup');
process.env.ATLAS_STARTUP_TEST_DIR = SCRATCH;
const withEnv = async (vars: Record<string, string | undefined>, fn: () => Promise<void>) => {
  const old: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { await fn(); } finally { for (const k of Object.keys(old)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } }
};

const SPACED = WIN ? 'C:\\Program Files\\Atlas AI Command\\Atlas AI Command.exe' : '/opt/Atlas AI Command/atlas-ai-command';
// The program as it would be named on each kind of computer (the files are written here, on whatever this computer is).

for (const sys of ['win32', 'linux', 'darwin'] as Sys[]) {
  test(`the sign-in switch turns on and off and is read back from the system (${sys} format)`, async () => {
    await withEnv({ ATLAS_STARTUP_TEST_SYSTEM: sys, ATLAS_APP_COMMAND: JSON.stringify([SPACED, '--hidden']) }, async () => {
      const rig = await makeRig(); const call = api(rig);
      try {
        const file = signInFile()!;
        assert.ok(file.startsWith(SCRATCH), 'the test writes into the scratch folder only');
        fs.rmSync(file, { force: true });
        const first = (await call('/api/startup')).body;
        assert.equal(first.atSignIn, false); assert.equal(first.can, true); assert.equal(first.how, 'app');
        assert.deepEqual(first.service, { on: false, account: '', needs: [], look: [] });

        const on = await call('/api/startup', { atSignIn: true });
        assert.equal(on.status, 200); assert.equal(on.body.atSignIn, true);
        const text = fs.readFileSync(file, 'utf8');
        if (sys === 'win32') assert.equal(text, `"${SPACED}" --hidden`);
        if (sys === 'linux') { assert.match(text, /^\[Desktop Entry\]\nType=Application\n/); assert.ok(text.includes(`Exec=${desktopQuote(SPACED)} --hidden\n`), text); assert.ok(text.includes(WIN ? 'Exec="C:\\\\\\\\Program Files' : 'Exec="/opt/Atlas AI Command/'), text); }
        if (sys === 'darwin') { assert.match(text, /<key>RunAtLoad<\/key>\n  <true\/>/); assert.ok(text.includes(`<string>${SPACED}</string>`)); assert.ok(text.includes('<string>--hidden</string>')); }

        // The state is read from the system, not remembered: a file taken away by hand shows as off.
        fs.rmSync(file);
        assert.equal((await call('/api/startup')).body.atSignIn, false);
        await call('/api/startup', { atSignIn: true });
        const off = await call('/api/startup', { atSignIn: false });
        assert.equal(off.status, 200); assert.equal(off.body.atSignIn, false);
        assert.equal(fs.existsSync(file), false);
        assert.equal((await call('/api/startup', { atSignIn: false })).status, 200, 'turning off twice is fine');

        const said = rig.core.store.all<{ what: string }>('SELECT what FROM change_log').map(r => r.what);
        assert.ok(said.includes('Atlas was set to start by itself when you sign in'));
        assert.ok(said.includes('Atlas no longer starts by itself when you sign in'));
        assert.equal((await call('/api/startup', { atSignIn: 'yes' })).status, 400, 'only yes or no');
      } finally { await rig.close(); }
    });
  });
}

test('the sign-in switch is guarded by the PIN', async () => {
  await withEnv({ ATLAS_STARTUP_TEST_SYSTEM: 'linux' }, async () => {
    const rig = await makeRig(); const call = api(rig);
    try {
      const file = signInFile()!; fs.rmSync(file, { force: true });
      assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
      const r = await call('/api/startup', { atSignIn: true });
      assert.equal(r.status, 423);
      assert.equal(fs.existsSync(file), false, 'nothing was written');
      assert.equal((await call('/api/startup')).status, 200, 'looking needs no PIN');
    } finally { await rig.close(); }
  });
});

test('what starts at sign-in: the app when the app started the core, otherwise the core itself', () => {
  assert.deepEqual(signInCommand({ ATLAS_APP_COMMAND: JSON.stringify([SPACED, '--hidden']) }), { how: 'app', cmd: [SPACED, '--hidden'] });
  assert.deepEqual(signInCommand({}), { how: 'core', cmd: [process.execPath, CORE_SCRIPT] });
  for (const bad of ['not json', '[]', '["relative.exe"]', JSON.stringify([SPACED, 'a\nb']), '{"a":1}']) assert.equal(signInCommand({ ATLAS_APP_COMMAND: bad }).how, 'core', bad);
});

test('Windows command lines are read back exactly, spaces, quotes and backslashes included', { skip: !WIN && 'only Windows reads command lines this way' }, () => {
  const tricky = ['C:\\Atlas AI Command', 'a "quoted" word', 'ends with a slash\\', 'C:\\dir with space\\', '', 'plain', 'back\\\\"slash'];
  assert.equal(winQuote('C:\\Atlas AI Command'), '"C:\\Atlas AI Command"');
  assert.equal(winQuote('plain'), 'plain');
  const line = winCommandLine(['-e', 'console.log(JSON.stringify(process.argv.slice(1)))', ...tricky]);
  const out = execFileSync(process.execPath, [line], { windowsVerbatimArguments: true, argv0: winQuote(process.execPath), encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), tricky);
  assert.throws(() => winQuote('a\nb'));
});

test('Linux and systemd lines are quoted by their own rules', () => {
  assert.equal(desktopQuote('/mnt/c/Atlas AI Command'), '"/mnt/c/Atlas AI Command"');
  assert.equal(desktopQuote('--hidden'), '--hidden');
  assert.equal(desktopQuote('a\\b c'), '"a\\\\\\\\b c"', 'a backslash in a quoted argument is written four times');
  assert.equal(desktopQuote('100%'), '100%%');
  assert.equal(desktopQuote('say "hi" $HOME'), '"say \\\\"hi\\\\" \\\\$HOME"');
  assert.equal(desktopEntry(['/opt/x y/app', '--hidden']).split('\n').find(l => l.startsWith('Exec=')), 'Exec="/opt/x y/app" --hidden');
  assert.equal(systemdQuote('/mnt/c/Atlas AI Command/src/core/main.ts'), '"/mnt/c/Atlas AI Command/src/core/main.ts"');
  assert.equal(systemdQuote('/usr/bin/node'), '/usr/bin/node');
  assert.equal(systemdQuote('50%'), '50%%');
  assert.equal(systemdQuote('$x'), '$$x');
  assert.throws(() => systemdQuote('a\nb'));
});

test('the Linux service file: its own account, locked down, graphics card groups, no home protection that would hide workspaces', () => {
  const unit = systemdUnit({ node: '/opt/node/bin/node', script: '/opt/Atlas AI Command/src/core/main.ts', program: '/opt/Atlas AI Command', dataDir: '/var/lib/atlas-ai-command', account: 'atlas-ai', group: 'atlas-ai-owners', extraGroups: ['video', 'render'] });
  const lines = unit.split('\n');
  for (const want of ['User=atlas-ai', 'Group=atlas-ai-owners', 'SupplementaryGroups=video render', 'ProtectSystem=full', 'NoNewPrivileges=yes', 'PrivateTmp=yes',
    'StateDirectory=atlas-ai-command', 'StateDirectoryMode=0710', 'UMask=0077', 'StartLimitBurst=5', 'StartLimitIntervalSec=3600', 'KillMode=mixed', 'WantedBy=multi-user.target',
    'ExecStart=/opt/node/bin/node "/opt/Atlas AI Command/src/core/main.ts"', 'WorkingDirectory=/opt/Atlas AI Command',
    'Environment=ATLAS_DATA_DIR=/var/lib/atlas-ai-command', 'Environment=ATLAS_SERVICE=1', 'Environment=ATLAS_OWNER_GROUP=atlas-ai-owners']) assert.ok(lines.includes(want), want);
  assert.ok(lines.includes('Environment=XDG_CACHE_HOME=/var/lib/atlas-ai-command/cache'), 'the driver keeps what it worked out for the card');
  assert.ok(!lines.some(l => /^(PrivateDevices|DevicePolicy|DeviceAllow|MemoryDenyWriteExecute|InaccessiblePaths|TemporaryFileSystem)=/.test(l)), 'nothing hides the card or stops its driver');
  assert.ok(!/ProtectHome/.test(unit), 'ProtectHome would hide the owner\'s workspace folders');
  assert.ok(!systemdUnit({ node: 'n', script: 's', program: 'p', dataDir: 'd', account: 'atlas-ai' }).includes('SupplementaryGroups'), 'no graphics groups line when there are none');
});

test('the macOS files (not tried on a Mac): sign-in agent and background daemon', () => {
  const agent = launchAgentPlist(['/Applications/Atlas AI Command.app/Contents/MacOS/Atlas AI Command', '--hidden', 'a&b<c>']);
  assert.ok(agent.includes('<key>Label</key>\n  <string>com.atlas-ai-command.app</string>'));
  assert.ok(agent.includes('<string>/Applications/Atlas AI Command.app/Contents/MacOS/Atlas AI Command</string>'));
  assert.ok(agent.includes('<string>a&amp;b&lt;c&gt;</string>'));
  const daemon = launchDaemonPlist({ node: '/usr/local/bin/node', script: '/opt/atlas/src/core/main.ts', program: '/opt/atlas', dataDir: '/Library/Application Support/Atlas AI Command', account: '_atlasai', group: 'atlas-ai-owners' });
  for (const want of ['<key>UserName</key>\n  <string>_atlasai</string>', '<key>GroupName</key>\n  <string>atlas-ai-owners</string>', '<key>RunAtLoad</key>\n  <true/>', '<key>Umask</key>\n  <integer>63</integer>',
    '<key>ATLAS_SERVICE</key>\n    <string>1</string>', '<string>/Library/Application Support/Atlas AI Command/logs/service.log</string>']) assert.ok(daemon.includes(want), want);
  assert.ok(!daemon.includes('ELECTRON_RUN_AS_NODE'));
});

test('the Windows service settings file refuses line breaks that could add settings', () => {
  const conf = windowsServiceConf({ node: 'C:\\Program Files\\nodejs\\node.exe', script: 'C:\\Atlas AI Command\\src\\core\\main.ts', program: 'C:\\Atlas AI Command', dataDir: 'C:\\ProgramData\\Atlas AI Command', account: SERVICE.winAccount, owners: ['S-1-5-21-1-2-3-1001'] });
  assert.ok(conf.includes('\r\nnode=C:\\Program Files\\nodejs\\node.exe\r\n'));
  assert.ok(conf.includes('\r\nowners=S-1-5-21-1-2-3-1001\r\n'));
  assert.throws(() => windowsServiceConf({ node: 'x\r\nnode=evil.exe', script: 's', program: 'p', dataDir: 'd', account: 'a' }));
});

test('the Windows service account number is worked out the way Windows does it', () => {
  assert.equal(serviceSid('TrustedInstaller'), TRUSTED_INSTALLER, 'matches the number Windows gives its own installer service');
  assert.match(serviceSid(SERVICE.name), /^S-1-5-80(-\d+){5}$/);
});

test('permission descriptions: only the system, administrators and the service may own or change the service folder', () => {
  const svc = serviceSid(SERVICE.name);
  const good = `O:BAG:SYD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;${svc})(A;;RC;;;S-1-5-21-11-22-33-1001)`;
  assert.equal(sddlProblem(good), null);
  assert.equal(sddlProblem(good + '(A;;FR;;;S-1-5-21-11-22-33-1002)'), null, 'reading is not changing');
  assert.equal(sddlProblem(good + '(D;OICI;FA;;;WD)'), null, 'a refusal gives nobody anything');
  assert.match(sddlProblem(good + '(A;ID;0x1301bf;;;AU)')!, /another account/);
  assert.match(sddlProblem(good + '(A;OICIIO;GA;;;CO)')!, /another account/, 'creator-owner may change what it makes');
  assert.match(sddlProblem(good + '(A;;WD;;;BU)')!, /another account/, 'changing permissions counts as changing');
  assert.match(sddlProblem(good.replace('O:BA', 'O:S-1-5-21-11-22-33-1001'))!, /owned by/);
  assert.match(sddlProblem('O:BAG:SYD:NO_ACCESS_CONTROL')!, /no permissions/);
  assert.match(sddlProblem(good + '(A;;QQ;;;BU)')!, /could not be read/, 'anything not understood is not trusted');
  assert.match(sddlProblem('garbage')!, /owner/);
});

test('the service marker is ignored unless its folder is safe from ordinary accounts', async () => {
  const dir = tmpDir('marker');
  const sys: Sys = WIN ? 'win32' : 'linux';
  assert.deepEqual(await readMarker({ sys, dir }), { state: 'none' });
  const write = (m: object) => fs.writeFileSync(path.join(dir, 'service.json'), JSON.stringify(m));
  write({ dataDir: dir, account: sys === 'win32' ? SERVICE.winAccount : SERVICE.linuxUser, owners: ['x'], installedAt: 'now' });
  // A folder made by an ordinary account (this one, running the tests) is not believed: anyone could have made it.
  if (!WIN) fs.chmodSync(dir, 0o777);
  const real = await readMarker({ sys, dir });
  assert.equal(real.state, 'unsafe');
  assert.match((real as any).why, /was not used because/);
  if (WIN) {
    // With permissions as the installer sets them, it is believed.
    const svc = serviceSid(SERVICE.name);
    const safe = async () => [`O:BAG:SYD:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1301bf;;;${svc})`, 'O:BAG:SYD:AI(A;ID;FA;;;SY)(A;ID;FA;;;BA)(A;;FR;;;S-1-5-21-1-2-3-1001)'];
    const ok = await readMarker({ sys, dir, acl: safe });
    assert.equal(ok.state, 'ok');
    assert.equal((ok as any).marker.dataDir, dir);
    // ...but not one that someone else could also write to.
    const open = async () => [(await safe())[0] + '(A;OICI;0x1301bf;;;BU)', (await safe())[1]];
    assert.equal((await readMarker({ sys, dir, acl: open })).state, 'unsafe');
    // A marker that points somewhere else, or names another account, is never believed.
    write({ dataDir: path.join(dir, 'elsewhere'), account: SERVICE.winAccount });
    assert.equal((await readMarker({ sys, dir, acl: safe })).state, 'unsafe');
    write({ dataDir: dir, account: 'Everyone' });
    assert.equal((await readMarker({ sys, dir, acl: safe })).state, 'unsafe');
  } else {
    assert.match(unixProblem(dir, null)!, /other accounts|owned by/);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dangerous folders are never given to the service, whatever the answer', () => {
  const w = { sys: 'win32' as Sys, home: 'C:\\Users\\you', env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ProgramData: 'C:\\ProgramData' }, dataDir: 'C:\\Users\\you\\AppData\\Local\\Atlas AI Command' };
  for (const [f, why] of [['C:\\', /whole drive/], ['D:\\', /whole drive/], ['C:\\Users\\you', /whole user folder/], ['c:\\users\\YOU', /whole user folder/], ['C:\\Users', /every user folder/],
    ['C:\\Windows\\System32', /system folder/], ['C:\\Program Files\\Something', /system folder/], ['C:\\ProgramData', /system folder/], ['C:\\Users\\you\\AppData\\Roaming', /system folder/],
    ['C:\\Users\\you\\.ssh', /hidden settings/], ['relative\\folder', /not a folder/], ['\\\\server\\share', /not a folder/]] as [string, RegExp][]) assert.match(folderRefusal(f, w) ?? '', why, f);
  assert.equal(folderRefusal('C:\\Users\\you\\projects\\garden-club-site', w), null);
  assert.equal(folderRefusal('D:\\work\\site', w), null);
  const l = { sys: 'linux' as Sys, home: '/home/you', env: {}, dataDir: '/var/lib/atlas-ai-command' };
  for (const [f, why] of [['/', /whole drive/], ['/home/you', /whole user folder/], ['/home', /every user folder/], ['/etc/ssh', /system folder/], ['/var/lib/atlas-ai-command', /system folder/],
    ['/usr', /system folder/], ['/root', /system folder/], ['/home/you/.config', /hidden settings/]] as [string, RegExp][]) assert.match(folderRefusal(f, l) ?? '', why, f);
  assert.equal(folderRefusal('/home/you/projects/site', l), null);
  assert.match(folderRefusal('/home/you/projects/atlas-data', { ...l, dataDir: '/home/you/projects/atlas-data/inner' }) ?? '', /own data/);
});

test('the grant commands give the service one folder, and only what it needs', () => {
  assert.deepEqual(grantCommands('C:\\Users\\you\\site', true, 'win32'), [{ program: winTool('icacls.exe'), args: ['C:\\Users\\you\\site', '/grant', 'NT SERVICE\\AtlasAICommand:(OI)(CI)M'] }]);
  assert.deepEqual(grantCommands('C:\\Users\\you\\notes', false, 'win32')[0].args[2], 'NT SERVICE\\AtlasAICommand:(OI)(CI)RX');
  const linux = grantCommands('/home/you/site', true, 'linux');
  assert.deepEqual(linux[0], { program: 'setfacl', args: ['-R', '-P', '-m', 'u:atlas-ai:rwX', '/home/you/site'] }, 'links inside are never followed');
  assert.deepEqual(linux[1].args.slice(-6), ['setfacl', '-d', '-m', 'u:atlas-ai:rwX', '{}', '+'], 'new files inside get the same, by default');
  assert.equal(grantCommands('/home/you/notes', false, 'linux')[0].args[3], 'u:atlas-ai:rX');
});

test('only person accounts can be named as owners, and odd names are left out', () => {
  assert.deepEqual(ownerAccounts({ ATLAS_OWNER_ACCOUNTS: 'S-1-5-21-1-2-3-1001;S-1-1-0;S-1-5-32-545;Everyone:(F);PC\\you;a(b)' }), ['S-1-5-21-1-2-3-1001', 'PC\\you']);
  assert.deepEqual(ownerAccounts({}), []);
});

test('in service mode the core lets the owner read its key and address, and nothing happens otherwise', { skip: !WIN && 'the Windows permission form is checked here; Linux was checked by a real install' }, async () => {
  const dir = tmpDir('share');
  const file = path.join(dir, 'token');
  fs.writeFileSync(file, 'x');
  const sid = /"(S-1-[\d-]+)"/.exec(execFileSync(winTool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }))![1];
  shareWithOwners([file], { ATLAS_OWNER_ACCOUNTS: sid });           // not in service mode: nothing
  assert.ok(!(await windowsAcl([file]))[0].includes(`;FR;;;${sid})`));
  shareWithOwners([file], { ATLAS_SERVICE: '1', ATLAS_OWNER_ACCOUNTS: sid });
  const after = (await windowsAcl([file]))[0];
  assert.ok(after.includes(`(A;;FR;;;${sid})`), after);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('in service mode: no sign-in switch, a Safety line, and workspaces the service cannot open are listed', { skip: !WIN && 'made unreadable with Windows permissions here; Linux was checked by a real install' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const ws = tmpDir('svc-ws'), look = tmpDir('svc-look');
  const sid = /"(S-1-[\d-]+)"/.exec(execFileSync(winTool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }))![1];
  try {
    rig.core.workspaces.add(ws, true, 'site');
    rig.core.workspaces.add(look, false, 'notes');
    await withEnv({ ATLAS_SERVICE: '1', ATLAS_SERVICE_ACCOUNT: SERVICE.winAccount }, async () => {
      // This account is refused reading the folders: as the service would be before the owner says yes.
      execFileSync(winTool('icacls.exe'), [ws, '/deny', `*${sid}:(RD)`], { stdio: 'ignore' });
      execFileSync(winTool('icacls.exe'), [look, '/deny', `*${sid}:(RD)`], { stdio: 'ignore' });
      const before = (await call('/api/startup')).body;
      assert.equal(before.can, false); assert.match(before.why, /background service/);
      assert.equal(before.service.on, true); assert.equal(before.service.account, SERVICE.winAccount);
      assert.deepEqual(before.service.needs.sort(), [ws, look].sort());
      assert.deepEqual(before.service.look, [look], 'a look-only workspace only needs reading');
      assert.equal((await call('/api/startup', { atSignIn: true })).status, 409);
      // Once the folders can be opened again (as after the owner said yes), they are no longer listed.
      for (const d of [ws, look]) execFileSync(winTool('icacls.exe'), [d, '/remove:d', `*${sid}`], { stdio: 'ignore' });
      assert.deepEqual((await call('/api/startup')).body.service, { on: true, account: SERVICE.winAccount, needs: [], look: [] });
      const checks = (await call('/api/safety')).body.checks;
      assert.ok(checks.some((c: any) => c.id === 'service' && /own account/.test(c.title)));
      const folder = checks.find((c: any) => c.id === 'folder');
      assert.equal(folder.state, 'good'); assert.match(folder.title, /private to the Atlas service/); assert.match(folder.detail, /just two files/);
    });
    const normal = (await call('/api/safety')).body.checks;
    assert.ok(!normal.some((c: any) => c.id === 'service'), 'the line is only shown in service mode');
    assert.match(normal.find((c: any) => c.id === 'folder').title, /private to your account/, 'outside service mode the folder check is unchanged');
  } finally {
    for (const d of [ws, look]) { try { execFileSync(winTool('icacls.exe'), [d, '/remove:d', `*${sid}`], { stdio: 'ignore' }); } catch { /* fine */ } fs.rmSync(d, { recursive: true, force: true }); }
    await rig.close();
  }
});

test('service mode: a folder the service cannot see waits for permission, is never used while waiting, and is fully checked once seen', { skip: !WIN && 'made unreadable with Windows permissions here; Linux was checked for real with a private home folder' }, async () => {
  const base = tmpDir('svc-users');           // stands for the folder that holds every person's own folder
  const profile = tmpDir('svc-profile');      // the service's own profile, which is not the owner's
  const person = path.join(base, 'person'), site = path.join(person, 'garden-club-site'), keys = path.join(person, '.ssh'), other = tmpDir('svc-other');
  fs.mkdirSync(site, { recursive: true }); fs.mkdirSync(keys);
  fs.writeFileSync(path.join(site, 'index.html'), '<h1>Garden club</h1>');
  const sid = /"(S-1-[\d-]+)"/.exec(execFileSync(winTool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }))![1];
  const deny = (d: string) => execFileSync(winTool('icacls.exe'), [d, '/deny', `*${sid}:(RD)`], { stdio: 'ignore' });
  const undeny = (d: string) => { try { execFileSync(winTool('icacls.exe'), [d, '/remove:d', `*${sid}`], { stdio: 'ignore' }); } catch { /* fine */ } };
  const rig = await makeRig(); const call = api(rig);
  const W = (id: string) => `/api/workspaces/${id}`;
  try {
    for (const d of [site, keys, person, other]) deny(d);
    await withEnv({ ATLAS_SERVICE: '1', ATLAS_SERVICE_ACCOUNT: SERVICE.winAccount, PUBLIC: path.join(base, 'Public'), USERPROFILE: profile }, async () => {
      const added = await call('/api/workspaces', { path: site, write: true, name: 'site' });
      assert.equal(added.status, 200, JSON.stringify(added.body));
      assert.equal(added.body.waiting, true); assert.equal(added.body.exists, false);
      assert.equal(added.body.why, 'Atlas is waiting for your permission to use this folder. Answer the question in the Atlas window.');
      const id = added.body.id;
      // Only checks that need no disk were possible, and they still refuse the folders that are never shared.
      assert.match((await call('/api/workspaces', { path: keys })).body.error, /hidden settings/);
      assert.match((await call('/api/workspaces', { path: person })).body.error, /whole user folder/);
      const missing = await call('/api/workspaces', { path: path.join(person, 'not-there') });
      assert.match(missing.body.error ?? JSON.stringify(missing), /not found/, 'a folder that is really missing is refused as before');
      assert.equal((await call('/api/workspaces', { path: site + '\\..\\garden-club-site' })).status, 400, 'no ".." in a waiting path');
      const listed = (await call('/api/workspaces')).body.workspaces.find((w: any) => w.id === id);
      assert.equal(listed.waiting, true); assert.equal(listed.exists, false); assert.match(listed.why, /waiting for your permission/);
      assert.ok((await call('/api/startup')).body.service.needs.includes(site), 'the desktop app is asked to get permission');
      // While waiting it can never be read, written, searched or run in.
      for (const p of [`${W(id)}/tree`, `${W(id)}/file?path=index.html`, `${W(id)}/search?q=garden`, `${W(id)}/git`]) {
        const r = await call(p); assert.equal(r.status, 403, p); assert.match(r.body.error, /waiting for your permission/);
      }
      assert.equal((await call(`${W(id)}/file`, { path: 'new.txt', text: 'x', create: true })).status, 403);
      assert.equal(fs.existsSync(path.join(site, 'new.txt')), false);
      assert.equal(rig.core.parts.terminal.allowed(id), false);
      assert.throws(() => rig.core.workspaces.get(id), /waiting for your permission/);
      // A change of name keeps it waiting (it is saved as stored, never as listed).
      await fetch(rig.core.url + W(id), { method: 'PATCH', headers: { Authorization: 'Bearer ' + rig.core.token, ...J }, body: JSON.stringify({ name: 'garden' }) });
      assert.equal(rig.core.store.getSetting<any[]>('workspaces', []).find(w => w.id === id).waiting, true);

      // The owner said yes: the folder can be seen, every normal check runs, and it becomes a normal workspace.
      undeny(site);
      const ready = (await call('/api/workspaces')).body.workspaces.find((w: any) => w.id === id);
      assert.equal(ready.exists, true); assert.equal(ready.waiting, undefined); assert.equal(ready.path, fs.realpathSync(site));
      const tree = await call(`${W(id)}/tree`);
      assert.equal(tree.status, 200); assert.ok(tree.body.entries.some((e: any) => e.name === 'index.html'));
      assert.ok(!(await call('/api/startup')).body.service.needs.includes(site));

      // A waiting folder that turns out to be a link to a system folder never becomes usable, and says why.
      const link = path.join(base, 'shortcut');
      fs.symlinkSync(process.env.SystemRoot || 'C:\\Windows', link, 'junction');
      const stored = rig.core.store.getSetting<any[]>('workspaces', []);
      rig.core.store.setSetting('workspaces', [...stored, { id: 'aaaaaaaaaaaa', name: 'link', path: link, write: true, addedAt: Date.now(), waiting: true }]);
      const bad = (await call('/api/workspaces')).body.workspaces.find((w: any) => w.id === 'aaaaaaaaaaaa');
      assert.equal(bad.exists, false); assert.match(bad.why, /cannot be used: That is a system folder/);
      const r = await call(`${W('aaaaaaaaaaaa')}/tree`); assert.equal(r.status, 403); assert.match(r.body.error, /system folder/);
      assert.equal(rig.core.store.getSetting<any[]>('workspaces', []).find(w => w.id === 'aaaaaaaaaaaa').waiting, true, 'it stays waiting, so it is checked again every time');
      assert.ok(!(await call('/api/startup')).body.service.needs.includes(link), 'permission would not make it usable, so the owner is not asked');
      fs.rmSync(link);
    });
    // Outside service mode nothing changes: the folder is checked and added exactly as before, never "waiting".
    const plain = await call('/api/workspaces', { path: other });
    assert.equal(plain.status, 200); assert.equal(plain.body.waiting, undefined); assert.equal(plain.body.path, fs.realpathSync(other));
  } finally {
    for (const d of [site, keys, person, other]) undeny(d);
    await rig.close();
    for (const d of [base, profile, other]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('the never-shared folders include every person\'s own folder, not only this account\'s', () => {
  const o = { sys: 'linux' as Sys, home: '/var/lib/atlas-ai-command', env: {}, usersRoot: '/home' };
  assert.match(folderRefusal('/home/name', o) ?? '', /whole user folder/);
  assert.match(folderRefusal('/home/name/.ssh/keys', o) ?? '', /hidden settings/);
  assert.match(folderRefusal('/home/name/../../etc', o) ?? '', /not a folder/);
  assert.equal(folderRefusal('/home/name/projects/site', o), null);
  const w = { sys: 'win32' as Sys, home: 'C:\\Windows\\ServiceProfiles\\AtlasAICommand', env: {}, usersRoot: 'C:\\Users' };
  assert.match(folderRefusal('C:\\Users\\you', w) ?? '', /whole user folder/);
  assert.match(folderRefusal('C:\\Users\\you\\AppData\\Roaming\\x', w) ?? '', /system folder/);
  assert.equal(folderRefusal('C:\\Users\\you\\projects\\site', w), null);
});

test('the core stops gently when its input is closed, as the Windows service asks it to', async () => {
  const dir = tmpDir('stdin-stop');
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'core', 'main.ts')], { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, ATLAS_DATA_DIR: dir, ATLAS_STOP_ON_STDIN: '1', NODE_NO_WARNINGS: '1', ATLAS_NO_GPU: '1', ATLAS_SKIP_ACL: '1' } });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const ended = new Promise<number | null>(res => child.on('exit', code => res(code)));
  try {
    await until(() => out.includes('ATLAS_READY'), 30000, 'the core to start');
    assert.ok(fs.existsSync(path.join(dir, 'runtime.json')));
    child.stdin.end();
    assert.equal(await ended, 0, out.slice(-500));
    assert.equal(fs.existsSync(path.join(dir, 'runtime.json')), false, 'it tidied up as on a normal stop');
  } finally { if (child.exitCode === null) child.kill(); }
});

test('the Windows service program builds with the compiler that is part of Windows', { skip: (!WIN || !fs.existsSync(path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'))) && 'needs Windows and its C# compiler' }, () => {
  const out = tmpDir('csc');
  const exe = path.join(out, 'AtlasService.exe');
  try {
    execFileSync(path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
      ['/nologo', '/target:exe', '/r:System.ServiceProcess.dll', `/out:${exe}`, path.join(ROOT, 'tools', 'service', 'AtlasService.cs')], { stdio: 'pipe', timeout: 120000 });
    fs.writeFileSync(path.join(out, 'AtlasService.conf'), windowsServiceConf({ node: process.execPath, script: CORE_SCRIPT, program: ROOT, dataDir: out, account: SERVICE.winAccount }));
    assert.match(execFileSync(exe, ['--check'], { encoding: 'utf8' }), /^ok/);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('the sign-in entry can be written and read back through the test folder only', async () => {
  await withEnv({ ATLAS_STARTUP_TEST_SYSTEM: 'win32' }, async () => {
    await writeSignIn({ valueName: 'Atlas AI Command test' }, [SPACED, '--hidden']);
    assert.equal(await readSignIn({ valueName: 'Atlas AI Command test' }), `"${SPACED}" --hidden`);
    await writeSignIn({ valueName: 'Atlas AI Command test' }, null);
    assert.equal(await readSignIn({ valueName: 'Atlas AI Command test' }), null);
  });
});

// ---------- the data folder of the service, when it already exists (stand-in folders in a scratch place)

const SVC = serviceSid(SERVICE.name), OWNER = 'S-1-5-21-11-22-33-1001';
const GOOD = windowsDataSddl(SVC, OWNER);
const goodAcl = async (p: string[]) => p.map(() => GOOD);

test('an existing service data folder: only the system, administrators and the service may have any entry at all', () => {
  assert.equal(dataAclProblem(GOOD, SVC, OWNER), null);
  assert.equal(dataAclProblem(GOOD.replace('O:BA', 'O:SY'), SVC, OWNER), null);
  assert.equal(dataAclProblem(`O:${SVC}D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;FA;;;${SVC})`, SVC, OWNER), null, 'owned by the service itself');
  assert.match(dataAclProblem(GOOD + '(A;OICI;FA;;;S-1-5-21-11-22-33-4444)', SVC, OWNER)!, /S-1-5-21-11-22-33-4444 has an entry/, 'a planted entry for someone else');
  assert.match(dataAclProblem(GOOD + '(D;;FA;;;S-1-5-21-11-22-33-4444)', SVC, OWNER)!, /has an entry/, 'any entry at all, even a refusal');
  assert.match(dataAclProblem(GOOD + '(A;OICIID;FR;;;BU)', SVC, OWNER)!, /S-1-5-32-545 has an entry/, 'even only reading');
  assert.match(dataAclProblem(GOOD.replace('(A;;RC;;;', '(A;;FA;;;'), SVC, OWNER)!, /has an entry/, 'the owner may only read it');
  assert.match(dataAclProblem(GOOD.replace('O:BA', 'O:S-1-5-21-11-22-33-4444'), SVC, OWNER)!, /owned by/, 'made by someone else');
});

test('an existing service data folder is refused when planted (Windows stand-in folders)', { skip: !WIN && 'Windows junctions and permission lists' }, async () => {
  const base = tmpDir('svc-planted');
  try {
    // A folder this account made is refused: an ordinary account could have made it.
    const mine = path.join(base, 'mine'); fs.mkdirSync(mine);
    assert.match((await existingDataProblem(mine, { sys: 'win32', svcSid: SVC, ownerSid: OWNER }))!, /owned by an account/);
    // With a perfect permission list, the contents still decide.
    const prev = path.join(base, 'previous'); fs.mkdirSync(prev);
    for (const f of ['token', 'runtime.json', 'atlas.db', 'atlas.db-wal', 'engine-key', 'token.1234.tmp']) fs.writeFileSync(path.join(prev, f), 'x');
    for (const d of ['engines', 'models', 'spaces', 'logs']) fs.mkdirSync(path.join(prev, d));
    assert.equal(await existingDataProblem(prev, { sys: 'win32', svcSid: SVC, ownerSid: OWNER, acl: goodAcl }), null, 'what an earlier install leaves is fine');
    fs.writeFileSync(path.join(prev, 'notes.txt'), 'x');
    assert.match((await existingDataProblem(prev, { sys: 'win32', svcSid: SVC, ownerSid: OWNER, acl: goodAcl }))!, /holds "notes.txt"/, 'anything else is refused');
    fs.rmSync(path.join(prev, 'notes.txt'));
    // A junction inside, to someone else's folder.
    const target = path.join(base, 'someone-else'); fs.mkdirSync(target);
    fs.rmdirSync(path.join(prev, 'spaces')); fs.symlinkSync(target, path.join(prev, 'spaces'), 'junction');
    assert.match((await existingDataProblem(prev, { sys: 'win32', svcSid: SVC, ownerSid: OWNER, acl: goodAcl }))!, /"spaces" in it is a link or junction/);
    fs.rmSync(path.join(prev, 'spaces'));
    fs.writeFileSync(path.join(prev, 'logs.txt'), 'x'); fs.rmSync(path.join(prev, 'logs.txt'));
    fs.rmSync(path.join(prev, 'logs'), { recursive: true }); fs.writeFileSync(path.join(prev, 'logs'), 'x');
    assert.match((await existingDataProblem(prev, { sys: 'win32', svcSid: SVC, ownerSid: OWNER, acl: goodAcl }))!, /"logs" in it is not a folder/);
    // The data folder itself a junction.
    const link = path.join(base, 'Atlas AI Command'); fs.symlinkSync(target, link, 'junction');
    assert.match((await existingDataProblem(link, { sys: 'win32', svcSid: SVC, ownerSid: OWNER, acl: goodAcl }))!, /link or junction/);
    assert.match(dataContentsProblem(path.join(base, 'nope'))!, /could not be read/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('an existing data folder is checked at every level: every item must be the service\'s own, with no entry for anyone else and no link', { skip: !WIN && 'Windows permission lists; Linux was checked for real' }, async () => {
  const base = tmpDir('svc-deep');
  try {
    const prev = path.join(base, 'previous');
    fs.mkdirSync(path.join(prev, 'engines', 'llama'), { recursive: true }); fs.mkdirSync(path.join(prev, 'confine'));
    fs.writeFileSync(path.join(prev, 'engines', 'llama', 'llama-server.exe'), 'x'); fs.writeFileSync(path.join(prev, 'token'), 'x');
    const o = { sys: 'win32' as Sys, svcSid: SVC, ownerSid: OWNER };
    assert.equal(await existingDataProblem(prev, { ...o, acl: goodAcl }), null);
    // A planted entry deep inside, on what the service would run.
    const planted = (target: string, sddl: string) => async (p: string[]) => p.map(x => x === target ? sddl : GOOD);
    const exe = path.join(prev, 'engines', 'llama', 'llama-server.exe');
    assert.match((await existingDataProblem(prev, { ...o, acl: planted(exe, GOOD + '(A;;FA;;;S-1-5-21-11-22-33-4444)') }))!, /"engines\\llama\\llama-server.exe" in it: the account S-1-5-21-11-22-33-4444 has an entry/);
    // A folder inside made by another account (its owner), as if it had been made in the moment before the list was set.
    assert.match((await existingDataProblem(prev, { ...o, acl: planted(path.join(prev, 'confine'), GOOD.replace('O:BA', 'O:S-1-5-21-11-22-33-4444')) }))!, /"confine" in it: it is owned by an account/);
    // A junction anywhere inside.
    fs.symlinkSync(base, path.join(prev, 'engines', 'llama', 'more'), 'junction');
    assert.match((await existingDataProblem(prev, { ...o, acl: goodAcl }))!, /"engines\\llama\\more" in it is a link or junction/);
    fs.rmSync(path.join(prev, 'engines', 'llama', 'more'));
    // Too much to check is a refusal, not a partial check.
    assert.match((await existingDataProblem(prev, { ...o, acl: goodAcl, cap: 2 }))!, /more than 2/);
    assert.ok('items' in walkInside(prev));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a failed install never leaves a data folder a later install would trust', () => {
  const base = tmpDir('svc-undo');
  try {
    const a = path.join(base, 'Atlas AI Command');
    fs.mkdirSync(a); fs.writeFileSync(path.join(a, 'service.json'), '{}');
    assert.deepEqual(undoNewFolder(a, ['service.json']), { how: 'removed', where: a }, 'only what this run wrote: removed');
    assert.equal(fs.existsSync(a), false);
    fs.mkdirSync(a); fs.mkdirSync(path.join(a, 'engines'));
    const r = undoNewFolder(a, ['service.json']);
    assert.equal(r.how, 'renamed'); assert.match(r.where, /\(untrusted /);
    assert.equal(fs.existsSync(a), false, 'nothing is left under the trusted name'); assert.ok(fs.existsSync(path.join(r.where, 'engines')), 'what was planted is kept for the administrator to look at');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('Windows: the data folder is made with its permission list in the same step, and refused if anything is already there', { skip: !WIN && 'Windows' }, async () => {
  const base = tmpDir('svc-make');
  const me = /"(S-1-[\d-]+)"/.exec(execFileSync(winTool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }))![1];
  const dir = path.join(base, 'Atlas AI Command');
  try {
    // (Administrators would own it in a real install; this account must own it here, and keeps full rights so the test can tidy up.)
    const want = windowsDataSddl(SVC, me).replace('O:BA', `O:${me}`).replace('(A;;RC;;;', '(A;OICI;FA;;;');
    const made = await makeFolderWithAcl(dir, want);
    assert.ok(made.ok && sameAcl(made.sddl, want), JSON.stringify(made));
    assert.ok(made.ok && !/ID;/.test(made.sddl), 'nothing inherited from the folder above, at any moment');
    const again = await makeFolderWithAcl(dir, want);
    assert.equal(again.ok, false); assert.match((again as any).why, /already there/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('Windows: a folder is held so it cannot be renamed or replaced while it is shared, and must be the very same folder', { skip: !WIN && 'Windows' }, async () => {
  const base = tmpDir('svc-hold');
  try {
    const d = path.join(base, 'site'); fs.mkdirSync(d);
    const st = fs.statSync(d, { bigint: true }); const id = { real: d, dev: String(st.dev), ino: String(st.ino) };
    process.env.ATLAS_TEST_RA = d; process.env.ATLAS_TEST_RB = d + '-moved'; process.env.ATLAS_TEST_RP = base; process.env.ATLAS_TEST_RQ = base + '-moved';
    const probe = 'for (const [a,b] of [[process.env.ATLAS_TEST_RA,process.env.ATLAS_TEST_RB],[process.env.ATLAS_TEST_RP,process.env.ATLAS_TEST_RQ]]) { try { require(`fs`).renameSync(a,b); console.log(`ALLOWED`) } catch (e) { console.log(e.code) } }';
    const held = await runOnHeldFolder(id, process.execPath, ['-e', probe]);
    assert.equal(held.code, 0); assert.ok(!/ALLOWED/.test(held.out), held.out);
    assert.deepEqual(held.out.split(/\r?\n/).map(x => x.trim()), ['EBUSY', 'EPERM'], 'neither the folder nor the one above it can be renamed meanwhile');
    const other = await runOnHeldFolder({ ...id, ino: '12345' }, process.execPath, ['-e', 'console.log(1)']);
    assert.equal(other.code, 93); assert.match(other.out, /NOT-SAME/);
  } finally {
    for (const k of ['ATLAS_TEST_RA', 'ATLAS_TEST_RB', 'ATLAS_TEST_RP', 'ATLAS_TEST_RQ']) delete process.env[k];
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('a fresh data folder gets exactly one complete permission list, read back and compared (Windows stand-in)', { skip: !WIN && 'Windows permission lists' }, async () => {
  const base = tmpDir('svc-fresh');
  const me = /"(S-1-[\d-]+)"/.exec(execFileSync(winTool('whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }))![1];
  try {
    const dir = path.join(base, 'Atlas AI Command'); fs.mkdirSync(dir);
    // (In a real install the administrator keeps full rights inside the folder; here the file stands beside it.)
    const f = path.join(base, 'service.json'); fs.writeFileSync(f, '{}');
    // The real list has administrators as owner; without administrator rights this test can only make itself the owner.
    const want = windowsDataSddl(SVC, me).replace('O:BA', `O:${me}`);
    const got = await setExactAcl(dir, want);
    assert.ok(sameAcl(got, want), `read back: ${got}`);
    assert.ok(!/ID;/.test(got.split('D:')[1]), 'nothing inherited from the folder above');
    assert.equal(sameAcl(got + '(A;;FR;;;BU)', want), false, 'one entry more is a difference');
    assert.equal(sameAcl(got.replace('D:PAI', 'D:AI'), want), false, 'not protected is a difference');
    assert.equal(sameAcl(got.replace(`0x1301bf;;;${SVC}`, `FA;;;${SVC}`), want), false, 'other rights are a difference');
    // The service file gets its own exact list too.
    const fwant = windowsMarkerSddl(SVC, me).replace('O:BA', `O:${me}`);
    const fgot = await setExactAcl(f, fwant, false);
    assert.ok(sameAcl(fgot, fwant), `read back: ${fgot}`);
  } finally {
    // Put back rights this account can delete with (it is the owner, so it may always add to the list).
    for (const [p, d] of [[path.join(base, 'Atlas AI Command'), true], [path.join(base, 'service.json'), false]] as [string, boolean][]) {
      try { execFileSync(winTool('icacls.exe'), [p, '/grant', `*${me}:${d ? '(OI)(CI)' : ''}F`], { stdio: 'ignore' }); } catch { /* not there */ }
    }
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('the program the service runs is checked whole: links refused on Windows, and a limit that refuses rather than skips', () => {
  const base = tmpDir('svc-tree');
  try {
    fs.mkdirSync(path.join(base, 'src', 'core'), { recursive: true });
    fs.writeFileSync(path.join(base, 'src', 'core', 'main.ts'), 'x'); fs.writeFileSync(path.join(base, 'package.json'), '{}');
    const roots = programRoots(base);
    assert.deepEqual(roots.map(r => path.relative(base, r.path)), ['', 'package.json', 'src']);
    const ok = programTree(roots, { inside: base });
    assert.ok('items' in ok && ok.items.length === 5, JSON.stringify(ok));
    assert.match((programTree(roots, { inside: base, cap: 3 }) as any).problem, /more than 3/);
    if (WIN) {
      fs.symlinkSync(os.tmpdir(), path.join(base, 'src', 'elsewhere'), 'junction');
      assert.match((programTree(roots, { inside: base }) as any).problem, /link or junction/);
    }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('before asking about a folder: the real folder is found, links are refused, and the grant only goes to the very same folder', async () => {
  const base = fs.realpathSync.native(tmpDir('svc-grant'));
  // The scratch folder is inside this account's AppData, which is never shared: pretend the profile is elsewhere.
  const oldProfile = process.env.USERPROFILE, oldHome = process.env.HOME, oldPublic = process.env.PUBLIC;
  process.env.USERPROFILE = process.env.HOME = path.join(base, 'profile'); process.env.PUBLIC = path.join(base, 'users', 'Public');
  try {
    const site = path.join(base, 'garden-club-site'); fs.mkdirSync(site);
    const ok = prepareGrant(site, { sys: SYS_HERE });
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.equal((ok as any).id.real, site);
    assert.ok(sameFolder((ok as any).id, site));
    // The text the core sent must name the real folder, not lead to it through a link or junction.
    const link = path.join(base, 'shortcut'); fs.symlinkSync(site, link, WIN ? 'junction' : 'dir');
    const viaLink = prepareGrant(link, { sys: SYS_HERE });
    assert.equal(viaLink.ok, false); assert.match((viaLink as any).message, /really .*garden-club-site/);
    assert.equal(linkOnPath(path.join(link, 'inner')), link);
    // A folder swapped for another between the question and the grant is noticed.
    const id = (ok as any).id;
    // Using the folder does not make it another one.
    fs.writeFileSync(path.join(site, 'index.html'), 'x'); fs.mkdirSync(path.join(site, 'img')); if (!WIN) fs.chmodSync(site, 0o750);
    assert.ok(sameFolder(id, site), 'the same folder after files were added');
    // Linux often gives a new folder the file number of the one just deleted, so this is done several times. The short wait
    // is there because its clock for files moves in steps of a few milliseconds.
    for (let n = 0; n < 5; n++) {
      const before = (prepareGrant(site, { sys: SYS_HERE }) as any).id;
      await new Promise(r => setTimeout(r, 30));
      fs.rmSync(site, { recursive: true }); fs.mkdirSync(site);
      assert.equal(sameFolder(before, site), false, 'a new folder with the same name is not the same folder');
      assert.equal(sameFolder(id, site), false, 'nor is it the first one');
    }
    // The time is what tells them apart there; Windows goes by its own numbers, as before.
    const now = (prepareGrant(site, { sys: SYS_HERE }) as any).id;
    assert.equal(now.born === undefined, WIN);
    if (!WIN) assert.equal(sameFolder({ ...now, born: '1' }, site), false);
    assert.match((prepareGrant(path.join(base, 'missing'), { sys: SYS_HERE }) as any).message, /not found/);
  } finally {
    for (const [k, v] of [['USERPROFILE', oldProfile], ['HOME', oldHome], ['PUBLIC', oldPublic]] as [string, string | undefined][]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test('Linux: the owner is told plainly about the folders above that the service must pass through', () => {
  assert.equal(passThroughWords([]), '');
  const words = passThroughWords(['/home/you']);
  assert.match(words, /let through the folder above it: \/home\/you/);
  assert.match(words, /open, by name, any file in it that every account on this PC may read/);
  assert.match(words, /outside your home folder/);
});

test.after(() => { fs.rmSync(SCRATCH, { recursive: true, force: true }); void os; });
