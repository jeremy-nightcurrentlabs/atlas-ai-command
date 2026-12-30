import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { adaptiveIndices, curriculum, repair } from '../src/core/academy/curriculum.ts';

test('one edit restores the trusted function or query across all four subjects', () => {
  const subjects = new Set<string>();
  for (let i=0; i<1024; i++) {
    const task = curriculum(i);
    const example = repair(task,i);
    if (example === task) continue;
    subjects.add(task.subject);
    const {before,after} = JSON.parse(example.answer);
    assert.notEqual(before,after);
    const code = example.prompt.split('for that literal.\n')[1];
    assert.equal(code.replace(new RegExp('\\b'+before+'\\b','g'),after),task.answer);
    assert.doesNotMatch(example.prompt,/Return only (SQL|code)\./);
  }
  assert.equal(subjects.size,4);
});

test('adaptive rounds cover every family and apportion extra practice by missed answers', () => {
  const seen = new Set<number>();
  const cases = [
    [[], [16, 16, 16, 16]],
    [[8, 4, 0, 4], [8, 16, 24, 16]],
    [[8, 8, 8, 7], [8, 8, 8, 40]],
    [[0, 8, 8, 8], [40, 8, 8, 8]],
    [[8, 8, 8, 8], [16, 16, 16, 16]],
  ];
  for (let round = 0; round < 50; round++) {
    const [scores, expected] = cases[round % cases.length];
    const batch = adaptiveIndices(round * 64, scores);
    assert.deepEqual(batch, adaptiveIndices(round * 64, scores));
    assert.equal(batch.length, 64);
    const counts = [0, 0, 0, 0];
    const families = Array.from({ length: 4 }, () => new Set<string>());
    for (const i of batch) {
      assert.ok(!seen.has(i));
      seen.add(i);
      counts[i % 4]++;
      families[i % 4].add(curriculum(i).answer.replace(/\d+/g, '#'));
    }
    assert.deepEqual(counts, expected);
    assert.deepEqual(families.map(s => s.size), [8, 8, 8, 8]);
  }
});

test('adaptive sampling rejects invalid scores and exhausted reservations', () => {
  for (const scores of [[0], [1, 2, 3, 4, 5], [-1, 0, 0, 0], [0, 9, 0, 0], [0, 0, 1.5, 0], [0, 0, 0, NaN]])
    assert.throws(() => adaptiveIndices(0, scores), RangeError);
  const end = 400_000 * 64;
  assert.equal(Math.max(...adaptiveIndices(end - 64, [8, 8, 8, 0])), 63_999_999);
  for (const cursor of [-1, 0.5, NaN, Infinity, end])
    assert.throws(() => adaptiveIndices(cursor, []), RangeError);
});

test('contiguous batches are balanced, reproducible and held out', () => {
  const prompts = new Set<string>();
  const training = new Set<string>();
  for (const validation of [false, true]) {
    const size = validation ? 32 : 64;
    for (const start of [0, size, 12345, 64000000 - size]) {
      const families = Array.from({ length: 4 }, () => new Set<string>());
      for (let i = start; i < start + size; i++) {
        const row = curriculum(i, validation);
        assert.deepEqual(row, curriculum(i, validation));
        assert.equal(row.subject, ['Python', 'JavaScript', 'SQL', 'Algorithms'][i % 4]);
        assert.ok(!prompts.has(row.prompt));
        prompts.add(row.prompt);
        if (validation) assert.ok(!training.has(row.answer));
        else training.add(row.answer);
        families[i % 4].add(row.answer.replace(/\d+/g, '#'));
      }
      assert.deepEqual(families.map(s => s.size), [8, 8, 8, 8]);
    }
  }
  assert.deepEqual(curriculum(0), curriculum(0, false));
  for (const index of [-1, 0.5, NaN, Infinity, 64000000])
    assert.throws(() => curriculum(index), RangeError);
});

test('trusted SQL templates reproduce the example column in order', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE ledger(id INTEGER PRIMARY KEY, cents INTEGER NOT NULL)');
    const insert = db.prepare('INSERT INTO ledger VALUES (?, ?)');
    for (const validation of [false, true]) {
      for (let i = 2; i < 1024; i += 4) {
        const { prompt, answer } = curriculum(i, validation);
        const [, input, expected] = /cents (\[.*?\]), the single output column is (\[.*?\])/.exec(prompt)!;
        db.exec('DELETE FROM ledger');
        const xs: number[] = JSON.parse(input);
        for (let j = xs.length - 1; j >= 0; j--) insert.run(j + 1, xs[j]);
        const rows = db.prepare(answer).all();
        assert.deepEqual(rows.map(row => Object.values(row)), JSON.parse(expected).map((x: number) => [x]));
      }
    }
  } finally {
    db.close();
  }
});

test('function examples agree with independent calculations on signed, repeated inputs', () => {
  for (const validation of [false, true]) {
    for (let i = 0; i < 1024; i++) {
      const { subject, prompt, answer } = curriculum(i, validation);
      if (subject === 'SQL') continue;
      const [, name, input, result] = /Example: (\w+)\((\[.*?\])\) returns (.*?)\. Return/.exec(prompt)!;
      assert.ok(answer.startsWith((subject === 'JavaScript' ? 'function ' : 'def ') + name + '(xs)'));
      assert.match(answer, /\breturn\b/);
      const xs: number[] = JSON.parse(input);
      assert.ok(Math.min(...xs) < 0 && new Set(xs).size < xs.length);
      const [p, q] = prompt.split('Example:')[0].match(/\d+/g)!.map(Number);
      const counts = new Map<number, number>();
      const runs: number[] = [];
      const totals: number[] = [];
      let balance = p, run = 0, pairs = 0, matches = 0;
      for (const [j, x] of xs.entries()) {
        counts.set(x, (counts.get(x) ?? 0) + 1);
        totals.push(balance += x);
        runs.push(run = x < p ? run + 1 : 0);
        let subtotal = 0;
        for (let h = j; h >= 0; h--) {
          if ((subtotal += xs[h]) === p) matches++;
          if (h < j && Math.abs(xs[h] - x) <= p) pairs++;
        }
      }
      const distinct = [...counts.keys()];
      const ordered = [...distinct].sort((x,y) => x-y);
      const chunks: number[][] = [];
      for (const [j,x] of xs.entries()) (chunks[Math.floor(j/p)] ??= []).push(x);
      const widths = ordered.map((x,j) => j ? x - ordered[j-1] : Infinity);
      const checks: Record<string, () => number | number[] | number[][]> = {
        refunds: () => xs.flatMap(x => -x >= p ? [-x] : []),
        sensor: () => xs.map(x => Math.sign(x) * Math.min(p, Math.abs(x))),
        dispatch: () => chunks,
        quotes: () => ordered.slice(0,p),
        alerts: () => distinct.slice(0,p),
        ledger: () => totals,
        time_slots: () => xs.map(x => (x - ((x % p + p) % p)) / p),
        retries: () => ordered.filter(x => counts.get(x)! >= p),
        peak_load: () => Math.max(...totals.slice(p-1).map((t,j) => t - (j ? totals[j-1] : p))),
        outage: () => Math.max(...runs),
        sessions: () => widths.filter(w => w > p).length,
        reconcile: () => matches,
        nearby: () => pairs,
        dedupe: () => xs.map((_,j) => j).filter(j => {
          const prev = xs.slice(0,j).lastIndexOf(xs[j]);
          return prev >= 0 && j-prev <= p;
        }),
        coverage: () => widths.reduce((s,w) => s + Math.min(w,p), 0),
        assign: () => ordered.sort((x,y) => Math.abs(x-q)-Math.abs(y-q))
          .flatMap(x => Array(counts.get(x)).fill(x)).slice(0,p),
      };
      assert.deepEqual(JSON.parse(result), checks[name](), prompt);
    }
  }
});
