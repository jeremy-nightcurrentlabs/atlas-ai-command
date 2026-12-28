// Learning from what worked: solutions that were confirmed are kept on this PC and told for requests like them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, tmpDir } from './helpers.ts';
import { Solutions, changeOf, changesOf, tell, wordsOf } from '../src/core/solutions.ts';

const one = (asked: string, more: any = {}) => ({ ws: 'w1', project: 'shop', asked, by: 'tests' as const, texts: [{ path: 'src/csv.js', before: 'a\nb\nc\n', after: 'a\nB\nc\n' }], ...more });

test('a change is told in few lines, tests come last, and keys are blacked out', () => {
  assert.equal(changeOf('1\n2\n3\n4\n5\n6\n7\n8\n9', '1\n2\n3\n4\nfive\n6\n7\n8\n9'), ' 3\n 4\n-5\n+five\n 6\n 7');
  assert.equal(changeOf('a\nb', 'a\r\nb'), '', 'line ends are no change');
  const t = changesOf([{ path: 'test/a.test.js', before: null, after: 'tests' }, { path: 'a.js', before: 'x', after: 'const apiKey = "abcdef123456";\nconst k = "sk-abcdefghijkl";' }]);
  assert.ok(t.indexOf('CHANGED a.js') < t.indexOf('NEW test/a.test.js')); assert.doesNotMatch(t, /abcdef/); assert.match(t, /apiKey = "\[hidden\]"/);
});

test('the look-up finds what is alike, not what only shares everyday words', () => {
  const dir = tmpDir('solutions'), s = new Solutions(dir);
  s.add(one('Parse a CSV file whose fields have quotes and commas in them'));
  s.add(one('Draw a clock with moving hands on a canvas', { ws: 'w2', texts: [{ path: 'clock.html', before: null, after: '<canvas>' }] }));
  s.add(one('Add a login page with a password form', { ws: 'w2', texts: [{ path: 'login.py', before: null, after: 'def login(): pass' }] }));
  const l = s.like('The csv parser breaks when quoted fields hold commas. Please fix the code', { ws: 'w3', files: ['main.js'] });
  assert.equal(l.length, 1); assert.match(l[0].s.asked, /CSV/);
  assert.deepEqual(s.like('Please add a new function to this file and test it', { ws: 'w1' }), []);
  assert.deepEqual(s.like('csv fields with quotes', { ws: 'w2', only: true }), [], 'only this project');
  assert.ok(wordsOf('parseCsvRow').has('csv'));
  // What did not help three times is not told any more.
  for (let i = 0; i < 3; i++) s.rate([l[0].s.id], false);
  assert.deepEqual(s.like('The csv parser breaks when quoted fields hold commas'), []);
  // It is there again after a start, only for the owner's account, and the same request is kept once.
  s.add(one('Draw a clock with moving hands on a canvas', { ws: 'w2', texts: [{ path: 'clock.html', before: null, after: '<canvas id=c>' }] }));
  const again = new Solutions(dir); assert.equal(again.all().length, 3); assert.match(again.all()[0].change, /id=c/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'solutions.json')).mode & 0o777, 0o600);
  assert.ok(again.forget(again.all()[0].id)); assert.equal(new Solutions(dir).all().length, 2);
  again.forget(); assert.equal(new Solutions(dir).all().length, 0);
});

test('a failure that was met before is recognised, and the text for a model stays within its room', () => {
  const s = new Solutions(tmpDir('solutions')), fail = '1. reads rows  (src/csv.js:3)\n   TypeError: Cannot read properties of undefined (reading \'trim\')\n   >  3| return row.trim();';
  s.add(one('Read rows of an export file', { failed: fail, texts: [{ path: 'src/csv.js', before: 'x\n'.repeat(900), after: 'y\n'.repeat(900) }] }));
  const hit = s.met('1. other name  (lib/z.js:9)\n   TypeError: Cannot read properties of undefined (reading \'trim\')'); assert.ok(hit);
  assert.equal(s.met('1. other  (lib/z.js:9)\n   AssertionError: Expected 4, got 5 apples'), null);
  assert.ok(tell(hit!, true, 900).length < 1100); assert.match(tell(hit!, false, 900), /In another project \("shop"\).*There is more: past_solutions/s);
});

const TEST = 'const test = require("node:test"), assert = require("node:assert");\nconst { slug } = require("../slug.js");\ntest("slug", () => { assert.equal(slug("A b"), "a-b"); });\n';
test('Atlas keeps a solution only when it was confirmed, tells it for a request like it, and forgets it when it is undone or did not work', async () => {
  delete process.env.NODE_TEST_CONTEXT;
  const rig = await makeRig({ delay: 5 }), core = rig.core;
  try {
    const project = (name: string) => { const dir = tmpDir(name); fs.mkdirSync(path.join(dir, 'test')); fs.writeFileSync(path.join(dir, 'slug.js'), 'exports.slug = s => s;\n'); fs.writeFileSync(path.join(dir, 'test/slug.test.js'), TEST); fs.writeFileSync(path.join(dir, '.env'), 'x=1'); const w = core.workspaces.add(dir, true, name); core.parts.terminal.allow(w.id); return { ...w, dir }; };
    const a = project('one'), b = project('two');
    core.tools.on('ask', (id: string) => setImmediate(() => core.tools.answer(id, true, false, true)));
    core.tools.setPolicy('write_file', 'allow'); core.tools.unregister('use_helpers');
    const id = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2']), ctx: 32_768 } }).row.id, seen: any[][] = []; let steps: any[] = [];
    (core.brains.get(id) as any).chat = async (req: any, ctx: any) => { seen.push(req.messages); const s = steps.length > 1 ? steps.shift() : steps[0]; if (typeof s === 'string') ctx.onDelta(s); else ctx.onToolCalls([{ id: `s${seen.length}`, name: s[0], args: s[1] }]); };
    const run = async (w: any, content: string, l: any[], after?: string[]) => { steps = l; seen.length = 0; const j: any = await finished(core, core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content }], tools: true, workspaceId: w.id, space: 'workspace', after }).id, 40_000); assert.equal(j.result, 'ok', j.detail); return j; };
    const list = () => core.parts.solutions.list.all(), write = (code: string) => ['write_file', { path: 'slug.js', content: code }], first = () => JSON.stringify(seen[0]);
    const ASK = 'Make slug turn a title into lower case words with dashes', GOOD = 'exports.slug = s => s.toLowerCase().replace(/ /g, "-");\n';

    // The tests fail at first and pass in the end: kept, with what had failed.
    const j = await run(a, ASK, [write('exports.slug = s => s.toLowerCase();\n'), ['check_project', {}], write(GOOD), ['check_project', {}], 'Done.']);
    assert.equal(list().length, 1); const s = list()[0];
    assert.deepEqual([s.id, s.by, s.project, s.files.join()], [j.id, 'tests', 'one', 'slug.js']); assert.match(s.failed!, /slug/); assert.match(s.change, /-exports\.slug = s => s;\n\+exports\.slug = s => s\.toLowerCase\(\)\.replace/);

    // Another project, a request like it: it is told before the first step. A request about something else: nothing.
    fs.writeFileSync(path.join(b.dir, 'slug.js'), 'exports.slug = s => s;\n');
    const k = await run(b, 'slug should turn titles into lower case with dashes between the words', [write(GOOD), ['check_project', {}], 'Done.']);
    assert.match(first(), /Solved before, and like this request/); assert.match(first(), /In another project \(\\"one\\"\)/);
    assert.equal(list().find(x => x.id === j.id)!.good, 1, 'it helped'); assert.equal(list().length, 2);
    await run(b, 'What does the clock face look like at noon?', ['Round.']); assert.doesNotMatch(first(), /Solved before/);

    // Undone, or said not to work: forgotten. Off: nothing is kept and nothing is told.
    core.parts.solutions.forget(k.id); assert.equal(list().length, 1);
    await run(a, 'It still does not work', ['Hm.'], [j.id]); assert.equal(list().length, 0);
    core.store.setSetting('solutions.on', false);
    fs.writeFileSync(path.join(a.dir, 'slug.js'), 'exports.slug = s => s;\n'); await run(a, ASK, [write(GOOD), ['check_project', {}], 'Done.']); assert.equal(list().length, 0);

    // Tests that still fail: not a solution.
    core.store.setSetting('solutions.on', true); await run(a, ASK, [write('exports.slug = s => s + 1;\n'), ['check_project', {}], 'Cannot do it.']); assert.equal(list().length, 0);
  } finally { await rig.close(); }
});
