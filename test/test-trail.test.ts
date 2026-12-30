// Tests that failed in an answer are followed: one that fails again and again is told with what was tried, and one that is taken away is not forgotten.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Trail, mereTry } from '../src/core/test-trail.ts';
import { read, testsIn, type Look } from '../src/core/checks.ts';

const project = (files: Record<string, string>): Look => ({
  names(dir) { const out = new Map<string, boolean>(); for (const f of Object.keys(files)) if (!dir || f.startsWith(`${dir}/`)) { const [first, ...rest] = (dir ? f.slice(dir.length + 1) : f).split('/'); out.set(first, rest.length > 0); } return [...out].map(([name, isDir]) => ({ name, dir: isDir })); },
  text: f => files[f] ?? '',
});
const T = (...names: string[]) => names.map(n => `test('${n}', () => {});`).join('\n');
const fail = (...names: string[]) => ({ failures: names.map(name => ({ name, file: 'test/a.test.js', line: 3, message: 'no' })), out: '', all: false });

test('the same failure three times, with a change before each run: it hears what it tried, and that only the test was changed', () => {
  const look = project({ 'test/a.test.js': T('sorts by name', 'adds') }), t = new Trail();
  assert.equal(t.ran(fail('sorts by name'), look), '');
  assert.equal(t.ran(fail('sorts by name'), look), '', 'run again without a change: not a try');
  t.changed('test/a.test.js', '3'); assert.equal(t.ran(fail('sorts by name'), look), '');
  t.changed('test/a.test.js', '7'); const said = t.ran(fail('sorts by name'), look);
  assert.match(said, /"sorts by name" has now failed 3 times in a row/); assert.match(said, /- test\/a\.test\.js: changed 2 times, at line 3, 7/);
  assert.match(said, /none in the code they test/); assert.match(said, /only the test's own \(test\/a\.test\.js:3\)/); assert.match(said, /the test is wrong: correct it once, and say so/);
  t.changed('src/a.js', '1'); assert.equal(t.ran(fail('sorts by name'), look), '', 'not said every time');
  t.changed('src/a.js', '1'); assert.doesNotMatch(t.ran({ failures: [{ name: 'sorts by name', message: 'no', code: { file: 'src/a.js', line: 9 } }], out: '', all: false }, look), /none in the code/);
});

test('a change that cured another test is a way forward, and a test that passed begins anew', () => {
  const look = project({ 'test/a.test.js': T('one', 'two') }), t = new Trail(), again = (r: any) => { t.changed('src/a.js', '1'); return t.ran(r, look); };
  t.ran(fail('one', 'two'), look); again(fail('one', 'two'));
  assert.equal(again({ ...fail('one'), out: '✔ two (1ms)' }), '');
  assert.equal(again(fail('one')), ''); assert.match(again(fail('one')), /failed 3 times/);
  again({ ...fail(), out: '✔ one (1ms)' }); assert.equal(again(fail('one')), '');
});

test('a failing test that is taken away or skipped is not forgotten; one that passed, moved, got a new name or was only a try is', () => {
  const files: Record<string, string> = { 'test/a.test.js': T('sorts by name', 'adds two numbers') }, look = project(files), t = new Trail();
  t.ran({ ...fail('sorts by name', 'adds two numbers'), all: true }, look); assert.equal(t.lost(look), '');
  files['test/a.test.js'] = T('sorts by name'); assert.match(t.lost(look), /^A test that failed when it last ran is no longer there.*"adds two numbers"/); assert.equal(t.lost(look), '', 'said once');
  files['test/a.test.js'] = `${T('adds two numbers')}\ntest.skip('sorts by name', () => {});`; assert.match(t.lost(look), /"sorts by name"/); assert.deepEqual(t.gone(look), ['sorts by name']);
  files['test/a.test.js'] = T('adds two numbers'); files['test/b.test.js'] = T('sorts by name'); assert.deepEqual(t.gone(look), [], 'it went to another file');
  files['test/b.test.js'] = T('sorts people by their name'); assert.deepEqual(t.gone(look), [], 'a new name');
  t.ran({ ...fail(), out: '✔ sorts people by their name (1ms)\n✔ adds two numbers (1ms)' }, look); delete files['test/a.test.js']; delete files['test/b.test.js']; assert.deepEqual(t.gone(look), [], 'they had passed');
  files['test/debug.test.js'] = T('look at it'); t.ran(fail('look at it'), look); delete files['test/debug.test.js']; assert.deepEqual(t.gone(look), []);
  // A name the program puts together cannot be found in the file, so nothing is said about it.
  files['test/c.test.js'] = 'for (const n of [1, 2]) test(`row ${n}`, () => {});'; t.ran(fail('row 1'), look); delete files['test/c.test.js']; assert.deepEqual(t.gone(look), []);
});

test('a test program that does not name what passed: a whole run without the failure cures it, unless a file could not be loaded', () => {
  const py = 'import unittest\nclass A(unittest.TestCase):\n  def test_add(self): pass\n', files: Record<string, string> = { 'tests/test_a.py': py }, look = project(files), one = { failures: [{ name: 'A.test_add', message: 'no' }], out: '', all: true };
  for (const [bad, cured] of [[[], true], [[{ name: 'tests/test_a.py', message: 'SyntaxError' }], false], [[{ name: 'test_a', message: 'ImportError' }], false]] as const) {
    const t = new Trail(); t.ran(one, look); t.ran({ failures: [...bad], failed: bad.length, out: '', all: true }, look);
    files['tests/test_a.py'] = ''; assert.equal(t.gone(look).includes('A.test_add'), !cured, JSON.stringify(bad)); files['tests/test_a.py'] = py;
  }
});

test('which tests a file has, which files are only a try, and the first line of the code in a failure', () => {
  assert.deepEqual(testsIn(`test('a', f);\n// test('b', f);\n  it.only("c", f); xit('d', f); test.todo('e');\n@unittest.skip("x")\ndef test_f(self):\ndef test_g(self):`), ['a', 'c', 'test_g']);
  for (const f of ['test/debug.test.js', 'test/_probe.mjs', 'test/debug2.mjs', 'test/heap-debug.js', 'tests/test_scratch.py']) assert.ok(mereTry(f), f);
  for (const f of ['test/queue.test.js', 'test/checkout.test.js', 'tests/test_temperature.py', 'test/template.test.js', 'test/trials.test.js']) assert.ok(!mereTry(f), f);
  const out = 'ℹ tests 1\nℹ pass 0\nℹ fail 1\n\n✖ failing tests:\n\ntest at test/a.test.js:3:1\n✖ adds (1ms)\n  TypeError: x\n      at Object.<anonymous> (/p/test/a.test.js:4:2)\n      at sum (/p/src/a.js:9:5)\n      at Test.run (node:internal/test_runner/test:1453:7)\n';
  const f = read(out, '/p').failures[0]; assert.deepEqual([f.file, f.line, f.code], ['test/a.test.js', 4, { file: 'src/a.js', line: 9 }]);
});
