import {isDeepStrictEqual as same} from 'node:util';
import {revision} from '../embedded/v2/index.mjs';
import {observation} from './diagnostics.mjs';

// Inputs, transformations and observations are public. Keep acceptance data in accept().
function requireValid(ok, message) {
  if (!ok) throw new TypeError(message);
}
function copy(value) {
  const text = JSON.stringify(value);
  requireValid(text && text.length <= 16384, 'Expected a bounded JSON value');
  const parsed = JSON.parse(text);
  requireValid(same(parsed, value), 'Expected lossless JSON');
  return parsed;
}

// Cover boundary combinations first. Greedily favor untested values and argument
// pairs. For very large products sample the interior without expanding the grid.
function select(domains, budget) {
  const sizes = domains.map(d => d.length);
  const total = sizes.reduce((a, b) => a * b, 1);
  const pool = new Map();
  function add(code) {
    const indices = sizes.map(n => {
      const index = code % n;
      code = Math.floor(code / n);
      return index;
    });
    const keys = indices.map((x, i) => i * 32 + x);
    const pairs = [];
    for (let i = 0; i < keys.length; i++)
      for (let j = 0; j < i; j++) pairs.push(keys[i] * 256 + keys[j]);
    pool.set(indices.join(','), {indices, keys, pairs});
  }
  add(0);
  add(total - 1);
  if (total <= 512) {
    for (let i = 0; i < total; i++) add(i);
  } else {
    for (let mask = 0; mask < 2 ** sizes.length; mask++) {
      add(sizes.reduceRight((code, n, i) => code * n + ((mask >> i) & 1 ? n - 1 : 0), 0));
    }
    let state = 4201;
    for (let i = 0; i < 512; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      add(Math.floor(state / 4294967296 * total));
    }
  }
  const seen = new Set(), covered = new Set(), selected = [];
  while (pool.size && selected.length < budget) {
    let best, high = -1;
    for (const [key, item] of pool) {
      let score = 0;
      for (const k of item.keys) if (!seen.has(k)) score += 32;
      for (const k of item.pairs) if (!covered.has(k)) score++;
      if (score > high) { best = key; high = score; }
    }
    const item = pool.get(best);
    pool.delete(best);
    for (const k of item.keys) seen.add(k);
    for (const k of item.pairs) covered.add(k);
    selected.push(item.indices.map((x, i) => domains[i][x]));
  }
  return selected;
}

async function observe(evaluate, units, cases, limits) {
  const signal = limits?.signal;
  if (!signal) return evaluate(units, cases, limits);
  signal.throwIfAborted();
  let cancel;
  const interrupted = new Promise((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, {once:true});
  });
  try {
    return await Promise.race([interrupted, evaluate(units, cases, limits)]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export function createChallenge({domains, oracle, baseline, relations = [], maxCases = 24, evaluate}) {
  requireValid(typeof evaluate === 'function', 'Missing evaluator');
  requireValid(oracle === undefined || typeof oracle === 'function', 'Invalid oracle');
  requireValid(Number.isInteger(maxCases) && maxCases >= 1 && maxCases <= 128, 'Invalid case budget');
  requireValid(Array.isArray(domains) && domains.length >= 1 && domains.length <= 8, 'Invalid domains');
  if (baseline!==undefined) {
    revision(baseline);
    requireValid(!oracle && Object.keys(baseline).length>0,'Choose a reference implementation or an oracle');
    baseline=Object.freeze({...baseline});
  }
  requireValid(Array.isArray(relations) && relations.length <= 4 && (oracle || baseline || relations.length), 'Missing or excessive rules');
  const values = Array.from(domains, d => {
    requireValid(Array.isArray(d) && d.length >= 1 && d.length <= 32, 'Invalid argument domain');
    const items = Array.from(d, x => copy(x));
    return items.filter((x, i) => items.findIndex(y => same(x, y)) === i);
  });
  const ids = new Set();
  for (const {id, kind, transform} of relations) {
    requireValid(typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(id) &&
      !['oracle','preserve'].includes(id) && !ids.has(id) && ['same','different'].includes(kind) &&
      typeof transform === 'function', 'Invalid relation');
    ids.add(id);
  }
  const inputs = [], indexes = new Map(), checks = [], active = new Set();
  function register(args) {
    const key = JSON.stringify(args);
    if (!indexes.has(key)) {
      indexes.set(key, inputs.length);
      inputs.push(args);
    }
    return indexes.get(key);
  }
  const cases = select(values, maxCases);
  for (const [index, sample] of cases.entries()) {
    const args = copy(sample);
    if (oracle) checks.push({id:'challenge/oracle/'+index, a:register(args), expected:copy(oracle(copy(args)))});
    if (baseline) checks.push({id:'challenge/preserve/'+index, a:register(args), preserve:true});
    for (const {id, kind, transform} of relations) {
      const other = copy(transform(copy(args)));
      if (other === null) continue;
      requireValid(Array.isArray(other) && other.length === values.length, 'Invalid transformed arguments');
      if (same(args, other)) continue;
      checks.push({id:'challenge/'+id+'/'+index, a:register(args), b:register(other), kind});
      active.add(id);
    }
  }
  requireValid(checks.length && active.size === ids.size, 'No distinct cases for a relation');
  const hints = [];
  if (oracle) hints.push('Check the first and last values of each argument together and in mixed combinations.');
  if (baseline) hints.push('Preserve existing results on the designated compatibility inputs.');
  for (const {id, kind} of relations) hints.push('Under '+id+', outputs must be '+(kind === 'same' ? 'equal' : 'different')+'.');

  async function checker(units, limits) {
    let reference;
    if (baseline) {
      const cases=checks.filter(c=>c.preserve).map(c=>inputs[c.a]);
      const rows=await observe(evaluate,baseline,structuredClone(cases),limits);
      requireValid(Array.isArray(rows) && rows.length===cases.length,'Incomplete reference evaluation');
      reference=new Map();
      let index=0;
      for (const check of checks) if (check.preserve) {
        const row=rows[index++];
        requireValid(row?.ok===true,'Reference behavior unknown');
        reference.set(check.a,copy(row.value));
      }
    }
    const rows = await observe(evaluate, units, structuredClone(inputs), limits);
    limits?.signal?.throwIfAborted();
    requireValid(Array.isArray(rows) && rows.length === inputs.length, 'Incomplete evaluation');
    const outputs=Array.from(rows,observation);
    const show = x => {
      const s = JSON.stringify(x);
      return s.length <= 768 ? s : s.slice(0, 767).toWellFormed()+'…';
    };
    return checks.map(({id, a, b, kind, expected, preserve}) => {
      if (preserve) expected=reference.get(a);
      const left = outputs[a], right = b === undefined ? {ok:true, value:expected} : outputs[b];
      if (!left.ok || !right.ok) {
        const reason=(!left.ok?left:right).reason;
        return {id, pass:false, detail:'Evaluation failed for '+show(inputs[left.ok ? b : a])+(reason?' — '+reason:'')};
      }
      const pass = same(left.value, right.value) === (kind !== 'different');
      if (pass) return {id, pass};
      const detail = 'Input '+show(inputs[a])+' produced '+show(left.value)+
        (b === undefined ? ', expected '+show(expected) :
          '. Required '+kind+' output for '+show(inputs[b])+', observed '+show(right.value));
      return {id, pass, detail};
    });
  }
  return Object.freeze(Object.assign(checker, {hints:Object.freeze(hints)}));
}
