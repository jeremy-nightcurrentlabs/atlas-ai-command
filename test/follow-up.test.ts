// A follow-up request knows what the earlier answers of its conversation did: their files, what was undone, and what their
// lists left open. It is told by the core, for this person's own answers in this workspace, and it is never kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, tmpDir, until } from './helpers.ts';
import { earlier, openOf, finishWords } from '../src/ui/ask-talk.js';

async function bench(o: { ctx?: number; words?: number; delay?: number } = {}) {
  const rig = await makeRig({ delay: 5 }), core = rig.core;
  const brain = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', String(o.delay ?? 2), '--words', String(o.words ?? 5)]), ctx: o.ctx ?? 32_768 } }).row.id;
  const dir = tmpDir('follow'), ws = core.workspaces.add(dir, true).id;
  core.tools.unregister('try_page');
  for (const t of ['write_file', 'edit_file', 'delete_file', 'rename_file', 'make_folder']) core.tools.setPolicy(t, 'allow');
  // What really goes to the model, round by round.
  const sent: any[][] = [], b = core.brains.get(brain)!, chat = b.chat!.bind(b);
  b.chat = (req: any, ctx: any) => { sent.push(req.messages); return chat(req, ctx); };
  const post = async (body: object) => { const r = await fetch(core.url + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + core.token }, body: JSON.stringify({ brainId: brain, tools: true, workspaceId: ws, space: 'workspace', ...body }) }); const j: any = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j; };
  const ask = async (content: string, after?: unknown, more: object = {}) => { sent.length = 0; return finished(core, (await post({ messages: [{ role: 'user', content }], after, ...more })).id); };
  const told = () => /What your earlier answers in this conversation did[^]*/.exec(sent[0].find(m => m.role === 'system')?.content ?? '')?.[0] ?? '';
  const use = (t: string, a: object) => `use ${t} ${JSON.stringify(a)}`, file = (p: string) => path.join(dir, p);
  return { rig, core, brain, dir, ws, sent, post, ask, told, use, file };
}
const steps = (...l: string[]) => [...l, 'report'].join(' then ');

test('the next request is told which files were made, changed, moved and deleted, and which lines are open', async () => {
  const b = await bench();
  try {
    fs.writeFileSync(b.file('a.txt'), 'one'); fs.writeFileSync(b.file('gone.txt'), 'x'); fs.writeFileSync(b.file('m.txt'), 'x');
    const one = await b.ask(steps(b.use('write_file', { path: 'new.html', content: '<p>hi</p>' }), b.use('edit_file', { path: 'a.txt', find: 'one', replace: 'two' }), b.use('delete_file', { path: 'gone.txt' }), b.use('rename_file', { from: 'm.txt', to: 'n.txt' }),
      b.use('keep_plan', { lines: [{ what: 'Red bulbs', done: true, seen: 'they are red' }, { what: 'A song' }, { what: 'Keys 1 to 5' }] })));
    assert.equal(b.told(), '', 'there was nothing before it');
    const two = await b.ask(steps(b.use('keep_plan', { lines: [{ what: 'a song', done: true, seen: 'heard it' }] })), [one.id]);
    assert.match(b.told(), /- Your last answer: made new\.html; changed a\.txt; moved m\.txt to n\.txt; deleted gone\.txt\. Not confirmed on its list: "A song"; "Keys 1 to 5"\.$/);
    assert.doesNotMatch(b.told(), /Red bulbs/);
    assert.ok(!JSON.stringify(two.messages).includes('What your earlier answers'), 'it is sent, not kept');
    assert.equal((b.core.jobs.view(two) as any).after, undefined);
    fs.rmSync(b.file('new.html'));
    await b.ask('hello', [one.id, two.id]);
    assert.match(b.told(), /- Your answer 1 before the last one: made new\.html \(not there now\);.* Not confirmed on its list: "Keys 1 to 5"\.$/, 'a line a newer list ticked is not open any more');
  } finally { await b.rig.close(); }
});

test('work with an open list gets more than 40 rounds while it changes files, and reading the same lines again and again does not count', async () => {
  const b = await bench();
  try {
    const list = b.use('keep_plan', { lines: [{ what: 'A song' }] }), n = (i: number) => b.use('write_file', { path: 'a.txt', content: 'version ' + i });
    const on = await b.ask(steps(list, ...Array.from({ length: 44 }, (_, i) => n(i))));
    assert.ok(on.toolSteps >= 45, String(on.toolSteps)); assert.equal(fs.readFileSync(b.file('a.txt'), 'utf8'), 'version 43');
    const off = await b.ask(steps(list, ...Array.from({ length: 44 }, () => b.use('read_file', { path: 'a.txt' }))));
    assert.equal(off.toolSteps, 40); assert.match(off.detail, /stopped using tools after 40 rounds/);
    const reads = off.messages!.filter(m => m.role === 'tool' && m.name === 'read_file').map(m => m.content);
    assert.doesNotMatch(reads[1], /You have now read/); assert.match(reads.at(-1)!, /You have now read these lines \d+ times/);
  } finally { await b.rig.close(); }
});

test('work without a list gets more than 40 rounds too while it changes files, and new code in a project with tests is sent back once for a test', async () => {
  const b = await bench();
  try {
    const n = (i: number) => b.use('write_file', { path: 'a.txt', content: 'version ' + i });
    assert.ok((await b.ask(steps(...Array.from({ length: 44 }, (_, i) => n(i))))).toolSteps >= 44); assert.equal(fs.readFileSync(b.file('a.txt'), 'utf8'), 'version 43');
    b.core.parts.terminal.allow(b.ws); const asks = (j: any) => j.messages.filter((m: any) => m.own && /without adding one/.test(m.content)).length, code = b.use('write_file', { path: 'add.mjs', content: 'export const add = (a, b) => a + b;' });
    assert.equal(asks(await b.ask(steps(code))), 0, 'no tests, nothing to say');
    const code2 = code.replace('a + b', 'b + a');
    fs.writeFileSync(b.file('package.json'), '{"scripts":{"test":"node --test"}}'); fs.writeFileSync(b.file('add.test.mjs'), "import test from 'node:test'; test('adds', () => {});");
    assert.equal(asks(await b.ask(steps(code2))), 1);
    assert.equal(asks(await b.ask(steps(code, b.use('write_file', { path: 'more.test.mjs', content: "import test from 'node:test'; test('more', () => {});" })))), 0);
  } finally { await b.rig.close(); }
});

test('what the person undid is told as undone, and a file that was left is still told as changed', async () => {
  const b = await bench();
  try {
    const one = await b.ask(steps(b.use('write_file', { path: 'p.html', content: 'x' }), b.use('write_file', { path: 'q.html', content: 'x' })));
    fs.writeFileSync(b.file('q.html'), 'mine');
    b.core.answers.undo(one.id, b.ws);
    await b.ask('hello', [one.id]);
    assert.match(b.told(), /- Your last answer: made q\.html\. The person undid what it did to p\.html \(not there now\), so that is as it was before\.$/);
  } finally { await b.rig.close(); }
});

test('only this person\'s own ended answers in this workspace count, and nothing is told where reading is asked about first', async () => {
  const b = await bench();
  try {
    const one = await b.ask(steps(b.use('write_file', { path: 'p.html', content: 'x' })));
    const other = b.core.workspaces.add(tmpDir('follow-other'), true).id;
    await b.ask('hello', [one.id], { workspaceId: other }); assert.equal(b.told(), '');
    assert.equal(b.core.answers.told([one.id], 'someone', b.ws, 2000), '');
    for (const bad of [['nope'], 'p', [{}], [null, '../x'], { 0: one.id }]) { await b.ask('hello', bad); assert.equal(b.told(), ''); }
    await b.ask('hello', [one.id, 'a', 'b', 'c', 'd']); assert.equal(b.told(), '', 'only the newest few are looked at');
    await b.ask('hello', [one.id], { tools: undefined }); assert.ok(!JSON.stringify(b.sent).includes('What your earlier'));
    b.core.tools.setPolicy('read_file', 'ask');
    await b.ask('hello', [one.id]); assert.equal(b.told(), '');
  } finally { await b.rig.close(); }
});

test('it stays small, and nothing of it is on disk, not even while the request waits', async () => {
  const b = await bench({ ctx: 8192, words: 60, delay: 15 });
  try {
    const one = await b.ask(steps(b.use('write_file', { path: 'p.html', content: 'x' }), b.use('keep_plan', { lines: Array.from({ length: 20 }, (_, i) => ({ what: `lighthouse ${i} ${'long '.repeat(30)}` })) })));
    for (const share of [600, 900, 2000]) { const t = b.core.answers.told([one.id], 'owner', b.ws, share); assert.ok(t.length <= share, `${t.length} of ${share}`); assert.match(t, /made p\.html.*and \d+ more/); }
    const job = await b.post({ messages: [{ role: 'user', content: 'hello' }], after: [one.id] });
    await until(() => b.core.jobs.get(job.id)!.partial.length > 5);
    const row = b.core.store.get<any>('SELECT checkpoint FROM jobs WHERE id = ?', job.id);
    assert.ok(row.checkpoint); assert.doesNotMatch(row.checkpoint, /lighthouse|p\.html/); assert.ok(!row.checkpoint.includes(one.id));
    await finished(b.core, job.id);
    for (const e of fs.readdirSync(b.rig.dir, { recursive: true, withFileTypes: true })) if (e.isFile()) assert.ok(!fs.readFileSync(path.join(e.parentPath, e.name)).includes('lighthouse'), e.name);
  } finally { await b.rig.close(); }
});

test('very long earlier answers make room: the newest question arrives whole, and what comes before it starts with a question', async () => {
  const b = await bench({ ctx: 8192 });
  try {
    const long = 'word '.repeat(8000), newest = 'Now make it blue. ' + 'And mind the small print. '.repeat(20);
    const messages = earlier([1, 2, 3, 4].map(n => ({ done: true, question: 'q' + n, sent: 'q' + n, text: long })), '');
    const j = await b.ask('', undefined, { messages: [...messages, { role: 'user', content: newest }] });
    assert.equal(j.result, 'ok', j.detail);
    const s = b.sent.at(-1)!, talk = s.filter(m => m.role !== 'system');
    assert.equal(talk.at(-1).content, newest);
    assert.deepEqual(talk.map(m => m.role), talk.map((_, i) => (i % 2 ? 'assistant' : 'user')));
    assert.ok(JSON.stringify(s).length < 8192 * 3.6);
  } finally { await b.rig.close(); }
});

test('the screen sends whole pairs, no old copy of the open file, and only the last answer in full length', () => {
  const t = (n: number, more: object = {}) => ({ done: true, question: 'q' + n, sent: 'q' + n, text: 'a' + n, ...more });
  assert.deepEqual(earlier([t(1), t(2), t(3, { error: 'x' }), t(4), t(5), t(6, { done: false })], '').map(m => m.content), ['q2', 'a2', 'q4', 'a4', 'q5', 'a5']);
  const long = 'x'.repeat(20_000), l = earlier([t(1, { text: long }), t(2, { text: long })], '');
  assert.equal(l[3].content, long); assert.ok(l[1].content.length < 6200); assert.match(l[1].content, /left out here/);
  const big = earlier([t(1, { sent: long + long }), t(2, { sent: long + long }), t(3, { text: '' })], '');
  assert.deepEqual(big.map(m => m.role), ['user', 'assistant', 'user', 'assistant']); assert.equal(big[3].content, '...');
  const f = t(1, { filePath: 'a.js', sent: 'q1 and OLD TEXT' });
  assert.doesNotMatch(earlier([f], 'a.js')[0].content, /OLD TEXT/); assert.match(earlier([f], 'b.js')[0].content, /OLD TEXT/);
});

test('"Finish these" names exactly the open lines, and a line belongs to the newest list that names it', () => {
  const a: any = { plan: [{ what: 'Red', done: true }, { what: 'Song', done: false }, { what: 'Keys', done: false }] }, c: any = { plan: [{ what: 'song', done: false }] };
  assert.deepEqual(openOf([a], a), ['Song', 'Keys']); assert.deepEqual(openOf([a, {}, c], a), ['Keys']); assert.deepEqual(openOf([a, {}, c], c), ['song']); assert.deepEqual(openOf([c], {}), []);
  assert.deepEqual(finishWords(['Song', 'Keys']).split('\n').slice(1), ['- Song', '- Keys']); assert.doesNotMatch(finishWords(['Song']), /these/i);
});
