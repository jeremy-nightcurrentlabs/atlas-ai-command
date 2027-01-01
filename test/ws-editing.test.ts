// Undo in the Workspace editor, replacing words, and the small rules for files: names, order, links and kept copies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { differs, makeHistory, placesOf, replaceAt } from '../src/ui/ws-history.js';
import { linesOf } from '../src/ui/ws-editor.js';
import { linkedFile, newName, sorted } from '../src/ui/ws-pick.js';
import { byFile } from '../src/ui/ws-kept.js';
import { linesWords } from '../src/ui/ws-diff.js';
import { wordsOf } from '../src/ui/util.js';

/** A text with a cursor, which is written in as a person does. */
function writer(text = '') {
  const history = makeHistory();
  let at = text.length;
  const set = (next: string, to: number, kind: string) => { history.note(text, next, [at, at], [to, to], kind); text = next; at = to; };
  const go = (step: { text: string; chosen: number[] } | null) => { if (step) { ({ text } = step); at = step.chosen[0]; } return text; };
  return {
    type(words: string) { for (const c of words) set(text.slice(0, at) + c + text.slice(at), at + 1, 'type'); },
    back(n: number) { for (; n > 0; n--) set(text.slice(0, at - 1) + text.slice(at), at - 1, 'delete'); },
    put(next: string) { set(next, next.length, ''); },
    compose(words: string) { const from = text, start = at; for (let i = 1; i <= words.length; i++) set(from.slice(0, start) + words.slice(0, i) + from.slice(start), start + i, 'compose'); history.close(); },
    move(to: number) { at = to; },
    undo: () => go(history.undo(text)), redo: () => go(history.redo(text)), text: () => text,
  };
}

test('Ctrl+Z takes back a word at a time, and Ctrl+Y brings it back', () => {
  const w = writer('So: ');
  w.type('all good\nbye');
  assert.deepEqual([w.undo(), w.undo(), w.undo(), w.undo(), w.undo()], ['So: all good\n', 'So: all good', 'So: all ', 'So: ', 'So: ']);
  assert.deepEqual([w.redo(), w.redo(), w.redo(), w.redo(), w.redo()], ['So: all ', 'So: all good', 'So: all good\n', 'So: all good\nbye', 'So: all good\nbye']);
  w.undo(); w.type('x');
  assert.equal(w.redo(), 'So: all good\nx', 'after something new is typed there is nothing to bring back');
});

test('the same letters in a row, deleted letters, and typing in two places', () => {
  const w = writer('hello');
  w.move(2); w.type('lll'); assert.equal(w.text(), 'helllllo'); assert.equal(w.undo(), 'hello');
  w.move(5); w.back(5); assert.equal(w.text(), ''); assert.equal(w.undo(), 'hello');
  w.move(0); w.type('a'); w.move(6); w.type('b'); assert.equal(w.undo(), 'ahello'); assert.equal(w.undo(), 'hello');
});

test('a whole new text is one step and keeps what was typed before it; a word put together is one step', () => {
  const w = writer('one');
  w.type('!'); w.put('another text'); w.compose('にほん');
  assert.deepEqual([w.undo(), w.undo(), w.undo()], ['another text', 'one!', 'one']);
});

test('where two long texts differ', () => {
  const a = 'x'.repeat(10_000), b = `${'x'.repeat(5000)}yz${'x'.repeat(5000)}`;
  assert.deepEqual(differs(a, b), { at: 5000, out: '', put: 'yz' });
  assert.deepEqual(differs('aaa', 'aa', 1), { at: 1, out: 'a', put: '' });
  assert.deepEqual(differs('', 'b'), { at: 0, out: '', put: 'b' });
});

test('words are found whatever their capitals, and replaced in the right place also after a letter that grows when it is made small', () => {
  const text = 'İ Cat, cat and CAT';
  const at = placesOf(text, 'cat');
  assert.equal(replaceAt(text, at, 3, 'dog'), 'İ dog, dog and dog');
  assert.equal(replaceAt('aaa', placesOf('aaa', 'aa'), 2, 'aaaa'), 'aaaaa');
  assert.deepEqual(placesOf('abc', ''), []);
});

test('the coloured lines hold exactly the text, and only a changed line has another key', () => {
  const text = '/* a\n\n  b */ const x = "1";\nlet y;\n';
  const lines = linesOf(text, 'javascript');
  assert.equal(lines.map((l: any) => l.parts ? l.parts.map((p: string[]) => p[1]).join('') : l.line).join('\n'), text);
  const next = linesOf(text.replace('let y', 'let yy'), 'javascript');
  assert.deepEqual(next.map((l: any, i: number) => l.key === lines[i].key), [true, true, true, false, true]);
  assert.deepEqual(linesOf('', 'javascript').map((l: any) => l.key), ['']);
});

test('a new file gets .md only when no ending was typed', () => {
  assert.deepEqual(['data.json', 'notes', 'letter.txt', '.gitignore', 'Dockerfile', 'my list'].map(n => newName(n)), ['data.json', 'notes.md', 'letter.txt', '.gitignore', 'Dockerfile', 'my list.md']);
});

test('files by name, date and kind, with the folders on top', () => {
  const f = (name: string, changedAt: number, dir = false) => ({ name, changedAt, dir });
  const all = [f('b.txt', 3), f('z', 1, true), f('a10.md', 2), f('a2.md', 5), f('c', 9, true)];
  const names = (by: string) => sorted(all, by).map((e: any) => e.name);
  assert.deepEqual(names('name'), ['c', 'z', 'a2.md', 'a10.md', 'b.txt']);
  assert.deepEqual(names('date'), ['c', 'z', 'a2.md', 'b.txt', 'a10.md']);
  assert.deepEqual(names('kind'), ['c', 'z', 'a2.md', 'a10.md', 'b.txt']);
});

test('a link leads to a file in the workspace and never out of it', () => {
  const to = (href: string, dir = 'docs/more') => linkedFile(dir, href);
  assert.deepEqual([to('a.md'), to('../b%20c.md#part'), to('/top.md'), to('./x/./y.md?raw'), to('..\\d.md')], ['docs/more/a.md', 'docs/b c.md', 'top.md', 'docs/more/x/y.md', 'docs/d.md']);
  for (const out of ['../../../x', '/../x', '..%2F..%2F..%2Fx', 'javascript:alert(1)', 'file:///etc/passwd', '//host/x', 'C:\\x', '#part', '%', '']) assert.equal(to(out), null, out);
});

test('kept copies stand together by file, the newest first', () => {
  const k = (id: string, path: string) => ({ id, path });
  assert.deepEqual(byFile([k('3', 'b'), k('2', 'a'), k('1', 'b')]).map((f: any) => [f.path, f.copies.map((c: any) => c.id).join()]), [['b', '3,1'], ['a', '2']]);
});

test('a count of changed lines leaves out what did not happen', () => {
  assert.equal(linesWords({ gone: 0, added: 2 }), '2 lines added');
  assert.equal(linesWords({ gone: 1, added: 0 }), '1 line removed');
  assert.equal(linesWords({ gone: 1, added: 3 }), '1 line removed, 3 lines added');
  assert.equal(linesWords({ gone: 0, added: 0 }), 'Nothing is different');
});

test('how much a model remembers is said in words, not in tokens', () => {
  assert.equal(wordsOf(8192), 6000);
  assert.equal(wordsOf(500), 1000, 'never none');
});
