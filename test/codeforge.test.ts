// CodeForge in the place of the retry loop: what it may touch, what is left when it fails, and when the usual loop does the work.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, tmpDir } from './helpers.ts';
import { offerOf } from '../src/core/blind.ts';
import { part, rowsOf, type Trial } from '../src/core/parts/codeforge.ts';
import { fair, paramsOf, reaches, seenIn, targetsOf } from '../src/core/second-look.ts';
import { look } from '../tools/codeforge.ts';

const TEST = 'const test = require("node:test"), assert = require("node:assert");\nconst { slug } = require("../slug.js");\ntest("slug", () => { assert.equal(slug("A b"), "a-b"); });\ntest("every space", () => { assert.equal(slug("a b c"), "a-b-c"); });\n';
const START = 'exports.slug = s => s;\n', HALF = 'exports.slug = s => s.toLowerCase().replace(" ", "-");\n', GOOD = 'exports.slug = s => s.toLowerCase().replace(/ /g, "-");\n';
const block = (code: string, file = 'slug.js') => `@@ ${file}\n${code}@@ end`;

async function bench(files: Record<string, string>) {
  delete process.env.NODE_TEST_CONTEXT;
  const rig = await makeRig({ delay: 5 }), core = rig.core, dir = tmpDir('codeforge project');
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
  const w = core.workspaces.add(dir, true, 'slugs'); core.parts.terminal.allow(w.id); core.store.setSetting('codeforge.runtime', true);
  const b = { rig, core, dir, w, asked: 0, repairs: [] as any[][], seconds: [] as string[], answers: [] as any[], onRepair: undefined as (() => void) | undefined, read: (f = 'slug.js') => fs.readFileSync(path.join(dir, f), 'utf8') };
  core.tools.on('ask', (id: string) => { b.asked++; setImmediate(() => core.tools.answer(id, true, false, true)); }); core.tools.setPolicy('write_file', 'allow');
  const id = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2']), ctx: 32_768 } }).row.id; let steps: any[] = [], n = 0;
  (core.brains.get(id) as any).chat = async (req: any, ctx: any) => {
    if (/^Solve the request independently|^Choose from the request alone/.test(req.messages[0].content)) { b.seconds.push(req.messages[0].content); assert.equal(req.tools, undefined, 'no tools'); const a: any = b.answers.shift() ?? '[]'; ctx.onDelta(typeof a === 'function' ? a(req.messages[0].content) : a); return; }
    if (/^Repair the editable files/.test(req.messages[0].content)) { b.repairs.push(req.messages); assert.equal(req.tools, undefined, 'no tools'); b.onRepair?.(); ctx.onDelta(b.answers.shift() ?? 'I do not know.'); return; }
    if (/tests for code you have not seen/.test(req.messages[0].content)) { ctx.onDelta('NOTHING TO TEST'); return; }
    const s = steps.length > 1 ? steps.shift() : steps[0]; if (typeof s === 'string') ctx.onDelta(s); else ctx.onToolCalls([{ id: `s${++n}`, name: s[0], args: s[1] }]);
  };
  const run = async (l: any[], answers: any[], more: any = {}) => {
    steps = l; b.repairs = []; b.seconds = []; b.answers = answers;
    const j: any = await finished(core, core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content: 'slug should give lower case, with a dash for every space' }], tools: true, workspaceId: w.id, space: 'workspace', codeforge: true, ...more }).id, 60_000);
    assert.equal(j.result, 'ok', j.detail); return { j, back: j.messages.filter((m: any) => m.own && /^\[Atlas\]/.test(m.content) && !/without adding one/.test(m.content)).map((m: any) => m.content) as string[] };
  };
  return Object.assign(b, { run });
}
const write = (content: string, file = 'slug.js') => ['write_file', { path: file, content }];

test('the rows of a run: names stay the same, and a test that did not run has not passed', () => {
  const t = (o: Partial<Trial>): Trial => ({ res: null, ok: false, text: 'It broke.', seen: '', places: [], ...o }), res = (passed: number, ...names: string[]) => ({ runner: 'node', found: true, passed, failed: names.length, failures: names.map(name => ({ name, file: 'a.test.js', message: 'no' })) });
  const known = new Set<string>(), was = { most: 0 }, of = (x: Trial) => Object.fromEntries(rowsOf(x, known, was).map(r => [r.id, r.pass]));
  assert.deepEqual(of(t({ res: res(1, 'one', 'one') })), { 'a.test.js: one': false, 'a.test.js: one (2)': false, 'every test of the project runs': true });
  assert.deepEqual(of(t({ res: res(2, 'one') })), { 'a.test.js: one': false, 'a.test.js: one (2)': true, 'every test of the project runs': true });
  assert.deepEqual(of(t({ res: res(0, 'a.test.js') })), { 'a.test.js: a.test.js': false, 'a.test.js: one': false, 'a.test.js: one (2)': false, 'every test of the project runs': false }, 'a file that does not load');
  assert.deepEqual(Object.values(of(t({}))), [false, false, false, false], 'no result at all');
  assert.ok(Object.values(of(t({ ok: true, res: res(3) }))).every(Boolean));
});

test('it repairs what the tests found, the model is told, and the whole answer can be undone', async () => {
  const b = await bench({ 'slug.js': START.replaceAll('\n', '\r\n'), 'test/slug.test.js': TEST });
  try {
    const { j, back } = await b.run([write(HALF.replaceAll('\n', '\r\n')), ['check_project', {}], 'Done.', 'It works now.'], ['@@ slug.js\nexports.slug = (((;\n@@ end', `The second space was missed.\n${block(GOOD)}`]);
    assert.equal(b.read(), GOOD.replaceAll('\n', '\r\n'), 'with the line ends it had'); assert.equal(j.partial, 'It works now.');
    assert.equal(b.repairs.length, 2); const told = JSON.stringify(b.repairs[0]); assert.match(told, /every space/); assert.match(told, /exports\.slug = s => s;/, 'how it was'); assert.match(told, /replace\(\\?\\?"/, 'the version of the model'); assert.match(told, /Read-only context/);
    assert.equal(back.length, 1); assert.match(back[0], /all tests pass now\. It changed: slug\.js\./);
    assert.ok(j.notes.includes('CodeForge repaired what the tests found')); assert.ok(j.notes.includes('all tests of the project passed after the last change'), String(j.notes));
    assert.deepEqual(j.helpers.map((h: any) => h.role), ['repairer', 'repairer', 'tester']); assert.equal(b.asked, 1, 'only the first run of the tests was asked about');
    assert.deepEqual(fs.readdirSync(b.dir).sort(), ['slug.js', 'test']);
    b.core.answers.undo(j.id, b.w.id); assert.equal(b.read(), START.replaceAll('\n', '\r\n'), 'Undo goes back to before the answer');
  } finally { await b.rig.close(); }
});

test('without a repair the files are as the model left them, and nothing tries again', async () => {
  const b = await bench({ 'slug.js': START, 'test/slug.test.js': TEST });
  try {
    let r = await b.run([write(HALF), ['check_project', {}], 'Done.'], [block('exports.slug = () => "";\n'), block('exports.slug = () => "x";\n'), block('exports.slug = () => "y";\n')]);
    assert.equal(b.read(), HALF); assert.equal(b.repairs.length, 3); assert.equal(r.back.length, 0, 'the usual loop stays out of it'); assert.equal(r.j.partial, 'Done.');
    assert.ok(r.j.notes.includes('CodeForge could not repair what the tests found')); assert.ok(r.j.notes.includes('some tests of the project still fail'), String(r.j.notes));
    // Somebody else saves the file while it is at work: that is kept.
    fs.writeFileSync(path.join(b.dir, 'slug.js'), START); b.onRepair = () => fs.writeFileSync(path.join(b.dir, 'slug.js'), '// mine\n');
    r = await b.run([write(HALF), ['check_project', {}], 'Done.'], [block(GOOD)]); assert.equal(b.read(), '// mine\n'); assert.equal(r.back.length, 0);
  } finally { await b.rig.close(); }
});

test('stopped in the middle, the files are put back', async () => {
  const b = await bench({ 'slug.js': START, 'test/slug.test.js': TEST });
  try {
    b.onRepair = () => { if (b.repairs.length === 2) { const j: any = [...b.core.jobs.live.values()].find((x: any) => !x.helperOf); void b.core.jobs.stopJob(j.id); } };
    const { j, back } = await b.run([write(HALF), ['check_project', {}], 'Done.'], [block('exports.slug = () => "";\n'), block(GOOD)]);
    assert.equal(b.read(), HALF); assert.equal(b.repairs.length, 2); assert.equal(back.length, 0); assert.ok(!j.notes.some((n: string) => /CodeForge/.test(n)));
    assert.deepEqual(fs.readdirSync(path.join(b.core.paths.root, 'codeforge')), [], 'no note is left');
  } finally { await b.rig.close(); }
});

test('new files, and work it does not take: then the usual loop does it', async () => {
  const b = await bench({ 'package.json': '{ "name": "x" }\n', 'test/slug.test.js': TEST });
  try {
    let r = await b.run([write(HALF), ['check_project', {}], 'Done.', 'It works now.'], [block(GOOD)]);
    assert.equal(b.read(), GOOD); assert.equal(r.back.length, 1);
    // Something in the file looks like a password.
    r = await b.run([write(`const password = 'abc';\n${HALF}`), ['check_project', {}], 'Done.', write(GOOD), 'Repaired.'], []);
    assert.equal(b.repairs.length, 0); assert.equal(b.read(), GOOD); assert.match(r.back[0], /The work is not finished/); assert.ok(r.j.notes.includes('CodeForge could not take this one, so Atlas repaired it in its own way'));
    // Off: it is never asked.
    r = await b.run([write(HALF), ['check_project', {}], 'Done.', write(GOOD), 'Repaired.'], [], { codeforge: false });
    assert.equal(b.repairs.length, 0); assert.match(r.back[0], /The work is not finished/); assert.ok(!r.j.notes?.some((n: string) => /CodeForge/.test(n)));
  } finally { await b.rig.close(); }
});

test('the PC went off during a try: the next start puts the files back, but not what somebody changed since', async () => {
  const b = await bench({ 'slug.js': 'a try\n', 'extra.js': 'new in the try\n', 'other.js': 'mine\n' });
  try {
    const dir = path.join(b.core.paths.root, 'codeforge'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'x.json'), JSON.stringify({ id: b.w.id, draft: { 'slug.js': HALF, 'other.js': 'theirs\n' }, crlf: ['slug.js'], from: { 'slug.js': HALF, 'other.js': 'theirs\n' }, to: { 'slug.js': 'a try\n', 'extra.js': 'new in the try\n', 'other.js': 'a try too\n' } }));
    part.install({ core: b.core, routes: {} } as any);
    assert.equal(b.read(), HALF.replaceAll('\n', '\r\n')); assert.equal(b.read('other.js'), 'mine\n'); assert.ok(!fs.existsSync(path.join(b.dir, 'extra.js'))); assert.deepEqual(fs.readdirSync(dir), []);
  } finally { await b.rig.close(); }
});

test('a model that is stuck gets help in the middle of its work, once', async () => {
  const b = await bench({ 'slug.js': START, 'test/slug.test.js': TEST });
  try {
    const go = [write(HALF), ['check_project', {}], write(`// 2\n${HALF}`), ['check_project', {}], write(`// 3\n${HALF}`), ['check_project', {}]];
    let r = await b.run([...go, 'It works.'], [block(GOOD)]);
    const said = () => r.j.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content);
    assert.equal(b.read(), GOOD); assert.equal(b.repairs.length, 1); assert.match(said().at(-1), /^The same tests failed several times in a row.*ALL TESTS PASS now\. It changed: slug\.js/s); assert.equal(r.back.length, 0);
    // Without success it goes on by itself, and the person is not told of a failure that did not last.
    fs.writeFileSync(path.join(b.dir, 'slug.js'), START);
    r = await b.run([...go, write(GOOD), ['check_project', {}], 'It works.'], ['no idea', 'no idea', 'no idea']);
    assert.equal(b.read(), GOOD); assert.match(said()[5], /RESULT: 1 test FAILED/); assert.ok(!r.j.notes.some((n: string) => /CodeForge/.test(n)), String(r.j.notes)); assert.equal(r.back.length, 0);
    // The switch of the whole runtime off: never, also when the brain's own switch is still on.
    b.core.store.setSetting('codeforge.runtime', false); fs.writeFileSync(path.join(b.dir, 'slug.js'), START);
    r = await b.run([...go, write(GOOD), ['check_project', {}], 'It works.'], []); assert.equal(b.repairs.length, 0); assert.equal(b.read(), GOOD);
    b.core.store.setSetting('codeforge.runtime', true);
    // Off: never.
    fs.writeFileSync(path.join(b.dir, 'slug.js'), START);
    r = await b.run([...go, write(GOOD), ['check_project', {}], 'It works.'], [], { codeforge: false }); assert.equal(b.repairs.length, 0); assert.equal(b.read(), GOOD);
  } finally { await b.rig.close(); }
});

test('every part of CodeForge is off at first and has a switch of its own', async () => {
  const rig = await makeRig();
  try {
    const call = async (method: string, body?: unknown) => { const r = await fetch(`${rig.core.url}/api/codeforge`, { method, headers: { Authorization: `Bearer ${rig.core.token}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
    assert.deepEqual((await call('GET')).body.on, { runtime: false, second: false, adapters: false, benchmarks: false });
    assert.deepEqual((await call('POST', { adapters: true })).body.on, { runtime: false, second: false, adapters: true, benchmarks: false });
    // The Workspace reads it here to show its switch.
    const live: any = await (await fetch(`${rig.core.url}/api/state`, { headers: { Authorization: `Bearer ${rig.core.token}` } })).json(); assert.equal(live.parts.codeforge.on.adapters, true); assert.match(fs.readFileSync(path.join(import.meta.dirname, '../src/ui/workspace.js'), 'utf8'), /live\.state\?\.parts\?\.codeforge\?\.on\?\.runtime/);
    for (const bad of [{}, { training: true }, { runtime: 'yes' }, []]) assert.equal((await call('POST', bad)).status, 400);
    assert.equal(rig.core.parts.codeforge.on('adapters'), true); assert.equal(rig.core.parts.codeforge.on('runtime'), false);
  } finally { await rig.close(); }
});

const call = async (b: any, way: string, answer: string) => { const r = await fetch(`${b.core.url}/api/codeforge/advice${way === 'GET' ? `?answer=${answer}` : ''}`, { method: way, headers: { Authorization: `Bearer ${b.core.token}`, 'Content-Type': 'application/json' }, body: way === 'GET' ? undefined : JSON.stringify({ answer }) }); return { status: r.status, body: await r.json() as any }; };
/** The judge's answer: the choice where this value stands. */
const picks = (value: string) => (asked: string) => { const { tasks } = JSON.parse(asked.split('\n').at(-1)!); return JSON.stringify(tasks.map((t: any) => ({ index: t.index, choice: t.choices.A === value ? 'A' : 'B', rule: 1 }))); };
const SOFT = TEST.replace(/test\("every space".*\n/, ''), PROBES = 'INPUTS\n[{"path":"slug.js","fn":"slug","args":["a b c"]},{"path":"slug.js","fn":"slug","args":["X"]}]';

test('the second look: another version is shown, and written only when the person uses it', async () => {
  const b = await bench({ 'package.json': '{ "name": "x" }\n', 'test/slug.test.js': SOFT });
  try {
    // Off at first, also with the runtime on.
    let r = await b.run([write(HALF), ['check_project', {}], 'Done.'], [`${PROBES}\n${block(GOOD)}`, picks('a-b-c')]); assert.equal(b.seconds.length, 0); assert.equal(r.j.advice, undefined);
    b.core.store.setSetting('codeforge.second', true);
    r = await b.run([write(`// again\n${HALF}`), ['check_project', {}], 'Done.'], [`${PROBES}\n${block(GOOD)}`, picks('a-b-c')]); assert.equal(b.seconds.length, 0, 'the file was there before this answer, so it is not taken');
    fs.rmSync(path.join(b.dir, 'slug.js'));
    r = await b.run([write(HALF.replaceAll('\n', '\r\n')), ['check_project', {}], 'Done.'], [`${PROBES}\n${block(GOOD)}`, picks('a-b-c')]);
    assert.equal(b.seconds.length, 2); assert.ok(!b.seconds[0].includes('toLowerCase'), 'the first version is not shown to the model'); assert.ok(!b.seconds[1].includes('toLowerCase'));
    assert.equal(b.read(), HALF.replaceAll('\n', '\r\n'), 'nothing is written by itself'); assert.equal(r.j.partial, 'Done.'); assert.equal(r.back.length, 0); assert.equal(r.j.advice, true);
    const seen = await call(b, 'GET', r.j.id); assert.equal(seen.status, 200); assert.equal(seen.body.now, true); assert.equal(seen.body.used, false);
    assert.deepEqual(seen.body.files, [{ path: 'slug.js', before: HALF, after: GOOD }]); assert.deepEqual(seen.body.calls, [{ call: 'slug("a b c")', now: '"a-b c"', then: '"a-b-c"' }]);
    // The files changed meanwhile: it is refused, and nothing is touched.
    fs.writeFileSync(path.join(b.dir, 'slug.js'), '// mine\n'); assert.equal((await call(b, 'POST', r.j.id)).status, 409); assert.equal(b.read(), '// mine\n'); assert.equal((await call(b, 'GET', r.j.id)).body.now, false);
    fs.writeFileSync(path.join(b.dir, 'slug.js'), HALF.replaceAll('\n', '\r\n'));
    assert.deepEqual((await call(b, 'POST', r.j.id)).body, { files: ['slug.js'] }); assert.equal(b.read(), GOOD.replaceAll('\n', '\r\n')); assert.equal((await call(b, 'POST', r.j.id)).status, 409, 'only once');
    b.core.answers.undo(r.j.id, b.w.id); assert.ok(!fs.existsSync(path.join(b.dir, 'slug.js')), 'Undo takes back all of it'); assert.equal((await call(b, 'GET', 'nothing')).status, 404);
    assert.deepEqual(fs.readdirSync(path.join(b.core.paths.root, 'codeforge')), []);
  } finally { await b.rig.close(); }
});

test('the second look offers nothing when the first version is as good, when tests fail with the other one, or when something is missing in it', async () => {
  const b = await bench({ 'package.json': '{ "name": "x" }\n', 'test/slug.test.js': SOFT }); b.core.store.setSetting('codeforge.second', true);
  const go = async (mine: string, answers: any[]) => { fs.rmSync(path.join(b.dir, 'slug.js'), { force: true }); const { j } = await b.run([write(mine), ['check_project', {}], 'Done.'], answers); assert.equal(j.advice, undefined); assert.equal(b.read(), mine); assert.equal((await call(b, 'GET', j.id)).status, 404); return j; };
  try {
    let j = await go(GOOD, [`${PROBES}\n${block(HALF)}`, picks('a-b-c')]); assert.equal(b.seconds.length, 2); assert.ok(j.notes.includes('CodeForge solved this a second time and found no reason to change it'), String(j.notes));
    j = await go(HALF, [`${PROBES}\n${block('exports.slug = () => "";\n')}`]); assert.equal(b.seconds.length, 1); assert.ok(!j.notes.some((n: string) => /CodeForge/.test(n)));
    await go(`${HALF}exports.more = () => 1;\n`, [`${PROBES}\n${block(GOOD)}`, picks('a-b-c')]); assert.equal(b.seconds.length, 2, 'more() is missing in it');
    await go(`const fs = require('fs');\n${HALF}`, []); assert.equal(b.seconds.length, 0, 'code that works with files is not called with made-up values');
    await go(HALF, ['no idea']); assert.equal(b.seconds.length, 1);
  } finally { await b.rig.close(); }
});

test('what the second look may call', () => {
  assert.deepEqual(paramsOf('export function f(a, b: Map<string, number>, c: (x: number) => void)'), ['a', 'b', 'c']); assert.deepEqual(paramsOf('def f()'), []);
  for (const s of ['function f(a = 1)', 'function f(a?: string)', 'function f({ a })', 'function f(...a)', 'def f(*a)', 'const f', 'function f(a']) assert.equal(paramsOf(s), undefined, s);
  const offer = offerOf('a.js', 'export function add(a, b) {\n  return a + b;\n}\nexport class Box {\n  put(x) {}\n}\nexport const LIST = [1];\n')!; assert.deepEqual(targetsOf([offer]), [{ path: 'a.js', fn: 'add', params: ['a', 'b'] }]);
  for (const s of ["import fs from 'node:fs';", "const { rm } = require('fs/promises');", "import x from 'left-pad';", 'fetch("https://x")', 'process.exit(1)', 'new Function("return 1")', 'await import(name)', 'document.title', "import('child_process')"]) assert.ok(reaches('a.js', s), s);
  for (const s of ["import { a } from './a.js';", "import { inspect } from 'node:util';", 'export const f = x => x.fetched + 1;', 'const processed = 1;']) assert.ok(!reaches('a.js', s), s);
  for (const s of ['import os', 'from pathlib import Path', 'open("x")', 'import re, subprocess']) assert.ok(reaches('a.py', s), s);
  assert.ok(!reaches('a.py', 'import re\nfrom dataclasses import dataclass\n'));
  const t = [{ path: 'a.js', fn: 'add' }]; assert.ok(fair([{ path: 'a.js', fn: 'add', args: [1] }], t)); for (const bad of [[], [{ path: 'b.js', fn: 'add', args: [] }], [{ path: 'a.js', fn: 'rm', args: [] }], [{ path: 'a.js', fn: 'add', args: 'x' }], null]) assert.ok(!fair(bad, t));
  const c = [{ path: 'a.js', fn: 'add', args: [1] }]; assert.deepEqual(seenIn('noise\nM[{"ok":true,"value":2}]M\n', 'M', c), [{ ok: true, value: 2 }]); assert.deepEqual(seenIn('it broke', 'M', c), [{ ok: false }]); assert.deepEqual(seenIn('M[]M', 'M', c), [{ ok: false }]);
});

test('the second look with Python', async () => {
  const T = 'import unittest\nfrom slug import slug\nclass T(unittest.TestCase):\n    def test_one(self):\n        self.assertEqual(slug("A b"), "a-b")\n';
  const half = 'def slug(s):\n    return s.lower().replace(" ", "-", 1)\n', good = 'def slug(s):\n    return s.lower().replace(" ", "-")\n';
  const b = await bench({ 'test_slug.py': T }); b.core.store.setSetting('codeforge.second', true);
  try {
    const { j } = await b.run([write(half, 'slug.py'), ['check_project', {}], 'Done.'], [`${PROBES.replaceAll('.js', '.py')}\n${block(good, 'slug.py')}`, picks('a-b-c')]);
    assert.equal(b.seconds.length, 2); assert.equal(j.advice, true); assert.equal(b.read('slug.py'), half); assert.deepEqual((await call(b, 'GET', j.id)).body.calls, [{ call: 'slug("a b c")', now: '"a-b c"', then: '"a-b-c"' }]);
  } finally { await b.rig.close(); }
});

test('the package lies there whole and as it was handed over', () => {
  const root = path.join(import.meta.dirname, '../src/core/codeforge'), p = look(root); assert.deepEqual(p.problems, []);
  assert.match(fs.readFileSync(path.join(root, '../../../THIRD-PARTY-NOTICES.md'), 'utf8'), new RegExp(`CodeForge ${p.version!.replaceAll('.', '\\.')} `));
  const bad = tmpDir('codeforge package'); fs.cpSync(root, bad, { recursive: true }); fs.appendFileSync(path.join(bad, 'workflow/index.mjs'), "import 'node:child_process';\n"); fs.rmSync(path.join(bad, 'embedded/LICENSE')); fs.writeFileSync(path.join(bad, 'setup.exe'), '');
  assert.equal(look(bad).problems.length, 3, look(bad).problems.join('\n'));
});
