import test from 'node:test';
import assert from 'node:assert/strict';
import { functionalProblems } from '../src/core/academy/functional.ts';

const solutions: [string, string[], string[]][] = [
  ['odd-squares', ['odd', 'square'], ['positive', 'odd', 'square']],
  ['debt', ['negative', 'abs', 'sum'], ['abs', 'sum']],
  ['magnitudes', ['abs', 'unique'], ['unique', 'abs']],
  ['leaders', ['unique', 'ascending', 'reverse', 'first2'], ['ascending', 'reverse', 'first2']],
  ['rise-count', ['differences', 'positive', 'count'], ['positive', 'count']],
  ['travel', ['differences', 'abs', 'sum'], ['abs', 'differences', 'abs', 'sum']],
  ['balances', ['even', 'runningSum'], ['runningSum', 'even']],
  ['suffixes', ['reverse', 'runningSum', 'reverse'], ['reverse', 'runningSum']],
  ['gaps', ['ascending', 'unique', 'differences'], ['ascending', 'differences', 'unique']],
  ['latest', ['positive', 'reverse', 'first2', 'reverse'], ['positive', 'reverse', 'first2']],
  ['bonus', ['positive', 'first2', 'double', 'sum'], ['first2', 'positive', 'double', 'sum']],
  ['last-seen', ['reverse', 'unique', 'reverse'], ['unique']],
];

test('exactly twelve distinct tasks with trusted solutions', () => {
  assert.equal(new Set(functionalProblems.map(p => p.id)).size, 12);
  assert.deepEqual(functionalProblems.map(p => p.id), solutions.map(([id]) => id));
});

for (const [id, correct, wrong] of solutions) {
  test(id, () => {
    const { grade } = functionalProblems.find(p => p.id === id)!;
    assert.equal(grade(JSON.stringify(correct)), true);
    assert.equal(grade(JSON.stringify(wrong)), false);
    assert.equal(grade(JSON.stringify(['reverse', 'reverse', ...correct])), true);
  });

  test(id + ' rejects deleting any required step', () => {
    const { grade } = functionalProblems.find(p => p.id === id)!;
    for (let i = 0; i < correct.length; i++) {
      const mutant = JSON.stringify(correct.filter((_, j) => i !== j));
      assert.equal(grade(mutant), false, mutant);
    }
  });
}

// These valid pipelines matched every original example for their task.
const falsePasses: Record<string, string[]> = {
  debt: [
    'negative odd abs sum',
    'negative first2 abs sum',
    'runningSum negative abs runningSum sum',
  ],
  'odd-squares': ['odd square reverse', 'reverse odd square'],
  magnitudes: ['abs unique ascending reverse', 'abs reverse unique reverse'],
  leaders: ['runningSum differences unique first2'],
  'rise-count': [
    'unique differences positive count',
    'differences positive unique count',
    'reverse first2 positive ascending differences sum',
  ],
  travel: [
    'unique differences abs sum',
    'differences unique abs sum',
    'reverse differences unique abs sum',
  ],
  suffixes: [
    'unique reverse runningSum reverse',
    'reverse unique runningSum reverse',
    'reverse runningSum reverse unique',
  ],
  gaps: ['abs unique reverse differences runningSum abs'],
  latest: ['positive ascending reverse first2', 'ascending positive reverse first2'],
};

for (const [id, mutants] of Object.entries(falsePasses)) {
  test(id + ' rejects example-only solutions', () => {
    const { grade, formatted } = functionalProblems.find(p => p.id === id)!;
    for (const mutant of mutants) {
      const steps = mutant.split(' ');
      assert.equal(formatted(steps), true, mutant);
      assert.equal(grade(JSON.stringify(steps)), false, mutant);
    }
  });
}

test('reject malformed, unknown, excessive or unsafe pipelines', () => {
  const { grade } = functionalProblems[0];
  const valid = '["odd","square"]';
  assert.equal(grade(valid.padEnd(256)), true);
  for (const text of [
    '', 'null', '{}', '[]', '"odd"', valid + ' extra', '```json\n' + valid + '\n```',
    valid.padEnd(257), '["odd","square",]', '[["odd"],"square"]',
    '["odd","odd","odd","odd","odd","odd","square"]',
    '["odd","square","square","square","square","square"]',
    ...[null, 0, true, {}, '__proto__', 'constructor', 'toString', 'ODD', 'x => x', 'sum', 'count']
      .map(value => JSON.stringify([value, 'odd', 'square'])),
  ]) assert.equal(grade(text), false, text);
});
