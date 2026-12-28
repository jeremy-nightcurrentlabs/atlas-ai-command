// Looking inside a program while a command runs it: values line by line, and the variables where something was thrown.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { makeRig, tmpDir } from './helpers.ts';
import { beside, parseWatch, tellSeen } from '../src/core/watching.ts';

const PY = ['python3', 'python', 'py'].find(p => { try { return /Python 3/.test(execFileSync(p, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return false; } });

async function bench(files: Record<string, string>, folder = 'look inside') {
  delete process.env.NODE_TEST_CONTEXT;
  const rig = await makeRig({ delay: 5 }), dir = path.join(tmpDir('watching'), folder);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  const w = rig.core.workspaces.add(dir, true, 'shop'); rig.core.parts.terminal.allow(w.id);
  const asked: any[] = [];
  rig.core.tools.on('ask', (id: string) => { asked.push(rig.core.tools.approvals().find((a: any) => a.id === id)); setImmediate(() => rig.core.tools.answer(id, true)); });
  let n = 0;
  const use = (name: string, args: any) => rig.core.tools.call({ id: String(++n), name, args }, { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: w.id } as any);
  return { rig, dir, asked, use };
}

test('what is to be watched is read from one line of text, and a bad one says how to write it', () => {
  assert.deepEqual(parseWatch(['src/cart.js:12 total, items.length', './a.py 3: f(x, y), z', 'watch b\\c.ts:7: [a, b]']), [
    { file: 'src/cart.js', line: 12, list: ['total', 'items.length'] }, { file: 'a.py', line: 3, list: ['f(x, y)', 'z'] }, { file: 'b/c.ts', line: 7, list: ['[a, b]'] }]);
  assert.deepEqual(parseWatch(undefined), []);
  assert.throws(() => parseWatch(['total']), /names a file, a line and the values/);
});

test('a loop that ran many times is shown by its beginning and its end', () => {
  const raw = Array.from({ length: 30 }, (_, i) => JSON.stringify({ at: 0, hit: i + 1, values: [['i', String(i)]] })).join('\n') + '\n{"at":0,"count":30}\n{"half';
  const t = tellSeen(raw, parseWatch(['a.js:2 i']));
  assert.match(t, /\(30 times\)/); assert.match(t, /  12\. i = 11\n  \.\.\.\n  28\. i = 27/); assert.doesNotMatch(t, /  13\. /);
});

test('Node: values at a line each time it runs, a value that is not there, and a line that never ran', async () => {
  const b = await bench({ 'src/sum.js': 'export function sum(list) {\n  let total = 0;\n  for (const x of list) {\n    total += x.n;\n  }\n  return total;\n}\nexport function other() {\n  return 1;\n}\n', 'main.js': 'import { sum } from "./src/sum.js";\nconsole.log("sum is " + sum([{ n: 2 }, { n: 5 }]));\n', 'package.json': '{"type":"module"}' });
  try {
    const r = await b.use('run_command', { command: 'node main.js', watch: ['src/sum.js:4 total, x, nope.a', 'src/sum.js:9 1'] });
    assert.equal(r.ok, true, r.text);
    assert.match(r.text, /sum is 7/);
    assert.match(r.text, /WATCH src\/sum\.js:4, just before this line ran \(2 times\):\n  1\. total = 0; x = \{ n: 2 \}; nope\.a = \(not there: nope is not defined\)\n  2\. total = 2; x = \{ n: 5 \}/);
    assert.match(r.text, /WATCH src\/sum\.js:9: this line never ran/);
    assert.match(b.asked[0].summary, /look inside at: src\/sum\.js:4 total, x, nope\.a/, 'the owner sees what is worked out inside the program');
    assert.equal(fs.readdirSync(b.dir).sort().join(), 'main.js,package.json,src', 'nothing is left in the project');
  } finally { await b.rig.close(); }
});

test('Node: the variables where a test failed come with the failure, in a file of TypeScript and through node --test', async () => {
  const b = await bench({ 'src/price.ts': 'export function price(items: { n: number, each: number }[]): number {\n  const first = items[0], extra: any = undefined;\n  return first.n * extra.each;\n}\n',
    'test/price.test.ts': 'import test from "node:test";\nimport { price } from "../src/price.ts";\ntest("price", () => { price([{ n: 3, each: 4 }]); });\n', 'package.json': '{"type":"module","scripts":{"test":"node --test"}}' });
  try {
    const all = await b.use('check_project', {}); assert.match(all.text, /1 test FAILED[^]*src\/price\.ts:3\)/); assert.doesNotMatch(all.text, /THROWN/);
    const r = await b.use('check_project', { failed: true, watch: ['src/price.ts:3 first.n'] });
    assert.match(r.text, /WATCH src\/price\.ts:3, just before this line ran \(once\):\n  1\. first\.n = 3/);
    assert.match(r.text, /THROWN src\/price\.ts:3 in price: TypeError: Cannot read properties of undefined.*\n  the variables at that moment: .*first = \{ n: 3, each: 4 \}/);
    assert.match(r.text, /called by: .*test\/price\.test\.ts:3/);
    const bad = await b.use('check_project', { watch: ['total'] }); assert.equal(bad.ok, false); assert.match(bad.text, /names a file, a line/);
  } finally { await b.rig.close(); }
});

test('Python: values at a line, and the variables where it failed', { skip: !PY && 'no Python here' }, async () => {
  const b = await bench({ 'shop/cart.py': 'def total(items):\n    t = 0\n    for i in items:\n        t += i["n"]\n    return t / len(items)\n', 'main.py': 'from shop.cart import total\nprint(total([{"n": 2}, {"n": 4}]))\ntotal([])\n' });
  try {
    const r = await b.use('run_command', { command: `${PY} main.py`, watch: ['shop/cart.py:4 t, i["n"], zz'] });
    assert.match(r.text, /WATCH shop\/cart\.py:4, just before this line ran \(2 times\):\n  1\. t = 0; i\["n"\] = 2; zz = \(not there: .*\)\n  2\. t = 2; i\["n"\] = 4/);
    assert.match(r.text, /THROWN shop\/cart\.py:5 in total: ZeroDivisionError: division by zero\n  the variables at that moment: items = \[\]; t = 0\n  called by: <module> at main\.py:3/);
  } finally { await b.rig.close(); }
});

test('Node: the helper and a program beside it load without a look at the folders above them, which reduced rights on Windows refuse', () => {
  // A folder reached through a link shows it: Node only learns the real address when it looks at the folders above.
  const real = tmpDir('beside'), link = path.join(tmpDir('beside-link'), 'here'), b = beside(real, []); fs.symlinkSync(real, link, 'junction');
  for (const [f, text] of Object.entries(b.files)) fs.writeFileSync(path.join(real, f), text);
  fs.writeFileSync(path.join(real, 'main.mjs'), 'console.log(import.meta.url); const total = 3; throw new Error("stop " + total);');
  const env = b.env(link, { ...process.env } as Record<string, string>); assert.doesNotMatch(env.NODE_OPTIONS, /watch\.mjs|file:/);
  const r = spawnSync(process.execPath, ['--preserve-symlinks-main', path.join(link, 'main.mjs')], { env, encoding: 'utf8' });
  assert.match(r.stdout, /\/here\/main\.mjs/); assert.match(r.stderr, /stop 3/); assert.doesNotMatch(r.stderr, /watch\.mjs|data:/);
});
