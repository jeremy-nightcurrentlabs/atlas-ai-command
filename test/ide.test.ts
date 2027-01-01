// What the Workspace screen offers for work on code: opening files by name, the names in the code, running the tests of a
// project, and looking at what an answer changed, one file at a time.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig as makeRigFirst, tmpDir, until } from './helpers.ts';
import { fit, rank } from '../src/ui/ws-palette.js';
import { nameAt } from '../src/ui/ws-editor.js';
import { fixWords, resultWords } from '../src/ui/ws-tests.js';

const marked: string[] = [];
after(() => {
  if (process.platform !== 'win32') return;
  const exe = marked.map(d => path.join(d, 'confine', 'atlas-low.exe')).find(f => fs.existsSync(f)); if (!exe) return;
  for (const d of marked) if (fs.existsSync(d)) { try { execFileSync(exe, ['--close', d], { windowsHide: true }); } catch { /* already gone */ } }
});

async function bench(files: Record<string, string>, write = true) {
  delete process.env.NODE_TEST_CONTEXT;           // a "node --test" started from here must not think it is a part of this one
  const rig = await makeRigFirst({ delay: 5 }), dir = tmpDir('ide'); marked.push(dir, rig.dir);
  const put = (f: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  for (const [f, text] of Object.entries(files)) put(f, text);
  const { core } = rig, w = core.workspaces.add(dir, write, 'shop');
  const token = fs.readFileSync(core.paths.token, 'utf8').trim();
  const call = async (method: string, at: string, body?: unknown) => {
    const r = await fetch(`${core.url}/api/ide/${w.id}/${at}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: await r.json() as any };
  };
  let n = 0;
  /** A file tool as a model uses it, in the answer "a1". Files may be changed without a question here. */
  const tool = async (name: string, args: object, jobId = 'a1') => { const r = await core.tools.call({ id: String(++n), name, args }, { userId: 'owner', isOwner: true, space: 'workspace', workspaceId: w.id, jobId, signal: new AbortController().signal }); assert.equal(r.ok, true, r.text); };
  for (const t of ['write_file', 'delete_file', 'rename_file', 'make_folder', 'edit_file']) if (core.tools.get(t)) try { core.tools.setPolicy(t, 'allow'); } catch { /* it always asks */ }
  core.tools.on('ask', (id: string) => { const a = core.tools.approvals().find((x: any) => x.id === id)!; if (a.group === 'Files') setImmediate(() => core.tools.answer(id, true)); });
  return { rig, core, w, dir, put, call, tool, has: (f: string) => fs.existsSync(path.join(dir, f)), text: (f: string) => fs.readFileSync(path.join(dir, f), 'utf8'),
    review: async (answer = 'a1') => (await call('GET', `review?answer=${answer}`)).body.files as any[], back: (p: string, again = false) => call('POST', 'review/back', { answer: 'a1', path: p, ...(again ? { again: true } : {}) }) };
}

test('what an answer changed is told file by file, and one file is put back and brought back without the others', async () => {
  const b = await bench({ 'a.js': 'old a\n', 'b.js': 'old b\n', 'c.js': 'old c\n', 'm.js': 'old m\n' });
  try {
    await b.tool('write_file', { path: 'a.js', content: 'new a\n' }); await b.tool('write_file', { path: 'a.js', content: 'newer a\n' });
    await b.tool('write_file', { path: 'b.js', content: 'new b\n' });
    await b.tool('write_file', { path: 'src/made.js', content: 'made\n' }); await b.tool('write_file', { path: 'src/other.js', content: 'other\n' });
    await b.tool('delete_file', { path: 'c.js' });
    await b.tool('rename_file', { from: 'm.js', to: 'lib/moved.js' }); await b.tool('write_file', { path: 'lib/moved.js', content: 'new m\n' });
    assert.deepEqual((await b.review()).map(f => [f.path, f.change, f.state, f.was]), [['a.js', 'changed', 'here', undefined], ['b.js', 'changed', 'here', undefined], ['c.js', 'deleted', 'here', undefined], ['lib/moved.js', 'moved', 'here', 'm.js'], ['src/made.js', 'made', 'here', undefined], ['src/other.js', 'made', 'here', undefined]]);
    const both = async (p: string) => { const r = (await b.call('GET', `review/file?answer=a1&path=${encodeURIComponent(p)}`)).body; return [r.before, r.after, r.why]; };
    const texts: Record<string, unknown[]> = { 'a.js': ['old a\n', 'newer a\n'], 'c.js': ['old c\n', null], 'src/made.js': [null, 'made\n'], 'lib/moved.js': ['old m\n', 'new m\n'] };
    for (const [p, t] of Object.entries(texts)) assert.deepEqual(await both(p), [...t, undefined], p);

    // One after the other goes back, and what was not chosen stays as the answer left it.
    for (const p of Object.keys(texts)) { const r = await b.back(p); assert.deepEqual([r.status, r.body.done], [200, true], `${p}: ${JSON.stringify(r.body)}`); assert.equal(r.body.files.find((f: any) => f.path === p).state, 'back'); }
    assert.deepEqual([b.text('a.js'), b.text('c.js'), b.has('src/made.js'), b.text('m.js'), b.has('lib')], ['old a\n', 'old c\n', false, 'old m\n', false]);
    assert.deepEqual([b.text('b.js'), b.text('src/other.js')], ['new b\n', 'other\n']);
    // It can still be looked at, and the job's own list has only what still stands.
    for (const [p, t] of Object.entries(texts)) assert.deepEqual(await both(p), [...t, undefined], `${p} after it was put back`);
    assert.deepEqual(b.core.answers.changes('a1', b.w.id).map(c => c.path), ['b.js', 'src/other.js']);

    // Putting back is itself taken back.
    for (const p of Object.keys(texts)) { const r = await b.back(p, true); assert.equal(r.body.done, true, `${p}: ${r.body.why}`); }
    assert.deepEqual([b.text('a.js'), b.has('c.js'), b.text('src/made.js'), b.has('m.js'), b.text('lib/moved.js')], ['newer a\n', false, 'made\n', false, 'new m\n']);
    assert.ok((await b.review()).every(f => f.state === 'here'));

    // And the undo of the whole answer still takes back everything, the folders it had made included.
    assert.equal((await b.back('src/made.js')).body.done, true);
    const all = b.core.answers.undo('a1', b.w.id);
    assert.deepEqual(all.left, []);
    assert.deepEqual([b.text('a.js'), b.text('b.js'), b.text('c.js'), b.text('m.js'), b.has('src'), b.has('lib')], ['old a\n', 'old b\n', 'old c\n', 'old m\n', false, false]);
  } finally { await b.rig.close(); }
});

test('a file the person changed after the answer is left alone, and so is one changed after it was put back', async () => {
  const b = await bench({ 'a.js': 'old\n', 'b.js': 'old\n' });
  try {
    await b.tool('write_file', { path: 'a.js', content: 'new\n' }); await b.tool('write_file', { path: 'b.js', content: 'new\n' });
    b.put('a.js', 'mine\n');
    assert.equal((await b.review()).find(f => f.path === 'a.js').state, 'edited');
    let r = await b.back('a.js');
    assert.deepEqual([r.status, r.body.done, r.body.why, b.text('a.js')], [200, false, 'it was changed after this answer wrote it', 'mine\n']);
    assert.equal((await b.back('b.js')).body.done, true);
    b.put('b.js', 'mine too\n');
    r = await b.back('b.js', true);
    assert.deepEqual([r.body.done, r.body.why, b.text('b.js')], [false, 'it was changed after you put it back', 'mine too\n']);
    // Unknown files, other answers and paths outside are refused.
    assert.equal((await b.back('no.js')).status, 404); assert.equal((await b.back('../x')).status, 400);
    assert.deepEqual((await b.call('GET', 'review?answer=other')).body.files, []);
    // In a workspace that is look only nothing is put back.
    b.put('a.js', 'new\n'); b.core.workspaces.update(b.w.id, { write: false });
    assert.equal((await b.back('a.js')).status, 403); assert.equal(b.text('a.js'), 'new\n');
  } finally { await b.rig.close(); }
});

test('a file that a later answer changed is not called changed by the person', async () => {
  const b = await bench({ 'a.js': 'old\n', 'c.js': 'old\n' });
  try {
    await b.tool('write_file', { path: 'a.js', content: 'new\n' }); await b.tool('write_file', { path: 'c.js', content: 'new\n' });
    b.core.answers.wrote('a2', b.w.id, { ...b.core.workspaces.write(b.w.id, 'a.js', 'newer\n') }); b.core.answers.deleted('a2', b.w.id, 'c.js', b.core.workspaces.delete(b.w.id, 'c.js').kept, false);
    const of = async (p: string) => { const f = (await b.review()).find(x => x.path === p); return [f.state, f.later]; };
    assert.deepEqual([await of('a.js'), await of('c.js')], [['edited', true], ['edited', true]]);
    assert.equal((await b.back('a.js')).body.done, false); assert.equal(b.text('a.js'), 'newer\n', 'the later work stays');
    b.put('a.js', 'mine\n'); assert.deepEqual(await of('a.js'), ['edited', undefined], 'the person changed it last');
  } finally { await b.rig.close(); }
});

test('the review never shows the text of a private file, and a file that went with its folder is not put back alone', async () => {
  const b = await bench({ 'old/x.js': 'x\n' });
  try {
    const r = b.core.workspaces.write(b.w.id, '.env', 'KEY=hunter2\n'); b.core.answers.wrote('a1', b.w.id, r);
    await b.tool('write_file', { path: 'old/x.js', content: 'xx\n' }); await b.tool('rename_file', { from: 'old', to: 'new' });
    const env = (await b.review()).find(f => f.path === '.env');
    assert.equal(env.private, true);
    const seen = await b.call('GET', 'review/file?answer=a1&path=.env');
    assert.match(seen.body.why, /passwords or keys/); assert.doesNotMatch(JSON.stringify(seen.body), /hunter2/);
    const one = await b.back('new/x.js');
    assert.equal(one.body.done, false); assert.match(one.body.why, /together with the folder new/); assert.equal(b.text('new/x.js'), 'xx\n');
  } finally { await b.rig.close(); }
});

const CALC = 'exports.add = (a, b) => a + b;\n';
const TEST = (want: number) => `const test = require("node:test"), assert = require("node:assert");\nconst { add } = require("../calc.js");\ntest("adds", () => { assert.equal(add(2, 2), 4); });\ntest("adds negative", () => {\n  assert.equal(add(-1, -1), ${want});\n});\n`;

test('running the tests asks the question of check_project, and the result can be read', async () => {
  const b = await bench({ 'calc.js': CALC, 'test/calc.test.js': TEST(-3) });
  try {
    assert.equal((await b.call('GET', 'tests')).body.need, 'commands');
    assert.equal((await b.call('POST', 'tests', {})).status, 409, 'nothing runs where commands are not allowed');
    b.core.parts.terminal.allow(b.w.id);
    let s = (await b.call('GET', 'tests')).body;
    assert.deepEqual([s.can, s.command, s.last], [true, 'node --test', null]);
    const waits = () => b.core.tools.approvals()[0], ended = async () => { await until(async () => !!(await b.call('GET', 'tests')).body.last?.endedAt, 30_000); return (await b.call('GET', 'tests')).body.last; };

    // No: nothing has run.
    await b.call('POST', 'tests', {}); await until(() => !!waits());
    assert.equal(waits().tool, 'check_project'); assert.match(waits().summary, /rights in "shop": node --test$/);
    assert.equal((await b.call('GET', 'tests')).body.last.state, 'asking');
    assert.equal((await b.call('POST', 'tests', {})).status, 409, 'one at a time');
    b.core.tools.answer(waits().id, false);
    let r = await ended();
    assert.deepEqual([r.state, b.core.parts.terminal.term.list().length], ['refused', 0]);

    await b.call('POST', 'tests', {}); await until(() => !!waits()); b.core.tools.answer(waits().id, true);
    r = await ended();
    assert.deepEqual([r.state, r.passed, r.failed, r.failures.length], ['failed', 1, 1, 1], JSON.stringify(r));
    const f = r.failures[0];
    assert.deepEqual([f.name, f.file, f.line], ['adds negative', 'test/calc.test.js', 5]); assert.match(f.message, /-2 == -3/);
    assert.deepEqual(f.code.find((l: any) => l.here), { n: 5, text: '  assert.equal(add(-1, -1), -3);', here: true });
    assert.ok(r.good.includes('adds') && !r.good.includes('adds negative'));

    // Only what failed, after the repair.
    b.put('test/calc.test.js', TEST(-2));
    await b.call('POST', 'tests', { failed: true }); await until(() => !!waits()); assert.match(waits().summary, /node --test "test\/calc\.test\.js"$/); b.core.tools.answer(waits().id, true);
    r = await ended(); assert.deepEqual([r.state, r.passed, r.failures], ['passed', 2, []]);

    // A file that cannot be read by the program: the reason and the place are told, not only that it failed.
    b.put('calc.js', 'exports.add = (a, b) => a +;\n');
    await b.call('POST', 'tests', {}); await until(() => !!waits()); b.core.tools.answer(waits().id, true);
    r = await ended(); assert.deepEqual([r.state, r.failures[0].file, r.failures[0].line], ['failed', 'calc.js', 1]); assert.match(r.failures[0].message, /^SyntaxError: /);
    b.put('calc.js', CALC);

    // Stop takes the question away too.
    await b.call('POST', 'tests', {}); await until(() => !!waits()); await b.call('POST', 'tests/stop', {});
    r = await ended(); assert.deepEqual([r.state, b.core.tools.approvals().length], ['stopped', 0]);
  } finally { await b.rig.close(); }
});

test('why the tests cannot run is said in plain words', async () => {
  const b = await bench({ 'notes.md': 'hello\n' });
  try {
    b.core.parts.terminal.allow(b.w.id);
    assert.equal((await b.call('GET', 'tests')).body.need, 'tests');
    b.put('package.json', JSON.stringify({ scripts: { test: 'vitest run' }, devDependencies: { vitest: '1' } }));
    const s = (await b.call('GET', 'tests')).body; assert.equal(s.need, 'packages'); assert.match(s.why, /"npm install"/); assert.doesNotMatch(s.why, /check_project|run_command/);
    b.core.workspaces.update(b.w.id, { write: false });
    assert.equal((await b.call('GET', 'tests')).body.need, 'changes');
  } finally { await b.rig.close(); }
});

test('files are listed by name, and names in the code lead to where they are made and used', async () => {
  const b = await bench({ 'calc.js': 'function add(a, b) {\n  return a + b;\n}\nmodule.exports = { add };\n', 'other.js': 'function add() { return 1; }\nadd();\n', 'app.js': 'const { add } = require("./calc.js");\nfunction total() {\n  return add(1, 2);\n}\ntotal();\n', '.env': 'SECRET=hunter2\n', 'node_modules/x/index.js': '' });
  try {
    const { files } = (await b.call('GET', 'files')).body;
    assert.deepEqual(files.map((f: any) => f.path).sort(), ['.env', 'app.js', 'calc.js', 'other.js']);
    assert.deepEqual(files.find((f: any) => f.path === '.env'), { path: '.env', private: true });
    const o = (await b.call('GET', 'outline?path=app.js')).body;
    assert.ok(o.known && o.names.some((n: any) => n.name === 'total' && n.line === 2 && n.kind === 'function'));
    assert.equal((await b.call('GET', 'outline?path=.env')).body.known, false);
    assert.equal((await b.call('GET', 'outline?path=../x')).status, 400);
    // Two things are called "add". Which one is meant depends on where it was pressed.
    const n = (await b.call('GET', 'name?name=add&path=app.js&line=3')).body;
    assert.deepEqual(n.made.map((x: any) => [x.path, x.line, x.text]), [['calc.js', 1, 'function add(a, b) {']]);
    assert.ok(n.uses.some((u: any) => u.path === 'app.js' && u.line === 3 && u.in === 'total' && u.text === 'return add(1, 2);'));
    assert.ok(!n.uses.some((u: any) => u.path === 'other.js'));
    assert.equal((await b.call('GET', 'name?name=a%20b')).status, 400);
    assert.doesNotMatch(JSON.stringify([files, o, n]), /hunter2/);
  } finally { await b.rig.close(); }
});

test('a few letters find the file: its own name counts more than its folders', () => {
  const find = (q: string, ...l: string[]) => rank(q, l.map(text => ({ text }))).map((r: any) => r.item.text);
  assert.deepEqual(find('cart', 'cart/readme.md', 'test/cart.test.js', 'src/my-cart.js', 'src/cart.js', 'src/tax.js'), ['src/cart.js', 'test/cart.test.js', 'src/my-cart.js', 'cart/readme.md']);
  assert.deepEqual(find('wsed', 'src/ui/ws-editor.js', 'docs/words-need.md', 'x.js')[0], 'src/ui/ws-editor.js');
  assert.deepEqual(find('SRC\\Tax', 'src/tax.js'), ['src/tax.js']); assert.deepEqual(find('  ', 'b', 'a'), ['b', 'a']); assert.deepEqual(find('zz', 'a.js'), []);
  assert.deepEqual(fit('ct', 'cat')!.at, [0, 2]); assert.equal(fit('aab', 'ab'), null);
  assert.deepEqual([nameAt('a.total()', 4), nameAt('x = 12', 5), nameAt('a + b', 2)], ['total', '', '']);
  assert.equal(resultWords({ state: 'failed', failed: 1, failures: [] })[0], '1 test failed'); assert.equal(resultWords({ state: 'passed', passed: 3 })[0], 'All 3 tests passed');
  assert.match(fixWords({ name: 'adds', file: 'a.test.js', line: 5, message: '1 == 2\nmore' }), /"adds" \(a\.test\.js, line 5\)\.\nIt says: 1 == 2\n/);
});
