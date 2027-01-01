// A model that works with tools ends with an answer in words, and cleans up what it made itself without a question.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, tmpDir, until } from './helpers.ts';

async function bench(closing = 'words') {
  const rig = await makeRig({ delay: 5 });
  const brain = rig.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2', '--closing', closing]), ctx: 32_768 } }).row.id;
  const dir = tmpDir('finish'), ws = rig.core.workspaces.add(dir, true).id; let asked = 0;
  rig.core.tools.unregister('try_page');
  rig.core.tools.setPolicy('write_file', 'allow');
  rig.core.tools.on('ask', (id: string) => { asked++; setImmediate(() => rig.core.tools.answer(id, false)); });
  const ask = (content: string) => finished(rig.core, rig.core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace' }).id);
  return { rig, dir, ask, asked: () => asked, log: () => fs.readFileSync(path.join(rig.dir, 'logs', 'ai.log'), 'utf8') };
}
const many = '45 times use list_files {}';

test('when its turns with tools are used up, the model is asked for an answer in words, and a raw tool request is not shown as one', async () => {
  const b = await bench('raw,words');
  try {
    const j = await b.ask(many);
    assert.equal(j.result, 'ok', j.detail); assert.equal(j.partial, 'All done, in words.');
    await until(() => /NO ANSWER IN WORDS \{"letters":\d+,"askedAgain":true\}/.test(b.log()));      // the log is written a moment later
    assert.ok(!j.messages.some((m: any) => /^You can(not)? use tools/.test(m.content)), 'what Atlas said about the turns is not kept');
  } finally { await b.rig.close(); }
});

test('when no words come at all, Atlas says so itself', async () => {
  const b = await bench('raw,empty');
  try { assert.match((await b.ask(many)).partial, /^The model used its tools but ended without saying what it did/); } finally { await b.rig.close(); }
});

test('tests an answer wrote for a project with tests are not tidied away by accident', async () => {
  const b = await bench();
  try {
    fs.writeFileSync(path.join(b.dir, 'package.json'), '{"scripts":{"test":"node --test"}}'); fs.mkdirSync(path.join(b.dir, 'test')); fs.writeFileSync(path.join(b.dir, 'test', 'a.test.js'), '');
    const make = 'use write_file {"path":"test/b.test.js","content":"x"}', gone = 'use delete_file {"path":"test/b.test.js"}', there = () => fs.existsSync(path.join(b.dir, 'test', 'b.test.js'));
    const j = await b.ask(`${make} then ${gone} then report`); assert.ok(there()); assert.match(JSON.stringify(j.messages), /was not deleted\. It is a test/);
    const spare = JSON.stringify({ path: 'test/debug.test.js' }); await b.ask(`use write_file {"path":"test/debug.test.js","content":"x"} then use delete_file ${spare} then report`); assert.ok(!fs.existsSync(path.join(b.dir, 'test', 'debug.test.js')), 'a mere try goes at once');
    fs.rmSync(path.join(b.dir, 'test', 'b.test.js')); await b.ask(`${make} then ${gone} then ${gone} then report`); assert.ok(!there(), 'said twice, it is meant');
  } finally { await b.rig.close(); }
});

test('the same request with the same answer is pointed out, the same text is not written twice, and old tests are not bent to a mistake', async () => {
  const b = await bench();
  try {
    b.rig.core.tools.setPolicy('edit_file', 'allow'); b.rig.core.tools.setPolicy('delete_file', 'allow');
    const said = async (l: string[]) => (await b.ask([...l, 'report'].join(' then '))).messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content), write = (p: string, content: string) => `use write_file ${JSON.stringify({ path: p, content })}`, look = 'use list_files {}';
    const l = await said([look, look, look]); assert.doesNotMatch(l[1], /\[Atlas\]/); assert.match(l[2], /the third time you did exactly this/);
    assert.match((await said([look, write('sub/x.txt', '1'), 'use list_files {"path":"sub"}', write('sub/x.txt', '2'), 'use list_files {"path":"sub"}']))[4], /second time.*made no difference/);
    assert.match((await said([write('a.js', 'one'), write('a.js', 'one')]))[1], /word for word what is in this file already/);
    fs.mkdirSync(path.join(b.dir, 'test')); const f = path.join(b.dir, 'test', 'a.test.js'); fs.writeFileSync(f, "test('adds', () => {\n  assert.equal(add(1, 2), 3);\n});\n");
    const bend = `use edit_file ${JSON.stringify({ path: 'test/a.test.js', find: ', 3)', replace: ', 4)' })}`;
    assert.match((await said([bend]))[0], /was not changed, because this takes out or alters.*add\(1, 2\), 3/); assert.match(fs.readFileSync(f, 'utf8'), /, 3\)/);
    await said([bend, bend]); assert.match(fs.readFileSync(f, 'utf8'), /, 4\)/, 'said twice, it is meant');
    assert.match((await said([`use edit_file ${JSON.stringify({ path: 'test/a.test.js', find: '});\n', replace: "});\ntest('more', () => {});\n" })}`]))[0], /^Changed/, 'a new test beside it is fine');
    // A test it added itself may be changed at once, and that does not use up what is said about those that were given.
    fs.writeFileSync(f, "test('adds', () => {\n  assert.equal(add(1, 2), 3);\n});\n");
    const edit = (find: string, replace: string) => `use edit_file ${JSON.stringify({ path: 'test/a.test.js', find, replace })}`, own = await said([edit('3);\n});\n', "3);\n});\ntest('mine', () => { assert.equal(add(2, 2), 5); });\n"), edit('2), 5)', '2), 4)'), bend]);
    assert.match(own[1], /^Changed/); assert.match(own[2], /was not changed.*add\(1, 2\), 3/);
  } finally { await b.rig.close(); }
});

test('many trials without a change to the work itself: the model is told to step back, and its trial files do not count as work', async () => {
  const b = await bench();
  try {
    b.rig.core.tools.register({ name: 'try_site', title: 'Try', description: 'x', group: 'Files', risk: 'look', parameters: { type: 'object', properties: { n: { type: 'number' } } }, run: async a => `result ${a.n}` });
    const write = (p: string, n: number) => `use write_file ${JSON.stringify({ path: p, content: 'x' + n })}`, go = (n: number) => `use try_site {"n":${n}}`, told = (j: any) => j.messages.filter((m: any) => m.role === 'tool' && /trials since you last changed the work itself/.test(m.content)).length;
    const pairs = (p: (n: number) => string, from: number, to: number) => Array.from({ length: to - from }, (_, i) => [write(p(i + from), i), go(i + from)]).flat();
    const j = await b.ask([...pairs(n => `debug${n}.mjs`, 0, 30), 'report'].join(' then ')); assert.equal(told(j), 2); assert.ok(j.toolSteps <= 40, 'no more rounds for that');
    assert.equal(told(await b.ask([...pairs(n => `work${n}.js`, 0, 10), 'report'].join(' then '))), 0);
    assert.equal(told(await b.ask([...pairs(() => 'test/own.test.js', 0, 9), 'report'].join(' then '))), 1, 'writing its own test anew is a trial too');
  } finally { await b.rig.close(); }
});

test('a file the same answer made is deleted without a question; any other file is asked about', async () => {
  const b = await bench();
  try {
    fs.writeFileSync(path.join(b.dir, 'mine.txt'), 'keep');
    const w = (p: string) => `use write_file ${JSON.stringify({ path: p, content: 'x' })}`, d = (p: string) => `use delete_file ${JSON.stringify({ path: p })}`;
    await b.ask(`${w('spare.html')} then ${d('spare.html')} then report`);
    assert.equal(b.asked(), 0); assert.ok(!fs.existsSync(path.join(b.dir, 'spare.html')));
    await b.ask(`${w('mine.txt')} then ${d('mine.txt')} then report`);              // it was there before: replaced, not made
    assert.equal(b.asked(), 1); assert.ok(fs.existsSync(path.join(b.dir, 'mine.txt')));
    await b.ask(`${w('later.txt')} then report`); await b.ask(`${d('later.txt')} then report`);
    assert.equal(b.asked(), 2, 'another answer made it'); assert.ok(fs.existsSync(path.join(b.dir, 'later.txt')));
  } finally { await b.rig.close(); }
});
