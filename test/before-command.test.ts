// What a command changed is known afterwards and can be undone: files made, changed and deleted, also when it was cut off.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Answers } from '../src/core/answers.ts';
import { BeforeCommand, type Limits } from '../src/core/before-command.ts';
import { makeRig, finished, textCfg, tmpDir } from './helpers.ts';

const LINKS = process.platform !== 'win32';

async function bench(limits: Partial<Limits> = {}) {
  const rig = await makeRig(), dir = tmpDir('before'), core = rig.core, ws = core.workspaces.add(dir, true, 'shop').id;
  const file = (p: string) => path.join(dir, p), read = (p: string) => fs.readFileSync(file(p), 'utf8');
  const put = (p: string, t: string) => { fs.mkdirSync(path.dirname(file(p)), { recursive: true }); fs.writeFileSync(file(p), t); };
  const all = () => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath, e.name)).replace(/\\/g, '/')).sort().map(p => [p, read(p)]);
  const make = () => new BeforeCommand({ root: core.paths.root, workspaces: core.workspaces, answers: () => core.answers, limits }), bc = make();
  const says = (a: string) => core.answers.review(a, ws).map(f => [f.path, f.change, f.by, ...(f.lost ? [f.lost] : [])]);
  return { rig, core, dir, ws, file, read, put, all, bc, make, says, store: path.join(core.paths.root, 'before-command'),
    /** A command of answer a that does fn. */
    run: async (a: string, fn: () => void) => { const s = await bc.before({ jobId: a }, ws); fn(); await bc.after(s); } };
}

test('files a command made, changed and deleted are in the ledger, and undo brings back what was there, unsaved work included', async () => {
  const b = await bench();
  try {
    b.put('a.txt', 'my own unsaved work'); b.put('same.txt', 'same'); b.put('sub/gone.txt', 'gone'); b.put('raw.bin', '\0\u0001binary'); b.put('node_modules/x/i.js', '1');
    const was = b.all();
    await b.run('j1', () => { b.put('a.txt', 'command'); b.put('same.txt', 'same'); fs.rmSync(b.file('sub'), { recursive: true }); b.put('raw.bin', 'x'); b.put('out/deep/new.txt', 'new'); });
    assert.deepEqual(b.says('j1'), [['a.txt', 'changed', 'command'], ['out/deep/new.txt', 'made', 'command'], ['raw.bin', 'changed', 'command'], ['sub/gone.txt', 'deleted', 'command']]);
    // The same answer goes on: another command, and a file tool in between.
    const r = b.core.workspaces.write(b.ws, 'a.txt', 'tool'); b.core.answers.wrote('j1', b.ws, r);
    await b.run('j1', () => { b.put('a.txt', 'command again'); });
    assert.equal(b.says('j1').length, 4); assert.ok(b.core.answers.preview('j1', b.ws).every(f => f.state === 'ready'));
    const u = b.core.answers.undo('j1', b.ws);
    assert.deepEqual([u.left, u.again], [[], false]); assert.deepEqual(b.all(), was); assert.ok(!fs.existsSync(b.file('out')), 'the folders it had made go too');
    assert.ok(fs.existsSync(path.join(b.store, 'j1'))); await b.bc.ended('j1'); assert.ok(!fs.existsSync(path.join(b.store, 'j1')), 'its copies go when the answer ends');
    await b.run('j2', () => {}); assert.deepEqual(b.says('j2'), []);
  } finally { await b.rig.close(); }
});

test('what cannot be restored is named, private files are never copied, and links are not followed', async () => {
  const b = await bench({ one: 50 });
  try {
    const out = tmpDir('outside'); fs.writeFileSync(path.join(out, 'theirs.txt'), 'outside-words');
    b.put('.env', 'KEY=very-secret'); b.put('big.txt', 'b'.repeat(80)); b.put('.git/HEAD', 'ref: refs/heads/main'); b.put('node_modules/x.js', '1'); if (LINKS) fs.symlinkSync(out, b.file('link'));
    const s = await b.bc.before({ jobId: 'j1' }, b.ws), kept = fs.readFileSync(path.join(b.store, 'j1', b.ws, 'pack'), 'utf8');
    assert.doesNotMatch(kept, /very-secret|outside-words/);
    b.put('.env', 'KEY=other'); b.put('big.txt', 'x'); fs.writeFileSync(path.join(out, 'theirs.txt'), 'changed'); b.put('.git/HEAD', 'ref: refs/heads/other'); fs.rmSync(b.file('node_modules'), { recursive: true });
    await b.bc.after(s);
    const lost = b.core.answers.preview('j1', b.ws);
    assert.deepEqual(lost.map(f => [f.path, f.state]), [['.env', 'lost'], ['.git', 'lost'], ['big.txt', 'lost'], ['node_modules', 'lost']].sort((x, y) => x[0].localeCompare(y[0])));
    assert.match(lost.find(f => f.path === '.env')!.why!, /passwords/); assert.match(lost.find(f => f.path === 'big.txt')!.why!, /too large/);
  } finally { await b.rig.close(); }
});

test('with more files than Atlas can look through, that is said, and a file it had not seen is never taken for a new one', async () => {
  const b = await bench({ files: 3 });
  try {
    for (const n of 'abcdef') b.put(`${n}.txt`, n);
    await b.run('j1', () => { for (const n of 'abcdef') if (n !== 'b') fs.rmSync(b.file(`${n}.txt`)); });
    const l = b.says('j1'); assert.match(String(l.find(f => f[0] === '.')?.[3]), /more files than Atlas/); assert.ok(!l.some(f => f[1] === 'made'));
  } finally { await b.rig.close(); }
});

test('a look that fails does not stop the command, and is said', async () => {
  const b = await bench();
  try {
    b.put('a.txt', 'a'); fs.writeFileSync(b.store, 'in the way');
    await b.run('j1', () => { b.put('a.txt', 'b'); });
    assert.match(String(b.says('j1').find(f => f[0] === '.')?.[3]), /could not look at the project/);
  } finally { await b.rig.close(); }
});

test('two commands and a file tool at the same time: nothing is entered twice, and all of it can be undone', async () => {
  const b = await bench();
  try {
    for (const n of ['a', 'b', 'c']) b.put(`${n}.txt`, n);
    const was = b.all(), one = await b.bc.before({ jobId: 'h1', root: 'j1' }, b.ws); b.put('a.txt', 'one');
    const two = await b.bc.before({ jobId: 'h2', root: 'j1' }, b.ws); b.put('b.txt', 'two'); b.put('new.txt', 'n');
    b.core.answers.wrote('j1', b.ws, b.core.workspaces.write(b.ws, 'c.txt', 'tool')); b.bc.used('j1');
    await b.bc.after(one); b.put('new.txt', 'n2'); b.put('c.txt', 'two on top'); await b.bc.after(two);
    assert.deepEqual(b.says('j1').map(f => f[0]), ['a.txt', 'b.txt', 'c.txt', 'new.txt']);
    assert.equal(fs.readdirSync(path.join(b.core.paths.root, 'workspace-kept', b.ws)).length, 5, 'a, b, c twice, and new.txt once');
    assert.deepEqual(b.core.answers.undo('j1', b.ws).left, []); assert.deepEqual(b.all(), was);
  } finally { await b.rig.close(); }
});

test('Atlas ended suddenly during a command: at the next start what differs is unsure, is entered once, and is only restored when chosen', async () => {
  const b = await bench();
  try {
    b.put('a.txt', 'before'); await b.bc.before({ jobId: 'j1' }, b.ws); b.put('a.txt', 'after'); b.put('new.txt', 'n');
    const copy = path.join(b.store, 'j1'), again = tmpDir('again'); fs.cpSync(copy, again, { recursive: true });
    const next = b.make(); await next.recover(['j1']);
    assert.deepEqual(b.says('j1'), [['a.txt', 'changed', 'unsure'], ['new.txt', 'made', 'unsure']]); assert.ok(!fs.existsSync(copy));
    // It ended suddenly once more, before the copies were gone.
    fs.cpSync(again, copy, { recursive: true }); await next.recover(['j1']); assert.equal(b.says('j1').length, 2);
    assert.ok(b.core.answers.preview('j1', b.ws).every(f => f.state === 'edited'));
    b.core.answers.undo('j1', b.ws); assert.equal(b.read('a.txt'), 'after');
    b.core.answers.undo('j1', b.ws, undefined, new Set(['a.txt'])); assert.equal(b.read('a.txt'), 'before'); assert.equal(b.read('new.txt'), 'n');
  } finally { await b.rig.close(); }
});

test('only the capitals of a name changed: that is a move, and nothing is deleted when it is undone', async () => {
  const b = await bench(), was = { platform: Object.getOwnPropertyDescriptor(process, 'platform')!, fs: { ...fs } };
  try {
    b.put('Readme.md', 'my own words'); b.put('Docs/Sub/a.md', 'A'); b.put('Notes.txt', 'n1');
    const { readdirSync, renameSync } = was.fs;
    // A disk that ignores capitals, where this one does not.
    if (process.platform === 'linux') {
      const fix = (p: any) => {
        if (typeof p !== 'string' || !p.startsWith(b.dir + '/')) return p;
        return p.slice(b.dir.length + 1).split('/').reduce((at, n) => { let l: string[] = []; try { l = readdirSync(at); } catch { /* not there */ } return `${at}/${l.includes(n) ? n : l.find(x => x.toLowerCase() === n.toLowerCase()) ?? n}`; }, b.dir);
      };
      for (const k of ['lstatSync', 'statSync', 'existsSync', 'openSync', 'readFileSync', 'rmSync', 'readdirSync', 'rmdirSync', 'mkdirSync'] as const) { const o = was.fs[k] as any; (fs as any)[k] = (p: any, ...r: any[]) => o(fix(p), ...r); }
      fs.copyFileSync = (x, y, m) => was.fs.copyFileSync(fix(x), fix(y), m);
      fs.renameSync = (x, y) => { const to = fix(y), from = fix(x); if (to !== String(y) && to !== from) was.fs.rmSync(to, { force: true }); renameSync(fix(x), path.join(path.dirname(String(y)) === b.dir ? b.dir : fix(path.dirname(String(y))), path.basename(String(y)))); };
      fs.realpathSync = Object.assign((p: any) => was.fs.realpathSync(fix(p)), { native: (p: any) => was.fs.realpathSync.native(fix(p)) }) as any;
      Object.defineProperty(process, 'platform', { value: 'win32' });
    }
    // This part takes hold of the disk when it is loaded, so it is loaded once more.
    const again = '../src/core/workspace.ts?capitals', { Workspaces } = await import(again), workspaces = new Workspaces({ store: b.core.store, paths: b.core.paths, allowRemote: () => false });
    const answers = new Answers(workspaces), bc = new BeforeCommand({ root: b.core.paths.root, workspaces, answers: () => answers });
    const names = () => (readdirSync(b.dir, { recursive: true }) as string[]).map(n => n.replace(/\\/g, '/')).sort(), before = names();
    const move = (x: string, y: string) => { renameSync(b.file(x), b.file(y)); };
    const s = await bc.before({ jobId: 'j1' }, b.ws); move('Readme.md', 'README.md'); move('Docs', 'docs'); move('docs/Sub', 'docs/sub'); move('Notes.txt', 'NOTES.txt'); fs.writeFileSync(b.file('NOTES.txt'), 'n2'); await bc.after(s);
    assert.ok(!answers.review('j1', b.ws).some(f => f.change === 'made' || f.change === 'deleted'));
    assert.deepEqual(answers.undo('j1', b.ws).left, []); assert.deepEqual(names().map(n => n.replace('NOTES', 'Notes')), before, 'one that was written as well may keep its new capitals'); assert.equal(b.read('Readme.md'), 'my own words'); assert.equal(b.read('Notes.txt'), 'n1');
  } finally { for (const k of ['lstatSync', 'statSync', 'existsSync', 'openSync', 'readFileSync', 'rmSync', 'readdirSync', 'rmdirSync', 'mkdirSync', 'copyFileSync', 'renameSync', 'realpathSync'] as const) (fs as any)[k] = was.fs[k];
    Object.defineProperty(process, 'platform', was.platform); await b.rig.close(); }
});

test('a folder that cannot be reached at the start keeps its copies, and they are used as soon as it is back', async () => {
  for (const how of ['asked', 'a new command', 'ended'] as const) {
    const b = await bench();
    try {
      b.put('a.txt', 'precious'); await b.bc.before({ jobId: 'j1' }, b.ws); b.put('a.txt', 'cut off');
      const next = b.make(), copies = path.join(b.store, 'j1', b.ws, 'pack'); fs.renameSync(b.dir, b.dir + '-off');
      await next.recover([]); assert.equal(await next.recoverOne('j1'), false); await next.ended('j1'); assert.ok(fs.existsSync(copies), 'also of an answer that is over');
      fs.renameSync(b.dir + '-off', b.dir);
      if (how === 'asked') assert.deepEqual(await Promise.all([next.recoverOne('j1'), next.recoverOne('j1')]), [true, true]);
      else if (how === 'ended') await next.ended('j1');
      else await next.after(await next.before({ jobId: 'j1' }, b.ws));
      assert.deepEqual(b.says('j1'), [['a.txt', 'changed', 'unsure']], how); if (how !== 'a new command') assert.ok(!fs.existsSync(path.join(b.store, 'j1')));
      b.core.answers.undo('j1', b.ws, undefined, new Set(['a.txt'])); assert.equal(b.read('a.txt'), 'precious');
    } finally { await b.rig.close(); }
  }
});

test('looking for what was cut off leaves an answer alone whose command runs right now', async () => {
  const b = await bench();
  try {
    b.put('a.txt', 'one'); const s = await b.bc.before({ jobId: 'j1' }, b.ws); await b.bc.recover([]);
    b.put('a.txt', 'two'); await b.bc.after(s);
    assert.deepEqual(b.says('j1'), [['a.txt', 'changed', 'command']]); b.core.answers.undo('j1', b.ws); assert.equal(b.read('a.txt'), 'one');
  } finally { await b.rig.close(); }
});

test('what another answer wrote while the command ran is not taken for the work of the command', async () => {
  const b = await bench();
  try {
    b.put('b.txt', 'v0');
    await b.run('j1', () => { b.put('mine.txt', 'm'); b.core.answers.wrote('j2', b.ws, b.core.workspaces.write(b.ws, 'b.txt', 'task two')); b.core.answers.wrote('j2', b.ws, b.core.workspaces.write(b.ws, 'their/new.txt', 'task two')); });
    assert.deepEqual(b.says('j1').map(f => f[0]), ['mine.txt']); b.core.answers.undo('j1', b.ws); assert.equal(b.read('b.txt'), 'task two'); assert.equal(b.read('their/new.txt'), 'task two');
  } finally { await b.rig.close(); }
});

test('changes deep inside folders that builds fill are named, and installed parts by what says what is in them', async () => {
  const b = await bench({ inside: 20 });
  try {
    b.put('build/scripts/x.js', 'mine'); b.put('dist/css/i.css', 'mine'); b.put('node_modules/.package-lock.json', '{}'); b.put('node_modules/p/i.js', '1'); b.put('.cache/n.txt', 'n');
    await b.run('j1', () => { b.put('a.txt', 'a'); }); assert.deepEqual(b.says('j1').map(f => f[0]), ['a.txt']);
    await b.run('j2', () => { b.put('build/scripts/x.js', 'theirs'); fs.rmSync(b.file('dist/css/i.css')); b.put('node_modules/.package-lock.json', '{"a":1}'); fs.rmSync(b.file('.cache'), { recursive: true }); });
    assert.deepEqual(b.core.answers.preview('j2', b.ws).map(f => [f.path, f.state]).sort(), [['.cache', 'lost'], ['build', 'lost'], ['dist', 'lost'], ['node_modules', 'lost']]);
    for (let n = 0; n < 25; n++) b.put(`target/${n}`, 'x');
    await b.run('j3', () => {}); assert.ok(b.says('j3').some(f => f[0] === 'target'), 'more than is looked over');
  } finally { await b.rig.close(); }
});

test('the version history is read only from an ordinary file', { skip: !LINKS && 'needs links and pipes' }, async () => {
  const b = await bench();
  try {
    const out = tmpDir('history'); fs.writeFileSync(path.join(out, 'HEAD'), 'outside-words'); fs.mkdirSync(b.file('.git')); fs.symlinkSync(path.join(out, 'HEAD'), b.file('.git/HEAD'));
    let s = await b.bc.before({ jobId: 'j1' }, b.ws); assert.doesNotMatch(fs.readFileSync(path.join(b.store, 'j1', b.ws, 'index.json'), 'utf8'), /outside-words/); await b.bc.after(s);
    fs.rmSync(b.file('.git/HEAD')); execFileSync('mkfifo', [b.file('.git/HEAD')]);
    s = await b.bc.before({ jobId: 'j2' }, b.ws); await b.bc.after(s); assert.deepEqual(b.says('j2'), []);
  } finally { await b.rig.close(); }
});

test('empty folders a command made or took away are undone too', async () => {
  const b = await bench();
  try {
    fs.mkdirSync(b.file('old/inner'), { recursive: true }); b.put('has/a.txt', 'a'); fs.mkdirSync(b.file('has/none'));
    const dirs = () => (fs.readdirSync(b.dir, { recursive: true }) as string[]).map(n => n.replace(/\\/g, '/')).sort(), was = dirs();
    await b.run('j1', () => { fs.rmSync(b.file('old'), { recursive: true }); fs.rmSync(b.file('has'), { recursive: true }); fs.mkdirSync(b.file('new/deep'), { recursive: true }); });
    assert.deepEqual(b.says('j1').map(f => f.slice(0, 2)), [['has/a.txt', 'deleted'], ['has/none', 'deleted'], ['new', 'made'], ['new/deep', 'made'], ['old', 'deleted']]); assert.deepEqual(b.core.answers.undo('j1', b.ws).left, []); assert.deepEqual(dirs(), was);
  } finally { await b.rig.close(); }
});

test('the copies of old versions make room again in a long answer', async () => {
  const b = await bench({ all: 400 });
  try {
    b.put('db', '0'.repeat(90)); for (let n = 1; n < 12; n++) await b.run('j1', () => { b.put('db', String(n % 10).repeat(90)); });
    assert.deepEqual(b.says('j1'), [['db', 'changed', 'command']]); b.core.answers.undo('j1', b.ws); assert.equal(b.read('db'), '0'.repeat(90));
  } finally { await b.rig.close(); }
});

test('a change is seen and undone also when the disk gives it the same size and the same time as the version before', async () => {
  const b = await bench(), real = fs.lstatSync, moment = Date.now() + 1000;
  // A disk with a slow clock: all that happens in this test happens at one time.
  (fs as any).lstatSync = (...a: [any, any]) => { const st: any = real(...a); if (st && String(a[0]).startsWith(b.dir)) st.mtimeMs = st.ctimeMs = moment; return st; };
  try {
    b.put('a', 'one'); b.put('same', 'same'); await b.run('j1', () => { b.put('a', 'two'); });
    assert.deepEqual(b.says('j1'), [['a', 'changed', 'command']]); await b.run('j1', () => { b.put('a', 'six'); });
    // Changed by the person between two commands: the copy has to be of that.
    b.put('a', 'own'); await b.run('j2', () => { b.put('a', 'end'); });
    assert.deepEqual(b.says('j2'), [['a', 'changed', 'command']]); assert.deepEqual(b.core.answers.undo('j2', b.ws).left, []); assert.equal(b.read('a'), 'own');
    b.put('a', 'six'); assert.deepEqual(b.core.answers.undo('j1', b.ws).left, []); assert.equal(b.read('a'), 'one');
    await b.run('j3', () => { b.put('a', 'two'); }); b.put('a', 'own'); await b.run('j3', () => { b.put('a', 'end'); });
    b.core.answers.undo('j3', b.ws); assert.equal(b.read('a'), 'own');
  } finally { fs.lstatSync = real; await b.rig.close(); }
});

test('a model runs a command in an answer: what it changed is listed and undone, also when it was stopped halfway', async () => {
  const b = await bench();
  try {
    const { core } = b, brain = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2', '--words', '5']), ctx: 32_768 } }).row.id;
    core.parts.terminal.allow(b.ws); b.put('a.txt', 'mine'); b.put('go.mjs', "import fs from 'node:fs'; fs.writeFileSync('a.txt', 'command'); fs.writeFileSync('made.txt', 'x'); if (process.argv[2]) setTimeout(() => {}, 60_000);");
    const ask = setInterval(() => { for (const a of core.tools.approvals()) core.tools.answer(a.id, true); }, 20);
    try {
      const run = (more: string) => core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content: `use run_command ${JSON.stringify({ command: `node go.mjs${more}` })} then report` }], tools: true, workspaceId: b.ws, space: 'workspace' });
      for (const more of ['', ' wait']) {
        const j = run(more);
        if (more) { while (!fs.existsSync(b.file('made.txt'))) await new Promise(r => { setTimeout(r, 20); }); await core.jobs.stopJob(j.id); }
        await finished(core, j.id);
        assert.deepEqual(b.says(j.id), [['a.txt', 'changed', 'command'], ['made.txt', 'made', 'command']], more);
        assert.deepEqual(core.answers.undo(j.id, b.ws).left, []); assert.equal(b.read('a.txt'), 'mine'); assert.ok(!fs.existsSync(b.file('made.txt')));
        await core.parts.beforeCommand.ended(j.id); assert.ok(!fs.existsSync(path.join(b.store, j.id)));
      }
    } finally { clearInterval(ask); }
  } finally { await b.rig.close(); }
});
