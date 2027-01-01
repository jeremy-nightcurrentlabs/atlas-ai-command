// The menu of the right mouse button in the window of Atlas (src/desktop/edit-menu.cjs).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { linesFor } = createRequire(import.meta.url)('../src/desktop/edit-menu.cjs');
const ALL = { canCut: true, canCopy: true, canPaste: true, canSelectAll: true };

test('a right click offers what can be done at that place, and nothing where nothing can', () => {
  const did: string[] = [], page = Object.fromEntries(['cut', 'copy', 'paste', 'selectAll', 'replaceMisspelling', 'copyImageAt'].map(n => [n, (...a: unknown[]) => { did.push([n, ...a].join(' ')); }]));
  const at = (o: object) => linesFor({ x: 3, y: 4, editFlags: ALL, selectionText: '', linkURL: '', mediaType: 'none', ...o }, page, { say: (t: string) => `<${t}>`, copyText: (t: string) => did.push('text ' + t), own: 'http://127.0.0.1:47600/' });
  const names = (o: object) => at(o).map((l: any) => l.label ?? '-');

  const box = at({ isEditable: true, editFlags: { ...ALL, canCut: false, canCopy: false } });
  assert.deepEqual(box.map((l: any) => [l.label ?? '-', l.enabled]), [['<Cut>', false], ['<Copy>', false], ['<Paste>', true], ['-', undefined], ['<Select all>', true]]);
  for (const l of box) l.click?.(); assert.deepEqual(did.splice(0), ['cut', 'copy', 'paste', 'selectAll']);
  const word = at({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'R&D'] }); assert.deepEqual(word.slice(0, 3).map((l: any) => l.label ?? '-'), ['the', 'R&&D', '-']); word[1].click(); assert.deepEqual(did.splice(0), ['replaceMisspelling R&D']);

  assert.deepEqual(names({ selectionText: 'an answer' }), ['<Copy>']);
  assert.deepEqual(names({}), []); assert.deepEqual(names({ selectionText: ' \n' }), []);
  const link = at({ linkURL: 'https://example.com/a', selectionText: 'a' }); assert.deepEqual(link.map((l: any) => l.label ?? '-'), ['<Copy>', '-', '<Copy the link>']); link[2].click(); assert.deepEqual(did.splice(0), ['text https://example.com/a']);
  assert.deepEqual(names({ linkURL: 'http://127.0.0.1:47600/#/home' }), []); assert.deepEqual(names({ linkURL: 'javascript:void 0' }), []);
  const picture = at({ mediaType: 'image', hasImageContents: true }); picture[0].click(); assert.equal(picture[0].label, '<Copy the picture>'); assert.deepEqual(did, ['copyImageAt 3 4']);
});
