// A large request that is built in parts: when that is done, how a plan and checks are read, and whole runs with a stand-in for the model.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, tmpDir, until } from './helpers.ts';
import { against, buildTask, byHeadings, checksFrom, isLarge, mended, namesOn, onlyPage, outlineOf, planFrom, readJson, shorter, testTask, wholeOf, type Conduct, type Part } from '../src/core/conduct.ts';
import { wishesOf } from '../src/core/wishes.ts';

const items = (n: number, of = 'thing') => Array.from({ length: n }, (_, i) => `- it can do ${of} number ${i + 1}`).join('\n');

test('only large work is built in parts: no question, no small change, and no pasted log', () => {
  const large = (t: string, s: 'usual' | 'small' = 'usual') => isLarge(t, wishesOf(t), s);
  assert.equal(large(`Make a program.\n${items(14)}`), true); assert.equal(large(`Make a program.\n${items(6)}`), false); assert.equal(large(`Make a program.\n${items(6)}`, 'small'), true);
  assert.equal(large('Make the title green.', 'small'), false); assert.equal(large('What does this do? Why is it slow? Who calls it? Where is it kept? When does it end?', 'small'), false);
  assert.equal(large(`Repair this fault.\n\`\`\`\n${'at line 12 of the program\n'.repeat(300)}\`\`\``), false, 'a log is not counted');
  assert.equal(large(`${'The shop keeps a list of all its orders and shows them by date, with the newest one first, and nothing is lost. '.repeat(8)}\n${items(6)}\n${'It is used by one person who is not a programmer, on an old laptop, so it is quick and plain and never asks twice about the same thing at all. '.repeat(14)}`), true, 'long');
  assert.equal(onlyPage('Make a web page with a list'), true); assert.equal(onlyPage('Make a web page and a server for it'), false);
});

test('a question about a pasted text is no large work, whatever the text says', () => {
  const text = `Use of the old mill began in 1820. Keep in mind that the roads were bad. ${Array.from({ length: 30 }, (_, i) => `The mill was sold in the year ${1830 + i} for the price of ${i} horses.`).join(' ')} Visitors must see it.`;
  for (const q of ['What does this text say about the mill?', 'Explain this text to me.', 'Was steht in diesem Text?']) for (const s of ['usual', 'small'] as const) assert.equal(isLarge(`${q}\n\n${text}`, wishesOf(`${q}\n\n${text}`), s), false, q);
  const work = `Can you build this for me?\n${items(15)}`; assert.equal(isLarge(work, wishesOf(work), 'usual'), true);
});

test('JSON is read as models write it', () => {
  assert.deepEqual(readJson('Here it is:\n```json\n{"a": [1, 2,], // two\n b: \'x\', "c": "one\ntwo"}\n```'), { a: [1, 2], b: 'x', c: 'one\ntwo' });
  assert.deepEqual(readJson('<think>{"no": 1}</think> {"parts": [{"title": "One", "wishes": [1, 2]}, {"title": "Tw'), { parts: [{ title: 'One', wishes: [1, 2] }, { title: 'Tw' }] }, 'cut off');
  assert.deepEqual(readJson('As in [1], this: {"say": "a \\"b\\" {c}"}'), { say: 'a "b" {c}' }); assert.equal(readJson('I would begin with the page.'), null); assert.equal(readJson(''), null);
  assert.equal(({} as any).x, undefined); readJson('{"__proto__": {"x": 1}}'); assert.equal(({} as any).x, undefined);
});

const W = (n: number) => wishesOf(items(n));
test('every wish ends in exactly one part, whatever the plan says', () => {
  const at = (p: Part[]) => p.map(x => x.wishes), whole = (p: Part[], n: number) => assert.deepEqual(at(p).flat().sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i + 1));
  const plan = planFrom('{"design": {"files": ["a.js"], "add(x)": "adds"}, "start": "node a.js", "parts": [{"title": "One", "wishes": "1-3, 99", "files": ["./a.js", "../x", "/etc/passwd"]}, {"title": "Two", "wishes": [3, "4"]}, {"title": "Empty", "wishes": [], "files": ["b.js"]}, {"title": "Three", "wishes": [5, 6]}]}', W(6), 10)!;
  assert.deepEqual(at(plan.parts), [[1, 2, 3], [4], [5, 6]]); assert.deepEqual(plan.parts.map(p => p.files), [['a.js'], [], ['b.js']]); assert.match(plan.design, /add\(x\): adds/); assert.equal(plan.start, 'node a.js');
  const w = wishesOf('- people can log in with a password\n- the total of the bill is shown\n- a bill can be printed\n- it speaks French');
  const lost = planFrom('{"parts": [{"title": "Log in", "wishes": [1]}, {"title": "Bill and its total", "wishes": [2]}]}', w, 10)!.parts; whole(lost, 4); assert.deepEqual(lost[1].wishes, [2, 3], 'where its words are'); assert.deepEqual(lost[2].wishes, [4], 'else at the end');
  const much = planFrom('{"parts": [{"title": "All", "wishes": "1-23"}]}', W(23), 10)!.parts; whole(much, 23); assert.equal(much.length, 3); assert.ok(much.every(p => p.wishes.length <= 10)); assert.equal(much[1].title, 'All (2)');
  const many = mended(W(40).map(x => ({ title: String(x.n), wishes: [x.n], files: [], state: 'open' as const })), W(40), 5); whole(many, 40); assert.ok(many.length <= 12);
  assert.equal(planFrom('No idea.', W(4), 5), null); assert.equal(planFrom('{"parts": "many"}', W(4), 5), null);
  const h = wishesOf('# Bills\n- a bill has lines\n- a bill has a total\n# People\n- people have names\n- people can log in'), cut = byHeadings(h, 5); assert.deepEqual(cut.map(p => [p.title, p.wishes]), [['Bills', [1, 2]], ['People', [3, 4]]]);
});

test('what a builder is shown fits its memory, and has only its own wishes as the task', () => {
  const request = `Make a shop.\n${items(20)}\n\n\`\`\`\n${'x = 1\n'.repeat(2000)}\`\`\`\n${'This is a long story about the shop and its people. '.repeat(200)}`, wishes = W(20), c = { asked: request, before: '', wishes, design: 'a.js: add(x)', start: 'node a.js', checks: [], added: [{ text: 'and in green', part: 1 }] } as unknown as Conduct;
  const parts: Part[] = [{ title: 'One', wishes: [1, 2], files: ['a.js'], state: 'done' }, { title: 'Two', wishes: [3], files: ['b.js'], state: 'open' }, { title: 'Last', wishes: [4], files: [], state: 'open' }];
  const files = [{ path: 'a.js', text: 'function add(x) {\n  return x;\n}\n' }, { path: 'big.js', text: `function huge() {\n${'  // more\n'.repeat(5000)}}\n` }], t = buildTask(c, parts, 1, { files, first: ['b.js', 'a.js'], room: 12_000 });
  assert.ok(t.length < 12_500, String(t.length)); assert.match(t, /<file path="a\.js">\nfunction add\(x\)/); assert.match(t, /big\.js, 5003 lines: function huge\(\) \(1\)/); assert.doesNotMatch(t, /<file path="big/);
  const mine = t.slice(t.indexOf('YOUR PART')); assert.match(mine, /2 of 3: Two/); assert.match(mine, /3\. it can do thing number 3/); assert.doesNotMatch(mine, /number 4|number 2/); assert.match(mine, /and in green/); assert.match(mine, /leave it: Last/);
  assert.match(shorter(request, 6000), /A block of 2001 lines is left out/); assert.match(shorter(request, 6000), /number 20/); assert.equal(shorter('short', 100), 'short');
  assert.deepEqual(namesOn('<input id="new" placeholder="What?"><button id=add>Add <b>it</b></button><script>"<i id=no>"</script>'), ['input #new', 'button #add', 'button "Add it"', 'field "What?"']);
  assert.match(outlineOf([{ path: 'a.html', text: '<ul id="list"></ul>' }], 500), /a\.html, 1 lines: ul #list/); assert.deepEqual(wholeOf(files, [], 1000).map(f => f.path), ['a.js']);
});

test('checks are taken only for the sentences of the part, and a weighing counts only with words of the sentence', () => {
  const part: Part = { title: '', wishes: [1, 2], files: [], state: 'open' }, ways = { pages: [{ path: 'index.html', names: [], says: '' }], program: true };
  const l = checksFrom('{"checks": [{"wish": 1, "program": ["run node a.mjs", "says 5"]}, {"wish": 2, "page": "other.html", "steps": ["click Add"], "expect": "text: Milk"}, {"wish": 7, "program": ["run x"]}, {"wish": 1}]}', part, 3, ways);
  assert.deepEqual(l, [{ wish: 1, part: 3, program: ['run node a.mjs', 'says 5'] }, { wish: 2, part: 3, page: { page: 'index.html', steps: ['click Add'], expect: ['text: Milk'] } }]);
  assert.deepEqual(checksFrom('{"checks": [{"wish": 1, "program": ["run x"]}]}', part, 0, { ...ways, program: false }), []);
  const w = { n: 1, what: 'an empty name is refused', from: 'an empty name is refused' }; assert.equal(against('YES: "an empty name is refused"', w), true); assert.equal(against('Let me see.\n**YES**: "empty name"', w), true);
  for (const no of ['NO', 'YES', 'YES: "the message must be red and bold"', '', 'I cannot say.', 'YES: "empty name"\nNO']) assert.equal(against(no, w), false, no);
});

// ---------- whole runs

const ASK = 'Make a small program for notes.\n- one is kept\n- two is kept\n- three is kept\n- four is kept\n- five is kept\n- six is kept';
const PLAN = '{"design": "each word stands in a file of its own", "start": "node app.mjs", "parts": [{"title": "Begin", "wishes": [1, 2, 3], "files": ["a.txt"]}, {"title": "Middle", "wishes": [4, 5], "files": ["b.txt"]}, {"title": "End", "wishes": [6], "files": ["c.txt"]}]}';
const NAMES = ['', 'small', 'one', 'two', 'three', 'four', 'five', 'six'];
type Say = string | [string, string | object][];      // [file, text], or [tool, its details]
/** A core whose model is played by `play`. A program check "run cat FILE", "says X" is really looked up in the project. */
async function bench(o: { dir?: string; project?: string; strength?: string } = {}) {
  const rig = await makeRig({ delay: 5, ...(o.dir ? { dir: o.dir } : {}) }), core = rig.core, dir = o.project ?? tmpDir('conduct'); let ws = core.workspaces.list()[0]?.id;
  core.tools.unregister('try_page');
  if (!ws) { ws = core.workspaces.add(dir, true, 'notes').id; core.workspaces.update(ws, { free: true }); core.parts.terminal.allow(ws); } for (const t of ['write_file', 'edit_file']) core.tools.setPolicy(t, 'allow');
  const asked: string[] = []; core.tools.on('ask', (id: string) => { asked.push(core.tools.approvals().find((a: any) => a.id === id)?.tool ?? ''); setImmediate(() => core.tools.answer(id, true, false, false, true)); });
  const door = core.parts.terminal.door; door.free = () => true;       // where reduced rights are not to be had, a command would be asked about
  const read = (f: string) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } }, tried: string[] = [];
  core.parts.trials = { may: () => true, run: async ({ program }: { program: string[] }) => { tried.push(program.join('; ')); const f = /^run cat (\S+)/.exec(program[0])?.[1] ?? '', want = program[1].replace(/^says /, ''); return read(f).includes(want) ? { ok: true, facts: `it printed ${want}` } : { ok: false, facts: `it printed "${read(f).slice(0, 80)}", without ${want}` }; } };
  const brain = core.brains.list().find((b: any) => b.row.name === 'Coder')?.row.id ?? core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000), ctx: 32_768, strength: o.strength ?? 'small' } }).row.id;
  const calls: { kind: string; text: string; tools: string[] }[] = [], turns = new Map<string, number>(); let n = 0;
  /** kind: plan, build, repair, check, weigh, or answer. One text or a list of files to write. */
  const b = { rig, core, dir, ws, brain, asked, calls, read, tried, play: (_k: string, _t: string, _n: number): Say | Promise<Say> => 'Done.', count: (k: string) => calls.filter(c => c.kind === k).length };
  (core.brains.get(brain) as any).chat = async (req: any, ctx: any) => {
    const first = req.messages.find((m: any) => m.role === 'user')?.content ?? '', system = req.messages[0].content, last = req.messages.at(-1);
    const kind = /^You plan work/.test(system) ? 'plan' : /^You write checks/.test(system) ? 'check' : /^You compare/.test(system) ? 'weigh' : /YOUR PART: repair/.test(first) ? 'repair' : /YOUR PART,/.test(first) ? 'build' : 'answer';
    if (last.role === 'tool' && kind !== 'answer') { ctx.onDelta('Written.'); return; }
    calls.push({ kind, text: kind === 'answer' ? req.messages.map((m: any) => m.content).join('\n---\n') : first, tools: (req.tools ?? []).map((t: any) => t.name) }); turns.set(kind, (turns.get(kind) ?? 0) + 1);
    const said = await b.play(kind, first, turns.get(kind)!); if (ctx.signal.aborted) throw new Error('aborted');
    if (typeof said === 'string') ctx.onDelta(said); else ctx.onToolCalls(said.map(([p, content]) => typeof content === 'object' ? { id: `c${++n}`, name: p, args: content } : ({ id: `c${++n}`, name: 'write_file', args: { path: p, content } })));
  };
  const submit = (content = ASK, more = {}) => core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace', ...more });
  return Object.assign(b, { submit, run: async (content?: string, more = {}) => { for (const f of ['a.txt', 'b.txt', 'c.txt']) fs.rmSync(path.join(dir, f), { force: true }); return finished(core, submit(content, more).id, 40_000); }, close: () => rig.close() });
}
const partOf = (t: string) => Number(/YOUR PART, (\d)/.exec(t)![1]);
/** The file each part writes, and a check for every sentence of it. The first sentence of the request is a wish too. */
const FILE: Record<string, string> = { 1: 'a.txt', 2: 'b.txt', 3: 'c.txt' }, TEXT: Record<string, string> = { 1: 'small one two', 2: 'three four', 3: 'five six' };
const checks = (t: string) => JSON.stringify({ checks: [...t.slice(t.indexOf('Check these sentences'), t.indexOf('A check has one of')).matchAll(/^(\d+)\. /gm)].map(m => { const n = Number(m[1]); return { wish: n, program: [`run cat ${n <= 3 ? 'a.txt' : n <= 5 ? 'b.txt' : 'c.txt'}`, `says ${NAMES[n]}`] }; }) });
const usual = (kind: string, t: string): Say => (kind === 'plan' ? PLAN.replace('[6]', '[6, 7]') : kind === 'check' ? checks(t) : kind === 'build' ? [[FILE[partOf(t)], TEXT[partOf(t)]]] : kind === 'weigh' ? 'NO' : 'There it is.');

test('a large request is planned, built part by part with fresh memories, tried by Atlas, and answered once', async () => {
  const b = await bench(); b.play = usual;
  try {
    let ends = 0, most = ''; b.core.jobs.on('finished', (j: any) => { if (!j.helperOf) ends++; }); b.core.jobs.on('job', (j: any) => { const v: any = b.core.jobs.view(j); if (v.parts && !j.helperOf) most = JSON.stringify(v.parts); assert.equal(v.conduct, undefined); });
    const j = await b.run(undefined, { check: true });
    assert.equal(j.result, 'ok', j.detail); assert.equal(ends, 1); assert.equal(j.partial, 'There it is.');
    assert.deepEqual(b.calls.map(c => c.kind), ['plan', 'build', 'check', 'build', 'check', 'build', 'check', 'answer'], 'and neither a checker nor the list goes over it again');
    assert.deepEqual(j.parts.map((p: any) => [p.title, p.wishes, p.state]), [['Begin', [1, 2, 3], 'done'], ['Middle', [4, 5], 'done'], ['End', [6, 7], 'done']]); assert.match(most, /"state":"done"/);
    const [plan, one, check, two] = b.calls; assert.deepEqual(plan.tools, []); assert.deepEqual(check.tools, []); assert.deepEqual([...one.tools].sort(), ['check_project', 'edit_file', 'read_file', 'run_command', 'write_file']);
    assert.match(two.text, /<file path="a\.txt">\nsmall one two/, 'what is there is shown'); assert.match(two.text, /each word stands in a file/); assert.doesNotMatch(check.text, /small one two/, 'who writes the checks does not see the files');
    assert.ok(j.plan.every((l: any) => l.done && l.by === 'atlas' && l.own), JSON.stringify(j.plan)); assert.equal(j.plan.length, 7);
    const said = b.calls.at(-1)!; assert.match(said.text, /Atlas tried these, and they work:[\s\S]*six is kept/); assert.deepEqual(said.tools, []); assert.ok(!j.notes?.some((n: string) => /not confirmed/.test(n)), String(j.notes));
    assert.deepEqual(j.helpers.map((h: any) => h.role), ['builder', 'builder', 'builder']); assert.deepEqual(b.asked, []);
    assert.deepEqual(b.core.answers.changes(j.id, b.ws).map((f: any) => f.path), ['a.txt', 'b.txt', 'c.txt'], 'all of it can be undone with the answer');
  } finally { await b.close(); }
});

test('small work, a question, a usual model, and the setting turned off go the usual way', async () => {
  const b = await bench();
  try {
    for (const [t, more] of [['Make the title green.'], ['What is this? What does it do? Why is it here? Who made it? When was that? How long is it?'], [ASK, { space: 'app' }], [ASK, { workspaceId: undefined }], [ASK, { tools: false }]] as [string, object?][]) { const j = await b.run(t, more ?? {}); assert.equal(j.parts, undefined, t); assert.equal(b.count('plan'), 0); }
    b.core.store.setSetting('conduct', false); assert.equal((await b.run()).parts, undefined); b.core.store.setSetting('conduct', true);
    b.core.parts.terminal.door.free = () => false; assert.equal((await b.run()).parts, undefined, 'a command would bring up a question');
    b.core.workspaces.update(b.ws, { write: false }); assert.equal((await b.run()).parts, undefined); assert.equal(b.count('plan'), 0);
  } finally { await b.close(); }
});

test('a plan that cannot be read, and a wish that was forgotten: nothing is lost', async () => {
  const b = await bench(); let plan = 'I would begin with the first note.'; b.play = (k, t) => (k === 'plan' ? plan : k === 'check' ? '{"checks": []}' : usual(k, t));
  try {
    let j = await b.run(); assert.deepEqual(j.parts.flatMap((p: any) => p.wishes), [1, 2, 3, 4, 5, 6, 7]); assert.ok(j.parts.length >= 2); assert.ok(j.parts.every((p: any) => p.state === 'done'));
    // Nobody could try anything, so the answer has its tools and goes through its list as usual.
    assert.match(b.calls.find(c => c.kind === 'answer')!.text, /nobody tried these/); assert.ok(b.calls.find(c => c.kind === 'answer')!.tools.includes('write_file'));
    plan = PLAN; j = await b.run(); assert.deepEqual(j.parts.flatMap((p: any) => p.wishes).sort(), [1, 2, 3, 4, 5, 6, 7], 'number 7 was forgotten');
  } finally { await b.close(); }
});

test('a part that breaks an earlier one is repaired, with the facts', async () => {
  const b = await bench(); b.play = (k, t) => (k === 'build' && partOf(t) === 2 ? [['b.txt', TEXT[2]], ['a.txt', 'lost']] : k === 'weigh' ? 'YES: "one is kept"' : k === 'repair' ? [['a.txt', TEXT[1]]] : usual(k, t));
  b.play = (f => (k, t, n) => (k === 'weigh' ? `YES: "${/<sentence>\n(.*)\n/.exec(t)![1]}"` : f(k, t, n)))(b.play);
  try {
    const j = await b.run(); assert.equal(b.count('repair'), 1); const r = b.calls.find(c => c.kind === 'repair')!; assert.match(r.text, /"one is kept" does not work\. run cat a\.txt; says one\. What came out: it printed "lost", without one/); assert.match(r.text, /<file path="a\.txt">\nlost/);
    assert.equal(b.read('a.txt'), TEXT[1]); assert.ok(j.parts.every((p: any) => p.state === 'done')); assert.ok(j.plan.every((l: any) => l.done));
  } finally { await b.close(); }
});

test('a check that asks for something else than the request is weighed away, and the right program stays', async () => {
  const b = await bench(); b.play = (k, t) => (k === 'check' ? checks(t).replaceAll('says one', 'says ONE in bold') : k === 'weigh' ? 'NO' : usual(k, t));
  try {
    const j = await b.run(); assert.equal(b.count('weigh'), 2, 'once for each check: the wish gets one more at the end, and no later look weighs again'); assert.equal(b.count('repair'), 0); const l = j.plan.find((x: any) => x.what === 'one is kept'); assert.deepEqual([l.done, l.failed], [false, undefined]); assert.equal(j.plan.filter((x: any) => x.done).length, 6);
    assert.match(b.calls.at(-1)!.text, /nobody tried these:\n- one is kept/); assert.match(b.calls.find(c => c.kind === 'weigh')!.text, /<sentence>\none is kept\n/);
  } finally { await b.close(); }
});

test('a wish whose first check said nothing is tried once more at the end, and what only tells the background is no wish', async () => {
  const b = await bench(); let late = '';
  b.play = (k, t, n) => {
    if (k === 'plan') return PLAN.replace('[6]', '[6, 7]').replace('"parts"', '"background": [7, 5, 6], "parts"');
    if (k === 'check' && n === 1) return checks(t).replace('says one', 'says ONE in bold'); if (k === 'check' && /made before, and said nothing/.test(t)) late = t; return k === 'weigh' ? 'NO' : usual(k, t);
  };
  try {
    const j = await b.run(), l = (w: string) => j.plan.find((x: any) => x.what === w); assert.match(late, /ONE in bold/); assert.match(late, /it printed/); assert.equal(l('one is kept').by, 'atlas'); assert.equal(j.plan.filter((x: any) => x.skip).length, 1, 'a quarter at most'); assert.equal(j.plan.filter((x: any) => x.done).length, 6);
  } finally { await b.close(); }
});

test('a check that needed a later part holds at the end, without a word of a model', async () => {
  const b = await bench(); b.play = (k, t) => (k === 'check' ? checks(t).replace('run cat a.txt","says one', 'run cat c.txt","says five') : k === 'weigh' ? 'NO' : usual(k, t));
  try { const j = await b.run(); assert.equal(b.count('check'), 3); assert.ok(j.plan.every((x: any) => x.done), JSON.stringify(j.plan)); } finally { await b.close(); }
});

test('a repair that breaks something else is taken back, and what still fails is said', async () => {
  const b = await bench(); b.play = (k, t, n) => (k === 'build' && partOf(t) === 1 ? [['a.txt', 'small one']] : k === 'weigh' ? `YES: "${/<sentence>\n(.*)\n/.exec(t)![1]}"` : k === 'repair' ? [['a.txt', `two, try ${n}`]] : usual(k, t));
  try {
    const j = await b.run(); assert.equal(b.read('a.txt'), 'small one', 'as it was before the repairs'); assert.equal(b.count('repair'), 4, 'three for the part, each told what the last one broke, and one at the end');
    assert.equal(j.parts[0].state, 'faults'); assert.equal(j.parts[1].state, 'done'); const l = j.plan.find((x: any) => x.what === 'two is kept'); assert.match(l.failed, /without two/); assert.equal(l.done, false); assert.equal(j.plan.filter((x: any) => x.done).length, 6);
    assert.match(b.calls.at(-1)!.text, /do NOT work:\n- two is kept/); assert.equal(b.core.answers.changes(j.id, b.ws).length, 3); assert.ok(!b.core.answers.stands(j.id, b.ws).undone);
    b.core.answers.undo(j.id, b.ws); assert.deepEqual(fs.readdirSync(b.dir), []);
  } finally { await b.close(); }
});

test('a repair that repairs much and breaks one thing is taken back too, and the next one is told', async () => {
  const b = await bench(), told: string[] = []; b.play = (k, t, n) => { if (k === 'repair') told.push(t); return k === 'build' && partOf(t) === 1 ? [['a.txt', 'one']] : k === 'weigh' ? `YES: "${/<sentence>\n(.*)\n/.exec(t)![1]}"` : k === 'repair' ? [['a.txt', n === 1 ? 'small two' : 'small one two']] : usual(k, t); };
  try {
    const j = await b.run(); assert.equal(b.count('repair'), 2); assert.match(told[1], /taken back, because it broke what had worked[^:]*: "one is kept"/); assert.match(told[1], /<file path="a\.txt">\none\n/); assert.equal(b.read('a.txt'), 'small one two'); assert.ok(j.plan.every((l: any) => l.done)); assert.ok(j.parts.every((p: any) => p.state === 'done'));
  } finally { await b.close(); }
});

test('pages are opened by Atlas: one with a fault goes to repair, and a check that cannot be carried out is written once more', async () => {
  const b = await bench(), { core } = b, SHOWS = '<button id="add">Add</button> one two three four five six small'; const opened: string[][] = [];
  if (!core.tools.offer({ userId: 'owner', isOwner: true, space: 'workspace', workspaceId: b.ws, signal: new AbortController().signal } as any, ['try_page']).length) core.tools.register({ name: 'try_page', title: 'Try out a web page', group: 'Files', risk: 'look', description: 'Tries a page.', parameters: { type: 'object', properties: {} }, run: async () => '' });
  core.parts.trials.may = () => false; core.parts.pages.room = ['room'];
  core.parts.pages.trial = async (_w: any, p: string, steps: any[]) => { const text = b.read(p), v = { text, buttons: ['Add'], canvas: 0, moved: 1 }; opened.push(steps.map(s => s.text)); return { start: p, trial: { seen: [v, ...steps.map(s => ({ ...v, ...(s.text === 'Nowhere' ? { said: 'there is no such button' } : {}) }))], faults: /broken/.test(text) ? [{ text: 'x is not defined', times: 1, step: 0 }] : [], boxes: [], outside: [], missing: [] } }; };
  let checks1 = 0; b.play = (k, t) => (k === 'plan' ? PLAN : k === 'build' ? [['index.html', partOf(t) === 1 ? 'broken' : `${SHOWS} ${partOf(t)}`]] : k === 'repair' ? [['index.html', SHOWS]] : k === 'check' ? JSON.stringify({ checks: [{ wish: Number(/^(\d)\. .*kept/m.exec(t.slice(t.indexOf('Check these sentences')))?.[1]), page: 'index.html', steps: [checks1++ ? 'click Add' : 'click Nowhere'], expect: ['text: Add'] }] }) : 'There it is.');
  try {
    const j = await b.run('Make a web page for notes.\n' + ASK.split('\n').slice(1).join('\n')); assert.equal(j.result, 'ok', j.detail); assert.equal(b.count('repair'), 1); assert.match(b.calls.find(c => c.kind === 'repair')!.text, /index\.html has a fault as soon as it is opened: x is not defined/);
    const c = b.calls.filter(x => x.kind === 'check').map(x => x.text); assert.match(c[1], /could not be carried out[\s\S]*Nowhere/); assert.match(c.at(-1)!, /index\.html has: button #add, button "Add"/); assert.ok(opened.some(s => s[0] === 'Add'));
    assert.ok(j.plan.filter((l: any) => l.done && l.check.page === 'index.html').length >= 3, JSON.stringify(j.plan));
  } finally { await b.close(); }
});

test('a pause in the middle keeps the parts, and the work goes on after it', async () => {
  const b = await bench(); let there = false; b.play = async (k, t) => { if (k === 'build' && partOf(t) === 2 && !there) { there = true; await new Promise(r => setTimeout(r, 300)); } return usual(k, t); };
  try {
    const job = b.submit(), end = finished(b.core, job.id, 20_000); await until(() => there); await b.core.jobs.pauseRunning(); await until(() => job.state === 'paused'); b.core.jobs.resumePaused(); const j = await end;
    assert.equal(j.result, 'ok', j.detail); assert.equal(b.count('plan'), 1); assert.equal(b.count('build'), 4, 'only the part that was cut off begins again'); assert.ok(j.parts.every((p: any) => p.state === 'done'));
  } finally { await b.close(); }
});

test('Stop ends everything at once, also in the middle of a part', async () => {
  const b = await bench(); let there = false; b.play = async (k, t) => { if (k === 'build' && partOf(t) === 2) { there = true; await new Promise(r => setTimeout(r, 400)); } return usual(k, t); };
  try {
    const job = b.submit(), end = finished(b.core, job.id); await until(() => there); await b.core.jobs.stopJob(job.id); const j = await end;
    assert.equal(j.result, 'stopped'); assert.equal(b.count('build'), 2); assert.equal(b.core.jobs.live.size, 0); assert.deepEqual(j.parts.map((p: any) => p.state), ['done', 'working', 'open']); assert.equal(b.count('answer'), 0);
  } finally { await b.close(); }
});

test('after a restart the work goes on at the part that was open', async () => {
  let b = await bench(), there = false; const { dir } = b.rig, project = b.dir; b.play = async (k, t) => { if (k === 'build' && partOf(t) === 2) { there = true; await new Promise(r => setTimeout(r, 300)); } return usual(k, t); };
  const job = b.submit(); await until(() => there); await b.close();
  b = await bench({ dir, project }); b.play = usual;
  try {
    const held: any = b.core.jobs.held.get(job.id); assert.deepEqual(held.parts.map((p: any) => p.state), ['done', 'working', 'open']);
    const end = finished(b.core, job.id, 20_000); b.core.jobs.resumeHeld(job.id, { note: '[Atlas] It was closed meanwhile.' }); const j = await end;
    assert.equal(j.result, 'ok', j.detail); assert.deepEqual(b.calls.map(c => c.kind), ['build', 'check', 'build', 'check', 'answer']); assert.match(b.calls[0].text, /YOUR PART, 2 of 3[\s\S]*was cut off/); assert.ok(j.plan.every((l: any) => l.done), JSON.stringify(j.plan));
  } finally { await b.close(); }
});

test('what the person adds goes to the next part', async () => {
  const b = await bench(); let id = ''; b.play = (k, t) => { if (k === 'build' && partOf(t) === 1) b.core.jobs.remark(id, 'the seventh is kept'); if (k === 'build' && partOf(t) === 3) b.core.jobs.remark(id, 'the eighth is kept'); if (k === 'build' && partOf(t) === 4) return [['d.txt', 'eighth']]; return k === 'check' ? checks(t.replace(/^(?:8|9)\. .*$/gm, '')) : usual(k, t); };
  try {
    let heard = 0; b.core.jobs.on('heard', () => { heard++; }); const job = b.submit(); id = job.id; const j = await finished(b.core, id);
    const builds = b.calls.filter(c => c.kind === 'build'); assert.match(builds[1].text, /The person added this[\s\S]*the seventh is kept/); assert.doesNotMatch(builds[2].text, /seventh is kept\n<\/added>/); assert.equal(builds.length, 4, 'after the last part comes one more'); assert.match(builds[3].text, /the eighth is kept/);
    assert.equal(heard, 2); assert.equal(j.remarks, undefined); assert.equal(j.plan.length, 9);
  } finally { await b.close(); }
});

test('a word of thanks is no new part, and a polite question that asks for work is one', async () => {
  const b = await bench(); let id = ''; b.play = (k, t) => { if (k === 'build' && partOf(t) === 1) { b.core.jobs.remark(id, 'Thanks!'); b.core.jobs.remark(id, 'Is it ready soon?'); } if (k === 'build' && partOf(t) === 2) b.core.jobs.remark(id, 'Can you also keep the seventh?'); return k === 'check' ? checks(t.replace(/^8\. .*$/gm, '')) : usual(k, t); };
  try {
    const job = b.submit(); id = job.id; const j = await finished(b.core, id), builds = b.calls.filter(c => c.kind === 'build'); assert.equal(j.result, 'ok', j.detail);
    assert.equal(builds.length, 3); assert.doesNotMatch(builds.map(c => c.text).join('\n'), /Thanks!|ready soon/); assert.match(builds[2].text, /keep the seventh/); assert.match(b.calls.at(-1)!.text, /ready soon/, 'what is asked is answered at the end');
  } finally { await b.close(); }
});

test('a repair that is taken back leaves what a command changed in files Atlas never wrote', async () => {
  const b = await bench();
  try {
    const { answers, workspaces } = b.core, id = b.ws, put = (p: string, t: string) => { answers.wrote('jback', id, workspaces.write(id, p, t)); }; for (const f of ['person.txt', 'both.txt', 'gone.txt']) fs.writeFileSync(path.join(b.dir, f), 'old'); put('own.txt', 'one');
    const mark = answers.mark('jback', id), door = (p: string, t: string) => { const kept = workspaces.write(id, p, t); answers.wrote('jback', id, { ...kept, by: 'command' }); };
    put('own.txt', 'two'); put('both.txt', 'worse'); door('both.txt', 'worse still'); door('person.txt', 'written by the person meanwhile'); door('new.txt', 'also'); answers.deleted('jback', id, 'gone.txt', workspaces.delete(id, 'gone.txt').kept, false, 'command');
    assert.deepEqual(answers.backTo('jback', id, mark).undone.sort(), ['both.txt', 'gone.txt', 'own.txt']); assert.deepEqual(['own.txt', 'both.txt', 'gone.txt', 'person.txt', 'new.txt'].map(b.read), ['one', 'old', 'old', 'written by the person meanwhile', 'also']);
    answers.undo('jback', id); assert.equal(b.read('person.txt'), 'old', 'the person can still undo all of it'); assert.equal(b.read('own.txt'), '');
  } finally { await b.close(); }
});

test('a file the person puts back while a repair goes on does not mix up what the repair did', async () => {
  const b = await bench();
  try {
    const { answers, workspaces } = b.core, id = b.ws, put = (p: string, t: string) => { answers.wrote('jmix', id, workspaces.write(id, p, t)); }; put('a.txt', 'one'); put('b.txt', 'one');
    const mark = answers.mark('jmix', id); put('b.txt', 'worse'); assert.equal(answers.putBack('jmix', id, 'a.txt').done, true); put('c.txt', 'worse'); assert.equal(answers.bringBack('jmix', id, 'a.txt').done, true);
    assert.deepEqual(answers.backTo('jmix', id, mark).undone.sort(), ['b.txt', 'c.txt']); assert.deepEqual(['a.txt', 'b.txt', 'c.txt'].map(b.read), ['one', 'one', '']);
  } finally { await b.close(); }
});

test('it always ends: a model that writes nothing, one that fails, and the limit of rounds', async () => {
  const b = await bench();
  try {
    b.play = k => (k === 'plan' ? PLAN : 'I made it all.'); let j = await b.run(); assert.equal(j.result, 'ok'); assert.equal(j.parts, undefined, 'then the usual way'); assert.equal(b.count('build'), 4); assert.ok(b.calls.at(-1)!.tools.includes('write_file'));
    b.calls.length = 0; b.play = (k, t) => { if (k === 'build' && partOf(t) === 2) throw Object.assign(new Error('It broke.'), { final: true }); return usual(k, t); }; j = await b.run(); assert.equal(j.result, 'ok'); assert.equal(b.read('c.txt'), TEXT[3], 'the next part is built all the same'); assert.equal(j.parts[1].state, 'done');
    b.calls.length = 0; b.play = usual; b.core.parts.conduct.limits.rounds = 6; j = await b.run(); assert.equal(j.result, 'ok'); assert.ok(b.count('build') < 3); assert.match(b.calls.at(-1)!.text, /NOT built, because the limit/); assert.ok(j.notes.some((n: string) => /one answer had taken too long/.test(n)));
  } finally { await b.close(); }
});

test('tests of the project that a repair would break count too, and those that failed before do not', async () => {
  delete process.env.NODE_TEST_CONTEXT; const b = await bench();
  try {
    fs.mkdirSync(path.join(b.dir, 'test')); fs.writeFileSync(path.join(b.dir, 'package.json'), '{"type":"module","scripts":{"test":"node --test"}}'); fs.writeFileSync(path.join(b.dir, 'sum.js'), 'export const sum = (a, b) => a + b;\n');
    fs.writeFileSync(path.join(b.dir, 'test', 'sum.test.js'), "import test from 'node:test';\nimport assert from 'node:assert';\nimport { sum } from '../sum.js';\ntest('adds', () => { assert.equal(sum(1, 2), 3); });\ntest('old fault', () => { assert.equal(1, 2); });\n");
    b.play = (k, t) => (k === 'build' && partOf(t) === 2 ? [['b.txt', TEXT[2]], ['sum.js', 'export const sum = (a, b) => a - b;\n']] : k === 'repair' ? [['sum.js', 'export const sum = (a, b) => a + b;\n']] : usual(k, t)); const j = await b.run();
    assert.equal(b.count('repair'), 1); assert.match(b.calls.find(c => c.kind === 'repair')!.text, /Tests of the project fail \(1 failed before this work began\)[\s\S]*adds/); assert.match(b.read('sum.js'), /a \+ b/); assert.deepEqual([j.conduct.tests.passed, j.conduct.tests.failed], [1, 1]); assert.ok(j.parts.every((p: any) => p.state === 'done'));
  } finally { await b.close(); }
});

test('builders are told the notes of the project and what its README demands', async () => {
  const b = await bench(); b.play = usual; fs.writeFileSync(path.join(b.dir, 'AGENTS.md'), 'Write every file in small letters.'); fs.writeFileSync(path.join(b.dir, 'README.md'), '# Notes\n\n## Rules\n\nA word must never stand in a file twice.\n');
  const systems: string[] = [], chat = (b.core.brains.get(b.brain) as any).chat; (b.core.brains.get(b.brain) as any).chat = (req: any, ctx: any) => { systems.push(req.messages[0].content); return chat(req, ctx); };
  try {
    await b.run(); const of = (r: RegExp) => systems.filter(s => r.test(s)); assert.ok(of(/^You are a builder/).length >= 3);
    for (const s of of(/^You are a builder/)) { assert.match(s, /every file in small letters/); assert.match(s, /never stand in a file twice/); } assert.match(of(/^You plan work/)[0], /every file in small letters/); assert.doesNotMatch(of(/^You write checks/)[0], /small letters/);
  } finally { await b.close(); }
});

test('pictures that the parts ask for are made together at the end, in one swap, and plain ones stand in until then', async () => {
  const b = await bench(), made: string[] = [], phases: string[] = [], before: boolean[] = []; b.core.tools.setPolicy('make_pictures', 'allow');
  const pic = (path: string, people = 'none') => ({ pictures: [{ path, shows: `A wooden stage in warm light, seen from ${path}.`, people, width: 640, height: 400 }] });
  b.play = async (k, t) => { if (k === 'build') phases.push((await show()).batches[0]?.phase ?? 'none'); return (k === 'build' ? [...usual(k, t) as [string, string][], ...(partOf(t) === 1 ? [['make_pictures', pic('img/a.png')], ['make_pictures', pic('img/anna.png', 'real')]] : partOf(t) === 2 ? [['make_pictures', pic('img/b.png', 'made_up')]] : []) as [string, object][]] : usual(k, t)); };
  b.core.jobs.on('job', (j: any) => { if (j.kind !== 'image' || j.state !== 'running' || made.includes(j.id)) return; made.push(j.id); before.push(fs.existsSync(path.join(b.dir, 'c.txt'))); });
  const show = async () => (await fetch(`${b.core.url}/api/project-pictures/${b.ws}`, { headers: { Authorization: `Bearer ${b.core.token}` } })).json() as Promise<any>;
  try {
    const j = await b.run(`${ASK}\n- the web page shows photos of the stage`); assert.equal(j.result, 'ok', j.detail);
    assert.ok(b.calls.filter(c => c.kind === 'build').every(c => c.tools.includes('make_pictures'))); assert.deepEqual(before, [true, true], 'after the last part, and only the two that are due');
    const v = await show(), of = (p: string) => v.pictures.find((x: any) => x.path === p); assert.equal(v.batches.length, 1); assert.equal(v.batches[0].phase, 'done'); assert.equal(phases.join(), 'none,later,later,later');
    assert.deepEqual(v.batches[0].items.map((i: any) => [i.path, i.state]).sort(), [['img/a.png', 'done'], ['img/anna.png', 'photo'], ['img/b.png', 'done']]); assert.equal(of('img/a.png').due, undefined); assert.ok(of('img/a.png').model); assert.equal(of('img/anna.png').photo, true);
    const said = b.calls.at(-1)!.text; assert.match(said, /2 pictures for this work were made/); assert.match(said, /people in them are made up/); assert.match(said, /grey places for photos of real people/); assert.equal(j.conduct.pictures, undefined);
    assert.deepEqual(b.core.answers.changes(j.id, b.ws).map((f: any) => f.path).sort(), ['a.txt', 'b.txt', 'c.txt', 'img/a.png', 'img/anna.png', 'img/b.png']);
  } finally { await b.close(); }
});

const WANTS_TESTS = ASK.replace('- six is kept', '- tests that run with node --test');
test('a wish for tests counts only when they ran: nobody may run commands here, and then Atlas runs them itself', async () => {
  const b = await bench(); b.play = (k, t) => (k === 'build' && partOf(t) === 3 ? [['c.test.mjs', 'six']] : usual(k, t));
  try {
    const line = (j: any) => j.plan.find((l: any) => /node --test/.test(l.what)), offer = b.core.parts.terminal.allowed; b.core.parts.terminal.allowed = () => false;
    let j = await b.run(WANTS_TESTS); assert.equal(j.result, 'ok', j.detail); assert.deepEqual([line(j).done, line(j).by], [false, undefined], JSON.stringify(j.plan));
    assert.match(b.calls.at(-1)!.text, /Nobody has run the tests\. Say so plainly[^]*has not allowed commands in this folder/); assert.ok(!b.calls.some(c => c.kind === 'check' && /node --test/.test(c.text.split('Check these sentences')[1] ?? '')));
    // Commands are allowed: the run of all tests ticks the line, and no model writes a check for it.
    b.core.parts.terminal.allowed = offer; b.calls.length = 0; let bad = 0; fs.rmSync(path.join(b.dir, 'c.test.mjs'), { force: true });
    const call = b.core.tools.call.bind(b.core.tools); b.core.parts.checks.runs = () => true;
    b.core.tools.call = (async (c: any, ctx: any) => { if (c.name !== 'check_project') return call(c, ctx); if (!b.read('c.test.mjs')) return { ok: false, text: 'no tests' }; b.core.jobs.saw(ctx.jobId, { what: 'tests', command: 'node --test', scope: 'all', state: bad ? 'failed' : 'passed', passed: 13 - bad, failed: bad }); return { ok: true, text: '' }; }) as any;
    j = await b.run(WANTS_TESTS); assert.deepEqual([line(j).done, line(j).by, line(j).seen], [true, 'atlas', 'the tests were run, and 13 passed'], JSON.stringify(j.plan)); assert.match(b.calls.at(-1)!.text, /they work:[^]*node --test/); assert.doesNotMatch(b.calls.at(-1)!.text, /Nobody has run/);
    bad = 1; fs.rmSync(path.join(b.dir, 'c.test.mjs'), { force: true }); j = await b.run(WANTS_TESTS); assert.deepEqual([line(j).done, line(j).failed], [false, 'the tests were run: 12 passed and 1 failed']);
  } finally { await b.close(); }
});

test('who writes the checks is pointed to "all" and to a form left as it shows, and only where a sentence speaks of them', () => {
  const wishes = wishesOf('- a form to add an entry with an amount and a type\n- a table of all entries\n- the title is green'), c = { asked: 'x', before: '', wishes, design: '', start: '', checks: [], added: [] } as unknown as Conduct, part = (w: number[]): Part => ({ title: '', wishes: w, files: [], state: 'open' });
  const names = namesOn('<input id="amount"><select id="type"><option>Expense</option><option selected>Income</option></select>'); assert.deepEqual(names, ['input #amount', 'select #type (shows "Income" at first)']);
  const ways = { pages: [{ path: 'index.html', names, says: '' }], program: false }, t = testTask(c, part([1, 2, 3]), ways);
  assert.match(t, /For sentence 2: "all" or "every"/); assert.match(t, /For sentence 1: where the page has a form/); assert.match(t, /shows "Income" at first/);
  assert.doesNotMatch(testTask(c, part([3]), ways), /For sentence/); assert.doesNotMatch(testTask(c, part([1]), { pages: [], program: true }), /has a form/);
});
