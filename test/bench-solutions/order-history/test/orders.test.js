import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../src/orders.js';

test('orders', () => {
  assert.equal(build([{ id: 1, at: 1, type: 'placed', order: 'o1', items: { tea: 2 } }]).orders.o1.total, 900);
});
