import assert from 'node:assert/strict';
import { test } from 'node:test';
import { correction, familyFor } from '../src/core/academy/corrections.ts';
import { diagnosticCases } from '../src/core/academy/diagnostic.ts';

test('selection rotates within a subject in proportion to missed answers', () => {
  const misses = Array<number>(32).fill(0);
  misses[0] = 4;
  misses[8] = 1;
  misses[12] = 3;
  misses[15] = 2;
  misses[31] = 1;
  const before = [...misses];
  assert.equal(familyFor(misses, 0, 17), 0);
  assert.equal(familyFor(misses, 2, 0), undefined);
  assert.equal(familyFor(misses, 3, 2), 31);
  assert.deepEqual(Array.from({ length: 7 }, (_, round) => familyFor(misses, 1, round)),
    [12, 15, 8, 12, 15, 12, 12]);
  assert.deepEqual(misses, before);
});

test('all families keep probe wording and put only fresh inputs in the prompt', () => {
  const seed = 42;
  const original = diagnosticCases(seed);
  const heldOut = new Set(original.flatMap(task => task.inputs.map(String)));
  const prompts = new Set<string>();
  for (const index of [0, 1, 32000]) {
    const reference = diagnosticCases((seed + Math.imul(index + 1, 0x9e3779b9)) >>> 0);
    for (const [family, task] of reference.entries()) {
      const { prompt, answer } = correction(seed, index, family);
      assert.ok(!prompts.has(prompt));
      prompts.add(prompt);
      const prefix = original[family].instruction +
        '\nSolve separately for each xs. Return only a JSON object with key "answers" containing four integers in input order.\n';
      assert.ok(prompt.startsWith(prefix));
      const lines = prompt.slice(prefix.length).split('\n');
      assert.equal(lines.length, 4);
      assert.equal(new Set(lines).size, 4);
      const answers = lines.map(line => {
        const i = task.inputs.findIndex(xs => JSON.stringify(xs) === line);
        assert.ok(i >= 0);
        assert.ok(!heldOut.has(String(task.inputs[i])));
        return task.expected[i];
      });
      assert.deepEqual(JSON.parse(answer), { answers });
    }
  }
  assert.deepEqual(correction(seed, 1, 31), correction(seed, 1, 31));
});

test('a collision with a check row is replaced without shifting the answer key', () => {
  const seed = 216;
  const heldOut = new Set(diagnosticCases(seed).flatMap(task => task.inputs.slice(0, 4).map(String)));
  const firstMinimum = diagnosticCases(seed + 0x9e3779b9)[3];
  assert.ok(firstMinimum.inputs.slice(0, 4).some(xs => heldOut.has(String(xs))));
  const { prompt, answer } = correction(seed, 0, 3);
  const inputs: number[][] = prompt.split('\n').slice(-4).map(line => JSON.parse(line));
  assert.ok(inputs.every(xs => !heldOut.has(String(xs))));
  assert.deepEqual(JSON.parse(answer), { answers: inputs.map(xs => xs.indexOf(Math.min(...xs))) });
});

test('invalid family and wrapping seed offsets cannot produce training rows', () => {
  assert.throws(() => correction(0, 0, 32), RangeError);
  assert.throws(() => correction(0, -1, 0), RangeError);
  assert.throws(() => correction(0, 0xffffffff, 0), RangeError);
});
