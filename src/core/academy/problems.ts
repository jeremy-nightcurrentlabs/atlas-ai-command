// Regression fixtures from CodeForgeLab validation, one per family. Only prompts
// reach the model. Responses are parsed as data and never evaluated as programs.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

type Fixture = { id: string; prompt: string; lang: string; answers: unknown[]; hits: number[] };
export type Problem = { id: string; category: string; prompt: string; grammar: string; formatted: (value: unknown) => boolean; grade: (text: string) => boolean };
const fixtures: Fixture[] = JSON.parse(readFileSync(new URL('regression.json', import.meta.url), 'utf8'));

export function answer(text: string) {
  const body = text.trim().replace(/^\x60\x60\x60(?:json)?\s*\n([\s\S]*?)\n\x60\x60\x60$/i, '$1');
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export const integerRule = 'integer ::= "-"? ("0" | [1-9] [0-9]{0,8})';
const stringRule = 'string ::= "\\\"" ([^"\\\\\\x00-\\x1f] | "\\\\" (["\\\\/bfnrt] | "u" [0-9a-fA-F]{4})){0,48} "\\\""';

// Describe the public result types, independently of the expected values.
type Shape = { rule: string; accepts: (value: unknown) => boolean };
const integer: Shape = { rule: 'integer', accepts: Number.isSafeInteger };
const string: Shape = { rule: 'string', accepts: x => typeof x === 'string' };
const nullable = (s: Shape): Shape => ({
  rule: '(' + s.rule + ' | "null")', accepts: x => x === null || s.accepts(x),
});
const list = (s: Shape): Shape => ({
  rule: '"[" (' + s.rule + ' ("," ' + s.rule + '){0,7})? "]"',
  accepts: x => Array.isArray(x) && x.every(s.accepts),
});
const tuple = (...fields: Shape[]): Shape => ({
  rule: '"[" ' + fields.map(f => f.rule).join(' "," ') + ' "]"',
  accepts: x => Array.isArray(x) && x.length === fields.length && fields.every((f,i) => f.accepts(x[i])),
});
function resultShape(id: string): Shape {
  switch (id) {
    case 'stride-tests': case 'utf-index-tests': case 'zigzag-tests': case 'round-robin-tests': return list(integer);
    case 'next-permutation-tests': return nullable(list(integer));
    case 'transpose-tests': return list(list(nullable(integer)));
    case 'cross-tab-tests': return list(tuple(string, integer, integer));
    case 'above-mean-tests': return list(tuple(integer));
    case 'reporting-tests': case 'streak-tests': return list(tuple(integer, integer));
    case 'digit-root-tests': case 'islands-tests': case 'rpn-tests': case 'pair-totals-tests':
    case 'h-index-tests': case 'last-word-tests': return integer;
    default: throw new Error('Missing regression result type for ' + id);
  }
}

const regression: Problem[] = fixtures.map(({ id, prompt, answers, hits }) => {
  const result = resultShape(id);
  const pair = tuple({rule: '[0-' + (answers.length - 1) + ']', accepts: x =>
    typeof x === 'number' && Number.isInteger(x) && x >= 0 && x < answers.length}, result);
  return {
    id,
    prompt,
    category: 'Regression tests',
    grammar: 'root ::= "[" pair "," pair "," pair "]"\npair ::= ' + pair.rule + '\n' + integerRule + '\n' + stringRule,
    formatted: tuple(pair, pair, pair).accepts,
    grade(text) {
      const rows = answer(text);
      if (!Array.isArray(rows) || rows.length !== 3) return false;
      const indices = new Set<number>();
      for (const row of rows) {
        if (!Array.isArray(row) || row.length !== 2) return false;
        const [i, value] = row;
        if (!Number.isInteger(i) || i < 0 || i >= answers.length || !isDeepStrictEqual(value, answers[i])) return false;
        indices.add(i);
      }
      const exposed = [...indices].filter((i) => hits.includes(i)).length;
      return indices.size === 3 && exposed > 0 && exposed < 3;
    },
  };
});

// Each repair specifies the exact single-token edit allowed. Compare replacement
// tokens, not whitespace or prose. No tools, project files or shell are involved.
const edits: [string, string, string, string, string[]][] = [
  [
    'offset',
    'Return a page of count items beginning at zero-based offset. Replace only the operator in the second argument.',
    'const page = (xs, offset, count) => xs.slice(offset, offset - count);',
    '-',
    ['+'],
  ],
  [
    'consensus',
    'Require at least one vote and unanimous approval. Replace the array method name.',
    'const accepted = votes => votes.length > 0 && votes.some(v => v.approved);',
    'some',
    ['every'],
  ],
  [
    'queue',
    'Take and remove the oldest entry from a queue with newest items appended at the end. Change the method name.',
    'const take = queue => queue.pop();',
    'pop',
    ['shift'],
  ],
  [
    'expiry',
    'A lease is valid up to but excluding its expiry time. Replace the comparison operator.',
    'const valid = (now, expires) => now <= expires;',
    '<=',
    ['<'],
  ],
  [
    'retries',
    'Count all attempts including the initial one. Replace only the initial accumulator literal.',
    'const attempts = retries => retries.reduce((n, r) => n + r.count, 0);',
    '0',
    ['1'],
  ],
  [
    'quota',
    'Honor a configured quota of zero. Only null or undefined gets the default. Replace the operator.',
    'const quota = configured => configured || 50;',
    '||',
    ['??'],
  ],
  [
    'interval',
    'Two nonempty half-open intervals overlap only if both comparisons hold. Replace the logical operator.',
    'const overlap = (a,b) => a.start < b.end || b.start < a.end;',
    '||',
    ['&&'],
  ],
  [
    'descending',
    'Sort integers greatest first. Replace only the subtraction expression with a subtraction using the same parameters.',
    'const order = xs => xs.toSorted((a,b) => a - b);',
    'a - b',
    ['b-a', 'b - a'],
  ],
  [
    'duration',
    'Charge for each started hour including a partial one. Replace the Math method name.',
    'const units = minutes => Math.floor(minutes / 60);',
    'floor',
    ['ceil'],
  ],
  ['flags', 'Keep only bits that are set in both masks. Replace the bitwise operator.', 'const common = (a,b) => a | b;', '|', ['&']],
  [
    'copies',
    'Return a reversed shallow copy without changing the caller’s array. Use the ES2023 non-mutating method. Replace the method name.',
    'const newest = events => events.reverse();',
    'reverse',
    ['toReversed'],
  ],
  [
    'clamp',
    'Clamp any finite number to [0,100]. Replace only the outer Math method name.',
    'const clamp = n => Math.min(0, Math.min(100, n));',
    'min',
    ['max'],
  ],
  [
    'suffix',
    'Return the last three elements of an array, or all if shorter. Replace only the slice argument.',
    'const tail = xs => xs.slice(3);',
    '3',
    ['-3'],
  ],
  [
    'parity',
    'Keep odd integers including negative odd integers. Replace only the comparison operator.',
    'const odd = n => Math.abs(n % 2) === 0;',
    '===',
    ['!==', '!=', '>'],
  ],
  [
    'padding',
    'Format an integer in [0,999] as a three-character decimal code with leading zeroes. Replace the string method name.',
    'const code = n => String(n).padEnd(3, "0");',
    'padEnd',
    ['padStart'],
  ],
  [
    'membership',
    'Test for membership in a JavaScript Set. Replace only the method name.',
    'const known = (set, value) => set.includes(value);',
    'includes',
    ['has'],
  ],
];

const repairs: Problem[] = edits.map(([id, issue, line, before, after]) => ({
  id,
  category: 'Targeted repairs',
  grammar: 'root ::= "{\\"before\\":" string ",\\"after\\":" string "}"\n' + stringRule,
  formatted: (r) => !!r && typeof r === 'object' && 'before' in r && 'after' in r && typeof r.before==='string' && typeof r.after==='string' && Object.keys(r).length===2,
  prompt:
    issue +
    '\n' +
    line +
    '\nReturn only a JSON object with string fields "before" and "after". Give just the token or expression being replaced and its replacement, not the full line.',
  grade(text) {
    const r = answer(text);
    return (
      r?.before === before &&
      typeof r.after === 'string' &&
      Object.keys(r).length === 2 &&
      after.some((a) => a.replaceAll(' ', '') === r.after.trim().replace(/\s*-\s*/g, '-'))
    );
  },
}));
export const problems = regression.flatMap((task, i) => [task, repairs[i]]);

// Two-sided exact paired sign test (McNemar conditional on discordant pairs).
export function compare(gained: number, lost: number, tasks: number) {
  const n = gained + lost;
  let combination = 1,
    tail = 1;
  for (let i = 1; i <= Math.min(gained, lost); i++) {
    combination *= (n - i + 1) / i;
    tail += combination;
  }
  const p = Math.min(1, (2 * tail) / 2 ** n);
  const verdict = tasks < 32 ? 'too-small' : p >= 0.05 ? 'unclear' : gained > lost ? 'better' : 'worse';
  return { gained, lost, p, verdict };
}
