// Work in a workspace that Atlas was closed in the middle of: it waits, nothing of it is done again by itself, and the person
// resumes it, restores the files or leaves them. Each test closes a real core, or kills it, and starts another on the same data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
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
    send: (content: string, more: object = {}) => now.core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace', ...more }),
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
    j.ran = [{ what: 'tests', command: 'npm test', scope: 'all', state: 'passed', at: 1 }]; j.commandAt = 7;
    let rig = await b.restart(() => { b.put('b.txt', 'mine'); b.put('other.txt', 'mine too'); });
    await sleep(300); assert.equal(rig.core.jobs.live.size, 0, 'nothing goes on by itself');
    rig = await b.restart(); // and it still waits after one more restart
    const [t] = await b.tasks();
    assert.deepEqual([t.id, t.state, t.model, t.trouble], [j.id, 'held', 'Coder', undefined]); assert.match(t.goal, /^Change it all/); assert.match(t.cut!.what, /echo ran/); assert.equal(t.cut!.tool, 'run_command');
    assert.deepEqual(t.since.map(s => `${s.path} ${s.now} ${s.mine}`).sort(), ['b.txt changed true', 'other.txt changed false']);
    assert.ok(t.files.some(f => f.path === 'made.txt' && f.by === 'command'), JSON.stringify(t.files));
    const p = (await call(rig, `/api/tasks/${j.id}/preview`)).b; assert.equal(p.commands, true); assert.equal(p.files.find((f: any) => f.path === 'b.txt').state, 'edited'); assert.equal(p.files.find((f: any) => f.path === 'a.txt').state, 'ready');
    // No yes from before counts: a question comes when a command is asked for again.
    const r = await call(rig, `/api/tasks/${j.id}/resume`, {}); assert.deepEqual([r.status, r.b], [200, { jobId: j.id, model: 'Coder' }]);
    const done = await finished(rig.core, j.id); assert.equal(done.result, 'ok', done.detail);
    assert.equal(b.read('ran.txt'), 'ran\n', 'the command ran once'); assert.equal(b.read('b.txt'), 'mine'); assert.equal(b.read('a.txt'), 'by Atlas');
    const note = done.messages.find((m: any) => m.own && /Atlas was closed while/.test(m.content)).content; assert.match(note, /cut off/); assert.match(note, /- b\.txt \(changed\)/); assert.match(note, /- other\.txt/); assert.doesNotMatch(note, /\.env/);
    assert.equal(done.ran[0].stale, true); assert.ok(done.commandAt >= 7, 'the report still knows that a command ran'); assert.deepEqual(await b.tasks(), []); assert.equal((await call(rig, `/api/tasks/${j.id}/resume`, {})).status, 404);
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
    const r = await call(rig, `/api/tasks/${t.id}/resume`, {}); assert.deepEqual(r.b, { jobId: t.id, flowId: f.id, model: 'Coder' }); const end = await at('done');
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
    fs.renameSync(moved, b.dir); rig.core.workspaces.update(b.ws, { write: false }); [t] = await b.tasks(); assert.match(t.trouble!, /may only read/);
    assert.equal((await call(rig, `/api/tasks/${j.id}/resume`, {})).status, 409); r = await call(rig, `/api/tasks/${j.id}/restore`, {}); assert.equal(r.status, 403); assert.equal((await b.tasks()).length, 1);
    rig.core.workspaces.remove(b.ws); await until(() => rig.core.jobs.held.size === 0); assert.ok(rig.core.store.all('SELECT what FROM change_log').some((x: any) => /its workspace was removed/.test(x.what)));
    await b.close(); const c = await bench();
    try { const s = await steps(c); s.rig.core.workspaces.remove(c.ws); await until(() => s.rig.core.jobs.held.size === 0); await sleep(50); assert.ok(s.rig.core.store.all('SELECT what FROM change_log').some((x: any) => /its workspace was removed/.test(x.what)), 'work in steps too'); } finally { await c.close(); }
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

/** Work in steps, cut off in the middle of its build step, which a second model did. say: answers the question about that model after the restart. */
async function steps(b: Awaited<ReturnType<typeof bench>>, between?: (dir: string) => void) {
  const second = b.rig.core.brains.add({ name: 'Second', kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '5', '--words', '5']), ctx: 32_768 } }).row.id;
  let say = (_may: boolean) => {}, may = true;
  const fake = (rig: Rig, allowed: () => Promise<boolean>) => Object.assign(rig.core.parts.team, { brainFor: (p: string, _w: string, d: string) => (p === 'build' ? second : d), allowed: (_w: string, x: any) => (x.row.id === second ? allowed() : Promise.resolve(true)), still: (_w: string, id: string) => id !== second || may, pick: async (_p: string, _w: string, d: string) => d });
  fake(b.rig, async () => true);
  const f = (await call(b.rig, '/api/flows', { workspaceId: b.ws, kind: 'build', goal: 'A page that counts my steps for each day of the week', brainId: b.brain })).b, state = async () => (await call(b.rig, '/api/flows')).b.flows.find((x: any) => x.id === f.id)?.state;
  await until(async () => await state() === 'waiting', 20_000, 'the plan'); await call(b.rig, `/api/flows/${f.id}/go`, { plan: `Plan then ${slow()} then report` });
  await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command');
  const rig = await b.restart(() => between?.(b.rig.dir)); fake(rig, () => new Promise<boolean>(r => { say = v => { may = v; r(v); }; }));
  return { f, rig, state, second, say: (v: boolean) => say(v) };
}

test('while the question about its online model is open, work in steps is resumed by nobody else, and its job stays its own', posix, async () => {
  const b = await bench();
  try {
    const s = await steps(b), [t] = await b.tasks(); assert.equal(t.flowId, s.f.id);
    const r = await call(s.rig, `/api/tasks/${t.id}/resume`, {}); assert.deepEqual(r.b, { jobId: t.id, flowId: s.f.id, asking: true });
    await sleep(100); assert.deepEqual(await b.tasks(), [], 'it is shown with its steps, not as a plain task');
    for (const what of ['resume', 'restore', 'leave']) assert.equal((await call(s.rig, `/api/tasks/${t.id}/${what}`, {})).status, 409, what);
    assert.equal(s.rig.core.jobs.held.get(t.id)!.state, 'held'); assert.equal(s.rig.core.jobs.live.size, 0);
    s.say(false); await until(async () => await s.state() === 'done', 10_000, 'the end'); assert.equal(s.rig.core.jobs.get(t.id)!.brainName, 'Coder'); assert.equal(b.read('ran.txt'), 'ran\n');
  } finally { await b.close(); }
});

test('the record of work in steps is lost: its step still waits, and its online model needs a yes', posix, async () => {
  const b = await bench();
  try {
    const s = await steps(b, dir => fs.writeFileSync(path.join(dir, 'flows.json'), '{not')); let [t] = await b.tasks(); assert.deepEqual([t.flowId, t.model, t.trouble], [undefined, 'Second', undefined]);
    assert.deepEqual((await call(s.rig, `/api/tasks/${t.id}/resume`, {})).b, { jobId: t.id, asking: true }); [t] = await b.tasks(); assert.equal(t.resuming, true);
    assert.equal((await call(s.rig, `/api/tasks/${t.id}/resume`, {})).status, 409); assert.equal(s.rig.core.jobs.live.size, 0);
    s.say(false); await until(async () => !(await b.tasks())[0].resuming); [t] = await b.tasks(); assert.match(t.note!, /"Second" was not allowed/); assert.equal(t.choose, true); assert.equal(s.rig.core.jobs.live.size, 0);
    assert.equal((await call(s.rig, `/api/tasks/${t.id}/resume`, {})).b.asking, true); s.say(true); const end = await finished(s.rig.core, t.id); assert.equal(end.result, 'ok', end.detail); assert.equal(end.brainName, 'Second');
  } finally { await b.close(); }
});

test('helpers that could run commands are not started again, and the answer hears what one was doing', posix, async () => {
  const b = await bench(), help = (role: string, s: string) => use('use_helpers', { helpers: [{ role, task: s }] });
  // The stand-in model never lets a checker run anything, so for that one another answers.
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c; if (req.url !== '/api/chat') { res.end('{}'); return; }
    const m = JSON.parse(body).messages, helper = /You are a helper of Atlas/.test(m[0]?.content), did = m.some((x: any) => x.role === 'tool');
    const ask = helper ? { name: 'run_command', arguments: { command: 'echo ran >> ran.txt; echo made > made.txt; sleep 4' } } : { name: 'use_helpers', arguments: { helpers: [{ role: 'checker', task: 'Run the tests of this project.' }] } };
    res.end(JSON.stringify({ message: { content: did ? 'Looked.\nRESULT: GOOD' : '', ...(did ? {} : { tool_calls: [{ function: ask }] }) }, done: true, done_reason: 'stop' }) + '\n');
  });
  await new Promise<void>(r => { srv.listen(0, '127.0.0.1', () => r()); });
  try {
    const local = b.rig.core.brains.add({ name: 'Local', kind: 'ollama', config: { url: `http://127.0.0.1:${(srv.address() as any).port}`, model: 'small', ctx: 32_768 } }).row.id;
    for (const [role, space, same] of [['checker', 'phone', false], ['builder', 'workspace', true], ['builder', 'workspace', false]] as const) {
      for (const f of ['ran.txt', 'made.txt']) fs.rmSync(b.file(f), { force: true });
      yes(b.rig); const j = b.rig.core.jobs.submitText({ brainId: role === 'checker' ? local : b.brain, messages: [{ role: 'user', content: `Go then ${help(role, slow(4))} then report` }], tools: true, workspaceId: b.ws, space });
      await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command');
      // The stand-in model counts its uses of tools anew in each job, so a helper's may have the number of the answer's own. Real ones are all different.
      for (const u of j.under!) if (same) u.id = j.messages!.findLast(m => m.toolCalls)!.toolCalls![0].id; else if (u.by) u.id = 'one-of-its-own';
      assert.equal(j.under!.filter(u => u.by).length, 1); if (space === 'workspace') assert.equal(j.under!.length, 2);
      const rig = await b.restart(); if (space === 'workspace') { assert.equal((await b.tasks())[0].cut!.tool, 'run_command'); await call(rig, `/api/tasks/${j.id}/resume`, {}); }
      const end = await finished(rig.core, j.id); assert.equal(end.result, 'ok', end.detail); assert.equal(b.read('ran.txt'), 'ran\n', role); assert.match(said(end)[0], /echo ran >> ran\.txt.*not known how far it came/); assert.doesNotMatch(said(end)[0], /It was not done/);
    }
  } finally { await b.close(); srv.closeAllConnections(); srv.close(); }
});

test('ending held work needs the PIN, and stopping live work does not', posix, async () => {
  const b = await bench();
  try {
    const j = b.send(`Go then ${slow()} then report`); await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command'); let rig = await b.restart();
    rig.core.safety.setPin('4826'); rig.core.safety.lock();
    assert.deepEqual((await call(rig, `/api/jobs/${j.id}/stop`, {})).b, { stopped: false }); assert.equal((await b.tasks()).length, 1); assert.equal((await call(rig, `/api/tasks/${j.id}/leave`, {})).status, 423);
    rig.core.safety.removePin('4826'); await call(rig, `/api/tasks/${j.id}/leave`, {}); fs.rmSync(b.file('made.txt')); yes(rig);
    const s = await steps(b); rig = s.rig; rig.core.safety.setPin('4826'); rig.core.safety.lock();
    assert.equal((await call(rig, `/api/flows/${s.f.id}/stop`, {})).status, 423); assert.equal(await s.state(), 'held'); assert.equal(rig.core.jobs.held.size, 1);
    // Work that is at it now is stopped by anybody who sees that it goes wrong.
    const live = b.send('Go then report'); assert.deepEqual((await call(rig, `/api/jobs/${live.id}/stop`, {})).b, { stopped: true });
  } finally { await b.close(); }
});

test('words and work of a model on another PC are carried over with the stricter rules', posix, async () => {
  const b = await bench();
  try {
    const j = b.send(`Go then ${slow()} then report`); await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command');
    let rig = await b.restart();
    // As the checkpoint of an answer that was being written there.
    const cp = JSON.parse(rig.core.store.all<any>('SELECT checkpoint FROM jobs')[0].checkpoint); rig.core.store.run('UPDATE jobs SET checkpoint = ? WHERE id = ?', JSON.stringify({ ...cp, partial: 'words from there', ranOn: 'Other PC' }), j.id);
    rig = await b.restart(); await call(rig, `/api/tasks/${j.id}/resume`, {}); assert.equal(rig.core.jobs.get(j.id)!.touchedBy, 'Other PC'); await finished(rig.core, j.id);
    // A helper there was cut off in the middle of a command.
    fs.rmSync(b.file('made.txt')); yes(rig); rig.core.jobs.on('job', (x: any) => { if (x.helperOf) x.ranOn = 'Other PC'; });
    const k = rig.core.jobs.submitText({ brainId: b.brain, messages: [{ role: 'user', content: `Go then ${use('use_helpers', { helpers: [{ role: 'builder', task: slow() }] })} then report` }], tools: true, workspaceId: b.ws, space: 'workspace' });
    await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command'); rig = await b.restart(); assert.equal(rig.core.jobs.held.get(k.id)!.touchedBy, 'Other PC');
  } finally { await b.close(); }
});

test('the drive was away when Atlas started: nothing is decided without it, and what the command did is found when it is back', posix, async () => {
  const b = await bench(), away = b.dir + '-away';
  try {
    fs.writeFileSync(b.file('a.txt'), 'precious'); b.rig.core.parts.beforeCommand.after = async () => {}; // as after a sudden end: nothing is compared
    const j = b.send(`Go then ${use('run_command', { command: 'echo cmd > a.txt; echo made > made.txt; sleep 30' })} then report`); await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command');
    const rig = await b.restart(() => fs.renameSync(b.dir, away));
    for (const what of ['resume', 'restore', 'leave']) { const r = await call(rig, `/api/tasks/${j.id}/${what}`, {}); assert.equal(r.status, 409, what); assert.match(r.b.error, /Connect the drive/); }
    assert.equal((await call(rig, `/api/tasks/${j.id}/preview`)).status, 409); assert.equal((await b.tasks()).length, 1);
    fs.renameSync(away, b.dir); const p = (await call(rig, `/api/tasks/${j.id}/preview`)).b; assert.deepEqual(p.files.map((f: any) => `${f.path} ${f.by}`).sort(), ['a.txt unsure', 'made.txt unsure']);
    await call(rig, `/api/tasks/${j.id}/restore`, { over: ['a.txt', 'made.txt'] }); assert.equal(b.read('a.txt'), 'precious'); assert.ok(!fs.existsSync(b.file('made.txt')));
  } finally { await b.close(); }
});

test('what Atlas put back is nobody\'s change, and a list that is not whole says so', posix, async () => {
  const b = await bench();
  try {
    fs.writeFileSync(b.file('a.txt'), 'a'); fs.writeFileSync(b.file('b.txt'), 'b'); fs.writeFileSync(b.file('c.txt'), 'c');
    const j = b.send(`Go then ${write('a.txt', 'by Atlas')} then ${write('b.txt', 'by Atlas')} then ${slow()} then report`); await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command');
    let rig = await b.restart(() => b.put('b.txt', 'mine')); const at = (await b.tasks())[0].closedAt; await sleep(20);
    const r = await call(rig, `/api/tasks/${j.id}/restore`, {}); assert.equal(r.b.again, true); const now = Date.now() / 1000; fs.utimesSync(b.file('c.txt'), now, now); rig = await b.restart();
    const [t] = await b.tasks(); assert.equal(b.read('a.txt'), 'a'); assert.equal(t.closedAt, at, 'restoring does not change when it was closed'); assert.deepEqual(t.since.map(s => s.path).sort(), ['b.txt', 'c.txt']); assert.equal(t.sinceMore, undefined);
    b.put('a.txt', 'touched after that'); const real = rig.core.workspaces.findFiles.bind(rig.core.workspaces); rig.core.workspaces.findFiles = (id: string, f: string) => ({ ...real(id, f), complete: false });
    await sleep(3100); const [u] = await b.tasks(); assert.ok(u.since.some(s => s.path === 'a.txt' && !s.mine)); assert.equal(u.sinceMore, true);
    await call(rig, `/api/tasks/${j.id}/resume`, {}); const end = await finished(rig.core, j.id); assert.match(end.messages.find((m: any) => m.own && /Atlas was closed while/.test(m.content)).content, /could not look at everything/);
  } finally { await b.close(); }
});

test('a file tool that was cut off: restoring does not say that everything is as it was', posix, async () => {
  const b = await bench();
  try {
    const s = await steps(b), [t] = await b.tasks(); s.rig.core.jobs.held.get(t.id)!.under = [{ id: 'x', tool: 'write_file', title: 'Write a file', what: 'half.txt' }];
    const r = await call(s.rig, `/api/tasks/${t.id}/restore`, {}); assert.equal(r.b.again, false, JSON.stringify(r.b)); assert.match(r.b.note, /half\.txt/);
    const note = (await call(s.rig, '/api/flows')).b.flows[0].steps[1].note; assert.match(note, /in the middle of "Write a file" \(half\.txt\)/); assert.doesNotMatch(note, /Everything is as it was/);
  } finally { await b.close(); }
});

test('the model that was taken out keeps its name, the answer names the one that goes on, and the card hears of every change it rests on', posix, async () => {
  const b = await bench();
  try {
    const j = b.send(`Go then ${slow()} then report`); await until(() => fs.existsSync(b.file('made.txt')), 10_000, 'the command'); let rig = await b.restart();
    const ac = new AbortController(), res = await fetch(rig.core.url + '/api/events', { headers: { Authorization: 'Bearer ' + rig.core.token }, signal: ac.signal }); let heard = '';
    void (async () => { for await (const c of res.body!) heard += Buffer.from(c).toString(); })().catch(() => {}); await sleep(100);
    const news = async (what: string, run: () => unknown) => { heard = ''; run(); await until(() => /event: tasks\n/.test(heard) && heard.includes(b.ws), 3000, what); };
    await news('look only', () => rig.core.workspaces.update(b.ws, { write: false })); await news('changes again', () => rig.core.workspaces.update(b.ws, { write: true }));
    await news('tools off', () => rig.core.tools.setEnabled(false)); await news('tools on', () => rig.core.tools.setEnabled(true));
    let other = ''; await news('a new model', () => { other = rig.core.brains.add({ name: 'Second', kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '5', '--words', '5']), ctx: 32_768 } }).row.id; }); await news('a model taken out', () => rig.core.brains.remove(b.brain)); ac.abort();
    rig = await b.restart(); const [t] = await b.tasks(); assert.deepEqual([t.model, t.choose], ['Coder', true]); assert.match(t.trouble!, /Choose another one/);
    rig.core.workspaces.update(b.ws, { write: false }); rig.core.jobs.held.get(j.id)!.touchedAny = ['a.txt']; assert.equal((await call(rig, `/api/tasks/${j.id}/resume`, { brainId: other })).status, 409, 'another model does not help a workspace that is look only'); rig.core.workspaces.update(b.ws, { write: true });
    assert.deepEqual((await call(rig, `/api/tasks/${j.id}/resume`, { brainId: other })).b, { jobId: j.id, model: 'Second' }); assert.equal((await finished(rig.core, j.id)).brainName, 'Second');
  } finally { await b.close(); }
});

test('what the model is told names no private files and stays short', () => {
  const since = [{ path: '.env', now: 'changed' as const, mine: false }, ...Array.from({ length: 40 }, (_, i) => ({ path: `f${i}.js`, now: 'gone' as const, mine: true }))];
  const n = resumeNote({ closedAt: 1, since }); assert.doesNotMatch(n, /\.env|cut off/); assert.match(n, /f0\.js \(not there any more\)/); assert.match(n, /and 10 more/); assert.ok(n.length < 2500);
});
