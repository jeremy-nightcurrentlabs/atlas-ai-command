import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { layerWeb, type WebTopic } from '../src/core/academy/layer-web.ts';
import { skillTest } from '../src/core/academy/transfer.ts';
import { webCheck } from '../src/core/academy/web-checks.ts';
import { webExam } from '../src/core/academy/web-exam.ts';
import { webRepairs } from '../src/core/academy/web-repairs.ts';
import { webWorkflows } from '../src/core/academy/web-workflows.ts';

const topics: WebTopic[] = ['design', 'react', 'node', 'data'];
const seeds = [...Array.from({ length: 32 }, (_, i) => i), 0x80000000, 0xffffffff];

function read(q: ReturnType<typeof layerWeb>[number]) {
  const [issue, instruction, a, b, ...rest] = q.prompt.split('\n');
  assert.ok(issue && instruction.endsWith('Reply with only A or B.'));
  assert.ok(a.startsWith('A: ') && b.startsWith('B: ') && !rest.length);
  const [fix, bug] = q.label === 'A' ? [a.slice(3), b.slice(3)] : [b.slice(3), a.slice(3)];
  assert.ok(fix && bug && fix !== bug);
  return {issue, fix, bug};
}

test('all topic subsets balance cases and answer positions, including odd shares of three-topic runs', () => {
  for (let mask = 1; mask < 16; mask++) {
    const selected = topics.filter((_, i) => mask & (1 << i));
    for (const held of [false, true]) {
      const budget = held ? 16 : 8;
      const extras = new Set<WebTopic>();
      for (const seed of seeds) {
        const rows = layerWeb(seed, held, selected);
        assert.equal(rows.length, budget);
        assert.equal(rows.filter(q => q.label === 'A').length, budget / 2);
        assert.deepEqual(new Set(rows.map(q => q.topic)), new Set(selected));
        assert.deepEqual(rows, layerWeb(seed, held, selected));
        for (const topic of selected) {
          const group = rows.filter(q => q.topic === topic);
          assert.ok(Math.abs(group.length - budget / selected.length) < 1);
          if (group.length > budget / selected.length) extras.add(topic);
          assert.ok(Math.abs(group.filter(q => q.label === 'A').length * 2 - group.length) <= 1);
        }
      }
      if (selected.length === 3) assert.deepEqual(extras, new Set(selected));
    }
  }
});

test('each review stays in one split, keeps its fix on either side and is separate from practice and final checks', () => {
  const exams = [...webExam(7), ...webRepairs(7), ...webWorkflows(7)];
  const practice = topics.flatMap(t => [0, 1, 2, 3].flatMap(i => [webCheck(t, 7, i), skillTest(t, 7, i)]));
  const protectedPrompts = [...exams, ...practice].map(q => q.prompt);
  const issues = new Set<string>();
  const choices = new Set<string>();
  for (const topic of topics) {
    for (const held of [false, true]) {
      // A single topic visits every scenario in the split.
      const reference = new Map<string, ReturnType<typeof read>>();
      const positions = new Map<string, Set<string>>();
      for (const q of layerWeb(0, held, [topic])) {
        const row = read(q);
        assert.ok(!protectedPrompts.some(p => p.includes(row.issue) || p.includes(row.fix)), row.issue);
        issues.add(row.issue);
        choices.add([row.fix, row.bug].sort().join('\n'));
        reference.set(row.issue, row);
        positions.set(row.issue, new Set());
      }
      for (const seed of seeds) {
        const rows = layerWeb(seed, held, [topic]);
        assert.deepEqual(new Set(rows.map(q => read(q).issue)), new Set(reference.keys()));
        for (const q of rows) {
          const row = read(q);
          assert.deepEqual(row, reference.get(row.issue));
          positions.get(row.issue)!.add(q.label);
        }
      }
      for (const [issue, labels] of positions) assert.deepEqual(labels, new Set(['A', 'B']), issue);
    }
  }
  assert.equal(issues.size, 4 * (8 + 16));
  assert.equal(choices.size, issues.size);
});

test('reference patches solve concrete review cases on both splits', () => {
  const all = topics.flatMap(t => [false, true].flatMap(held => layerWeb(51, held, [t]).map(read)));
  const find = (text: string) => {
    const matches = all.filter(r => r.issue.includes(text));
    assert.equal(matches.length, 1, text);
    return matches[0];
  };
  assert.equal(find('clicks reach the map').fix, '.overlay { pointer-events: none }');
  assert.equal(find('indeterminate bar').fix, '<progress>Uploading</progress>');
  assert.equal(find('unread badge').fix, '{count > 0 && <Badge n={count} />}');
  assert.equal(find('<select multiple>').fix, 'Array.from(e.currentTarget.selectedOptions, o => o.value)');
  assert.equal(find('Content-Length').fix, 'Buffer.byteLength(body, "utf8")');
  assert.equal(find('network byte order').fix, 'buf.readUInt16BE(2)');

  const db = new DatabaseSync(':memory:');
  try {
    for (const [issue, from, expected] of [
      ['fractional conversion', 'SELECT 1 AS sales, 4 AS visits', .25],
      ['empty table', 'SELECT 10 AS cents WHERE 0', 0],
      ['postal code', `SELECT '{"ship":{"zip":"01234"}}' AS doc`, '01234'],
      ['padded city', "SELECT ' New York ' AS city", 'New York'],
    ] as const) {
      const {fix, bug} = find(issue);
      const run = (expr: string) => db.prepare('SELECT ' + expr + ' AS result FROM (' + from + ')').get()!.result;
      assert.equal(run(fix), expected);
      assert.notEqual(run(bug), expected);
    }
  } finally { db.close(); }
});
