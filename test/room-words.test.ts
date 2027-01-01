// What the screens say about a model at work and about the room on the graphics card (src/ui/unload.js, src/ui/util.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { workOf } from '../src/ui/unload.js';
import { heldByOthers } from '../src/ui/util.js';

test('a model is at work while something runs on it or waits for it here', () => {
  const job = (id: string, state: string, brainId = 'a', more = {}) => ({ id, state, brainId, ...more });
  const st = { jobs: [job('1', 'running'), job('2', 'queued'), job('3', 'paused'), job('4', 'done'), job('5', 'running', 'b'), job('6', 'running', 'a', { ranOn: "Sam's PC" })] };
  assert.deepEqual(workOf(st, 'a').map((j: any) => j.id), ['1', '2', '3']); assert.deepEqual(workOf(null, 'a'), []);
});

test('the Dashboard and the Models screen agree on when other programs hold much of the card', () => {
  assert.equal(heldByOthers(1500, 8000), false); assert.equal(heldByOthers(3000, 8000), true);
  assert.equal(heldByOthers(900, 2000), false, 'what a desktop takes on any day'); assert.equal(heldByOthers(0, 0), false);
});
