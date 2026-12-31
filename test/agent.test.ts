// What makes a model in a workspace dependable: edits that find their place, broken code said at once, a list of what was
// asked for, the project's own notes, remarks while it works, and one button that undoes an answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { scratch } from '../src/core/parts/plan.ts';
import { makeRig, finished, textCfg, tmpDir, until } from './helpers.ts';
import { locate, named, placeholder, unnumbered } from '../src/core/patch.ts';
import { faultIn } from '../src/core/codecheck.ts';
import { briefOf } from '../src/core/brief.ts';

const edit = (text: string, find: string, put: string) => { const r = locate(text, find, put); return 'from' in r ? text.slice(0, r.from) + r.put + text.slice(r.to) : r; };

test('a piece copied with another width for each depth is found, and the new text gets the widths of the file', () => {
  const file = 'const A = [\n  1,\n    2,\n];\nend();\n';
  assert.equal(edit(file, 'const A = [\n   1,\n      2,', 'const A = [\n   7,\n      8,\n        9,'), 'const A = [\n  7,\n    8,\n      9,\n];\nend();\n');
  // Two depths in one, or one in two: then the spaces mean something, and nothing is changed.
  for (const find of ['const A = [\n   1,\n   2,', 'const A = [\n    1,\n  2,']) assert.equal(typeof edit(file, find, 'x'), 'object', find);
});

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
  assert.equal(edit('let max = 10;\nx = 1\n', '2: x = 1', '2: x = 5'), 'let max = 10;\nx = 5\n');
  assert.equal((edit('let max = 10;\n', '7: x = 1', '7: x = 5') as any).times, 0);
  assert.equal((edit('1: red\n2: blue\n', '3: red', '3: green') as any).times, 0, 'these numbers are the text itself');
  assert.equal(edit('alpha\nbeta\n', '1: alpha\n2: beta', '1: alpha\nnew line\n2: beta'), 'alpha\nnew line\nbeta\n');
  assert.equal((edit('same\nother\nsame\n', '3: same', 'new') as any).times, 2, 'the file may have changed since the number was read');
  assert.equal(edit('ports:\n  80: http\n  443: https\n', '2:   80: http', '  80: web\n  8080: alt'), 'ports:\n  80: web\n  8080: alt\n  443: https\n');
  assert.equal(edit('a: 1\n  80: http\n', ' 80: http', ' 80: web'), 'a: 1\n  80: web\n', 'a number that is the text itself');
  assert.equal(edit('\uFEFFusing A;\nx\n', '1: using A;', '1: using B;'), '\uFEFFusing B;\nx\n');
  assert.equal(edit('a $& b', 'a $& b', "c $' d"), "c $' d");
});

test('signs and spaces a small model writes another way are understood, and nothing is guessed', () => {
  const css = '.hero { color: red; padding: 10px }\n\n.card { margin: 0 }\n  <a href="x">Tap & go</a>\n';
  assert.equal(edit(css, '.hero{color:red;padding:10px}', '.hero{color:blue}'), css.replace('.hero { color: red; padding: 10px }', '.hero{color:blue}'));
  assert.equal(edit(css, 'color:red;padding:10px', 'color:blue'), css.replace('color: red; padding: 10px', 'color:blue'));
  assert.equal(edit(css, '.hero { color: red; padding: 10px }\n.card { margin: 0 }', '.a{}'), '.a{}\n  <a href="x">Tap & go</a>\n', 'an empty line was left out');
  assert.equal(edit(css, '&lt;a href=&quot;x&quot;&gt;Tap &amp; go', '&lt;a href=&quot;y&quot;&gt;Go'), css.replace('<a href="x">Tap & go', '<a href="y">Go'));
  assert.equal(edit(css, '<a href=\\"x\\">Tap', '<a href=\\"y\\">Tap'), css.replace('"x"', '"y"'));
  assert.equal(edit('one();\ntwo();\n', 'one();\\ntwo();', 'one();\\nthree();'), 'one();\nthree();\n');
  assert.equal(edit('if a:\n    first_thing( 1 )\n    second()\n', '  first_thing(1)\n  second()', '  first_thing(2)\n  if b:\n    second()'), 'if a:\n    first_thing(2)\n    if b:\n      second()\n', 'the depth is that of the file');
  for (const [text, find] of [['a { color: red; top: 1px }\nb { color: red; top: 1px }\n', 'color:red;top:1px'], ['maximum = 10 + 20;\n', 'mum=10+20;'], ['if a:\n  one_thing()\n  other_thing()\n', 'if a:\n  one_thing()\nother_thing()'], ['x = y;\n', 'x=y;'], ['p { color: red; top: 1px }\n', 'color:red;top:2px']]) assert.equal(typeof edit(text, find, 'z'), 'object', find);
  assert.deepEqual([named('lines 12-18'), named('Line 3'), named('lines: 4 to 6'), named('lines 6-4'), named('lines of code'), named('line 3 is wrong')], [{ from: 12, to: 18 }, { from: 3, to: 3 }, { from: 4, to: 6 }, null, null, null]);
  assert.deepEqual([unnumbered('12: a\n13:   b', 12), unnumbered('80: http', 2), unnumbered('12: a\nb', 12)], ['a\n  b', '80: http', '12: a\nb']);
});

test('after a second change that misses, lines can be named by number, but only as they were last shown', async () => {
  const rig = await makeRig(), { core } = rig, dir = tmpDir('misses');
  try {
    const rows = Array.from({ length: 40 }, (_, i) => `<p class="row-${i + 1}">Row number ${i + 1}</p>`), file = path.join(dir, 'index.html'); fs.writeFileSync(file, rows.join('\r\n') + '\r\n');
    const w = core.workspaces.add(dir, true, 'misses'); core.tools.setPolicy('edit_file', 'allow'); core.tools.on('ask', (id: string) => { setImmediate(() => core.tools.answer(id, true)); });
    const ctx: any = { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: w.id, jobId: 'm1' }; let n = 0;
    const call = async (name: string, args: any, c = ctx) => { const r = await core.tools.call({ id: `m${++n}`, name, args: { path: 'index.html', ...args } }, c); return r.text; }, now = () => fs.readFileSync(file, 'utf8');
    const bad = { find: '<p class="row-20">Row numbr 20</p>', replace: '<p class="row-20">Twenty</p>' }, start = now();
    let t = await call('edit_file', { find: 'lines 3-4', replace: 'x' }); assert.match(t, /you have not seen all of those lines yet/); assert.match(t, /\n3: <p class="row-3"/); assert.equal(now(), start);
    core.tools.emit('job ended', 'm1');
    t = await call('edit_file', bad); assert.match(t, /The lines that come closest/); assert.doesNotMatch(t, /lines 12-18/);
    t = await call('edit_file', bad); assert.match(t, /change 2 in a row that did not work.*"lines 12-18"/s); assert.match(t, /\n20: <p class="row-20">Row number 20<\/p>/);
    // What the owner is asked shows the text that goes, not a number.
    const def: any = core.tools.get('edit_file'); assert.match(def.detail({ path: 'index.html', find: 'lines 20', replace: 'x' }, ctx), /This text goes:\n\n<p class="row-20">Row number 20/);
    t = await call('edit_file', { find: 'line 20', replace: '20: <p class="row-20">Twenty</p>\n' }); assert.match(t, /^Changed index\.html .* at line 20/);
    assert.equal(now(), start.replace('Row number 20<', 'Twenty<'), 'only that line, with the line ends of the file');
    // The file is another one now: old numbers do not count, and the new ones are shown.
    const before = now(); t = await call('edit_file', { find: 'lines 21-22', replace: 'x' }); assert.match(t, /has changed since you saw it/); assert.equal(now(), before);
    t = await call('edit_file', { find: 'lines 21-22', replace: '' }); assert.match(t, /^Changed/); assert.equal(now(), before.split('\r\n').filter((_, i) => i !== 20 && i !== 21).join('\r\n'));
    t = await call('edit_file', { find: 'lines 30-90', replace: 'x' }); assert.match(t, /has only 38 lines/);
    // Again and again: the whole file is offered, and in the end to leave it.
    for (let i = 0; i < 5; i++) t = await call('edit_file', bad); assert.match(t, /change 6 in a row.*write_file.*leave it out, finish/s); assert.match(t, /The new text is in the file already, at line 20/);
    t = await call('edit_file', { find: 'Row number 1', replace: 'x' }); assert.match(t, /times, so it is not clear/); assert.match(t, /It begins at these lines: 1, 10, 11/);
    // A model on another PC is shown no lines it did not ask for.
    for (let i = 0; i < 3; i++) t = await call('edit_file', bad, { ...ctx, jobId: 'm2', remote: 'PC' }); assert.doesNotMatch(t, /Row number/);
    t = await call('edit_file', { find: 'lines 1-2', replace: 'x' }, { ...ctx, jobId: 'm2', remote: 'PC' }); assert.doesNotMatch(t, /Row number/);
  } finally { await rig.close(); }
});

test('a whole path, a web address or the name of the project in front is understood, and never leads outside', async () => {
  const rig = await makeRig(), { core } = rig, up = tmpDir('paths'), dir = path.join(up, 'site');
  try {
    fs.mkdirSync(path.join(dir, 'css'), { recursive: true }); fs.writeFileSync(path.join(dir, 'index.html'), '<h1>Tap dance</h1>\n'); fs.writeFileSync(path.join(dir, 'css', 'a.css'), 'a{}\n'); fs.writeFileSync(path.join(dir, '.env'), 'KEY=secretword\n'); fs.writeFileSync(path.join(up, 'other.html'), 'outside\n');
    const w = core.workspaces.add(dir, true, 'My site'); for (const t of ['edit_file', 'write_file', 'delete_file']) core.tools.setPolicy(t, 'allow');
    core.tools.on('ask', (id: string) => { setImmediate(() => core.tools.answer(id, true)); });
    const ctx: any = { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: w.id, jobId: 'p1' }; let n = 0;
    const call = (name: string, args: any, c = ctx) => core.tools.call({ id: `p${++n}`, name, args }, c);
    for (const p of [path.join(dir, 'index.html'), `file://${dir}/index.html`, 'https://localhost:3000/index.html?x=1#a', 'My site/index.html', 'site/index.html', '/workspace/index.html', '/home/someone/site/index.html', 'C:\\Users\\someone\\site\\index.html', '../index.html', '`index.html`']) {
      const r = await call('read_file', { path: p }); assert.match(r.text, /1: <h1>Tap dance/, p); assert.match(r.text, /done with "index\.html"/, p); assert.equal(r.path, 'index.html', p);
    }
    let r = await call('edit_file', { path: 'https://atlas.example/index.html', find: 'Tap dance', replace: 'Tap company' }); assert.match(r.text, /^Changed index\.html/); assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /Tap company/);
    r = await call('list_files', { path: dir }); assert.match(r.text, /index\.html/);
    // A path that leads nowhere: the files that are there are named, private ones are not.
    for (const p of ['../other.html', path.join(up, 'other.html'), 'https://example.com/shop', 'src/index.html']) { r = await call('read_file', { path: p }); assert.equal(r.ok, false, p); assert.match(r.text, /The files that are there: .*index\.html/, p); assert.doesNotMatch(r.text, /outside\n|\.env/, p); }
    for (const p of [path.join(dir, '.env'), '../.env', 'https://x.example/.env']) { r = await call('read_file', { path: p }); assert.equal(r.ok, false, p); assert.doesNotMatch(r.text, /secretword/); }
    // Writing and deleting never go by the end of a path. A whole path inside the workspace is clear enough.
    r = await call('write_file', { path: '/elsewhere/index.html', content: 'x' }); assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), /Tap company/);
    r = await call('write_file', { path: 'C:/elsewhere/index.html', content: 'x' }); assert.equal(r.ok, false); assert.match(r.text, /Paths begin inside the workspace "My site"/);
    r = await call('write_file', { path: path.join(dir, 'new', 'b.js'), content: 'let a = 1;\n' }); assert.match(r.text, /^Created the file new\/b\.js/);
    r = await call('write_file', { path: 'site/index.html', content: '<p>new</p>' }); assert.ok(fs.existsSync(path.join(dir, 'site', 'index.html')), 'a new folder may have the name of the project');
    r = await call('delete_file', { path: '../index.html' }); assert.equal(r.ok, false); assert.ok(fs.existsSync(path.join(dir, 'index.html'))); assert.ok(fs.existsSync(path.join(up, 'other.html')));
    r = await call('read_file', { path: 'nothing.html' }, { ...ctx, remote: 'PC' }); assert.doesNotMatch(r.text, /The files that are there/);
  } finally { await rig.close(); }
});

test('a line that stands for code that was left out is noticed, and ordinary comments are not', () => {
  for (const s of ['// ... rest of the code remains the same', '/* existing styles stay the same */', '# ... rest of the code ...', '<!-- rest of the page unchanged -->', '// ... existing code ...', '// (the rest of your functions stay the same)']) assert.ok(placeholder(`let a;\n${s}\n`, ''), s);
  for (const s of ['// draw the rest of the snake', '// remaining lives', '// all other keys are ignored', '// All other requests are handled here', '// Everything else goes here', '# The code is here', '# Existing content is kept as before', '# The original file is kept as a copy', 'const rest = code;', '// previous score', '...items,', '// the previous code was slower']) assert.equal(placeholder(`let a;\n${s}\n`, ''), null, s);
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
    ['a.css', '/* } */ a::before { content: "}"; background: url(data:image/svg+xml;x{y) } @media (a) { b { c: d } }'], ['a.css', "/* it's */ a { b: c }"], ['tsconfig.json', '{ // yes\n}'], ['a.ts', 'enum A { B }'], ['a.md', '{{{'], ['a.js', ''],
    ['App.js', 'import React from "react";\nexport default () => <div className="a">hi</div>;'], ['a.js', 'function A() { return (\n  <App />\n); }'], ['t.html', page('let a = {{ value }};')], ['a.js', 'if (x) return;\nlet b;'], ['a.cjs', 'return;'], ['de.ts', '<?xml version="1.0"?><TS></TS>'], ['turbo.json', '{\n  // yes\n  "a": 1\n}'], ['s.html', '<svg><style/></svg>'],
    ['deno.json', '{ "a": { "b": "http://x" }, // run\n "c": [1,], }'], ['.vscode/c_cpp.json', '{ "a": 1, }'], ['a.js', 'function A() {\n  return (\n    // one\n    <div/>\n  );\n}'], ['a.js', '@sealed\nclass A { @bound m() {} }'], ['a.html', '<style-guide></style-guide><a title="use <script> here">x</a><textarea><script></textarea>'],
    ['a.html', '<script data-x="a>b" data-type="json" type="module">\nimport a from "./a.js";\n</script><style lang="scss">\n// {\n</style>']] as const) assert.equal(await faultIn(f, t), null, `${f}: ${t}`);
});

test('a script with many small comments in a row is looked at in no time', async () => {
  const t0 = performance.now();
  assert.equal(await faultIn('a.js', `const a = ${'/**/'.repeat(26)} 1;`), null);
  assert.ok(performance.now() - t0 < 500, `took ${performance.now() - t0} ms`);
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
    fs.writeFileSync(b.file('mix.txt'), 'one\r\ntwo\nthree\nfour');
    await b.ask(`${b.use('edit_file', { path: 'mix.txt', find: 'two\nthree', replace: '2\n3' })} then report`);
    assert.match(b.read('mix.txt'), /^one\r\n2\r?\n3\nfour$/);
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
    assert.deepEqual(b.core.answers.changes(j.id, b.ws).map(c => c.path), ['a.txt', 'gone.txt']);
    const r = b.core.answers.undo(j.id, b.ws);
    assert.deepEqual(r.undone, ['gone.txt']); assert.match(r.left[0].why, /changed after/); assert.equal(b.read('a.txt'), 'mine'); assert.equal(b.read('gone.txt'), 'gone');
  } finally { await b.rig.close(); }
});

test('undo takes the steps back in order: safe replaces, swaps, a folder made anew, and a person who changed something in between', async () => {
  const b = await bench();
  try {
    const w = (path: string, content = 'model') => b.use('write_file', { path, content }), mv = (from: string, to: string) => b.use('rename_file', { from, to }), rm = (path: string) => b.use('delete_file', { path });
    const files = () => Object.fromEntries(fs.readdirSync(b.dir, { recursive: true, withFileTypes: true }).map(e => { const p = path.join(e.parentPath, e.name); return [path.relative(b.dir, p).replace(/\\/g, '/'), e.isFile() ? fs.readFileSync(p, 'utf8') : null]; }).sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
    for (const steps of [[mv('a.txt', 'c.txt'), w('c.txt')], [rm('b.txt'), mv('a.txt', 'b.txt')], [w('a.new'), rm('a.txt'), mv('a.new', 'a.txt')], [mv('a.txt', 'c.txt'), rm('c.txt')], [rm('dist'), w('dist/x.js', 'let a;')], [mv('a.txt', 'a.bak'), w('a.txt')],
      [mv('a.txt', 't'), mv('b.txt', 'a.txt'), mv('t', 'b.txt')], [mv('dist', 'e'), w('dist/x', 'n')], [w('p/q/r.txt')], [b.use('make_folder', { path: 'm/n' }), w('m/n/o.txt'), mv('m', 'z')], [w('a.txt', '1'), w('b.txt', '2'), w('a.txt', '3'), rm('a.txt'), w('a.txt', '4')]]) {
      for (const f of fs.readdirSync(b.dir)) fs.rmSync(b.file(f), { recursive: true });
      fs.mkdirSync(b.file('dist')); fs.writeFileSync(b.file('dist/old.js'), 'old'); fs.writeFileSync(b.file('a.txt'), 'AA'); fs.writeFileSync(b.file('b.txt'), 'BB');
      const was = files(), j = await b.ask([...steps, 'report'].join(' then ')); assert.notDeepEqual(files(), was, steps.join());
      assert.ok(b.core.answers.changes(j.id, b.ws).length);
      assert.deepEqual(b.core.answers.undo(j.id, b.ws).left, [], steps.join()); assert.deepEqual(files(), was, steps.join());
    }
    // the person writes between two steps of the answer: the person's version comes back, and the answer's first step stays named
    b.core.tools.register({ name: 'person', title: 'x', description: 'x', group: 'Files', risk: 'look', parameters: { type: 'object', properties: {} }, run: async () => { fs.writeFileSync(b.file('a.txt'), 'mine'); return 'ok'; } });
    const j = await b.ask([w('a.txt', 'one'), b.use('person', {}), w('a.txt', 'two'), 'report'].join(' then ')), r = b.core.answers.undo(j.id, b.ws);
    assert.equal(b.read('a.txt'), 'mine'); assert.equal(r.left.length, 1); assert.deepEqual(r.undone, []);
  } finally { await b.rig.close(); }
});

test('undo names what it left and why, keeps a copy of every version, and can be tried again', async () => {
  const b = await bench();
  try {
    const w = (path: string, content: string) => b.use('write_file', { path, content }), mv = (from: string, to: string) => b.use('rename_file', { from, to }), rm = (path: string) => b.use('delete_file', { path });
    const ask = async (...steps: string[]) => (await b.ask([...steps, 'report'].join(' then '))).id, undo = (id: string) => b.core.answers.undo(id, b.ws);
    // every version that undo takes away can be had back
    fs.writeFileSync(b.file('a.txt'), 'first');
    let id = await ask(w('a.txt', 'second'), mv('a.txt', 'old.txt'), w('a.txt', 'third')); undo(id); assert.equal(b.read('a.txt'), 'first');
    const all = b.core.workspaces.kept(b.ws).map((k: any) => { try { b.core.workspaces.restore(b.ws, k.id); return b.read(k.path); } catch { return ''; } });
    for (const v of ['first', 'second', 'third']) assert.ok(all.includes(v), v);
    // names keep the capitals they have, where capitals make no difference
    fs.writeFileSync(b.file('README.md'), 'read');
    if (fs.existsSync(b.file('readme.md'))) for (const step of [w('readme.md', 'new'), rm('readme.md')]) { undo(await ask(step)); assert.ok(fs.readdirSync(b.dir).includes('README.md'), step); assert.equal(b.read('README.md'), 'read'); }
    // a folder that was emptied and written anew, with a file the person changed since
    fs.mkdirSync(b.file('d')); fs.writeFileSync(b.file('d/x'), 'X'); fs.writeFileSync(b.file('d/y'), 'Y');
    id = await ask(rm('d'), w('d/x', 'new')); fs.writeFileSync(b.file('d/x'), 'mine');
    let r = undo(id); assert.deepEqual(r.left.map(l => l.path), ['d/x', 'd']); assert.match(r.left[1].why, /goes together with d\/x/); assert.equal(r.again, true);
    fs.writeFileSync(b.file('d/x'), 'new'); r = undo(id); assert.deepEqual([r.left, r.again], [[], false]); assert.equal(b.read('d/x') + b.read('d/y'), 'XY');
    // a folder it made, with something of the person in it; and what is told is where things are now
    id = await ask(b.use('make_folder', { path: 'm' })); fs.writeFileSync(b.file('m/mine'), 'x'); r = undo(id); assert.deepEqual([r.undone, r.left.map(l => l.path)], [[], ['m']]);
    id = await ask(w('d/x', 'n'), mv('d', 'e'));
    assert.deepEqual(b.core.answers.changes(id, b.ws).map(c => c.path).sort(), ['e/', 'e/x']);
    id = await ask(b.use('make_folder', { path: 'q' }), w('q/z', '1'), rm('q'), mv('a.txt', 'other.txt'), rm('other.txt')); assert.deepEqual(b.core.answers.changes(id, b.ws), [{ path: 'a.txt', change: 'deleted' }]);
  } finally { await b.rig.close(); }
});

test('the list: no tick without having seen it, none over an untried change, and an answer with open lines is sent back', async () => {
  const b = await bench();
  try {
    b.core.tools.register({ name: 'try_page', title: 'Try', description: 'x', group: 'Files', risk: 'look', parameters: { type: 'object', properties: {} }, run: async () => 'Tried it' });
    const plan = (...lines: any[]) => b.use('keep_plan', { lines });
    let j = await b.ask([plan({ what: 'red bulbs' }, { what: 'a song' }), b.use('write_file', { path: 'p.js', content: 'let x;' }), plan({ what: 'red bulbs', done: true, seen: 'they are red' }, { what: 'a song', done: true }), b.use('try_page', {}), plan({ what: 'red bulbs', done: true, seen: 'they are red' }), 'report'].join(' then '));
    const s = b.said(j);
    assert.match(s[2], /"red bulbs" was not ticked: you changed files/); assert.match(s[2], /"a song" was not ticked: say in "seen"/);
    assert.match(s[4], /1\. \[x\] red bulbs \(seen: they are red\)\n2\. \[ \] a song/); assert.match(s[4], /"a song" is still open/);
    assert.equal(j.messages.filter((m: any) => m.own && /^\[Atlas\] Your list still has open lines:\n2\. \[ \] a song/.test(m.content)).length, 2, 'sent back, but not for ever');
    assert.match(j.detail, /1 of the 2 things on its list was not confirmed/); assert.doesNotMatch(j.detail, /song/);
    assert.equal(b.core.jobs.view(j, true).plan!.length, 2); assert.equal(b.core.jobs.view(j).plan, undefined);
    // ticked, then changed once more: sent back, and said when it is not tried again
    const tick = plan({ what: 'red bulbs', done: true, seen: 'they are red' }), change = (n: number) => b.use('write_file', { path: 'p.js', content: `let x = ${n};` });
    j = await b.ask([change(1), b.use('try_page', {}), tick, change(2), 'report'].join(' then '));
    assert.ok(j.messages!.some(m => m.own && /You changed code after you last tried it/.test(m.content))); assert.match(String(j.notes ?? '') + j.detail, /changed code after it last tried it/);
    // steps that changed nothing one can see are held against a tick
    b.core.tools.unregister('try_page');
    b.core.tools.register({ name: 'try_page', title: 'Try', description: 'x', group: 'Files', risk: 'look', parameters: { type: 'object', properties: {} }, run: async () => 'Tried p.html\n\nSTEP 1: press "3".\nPattern 3\nONLY THE TEXT CHANGED: nothing else.\n\nSTEP 2: click "Play". The text did not change, but 9% of the rest of the page looks different.' });
    j = await b.ask([b.use('try_page', {}), tick, 'report'].join(' then ')); assert.match(b.said(j)[1], /changed nothing on the page that one can see: STEP 1: press "3"\. If a line/); assert.doesNotMatch(b.said(j)[1], /STEP 2/);
    // the same line in other words takes the place of the old one
    j = await b.ask([plan({ what: 'keys 1 to 5 switch patterns' }, { what: 'song' }), plan({ what: 'Keys 1 to 5 switch the light patterns' }, { what: 'song' }), 'report'].join(' then ')); assert.equal(j.plan!.length, 2);
    // only the line that changes is sent: the others stay, in their order
    j = await b.ask([plan({ what: 'a title', done: true, seen: 'there' }), 'report'].join(' then ')); assert.equal(j.plan![0].done, false, 'nothing was done yet'); assert.match(b.said(j)[0], /nothing was changed or tried yet/);
    j = await b.ask([b.use('write_file', { path: 't.md', content: 'x' }), plan({ what: 'a title', done: true, seen: 'there' }, { what: 'the footer' }, { what: 'some music' }), plan({ what: 'the footer', done: true, seen: 'below' }), 'report'].join(' then '));
    assert.deepEqual(j.plan!.map((l: any) => [l.what, l.done]), [['a title', true], ['the footer', true], ['some music', false]]);
    // notes need no trial, and a line does not vanish in silence
    j = await b.ask([plan({ what: 'notes' }, { what: 'song' }), b.use('write_file', { path: 'n.md', content: 'x' }), plan({ what: 'notes', done: true, seen: 'read it again' }, { what: 'other', done: true, seen: 'yes' }), 'report'].join(' then '));
    assert.match(b.said(j)[0], /Check the result itself, not a message/); assert.match(b.said(j)[2], /1\. \[x\] notes/); assert.match(b.said(j)[2], /"song" is still open, so it stays/);
    // a request with more than two wishes whose code was changed: Atlas put the list there itself (see wishes.test.ts), and nobody is asked to make one
    j = await b.ask(`${b.use('write_file', { path: 'l.js', content: 'let a;' })} then ${'please do all of this carefully. '.repeat(10)}`);
    assert.equal(j.plan, undefined, 'one wish, said ten times'); assert.equal(j.messages.filter((m: any) => m.own && /^\[Atlas\]/.test(m.content)).length, 0);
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
    fs.rmSync(b.file('AGENTS.md')); let linked = true; try { fs.symlinkSync(b.file('.env'), b.file('AGENTS.md')); } catch { linked = false; }        // Windows asks for a right to make links
    if (linked) { assert.doesNotMatch(briefOf(b.core.workspaces, b.ws), /KEY=1/); fs.rmSync(b.file('AGENTS.md')); }
    fs.writeFileSync(b.file('AGENTS.md'), 'Always use tabs.');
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

test('a page made only to try something with is not taken for the work, unless the person asked for it', () => {
  for (const p of ['verify.html', 'work/check-dates.html', 'test.html', 'tmp_1.html', 'my-test.html']) assert.equal(scratch(p), true, p);
  for (const p of ['checkout.html', 'testimonials.html', 'contest.html', 'index.html', 'try/index.html', 'tryouts.html']) assert.equal(scratch(p), false, p);
  assert.equal(scratch('test.html', { messages: [{ role: 'user', content: 'Make Test.html with a button' }] }), false);
});
