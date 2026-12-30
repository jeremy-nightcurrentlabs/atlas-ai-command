// CodeForge Academy v1 features and Workflow alpha.10 variants, adapted for Atlas.
// Copyright (c) 2026 CodeForge contributors. MIT, see LICENSE.
import type { Core } from '../core.ts';
import type { ToolCtx } from '../tools/types.ts';
import { runsOnInternet } from '../brains/types.ts';

function features(args: unknown[]) {
  const v = Array<number>(18).fill(0),
    seen = new Set<string>();
  function visit(x: unknown, depth: number) {
    if (depth > 12 || ++v[0] > 1024) throw new Error('Use smaller examples.');
    v[1] = Math.max(v[1], depth);
    const s = JSON.stringify(x);
    if (seen.has(s)) v[2]++;
    seen.add(s);
    if (Array.isArray(x)) {
      v[3]++;
      v[4] += Number(!x.length);
      v[5] += Number(x.length === 1);
      v[6] = Math.max(v[6], x.length);
      x.forEach((y) => visit(y, depth + 1));
    } else if (x === null) v[7]++;
    else if (typeof x === 'number' && Number.isFinite(x)) {
      v[8]++;
      v[9] += Number(x === 0);
      v[10] += Number(x < 0);
      v[11] += Number(x === 1);
      v[12] += Number(!Number.isInteger(x));
      v[13] = Math.max(v[13], Math.abs(x));
    } else if (typeof x === 'string') {
      v[14]++;
      v[15] += Number(x.trim() !== x || !x.length);
    } else if (typeof x === 'boolean') v[16]++;
    else if (typeof x === 'object') {
      v[17]++;
      Object.values(x).forEach((y) => visit(y, depth + 1));
    } else throw new Error('Use JSON values.');
  }
  args.forEach((x) => visit(x, 0));
  return v.map((x) => Math.log1p(x));
}

const transformations = ['empty', 'singleton', 'repeat', 'reverse', 'neighbors'];
function variants(args: unknown[], allowed: string[]) {
  const [x] = args,
    out: unknown[][] = [];
  if (args.length !== 1) return out;
  if (Array.isArray(x)) {
    if (allowed.includes('empty')) out.push([[]]);
    if (x.length && allowed.includes('singleton')) out.push([[x[0]]]);
    if (x.length && allowed.includes('repeat')) out.push([[x[0], x[0]]]);
    if (allowed.includes('reverse')) out.push([x.toReversed()]);
  }
  if (typeof x === 'number' && Number.isSafeInteger(x) && allowed.includes('neighbors')) {
    for (const n of [x - 1, x + 1]) if (Number.isSafeInteger(n)) out.push([n]);
  }
  return out;
}

export function rank(weights: number[], inputs: unknown[][], allowed: string[] = []) {
  if (
    !Array.isArray(inputs) ||
    !inputs.length ||
    inputs.length > 16 ||
    JSON.stringify(inputs).length > 4096 ||
    !Array.isArray(allowed) ||
    allowed.length > 5 ||
    !allowed.every((s) => transformations.includes(s))
  ) {
    throw new Error('Supply 1 to 16 small argument lists and only supported transformations.');
  }
  const unique = new Map<string, { args: unknown[]; score: number }>();
  for (const input of inputs) {
    if (!Array.isArray(input) || input.length > 16) throw new Error('Each input must be an argument list.');
    for (const args of [input, ...variants(input, allowed)]) {
      const score = features(args).reduce((n, v, i) => n + v * weights[i], 0);
      unique.set(JSON.stringify(args), { args, score });
    }
  }
  return [...unique.values()].sort((a, b) => b.score - a.score).map((x) => x.args);
}

// End-to-end check on a known broken sum that ignores repeated values.
// No model-generated code runs here. This is a wiring check, not an accuracy score.
export function trial(weights: number[]) {
  const cases = rank(weights, [[[3, 1]]], transformations);
  const index = cases.findIndex(([input]) => {
    const sum = (a: number[]) => a.reduce((s, n) => s + n, 0);
    const xs = input as number[];
    return sum(xs) !== sum([...new Set(xs)]);
  });
  if (index < 0) throw new Error('Missing CodeForge case');
  return { cases: cases.length, foundAt: index + 1 };
}

export function installRanking(core: Core, weights: () => number[] | undefined) {
  let uses = 0;
  const available = (ctx: ToolCtx) => {
    if (!ctx.isOwner || ctx.remote || !ctx.workspaceId || !ctx.jobId || !weights()) return false;
    const job = core.jobs.get(ctx.jobId),
      brain = job && core.brains.get(job.brainId);
    return (
      !!job &&
      job.workspaceId === ctx.workspaceId &&
      !job.touchedBy &&
      !!brain &&
      !brain.pool &&
      (brain.managed || brain.usesLocalGpu) &&
      !runsOnInternet(brain)
    );
  };
  core.tools.register({
    name: 'codeforge_inputs',
    title: 'Rank test inputs with CodeForge',
    group: 'Files',
    risk: 'look',
    description:
      'Rank possible test inputs for one function. Supply JSON argument lists without expected results. Allow variations only if valid for this function. Returns suggestions. No code runs.',
    parameters: {
      type: 'object',
      required: ['inputs'],
      properties: {
        inputs: { type: 'array', items: { type: 'array', items: {} }, description: '1 to 16 argument lists for a single function.' },
        variations: { type: 'array', items: { type: 'string', enum: transformations } },
      },
    },
    available,
    async run(args, ctx) {
      if (!available(ctx)) throw new Error('CodeForge ranking is off.');
      const ordered = rank(weights()!, args.inputs, args.variations);
      uses++;
      return (
        'Suggested inputs in priority order. Check validity and expected results against the request. Run the project tests.\n' +
        JSON.stringify(ordered.slice(0, 6))
      );
    },
  });
  return () => uses;
}
