import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { curriculum, diverse, repair } from '../src/core/academy/curriculum.ts';
import { interpreter } from '../src/core/academy/worker.ts';

// One complete cycle of compositions per subject, including held-out ones.
function* examples(subject: number) {
  for (const validation of [false, true]) {
    const count = validation ? 512 : 3584;
    for (let j = 0; j < count; j++) {
      const index = j * 4 + subject;
      const row = diverse(index, validation);
      const [, input, output] = /Example: (?:analyze\(|for x )(\[.*?\])(?:\) returns |, the single output column is )(.*?)\. Return/.exec(row.prompt)!;
      yield { ...row, index, validation, input, xs: JSON.parse(input) as number[], output };
    }
  }
}

test('diverse holds out complete compositions, even after erasing numbers', t => {
  for (const index of [-1, NaN, Infinity, 1.2, 64_000_000]) assert.throws(() => diverse(index, false), RangeError);
  const inputs = new Set<string>();
  for (const [s, subject] of ['Python', 'JavaScript', 'SQL', 'Algorithms'].entries()) {
    const shapes = new Set<string>();
    const legacy = new Set<string>();
    const normalize = (answer: string) => answer.replace(/\d+/g, '#').replace(/\s+/g, '');
    for (const { index, validation, input, answer, prompt, ...rest } of examples(s)) {
      assert.equal(rest.subject, subject);
      assert.ok(!inputs.has(input));
      inputs.add(input);
      assert.deepEqual(diverse(index, validation), { subject, prompt, answer });
      shapes.add(normalize(answer));
      legacy.add(normalize(curriculum(index, validation).answer));
      if (index < 256 && !validation) {
        const fixed = repair({ subject, prompt, answer }, index);
        if (fixed.answer === answer) continue;
        const { before, after } = JSON.parse(fixed.answer);
        assert.equal(fixed.prompt.split('for that literal.\n')[1].replace(new RegExp('\\b'+before+'\\b','g'), after), answer);
      }
    }
    assert.equal(shapes.size, 4096);
    t.diagnostic(subject + ' normalized solutions across both splits: ' + legacy.size + ' legacy, ' + shapes.size + ' diverse');
  }
});

// Only execute deterministic code emitted by the local generator. No model or fixture text.
test('JavaScript solutions reproduce every reference without mutating inputs', () => {
  for (const { answer, xs, output } of examples(1)) {
    const analyze = new Function(answer + '\nreturn analyze;')();
    assert.equal(JSON.stringify(analyze(Object.freeze(xs))), output, answer);
    assert.deepEqual(analyze([0]), []);
  }
});

test('SQLite solutions reproduce every reference with sparse reverse-inserted IDs', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE samples(id INTEGER PRIMARY KEY, x INTEGER NOT NULL)');
    const insert = db.prepare('INSERT INTO samples VALUES (?, ?)');
    for (const { answer, xs, output } of examples(2)) {
      db.exec('DELETE FROM samples');
      for (let i = xs.length - 1; i >= 0; i--) insert.run(3*i-17, xs[i]);
      assert.deepEqual(db.prepare(answer).all().map(row => Object.values(row)), JSON.parse(output).map((x: number) => [x]), answer);
    }
  } finally {
    db.close();
  }
});

test('Python solutions and linear algorithms agree with every numeric reference', t => {
  const python = interpreter('.data/academy') || (process.platform === 'win32' ? 'python' : 'python3');
  const check = spawnSync(python, ['-I', '-B', '-c', `
import json, sys
for code, xs, expected, empty in json.load(sys.stdin):
    scope = {}
    exec(code, scope)
    analyze = scope['analyze']
    original = xs.copy()
    actual = analyze(xs)
    assert actual == expected and xs == original, (code, xs, actual, expected)
    assert analyze([]) == analyze([0]) == empty, code
`], {
    input: JSON.stringify([0, 3].flatMap(s => Array.from(examples(s), row =>
      [row.answer, row.xs, JSON.parse(row.output), s ? 0 : []]))),
    encoding: 'utf8',
    windowsHide: true,
  });
  if (check.error && 'code' in check.error && check.error.code === 'ENOENT') return t.skip('Python unavailable');
  assert.ifError(check.error);
  assert.equal(check.status, 0, check.stderr);
});
