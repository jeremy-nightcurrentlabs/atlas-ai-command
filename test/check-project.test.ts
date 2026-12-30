// The check_project tool: a project's own tests go through the same door as run_command, and a model that changed code
// in a project with tests is sent back when it wants to end without having run them.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig as makeRigFirst, finished, textCfg, tmpDir, until } from './helpers.ts';
import { canConfine } from '../src/core/confine.ts';
import { forThisPc } from '../src/core/parts/check-project.ts';

const WIN = process.platform === 'win32';
// A brain's commands run with reduced rights where this PC can. On Windows that marks the test folders; the marks are taken off again here.
const marked: string[] = [];
const makeRig = async (o = {}) => { const r = await makeRigFirst(o); marked.push(r.dir); return r; };
after(() => {
  if (!WIN) return;
  const exe = marked.map(d => path.join(d, 'confine', 'atlas-low.exe')).find(f => fs.existsSync(f));
  if (!exe) return;
  const home = path.dirname(path.dirname(exe));
  for (const d of [...marked.filter(x => x !== home), home]) if (fs.existsSync(d)) { try { execFileSync(exe, ['--close', d], { windowsHide: true }); } catch { /* already gone */ } }
});

const NPM = forThisPc('npm test');      // on Windows npm.cmd, because Windows refuses npm.ps1
const RIGHTS = canConfine().can ? 'reduced' : 'FULL';
const TEST = (want: number) => `const test = require("node:test"), assert = require("node:assert");\nconst { add } = require("../calc.js");\ntest("adds", () => { assert.equal(add(2, 2), 4); });\ntest("adds negative", () => {\n  assert.equal(add(-1, -1), ${want});\n});\n`;

/** A core, and a small project in a workspace where commands are allowed. */
async function bench(files: Record<string, string>, name = 'calc') {
  // These tests are themselves run by node --test. A second one started from here must not think it is a part of this one.
  delete process.env.NODE_TEST_CONTEXT;
  const rig = await makeRig({ delay: 5 }), dir = tmpDir('check-project'); marked.unshift(dir);
  for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); }
  const w = rig.core.workspaces.add(dir, true, name); rig.core.parts.terminal.allow(w.id);
  const asked: any[] = []; let say: boolean | 'trust' = true;
  rig.core.tools.on('ask', (id: string) => { asked.push(rig.core.tools.approvals().find((a: any) => a.id === id)); setImmediate(() => rig.core.tools.answer(id, say !== false, false, say === 'trust')); });
  const ctx = (more = {}) => ({ userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: w.id, ...more });
  let n = 0;
  const use = (args: any = {}, more = {}) => rig.core.tools.call({ id: String(++n), name: 'check_project', args }, ctx(more));
  return { rig, dir, w, asked, use, ctx, answer: (v: boolean | 'trust') => { say = v; }, put: (f: string, text: string) => fs.writeFileSync(path.join(dir, f), text), runs: () => rig.core.parts.terminal.term.list() as any[] };
}

test('a project\'s tests: the owner sees the command first, and the model gets a few lines with what failed where', async () => {
  const b = await bench({ 'calc.js': 'exports.add = (a, b) => a + b;\n', 'test/calc.test.js': TEST(-3) });
  try {
    const def = b.rig.core.tools.get('check_project')!;
    assert.deepEqual([def.group, def.risk, def.alwaysAsk, !!def.everyone], ['Commands', 'run', true, false]);
    assert.throws(() => b.rig.core.tools.setPolicy('check_project', 'allow'), /always asks/);
    assert.equal(b.rig.core.tools.offer({ ...b.ctx(), userId: 'sam', isOwner: false }).some(t => t.name === 'check_project'), false, 'only for the owner\'s model');

    // No: nothing runs.
    b.answer(false);
    let r = await b.use();
    assert.equal(r.ok, false); assert.match(r.text, /did not approve/); assert.equal(b.runs().length, 0);
    assert.equal(b.asked[0].summary, `Run with ${RIGHTS} rights in "calc": node --test`);
    assert.equal(b.asked[0].tool, 'check_project'); assert.equal(b.asked[0].canTrust, true);

    // Yes: it runs as a command of the terminal, and the answer is short.
    b.answer(true);
    r = await b.use({}, { jobId: 'j2' });
    assert.equal(r.ok, true, r.text);
    assert.match(r.text, /^Ran: node --test\nRESULT: 1 test FAILED, 1 passed\.\n1\. adds negative  \(test\/calc\.test\.js:5\)\n   AssertionError \[ERR_ASSERTION\]: -2 == -3\n.*\n   >   5\|   assert\.equal\(add\(-1, -1\), -3\);\n/);
    assert.ok(r.text.length < 700, r.text);
    assert.deepEqual(b.runs().map(x => [x.command, x.state, x.careful]), [['node --test', 'failed', canConfine().can]], 'the owner sees it among the commands, with the rights a model\'s command gets');

    // Only what failed last time, then only one name, then one file.
    b.put('test/calc.test.js', TEST(-2));
    r = await b.use({ failed: true }, { jobId: 'j3' });
    assert.equal(b.asked.at(-1).summary, `Run with ${RIGHTS} rights in "calc": node --test "test/calc.test.js"`);
    assert.equal(r.text.split('\n').slice(0, 2).join('\n'), 'Ran: node --test "test/calc.test.js"\nRESULT: ALL PASSED. 2 tests.');
    r = await b.use({ only: 'negative' }, { jobId: 'j4' });
    assert.equal(b.asked.at(-1).summary, `Run with ${RIGHTS} rights in "calc": node --test --test-name-pattern="negative"`); assert.match(r.text, /ALL PASSED\. 1 test\./);
    r = await b.use({ only: 'test\\calc.test.js' }, { jobId: 'j5' });
    assert.match(r.text, /^Ran: node --test "test\/calc\.test\.js"\nRESULT: ALL PASSED/);
    r = await b.use({ failed: true }, { jobId: 'j6' });
    assert.match(r.text, /^Atlas remembers no failed tests.*so all tests were run\.\nRan: node --test\nRESULT: ALL PASSED\. 2 tests\./);

    // What cannot be shown safely or matches nothing is refused in plain words, and nothing of it is asked or run.
    const n = b.asked.length, ran = b.runs().length;
    r = await b.use({ only: 'x"; echo hacked; "' }, { jobId: 'j7' });
    assert.equal(r.ok, false); assert.match(r.text, /"only" may hold letters/);
    r = await b.use({ what: 'lint' }, { jobId: 'j8' });
    assert.equal(r.ok, false); assert.match(r.text, /no way to check "lint".*What it does have: set "what" to "tests"/);
    assert.deepEqual([b.asked.length, b.runs().length], [n, ran]);
    r = await b.use({ only: 'no such test' }, { jobId: 'j9' });
    assert.equal(r.ok, false); assert.match(r.text, /No test was run: nothing matched/);
    r = await b.use({ timeoutSeconds: 601 }, { jobId: 'j10' });
    assert.equal(r.ok, false); assert.match(r.text, /from 1 to 600/);

    // Nothing of what the tests printed is in the log.
    const log = fs.readFileSync(path.join(b.rig.dir, 'logs', 'ai.log'), 'utf8');
    assert.doesNotMatch(log, /adds negative|ERR_ASSERTION|calc\.test/);
  } finally { await b.rig.close(); }
});

test('npm is started in a way that Windows does not refuse, and what npm test prints is read', async () => {
  const has = () => true;
  assert.equal(forThisPc('npm test', true, has), 'npm.cmd test'); assert.equal(forThisPc('npx --no-install jest -t "a > b"', true, has), 'npx.cmd --no-install jest -t "a > b"');
  assert.equal(forThisPc('npx --no-install jest -t "a>b"', true, has), 'npx --no-install jest -t "a>b"', 'a .cmd would take this ">" for a file to write to');
  assert.equal(forThisPc('npm test', true, () => false), 'npm test'); assert.equal(forThisPc('npm test', false, has), 'npm test'); assert.equal(forThisPc('node --test', true, has), 'node --test');
  const b = await bench({ 'package.json': JSON.stringify({ name: 'calc', scripts: { test: 'node --test' } }), 'calc.js': 'exports.add = (a, b) => a + b;\n', 'test/calc.test.js': TEST(-3) });
  try {
    let r = await b.use();
    assert.match(r.text, /RESULT: 1 test FAILED, 1 passed\.\n1\. adds negative  \(test\/calc\.test\.js:5\)/, r.text);
    b.put('test/calc.test.js', TEST(-2));
    r = await b.use({}, { jobId: 'n2' });
    assert.match(r.text, /RESULT: ALL PASSED\. 2 tests\./, r.text);
  } finally { await b.rig.close(); }
});

test('a command that comes from the project\'s files is shown as it is, and a changed script asks again', async () => {
  const pkg = (test: string) => JSON.stringify({ scripts: { test } });
  const b = await bench({ 'package.json': pkg('node --test'), 'test/a.test.js': '' }, 'shop');
  try {
    const def = b.rig.core.tools.get('check_project')!, real = def.run; def.run = async () => 'ran';
    b.answer('trust');
    await b.use();
    assert.equal(b.asked[0].summary, `Run with ${RIGHTS} rights in "shop": ${NPM} (package.json says "test" is: node --test)`);
    await b.use(); assert.equal(b.asked.length, 1, 'exactly this was allowed without asking');
    // The same "npm test" would now start something else: the owner is asked again, and sees it.
    b.put('package.json', pkg('node --test && node -e "require(\'fs\').rmSync(\'x\')"'));
    await b.use();
    assert.equal(b.asked.length, 2); assert.match(b.asked[1].summary, /npm(?:\.cmd)? test \(package\.json says "test" is: node --test && node -e "require\('fs'\)\.rmSync\('x'\)"\)$/);
    // Hidden characters in a script are made visible, and a script too long to show whole is not run.
    b.put('package.json', pkg('node --test \u202e&& evil'));
    await b.use(); assert.match(b.asked.at(-1).summary, /node --test ‹U\+202E›&& evil/);
    def.run = real;
    b.put('package.json', pkg(`node --test ${'x'.repeat(400)}`));
    const r = await b.use();
    assert.match(b.asked.at(-1).summary, /too long to show in full, so it will be refused/); assert.equal(r.ok, false); assert.match(r.text, /too long to show the owner in full/); assert.equal(b.runs().length, 0);

    // A folder where Atlas may work freely: no question while the command really gets reduced rights, as for run_command.
    def.run = async () => 'ran'; b.answer(true);
    b.put('package.json', pkg('node --test test/'));
    b.rig.core.workspaces.update(b.w.id, { free: true });
    const term = b.rig.core.parts.terminal.term, was = term.rightsFor;
    let n = b.asked.length;
    term.rightsFor = () => ({ rights: 'reduced' }); await b.use({}, { jobId: 'f1' }); assert.equal(b.asked.length, n);
    term.rightsFor = () => ({ rights: 'full' }); await b.use({}, { jobId: 'f2' }); assert.equal(b.asked.length, n + 1); assert.match(b.asked.at(-1).summary, /^Run with FULL rights in "shop": npm(?:\.cmd)? test/);
    // Planned for later or for a model on another PC: asked as before, and the other PC's model is warned about.
    term.rightsFor = () => ({ rights: 'reduced' }); n = b.asked.length;
    await b.use({}, { jobId: 'f3', later: true }); await b.use({}, { jobId: 'f4', remote: 'other-pc' });
    assert.equal(b.asked.length, n + 2); assert.match(b.asked.at(-1).warn, /other-pc/); assert.equal(b.asked.at(-1).canTrust, false);
    term.rightsFor = was; def.run = real;
  } finally { await b.rig.close(); }
});

test('no tests, or packages that are not installed: said plainly, nothing is run, installed or asked', async () => {
  const b = await bench({ 'package.json': JSON.stringify({ type: 'module', scripts: { test: 'vitest run', build: 'node build.js' }, devDependencies: { vitest: '^3' } }), 'index.js': '' });
  try {
    let r = await b.use();
    assert.equal(r.ok, false); assert.match(r.text, /packages of this project are not installed.*never installs anything/);
    b.put('package.json', '{"type":"module"}');
    r = await b.use();
    assert.equal(r.ok, false);
    assert.match(r.text, /^That did not work: This project has no tests that Atlas can find, so nothing was run and nothing is checked yet\.\nHow to add a small one with what is here, installing nothing: Node has a test runner built in\. Write a file test\/<name>\.test\.mjs/);
    assert.deepEqual([b.asked.length, b.runs().length], [0, 0]);
    // The Stop button ends a check that is running.
    b.put('slow.test.js', 'require("node:test")("waits", () => new Promise(r => setTimeout(r, 60000)));\n'); b.put('package.json', '{}');
    const stop = new AbortController(), going = b.use({}, { signal: stop.signal });
    await until(() => b.runs().some(x => x.state === 'running'), 10_000, 'the check to start');
    stop.abort();
    r = await going;
    assert.equal(r.ok, false); assert.match(r.text, /stopped before it ended/); assert.equal(b.runs()[0].state, 'stopped');
  } finally { await b.rig.close(); }
});

test('code changed in a project with tests, and the answer wants to end without running them: it is sent back once', async () => {
  const b = await bench({ 'calc.js': 'exports.add = (a, b) => a + b;\n', 'test/calc.test.js': TEST(-2), 'notes/readme.md': '' });
  try {
    const brain = b.rig.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2']), ctx: 32_768 } }).row.id;
    b.rig.core.tools.setPolicy('write_file', 'allow'); b.rig.core.tools.unregister('start_helpers');
    const ask = (content: string) => finished(b.rig.core, b.rig.core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content }], tools: true, workspaceId: b.w.id, space: 'workspace' }).id, 40_000);
    const write = (p: string, content: string) => `use write_file ${JSON.stringify({ path: p, content })}`;
    const sentBack = (j: any) => j.messages.filter((m: any) => m.own && /^\[Atlas\] You changed code in a project that has tests/.test(m.content)).length;
    // Changed and never checked.
    let j = await ask(`${write('calc.js', 'exports.add = (a, b) => a + b - 0;\n')} then report`);
    assert.equal(j.result, 'ok', j.detail); assert.equal(sentBack(j), 1);
    // Changed and checked: a run that found failures counts as a try as much as one that passed.
    j = await ask(`${write('calc.js', 'exports.add = (a, b) => a - b - 1;\n')} then use check_project {} then report`);
    assert.equal(sentBack(j), 0); assert.match(j.messages.findLast((m: any) => m.role === 'tool').content, /RESULT: 2 tests FAILED/);
    // Checked, then changed again: not checked.
    j = await ask(`use check_project {} then ${write('calc.js', 'exports.add = (a, b) => a + b;\n')} then report`);
    assert.equal(sentBack(j), 1);
    // A run the owner refused is no try. Notes are no code.
    b.answer(false);
    j = await ask(`${write('calc.js', 'exports.add = (a, b) => b + a;\n')} then use check_project {} then report`);
    assert.equal(sentBack(j), 1);
    j = await ask(`${write('notes/readme.md', 'hello')} then report`);
    assert.equal(sentBack(j), 0);
  } finally { await b.rig.close(); }
});

test('a test that never ends: the model hears which one, and what the others said', async () => {
  const b = await bench({ 'calc.js': 'exports.add = (a, b) => a + b;\n',
    'test/calc.test.js': 'const test = require("node:test"), assert = require("node:assert");\ntest("adds", () => {});\ntest("is wrong", () => { assert.equal(1, 2); });\ntest("waits for ever", async () => {\n  setInterval(() => {}, 1000);\n  await new Promise(() => {});\n});\ntest("after it", () => {});\n' });
  try {
    let r = await b.use({ timeoutSeconds: 4 });
    assert.match(r.text, /IT NEVER CAME TO ITS END\. Until then 1 test passed and 1 failed\./);
    assert.match(r.text, /"waits for ever" \(test\/calc\.test\.js:4\)[\s\S]*> {3}4\| test\("waits for ever"/);
    assert.match(r.text, /These failed before that:\n- is wrong\n/);
    r = await b.rig.core.tools.call({ id: 'c', name: 'run_command', args: { command: 'node --test', timeoutSeconds: 4 } }, b.ctx());
    assert.match(r.text, /took longer than 4 seconds[\s\S]*"waits for ever" \(test\/calc\.test\.js:4\)/);
    r = await b.use({ only: 'waits for ever', timeoutSeconds: 2 });
    assert.equal(r.ok, false); assert.match(r.text, /What was chosen with "only" never ended/);
  } finally { await b.rig.close(); }
});

test('run_command and tests: a failure is named with its place, and a command that would hide the reasons is not run', async () => {
  const b = await bench({ 'calc.js': 'exports.add = (a, b) => a + b;\n', 'test/calc.test.js': TEST(-3) });
  const run = (command: string) => b.rig.core.tools.call({ id: 'r', name: 'run_command', args: { command } }, b.ctx());
  try {
    let r = await run('node --test');
    assert.match(r.text, /exit code 1[\s\S]*RESULT: 1 test FAILED, 1 passed\.\n1\. adds negative {2}\(test\/calc\.test\.js:5\)/);
    const before = b.asked.length, runs = b.runs().length;
    for (const c of ['node --test 2>&1 | tail -5', 'npm test 2>&1 | Select-Object -Last 5', 'node --test | Out-File out.txt']) {
      r = await run(c);
      assert.equal(r.ok, false, c); assert.match(r.text, /was not run, because it cuts the output of the tests short[\s\S]*check_project/);
    }
    assert.deepEqual([b.asked.length, b.runs().length], [before, runs], 'nobody is asked, and nothing runs');
    r = await run('echo tests | head -1'); assert.equal(r.ok, true, r.text);
    // A name no test has: node says that one test passed.
    r = await run('node --test --test-name-pattern="negatives add"'); assert.equal(r.ok, true, r.text); assert.match(r.text, /RESULT: NO TEST RAN\.[\s\S]*- adds negative/);
    // Tests are not thrown away past delete_file.
    const inJob = (command: string) => b.rig.core.tools.call({ id: 'r', name: 'run_command', args: { command } }, b.ctx({ jobId: 'j' }));
    for (const c of ['Remove-Item test/calc.test.js', 'rm -r test', 'del .\\test\\calc.test.js']) { r = await inJob(c); assert.equal(r.ok, false, c); assert.match(r.text, /throws away tests/); }
  } finally { await b.rig.close(); }
  const has = () => true;
  assert.equal(forThisPc('node -v; npm test 2>&1', true, has), 'node -v; npm.cmd test 2>&1');
  assert.equal(forThisPc('git commit -m "a; npm b"', true, has), 'git commit -m "a; npm b"');
});

/** A brain that does these steps in turn: a use of a tool, or words with which it wants to end. The last one stays. */
function scripted(b: Awaited<ReturnType<typeof bench>>, name: string) {
  const core = b.rig.core, id = core.brains.add({ name, kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2']), ctx: 32_768 } }).row.id, seen: any[][] = [];
  b.rig.core.tools.setPolicy('write_file', 'allow'); core.tools.unregister('use_helpers');
  let steps: (string | [string, any])[] = [], n = 0;
  (core.brains.get(id) as any).chat = async (req: any, ctx: any) => {
    // The helper that writes tests from the request alone has a test file of its own (blind.test.ts); here it has nothing to say.
    if (req.messages.some((x: any) => String(x.content).includes('You write tests for code you have not seen'))) { ctx.onDelta('No tests.'); return; }
    seen.push(req.messages); const s = steps.length > 1 ? steps.shift()! : steps[0];
    if (typeof s === 'string') ctx.onDelta(s); else ctx.onToolCalls([{ id: `s${++n}`, name: s[0], args: s[1] }]);
  };
  const run = async (...s: (string | [string, any])[]) => { steps = s; const j: any = await finished(core, core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content: 'repair add' }], tools: true, workspaceId: b.w.id, space: 'workspace' }).id, 40_000); assert.equal(j.result, 'ok', j.detail); return j; };
  return { run, seen, write: (content: string, p = 'calc.js'): [string, any] => ['write_file', { path: p, content }] };
}
const sent = (j: any, re = /^\[Atlas\] (The work is not finished|Tests of this project failed)/) => j.messages.filter((m: any) => m.own && re.test(m.content)).map((m: any) => m.content as string);
const GOOD = 'exports.add = (a, b) => a + b;\n';

test('the retry loop: Atlas runs all tests itself when an answer wants to end, and sends it back with what still fails', async () => {
  const b = await bench({ 'calc.js': GOOD, 'test/calc.test.js': TEST(-2) });
  try {
    const m = scripted(b, 'Coder');
    // The owner said yes to exactly this command before, so Atlas may run it without a question.
    b.answer('trust'); await b.use(); const questions = b.asked.length;
    // Wrong, less wrong, right: the tests are run three times, and each time it hears what failed and where.
    let j = await m.run(m.write('exports.add = (a, b) => a * b - 9;\n'), 'All done.', m.write('exports.add = (a, b) => Math.abs(a + b);\n'), 'Now it works.', m.write(GOOD), 'Repaired: add works for negative numbers too.');
    const back = sent(j);
    assert.equal(back.length, 2); assert.match(back[0], /Atlas ran all tests of the project, and 2 failed\./); assert.match(back[0], /RESULT: 2 tests FAILED/);
    assert.match(back[1], /and one failed\./); assert.match(back[1], /adds negative/); assert.match(back[1], /test\/calc\.test\.js:5/);
    assert.equal(j.partial, 'Repaired: add works for negative numbers too.');
    assert.ok(j.notes.includes('all tests of the project passed after the last change'), String(j.notes));
    assert.equal(b.asked.length, questions, 'nobody was asked');
    // Its first answer is still there for it to see, whole.
    assert.ok(m.seen.at(-1)!.some((x: any) => x.role === 'assistant' && x.content === 'All done.'));
    // Right at once: not sent back.
    j = await m.run(m.write('exports.add = (a, b) => b + a;\n'), 'Done.'); assert.equal(sent(j).length, 0);
    // Nothing changed after it was shown the failure: it has said why, and the person is told how the tests stand.
    j = await m.run(m.write('exports.add = (a, b) => a - b;\n'), 'Done.', 'One test fails, and I cannot repair it.');
    assert.equal(sent(j).length, 1); assert.equal(j.partial, 'One test fails, and I cannot repair it.');
    assert.ok(j.notes.includes('some tests of the project still fail'), String(j.notes));
    // Change after change that helps nothing: it ends after three times.
    const poor = (n: number) => m.write(`exports.add = (a, b) => a * b - ${n};\n`);
    j = await m.run(poor(10), 'Done.', poor(11), 'Done.', poor(12), 'Done.', poor(13), 'Done.', poor(14), 'Done.');
    assert.equal(sent(j).length, 3); assert.match(sent(j)[1], /the same as before, so your last change did not reach the cause/);
    // A question, or a change to notes, starts no tests.
    const runs = b.runs().length; j = await m.run('add adds two numbers.'); j = await m.run(m.write('hello', 'notes.md'), 'Written.');
    assert.equal(b.runs().length, runs); assert.equal((j.notes ?? []).some((n: string) => /tests of the project/.test(n)), false);
  } finally { await b.rig.close(); }
});

test('a failing test that is taken away: said at once, asked about at the end, and the person hears it; with a reason the answer may stand', async () => {
  const b = await bench({ 'package.json': '{"scripts":{"test":"node --test"}}', 'calc.js': GOOD });
  try {
    const m = scripted(b, 'Coder'); b.rig.core.tools.setPolicy('delete_file', 'allow'); b.answer('trust');
    const mine = 'test/mine.test.js', bad = m.write(TEST(-9), mine), gone: [string, any] = ['delete_file', { path: mine }], check: [string, any] = ['check_project', {}], back = /^\[Atlas\] The work is not finished: .*no longer there, and never passed/;
    // All tests of the project go with it, so there is nothing left to run.
    let j = await m.run(bad, check, gone, gone, 'Done.', 'I took out "adds negative": it expected -9, and the sum is -2.');
    const said = j.messages.filter((x: any) => x.role === 'tool').map((x: any) => x.content as string);
    assert.match(said[2], /was not deleted.*One test in it failed when last run/); assert.match(said[3], /^Deleted[\s\S]*\[Atlas\] A test that failed when it last ran is no longer there.*"adds negative"/);
    assert.equal(sent(j, back).length, 1); assert.match(sent(j, back)[0], /- adds negative\n.*say in your answer which test you took out and why/);
    assert.equal(j.partial, 'I took out "adds negative": it expected -9, and the sum is -2.'); assert.ok(j.notes.includes('a test that failed was taken out, and has not passed since'), String(j.notes));
    // Corrected and passed: nothing is held against it, also when its own command ran the tests.
    j = await m.run(bad, ['run_command', { command: 'node --test' }], m.write(TEST(-2), mine), 'Corrected my test.');
    assert.equal(sent(j, back).length, 0); assert.ok(j.notes.includes('all tests of the project passed after the last change'), String(j.notes));
    // The same failure again and again, seen with run_command for one test alone.
    const one: [string, any] = ['run_command', { command: 'node --test --test-name-pattern="negative"' }], poor = (n: number) => m.write(`exports.add = (a, b) => a * b - ${n};\n`);
    j = await m.run(poor(6), one, poor(7), one, poor(8), one, m.write(GOOD), 'Repaired.');
    const runs = j.messages.filter((x: any) => x.role === 'tool' && x.name === 'run_command').map((x: any) => x.content as string);
    assert.deepEqual(runs.map((x: string) => /has now failed 3 times in a row/.test(x)), [false, false, true]); assert.match(runs[2], /- calc\.js: changed 2 times\n/);
  } finally { await b.rig.close(); }
});

test('the retry loop where the owner is asked first: Atlas starts nothing by itself, but failures the model saw send it back', async () => {
  const b = await bench({ 'calc.js': GOOD, 'test/calc.test.js': TEST(-2) });
  try {
    const m = scripted(b, 'Coder'), check: [string, any] = ['check_project', {}];
    let j = await m.run(m.write('exports.add = (a, b) => a - b;\n'), check, 'Done, one test fails.', m.write(GOOD), 'Done.', check, 'Repaired.');
    assert.equal(sent(j).length, 2); assert.match(sent(j)[0], /when all tests of the project last ran, 2 failed|when all tests of the project last ran, one failed/); assert.match(sent(j)[1], /you changed code since\. Run all of them again/);
    assert.equal(b.asked.length, 2, 'only for what the model asked for'); assert.equal(j.partial, 'Repaired.');
    assert.ok(j.notes.includes('all tests of the project passed after the last change'), String(j.notes));
    // All tests run with run_command count as well.
    j = await m.run(m.write('exports.add = (a, b) => a - b;\n'), ['run_command', { command: 'node --test' }], 'Done.', m.write(GOOD), ['run_command', { command: 'node --test' }], 'Repaired.');
    assert.equal(sent(j).length, 1); assert.equal(j.partial, 'Repaired.');
  } finally { await b.rig.close(); }
});
