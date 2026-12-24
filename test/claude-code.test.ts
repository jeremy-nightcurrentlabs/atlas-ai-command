// The owner's own Claude Code as a brain, with a stand-in for the program (tools/dev/fake-claude.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FAKE, finished, makeRig, tmpDir, until } from './helpers.ts';
import { claudeEnv, claudeOpen, claudeStatus, compose, endClaude, findClaude, useStandIn } from '../src/core/brains/claude-code.ts';

type Line = { pid: number; start?: boolean; args?: string[]; system?: string; env?: string[]; cwd?: string[]; ask?: string; got?: string[] };
async function setup(state = '') {
  const dir = tmpDir('claude'), logFile = path.join(dir, 'log.jsonl');
  fs.writeFileSync(logFile, '');
  const as = (s: string) => useStandIn({ cmd: process.execPath, args: [FAKE('claude')], env: { FAKE_CLAUDE: s, FAKE_CLAUDE_LOG: logFile } });
  as(state);
  const rig = await makeRig(), { core } = rig;
  const files = path.join(dir, 'project'); fs.mkdirSync(files);
  fs.writeFileSync(path.join(files, 'a.txt'), 'an apple'); fs.writeFileSync(path.join(files, 'b.txt'), 'a banana');
  const ws = core.workspaces.add(files, true).id;
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(core.url + p, { method, headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const reach = (r: string) => core.store.setSetting('safety.reach', r);
  const log = (): Line[] => fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const add = async () => { reach('internet'); const r = await call('POST', '/api/claude-code', { agreed: true, model: 'opus' }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.id as string; };
  type M = { role: 'user' | 'assistant' | 'system'; content: string };
  const send = (brainId: string, messages: M[] | string, o: object = {}) => core.jobs.submitText({ brainId, messages: typeof messages === 'string' ? [{ role: 'user', content: messages }] : messages, ...o });
  return { rig, core, ws, files, call, reach, log, add, send, as, close: async () => { await rig.close(); useStandIn(null); } };
}

test('adding it needs a clear yes, a safety setting that allows the internet, and a Claude Code that is signed in', async () => {
  const s = await setup();
  try {
    assert.equal((await s.call('POST', '/api/claude-code', { agreed: true })).status, 403, 'this PC only: refused');
    s.reach('internet');
    assert.equal((await s.call('POST', '/api/claude-code', {})).status, 400, 'no yes');
    assert.notEqual((await s.call('POST', '/api/brains', { name: 'x', kind: 'claude-code', config: { model: 'opus' } })).status, 200, 'not by the ordinary way, which asks for no yes');
    assert.notEqual((await s.call('POST', '/api/claude-code', { agreed: true, model: '--danger' })).status, 200);
    for (const [state, is] of [['signed-out', 'signed-out'], ['old', 'old']] as const) {
      s.as(state);
      assert.equal((await claudeStatus(true)).state, is);
      assert.equal((await s.call('POST', '/api/claude-code', { agreed: true })).status, 409);
    }
    s.as('key'); assert.equal((await claudeStatus(true)).pays, 'key');
    s.as('');
    const st = await s.call('GET', '/api/claude-code?fresh=1');
    assert.deepEqual([st.body.state, st.body.pays, st.body.plan, st.body.allowed], ['ready', 'plan', 'max', true]);
    assert.ok(!JSON.stringify(st.body).includes('example.com'), 'whose account it is stays with Claude Code');
    const id = await s.add();
    assert.equal(s.core.brains.get(id)!.place, 'cloud');
    assert.notEqual((await s.call('PATCH', `/api/brains/${id}`, { config: { model: 'something else' } })).status, 200);
  } finally { await s.close(); }
});

test('it answers with no tools of its own, no keys of the owner, and nothing left lying about', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-secret'; process.env.ANTHROPIC_BASE_URL = 'http://elsewhere'; process.env.CLAUDE_CODE_USE_BEDROCK = '1';
  const s = await setup();
  try {
    const id = await s.add(), job = await finished(s.core, s.send(id, 'hello there').id);
    assert.equal(job.result, 'ok', job.detail); assert.equal(job.partial, 'I read: hello there');
    assert.ok(job.tokensIn >= 100 && job.tokensOut >= 20);
    const start = s.log().find(l => l.start)!, a = start.args!;
    assert.equal(a[a.indexOf('--tools') + 1], ''); assert.equal(a[a.indexOf('--setting-sources') + 1], ''); assert.equal(a[a.indexOf('--model') + 1], 'opus');
    for (const f of ['--restricted', '--strict-mcp-config', '--no-session-persistence']) assert.ok(a.includes(f), f);
    assert.ok(!a.some(x => /skip-permissions|bypass/i.test(x)));
    assert.ok(!a.join(' ').includes('hello there'), 'the question is not in the list of programs');
    for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK']) assert.ok(!start.env!.includes(k), k);
    assert.deepEqual(start.cwd, [], 'it starts in an empty folder');
    const dir = path.dirname(a[a.indexOf('--mcp-config') + 1]);
    assert.deepEqual(fs.readdirSync(dir), ['empty'], 'instructions and key are gone once read');
    endClaude();
    await until(() => !fs.existsSync(dir), 8000, 'its folder to go');
  } finally { delete process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_BASE_URL; delete process.env.CLAUDE_CODE_USE_BEDROCK; await s.close(); }
});

test('it works on files through the tools of Atlas, with its questions, in one conversation', async () => {
  const s = await setup();
  try {
    const id = await s.add();
    const read = await finished(s.core, s.send(id, 'please READ', { tools: true, workspaceId: s.ws }).id);
    assert.equal(read.partial, 'Files say apple and banana'); assert.equal(read.toolSteps, 1);
    assert.equal(s.log().filter(l => l.start).length, 1, 'the program waited for the tools and went on');
    const more = [{ role: 'user' as const, content: 'please READ' }, { role: 'assistant' as const, content: read.partial }, { role: 'user' as const, content: 'thanks' }];
    assert.equal((await finished(s.core, s.send(id, more, { tools: true, workspaceId: s.ws }).id)).partial, 'I read: thanks');
    more.push({ role: 'assistant', content: 'I read: thanks' }, { role: 'user', content: 'READ again' });
    assert.equal((await finished(s.core, s.send(id, more, { tools: true, workspaceId: s.ws }).id)).partial, 'Files say apple and banana');
    assert.equal(s.log().filter(l => l.start).length, 1, 'a next question after work with tools goes on there too');
    // A change waits for the owner, and a no is a no.
    for (const yes of [false, true]) {
      const job = s.send(id, 'please WRITE', { tools: true, workspaceId: s.ws });
      await until(() => s.core.tools.approvals().length === 1, 8000, 'the question');
      assert.ok(!fs.existsSync(path.join(s.files, 'made.txt')));
      s.core.tools.answer(s.core.tools.approvals()[0].id, yes);
      await finished(s.core, job.id);
      assert.equal(fs.existsSync(path.join(s.files, 'made.txt')), yes);
    }
  } finally { await s.close(); }
});

test('a next question goes on in the same conversation; another conversation gets everything said so far', async () => {
  const s = await setup();
  try {
    const id = await s.add();
    const one = await finished(s.core, s.send(id, 'first').id);
    const talk = [{ role: 'user' as const, content: 'first' }, { role: 'assistant' as const, content: one.partial }, { role: 'user' as const, content: 'second' }];
    await finished(s.core, s.send(id, talk).id);
    assert.equal(s.log().filter(l => l.start).length, 1); assert.equal(s.log().filter(l => l.ask).at(-1)!.ask, 'second');
    talk[1].content = 'something else was said';
    await finished(s.core, s.send(id, talk).id);
    assert.equal(s.log().filter(l => l.start).length, 2);
    assert.match(s.log().filter(l => l.ask).at(-1)!.ask!, /something else was said[\s\S]*second/);
    for (let i = 0; i < 4; i++) await finished(s.core, s.send(id, 'separate ' + i).id);
    assert.ok(claudeOpen() <= 2, 'only a few stay open');
    s.core.brains.remove(id); assert.equal(claudeOpen(), 0, 'removing the brain ends them');
  } finally { await s.close(); }
});

test('Stop ends the program, also while a tool waits for the owner', async () => {
  const s = await setup();
  try {
    const id = await s.add();
    let job: any;
    for (const [ask, there] of [['go SLOW', () => s.core.jobs.get(job.id)?.partial === 'Slow'], ['please WRITE', () => s.core.tools.approvals().length === 1]] as [string, () => boolean][]) {
      job = s.send(id, ask, { tools: true, workspaceId: s.ws });
      await until(there, 8000, ask);
      const pid = s.log().filter(l => l.start).at(-1)!.pid;
      await s.core.jobs.stopJob(job.id);
      assert.equal((await finished(s.core, job.id)).result, 'stopped');
      assert.equal(claudeOpen(), 0);
      await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 8000, 'the program to end');
    }
  } finally { await s.close(); }
});

test('what went wrong is said in plain words, never in the words of the request', async () => {
  const s = await setup();
  try {
    const id = await s.add();
    const say = async (q: string) => { const j = await finished(s.core, s.send(id, q).id, 30_000); assert.equal(j.result, 'failed'); return j.detail as string; };
    const limit = await say('LIMIT'); assert.match(limit, /plan's limit is reached.*opens again/); assert.ok(!limit.includes('secret'));
    assert.match(await say('LOGIN'), /not signed in on this PC/);
    assert.match(await say('DIE'), /stopped before it had answered/);
    s.as('own-tools');
    assert.match(await say('hello'), /tools of its own/);
  } finally { await s.close(); }
});

test('a tighter safety setting stops it at once, and it is for the owner alone', async () => {
  const s = await setup();
  try {
    const id = await s.add(), brain = s.core.brains.get(id)!;
    const safety = await s.core.safety.view();
    assert.ok(JSON.stringify(safety).includes('My Claude Code'));
    s.reach('home');
    const no = await finished(s.core, s.send(id, 'hello').id);
    assert.equal(no.result, 'failed'); assert.match(no.detail, /Nothing was sent/); assert.equal(s.log().length, 0);
    s.reach('internet');
    s.core.brains.update(id, { config: { shareWithOthers: true } });
    await assert.rejects(s.core.safety.allowPerson('someone', s.core.brains.get(id)!), /owner alone/);
    s.core.store.run("INSERT INTO users (id, name, role, priority) VALUES ('kid', 'Maya', 'member', 3)");
    assert.equal(s.core.people.mayUse('kid', brain), false);
    // Atlas never picks it by itself.
    for (const b of s.core.brains.list()) if (b.row.id !== id) s.core.brains.remove(b.row.id);
    assert.throws(() => s.send('auto', 'hello'));
    assert.equal(s.log().length, 0);
  } finally { await s.close(); }
});

test('after its last round it is told that there are no tools left, and an endless asker is ended', async () => {
  const s = await setup();
  try {
    const id = await s.add();
    const j = await finished(s.core, s.send(id, 'ENDLESS', { tools: true }).id, 40_000);
    assert.ok(j.result === 'ok' || j.result === 'failed'); assert.ok(j.toolSteps <= 13, String(j.toolSteps));
  } finally { await s.close(); }
});

test('the program is looked for in full folders only, and its surroundings are cleaned', () => {
  const home = tmpDir('claude-home'), bin = path.join(home, '.local', 'bin'), name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  fs.mkdirSync(bin, { recursive: true });
  assert.notEqual(findClaude({ PATH: '.' }, home), path.join(bin, name));
  fs.writeFileSync(path.join(bin, name), '', { mode: 0o755 });
  assert.equal(findClaude({ PATH: '.' + path.delimiter + 'here' }, home), path.join(bin, name));
  const env = claudeEnv({ PATH: 'x', HOME: 'h', CLAUDE_CODE_OAUTH_TOKEN: 'a', ANTHROPIC_AUTH_TOKEN: 'b', CLAUDECODE: '1', GITHUB_TOKEN: 'c', NODE_OPTIONS: '--import x', CLAUDE_CONFIG_DIR: 'kept' });
  assert.equal(env.CLAUDE_CONFIG_DIR, 'kept'); assert.equal(env.PATH, 'x');
  for (const k of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'GITHUB_TOKEN', 'NODE_OPTIONS']) assert.ok(!(k in env), k);
  const c = compose({ partial: '', messages: [{ role: 'system', content: 'Rules' }, { role: 'user', content: 'one' }], tools: [{ name: 'read_file', description: '', parameters: {} }] });
  assert.equal(c.first, 'one'); assert.match(c.system, /^Rules[\s\S]*mcp__atlas__read_file/);
});
