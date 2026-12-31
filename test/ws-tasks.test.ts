// The card for work that Atlas was closed in the middle of, and the window that restores: the words and choices that need no
// window, and the promises the screens make.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';
import { restoredWords, sorted, willWords } from '../src/ui/ws-tasks.js';
import { isEnded, isResting, stepNow } from '../src/ui/ws-flow.js';

const read = (f: string) => fs.readFileSync(path.join(ROOT, 'src', 'ui', f), 'utf8');

test('restoring says for each file what would happen to it', () => {
  assert.equal(willWords({ change: 'made' }), 'Is taken away');
  assert.equal(willWords({ change: 'deleted' }), 'Comes back');
  assert.equal(willWords({ change: 'moved', was: 'old.txt' }), 'Goes back to old.txt');
  assert.equal(willWords({ change: 'changed' }), 'Goes back to how it was');
});

test('files are sorted by what can happen to them, and one that is back already is not named', () => {
  const s = sorted([
    { path: 'a', state: 'ready' },
    { path: 'b', state: 'edited' },
    { path: 'c', state: 'lost' },
    { path: 'd', state: 'back' },
  ]);
  assert.deepEqual(
    [s.ready, s.edited, s.lost].map(l => l.map((f: { path: string }) => f.path)),
    [['a'], ['b'], ['c']],
  );
  assert.deepEqual(sorted(undefined), { ready: [], edited: [], lost: [] });
});

test('after a restore the person hears what was left, and how to finish a task that is still held', () => {
  assert.equal(restoredWords({ undone: ['a', 'b'], left: [] }, false), 'Restored: 2 files.');
  assert.match(restoredWords({ undone: [], left: [{ path: 'a', why: 'x' }] }, true), /^No file was changed\. Some files were left as they are\. .*"Leave it as it is"/);
  assert.doesNotMatch(restoredWords({ undone: ['a'], left: [{ path: 'b', why: 'x' }] }, false), /Leave it/);
});

test('held work in steps rests: nothing of it is followed as running, and it has not ended', () => {
  const flow = { state: 'held' };
  assert.equal(isResting(flow), true);
  assert.equal(isEnded(flow), false);
  assert.equal(isResting({ state: 'waiting' }), true);
  assert.equal(isResting({ state: 'running' }), false);
  assert.equal(isResting(undefined), false);
  assert.equal(stepNow({ state: 'held', steps: [{ id: 'build', state: 'held', jobId: 'b' }] }).jobId, '');
});

test('the screens hear of held tasks, and nothing of a task is written into the page as code', () => {
  const app = read('app.js');
  assert.match(app, /\btasks: \[\]/);
  assert.match(app, /for \(const ev of \[[^\]]*'tasks'/);
  assert.doesNotMatch(read('ws-tasks.js'), /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('no file that was changed later is ticked for the person, and the words say that a copy is kept', () => {
  const src = read('ws-tasks.js');
  assert.doesNotMatch(src, /checked: true/);
  assert.match(src, /A copy of how it is now is kept first/);
  assert.match(src, /Atlas does not repeat it by itself/);
});
