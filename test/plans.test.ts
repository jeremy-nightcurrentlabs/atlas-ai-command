// The owner's own ChatGPT and Grok plans as brains, with stand-ins for OpenAI (openai-service.ts) and for Grok Build (tools/dev/fake-grok.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { FAKE, finished, makeRig, tmpDir, until } from './helpers.ts';
import { openAiService } from './openai-service.ts';
import { useOpenAiAt } from '../src/core/brains/chatgpt.ts';
import { composeGrok, endGrok, findGrok, grokEnv, grokOpen, useGrokStandIn } from '../src/core/brains/grok.ts';

async function rigged() {
  const rig = await makeRig(), { core } = rig, files = tmpDir('plans');
  fs.writeFileSync(path.join(files, 'a.txt'), 'an apple'); fs.writeFileSync(path.join(files, 'b.txt'), 'a banana');
  const ws = core.workspaces.add(files, true).id;
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(core.url + p, { method, headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  type M = { role: 'user' | 'assistant' | 'system'; content: string };
  const ask = (brainId: string, m: M[] | string, o: object = {}) => core.jobs.submitText({ brainId, messages: typeof m === 'string' ? [{ role: 'user', content: m }] : m, ...o });
  return { rig, core, dir: rig.dir, files, ws, call, ask, reach: (r: string) => core.store.setSetting('safety.reach', r) };
}
async function chatgpt() {
  const ai = await openAiService(); useOpenAiAt(ai.at);
  const r = await rigged(), P = '/api/plans/chatgpt';
  const signIn = async () => { const s = await r.call('POST', P + '/sign-in'); assert.equal(s.status, 200, JSON.stringify(s.body)); const page = await fetch(s.body.url); await until(async () => !(await r.call('GET', P)).body.signingIn, 5000, 'the sign-in to end'); return page; };
  const add = async () => { r.reach('internet'); assert.equal((await signIn()).status, 200); const b = await r.call('POST', P, { agreed: true, model: 'gpt-9' }); assert.equal(b.status, 200, JSON.stringify(b.body)); return b.body.id as string; };
  return { ...r, ai, P, signIn, add, file: path.join(r.dir, 'chatgpt-signin.json'), close: async () => { await r.rig.close(); ai.close(); useOpenAiAt(null); } };
}

test('ChatGPT: signing in goes through the browser, and adding a brain needs a clear yes', async () => {
  const s = await chatgpt();
  try {
    assert.equal((await s.call('POST', s.P + '/sign-in')).status, 403, 'this PC only: refused');
    s.reach('internet');
    assert.equal((await s.call('POST', s.P, { agreed: true, model: 'gpt-9' })).status >= 400, true, 'not signed in');
    assert.equal((await s.signIn()).status, 200);
    const q = s.ai.seen.asked[0];
    assert.equal(q.get('client_id'), 'dynamic_agent_client'); assert.equal(q.get('agent_name_hint'), 'Atlas AI Command'); assert.match(q.get('ext_agent_host_id')!, /^urn:uuid:[0-9a-f-]{36}$/);
    assert.match(q.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/); assert.equal(q.get('code_challenge_method'), 'S256');
    assert.ok(q.get('scope')!.split(' ').includes('chatgpt.tokens.use.direct'));
    const v = await s.call('GET', s.P + '?models=1');
    assert.equal(v.body.signedIn, true); assert.deepEqual(v.body.models, [{ id: 'gpt-9', name: 'GPT-9' }]);
    assert.ok(!/access-|renew-|example\.com|user-1/.test(JSON.stringify(v.body)), 'the screens get no pass and no account');
    if (process.platform !== 'win32') assert.equal(fs.statSync(s.file).mode & 0o77, 0, 'the file is for the owner alone');
    assert.equal((await s.call('POST', s.P, { model: 'gpt-9' })).status, 400, 'no yes');
    assert.equal((await s.call('POST', s.P, { agreed: true, model: 'gpt-hidden' })).status, 400);
    assert.notEqual((await s.call('POST', '/api/brains', { name: 'x', kind: 'chatgpt', config: { model: 'gpt-9' } })).status, 200, 'not by the ordinary way, which asks for no yes');
    // The real list carries long texts with every model, and is much larger than the answers of a sign-in.
    s.ai.odd.long = 3_000_000;
    assert.deepEqual((await s.call('GET', s.P + '?models=1')).body.models, [{ id: 'gpt-9', name: 'GPT-9' }]);
    // A second sign-in uses the number OpenAI gave the first time.
    await s.signIn();
    assert.equal(s.ai.seen.asked[1].get('client_id'), 'oaiapp_1'); assert.equal(s.ai.seen.asked[1].get('agent_name_hint'), null); assert.equal(s.ai.seen.asked[1].get('ext_agent_host_id'), q.get('ext_agent_host_id'));
    const out = await s.call('POST', s.P + '/sign-out');
    assert.equal(out.body.endedThere, true); assert.match(s.ai.seen.revoked[0].token, /^renew-/);
    assert.ok(!/access-|renew-/.test(fs.readFileSync(s.file, 'utf8'))); assert.equal((await s.call('GET', s.P)).body.signedIn, false);
  } finally { await s.close(); }
});

test('ChatGPT: an answer that was tampered with, refused, or without the plan does not sign in', async () => {
  const s = await chatgpt();
  try {
    s.reach('internet');
    const odds: [object, RegExp][] = [[{ forged: true }, /could not be checked/], [{ nonce: 'other' }, /could not be checked/], [{ noPlan: true }, /did not allow Atlas to use your ChatGPT plan/], [{ no: true }, /refused or cancelled/], [{ client: 'dynamic_agent_client' }, /did not register/]];
    for (const [o, words] of odds) {
      Object.assign(s.ai.odd, { forged: undefined, nonce: undefined, noPlan: undefined, no: undefined, client: undefined }, o);
      assert.equal((await s.signIn()).status, 400);
      const v = (await s.call('GET', s.P)).body; assert.equal(v.signedIn, false); assert.match(v.problem, words);
    }
    Object.assign(s.ai.odd, { client: undefined });
    const { url } = (await s.call('POST', s.P + '/sign-in')).body, back = new URL(url).searchParams.get('redirect_uri')!;
    assert.equal((await fetch(`${back}?code=x&state=wrong`)).status, 400, 'a knock with the wrong state');
    const host = await new Promise<number>(ok => http.get(back + '?state=x', { headers: { Host: 'evil.example' } }, r => { r.resume(); ok(r.statusCode!); }));
    assert.equal(host, 404);
    assert.equal((await fetch(url)).status, 200, 'and the real one still works');
  } finally { await s.close(); }
});

test('ChatGPT: it answers, works through the tools of Atlas, and only for the owner', async () => {
  const s = await chatgpt();
  try {
    const id = await s.add();
    const plain = await finished(s.core, s.ask(id, [{ role: 'system', content: 'Be kind' }, { role: 'user', content: 'hello' }]).id);
    assert.equal(plain.result, 'ok', plain.detail); assert.equal(plain.partial, 'I read: hello'); assert.equal(plain.tokensIn, 100);
    const b = s.ai.seen.bodies[0]; assert.equal(b.store, false); assert.equal(b.stream, true); assert.match(b.instructions, /Be kind/);
    assert.ok(!b.input.some((m: any) => m.role === 'system')); for (const k of ['temperature', 'max_output_tokens', 'previous_response_id', 'user', 'metadata']) assert.ok(!(k in b), k);
    const read = await finished(s.core, s.ask(id, 'please READ', { tools: true, workspaceId: s.ws, maxTokens: 500, temperature: 0.5 }).id);
    assert.equal(read.partial, 'Files say apple and banana', read.detail); assert.equal(read.toolSteps, 1);
    const calls = s.ai.seen.bodies.at(-1).input; assert.deepEqual(calls.filter((x: any) => x.type === 'function_call').map((x: any) => x.call_id), calls.filter((x: any) => x.type === 'function_call_output').map((x: any) => x.call_id));
    const brain = s.core.brains.get(id)!;
    await assert.rejects(s.core.safety.allowPerson('someone', brain), /for the owner alone/);
    s.reach('home'); const count = s.ai.seen.bodies.length;
    const no = await finished(s.core, s.ask(id, 'hello').id); assert.notEqual(no.result, 'ok'); assert.equal(s.ai.seen.bodies.length, count, 'nothing was sent');
  } finally { await s.close(); }
});

test('ChatGPT: a pass is renewed once for all, and an ended one asks for a new sign-in', async () => {
  const s = await chatgpt();
  try {
    const id = await s.add();
    s.ai.expire();
    const jobs = await Promise.all([1, 2, 3].map(n => finished(s.core, s.ask(id, 'hello ' + n).id)));
    assert.ok(jobs.every(j => j.result === 'ok'), jobs.map(j => j.detail).join());
    const renewals = () => s.ai.seen.tokens.filter(t => t.grant_type === 'refresh_token');
    assert.equal(renewals().length, 1); assert.equal(renewals()[0].client_id, 'oaiapp_1'); assert.ok(!('scope' in renewals()[0]));
    s.ai.odd.refresh = 503; s.ai.expire();
    assert.match((await finished(s.core, s.ask(id, 'x').id)).detail, /could not renew/); assert.equal((await s.call('GET', s.P)).body.signedIn, true, 'trouble at their side does not sign out');
    s.ai.odd.refresh = 400; s.ai.odd.refreshError = 'invalid_grant';
    assert.match((await finished(s.core, s.ask(id, 'x').id)).detail, /Sign in again/); assert.equal((await s.call('GET', s.P)).body.signedIn, false);
  } finally { await s.close(); }
});

test('ChatGPT: a limit and a broken line are said in plain words', async () => {
  const s = await chatgpt();
  try {
    const id = await s.add(), tell = async () => { const j = await finished(s.core, s.ask(id, 'SECRET words').id); assert.notEqual(j.result, 'ok'); assert.ok(!j.detail.includes('SECRET')); return j.detail; };
    s.ai.odd.answer = (_b, r) => { r.writeHead(429, { 'Content-Type': 'application/json' }); r.end(JSON.stringify({ error: { code: 'subscription_sharing_usage_limit_exceeded', message: 'SECRET' } })); return true; };
    assert.match(await tell(), /Usage limit reached/);
    s.ai.odd.answer = (_b, r) => { r.writeHead(200, { 'Content-Type': 'text/event-stream' }); r.end(`data: ${JSON.stringify({ type: 'response.failed', response: { error: { code: 'subscription_sharing_usage_limit_exceeded' } } })}\n\n`); return true; };
    assert.match(await tell(), /Usage limit reached/);
    s.ai.odd.answer = (_b, r) => { r.writeHead(200, { 'Content-Type': 'text/event-stream' }); r.end(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'half' })}\n\n`); return true; };
    assert.match(await tell(), /broke before the answer was complete/);
  } finally { await s.close(); }
});

type Line = { pid: number; start?: boolean; args?: string[]; env?: string[]; config?: string; session?: any; ask?: string; got?: string[]; tools?: string[] };
async function grok() {
  const logFile = path.join(tmpDir('grok'), 'log.jsonl'); fs.writeFileSync(logFile, '');
  const as = (m: string) => useGrokStandIn({ cmd: process.execPath, args: [FAKE('grok')], env: { FAKE_GROK: m, FAKE_GROK_LOG: logFile } });
  as('');
  const r = await rigged(), P = '/api/plans/grok', home = path.join(fs.realpathSync(r.dir), 'grok');
  const signIn = async () => { assert.equal((await r.call('POST', P + '/sign-in')).status, 200); await until(async () => !(await r.call('GET', P)).body.signingIn, 8000, 'the sign-in to end'); };
  const add = async () => { r.reach('internet'); await signIn(); const b = await r.call('POST', P, { agreed: true, model: 'grok-9' }); assert.equal(b.status, 200, JSON.stringify(b.body)); return b.body.id as string; };
  const log = (): Line[] => fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  return { ...r, P, as, home, signIn, add, log, talks: () => log().filter(l => l.session).length, close: async () => { await r.rig.close(); useGrokStandIn(null); } };
}

test('Grok: Grok Build does the signing in, in a folder of its own, and a brain needs a clear yes', async () => {
  const s = await grok();
  try {
    assert.equal((await s.call('POST', s.P + '/sign-in')).status, 403, 'this PC only: refused');
    s.reach('internet');
    assert.equal((await s.call('GET', s.P)).body.state, 'signed-out');
    s.as('slow'); await s.call('POST', s.P + '/sign-in');
    await until(async () => (await s.call('GET', s.P)).body.code === 'AB12-CD34', 5000, 'the code');
    assert.equal((await s.call('GET', s.P)).body.url, 'https://accounts.x.ai/device?code=AB12-CD34', 'only a page of xAI is offered');
    await s.call('POST', s.P + '/cancel'); assert.equal((await s.call('GET', s.P)).body.signingIn, false);
    s.as(''); await s.signIn();
    const v = (await s.call('GET', s.P)).body; assert.equal(v.state, 'ready', JSON.stringify(v)); assert.deepEqual(v.models, [{ id: 'grok-9', name: 'Grok 9', ctx: 300000 }]);
    assert.ok(fs.existsSync(path.join(s.home, 'signed-in')));
    assert.equal((await s.call('POST', s.P, { model: 'grok-9' })).status, 400, 'no yes');
    assert.notEqual((await s.call('POST', '/api/brains', { name: 'x', kind: 'grok', config: { model: 'grok-9' } })).status, 200);
    assert.equal((await s.call('POST', s.P, { agreed: true, model: 'grok-9' })).body.config.ctx, 300000);
    await s.call('POST', s.P + '/sign-out'); assert.equal((await s.call('GET', s.P)).body.state, 'signed-out');
  } finally { await s.close(); }
});

test('Grok: it works through the tools of Atlas in one conversation, and leaves nothing lying about', async () => {
  process.env.XAI_API_KEY = 'xai-secret'; process.env.GROK_CLI_CHAT_PROXY_BASE_URL = 'http://elsewhere';
  const s = await grok();
  try {
    const id = await s.add(), o = { tools: true, workspaceId: s.ws };
    const read = await finished(s.core, s.ask(id, 'please READ', o).id);
    assert.equal(read.partial, 'Files say apple and banana', read.detail); assert.equal(read.toolSteps, 1, 'two tools in one breath are one round');
    const more: { role: 'user' | 'assistant'; content: string }[] = [{ role: 'user', content: 'please READ' }, { role: 'assistant', content: read.partial }, { role: 'user', content: 'thanks' }];
    assert.equal((await finished(s.core, s.ask(id, more, o).id)).partial, 'I read: thanks'); assert.equal(s.talks(), 1, 'the same conversation went on');
    const started = s.log().findLast(l => l.start)!, session = s.log().find(l => l.session)!.session;
    for (const k of ['XAI_API_KEY', 'GROK_CLI_CHAT_PROXY_BASE_URL']) assert.ok(!started.env!.includes(k), k);
    assert.ok(!started.args!.join(' ').includes('READ')); assert.match(started.config!, /\[compat\.claude\][^[]*mcps = false/);
    assert.deepEqual(session._meta.agentProfile.toolConfig.tools.map((t: any) => t.id), ['GrokBuild:search_tool', 'GrokBuild:use_tool']); assert.equal(session._meta.agentProfile.injectDefaultTools, false);
    assert.match(session._meta.systemPromptOverride, /atlas__/);
    // A change waits for the owner.
    const job = s.ask(id, 'please WRITE', o); await until(() => s.core.tools.approvals().length > 0, 8000, 'the question');
    assert.ok(!fs.existsSync(path.join(s.files, 'new.txt')));
    s.core.jobs.stopJob(job.id); await finished(s.core, job.id); assert.ok(!fs.existsSync(path.join(s.files, 'new.txt')));
    const hang = s.ask(id, 'HANG'); await until(() => s.log().some(l => l.ask === 'HANG'), 8000, 'it to start'); s.core.jobs.stopJob(hang.id); await finished(s.core, hang.id);
    endGrok(); assert.equal(grokOpen(), 0);
    await until(() => !fs.existsSync(path.join(s.home, 'sessions')) && !fs.existsSync(session.cwd), 8000, 'what it wrote down to go');
    assert.ok(fs.existsSync(path.join(s.home, 'signed-in')), 'the sign-in stays');
  } finally { delete process.env.XAI_API_KEY; delete process.env.GROK_CLI_CHAT_PROXY_BASE_URL; await s.close(); }
});

test('Grok: tools of its own are refused, and limits are said in plain words', async () => {
  const s = await grok();
  try {
    const id = await s.add(), tell = async (m: string, q = 'hello') => { endGrok(); s.as(m); return finished(s.core, s.ask(id, q).id); };
    assert.match((await tell('own-tool')).detail, /tools of its own/);
    assert.equal((await tell('own-ask')).partial, 'own tool: no');
    assert.match((await tell('limit')).detail, /limit of your Grok plan/);
    assert.match((await tell('signed-out')).detail, /not signed in/);
    await assert.rejects(s.core.safety.allowPerson('someone', s.core.brains.get(id)!), /for the owner alone/);
  } finally { await s.close(); }
});

test('Grok: small things', () => {
  assert.equal(findGrok({ PATH: '.' }, path.join(tmpDir('nobody'), 'none')) === './grok', false);
  assert.ok(!Object.keys(grokEnv({ PATH: 'x', MY_TOKEN: 'a', XAI_API_KEY: 'b', CLAUDE_X: 'c' })).some(k => ['MY_TOKEN', 'XAI_API_KEY', 'CLAUDE_X'].includes(k)));
  const c = composeGrok({ partial: '', messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }] });
  assert.match(c.first, /\[The person\]\na[\s\S]*\[You\]\nb[\s\S]*\[The person\]\nc/);
});
