// The keys of the screens (src/ui/shortcuts.js), and finding words on a screen (src/ui/find-bar.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';

const g = globalThis as any; g.window ??= { addEventListener() { /* no keys here */ } };
const { asksList, stepTo } = await import('../src/ui/shortcuts.js'), { places } = await import('../src/ui/find-bar.js');

test('F1 and a question mark ask for the list, but not one that is typed', () => {
  const box = { closest: () => ({}) }, button = { closest: () => null };
  assert.ok(asksList({ key: 'F1', target: box })); assert.ok(asksList({ key: '?', target: button }));
  assert.ok(!asksList({ key: '?', target: box })); assert.ok(!asksList({ key: '?', target: button, ctrlKey: true })); assert.ok(!asksList({ key: 'F1', target: button, defaultPrevented: true })); assert.ok(!asksList({ key: 'a', target: button }));
});

test('arrow keys go round, and turn with the direction of writing', () => {
  assert.deepEqual(['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End', 'Enter'].map(k => stepTo(k, 0, 3)), [1, 2, 1, 2, 0, 2, null]);
  assert.equal(stepTo('ArrowRight', 1, 3, { rtl: true }), 0); assert.equal(stepTo('ArrowRight', 1, 3, { upDown: true }), null);
});

test('words are found across bold letters, not across paragraphs', () => {
  const p = (text: string, block: number) => ({ text, block });
  assert.deepEqual(places([p('Get a ', 1), p('mo', 1), p('del now', 1), p('Model', 2)], 'model'), [[[1, 0], [2, 3]], [[3, 0], [3, 5]]]);
  assert.deepEqual(places([p('open', 1), p('door', 2)], 'opendoor'), []); assert.deepEqual(places([p('aaaa', 1)], 'aa').length, 2);
  assert.deepEqual(places([p('one\n  two', 1)], 'one   two').length, 0); assert.deepEqual(places([p('one\ntwo', 1)], ' ONE  two ').length, 1); assert.deepEqual(places([p('x', 1)], '  '), []);
});
