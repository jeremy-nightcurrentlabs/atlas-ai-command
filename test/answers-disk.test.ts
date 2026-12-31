// What an answer changed is still known after Atlas was closed: it can be undone, a later edit of the person stays, and no words are
// written down. A restart is a second Answers on the same folder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from './helpers.ts';
import { Answers } from '../src/core/answers.ts';
import { Store } from '../src/core/store.ts';
import { Workspaces } from '../src/core/workspace.ts';
import type { Paths } from '../src/core/paths.ts';
import type { Job } from '../src/core/jobs.ts';

function bench(files: Record<string, string> = {}) {
  const root = tmpDir('answers-data'), dir = tmpDir('answers-ws'), store = new Store(path.join(root, 'atlas.db'));
  const ws = new Workspaces({ store, paths: { root } as Paths, allowRemote: () => false }), kept = path.join(root, 'answers');
  const put = (f: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  for (const [f, text] of Object.entries(files)) put(f, text);
  const id = ws.add(dir, true, 'shop').id;
  const b = { answers: new Answers(ws, kept), ws, id, kept, dir, store, put, has: (f: string) => fs.existsSync(path.join(dir, f)), read: (f: string) => fs.readFileSync(path.join(dir, f), 'utf8'),
    restart() { b.answers = new Answers(ws, kept); },
    write(f: string, text: string, answer = 'a1') { b.answers.wrote(answer, id, ws.write(id, f, text)); },
    remove(f: string) { const isDir = fs.statSync(path.join(dir, f)).isDirectory(); b.answers.deleted('a1', id, f, ws.delete(id, f).kept, isDir); },
    move(from: string, to: string) { const isDir = fs.statSync(path.join(dir, from)).isDirectory(), r = ws.rename(id, from, to); b.answers.moved('a1', id, from, r.path, isDir, r.folders); },
    /** A command that ran: before is the copy made earlier. */
    command(f: string, text: string, by: 'command' | 'unsure' = 'command') {
      const from = path.join(root, 'copy'), there = b.has(f), was = there ? b.read(f) : null; if (was !== null) fs.writeFileSync(from, was);
      put(f, text); b.answers.wrote('a1', id, { path: f, created: !there, ...(there ? { kept: ws.keepCopy(id, f, from) } : {}), by });
    },
    states: () => Object.fromEntries(b.answers.preview('a1', id).map(f => [f.path, f.state])), texts: () => (ws.kept(id) as any[]).filter(k => !k.dir).map(k => ws.keptText(id, k.id)) };
  return b;
}
/** What preview says is what undo then does. */
function same(b: ReturnType<typeof bench>) {
  const said = b.answers.preview('a1', b.id), r = b.answers.undo('a1', b.id), left = r.left.map(l => l.path);
  for (const f of said) assert.equal(left.includes(f.path), f.state !== 'ready', `${f.path} was called ${f.state}, left: ${JSON.stringify(r.left)}`);
  return r;
}

test('after a restart everything an answer did is undone, what a command did included', () => {
  const b = bench({ 'a.js': 'my own unsaved work', 'gone.js': 'gone', 'm.js': 'm' });
  b.write('a.js', 'one'); b.restart(); b.write('a.js', 'two'); b.write('src/new.js', 'new'); b.remove('gone.js'); b.move('m.js', 'lib/m.js'); b.write('lib/m.js', 'm2');
  b.command('made.txt', 'by a command'); b.command('a.js', 'three'); b.command('a.js', 'four');
  b.restart();
  assert.deepEqual(b.answers.preview('a1', b.id).map(f => [f.path, f.change, f.state, f.by]), [['a.js', 'changed', 'ready', 'command'], ['gone.js', 'deleted', 'ready', undefined], ['lib/m.js', 'moved', 'ready', undefined], ['made.txt', 'made', 'ready', 'command'], ['src/new.js', 'made', 'ready', undefined]]);
  assert.deepEqual(b.answers.since('a1', b.id), []); assert.deepEqual(b.answers.list(b.id).map(l => [l.answer, l.files]), [['a1', 5]]);
  assert.deepEqual(same(b).left, []);
  assert.deepEqual([b.read('a.js'), b.read('gone.js'), b.read('m.js'), b.has('lib'), b.has('src'), b.has('made.txt')], ['my own unsaved work', 'gone', 'm', false, false, false]);
  b.restart(); assert.throws(() => b.answers.undo('a1', b.id), /nothing to undo/); assert.deepEqual(b.answers.list(b.id), []);
});

test('a later edit is named and left, and is restored only when it was chosen, with a copy of it kept', () => {
  const b = bench({ 'a.js': 'a', 'b.js': 'b', 'c.js': 'c', 'd.js': 'd' });
  b.write('a.js', 'a2'); b.write('b.js', 'b2'); b.write('new.js', 'n'); b.remove('c.js'); b.write('d.js', 'd2'); b.restart();
  b.put('a.js', 'my edit'); b.put('new.js', 'my new'); b.put('c.js', 'my c'); fs.rmSync(path.join(b.dir, 'd.js'));
  assert.deepEqual(b.states(), { 'a.js': 'edited', 'b.js': 'ready', 'c.js': 'edited', 'd.js': 'edited', 'new.js': 'edited' });
  assert.deepEqual(b.answers.since('a1', b.id), [{ path: 'a.js', now: 'changed' }, { path: 'new.js', now: 'changed' }, { path: 'c.js', now: 'new' }, { path: 'd.js', now: 'gone' }]);
  same(b); assert.deepEqual([b.read('a.js'), b.read('b.js'), b.read('c.js'), b.read('new.js'), b.has('d.js')], ['my edit', 'b', 'my c', 'my new', false]);
  b.restart();
  const r = b.answers.undo('a1', b.id, undefined, new Set(['a.js', 'c.js', 'd.js', 'new.js']));
  assert.deepEqual([r.left, r.again], [[], false]); assert.deepEqual([b.read('a.js'), b.read('c.js'), b.read('d.js'), b.has('new.js')], ['a', 'c', 'd', false]);
  for (const mine of ['my edit', 'my c', 'my new']) assert.ok(b.texts().includes(mine), mine);
});

test('an edit between two steps of the answer is seen, stays, and can be passed over', () => {
  const b = bench({ 'a.js': 'a' });
  b.write('a.js', 'a2'); b.put('a.js', 'mine in the middle'); b.write('a.js', 'a3'); b.restart();
  assert.deepEqual(b.states(), { 'a.js': 'edited' }); same(b); assert.equal(b.read('a.js'), 'mine in the middle');
  b.restart(); b.answers.undo('a1', b.id, undefined, new Set(['a.js'])); assert.equal(b.read('a.js'), 'a'); assert.ok(b.texts().includes('mine in the middle'));
  // Also when it was deleted after the edit, and when all of it is chosen at once.
  const c = bench({ 'a.js': 'a' }); c.write('a.js', 'a2'); c.put('a.js', 'mine'); c.remove('a.js'); c.restart();
  assert.deepEqual(c.states(), { 'a.js': 'edited' }); c.answers.undo('a1', c.id, undefined, new Set(['a.js'])); assert.equal(c.read('a.js'), 'a'); assert.ok(c.texts().includes('mine'));
});

test('a change nobody can be sure about is not taken for the answer\'s own', () => {
  const b = bench({ 'a.js': 'a' }); b.write('a.js', 'a2'); b.command('a.js', 'half done', 'unsure'); b.command('out.txt', 'o', 'unsure'); b.restart();
  const p = b.answers.preview('a1', b.id); assert.deepEqual(p.map(f => [f.path, f.state, f.by]), [['a.js', 'edited', 'unsure'], ['out.txt', 'edited', 'unsure']]);
  same(b); assert.deepEqual([b.read('a.js'), b.read('out.txt')], ['half done', 'o']);
  assert.deepEqual(b.answers.undo('a1', b.id, undefined, new Set(['a.js', 'out.txt'])).left, []); assert.deepEqual([b.read('a.js'), b.has('out.txt')], ['a', false]);
});

test('what cannot be restored is named with the reason, also after a restart', () => {
  const b = bench({ 'big.bin': 'big', 'a.js': 'a', '.env': 'KEY=1' });
  b.put('big.bin', 'other'); b.answers.lost('a1', b.id, 'big.bin', 'it is too large'); b.answers.lost('a1', b.id, 'big.bin', 'it is too large');
  fs.rmSync(path.join(b.dir, '.env')); b.answers.lost('a1', b.id, '.env', 'files like this are never copied', 'deleted');
  b.write('a.js', 'a2'); b.put('a.js', 'a3'); b.answers.lost('a1', b.id, 'a.js', 'it is too large'); b.restart();
  assert.deepEqual(b.answers.preview('a1', b.id).map(f => [f.path, f.change, f.state, f.why]), [['.env', 'deleted', 'lost', 'files like this are never copied'], ['a.js', 'changed', 'edited', 'it is too large'], ['big.bin', 'changed', 'lost', 'it is too large']]);
  assert.equal(b.answers.review('a1', b.id).find(f => f.path === 'big.bin')!.lost, 'it is too large');
  assert.match(b.answers.oneText('a1', b.id, 'big.bin').why!, /cannot be shown/);
  assert.equal(same(b).left.length, 3);
  // An older version from the same answer is there, so that one can be chosen. The others cannot.
  const r = b.answers.undo('a1', b.id, undefined, new Set(['a.js', 'big.bin', '.env'])); assert.deepEqual(r.left.map(l => l.path).sort(), ['.env', 'big.bin']); assert.equal(b.read('a.js'), 'a'); assert.ok(b.texts().includes('a3'));
  // A kept copy that was thrown away.
  const c = bench({ 'a.js': 'a' }); c.write('a.js', 'a2'); fs.rmSync(path.join(path.dirname(c.kept), 'workspace-kept'), { recursive: true }); c.restart(); assert.deepEqual(c.states(), { 'a.js': 'lost' }); same(c); assert.equal(c.read('a.js'), 'a2');
});

test('a folder goes back in one piece or not at all, and one with something else in it stays', () => {
  const b = bench({ 'd/x.js': 'x', 'd/y.js': 'y' }); b.write('d/x.js', 'x2'); b.move('d', 'e'); b.answers.madeFolder('a1', b.id, b.ws.makeFolder(b.id, 'm').path); b.restart();
  assert.deepEqual(b.states(), { e: 'ready', 'e/x.js': 'ready', m: 'ready' }); b.put('m/mine', 'x'); assert.equal(b.states().m, 'edited');
  same(b); assert.deepEqual([b.read('d/x.js'), b.read('d/y.js'), b.has('e'), b.has('m/mine')], ['x', 'y', false, true]);
});

test('a file put back alone can still be brought back after a restart', () => {
  const b = bench({ 'a.js': 'a', 'b.js': 'b' }); b.write('a.js', 'a2'); b.write('b.js', 'b2'); b.restart();
  assert.equal(b.answers.putBack('a1', b.id, 'a.js').done, true); b.restart(); assert.deepEqual(b.states(), { 'a.js': 'back', 'b.js': 'ready' });
  assert.equal(b.answers.bringBack('a1', b.id, 'a.js').done, true); assert.equal(b.read('a.js'), 'a2'); b.restart();
  assert.deepEqual(same(b).left, []); assert.deepEqual([b.read('a.js'), b.read('b.js')], ['a', 'b']);
});

test('no words are on disk, an unreadable record harms nothing, and only the newest stay', () => {
  const b = bench({ 'a.js': 'secret old' }); b.write('a.js', 'secret new');
  b.answers.ended({ id: 'a1', userId: 'owner', workspaceId: b.id, result: 'ok', plan: [{ what: 'secret wish', done: false }], messages: [{ role: 'user', content: 'secret request' }], partial: 'secret answer' } as unknown as Job);
  const all = () => fs.readdirSync(b.kept), text = fs.readFileSync(path.join(b.kept, all()[0]), 'utf8'); assert.match(text, /a\.js/); assert.doesNotMatch(text, /secret/);
  assert.match(b.answers.told(['a1'], 'owner', b.id, 2000), /secret wish/); b.restart();
  const told = b.answers.told(['a1'], 'owner', b.id, 2000); assert.match(told, /changed a\.js/); assert.doesNotMatch(told, /secret/);
  fs.writeFileSync(path.join(b.kept, `broken.${b.id}.json`), '{"steps":[{"do"'); fs.writeFileSync(path.join(b.kept, `odd.${b.id}.json`), '{"steps":7}'); fs.writeFileSync(path.join(b.kept, 'a9.0123456789ab.json'), '{"steps":[]}');
  b.restart(); assert.deepEqual(b.states(), { 'a.js': 'ready' }); assert.ok(!all().includes('a9.0123456789ab.json'), 'its workspace is gone');
  fs.rmSync(path.join(b.kept, `broken.${b.id}.json`)); fs.rmSync(path.join(b.kept, `odd.${b.id}.json`));
  // a1 has ended. One that has not, such as work that waits to be resumed, is kept longer than those that have.
  b.write('open.js', 'x', 'waits');
  for (let n = 0; n < 65; n++) { b.write(`f${n}.js`, 'x', `n${n}`); b.answers.ended({ id: `n${n}`, userId: 'owner', workspaceId: b.id, result: 'ok' } as Job); }
  assert.equal(all().length, 60); assert.ok(all().includes(`waits.${b.id}.json`) && all().includes(`n64.${b.id}.json`) && !all().includes(`a1.${b.id}.json`));
  b.restart(); assert.equal(b.answers.list(b.id).length, 60); assert.equal(b.answers.list(b.id)[0].answer, 'n64');
  // Many steps at once are written down once.
  const once = all().length; b.answers.together(() => { b.write('t1.js', 'x', 'many'); b.write('t2.js', 'x', 'many'); assert.equal(all().filter(f => f.startsWith('many')).length, 0); });
  assert.equal(all().length, once); b.restart(); assert.equal(b.answers.preview('many', b.id).length, 2);
});
