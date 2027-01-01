// The primary and the backup model for coding: the primary works, the backup of this PC looks at it and repairs what it finds, and who decides what.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { makeRig, finished, until, sleep, textCfg, tmpDir } from './helpers.ts';
import { ORDER, repairAsk } from '../src/core/review.ts';
import { askWords, pairWords } from '../src/ui/ws-second.js';

const A = 'function add(a, b) {\n  return a - b;\n}\nmodule.exports = add;\n';
const FAULT = { title: 'It subtracts', weight: 'wrong', file: 'a.js', quote: 'return a - b;', why: 'add(1, 2) gives -1', how: 'use +', edits: [{ file: 'a.js', old: '  return a - b;', new: '  return a + b;' }] };
const TEST = "const test = require('node:test');\ntest('adds', () => { require('node:assert').equal(require('./a.js')(1, 2), 3); });\n";

/** A stand-in for a model that another program runs on this PC. It keeps all it was ever asked. */
async function near() {
  const got: any[] = [], s = { say: '{"verdict":"good","summary":"Fine.","findings":[]}', status: 200 };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    if (!req.url!.endsWith('/chat/completions')) { res.end('{"data":[]}'); return; }
    const b = JSON.parse(raw); got.push(b); if (s.status !== 200) { res.writeHead(s.status); res.end('{}'); return; }
    const content = b.messages[0].content === ORDER ? s.say : 'Repaired.';
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }).end(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(r => { server.listen(0, '127.0.0.1', () => r()); });
  return { got, s, reviews: () => got.filter(g => g.messages[0].content === ORDER).length, repairs: () => got.filter(g => JSON.stringify(g.messages).includes('The work above was done already')), url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, close: () => { server.closeAllConnections(); server.close(); } };
}
async function bench() {
  const by = await near(), rig = await makeRig({ delay: 5 }), { core } = rig, dir = fs.realpathSync(tmpDir('backup'));
  core.tools.unregister('try_page'); core.safety.set({ reach: 'internet' });
  const main = core.brains.add({ name: 'Quick', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '5', '--words', '10']), ctx: 32_768 } }).row.id;
  const back = core.brains.add({ name: 'Strong', kind: 'openai', config: { url: by.url, model: 'strong' } }).row.id;
  const far = core.brains.add({ name: 'Far', kind: 'ollama', config: { url: by.url, model: 'big:cloud' } }).row.id;
  delete process.env.NODE_TEST_CONTEXT; const ws = core.workspaces.add(dir, true).id; core.parts.terminal.allow(ws); core.tools.on('ask', (id: string) => { setImmediate(() => { core.tools.answer(id, true, false, false, true); }); });
  const call = async (method: string, at: string, body?: object) => { const r = await fetch(`${core.url}/api/${at}`, { method, headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const ok = async (method: string, at: string, body?: object) => { const r = await call(method, at, body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const use = (tool: string, args: object) => `use ${tool} ${JSON.stringify(args)}`, write = (name: string, content: string) => use('write_file', { path: name, content });
  const work = async (content = write('a.js', A), brainId = main) => { const j = await finished(core, core.jobs.submitText({ brainId, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace' }).id, 40_000); assert.ok(j.touchedAny?.length, 'it wrote no file: ' + j.partial + j.detail); return j; };
  const reviews = async () => (await ok('GET', `second-look/${ws}`)).reviews as any[];
  const end = async (answer: string) => { const mine = async () => (await reviews()).find(r => r.answer === answer); await until(async () => { const r = await mine(); return !!r && !['ready', 'sending'].includes(r.state) && r.repair?.state !== 'running'; }, 20_000, 'the backup'); return mine(); };
  return { by, rig, core, dir, ws, main, back, far, call, ok, use, write, work, reviews, end, close: async () => { await rig.close(); by.close(); } };
}

test('the primary works, the backup finds the fault and repairs it itself, once, and undo takes only that back', async () => {
  const b = await bench();
  try {
    const first = await b.ok('GET', 'coding-models'); assert.deepEqual(first.models, { primary: '', backup: '', when: 'unsure', repair: 'self' });
    await b.work(); await sleep(150); assert.equal((await b.reviews()).length, 0, 'without a backup nothing happens by itself'); assert.equal(b.by.got.length, 0);
    await b.ok('PUT', 'coding-models', { primary: b.main, backup: b.back });
    b.by.s.say = JSON.stringify({ verdict: 'problems', summary: 'It subtracts.', findings: [FAULT, { ...FAULT, title: 'Made up', quote: 'return a * b;', edits: [] }] });
    const job = await b.work(b.write('a.js', A + '// two\n')), r = await b.end(job.id);
    assert.equal(r.backup, true); assert.equal(r.online, false); assert.equal(r.model, 'Strong'); assert.deepEqual(r.findings.map((f: any) => f.state), ['made', 'open'], 'a fault that is not in the files is left alone');
    const fix = b.core.jobs.finished.find(j => j.id === r.repair.jobId)!; assert.equal(fix.brainId, b.back, 'the backup did the repair'); assert.match(fs.readFileSync(path.join(b.dir, 'a.js'), 'utf8'), /return a \+ b/);
    await sleep(200); assert.equal(b.by.reviews(), 1, 'its own repair is not looked at again by itself');
    b.core.answers.undo(fix.id, b.ws); assert.match(fs.readFileSync(path.join(b.dir, 'a.js'), 'utf8'), /return a - b;[\s\S]*\/\/ two/);
    // Work that the owner gave to the backup itself is not sent back to it.
    await b.ok('PUT', 'coding-models', { primary: '', backup: b.main }); await b.work(b.write('b.js', 'let b = 1;\n')); await sleep(200); assert.equal((await b.reviews()).some(x => x.model === 'Quick'), false);
  } finally { await b.close(); }
});

test('work that Atlas confirmed does not wait for the backup, and a failed test goes to it even when it names no fault', async () => {
  const b = await bench();
  try {
    await b.ok('PUT', 'coding-models', { backup: b.back }); fs.writeFileSync(path.join(b.dir, 'package.json'), '{"scripts":{"test":"node --test"}}'); fs.writeFileSync(path.join(b.dir, 'a.test.js'), TEST);
    const run = b.use('run_command', { command: 'npm test' });
    await b.work(`${b.write('a.js', A.replace('a - b', 'a + b'))} then ${run}`); await sleep(300); assert.equal(b.by.reviews(), 0, 'all tests passed');
    const job = await b.work(`${b.write('a.js', A)} then ${run}`), r = await b.end(job.id);
    assert.ok(r.broken.some((x: string) => /test failed/i.test(x)), JSON.stringify(r.broken)); assert.equal(r.findings.length, 0); assert.equal(r.repair.state, 'done');
    assert.match(JSON.stringify(b.by.repairs()[0].messages), /what was seen on this computer[\s\S]*test failed/i);
  } finally { await b.close(); }
});

test('work that ended early goes to the backup, work the owner stopped does not', async () => {
  const b = await bench();
  try {
    await b.ok('PUT', 'coding-models', { backup: b.back });
    const end = async (result: string, name: string) => { const id = b.core.jobs.submitText({ brainId: b.main, messages: [{ role: 'user', content: `${b.write(name, 'let x = 1;\n')} then ${b.use('run_command', { command: 'node -e "setTimeout(()=>{},9000)"' })}` }], tools: true, workspaceId: b.ws, space: 'workspace' }).id; await until(() => fs.existsSync(path.join(b.dir, name))); await sleep(100); if (result === 'stopped') await b.core.jobs.stopJob(id); else (b.core.jobs as any).finish(b.core.jobs.live.get(id), 'failed', 'the model stopped answering'); await finished(b.core, id); return id; };
    await end('stopped', 'one.js'); await sleep(200); assert.equal(b.by.reviews(), 0);
    const r = await b.end(await end('failed', 'two.js')); assert.ok(r.broken.some((x: string) => /ended early: the model stopped answering/.test(x)), JSON.stringify(r)); assert.equal(r.repair.state, 'done', r.note);
  } finally { await b.close(); }
});

test('what the owner chose: two models, none on the internet, each project its own way, and a backup that is gone is told', async () => {
  const b = await bench();
  try {
    assert.match((await b.call('PUT', 'coding-models', { backup: b.far })).body.error, /cannot be one on the internet/); assert.match((await b.call('PUT', 'coding-models', { primary: b.back, backup: b.back })).body.error, /two different models/);
    for (const bad of [{ backup: 'nobody' }, { primary: 7 }, { when: 'never' }, { repair: 'x' }]) assert.equal((await b.call('PUT', 'coding-models', bad)).status, 400, JSON.stringify(bad));
    await b.ok('PUT', 'coding-models', { primary: b.main, backup: b.back, when: 'button', repair: 'ask' });
    const job = await b.work(); await sleep(150); assert.equal(b.by.got.length, 0, 'only on the button');
    b.by.s.say = JSON.stringify({ findings: [FAULT] });
    const r = await b.ok('POST', `second-look/${b.ws}`, { answer: job.id }); assert.equal(r.backup, true); await b.ok('POST', `second-look/of/${r.id}/send`, { print: r.print });
    const o = await b.end(job.id); assert.equal(o.repair, undefined, 'the owner picks'); const fix = await b.ok('POST', `second-look/of/${r.id}/repair`, { findings: ['1'], brainId: b.main }); assert.equal(fix.model, 'Strong'); await finished(b.core, fix.jobId);
    await b.ok('PUT', `second-look/${b.ws}`, { brain: 'none' }); assert.equal((await b.call('POST', `second-look/${b.ws}`, { answer: job.id })).status, 409, 'nobody in this project');
    await b.ok('PUT', `second-look/${b.ws}`, { brain: b.main }); const own = await b.ok('POST', `second-look/${b.ws}`, { answer: job.id }); assert.equal(own.model, 'Quick'); assert.equal(own.backup, undefined);
    await b.ok('PUT', `second-look/${b.ws}`, { brain: '' }); b.by.s.status = 400;
    const again = await b.ok('POST', `second-look/${b.ws}`, { answer: job.id }); await b.ok('POST', `second-look/of/${again.id}/send`, { print: again.print }); const no = await b.end(job.id); assert.equal(no.state, 'failed'); assert.match(no.note, /stays as the first model left it/);
    await b.core.brains.remove(b.back); const { coding } = await b.ok('GET', `second-look/${b.ws}`); assert.equal(coding.backup, ''); assert.equal(coding.missing, true); assert.equal(coding.primary, b.main);
  } finally { await b.close(); }
});

test('two models that do not fit together take turns on the card', async () => {
  const b = await bench();
  try {
    const file = path.join(tmpDir('backup-file'), 'large.gguf'); fs.writeFileSync(file, '');
    // It takes no room on the disk. Windows has to be told so first, or it sets all of it aside.
    if (process.platform === 'win32') execFileSync('fsutil', ['sparse', 'setflag', file]);
    fs.truncateSync(file, 900 * 1024 ** 3);
    const big = b.core.brains.add({ name: 'Large', kind: 'builtin-text', config: { ...textCfg(6000, ['--delay', '5', '--words', '10']), ctx: 32_768, modelPath: file } }).row.id;
    await b.ok('PUT', 'coding-models', { primary: b.main, backup: big }); const page = await b.ok('GET', 'coding-models'), of = (id: string) => page.choices.find((c: any) => c.id === id); assert.match(pairWords(of(b.main), of(big), page.roomMb), /unloads one/); assert.equal(of(big).fit, 'no'); assert.match(of(big).fitWords, /^Too big for this computer/, 'a model that cannot run here is called that before it is chosen');
    const r = await b.end((await b.work()).id); assert.equal(r.state, 'done', r.note); assert.equal(r.opinion.verdict, 'unclear');
    assert.deepEqual(b.rig.sup.started.length, 2, 'each was loaded once'); assert.ok(b.rig.gpu.peakUsedMb <= b.rig.gpu.totalMb, String(b.rig.gpu.peakUsedMb));
  } finally { await b.close(); }
});

test('the words: what the two share, what the button says, and what the repair is told', () => {
  assert.equal(pairWords({ needMb: 1 }, undefined, 9), ''); assert.match(pairWords({ needMb: 5000 }, { needMb: 2000 }, 8000), /at the same time, so/); assert.match(pairWords(undefined, { needMb: 2000 }, 8000), /^Where both do not fit/);
  assert.equal(askWords(true, false), 'Let the backup look at it'); assert.equal(askWords(false, false), 'Get a second opinion');
  const ask = repairAsk('Make add work', [], [], ['1 test failed. adds']); assert.ok(ask.startsWith('Make add work')); assert.match(ask, /It is not right yet[\s\S]*never in the check[\s\S]*1 test failed\. adds/); assert.doesNotMatch(ask, /second model/);
});
