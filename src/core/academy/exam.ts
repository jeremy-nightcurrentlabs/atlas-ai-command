import { createHash } from 'node:crypto';
import { integerRule, type Problem } from './problems.ts';

// Independent of training, probes and diagnostics. Each program has its own
// input stream and contributes one paired observation. Only data is graded.
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
type Exercise = [string, string, string, (xs: number[], k: number) => number];
const exercises: Exercise[] = [
  ['JavaScript', 'slice', 'xs.slice(1, -1).reduce((a,b) => a+b, 0)', x => sum(x.slice(1, -1))],
  ['JavaScript', 'splice', 'xs.splice(k, 2); xs[k]', (x,k) => x[k+2]],
  ['JavaScript', 'map', 'xs.map((v,i) => v-i).filter(v => v < k).length', (x,k) => x.filter((v,i) => v < k+i).length],
  ['JavaScript', 'fold', 'xs.reduce((a,b) => 2*a+b, k)', (x,k) => x.reduce((a,b) => 2*a+b,k)],
  ['Python', 'rotate', 'sum((xs[k:] + xs[:k])[:3])', (x,k) => sum(x.slice(k,k+3))],
  ['Python', 'bins', 'len({v // k for v in xs})', (x,k) => new Set(x.map(v => Math.floor(v/k))).size],
  ['Python', 'mirror', 'sum(min(a,b) for a,b in zip(xs, reversed(xs)))', x => sum(x.map((v,i) => Math.min(v,x[x.length-1-i])))],
  ['Python', 'sorted', 'sorted(xs, key=abs)[-k]', (x,k) => [...x].sort((a,b) => Math.abs(a)-Math.abs(b))[x.length-k]],
  ['SQL', 'range', 'SELECT COUNT(*) FROM t WHERE v BETWEEN -k AND k', (x,k) => x.filter(v => Math.abs(v)<=k).length],
  ['SQL', 'clip', 'SELECT SUM(MAX(v,k)) FROM t', (x,k) => sum(x.map(v => Math.max(v,k)))],
  ['SQL', 'join', 'SELECT COUNT(*) FROM t a JOIN t b ON a.v < b.v', x => sum(x.map(a => x.filter(b => a<b).length))],
  ['SQL', 'gap', 'SELECT MAX(v)-MIN(v) FROM t', x => Math.max(...x)-Math.min(...x)],
  ['Algorithms', 'window', 'Maximum sum of exactly k consecutive entries.', (x,k) =>
    Math.max(...x.slice(k-1).map((_,i) => sum(x.slice(i,i+k))))],
  ['Algorithms', 'profit', 'Largest later value minus an earlier value. Return 0 if no positive gain exists.', x =>
    Math.max(...x.map((v,i) => v-Math.min(...x.slice(0,i+1))))],
  ['Algorithms', 'peaks', 'Count interior entries strictly larger than both immediate neighbors.', x =>
    x.filter((v,i) => v>x[i-1] && v>x[i+1]).length],
  ['Algorithms', 'cost', 'Minimum total cost to make xs nondecreasing by increasing entries at unit cost per increment.', x =>
    sum(x.map((v,i) => Math.max(...x.slice(0,i+1))-v))],
];

export const freshCount = exercises.length;
export const freshGrammar = 'root ::= integer\n' + integerRule;

export function freshExam(seed: string): Problem[] {
  return exercises.map(([language, name, expression, solve]) => {
    const bytes = createHash('sha256').update(seed + '/' + name).digest();
    const xs = Array.from(bytes.subarray(0, 7), b => b % 21 - 10);
    const k = 2 + bytes[7] % 3;
    const expected = solve(xs, k);
    const input = language === 'SQL'
      ? 'SQLite table t(v INTEGER) contains one row per value in ' + JSON.stringify(xs)
      : language + ' with xs = ' + JSON.stringify(xs);
    const prompt = input + '.\n' + expression.replace(/\bk\b/g, String(k)) +
      '\nReturn only the final result as a single JSON integer.';
    const fingerprint = createHash('sha256').update(prompt).digest('hex').slice(0, 24);
    return {
      id: 'fresh-' + name + '-' + fingerprint, category: 'Fresh ' + language,
      prompt, grammar: freshGrammar, formatted: Number.isSafeInteger,
      grade: text => /^-?(0|[1-9]\d{0,8})$/.test(text.trim()) && Number(text) === expected,
    };
  });
}
