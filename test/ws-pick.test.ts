// Choosing several files in the Workspace with Shift and Ctrl, and what is then deleted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rowsInSight, pick, outermost, goneWith, asksDelete } from '../src/ui/ws-pick.js';

const f = (path: string, dir = false) => ({ path, dir });
const tree = new Map([
  ['', { entries: [f('docs', true), f('src', true), f('a.txt'), f('b.txt'), f('c.txt')] }],
  ['docs', { entries: [f('docs/one.md'), f('docs/two.md')] }],
  ['src', { entries: [f('src/app.js')] }],
]);
const rows = rowsInSight(tree, new Set(['', 'docs']));
const names = (c: { items: { path: string }[] }) => c.items.map(i => i.path);

test('Shift goes along the rows that are in sight, and a closed folder hides what is in it', () => {
  assert.deepEqual(rows.map(r => r.path), ['docs', 'docs/one.md', 'docs/two.md', 'src', 'a.txt', 'b.txt', 'c.txt']);
});

test('Ctrl adds and takes away one at a time, Shift takes all between, both together add a row of them', () => {
  const one = { items: [f('a.txt')], from: 'a.txt' };
  const two = pick(rows, one, 'c.txt', { add: true });
  assert.deepEqual(names(two), ['a.txt', 'c.txt']);
  assert.deepEqual(names(pick(rows, two, 'a.txt', { add: true })), ['c.txt']);
  const down = pick(rows, one, 'c.txt', { range: true });
  assert.deepEqual(names(down), ['a.txt', 'b.txt', 'c.txt']);
  assert.deepEqual(names(pick(rows, down, 'docs/two.md', { range: true })), ['docs/two.md', 'src', 'a.txt'], 'the next Shift starts at the same row, upwards too');
  const more = pick(rows, pick(rows, one, 'docs', { add: true }), 'docs/two.md', { add: true, range: true });
  assert.deepEqual(names(more), ['docs', 'docs/one.md', 'docs/two.md', 'a.txt']);
  assert.deepEqual(names(pick(rows, { items: [], from: undefined as any }, 'b.txt', { range: true })), ['b.txt'], 'with nothing chosen yet, Shift chooses the one');
  assert.equal(pick(rows, one, 'gone.txt', { add: true }), one);
});

test('what lies in a chosen folder goes with that folder, and a name that only begins the same does not', () => {
  assert.deepEqual(outermost([f('docs', true), f('docs/one.md'), f('docs-old.txt'), f('a.txt')]).map(i => i.path), ['docs', 'docs-old.txt', 'a.txt']);
  assert.ok(goneWith([f('docs', true)], 'docs/one.md') && goneWith([f('docs', true)], 'docs'));
  assert.ok(!goneWith([f('docs', true)], 'docs-old.txt'));
});

test('Delete asks to delete, on a Mac also Cmd with Backspace, and a key that is held down asks only once', () => {
  assert.ok(asksDelete({ key: 'Delete' }) && asksDelete({ key: 'Backspace', metaKey: true }));
  assert.deepEqual([{ key: 'Backspace' }, { key: 'Delete', repeat: true }, { key: 'Delete', shiftKey: true }, { key: 'Delete', ctrlKey: true }, { key: 'd' }].map(asksDelete), [false, false, false, false, false]);
});
