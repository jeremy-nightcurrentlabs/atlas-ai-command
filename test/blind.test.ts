// Tests by a helper that has seen only the request: what it is told, what is taken from its answer, and what happens when they fail.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { makeRig, finished, textCfg, tmpDir } from './helpers.ts';
import { envFor, fileFor, headOf, offerOf, taskFor, testNamed, testsIn } from '../src/core/blind.ts';
import { read } from '../src/core/checks.ts';

const PY = ['python3', 'python', 'py'].find(p => { try { return /Python 3/.test(execFileSync(p, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return false; } });
const names = (f: string, t: string) => offerOf(f, t)?.names.map(x => x.n + (x.of ? `{${x.of.length}}` : '')).join();
test('the names a file offers are found, without what is inside', () => {
  const o = offerOf('src/a.ts', 'export type Item = { n: number };\nexport async function add(a: Item, b = 2): Promise<number> {\n  return a.n + b + hidden();\n}\nfunction hidden() { return 42; }\nexport const twice = (x: number) => x * 2;\nexport class Cart {\n  #list = [];\n  put(i: Item) { this.#list.push(i); }\n  private own() {\n    return 1;\n  }\n}\n')!;
  assert.deepEqual(o.names.map(x => x.s), ['export async function add(a: Item, b = 2): Promise<number>', 'export const twice = (x: number)', 'export class Cart']); assert.deepEqual(o.names[2].of, ['put(i: Item)']); assert.deepEqual(o.types, ['export type Item = { n: number };']);
  const said = taskFor('Add things up', [o], headOf([o]).text); assert.doesNotMatch(said, /42|hidden|a\.n \+|#list/); assert.match(said, /put\(i: Item\)/);
  assert.equal(names('a.js', 'function f(x) { return x; }\nconst g = () => 1;\nmodule.exports = { f, g: g };\n'), 'f,g'); assert.equal(names('a.js', 'exports.add = (a, b) => a + b;\n'), 'add');
  assert.equal(names('a.js', 'export default function price(x) { return x; }\n'), 'price'); assert.equal(names('a.js', 'module.exports = function (x) { return x; };\n'), 'main'); assert.equal(names('a.mjs', 'const a = 1, b = 2;\nexport { a, b as c };\n'), 'a,c');
  assert.equal(names('shop/cart.py', 'class Cart:\n    def __init__(self):\n        pass\n    def total(self):\n        return 0\n    def _x(self):\n        pass\ndef add(a, b):\n    return a\ndef _own():\n    pass\n'), 'Cart{2},add');
  for (const [f, t] of [['test/a.test.js', 'export const a = 1;'], ['a.css', 'a {}'], ['page.js', 'document.title = "x";'], ['a.d.ts', 'export const a: number;']]) assert.equal(offerOf(f, t), null, f);
});

test('the head loads every kind of module, and only tests are taken from an answer', () => {
  const dir = tmpDir('blind'), put = (f: string, t: string) => fs.writeFileSync(path.join(dir, f), t), files: Record<string, string> = { 'a.cjs': 'module.exports = { one: () => 1 };', 'b.mjs': 'export const two = 2;\nexport default function three() { return 3; }', 'c.cjs': 'module.exports = function (x) { return x + 1; };' };
  for (const [f, t] of Object.entries(files)) put(f, t);
  const start = headOf(Object.entries(files).map(([f, t]) => offerOf(f, t)!)).text, body = testsIn("Here:\n```js\nimport test from 'node:test';\ntest('all of them', () => { assert.deepEqual([one(), two, three(), main(4)], [1, 2, 3, 5]); });\n```", false)!;
  assert.doesNotMatch(body, /import/); put('t.mjs', fileFor(start, body, false)); const env: any = { ...process.env, ...envFor(dir, 't.mjs')(dir, {}) }; delete env.NODE_TEST_CONTEXT;
  assert.match(execFileSync(process.execPath, [path.join(dir, 't.mjs')], { env, encoding: 'utf8' }), /pass 1/);
  assert.equal(testsIn('NOTHING TO TEST', false), null); assert.equal(testsIn("```js\ntest('x', async () => { await fetch('http://a'); });\n```", false), null); assert.equal(testsIn("```js\ntest('x', () => { fs.rmSync(process.env.PROJECT_FOLDER); });\n```", false), null);
  // One that must not run is left out alone, a program of the project may be started, and an address on this PC may be asked.
  const some = testsIn("```js\nimport { spawnSync } from 'node:child_process';\nconst run = (...a) => spawnSync(process.execPath, a);\ntest('starts it', () => {\n  assert.equal(run('a.mjs').status, 1);\n});\ntest('ends all', () => {\n  if (one()) {\n    process.exit(1);\n  }\n});\ntest('one line', () => { assert.ok(true); });\ntest('asks it', async () => {\n  const r = await fetch('http://127.0.0.1:' + port);\n  assert.equal(r.status, 200);\n});\ntest('goes out', async () => {\n  await fetch('https://example.com');\n});\nfunction last() { return 1; }\n```", false)!;
  for (const n of ['starts it', 'one line', 'asks it', 'function last', 'const run']) assert.ok(some.includes(n), n); for (const n of ['ends all', 'process.exit', 'goes out']) assert.ok(!some.includes(n), n);
  const py = testsIn('```python\nclass T(unittest.TestCase):\n    def test_a(self):\n        os.system("x")\n\n    def test_b(self):\n        self.assertEqual(1, 1)\n```', true)!; assert.match(py, /test_b/); assert.doesNotMatch(py, /test_a|os\.system/);
  assert.ok(testsIn('```python\nclass T(unittest.TestCase):\n    def test_a(self):\n        self.assertEqual(add(1, 2), 3)\n```', true));
  if (PY) {
    fs.mkdirSync(path.join(dir, 'shop')); put('shop/cart.py', 'def total(items):\n    return sum(items) + 1\n'); const from = headOf([offerOf('shop/cart.py', 'def total(items):\n    return sum(items) + 1\n')!]).text, tests = testsIn('```python\nclass T(unittest.TestCase):\n    def test_sum(self):\n        self.assertEqual(total([1, 2]), 3)\n    def test_none(self):\n        self.assertEqual(total([]), 1)\n```', true)!;
    put('t.py', fileFor(from, tests, true)); const out = spawnSync(PY, [path.join(dir, 't.py')], { env: { ...env, PYTHONDONTWRITEBYTECODE: '1' }, encoding: 'utf8' }), r = read(out.stdout + out.stderr, dir);
    assert.deepEqual([r.found, r.passed, r.failures.map(f => f.name)], [true, 1, ['test_sum']], out.stderr); assert.match(testNamed(tests, 'test_sum', true), /total\(\[1, 2\]\), 3\)$/);
  }
  assert.equal(testNamed("test('a', () => {\n  x();\n});\ntest('b', () => 1);\n", 'a', false), "test('a', () => {\n  x();\n});");
});

const TEST = 'const test = require("node:test"), assert = require("node:assert");\nconst { slug } = require("../slug.js");\ntest("slug", () => { assert.equal(slug("A b"), "a-b"); });\n';
const ONE = 'exports.slug = s => s.toLowerCase().replace(" ", "-");\n', ALL = 'exports.slug = s => s.toLowerCase().replace(/ /g, "-");\n';
const ANSWER = "```js\ntest('every space becomes a dash', () => { assert.equal(slug('A b c'), 'a-b-c'); });\ntest('lower case', () => { assert.equal(slug('AB'), 'ab'); });\n```";
test('what the project\'s own tests let through comes back to the model, and a repair is tried with the same tests', async () => {
  delete process.env.NODE_TEST_CONTEXT;
  const rig = await makeRig({ delay: 5 }), core = rig.core;
  try {
    const dir = tmpDir('blind project'); fs.mkdirSync(path.join(dir, 'test')); fs.writeFileSync(path.join(dir, 'slug.js'), 'exports.slug = s => s;\n'); fs.writeFileSync(path.join(dir, 'test/slug.test.js'), TEST);
    const w = core.workspaces.add(dir, true, 'slugs'); core.parts.terminal.allow(w.id); let asked = 0; core.tools.on('ask', (id: string) => { asked++; setImmediate(() => core.tools.answer(id, true, false, true)); });
    core.store.setSetting('solutions.on', true); assert.equal(core.store.getSetting('tests.fromRequest', false), false, 'off unless the owner wants it'); core.store.setSetting('tests.fromRequest', true);
    core.tools.setPolicy('write_file', 'allow');
    const id = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2']), ctx: 32_768 } }).row.id, seen: any[][] = []; let steps: any[] = [], tester = ANSWER, asks: any[] = [];
    (core.brains.get(id) as any).chat = async (req: any, ctx: any) => {
      if (/tests for code you have not seen/.test(req.messages[0].content)) { asks.push(req); ctx.onDelta(tester); return; }
      seen.push(req.messages); const s = steps.length > 1 ? steps.shift() : steps[0]; if (typeof s === 'string') ctx.onDelta(s); else ctx.onToolCalls([{ id: `s${seen.length}`, name: s[0], args: s[1] }]); };
    const run = async (content: string, l: any[]) => { steps = l; seen.length = 0; asks = []; const j: any = await finished(core, core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content }], tools: true, workspaceId: w.id, space: 'workspace' }).id, 40_000); assert.equal(j.result, 'ok', j.detail); return j; };
    const back = (j: any) => j.messages.filter((m: any) => m.own && /Somebody who has not seen your code/.test(m.content)).map((m: any) => m.content), write = (code: string) => ['write_file', { path: 'slug.js', content: code }], ASK = 'slug should give lower case, with a dash for every space';

    // The first change passes the project's own test and forgets the second space. The helper's test shows it.
    let j = await run(ASK, [write(ONE), ['check_project', {}], 'Done.', 'It needs no more tests.', write(ALL), 'Repaired.']); const questions = asked;
    assert.equal(asks.length, 1, 'one helper'); assert.equal(asks[0].tools, undefined, 'without tools'); const told = JSON.stringify(asks[0].messages);
    assert.match(told, /a dash for every space/); assert.match(told, /exports\.slug = \(?s\)?/); assert.doesNotMatch(told, /toLowerCase|replace\(/, 'it does not see the code');
    assert.equal(back(j).length, 1); assert.match(back(j)[0], /1 passed, 1 failed/); assert.match(back(j)[0], /assert\.equal\(slug\('A b c'\), 'a-b-c'\)/); assert.match(back(j)[0], /Such a test can be wrong/);
    assert.equal(j.partial, 'Repaired.'); assert.ok(j.notes.includes('it also passed tests written from your request alone'), String(j.notes)); assert.deepEqual(j.helpers.map((h: any) => h.role), ['tester']);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['slug.js', 'test'], 'nothing of it lies in the project'); assert.equal(core.parts.solutions.list.all().length, 1);

    // It keeps to its code: told once, not again, and not kept as a solution.
    core.parts.solutions.list.forget(); j = await run(ASK, [write(ONE), 'Done.', 'It needs no more tests.', 'The code is right.']); assert.equal(back(j).length, 1); assert.equal(j.partial, 'The code is right.'); assert.ok(!j.notes?.includes('it also passed tests written from your request alone')); assert.equal(core.parts.solutions.list.all().length, 0);

    // Tests that do not work say nothing. A small wish gets no helper at all.
    tester = "```js\ntest('x', () => { nothing(); });\n```"; j = await run(ASK, [write(ALL), 'Done.']); assert.equal(back(j).length, 0); assert.equal(asks.length, 1);
    j = await run('Rename the title', [write(ONE), 'Done.']); assert.equal(asks.length, 0);
    assert.equal(asked, questions, 'nobody was asked anything more');
  } finally { await rig.close(); }
});
