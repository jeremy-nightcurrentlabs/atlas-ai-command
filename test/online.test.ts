// Models on the internet with a key of the owner's own, with a stand-in for the five companies (tools/dev/fake-online.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { finished, makeRig, tmpDir } from './helpers.ts';
import { useOnlineAt, levelFor, safeId, turnsOf, whyNot, type ProviderId } from '../src/core/brains/online-shared.ts';
import { canSee } from '../src/core/shown.ts';
import type { ChatRequest } from '../src/core/brains/types.ts';
import { GOOD, onlineService } from '../tools/dev/fake-online.mjs';

const MODEL: Record<ProviderId, string> = { anthropic: 'claude-opus-5-6', openai: 'gpt-6.2-sol', google: 'gemini-4-neon', openrouter: 'deepseek/deepseek-v4', xai: 'grok-4.7' };
const ALL = Object.keys(MODEL) as ProviderId[];

async function rigged() {
  const co: any = await onlineService(); useOnlineAt(co.at);
  const rig = await makeRig(), { core } = rig, files = tmpDir('online');
  fs.writeFileSync(path.join(files, 'a.txt'), 'an apple'); fs.writeFileSync(path.join(files, 'b.txt'), 'a banana');
  const ws = core.workspaces.add(files, true).id;
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(core.url + p, { method, headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const reach = (r: string) => core.store.setSetting('safety.reach', r);
  const add = async (p: ProviderId, model = MODEL[p]) => {
    reach('internet');
    const k = await call('POST', `/api/online/${p}/key`, { key: GOOD }); assert.equal(k.status, 200, JSON.stringify(k.body));
    const b = await call('POST', `/api/online/${p}/brain`, { agreed: true, model }); assert.equal(b.status, 200, JSON.stringify(b.body)); return b.body;
  };
  const ask = async (brainId: string, m: ChatRequest['messages'] | string, o: object = {}) => finished(core, core.jobs.submitText({ brainId, messages: typeof m === 'string' ? [{ role: 'user', content: m }] : m, ...o }).id);
  /** Asks the brain directly, without the rest of a request. */
  const chat = async (id: string, req: Partial<ChatRequest>) => {
    const got = { text: '', calls: [] as any[], notes: [] as string[], end: undefined as any, used: [0, 0] };
    await core.brains.get(id)!.chat!({ messages: [{ role: 'user', content: 'hello' }], partial: '', ...req }, { signal: AbortSignal.timeout(8000), onDelta: t => { got.text += t; }, onToolCalls: c => { got.calls = c; }, onNote: n => { got.notes.push(n); }, onEnd: e => { got.end = e; }, onUsage: (i, o) => { got.used = [i, o]; } });
    return got;
  };
  const sse = (s: http.ServerResponse, ...all: object[]) => { s.writeHead(200, { 'Content-Type': 'text/event-stream' }); s.end(all.map(o => `data: ${JSON.stringify(o)}\n\n`).join('')); return true; };
  return { rig, core, co, files, ws, call, reach, add, ask, chat, sse, file: path.join(rig.dir, 'online-keys.json'), close: async () => { await rig.close(); co.close(); useOnlineAt(null); } };
}
const TOOLS = [{ name: 'read_file', description: 'Reads', parameters: { type: 'object', properties: { path: { type: 'string' } } } }, { name: 'ask_me', description: 'Asks', parameters: { type: 'object', properties: {} } }];

test('A key is tried before it is kept, is never shown again, and a brain needs a clear yes', async () => {
  const s = await rigged();
  try {
    assert.equal((await s.call('POST', '/api/online/anthropic/key', { key: GOOD })).status, 403); assert.equal(s.co.seen.paths.length, 0, 'this PC only: nothing was sent');
    s.reach('home'); assert.equal((await s.call('GET', '/api/online/openai/models')).status, 403); assert.equal((await s.call('GET', '/api/online')).body.allowed, false); assert.equal(s.co.seen.paths.length, 0);
    s.reach('internet');
    for (const p of ALL) {
      const bad = await s.call('POST', `/api/online/${p}/key`, { key: 'wrong-secret-key' });
      assert.equal(bad.status, 502); assert.match(bad.body.error, /did not accept your key.*https:/); assert.ok(!bad.body.error.includes('wrong-secret-key'), p);
    }
    assert.ok(!fs.existsSync(s.file), 'a refused key is not kept');
    assert.equal((await s.call('POST', '/api/online/anthropic/key', { key: 'has a space' })).status, 400); assert.equal((await s.call('POST', '/api/online/nobody/key', { key: GOOD })).status, 404);
    assert.equal((await s.call('POST', '/api/online/constructor/key', { key: GOOD })).status, 404);
    const kept = await s.call('POST', '/api/online/anthropic/key', { key: ` ${GOOD} ` }); assert.equal(kept.status, 200);
    assert.deepEqual(kept.body.providers.filter((p: any) => p.hasKey).map((p: any) => [p.id, p.company]), [['anthropic', 'Anthropic']]);
    if (process.platform !== 'win32') assert.equal(fs.statSync(s.file).mode & 0o77, 0, 'the file is for the owner alone');
    const list = (await s.call('GET', '/api/online/anthropic/models')).body.models; assert.deepEqual(list[0], { id: 'claude-opus-5-6', name: 'Claude Opus 5.6', ctx: 1_000_000, price: { in: 4, out: 20 } });
    assert.equal((await s.call('POST', '/api/online/anthropic/brain', { model: list[0].id })).status, 400, 'no yes'); assert.equal((await s.call('POST', '/api/online/anthropic/brain', { agreed: true, model: 'other' })).status, 400);
    assert.notEqual((await s.call('POST', '/api/brains', { name: 'x', kind: 'online', config: { model: 'claude-opus-5-6' } })).status, 200, 'not by the ordinary way, which asks for no yes');
    const b = await s.add('anthropic'); assert.equal(b.online, true); assert.equal(b.company, 'Anthropic'); assert.equal(b.place, 'cloud'); assert.deepEqual(b.config.price, { in: 4, out: 20 }); assert.equal(b.config.ctx, 200_000);
    const all = JSON.stringify([await s.call('GET', '/api/state'), await s.call('GET', '/api/online'), s.core.store.all('SELECT * FROM change_log')]);
    assert.ok(!all.includes(GOOD), 'no screen and no record holds the key'); assert.match(all, /A key for Anthropic was saved/);
    const gone = await s.call('DELETE', '/api/online/anthropic/key'); assert.equal(gone.body.providers.some((p: any) => p.hasKey), false); assert.ok(!fs.readFileSync(s.file, 'utf8').includes(GOOD));
    const before = s.co.seen.paths.length, j = await s.ask(b.id, 'hello'); assert.match(j.detail, /key for Anthropic is gone.*Brains screen/); assert.equal(s.co.seen.paths.length, before);
    assert.equal((await s.call('GET', '/api/state')).body.brains.find((x: any) => x.id === b.id).keyGone, true);
  } finally { await s.close(); }
});

test('Changing keys and adding a brain ask for the PIN', async () => {
  const s = await rigged();
  try {
    s.reach('internet'); s.core.safety.setPin('4711');
    for (const [m, p, b] of [['POST', 'openai/key', { key: GOOD }], ['DELETE', 'openai/key', undefined], ['POST', 'openai/brain', { agreed: true, model: 'gpt-6.2-sol' }]] as const) assert.equal((await s.call(m, '/api/online/' + p, b)).status, 423, p);
    assert.equal(s.co.seen.paths.length, 0);
  } finally { await s.close(); }
});

test('The lists hold models that write, with their prices for a million tokens', async () => {
  const s = await rigged();
  try {
    const list = async (p: ProviderId) => { await s.add(p); return (await s.call('GET', `/api/online/${p}/models`)).body.models as any[]; };
    assert.deepEqual((await list('openai')).map(m => [m.id, m.name, m.price?.in]), [['gpt-6.2-sol', 'GPT-6.2 Sol', 2], ['gpt-6-luna', 'GPT-6 Luna', 0.1], ['gpt-4o', 'GPT-4o', 2.5]]);
    assert.deepEqual((await list('google')).map(m => m.id), ['gemini-4-neon', 'gemini-3.8-flash']);
    assert.deepEqual(await list('xai'), [{ id: 'grok-4.7', name: 'Grok 4.7', ctx: 500_000, price: { in: 2, out: 6 } }]);
    const many = await list('openrouter'); assert.deepEqual(many[0].price, { in: 0.3, out: 1.2 }); assert.deepEqual(many[1].price, { in: 0, out: 0 }); assert.equal(many[2].price, undefined, 'a price that differs is not shown as one below zero');
    assert.equal((await s.add('openrouter', 'someone/poet:free')).config.tools, false, 'a model without tools is offered none');
    assert.ok(canSee(s.core.brains.list().find(b => b.row.config.model === 'claude-opus-5-6') ?? s.core.brains.get((await s.add('anthropic')).id)));
  } finally { await s.close(); }
});

for (const p of ALL) test(`${p}: it answers, works through the tools of Atlas, and only for the owner`, async () => {
  const s = await rigged();
  try {
    const { id } = await s.add(p), brain = s.core.brains.get(id)!;
    const plain = await s.ask(id, [{ role: 'system', content: 'Be kind' }, { role: 'user', content: 'one' }, { role: 'assistant', content: 'two' }, { role: 'user', content: 'hello' }]);
    assert.equal(plain.result, 'ok', plain.detail); assert.equal(plain.partial, 'I read: hello'); assert.equal(plain.tokensIn, 100); assert.equal(plain.tokensOut, 20);
    assert.match(JSON.stringify(s.co.seen.bodies[0]), /Be kind/); assert.equal(s.co.seen.bodies[0].model, MODEL[p]);
    const read = await s.ask(id, 'please READ', { tools: true, workspaceId: s.ws, maxTokens: 500, temperature: 0.5, seed: 7 });
    assert.equal(read.partial, 'Files say apple and banana', read.detail); assert.equal(read.toolSteps, 1, 'two tools in one breath are one round'); assert.ok(!read.notes?.length, String(read.notes));
    // What the model sealed for itself comes back untouched with the answers of the tools.
    const [first, second] = s.co.seen.bodies.slice(-2), sealed = JSON.stringify(second);
    assert.match(sealed, /seal-\d/);
    if (p === 'anthropic') {
      assert.equal(first.thinking.type, 'adaptive'); assert.equal(first.fallbacks, 'default'); for (const k of ['temperature', 'seed', 'top_p', 'tool_choice']) assert.ok(!(k in first), k);
      const m = second.messages; assert.deepEqual(m.at(-2).content.map((x: any) => x.type), ['thinking', 'text', 'tool_use', 'tool_use']); assert.equal(m.at(-2).content[0].signature, `seal-${s.co.seen.bodies.length - 1}`);
      assert.deepEqual(m.at(-1).content.map((x: any) => x.type), ['tool_result', 'tool_result'], 'all answers in one message'); assert.deepEqual(m.at(-1).content.at(-1).cache_control, { type: 'ephemeral' });
      assert.deepEqual(first.system[0].cache_control, { type: 'ephemeral' }); assert.ok((sealed.match(/cache_control/g) ?? []).length <= 4);
      assert.deepEqual(first.tools, second.tools); assert.ok(first.tools.every((t: any) => t.eager_input_streaming)); assert.equal(first.max_tokens, 16_500);
      const h = s.co.seen.heads.at(-1); assert.equal(h['anthropic-version'], '2026-10-21'); assert.match(h['anthropic-beta'], /server-side-fallback-2026-07-01/); assert.equal(h.authorization, undefined);
    } else if (p === 'openai' || p === 'xai') {
      assert.equal(first.store, false); assert.deepEqual(first.include, ['reasoning.encrypted_content']); assert.equal('temperature' in first, p === 'xai'); assert.equal(first.max_output_tokens, p === 'xai' ? 500 : 25_500);
      assert.deepEqual(second.input.slice(-5).map((x: any) => x.type), ['reasoning', 'function_call', 'function_call', 'function_call_output', 'function_call_output']); assert.equal(first.tools[0].strict, false);
    } else if (p === 'google') {
      assert.equal(second.messages.at(-3).tool_calls[0].extra_content.google.thought_signature, `seal-${s.co.seen.bodies.length - 1}`); assert.ok(!second.messages.at(-3).tool_calls[1].extra_content); assert.ok(!('temperature' in first) && !('seed' in first)); assert.equal(first.reasoning_effort, 'medium');
    } else { assert.deepEqual(second.messages.at(-3).reasoning_details, [{ type: 'reasoning.text', index: 0, text: 'I will look', signature: `seal-${s.co.seen.bodies.length - 1}` }]); assert.equal(first.temperature, 0.5); assert.equal(first.seed, 7); assert.deepEqual(first.reasoning, { effort: 'medium' }); }
    await assert.rejects(s.core.safety.allowPerson('someone', brain), /for the owner alone/);
    s.reach('home'); const count = s.co.seen.paths.length;
    assert.notEqual((await s.ask(id, 'hello')).result, 'ok'); await assert.rejects(s.chat(id, {}), /safety setting does not allow/); assert.equal(s.co.seen.paths.length, count, 'nothing was sent');
  } finally { await s.close(); }
});

test('Rounds another model wrote, half a conversation and pictures reach every company in a shape it takes', async () => {
  const s = await rigged();
  try {
    const messages: ChatRequest['messages'] = [{ role: 'assistant', content: '', toolCalls: [{ id: 'functions.read_file:0', name: 'read_file', args: { path: 'a' } }, { id: 'x2', name: 'read_file', args: { path: 'b' } }] }, { role: 'tool', toolCallId: 'x2', name: 'read_file', content: 'BEE' }, { role: 'tool', toolCallId: 'gone', name: 'read_file', content: 'ORPHAN' }, { role: 'user', content: 'look', images: ['data:image/png;base64,QUJD'] }];
    for (const p of ALL) {
      const { id } = await s.add(p), got = await s.chat(id, { messages, partial: 'half an ans ', tools: TOOLS }), b = s.co.seen.bodies.at(-1), all = JSON.stringify(b);
      assert.match(got.text, /I read: .*cut off/); assert.match(all, /QUJD/); assert.match(all, /ORPHAN/); assert.match(all, /half an ans"/);
      if (p === 'anthropic') { const [zero, one, two] = b.messages; assert.equal(zero.role, 'user'); assert.equal(b.messages.at(-1).role, 'user'); assert.match(one.content[0].id, /^[\w-]+$/); assert.deepEqual(two.content.map((x: any) => x.tool_use_id), one.content.map((x: any) => x.id)); assert.equal(two.content[1].content, 'BEE'); assert.ok(b.messages.some((m: any) => m.content.some((x: any) => x.source?.media_type === 'image/png'))); assert.deepEqual(b.tools.map((t: any) => t.name), ['ask_me', 'read_file']); assert.equal(b.messages.at(-1).content.at(-1).cache_control, undefined, 'what is said for one round only is not put in the cache'); }
      if (p === 'google') assert.equal(b.messages.find((m: any) => m.tool_calls).tool_calls[0].extra_content.google.thought_signature, 'skip_thought_signature_validator');
      if (p === 'openrouter') assert.ok(!all.includes('extra_content'));
    }
  } finally { await s.close(); }
});

test('A round Atlas shortened afterwards goes back as it is now, without the old thoughts', async () => {
  const s = await rigged();
  try {
    for (const p of ALL) {
      const { id } = await s.add(p), user = { role: 'user' as const, content: 'READ' }, got = await s.chat(id, { messages: [user], tools: TOOLS }); assert.equal(got.calls.length, 2, p); assert.deepEqual(got.calls.map((c: any) => c.args.path), ['a.txt', 'b.txt']);
      const answers = got.calls.map((c: any) => ({ role: 'tool' as const, toolCallId: c.id, name: c.name, content: 'x' })), turn = (calls: any[]) => [user, { role: 'assistant' as const, content: got.text, toolCalls: calls }, ...answers];
      await s.chat(id, { messages: turn(got.calls), tools: TOOLS }); assert.match(JSON.stringify(s.co.seen.bodies.at(-1)), /seal-/, p);
      await s.chat(id, { messages: turn(got.calls.map((c: any) => ({ ...c, args: { path: 'short' } }))), tools: TOOLS }); const b = JSON.stringify(s.co.seen.bodies.at(-1)); assert.ok(!/seal-/.test(b), p); assert.match(b, /short/);
    }
  } finally { await s.close(); }
});

test('Problems are said in plain words that help, never in the words of the company', async () => {
  const s = await rigged();
  try {
    const { id } = await s.add('openai'), claude = (await s.add('anthropic')).id;
    let times = 0; const refuse = (status: number, error: object, head: object = {}) => { times = 0; s.co.odd.answer = (_w: string, _b: any, r: http.ServerResponse) => { times++; r.writeHead(status, { 'Content-Type': 'application/json', ...head }); r.end(JSON.stringify({ error: { message: `SECRET ${GOOD}`, ...error } })); return true; }; };
    const tell = async (brain = id) => { const j = await s.ask(brain, 'SECRET words', { tools: true, workspaceId: s.ws }); assert.notEqual(j.result, 'ok'); assert.ok(!j.detail.includes('SECRET') && !j.detail.includes(GOOD), j.detail); assert.ok(!/cannot use tools/.test(String(j.notes))); return j.detail as string; };
    refuse(401, { code: 'invalid_api_key' }); assert.match(await tell(), /did not accept your key.*platform\.openai\.com\/api-keys/); assert.equal(times, 1, 'a refused key is not tried again');
    refuse(429, { code: 'insufficient_quota' }); assert.match(await tell(), /credit at OpenAI is used up/); assert.equal(times, 1);
    refuse(402, { type: 'billing_error' }); assert.match(await tell(claude), /credit at Anthropic is used up/);
    refuse(429, { code: 'rate_limit_exceeded' }); assert.match(await tell(), /only so much in a short time/); assert.equal(times, 5, 'its turn is waited for');
    refuse(429, {}, { 'Retry-After': '3600' }); await tell(); assert.equal(times, 1, 'nobody waits an hour');
    refuse(404, { code: 'model_not_found' }); assert.match(await tell(), /does not offer this model/);
    refuse(529, { type: 'overloaded_error' }); assert.match(await tell(claude), /not available just now/);
    const no = async (brain: string) => { try { await s.chat(brain, {}); } catch (e) { return e as any; } throw new Error('it answered'); };
    for (const [m, c] of [['prompt is too long: 213462 tokens > 200000 maximum', claude], ['Your input exceeds the context window of this model.', id]] as const) { refuse(400, { message: m }); const e = await no(c); assert.equal(e.tooLong, true, m); assert.ok(!e.message.includes('213462')); assert.equal(times, 1); }
    for (const m of ["This endpoint's maximum context length is 131072 tokens", 'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).', "This model's maximum prompt length is 131072 but the request contains 200000 tokens."]) assert.equal(whyNot('google', 400, m).tooLong, true, m);
    // A limit on the way out, a line that broke, and a stop by the safety check.
    s.co.odd.answer = (_w: string, _b: any, r: http.ServerResponse) => s.sse(r, { type: 'message_start', message: {} }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'half' } }); assert.match((await no(claude)).message, /broke before the answer was complete/);
    s.co.odd.answer = (_w: string, _b: any, r: http.ServerResponse) => s.sse(r, { type: 'error', error: { type: 'overloaded_error', message: 'SECRET' } }); assert.match((await no(claude)).message, /not available just now/);
    s.co.odd.answer = (_w: string, _b: any, r: http.ServerResponse) => s.sse(r, { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'read_file', input: {} } }, { type: 'message_delta', delta: { stop_reason: 'refusal' } }, { type: 'message_stop' }); assert.match((await no(claude)).message, /safety check of Anthropic/);
    // A redirect is not followed: the key would go along.
    let elsewhere = 0; const other = http.createServer((_q, r) => { elsewhere++; r.end('{}'); }); await new Promise<void>(r => other.listen(0, '127.0.0.1', r));
    s.co.odd.answer = (_w: string, _b: any, r: http.ServerResponse) => { r.writeHead(307, { Location: `http://127.0.0.1:${(other.address() as any).port}/` }); r.end(); return true; };
    assert.match((await no(claude)).message, /could not be reached/); assert.equal(elsewhere, 0); other.closeAllConnections(); other.close();
  } finally { await s.close(); }
});

test('A request with extras that is refused is sent once more without them', async () => {
  const s = await rigged();
  try {
    for (const p of ALL) {
      const { id } = await s.add(p); let times = 0;
      s.co.odd.answer = (_w: string, _b: any, r: http.ServerResponse) => { if (times++) return false; r.writeHead(400, { 'Content-Type': 'application/json' }); r.end('{"error":{"message":"unknown field"}}'); return true; };
      const got = await s.chat(id, { effort: { level: 'hard' } }); assert.equal(got.text, 'I read: hello', p);
      const [a, b] = s.co.seen.bodies.slice(-2).map((x: any) => JSON.stringify(x)); assert.match(a, /"effort":"high"|"reasoning_effort":"high"/); assert.ok(!/effort|fallbacks|block_binding/.test(b), p);
    }
    assert.equal(s.co.seen.heads.filter((h: any) => h['x-api-key'] && !h['anthropic-beta']).length, 1);
  } finally { await s.close(); }
});

test('Claude: another model that steps in is named, and a tool request that did not arrive whole is marked', async () => {
  const s = await rigged();
  try {
    const { id } = await s.add('anthropic');
    s.co.odd.answer = (_w: string, _b: any, r: http.ServerResponse) => s.sse(r, { type: 'message_start', message: { model: 'claude-opus-5-6', usage: { input_tokens: 5 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: 'old' } }, { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'never', name: 'read_file', input: {} } },
      { type: 'content_block_start', index: 2, content_block: { type: 'fallback', from: { model: 'claude-opus-5-6' }, to: { model: 'claude-opus-5-5' } } }, { type: 'content_block_start', index: 3, content_block: { type: 'tool_use', id: 'yes', name: 'read_file', input: {} } }, { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: '{"path":"a"}' } }, { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } }, { type: 'message_stop' });
    const got = await s.chat(id, { tools: TOOLS }); assert.deepEqual(got.calls, [{ id: 'yes', name: 'read_file', args: { path: 'a' } }]); assert.match(got.notes[0], /claude-opus-5-5 answered/); s.co.odd.answer = undefined;
    await s.chat(id, { tools: TOOLS, messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: '', toolCalls: got.calls }, { role: 'tool', toolCallId: 'yes', content: 'y' }] });
    assert.deepEqual(s.co.seen.bodies.at(-1).messages[1].content.map((x: any) => x.type), ['fallback', 'tool_use']);
    s.co.odd.answer = (_w: string, _b: any, r: http.ServerResponse) => s.sse(r, { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'read_file', input: {} } }, { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"a' } }, { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }, { type: 'message_stop' });
    const cut = await s.chat(id, { tools: TOOLS }); assert.equal(cut.calls[0].bad, 'unreadable'); assert.ok(cut.notes.includes('reached the length limit')); assert.equal(cut.end.finish, 'length');
    // An older model gets nothing it does not know.
    s.co.odd.answer = undefined; const old = (await s.add('anthropic', 'claude-haiku-4-5-20251001')).id; await s.chat(old, { effort: { level: 'hard' } }); const b = s.co.seen.bodies.at(-1); for (const k of ['thinking', 'output_config', 'fallbacks']) assert.ok(!(k in b), k); assert.equal(b.max_tokens, 64_000);
  } finally { await s.close(); }
});

test('Every brain on the internet says so, and Atlas never picks one by itself', async () => {
  const s = await rigged();
  try {
    await s.add('anthropic');
    for (const kind of ['chatgpt', 'grok'] as const) s.core.brains.add({ name: kind, kind, config: { model: 'some-model', agreedAt: 1 } });
    const seen = (await s.call('GET', '/api/state')).body.brains; assert.ok(seen.some((b: any) => !b.online), 'one on this PC does not say it'); assert.deepEqual(seen.filter((b: any) => b.online).map((b: any) => [b.kind, b.online, b.company]).sort(), [['chatgpt', true, 'OpenAI'], ['grok', true, 'xAI'], ['online', true, 'Anthropic']]);
    const before = s.co.seen.bodies.length; try { await s.ask('auto', [{ role: 'user', content: 'what is this', images: ['data:image/png;base64,QUJD'] }]); } catch { /* also a no */ }
    assert.equal(s.co.seen.bodies.length, before);
  } finally { await s.close(); }
});

test('Small things: levels, numbers of requests, and the order of a conversation', () => {
  const req = (o: object): ChatRequest => ({ messages: [], partial: '', ...o }), all = ['low', 'medium', 'high', 'xhigh', 'max'];
  assert.equal(levelFor(req({}), all), undefined); assert.equal(levelFor(req({ think: false }), all), 'low'); assert.equal(levelFor(req({ think: false }), ['none', 'low']), 'none');
  assert.deepEqual(['easy', 'usual', 'hard'].map(level => levelFor(req({ effort: { level } }), all)), ['low', 'medium', 'high']); assert.equal(levelFor(req({ effort: { level: 'hard', up: true } }), all), 'xhigh'); assert.equal(levelFor(req({ effort: { level: 'hard' } }), ['none', 'low', 'medium']), 'medium'); assert.equal(levelFor(req({ effort: { level: 'hard' } })), undefined);
  assert.equal(safeId('toolu_1'), 'toolu_1'); assert.equal(safeId('a:1'), safeId('a:1')); assert.notEqual(safeId('a:1'), safeId('a:2'));
  const t = turnsOf(req({ messages: [{ role: 'system', content: 'a' }, { role: 'user', content: '' }, { role: 'assistant', content: ' ' }, { role: 'system', content: 'b' }] })); assert.equal(t.system, 'a\n\nb'); assert.equal(t.turns.length, 1);
});
