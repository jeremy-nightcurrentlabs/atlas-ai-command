import { isDeepStrictEqual } from 'node:util';

import type { Problem } from './problems.ts';
type FunctionProblem = Omit<Problem, 'category'>;
type Result = number[] | number;

// Only trusted fixtures supply values. Every step preserves or shrinks the list.
const operations = {
  positive: xs => xs.filter(x => x > 0),
  negative: xs => xs.filter(x => x < 0),
  even: xs => xs.filter(x => x % 2 === 0),
  odd: xs => xs.filter(x => x % 2 !== 0),
  abs: xs => xs.map(Math.abs),
  square: xs => xs.map(x => x * x),
  double: xs => xs.map(x => x * 2),
  unique: xs => [...new Set(xs)],
  ascending: xs => [...xs].sort((a, b) => a - b),
  reverse: xs => [...xs].reverse(),
  first2: xs => xs.slice(0, 2),
  differences: xs => xs.slice(1).map((x, i) => x - xs[i]),
  runningSum: xs => {
    let total = 0;
    return xs.map(x => total += x);
  },
  sum: xs => xs.reduce((a, b) => a + b, 0),
  count: xs => xs.length,
} satisfies Record<string, (xs: readonly number[]) => Result>;

type Step = keyof typeof operations;
const names = Object.keys(operations).filter(s => s !== 'sum' && s !== 'count');
const grammar = 'root ::= "[" (step ","){0,5} (step | "\\"sum\\"" | "\\"count\\"") "]"\nstep ::= ' +
  names.map(s => JSON.stringify(JSON.stringify(s))).join(' | ');

function formatted(steps: unknown): steps is Step[] {
  return Array.isArray(steps) && steps.length > 0 && steps.length <= 6 &&
    steps.every((s, i) => typeof s === 'string' && Object.hasOwn(operations, s)
      && (i === steps.length - 1 || (s !== 'sum' && s !== 'count')));
}

function parse(text: string): Step[] | null {
  if (typeof text !== 'string' || text.length > 256) return null;
  try {
    const steps: unknown = JSON.parse(text);
    return formatted(steps) ? steps : null;
  } catch {
    return null;
  }
}

function run(steps: Step[], input: number[]): Result | null {
  let value: Result = input;
  for (const step of steps) {
    if (!Array.isArray(value)) return null;
    value = operations[step](value);
    if (Array.isArray(value) ? !value.every(Number.isSafeInteger) : !Number.isSafeInteger(value)) return null;
  }
  return value;
}

const instructions = `Input is an integer list. Reply only with a JSON array of 1–6 operation names
in execution order (maximum 256 characters), e.g. ["reverse","double"].
Filters: positive (>0), negative (<0), even, odd. Maps: abs, square, double.
List operations: unique (keep first occurrences), ascending (numeric), reverse,
first2 (up to two), differences (next minus previous for each adjacent pair),
runningSum (inclusive prefix sums). Final only: sum (empty gives 0), count (length).
Preserve order unless specified. All results must be safe integers or lists of them.`;

// Define the tasks directly, independently of the candidate interpreter.
const references = {
  'odd-squares': xs => xs.flatMap(x => x % 2 ? [x ** 2] : []),
  debt: xs => xs.reduce((total, x) => total - Math.min(x, 0), 0),
  magnitudes: xs => {
    const result: number[] = [];
    for (const x of xs) {
      const magnitude = Math.abs(x);
      if (!result.includes(magnitude)) result.push(magnitude);
    }
    return result;
  },
  leaders: xs => {
    const result: number[] = [];
    for (const x of xs) {
      if (result.includes(x)) continue;
      if (!result.length || x > result[0]) result.unshift(x);
      else if (result.length === 1 || x > result[1]) result[1] = x;
      if (result.length > 2) result.pop();
    }
    return result;
  },
  'rise-count': xs => xs.reduce((n, x, i) => i && x > xs[i - 1] ? n + 1 : n, 0),
  travel: xs => {
    let distance = 0;
    for (let i = 1; i < xs.length; i++) {
      const a = xs[i - 1], b = xs[i];
      distance += a > b ? a - b : b - a;
    }
    return distance;
  },
  balances: xs => {
    const result: number[] = [];
    let balance = 0;
    for (const x of xs) {
      if (x % 2) continue;
      balance += x;
      result.push(balance);
    }
    return result;
  },
  suffixes: xs => {
    const result = Array<number>(xs.length);
    let total = 0;
    for (let i = xs.length - 1; i >= 0; i--) {
      total += xs[i];
      result[i] = total;
    }
    return result;
  },
  gaps: xs => {
    const sorted = [...xs].sort((a, b) => a - b);
    const result: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] > sorted[i - 1]) result.push(sorted[i] - sorted[i - 1]);
    }
    return result;
  },
  latest: xs => xs.filter(x => x > 0).slice(-2),
  bonus: xs => {
    let total = 0, taken = 0;
    for (const x of xs) {
      if (x <= 0) continue;
      total += x + x;
      if (++taken === 2) break;
    }
    return total;
  },
  'last-seen': xs => xs.filter((x, i) => xs.lastIndexOf(x) === i),
} satisfies Record<string, (xs: readonly number[]) => Result>;

function* checks(): Generator<number[]> {
  // Exercise order, repetition, truncation and cancellation early.
  yield [3, -2, 3, -4, 0, 1, -2, 5, 5, -1];
  yield [1, 2, 3, 4, 5, 6];
  yield [-3, -2, -1, -2, -3];
  yield [94_906_265, -94_906_265, 0, 10, -11]; // largest safe integer square root

  // All 781 lists of length 0–4 over both parities, both signs and zero.
  let layer: number[][] = [[]];
  for (let length = 0; length <= 4; length++) {
    yield* layer;
    if (length < 4) layer = layer.flatMap(xs => [-2, -1, 0, 1, 2].map(x => [...xs, x]));
  }

  // Fixed seed and small repeating domains give longer lists with nonlocal repeats.
  let state = 0x51f15e;
  for (let i = 0; i < 128; i++) {
    const radius = [3, 12, 101, 1000][i % 4];
    yield Array.from({ length: 5 + i % 28 }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % (2 * radius + 1) - radius;
    });
  }
}

const inputs = [...checks()];

function problem(id: keyof typeof references, task: string, ...cases: [number[], Result][]): FunctionProblem {
  const solve = references[id];
  for (const input of inputs) cases.push([input, solve(input)]);
  return {
    id,
    grammar,
    formatted,
    prompt: task + '\n' + instructions,
    grade(text) {
      const steps = parse(text);
      return steps !== null && cases.every(([input, expected]) =>
        isDeepStrictEqual(run(steps, input), expected));
    },
  };
}

export const functionalProblems: FunctionProblem[] = [
  problem('odd-squares', 'Square each odd entry and discard the rest.',
    [[-3, 2, 1, 0, -3], [9, 1, 9]], [[4, -6], []], [[5], [25]], [[], []]),
  problem('debt', 'Return the total magnitude of all negative entries.',
    [[4, -3, -3, 0, 8], 6], [[2, 9], 0], [[-7], 7], [[], 0]),
  problem('magnitudes', 'List distinct absolute values in order of first appearance.',
    [[-5, 2, 5, -2, 0], [5, 2, 0]], [[3, 3, -1], [3, 1]], [[], []]),
  problem('leaders', 'Return the two largest distinct values, largest first, or all available if fewer.',
    [[2, 10, 10, 4, -7], [10, 4]], [[-8, -2, -5], [-2, -5]], [[3, 3], [3]], [[], []]),
  problem('rise-count', 'Count adjacent pairs where the second value exceeds the first.',
    [[-4, -2, -2, 3, 1], 2], [[9, 4, 0], 0], [[0, 8, 9, 12], 3], [[1], 0], [[], 0]),
  problem('travel', 'Return the total distance traveled between successive positions on a line.',
    [[3, -1, 2, 2, -3], 12], [[-5, -2, 4], 9], [[8], 0], [[], 0]),
  problem('balances', 'List the running balances after each even transaction, ignoring odd transactions. Start at zero.',
    [[3, -2, 4, 0, -7, 4], [-2, 2, 2, 6]], [[1, 5], []], [[8, -8], [8, 0]], [[], []]),
  problem('suffixes', 'For each index return the sum from that index through the end, in index order.',
    [[2, -3, 5, 1], [5, 3, 6, 1]], [[-4, 0], [-4, 0]], [[7], [7]], [[], []]),
  problem('gaps', 'List gaps between consecutive distinct values in ascending value order.',
    [[10, 2, 2, -1, 4], [3, 2, 6]], [[6, 2, 4], [2, 2]], [[5, 5], []], [[], []]),
  problem('latest', 'Return the last two positive entries in original order, or all positives if fewer.',
    [[1, 0, 7, -5, 3, -1], [7, 3]], [[-1, 4], [4]], [[2, 2, 0], [2, 2]], [[], []]),
  problem('bonus', 'Double the first two positive entries and return their sum. Use fewer if necessary.',
    [[-1, 3, 0, 4, 9], 14], [[5, 5, 1], 20], [[-3, 2], 4], [[], 0]),
  problem('last-seen', 'List each value once, ordered by the position of its last occurrence, earliest first.',
    [[1, 2, 1, 3, 2], [1, 3, 2]], [[4, -1, 4], [-1, 4]], [[3, 2, 1], [3, 2, 1]], [[], []]),
];
