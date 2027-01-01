// The list Atlas makes itself: every wish of a request is on it, in the words of the request, and none counts as done on the word of the model alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MOST_WISHES, asksTests, kindOf, lineOf, noTestRan, oneChange, testRun, wishesOf } from '../src/core/wishes.ts';
import { checkFrom, openWords, rowsFrom, setAside } from '../src/core/gate.ts';
import type { PlanLine } from '../src/core/jobs.ts';
import { makeRig, finished, textCfg, tmpDir } from './helpers.ts';

const lines = (r: string) => wishesOf(r).map(lineOf);

test('a shop page: nested points, a heading, an example in quotes, and no pleasantries', () => {
  assert.deepEqual(lines(`Hi Atlas! I run a small bakery in Ulm. Please build a page for my shop. It should show:
- a list of breads with prices, e.g. "Rye. 4.50 EUR"
- a cart
  - it shows the total
  - pressing Remove takes one away
- opening hours (Mon. to Fri., 7 a.m. to 6 p.m.)

Use only one file, index.html. No frameworks; no tracking. Thanks a lot!`),
  ['Please build a page for my shop', 'a list of breads with prices, e.g. "Rye. 4.50 EUR"', 'a cart: it shows the total', 'a cart: pressing Remove takes one away', 'opening hours (Mon. to Fri., 7 a.m. to 6 p.m.)', 'Use only one file, index.html', 'No frameworks', 'no tracking']);
});

test('a repair with a log: the log stays whole and goes with the wish before it', () => {
  const log = "TypeError: Cannot read properties of undefined (reading 'price')\n    at total (cart.js:12:18)\n    at main (cart.js:30:3)";
  const w = wishesOf(`The total in cart.js is wrong. Here is what I get:\n\n${log}\n\nFix the cause and rename getTtl to getTotal. Do not touch v1.2.3 of the schema.`);
  assert.deepEqual(w.map(lineOf), ['The total in cart.js is wrong', 'Fix the cause', 'rename getTtl to getTotal', 'Do not touch v1.2.3 of the schema']);
  assert.ok(w[0].from.includes('at main (cart.js:30:3)'));
  const fenced = wishesOf('Make a clock\n\n```js\nconst a = 1;\n- no item. Not a wish.\n```\nIt ticks. It shows seconds.');
  assert.deepEqual(fenced.map(x => x.what), ['Make a clock', 'It ticks', 'It shows seconds']); assert.match(fenced[0].from, /Not a wish/);
  // between two lines of a log somebody may have written a wish: when in doubt it stays
  assert.ok(lines('Look at this:\n2026-01-01 10:00:01 ERROR no such table\nalso make the header blue\n2026-01-01 10:00:02 INFO end').some(l => /make the header blue/.test(l)));
  assert.deepEqual(lines('Change the config to\n\n    {\n      "a": 1\n    }\n\nand restart nothing.'), ['Change the config to', 'and restart nothing']);
});

test('a refactor: headings go along with what stands under them, also "Do not use"', () => {
  assert.deepEqual(lines(`# Refactor storage

## Files
1. Split store.js into read.js and write.js. Keep the names of all functions. Every caller must still work, also the ones in tools/ that are used by nobody but me at the moment.
2. Remove dead code

Do not use:
- lodash
- classes

## Tests
All tests must pass.`), ['Refactor storage', 'Files: Split store.js into read.js and write.js', 'Split store.js into read.js and write.js: Keep the names of all functions',
    'Split store.js into read.js and write.js: Every caller must still work, also the ones in tools/ that are used by nobody but me at the moment', 'Files: Remove dead code', 'Do not use: lodash', 'Do not use: classes', 'Tests: All tests must pass']);
});

test('a script, a server and a game in plain sentences; numbers, files, addresses and brackets cut nothing', () => {
  assert.deepEqual(lines('write a python script that reads bank.csv and prints the sum per month. it must work with python 3.8. also add a --json flag. empty lines are skipped'),
    ['write a python script that reads bank.csv and prints the sum per month', 'it must work with python 3.8', 'add a --json flag', 'empty lines are skipped']);
  assert.deepEqual(lines('Create a server in server.mjs using only node:http. POST /items adds one, e.g. {"name":"Milk. Fresh"}. Read https://example.org/a.b?c=1. The answer has a version (see 2.1. It is old). Unknown paths give 404.'),
    ['Create a server in server.mjs using only node:http', 'POST /items adds one, e.g. {"name":"Milk. Fresh"}', 'Read https://example.org/a.b?c=1', 'The answer has a version (see 2.1. It is old)', 'Unknown paths give 404']);
  assert.deepEqual(lines('Make a snake game\nwith arrow keys\nand a score\nSpeed goes up. Game over shows "Game over. Try again?" and Space restarts.'),
    ['Make a snake game', 'with arrow keys and a score', 'Speed goes up', 'Game over shows "Game over. Try again?" and Space restarts']);
  assert.deepEqual(lines('Commands:\n  add <text>   adds a note\n  list         shows all\n\nRules:\n1) Exit code 2 on wrong use,\n   with a line on stderr.\n2) No packages.'),
    ['Commands: add <text> adds a note', 'Commands: list shows all', 'Rules: Exit code 2 on wrong use, with a line on stderr', 'Rules: No packages']);
});

test('two orders in one sentence are two wishes only when that is safe', () => {
  assert.deepEqual(lines('Add a search box and make the header blue.'), ['Add a search box', 'make the header blue']);
  for (const s of ['Create a list and add it to the page', 'Load the file and remove empty rows', 'Add a box for the name and the age', 'If it is empty, show a hint and add a button to the page']) assert.deepEqual(lines(s), [s]);
});

test('German, French, Spanish, and languages without spaces between sentences', () => {
  assert.deepEqual(lines('Baue einen Server mit Node. Er soll am 3. Mai fertig sein. Man kann Personen anlegen, z. B. mit Name und Alter. Ungültige Daten geben 400 zurück; doppelte Namen 409. Vielen Dank im Voraus!'),
    ['Baue einen Server mit Node', 'Er soll am 3. Mai fertig sein', 'Man kann Personen anlegen, z. B. mit Name und Alter', 'Ungültige Daten geben 400 zurück', 'doppelte Namen 409']);
  assert.deepEqual(lines("Crée une page avec un chronomètre. Le bouton « Démarrer. » lance le temps. Ajoute un bouton pause et change la couleur du fond. Merci d'avance !"),
    ['Crée une page avec un chronomètre', 'Le bouton « Démarrer. » lance le temps', 'Ajoute un bouton pause', 'change la couleur du fond']);
  assert.deepEqual(lines('Tengo una tienda. Crea una página con mis productos. ¿Puedes añadir un buscador? El total debe incluir el IVA.'), ['Crea una página con mis productos', '¿Puedes añadir un buscador?', 'El total debe incluir el IVA']);
  assert.deepEqual(lines('ボタンを押すとゲームが始まる。スコアを表示してください。音は「ピッ。」と鳴る。'), ['ボタンを押すとゲームが始まる', 'スコアを表示してください', '音は「ピッ。」と鳴る']);
  assert.deepEqual(lines('请做一个待办事项页面。可以添加任务；可以删除任务。'), ['请做一个待办事项页面', '可以添加任务', '可以删除任务']);
});

test('at most 40, and nothing is dropped; short requests stay short', () => {
  const w = wishesOf(['# Rooms', ...Array.from({ length: 60 }, (_, i) => `- wish number ${i}`), '# Doors', ...Array.from({ length: 9 }, (_, i) => `- door ${i}`)].join('\n'));
  assert.equal(w.length, MOST_WISHES); assert.deepEqual(w.map(x => x.n), Array.from({ length: 40 }, (_, i) => i + 1));
  const all = w.map(x => x.what).join('; '); for (let i = 0; i < 60; i++) assert.match(all, new RegExp(`wish number ${i}(?!\\d)`)); for (let i = 0; i < 9; i++) assert.match(all, new RegExp(`door ${i}`));
  assert.ok(w.every(x => !(/wish/.test(x.what) && /door/.test(x.what))), 'only neighbours under one heading');
  assert.deepEqual(lines('hello'), []); assert.deepEqual(lines('Make the title red.'), ['Make the title red']); assert.deepEqual(lines(''), []);
  assert.deepEqual(lines('I have a page that is broken. Thanks'), ['I have a page that is broken'], 'what may matter stays');
  assert.deepEqual(lines('These were not confirmed yet. Put them on your list in the same words, finish each one, and try it the way I would:\n- Files: a red door\n- a bell'), ['Files: a red door', 'a bell'], '"Finish these" gives the same lines again');
});

test('every word of a request without pleasantries is found again in its wishes', () => {
  for (const r of ['1. Login\n2. Logout\n   - with a question first\n3. Reset: send a mail. The link ends after 30 min. Then show "Done!" and go back to the start page of the shop, where the cart is still full.\nNo cookies',
    '**Look**\ndark, big buttons\n\n**Sound.** Off at first; a button turns it on.\n* Keys 1 to 5 switch patterns\n+ Space stops all']) {
    const all = wishesOf(r).map(w => `${w.under ?? ''} ${w.what} ${w.from}`).join(' '); for (const w of r.match(/\p{L}+/gu)!) assert.ok(all.includes(w), `${w} of ${r}`);
  }
});

test('work, a question, or not sure', () => {
  for (const r of ['Build a page. It is blue. It has a clock.', 'can you make the game faster? also the score is wrong', 'Könntest du die Seite ändern?', 'The button must be red. The text should be larger.', 'スコアを表示してください。']) assert.equal(kindOf(r), 'work', r);
  for (const r of ['How does the cache work? Why is it slow at first? What would you do?', 'Explain how store.js works. Which parts are slow?', 'Can you explain the cache to me?', 'Look at the code. Do not change anything. Make a list of what is slow.', 'Warum ist das so? Was rätst du mir?']) assert.equal(kindOf(r), 'talk', r);
  assert.equal(kindOf('the cart loses its items'), 'unsure');
});

const own = (...what: string[]): PlanLine[] => what.map(w => ({ what: w, done: false, own: true }));

test('a line is named by its number or its words, and a shorter wording never takes its place', () => {
  const old = own('Cart: it shows the total of all products', 'Cart: Remove takes one away', 'a footer'), says: string[] = [], one = (l: any) => rowsFrom([l], old, says)[0];
  assert.equal(one({ n: 2, done: true }).was, old[1]); assert.equal(one({ n: '3' }).was, old[2]); assert.equal(one(3).was, old[2]); assert.equal(one({ what: '2. [ ] Cart: Remove takes one away' }).was, old[1]);
  assert.equal(one({ n: 1, what: 'the cart total is shown', done: true }).was, old[0]); assert.equal(one({ what: 'the cart', done: true }).was, undefined, 'a part of a line is not the line');
  assert.equal(one({ what: 'shows the total of all products', done: true }).was, old[0]); assert.equal(one({ what: 'a dark mode' }).was, undefined);
  assert.equal(one({ n: 9 }), undefined); assert.match(says.at(-1)!, /no line 9: the list has 3/);
  assert.equal(rowsFrom([{ n: 1, done: true }, { n: 1, done: true }], old, says).length, 1); assert.match(says.at(-1)!, /came twice/);
});

test('mere background: only lines of the list by Atlas, only with a reason, never more than a third', () => {
  const old = own('a', 'b', 'c', 'd', 'e', 'f').map((l, i) => (i === 5 ? { ...l, failed: 'it was red' } : l)), says: string[] = [], go = (...l: any[]) => setAside(rowsFrom(l, old, says), old, says);
  const r = go({ n: 1, skip: 'it only says who asks' }, { n: 2, skip: true }, { n: 3, skip: 'tells about the shop' }, { n: 4, skip: 'one more of these' }, { n: 6, skip: 'too hard to do' });
  assert.deepEqual(r.map(l => [l.what, l.done, l.skip]), [['a', false, 'it only says who asks'], ['c', false, 'tells about the shop']]);
  assert.match(says.join('\n'), /"b" stays open: say in "skip" why[^]*"d" stays open: no more than 2[^]*"f" stays open: Atlas or you tried it/);
  assert.deepEqual(setAside(rowsFrom([{ what: 'mine', skip: 'not needed any more' }], [{ what: 'mine', done: false }], says), [{ what: 'mine', done: false }], says), []);
});

test('the check of a program, in the forms a small model writes', () => {
  const p = (l: any) => checkFrom(l)?.program;
  assert.deepEqual(p({ try: ['run node a.mjs', 'says 5'] }), ['run node a.mjs', 'says 5']); assert.deepEqual(p({ try: 'file a.csv: x,y\n1,2\nrun node a.mjs a.csv\nsays 3' }), ['file a.csv: x,y\n1,2', 'run node a.mjs a.csv', 'says 3']);
  assert.deepEqual(p({ steps: ['start node s.mjs', 'GET /items'], expect: 'status 200' }), ['start node s.mjs', 'GET /items', 'status 200']); assert.deepEqual(p({ try: ['run x'], expect: 'text: hello' }), ['run x', 'says hello']);
  assert.equal(p({ page: 'a.html', steps: ['press 1'], expect: 'looks changed' }), undefined); assert.equal(checkFrom({ what: 'x' }), null);
});

test('open lines are named with their own numbers, a few at a time', () => {
  const p = own(...Array.from({ length: 12 }, (_, i) => `thing ${i + 1}`)); p[0].done = true; p[1].skip = 'only a greeting'; p[2].failed = 'it said 4';
  const t = openWords(p, { page: false, program: true }); assert.doesNotMatch(t, /thing 1\n|thing 2\n/); assert.match(t, /\n3\. \[ \] thing 3 \(Atlas tried it: it said 4\)\n4\./); assert.match(t, /and 2 more after these/); assert.match(t, /"try"/); assert.doesNotMatch(t, /"page"/);
});

// ---------- in a real answer

type Out = { ok: boolean; facts: string; hint?: boolean; cannot?: boolean };
async function bench() {
  const rig = await makeRig({ delay: 5 }), { core } = rig;
  const brain = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2', '--words', '5']), ctx: 32_768 } }).row.id;
  const dir = tmpDir('wishes'), ws = core.workspaces.add(dir, true).id, runs: string[][] = [], state = { may: true, out: (_: string[]): Out => ({ ok: true, facts: 'it said 5' }) };
  core.tools.setPolicy('write_file', 'allow'); core.tools.unregister('try_page');
  // A stand-in for parts/trials.ts.
  core.parts.trials = { may: () => state.may, run: async (c: { program: string[] }) => { runs.push(c.program); return state.out(c.program); } };
  const use = (t: string, a: object) => `use ${t} ${JSON.stringify(a)}`;
  const ask = (words: string, ...c: string[]) => finished(core, core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content: [words, ...c, 'report'].join(' then ') }], tools: true, workspaceId: ws, space: 'workspace' }).id, 60_000);
  const said = (j: any, name = 'keep_plan') => j.messages.filter((m: any) => m.role === 'tool' && m.name === name).map((m: any) => m.content as string), sentBack = (j: any) => j.messages.filter((m: any) => m.own && m.role === 'user' && /^\[Atlas\]/.test(m.content)).map((m: any) => m.content as string);
  return { rig, core, dir, ws, runs, state, use, plan: (...l: any[]) => use('keep_plan', { lines: l }), write: (p: string, content: string) => use('write_file', { path: p, content }), ask, said, sentBack };
}
const WORDS = 'Please make a tool that adds numbers.\nIt must refuse words.\nIt must print the sum.\nAdd a help text';
const run = (n: number, more = {}) => ({ n, done: true, try: ['run node add.mjs 2 3', `says ${n}`], ...more });

test('Atlas puts the list there itself, the model ticks by number, and Atlas runs the checks of programs, again after a change', async () => {
  const b = await bench();
  try {
    let j = await b.ask(WORDS, b.write('add.mjs', 'console.log(1)'), b.plan(run(1), run(2), run(3), run(4)), b.write('add.mjs', 'console.log(2)'));
    assert.deepEqual(j.plan!.map((l: PlanLine) => [l.what.replace(/\.? then use .*$/s, ''), l.own, l.by, l.done]), ['Please make a tool that adds numbers', 'It must refuse words', 'It must print the sum', 'Add a help text'].map(w => [w, true, 'atlas', true]), JSON.stringify(j.plan));
    assert.equal(b.runs.length, 8, 'each once, and once more after the change'); assert.match(b.said(j, 'write_file')[1], /ran the checks of your list again, each in a fresh copy[^]*Everything is ticked/);
    assert.deepEqual(b.sentBack(j), []); assert.equal(j.ran!.at(-1)!.passed, 4);
    // one that fails, and then is repaired
    let bad = true; b.runs.length = 0; b.state.out = p => (bad && p[1] === 'says 2' ? { ok: false, facts: 'it said 7' } : { ok: true, facts: 'fine' });
    j = await b.ask(WORDS, b.write('add.mjs', 'console.log(3)'), b.plan(run(1), run(2), run(3), run(4)));
    assert.match(b.said(j)[0], /"It must refuse words" does NOT work yet\. Atlas ran the check in a copy of the folder, and this came out: it said 7\. Repair the program/);
    assert.deepEqual([j.plan![1].done, j.plan![1].failed, j.plan![1].own], [false, 'it said 7', true]);
    assert.equal(b.sentBack(j).length, 2, 'nothing moved, so not for ever'); assert.match(b.sentBack(j)[0], /open lines:\n2\. \[ \] It must refuse words \(Atlas tried it: it said 7\)\nFor each/);
    assert.match(j.detail, /1 of the 4 things on its list was not confirmed/); bad = false;
  } finally { await b.rig.close(); }
});

test('what the model only says is asked about once, background is shown and not counted, and nothing it leaves out is forgotten', async () => {
  const b = await bench();
  try {
    const say = (n: number) => ({ n, done: true, seen: 'I ran it' });
    let j = await b.ask(WORDS, b.write('add.mjs', 'console.log(1)'), b.use('run_command', { command: 'node add.mjs' }), b.plan(run(1), say(2), { n: 4, skip: 'the tool explains itself' }), b.plan(say(2)));
    assert.match(b.said(j)[0], /Not ticked yet: "It must refuse words"\. Nobody but you has seen these work\. Send each with a check, for a program or server "try"/);
    assert.equal(j.plan!.length, 4); assert.equal(j.plan![3].skip, 'the tool explains itself'); assert.equal(j.plan![2].done, false);
    assert.match(j.detail, /of the 3 things on its list/);
    // no trials here: the word of the model stands, and is marked as such
    b.state.may = false; j = await b.ask(WORDS, b.write('add.mjs', 'console.log(1)'), b.plan({ ...say(1), try: ['run x'] })); assert.notEqual(j.plan![0].by, 'atlas');
  } finally { await b.rig.close(); }
});

test('a check that comes before the program waits for it, and one that cannot be carried out says nothing about the program', async () => {
  const b = await bench();
  try {
    let j = await b.ask(WORDS, b.plan(...[1, 2, 3, 4].map(n => run(n, { done: false }))), b.write('add.mjs', 'console.log(1)'));
    assert.equal(b.runs.length, 4); assert.ok(j.plan!.every((l: PlanLine) => l.done && l.by === 'atlas'));
    b.state.out = () => { throw new Error('"sayz 5" is no line Atlas knows'); };
    j = await b.ask(WORDS, b.write('add.mjs', 'console.log(2)'), b.plan(run(1))); assert.match(b.said(j)[0], /was not checked: the check could not be carried out: "sayz 5" is no line/); assert.equal(j.plan![0].failed, undefined);
  } finally { await b.rig.close(); }
});

test('a question gets no list, nor does work with two wishes, a look only folder or a helper; what is added later goes on the list', async () => {
  const b = await bench();
  try {
    assert.equal((await b.ask('How does it work? Why is it slow? What would you do about it', b.write('a.mjs', '1'))).plan, undefined);
    assert.equal((await b.ask('Make it red')).plan, undefined);
    assert.equal((await b.ask('the cart loses its items\nthe total is wrong\nthe page is slow')).plan, undefined, 'not sure, and nothing was changed');
    const j = await b.ask('the cart loses its items\nthe total is wrong\nthe page is slow', b.write('b.mjs', '1')); assert.equal(j.plan!.filter((l: PlanLine) => l.own).length, j.plan!.length); assert.ok(j.plan!.length >= 3); assert.match(b.said(j, 'write_file')[0], /Atlas made this list from the request[^]*\n2\. \[ \]/);
    const { plan } = b.core.parts, fake: any = { id: 'x', userId: 'owner', useTools: true, workspaceId: b.ws, messages: [{ role: 'user', content: 'Build a clock. It ticks. It shows seconds.' }] };
    assert.equal(plan.put({ ...fake, helperOf: 'y' }), false); assert.equal(plan.put(fake), true); assert.equal(fake.plan.length, 3);
    fake.messages.push({ role: 'user', content: 'Also add an alarm.' }); fake.added = 1; b.core.jobs.emit('heard', fake); b.core.jobs.emit('heard', fake); assert.deepEqual(fake.plan.map((l: PlanLine) => l.what), ['Build a clock', 'It ticks', 'It shows seconds', 'add an alarm']);
    // later in the same conversation: only the new wishes
    const next: any = { ...fake, id: 'z', plan: undefined, added: undefined, messages: [...fake.messages, { role: 'assistant', content: 'done' }, { role: 'user', content: 'Make it red. Make it round. Make it loud.' }] }; plan.put(next); assert.deepEqual(next.plan.map((l: PlanLine) => l.what), ['Make it red', 'Make it round', 'Make it loud']);
    fs.mkdirSync(path.join(b.dir, 'ro')); const ro = b.core.workspaces.add(path.join(b.dir, 'ro'), false).id; assert.equal(plan.put({ ...fake, plan: undefined, workspaceId: ro }), false);
  } finally { await b.rig.close(); }
});

test('a request that begins with a question gets its list only when a file is changed, and asking to look at something is no work', () => {
  for (const t of ['How do I add a button? I want to put it in the header. Is it hard?', 'Is this safe? I think the code must be checked. We need to be sure. What would you do?', 'Why is the total wrong? Fix it. Add a test.']) assert.equal(kindOf(t), 'unsure', t);
  for (const t of ['Could you please check if the login is safe? Is the hash good? Are cookies safe?', 'Hi! I need your help. The page is slow. I do not know why. What could it be?']) assert.equal(kindOf(t), 'talk', t);
  for (const t of ['Can you make a page with a list? It must have a button. It must be blue.', 'I need your help with a page. Make it blue. Add a list.', 'Check if a name is empty and show an error. Add a test. Make it blue.', 'Add a button. Is that hard? Make it red.']) assert.equal(kindOf(t), 'work', t);
});

test('one small change told in three sentences gets no list', async () => {
  for (const t of ['Fix the typo in the header. It says Helo. It should be Hello.', 'Ändere den Titel. Er heißt Laden. Er soll Shop heißen.']) assert.equal(oneChange(t), true, t);
  for (const t of ['Build a page. It is blue. It has a clock.', 'Fix the cart. The total must have the tax in it. An empty cart must say so.', 'Fix the cart. Add a test. It is slow.', 'Fix these:\n- the cart\n- the menu\n- the clock']) assert.equal(oneChange(t), false, t);
  const b = await bench(); try {
    const list = (words: string) => { const job: any = { id: 'jsmall', userId: 'owner', workspaceId: b.ws, useTools: true, messages: [{ role: 'user', content: words }] }; b.core.parts.plan.put(job, true); return job.plan?.length; };
    assert.equal(list('Fix the typo in the header. It says Helo. It should be Hello.'), undefined); assert.equal(list('Build a page. It is blue. It has a clock.'), 3);
  } finally { await b.rig.close(); }
});

test('a sentence that only says that wishes follow is none itself', () => {
  assert.deepEqual(wishesOf('In this project, please add three things. The command "low N" lists what is nearly gone. Names are found in large and small letters.').map(w => w.what), ['The command "low N" lists what is nearly gone', 'Names are found in large and small letters']);
  for (const t of ['Please make these changes.', 'I need a few improvements to the page.', 'Do the following three things.']) assert.equal(wishesOf(`${t} The title is green.`).length, 1, t);
  for (const t of ['Add three things to the menu.', 'Add three buttons.', 'Change some features so that they are quicker.']) assert.equal(wishesOf(`${t} The title is green.`).length, 2, t);
});

test('"change nothing else" beside an order is work, and "change nothing" is not', () => {
  for (const t of ['Add a search box and change nothing else.', 'Repair the total. Do not change anything else.', 'Füge eine Suche hinzu und ändere nichts weiter.', "Ajoute une recherche et ne change rien d'autre.", 'Add a button and do not touch the code except the page.']) assert.equal(kindOf(t), 'work', t);
  for (const t of ['Look at the page and change nothing.', 'Do not change anything, just tell me why it is slow.']) assert.equal(kindOf(t), 'talk', t);
});

test('a list in the middle of a line is a list: every number keeps the words after it', () => {
  const l = (t: string) => wishesOf(t).map(lineOf);
  assert.deepEqual(l('Build a page with the net off. I want: 1. a form to add an entry; 2. a table of all entries and a delete button; 3. totals for the month.'), ['Build a page with the net off', 'a form to add an entry', 'a table of all entries and a delete button', 'totals for the month']);
  assert.deepEqual(l('Make a tool. It must do this: (1) read a file, (2) count the words and (3) print the sum. Use no libraries.'), ['Make a tool', 'It must do this: read a file', 'It must do this: count the words', 'It must do this: print the sum', 'Use no libraries']);
  assert.deepEqual(l('1. Add a form. It has a date. 2. Add a table. It can be sorted. 3. Add a total.'), ['Add a form. It has a date', 'Add a table. It can be sorted', 'Add a total']);
  assert.deepEqual(l('Ich will: 1. ein Formular; 2. eine Tabelle; 3. eine Summe.'), ['Ich will: ein Formular', 'Ich will: eine Tabelle', 'Ich will: eine Summe']);
  assert.deepEqual(l('Show the top 3. Then sort by name.'), ['Show the top 3', 'Then sort by name']);
  for (const whole of ['Fix the header (1) and the footer (2)', 'Add the winners: der 1. Platz bekommt Gold, der 2. Platz Silber, der 3. Platz Bronze', 'Use "1. one; 2. two; 3. three" as the text']) assert.deepEqual(l(whole), [whole]);
  const long = `I want: ${Array.from({ length: 10 }, (_, i) => `${i + 1}. the thing of kind ${i + 1}`).join('; ')}.`; assert.equal(wishesOf(long).length, 10); assert.ok(l(long).every((w, i) => w === `the thing of kind ${i + 1}`));
});

test('a wish for tests is known by its words, and only a run of tests is a check of it', () => {
  for (const t of ['tests that run with node --test', 'Write tests for calc.js', 'calc.js holds the sums, with tests', 'All tests pass', 'Add a test for the rounding', 'Schreibe Tests für die Summe', 'Écris des tests pour le calcul', 'Escribe pruebas para la suma']) assert.equal(asksTests(t), true, t);
  for (const t of ['Test the form', 'Make a test page', 'Students can take tests that last ten minutes', 'Do not write tests', 'The latest entry is first', 'No tests are needed', 'Do not use jest']) assert.equal(asksTests(t), false, t);
  assert.deepEqual(testRun(['run node --test', 'says pass']), ['run node --test', 'exit 0', 'says pass']); assert.equal(testRun(['run node calc.js', 'says 5']), null); assert.equal(testRun(undefined), null);
  assert.equal(noTestRan('# tests 0\n# pass 0'), true); assert.equal(noTestRan('ℹ tests 13\nℹ pass 13'), false);
});

const TESTED = 'Please make a tool that adds numbers.\nIt must refuse words.\nAdd tests that run with node --test.\nAdd a help text';
test('a wish for tests is never ticked while nobody ran them, and the answer is told to say so', async () => {
  const b = await bench();
  try {
    // Commands are not allowed: neither the word of the model nor a check of something else ticks it.
    const offer = b.core.tools.offer.bind(b.core.tools); b.state.may = false; b.core.tools.offer = ((c: any, n?: string[]) => offer(c, n).filter((t: any) => t.name !== 'run_command' && t.name !== 'check_project')) as any;
    const seen = (n: number) => ({ n, done: true, seen: `tried it, and ${n} works` });
    let j = await b.ask(TESTED, b.write('add.mjs', 'console.log(1)'), b.plan(seen(1), seen(2), { ...seen(3), page: 'index.html', expect: 'text: Add' }, seen(4)), b.plan(seen(1), seen(2), seen(3), seen(4)));
    assert.match(j.plan![2].what, /tests that run/); assert.deepEqual([j.plan![2].done, j.plan![2].by, j.plan![2].failed], [false, undefined, undefined], JSON.stringify(j.plan));
    assert.match(b.said(j)[0], /was not ticked: nobody has run the tests[^]*cannot be run in this folder/); const told = b.sentBack(j).filter(t => /Nobody has run the tests\. Say so plainly/.test(t)); assert.equal(told.length, 1, b.sentBack(j).join('\n---\n'));
    // Atlas may run them: a check that runs them counts, and one that runs something else does not.
    b.core.tools.offer = offer; b.state.may = true; b.runs.length = 0;
    j = await b.ask(TESTED, b.write('add.mjs', 'console.log(2)'), b.plan(run(1), run(2), run(3), run(4))); assert.equal(j.plan![2].done, false); assert.ok(!b.runs.some(r => r.includes('says 3')));
    b.state.out = () => ({ ok: true, facts: 'tests 4, pass 4' });
    j = await b.ask(TESTED, b.write('add.mjs', 'console.log(3)'), b.plan(run(1), run(2), { n: 3, done: true, try: ['run node --test'] }, run(4))); assert.deepEqual([j.plan![2].done, j.plan![2].by], [true, 'atlas']); assert.ok(b.runs.some(r => r.join() === 'run node --test,exit 0'));
  } finally { await b.rig.close(); }
});
