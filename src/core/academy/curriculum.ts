export type Exercise = { prompt: string; answer: string; rejected?: string; subject: string };
export { diverse } from './diverse.ts';
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const ascending = (a: number, b: number) => a - b;

export function adaptiveIndices(cursor: number, exact: number[]): number[] {
  // Reserve 8 baseline and up to 32 extra examples per subject. The next
  // round skips the whole reservation regardless of how scores change.
  const start = Math.floor(cursor * 160 / 64);
  if (!Number.isSafeInteger(cursor) || cursor < 0 || start + 160 > 64_000_000)
    throw new RangeError('Adaptive curriculum cursor out of range');
  if (exact.length && (exact.length !== 4 || Array.from(exact).some(x => !Number.isInteger(x) || x < 0 || x > 8)))
    throw new RangeError('Expected four exact scores from 0 to 8');

  const weights = exact.length && exact.some(x => x < 8) ? exact.map(x => 8 - x) : [1, 1, 1, 1];
  const total = sum(weights);
  const credit = [0, 0, 0, 0];
  const used = [0, 0, 0, 0];
  const round = Math.floor(cursor / 64);
  const indices: number[] = [];
  for (let i = 0; i < 32; i++) {
    indices.push(start + i);
    // Interleave extra practice in proportion to misses, rotating families
    // so even a subject with only one extra slot sees different tasks.
    for (let s = 0; s < 4; s++) credit[s] += weights[s];
    const subject = credit.indexOf(Math.max(...credit));
    credit[subject] -= total;
    const offset = (3 + round + used[subject]++) % 32;
    indices.push(start + 32 + 4 * offset + (subject - start % 4 + 4) % 4);
  }
  return indices;
}

// Convert one in four examples per subject to a repair. Mutate a single
// threshold or window size in trusted code. The wrong literal must be unique.
export function repair(task: Exercise, index: number): Exercise {
  const literals = [...task.answer.matchAll(/\b\d+\b/g)].filter(m => Number(m[0]) >= 2);
  if (!literals.length) return task;
  const target = literals[Math.floor(index / 4) % literals.length];
  const after = target[0];
  const delta = [-2, -1, 1, 2][Math.floor(index / 32) % 4];
  const changed = Number(after) + delta;
  const before = String(changed < 2 ? Number(after) + 3 : changed);
  if (new RegExp('\\b' + before + '\\b').test(task.answer)) return task;
  const code = task.answer.slice(0, target.index) + before + task.answer.slice(target.index + after.length);
  const spec = task.prompt.replace(/ Return only (code|SQL)\.$/, '');
  return {
    subject: task.subject,
    prompt: spec + '\nThe implementation below has one incorrect integer literal. Fix it. Return only JSON with string fields "before" and "after" for that literal.\n' + code,
    answer: JSON.stringify({ before, after }),
    // A no-op keeps the known faulty literal in place.
    rejected: JSON.stringify({ before, after: before }),
  };
}

// Every 32 consecutive indices cover all subject/family combinations.
// Three base-200 digits encode a permuted serial with a reserved split bit.
// Reference examples use local arithmetic only. Code is always text.
export function curriculum(index: number, validation = false): Exercise {
  if (!Number.isSafeInteger(index) || index < 0 || index >= 64_000_000)
    throw new RangeError('Curriculum index out of range');
  const subject = ['Python', 'JavaScript', 'SQL', 'Algorithms'][index % 4];
  const family = (Math.floor(index / 4) + 3 * (index % 4)) % 8;
  const serial = Math.floor(index / 32);
  const key = 2 * ((serial * 15485863 + 37129 + (index % 32) * 7919) % 4000000) + Number(validation);
  const a = Math.floor(key / 40000) - 100;
  const b = Math.floor(key / 200) % 200 - 100;
  const c = key % 200 - 100;
  // Hold out odd thresholds and window sizes as well as unseen inputs.
  const k = 2 + key % 32;
  const n = 2 + 2 * (Math.floor(key / 32) % 4) + Number(validation);
  const repeats = 2 + Math.floor(key / 128) % 8;
  const xs = [a, b, c, -k, k, 0, -k, b, k + 1, ...Array<number>(repeats).fill(k)];
  const sorted = [...xs].sort(ascending);
  const unique = [...new Set(xs)];
  const frequent = unique.filter(x => xs.filter(y => x === y).length >= n).sort(ascending);
  const balances = xs.map((_, i) => k + sum(xs.slice(0, i + 1)));
  const example = JSON.stringify(xs);

  function fn(name: string, task: string, result: number | number[] | number[][], py: string, js = ''): Exercise {
    const language = subject === 'JavaScript' ? subject : 'Python';
    const signature = name + '(xs)';
    const indent = (body: string, spaces: string) => spaces + body.split('\n').join('\n' + spaces);
    return {
      subject,
      prompt: `Write a complete ${language} function ${signature} for a list of signed integers. Do not mutate the input. ${task} Example: ${name}(${example}) returns ${JSON.stringify(result)}. Return only code.`,
      answer: language === 'Python'
        ? `def ${signature}:\n${indent(py, '    ')}`
        : `function ${signature} {\n${indent(js, '  ')}\n}`,
    };
  }

  if (subject === 'Python' || subject === 'JavaScript') {
    switch (family) {
      case 0:
        return fn('refunds', `Return positive magnitudes of entries at or below -${k}, in order including repeats.`,
          xs.filter(x => x <= -k).map(x => -x),
          `return [-x for x in xs if x <= -${k}]`,
          `return xs.filter(x => x <= -${k}).map(x => -x);`);
      case 1:
        return fn('sensor', `Clip each reading to [-${k}, ${k}] in order.`,
          xs.map(x => x < -k ? -k : Math.min(x, k)),
          `return [max(-${k}, min(x, ${k})) for x in xs]`,
          `return xs.map(x => Math.max(-${k}, Math.min(x, ${k})));`);
      case 2:
        return fn('dispatch', `Return consecutive batches of ${n} parcel IDs, keeping any partial batch.`,
          Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i*n, (i+1)*n)),
          `return [xs[i:i+${n}] for i in range(0, len(xs), ${n})]`,
          `const out = [];
for (let i = 0; i < xs.length; i += ${n}) out.push(xs.slice(i, i + ${n}));
return out;`);
      case 3:
        return fn('quotes', `Return up to ${n} lowest distinct price changes in ascending order.`,
          [...new Set(sorted)].slice(0, n),
          `return sorted(set(xs))[:${n}]`,
          `return [...new Set(xs)].sort((a, b) => a - b).slice(0, ${n});`);
      case 4:
        return fn('alerts', `Return the first ${n} distinct alert codes in first-seen order, or all if fewer.`,
          unique.slice(0, n),
          `return list(dict.fromkeys(xs))[:${n}]`,
          `return [...new Set(xs)].slice(0, ${n});`);
      case 5:
        return fn('ledger', `Starting with ${k} cents, return the balance after each transaction in order.`, balances,
          `balance = ${k}
out = []
for x in xs:
    balance += x
    out.append(balance)
return out`,
          `let balance = ${k};
return xs.map(x => (balance += x));`);
      case 6:
        return fn('time_slots', `Map each minute offset to a slot by dividing by ${k} and rounding down, preserving order.`,
          xs.map(x => Math.floor(x/k)),
          `return [x // ${k} for x in xs]`,
          `return xs.map(x => Math.floor(x / ${k}));`);
      default:
        return fn('retries', `Return sorted distinct job IDs seen at least ${n} times.`, frequent,
          `from collections import Counter
return sorted(x for x, count in Counter(xs).items() if count >= ${n})`,
          `const counts = new Map();
for (const x of xs) counts.set(x, (counts.get(x) || 0) + 1);
return [...counts.keys()].filter(x => counts.get(x) >= ${n}).sort((a, b) => a - b);`);
    }
  }

  if (subject === 'SQL') {
    function query(task: string, values: number[], sql: string): Exercise {
      return {
        subject,
        prompt: `Write one SQLite query for ledger(id INTEGER PRIMARY KEY, cents INTEGER NOT NULL). ${task} Example: for consecutive IDs starting at 1 with cents ${example}, the single output column is ${JSON.stringify(values)}. Return only SQL.`,
        answer: sql + ';',
      };
    }
    switch (family) {
      case 0:
        return query(`List IDs of refunds of at least ${k} cents (negative entries), in ID order.`,
          xs.flatMap((x,i) => x <= -k ? [i+1] : []),
          `SELECT id FROM ledger WHERE cents <= -${k} ORDER BY id`);
      case 1:
        return query(`List up to ${n} largest distinct amounts in descending order.`,
          unique.sort((x,y) => y-x).slice(0,n),
          `SELECT DISTINCT cents FROM ledger ORDER BY cents DESC LIMIT ${n}`);
      case 2:
        return query(`List amounts occurring at least ${n} times, once each in ascending order.`, frequent,
          `SELECT cents FROM ledger GROUP BY cents HAVING COUNT(*) >= ${n} ORDER BY cents`);
      case 3:
        return query(`List balances after each entry in ID order, starting with ${k} cents.`, balances,
          `SELECT ${k} + SUM(cents) OVER (ORDER BY id ROWS UNBOUNDED PRECEDING) FROM ledger ORDER BY id`);
      case 4:
        return query(`List IDs where cents rose by at least ${k} from the preceding row in ID order. Sort by ID.`,
          xs.flatMap((x,i) => i && x-xs[i-1] >= k ? [i+1] : []),
          `WITH changes AS (SELECT id, cents - LAG(cents) OVER (ORDER BY id) AS delta FROM ledger)
SELECT id FROM changes WHERE delta >= ${k} ORDER BY id`);
      case 5:
        return query(`List the earliest ID for each distinct amount within [-${k}, ${k}], sorted by ID.`,
          unique.filter(x => Math.abs(x) <= k).map(x => xs.indexOf(x)+1),
          `SELECT MIN(id) FROM ledger WHERE cents BETWEEN -${k} AND ${k} GROUP BY cents ORDER BY MIN(id)`);
      case 6:
        return query(`List totals of the last ${n} entries ending at each row in ID order, including partial windows.`,
          xs.map((_,i) => sum(xs.slice(Math.max(0,i+1-n),i+1))),
          `SELECT SUM(cents) OVER (ORDER BY id ROWS BETWEEN ${n-1} PRECEDING AND CURRENT ROW) FROM ledger ORDER BY id`);
      default:
        return query(`List up to ${n} IDs with greatest absolute amount, largest magnitude first, breaking ties by smaller ID.`,
          xs.map((_,i) => i+1).sort((i,j) => Math.abs(xs[j-1])-Math.abs(xs[i-1]) || i-j).slice(0,n),
          `SELECT id FROM ledger ORDER BY CASE WHEN cents > 0 THEN -cents ELSE cents END ASC, id LIMIT ${n}`);
    }
  }

  switch (family) {
    case 0:
      return fn('peak_load', `Return the largest total over exactly ${n} consecutive readings, or 0 if too short. Use linear time.`,
        Math.max(...xs.slice(n-1).map((_,i) => sum(xs.slice(i,i+n)))),
        `if len(xs) < ${n}:
    return 0
total = best = sum(xs[:${n}])
for i in range(${n}, len(xs)):
    total += xs[i] - xs[i-${n}]
    best = max(best, total)
return best`);
    case 1:
      return fn('outage', `Return the longest run of readings below ${k}, or 0 if none.`,
        Math.max(...xs.map((_,i) => [...xs.slice(i), k].findIndex(x => x >= k))),
        `best = run = 0
for x in xs:
    run = run + 1 if x < ${k} else 0
    best = max(best, run)
return best`);
    case 2:
      return fn('sessions', `Count sessions after sorting timestamps. A gap greater than ${k} starts another session. Empty input gives 0.`,
        sorted.filter((x,i) => !i || x-sorted[i-1] > k).length,
        `times = sorted(xs)
if not times:
    return 0
return 1 + sum(b - a > ${k} for a, b in zip(times, times[1:]))`);
    case 3:
      return fn('reconcile', `Count nonempty consecutive transaction ranges totaling ${k}. Use expected linear time.`,
        sum(xs.map((_,i) => xs.slice(i).filter((_,j) => sum(xs.slice(i,i+j+1)) === k).length)),
        `seen = {0: 1}
total = count = 0
for x in xs:
    total += x
    count += seen.get(total - ${k}, 0)
    seen[total] = seen.get(total, 0) + 1
return count`);
    case 4:
      return fn('nearby', `Count unordered pairs of different shipment indices with timestamps at most ${k} apart. Use O(n log n) time.`,
        sum(xs.map((x,i) => xs.slice(i+1).filter(y => Math.abs(x-y) <= k).length)),
        `times = sorted(xs)
left = count = 0
for right, t in enumerate(times):
    while t - times[left] > ${k}:
        left += 1
    count += right - left
return count`);
    case 5:
      return fn('dedupe', `Return zero-based indices of events whose ID appeared in the preceding ${n} events, in order. Use expected linear time.`,
        xs.flatMap((x,i) => xs.slice(Math.max(0,i-n),i).includes(x) ? [i] : []),
        `last = {}
out = []
for i, x in enumerate(xs):
    if x in last and i - last[x] <= ${n}:
        out.append(i)
    last[x] = i
return out`);
    case 6:
      return fn('coverage', `Each start time t covers [t, t+${k}). Return the duration covered at least once. Use sorting.`,
        new Set(xs.flatMap(x => Array.from({length:k}, (_,i) => x+i))).size,
        `end = None
total = 0
for t in sorted(xs):
    total += ${k} if end is None else min(${k}, t + ${k} - end)
    end = t + ${k}
return total`);
    default:
      return fn('assign', `Return the ${n} station coordinates closest to ${k}, nearest first. Prefer smaller coordinates on ties, keep duplicates and return all if fewer. Use a bounded heap.`,
        [...xs].sort((x,y) => Math.abs(x-k)-Math.abs(y-k) || x-y).slice(0,n),
        `from heapq import nsmallest
return nsmallest(${n}, xs, key=lambda x: (abs(x - ${k}), x))`);
  }
}
