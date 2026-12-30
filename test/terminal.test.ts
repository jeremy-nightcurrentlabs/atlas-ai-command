// The terminal: running commands in a workspace, from the screen and from a brain's tool.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { makeRig as makeRigFirst, tmpDir, until, runningScript, ROOT, type Rig } from './helpers.ts';
import { endOrphans } from '../src/core/terminal.ts';
import { canConfine } from '../src/core/confine.ts';

const WIN = process.platform === 'win32';

// A brain's commands run with reduced rights (see confine.test.ts). On Windows that marks the test folders; the marks are taken off again here.
const marked: string[] = [];
const makeRig = async () => { const r = await makeRigFirst(); marked.push(r.dir); return r; };
after(() => {
  if (!WIN) return;
  const exe = marked.map(d => path.join(d, 'confine', 'atlas-low.exe')).find(f => fs.existsSync(f));
  if (!exe) return;
  const home = path.dirname(path.dirname(exe));
  for (const d of [...marked.filter(x => x !== home), home]) if (fs.existsSync(d)) { try { execFileSync(exe, ['--close', d], { windowsHide: true }); } catch { /* already gone */ } }
});
const J = { 'Content-Type': 'application/json' };
const api = (rig: Rig) => async (p: string, body?: unknown, ticket?: string) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};

// The stand-in program, written as a command line for the shell of this kind of PC.
const SCRIPT = path.join(ROOT, 'tools', 'dev', 'fake-term-tool.mjs');
const node = (...args: string[]) => `${WIN ? '& ' : ''}'${process.execPath}' '${SCRIPT}' ${args.join(' ')}`;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const owner = (signal = new AbortController().signal, workspaceId?: string) => ({ userId: 'owner', isOwner: true, space: 'test', signal, workspaceId });

/** A workspace where changes are allowed, with commands turned on unless asked otherwise. */
function workspace(rig: Rig, o: { write?: boolean; allow?: boolean; name?: string } = {}) {
  const dir = tmpDir('term');
  marked.unshift(dir);
  fs.writeFileSync(path.join(dir, 'marker.txt'), 'the right folder\n');
  const w = rig.core.workspaces.add(dir, o.write !== false, o.name ?? 'garden-club-site');
  if (o.allow !== false && o.write !== false) rig.core.store.setSetting('terminal.workspaces', [...rig.core.store.getSetting<string[]>('terminal.workspaces', []), w.id]);
  return w;
}
async function ended(call: ReturnType<typeof api>, id: string) {
  let r: any;
  await until(async () => { r = (await call(`/api/terminal/runs/${id}`)).body; return r.state !== 'running'; }, 20_000, 'the command to end');
  return r;
}
async function pidsOf(call: ReturnType<typeof api>, id: string): Promise<number[]> {
  let m: RegExpExecArray | null = null;
  await until(async () => { m = /pids (\d+) (\d+)/.exec((await call(`/api/terminal/runs/${id}`)).body.text); return !!m; }, 20_000, 'the long command to say its process ids');
  return [Number(m![1]), Number(m![2])];
}
const gone = (pids: number[]) => until(() => !(runningScript(SCRIPT) ?? pids.some(p => alive(p))), 10_000, 'the processes to be gone');

test('no command can be run until the owner allows it for a workspace, and never in a look-only workspace', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig, { allow: false });
    const look = workspace(rig, { write: false, name: 'reference-notes' });
    const first = (await call('/api/terminal')).body;
    assert.deepEqual(first.workspaces.map((x: any) => x.allowed), [false, false]);
    assert.deepEqual(first.runs, []);
    assert.match(first.note, /not a full terminal/);
    assert.equal(rig.core.parts.terminal.allowed(w.id), false);
    assert.equal(rig.core.tools.offer(owner()).some(t => t.name === 'run_command'), false, 'the tool is not offered while no workspace allows commands');

    const no = await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '0') });
    assert.equal(no.status, 403); assert.match(no.body.error, /not turned on/);

    // A look-only workspace cannot be given commands, and a setting that says otherwise is not believed.
    const refuse = await call('/api/terminal/allow', { workspaceId: look.id, allow: true });
    assert.equal(refuse.status, 403); assert.match(refuse.body.error, /look only/);
    rig.core.store.setSetting('terminal.workspaces', [look.id]);
    assert.equal(rig.core.parts.terminal.allowed(look.id), false);
    const still = await call('/api/terminal/run', { workspaceId: look.id, command: node('exit', '0') });
    assert.equal(still.status, 403); assert.match(still.body.error, /look only/);

    const yes = await call('/api/terminal/allow', { workspaceId: w.id, allow: true });
    assert.equal(yes.status, 200);
    assert.equal(yes.body.workspaces.find((x: any) => x.id === w.id).allowed, true);
    assert.equal(rig.core.parts.terminal.allowed(w.id), true);
    assert.equal(rig.core.tools.offer(owner()).some(t => t.name === 'run_command'), true);
    const run = await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '0') });
    assert.equal(run.status, 200);
    assert.equal((await ended(call, run.body.id)).state, 'done');

    // Changing the workspace to look only, turning commands off, or removing the workspace ends the permission.
    rig.core.workspaces.update(w.id, { write: false });
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '0') })).status, 403);
    rig.core.workspaces.update(w.id, { write: true });
    assert.equal((await call('/api/terminal/allow', { workspaceId: w.id, allow: false })).status, 200);
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '0') })).status, 403);
    await call('/api/terminal/allow', { workspaceId: w.id, allow: true });
    rig.core.workspaces.remove(w.id);
    assert.equal(rig.core.parts.terminal.allowed(w.id), false);
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '0') })).status, 404);

    // What is asked for is checked.
    assert.equal((await call('/api/terminal/allow', { workspaceId: w.id, allow: 'yes' })).status, 400);
    assert.equal((await call('/api/terminal/allow', { workspaceId: 'nope', allow: true })).status, 404);
  } finally { await rig.close(); }
});

test('a command runs in the workspace folder, and its output and exit code come back', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    const run = (await call('/api/terminal/run', { workspaceId: w.id, command: node('read', 'marker.txt') })).body;
    assert.equal(run.state, 'running'); assert.equal(run.workspaceId, w.id); assert.equal(run.userId, 'owner'); assert.equal(run.exitCode, null);
    const done = await ended(call, run.id);
    assert.equal(done.state, 'done'); assert.equal(done.exitCode, 0); assert.ok(done.endedAt >= done.startedAt);
    assert.match(done.text, /the right folder/);

    // A command that fails says so with its own exit code, and what it wrote as errors is in the output too.
    const bad = await ended(call, (await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '3') })).body.id);
    assert.equal(bad.state, 'failed'); assert.equal(bad.exitCode, 3);
    assert.match(bad.text, /to output/); assert.match(bad.text, /to errors/);

    // The shell really is a shell here: two commands on one line both run.
    const two = await ended(call, (await call('/api/terminal/run', { workspaceId: w.id, command: 'echo first; echo second' })).body.id);
    assert.match(two.text, /first\r?\nsecond/);

    const list = (await call('/api/terminal')).body;
    assert.equal(list.runs.length, 3); assert.equal(list.runs[0].id, two.id, 'the newest is first');
    assert.ok(!('text' in list.runs[0]), 'the list carries no output');
    assert.equal((await call('/api/state')).body.parts.terminal.running, 0);

    // Limits on what may be asked for.
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: '' })).status, 400);
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: 'x'.repeat(8001) })).status, 400);
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: 'echo a\0b' })).status, 400);
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: 'echo a', timeoutSeconds: 7201 })).status, 400);
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: 'echo a', timeoutSeconds: 1.5 })).status, 400);
    assert.equal((await call('/api/terminal/runs/000000000000')).status, 404);
  } finally { await rig.close(); }
});

test('output can be read from a position, so a screen can ask only for what is new', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    const all = await ended(call, (await call('/api/terminal/run', { workspaceId: w.id, command: node('flood', '200') })).body.id);
    assert.equal(all.from, 0); assert.equal(all.next, all.text.length); assert.equal(all.total, all.text.length);
    assert.match(all.text, /line 1\r?\n/); assert.match(all.text, /line 200\r?\n$/);
    const part = (await call(`/api/terminal/runs/${all.id}?from=100`)).body;
    assert.equal(part.text, all.text.slice(100)); assert.equal(part.from, 100); assert.equal(part.missed, false);
    const nothing = (await call(`/api/terminal/runs/${all.id}?from=${all.next}`)).body;
    assert.equal(nothing.text, ''); assert.equal(nothing.next, all.next);
    assert.equal((await call(`/api/terminal/runs/${all.id}?from=abc`)).status, 400);

    // More than the 2 MB that is kept: the oldest is dropped, and the reader is told where the text now begins.
    const big = await ended(call, (await call('/api/terminal/run', { workspaceId: w.id, command: node('flood', '250000') })).body.id);
    assert.ok(big.total > 2 * 1024 * 1024, 'the command printed more than is kept');
    assert.equal(big.missed, true); assert.ok(big.from > 0);
    assert.ok(big.total - big.from <= 2 * 1024 * 1024);
    const end = (await call(`/api/terminal/runs/${big.id}?from=${big.total - 30}`)).body;
    assert.match(end.text, /line 250000\r?\n$/);
  } finally { await rig.close(); }
});

test('a command does not see secrets or Atlas\'s own settings from the environment', async () => {
  const names = ['FAKE_TERM_API_KEY', 'FAKE_TERM_TOKEN', 'fake_term_password', 'ATLAS_FAKE_TERM', 'FAKE_TERM_PLAIN'];
  for (const n of names) process.env[n] = 'value-' + n;
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    const seen = (text: string) => JSON.parse(/\{.*\}/.exec(text)![0]);
    const done = await ended(call, (await call('/api/terminal/run', { workspaceId: w.id, command: node('env', ...names) })).body.id);
    assert.deepEqual(seen(done.text), { FAKE_TERM_API_KEY: null, FAKE_TERM_TOKEN: null, fake_term_password: null, ATLAS_FAKE_TERM: null, FAKE_TERM_PLAIN: 'value-FAKE_TERM_PLAIN' });
    // The same holds for a program started without a shell.
    const r = await rig.core.parts.terminal.runAndWait(w.id, process.execPath, [SCRIPT, 'env', ...names]);
    assert.deepEqual(seen(r.output), seen(done.text));
  } finally { for (const n of names) delete process.env[n]; await rig.close(); }
});

test('a long command can be stopped, and the programs it started are gone too', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    const run = (await call('/api/terminal/run', { workspaceId: w.id, command: node('long') })).body;
    const pids = await pidsOf(call, run.id);
    assert.ok(pids.every(alive), 'the command and its child are running');
    assert.equal((await call('/api/state')).body.parts.terminal.running, 1);
    const stopped = await call(`/api/terminal/runs/${run.id}/stop`, {});
    assert.equal(stopped.status, 200); assert.equal(stopped.body.state, 'stopped'); assert.equal(stopped.body.exitCode, null);
    await gone(pids);
    assert.equal((await call('/api/state')).body.parts.terminal.running, 0);
    assert.equal((await call(`/api/terminal/runs/${run.id}/stop`, {})).body.state, 'stopped', 'stopping twice does no harm');
  } finally { await rig.close(); }
});

test('the time limit ends a command, and closing Atlas ends every command', async () => {
  const rig = await makeRig(); const call = api(rig);
  let closed = false;
  try {
    const w = workspace(rig);
    const run = (await call('/api/terminal/run', { workspaceId: w.id, command: node('long'), timeoutSeconds: 2 })).body;
    const pids = await pidsOf(call, run.id);
    const done = await ended(call, run.id);
    assert.equal(done.state, 'timed-out'); assert.equal(done.exitCode, null);
    assert.ok(done.endedAt - done.startedAt >= 1900 && done.endedAt - done.startedAt < 15_000);
    await gone(pids);

    const left = (await call('/api/terminal/run', { workspaceId: w.id, command: node('long') })).body;
    const more = await pidsOf(call, left.id);
    await rig.close(); closed = true;
    await gone(more);
  } finally { if (!closed) await rig.close(); }
});

test('text can be sent to a command that asks a question', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    const run = (await call('/api/terminal/run', { workspaceId: w.id, command: node('ask') })).body;
    await until(async () => /What is your name\?/.test((await call(`/api/terminal/runs/${run.id}`)).body.text), 20_000, 'the question');
    assert.equal((await call(`/api/terminal/runs/${run.id}/input`, { text: 42 })).status, 400);
    assert.equal((await call(`/api/terminal/runs/${run.id}/input`, { text: 'Sam\n' })).status, 200);
    const done = await ended(call, run.id);
    assert.equal(done.state, 'done'); assert.match(done.text, /Hello Sam\./);
    assert.equal((await call(`/api/terminal/runs/${run.id}/input`, { text: 'again\n' })).status, 409, 'a command that has ended takes no more text');
  } finally { await rig.close(); }
});

test('at most four commands run at once', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) { const r = await call('/api/terminal/run', { workspaceId: w.id, command: node('wait') }); assert.equal(r.status, 200); ids.push(r.body.id); }
    const fifth = await call('/api/terminal/run', { workspaceId: w.id, command: node('wait') });
    assert.equal(fifth.status, 429); assert.match(fifth.body.error, /already running/);
    assert.equal((await call('/api/terminal')).body.running, 4);
    await call(`/api/terminal/runs/${ids[0]}/stop`, {});
    const again = await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '0') });
    assert.equal(again.status, 200, 'once one has ended there is room again');
    await ended(call, again.body.id);
  } finally { await rig.close(); }
});

test('with a PIN set, allowing commands, running one and sending text need the PIN, but looking and stopping do not', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    const run = (await call('/api/terminal/run', { workspaceId: w.id, command: node('ask') })).body;
    assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
    assert.equal((await call('/api/terminal/allow', { workspaceId: w.id, allow: false })).status, 423);
    assert.equal((await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '0') })).status, 423);
    assert.equal((await call(`/api/terminal/runs/${run.id}/input`, { text: 'Sam\n' })).status, 423);
    assert.equal((await call('/api/terminal')).status, 200);
    assert.equal((await call(`/api/terminal/runs/${run.id}`)).status, 200);
    const ticket = (await call('/api/safety/unlock', { pin: '4071' })).body.ticket;
    assert.ok(ticket, 'the PIN gives a ticket');
    const ok = await call('/api/terminal/run', { workspaceId: w.id, command: node('exit', '0') }, ticket);
    assert.equal(ok.status, 200);
    await ended(call, ok.body.id);
    assert.equal((await call(`/api/terminal/runs/${run.id}/stop`, {})).body.state, 'stopped');
  } finally { await rig.close(); }
});

test('a brain\'s command is shown to the owner first, runs after a yes and is refused after a no', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    const tools = rig.core.tools;
    const def = tools.get('run_command')!;
    assert.equal(def.group, 'Commands'); assert.equal(def.risk, 'run'); assert.ok(!def.everyone);
    assert.equal(tools.offer({ ...owner(), userId: 'sam', isOwner: false }).some(t => t.name === 'run_command'), false, 'only the owner\'s brain is offered it');

    const command = node('read', 'marker.txt');
    const asked = tools.call({ id: '1', name: 'run_command', args: { workspace: 'GARDEN-club-site', command } }, owner());
    await until(() => tools.approvals().length === 1, 5000, 'the owner to be asked');
    // The rights that will apply come first, then the whole command.
    assert.equal(tools.approvals()[0].summary, `Run with ${canConfine().can ? 'reduced' : 'FULL'} rights in "garden-club-site": ${command}`);
    assert.equal((await call('/api/terminal')).body.runs.length, 0, 'nothing runs before the answer');
    tools.answer(tools.approvals()[0].id, true);
    const yes = await asked;
    assert.equal(yes.ok, true, yes.text);
    assert.match(yes.text, /exit code 0/); assert.match(yes.text, /the right folder/);
    assert.equal((await call('/api/terminal')).body.runs.length, 1, 'the owner can see the command a brain ran');

    const again = tools.call({ id: '2', name: 'run_command', args: { command } }, owner(undefined, w.id));
    await until(() => tools.approvals().length === 1, 5000, 'the owner to be asked');
    tools.answer(tools.approvals()[0].id, false);
    const no = await again;
    assert.equal(no.ok, false); assert.match(no.text, /did not approve/);
    assert.equal((await call('/api/terminal')).body.runs.length, 1, 'a refused command never ran');

    // This tool always asks: "allow without asking" cannot be chosen for it. The rest is answered yes at once, to keep the test short.
    assert.throws(() => tools.setPolicy('run_command', 'allow'), /always asks/);
    tools.on('ask', (id: string) => setImmediate(() => tools.answer(id, true, true)));
    const failed = await tools.call({ id: '3', name: 'run_command', args: { workspace: w.id, command: node('exit', '3') } }, owner());
    assert.equal(failed.ok, true); assert.match(failed.text, /exit code 3/); assert.match(failed.text, /to errors/);
    const nowhere = await tools.call({ id: '4', name: 'run_command', args: { workspace: 'no-such-place', command } }, owner());
    assert.equal(nowhere.ok, false); assert.match(nowhere.text, /The workspaces are: "garden-club-site"/);
    const unnamed = await tools.call({ id: '5', name: 'run_command', args: { command } }, owner());
    assert.equal(unnamed.ok, false); assert.match(unnamed.text, /Say which workspace/);
    const slow = await tools.call({ id: '6', name: 'run_command', args: { workspace: w.id, command: node('wait'), timeoutSeconds: 1 } }, owner());
    assert.match(slow.text, /longer than 1 seconds/);
    assert.equal((await tools.call({ id: '7', name: 'run_command', args: { workspace: w.id, command, timeoutSeconds: 601 } }, owner())).ok, false);

    // A long command is shown whole below the question, to its last letter. One too long for that is not run, even where asking is turned off.
    const some = { workspace: w.id, command: `${command} ${'x'.repeat(400)}THE-END` };
    assert.match(def.summary!(some, owner()), /a command of \d+ letters\. All of it is shown below/); assert.ok(def.detail!(some, owner()).endsWith('THE-END')); assert.equal(def.detail!({ workspace: w.id, command }, owner()), '');
    assert.equal((await tools.call({ id: '7b', name: 'run_command', args: some }, owner())).ok, true);
    const long = `${command} ${'x'.repeat(4000)}`;
    assert.match(def.summary!({ workspace: w.id, command: long }, owner()), /too long to show in full/);
    const before = (await call('/api/terminal')).body.runs.length;
    const tooLong = await tools.call({ id: '8', name: 'run_command', args: { workspace: w.id, command: long } }, owner());
    assert.equal(tooLong.ok, false); assert.match(tooLong.text, /too long to show the owner/);
    assert.equal((await call('/api/terminal')).body.runs.length, before);

    // Not allowed for a workspace: refused in plain words.
    const other = workspace(rig, { allow: false, name: 'other-project' });
    const off = await tools.call({ id: '9', name: 'run_command', args: { workspace: other.id, command } }, owner());
    assert.equal(off.ok, false); assert.match(off.text, /not turned on/);
  } finally { await rig.close(); }
});

test('a brain\'s command is stopped when its work is stopped', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const w = workspace(rig);
    rig.core.tools.on('ask', (id: string) => setImmediate(() => rig.core.tools.answer(id, true)));
    const stop = new AbortController();
    const going = rig.core.tools.call({ id: '1', name: 'run_command', args: { workspace: w.id, command: node('long') } }, owner(stop.signal));
    let id = '';
    await until(async () => { id = (await call('/api/terminal')).body.runs[0]?.id ?? ''; return !!id; }, 5000, 'the command to start');
    const pids = await pidsOf(call, id);
    stop.abort();
    const r = await going;
    assert.match(r.text, /stopped before it ended/);
    await gone(pids);
    assert.equal((await call(`/api/terminal/runs/${id}`)).body.state, 'stopped');
  } finally { await rig.close(); }
});

test('a program started for another part gets its arguments as they are, with no shell reading them', async () => {
  const rig = await makeRig();
  try {
    const w = workspace(rig);
    const t = rig.core.parts.terminal;
    const args = ['a; echo injected', 'b & echo injected', '$(echo injected)', '`echo injected`', 'two words', '"quoted"', '%PATH%', '$HOME', ''];
    const r = await t.runAndWait(w.id, process.execPath, [SCRIPT, 'args', ...args]);
    assert.equal(r.exitCode, 0); assert.equal(r.state, 'done');
    assert.deepEqual(JSON.parse(r.output), args);
    assert.equal(r.output.trim().split('\n').length, 1, 'nothing else was run');

    // It runs in the workspace folder and reports a failing exit code with everything printed.
    assert.match((await t.runAndWait(w.id, process.execPath, [SCRIPT, 'read', 'marker.txt'])).output, /the right folder/);
    const bad = await t.runAndWait(w.id, process.execPath, [SCRIPT, 'exit', '3']);
    assert.equal(bad.exitCode, 3); assert.match(bad.output, /to output/); assert.match(bad.output, /to errors/);

    // Long output is cut to the last 200,000 characters.
    const flood = await t.runAndWait(w.id, process.execPath, [SCRIPT, 'flood', '40000']);
    assert.ok(flood.output.length <= 200_100); assert.match(flood.output, /^\[The earlier output was left out/); assert.match(flood.output, /line 40000\r?\n$/);

    // Its own time limit and a stop signal both end it.
    const slow = await t.runAndWait(w.id, process.execPath, [SCRIPT, 'wait'], { timeoutMs: 700 });
    assert.equal(slow.state, 'timed-out'); assert.equal(slow.exitCode, null);
    const stop = new AbortController();
    const going = t.runAndWait(w.id, process.execPath, [SCRIPT, 'wait'], { signal: stop.signal });
    setTimeout(() => stop.abort(), 400);
    assert.equal((await going).state, 'stopped');

    // The same rules about where: not without permission, and a missing program is said plainly.
    const other = workspace(rig, { allow: false, name: 'other-project' });
    await assert.rejects(t.runAndWait(other.id, process.execPath, [SCRIPT, 'args']), /not turned on/);
    await assert.rejects(t.runAndWait(w.id, 'no-such-program-here', []), /was not found on this PC/);
    await assert.rejects(t.runAndWait(w.id, process.execPath, 'one two'), /list/);
  } finally { await rig.close(); }
});

test('on Windows, a program left behind without its parent is found and ended', { skip: !WIN && 'only Windows needs this' }, async () => {
  // The stand-in starts a child of its own. Ending only the stand-in leaves that child with no parent.
  const parent = spawn(process.execPath, [SCRIPT, 'orphan'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  let out = ''; parent.stdout.on('data', d => { out += d; });
  await until(() => /pids \d+ \d+/.test(out), 10_000, 'the process ids');
  const [, a, b] = /pids (\d+) (\d+)/.exec(out)!.map(Number);
  const born = Date.now();
  parent.kill();
  await until(() => !alive(a), 5000, 'the parent to end');
  assert.ok(alive(b), 'the child is still running, with no parent');
  await endOrphans(a, born - 60_000);
  assert.ok(alive(b), 'a program started after the given moment is left alone: it may belong to something else');
  await endOrphans(a);
  await gone([b]);
});

test('a test run that falls silent is stopped long before its time is up, and one that goes on is not', async () => {
  const rig = await makeRig();
  try {
    const w = workspace(rig), { term } = rig.core.parts.terminal, quiet = { ms: 1200, after: /^ok/m };
    const go = (code: string) => term.wait(term.start(w.id, `node -e "${code}"`, { userId: 'owner', timeoutMs: 20_000, quiet }).id);
    const stuck = await go("console.log('ok 1');setInterval(()=>{},1000)");
    assert.equal(stuck.state, 'timed-out'); assert.ok(stuck.endedAt - stuck.startedAt < 12_000);
    const slow = await go("let n=0;const t=setInterval(()=>{console.log('ok '+ ++n);if(n===4)clearInterval(t)},600)");
    assert.equal(slow.state, 'done');
    const late = await go("setTimeout(()=>console.log('ok 1'),2500)");
    assert.equal(late.state, 'done', 'silence before the first result does not count');
    // Every test has ended: it is not waited for as long. As long as one has not, it is.
    const sure = { ms: 60_000, soon: 500, after: /^ok/m, over: (s: string) => s.includes('ok 2') }, at = (code: string, limit: number) => term.wait(term.start(w.id, `node -e "${code}"`, { userId: 'owner', timeoutMs: limit, quiet: sure }).id);
    const over = await at("console.log('ok 1');setTimeout(()=>console.log('ok 2'),1500);setInterval(()=>{},1000)", 40_000);
    assert.equal(over.state, 'timed-out'); assert.ok(over.endedAt - over.startedAt >= 1500 && over.endedAt - over.startedAt < 20_000);
    assert.equal((await at("console.log('ok 1');setTimeout(()=>{},2500)", 40_000)).state, 'done');
  } finally { await rig.close(); }
});
