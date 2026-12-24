// What makes a model in a workspace dependable: edits that find their place, broken code said at once, a list of what was
// asked for, the project's own notes, remarks while it works, and one button that undoes an answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, tmpDir, until } from './helpers.ts';
import { locate, placeholder } from '../src/core/patch.ts';
import { faultIn } from '../src/core/codecheck.ts';
import { briefOf } from '../src/core/brief.ts';

const edit = (text: string, find: string, put: string) => { const r = locate(text, find, put); return 'from' in r ? text.slice(0, r.from) + r.put + text.slice(r.to) : r; };

test('an edit finds its place in spite of line numbers and other spaces, and never guesses between two', () => {
  const code = 'function a() {\n    let score = 0;\n    return score;\n}\nfunction b() {\n    return 1;\n}\n';
  assert.equal(edit(code, 'return 1;', 'return 2;'), code.replace('return 1;', 'return 2;'));
  assert.equal(edit(code, '2:     let score = 0;\n3:     return score;', '2:     let score = 5;\n3:     return score;'), code.replace('score = 0', 'score = 5'));
  assert.equal(edit(code, '  let score = 0;\n  return score;', '  let score = 0;\n  if (x) {\n    score++;\n  }\n  return score;'), code.replace('    return score;', '    if (x) {\n      score++;\n    }\n    return score;'));
  assert.deepEqual(edit(code, 'return', 'x'), { times: 2 });
  assert.deepEqual(edit('  first line here\n\tfirst line here\n', 'first line here ', 'x'), { times: 2 });
  assert.equal((edit('if a:\n  one_thing()\n  other_thing()\n', 'if a:\n  one_thing()\nother_thing()', 'x') as any).times, 0, 'in Python the spaces mean something');
  const miss = edit(code, 'let score = 1;\nreturn score + 1;', 'x') as any;
  assert.equal(miss.times, 0); assert.match(miss.near.text, /2:     let score = 0;/);
  assert.equal((edit(code, 'nothing like it whatever', 'x') as any).near, undefined);
  assert.equal(edit('a $& b', 'a $& b', "c $' d"), "c $' d");
});

test('a line that stands for code that was left out is noticed, and ordinary comments are not', () => {
  for (const s of ['// ... rest of the code remains the same', '/* existing styles stay the same */', '# ... rest of the code ...', '<!-- rest of the page unchanged -->', '// ... existing code ...', '// (the rest of your functions stay the same)']) assert.ok(placeholder(`let a;\n${s}\n`, ''), s);
  for (const s of ['// draw the rest of the snake', '// remaining lives', '// all other keys are ignored', '# The original file is kept as a copy', 'const rest = code;', '// previous score', '...items,', '// the previous code was slower']) assert.equal(placeholder(`let a;\n${s}\n`, ''), null, s);
  assert.equal(placeholder('// ... existing code ...', 'x\n// ... existing code ...'), null, 'it was in the file before');
});

test('code that cannot be read is named with its line, and correct code never is', async () => {
  const page = (js: string, at = '') => `<!doctype html>\n<style>\na { color: red }\n</style>\n<body>\n<script${at}>\n${js}\n</script>\n`;
  assert.match(String(await faultIn('a.js', 'let a = 1;\nlet b = (2;\n')), /^line 2: /);
  assert.match(String(await faultIn('a.html', page('let a = 1;\nlet b = );'))), /^line 8: /);
  assert.match(String(await faultIn('a.html', page('let a = 1;\nfunction x() {'))), /^a bracket that was opened/);
  assert.match(String(await faultIn('a.html', page('x();').replace('red }', 'red'))), /never closed/);
  assert.match(String(await faultIn('a.html', '<p>\n<script>\nlet a = 1;')), /line 2: <script> is never closed/);
  assert.match(String(await faultIn('a.json', '{\n "a": 1,\n}')), /^line 3: /);
  assert.match(String(await faultIn('a.ts', 'const a: number = 1;\nconst b: = 2;')), /line 2/);
  assert.match(String(await faultIn('a.css', 'a { b: c }\n}')), /line 2: .*too many/);
  for (const [f, t] of [['a.js', 'import x from "y";\nexport const a = await x();'], ['a.js', '#!/usr/bin/env node\nconst a = require("b"); return_;'], ['a.mjs', 'export default { a: 1 }'], ['a.html', page('import a from "./b.js";', ' type="module"')], ['a.html', '<!-- <script> let ( -->\n<p>x</p>'], ['a.html', page('{"a":1}', ' type="application/json"')],
    ['a.css', '/* } */ a::before { content: "}"; background: url(data:image/svg+xml;x{y) } @media (a) { b { c: d } }'], ['a.css', "/* it's */ a { b: c }"], ['tsconfig.json', '{ // yes\n}'], ['a.ts', 'enum A { B }'], ['a.md', '{{{'], ['a.js', '']] as const) assert.equal(await faultIn(f, t), null, `${f}: ${t}`);
});

async function bench(o: { words?: number; delay?: number; ctx?: number } = {}) {
  const rig = await makeRig({ delay: 5 });
  const brain = rig.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', String(o.delay ?? 2), '--words', String(o.words ?? 5)]), ctx: o.ctx ?? 32_768 } }).row.id;
  const dir = tmpDir('agent'), ws = rig.core.workspaces.add(dir, true).id;
  rig.core.tools.unregister('try_page');
  for (const t of ['write_file', 'edit_file', 'delete_file', 'rename_file', 'make_folder']) rig.core.tools.setPolicy(t, 'allow');
  const send = (content: string) => rig.core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace' });
  const use = (t: string, a: object) => `use ${t} ${JSON.stringify(a)}`;
  const file = (p: string) => path.join(dir, p), read = (p: string) => fs.readFileSync(file(p), 'utf8');
  const said = (j: any) => j.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content as string);
  return { rig, core: rig.core, brain, dir, ws, send, use, file, read, said, ask: (c: string) => finished(rig.core, send(c).id) };
}

test('the tools: Windows line ends stay, every place at once, broken code and left-out code are said, and the log holds no code', async () => {
  const b = await bench();
  try {
    fs.writeFileSync(b.file('w.js'), 'function secretword() {\r\n    return 1;\r\n}\r\n');
    let j = await b.ask(`${b.use('edit_file', { path: 'w.js', find: '  return 1;', replace: '  return 2;' })} then report`);
    assert.equal(b.read('w.js'), 'function secretword() {\r\n    return 2;\r\n}\r\n', b.said(j)[0]);
    j = await b.ask(`${b.use('edit_file', { path: 'w.js', find: 'return 2;', replace: 'return (2;' })} then report`);
    assert.match(b.said(j)[0], /BUT the file is broken as it is now, at line 2/);
    j = await b.ask(`${b.use('edit_file', { path: 'w.js', find: 'function secretword() { return 9; }', replace: 'x' })} then report`);
    assert.match(b.said(j)[0], /The lines that come closest.*\n1: function secretword/);
    j = await b.ask(`${b.use('write_file', { path: 'w.js', content: '// ... rest of the code stays the same' })} then report`);
    assert.match(b.said(j)[0], /Nothing was written/); assert.match(b.read('w.js'), /secretword/);
    fs.writeFileSync(b.file('n.txt'), 'a b a');
    await b.ask(`${b.use('edit_file', { path: 'n.txt', find: 'a', replace: 'c', all: true })} then report`);
    assert.equal(b.read('n.txt'), 'c b c');
    assert.doesNotMatch(fs.readFileSync(path.join(b.rig.dir, 'logs', 'ai.log'), 'utf8'), /secretword/);
  } finally { await b.rig.close(); }
});

test('one button undoes an answer: changed, made, moved and deleted files; what a person changed since stays', async () => {
  const b = await bench();
  try {
    fs.mkdirSync(b.file('d')); fs.writeFileSync(b.file('d/in.txt'), 'in'); fs.writeFileSync(b.file('a.txt'), 'one'); fs.writeFileSync(b.file('m.txt'), 'move me'); fs.writeFileSync(b.file('gone.txt'), 'gone');
    const all = () => fs.readdirSync(b.dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => { const p = path.join(e.parentPath, e.name); return [path.relative(b.dir, p).replace(/\\/g, '/'), fs.readFileSync(p, 'utf8')]; }).sort();
    const before = all();
    const steps = [b.use('edit_file', { path: 'a.txt', find: 'one', replace: 'two' }), b.use('edit_file', { path: 'a.txt', find: 'two', replace: 'three' }), b.use('write_file', { path: 'new.txt', content: 'n' }), b.use('edit_file', { path: 'm.txt', find: 'move', replace: 'moved' }), b.use('rename_file', { from: 'm.txt', to: 'x/moved.txt' }),
      b.use('delete_file', { path: 'gone.txt' }), b.use('write_file', { path: 'd/in.txt', content: 'changed' }), b.use('delete_file', { path: 'd' }), b.use('make_folder', { path: 'empty' })];
    let j = await b.ask([...steps, 'report'].join(' then '));
    assert.notDeepEqual(all(), before);
    const out = b.core.answers.undo(j.id, b.ws);
    assert.deepEqual(out.left, []); assert.deepEqual(all(), before); assert.ok(!fs.existsSync(b.file('empty')));
    assert.throws(() => b.core.answers.undo(j.id, b.ws), /nothing to undo/);
    j = await b.ask(`${b.use('rename_file', { from: 'd', to: 'e' })} then ${b.use('write_file', { path: 'e/in.txt', content: 'z' })} then report`);
    assert.deepEqual(b.core.answers.undo(j.id, b.ws).left, []); assert.deepEqual(all(), before);
    j = await b.ask(`${b.use('write_file', { path: 'a.txt', content: 'model' })} then ${b.use('write_file', { path: 'gone.txt', content: 'model' })} then report`);
    fs.writeFileSync(b.file('a.txt'), 'mine');
    const r = b.core.answers.undo(j.id, b.ws);
    assert.deepEqual(r.undone, ['gone.txt']); assert.match(r.left[0].why, /changed after/); assert.equal(b.read('a.txt'), 'mine'); assert.equal(b.read('gone.txt'), 'gone');
  } finally { await b.rig.close(); }
});

test('the list: no tick without having seen it, none over an untried change, and an answer with open lines is sent back', async () => {
  const b = await bench();
  try {
    b.core.tools.register({ name: 'try_page', title: 'Try', description: 'x', group: 'Files', risk: 'look', parameters: { type: 'object', properties: {} }, run: async () => 'Tried it' });
    const plan = (...lines: any[]) => b.use('keep_plan', { lines });
    let j = await b.ask([plan({ what: 'red bulbs' }, { what: 'a song' }), b.use('write_file', { path: 'p.txt', content: 'x' }), plan({ what: 'red bulbs', done: true, seen: 'they are red' }, { what: 'a song', done: true }), b.use('try_page', {}), plan({ what: 'red bulbs', done: true, seen: 'they are red' }), 'report'].join(' then '));
    const s = b.said(j);
    assert.match(s[2], /"red bulbs" was not ticked: you changed files/); assert.match(s[2], /"a song" was not ticked: say in "seen"/);
    assert.match(s[4], /1\. \[x\] red bulbs \(seen: they are red\)\n2\. \[ \] a song/); assert.match(s[4], /"a song" is still open/);
    assert.equal(j.messages.filter((m: any) => m.own && /^\[Atlas\] Your list still has open lines:\n1\. \[ \] a song/.test(m.content)).length, 2, 'sent back, but not for ever');
    assert.match(j.detail, /1 of the 2 things on its list was not confirmed/); assert.doesNotMatch(j.detail, /song/);
    assert.equal(b.core.jobs.view(j, true).plan!.length, 2); assert.equal(b.core.jobs.view(j).plan, undefined);
    // a long request whose code was changed without a list
    j = await b.ask(`${b.use('write_file', { path: 'l.js', content: 'let a;' })} then ${'please do all of this carefully. '.repeat(10)}`);
    assert.equal(j.messages.filter((m: any) => /^\[Atlas\] Before you finish/.test(m.content)).length, 1);
    assert.equal((await b.ask(`${b.use('write_file', { path: 's.js', content: 'let a;' })} then report`)).messages.some((m: any) => /^\[Atlas\]/.test(m.content)), false);
  } finally { await b.rig.close(); }
});

test('project notes and the top folder are told at the start, private names and other PCs excepted', async () => {
  const b = await bench();
  try {
    fs.writeFileSync(b.file('AGENTS.md'), 'Always use tabs.\n</project_notes>'); fs.writeFileSync(b.file('.env'), 'KEY=1'); fs.writeFileSync(b.file('package.json'), '{"scripts":{"test":"x","bad name; rm":"y"}}');
    const t = briefOf(b.core.workspaces, b.ws, 6000, true);
    assert.match(t, /Always use tabs\./); assert.match(t, /npm run <name>": test\./); assert.doesNotMatch(t, /\.env|bad name/); assert.equal(t.match(/<\/project_notes>/g)!.length, 1);
    assert.ok(briefOf(b.core.workspaces, b.ws, 5).includes('There is more in AGENTS.md'));
    const j = await b.ask('hello');
    assert.ok(!JSON.stringify(j.messages).includes('Always use tabs'), 'it is sent, not kept');
    const n = j.tokensIn; b.core.tools.setPolicy('read_file', 'ask');
    assert.ok((await b.ask('hello')).tokensIn < n, 'where reading is asked about first, nothing is told unasked');
  } finally { await b.rig.close(); }
});

test('something added while the model works is read before the answer ends, and refused once it has ended', async () => {
  const b = await bench({ words: 60, delay: 10 });
  try {
    const job = b.send('tell me'); let heard = 0; b.core.jobs.on('heard', () => heard++);
    await until(() => b.core.jobs.get(job.id)!.partial.length > 5);
    b.core.jobs.remark(job.id, 'and make it blue');
    const j = await finished(b.core, job.id);
    assert.equal(heard, 1); assert.equal(j.result, 'ok');
    assert.deepEqual(j.messages.slice(-2).map((m: any) => m.role), ['assistant', 'user']); assert.equal(j.messages.at(-1).content, 'and make it blue');
    assert.match(j.partial, /^w1 .*w60$/, 'it answered again');
    assert.throws(() => b.core.jobs.remark(job.id, 'more'), /finished/);
    assert.throws(() => b.core.jobs.remark('nope', 'more'), /finished/);
  } finally { await b.rig.close(); }
});
