// The hidden checks of a task as a program of their own. It lies in a folder beside the project, runs with the rights a command of
// a model gets, and prints one line for each check. What it prints is only counted.
import type { Task } from './types.ts';

export const GRADER = 'benchmark-checks.mjs';
const EACH_MS = 5000;

/** mark: a word made up for this run, so that nothing the project prints itself is taken for a result. */
export function graderFor(task: Task, mark: string): string {
  return `import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const out = process.stdout.write.bind(process.stdout), exit = process.exit.bind(process), later = setTimeout, list = [];
const load = file => import(pathToFileURL(path.join(process.env.PROJECT_FOLDER, file)).href);
const tick = () => new Promise(r => setImmediate(() => setImmediate(r)));
const check = (name, fn) => list.push(fn);
process.on('uncaughtException', () => {}); process.on('unhandledRejection', () => {});
try {
await (async () => {
${task.checks.trim()}
})();
} catch { list.length = 0; }
for (const [i, fn] of list.entries()) {
  let ok = false;
  try { await Promise.race([(async () => fn())(), new Promise((_, no) => later(() => no(new Error('too long')), ${EACH_MS}))]); ok = true; } catch { /* not passed */ }
  out('\\n${mark} ' + i + ' ' + (ok ? 'yes' : 'no') + '\\n');
}
out('\\n${mark} end\\n', () => exit(0));
`;
}
export const checksOf = (task: Task): number => task.checks.match(/^check\(/gm)?.length ?? 0;

/** How many checks passed. A program that never came to its end has passed those it told about, and no others. */
export function gradeOf(task: Task, mark: string, printed: string): { passed: number; of: number; whole: boolean } {
  const yes = new Set<string>(); let whole = false;
  for (const l of printed.split('\n')) { const m = new RegExp(`^${mark} (?:(\\d+) (yes|no)|(end))\\s*$`).exec(l); if (m?.[2] === 'yes') yes.add(m[1]); else if (m?.[3]) whole = true; }
  const of = checksOf(task); return { passed: Math.min(yes.size, of), of, whole };
}
