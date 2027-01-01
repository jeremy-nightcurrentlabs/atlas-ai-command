// The report at the end of an answer: only what was really seen counts, and what is out of date, a part or a mere word is said as such.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, tmpDir } from './helpers.ts';
import { faultsOf } from '../src/core/parts/helpers.ts';
import { counts, reportOf, type ReportLine } from '../src/core/report.ts';
import { checkAtEnd } from '../src/core/flows.ts';
import { Trail } from '../src/core/test-trail.ts';
import type { Ran } from '../src/core/jobs.ts';
import type { Reviewed } from '../src/core/answers.ts';

const files = (...l: string[]): Reviewed[] => l.map(path => ({ path, change: 'changed', state: 'here' }));
const ran = (o: Partial<Ran> = {}): Ran => ({ what: 'tests', command: 'npm test', scope: 'all', state: 'passed', passed: 12, failed: 0, at: 1, ...o });
const texts = (l: ReportLine[]) => l.map(x => x.text);

test('all tests passed: said with their number, and nothing is added', () => {
  const r = reportOf({ ran: [ran()] }, files('a.js'))!;
  assert.deepEqual([r.result, r.head, r.failed, r.unchecked, r.commands], ['checked', 'All 12 tests passed.', [], [], undefined]);
  assert.equal(r.passed[0].command, 'npm test'); assert.equal(reportOf({}, []), null, 'a question that changed nothing has no report');
  assert.equal(reportOf({ ran: [ran({ skipped: 2 })] }, files('a.js'))!.head, '12 tests passed, and 2 were skipped.');
});

test('a part of the tests is called a part, and what is older than the last change is not checked', () => {
  let r = reportOf({ ran: [ran({ scope: 'some', passed: 3, command: 'x' })] }, files('a.js'))!;
  assert.equal(r.result, 'partly'); assert.match(r.head, /^Only some of the tests were run/); assert.deepEqual(texts(r.unchecked), ['Not all tests of the project were run.']);
  r = reportOf({ ran: [ran({ state: 'failed', failed: 2, stale: true, names: ['adds'] }), ran({ scope: 'failed before', at: 2, command: 'x', passed: 2 })] }, files('a.js'))!;
  assert.equal(r.result, 'partly'); assert.match(r.head, /^Only the tests that failed before were run again/); assert.match(texts(r.unchecked)[0], /^All tests: failed before the last change, and not run again since/);
  assert.equal(r.unchecked[0].names, undefined, 'they may pass by now'); assert.equal(r.blocker, undefined);
  r = reportOf({ ran: [ran({ stale: true })] }, files('a.js'))!;
  assert.deepEqual([r.result, r.head, r.passed], ['unchecked', 'Files changed after the last check.', []]);
  r = reportOf({ ran: [ran({ scope: 'some', state: 'failed', failed: 1, stale: true, command: 'x' }), ran({ at: 2 })] }, files('a.js'))!;
  assert.deepEqual([r.result, r.unchecked], ['checked', []], 'a run of all of them says more than an older one of a few');
  r = reportOf({ ran: [ran({ at: 5 })], commandAt: 9 }, files('a.js'))!;
  assert.equal(r.commands, true); assert.match(texts(r.unchecked)[0], /A command ran after the last check/);
  assert.deepEqual([r.result, r.head], ['partly', 'All 12 tests passed. A command ran after that.'], 'nobody knows what it changed');
  r = reportOf({ ran: [ran({ scope: 'some', state: 'failed', failed: 1, passed: undefined, names: ['x'], command: 'x' }), ran({ at: 2 })] }, files('a.js'))!;
  assert.deepEqual([r.result, r.failed, r.blocker], ['checked', [], undefined], 'a wrong command first, or a repair by a command: all of them passed after it');
  r = reportOf({ ran: [ran({ at: 1 }), ran({ scope: 'some', state: 'failed', failed: 1, command: 'x', at: 2 })] }, files('a.js'))!; assert.equal(r.result, 'failed', 'a failure after it stays one');
  r = reportOf({ ran: [ran({ passed: 0, skipped: 2 })] }, files('a.js'))!;
  assert.deepEqual([r.result, r.head, texts(r.unchecked)], ['unchecked', 'Nobody checked this yet.', ['0 tests passed, and 2 were skipped.']]);
});

test('a build or a type check alone never makes the work checked, and a page nobody tried is named', () => {
  let r = reportOf({ ran: [ran({ what: 'build', command: 'npm run build' }), ran({ what: 'types', command: 'tsc' })] }, files('a.ts'))!;
  assert.equal(r.result, 'unchecked'); assert.match(r.head, /Nobody tried the work yet/); assert.deepEqual(texts(r.unchecked), ['No tests were run.']); assert.equal(r.passed.length, 2);
  r = reportOf({}, files('index.html', 'README.md'))!;
  assert.deepEqual([r.result, r.head], ['unchecked', 'Nobody checked this yet.']); assert.deepEqual(r.unchecked.at(-1)!.names, ['index.html']);
  r = reportOf({}, files('README.md'))!; assert.equal(r.result, 'none'); assert.deepEqual(r.unchecked, []);
  assert.deepEqual(['a.js', 'data.json', 'checkout.js', 'notes.md', 'debug.js', 'verify.html'].map(f => counts(f)), [true, true, true, false, false, false]);
  assert.deepEqual(['words.txt', 'requirements.txt', 'LICENSE.txt', 'docs/notes.txt'].map(f => counts(f)), [true, true, false, false]);
});

test('the list: what Atlas tried, what only the model says, what is open and what is older', () => {
  const mine = { what: 'a', done: true, by: 'atlas' as const, seen: 'x', check: { page: 'i.html', steps: [], expect: [] } }, page = (o = {}) => ran({ what: 'page', command: 'i.html', passed: 1, failed: 0, ...o });
  let r = reportOf({ plan: [mine], ran: [page()] }, files('i.html'))!;
  assert.deepEqual([r.result, r.head], ['checked', 'Everything on the list works on the page. Atlas tried it.']); assert.deepEqual(texts(r.unchecked), ['No tests were run.']);
  r = reportOf({ plan: [mine, { ...mine, what: 'b' }, { what: 'c', done: true, seen: 'read' }], ran: [page()] }, files('i.html'))!;
  assert.equal(r.result, 'partly'); assert.ok(texts(r.unchecked).some(t => /^Worked before the last change, and not tried again since: 1 of 3 on the list/.test(t))); assert.ok(texts(r.unchecked).some(t => /^Only the model says/.test(t)));
  r = reportOf({ plan: [mine, { what: 'b', done: false }], ran: [page()] }, files('i.html'))!; assert.deepEqual([r.result, r.head], ['open', 'Not confirmed: 1 of 2 on the list.']);
  const bad = { what: 'Stop stops it', done: false, failed: 'nothing changed' };
  r = reportOf({ plan: [mine, bad], ran: [page({ state: 'failed', failed: 1 })] }, files('i.html'))!;
  assert.deepEqual([r.result, r.head, r.blocker], ['failed', 'Does not work: 1 of 2 on the list.', 'What does not work: "Stop stops it".']);
  r = reportOf({ plan: [mine, bad], ran: [page({ state: 'failed', failed: 1, stale: true })] }, files('i.html'))!; assert.deepEqual([r.result, r.passed], ['open', []]);
});

test('the list of a program: tried and works, does not, said by the model, nobody; background counts for nothing', () => {
  const check = { page: '', steps: [], expect: [], program: ['run x', 'says 5'] }, mine = { what: 'a', done: true, own: true as const, by: 'atlas' as const, seen: 'x', check }, page = (o = {}) => ran({ what: 'page', command: '', passed: 1, failed: 0, ...o }), skip = { what: 'I run a shop', done: false, own: true as const, skip: 'it asks for nothing' };
  let r = reportOf({ plan: [mine, skip], ran: [page()] }, files('a.py'))!; assert.deepEqual([r.result, r.head], ['checked', 'Everything on the list works. Atlas tried it.']);
  r = reportOf({ plan: [mine, skip, { what: 'b', done: true, seen: 'I ran it' }, { what: 'c', done: false, failed: 'it said 4' }, { what: 'd', done: false }], ran: [page({ failed: 1, state: 'failed' })] }, files('a.py'))!;
  assert.deepEqual([texts(r.passed), texts(r.failed)], [['Atlas tried it and it works: 1 of 4 on the list.'], ['Does not work: 1 of 4 on the list.']]);
  for (const t of ['Only the model says that it works: 1 of 4 on the list.', 'Not confirmed: 1 of 4 on the list.']) assert.ok(texts(r.unchecked).includes(t), t);
});

test('what a helper found is named, and a page that was opened is not called untried', () => {
  const said = '1. Opened index.html: works.\n- **FAULT:** The menu stays open after a click.\nFAULT: "Send" does nothing.\nFAULT: none\nRESULT: PROBLEMS', faults = faultsOf(said);
  assert.deepEqual(faults, ['The menu stays open after a click.', '"Send" does nothing.']); assert.deepEqual(faultsOf('Everything works. No fault: fine.\nRESULT: GOOD'), []);
  let r = reportOf({ verdict: 'problems', faults }, files('index.html'))!;
  assert.deepEqual([r.result, r.failed[0].names, r.blocker], ['failed', faults, 'The helper said: "The menu stays open after a click."']);
  r = reportOf({ verdict: 'problems', faults, changed: ['index.html'] }, files('index.html'))!; assert.match(r.head, /Files were changed after it/);
  r = reportOf({ verdict: 'problems' }, files('index.html'))!; assert.match(r.head, /did not say clearly which/); assert.equal(r.blocker, undefined);
  const seen = (o = {}) => [{ page: 'index.html', at: 1, errors: 0, ...o }], last = (pagesSeen: any) => reportOf({ pagesSeen }, files('index.html'))!;
  r = last(seen()); assert.deepEqual([r.result, r.head], ['unchecked', 'The page opens without errors. Nobody compared it with everything you asked for.']); assert.match(r.unchecked.at(-1)!.text, /^Opened without errors/);
  r = last(seen({ stale: true })); assert.equal(r.head, 'Files changed after the last check.'); assert.match(r.unchecked.at(-1)!.text, /^Opened before the last change/);
  r = last(seen({ errors: 2 })); assert.match(r.unchecked.at(-1)!.text, /reported errors/); r = last([]); assert.match(r.unchecked.at(-1)!.text, /^Nobody opened this page/);
  r = reportOf({ unmade: { files: ['a.png'], added: 0 } }, files('index.html'))!; assert.deepEqual(r.missing!.names, ['a.png']);
});

test('a repair without success: the test, how often, and what was changed for it; the step of a flow says the same', () => {
  const look = { names: (d: string) => (d ? [] : [{ name: 'a.test.js', dir: false }]), text: () => 'test("adds", () => {});' }, t = new Trail(), bad = { failures: [{ name: 'adds', message: 'no' }], out: '', all: true };
  t.ran(bad, look); assert.equal(t.worst(), null, 'once is not a repair');
  t.changed('calc.js', '1'); t.ran(bad, look); t.changed('calc.js', '1'); t.changed('b.js', '1'); t.ran(bad, look);
  const stuck = t.worst()!; assert.deepEqual(stuck, { name: 'adds', times: 3, files: [{ file: 'calc.js', times: 2 }, { file: 'b.js', times: 1 }] });
  const job = { ran: [ran({ state: 'failed', failed: 1, passed: 1, names: ['adds'], stuck })] }, r = reportOf(job, files('calc.js'))!;
  assert.deepEqual([r.result, r.head, r.blocker], ['failed', '1 of 2 tests failed.', '"adds" failed 3 times in a row, each time after a change. Changed in between: calc.js, b.js.']);
  assert.deepEqual(checkAtEnd(job, files('calc.js')), { state: 'failed', note: r.head });
  assert.equal(checkAtEnd({ ran: [ran({ scope: 'some' })] }, files('a.js')).state, 'skipped'); assert.equal(checkAtEnd({ ran: [ran()] }, files('a.js')).state, 'done');
  assert.equal(reportOf({ ran: [ran()], result: 'stopped' }, files('a.js'))!.result, 'partly');
});

const T = (want: number) => `const test = require("node:test"), assert = require("node:assert");\nconst { add } = require("../calc.js");\ntest("adds", () => { assert.equal(add(2, 2), 4); });\ntest("adds negative", () => {\n  assert.equal(add(-1, -1), ${want});\n});\n`;

test('a real answer: what ran is remembered with the job, helpers count, and the screen gets the report while others do not', async () => {
  delete process.env.NODE_TEST_CONTEXT;
  const rig = await makeRig({ delay: 5 }), dir = tmpDir('report'), { core } = rig;
  try {
    for (const [f, text] of Object.entries({ 'calc.js': 'exports.add = (a, b) => a + b;\n', 'test/calc.test.js': T(-2), 'package.json': '{"scripts":{"test":"node --test","build":"node calc.js"}}' })) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
    const w = core.workspaces.add(dir, true, 'calc'); core.parts.terminal.allow(w.id); core.tools.setPolicy('write_file', 'allow'); core.tools.setPolicy('delete_file', 'allow'); core.tools.unregister('use_helpers');
    core.tools.on('ask', (id: string) => { setImmediate(() => core.tools.answer(id, true, false, true)); });
    const id = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2']), ctx: 32_768 } }).row.id; let steps: (string | [string, any])[] = [], n = 0;
    (core.brains.get(id) as any).chat = async (_: any, ctx: any) => { const s = steps.length > 1 ? steps.shift()! : steps[0]; if (typeof s === 'string') ctx.onDelta(s); else ctx.onToolCalls([{ id: `s${++n}`, name: s[0], args: s[1] }]); };
    const run = async (...s: (string | [string, any])[]) => {
      steps = s; const j: any = await finished(core, core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content: 'repair add' }], tools: true, workspaceId: w.id, space: 'workspace' }).id, 40_000);
      const seen: any = await (await fetch(`${core.url}/api/jobs/${j.id}`, { headers: { Authorization: 'Bearer ' + core.token } })).json(); return { j, seen, r: seen.report };
    };
    const write = (content: string, p = 'calc.js'): [string, any] => ['write_file', { path: p, content }], wrong = (k: number) => write(`exports.add = (a, b) => Math.abs(a + b) + 0 * ${k};\n`);
    const cmd = (command: string): [string, any] => ['run_command', { command }], good = write('exports.add = (a, b) => b + a;\n');

    let { j, seen, r } = await run(good, ['check_project', {}], 'Done.');
    assert.deepEqual([r.result, r.head, r.changed.map((f: any) => f.path)], ['checked', 'Both tests passed.', ['calc.js']]); assert.equal(j.ran.length, 1);
    assert.deepEqual([seen.ran, seen.commandAt], [undefined, undefined]); assert.equal((core.jobs.view(j, true) as any).report, undefined, 'what a guest or a phone is built from');
    // The same word for it as the model's own command, with what is usually added to it. A build beside it, and a note afterwards.
    ({ j, r } = await run(write('exports.add = (a, b) => a + b + 0;\n'), cmd('npm test 2>&1'), cmd('npm run build'), write('done', 'notes.md'), 'Done.'));
    assert.equal(r.result, 'checked', JSON.stringify(r)); assert.ok(j.ran.some((x: Ran) => x.what === 'build' && x.state === 'passed')); assert.ok(j.ran.every((x: Ran) => !x.stale)); assert.equal(r.commands, undefined, 'checks are no commands that may have changed something');
    // One test only, then a change to data that Atlas does not test again by itself.
    ({ r } = await run(cmd('node --test --test-name-pattern="negative"'), 'Done.')); assert.equal(r.result, 'partly'); assert.match(r.head, /^Only some of the tests/);
    ({ r } = await run(cmd('npm test'), write('{"a":1}', 'data.json'), cmd('echo hello > made.txt'), 'Done.'));
    assert.deepEqual([r.result, r.head, r.commands], ['unchecked', 'Files changed after the last check.', true]);
    // A repair that goes nowhere: the person learns which test it is.
    ({ r } = await run(wrong(1), 'Done.', wrong(2), 'Done.', wrong(3), 'Done.', 'I cannot repair it.'));
    assert.equal(r.result, 'failed'); assert.equal(r.head, '1 of 2 tests failed.'); assert.match(r.blocker, /^"adds negative" failed 3 times in a row, each time after a change\. Changed in between: calc\.js\.$/);
    // A failing test is taken away: that is no success.
    const mine = 'test/mine.test.js', gone: [string, any] = ['delete_file', { path: mine }];
    ({ r } = await run(good, write(T(-9).replace('"adds"', '"mine"').replace('adds negative', 'nine'), mine), ['check_project', {}], gone, gone, 'Done.', 'I took it out.'));
    assert.equal(r.result, 'failed'); assert.ok(texts(r.failed).some(t => /A test that failed was taken out/.test(t)), JSON.stringify(r));
    // What a helper runs counts for the answer it works for.
    core.jobs.live.set('parent', { id: 'parent' } as any); const ctx = { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: w.id, jobId: 'child', root: 'parent' };
    await core.tools.call({ id: 'h1', name: 'check_project', args: {} }, ctx); const p: any = core.jobs.live.get('parent'); assert.equal(p.ran[0].state, 'passed');
    await core.tools.call({ id: 'h2', name: 'write_file', args: { path: 'calc.js', content: 'exports.add = () => 0;\n' } }, ctx); assert.equal(p.ran[0].stale, true); core.jobs.live.delete('parent');
  } finally { await rig.close(); }
});

test('a file changed while the tests ran: the run may have seen the old one', async () => {
  const rig = await makeRig(); try {
    const { jobs } = rig.core, job: any = { id: 'j' }, r = { what: 'tests' as const, command: 'npm test', scope: 'all' as const, state: 'passed' as const, passed: 3 }; jobs.live.set('j', job);
    jobs.saw('j', { ...r, began: Date.now() }); assert.equal(job.ran[0].stale, undefined);
    const began = Date.now(); jobs.outdate('j', 'README.md'); jobs.saw('j', { ...r, began }); assert.equal(job.ran[0].stale, undefined);
    jobs.outdate('j', 'calc.js'); jobs.saw('j', { ...r, began }); assert.equal(job.ran[0].stale, true); assert.equal(job.ran[0].began, undefined);
    jobs.saw('j', { ...r, began: Date.now() + 5 }); assert.equal(job.ran[0].stale, undefined); jobs.live.delete('j');
  } finally { await rig.close(); }
});

test('what is remembered stays small', async () => {
  const rig = await makeRig(); try {
    const job: any = { id: 'j' }; rig.core.jobs.live.set('j', job);
    for (let i = 0; i < 30; i++) rig.core.jobs.saw('j', { what: 'tests', command: `run ${i} ${'x'.repeat(400)}`, scope: 'some', state: 'failed', names: Array(40).fill('n'.repeat(500)) });
    assert.equal(job.ran.length, 12); assert.ok(JSON.stringify(job.ran).length < 12_000); assert.deepEqual(JSON.parse(JSON.stringify(job.ran)), JSON.parse(JSON.stringify([...job.ran])));
    rig.core.jobs.saw('j', { ...job.ran[3], state: 'passed' }); assert.equal(job.ran.length, 12); assert.equal(job.ran.at(-1).state, 'passed'); rig.core.jobs.live.delete('j');
  } finally { await rig.close(); }
});

test('what a command changed is listed like the rest, and what cannot be restored is not taken for a file', () => {
  const r = reportOf({ commandAt: 5, result: 'ok' }, [{ path: 'made.js', change: 'made', state: 'here', by: 'command' }, { path: '.', change: 'changed', state: 'here', by: 'command', lost: 'too many files' }])!;
  assert.deepEqual([r.changed.map(f => f.path), r.commands], [['made.js'], true]);
});

test('tests that were asked for or written, and that nobody ran, are named in the first line', () => {
  const mine = { what: 'a', done: true, by: 'atlas' as const, seen: 'x', check: { page: 'i.html', steps: [], expect: [] } }, page = ran({ what: 'page', command: 'i.html', passed: 1, failed: 0 }), wish = { what: 'tests that run with node --test', done: false };
  let r = reportOf({ plan: [mine, wish], ran: [page] }, files('i.html', 'calc.test.js'))!; assert.deepEqual([r.result, r.head], ['open', 'Not confirmed: 1 of 2 on the list. No tests were run.']);
  r = reportOf({ plan: [mine], ran: [page] }, files('i.html', 'calc.test.js'))!; assert.deepEqual([r.result, r.head], ['partly', 'Everything on the list works on the page. Atlas tried it. No tests were run.']);
  r = reportOf({ plan: [mine, { ...wish, done: true, by: 'atlas', seen: 'the tests were run, and 13 passed' }], ran: [{ ...page, passed: 2 }, ran({ passed: 13, failed: 0 })] }, files('i.html', 'calc.test.js'))!; assert.doesNotMatch(r.head, /No tests/); assert.equal(r.result, 'checked');
});
