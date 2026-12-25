// A brain using tools while it answers, and the owner's say over that.
// The stand-in engine asks for tools when told to:  use <tool> {json}  [then use <tool> {json} ...]
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { makeRig, finished, until, textCfg, FAKE } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import type { ToolDef } from '../src/core/tools/types.ts';

const J = { 'Content-Type': 'application/json' };
const api = (rig: any) => async (p: string, body?: unknown) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const ask = (text: string) => [{ role: 'user' as const, content: text }];

/** Three small tools: one that only looks, one that changes something, one that anyone may use. */
function testTools(rig: any) {
  const used: string[] = [];
  const base = { parameters: { type: 'object' as const, properties: { text: { type: 'string' }, n: { type: 'integer' } }, required: ['text'] }, group: 'Test' };
  const defs: ToolDef[] = [
    { ...base, name: 'echo', title: 'Say it back', description: 'Says back the text.', risk: 'look', run: async a => { used.push('echo:' + a.text); return 'you said ' + a.text; } },
    { ...base, name: 'change_it', title: 'Change something', description: 'Changes something.', risk: 'change', summary: a => `Change the thing to "${a.text}"`, run: async a => { used.push('change:' + a.text); return 'changed to ' + a.text; } },
    { ...base, name: 'for_all', title: 'For everyone', description: 'Anyone may use this.', risk: 'look', everyone: true, run: async a => { used.push('all:' + a.text); return 'hello ' + a.text; } },
    { ...base, name: 'breaks', title: 'Breaks', description: 'Always fails.', risk: 'look', run: async () => { throw new Error('the thing is not plugged in'); } },
  ];
  for (const d of defs) rig.core.tools.register(d);
  return used;
}

test('a brain asks for a tool, Atlas runs it, and the brain finishes its answer with the result', async () => {
  const rig = await makeRig(); const used = testTools(rig);
  try {
    const seen: string[] = [];
    rig.core.jobs.on('tool', (_j: any, t: any) => seen.push(t.name));
    const job = rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use echo {"text":"lighthouse"}'), tools: true });
    const done = await finished(rig.core, job.id);
    assert.equal(done.result, 'ok', done.detail);
    assert.equal(done.partial, 'done: you said lighthouse');
    assert.deepEqual(used, ['echo:lighthouse']); assert.deepEqual(seen, ['echo']);
    assert.match(done.detail, /used tools in 1 step/);
    assert.ok(done.tokensIn > 0 && done.tokensOut >= 5, 'both rounds are counted');
    assert.equal(rig.core.tools.recent()[0].tool, 'echo');
    assert.ok(!JSON.stringify(rig.core.tools.recent()).includes('lighthouse'), 'the record of tool use holds counts, never content');
    // Several tools one after the other, and a tool that fails: the brain is told in plain words and carries on.
    const two = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use echo {"text":"a"} then use breaks {"text":"b"} then use echo {"text":"c"}'), tools: true }).id);
    assert.equal(two.partial, 'done: you said c'); assert.match(two.detail, /3 steps/);
    const broke = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use breaks {"text":"b"}'), tools: true }).id);
    assert.equal(broke.partial, 'done: That did not work: the thing is not plugged in');
    // Without the request saying so, no tools are offered and the brain simply writes.
    const plain = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use echo {"text":"x"}') }).id);
    assert.match(plain.partial, /^w1 w2/);
    // Only the named tools.
    const named = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use change_it {"text":"x"}'), tools: ['echo'] }).id);
    assert.match(named.partial, /There is no tool called "change_it"/);
    // What a brain sends is checked before a tool sees it.
    const wrong = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use echo {"text":5}'), tools: true }).id);
    assert.match(wrong.partial, /"text" must be text/);
    const missing = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use echo {"n":1}'), tools: true }).id);
    assert.match(missing.partial, /needs "text"/);
    const made = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use format_disk {"text":"c"}'), tools: true }).id);
    assert.match(made.partial, /There is no tool called "format_disk"/);
  } finally { await rig.close(); }
});

test('a tool that changes something waits for the owner: yes runs it, no does not, and "always" is remembered', async () => {
  const rig = await makeRig(); const used = testTools(rig); const call = api(rig);
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use change_it {"text":"blue"}'), tools: true, space: 'workspace' });
    await until(() => rig.core.tools.approvals().length === 1, 5000, 'the question');
    const q = (await call('/api/state')).body.approvals[0];
    assert.equal(q.summary, 'Change the thing to "blue"'); assert.equal(q.jobId, job.id); assert.equal(q.space, 'workspace');
    assert.equal((await call('/api/state')).body.jobs[0].tool.name, 'change_it');
    assert.deepEqual(used, [], 'nothing happens while the owner has not answered');
    assert.equal((await call('/api/approvals/' + q.id, { allow: true })).status, 200);
    assert.equal((await finished(rig.core, job.id)).partial, 'done: changed to blue');
    assert.equal((await call('/api/approvals/' + q.id, { allow: true })).status, 404, 'a question is answered once');
    // No.
    const no = rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use change_it {"text":"red"}'), tools: true });
    await until(() => rig.core.tools.approvals().length === 1);
    await call('/api/approvals/' + rig.core.tools.approvals()[0].id, { allow: false });
    assert.equal((await finished(rig.core, no.id)).partial, 'done: The owner did not approve that, so it was not done.');
    assert.deepEqual(used, ['change:blue']);
    // Yes, and do not ask again for this tool.
    const always = rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use change_it {"text":"green"}'), tools: true });
    await until(() => rig.core.tools.approvals().length === 1);
    await call('/api/approvals/' + rig.core.tools.approvals()[0].id, { allow: true, always: true });
    await finished(rig.core, always.id);
    const next = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use change_it {"text":"gold"}'), tools: true }).id);
    assert.equal(next.partial, 'done: changed to gold');
    assert.equal((await call('/api/tools')).body.tools.find((t: any) => t.name === 'change_it').policy, 'allow');
    // The owner can turn one tool off, or all of them.
    await call('/api/tools/echo/policy', { policy: 'off' });
    assert.match((await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use echo {"text":"x"}'), tools: true }).id)).partial, /no tool called "echo"/);
    await call('/api/tools/settings', { enabled: false });
    assert.match((await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use change_it {"text":"x"}'), tools: true }).id)).partial, /^w1 w2/, 'with tools off the brain is not told about any');
    assert.equal((await call('/api/tools/change_it/policy', { policy: 'sometimes' })).status, 400);
  } finally { await rig.close(); }
});

test('a question nobody answers runs out, and Pause while waiting keeps the job and asks again after Resume', async () => {
  const rig = await makeRig(); const used = testTools(rig);
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use change_it {"text":"blue"}'), tools: true });
    await until(() => rig.core.tools.approvals().length === 1);
    await rig.core.ownerSwitch.pause();
    assert.equal(job.state, 'paused'); assert.equal(rig.core.tools.approvals().length, 0, 'the question goes away with the pause');
    assert.deepEqual(used, []);
    await rig.core.ownerSwitch.resume();
    await until(() => rig.core.tools.approvals().length === 1, 8000, 'the question again');
    rig.core.tools.answer(rig.core.tools.approvals()[0].id, true);
    const done = await finished(rig.core, job.id);
    assert.equal(done.partial, 'done: changed to blue'); assert.deepEqual(used, ['change:blue'], 'the tool ran once');
    assert.equal(done.pauses, 1);
    // Stop while waiting ends the job and the question.
    const s = rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('use change_it {"text":"x"}'), tools: true });
    await until(() => rig.core.tools.approvals().length === 1);
    await rig.core.jobs.stopJob(s.id);
    assert.equal((await finished(rig.core, s.id)).result, 'stopped'); assert.equal(rig.core.tools.approvals().length, 0);
  } finally { await rig.close(); }
  // Unanswered: refused after the waiting time.
  const quick = await makeRig(); testTools(quick);
  try {
    (quick.core.tools as any).d.askTimeoutMs = 300;
    const t = await finished(quick.core, quick.core.jobs.submitText({ brainId: quick.text2, messages: ask('use change_it {"text":"x"}'), tools: true }).id);
    assert.match(t.partial, /^done: Nobody was there to say yes or no, so it was not done/);
    // Somebody who was away for one question is most likely away for the next: that one waits a fifth as long, until one is answered.
    (quick.core.tools as any).d.askTimeoutMs = 2000;
    const ctx = { userId: 'owner', isOwner: true, jobId: 'one', space: 'chat', signal: new AbortController().signal }, use = async (text: string) => { const began = Date.now(), r = await quick.core.tools.call({ id: 'c', name: 'change_it', args: { text } }, ctx); return { text: r.text, ms: Date.now() - began }; };
    const first = await use('a'), second = await use('b'); assert.ok(first.ms >= 1900 && second.ms < 1500, `${first.ms} and ${second.ms} ms`);
    const no = use('c'); await until(() => quick.core.tools.approvals().length === 1); quick.core.tools.answer(quick.core.tools.approvals()[0].id, false); assert.match((await no).text, /The owner did not approve/);
    assert.ok((await use('d')).ms >= 1900, 'somebody is there again');
  } finally { await quick.close(); }
});

test('other people are offered only tools meant for everyone, and can never approve anything', async () => {
  const rig = await makeRig(); const used = testTools(rig);
  try {
    rig.core.store.run('INSERT INTO users (id, name, role, priority) VALUES (?,?,?,?)', 'guest', 'Guest', 'member', 5);
    const ctx = { userId: 'guest', isOwner: false, space: 'test', signal: new AbortController().signal };
    assert.deepEqual(rig.core.tools.offer(ctx).filter((t: any) => t.group === 'Test').map((t: any) => t.name), ['for_all']);
    const ok = await finished(rig.core, rig.core.jobs.submitText({ userId: 'guest', brainId: rig.text2, messages: ask('use for_all {"text":"there"}'), tools: true }).id);
    assert.equal(ok.partial, 'done: hello there');
    const no = await finished(rig.core, rig.core.jobs.submitText({ userId: 'guest', brainId: rig.text2, messages: ask('use echo {"text":"x"}'), tools: true }).id);
    assert.match(no.partial, /no tool called "echo"/);
    // Even a tool for everyone, once it needs asking, is not run for someone who is not the owner.
    rig.core.tools.setPolicy('for_all', 'ask');
    const asked = await finished(rig.core, rig.core.jobs.submitText({ userId: 'guest', brainId: rig.text2, messages: ask('use for_all {"text":"x"}'), tools: true }).id);
    assert.match(asked.partial, /needs the owner's approval/);
    assert.equal(rig.core.tools.approvals().length, 0);
    assert.deepEqual(used, ['all:there']);
  } finally { await rig.close(); }
});

test('a brain that cannot use tools still answers, an Ollama-style brain can use them, and tool use is limited to twelve rounds', async () => {
  const port = await freePort();
  const srv = spawn(process.execPath, [FAKE('ollama'), '--port', String(port), '--delay', '5'], { stdio: 'ignore' });
  const rig = await makeRig(); testTools(rig);
  try {
    const cannot = rig.core.brains.add({ name: 'No tools', kind: 'builtin-text', config: textCfg(500, ['--no-tools', '1', '--delay', '5', '--words', '6']) }).row.id;
    const a = await finished(rig.core, rig.core.jobs.submitText({ brainId: cannot, messages: ask('use echo {"text":"x"}'), tools: true }).id);
    assert.equal(a.result, 'ok', a.detail); assert.match(a.partial, /^w1 w2/); assert.match(a.detail, /cannot use tools/);
    // The owner can also say a brain should not be given tools.
    const told = rig.core.brains.add({ name: 'Told not to', kind: 'builtin-text', config: { ...textCfg(500, ['--delay', '5', '--words', '6']), tools: false } }).row.id;
    assert.match((await finished(rig.core, rig.core.jobs.submitText({ brainId: told, messages: ask('use echo {"text":"x"}'), tools: true }).id)).partial, /^w1 w2/);
    await until(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/tags`)).ok; } catch { return false; } });
    const o = rig.core.brains.add({ name: 'Ollama tiny', kind: 'ollama', config: { url: `http://127.0.0.1:${port}`, model: 'tiny:latest', sizeBytes: 100 * 1048576 } }).row.id;
    assert.equal((await finished(rig.core, rig.core.jobs.submitText({ brainId: o, messages: ask('use echo {"text":"harbour"}'), tools: true }).id)).partial, 'done: you said harbour');
    const many = Array.from({ length: 14 }, (_, i) => `use echo {"text":"${i}"}`).join(' then ');
    const m = await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask(many), tools: true }).id, 30000);
    assert.equal(m.toolSteps, 12); assert.match(m.detail, /stopped using tools after 12 rounds/); assert.match(m.partial, /^w1 w2/, 'then it has to answer in words');
  } finally { await rig.close(); srv.kill(); }
});
