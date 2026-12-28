// How much a model may think about its work: by the request, by the size of the project, and more when the work keeps failing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { levelOf, levelsIn, thinkShare, toldAs } from '../src/core/effort.ts';
import { openAiChat } from '../src/core/brains/openaiStyle.ts';
import http from 'node:http';
import { makeRig, finished, textCfg, tmpDir } from './helpers.ts';

test('a small wish, usual work and hard work are told apart', () => {
  for (const q of ['Change the title to "My garden"', 'Fix the typo in the heading.', 'make the button bigger', 'rename loadFile to readFile']) assert.equal(levelOf(q), 'easy', q);
  for (const q of ['Add a dark mode with a switch that is remembered', 'What does this file do?', 'Change the title, and why does the total not work?', 'Write a page that shows the weather of today']) assert.equal(levelOf(q), 'usual', q);
  assert.equal(levelOf('Write a parser and an interpreter for a small language with recursion'), 'hard'); assert.equal(levelOf('Build a spreadsheet:\n- formulas\n- undo and redo\n- a parser for expressions\n- copy and paste'), 'hard');
  assert.equal(levelOf('Sometimes the cache gives the wrong value', 80), 'hard'); assert.equal(levelOf('x '.repeat(200_000)), 'usual');
  assert.ok(thinkShare({ level: 'easy' }) < thinkShare({ level: 'usual' }) && thinkShare({ level: 'usual' }) < thinkShare({ level: 'hard' }) && thinkShare({ level: 'hard' }) < thinkShare({ level: 'hard', up: true }));
});

test('the levels a model knows are read from its own template, and only those are said', () => {
  const qwen = levelsIn("{%- if reasoning_effort is not none and reasoning_effort not in ('xhigh', 'high', 'low', 'off') -%}"); assert.deepEqual(qwen, ['low', 'high', 'xhigh']);
  assert.deepEqual(levelsIn('Reasoning: {{ reasoning_effort }}'), ['low', 'medium', 'high']); assert.deepEqual(levelsIn('{{ messages }}'), []); assert.deepEqual(levelsIn(undefined), []);
  assert.deepEqual([toldAs({ level: 'easy' }, qwen), toldAs({ level: 'usual' }, qwen), toldAs({ level: 'usual', up: true }, qwen), toldAs({ level: 'hard' }, qwen)], ['low', undefined, 'xhigh', 'xhigh']);
  assert.equal(toldAs({ level: 'hard' }, ['low', 'medium', 'high']), 'high'); assert.equal(toldAs({ level: 'hard' }, []), undefined); assert.equal(toldAs(undefined, qwen), undefined);
});

test('the level reaches the engine, stays the same through the work, and goes up once when it keeps failing', async () => {
  const asked: any[] = [];
  const s = http.createServer((req, res) => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { asked.push(JSON.parse(b)); const n = asked.length;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(`data: ${JSON.stringify({ choices: [{ delta: n < 4 ? { tool_calls: [{ index: 0, id: `c${n}`, function: { name: 'list_files', arguments: '{}' } }] } : { content: 'done' } }] })}\n\ndata: [DONE]\n\n`); }); });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r)); const rig = await makeRig();
  try {
    const w = rig.core.workspaces.add(tmpDir('effort'), true), b = rig.core.brains.add({ name: 'M', kind: 'builtin-text', config: { ...textCfg(1000), ctx: 32_768 } });
    (rig.core.brains.get(b.row.id) as any).chat = (req: any, ctx: any) => openAiChat({ baseUrl: `http://127.0.0.1:${(s.address() as any).port}/v1`, llamaExtras: true, levels: ['low', 'high', 'xhigh'] }, req, ctx);
    rig.core.parts.checks.trouble = () => asked.length >= 2;
    const job: any = await finished(rig.core, rig.core.jobs.submitText({ brainId: b.row.id, messages: [{ role: 'user', content: 'Change the title to Hello' }], tools: true, workspaceId: w.id }).id);
    assert.equal(job.result, 'ok', job.detail); assert.deepEqual(asked.map(a => a.chat_template_kwargs?.reasoning_effort), ['low', 'low', undefined, undefined], 'one step up from "low" is its usual level');
    assert.ok(!('effort' in rig.core.jobs.view(job)));
  } finally { await rig.close(); s.close(); }
});

test('a helper goes by the work it is for, one that checks thinks no more than usual, and one that writes tests has an end too', async () => {
  const rig = await makeRig(); let go = () => {}; const open = new Promise<void>(r => { go = r; }), think: Record<string, any[]> = {};
  try {
    const { jobs, brains, workspaces } = rig.core, w = workspaces.add(tmpDir('helper-effort'), true), [b, b2] = ['M', 'N'].map(name => brains.add({ name, kind: 'builtin-text', config: { ...textCfg(1000), ctx: 32_768 } }));
    for (const x of [b, b2]) (brains.get(x.row.id) as any).chat = async (req: any, ctx: any) => {
      const who = req.messages.find((m: any) => m.role === 'user').content.split(' ')[0]; (think[who] ??= []).push(req.think);
      if (who === 'Write') await open;
      if (who === 'Tests' && req.think !== false) for (let i = 0; i < 200 && !ctx.signal.aborted; i++) { ctx.onThinking(1, 'x '); await new Promise(r => setTimeout(r, 1)); }
      if (ctx.signal.aborted) throw new Error('stopped'); ctx.onDelta('fine');
    };
    jobs.thinkMost = 60;
    const of = jobs.submitText({ brainId: b.row.id, messages: [{ role: 'user', content: 'Write a parser and an interpreter for a small language with recursion' }], tools: true, workspaceId: w.id });
    while (!think.Write) await new Promise(r => setTimeout(r, 5));
    assert.equal(of.effort?.level, 'hard');
    const help = (role: any, content: string) => jobs.submitText({ brainId: b2.row.id, messages: [{ role: 'user', content }], tools: role === 'tester' ? false : ['read_file'], workspaceId: w.id, helper: { of, role } });
    const all = [help('checker', 'Check the parser, the cache, the queue and the undo of the engine. Why does it crash?'), help('builder', 'Build it'), help('tester', 'Tests for it')];
    for (const j of all) { const r = await finished(rig.core, j.id); assert.equal(r.result, 'ok', `${j.role}: ${r.detail}`); }
    assert.deepEqual(all.map(j => j.effort?.level), ['usual', 'hard', undefined]); assert.deepEqual(think.Tests, [undefined, false], 'stopped once, and asked again without');
  } finally { go(); await rig.close(); }
});
