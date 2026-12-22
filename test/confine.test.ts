// Careful commands: commands started for a brain run with reduced rights (see src/core/confine.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, tmpDir, until, ROOT, type Rig } from './helpers.ts';
import { bwrapArgs, macProfile, quoteWinArg, windowsLine, scratchEnv, refuseFolder, canConfine, confineTest, CAREFUL_NOTE, LAUNCHER_SOURCE } from '../src/core/confine.ts';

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
  for (const id of rig.core.store.getSetting<string[]>('terminal.workspaces', [])) await api(rig)('/api/terminal/allow', { workspaceId: id, allow: false });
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
  const lin = scratchEnv({ TMPDIR: '/tmp', HOME: '/home/sam' }, '/home/sam/.atlas/confine/scratch/ab', 'linux');
  assert.equal(lin.TMPDIR, '/home/sam/.atlas/confine/scratch/ab/tmp'); assert.equal(lin.HOME, '/home/sam');
});

test('the Linux box: system read only, empty home, data hidden, only the workspace and scratch folders writable', () => {
  const a = bwrapArgs({ program: '/bin/bash', args: ['-c', 'make test'], cwd: '/home/sam/my site/sub', workspace: '/home/sam/my site', scratch: '/home/sam/.atlas/confine/scratch/ab', dataDir: '/home/sam/.atlas', home: '/home/sam', exists: () => false });
  assert.deepEqual(a, [
    '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
    '--tmpfs', '/home/sam',
    '--tmpfs', '/home/sam/.atlas',
    '--bind', '/home/sam/.atlas/confine/scratch/ab', '/home/sam/.atlas/confine/scratch/ab', '--bind', '/home/sam/my site', '/home/sam/my site',
    '--setenv', 'HOME', '/home/sam',
    '--unshare-pid', '--die-with-parent', '--new-session', '--chdir', '/home/sam/my site/sub', '--', '/bin/bash', '-c', 'make test',
  ]);
  assert.ok(!a.includes('--unshare-net'), 'the network stays on: builds need it');
});

test('the Linux box shows the tool places of the home folder read only, when they exist, and nothing else from home', () => {
  const there = new Set(['/home/sam/.nvm', '/home/sam/.cargo/bin', '/home/sam/.gitconfig', '/home/sam/.config/git/config', '/home/sam/.ssh', '/home/sam/.aws', '/home/sam/.npmrc', '/home/sam/.config', '/home/sam/.git-credentials']);
  const a = bwrapArgs({ program: '/bin/sh', args: [], cwd: '/w', workspace: '/w', scratch: '/d/s', dataDir: '/d', home: '/home/sam', exists: p => there.has(p) });
  const at = a.indexOf('/home/sam');
  assert.deepEqual(a.slice(at - 1, at + 13), ['--tmpfs', '/home/sam',
    '--ro-bind', '/home/sam/.nvm', '/home/sam/.nvm',
    '--ro-bind', '/home/sam/.cargo/bin', '/home/sam/.cargo/bin',
    '--ro-bind', '/home/sam/.gitconfig', '/home/sam/.gitconfig',
    '--ro-bind', '/home/sam/.config/git/config', '/home/sam/.config/git/config']);
  for (const secret of ['.ssh', '.aws', '.npmrc', '.git-credentials']) assert.ok(!a.some(x => x.endsWith(secret)), secret);
  assert.ok(!a.includes('/home/sam/.config'), 'not .config as a whole');
  assert.ok(!a.some((x, i) => a[i - 1] === '--bind' && x.startsWith('/home/sam/.')), 'nothing from home is writable');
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
  const l = { platform: 'linux' as const, home: '/home/sam', dataDir: '/home/sam/.atlas', programDir: '/opt/atlas' };
  assert.match(refuseFolder('/', l)!, /whole drive/);
  assert.match(refuseFolder('/home', l)!, /holds your whole user folder/);
  assert.match(refuseFolder('/usr/local/src', l)!, /system folder/);
  assert.match(refuseFolder('/home/sam/.atlas', l)!, /Atlas's own data/);
  assert.equal(refuseFolder('/home/sam/projects/site', l), null);
  assert.equal(refuseFolder('/var/www/site', l), null);
  assert.equal(refuseFolder('/home/sam/Projects', { ...l, home: '/home/sam' }), null);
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
    // Removing command permission puts the folder back.
    await call('/api/terminal/allow', { workspaceId: w.id, allow: false });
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
    await until(() => pids.every(p => !alive(p)), 10_000, 'every program it started to be gone');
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
