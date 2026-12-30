import type { Exercise } from './curriculum.ts';

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

// The numeric reference runs only on small examples. Keep emitted code inert here.
export function diverse(index: number, validation = false): Exercise {
  if (!Number.isSafeInteger(index) || index < 0 || index >= 64_000_000)
    throw new RangeError('Curriculum index out of range');
  const subject = ['Python', 'JavaScript', 'SQL', 'Algorithms'][index % 4];
  const serial = Math.floor(index / 4);
  // Permute three octal digits, then reserve one checksum per triple.
  // Use the same partition across languages to prevent translated duplicates.
  const slot = (serial * 173 + 97 * (index % 4)) % 512;
  const end = slot % 8;
  const map = Math.floor(slot / 8) % 8;
  const pair = Math.floor(slot / 64);
  const shift = validation ? 0 : 1 + Math.floor(serial / 512) % 7;
  const filter = (end + 3 * map + 5 * pair + shift) % 8;

  // A permutation modulo 2^27 gives distinct four-digit base-128 inputs
  // across the full index range and both splits.
  const seed = ((2 * index + Number(validation)) * 15485863 + 37129) % 2 ** 27;
  const digit = (i: number) => Math.floor(seed / 128 ** i) % 128 - 64;
  const k = 6 + 2 * (Math.floor(seed / 128) % 13) + Number(validation);
  const m = 2 + Math.floor(seed / 4096) % 4;
  const xs = [digit(0), -k, k, digit(1), 0, -1, digit(2), k + 1, -k - 1, digit(3), k, -k, 1, 0];
  const input = JSON.stringify(xs);

  // English, emitted expression, independent numeric operation.
  type Unary = [string, string, (x: number) => number];
  const filters: [string, string, (x: number) => boolean][] = [
    [`at least -${k}`, `x >= -${k}`, x => x >= -k],
    [`at most ${k}`, `x <= ${k}`, x => x <= k],
    [`of magnitude at least ${k}`, `abs(x) >= ${k}`, x => Math.abs(x) >= k],
    [`of magnitude below ${k}`, `abs(x) < ${k}`, x => Math.abs(x) < k],
    [`divisible by ${k}`, `x % ${k} == 0`, x => x % k === 0],
    [`not divisible by ${k}`, `x % ${k} != 0`, x => x % k !== 0],
    [`within distance ${k} of 1 inclusive`, `abs(x - 1) <= ${k}`, x => x >= 1-k && x <= 1+k],
    [`at distance at least ${k} from -1`, `abs(x + 1) >= ${k}`, x => x <= -1-k || x >= k-1],
  ];
  const maps: Unary[] = [
    [`add ${m}`, `x + ${m}`, x => x + m],
    [`subtract each value from ${m}`, `${m} - x`, x => m - x],
    [`multiply by ${m}`, `x * ${m}`, x => x * m],
    [`square then subtract ${m}`, `x * x - ${m}`, x => x ** 2 - m],
    [`take the distance from ${m}`, `abs(x - ${m})`, x => Math.abs(m - x)],
    [`raise values below -${m} to -${m}`, `max(x, -${m})`, x => Math.max(x, -m)],
    [`cap values at ${m}`, `min(x, ${m})`, x => Math.min(m, x)],
    [`multiply each value by its magnitude then add ${m}`, `x * abs(x) + ${m}`, x => x * Math.abs(x) + m],
  ];
  const pairs: [string, (a: number, b: number) => number][] = [
    ['a + b', (a,b) => a + b],
    ['a * b', (a,b) => a * b],
    ['min(a, b)', Math.min],
    ['max(a, b)', Math.max],
    ['abs(a - b)', (a,b) => Math.abs(b - a)],
    ['a + 2 * b', (a,b) => a + b + b],
    ['2 * a - b', (a,b) => a + a - b],
    ['abs(a) - b', (a,b) => Math.abs(a) - b],
  ];
  const [condition, where, keep] = filters[filter];
  const [operation, expr, transform] = maps[map];
  const [formula, combine] = pairs[pair];
  const values = xs.filter(keep).map(transform);
  const scores = values.slice(1).map((b,i) => combine(values[i], b));
  const spec = `Keep only values ${condition}, preserving order and repeats. For each retained value, ${operation}. Score every overlapping adjacent pair (a, b) of transformed values as ${formula}.`;

  if (subject === 'SQL') {
    const windows: [string, string, (i: number) => number][] = [
      ['occurrence number starting at 1', 'ROW_NUMBER() OVER (PARTITION BY s ORDER BY id)', i => scores.slice(0,i+1).filter(x => x === scores[i]).length],
      ['suffix sum', 'SUM(s) OVER (ORDER BY id DESC)', i => sum(scores.slice(i))],
      ['running maximum', 'MAX(s) OVER (ORDER BY id)', i => Math.max(...scores.slice(0,i+1))],
      ['suffix minimum', 'MIN(s) OVER (ORDER BY id DESC)', i => Math.min(...scores.slice(i))],
      ['frequency in the entire score list', 'COUNT(*) OVER (PARTITION BY s)', i => scores.filter(x => x === scores[i]).length],
      ['running sum', 'SUM(s) OVER (ORDER BY id)', i => sum(scores.slice(0,i+1))],
      ['ascending dense rank starting at 1', 'DENSE_RANK() OVER (ORDER BY s)', i => 1 + new Set(scores.filter(x => x < scores[i])).size],
      ['sum with the previous score (use zero if absent)', 's + LAG(s, 1, 0) OVER (ORDER BY id)', i => scores[i] + (scores[i-1] ?? 0)],
    ];
    const [description, sql, result] = windows[end];
    return {
      subject,
      prompt: `Write one SQLite query for samples(id INTEGER PRIMARY KEY, x INTEGER NOT NULL). Read x in increasing id order. ${spec} For each score in pair order output its ${description}, including the current score. Example: for x ${input}, the single output column is ${JSON.stringify(scores.map((_,i) => result(i)))}. Return only SQL.`,
      answer: `WITH kept AS (SELECT id, ${expr} AS b FROM samples WHERE ${where}),
pairs AS (SELECT id, LAG(b) OVER (ORDER BY id) AS a, b FROM kept),
scores AS (SELECT id, ${formula} AS s FROM pairs WHERE a IS NOT NULL)
SELECT ${sql} FROM scores ORDER BY id;`,
    };
  }

  const js = subject === 'JavaScript';
  const math = (s: string) => s.replace(/(abs|min|max)\(/g, 'Math.$1(');
  const prefix = js
    ? `const v = xs.filter(x => ${math(where)}).map(x => ${math(expr)});
const scores = v.slice(1).map((b, i) => {
  const a = v[i];
  return ${math(formula)};
});`
    : `v = [${expr} for x in xs if ${where}]
scores = [${formula} for a, b in zip(v, v[1:])]`;
  const [task, body, expected] = subject === 'Algorithms' ? algorithm(end, scores, k) : report(end, scores, m, js);
  const indent = js ? '  ' : '    ';
  const code = (prefix + '\n' + body).split('\n').map(line => indent + line).join('\n');
  return {
    subject,
    prompt: `Write a complete ${js ? 'JavaScript' : 'Python'} function analyze(xs) for signed integers. Do not mutate xs. ${spec} ${task} Example: analyze(${input}) returns ${JSON.stringify(expected)}. Return only code.`,
    answer: js ? `function analyze(xs) {\n${code}\n}` : `def analyze(xs):\n${code}`,
  };
}

type Finish = [string, string, number | number[] | number[][]];

function report(end: number, s: number[], m: number, js: boolean): Finish {
  switch (end) {
    case 0:
      return ['Return distinct scores in first appearance order.',
        js ? 'return [...new Set(scores)];' : 'return list(dict.fromkeys(scores))',
        s.filter((x,i) => s.indexOf(x) === i)];
    case 1:
      return [`Return up to ${m} highest scores in descending order with repeats.`,
        js ? `return scores.sort((a, b) => b - a).slice(0, ${m});` : `return sorted(scores, reverse=True)[:${m}]`,
        [...s].sort((a,b) => b-a).slice(0,m)];
    case 2:
      return [`Return consecutive groups of ${m} scores, retaining a partial last group.`,
        js ? `const out = [];
for (let i = 0; i < scores.length; i += ${m}) out.push(scores.slice(i, i + ${m}));
return out;` : `return [scores[i:i+${m}] for i in range(0, len(scores), ${m})]`,
        Array.from({length: Math.ceil(s.length/m)}, (_,i) => s.slice(i*m, i*m+m))];
    case 3:
      return ['Return each score minus the first score in order, or [] for no scores.',
        js ? 'return scores.map(x => x - scores[0]);' : 'return [x - scores[0] for x in scores]',
        s.map(x => x - s[0])];
    case 4:
      return ['Return the zero-based positions of strict rises over the preceding score in order.',
        js ? 'return scores.flatMap((x, i) => i && x > scores[i - 1] ? [i] : []);' : 'return [i for i in range(1, len(scores)) if scores[i] > scores[i-1]]',
        s.slice(1).flatMap((x,i) => x > s[i] ? [i+1] : [])];
    case 5:
      return ['Return the running totals of scores in order.',
        js ? 'let total = 0;\nreturn scores.map(x => (total += x));' : 'from itertools import accumulate\nreturn list(accumulate(scores))',
        s.map((_,i) => sum(s.slice(0,i+1)))];
    case 6:
      return ['Return scores in order with only adjacent repeats collapsed.',
        js ? 'return scores.filter((x, i) => !i || x !== scores[i - 1]);' : 'from itertools import groupby\nreturn [x for x, group in groupby(scores)]',
        s.filter((x,i) => x !== s[i-1])];
    default:
      return ['Return the scores sorted by increasing magnitude, ties by smaller value, retaining repeats.',
        js ? 'return scores.sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);' : 'return sorted(scores, key=lambda x: (abs(x), x))',
        [...s].sort((a,b) => Math.abs(a)-Math.abs(b) || a-b)];
  }
}

// Exhaustive references deliberately avoid the linear scans used in answers.
function algorithm(end: number, s: number[], k: number): Finish {
  const ranges = s.flatMap((_,i) => s.slice(i).map((_,j) => s.slice(i,i+j+1)));
  const request = (what: string) => `In expected linear time, return ${what}. Return 0 for no scores.`;
  switch (end) {
    case 0:
      return [request('the maximum contiguous score sum, allowing an empty range'),
        `best = current = 0
for x in scores:
    current = max(0, current + x)
    best = max(best, current)
return best`, Math.max(0, ...ranges.map(sum))];
    case 1:
      return [request('the length of the longest contiguous block of distinct scores'),
        `last = {}
left = best = 0
for i, x in enumerate(scores):
    left = max(left, last.get(x, -1) + 1)
    last[x] = i
    best = max(best, i - left + 1)
return best`, Math.max(0, ...ranges.filter(r => new Set(r).size === r.length).map(r => r.length))];
    case 2:
      return [request(`the number of nonempty contiguous score ranges whose sum is divisible by ${k}`),
        `counts = {0: 1}
r = total = 0
for x in scores:
    r = (r + x) % ${k}
    total += counts.get(r, 0)
    counts[r] = counts.get(r, 0) + 1
return total`, ranges.filter(r => sum(r) % k === 0).length];
    case 3:
      return [request('the number of pairs of score positions i < j with equal scores'),
        `from collections import Counter
return sum(n * (n - 1) // 2 for n in Counter(scores).values())`,
        ranges.filter(r => r.length > 1 && r[0] === r.at(-1)).length];
    case 4:
      return [request('the longest strictly increasing contiguous score run length'),
        `run = best = 0
for i, x in enumerate(scores):
    run = run + 1 if i and x > scores[i-1] else 1
    best = max(best, run)
return best`, Math.max(0, ...ranges.filter(r => r.every((x,i) => !i || x > r[i-1])).map(r => r.length))];
    case 5:
      return [request('the greatest later score minus earlier score, floored at zero'),
        `low = None
best = 0
for x in scores:
    low = x if low is None else min(low, x)
    best = max(best, x - low)
return best`, Math.max(0, ...ranges.map(r => r[r.length-1] - r[0]))];
    case 6:
      return [request('the number of scores strictly greater than all earlier scores (include the first)'),
        `high = None
count = 0
for x in scores:
    if high is None or x > high:
        high = x
        count += 1
return count`, s.filter((x,i) => x > Math.max(...s.slice(0,i))).length];
    default:
      return [request('the maximum sum of nonadjacent scores, allowing an empty selection'),
        `prev = best = 0
for x in scores:
    prev, best = best, max(best, prev + x)
return best`, nonAdjacent(s, 0)];
  }
}

function nonAdjacent(s: number[], start: number): number {
  if (start >= s.length) return 0;
  return Math.max(nonAdjacent(s, start+1), s[start] + nonAdjacent(s, start+2));
}
