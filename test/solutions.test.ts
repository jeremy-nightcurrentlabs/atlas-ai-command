// Learning from what worked: solutions that were confirmed are kept on this PC and told for requests like them.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, tmpDir } from './helpers.ts';
import { Solutions, changeOf, changesOf, tell, wordsOf } from '../src/core/solutions.ts';
import { clean } from '../src/core/private.ts';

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

test('keys and personal details are taken out, and ordinary code stays as it is', () => {
  const gone: [string, string][] = [
    ['mail sam.b+shop@mail.test now', 'mail [email] now'], ['call +1 (212) 555-0147 or 212-555-0147', 'call [phone] or [phone]'], ['card 4111 1111 1111 1111.', 'card [card].'],
    ['IBAN DE89 3704 0044 0532 0130 00', 'IBAN [account]'], ['ssn 078-05-1120', 'ssn [number]'], ['host 203.0.113.9:80', 'host [address]:80'],
    ['C:\\Users\\Maria\\shop\\a.js and /home/name/x', 'C:\\Users\\[name]\\shop\\a.js and /home/[name]/x'],
    ['postgres://shop:hunter2@db/shop', 'postgres://[hidden]@db/shop'], ['DB_PASSWORD=hunter22', 'DB_PASSWORD=[hidden]'], ['my password is hunter22', 'my password is [hidden]'], ['PIN: 4821', 'PIN: [hidden]'],
    ['ghp_abcdefghijklmnopqrstuvwx1234', '[hidden]'], ['x = "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9v"', 'x = "[hidden]"'], ['-----BEGIN KEY-----\nabc\n-----END KEY-----', '[hidden]'],
  ];
  for (const [a, b] of gone) { assert.equal(clean(a), b); assert.equal(clean(b), b, 'a second time changes nothing'); }
  for (const code of ['const token = tokens[0];', 'maxTokens = 4096; token = next(3)', 'x = 1767000000000', 'fetch("/api/users/12/home")', '+10000\n+12345678', 'git@github.com:a/b.git', 'user@example.com', '127.0.0.1', '@media (min-width: 600px)', 'version 1.2.3', 'password: string'])
    assert.equal(clean(code), code);
  // The first line of a key did not change, so it is not in the change: its other lines are not told either.
  const key = (l: string) => `const pem = \`-----BEGIN PRIVATE KEY-----\nAAAA\nBBBB\nCCCC\n${l}\nDDDD\n-----END PRIVATE KEY-----\`;\nrun(${l.length});\n`;
  const t = changesOf([{ path: 'a.js', before: key('oldoldold'), after: key('newnew') }]); assert.doesNotMatch(t, /old|newnew|[A-D]{4}/); assert.match(t, /\+run\(6\)/);
});

test('nothing waits unseen: one that waits is told to nobody, a newer one takes the place of the older only when it is approved', () => {
  const dir = tmpDir('solutions'), never = new Set<string>(), s = new Solutions(dir, { never: () => never }), ASK = 'Parse a CSV file whose fields have quotes', text = (after: string) => [{ path: 'csv.js', before: 'a\n', after }];
  const a = s.add(one(ASK, { waits: true, texts: text('one\ntwo\nthree\n') }))!;
  assert.deepEqual([s.waiting(), s.any(), s.get(a.id), s.like(ASK).length], [1, false, undefined, 0]);
  s.approve(a.id); assert.equal(s.like(ASK).length, 1);
  assert.equal(s.add(one(`${ASK} please`, { waits: true, texts: text('one\ntwo\nthree\n') })), null, 'the same again: nothing to look at');
  const b = s.add(one(ASK, { waits: true, texts: text('four\nfive\nsix\n') }))!; assert.equal(s.like(ASK)[0].s.id, a.id);
  s.approve(); assert.deepEqual(s.all().map(x => x.id), [b.id]);
  // Nearly the same words and change, in one project: kept once, with what is known of the first. In two projects: both kept, told once.
  s.rate([b.id], true); const c = s.add(one(`${ASK} in it`, { texts: text('four\nfive\nsix\n') }))!; assert.deepEqual(s.all().map(x => [x.id, x.good]), [[c.id, 1]]);
  s.add(one(ASK, { ws: 'w2', texts: text('four\nfive\nsix\n') })); assert.equal(s.all().length, 2); assert.equal(s.like(ASK).length, 1);
  never.add('w1'); assert.deepEqual(s.like(ASK).map(x => x.s.ws), ['w2']); never.add('w2'); assert.equal(s.any(), false); assert.equal(s.all().length, 2, 'left out is not deleted');
  assert.equal(s.add(one('Sort the invoices by date', { by: 'hope' as any })), null, 'only what was confirmed');
  // The attempt that failed is kept beside what solved it, and a short text leaves it out.
  const d = s.add(one('Sort the invoices by their date', { ws: 'w3', tried: { texts: text('wrong way\n'), failed: 'Expected 2 for bob@shop.com' } }))!;
  assert.match(d.tried!.change, /\+wrong way/); assert.equal(d.tried!.failed, 'Expected 2 for [email]'); assert.match(tell(d, true, 5000), /What solved it.*Do NOT do it this way.*wrong way/s); assert.doesNotMatch(tell(d, true, 900), /wrong way/);
  // A list that cannot be written: nothing is said to be deleted.
  fs.rmSync(path.join(dir, 'solutions.json')); fs.mkdirSync(path.join(dir, 'solutions.json', 'x'), { recursive: true }); assert.throws(() => s.forget(), /nothing was deleted/); assert.equal(s.all().length, 3);
});

test('what an earlier version kept stays, goes through the filter, and waits unless the owner had turned it on', () => {
  const old = [{ id: 'a1', at: 5, ws: 'w1', project: 'shop', asked: 'Mail the invoice to ann@shop.com', failed: 'no ann@shop.com', by: 'tests', files: ['a.js'], change: 'CHANGED a.js\n-x\n+"ann@shop.com"', good: 2, bad: 0 }];
  for (const agreed of [false, true]) {
    const dir = tmpDir('solutions'), file = path.join(dir, 'solutions.json'); fs.writeFileSync(file, JSON.stringify(old));
    const l = new Solutions(dir, { agreed }).all(); assert.equal(l.length, 1); assert.deepEqual([l[0].id, l[0].good, !!l[0].waits], ['a1', 2, !agreed]); assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /ann@/);
    assert.equal(!!new Solutions(dir, { agreed: true }).all()[0].waits, !agreed, 'a later yes does not skip the look');
  }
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

    // Off until the owner says yes: nothing is kept, not even in memory.
    const post = async (body: any) => { const x = await fetch(`${core.url}/api/solutions`, { method: 'POST', headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), v: any = await x.json(); assert.equal(x.status, 200, JSON.stringify(v)); return v; };
    const reset = () => fs.writeFileSync(path.join(a.dir, 'slug.js'), 'exports.slug = s => s;\n');
    await run(a, ASK, [write(GOOD), ['check_project', {}], 'Done.']); assert.equal(list().length, 0); reset();
    // A project that is left out, also when it is only a folder inside the workspace.
    await post({ on: true }); assert.equal((await post({ project: a.id, never: true })).projects.find((p: any) => p.name === 'one').never, true);
    await run(a, ASK, [write(GOOD), ['check_project', {}], 'Done.']); assert.equal(list().length, 0); reset();
    const left = core.store.getSetting<any[]>('solutions.never', [])[0].path; core.store.setSetting('solutions.never', [{ path: path.join(left, 'secret'), name: 'secret', ids: [] }]);
    await run(a, ASK, [write(GOOD), ['write_file', { path: 'secret/x.js', content: '1' }], ['check_project', {}], 'Done.']); assert.equal(list().length, 0, 'one file of it rules out the whole answer'); reset();
    assert.equal((await post({ project: path.join(left, 'secret'), never: false })).projects.some((p: any) => p.never), false);
    // Turned on: it waits for the owner's look, and is not told before that.
    const w0 = await run(a, ASK, [write(GOOD), ['check_project', {}], 'Done.']); assert.deepEqual(list().map((s: any) => [s.id, s.waits]), [[w0.id, true]]); reset();
    await run(b, 'What would make slug turn titles into lower case words with dashes?', ['Hm.']); assert.doesNotMatch(first(), /Solved before/);
    const v = await post({ approve: w0.id }); assert.deepEqual([v.list.length, v.list[0].waits], [1, false]);
    await run(b, 'What would make slug turn titles into lower case words with dashes?', ['Hm.']); assert.match(first(), /Solved before/);
    // A model on the internet is told nothing, not even in the same project.
    const brain: any = core.brains.get(id); Object.defineProperty(brain, 'place', { value: 'cloud', configurable: true });
    seen.length = 0; const guest = { isOwner: true, jobId: 'x', workspaceId: a.id } as any; core.jobs.live.set('x', { id: 'x', brainId: id } as any); assert.equal(core.parts.solutions.met({ id: 'x' }, guest, 'slug lower case dashes words'), '');
    assert.equal(core.tools.offer(guest, ['past_solutions']).length, 0); delete brain.place; assert.equal(core.tools.offer(guest, ['past_solutions']).length, 1); core.jobs.live.delete('x');
    await post({ forget: 'all' }); assert.equal(list().length, 0); await post({ review: false });

    // The tests fail at first and pass in the end: kept, with what had failed.
    const j = await run(a, ASK, [write('exports.slug = s => s.toLowerCase();\n'), ['check_project', {}], write(GOOD), ['check_project', {}], 'Done.']);
    assert.equal(list().length, 1); const s = list()[0];
    assert.deepEqual([s.id, s.by, s.project, s.files.join()], [j.id, 'tests', 'one', 'slug.js']); assert.match(s.failed!, /slug/); assert.match(s.change, /-exports\.slug = s => s;\n\+exports\.slug = s => s\.toLowerCase\(\)\.replace/);
    assert.equal(s.waits, undefined); assert.match(s.tried!.change, /\+exports\.slug = s => s\.toLowerCase\(\);/, 'and the attempt that failed'); assert.match(s.tried!.failed, /slug/);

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
