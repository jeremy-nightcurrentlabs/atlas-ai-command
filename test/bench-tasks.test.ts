// Every task of the benchmark is fair and its hidden checks are right: what lies there at the start does not pass, and a solution
// written by hand passes all of them and every test the model can see. The solutions stay here and are no part of Atlas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.ts';
import { GRADER, checksOf, gradeOf, graderFor } from '../src/core/bench/grade.ts';
import { CATEGORIES, TASKS } from '../src/core/bench/tasks/index.ts';
import type { Task } from '../src/core/bench/types.ts';

const SOLUTIONS = path.join(ROOT, 'test', 'bench-solutions');
const env = (more: Record<string, string> = {}) => { const { NODE_TEST_CONTEXT: _n, ...rest } = process.env; return { ...rest, ...more }; };
function look(t: Task, solved: boolean) {
  const dir = tmpDir('bench-task'), beside = tmpDir('bench-checks');
  for (const [f, x] of Object.entries(t.files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), x); }
  if (solved) fs.cpSync(path.join(SOLUTIONS, t.id), dir, { recursive: true });
  const file = path.join(beside, GRADER); fs.writeFileSync(file, graderFor(t, 'mark'));
  const hidden = spawnSync(process.execPath, [file], { cwd: dir, env: env({ PROJECT_FOLDER: dir }), encoding: 'utf8', timeout: 60_000 }), seen = spawnSync(process.execPath, ['--test'], { cwd: dir, env: env(), encoding: 'utf8', timeout: 60_000 });
  return { ...gradeOf(t, 'mark', hidden.stdout), printed: hidden.stdout, seen: seen.status === 0, said: seen.stdout };
}

test('there are 24 tasks, four of each kind, and the first six are one of each', () => {
  assert.equal(TASKS.length, 24); assert.equal(new Set(TASKS.map(t => t.id)).size, 24);
  for (const c of Object.keys(CATEGORIES)) assert.equal(TASKS.filter(t => t.category === c).length, 4, c);
  assert.equal(new Set(TASKS.slice(0, 6).map(t => t.category)).size, 6);
  assert.deepEqual(fs.readdirSync(SOLUTIONS).sort(), TASKS.map(t => t.id).sort());
});

for (const t of TASKS) test(`${t.id}: the start fails, and a solution passes everything`, () => {
  const start = look(t, false), end = look(t, true);
  assert.ok(checksOf(t) >= 7); assert.ok(start.passed < start.of / 2, `the start passes ${start.passed} of ${start.of}`);
  assert.deepEqual([end.passed, end.whole], [end.of, true], end.printed); assert.ok(end.seen, end.said);
});

test('what a project prints or does itself is not taken for a result', () => {
  const t = TASKS[0], [f] = Object.keys(t.files).filter(x => /hours\.js$/.test(x));
  const run = (code: string) => look({ ...t, files: { ...t.files, [f]: code } }, false);
  assert.deepEqual((({ passed, whole }) => [passed, whole])(run('for (let i = 0; i < 9; i++) console.log("other " + i + " yes"); process.exit(0);\n')), [0, false]);
  assert.equal(run('process.stdout.write = () => true; export const merge = 1;\n').passed, 0);
});
