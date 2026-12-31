// Work in a workspace that Atlas was closed in the middle of: it waits, nothing of it is done again by itself, and the person
// resumes it, restores the files or leaves them. Each test closes a real core, or kills it, and starts another on the same data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { makeRig, finished, sleep, textCfg, tmpDir, until, ROOT, type Rig } from './helpers.ts';
import { resumeNote, type Task } from '../src/core/parts/tasks.ts';

const posix = { skip: process.platform === 'win32' && 'the commands here are for sh' };
const use = (t: string, a: object) => `use ${t} ${JSON.stringify(a)}`, write = (p: string, content: string) => use('write_file', { path: p, content });
/** A command that leaves a line each time it is run, and then takes long. */
const slow = (s = 30) => use('run_command', { command: `echo ran >> ran.txt; echo made > made.txt; sleep ${s}` });

async function setUp(rig: Rig, dir: string, extra: string[] = []) {
  const { core } = rig, brain = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '5', '--words', '5', ...extra]), ctx: 32_768 } }).row.id;
  const ws = core.workspaces.add(dir, true).id;
  core.parts.terminal.term.setCareful({ mode: 'off' }); core.parts.terminal.allow(ws);
  for (const t of ['write_file', 'edit_file', 'delete_file']) core.tools.setPolicy(t, 'allow');
  return { brain, ws };
}
const yes = (rig: Rig) => { const asked: string[] = []; rig.core.tools.on('ask', (id: string) => { asked.push(rig.core.tools.approvals().find(a => a.id === id)!.tool); setImmediate(() => rig.core.tools.answer(id, true)); }); return asked; };
async function call(rig: Rig, p: string, body?: unknown): Promise<{ status: number; b: any }> {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, b: await r.json() };
}
async function bench(extra: string[] = []) {
  const dir = fs.realpathSync(tmpDir('tasks')), rig = await makeRig({ delay: 5 }), { brain, ws } = await setUp(rig, dir, extra); let now = rig;
  yes(rig); rig.core.tools.unregister('try_page');
  const file = (p: string) => path.join(dir, p);
  return { dir, ws, brain, file, first: rig, read: (p: string) => fs.readFileSync(file(p), 'utf8'), put: (p: string, t: string) => { fs.writeFileSync(file(p), t); const at = new Date(Date.now() + 2000); fs.utimesSync(file(p), at, at); },
    get rig() { return now; },
    send: (content: string, more: object = {}) => rig.core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace', ...more }),
    /** Closes this core and starts another. between: what happens while it is closed. */
    restart: async (between?: () => void) => { await now.core.stop(); between?.(); now = await makeRig({ dir: rig.dir, delay: 5 }); return now; },
    tasks: async (): Promise<Task[]> => (await call(now, `/api/tasks?workspaceId=${ws}`)).b.tasks, close: async () => { await now.close(); } };
}
const said = (j: any) => j.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string);

test('closed in the middle of a command: it waits, the command is not repeated, and the person\'s edits stay after resuming', posix, async () => {
  const b = await bench();
  try {
    fs.writeFileSync(b.file('a.txt'), 'first, not saved anywhere'); fs.writeFileSync(b.file('other.txt'), 'other'); fs.writeFileSync(b.file('.env'), 'KEY=1');
    const j = b.send(`Change it all then ${write('a.txt', 'by Atlas')} then ${write('b.txt', 'new')} then ${slow()} then report`);
    await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command');
    j.ran = [{ what: 'tests', command: 'npm test', scope: 'all', state: 'passed', at: 1 }];
    let rig = await b.restart(() => { b.put('b.txt', 'mine'); b.put('other.txt', 'mine too'); });
    await sleep(300); assert.equal(rig.core.jobs.live.size, 0, 'nothing goes on by itself');
    rig = await b.restart(); // and it still waits after one more restart
    const [t] = await b.tasks();
    assert.deepEqual([t.id, t.state, t.model, t.trouble], [j.id, 'held', 'Coder', undefined]); assert.match(t.goal, /^Change it all/); assert.match(t.cut!.what, /echo ran/); assert.equal(t.cut!.tool, 'run_command');
    assert.deepEqual(t.since.map(s => `${s.path} ${s.now} ${s.mine}`).sort(), ['b.txt changed true', 'other.txt changed false']);
    assert.ok(t.files.some(f => f.path === 'made.txt' && f.by === 'command'), JSON.stringify(t.files));
    const p = (await call(rig, `/api/tasks/${j.id}/preview`)).b; assert.equal(p.commands, true); assert.equal(p.files.find((f: any) => f.path === 'b.txt').state, 'edited'); assert.equal(p.files.find((f: any) => f.path === 'a.txt').state, 'ready');
    // No yes from before counts: a question comes when a command is asked for again.
    const r = await call(rig, `/api/tasks/${j.id}/resume`, {}); assert.deepEqual([r.status, r.b], [200, { jobId: j.id }]);
    const done = await finished(rig.core, j.id); assert.equal(done.result, 'ok', done.detail);
    assert.equal(b.read('ran.txt'), 'ran\n', 'the command ran once'); assert.equal(b.read('b.txt'), 'mine'); assert.equal(b.read('a.txt'), 'by Atlas');
    const note = done.messages.find((m: any) => m.own && /Atlas was closed while/.test(m.content)).content; assert.match(note, /cut off/); assert.match(note, /- b\.txt \(changed\)/); assert.match(note, /- other\.txt/); assert.doesNotMatch(note, /\.env/);
    assert.equal(done.ran[0].stale, true); assert.deepEqual(await b.tasks(), []); assert.equal((await call(rig, `/api/tasks/${j.id}/resume`, {})).status, 404);
    assert.equal(rig.core.store.all('SELECT * FROM jobs').length, 0, 'its words are gone from the disk');
    // It can be restored now that it has ended, over another restart, and the edit made by hand stays.
    rig = await b.restart(); const list = (await call(rig, `/api/tasks/finished?workspaceId=${b.ws}`)).b.tasks; assert.deepEqual(list.map((x: any) => [x.id, x.result]), [[j.id, 'ok']]);
    const back = await call(rig, `/api/tasks/${j.id}/restore?workspaceId=${b.ws}`, {}); assert.equal(back.status, 200, back.b.error);
    assert.equal(b.read('a.txt'), 'first, not saved anywhere'); assert.equal(b.read('b.txt'), 'mine'); assert.deepEqual(back.b.left.map((l: any) => l.path), ['b.txt']); assert.ok(!fs.existsSync(b.file('made.txt')));
  } finally { await b.close(); }
});

test('restore before this task: all of it, or with a file the person had changed; and leaving it as it is', posix, async () => {
  const b = await bench();
  try {
    fs.writeFileSync(b.file('a.txt'), 'first');
    const start = async () => { fs.rmSync(b.file('made.txt'), { force: true }); const j = b.rig.core.jobs.submitText({ brainId: b.brain, messages: [{ role: 'user', content: `Go then ${write('a.txt', 'by Atlas')} then ${slow()} then report` }], tools: true, workspaceId: b.ws, space: 'workspace' }); await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command'); return j.id; };
    const one = await start(); let rig = await b.restart(() => b.put('a.txt', 'mine'));
    let r = await call(rig, `/api/tasks/${one}/restore`, {}); assert.equal(r.b.again, true); assert.equal(b.read('a.txt'), 'mine'); assert.equal((await b.tasks()).length, 1, 'something is left, so it still waits');
    assert.equal((await call(rig, `/api/tasks/${one}/restore`, { over: 'a.txt' })).status, 400);
    r = await call(rig, `/api/tasks/${one}/restore`, { over: ['a.txt'] }); assert.deepEqual([r.status, r.b.left, r.b.again], [200, [], false]); assert.equal(b.read('a.txt'), 'first');
    assert.ok(rig.core.workspaces.kept(b.ws).some((k: any) => rig.core.workspaces.keptText(b.ws, k.id) === 'mine'), 'a copy of the edit is kept');
    assert.deepEqual(await b.tasks(), []); assert.equal(rig.core.jobs.get(one)!.result, 'stopped');

    yes(rig); const two = await start(); rig = await b.restart();
    assert.deepEqual((await call(rig, `/api/tasks/${two}/leave`, {})).b, { ok: true }); assert.equal(b.read('a.txt'), 'by Atlas'); assert.deepEqual(await b.tasks(), []); assert.equal(rig.core.store.all('SELECT * FROM jobs').length, 0);
    assert.equal((await call(rig, `/api/tasks/${two}/restore?workspaceId=${b.ws}`, {})).b.again, false); assert.equal(b.read('a.txt'), 'first');
  } finally { await b.close(); }
});

test('a question that waited for a yes was not begun, other unfinished work goes on, and neither repeats what was cut off', posix, async () => {
  const b = await bench();
  try {
    b.first.core.tools.removeAllListeners('ask');
    const asked = b.send(`Go then ${slow()} then report`); await until(() => b.first.core.tools.approvals().length === 1, 10_000, 'the question');
    await b.restart(); const [t] = await b.tasks(); assert.equal(t.cut, undefined); assert.ok(!fs.existsSync(b.file('ran.txt')));
    await call(b.rig, `/api/tasks/${asked.id}/resume`, {}); const done = await finished(b.rig.core, asked.id); assert.match(said(done)[0], /It was not done/);
    // Asked for from somewhere else, such as a phone: it goes on by itself, but the command is not run a second time.
    yes(b.rig); const j = b.rig.core.jobs.submitText({ brainId: b.brain, messages: [{ role: 'user', content: `Go then ${slow()} then report` }], tools: true, workspaceId: b.ws, space: 'phone' });
    await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command'); const rig = await b.restart(); const asks = yes(rig);
    const end = await finished(rig.core, j.id); assert.equal(end.result, 'ok', end.detail); assert.equal(b.read('ran.txt'), 'ran\n'); assert.deepEqual(asks, []); assert.match(said(end)[0], /was stopped before it ended|not known how far/);
  } finally { await b.close(); }
});

test('a pause and Resume without a restart does what was cut off again, as before', posix, async () => {
  const b = await bench();
  try {
    const j = b.send(`Go then ${use('write_file', { path: 'x.txt', content: 'x' })} then report`); await finished(b.rig.core, j.id); assert.equal(b.read('x.txt'), 'x');
    b.rig.core.tools.removeAllListeners('ask');
    const k = b.send(`Go then ${use('run_command', { command: 'echo ran >> ran.txt' })} then report`); await until(() => b.rig.core.tools.approvals().length === 1, 10_000, 'the question');
    await b.rig.core.ownerSwitch.pause(); yes(b.rig); await b.rig.core.ownerSwitch.resume();
    assert.equal((await finished(b.rig.core, k.id)).result, 'ok'); assert.equal(b.read('ran.txt'), 'ran\n');
  } finally { await b.close(); }
});

test('a guided piece of work that was cut off is held with its plan, and goes on from there', posix, async () => {
  const b = await bench();
  try {
    const f = (await call(b.rig, '/api/flows', { workspaceId: b.ws, kind: 'build', goal: 'A page that counts my steps for each day of the week', brainId: b.brain })).b;
    const at = async (state: string) => { let x: any; await until(async () => { x = (await call(b.rig, '/api/flows')).b.flows.find((y: any) => y.id === f.id); return x?.state === state; }, 20_000, state); return x; };
    await at('waiting'); await call(b.rig, `/api/flows/${f.id}/go`, { plan: `Plan then ${write('p.txt', 'p')} then ${slow()} then report` });
    await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command');
    const rig = await b.restart(), held = await at('held'), [t] = await b.tasks();
    assert.equal(held.steps.map((s: any) => `${s.id} ${s.state}`).join(), 'plan done,build held,check todo'); assert.deepEqual([t.flowId, t.kind, t.goal], [f.id, 'build', 'A page that counts my steps for each day of the week']); assert.match(t.planText!, /^Plan/); assert.equal((await b.tasks()).length, 1);
    const r = await call(rig, `/api/tasks/${t.id}/resume`, {}); assert.deepEqual(r.b, { jobId: t.id, flowId: f.id }); const end = await at('done');
    assert.equal(end.steps[1].state, 'done'); assert.equal(b.read('ran.txt'), 'ran\n'); assert.deepEqual(await b.tasks(), []); assert.ok(!fs.existsSync(path.join(rig.dir, 'flows.json')));
  } finally { await b.close(); }
});

test('an online model that did a step needs a new yes; without one the chosen model goes on', posix, async () => {
  const b = await bench();
  try {
    const team = b.rig.core.brains.add({ name: 'Second', kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '5', '--words', '5']), ctx: 32_768 } }).row.id, asked: string[] = [];
    const fake = (rig: Rig, may: boolean) => { const real = rig.core.parts.team; Object.assign(real, { brainFor: (p: string, _w: string, d: string) => (p === 'build' ? team : d), allowed: async (_w: string, x: any) => { asked.push(x.row.name); return may; }, still: () => may, pick: async (_p: string, _w: string, d: string) => d }); };
    fake(b.rig, true);
    const f = (await call(b.rig, '/api/flows', { workspaceId: b.ws, kind: 'build', goal: 'Fix it', brainId: b.brain })).b; if (f.state !== 'running') assert.fail(f.error);
    await until(async () => { const x = (await call(b.rig, '/api/flows')).b.flows[0]; if (x.state === 'waiting') await call(b.rig, `/api/flows/${f.id}/go`, { plan: `Plan then ${slow()} then report` }); return b.rig.core.jobs.runningJobs().some(j => j.brainName === 'Second'); }, 20_000, 'the second model');
    const rig = await b.restart(); fake(rig, false); const [t] = await b.tasks(); assert.equal(t.model, 'Second');
    await call(rig, `/api/tasks/${t.id}/resume`, {}); await until(() => rig.core.jobs.live.get(t.id)?.state === 'running');
    assert.equal(rig.core.jobs.live.get(t.id)!.brainName, 'Coder'); assert.deepEqual(asked, ['Second', 'Second'], 'it was asked again'); await rig.core.jobs.stopJob(t.id);
  } finally { await b.close(); }
});

test('a workspace that is look only, not there or taken out: plain words, and the task is not lost', posix, async () => {
  const b = await bench();
  try {
    const j = b.send(`Go then ${write('a.txt', 'x')} then ${slow()} then report`); await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command');
    const moved = b.dir + '-moved', rig = await b.restart(() => fs.renameSync(b.dir, moved));
    let [t] = await b.tasks(); assert.ok(t.trouble); let r = await call(rig, `/api/tasks/${j.id}/resume`, {}); assert.equal(r.status, 409); assert.equal(r.b.error, t.trouble);
    fs.renameSync(moved, b.dir); rig.core.workspaces.update(b.ws, { write: false }); [t] = await b.tasks(); assert.match(t.trouble!, /look only/);
    assert.equal((await call(rig, `/api/tasks/${j.id}/resume`, {})).status, 409); r = await call(rig, `/api/tasks/${j.id}/restore`, {}); assert.equal(r.status, 403); assert.equal((await b.tasks()).length, 1);
    rig.core.workspaces.remove(b.ws); await until(() => rig.core.jobs.held.size === 0); assert.ok(rig.core.store.all('SELECT what FROM change_log').some((x: any) => /its workspace was removed/.test(x.what)));
  } finally { await b.close(); }
});

test('after a crash the command that was cut off is known, not repeated, and what it left can be taken back by choice', posix, async () => {
  const dir = fs.realpathSync(tmpDir('crash')), data = tmpDir('crash-data'), ask = `Go then ${write('a.txt', 'by Atlas')} then ${slow(3)} then report`;
  fs.writeFileSync(path.join(dir, 'a.txt'), 'first');
  const code = `const { makeRig, textCfg } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'test', 'helpers.ts')).href)});
    const { core } = await makeRig({ dir: ${JSON.stringify(data)}, delay: 5 }), brainId = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '5', '--words', '5']), ctx: 32768 } }).row.id;
    const workspaceId = core.workspaces.add(${JSON.stringify(dir)}, true).id; core.parts.terminal.term.setCareful({ mode: 'off' }); core.parts.terminal.allow(workspaceId); core.tools.setPolicy('write_file', 'allow');
    core.tools.on('ask', id => { setImmediate(() => core.tools.answer(id, true)); });
    core.jobs.submitText({ brainId, messages: [{ role: 'user', content: ${JSON.stringify(ask)} }], tools: true, workspaceId, space: 'workspace' });`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: 'ignore', detached: true });
  const ended = new Promise(r => { child.on('exit', r); });
  await until(() => fs.existsSync(path.join(dir, 'made.txt')), 20_000, 'the command'); await sleep(200); process.kill(-child.pid!, 'SIGKILL'); await ended;       // its pretend model goes with it
  const rig = await makeRig({ dir: data, delay: 5 });
  try {
    await sleep(200); assert.equal(rig.core.jobs.live.size, 0);
    const [t] = (await call(rig, '/api/tasks')).b.tasks as Task[]; assert.equal(t.cut?.tool, 'run_command'); assert.match(t.cut!.what, /made\.txt/);
    const files = (await call(rig, `/api/tasks/${t.id}/preview`)).b.files; assert.equal(files.find((f: any) => f.path === 'a.txt').state, 'ready'); assert.deepEqual(files.filter((f: any) => f.by === 'unsure').map((f: any) => `${f.path} ${f.state}`).sort(), ['made.txt edited', 'ran.txt edited']);
    const asks = yes(rig); assert.equal((await call(rig, `/api/tasks/${t.id}/resume`, {})).status, 200); const done = await finished(rig.core, t.id);
    assert.equal(done.result, 'ok', done.detail); assert.match(said(done)[1], /not known how far it came/); assert.equal(fs.readFileSync(path.join(dir, 'ran.txt'), 'utf8'), 'ran\n'); assert.deepEqual(asks, []);
    const r = await call(rig, `/api/tasks/${t.id}/restore?workspaceId=${t.workspaceId}`, { over: ['made.txt', 'ran.txt'] }); assert.deepEqual(r.b.left, []); assert.deepEqual(fs.readdirSync(dir), ['a.txt']); assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'first');
  } finally { await rig.close(); }
});

test('what the model is told names no private files and stays short', () => {
  const since = [{ path: '.env', now: 'changed' as const, mine: false }, ...Array.from({ length: 40 }, (_, i) => ({ path: `f${i}.js`, now: 'gone' as const, mine: true }))];
  const n = resumeNote({ closedAt: 1, since }); assert.doesNotMatch(n, /\.env|cut off/); assert.match(n, /f0\.js \(not there any more\)/); assert.match(n, /and 10 more/); assert.ok(n.length < 2500);
});
