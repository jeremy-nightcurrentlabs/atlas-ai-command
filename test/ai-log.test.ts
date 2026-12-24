// The AI log: what happens to every request to a model, without what was asked or answered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { makeRig, finished, until, tmpDir } from './helpers.ts';
import { buildId } from '../src/core/app.ts';
import { weightAll } from '../src/core/toolbox.ts';
import { plainReason } from '../src/core/log.ts';

const read = (dir: string) => { try { return fs.readFileSync(path.join(dir, 'logs', 'ai.log'), 'utf8'); } catch { return ''; } };
const ask = (content: string) => [{ role: 'user' as const, content }];

/** A pretend model server that gives the same answer to everything. */
async function server(answer: (res: http.ServerResponse) => void) {
  const s = http.createServer((req, res) => { req.resume(); req.on('end', () => answer(res)); });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1`, close: () => { s.closeAllConnections(); s.close(); } };
}
const stream = (res: http.ServerResponse, parts: unknown[]) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (const p of parts) res.write('data: ' + JSON.stringify(p) + '\n\n'); res.end('data: [DONE]\n\n'); };

test('the AI log follows a request from start to end, and holds nothing that was written', async () => {
  const rig = await makeRig();
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('MARKERWORD-zebra tell me a story') });
    const done = await finished(rig.core, job.id);
    await until(() => read(rig.dir).includes('finished'), 3000, 'the last line');
    const log = read(rig.dir), id = job.id.slice(0, 8);
    for (const what of ['request', 'asked the model', 'the model answered', 'finished']) assert.ok(log.includes(`${id} ${what} `), what);
    assert.ok(!log.includes('MARKERWORD') && !log.includes(done.partial.slice(0, 11)), 'neither the question nor the answer');
    rig.core.safety.deleteRecords();
    assert.equal(read(rig.dir), '', 'deleting the records of activity empties it');
  } finally { await rig.close(); }
});

test('the AI log says why a request failed', async () => {
  const s = await server(res => { res.writeHead(400); res.end(JSON.stringify({ error: { message: 'request (8273 tokens) exceeds the available context size (8192 tokens), MARKERWORD' } })); });
  const rig = await makeRig();
  try {
    const b = rig.core.brains.add({ name: 'Small', kind: 'openai', config: { url: s.url, model: 'small' } } as any);
    const job = rig.core.jobs.submitText({ brainId: (b as any).row?.id ?? (b as any).id, messages: ask('MARKERWORD') });
    assert.equal((await finished(rig.core, job.id)).result, 'failed');
    await until(() => read(rig.dir).includes(' FAILED '), 3000, 'the last line');
    assert.match(read(rig.dir), /THE MODEL DID NOT ANSWER .*"tooLong":true,"asked":8273,"fits":8192/);
    assert.ok(!read(rig.dir).includes('MARKERWORD'));
  } finally { await rig.close(); s.close(); }
});

test('the AI log says when an answer was cut off and when a tool request could not be read', async () => {
  let n = 0;
  const s = await server(res => n++ ? stream(res, [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }])
    : stream(res, [{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'write_file', arguments: '{"path":"MARKERWORD.html","content":"<html' } }] }, finish_reason: 'length' }] }]));
  const rig = await makeRig(), dir = tmpDir('ailog');
  try {
    const w = rig.core.workspaces.add(dir, true);
    const b = rig.core.brains.add({ name: 'Cut', kind: 'openai', config: { url: s.url, model: 'cut' } } as any);
    const job = rig.core.jobs.submitText({ brainId: (b as any).row?.id ?? (b as any).id, messages: ask('make a page'), tools: true, workspaceId: w.id });
    await finished(rig.core, job.id);
    await until(() => read(rig.dir).includes('finished'), 3000, 'the last line');
    const log = read(rig.dir);
    assert.match(log, /THE ANSWER WAS CUT OFF/);
    assert.match(log, /A TOOL REQUEST COULD NOT BE READ \{"tool":"write_file","chars":\d+\}/);
    assert.match(log, /A TOOL REQUEST WAS NOT CARRIED OUT .*write_file.*cut off/);
    assert.ok(!log.includes('MARKERWORD'));
  } finally { await rig.close(); s.close(); }
});

test('why a tool did not work is kept without file names or anything the model wrote', () => {
  const say = plainReason('That did not work: The text to find is not in notes/secret.md. Nothing was changed.', { path: 'notes/secret.md', find: 'let me in' }, ['path', 'find']);
  assert.equal(say, 'That did not work: The text to find is not in <path>. Nothing was changed.');
  assert.equal(plainReason('The tool write_file needs "path".', {}, ['path']), 'The tool write_file needs "path".');
  assert.ok(!/Dana|secret/.test(plainReason('There is no workspace called "secret". EACCES: C:\\Users\\Dana\\x', {}, [])));
});

test('the size of a conversation counts the files the model wrote with its tools', () => {
  const said = { role: 'assistant' as const, content: '' };
  assert.ok(weightAll([{ ...said, toolCalls: [{ id: 'a', name: 'write_file', args: { path: 'a.html', content: 'word '.repeat(2000) } }] }]) > weightAll([said]) + 2500);
});

test('the AI log says which copy started, whether Atlas is open, why a request waits and that Stop was pressed', async () => {
  const rig = await makeRig();
  try {
    await rig.core.ownerSwitch.pause();
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('MARKERWORD') });
    await until(() => read(rig.dir).includes(' waits '), 3000, 'the reason');
    await rig.core.jobs.stopJob(job.id);
    await until(() => read(rig.dir).includes('before it started'), 3000, 'the end');
    const log = read(rig.dir);
    assert.match(log, /ATLAS STARTED \{"version":"[\w.-]+","build":"[^"]+","switch":"open"/);
    assert.match(log, /ATLAS IS NOW PAUSED \{"by":"the owner"/);
    assert.match(log, /waits \{"why":"waiting until the owner presses Open","atlasIs":"not open"\}/);
    assert.match(log, /STOP WAS ASKED FOR \{"whileIt":"waited","afterMs":\d+\}/);
    assert.ok(!log.includes('MARKERWORD'));
  } finally { await rig.close(); }
});

test('while another program holds the graphics card, the reason says so and is logged once, not each time the free memory changes', async () => {
  const rig = await makeRig();
  try {
    rig.gpu.externalMb = rig.gpu.totalMb - 300;
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('x') });
    await until(() => read(rig.dir).includes(' waits '), 3000, 'the reason');
    for (const mb of [500, 700, 400]) { rig.gpu.externalMb = rig.gpu.totalMb - mb; rig.core.governor.pump(); await new Promise(r => setTimeout(r, 40)); }
    const said = read(rig.dir).split('\n').filter(l => l.includes(' waits '));
    assert.equal(said.filter(l => /another program is using the graphics card/.test(l)).length, 1, said.join('\n'));
    rig.gpu.externalMb = 0; rig.core.governor.pump();
    assert.equal((await finished(rig.core, job.id)).result, 'ok');
  } finally { await rig.close(); }
});

test('the copy of the code is told from git\'s own files', () => {
  const dir = tmpDir('build'), id = 'ab12cd3' + '0'.repeat(33);
  assert.equal(buildId(dir), '', 'not kept by git');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ sourceCommit: 'cd34ef5' + '0'.repeat(33) }));
  assert.equal(buildId(dir), 'cd34ef5', 'an installed copy: the installer wrote it down');
  fs.mkdirSync(path.join(dir, '.git'));
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(dir, '.git', 'packed-refs'), `# pack-refs\n${id} refs/heads/main\n`);
  assert.equal(buildId(dir), 'ab12cd3');
});
