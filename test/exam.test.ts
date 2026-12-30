import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freshCount, freshExam, freshGrammar } from '../src/core/academy/exam.ts';
import { runPairs, pairedDecision, taskCount } from '../src/core/parts/benchmarks.ts';

test('seeded exam has independent programming exercises with data-only grading', () => {
  const tasks = freshExam('example');
  assert.equal(freshCount, 16);
  assert.equal(taskCount, 60);
  assert.equal(new Set(tasks.map(t => t.id)).size, 16);
  const prompts = (seed: string) => freshExam(seed).map(t => t.prompt);
  assert.deepEqual(prompts('example'), tasks.map(t => t.prompt));
  const other = prompts('another');
  const answers = [9, 3, 7, 244, -4, 6, -20, -6, 0, 39, 20, 16, 15, 16, 1, 39];
  tasks.forEach((task, i) => {
    assert.equal(task.category, ['Fresh JavaScript','Fresh Python','Fresh SQL','Fresh Algorithms'][Math.floor(i/4)]);
    assert.equal(task.grammar, freshGrammar);
    assert.notEqual(task.prompt, other[i]);
    assert.ok(task.formatted(answers[i]));
    assert.ok(task.grade(String(answers[i])), task.id);
    assert.ok(!task.grade(String(answers[i]+1)));
    for (const invalid of ['null','[]','1.2','process.exit()',answers[i] + '; throw Error()']) {
      assert.ok(!task.grade(invalid));
    }
  });
});

test('each comparison gets a new draw, paired within the run and private in results', async () => {
  const run = () => runPairs(async () => ({text:'private reply',tokens:1}), () => {}, new AbortController().signal);
  const a = await run(), b = await run();
  assert.notEqual(a.examSeed, b.examSeed);
  assert.deepEqual(a.checks.slice(0,44), b.checks.slice(0,44));
  assert.deepEqual(a.checks.slice(44).map(c => c.id), freshExam(a.examSeed).map(t => t.id));
  assert.notDeepEqual(a.checks.slice(44), b.checks.slice(44));
  assert.doesNotMatch(JSON.stringify(a), /private reply|prompt|grammar/);
  const rows = a.checks;
  for (const row of rows.slice(0,44)) row.adapter = true;
  assert.equal(pairedDecision(rows).verdict, 'unclear');
  rows[44].adapter = true;
  assert.equal(pairedDecision(rows).verdict, 'better');
  rows[44].stock = true;
  assert.equal(pairedDecision(rows).verdict, 'unclear', 'a tie on fresh tasks cannot establish transfer');
  rows[44].stock = false;
  rows[45].adapter = true;
  rows[48].stock = true;
  assert.equal(pairedDecision(rows).verdict, 'unclear');
});
