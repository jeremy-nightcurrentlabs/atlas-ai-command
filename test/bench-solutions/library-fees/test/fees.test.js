import test from 'node:test';
import assert from 'node:assert/strict';
import { feeFor } from '../src/fees.js';
import { settings } from '../src/settings.js';

test('days of grace', () => {
  assert.equal(feeFor({ title: 'Emma', kind: 'book', due: '2026-03-02', back: '2026-03-03' }, { name: 'Ann', born: '1990-05-01' }, settings), 0);
});
