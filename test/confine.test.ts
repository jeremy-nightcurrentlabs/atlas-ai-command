// Careful commands: commands started for a brain run with reduced rights (see src/core/confine.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, tmpDir, until, runningScript, ROOT, type Rig } from './helpers.ts';
import { bwrapArgs, macProfile, quoteWinArg, windowsLine, scratchEnv, refuseFolder, canConfine, confineTest, CAREFUL_NOTE, LAUNCHER_SOURCE, gitConfigFirstProblem, gitSettingsCheck, plainGitUrl, withoutHidden } from '../src/core/confine.ts';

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

test('git settings: only a short list of harmless settings is plain, and every kind that can run a program is caught', () => {
  assert.equal(gitConfigFirstProblem('[core]\n\trepositoryformatversion = 0\n\tfilemode = false\n\tbare = false\n\tlogallrefupdates = true\n\tsymlinks = false\n\tignorecase = true\n'), null);
  assert.equal(gitConfigFirstProblem('[remote "origin"]\n\turl = https://github.com/sam/site.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n[user]\n\tname = Sam\n'), null);
  assert.equal(gitConfigFirstProblem('[remote "o"]\n\turl = git@github.com:sam/site.git\n\tpushurl = ssh://git@host/x\n[remote "g"]\n\turl = git://host/x\n'), null);
  assert.equal(gitConfigFirstProblem('[remote "p"]\n\turl = C:\\\\work\\\\repo\n'), 'remote.p.url', 'a folder on this PC is not plain');
  assert.equal(gitConfigFirstProblem('[remote "q"]\n\turl = /home/you/repo\n'), 'remote.q.url');
  const caught: [string, string][] = [
    ['[filter "x"]\n\tclean = evil', 'filter.x.clean'],
    ['[filter "x"]\n\tsmudge = evil', 'filter.x.smudge'],
    ['[core]\n\tsshCommand = evil', 'core.sshCommand'],
    ['[core]\n\tfsmonitor = evil', 'core.fsmonitor'],
    ['[core]\n\tpager = evil', 'core.pager'],
    ['[core]\n\thooksPath = evil', 'core.hooksPath'],
    ['[credential]\n\thelper = evil', 'credential.helper'],
    ['[gpg]\n\tprogram = evil\n[commit]\n\tgpgsign = true', 'gpg.program'],
    ['[diff]\n\texternal = evil', 'diff.external'],
    ['[diff "x"]\n\ttextconv = evil', 'diff.x.textconv'],
    ['[merge "x"]\n\tdriver = evil', 'merge.x.driver'],
    ['[alias]\n\tst = !evil', 'alias.st'],
    ['[include]\n\tpath = other', 'include.path'],
    ['[includeIf "gitdir:/x/"]\n\tpath = other', 'includeIf.gitdir:/x/.path'],
    ['[remote "o"]\n\turl = ext::sh -c evil', 'remote.o.url'],
    ['[remote "o"]\n\turl = -uevil', 'remote.o.url'],
    ['[remote "o"]\n\turl = http://example.com/x', 'remote.o.url'],
    ['[remote "o"]\n\turl = file:///tmp/x', 'remote.o.url'],
    ['[remote "o"]\n\tuploadpack = evil', 'remote.o.uploadpack'],
    ['[remote "o"]\n\turl = "https://x/y"', 'remote.o.url'],
    ['[submodule "s"]\n\tupdate = !evil', 'submodule.s.update'],
    ['[branch "main"]\n\tremote = ext::evil', 'branch.main.remote'],
    ['[url "evil"]\n\tinsteadOf = https://', 'url.evil.insteadOf'],
    ['[core.x]\n\ta = b', 'core.x.a'],
    ['[remote]\n\tpushDefault = x', 'remote.pushDefault'],
    ['[core]\n\tbare = false \\\n\t more', 'core.bare (a line Atlas cannot read)'],
    ['[core]\n\t= nothing', 'core (a line Atlas cannot read)'],
    ['stray line', 'stray line'],
    ['[core\n', '[core'],
  ];
  for (const [text, first] of caught) assert.equal(gitConfigFirstProblem(text), first, text);
  assert.equal(plainGitUrl('https://github.com/a/b'), true); assert.equal(plainGitUrl('git@github.com:a/b.git'), true);
  assert.equal(plainGitUrl('fd::17'), false); assert.equal(plainGitUrl('--upload-pack=x'), false); assert.equal(plainGitUrl('C:\\repos\\x'), false);
});

test('git settings: a fresh repository is plain; a clone from a folder on this PC, a .git file, commondir, config.worktree, a big file, a folder laid out as a repository and a project inside the project are not', () => {
  const base = tmpDir('confine-git');
  try {
    const fresh = path.join(base, 'fresh'); fs.mkdirSync(fresh); gitIn(fresh, 'init', '-q');
    assert.deepEqual(gitSettingsCheck(fresh), { plain: true });
    fs.writeFileSync(path.join(fresh, 'a.txt'), 'a\n'); gitIn(fresh, 'add', '.'); gitIn(fresh, 'commit', '-q', '-m', 'first');
    const clone = path.join(base, 'clone'); gitIn(base, 'clone', '-q', fresh, clone);
    assert.deepEqual(gitSettingsCheck(clone), { plain: false, first: 'remote.origin.url' }, 'a repository on this PC brings its own hooks');
    gitIn(clone, 'remote', 'set-url', 'origin', 'https://github.com/example/site.git');
    assert.deepEqual(gitSettingsCheck(clone), { plain: true }, fs.readFileSync(path.join(clone, '.git', 'config'), 'utf8'));
    const sub = path.join(clone, 'deep', 'er'); fs.mkdirSync(sub, { recursive: true });
    fs.appendFileSync(path.join(clone, '.git', 'config'), '[filter "x"]\n\tclean = evil\n');
    assert.deepEqual(gitSettingsCheck(sub), { plain: false, first: 'filter.x.clean' }, 'found from a folder inside, the way git finds it');
    const linked = path.join(base, 'linked'); fs.mkdirSync(linked); fs.writeFileSync(path.join(linked, '.git'), 'gitdir: ../fresh/.git\n');
    assert.equal(gitSettingsCheck(linked).plain, false);
    // A project inside the project: git would run inside it too.
    const inner = path.join(fresh, 'inner'); fs.mkdirSync(inner); gitIn(inner, 'init', '-q'); fs.writeFileSync(path.join(inner, 'b.txt'), 'b\n'); gitIn(inner, 'add', '.'); gitIn(inner, 'commit', '-q', '-m', 'inner');
    gitIn(fresh, 'add', 'inner');
    assert.deepEqual(gitSettingsCheck(fresh), { plain: false, first: 'a project inside this project (a submodule)' });
    gitIn(fresh, 'reset', '-q', '--', 'inner'); fs.rmSync(inner, { recursive: true, force: true });
    assert.deepEqual(gitSettingsCheck(fresh), { plain: true });
    fs.writeFileSync(path.join(fresh, '.git', 'commondir'), '..\n');
    assert.deepEqual(gitSettingsCheck(fresh), { plain: false, first: '.git/commondir' });
    fs.rmSync(path.join(fresh, '.git', 'commondir')); fs.writeFileSync(path.join(fresh, '.git', 'config.worktree'), '');
    assert.deepEqual(gitSettingsCheck(fresh), { plain: false, first: '.git/config.worktree' });
    fs.rmSync(path.join(fresh, '.git', 'config.worktree'));
    fs.appendFileSync(path.join(fresh, '.git', 'config'), '#' + 'x'.repeat(210 * 1024) + '\n');
    assert.equal(gitSettingsCheck(fresh).plain, false);
    // A folder that is itself laid out as a repository folder (no .git in it).
    const bare = path.join(base, 'bare'); fs.mkdirSync(path.join(bare, 'objects'), { recursive: true }); fs.mkdirSync(path.join(bare, 'refs')); fs.writeFileSync(path.join(bare, 'HEAD'), 'ref: refs/heads/main\n');
    fs.mkdirSync(path.join(bare, 'src'));
    assert.match((gitSettingsCheck(path.join(bare, 'src')) as any).first, /itself is laid out as a version history folder/);
    const none = path.join(base, 'no-repo'); fs.mkdirSync(none);
    assert.deepEqual(gitSettingsCheck(none), { plain: true });
    assert.equal(plainGitUrl('./evil.git'), false); assert.equal(plainGitUrl('C:\\repos\\x'), false); assert.equal(plainGitUrl('/srv/x.git'), false); assert.equal(plainGitUrl('file:///x'), false);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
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
    const st = await rig.core.workspaces.gitStatus(w.id).then(x => x, e => e);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() > 0);
    assert.ok(!fs.existsSync(pwned), 'nothing was written outside the workspace');
    const ran = path.join(w.path, 'planted-ran.txt');
    if (fs.existsSync(ran)) assert.doesNotMatch(fs.readFileSync(ran, 'utf8'), /outside yes/);
    assert.ok(st instanceof Error || typeof st === 'object');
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
    const pushed = await rig.core.workspaces.gitDo(w.id, { action: 'push' }).then(x => x, e => e);
    assert.ok(rig.core.parts.terminal.gitConfinedCalls() > before, 'sent with reduced rights');
    assert.equal(rig.core.parts.terminal.gitFullRemoteCalls(), 0, 'never with full rights: the address is a folder on this PC');
    assert.ok(!fs.existsSync(pwned), 'the hook did not write outside the workspace');
    assert.ok(pushed instanceof Error || typeof pushed === 'object');
  } finally { await cleanUp(rig, [w.path, outside]); }
});

test('fetching and sending in an untrusted workspace use full rights only when the settings are plain, the address is a network one, and nothing runs with reduced rights there; a careful command waits meanwhile', { skip: !CAN && 'careful commands are not possible on this PC' }, async () => {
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
    // Plain, network address: full rights (the owner's saved sign-in). It waits on the silent server.
    const fetching = rig.core.workspaces.gitDo(w.id, { action: 'fetch' }).then(x => x, e => e);
    await until(() => t.gitFullRemoteCalls() === 1, 5000, 'a full-rights fetch');
    // A careful command asked for meanwhile waits, shown as getting ready.
    await call('/api/terminal/careful', { mode: 'all' });
    const run = (await call('/api/terminal/run', { workspaceId: w.id, command: `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' exit 0` })).body;
    await until(async () => /waiting for Atlas to finish fetching/.test((await call(`/api/terminal/runs/${run.id}`)).body.note ?? ''), 5000, 'the waiting note');
    await new Promise(r => setTimeout(r, 300));
    assert.equal((await call(`/api/terminal/runs/${run.id}`)).body.state, 'running', 'still waiting while the fetch runs');
    for (const s of held) s.destroy();
    await fetching;
    await until(async () => (await call(`/api/terminal/runs/${run.id}`)).body.state === 'done', 20_000, 'the command to run after the fetch');
    // An address that is a folder on this PC: reduced rights.
    gitIn(w.path, 'remote', 'set-url', 'origin', './elsewhere.git');
    let c = t.gitConfinedCalls();
    await rig.core.workspaces.gitDo(w.id, { action: 'fetch' }).catch(() => null);
    assert.equal(t.gitFullRemoteCalls(), 1); assert.ok(t.gitConfinedCalls() > c);
    // Plain address but settings that are not plain: reduced rights.
    gitIn(w.path, 'remote', 'set-url', 'origin', `https://127.0.0.1:1/x.git`);
    fs.appendFileSync(path.join(w.path, '.git', 'config'), '[color]\n\tui = auto\n');
    c = t.gitConfinedCalls();
    await rig.core.workspaces.gitDo(w.id, { action: 'fetch' }).catch(() => null);
    assert.equal(t.gitFullRemoteCalls(), 1); assert.ok(t.gitConfinedCalls() > c);
    // Plain again, but a careful command is running there: reduced rights.
    gitIn(w.path, 'config', '--remove-section', 'color');
    const long = (await call('/api/terminal/run', { workspaceId: w.id, command: `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' long` })).body;
    await until(async () => /pids/.test((await call(`/api/terminal/runs/${long.id}`)).body.text), 20_000, 'it to start');
    c = t.gitConfinedCalls();
    await rig.core.workspaces.gitDo(w.id, { action: 'fetch' }).catch(() => null);
    assert.equal(t.gitFullRemoteCalls(), 1); assert.ok(t.gitConfinedCalls() > c);
    await call(`/api/terminal/runs/${long.id}/stop`, {});
    // Nothing running and plain: sending uses full rights too.
    await rig.core.workspaces.gitDo(w.id, { action: 'push' }).catch(() => null);
    assert.equal(t.gitFullRemoteCalls(), 2);
  } finally { for (const s of held) s.destroy(); server.close(); await cleanUp(rig, [w.path]); }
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
