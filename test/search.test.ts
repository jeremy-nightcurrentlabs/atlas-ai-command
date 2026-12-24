// Searching in a workspace: only some files, patterns, lines around a match, and finding files by name.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir, type Rig } from './helpers.ts';
import { globOf } from '../src/core/search.ts';

const owner = (signal = new AbortController().signal) => ({ userId: 'owner', isOwner: true, space: 'test', signal });
const put = (dir: string, files: Record<string, string>) => { for (const [p, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), t); } };
async function withFiles(files: Record<string, string>, fn: (find: (args: Record<string, unknown>, ctx?: any) => Promise<{ ok: boolean; text: string }>, dir: string, rig: Rig, id: string) => Promise<void>) {
  const dir = tmpDir('search'); put(dir, files);
  const rig = await makeRig();
  try { const w = rig.core.workspaces.add(dir, true, 'shop'); await fn((args, ctx = owner()) => rig.core.tools.call({ id: '1', name: 'search_files', args: { workspace: w.id, ...args } }, ctx), dir, rig, w.id); }
  finally { await rig.close(); }
}
const SHOP = {
  'index.html': '<script src="src/app.js"></script>\n',
  'src/app.js': 'import { total } from "./cart.js";\n\nfunction showTotal() {\n  return total();\n}\n',
  'src/cart.js': 'export function total() {\n  // Total of the cart\n  return 1;\n}\n',
  'src/deep/er/tax.ts': 'export const taxTotal = 2;\n',
  'src/style.css': '.total { color: red }\n',
  'node_modules/lib/index.js': 'function total() {}\n',
};
const at = (text: string) => [...text.matchAll(/^([\w./[\]-]+):(\d+): /gm)].map(m => `${m[1]}:${m[2]}`).sort();

test('which files a glob means', () => {
  const yes: [string, string][] = [['*.js', 'a.js'], ['*.js', 'src/deep/a.js'], ['src/**/*.js', 'src/a.js'], ['src/**/*.js', 'src/x/y/a.js'], ['src/*.js', 'src/a.js'], ['src/**', 'src/x/a.b'], ['src', 'src/x/a.js'], ['src/', 'src/a.js'],
    ['./src/a.js', 'src/a.js'], ['src\\*.js', 'src/a.js'], ['**/*.{js,ts}', 'a.ts'], ['*.css, *.html', 'x/a.html'], ['SRC/*.JS', 'src/a.js'], ['a?.js', 'ab.js'], ['[id].tsx', 'app/[id].tsx'], ['src/**.js', 'src/x/a.js'], ['src/pages', 'src/pages/x/a.js'], ['**', 'a/b']];
  const no: [string, string][] = [['*.js', 'a.jsx'], ['src/*.js', 'src/x/a.js'], ['src/*.js', 'lib/src/a.js'], ['./*.js', 'src/a.js'], ['src/**/*.js', 'lib/a.js'], ['a?.js', 'a.js'], ['src/pages', 'src/pages2/a.js'], ['a.js', 'aXjs']];
  for (const [g, p] of yes) assert.ok(globOf(g).test(p), `${g} means ${p}`);
  for (const [g, p] of no) assert.ok(!globOf(g).test(p), `${g} does not mean ${p}`);
  assert.throws(() => globOf('../*.js'), /outside the workspace/); assert.throws(() => globOf('x'.repeat(201)), /200/);
  assert.throws(() => globOf('{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}'), /too many/);
  const began = Date.now(); globOf('*a'.repeat(90) + 'b').test('a'.repeat(5000)); globOf('**/a/'.repeat(39) + 'b').test('a/'.repeat(2000) + 'c');
  assert.ok(Date.now() - began < 2000, 'a silly glob is still quick');
});

test('a search can be kept to some files, mind capitals and use a pattern', async () => {
  await withFiles(SHOP, async find => {
    // As before: only a query.
    assert.deepEqual(at((await find({ query: 'TOTAL()' })).text), ['src/app.js:3', 'src/app.js:4', 'src/cart.js:1']);
    assert.deepEqual(at((await find({ query: 'total', files: '*.css' })).text), ['src/style.css:1']);
    assert.deepEqual(at((await find({ query: 'total', files: 'src/deep' })).text), ['src/deep/er/tax.ts:1']);
    assert.deepEqual(at((await find({ query: 'Total', matchCase: true })).text), ['src/app.js:3', 'src/cart.js:2', 'src/deep/er/tax.ts:1']);
    assert.deepEqual(at((await find({ query: 'function total', files: 'node_modules/lib/*.js' })).text), ['node_modules/lib/index.js:1'], 'a folder that is left out can be named');

    assert.deepEqual(at((await find({ query: '^(export )?function \\w+\\(', pattern: true })).text), ['src/app.js:3', 'src/cart.js:1']);
    assert.deepEqual(at((await find({ query: '\\bTotal\\b', pattern: true, matchCase: true })).text), ['src/cart.js:2']);
    assert.deepEqual(at((await find({ query: '(?i)\\bTOTAL\\b', pattern: true, matchCase: true, files: 'src/*.css' })).text), ['src/style.css:1']);
    assert.match((await find({ query: '^(app|cart)\\.js$', pattern: true })).text, /Files with it in their name:\n- src\/(app|cart)\.js\n- src\/(app|cart)\.js/);

    // What did not work is said in a way that helps with the next try.
    assert.match((await find({ query: 'showTotal|taxTotal' })).text, /^Nothing in "shop" matches "showTotal\|taxTotal"\..*set "pattern" to true/);
    assert.match((await find({ query: '*.css' })).text, /put this in "files"/);
    assert.match((await find({ query: 'total', files: '*.py' })).text, /no file for "\*\.py"/);
    assert.match((await find({ query: 'zebra', files: '*.js' })).text, /Only the files for "\*\.js" were searched/);
    assert.match((await find({ query: 'a\\nb', pattern: true })).text, /one line at a time/);
    const bad = await find({ query: 'total(', pattern: true });
    assert.equal(bad.ok, false); assert.match(bad.text, /cannot be read \(Unterminated group\)\. Put a backslash/);
    for (const args of [{}, { query: '' }, { query: 'x' }, { query: 'total', files: '../*' }]) assert.equal((await find(args)).ok, false, JSON.stringify(args));
  });
});

test('lines around a match come once, with their spaces, and the match is marked', async () => {
  await withFiles({ 'a.js': 'one\n  two hit\nthree\n  four hit\nfive\nsix\nseven\neight\nnine hit' }, async find => {
    const body = (t: string) => t.slice(t.indexOf('a.js\n'));
    const want = 'a.js\n  1: one\n> 2:   two hit\n  3: three\n> 4:   four hit\n  5: five\n  ...\n  8: eight\n> 9: nine hit';
    assert.equal(body((await find({ query: 'hit', context: 1 })).text), want);
    assert.equal(body((await find({ query: 'h.t', context: 1, pattern: true })).text), want);
    assert.equal(body((await find({ query: 'two', context: 99 })).text).split('\n').length, 1 + 7, 'never more than 5 lines after it');
  });
});

test('an answer stays small, and says what is not shown', async () => {
  const files: Record<string, string> = { 'big.txt': 'word\n'.repeat(250), 'min.js': `${'x'.repeat(5000)}needle${'y'.repeat(5000)}` };
  for (let i = 0; i < 100; i++) files[`many/f${i}.txt`] = `word ${'long '.repeat(100)}\n`;
  await withFiles(files, async find => {
    for (const pattern of [false, true]) {
      const all = (await find({ query: 'word', pattern })).text;
      assert.ok(all.length < 13_000, `${all.length} letters`); assert.match(all, /\[Not shown: 230 more in big\.txt\.\]/); assert.match(all, /There are more matches than are shown here/);
      assert.ok(at(all).filter(x => x.startsWith('big')).length <= 20 && at(all).some(x => x.startsWith('many')), 'one file does not hide the others');
      assert.equal(at((await find({ query: 'word', files: 'big.txt', pattern })).text).length, 80);
      const long = (await find({ query: 'needle', pattern })).text; assert.match(long, /min\.js:1: \.\.\.x+needley+$/); assert.ok(long.length < 400);
    }
  });
});

test('a pattern that would never end is stopped, and Atlas goes on meanwhile', async () => {
  await withFiles({ 'a.txt': 'fine aab\n', 'z/slow.txt': 'a'.repeat(60) + '!\n' }, async find => {
    let ticks = 0; const clock = setInterval(() => ticks++, 20), began = Date.now();
    try {
      const r = await find({ query: '(a+)+b', pattern: true });
      assert.ok(Date.now() - began < 9000, 'it has a hard limit'); assert.ok(ticks > 20, 'nothing else had to wait');
      assert.match(r.text, /The pattern took too long/);
      const stop = new AbortController(); setTimeout(() => stop.abort(), 300); const from = Date.now();
      assert.equal((await find({ query: '(a+)+b', pattern: true, files: 'z' }, owner(stop.signal))).ok, false); assert.ok(Date.now() - from < 1900, 'the person can stop it at once');
      assert.match((await find({ query: 'a+b', pattern: true })).text, /a\.txt:1: fine aab/, 'the next search works');
      // Some patterns take for ever before they are even tried. Nothing but ending the whole program helps then.
      const halt = new AbortController(); setTimeout(() => halt.abort(), 300); const since = Date.now();
      assert.equal((await find({ query: `(${'a?'.repeat(70)}${'a'.repeat(30)})`, pattern: true }, owner(halt.signal))).ok, false); assert.ok(Date.now() - since < 2500, 'this one too');
    } finally { clearInterval(clock); }
  });
});

test('private files, git\'s own folder and places outside are never searched, whatever is asked', async () => {
  const out = tmpDir('outside'); put(out, { 'other.txt': 'tulip-secret\n' });
  await withFiles({ 'ok.txt': 'nothing here\n', '.env': 'KEY=tulip-secret\n', 'keys/id_rsa': 'tulip-secret\n', '.git/config': 'tulip-secret\n', 'sub/.git': 'gitdir: tulip-secret\n' }, async (find, dir) => {
    try { fs.symlinkSync(out, path.join(dir, 'link'), 'junction'); } catch { /* links are not allowed here */ }
    for (const files of [undefined, '**', '.env', '.git/**', '.git/config', 'keys/id_rsa', 'link/**', 'sub/.git']) for (const pattern of [false, true]) {
      const r = await find({ query: pattern ? 'tulip.*' : 'tulip', pattern, context: 5, ...(files ? { files } : {}) });
      assert.ok(!r.text.includes('tulip-secret'), `${files}: ${r.text}`); assert.match(r.text, /^Nothing in/);
    }
    assert.match((await find({ files: '.env' })).text, /\.env \(17 bytes, private: cannot be read\)/);
    for (const files of ['.git/**', 'link/**', 'other.txt']) assert.match((await find({ files })).text, /^No file in/);
  });
});

test('files are found by name, the last changed first', async () => {
  await withFiles(SHOP, async (find, dir) => {
    const old = (p: string, days: number) => fs.utimesSync(path.join(dir, p), new Date(), new Date(Date.now() - days * 86_400_000));
    old('src/app.js', 3); old('src/cart.js', 1); old('src/deep/er/tax.ts', 2);
    assert.equal((await find({ files: 'src/**/*.{js,ts}' })).text, '3 files in "shop" for "src/**/*.{js,ts}", the last changed first:\n- src/cart.js (63 bytes)\n- src/deep/er/tax.ts (27 bytes)\n- src/app.js (79 bytes)');
    assert.match((await find({ files: '*.py' })).text, /^No file in "shop" matches "\*\.py"\.$/);
  });
});

test('the owner\'s own search is as it was', async () => {
  await withFiles(SHOP, async (_find, _dir, rig, id) => {
    const r = rig.core.workspaces.search(id, 'taxtotal');
    assert.deepEqual(r.hits, [{ path: 'src/deep/er/tax.ts', line: 1, text: 'export const taxTotal = 2;' }]); assert.equal(r.complete, true); assert.equal(r.filesLooked, 5);
    assert.equal(rig.core.workspaces.search(id, 'taxtotal', { matchCase: true }).hits.length, 0);
  });
});
