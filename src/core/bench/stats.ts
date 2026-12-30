// What the numbers of a benchmark allow Atlas to say, and what they do not.
//
// Two setups are compared task by task, because the tasks are the same for both. Tasks both solve, and tasks neither solves, say
// nothing about which one is better. Of the others it is counted how many each side solved alone, and how likely such a split would be
// by chance, if there were no difference at all (the exact sign test, both ways). With several comparisons in one run the bar is
// higher for each of them, because one of many looks good by chance more easily.
export const SETUPS = ['stock', 'runtime', 'adapter', 'both'] as const;
export type Setup = typeof SETUPS[number];
/** better: enough evidence to recommend it. unclear: there may be a difference, but this could be chance. not-used: CodeForge hardly ever stepped in. */
export type Verdict = 'better' | 'worse' | 'unclear' | 'too-small' | 'not-used';
export type Attempt = { task: string; category: string; round: number; setup: Setup; solved: boolean; first: boolean;
  end: 'done' | 'time' | 'words' | 'error'; passed: number; of: number; tokensIn: number; tokensOut: number; ms: number; steps: number;
  cardMb?: number; ramMb: number; cpu: number; runtime: 'none' | 'declined' | 'tried' | 'repaired'; advice?: boolean };
export type Against = { gained: number; lost: number; p: number; verdict: Verdict };
export type Score = { solved: number; firstTry: number; of: number; attempts: number; tokens: number; tokensIn: number; tokensOut: number; seconds: number;
  cardMb: number | null; ramMb: number; cpu: number; errors: number; limits: number; steppedIn: number; repaired: number; byCategory: Record<string, { solved: number; of: number }> };

export const LEAST_TASKS = 20, LEAST_USED = 5, SURE = 0.05;

/** How likely a split at least this uneven is by chance alone. */
export function signTest(a: number, b: number): number {
  const n = a + b; if (!n) return 1;
  let term = 1, sum = 0;                                  // term: n over k
  for (let k = 0; k <= Math.min(a, b); k++) { sum += term; term = term * (n - k) / (k + 1); }
  return Math.min(1, 2 * sum / 2 ** n);
}

/** The tasks a setup has done in every round, each counted once: solved when it was solved more often than not. */
function perTask(all: Attempt[], setup: Setup, rounds: number) {
  const by = new Map<string, Attempt[]>();
  for (const a of all) if (a.setup === setup) by.set(a.task, [...by.get(a.task) ?? [], a]);
  const most = (l: Attempt[], f: (a: Attempt) => boolean) => l.filter(f).length * 2 > l.length;
  return new Map([...by].filter(([, l]) => l.length >= rounds).map(([task, l]) => [task, { category: l[0].category, solved: most(l, a => a.solved), first: most(l, a => a.first), used: l.some(a => a.runtime === 'tried' || a.runtime === 'repaired') }]));
}

export function scoreOf(all: Attempt[], setup: Setup, rounds: number): Score | undefined {
  const mine = all.filter(a => a.setup === setup), tasks = [...perTask(all, setup, rounds).values()]; if (!mine.length) return undefined;
  const mean = (f: (a: Attempt) => number) => mine.reduce((n, a) => n + f(a), 0) / mine.length, count = (f: (a: Attempt) => boolean) => mine.filter(f).length;
  const byCategory: Score['byCategory'] = {}, cards = mine.map(a => a.cardMb).filter(n => n !== undefined);
  for (const t of tasks) { const c = byCategory[t.category] ??= { solved: 0, of: 0 }; c.of++; if (t.solved) c.solved++; }
  return { solved: tasks.filter(t => t.solved).length, firstTry: tasks.filter(t => t.first).length, of: tasks.length, attempts: mine.length,
    tokens: Math.round(mean(a => a.tokensIn + a.tokensOut)), tokensIn: Math.round(mean(a => a.tokensIn)), tokensOut: Math.round(mean(a => a.tokensOut)), seconds: Math.round(mean(a => a.ms) / 100) / 10,
    cardMb: cards.length ? Math.max(...cards) : null, ramMb: Math.max(...mine.map(a => a.ramMb)), cpu: Math.round(mean(a => a.cpu)),
    errors: count(a => a.end === 'error'), limits: count(a => a.end === 'time' || a.end === 'words'), steppedIn: count(a => a.runtime === 'tried' || a.runtime === 'repaired'), repaired: count(a => a.runtime === 'repaired'), byCategory };
}

/** comparisons: how many setups are compared with stock in this run. */
export function compare(all: Attempt[], setup: Exclude<Setup, 'stock'>, rounds: number, comparisons: number): Against & { gainedTasks: string[]; lostTasks: string[]; tasks: number } {
  const stock = perTask(all, 'stock', rounds), it = perTask(all, setup, rounds), both = [...it].filter(([t]) => stock.has(t));
  const gainedTasks = both.filter(([t, x]) => x.solved && !stock.get(t)!.solved).map(([t]) => t), lostTasks = both.filter(([t, x]) => !x.solved && stock.get(t)!.solved).map(([t]) => t);
  const gained = gainedTasks.length, lost = lostTasks.length, p = signTest(gained, lost), sure = p < SURE / Math.max(1, comparisons);
  const verdict: Verdict = both.length < LEAST_TASKS ? 'too-small' : setup === 'runtime' && both.filter(([, x]) => x.used).length < LEAST_USED ? 'not-used' : !sure ? 'unclear' : gained > lost ? 'better' : 'worse';
  return { gained, lost, p, verdict, gainedTasks, lostTasks, tasks: both.length };
}
