// The code map: an index of the code in a workspace, kept on this PC, that a brain asks instead of reading files one by one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir, until, type Rig, finished } from './helpers.ts';
import { extract, isTest, MAX_ANSWER } from '../src/core/codemap.ts';
import { keepUp, mapsOf, warmUp } from '../src/core/parts/code-map.ts';

const J = { 'Content-Type': 'application/json' };
const api = (rig: Rig) => async (p: string, body?: unknown, ticket?: string) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
const owner = (workspaceId?: string) => ({ userId: 'owner', isOwner: true, space: 'test', signal: new AbortController().signal, workspaceId });
let n = 0;
const use = (rig: Rig, name: string, args: Record<string, unknown> = {}, ctx = owner()) => rig.core.tools.call({ id: String(++n), name, args }, ctx);
const write = (dir: string, rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
/** Makes the next question look at the files again, as it would after ten seconds. */
const stale = (rig: Rig, id: string) => { const m = mapsOf(rig.core)!.peek(id); if (m) m.checkedAt = 0; };

function project() {
  const dir = tmpDir('codemap');
  write(dir, 'src/config.ts', [
    '// loadConfig is mentioned in this comment only',
    'export function loadConfig(file: string) {',
    '  return readText(file);',
    '}',
    'export const DEFAULT_PORT = 8080;',
    'export class Server {',
    '  start() {',
    '    return loadConfig("server.json");',
    '  }',
    '}',
    '',
  ].join('\n'));
  write(dir, 'src/util.js', [
    'export function readText(p) {',
    '  const said = "loadConfig in a string, never a use";',
    '  const tpl = `also loadConfig here ${p} done`;',
    '  /* loadConfig in a block comment */',
    '  const re = /loadConfig/g;',
    '  return said + tpl + re;',
    '}',
    '',
  ].join('\n'));
  write(dir, 'src/app.ts', [
    "import { loadConfig, Server } from './config.ts';",
    '',
    'function boot() {',
    "  const c = loadConfig('a.json');",
    '  return new Server();',
    '}',
    '',
    'export function main() {',
    '  return boot();',
    '}',
    '',
  ].join('\n'));
  write(dir, 'test/app.test.ts', "import { main } from '../src/app.ts';\nmain();\n");
  write(dir, 'test/other.test.ts', "const nothing = 1;\nconsole.log(nothing);\n");
  write(dir, 'tool/helpers.py', [
    '"""helper_fn in a docstring"""',
    'import os',
    'from tool.base import Base',
    '',
    'MAX_ITEMS = 5',
    '',
    'class Worker(Base):',
    '    def run_job(self, n):',
    '        # helper_fn in a comment',
    "        label = 'helper_fn in a string'",
    '        return helper_fn(n)',
    '',
    'def helper_fn(n):',
    '    return n * 2',
    '',
  ].join('\n'));
  write(dir, 'tool/base.py', 'class Base:\n    pass\n');
  write(dir, 'tests/test_helpers.py', 'from tool.helpers import helper_fn\n\ndef test_it():\n    assert helper_fn(2) == 4\n');
  write(dir, 'gosrc/main.go', [
    'package main',
    '',
    'import (',
    '\t"fmt"',
    ')',
    '',
    'type Store struct {',
    '\titems []string',
    '}',
    '',
    'func (s *Store) Add(item string) {',
    '\ts.items = append(s.items, item)',
    '}',
    '',
    'func NewStore() *Store {',
    '\t// NewStore in a comment',
    '\treturn &Store{}',
    '}',
    '',
    'func main() {',
    '\ts := NewStore()',
    '\ts.Add("NewStore in a string")',
    '\tfmt.Println(s)',
    '}',
    '',
  ].join('\n'));
  // Never mapped: a private file, package and build folders, git's own folder.
  write(dir, '.env.js', 'export function secretThing() { return "tulip-secret"; }\n');
  write(dir, 'node_modules/pkg/index.js', 'export function vendorThing() {}\n');
  write(dir, 'dist/out.js', 'function builtThing() {}\n');
  write(dir, '.git/hooks/x.js', 'function gitThing() {}\n');
  write(dir, 'out/gen.js', 'function generatedThing() {}\n');
  // A Python environment is known by its pyvenv.cfg, whatever its name. A folder merely called env is ordinary code.
  write(dir, 'myenv/pyvenv.cfg', 'home = /usr/bin\n');
  write(dir, 'myenv/lib/site.py', 'def venv_thing():\n    pass\n');
  write(dir, 'env/settings.py', 'def env_thing():\n    pass\n');
  return dir;
}

async function setup() {
  const rig = await makeRig();
  const dir = project();
  const w = rig.core.workspaces.add(dir, false, 'garden-code');
  return { rig, dir, w };
}

test('definitions are found in JavaScript, TypeScript, Python and Go, with what they are inside of', () => {
  const ts = extract(fs.readFileSync(path.join(project(), 'src/config.ts'), 'utf8'), 'ts');
  const d = (name: string, defs = ts.defs) => defs.find(x => x.n === name);
  assert.deepEqual({ k: d('loadConfig')!.k, l: d('loadConfig')!.l, e: d('loadConfig')!.e }, { k: 'function', l: 2, e: 4 });
  assert.equal(d('loadConfig')!.s, 'export function loadConfig(file: string) {');
  assert.equal(d('DEFAULT_PORT')!.k, 'constant');
  assert.equal(d('Server')!.k, 'class');
  assert.deepEqual({ k: d('start')!.k, in: d('start')!.in }, { k: 'method', in: 'Server' });

  const js = extract('const add = (a, b) => {\n  return a + b;\n};\nclass Shop {\n  total = (x) => x * 2;\n  async open(day) {\n    if (day) { return add(1, 2); }\n  }\n}\nmodule.exports.helper = function () {};\n', 'js');
  assert.deepEqual(js.defs.map(x => `${x.k} ${x.in ? x.in + '.' : ''}${x.n}`), ['function add', 'class Shop', 'method Shop.total', 'method Shop.open', 'function helper']);

  const py = extract('class Worker:\n    def run_job(self):\n        return 1\n\ndef helper():\n    pass\nLIMIT = 3\n', 'py');
  assert.deepEqual(py.defs.map(x => `${x.k} ${x.in ? x.in + '.' : ''}${x.n} ${x.l}-${x.e}`), ['class Worker 1-3', 'method Worker.run_job 2-3', 'function helper 5-6', 'constant LIMIT 7-7']);

  const go = extract('package main\n\ntype Store struct {\n\tn int\n}\n\nfunc (s *Store) Add(x int) {\n\ts.n += x\n}\n\nfunc main() {\n}\n', 'go');
  assert.deepEqual(go.defs.map(x => `${x.k} ${x.in ? x.in + '.' : ''}${x.n}`), ['type Store', 'method Store.Add', 'function main']);
  assert.equal(go.main, true);

  // Comments and strings do not count as uses.
  const strs = extract('// hidden\n/* hidden */\nconst a = "hidden";\nconst b = `hidden ${shown}`;\nconst r = /hidden/;\nfoo(shown);\n', 'js');
  assert.ok(!strs.ids.hidden, 'nothing in a comment, string or pattern is a use');
  assert.deepEqual(strs.ids.shown, [4, 6]);
  const pys = extract('# hidden\nx = "hidden"\ny = """\nhidden\n"""\nshown()\n', 'py');
  assert.ok(!pys.ids.hidden); assert.deepEqual(pys.ids.shown, [6]);
});

test('the other languages are read too: Rust, Java, C#, C, C++, PHP, Ruby and a simple fallback', () => {
  const names = (lang: string, src: string) => { const r = extract(src, lang); assert.ok(!r.ids.hidden, `${lang}: comments and strings are left out`); return r.defs.map(x => `${x.k} ${x.in ? x.in + '.' : ''}${x.n}`); };
  assert.deepEqual(names('rust', 'use crate::store::Item;\n// hidden\npub struct Shop { n: i32 }\nimpl<T: Display> Shop {\n    pub fn open(&self) -> i32 { let s = "hidden"; 1 }\n}\nfn main() {\n    let c = \'x\';\n}\n'), ['type Shop', 'method Shop.open', 'function main']);
  assert.deepEqual(names('java', 'import a.b.Item;\npublic class Shop {\n  public static final int MAX = 5;\n  public List<String> open(int day) throws IOException {\n    String s = "hidden";\n    if (x) { foo(); }\n    return null;\n  }\n}\n'), ['class Shop', 'constant Shop.MAX', 'method Shop.open']);
  assert.deepEqual(names('cs', 'namespace App {\n  public class Shop {\n    public int Count { get; set; }\n    public async Task<int> OpenAsync(int day)\n    {\n      var s = @"hidden ""x""";\n      return 1;\n    }\n  }\n}\n'), ['class Shop', 'property Shop.Count', 'method Shop.OpenAsync']);
  assert.deepEqual(names('c', '#include "shop.h"\n#define MAX 5\nstatic int *make_item(int n) {\n  char *s = "hidden";\n  return 0;\n}\nint\nmain(void)\n{\n  return make_item(1) != 0;\n}\n'), ['constant MAX', 'function make_item', 'function main']);
  assert.deepEqual(names('cpp', 'class Shop : public Base {\npublic:\n  void open();\n};\nvoid Shop::open() {\n  for (auto& x : v) { }\n}\n'), ['class Shop', 'method Shop.open']);
  assert.deepEqual(names('php', '<?php\nclass Shop {\n  public function open($day) {\n    # hidden\n    return "hidden";\n  }\n}\nfunction helper() {}\n'), ['class Shop', 'method Shop.open', 'function helper']);
  assert.deepEqual(names('ruby', 'module Shopping\n  class Shop < Base\n    def open(day)\n      # hidden\n      "hidden"\n    end\n  end\nend\n'), ['module Shopping', 'class Shopping.Shop', 'method Shop.open']);
  assert.deepEqual(names('other', 'fun main() {\n  println("hidden")\n}\nbuild_all() {\n  echo hi # hidden\n}\n'), ['function main', 'function build_all']);
});

test('test files are recognised by the usual names and folders', () => {
  for (const p of ['test/a.ts', 'src/tests/b.py', 'src/__tests__/c.js', 'spec/d.rb', 'pkg/e_test.go', 'tool/test_f.py', 'src/g.test.tsx', 'src/h.spec.js', 'src/FooTest.java']) assert.ok(isTest(p), p);
  for (const p of ['src/testing.ts', 'src/contest.js', 'src/app.ts', 'latest/x.py']) assert.ok(!isTest(p), p);
});

test('code_find gives definitions and uses by file and function, and leaves comments, strings and private files out', async () => {
  const { rig, dir, w } = await setup();
  try {
    const find = (name: string, ctx = owner(w.id)) => use(rig, 'code_find', { name }, ctx);
    const r = await find('loadConfig');
    assert.equal(r.ok, true, r.text);
    assert.match(r.text, /Things with the same name are told apart by classes and imports/);
    assert.match(r.text, /- src\/config\.ts:2 function: export function loadConfig\(file: string\) \{/);
    assert.match(r.text, /- src\/app\.ts: top level \(1\), in boot \(4\)/);
    assert.match(r.text, /- src\/config\.ts: in Server\.start \(8\)/);
    assert.ok(!r.text.includes('src/util.js'), 'mentions in comments, strings, templates and patterns are not uses');
    assert.ok(!/src\/config\.ts: .*\(1\)/.test(r.text), 'the comment on line 1 is not a use');
    assert.ok(r.text.length <= MAX_ANSWER);

    const py = await find('helper_fn');
    assert.match(py.text, /- tool\/helpers\.py:13 function: def helper_fn\(n\):/);
    assert.match(py.text, /- tool\/helpers\.py: in Worker\.run_job \(11\)/);
    assert.match(py.text, /- tests\/test_helpers\.py: top level \(1\), in test_it \(4\)/);
    const go = await find('NewStore');
    assert.match(go.text, /- gosrc\/main\.go:15 function: func NewStore\(\) \*Store \{/);
    assert.match(go.text, /Used in 1 file \(1 place\).*\n- gosrc\/main\.go: in main \(21\)$/, 'the comment and the string are not uses');
    assert.match((await find('Store.Add')).text, /gosrc\/main\.go:11 method in Store: func \(s \*Store\) Add/);

    assert.match((await find('env_thing')).text, /- env\/settings\.py:1 function: def env_thing\(\):/, 'a folder called env is mapped');

    // Partial names and capitals.
    assert.match((await find('loadconfig')).text, /differs only in capitals/);
    const part = await find('Conf');
    assert.match(part.text, /No name is exactly "Conf"\. 1 name contain/); assert.match(part.text, /loadConfig/);
    assert.match((await find('nothingLikeThis')).text, /Nothing called "nothingLikeThis" is defined/);
    assert.match((await find('src/app.ts')).text, /File src\/app\.ts \(TypeScript\): 2 names defined\. Imported by 1 file: test\/app\.test\.ts\./);

    // Never mapped.
    for (const hidden of ['secretThing', 'vendorThing', 'builtThing', 'gitThing', 'generatedThing', 'venv_thing']) assert.match((await find(hidden)).text, /Nothing called/, hidden);
    const priv = await find('.env.js');
    assert.equal(priv.ok, false); assert.match(priv.text, /never handed to a brain/);
    assert.equal((await use(rig, 'code_outline', { file: '.env.js' }, owner(w.id))).ok, false);

    // The map is kept in Atlas's own folder: names and lines, not file contents.
    const saved = fs.readFileSync(path.join(rig.dir, 'codemap', `${w.id}.json`), 'utf8');
    assert.ok(!saved.includes('in a string') && !saved.includes('tulip-secret') && !saved.includes(dir.replace(/\\/g, '\\\\')), 'no file contents and no folder path are kept');

    // A workspace that does not exist is refused in plain words.
    const none = await use(rig, 'code_find', { workspace: 'allotment', name: 'x' });
    assert.equal(none.ok, false); assert.match(none.text, /There is no workspace called "allotment"\. The workspaces are: "garden-code"\./);
    assert.match((await use(rig, 'code_find', { name: 'x' })).text, /Say which workspace/);
    assert.equal((await use(rig, 'code_find', { workspace: 'GARDEN-CODE', name: 'loadConfig' })).ok, true, 'any capitals');
  } finally { await rig.close(); }
});

test('code_impact follows users two levels out, and finds the files that import and the tests that touch them', async () => {
  const { rig, w } = await setup();
  try {
    const r = await use(rig, 'code_impact', { name: 'loadConfig' }, owner(w.id));
    assert.equal(r.ok, true, r.text);
    assert.match(r.text, /Defined in: src\/config\.ts:2\./);
    assert.match(r.text, /1\. Used directly by 3 pieces of code in 2 files:/);
    assert.match(r.text, /- src\/app\.ts: top level \(line 1\), boot \(line 4\)/);
    assert.match(r.text, /- src\/config\.ts: Server\.start \(line 8\)/);
    assert.match(r.text, /2\. Used by those in turn: .*\n- src\/app\.ts: main \(via boot\)/);
    assert.match(r.text, /3\. Files that import src\/config\.ts \(1\):\n- src\/app\.ts/);
    assert.match(r.text, /4\. Test files that touch any of these \(1\):\n- test\/app\.test\.ts/);
    assert.ok(!r.text.includes('other.test.ts'), 'a test that touches none of it is not listed');

    const py = await use(rig, 'code_impact', { file: 'tool/helpers.py' }, owner(w.id));
    assert.match(py.text, /tests\/test_helpers\.py/);
    const base = await use(rig, 'code_impact', { file: 'base.py' }, owner(w.id));
    assert.match(base.text, /3\. Files that import tool\/base\.py \(1\):\n- tool\/helpers\.py/);
    assert.match((await use(rig, 'code_impact', { name: 'Conf' }, owner(w.id))).text, /Nothing called exactly "Conf".*loadConfig/);
    assert.equal((await use(rig, 'code_impact', {}, owner(w.id))).ok, false);
  } finally { await rig.close(); }
});

test('code_outline lists a file in order, and gives an overview of the workspace', async () => {
  const { rig, w } = await setup();
  try {
    const f = await use(rig, 'code_outline', { file: 'src/config.ts' }, owner(w.id));
    assert.equal(f.text.split('\n').slice(0, 5).join('\n'), [
      'src/config.ts in "garden-code" (TypeScript): 4 names defined, in order, with line numbers:',
      '2: function loadConfig: export function loadConfig(file: string) {',
      '5: constant DEFAULT_PORT: export const DEFAULT_PORT = 8080;',
      '6: class Server: export class Server {',
      '  7: method Server.start: start() {',
    ].join('\n'));
    assert.match(f.text, /Imported by 1 file: src\/app\.ts\./);
    const all = await use(rig, 'code_outline', {}, owner(w.id));
    assert.match(all.text, /Code map of "garden-code": 10 code files/);
    assert.match(all.text, /Languages: .*TypeScript 4.*/); assert.match(all.text, /Python 4/); assert.match(all.text, /Go 1/);
    assert.match(all.text, /- src\/: 3 files/);
    assert.match(all.text, /Likely starting points: .*gosrc\/main\.go/);
    assert.match(all.text, /Folders left out as build output, packages or Python environments: dist\/, myenv\/, node_modules\/, out\/\./);
    assert.match((await use(rig, 'code_outline', { file: 'missing.ts' }, owner(w.id))).text, /is not in the code map/);
  } finally { await rig.close(); }
});

test('the map is kept up to date: only changed files are read again, and deleted files and workspaces are dropped', async () => {
  const { rig, dir, w } = await setup();
  try {
    await use(rig, 'code_find', { name: 'loadConfig' }, owner(w.id));
    const before = mapsOf(rig.core)!.peek(w.id)!;
    const utilBefore = before.files['src/util.js'];
    write(dir, 'src/config.ts', fs.readFileSync(path.join(dir, 'src/config.ts'), 'utf8') + 'export function freshThing() {\n  return loadConfig("b");\n}\n');
    fs.rmSync(path.join(dir, 'src/app.ts'));
    // Within ten seconds the map is not looked at again.
    assert.match((await use(rig, 'code_find', { name: 'freshThing' }, owner(w.id))).text, /Nothing called "freshThing"/);
    stale(rig, w.id);
    const after = await use(rig, 'code_find', { name: 'loadConfig' }, owner(w.id));
    assert.match(after.text, /- src\/config\.ts: in Server\.start \(8\), in freshThing \(12\)/);
    assert.ok(!after.text.includes('src/app.ts'), 'a deleted file is gone from the map');
    const now = mapsOf(rig.core)!.peek(w.id)!;
    assert.equal(now.files['src/util.js'], utilBefore, 'a file whose size and time did not change was not read again');
    assert.ok(now.updatedAt >= before.updatedAt);

    // A removed workspace's map is taken away the next time a map is built.
    const other = rig.core.workspaces.add(tmpDir('codemap-other'), false, 'other');
    write(other.path, 'a.py', 'def one():\n    pass\n');
    rig.core.workspaces.remove(w.id);
    assert.equal((await use(rig, 'code_outline', {}, owner(other.id))).ok, true);
    assert.ok(!fs.existsSync(path.join(rig.dir, 'codemap', `${w.id}.json`)), 'the removed workspace\'s map is deleted');
    assert.ok(fs.existsSync(path.join(rig.dir, 'codemap', `${other.id}.json`)));
  } finally { await rig.close(); }
});

test('long answers are cut at about 3,000 characters with an honest line, and very large files are left out and named', async () => {
  const rig = await makeRig();
  try {
    const dir = tmpDir('codemap-many');
    write(dir, 'shared.js', 'export function shared() { return 1; }\n');
    for (let i = 0; i < 150; i++) write(dir, `parts/p${String(i).padStart(3, '0')}.js`, `import { shared } from '../shared.js';\nexport function piece${i}() {\n  return shared();\n}\n`);
    write(dir, 'huge.js', 'export function hugeThing() {}\n' + '// filler line for size\n'.repeat(18_000));
    const w = rig.core.workspaces.add(dir, false, 'many');
    const r = await use(rig, 'code_find', { name: 'shared' }, owner(w.id));
    assert.ok(r.text.length <= MAX_ANSWER, `answer is ${r.text.length} characters`);
    assert.match(r.text, /Used in 150 files \(300 places\)/);
    assert.match(r.text, /\d+ more uses not shown; ask about a narrower name/);
    assert.match(r.text, /Note: 1 file is over 400 KB and was left out\./);
    assert.match((await use(rig, 'code_find', { name: 'hugeThing' }, owner(w.id))).text, /Nothing called "hugeThing"/);
    const imp = await use(rig, 'code_impact', { name: 'shared' }, owner(w.id));
    assert.ok(imp.text.length <= MAX_ANSWER); assert.match(imp.text, /more lines? not shown/);
    const all = await use(rig, 'code_outline', {}, owner(w.id));
    assert.ok(all.text.length <= MAX_ANSWER);
  } finally { await rig.close(); }
});

test('the tools are look-only, cheap to describe, offered only with a workspace, and the screens can see and rebuild the maps', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const tools = rig.core.tools;
    for (const name of ['code_find', 'code_impact', 'code_outline']) {
      const d = tools.get(name)!;
      assert.equal(d.group, 'Code map'); assert.equal(d.risk, 'look'); assert.equal(tools.policy(d), 'allow');
      assert.ok(d.description.length < 350, `${name} description is ${d.description.length} characters`);
      for (const [k, p] of Object.entries(d.parameters.properties)) assert.ok((p as any).description.length <= 100, `${name}.${k}`);
      assert.ok(!/\u2014/.test(d.description));
    }
    assert.ok(!tools.offer(owner()).some(t => t.group === 'Code map'), 'not offered while there is no workspace');
    const dir = project();
    const w = rig.core.workspaces.add(dir, false, 'garden-code');
    assert.ok(tools.offer(owner()).some(t => t.name === 'code_find'));
    assert.ok(!tools.offer({ ...owner(), userId: 'sam', isOwner: false }).some(t => t.group === 'Code map'), 'only the owner\'s brain');

    // Asking for the overview starts a map that does not exist yet, and answers at once.
    const first = (await call('/api/codemap')).body;
    assert.deepEqual(first.workspaces.map((x: any) => x.name), ['garden-code']);
    await until(async () => (await call('/api/codemap')).body.workspaces[0].files === 10, 10_000, 'the map to be started by the overview');
    assert.equal((await call('/api/codemap/rebuild', { workspaceId: 'nope' })).status, 404);
    assert.equal((await call('/api/codemap/rebuild', { workspaceId: w.id })).status, 200);
    await until(async () => (await call('/api/codemap')).body.workspaces[0].files === 10, 10_000, 'the map to be built');
    const built = (await call('/api/codemap')).body.workspaces[0];
    assert.equal(built.names > 10, true); assert.equal(built.capped, false); assert.equal(built.languages.Python, 4); assert.deepEqual(built.skipped, ['dist/', 'myenv/', 'node_modules/', 'out/']); assert.ok(built.updatedAt > 0);

    // With a PIN set, rebuilding needs it; looking does not.
    assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
    assert.equal((await call('/api/codemap/rebuild', { workspaceId: w.id })).status, 423);
    assert.equal((await call('/api/codemap')).status, 200);
    const ticket = (await call('/api/safety/unlock', { pin: '4071' })).body.ticket;
    assert.equal((await call('/api/codemap/rebuild', { workspaceId: w.id }, ticket)).status, 200);
    await until(async () => !(await call('/api/codemap')).body.workspaces[0].building, 10_000, 'the rebuild to end');
  } finally { await rig.close(); }
});

test('signatures are kept short: 120 characters at most, and none for a long constant', () => {
  const long = 'x'.repeat(150);
  const r = extract(`export const TABLE = ['${long}'];\nexport function wide(first: string, second: string, third: string, fourth: string, fifth: string, sixth: string, seventh: string) {\n}\n`, 'ts');
  const table = r.defs.find(d => d.n === 'TABLE')!, wide = r.defs.find(d => d.n === 'wide')!;
  assert.deepEqual({ k: table.k, l: table.l, s: table.s }, { k: 'constant', l: 1, s: '' }, 'name, kind and line only');
  assert.equal(wide.s.length, 120); assert.ok(wide.s.endsWith('...'));
  for (const d of extract(fs.readFileSync(new URL('../src/core/codemap.ts', import.meta.url), 'utf8'), 'ts').defs) assert.ok(d.s.length <= 120, d.n);
});

test('maps are built in the background shortly after the start, and a tool waits for a build already running instead of starting another', async () => {
  warmUp.delayMs = 300;
  const rig = await makeRig();
  try {
    const dir = tmpDir('codemap-warm');
    for (let i = 0; i < 400; i++) write(dir, `src/f${i}.js`, `export function thing${i}() {\n  return thing${(i + 1) % 400}();\n}\n`);
    const maps = mapsOf(rig.core)! as any;
    let builds = 0; const real = maps.build.bind(maps); maps.build = (...a: unknown[]) => { builds++; return real(...a); };
    const w = rig.core.workspaces.add(dir, false, 'warm');
    await until(() => maps.building(w.id), 5000, 'the background build to start');
    // Asked while it runs: the same build is waited for.
    const [a, b] = await Promise.all([use(rig, 'code_find', { name: 'thing7' }, owner(w.id)), use(rig, 'code_outline', {}, owner(w.id))]);
    assert.equal(a.ok, true, a.text); assert.match(a.text, /src\/f7\.js:1 function/); assert.match(b.text, /400 code files/);
    assert.equal(builds, 1, 'only one build ran');
    assert.ok(fs.existsSync(path.join(rig.dir, 'codemap', `${w.id}.json`)));
  } finally { warmUp.delayMs = 5000; await rig.close(); }
});

test('a build still running when the core stops is stopped cleanly', async () => {
  const rig = await makeRig();
  const dir = tmpDir('codemap-stop');
  for (let i = 0; i < 600; i++) write(dir, `src/f${i}.js`, `export function piece${i}() {}\n`);
  const w = rig.core.workspaces.add(dir, false, 'stopping');
  const going = mapsOf(rig.core)!.get(rig.core.workspaces.get(w.id));
  await rig.close();
  await assert.rejects(going, /Stopped/);
  assert.ok(!fs.existsSync(path.join(rig.dir, 'codemap', `${w.id}.json`)), 'nothing half-made is kept');
});

test('the map follows the files: after a tool, after the owner, and in a very large folder when the work is done', async () => {
  const was = { ...keepUp }; keepUp.delayMs = 60; const rig = await makeRig({ delay: 5 }), { core } = rig;
  try {
    const dir = tmpDir('codemap-follow'), w = core.workspaces.add(dir, true, 'new'), maps = mapsOf(core)!, files = () => Object.keys(maps.peek(w.id)?.files ?? {}).sort();
    const call = async (at: string, body: object) => { const r = await fetch(`${core.url}/api/workspaces/${w.id}/${at}`, { method: 'POST', headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); assert.equal(r.status, 200, await r.text()); };
    const write = (p: string) => `use write_file ${JSON.stringify({ path: p, content: 'function go() {}\n' })}`, ask = (content: string) => core.jobs.submitText({ brainId: rig.text, messages: [{ role: 'user', content }], tools: true, workspaceId: w.id, space: 'workspace' }).id;
    core.tools.setPolicy('write_file', 'allow'); await maps.get(w); assert.deepEqual(files(), []);
    await finished(core, ask(write('a.js'))); await until(() => files().join() === 'a.js', 3000, 'the file the tool made');
    await call('file', { path: 'b.js', text: 'let b;\n', create: true }); await until(() => files().join() === 'a.js,b.js', 3000, 'the saved file');
    await call('rename', { from: 'b.js', to: 'c.js' }); await until(() => files().join() === 'a.js,c.js', 3000, 'the new name');
    await call('delete', { path: 'c.js' }); await until(() => files().join() === 'a.js', 3000, 'the deleted file');
    keepUp.large = 1; let builds = 0; const get = maps.get.bind(maps); maps.get = (...a) => { builds++; return get(...a); };
    let within = -1; core.tools.on('used', () => { within = builds; }); await finished(core, ask(`${write('d.js')} then ${write('e.js')}`)); assert.equal(within, 0, 'not while the work goes on');
    await until(() => files().join() === 'a.js,d.js,e.js', 3000, 'the map after the work'); assert.equal(builds, 1, 'once');
  } finally { Object.assign(keepUp, was); await rig.close(); }
});
