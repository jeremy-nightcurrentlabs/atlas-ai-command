// The work every setup is measured on. It was written for this benchmark and for nothing else.
//
//   - It only measures. No task, check, answer or result of it may be used to train a model or an adapter, or to tune CodeForge:
//     an adapter that has seen these tasks makes every result here worthless.
//   - Whoever changes a task or a check raises SUITE. Results of another suite are never put beside new ones.
import type { Category, Task } from '../types.ts';
import { REPAIR } from './repair.ts';
import { EXTEND } from './extend.ts';
import { BUILD } from './build.ts';
import { DATA } from './data.ts';
import { TIMING } from './timing.ts';
import { SEVERAL_FILES } from './several-files.ts';

export const SUITE = 1;
export const CATEGORIES: Record<Category, string> = { repair: 'Repairing', extend: 'Adding to what is there', build: 'Building from a description', data: 'Reading data', timing: 'Timing', 'several-files': 'Work in several files' };
const GROUPS = [REPAIR, EXTEND, BUILD, DATA, TIMING, SEVERAL_FILES];
/** One of each kind, then the next of each, so that the first six are one of each. */
export const TASKS: Task[] = Array.from({ length: Math.max(...GROUPS.map(g => g.length)) }, (_, i) => GROUPS.map(g => g[i])).flat().filter(Boolean);
export const taskOf = (id: string): Task | undefined => TASKS.find(t => t.id === id);
