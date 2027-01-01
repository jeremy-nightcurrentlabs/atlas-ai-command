// Helpers: a model in a workspace hands parts of a job to other agents, and has its code checked before it is finished.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRig, finished, until, sleep, textCfg } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { verdictOf, wantsFrom } from '../src/core/parts/helpers.ts';

// The stand-in model splits what it is asked at " then ". Inside a helper's task that word is written so that only the helper sees it.
const team = (...helpers: object[]) => `use use_helpers ${JSON.stringify({ helpers }).replaceAll(' then ', ' \\u0074hen ')}`;
const write = (p: string, content = 'x') => `use write_file ${JSON.stringify({ path: p, content })} then report`;

async function bench(extra: string[] = [], o: Parameters<typeof makeRig>[0] = {}) {
  const rig = await makeRig({ delay: 5, ...o });
  const brain = rig.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '20', '--words', '30', ...extra]), ctx: 32_768 } }).row.id;
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-team-')));
  const ws = rig.core.workspaces.add(dir, true).id;
  rig.core.tools.unregister('try_page');      // on a PC with a window it would really open pages
  const ask = (content: string, more: object = {}) => rig.core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace', ...more });
  const yes = (job = true) => { let n = 0; rig.core.tools.on('ask', (id: string) => { n++; setImmediate(() => rig.core.tools.answer(id, true, false, false, job)); }); return () => n; };
  return { rig, brain, dir, ws, ask, yes, has: (f: string) => fs.existsSync(path.join(dir, f)), close: async () => { await rig.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const heard = (j: any) => j.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content).join('\n');

test('on one card, helpers use the loaded model in turns while the answer that asked waits, and one yes covers them all', async () => {
  const b = await bench(); const asked = b.yes();
  try {
    let most = 0; b.rig.core.jobs.on('job', () => { most = Math.max(most, b.rig.core.governor.snapshot().loaded.filter(l => l.state === 'busy').length); });
    const job = b.ask(team({ role: 'builder', task: write('a.txt'), files: ['a.txt'] }, { role: 'builder', task: write('b.txt'), files: ['b.txt'] }));
    const done = await finished(b.rig.core, job.id);
    assert.equal(done.result, 'ok', done.detail);
    assert.ok(b.has('a.txt') && b.has('b.txt'));
    assert.match(heard(done), /Helper 1 \(builder\) reports:[\s\S]*Files it changed: a\.txt[\s\S]*Helper 2 \(builder\) reports:[\s\S]*b\.txt/);
    assert.deepEqual(b.rig.sup.started.length, 1, 'the model was loaded once and stayed');
    assert.equal(most, 1); assert.equal(asked(), 1, 'a yes to every file change in this answer counts for its helpers');
    assert.deepEqual(done.helpers.map((h: any) => [h.role, h.state]), [['builder', 'done'], ['builder', 'done']]);
    assert.equal(b.rig.core.governor.snapshot().queue.length, 0); assert.equal(b.rig.core.jobs.live.size, 0);
    // The yes ended with the answer.
    await finished(b.rig.core, b.ask(write('c.txt')).id); assert.equal(asked(), 2);
  } finally { await b.close(); }
});

test('a report is not lost when its helper finished long before the others', async () => {
  const b = await bench(); b.yes();
  try {
    // What Atlas does with every finished job after a few minutes, done at once here.
    let n = 0; b.rig.core.jobs.on('finished', (j: any) => { if (j.helperOf) { n++; setImmediate(() => { j.messages = undefined; j.partial = ''; }); } });
    const done = await finished(b.rig.core, b.ask(team({ role: 'builder', task: write('a.txt'), files: ['a.txt'] }, { role: 'builder', task: write('b.txt'), files: ['b.txt'] })).id);
    assert.equal(n, 2); assert.doesNotMatch(heard(done), /wrote no report/); assert.match(heard(done), /Helper 1 \(builder\) reports:\n\S/);
  } finally { await b.close(); }
});

test('a helper has no more rights than it needs: its own files only, no helpers of its own, a looker changes nothing', async () => {
  const b = await bench(); b.yes();
  try {
    const one = await finished(b.rig.core, b.ask(team({ role: 'builder', task: write('other.txt'), files: ['./mine.txt'] })).id);
    assert.ok(!b.has('other.txt')); assert.match(heard(one), /You may only change these files: mine\.txt/); assert.match(heard(one), /It changed no files/);
    const two = await finished(b.rig.core, b.ask(team({ role: 'looker', task: write('l.txt') })).id);
    assert.ok(!b.has('l.txt')); assert.match(heard(two), /no tool called "write_file"/);
    const three = await finished(b.rig.core, b.ask(team({ role: 'builder', task: team({ role: 'looker', task: 'look around in here' }) + ' then report' })).id);
    assert.match(heard(three), /no tool called "use_helpers"/);
    const offered = (c: object) => b.rig.core.tools.offer({ userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: b.ws, aside: async (f: any) => f(), ...c } as any).some(t => t.name === 'use_helpers');
    assert.equal(offered({}), true); assert.equal(offered({ workspaceId: undefined }), false); assert.equal(offered({ isOwner: false, userId: 'x' }), false); assert.equal(offered({ root: 'x' }), false);
  } finally { await b.close(); }
});

test('what a model asks for is checked in words it can act on', () => {
  const t = 'do this part of the work';
  assert.throws(() => wantsFrom([]), /at least one helper/); assert.throws(() => wantsFrom([{ role: 'boss', task: t }]), /needs a role/);
  assert.throws(() => wantsFrom([{ role: 'constructor', task: t }]), /needs a role/); assert.throws(() => wantsFrom([{ role: 'looker', task: 'look' }]), /full sentences/);
  assert.throws(() => wantsFrom(Array(5).fill({ role: 'looker', task: t })), /At most 4/);
  assert.throws(() => wantsFrom([{ role: 'builder', task: t }, { role: 'builder', task: t, files: ['a'] }]), /each needs "files"/);
  // All that lack files are named at once, by their place in the list as the model sent it.
  const said = (list: object[]) => { try { wantsFrom(list); } catch (e) { return e as Error & { forLog?: boolean }; } throw new Error('nothing was said'); };
  const both = said([{ role: 'looker', task: t }, { role: 'builder', task: t }, { role: 'builder', task: t, files: ['a'] }, { role: 'builder', task: t, files: [' '] }]);
  assert.match(both.message, /Helper 2, Helper 4 have none\. Give each its files, or start one builder with all the files\.$/); assert.equal(both.forLog, true);
  assert.deepEqual(wantsFrom([{ role: ' Builder ', task: t, files: 'a.html' }, { role: 'BUILDER', task: t, files: ['b.css'] }]).map(w => [w.role, w.files]), [['builder', ['a.html']], ['builder', ['b.css']]]);
  assert.throws(() => wantsFrom([{ role: 'Tester', task: t }]), /needs a role/);
  const same = said([{ role: 'builder', task: t, files: 'a.html' }, { role: 'builder', task: t, files: 'A.html' }]); assert.match(same.message, /cannot both change a\.html/); assert.equal(same.forLog, undefined, 'it holds the name of a file');
  assert.throws(() => wantsFrom([{ role: 'builder', task: t, files: ['src/A.js'] }, { role: 'builder', task: t, files: ['.\\src\\a.js'] }]), /cannot both change src\/a\.js/);
  assert.throws(() => wantsFrom([{ role: 'builder', task: t }, { role: 'checker', task: t }]), /after the builders/);
  assert.equal(verdictOf('It said "RESULT: GOOD" but no.\n**RESULT: PROBLEMS**'), 'problems'); assert.equal(verdictOf('fine'), undefined);
});

test('the log keeps the fixed words about missing files, and never a file name; a pause is no failure', async () => {
  const b = await bench(['--words', '60']); const used: any[] = []; b.rig.core.tools.on('used', (u: any) => used.push(u));
  const log = () => fs.readFileSync(path.join(b.rig.dir, 'logs', 'ai.log'), 'utf8'), task = 'do this part of the work';
  try {
    const done = await finished(b.rig.core, b.ask(team({ role: 'builder', task }, { role: 'builder', task })).id); assert.match(heard(done), /Helper 1, Helper 2 have none/);
    await until(() => /Helper 1, Helper 2 have none\. Give each its files/.test(log()), 3000, 'the log');
    await finished(b.rig.core, b.ask(team({ role: 'builder', task, files: ['secret-plan.html'] }, { role: 'builder', task, files: ['secret-plan.html'] })).id);
    await until(() => /not kept: these are not Atlas's own words/.test(log()), 3000, 'the log'); assert.doesNotMatch(log(), /secret-plan/);
    assert.deepEqual(used.map(u => [u.ok, !!u.stopped]), [[false, false], [false, false]]); used.length = 0;
    const one = b.ask(team({ role: 'looker', task: 'look at everything in this folder' })); await until(() => b.rig.core.jobs.get(one.id)?.helpers?.at(-1)?.state === 'running', 8000, 'a working helper');
    await b.rig.core.ownerSwitch.pause(); await b.rig.core.ownerSwitch.resume(); await finished(b.rig.core, one.id);
    assert.deepEqual(used.filter(u => u.tool === 'use_helpers').map(u => [u.ok, !!u.stopped]), [[false, true], [true, false]]);
  } finally { await b.close(); }
});

test('on the screen a refused call for helpers is a fault only when no other followed', async () => {
  // Just enough of a page for the line to be made.
  class El { kids: any[] = []; dataset: any = {}; style: any = {}; className = ''; textContent = ''; setAttribute() {} append(...k: any[]) { this.kids.push(...k); } addEventListener() {} }
  const g = globalThis as any, was = { document: g.document, Node: g.Node, IntersectionObserver: g.IntersectionObserver, setInterval }, make = () => new El(); g.Node = El; g.setInterval = () => 0; g.IntersectionObserver = class { observe() {} }; g.document = { createElement: make, createElementNS: make, createTextNode: (t: string) => t, addEventListener() {}, documentElement: make(), body: make(), head: make() };
  try { await refused(); } finally { Object.assign(g, was); }
});
async function refused() {
  const { noteUse, usedLine } = await import('../src/ui/approvals.js'), text = (e: any): string => (typeof e === 'string' ? e : e.textContent + e.kids.map(text).join('')), red = (e: any): boolean => e.className === 'bad' || !!e.kids?.some(red), line = () => usedLine(t.used) as any;
  const t: any = { done: false, helpers: [{ id: 'a' }] }, no = { tool: 'use_helpers', title: 'Splitting up the work', ok: false, reason: 'x' }, stands = () => t.used.map((u: any) => u.stand?.() ?? u.ok);
  noteUse(t, { tool: 'write_file', title: 'Write', ok: true }); noteUse(t, no); assert.deepEqual(stands(), [true, 'open']); assert.match(text(line()), /Splitting up the work \(not started yet\)/); assert.equal(red(line()), false);
  noteUse(t, no); assert.deepEqual(stands(), [true, 'open'], 'only the last one counts');
  t.helpers = [{ id: 'a' }, { id: 'b' }]; assert.deepEqual(stands(), [true, 'over']); assert.doesNotMatch(text(line()), /helpers/);
  noteUse(t, no); t.done = true; assert.deepEqual(stands(), [true, 'failed']); assert.match(text(line()), /Splitting up the work \(did not work\)/); assert.equal(red(line()), true);
  noteUse(t, { ...no, ok: true }); noteUse(t, { tool: 'write_file', ok: false, stopped: true, reason: 'Stopped.' }); assert.deepEqual(stands(), [true]);
}

test('changed code is checked before the answer counts as finished: problems go back to be repaired, and it is checked again', async () => {
  const b = await bench(['--checks', 'problems,good']); b.yes();
  try {
    const job = b.ask(`use write_file {"path":"g.js","content":"bad"} then repair write_file {"path":"g.js","content":"good"}`, { check: true });
    let resets = 0; b.rig.core.jobs.on('reset', (j: any) => { if (j.id === job.id) resets++; });
    const done = await finished(b.rig.core, job.id);
    assert.equal(done.result, 'ok', done.detail);
    assert.equal(fs.readFileSync(path.join(b.dir, 'g.js'), 'utf8'), 'good');
    assert.deepEqual(done.helpers.map((h: any) => [h.role, h.found]), [['checker', 'problems'], ['checker', 'good']]);
    assert.match(done.partial, /^done: /); assert.deepEqual(done.notes, ['a checker read the work and found nothing wrong']);
    assert.ok(resets >= 1);
    // Nothing of the check is left in the view the screens get, apart from the helpers.
    const v: any = b.rig.core.jobs.view(done); for (const k of ['firstAnswer', 'changed', 'verdict', 'messages', 'mayChange']) assert.equal(v[k], undefined, k);
  } finally { await b.close(); }
});

test('an answer that passes stands as written; problems that stay are said; notes and unticked answers are not checked', async () => {
  const b = await bench(['--checks', 'good,silent,problems']); b.yes();
  try {
    const good = await finished(b.rig.core, b.ask('use write_file {"path":"a.js","content":"1"}', { check: true }).id);
    assert.match(good.partial, /^done: /); assert.equal(good.helpers.length, 1); assert.deepEqual(good.notes, ['a checker read the work and found nothing wrong']);
    const silent = await finished(b.rig.core, b.ask('use write_file {"path":"b.js","content":"1"}', { check: true }).id);
    assert.deepEqual(silent.notes, ['the check of the work did not finish']); assert.match(silent.partial, /^done: /);
    const bad = await finished(b.rig.core, b.ask('use write_file {"path":"c.js","content":"1"} then repair write_file {"path":"c.js","content":"2"}', { check: true }).id);
    assert.equal(bad.result, 'ok'); assert.equal(bad.helpers.length, 2, 'two checks at the most'); assert.ok(bad.notes.includes('the last check found problems, and nobody has checked since'));
    assert.equal((await finished(b.rig.core, b.ask('use write_file {"path":"n.txt","content":"1"}', { check: true }).id)).helpers, undefined);
    assert.equal((await finished(b.rig.core, b.ask('use write_file {"path":"d.js","content":"1"}').id)).helpers, undefined);
  } finally { await b.close(); }
});

test('work that used up its steps is still checked, and what the check found can be repaired, once', async () => {
  const b = await bench(['--checks', 'problems,good,problems', '--delay', '2']); b.yes();
  const make = (f: string) => `use write_file {"path":"${f}","content":"bad"}`, fix = (f: string, n: number) => `repair write_file {"path":"${f}","content":"good${n}"}`, reads = (n: number) => Array(n).fill('use list_files {}');
  const rounds = () => [...fs.readFileSync(path.join(b.rig.dir, 'logs', 'ai.log'), 'utf8').matchAll(/there are rounds to repair them \{"most":(\d+)\}/g)].map(m => Number(m[1]));
  try {
    const one = await finished(b.rig.core, b.ask([make('g.js'), ...reads(50), fix('g.js', 1)].join(' then '), { check: true }).id);
    assert.equal(one.result, 'ok', one.detail); assert.deepEqual(rounds(), [53], '40 steps, the check, and 12 more');
    assert.equal(fs.readFileSync(path.join(b.dir, 'g.js'), 'utf8'), 'good1'); assert.deepEqual(one.helpers!.map((h: any) => h.found), ['problems', 'good']);
    assert.doesNotMatch(one.detail, /stopped using tools after 40/); assert.equal((b.rig.core.jobs.view(one) as any).room, undefined);
    // A checker that is never content: the answer ends all the same.
    const two = await finished(b.rig.core, b.ask([make('h.js'), ...reads(50), ...Array.from({ length: 20 }, (_, i) => fix('h.js', i))].join(' then '), { check: true }).id);
    assert.equal(two.result, 'ok', two.detail); assert.equal(rounds().length, 2); assert.ok(two.toolSteps <= 53, String(two.toolSteps)); assert.ok(two.partial);
    // With steps enough left nothing is added.
    await finished(b.rig.core, b.ask([make('i.js'), fix('i.js', 1)].join(' then '), { check: true }).id); assert.equal(rounds().length, 2);
  } finally { await b.close(); }
});

test('a checker that only read a page it could have opened is sent back to try it, and the answer says which it was', async () => {
  const b = await bench(); b.yes(); let opened = 0;
  try {
    b.rig.core.tools.register({ name: 'try_page', title: 'Try out a web page', group: 'Files', risk: 'look', description: 'Opens a page.', parameters: { type: 'object', required: ['path'], properties: { path: { type: 'string' } } }, run: async () => { opened++; if (opened === 2) fs.writeFileSync(path.join(b.dir, 'entries.json'), '[1]'); return 'Tried p.html. It works.'; } });
    const page = await finished(b.rig.core, b.ask('use write_file {"path":"p.html","content":"1"}', { check: true }).id);
    assert.equal(opened, 1); assert.deepEqual(page.notes, ['a checker tried the work and found nothing wrong']); assert.match(page.partial, /^done: /);
    // What trying the work leaves in the folder is said.
    const left = await finished(b.rig.core, b.ask('use write_file {"path":"p.html","content":"2"}', { check: true }).id);
    assert.ok(left.notes.some((n: string) => /changed while the work was being tried.*entries\.json/.test(n)), JSON.stringify(left.notes)); opened--;
    const other = await finished(b.rig.core, b.ask('use write_file {"path":"p.py","content":"1"}', { check: true }).id);
    assert.equal(opened, 1); assert.deepEqual(other.notes, ['a checker read the work and found nothing wrong']);
  } finally { await b.close(); }
});

test('pause, resume, stop, "finish, then hold" and a restart while a helper works', async () => {
  const b = await bench(['--words', '60']); b.yes(); const { core } = b.rig;
  const look = team({ role: 'looker', task: 'look at everything in this folder' });
  const busy = async (id: string) => until(() => core.jobs.get(id)?.helpers?.at(-1)?.state === 'running', 8000, 'a working helper');
  try {
    const one = b.ask(look); await busy(one.id);
    await core.ownerSwitch.pause();
    assert.deepEqual([...core.jobs.live.keys()], [one.id], 'the helper is gone, the answer keeps its place'); assert.equal(core.jobs.live.get(one.id)!.state, 'paused');
    assert.equal(b.rig.gpu.engines.size, 0);
    await core.ownerSwitch.resume();
    const done = await finished(core, one.id);
    assert.equal(done.result, 'ok', done.detail); assert.match(heard(done), /Helper 1 \(looker\) reports:\nw1 w2/);

    const two = b.ask(look); await busy(two.id); await core.jobs.stopJob(two.id);
    assert.equal(core.jobs.get(two.id)!.result, 'stopped'); await until(() => core.jobs.live.size === 0, 3000, 'no helper left behind');

    // Two helpers: the second still waits when the owner presses "Finish, then hold". It belongs to running work, a new request does not.
    const three = b.ask(team({ role: 'looker', task: 'look at everything in here' }, { role: 'looker', task: 'look at everything in there' }));
    await until(() => core.jobs.get(three.id)?.helpers?.length === 2 && core.jobs.get(three.id)!.helpers!.some((h: any) => h.state === 'running'), 8000, 'helpers');
    await core.ownerSwitch.drain(); const later = b.ask('hello');
    assert.equal((await finished(core, three.id)).result, 'ok');
    await until(() => core.ownerSwitch.state === 'held', 8000, 'held'); assert.equal(core.jobs.live.get(later.id)!.state, 'queued');
    await core.ownerSwitch.resume(); await finished(core, later.id);

    const four = b.ask(look); await busy(four.id); await core.stop();
    const again = await makeRig({ dir: b.rig.dir });
    try {
      assert.deepEqual([...again.core.jobs.live.values()].filter(j => j.helperOf && j.id === four.helpers![0].id), []);
      assert.equal(again.core.jobs.live.size, 0, 'work in a workspace waits for the person after a restart'); again.core.jobs.resumeHeld(four.id);
      assert.equal((await finished(again.core, four.id)).result, 'ok');
    } finally { await again.close(); }
  } finally { await b.close(); }
});

test('with a second PC in the pool, one helper works there at the same time, under the stricter rules', async () => {
  const b = await bench(['--delay', '60', '--words', '60'], { mesh: { beatMs: 200, gatherMs: 10 } }), far = await makeRig({ mesh: { beatMs: 200, gatherMs: 10 } });
  const J = { 'Content-Type': 'application/json' };
  const A = async (p: string, body: unknown, method = 'POST') => (await fetch(b.rig.core.url + p, { method, headers: { Authorization: 'Bearer ' + b.rig.core.token, ...J }, body: JSON.stringify(body) })).json() as any;
  try {
    far.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
    const link = (await far.core.door.set({ mode: 'tailscale', port: await freePort() })).link;
    far.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '20', '--words', '60']), ctx: 32_768 } });
    const inv = far.core.people.invite({ name: 'Ann', pc: true }); await b.rig.core.pool.set({ on: true, auto: true });
    const peer = await A('/api/pool/peers', { name: 'Sam', link, code: inv.code });
    const two = team({ role: 'looker', task: 'look at everything in here' }, { role: 'looker', task: 'look at everything in there' });
    b.yes();
    // Not allowed to work here: both stay.
    const home = await finished(b.rig.core, b.ask(two).id, 30_000);
    assert.deepEqual(home.helpers.map((h: any) => h.where), [undefined, undefined]);
    await A(`/api/pool/peers/${peer.id}`, { hands: true, minutes: null }, 'PATCH');
    let both = false; b.rig.core.jobs.on('job', (j: any) => { if (j.helpers?.filter((h: any) => h.state === 'running').length === 2) both = true; });
    await finished(far.core, far.core.jobs.submitText({ brainId: far.core.brains.list().find(x => x.row.name === 'Coder')!.row.id, messages: [{ role: 'user', content: 'hello' }] }).id); await sleep(500);
    const done = await finished(b.rig.core, b.ask(two + ' then ' + write('after.txt')).id, 30_000);
    assert.equal(done.result, 'ok', done.detail);
    assert.deepEqual(done.helpers.map((h: any) => h.where).sort(), ['Sam', undefined]); assert.ok(both, 'at the same time');
    assert.equal(done.touchedBy, 'Sam', 'what the other PC wrote counts as its word from then on');
  } finally { await b.close(); await far.close(); }
});
