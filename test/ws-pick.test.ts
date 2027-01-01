// Choosing several files in the Workspace with Shift and Ctrl, and what is then deleted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rowsInSight, pick, outermost, goneWith, asksDelete, meantBy, shownOf, startPage, movedPath, mayGoInto, reorder } from '../src/ui/ws-pick.js';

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

test('the file that Ctrl took out of the choice is never the one that the Delete key deletes', () => {
  const list = ['five', 'four', 'one', 'three', 'two'].map(n => f(n + '.txt')), names = (c: any) => c.map((i: any) => i.path);
  const five = pick(list, { items: [list[0]], from: 'five.txt' }, 'two.txt', { range: true }); assert.equal(five.items.length, 5);
  const four = pick(list, five, 'four.txt', { add: true });
  assert.deepEqual(names(meantBy(four.items, list[1], 'four.txt')), ['five.txt', 'one.txt', 'three.txt', 'two.txt']);
  assert.equal(meantBy(four.items, list[0], 'four.txt'), four.items);
  assert.deepEqual(names(meantBy([list[0]], list[1], 'four.txt')), ['five.txt'], 'also when one is left');
  assert.deepEqual(meantBy([], list[1], 'four.txt'), [], 'and when nothing is left');
  // Gone to with Tab, or nothing chosen: the row with the keyboard.
  assert.deepEqual(names(meantBy([list[0]], list[1], null)), ['four.txt']); assert.deepEqual(names(meantBy([], list[1], undefined)), ['four.txt']);
});

test('git\'s own folder is not in the list, and of several new pages the start page is shown', () => {
  assert.deepEqual(shownOf([{ name: '.git' }, { name: '.GIT' }, { name: '.github' }, { name: '.gitignore' }, { name: 'a.git' }]).map((e: { name: string }) => e.name), ['.github', '.gitignore', 'a.git']);
  assert.equal(startPage(['about.html', 'old/index.html', 'index.html']), 'index.html');
  assert.equal(startPage(['about.html', 'news.html']), 'about.html'); assert.equal(startPage([]), '');
});

test('moving: the new path of what lies in a folder, where things may go, and tabs in another order', () => {
  assert.deepEqual(['a/b.txt', 'a', 'ab/c', 'x'].map(p => movedPath(p, 'a', 'z/a')), ['z/a/b.txt', 'z/a', 'ab/c', 'x']);
  const folder = { path: 'a', dir: true }, file = { path: 'a/b.txt', dir: false };
  assert.deepEqual([mayGoInto([folder], 'a', false), mayGoInto([folder], 'a/c', true), mayGoInto([folder], '', false), mayGoInto([folder], '', true), mayGoInto([folder], 'ab', false)], [false, false, false, true, true]);
  assert.deepEqual([mayGoInto([file], 'a', false), mayGoInto([file], '', false), mayGoInto([], '', false)], [false, true, false]);
  const tabs = ['1', '2', '3'].map(key => ({ key })), keys = (l: { key: string }[]) => l.map(t => t.key).join('');
  assert.deepEqual([reorder(tabs, '1', '3', true), reorder(tabs, '3', '1', false), reorder(tabs, '1', '2', false), reorder(tabs, '1', '1', true), reorder(tabs, 'x', '1', true)].map(keys), ['231', '312', '123', '123', '123']);
});
