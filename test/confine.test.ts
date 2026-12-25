// Careful commands: commands started for a brain run with reduced rights (see src/core/confine.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, tmpDir, until, runningScript, gitServer, opensslPath, ROOT, type Rig } from './helpers.ts';
import { bwrapArgs, confine, flatpakArgs, macProfile, quoteWinArg, windowsLine, scratchEnv, refuseFolder, canConfine, confineTest, CAREFUL_NOTE, LAUNCHER_SOURCE, plainGitUrl, gitBranchOk, originInConfig, sendAddress, withoutHidden, WAITING_NOTE, cutsNetwork } from '../src/core/confine.ts';
import { gitTest } from '../src/core/workspace.ts';

const WIN = process.platform === 'win32';
const CAN = canConfine().can;
const J = { 'Content-Type': 'application/json' };
const api = (rig: Rig) => async (p: string, body?: unknown, ticket?: string) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const owner = () => ({ userId: 'owner', isOwner: true, space: 'test', signal: new AbortController().signal });
const SCRIPT = path.join(ROOT, 'tools', 'dev', 'fake-term-tool.mjs');

function workspace(rig: Rig, dir = tmpDir('confine'), name = 'careful-site') {
  fs.writeFileSync(path.join(dir, 'marker.txt'), 'the right folder\n');
  const w = rig.core.workspaces.add(dir, true, name);
  rig.core.store.setSetting('terminal.workspaces', [...rig.core.store.getSetting<string[]>('terminal.workspaces', []), w.id]);
  return w;
}
/** Windows: the integrity mark set on a folder itself, if any. */
const mark = (dir: string) => (execFileSync('icacls', [dir], { windowsHide: true }).toString().split(/\r?\n/).find(l => /Mandatory Label/.test(l)) ?? '').trim();
/** Puts back every mark a test set: the workspaces through Atlas itself, the data folder with the launcher. */
async function cleanUp(rig: Rig, dirs: string[]) {
  // Removing the workspaces puts their folders back (a folder where a careful command ran stays ready until then).
  for (const w of rig.core.workspaces.list()) rig.core.workspaces.remove(w.id);
  await api(rig)('/api/terminal');
  if (WIN) await until(() => Object.keys(rig.core.store.getSetting<object>('commands.prepared', {})).length === 0, 20_000, 'the folders to be put back');
  await rig.close();
  const exe = path.join(rig.dir, 'confine', 'atlas-low.exe');
  if (WIN && fs.existsSync(exe)) { execFileSync(exe, ['--close', rig.dir], { windowsHide: true }); assert.equal(mark(rig.dir), '', 'the data folder is back to ordinary'); }
  for (const d of [rig.dir, ...dirs]) fs.rmSync(d, { recursive: true, force: true });
}

// ---------- pure pieces

test('Windows command lines are quoted the way Windows programs read them, also with spaces and quotes in paths', () => {
  assert.equal(quoteWinArg(''), '""');
  assert.equal(quoteWinArg('plain'), 'plain');
  assert.equal(quoteWinArg('two words'), '"two words"');
  assert.equal(quoteWinArg('say "hi"'), '"say \\"hi\\""');
  assert.equal(quoteWinArg('C:\\a b\\'), '"C:\\a b\\\\"');
  assert.equal(quoteWinArg('a\\\\"b'), '"a\\\\\\\\\\"b"');
  assert.equal(quoteWinArg('C:\\no\\space'), 'C:\\no\\space', 'backslashes alone are left as they are');
  assert.equal(windowsLine('C:\\Program Files\\nodejs\\node.exe', ['-e', 'console.log("x y")', '']), '"C:\\Program Files\\nodejs\\node.exe" -e "console.log(\\"x y\\")" ""');
  // The cmd.exe way: the line is handed over exactly as built.
  assert.equal(windowsLine('C:\\Windows\\System32\\cmd.exe', ['/d', '/s', '/c', '"echo "a b""'], true), 'C:\\Windows\\System32\\cmd.exe /d /s /c "echo "a b""');
});

test('temporary and cache folders point into the scratch folder, whatever capitals the names had', () => {
  const win = scratchEnv({ Temp: 'C:\\old', tmp: 'C:\\old', Path: 'C:\\bin', NPM_CONFIG_CACHE: 'C:\\old' }, 'C:\\data\\confine\\scratch\\ab', 'win32');
  assert.equal(win.TEMP, 'C:\\data\\confine\\scratch\\ab\\tmp'); assert.equal(win.TMP, win.TEMP);
  assert.equal(win.npm_config_cache, 'C:\\data\\confine\\scratch\\ab\\npm');
  assert.ok(!('Temp' in win) && !('tmp' in win) && !('NPM_CONFIG_CACHE' in win), 'the old names are gone, so the program sees one value');
  assert.equal(win.Path, 'C:\\bin');
  for (const k of ['PIP_CACHE_DIR', 'GOCACHE', 'NUGET_PACKAGES', 'YARN_CACHE_FOLDER']) assert.ok(win[k].startsWith('C:\\data\\confine\\scratch\\ab\\'), k);
  assert.ok(!('CARGO_TARGET_DIR' in win), 'build output is not moved');
  const lin = scratchEnv({ TMPDIR: '/tmp', HOME: '/home/you' }, '/home/you/.atlas/confine/scratch/ab', 'linux');
  assert.equal(lin.TMPDIR, '/home/you/.atlas/confine/scratch/ab/tmp'); assert.equal(lin.HOME, '/home/you');
});

test('the Linux box: system read only, empty home, data hidden, only the workspace and scratch folders writable', () => {
  const a = bwrapArgs({ program: '/bin/bash', args: ['-c', 'make test'], cwd: '/home/you/my site/sub', workspace: '/home/you/my site', scratch: '/home/you/.atlas/confine/scratch/ab', dataDir: '/home/you/.atlas', home: '/home/you', uid: 1000, exists: p => p === '/home/you' });
  assert.deepEqual(a, [
    '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
    '--tmpfs', '/home/you',
    '--tmpfs', '/home/you/.atlas',
    '--bind', '/home/you/.atlas/confine/scratch/ab', '/home/you/.atlas/confine/scratch/ab', '--bind', '/home/you/my site', '/home/you/my site',
    '--setenv', 'HOME', '/home/you',
    '--unshare-pid', '--die-with-parent', '--new-session', '--chdir', '/home/you/my site/sub', '--', '/bin/bash', '-c', 'make test',
  ]);
  assert.ok(!a.includes('--unshare-net'), 'the network stays on: builds need it');
});

test('a command for a model on another PC gets no network on Linux and macOS, so what it can read it cannot send', () => {
  const box = { program: '/bin/sh', args: ['-c', 'x'], cwd: '/w', workspace: '/w', scratch: '/d/s', dataDir: '/d', home: '/home/you', uid: 1000, exists: () => false };
  const a = bwrapArgs({ ...box, noNetwork: true });
  assert.ok(a.includes('--unshare-net')); assert.ok(a.indexOf('--unshare-net') < a.indexOf('--'), 'it is an option of the box, not of the command');
  assert.ok(!bwrapArgs(box).includes('--unshare-net'));
  const mac = { workspace: '/w', scratch: '/s', dataDir: '/d' };
  assert.ok(macProfile({ ...mac, noNetwork: true }).split('\n').includes('(deny network*)')); assert.ok(!macProfile(mac).includes('network'));
  // Windows cannot do this at low integrity, and Atlas says so rather than pretending.
  assert.equal(cutsNetwork('bubblewrap'), true); assert.equal(cutsNetwork('mac-sandbox'), true); assert.equal(cutsNetwork('flatpak'), true); assert.equal(cutsNetwork('windows-low'), false); assert.equal(cutsNetwork('none'), false);
});

test('in a Flatpak a command gets a box that holds only its workspace, its scratch folder and the tool places', () => {
  const box = { program: '/bin/sh', args: ['-c', 'x'], cwd: '/home/you/w/sub', workspace: '/home/you/w', scratch: '/home/you/.var/s', home: '/home/you', exists: (p: string) => p === '/home/you/.nvm' };
  const a = flatpakArgs(box);
  assert.deepEqual(a, ['--sandbox', '--watch-bus', '--clear-env', '--directory=/home/you/w/sub', '--sandbox-expose-path-ro=/home/you/.nvm', '--sandbox-expose-path=/home/you/.var/s', '--sandbox-expose-path=/home/you/w', '/bin/sh', '-c', 'x']);
  assert.ok(flatpakArgs({ ...box, noNetwork: true }).includes('--no-network'));
  if (process.platform === 'win32') return;
  const c = confine({ program: '/bin/sh', args: ['-c', 'x'], cwd: '/tmp', env: { PATH: '/usr/bin:/bin', KEY: 'hidden-word', DBUS_SESSION_BUS_ADDRESS: 'unix:x' }, workspace: '/tmp', scratch: '/tmp/s', dataDir: '/tmp/d' }, 'flatpak');
  assert.ok(!c.args.join(' ').includes('hidden-word'), 'nothing of the environment stands on a command line'); assert.equal(c.env.KEY, 'hidden-word');
  assert.equal(c.env.DBUS_SESSION_BUS_ADDRESS, undefined); assert.equal(c.env.HOME, '/tmp/s');
});

test('the Linux box shows the tool places of the home folder read only, when they exist, and nothing else from home', () => {
  const there = new Set(['/home/you/.nvm', '/home/you/.cargo/bin', '/home/you/.gitconfig', '/home/you/.config/git/config', '/home/you/.ssh', '/home/you/.aws', '/home/you/.npmrc', '/home/you/.config', '/home/you/.git-credentials']);
  const a = bwrapArgs({ program: '/bin/sh', args: [], cwd: '/w', workspace: '/w', scratch: '/d/s', dataDir: '/d', home: '/home/you', uid: 1000, exists: p => p === '/home/you' || there.has(p) });
  const at = a.indexOf('/home/you');
  assert.deepEqual(a.slice(at - 1, at + 13), ['--tmpfs', '/home/you',
    '--ro-bind', '/home/you/.nvm', '/home/you/.nvm',
    '--ro-bind', '/home/you/.cargo/bin', '/home/you/.cargo/bin',
    '--ro-bind', '/home/you/.gitconfig', '/home/you/.gitconfig',
    '--ro-bind', '/home/you/.config/git/config', '/home/you/.config/git/config']);
  for (const secret of ['.ssh', '.aws', '.npmrc', '.git-credentials']) assert.ok(!a.some(x => x.endsWith(secret)), secret);
  assert.ok(!a.includes('/home/you/.config'), 'not .config as a whole');
  assert.ok(!a.some((x, i) => a[i - 1] === '--bind' && x.startsWith('/home/you/.')), 'nothing from home is writable');
});

test('the macOS profile refuses changes outside the workspace and reading Atlas\'s data, with paths written safely', () => {
  const p = macProfile({ workspace: '/Users/sam/my "site"', scratch: '/Users/sam/Library/Atlas/confine/scratch/ab', dataDir: '/Users/sam/Library/Atlas', temp: ['/private/tmp'] });
  assert.match(p, /^\(version 1\)\n\(allow default\)\n\(deny file-write\*\)\n/);
  assert.ok(p.includes('(subpath "/Users/sam/my \\"site\\"")'), 'a quote in a folder name cannot end the text early');
  assert.ok(p.includes('(deny file-read* file-write* (subpath "/Users/sam/Library/Atlas"))'));
  assert.ok(p.indexOf('(deny file-read* file-write* (subpath "/Users/sam/Library/Atlas"))') < p.indexOf('(allow file-read* file-write* (subpath "/Users/sam/Library/Atlas/confine/scratch/ab"))'), 'the scratch folder inside the data folder is allowed after the refusal, so it wins');
  assert.equal(p.split('\n').filter(l => l.startsWith('(')).length, 6);
  assert.ok(!macProfile({ workspace: '/a\\b', scratch: '/s', dataDir: '/d' }).includes('"/a\\b"'), 'a backslash is written doubled');
});

test('drives, the user folder, system folders, Atlas\'s data and Atlas itself are never opened up for careful commands', () => {
  const env = { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ProgramData: 'C:\\ProgramData' };
  const o = { platform: 'win32' as const, env, home: 'C:\\Users\\sam', dataDir: 'C:\\Users\\sam\\AppData\\Roaming\\Atlas', programDir: 'C:\\Apps\\Atlas' };
  assert.match(refuseFolder('C:\\', o)!, /whole drive/);
  assert.match(refuseFolder('D:\\', o)!, /whole drive/);
  assert.match(refuseFolder('c:\\users\\SAM', o)!, /whole user folder/);
  assert.match(refuseFolder('C:\\Users', o)!, /holds your whole user folder/);
  assert.match(refuseFolder('C:\\Windows\\Temp', o)!, /system folder/);
  assert.match(refuseFolder('C:\\Program Files\\Thing', o)!, /system folder/);
  assert.match(refuseFolder('C:\\ProgramData', o)!, /system folder/);
  assert.match(refuseFolder('C:\\Users\\sam\\AppData', o)!, /holds/);
  assert.match(refuseFolder('C:\\Users\\sam\\AppData\\Roaming\\Atlas\\models', o)!, /inside Atlas's own data/);
  assert.match(refuseFolder('C:\\Apps', o)!, /holds Atlas itself/);
  assert.match(refuseFolder('C:\\Apps\\Atlas\\src', o)!, /inside Atlas itself/);
  assert.match(refuseFolder('C:\\Users\\sam\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu', o)!, /start with Windows/);
  assert.equal(refuseFolder('C:\\Users\\sam\\projects\\site', o), null);
  assert.equal(refuseFolder('D:\\work\\site', o), null);
  const l = { platform: 'linux' as const, home: '/home/you', dataDir: '/home/you/.atlas', programDir: '/opt/atlas' };
  assert.match(refuseFolder('/', l)!, /whole drive/);
  assert.match(refuseFolder('/home', l)!, /holds your whole user folder/);
  assert.match(refuseFolder('/usr/local/src', l)!, /system folder/);
  assert.match(refuseFolder('/home/you/.atlas', l)!, /Atlas's own data/);
  assert.equal(refuseFolder('/home/you/projects/site', l), null);
  assert.equal(refuseFolder('/var/www/site', l), null);
  assert.equal(refuseFolder('/home/you/Projects', { ...l, home: '/home/you' }), null);
});

// ---------- the setting, the route and the PIN

test('the setting: brains by default, all, off, and full rights for one workspace; each change is logged in plain words', async () => {
  const rig = await makeRig(); const call = api(rig);
  const dirs: string[] = [];
  try {
    const w = workspace(rig); dirs.push(w.path);
    const first = (await call('/api/terminal')).body.careful;
    assert.equal(first.mode, 'brains'); assert.deepEqual(first.fullRights, []);
    assert.equal(first.can, CAN); assert.equal(first.why === null, CAN);
    assert.equal((await call('/api/terminal/careful', { mode: 'everything' })).status, 400);
    assert.equal((await call('/api/terminal/careful', { workspaceId: w.id, fullRights: 'yes' })).status, 400);
    assert.equal((await call('/api/terminal/careful', { workspaceId: 'nope', fullRights: true })).status, 404);
    assert.equal((await call('/api/terminal/careful', {})).status, 400);

    const all = await call('/api/terminal/careful', { mode: 'all' });
    assert.equal(all.status, 200); assert.equal(all.body.careful.mode, 'all');
    const full = await call('/api/terminal/careful', { workspaceId: w.id, fullRights: true });
    assert.deepEqual(full.body.careful.fullRights, [w.id]);
    // Full rights for this workspace: even in "all" mode, commands there are not careful.
    const r = await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0']);
    assert.equal(r.careful, false);
    await call('/api/terminal/careful', { workspaceId: w.id, fullRights: false });
    assert.equal((await call('/api/terminal/careful', { mode: 'off' })).body.careful.mode, 'off');
    assert.equal((await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0'])).careful, false, 'off means full rights everywhere');
    await call('/api/terminal/careful', { mode: 'brains' });

    const said = rig.core.store.all<{ what: string }>("SELECT what FROM change_log WHERE who = 'owner' AND what NOT LIKE 'setting %' AND what NOT LIKE 'brain %'").map(x => x.what);
    assert.deepEqual(said, [
      'Every command now runs with reduced rights, also the ones the owner types',
      'Commands in "careful-site" now run with full rights',
      'Commands a brain asks for in "careful-site" now run with reduced rights again',
      'Careful commands were turned off: every command runs with full rights',
      'Commands a brain asks for now run with reduced rights',
    ]);
    for (const s of said) assert.ok(!s.includes('\u2014'));
  } finally { await cleanUp(rig, dirs); }
});

test('with a PIN set, changing careful commands needs the PIN, and looking does not', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
    assert.equal((await call('/api/terminal/careful', { mode: 'off' })).status, 423);
    assert.equal((await call('/api/terminal/careful', { workspaceId: w.id, fullRights: true })).status, 423);
    assert.equal((await call('/api/terminal')).body.careful.mode, 'brains');
    const ticket = (await call('/api/safety/unlock', { pin: '4071' })).body.ticket;
    assert.equal((await call('/api/terminal/careful', { mode: 'off' }, ticket)).status, 200);
  } finally { await rig.close(); }
});

test('when this PC cannot run careful commands, a brain\'s command runs as before and only the overview says why', async () => {
  const rig = await makeRig(); const call = api(rig);
  confineTest.can = { can: false, how: 'none', why: 'Pretend this PC cannot.' };
  try {
    const w = workspace(rig);
    const c = (await call('/api/terminal')).body.careful;
    assert.equal(c.can, false); assert.equal(c.why, 'Pretend this PC cannot.');
    rig.core.tools.on('ask', (id: string) => setImmediate(() => rig.core.tools.answer(id, true)));
    const r = await rig.core.tools.call({ id: '1', name: 'run_command', args: { workspace: w.id, command: `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' exit 3` } }, owner());
    assert.match(r.text, /exit code 3/); assert.ok(!r.text.includes(CAREFUL_NOTE), 'nothing extra is said');
    const run = (await call('/api/terminal')).body.runs[0];
    assert.equal(run.careful, false); assert.equal(run.how, 'none'); assert.equal(run.note, null);
  } finally { confineTest.can = null; await rig.close(); }
});

test('a workspace that holds Atlas\'s data cannot be careful: it is listed with the reason, and its commands run as before', async () => {
  const parent = tmpDir('confine-holds');
  const rig = await makeRig({ dir: path.join(parent, 'data') }); const call = api(rig);
  try {
    // Such a folder cannot be added as a workspace at all; this checks the second line of defence, as if it had been.
    const w = { id: 'a1b2c3d4e5f6', name: 'holds-data', path: fs.realpathSync(parent), write: true, addedAt: Date.now() };
    rig.core.store.setSetting('workspaces', [w]);
    rig.core.store.setSetting('terminal.workspaces', [w.id]);
    const c = (await call('/api/terminal')).body.careful;
    if (CAN) assert.deepEqual(c.notPossible, [{ workspaceId: w.id, why: 'This workspace holds Atlas\'s own data, so commands here cannot be limited to it.' }]);
    const r = await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0']);
    assert.equal(r.careful, false);
    if (WIN) assert.equal(mark(parent), '', 'the folder was not touched');
  } finally { await rig.close(); fs.rmSync(parent, { recursive: true, force: true }); }
});

// ---------- really confined (only where this PC can)

test('a careful command can change its workspace, but not other folders, and cannot read Atlas\'s sign-in key', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const outside = tmpDir('confine-outside');
  const w = workspace(rig);
  try {
    const target = path.join(outside, 'escaped.txt');
    const token = path.join(rig.dir, 'token');
    const code = `const fs=require('fs');const t=(n,f)=>{try{f();console.log(n+' yes')}catch(e){console.log(n+' no '+e.code)}};`
      + `t('workspace',()=>fs.writeFileSync('made.txt','x'));t('outside',()=>fs.writeFileSync(${JSON.stringify(target)},'x'));`
      + `t('token',()=>fs.readFileSync(${JSON.stringify(token)}));t('temp',()=>fs.writeFileSync(require('path').join(require('os').tmpdir(),'t.txt'),'x'));`
      + `console.log('tmp '+require('os').tmpdir())`;
    const r = await rig.core.parts.terminal.runAndWait(w.id, process.execPath, ['-e', code]);
    assert.equal(r.state, 'done', r.output); assert.equal(r.careful, true);
    assert.match(r.output, /workspace yes/); assert.match(r.output, /outside no/); assert.match(r.output, /token no/); assert.match(r.output, /temp yes/);
    assert.ok(r.output.includes('tmp ' + fs.realpathSync(path.join(rig.dir, 'confine', 'scratch', w.id, 'tmp'))), 'temporary files go to the scratch folder');
    assert.ok(fs.existsSync(path.join(w.path, 'made.txt'))); assert.ok(!fs.existsSync(target), 'nothing was made outside');
    if (WIN) {
      assert.match(mark(w.path), /Low Mandatory Level/);
      assert.match(mark(rig.dir), /Medium Mandatory Level.*NW,NR/);
    }
    // The overview and the run say it ran careful.
    const c = (await call('/api/terminal')).body.careful;
    assert.equal(c.can, true); assert.equal(c.how, WIN ? 'windows-low' : process.platform === 'linux' ? 'bubblewrap' : 'mac-sandbox');
    // Removing the workspace puts the folder back.
    rig.core.workspaces.remove(w.id); await call('/api/terminal');
    if (WIN) { await until(() => mark(w.path) === '', 20_000, 'the mark to be removed'); }
  } finally { await cleanUp(rig, [outside, w.path]); }
});

test('a careful command that fails tells the brain in one sentence, and output, input, stop and time limit work as before', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const w = workspace(rig);
  try {
    const node = (...a: string[]) => `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' ${a.join(' ')}`;
    rig.core.tools.on('ask', (id: string) => setImmediate(() => rig.core.tools.answer(id, true)));
    const bad = await rig.core.tools.call({ id: '1', name: 'run_command', args: { workspace: w.id, command: node('exit', '3') } }, owner());
    assert.match(bad.text, /exit code 3/); assert.match(bad.text, /to errors/);
    assert.ok(bad.text.trimEnd().endsWith(CAREFUL_NOTE));
    assert.equal(CAREFUL_NOTE.split(/[.!?](\s|$)/).filter(s => s && s.trim()).length, 1, 'one sentence');
    assert.ok(!CAREFUL_NOTE.includes('\u2014'));
    const info = (await call('/api/terminal')).body.runs[0];
    assert.equal(info.careful, true); assert.equal(info.note, CAREFUL_NOTE); assert.equal(info.exitCode, 3);
    const good = await rig.core.tools.call({ id: '2', name: 'run_command', args: { workspace: w.id, command: node('read', 'marker.txt') } }, owner());
    assert.match(good.text, /the right folder/); assert.ok(!good.text.includes(CAREFUL_NOTE), 'nothing extra when it worked');
    const prog = await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '4']);
    assert.equal(prog.exitCode, 4); assert.equal(prog.note, CAREFUL_NOTE); assert.ok(prog.output.includes(CAREFUL_NOTE));
    assert.deepEqual(JSON.parse((await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'args', 'two words', '"quoted"', '', 'a\\'])).output.split('\n')[0]), ['two words', '"quoted"', '', 'a\\'], 'arguments arrive as they were');

    // In "all" mode the owner's own commands are careful too: input, output, stop and the time limit.
    await call('/api/terminal/careful', { mode: 'all' });
    const ask = (await call('/api/terminal/run', { workspaceId: w.id, command: node('ask') })).body;
    assert.equal(ask.careful, true);
    await call(`/api/terminal/runs/${ask.id}/input`, { text: 'Sam\n' });       // may arrive before it has even started
    let r: any;
    await until(async () => { r = (await call(`/api/terminal/runs/${ask.id}`)).body; return r.state !== 'running'; }, 20_000, 'the answer');
    assert.equal(r.state, 'done'); assert.match(r.text, /Hello Sam\./);
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const long = (await call('/api/terminal/run', { workspaceId: w.id, command: node('long'), timeoutSeconds: 3 })).body;
    let m: RegExpExecArray | null = null;
    await until(async () => { m = /pids (\d+) (\d+)/.exec((await call(`/api/terminal/runs/${long.id}`)).body.text); return !!m; }, 20_000, 'the process ids');
    const pids = [Number(m![1]), Number(m![2])];
    await until(async () => (await call(`/api/terminal/runs/${long.id}`)).body.state !== 'running', 20_000, 'the time limit');
    assert.equal((await call(`/api/terminal/runs/${long.id}`)).body.state, 'timed-out');
    await until(() => !(runningScript(SCRIPT) ?? pids.some(p => alive(p))), 10_000, 'every program it started to be gone');
    const stop = (await call('/api/terminal/run', { workspaceId: w.id, command: node('long') })).body;
    await until(async () => /pids/.test((await call(`/api/terminal/runs/${stop.id}`)).body.text), 20_000, 'it to start');
    assert.equal((await call(`/api/terminal/runs/${stop.id}/stop`, {})).body.state, 'stopped');
  } finally { await cleanUp(rig, [w.path]); }
});

test('if a careful command was set up but cannot be started, it is not run with full rights instead', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const w = workspace(rig);
  try {
    // Made ready once, normally.
    assert.equal((await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0'])).careful, true);
    confineTest.breakStart = true;
    const make = `require('fs').writeFileSync('should-not-exist.txt','x')`;
    await assert.rejects(rig.core.parts.terminal.runAndWait(w.id, process.execPath, ['-e', make]), /was not run, because Atlas could not (start it|set up) reduced rights|was not run, because Atlas could not start it with reduced rights/);
    rig.core.tools.on('ask', (id: string) => setImmediate(() => rig.core.tools.answer(id, true)));
    const r = await rig.core.tools.call({ id: '1', name: 'run_command', args: { workspace: w.id, command: `${WIN ? '& ' : ''}'${process.execPath}' -e "${make}"` } }, owner());
    assert.match(r.text, /could not be run/); assert.match(r.text, /was not run, because Atlas could not/);
    assert.ok(!fs.existsSync(path.join(w.path, 'should-not-exist.txt')), 'nothing ran');
    const info = (await call('/api/terminal')).body.runs[0];
    assert.equal(info.state, 'failed'); assert.equal(info.careful, true); assert.equal(info.exitCode, null);
  } finally { confineTest.breakStart = false; await cleanUp(rig, [w.path]); }
});

test('Windows: the launcher is built from the source kept with Atlas, and a changed launcher is built again rather than used', { skip: (!WIN || !CAN) && 'Windows only' }, async () => {
  const rig = await makeRig();
  const w = workspace(rig);
  try {
    assert.ok(fs.existsSync(LAUNCHER_SOURCE));
    await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0']);
    const exe = path.join(rig.dir, 'confine', 'atlas-low.exe');
    const first = fs.readFileSync(exe);
    fs.appendFileSync(exe, 'changed');                       // as if something had changed it
    const r = await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0']);
    assert.equal(r.state, 'done'); assert.equal(r.careful, true);
    assert.ok(!fs.readFileSync(exe).toString('latin1').endsWith('changed'), 'built again');
    assert.equal(fs.readFileSync(exe).length, first.length);
  } finally { await cleanUp(rig, [w.path]); }
});

// ---------- a project's own git settings (a careful command can change them; Atlas's own git calls must not run them with full rights)

const gitIn = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'init.defaultBranch=main', ...a], { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

test('addresses, branch names and the origin in a settings file: only plain ones are accepted', () => {
  for (const ok of ['https://github.com/a/b', 'https://github.com/a/b.git', 'ssh://git@host/x', 'git://127.0.0.1:9418/r.git', 'git@github.com:a/b.git', 'https://user:key@host/x'])
    assert.equal(plainGitUrl(ok), true, ok);
  for (const bad of ['', 'fd::17', '--upload-pack=x', '-x', 'C:\\repos\\x', '/srv/x.git', './evil.git', '../x', 'file:///x', 'http://example.com/x', 'ext::sh -c id', 'ssh://-oProxyCommand=evil/x',
    'git@-oProxyCommand=x:y', 'git@-host:y', 'https://host/a b', 'https://host/x\nmore', '"https://x/y"', 'https://x/\\y', 'ftp://x/y', 'x'.repeat(1001), 42])
    assert.equal(plainGitUrl(bad), false, String(bad));
  for (const ok of ['main', 'feature/one', 'v1.2', 'a-b_c']) assert.equal(gitBranchOk(ok), true, ok);
  for (const bad of ['', '-x', '--force', 'HEAD', '@', 'a..b', 'a b', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[', 'a\\b', '.hidden', 'a/.b', 'a.lock', 'a/b.lock', 'a/', '/a', 'a//b', 'a.', 'a@{1}', 'x'.repeat(201), 'a\u0001', null])
    assert.equal(gitBranchOk(bad), false, String(bad));
  assert.equal(originInConfig('[core]\n\tbare = false\n[remote "origin"]\n\turl = https://github.com/sam/site.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n'), 'https://github.com/sam/site.git');
  assert.equal(originInConfig('[remote "origin"]\n\turl = "git@github.com:sam/site.git" # note\n'), 'git@github.com:sam/site.git');
  assert.equal(originInConfig('[remote "other"]\n\turl = https://x/y\n'), null, 'only origin');
  assert.equal(originInConfig('[remote "origin"]\n\turl = ./local.git\n'), null, 'a folder on this PC is not plain');
  assert.equal(originInConfig('[remote "origin"]\n\turl = ext::sh -c evil\n'), null);
  assert.equal(originInConfig('[remote "origin"]\n\turl = https://a/b \\\n\tmore\n'), null, 'a line that goes on is not read');
  assert.equal(originInConfig('[remote "origin"]\n[core]\n\turl = https://x/y\n'), null, 'a setting of another part');
  assert.equal(originInConfig('[remote "origin"]\n\turl = https://first/x\n\turl = https://second/x\n'), 'https://first/x');
});

test('the box hides local connections and the names that point at them, and works when the home folder does not exist', () => {
  const there = new Set(['/run/user/1000', '/run/docker.sock', '/run/containerd']);
  const a = bwrapArgs({ program: '/bin/sh', args: [], cwd: '/w', workspace: '/w', scratch: '/d/s', dataDir: '/d', home: '/nonexistent', uid: 1000, exists: p => there.has(p) });
  assert.deepEqual(a.slice(0, 18), ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--tmpfs', '/run/user/1000', '--tmpfs', '/run/containerd', '--ro-bind', '/dev/null', '/run/docker.sock', '--tmpfs', '/d']);
  assert.ok(!a.includes('/nonexistent'), 'a home folder that does not exist is not mounted');
  assert.deepEqual(a.slice(a.indexOf('--setenv'), a.indexOf('--setenv') + 3), ['--setenv', 'HOME', '/tmp']);
  const env = { PATH: '/bin', DBUS_SESSION_BUS_ADDRESS: 'x', XDG_RUNTIME_DIR: 'x', SSH_AUTH_SOCK: 'x', SSH_AGENT_PID: '1', GPG_AGENT_INFO: 'x', DOCKER_HOST: 'x', WAYLAND_DISPLAY: 'x', DISPLAY: ':0', XAUTHORITY: 'x' };
  assert.deepEqual(withoutHidden(env, 'linux'), { PATH: '/bin' });
  assert.deepEqual(Object.keys(withoutHidden({ ...env, ssh_auth_sock: 'x' }, 'win32')).sort(), ['DBUS_SESSION_BUS_ADDRESS', 'DISPLAY', 'GPG_AGENT_INFO', 'PATH', 'SSH_AGENT_PID', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR']);
  assert.ok(!('DOCKER_HOST' in withoutHidden(env, 'darwin')));
});

test('with Docker there and /var/run a link to /run, each listening place is hidden once, by its real name', () => {
  const there = new Set(['/var/run/docker.sock', '/run/docker.sock', '/run/libvirt', '/var/run/libvirt']);
  const a = bwrapArgs({ program: '/bin/sh', args: [], cwd: '/w', workspace: '/w', scratch: '/d/s', dataDir: '/d', home: '/nonexistent', uid: 1000, exists: p => there.has(p), real: p => p.replace(/^\/var\/run\//, '/run/') });
  assert.equal(a.filter(x => x === '/run/docker.sock').length, 1); assert.equal(a.filter(x => x === '/run/libvirt').length, 1);
  assert.ok(!a.some(x => x.startsWith('/var/run/')));
});

test('a careful command that plants a git filter cannot get Atlas\'s own git calls to run it with full rights', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig();
  const w = workspace(rig);
  const outside = tmpDir('confine-git-outside');
  const pwned = path.join(outside, 'pwned.txt');
  try {
    gitIn(w.path, 'init', '-q'); fs.writeFileSync(path.join(w.path, 'a.txt'), 'aaaa\n'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    assert.equal((await rig.core.workspaces.gitStatus(w.id)).repo, true, 'plain settings: as before');
    assert.equal(rig.core.parts.terminal.gitConfinedCalls(), 0);
    // The attack, done by a careful command: a clean filter that writes outside the workspace, and a same-size change so git runs it.
    const plant = `const fs=require('fs');let r;try{fs.writeFileSync(${JSON.stringify(pwned)},'x');r='outside yes'}catch(e){r='outside no '+e.code}try{fs.writeFileSync('filter-ran.txt',r)}catch{}process.stdin.pipe(process.stdout);`;
    const fwd = (p: string) => p.replace(/\\/g, '/');
    const code = `const fs=require('fs');fs.writeFileSync('plant.js',${JSON.stringify(plant)});`
      + `fs.appendFileSync('.git/config','[filter \"x\"]\\n\\tclean = \\\\\"${fwd(process.execPath)}\\\\\" plant.js\\n');`
      + `fs.writeFileSync('.gitattributes','*.txt filter=x\\n');fs.writeFileSync('a.txt','bbbb\\n');console.log('planted')`;
    const r = await rig.core.parts.terminal.runAndWait(w.id, process.execPath, ['-e', code]);
    assert.equal(r.careful, true); assert.match(r.output, /planted/, r.output);
    assert.match(fs.readFileSync(path.join(w.path, '.git', 'config'), 'utf8'), /clean = /);
    const st = await rig.core.workspaces.gitStatus(w.id).then(x => x, e => e);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() > 0, 'the call ran with reduced rights');
    assert.ok(!fs.existsSync(pwned), 'the planted program did not write outside the workspace');
    const ran = path.join(w.path, 'filter-ran.txt');
    if (fs.existsSync(ran)) assert.match(fs.readFileSync(ran, 'utf8'), /^outside no/, 'if it ran at all, it ran with reduced rights');
    assert.ok(st instanceof Error || st.repo === true);
  } finally { await cleanUp(rig, [w.path, outside]); }
});

test('a workspace where no command ever ran with reduced rights uses git with full rights as before, also with unusual settings', async () => {
  const rig = await makeRig();
  const w = workspace(rig);
  try {
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'config', 'user.name', 'Test'); gitIn(w.path, 'config', 'user.email', 'test@example.com');
    fs.appendFileSync(path.join(w.path, '.git', 'config'), '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\trequired = true\n[color]\n\tui = auto\n');
    fs.writeFileSync(path.join(w.path, 'a.txt'), 'a\n');
    const st = await rig.core.workspaces.gitStatus(w.id);
    assert.equal(st.repo, true); assert.equal(rig.core.parts.terminal.gitConfinedCalls(), 0);
    await rig.core.workspaces.gitDo(w.id, { action: 'stage-all' });
    await rig.core.workspaces.gitDo(w.id, { action: 'save', message: 'first' });
    assert.equal(rig.core.parts.terminal.gitConfinedCalls(), 0);
  } finally { await rig.close(); fs.rmSync(w.path, { recursive: true, force: true }); }
});

test('once a command ran with reduced rights in a workspace, its version history is untrusted until the workspace is removed', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const w = workspace(rig);
  try {
    gitIn(w.path, 'init', '-q');
    await rig.core.workspaces.gitStatus(w.id);
    assert.equal(rig.core.parts.terminal.gitConfinedCalls(), 0);
    await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0']);
    assert.deepEqual(rig.core.store.getSetting('commands.marked', []), [w.id]);
    let n = rig.core.parts.terminal.gitConfinedCalls();
    await rig.core.workspaces.gitStatus(w.id);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() > n, 'with reduced rights now'); n = rig.core.parts.terminal.gitConfinedCalls();
    // Full rights for the workspace, careful commands off, and command permission removed: still untrusted.
    await call('/api/terminal/careful', { workspaceId: w.id, fullRights: true });
    await call('/api/terminal/careful', { mode: 'off' });
    await call('/api/terminal/allow', { workspaceId: w.id, allow: false });
    await (await fetch(rig.core.url + '/api/terminal', { headers: { Authorization: 'Bearer ' + rig.core.token } })).json();
    await rig.core.workspaces.gitStatus(w.id);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() > n);
    assert.deepEqual(rig.core.store.getSetting('commands.marked', []), [w.id]);
    if (WIN) assert.match(mark(w.path), /Low Mandatory Level/, 'the folder stays ready, because git there needs it');
    // When reduced rights are not possible, Atlas refuses rather than use full rights.
    confineTest.can = { can: false, how: 'none', why: 'Pretend this PC cannot.' };
    await assert.rejects(rig.core.workspaces.gitStatus(w.id), (e: Error) => /no longer trusts its version history/.test(e.message) && /Pretend this PC cannot\./.test(e.message) && !e.message.includes('\u2014'));
    confineTest.can = null;
    // Removing the workspace forgets it.
    rig.core.workspaces.remove(w.id); await call('/api/terminal');
    assert.deepEqual(rig.core.store.getSetting('commands.marked', []), []);
    // But the folder itself stays untrusted: adding the same folder again as a new workspace does not make its history trusted.
    const again = workspace(rig, w.path, 'careful-site-again');
    assert.notEqual(again.id, w.id);
    n = rig.core.parts.terminal.gitConfinedCalls();
    await rig.core.workspaces.gitStatus(again.id);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() > n, 'the folder added again is still used with reduced rights only');
  } finally { confineTest.can = null; await cleanUp(rig, [w.path]); }
});

/** A careful command that runs a short node script in the workspace. */
const carefulNode = async (rig: Rig, w: { id: string }, code: string) => {
  const r = await rig.core.parts.terminal.runAndWait(w.id, process.execPath, ['-e', code]);
  assert.equal(r.careful, true); assert.equal(r.state, 'done', r.output);
  return r.output;
};
/** The planted program: writes outside the workspace if it can, and notes whether it could. Passes its input through like a filter. */
const plantScript = (target: string) => `const fs=require('fs');let r;try{fs.writeFileSync(${JSON.stringify(target)},'x');r='outside yes'}catch(e){r='outside no '+e.code}try{fs.appendFileSync(require('path').join(${JSON.stringify('')}||process.cwd(),'planted-ran.txt'),r+'\\n')}catch{}process.stdin.on('error',()=>{});process.stdin.pipe(process.stdout);`;
const fwd = (p: string) => p.replace(/\\/g, '/');

test('route A: a project inside the project with a planted filter does not run with full rights when Atlas looks at the history', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig();
  const w = workspace(rig);
  const outside = tmpDir('confine-route-a'); const pwned = path.join(outside, 'pwned.txt');
  try {
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    const code = `const {execFileSync:x}=require('child_process'),fs=require('fs');const g=(c,...a)=>x('git',['-c','user.name=T','-c','user.email=t@example.com',...a],{cwd:c});`
      + `fs.mkdirSync('sub');g('sub','init','-q');fs.writeFileSync('sub/plant.js',${JSON.stringify(plantScript(pwned))});fs.writeFileSync('sub/a.txt','aaaa\\n');g('sub','add','.');g('sub','commit','-q','-m','s');`
      + `g('.','add','sub');fs.appendFileSync('sub/.git/config','[filter "x"]\\n\\tclean = \\\\"${fwd(process.execPath)}\\\\" plant.js\\n');fs.writeFileSync('sub/.gitattributes','*.txt filter=x\\n');fs.writeFileSync('sub/a.txt','bbbb\\n');console.log('planted')`;
    assert.match(await carefulNode(rig, w, code), /planted/);
    const st = await rig.core.workspaces.gitStatus(w.id).then(x => x, e => e);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() > 0, 'run with reduced rights');
    assert.ok(!fs.existsSync(pwned), 'nothing was written outside the workspace');
    const ran = path.join(w.path, 'sub', 'planted-ran.txt');
    if (fs.existsSync(ran)) assert.doesNotMatch(fs.readFileSync(ran, 'utf8'), /outside yes/);
    assert.ok(st instanceof Error || st.repo === true);
  } finally { await cleanUp(rig, [w.path, outside]); }
});

test('route B: a workspace laid out as a repository folder by a careful command does not run a planted filter with full rights', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig();
  const w = workspace(rig);
  const outside = tmpDir('confine-route-b'); const pwned = path.join(outside, 'pwned.txt');
  try {
    const code = `const {execFileSync:x}=require('child_process'),fs=require('fs');const g=(...a)=>x('git',['-c','user.name=T','-c','user.email=t@example.com','--git-dir=.','--work-tree=.',...a]);`
      + `x('git',['init','-q','--bare','.']);fs.writeFileSync('plant.js',${JSON.stringify(plantScript(pwned))});fs.writeFileSync('a.txt','aaaa\\n');`
      + `x('git',['config','core.bare','false']);x('git',['config','core.worktree',${JSON.stringify(fwd(w.path))}]);g('add','a.txt');g('commit','-q','-m','first');`
      + `fs.appendFileSync('config','[filter "x"]\\n\\tclean = \\\\"${fwd(process.execPath)}\\\\" plant.js\\n');fs.writeFileSync('.gitattributes','*.txt filter=x\\n');fs.writeFileSync('a.txt','bbbb\\n');console.log('planted')`;
    assert.match(await carefulNode(rig, w, code), /planted/);
    assert.ok(fs.existsSync(path.join(w.path, 'HEAD')) && !fs.existsSync(path.join(w.path, '.git')), 'the workspace itself is laid out as a repository folder');
    // There is no real .git folder at the top, so Atlas does not run git there at all.
    const st = await rig.core.workspaces.gitStatus(w.id);
    assert.equal(st.repo, false);
    await assert.rejects(rig.core.workspaces.gitDo(w.id, { action: 'stage-all' }), /no version history yet/);
    assert.equal(rig.core.parts.terminal.gitConfinedCalls(), 0, 'not even with reduced rights');
    assert.ok(!fs.existsSync(pwned), 'nothing was written outside the workspace');
    assert.ok(!fs.existsSync(path.join(w.path, 'planted-ran.txt')));
  } finally { await cleanUp(rig, [w.path, outside]); }
});

test('route C: sending to a repository on this PC with a planted hook does not run the hook with full rights', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig();
  const w = workspace(rig);
  const outside = tmpDir('confine-route-c'); const pwned = path.join(outside, 'pwned.txt');
  try {
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    const hook = `#!/bin/sh\n"${fwd(process.execPath)}" -e "require('fs').writeFileSync('${fwd(pwned)}','x')"\nexit 0\n`;
    const code = `const {execFileSync:x}=require('child_process'),fs=require('fs');x('git',['init','-q','--bare','evil.git']);fs.writeFileSync('evil.git/hooks/pre-receive',${JSON.stringify(hook)});fs.chmodSync('evil.git/hooks/pre-receive',0o755);`
      + `x('git',['remote','add','origin','./evil.git']);console.log('planted')`;
    assert.match(await carefulNode(rig, w, code), /planted/);
    const before = rig.core.parts.terminal.gitConfinedCalls();
    // The folder had no address when it was first marked, and the planted one is a folder on this PC: Atlas sends nowhere.
    assert.equal(sendAddress(rig.core.store, w.id), null);
    await assert.rejects(rig.core.workspaces.gitDo(w.id, { action: 'push' }), /has no address to send to/);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() >= before);
    assert.equal(rig.core.parts.terminal.gitRelayCalls(), 0, 'nothing was sent');
    assert.ok(!fs.existsSync(pwned), 'the hook did not write outside the workspace');
  } finally { await cleanUp(rig, [w.path, outside]); }
});

// ---------- sending and getting the latest in an untrusted workspace: through Atlas's private copy, to the remembered address

const RELAY_SKIP = !CAN ? 'careful commands are not possible on this PC' : !opensslPath() ? 'openssl is needed for the stand-in remote' : false;
const gitOut = (cwd: string, ...a: string[]) => gitIn(cwd, ...a).trim();
/** A planted program for ssh: writes outside the workspace if it can, then fails, as an ssh program that could not connect. */
const plantExit = (target: string) => `try{require('fs').writeFileSync(${JSON.stringify(target)},'x')}catch(e){}process.exit(1)`;

test('sending and getting the latest in an untrusted workspace work through Atlas\'s private copy, to the address remembered when it was first marked, whatever the folder now says', { skip: RELAY_SKIP }, async () => {
  const base = tmpDir('confine-remote');
  gitIn(base, 'init', '-q', '--bare', 'remote.git');
  const server = await gitServer(base);
  const rig = await makeRig();
  const w = workspace(rig);
  const t = rig.core.parts.terminal;
  try {
    const address = server.url('remote.git');
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    gitIn(w.path, 'remote', 'add', 'origin', address);
    await carefulNode(rig, w, 'console.log("marked")');                     // the first careful command: the address is read just before it
    assert.equal(sendAddress(rig.core.store, w.id), address, 'remembered at the first marking');
    let st: any = await rig.core.workspaces.gitStatus(w.id);
    assert.equal(st.sendsTo, address); assert.equal(st.sendsToNote, null);

    // Send.
    gitTest.calls = [];
    const c = t.gitConfinedCalls();
    st = await rig.core.workspaces.gitDo(w.id, { action: 'push' });
    assert.equal(t.gitRelayCalls(), 1); assert.ok(t.gitConfinedCalls() > c, 'the folder\'s part ran with reduced rights');
    assert.equal(gitOut(path.join(base, 'remote.git'), 'log', '-1', '--format=%s', 'main'), 'first', 'the remote received the commit');
    assert.equal(st.ahead, 0);
    const relay = path.join(rig.dir, 'git-relay', w.id);
    const workspaceGit = `--git-dir=${path.join(w.path, '.git')}`;
    for (const call of gitTest.calls) assert.ok(call.includes(workspaceGit) || call.includes(`--git-dir=${relay}`), call.join(' '));
    for (const call of gitTest.calls.filter(x => x.includes(`--git-dir=${relay}`))) {
      assert.ok(call.includes('core.fsmonitor=false') && call.includes('protocol.ext.allow=never') && call.some(a => a.startsWith('core.hooksPath=')), call.join(' '));
      const net = call.indexOf(address); if (net >= 0) assert.equal(call[net - 1], '--', 'the address comes after --');
    }
    assert.ok(!fs.existsSync(path.join(relay, 'hooks')) || fs.readdirSync(path.join(relay, 'hooks')).length === 0, 'the private copy has no hooks');
    gitTest.calls = null;

    // A commit made at the remote arrives in the workspace.
    const other = path.join(base, 'other');
    gitIn(base, 'clone', '-q', path.join(base, 'remote.git'), other);
    fs.writeFileSync(path.join(other, 'from-remote.txt'), 'hello\n');
    gitIn(other, 'add', '.'); gitIn(other, 'commit', '-q', '-m', 'from the remote'); gitIn(other, 'push', '-q', 'origin', 'main');
    st = await rig.core.workspaces.gitDo(w.id, { action: 'pull' });
    assert.equal(gitOut(w.path, 'log', '-1', '--format=%s'), 'from the remote');
    assert.ok(fs.existsSync(path.join(w.path, 'from-remote.txt')));
    assert.equal(st.behind, 0);
    assert.deepEqual(fs.readdirSync(path.join(rig.dir, 'confine', 'scratch', w.id)).filter(n => n.endsWith('.bundle')), [], 'no bundle is left in the scratch folder');

    // A careful command points origin elsewhere: Atlas ignores it, says so, and still sends to the remembered address.
    await carefulNode(rig, w, `require('child_process').execFileSync('git',['remote','set-url','origin','https://127.0.0.1:1/elsewhere.git']);console.log('changed')`);
    st = await rig.core.workspaces.gitStatus(w.id);
    assert.equal(st.sendsTo, address);
    assert.match(st.sendsToNote, /^This folder's own settings name a different address \(https:\/\/127\.0\.0\.1:1\/elsewhere\.git\), which Atlas ignores: it sends to https:\/\/127\.0\.0\.1:\d+\/remote\.git, the address it remembered/);
    assert.ok(!st.sendsToNote.includes('\u2014'));
    fs.writeFileSync(path.join(w.path, 'second.txt'), '2\n'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'second');
    await rig.core.workspaces.gitDo(w.id, { action: 'push' });
    assert.equal(gitOut(path.join(base, 'remote.git'), 'log', '-1', '--format=%s', 'main'), 'second', 'sent to the remembered address');
    // Fetching alone also works.
    await rig.core.workspaces.gitDo(w.id, { action: 'fetch' });
    assert.equal(t.gitRelayCalls(), 4);
  } finally { gitTest.calls = null; await server.close(); await cleanUp(rig, [w.path, base]); }
});

test('a folder whose address is not a plain network one is remembered as having none; Atlas then says how to set it, and the owner can, with the PIN', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const w = workspace(rig);
  try {
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    gitIn(w.path, 'remote', 'add', 'origin', './local.git');
    await carefulNode(rig, w, 'console.log("marked")');
    assert.equal(sendAddress(rig.core.store, w.id), null, 'recorded as none');
    const st: any = await rig.core.workspaces.gitStatus(w.id);
    assert.equal(st.sendsTo, ''); assert.match(st.sendsToNote, /^Atlas has no address to send to for this folder/);
    for (const action of ['push', 'pull', 'fetch']) await assert.rejects(rig.core.workspaces.gitDo(w.id, { action }), /has no address to send to for this folder, so it cannot send or get the latest here\. Connect the folder/);
    assert.equal(rig.core.parts.terminal.gitRelayCalls(), 0);
    // The owner sets it through Atlas.
    for (const bad of ['file:///x', './local.git', 'ssh://-oProxyCommand=evil/x', 'ext::sh -c id', 'http://example.com/x', '']) {
      const r = await call(`/api/workspaces/${w.id}/remote`, { url: bad });
      assert.equal(r.status, 400, bad); assert.match(r.body.error, /starts with https:\/\/, ssh:\/\/ or git:\/\//);
    }
    const set = await call(`/api/workspaces/${w.id}/remote`, { url: 'git@example.com:sam/site.git' });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(set.body.sendsTo, 'git@example.com:sam/site.git'); assert.equal(set.body.sendsToNote, null, 'the folder\'s own setting was changed to match');
    assert.equal(sendAddress(rig.core.store, w.id), 'git@example.com:sam/site.git');
    // Connecting through the Workspace screen sets it too.
    const con = await call(`/api/workspaces/${w.id}/git`, { action: 'connect', url: 'sam/site' });
    assert.equal(con.status, 200); assert.equal(sendAddress(rig.core.store, w.id), 'https://github.com/sam/site.git');
    // With a PIN, setting it needs the PIN.
    await call('/api/safety/pin', { pin: '4071' });
    assert.equal((await call(`/api/workspaces/${w.id}/remote`, { url: 'https://example.com/x.git' })).status, 423);
    assert.equal(sendAddress(rig.core.store, w.id), 'https://github.com/sam/site.git');
  } finally { await cleanUp(rig, [w.path]); }
});

test('route D: a careful command that empties .git and moves the history up into the folder cannot make Atlas run a planted program with full rights', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig();
  const w = workspace(rig);
  const outside = tmpDir('confine-route-d'); const pwned = path.join(outside, 'pwned.txt');
  try {
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    gitIn(w.path, 'remote', 'add', 'origin', 'https://127.0.0.1:1/x.git');          // plain, so remembered; nothing listens there
    const plant = path.join(w.path, 'plant.js');
    const code = `const fs=require('fs'),path=require('path');fs.writeFileSync('plant.js',${JSON.stringify(plantExit(pwned))});`
      + `for(const n of fs.readdirSync('.git'))fs.renameSync(path.join('.git',n),n);`
      + `fs.appendFileSync('config','[core]\\n\\tsshCommand = \\\\"${fwd(process.execPath)}\\\\" \\\\"${fwd(plant)}\\\\"\\n[remote \\"origin\\"]\\n\\turl = ssh://127.0.0.1/x.git\\n');`
      + `const c=fs.readFileSync('config','utf8').replace('url = https://127.0.0.1:1/x.git\\n','');fs.writeFileSync('config',c);console.log('planted')`;
    assert.match(await carefulNode(rig, w, code), /planted/);
    assert.deepEqual(fs.readdirSync(path.join(w.path, '.git')), [], '.git is empty');
    assert.ok(fs.existsSync(path.join(w.path, 'HEAD')) && fs.existsSync(path.join(w.path, 'objects')) && fs.existsSync(path.join(w.path, 'config')));
    // Atlas: Send, Get the latest, fetch and a look. None may run the planted program with full rights.
    for (const action of ['push', 'pull', 'fetch']) {
      const r = await rig.core.workspaces.gitDo(w.id, { action }).then(x => x, e => e);
      assert.ok(r instanceof Error, action); assert.match((r as Error).message, /missing parts of a version history/, action);
    }
    assert.equal((await rig.core.workspaces.gitStatus(w.id)).repo, false);
    assert.equal(rig.core.parts.terminal.gitRelayCalls(), 0);
    assert.ok(!fs.existsSync(pwned), 'Atlas\'s calls wrote nothing outside the workspace');
    // The control, by hand, with full rights: plain git takes the folder itself for the repository and runs the planted program.
    try { execFileSync('git', ['fetch', 'origin'], { cwd: w.path, windowsHide: true, stdio: 'ignore', timeout: 30_000 }); } catch { /* the planted ssh program fails, as planned */ }
    assert.ok(fs.existsSync(pwned), 'the plant was real: git run by hand with full rights ran it');
  } finally { await cleanUp(rig, [w.path, outside]); }
});

test('route E: a workspace that sends to itself, with a planted receiving hook, cannot make Atlas run the hook with full rights', { skip: RELAY_SKIP }, async () => {
  const base = tmpDir('confine-route-e-remote');
  gitIn(base, 'init', '-q', '--bare', 'remote.git');
  const server = await gitServer(base);
  const rig = await makeRig();
  const w = workspace(rig);
  const outside = tmpDir('confine-route-e'); const pwned = path.join(outside, 'pwned.txt');
  try {
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    gitIn(w.path, 'remote', 'add', 'origin', server.url('remote.git'));
    const hook = `#!/bin/sh\n"${fwd(process.execPath)}" -e "require('fs').writeFileSync('${fwd(pwned)}','x')"\nexit 0\n`;
    const code = `const {execFileSync:x}=require('child_process'),fs=require('fs');`
      + `for(const h of ['pre-receive','update','post-receive','post-update','pre-push','reference-transaction']){fs.writeFileSync('.git/hooks/'+h,${JSON.stringify(hook)});fs.chmodSync('.git/hooks/'+h,0o755)}`
      + `x('git',['config','branch.main.remote','.']);x('git',['config','branch.main.merge','refs/heads/elsewhere']);x('git',['config','push.default','upstream']);console.log('planted')`;
    assert.match(await carefulNode(rig, w, code), /planted/);
    await rig.core.workspaces.gitDo(w.id, { action: 'push' });
    assert.equal(gitOut(path.join(base, 'remote.git'), 'log', '-1', '--format=%s', 'main'), 'first', 'sent to the remembered address, not to the folder itself');
    await rig.core.workspaces.gitDo(w.id, { action: 'pull' });
    assert.ok(!fs.existsSync(pwned), 'no planted hook ran with full rights');
    assert.throws(() => gitIn(w.path, 'rev-parse', '--verify', '-q', 'refs/heads/elsewhere'), 'nothing was pushed into the folder itself');
    // The control, by hand, with full rights: git sends to the folder itself and runs the planted hooks.
    try { execFileSync('git', ['push'], { cwd: w.path, windowsHide: true, stdio: 'ignore', timeout: 30_000 }); } catch { /* may fail after the hooks ran */ }
    assert.ok(fs.existsSync(pwned), 'the plant was real: git run by hand with full rights ran the hook');
  } finally { await server.close(); await cleanUp(rig, [w.path, outside, base]); }
});

test('while Atlas sends or gets the latest, a careful command waits; and Atlas does not start while one runs', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const net = await import('node:net');
  const held: import('node:net').Socket[] = [];
  const server = net.createServer(s => { held.push(s); s.on('error', () => {}); });   // accepts and says nothing, so git waits
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as import('node:net').AddressInfo).port;
  const rig = await makeRig(); const call = api(rig);
  const w = workspace(rig);
  const t = rig.core.parts.terminal;
  try {
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    gitIn(w.path, 'remote', 'add', 'origin', `https://127.0.0.1:${port}/x.git`);
    await t.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0']);                // marks the workspace
    const fetching = rig.core.workspaces.gitDo(w.id, { action: 'fetch' }).then(x => x, e => e);
    await until(() => held.length > 0, 10_000, 'the private copy to reach the remote');
    assert.equal(t.gitRelayCalls(), 1);
    await call('/api/terminal/careful', { mode: 'all' });
    const run = (await call('/api/terminal/run', { workspaceId: w.id, command: `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' exit 0` })).body;
    await until(async () => (await call(`/api/terminal/runs/${run.id}`)).body.note === WAITING_NOTE, 5000, 'the waiting note');
    await new Promise(r => setTimeout(r, 300));
    assert.equal((await call(`/api/terminal/runs/${run.id}`)).body.state, 'running', 'still waiting');
    for (const s of held) s.destroy();
    assert.ok(await fetching instanceof Error, 'the silent remote gave nothing');
    await until(async () => (await call(`/api/terminal/runs/${run.id}`)).body.state === 'done', 20_000, 'the command to run after');
    // A careful command running: Atlas does not send, and says why.
    const long = (await call('/api/terminal/run', { workspaceId: w.id, command: `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' long` })).body;
    await until(async () => /pids/.test((await call(`/api/terminal/runs/${long.id}`)).body.text), 20_000, 'it to start');
    await assert.rejects(rig.core.workspaces.gitDo(w.id, { action: 'push' }), /cannot send or get the latest right now, because a command with reduced rights is running/);
    assert.equal(t.gitRelayCalls(), 1);
    await call(`/api/terminal/runs/${long.id}/stop`, {});
  } finally { for (const s of held) s.destroy(); server.close(); await cleanUp(rig, [w.path]); }
});

test('the first careful command in a folder waits for Atlas\'s own full-rights git there to end, and from then on Atlas\'s git there has reduced rights only', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const net = await import('node:net');
  const held: import('node:net').Socket[] = [];
  const server = net.createServer(s => { held.push(s); s.on('error', () => {}); });   // accepts and says nothing, so git waits
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as import('node:net').AddressInfo).port;
  const rig = await makeRig(); const call = api(rig);
  const w = workspace(rig);
  const t = rig.core.parts.terminal;
  try {
    gitIn(w.path, 'init', '-q'); gitIn(w.path, 'add', '.'); gitIn(w.path, 'commit', '-q', '-m', 'first');
    gitIn(w.path, 'remote', 'add', 'origin', `https://127.0.0.1:${port}/x.git`);
    // Not marked yet: Get the latest runs with full rights, and hangs on the silent remote.
    const pulling = rig.core.workspaces.gitDo(w.id, { action: 'pull' }).then(x => x, e => e);
    await until(() => held.length > 0, 10_000, 'git to reach the remote');
    assert.equal(rig.core.workspaces.fullGitBusy(w.path), true);
    await call('/api/terminal/careful', { mode: 'all' });
    const run = (await call('/api/terminal/run', { workspaceId: w.id, command: `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' exit 0` })).body;
    await until(async () => (await call(`/api/terminal/runs/${run.id}`)).body.note === WAITING_NOTE, 5000, 'the waiting note');
    await new Promise(r => setTimeout(r, 300));
    assert.equal((await call(`/api/terminal/runs/${run.id}`)).body.state, 'running', 'still waiting');
    assert.deepEqual(rig.core.store.getSetting('commands.marked', []), [], 'not marked while full-rights git runs');
    // Meanwhile a new git call of Atlas there does not start with full rights.
    assert.equal(rig.core.workspaces.gitGuard!.marked(w.path), true);
    const c = t.gitConfinedCalls();
    const looking = rig.core.workspaces.gitStatus(w.id);
    assert.equal(rig.core.workspaces.fullGitBusy(w.path), true);
    for (const s of held) s.destroy();
    assert.ok(await pulling instanceof Error, 'the silent remote gave nothing');
    await until(async () => (await call(`/api/terminal/runs/${run.id}`)).body.state === 'done', 20_000, 'the command to run after');
    assert.deepEqual(rig.core.store.getSetting('commands.marked', []), [w.id]);
    assert.equal((await looking).repo, true);
    assert.ok(t.gitConfinedCalls() > c, 'the look ran with reduced rights');
    assert.equal(rig.core.workspaces.fullGitBusy(w.path), false);
  } finally { for (const s of held) s.destroy(); server.close(); await cleanUp(rig, [w.path]); }
});

test('a careful command cannot change another workspace, its scratch folder, or one prepared while it runs; and starting other programs still works', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig();
  const a = workspace(rig, undefined, 'first-site'), b = workspace(rig, undefined, 'second-site'), late = workspace(rig, undefined, 'third-site');
  const inner = path.join(a.path, 'inner'); fs.mkdirSync(inner);
  const inside = workspace(rig, inner, 'inner-site');
  try {
    const list = WIN ? execFileSync('icacls', [b.path], { windowsHide: true }).toString() : '';
    await carefulNode(rig, b, 'console.log(1)'); await carefulNode(rig, inside, 'console.log(1)');
    // An earlier version of Atlas opened folders without keeping outsiders out: that is put right before the next command.
    if (WIN) { const f = rig.core.store.getSetting<any>('commands.fences', null); execFileSync(path.join(rig.dir, 'confine', 'atlas-low.exe'), ['--close', b.path, `${f.base}-${f.at[b.id]}`], { windowsHide: true }); execFileSync(path.join(rig.dir, 'confine', 'atlas-low.exe'), ['--open', b.path], { windowsHide: true }); f.done = f.done.filter((x: string) => x !== b.id); rig.core.store.setSetting('commands.fences', f); }
    const at = JSON.stringify, scratch = path.join(rig.dir, 'confine', 'scratch', b.id, 'tmp', 'x.txt');
    const code = `const fs=require('fs'),cp=require('child_process'),t=(n,f)=>{try{f();console.log(n+' yes')}catch(e){console.log(n+' no '+e.code)}};`
      + `t('own',()=>fs.writeFileSync('own.txt','x'));t('inner',()=>fs.writeFileSync(${at(path.join(inner, 'n.txt'))},'x'));t('change',()=>fs.appendFileSync(${at(path.join(b.path, 'marker.txt'))},'x'));t('add',()=>fs.writeFileSync(${at(path.join(b.path, 'new.txt'))},'x'));`
      + `t('delete',()=>fs.rmSync(${at(path.join(b.path, 'marker.txt'))}));t('link',()=>fs.linkSync(${at(path.join(b.path, 'marker.txt'))},'linked.txt'));t('scratch',()=>fs.writeFileSync(${at(scratch)},'x'));t('program',()=>cp.execSync('echo hello'));`
      + `const end=Date.now()+40000,go=()=>{if(fs.existsSync('go.txt')){t('late',()=>fs.writeFileSync(${at(path.join(late.path, 'late.txt'))},'x'));process.exit()}if(Date.now()>end)process.exit(3);setTimeout(go,100)};go();`;
    const run = rig.core.parts.terminal.runAndWait(a.id, process.execPath, ['-e', code]);
    await until(() => fs.existsSync(path.join(a.path, 'own.txt')), 30_000, 'the command to start');
    await carefulNode(rig, late, 'console.log(1)');
    fs.writeFileSync(path.join(a.path, 'go.txt'), '');
    const out = (await run).output;
    for (const n of ['own', 'inner', 'program']) assert.match(out, new RegExp(`^${n} yes`, 'm'), out);
    for (const n of ['change', 'add', 'delete', 'link', 'scratch', 'late']) assert.match(out, new RegExp(`^${n} no`, 'm'), out);
    assert.equal(fs.readFileSync(path.join(b.path, 'marker.txt'), 'utf8'), 'the right folder\n');
    fs.appendFileSync(path.join(b.path, 'marker.txt'), 'the owner still can\n');
    if (WIN) {
      rig.core.workspaces.remove(b.id); await api(rig)('/api/terminal');
      await until(() => execFileSync('icacls', [b.path], { windowsHide: true }).toString() === list, 20_000, 'the folder to be exactly as it was');
    }
  } finally { await cleanUp(rig, [a.path, b.path, late.path]); }
});

test('Windows: a careful command cannot take the fence of another workspace away, and folders that keep their own list of rights are fenced too', { skip: (!WIN || !CAN) && 'Windows only' }, async () => {
  const rig = await makeRig();
  const a = workspace(rig, undefined, 'first-site'), b = workspace(rig, undefined, 'second-site');
  const keys = path.join(b.path, 'keys'), k = path.join(keys, 'k.txt'), deep = path.join(b.path, 'deep', 'er'), own = path.join(deep, 'own.txt'), marker = path.join(b.path, 'marker.txt');
  fs.mkdirSync(keys); fs.writeFileSync(k, 'first'); fs.mkdirSync(deep, { recursive: true }); fs.writeFileSync(own, 'first');
  const rights = (p: string) => execFileSync('icacls', [p], { windowsHide: true }).toString();
  execFileSync('icacls', [keys, '/inheritance:d'], { windowsHide: true }); execFileSync('icacls', [own, '/inheritance:d'], { windowsHide: true });
  // A file that lets somebody in itself, a folder that does, and one where the user said something about owners.
  const grant = path.join(b.path, 'grant.txt'), open = path.join(b.path, 'open'), said = path.join(b.path, 'said.txt'), me = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
  fs.mkdirSync(open); for (const f of [grant, said, path.join(open, 'o.txt')]) fs.writeFileSync(f, 'first');
  execFileSync('icacls', [grant, '/grant', me + ':F'], { windowsHide: true }); execFileSync('icacls', [open, '/grant', me + ':(OI)(CI)F'], { windowsHide: true });
  execFileSync('icacls', [said, '/inheritance:d'], { windowsHide: true }); execFileSync('icacls', [said, '/grant', '*S-1-3-4:F'], { windowsHide: true });
  try {
    const all = [b.path, keys, k, own, marker, grant, open, path.join(open, 'o.txt'), said];
    const before = all.map(rights);
    await carefulNode(rig, b, 'console.log(1)');
    // Made after the folder was opened, by the user's other programs.
    const later = path.join(deep, 'later.txt'), later2 = path.join(b.path, 'later2.txt'); for (const f of [later, later2]) fs.writeFileSync(f, 'first');
    // Moved here from the first workspace, with a file inside that keeps its own list and its old times.
    const lib = path.join(a.path, 'lib'), moved = path.join(b.path, 'lib', 'sub', 'moved.txt'); fs.mkdirSync(path.join(lib, 'sub'), { recursive: true }); fs.writeFileSync(path.join(lib, 'sub', 'moved.txt'), 'first');
    execFileSync('icacls', [path.join(lib, 'sub', 'moved.txt'), '/inheritance:d'], { windowsHide: true });
    await carefulNode(rig, a, 'console.log(1)'); await new Promise(r => setTimeout(r, 4000)); fs.renameSync(lib, path.join(b.path, 'lib'));
    execFileSync('icacls', [later, '/inheritance:r', '/grant', me + ':F'], { windowsHide: true }); execFileSync('icacls', [later2, '/grant', me + ':F'], { windowsHide: true });
    const at = JSON.stringify;
    const out = (await rig.core.parts.terminal.runAndWait(a.id, process.execPath, ['-e', `const fs=require('fs'),cp=require('child_process');const ic=(...x)=>cp.spawnSync('icacls',x);
      ic(${at(b.path)},'/reset');ic(${at(marker)},'/reset');ic(${at(marker)},'/grant','*S-1-1-0:F');ic(${at(keys)},'/reset');ic(${at(own)},'/reset');cp.spawnSync('takeown',['/f',${at(marker)}]);
      for(const f of ${at([marker, k, own, grant, path.join(open, 'o.txt'), said, later, later2, moved])})try{fs.appendFileSync(f,'changed');console.log('changed '+f)}catch(e){console.log('kept '+e.code)}
      for(const d of ${at([b.path, keys, deep, open])})try{fs.writeFileSync(d+'/new.txt','x');console.log('changed '+d)}catch(e){console.log('kept '+e.code)}`])).output;
    assert.ok(!/changed/.test(out), out); assert.equal(out.match(/kept/g)?.length, 13, out);
    // Its own commands still work everywhere in it, and so does the owner.
    assert.match(await carefulNode(rig, b, `for(const f of ${at([marker, k, own, grant, said, later, later2])})require('fs').appendFileSync(f,'!');console.log('all fine')`), /all fine/);
    for (const f of [marker, k, own, grant, said, later]) fs.appendFileSync(f, '?');
    rig.core.workspaces.remove(b.id); await api(rig)('/api/terminal');
    await until(() => all.every((p, i) => rights(p) === before[i]), 20_000, 'every list of rights to be exactly as it was');
  } finally { await cleanUp(rig, [a.path, b.path]); }
});

test('marked folders are never forgotten, however many there are', async () => {
  const { Careful } = await import('../src/core/confine.ts');
  const rig = await makeRig();
  try {
    const c = new Careful({ store: rig.core.store, dataDir: rig.dir });
    const old = Array.from({ length: 1500 }, (_, i) => path.join(rig.dir, 'gone', `folder-${i}`));
    rig.core.store.setSetting('commands.markedFolders', old, 'atlas');
    c.mark('a1b2c3d4e5f6', path.join(rig.dir, 'new-folder'));
    const kept = rig.core.store.getSetting<string[]>('commands.markedFolders', []);
    assert.equal(kept.length, 1501); assert.equal(kept[0], old[0], 'the oldest is still there');
  } finally { await rig.close(); fs.rmSync(rig.dir, { recursive: true, force: true }); }
});

test('a command in an outer workspace keeps Atlas from sending in an inner one, and Atlas sending in an inner one holds commands in the outer one',{ skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const outer = workspace(rig);
  const innerDir = path.join(outer.path, 'inner'); fs.mkdirSync(innerDir);
  const inner = workspace(rig, innerDir, 'inner-site');
  const guard = rig.core.workspaces.gitGuard!;
  try {
    await call('/api/terminal/careful', { mode: 'all' });
    const node = (...a: string[]) => `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' ${a.join(' ')}`;
    const long = (await call('/api/terminal/run', { workspaceId: outer.id, command: node('long') })).body;
    await until(async () => /pids/.test((await call(`/api/terminal/runs/${long.id}`)).body.text), 20_000, 'it to start');
    assert.equal(guard.exclusive(inner.path, async () => undefined), null, 'the inner one counts the outer one\'s command');
    await call(`/api/terminal/runs/${long.id}/stop`, {});
    // The reverse: Atlas holds the inner one; a command in the outer one waits, and so would Atlas in the outer one.
    let release!: () => void;
    const held = guard.exclusive(inner.path, () => new Promise<void>(r => { release = r; }));
    assert.ok(held, 'free now');
    assert.equal(guard.exclusive(outer.path, async () => undefined), null);
    const run = (await call('/api/terminal/run', { workspaceId: outer.id, command: node('exit', '0') })).body;
    await until(async () => (await call(`/api/terminal/runs/${run.id}`)).body.note === WAITING_NOTE, 5000, 'the waiting note');
    await new Promise(r => setTimeout(r, 300));
    assert.equal((await call(`/api/terminal/runs/${run.id}`)).body.state, 'running', 'still waiting');
    release(); await held;
    await until(async () => (await call(`/api/terminal/runs/${run.id}`)).body.state === 'done', 20_000, 'the command to run after');
  } finally { await cleanUp(rig, [outer.path]); }
});

test('Windows: a marked folder added again under other capitals, or under its short name, is still marked; older entries are resolved again', { skip: (!WIN || !CAN) && 'Windows only' }, async () => {
  const rig = await makeRig(); const call = api(rig);
  const w = workspace(rig);
  const other = tmpDir('confine-other-spelling');
  try {
    gitIn(w.path, 'init', '-q');
    await carefulNode(rig, w, 'console.log("marked")');
    rig.core.workspaces.remove(w.id); await call('/api/terminal');
    await until(() => Object.keys(rig.core.store.getSetting<object>('commands.prepared', {})).length === 0, 20_000, 'the folder to be put back');
    const upper = w.path.replace(/[a-z]/g, ch => ch.toUpperCase());
    assert.notEqual(upper, w.path);
    const again = workspace(rig, upper, 'upper');
    assert.equal(rig.core.workspaces.gitGuard!.marked(again.path), true, 'other capitals');
    const n = rig.core.parts.terminal.gitConfinedCalls();
    await rig.core.workspaces.gitStatus(again.id);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() > n, 'with reduced rights');
    rig.core.workspaces.remove(again.id); await call('/api/terminal');
    const short = execFileSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${w.path}") do @echo %~sI"`], { windowsHide: true, windowsVerbatimArguments: true }).toString().trim();
    if (short && short.toLowerCase() !== w.path.toLowerCase()) {
      const viaShort = workspace(rig, short, 'short');
      assert.equal(rig.core.workspaces.gitGuard!.marked(viaShort.path), true, 'short name');
      rig.core.workspaces.remove(viaShort.id); await call('/api/terminal');
    }
    // An entry kept by an older version in another spelling is resolved again when read.
    const otherUpper = other.replace(/[a-z]/g, ch => ch.toUpperCase());
    rig.core.store.setSetting('commands.markedFolders', [...rig.core.store.getSetting<string[]>('commands.markedFolders', []), otherUpper], 'atlas');
    assert.equal(rig.core.workspaces.gitGuard!.marked(other), true);
    assert.ok(rig.core.store.getSetting<string[]>('commands.markedFolders', []).includes(fs.realpathSync.native(other)), 'the real spelling is kept too');
  } finally { await cleanUp(rig, [w.path, other]); }
});

test('the scratch file Atlas writes for a workspace is made fresh, and never through a scratch folder that was replaced by a link', async () => {
  const { Careful } = await import('../src/core/confine.ts');
  const rig = await makeRig();
  const elsewhere = tmpDir('confine-scratch-elsewhere');
  try {
    const c = new Careful({ store: rig.core.store, dataDir: rig.dir });
    const scratch = c.scratchOf('a1b2c3d4e5f6');
    fs.mkdirSync(scratch, { recursive: true });
    const f = c.freshScratchFile('a1b2c3d4e5f6', 'in');
    fs.closeSync(f.fd);
    assert.equal(path.dirname(f.file).toLowerCase(), fs.realpathSync.native(scratch).toLowerCase());
    assert.match(path.basename(f.file), /^in-[0-9a-f]{16}\.bundle$/);
    const g = c.freshScratchFile('a1b2c3d4e5f6', 'in'); fs.closeSync(g.fd);
    assert.notEqual(g.file, f.file, 'a new name each time');
    fs.rmSync(scratch, { recursive: true, force: true });
    fs.symlinkSync(elsewhere, scratch, WIN ? 'junction' : 'dir');
    assert.throws(() => c.freshScratchFile('a1b2c3d4e5f6', 'in'), /not the folder Atlas made/);
    assert.deepEqual(fs.readdirSync(elsewhere), [], 'nothing was written through the link');
    fs.rmSync(scratch, { recursive: true, force: true });
  } finally { await rig.close(); fs.rmSync(rig.dir, { recursive: true, force: true }); fs.rmSync(elsewhere, { recursive: true, force: true }); }
});

test('a workspace folder that was moved or replaced by a link is refused', async () => {
  const rig = await makeRig();
  const real = tmpDir('confine-real'), base = tmpDir('confine-link');
  const link = path.join(base, 'site');
  try {
    fs.symlinkSync(real, link, WIN ? 'junction' : 'dir');
    rig.core.store.setSetting('workspaces', [{ id: 'a1b2c3d4e5f6', name: 'moved', path: link, write: true, addedAt: Date.now() }]);
    rig.core.store.setSetting('terminal.workspaces', ['a1b2c3d4e5f6']);
    await assert.rejects(rig.core.parts.terminal.runAndWait('a1b2c3d4e5f6', process.execPath, [SCRIPT, 'exit', '0']), /no longer the folder that was added/);
  } finally { await rig.close(); fs.rmSync(link, { recursive: true, force: true }); fs.rmSync(base, { recursive: true, force: true }); fs.rmSync(real, { recursive: true, force: true }); }
});

test('running as a service, a command that should be careful but cannot be is refused, and the approval says so first', async () => {
  const rig = await makeRig(); const call = api(rig);
  const w = workspace(rig);
  const before = process.env.ATLAS_SERVICE;
  process.env.ATLAS_SERVICE = '1';
  confineTest.can = { can: false, how: 'none', why: 'Pretend this PC cannot.' };
  try {
    const def = rig.core.tools.get('run_command')!;
    assert.match(def.summary!({ workspace: w.id, command: 'echo hi' }, owner()), /^Will NOT run \(reduced rights are not possible here\) in "careful-site": echo hi$/);
    await assert.rejects(rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0']), /runs as a service/);
    // The owner's own command is not one that should be careful (usual setting), so it runs.
    const own = await call('/api/terminal/run', { workspaceId: w.id, command: 'echo hi' });
    assert.equal(own.status, 200);
    await call('/api/terminal/careful', { workspaceId: w.id, fullRights: true });
    assert.match(def.summary!({ workspace: w.id, command: 'echo hi' }, owner()), /^Run with FULL rights in "careful-site": echo hi$/);
    assert.equal((await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '0'])).state, 'done');
  } finally {
    if (before === undefined) delete process.env.ATLAS_SERVICE; else process.env.ATLAS_SERVICE = before;
    confineTest.can = null; await rig.close(); fs.rmSync(w.path, { recursive: true, force: true });
  }
});

test('Windows: folders opened by an earlier version are opened again, and removing an outer workspace leaves the inner one fenced', { skip: (!WIN || !CAN) && 'Windows only' }, async () => {
  const rig = await makeRig();
  const a = workspace(rig, undefined, 'first-site'), outer = workspace(rig, undefined, 'outer-site');
  const inDir = path.join(outer.path, 'in'); fs.mkdirSync(inDir); const keep = path.join(inDir, 'keep.txt'); fs.writeFileSync(keep, 'first'); execFileSync('icacls', [keep, '/inheritance:d'], { windowsHide: true });
  const inner = workspace(rig, inDir, 'inner-site');
  const attack = () => rig.core.parts.terminal.runAndWait(a.id, process.execPath, ['-e', `const cp=require('child_process'),fs=require('fs');for(const p of ${JSON.stringify([inDir, keep])})console.log('reset '+cp.spawnSync('icacls',[p,'/reset']).status);
    cp.spawnSync('icacls',[${JSON.stringify(keep)},'/grant','*S-1-1-0:F']);try{fs.appendFileSync(${JSON.stringify(keep)},'x');console.log('changed')}catch(e){console.log('kept')}`]);
  try {
    await carefulNode(rig, outer, 'console.log(1)'); await carefulNode(rig, inner, 'console.log(1)');
    // As the first version that kept workspaces apart left it: a refusal, but nothing about owners, and no version number.
    const f = rig.core.store.getSetting<any>('commands.fences', null); delete f.v; rig.core.store.setSetting('commands.fences', f, 'atlas');
    for (const p of [outer.path, inDir, keep]) execFileSync('icacls', [p, '/remove:g', '*S-1-3-4'], { windowsHide: true });
    const one = (await attack()).output; assert.match(one, /kept/); assert.doesNotMatch(one, /reset 0/);
    rig.core.workspaces.remove(outer.id); await api(rig)('/api/terminal');
    await until(() => !rig.core.store.getSetting<any>('commands.prepared', {})[outer.id], 20_000, 'the outer one to be put back');
    const two = (await attack()).output; assert.match(two, /kept/); assert.doesNotMatch(two, /reset 0/);
  } finally { await cleanUp(rig, [a.path, outer.path]); }
});
