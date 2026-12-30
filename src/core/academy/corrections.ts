import { diagnosticCases } from './diagnostic.ts';

// Each missed answer earns one turn per cycle. Start with the weakest
// families and give each a turn before repeating one.
export function familyFor(misses: number[], subject: number, round: number): number | undefined {
  if (!Number.isInteger(subject) || subject < 0 || subject >= 4) return undefined;
  const families = Array.from({ length: 8 }, (_, i) => subject * 8 + i)
    .filter(i => misses[i] > 0)
    .sort((a, b) => misses[b] - misses[a]);
  if (!families.length) return undefined;

  let turn = round % families.reduce((sum, i) => sum + misses[i], 0);
  for (let pass = 0; pass < misses[families[0]]; pass++) {
    for (const i of families) {
      if (misses[i] > pass && turn-- === 0) return i;
    }
  }
}

export function correction(seed: number, index: number, family: number): { prompt: string; answer: string } {
  if (!Number.isInteger(family) || family < 0 || family >= 32)
    throw new RangeError('Correction family out of range');
  if (!Number.isInteger(index) || index < 0 || index >= 0xffffffff)
    throw new RangeError('Correction index out of range');

  // An odd stride visits distinct 32-bit seeds. Different seeds can still
  // produce identical rows, so exclude all original inputs across subjects.
  const heldOut = new Set(diagnosticCases(seed).flatMap(task => task.inputs.map(String)));
  const freshSeed = (seed + Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  const task = diagnosticCases(freshSeed)[family];
  const rows = task.inputs.map((xs, i) => ({ xs, answer: task.expected[i] }))
    .filter(({ xs }) => !heldOut.has(String(xs)))
    .slice(0, 4);
  if (rows.length !== 4 || !rows.every(row => Number.isSafeInteger(row.answer)))
    throw new Error('Incomplete correction');

  const prompt = task.instruction +
    '\nSolve separately for each xs. Return only a JSON object with key "answers" containing four integers in input order.\n' +
    rows.map(row => JSON.stringify(row.xs)).join('\n');
  return { prompt, answer: JSON.stringify({ answers: rows.map(row => row.answer) }) };
}
