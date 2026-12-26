// A model that thinks goes on from its own thoughts from one step to the next, and gets the settings its makers recommend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { madeFor, openAiChat } from '../src/core/brains/openaiStyle.ts';
import { makeRoom, weightAll } from '../src/core/toolbox.ts';
import { lighten } from '../src/core/hands.ts';
import type { ChatMessage } from '../src/core/brains/types.ts';
import { makeRig, finished, tmpDir, textCfg } from './helpers.ts';

/** A server that remembers what it was asked, and thinks before it answers. */
async function server(think: (n: number) => string, answer: (n: number) => Record<string, unknown>) {
  const asked: any[] = [];
  const s = http.createServer(async (req, res) => {
    if (req.url === '/health') { res.end('{}'); return; }
    let body = ''; for await (const c of req) body += c;
    const n = asked.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (asked[n - 1].chat_template_kwargs?.enable_thinking !== false) for (const t of think(n).match(/.{1,40}/gs) ?? []) res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: t } }] }) + '\n\n'), await new Promise(r => setTimeout(r, 5));
    res.write('data: ' + JSON.stringify({ choices: [{ delta: answer(n), finish_reason: 'stop' }] }) + '\n\n'); res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  return { asked, url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => { s.closeAllConnections(); s.close(); } };
}
const call = (id: string, name: string, args: object) => ({ tool_calls: [{ index: 0, id, function: { name, arguments: JSON.stringify(args) } }] });

test('thoughts go back to the built-in engine only, and it gets the values the makers recommend', async () => {
  const s = await server(() => 'because of the comma', () => ({ content: 'ok' })), made = madeFor('qwen4moe Qwen4 35B A3B')!;
  const messages: ChatMessage[] = [{ role: 'user', content: 'a' }, { role: 'assistant', content: '', thought: 'look first', toolCalls: [{ id: 'c1', name: 'list_files', args: {} }] }, { role: 'tool', toolCallId: 'c1', content: 'x' }];
  const ctx = { signal: new AbortController().signal }; let heard = '';
  try {
    assert.ok(made); assert.equal(madeFor('qwen3 Qwen3 4B'), undefined); assert.equal(madeFor('llama Llama'), undefined);
    await openAiChat({ baseUrl: s.url + '/v1', llamaExtras: true, made }, { messages, partial: '' }, { ...ctx, onThought: t => { heard += t; } });
    assert.equal(heard, 'because of the comma');
    assert.equal(s.asked[0].messages[1].reasoning_content, 'look first');
    assert.deepEqual([s.asked[0].temperature, s.asked[0].top_k, s.asked[0].min_p], [1, 20, 0]);
    await openAiChat({ baseUrl: s.url + '/v1', llamaExtras: true, made }, { messages, partial: '', think: false }, ctx);
    assert.deepEqual([s.asked[1].temperature, s.asked[1].top_p], [0.7, 0.8]);
    await openAiChat({ baseUrl: s.url + '/v1', llamaExtras: true, made }, { messages, partial: '', temperature: 0.2 }, ctx);
    assert.deepEqual([s.asked[2].temperature, s.asked[2].top_p], [0.2, undefined], 'someone who asks for a temperature gets that one');
    await openAiChat({ baseUrl: s.url + '/v1' }, { messages, partial: '' }, ctx);
    assert.ok(!JSON.stringify(s.asked[3]).includes('look first'), 'another server never gets them'); assert.equal(s.asked[3].temperature, undefined);
  } finally { s.close(); }
});

test('in work with tools a thought stays with its step, and one that was stopped is not lost', async () => {
  const s = await server(n => (n === 1 ? 'the list tells me what there is' : n === 2 ? 'round and round '.repeat(60) + 'so it must be b.txt' : 'fine'), n => (n === 1 ? call('c1', 'list_files', {}) : n === 2 ? call('never', 'list_files', {}) : { content: 'done' }));
  const rig = await makeRig();
  try {
    const w = rig.core.workspaces.add(tmpDir('mind'), true);
    const b = rig.core.brains.add({ name: 'M', kind: 'builtin-text', config: { ...textCfg(1000), ctx: 32_768 } });
    (rig.core.brains.get(b.row.id) as any).chat = (req: any, ctx: any) => openAiChat({ baseUrl: s.url + '/v1', llamaExtras: true }, req, ctx);
    rig.core.jobs.thinkMost = 60;
    const job = rig.core.jobs.submitText({ brainId: b.row.id, messages: [{ role: 'user', content: 'what is in the folder?' }], tools: true, workspaceId: w.id });
    assert.equal((await finished(rig.core, job.id)).result, 'ok');
    assert.equal(s.asked[1].messages.find((m: any) => m.tool_calls)?.reasoning_content, 'the list tells me what there is');
    const third = s.asked[2]; assert.equal(third.chat_template_kwargs.enable_thinking, false);
    assert.match(third.messages.at(-1).content, /decide now.*round and round/s);
  } finally { await rig.close(); s.close(); }
});

test('when room is short, old thoughts go before what was read, and the newest stay', () => {
  const msgs: ChatMessage[] = [{ role: 'user', content: 'go' }];
  for (let i = 0; i < 8; i++) msgs.push({ role: 'assistant', content: '', thought: `t${i} `.repeat(300), toolCalls: [{ id: 'c' + i, name: 'read_file', args: { path: `f${i}` } }] }, { role: 'tool', toolCallId: 'c' + i, name: 'read_file', content: `f${i}, lines 1 to 9 of 9:\n` + 'code '.repeat(200) });
  const out = makeRoom(msgs, weightAll(msgs) - 900);
  assert.deepEqual(out.map(m => m.content), msgs.map(m => m.content), 'nothing that was read had to go');
  assert.equal(out.filter(m => m.thought).at(-1)!.thought, msgs.at(-2)!.thought); assert.ok(!out[1].thought); assert.ok(msgs[1].thought, 'the list handed in is not changed');
  assert.ok(lighten(msgs)); assert.deepEqual(msgs.filter(m => m.thought).length, 1);
});
