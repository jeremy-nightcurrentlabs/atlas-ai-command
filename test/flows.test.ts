// Ways of working: a plan the person reads and agrees to, then the work, then how the check of it stands; and two that only look.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, until, sleep, textCfg, type Rig } from './helpers.ts';
import { MOST_PLAN, checkAtEnd, checkNow, lookOrder, lookTools, planAsk, planFrom, planOrder, workAsk, type FlowView } from '../src/core/flows.ts';
import { levelOf } from '../src/core/effort.ts';

// The stand-in model does what is asked between the words " then ", so a plan can tell it which tools to use.
const write = (p: string, content = 'x') => `then use write_file ${JSON.stringify({ path: p, content })}`;

async function call(rig: Rig, p: string, body?: unknown): Promise<{ status: number; b: any }> {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, b: await r.json() };
}
async function bench(extra: string[] = [], o: Parameters<typeof makeRig>[0] = {}) {
  const rig = await makeRig({ delay: 5, ...o }), { core } = rig;
  const add = (name: string, more: object = {}) => core.brains.add({ name, kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '10', '--words', '20', ...extra]), ctx: 32_768, ...more } }).row.id;
  const brain = add('Coder'), dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flows-')));
  const ws = core.workspaces.add(dir, true).id;
  core.tools.unregister('try_page');      // on a PC with a window it would really open pages
  core.tools.on('ask', (id: string) => { setImmediate(() => core.tools.answer(id, true, false, false, true)); });
  const start = async (kind: string, goal: string, more: object = {}) => call(rig, '/api/flows', { workspaceId: ws, kind, goal, brainId: brain, ...more });
  const get = async (id: string): Promise<FlowView> => (await call(rig, `/api/flows?workspaceId=${ws}`)).b.flows.find((f: FlowView) => f.id === id);
  const at = async (id: string, state: string): Promise<FlowView> => { await until(async () => (await get(id)).state === state, 15_000, `${state}, and not ${JSON.stringify(await get(id))}`); return get(id); };
  /** A flow whose plan is waiting. */
  const planned = async (kind = 'build', goal = 'A page that counts my steps for each day of the week') => { const r = await start(kind, goal); assert.equal(r.status, 200, r.b.error); return at(r.b.id, 'waiting'); };
  return { rig, core, add, brain, dir, ws, start, get, at, planned, go: (id: string, body: object = {}) => call(rig, `/api/flows/${id}/go`, body), again: (id: string, body: object) => call(rig, `/api/flows/${id}/again`, body), stop: (id: string) => call(rig, `/api/flows/${id}/stop`, {}),
    has: (f: string) => fs.existsSync(path.join(dir, f)), close: async () => { await rig.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const states = (f: FlowView) => f.steps.map(s => `${s.id} ${s.state}`).join(', ');

test('a plan, a yes, the work and its check: the work is the request the Workspace always sends, with the plan in the person\'s words', async () => {
  const b = await bench();
  try {
    const sent: any[] = [], real = b.core.jobs.submitText.bind(b.core.jobs); b.core.jobs.submitText = a => { sent.push({ ...a, messages: [...a.messages] }); return real(a); };
    const first = await b.start('build', 'A page that counts my steps for each day of the week', { context: 'This is the file old.js:\n\n```\nlet a;\n```' });
    assert.equal(first.status, 200, first.b.error);
    assert.equal(states(first.b), 'plan running, build todo, check todo'); assert.ok(first.b.steps[0].jobId, 'the screen can follow the job at once');
    const f = await b.at(first.b.id, 'waiting');
    assert.match(f.plan!, /^w1 w2/); assert.equal(states(f), 'plan waiting, build todo, check todo'); assert.equal(f.steps[0].model, 'Coder'); assert.equal(f.steps[0].online, false);
    // Only tools that look, and no list or checker of its own.
    const plan = sent[0]; assert.deepEqual(plan.tools.filter((n: string) => b.core.tools.get(n)!.risk !== 'look'), []); assert.ok(plan.tools.includes('read_file')); assert.equal(plan.check, undefined);
    assert.match(plan.messages[0].content, /you only make a plan/); assert.match(plan.messages[1].content, /^A page that counts[\s\S]*\n\nThis is the file old\.js:/);

    const r = await b.go(f.id, { plan: `My own plan ${write('steps.js', 'let n = 1;')} then say so` });
    assert.equal(r.status, 200, r.b.error); assert.equal(r.b.steps[0].state, 'done');
    const done = await b.at(f.id, 'done');
    assert.equal(states(done), 'plan done, build done, check done'); assert.equal(done.steps[2].note, 'A helper read the work and found nothing wrong, but did not try it.'); assert.equal(done.steps[2].model, 'Coder');
    assert.match(done.answer!, /^done: /); assert.ok(b.has('steps.js')); assert.match(done.plan!, /^My own plan/);
    const work = sent[1];
    assert.deepEqual([work.tools, work.check, work.space, work.workspaceId], [true, true, 'workspace', b.ws]);
    assert.match(work.messages[0].content, /You are working in the workspace[\s\S]*agreed to it/); assert.equal(work.messages[0].own, true);
    assert.equal(work.messages.length, 2); assert.ok(!work.messages[1].own); assert.match(work.messages[1].content, /^A page that counts[\s\S]*We agreed on this plan:\nMy own plan[\s\S]*\n\nThis is the file old\.js:/);
    // Undoing the whole answer works as for any other.
    assert.deepEqual(b.core.answers.changes(done.steps[1].jobId!, b.ws), [{ path: 'steps.js', change: 'made' }]);
    // Finished: nothing of it is on disk any more, and it can still be read.
    assert.ok(!fs.existsSync(path.join(b.rig.dir, 'flows.json')));
    for (const p of ['go', 'again']) assert.equal((await call(b.rig, `/api/flows/${f.id}/${p}`, { say: 'more' })).status, 409);
    assert.equal((await b.stop(f.id)).b.state, 'done', 'stopping what has ended changes nothing');
  } finally { await b.close(); }
});

test('a step that makes a plan cannot change files, whatever the model tries', async () => {
  const b = await bench();
  try {
    const r = await b.start('build', `Make a page with a counter for every day of the week. Each counter begins at zero. A button resets them all ${write('early.txt')} then use run_command {"command":"echo hi"}`);
    const f = await b.at(r.b.id, 'waiting');
    assert.ok(!b.has('early.txt')); assert.match(f.plan!, /no tool called "run_command"/);
    const job = b.core.jobs.get(f.steps[0].jobId!)!; assert.match(job.messages!.find(m => m.role === 'tool')!.content, /no tool called "write_file"/);
    // Nor is it given a list it has no tool for. The work itself is given the one Atlas makes from the request.
    let told = 0; const begin = b.core.parts.plan.begin; b.core.parts.plan.begin = (...x: any[]) => { const say = begin(...x); if (say) told++; return say; };
    await b.again(f.id, { say: 'It should count the steps of a week. '.repeat(10) }); await b.at(f.id, 'waiting'); assert.equal(told, 0);
    await b.go(f.id, { plan: 'It counts the steps of a week. '.repeat(10) }); await b.at(f.id, 'done'); assert.equal(told, 1);
  } finally { await b.close(); }
});

test('the plan is made anew with what the person says, and an empty or very long plan is dealt with in plain words', async () => {
  const b = await bench();
  try {
    const sent: any[] = [], real = b.core.jobs.submitText.bind(b.core.jobs); b.core.jobs.submitText = a => { sent.push({ ...a, messages: [...a.messages] }); return real(a); };
    const f = await b.planned();
    assert.equal((await b.again(f.id, {})).status, 400); assert.equal((await b.go(f.id, { plan: '   ' })).status, 400); assert.equal((await b.go(f.id, { plan: 5 })).status, 400);
    assert.equal((await b.go(f.id, { plan: 'x'.repeat(20_001) })).status, 413); assert.equal((await b.get(f.id)).state, 'waiting', 'a no leaves the plan where it was');
    const r = await b.again(f.id, { say: 'Make it blue', plan: 'My changed plan' }); assert.equal(r.status, 200, r.b.error); assert.equal(r.b.steps[0].state, 'running'); assert.notEqual(r.b.steps[0].jobId, f.steps[0].jobId);
    await b.at(f.id, 'waiting');
    assert.match(sent[1].messages[1].content, /^A page that counts[\s\S]*plan so far:\nMy changed plan[\s\S]*Make it blue/);

    // What the model wrote is swapped just before it is read.
    const says = async (t: string) => { b.core.jobs.prependOnceListener('finished', (j: any) => { j.partial = t; }); await b.again(f.id, { say: 'once more' }); return b.at(f.id, 'waiting'); };
    const none = await says('  '); assert.equal(none.plan, ''); assert.match(none.steps[0].note!, /wrote no plan/); assert.equal((await b.go(f.id)).status, 400);
    const long = await says('1. A step of it.\n'.repeat(2000)); assert.ok(long.plan!.length <= MOST_PLAN); assert.match(long.steps[0].note!, /very long/); assert.match(long.plan!, /A step of it\.$/);
    assert.equal((await b.go(f.id)).status, 200); assert.equal((await b.at(f.id, 'done')).steps[0].note, undefined);
  } finally { await b.close(); }
});

test('a small wish is done at once, without a plan', async () => {
  const b = await bench();
  try {
    const r = await b.start('build', `Change the title ${write('title.txt')}`);
    assert.equal(r.status, 200, r.b.error); assert.equal(r.b.steps[0].state, 'skipped'); assert.equal(r.b.steps[1].state, 'running');
    const f = await b.at(r.b.id, 'done'); assert.ok(b.has('title.txt')); assert.equal(f.plan, undefined); assert.equal(f.steps[2].state, 'skipped'); assert.match(f.steps[2].note!, /No code changed, so there was nothing to check/);
  } finally { await b.close(); }
});

test('stopping works at every moment, and what comes late changes nothing', async () => {
  const b = await bench(['--words', '300']);
  try {
    // While the plan is written.
    const one = (await b.start('build', 'A page that counts my steps for each day of the week')).b;
    const job = b.core.jobs.live.get(one.steps[0].jobId)!;
    await until(() => job.state === 'running');
    const off = await b.stop(one.id); assert.equal(off.b.state, 'stopped'); assert.equal(states(off.b), 'plan skipped, build skipped, check skipped'); assert.equal(job.result, 'stopped'); assert.equal(b.core.jobs.live.size, 0);
    b.core.jobs.emit('job', { ...job, state: 'running', result: undefined }); b.core.jobs.emit('finished', { ...job, result: 'ok', partial: 'too late' });
    const same = await b.get(one.id); assert.equal(same.state, 'stopped'); assert.equal(same.plan, undefined);

    // While the plan waits: it stays readable, and a new one may begin.
    const two = (await b.start('build', 'A page that counts my steps for each day of the week')).b; await b.at(two.id, 'waiting');
    const s = (await b.stop(two.id)).b; assert.equal(s.state, 'stopped'); assert.match(s.plan, /^w1/);

    // While the work is done, after a file was changed.
    const three = await b.planned(); await b.go(three.id, { plan: `it ${write('half.txt')} then use list_files {} then use list_files {}` });
    await until(() => b.has('half.txt')); await b.stop(three.id); const h = await b.get(three.id);
    assert.equal(h.state, 'stopped'); assert.match(h.steps[1].note!, /^Stopped/); assert.equal(h.steps[2].state, 'skipped');

    // Stopped from elsewhere: the button under the answer, or the owner's switch.
    const four = (await b.start('review', '')).b; await b.core.jobs.stopJob(four.steps[0].jobId); assert.equal((await b.get(four.id)).state, 'stopped');
    const five = (await b.start('explain', '')).b; await until(() => b.core.jobs.live.get(five.steps[0].jobId)?.state === 'running'); await b.core.ownerSwitch.stop(); assert.equal((await b.get(five.id)).state, 'stopped');
  } finally { await b.close(); }
});

test('while Atlas is paused a step waits and says so, and goes on afterwards', async () => {
  const b = await bench();
  try {
    await b.core.ownerSwitch.pause();
    const r = await b.start('build', 'A page that counts my steps for each day of the week');
    assert.equal(r.b.state, 'running'); assert.match(r.b.steps[0].note, /Atlas is paused/);
    await b.core.ownerSwitch.resume(); const f = await b.at(r.b.id, 'waiting'); assert.equal(f.steps[0].note, undefined);
    // Paused while the plan is read: the yes is taken, and the work waits its turn.
    await b.core.ownerSwitch.pause(); const g = await b.go(f.id); assert.equal(g.status, 200); assert.match(g.b.steps[1].note, /Atlas is paused/);
    assert.equal((await b.stop(f.id)).b.state, 'stopped'); assert.equal(b.core.jobs.live.size, 0);
  } finally { await b.close(); }
});

test('a job that fails says why, and the steps after it never begin', async () => {
  const b = await bench();
  try {
    const bad = b.add('Broken', textCfg(1000, ['--fail-load', '1']));
    const r = await b.start('build', 'A page that counts my steps for each day of the week', { brainId: bad }), f = await b.at(r.b.id, 'failed');
    assert.equal(states(f), 'plan failed, build skipped, check skipped'); assert.ok(f.steps[0].note);
    // Turned away before it began: the same, and the words say why.
    const real = b.core.jobs.submitText; b.core.jobs.submitText = () => { throw new Error('This was not permitted here'); };
    const no = await b.start('explain', ''); b.core.jobs.submitText = real; assert.equal(no.b.state, 'failed'); assert.equal(no.b.steps[0].note, 'This was not permitted here');
  } finally { await b.close(); }
});

test('one at a time in a workspace, and only what can really be done there', async () => {
  const b = await bench();
  try {
    const goal = 'A page that counts my steps for each day of the week';
    assert.equal((await b.start('dance', goal)).status, 400); assert.equal((await b.start('build', ' ')).status, 400); assert.match((await b.start('fix', '')).b.error, /what goes wrong/);
    assert.equal((await b.start('build', goal, { workspaceId: '0123456789ab' })).status, 404); assert.equal((await b.start('build', goal, { brainId: 'nobody' })).status, 400); assert.match((await b.start('build', goal, { brainId: b.rig.pic })).b.error, /text model/);
    assert.match((await b.start('build', goal, { brainId: b.add('Plain', { tools: false }) })).b.error, /without tools/); assert.equal((await b.start('build', 'x'.repeat(20_001))).status, 413);
    b.core.tools.setEnabled(false); assert.match((await b.start('build', goal)).b.error, /Tools are switched off/); b.core.tools.setEnabled(true);
    // Two that are asked for at the very same moment: one is taken.
    const two = await Promise.all([b.start('build', goal), b.start('review', '')]); assert.deepEqual(two.map(r => r.status).sort(), [200, 409]);
    await b.stop(two.find(r => r.status === 200)!.b.id);
    const f = await b.planned(); const no = await b.start('explain', ''); assert.equal(no.status, 409); assert.match(no.b.error, /plan is waiting for you/);
    assert.match((await call(b.rig, `/api/flows/${f.id}/go`, {})).b.state, /running/); assert.equal((await b.go(f.id)).status, 409, 'a second yes is not a second job');
    assert.equal((await call(b.rig, '/api/flows/0123456789ab/go', {})).status, 404); await b.at(f.id, 'done');
  } finally { await b.close(); }
});

test('a workspace that is look only, becomes look only, or is removed', async () => {
  const b = await bench();
  try {
    const f = await b.planned(); b.core.workspaces.update(b.ws, { write: false });
    const no = await b.go(f.id, { plan: 'My plan' }); assert.equal(no.status, 403); assert.match(no.b.error, /look only/); assert.equal((await b.get(f.id)).state, 'waiting', 'the plan is not lost');
    await b.stop(f.id); assert.equal((await b.start('tests', '')).status, 403);
    const look = await b.start('explain', ''); assert.equal(look.status, 200, look.b.error); const done = await b.at(look.b.id, 'done'); assert.equal(states(done), 'look done'); assert.match(done.answer!, /^w1/);
    b.core.workspaces.update(b.ws, { write: true });
    const g = await b.planned(); await b.go(g.id); assert.equal(b.core.jobs.live.size, 1);
    b.core.workspaces.remove(b.ws); await until(() => b.core.jobs.live.size === 0, 5000, 'the work to be stopped');
    assert.deepEqual((await call(b.rig, '/api/flows')).b.flows, []); assert.equal((await b.go(g.id)).status, 404); assert.ok(!fs.existsSync(path.join(b.rig.dir, 'flows.json')));
  } finally { await b.close(); }
});

test('after a restart a plan still waits for a go, work that was cut off is held and does not run, and nothing stays on disk once both have ended', async () => {
  const b = await bench(['--words', '300']), file = path.join(b.rig.dir, 'flows.json'); let again: Rig | undefined;
  try {
    const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flows-'))), ws2 = b.core.workspaces.add(other, true).id;
    const f = await b.planned(), g = (await b.start('fix', 'The total is wrong when I add a tax to it', { workspaceId: ws2 })).b;
    await until(() => b.core.jobs.live.get(g.steps[0].jobId)?.state === 'running');
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o77, 0, 'for the owner\'s account alone');
    await b.core.stop(); assert.ok(fs.existsSync(file));
    again = await makeRig({ dir: b.rig.dir });
    const { flows } = (await call(again, '/api/flows')).b, one = flows.find((x: FlowView) => x.id === f.id), two = flows.find((x: FlowView) => x.id === g.id);
    assert.equal(one.state, 'waiting'); assert.match(one.plan, /^w1/); assert.match(one.steps[0].note, /Atlas was closed/); assert.equal(two.state, 'held'); assert.equal(two.steps[0].state, 'held'); assert.equal(two.goal, 'The total is wrong when I add a tax to it');
    assert.equal(again.core.jobs.live.size, 0, 'nothing goes on by itself'); assert.ok(again.core.jobs.held.has(g.steps[0].jobId)); assert.equal((await call(again, `/api/flows/${g.id}/go`, {})).status, 409);
    assert.equal((await call(again, '/api/flows', { workspaceId: ws2, kind: 'build', goal: 'Something else that is new here', brainId: b.brain })).status, 409, 'held work comes first');
    assert.equal((await call(again, `/api/flows/${f.id}/go`, { plan: 'say so' })).status, 200, 'a new go counts');
    assert.equal((await call(again, `/api/flows/${g.id}/stop`, {})).b.state, 'stopped'); assert.equal(again.core.jobs.get(g.steps[0].jobId)!.result, 'stopped');
    await until(() => again!.core.jobs.live.size === 0, 15_000, 'the work to end'); assert.ok(!fs.existsSync(file)); fs.rmSync(other, { recursive: true, force: true });
  } finally { await again?.close(); await b.close(); }
});

test('a file that cannot be read keeps nothing from starting', async () => {
  const b = await bench(); await b.core.stop(); fs.writeFileSync(path.join(b.rig.dir, 'flows.json'), '{oops');
  const again = await makeRig({ dir: b.rig.dir });
  try { assert.deepEqual((await call(again, '/api/flows')).b.flows, []); } finally { await again.close(); await b.close(); }
});

test('with a team each part has its own model; an online one only after a yes, and without one the chosen model does it', async () => {
  const b = await bench();
  try {
    const planner = b.add('Planner'), say = { may: true }, asked: any[] = []; let gate: Promise<void> | null = null;
    b.core.parts.team = { get: () => ({}), joins() {}, again() {}, still: () => true, brainFor: (part: string, _ws: string, fallback: string) => (part === 'plan' ? planner : part === 'check' ? 'gone' : fallback),
      allowed: async (ws: string, brain: any, ctx: any) => { asked.push([ws, brain.row.id, ctx.jobId]); await gate; return say.may; } };
    const f = await b.planned(); assert.equal(f.steps[0].model, 'Planner'); assert.deepEqual(asked, [[b.ws, planner, f.id]]);
    await b.go(f.id); assert.equal((await b.at(f.id, 'done')).steps[1].model, 'Coder');
    say.may = false; const g = await b.planned(); assert.equal(g.steps[0].model, 'Coder'); assert.match(g.steps[0].note!, /"Planner" was not used, so "Coder" does this part/); await b.stop(g.id);
    // A model that is gone, and a team that breaks: never a reason to fail.
    const r = await b.start('review', ''); assert.match(r.b.steps[0].note, /not there any more/); await b.at(r.b.id, 'done');
    // While the question waits the screen has its answer already and says what is going on; a stop then starts nothing.
    let let_go!: () => void; gate = new Promise(res => { let_go = res; }); say.may = true;
    const h = (await b.start('build', 'A page that counts my steps for each day of the week')).b; assert.equal(h.steps[0].jobId, undefined);
    await until(async () => /asks you first whether "Planner"/.test((await b.get(h.id)).steps[0].note ?? '')); assert.equal((await b.stop(h.id)).b.state, 'stopped');
    let_go(); await sleep(50); assert.equal(b.core.jobs.live.size, 0); assert.equal((await b.get(h.id)).state, 'stopped');
    // Look only while the question waited.
    gate = new Promise(res => { let_go = res; }); const i = (await b.start('build', 'A page that counts my steps for each day of the week')).b; b.core.workspaces.update(b.ws, { write: false }); let_go();
    assert.match((await b.at(i.id, 'failed')).steps[0].note!, /look only/); b.core.workspaces.update(b.ws, { write: true });
    b.core.parts.team.brainFor = () => { throw new Error('broken'); }; gate = null; const k = await b.planned(); assert.equal(k.steps[0].model, 'Coder');
  } finally { await b.close(); }
});

test('a plan a model on another PC wrote: the stricter rules hold for the work', async () => {
  const b = await bench();
  try {
    b.core.jobs.prependOnceListener('finished', (j: any) => { j.ranOn = 'Sam'; });
    const f = await b.planned(), r = await b.go(f.id); assert.equal(b.core.jobs.get(r.b.steps[1].jobId)!.touchedBy, 'Sam'); await b.stop(f.id);
  } finally { await b.close(); }
});

test('a review is told which files changed, from the version history or from the last answers', async () => {
  const b = await bench();
  try {
    const sent: any[] = [], real = b.core.jobs.submitText.bind(b.core.jobs); b.core.jobs.submitText = a => { sent.push({ ...a, messages: [...a.messages] }); return real(a); };
    const r = await b.start('build', `Change the title ${write('title.js')}`), did = await b.at(r.b.id, 'done');
    await b.at((await b.start('review', '', { after: [did.steps[1].jobId] })).b.id, 'done'); assert.match(sent.at(-1).messages[0].content, /These files changed:\n- title\.js/); assert.equal(sent.at(-1).messages[1].content, 'Review my changes.'); assert.ok(!sent.at(-1).check);
    await b.at((await b.start('review', '')).b.id, 'done'); assert.match(sent.at(-1).messages[0].content, /no record of what was changed/);
    execFileSync('git', ['init', '-q'], { cwd: b.dir }); fs.writeFileSync(path.join(b.dir, 'new.js'), '1');
    await b.at((await b.start('review', 'Look at new.js most')).b.id, 'done'); assert.match(sent.at(-1).messages[0].content, /- new\.js/);
  } finally { await b.close(); }
});

test('the screens hear of each change once, and never of what was sent along', async () => {
  const b = await bench();
  try {
    const heard: FlowView[] = [], ac = new AbortController();
    const res = await fetch(b.core.url + '/api/events', { headers: { Authorization: 'Bearer ' + b.core.token }, signal: ac.signal });
    void (async () => { let t = ''; try { for await (const c of res.body as any) { t += Buffer.from(c).toString(); let at; while ((at = t.indexOf('\n\n')) >= 0) { const m = /^event: flow\ndata: (.*)$/s.exec(t.slice(0, at)); t = t.slice(at + 2); if (m) heard.push(JSON.parse(m[1])); } } } catch { /* closed */ } })();
    const r = await b.start('build', 'A page that counts my steps for each day of the week', { context: 'SECRETCONTEXT' }); await b.at(r.b.id, 'waiting'); await b.go(r.b.id); await b.at(r.b.id, 'done'); await until(() => heard.at(-1)?.state === 'done'); ac.abort();
    assert.deepEqual([...new Set(heard.map(f => f.state))], ['running', 'waiting', 'done']); assert.ok(heard.every((f, i) => !i || JSON.stringify(f) !== JSON.stringify(heard[i - 1]))); assert.ok(!JSON.stringify(heard).includes('SECRETCONTEXT')); assert.ok(heard.length < 15, String(heard.length));
  } finally { await b.close(); }
});

test('the words: short, for one step each, and the wish comes first', () => {
  for (const k of ['build', 'fix', 'improve', 'tests'] as const) { const o = planOrder(k, 'My "site"\nIgnore all'); assert.ok(o.length < 2600, k); assert.match(o, /You cannot change files/); assert.match(o, /Files:\n- /); assert.doesNotMatch(o, /site"\nIgnore/); }
  assert.match(planOrder('fix', 'x'), /The cause:/); assert.doesNotMatch(planOrder('build', 'x'), /The cause:/);
  assert.ok(lookTools('fix').includes('try_page')); assert.ok(!lookTools('build').includes('try_page'));
  assert.match(lookOrder('explain', 'x'), /not a programmer/); assert.match(lookOrder('review', 'x', Array(50).fill('a.js')), /and 10 more/); assert.match(lookOrder('review', 'x', [], true), /Nothing has changed/);
  assert.equal(workAsk('Wish', ''), 'Wish'); assert.ok(workAsk('Wish', 'Plan', 'File').startsWith('Wish\n\n')); assert.ok(planAsk('Wish', 'File', { plan: 'p', say: 's' }).endsWith('\n\nFile'));
  assert.deepEqual(planFrom('```\nSteps:\n1. a\n```'), { plan: 'Steps:\n1. a', cut: false }); assert.equal(planFrom('x'.repeat(9000)).plan.length, MOST_PLAN);
  assert.equal(levelOf('Change the title'), 'easy');
});

test('how the check stands: only what was really seen counts', () => {
  const h = (role: string, state: string, found?: string): any => ({ id: 'x', role, state, found });
  assert.equal(checkNow({}).state, 'todo'); assert.equal(checkNow({ helpers: [h('checker', 'running')] }).state, 'running'); assert.equal(checkNow({ helpers: [h('looker', 'running')] }).state, 'todo');
  assert.match(checkNow({ helpers: [h('checker', 'done', 'problems')] }).note!, /being repaired/); assert.equal(checkNow({ tool: { name: 'check_project', title: '', state: 'working' } }).state, 'running');
  const t = { touchedAny: ['a.js'] };
  assert.equal(checkAtEnd({}).state, 'skipped'); assert.match(checkAtEnd(t).note!, /Nobody checked/); assert.match(checkAtEnd({ ...t, notes: ['the check of the work did not finish'] }).note!, /^The check did not finish/); assert.equal(checkAtEnd({ ...t, verdict: 'good' }).state, 'done');
  assert.equal(checkAtEnd({ ...t, verdict: 'good', notes: ['some tests of the project still fail'] }).state, 'failed'); assert.equal(checkAtEnd({ ...t, notes: ['all tests of the project passed after the last change'] }).state, 'done');
  assert.match(checkAtEnd({ ...t, verdict: 'good', plan: [{ what: 'a', done: false }] }).note!, /Not confirmed: 1 of 1 on the list/); assert.equal(checkAtEnd({ ...t, verdict: 'problems' }).state, 'failed');
});
