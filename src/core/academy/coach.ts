// CodeForge Academy 1. Only input features and past grading outcomes are needed.
// No user program, prompt, file path, training answer or model server enters this loop.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

import { trial } from './codeforge.ts';
import { capabilities, worker, validAdapter, type Mode, type Task, type Adapter } from './worker.ts';

type Split = 'train' | 'validation' | 'test';
type Group = [string, number[][]];
type Lessons = {
  digest: string;
  counts: Record<Split, number>;
  total: number;
  families: Record<string, { title: string; split: Split; count: number }>;
  examples: { title: string; issue: string; example: { args: unknown[]; expected: unknown } }[];
  projected: Group[];
};
type Score = { hits: number; total: number; random: number; missedFamilies: string[] };
type Saved = {
  mode?: Mode;
  ms?: number;
  check?: ReturnType<typeof trial>;
  at: number;
  pairs: number;
  score: Score;
  validation: Score;
  weights: number[];
  digest: string;
};
type Stage = 'idle' | 'training' | 'paused' | 'done' | 'stopped' | 'failed';
const passes = 60;
const dimensions = 18;
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

function validScore(score: Score, total: number) {
  return (
    score?.total === total &&
    Number.isInteger(score.hits) &&
    score.hits >= 0 &&
    score.hits <= total &&
    Number.isFinite(score.random) &&
    Array.isArray(score.missedFamilies) &&
    score.missedFamilies.every((s) => typeof s === 'string')
  );
}

function load(): Lessons {
  const file = JSON.parse(readFileSync(new URL('lessons.json', import.meta.url), 'utf8'));
  const bytes = gunzipSync(Buffer.from(file.body.join(''), 'base64'), { maxOutputLength: 8_000_000 });
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) throw new Error('Invalid Academy data');
  const data: Lessons = JSON.parse(bytes.toString('utf8'));
  const totals = { train: 0, validation: 0, test: 0 };
  for (const [family, rows] of data.projected) {
    const split = data.families[family].split;
    totals[split]++;
    if (!rows.length) throw new Error('Missing examples');
    for (const row of rows) {
      if (row.length !== dimensions + 2 || ![0, 1].includes(row[0]) || !row.every((n) => Number.isSafeInteger(n) && n >= 0))
        throw new Error('Invalid input');
      for (let i = 2; i < row.length; i++) row[i] = Math.log1p(row[i]);
    }
  }
  if (data.total !== data.projected.length || !Object.entries(totals).every(([s, n]) => n > 0 && data.counts[s as Split] === n))
    throw new Error('Incomplete curriculum');
  return data;
}

function assess(data: Lessons, weights: number[], split: 'test' | 'validation'): Score {
  let hits = 0,
    total = 0,
    random = 0;
  const byFamily = new Map<string, number>();
  for (const [family, rows] of data.projected) {
    if (data.families[family].split !== split) continue;
    const best = rows
      .map((r) => ({ score: dot(weights, r.slice(2)), tie: r[1], hit: r[0] }))
      .sort((a, b) => b.score - a.score || a.tie - b.tie)[0];
    total++;
    hits += best.hit;
    random += rows.filter((r) => r[0]).length / rows.length;
    byFamily.set(family, (byFamily.get(family) || 0) + best.hit);
  }
  return {
    hits,
    total,
    random: Math.round(random * 100) / 100,
    missedFamilies: [...byFamily].filter(([, n]) => !n).map(([id]) => data.families[id].title),
  };
}

export class Coach {
  private data: Lessons;
  private stage: Stage = 'idle';
  private history: Saved[];
  private save: (records: Saved[]) => void;
  private weights: number[] = [];
  private samples: number[][] = [];
  private step = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private allowed: () => boolean;
  private closed = false;

  private dir = '';
  private task: Task = 'selector';
  private phase: 'selector' | 'adapter' = 'selector';
  private mode: Mode = 'cpu';
  private started = 0;
  private pausedAt = 0;
  private comparison: { mode: Mode; selector: number; adapter: number }[] = [];
  private process?: ReturnType<typeof worker>;
  private deferred?: () => void;
  private adapters: Adapter[] = [];
  private saveAdapters?: (records: Adapter[]) => void;

  constructor(
    previous: Saved[],
    save: (records: Saved[]) => void,
    allowed: () => boolean,
    options?: { dir: string; adapters: Adapter[]; save: (records: Adapter[]) => void },
  ) {
    if (options) {
      this.dir = options.dir;
      this.saveAdapters = options.save;
      if (Array.isArray(options.adapters)) this.adapters = options.adapters.filter(validAdapter).slice(0, 8);
    }
    this.data = load();
    // A damaged or older checkpoint must not keep the owner from starting a fresh run.
    this.history = Array.isArray(previous)
      ? previous
          .filter(
            (r) =>
              r?.digest === this.data.digest &&
              Number.isSafeInteger(r.at) &&
              Number.isSafeInteger(r.pairs) &&
              Array.isArray(r.weights) &&
              r.weights.length === dimensions &&
              r.weights.every(Number.isFinite) &&
              validScore(r.score, this.data.counts.test) &&
              validScore(r.validation, this.data.counts.validation),
          )
          .slice(0, 8)
      : [];
    this.save = save;
    this.allowed = allowed;
  }

  latest() {
    return this.history[0]?.weights;
  }

  publishNight(row: Adapter) {
    if (!row.night || !validAdapter(row)) throw new Error('Invalid overnight adapter.');
    const next = [row, ...this.adapters.filter(a => a.sha256 !== row.sha256)].slice(0,8);
    this.saveAdapters!(next);
    this.adapters = next;
  }

  view() {
    const { counts, total, families, examples } = this.data;
    return {
      counts,
      total,
      families: Object.keys(families).length,
      examples,
      mode: this.mode,
      phase: this.phase,
      task: this.task,
      adapters: this.adapters,
      comparison: this.comparison,
      devices: this.dir ? capabilities(this.dir) : { cuda: false, adapter: false },
      stage: this.stage,
      step: this.step,
      passes: this.phase === 'selector' ? passes : 43,
      available: !this.closed && this.allowed(),
      history: this.history.map(({ at, pairs, score, validation, mode, ms, check }) => ({
        at,
        pairs,
        score,
        validation,
        mode: mode ?? 'cpu',
        ms,
        check,
      })),
    };
  }

  start(mode: Mode = 'cpu', task: Task = 'selector') {
    if (this.closed || !this.allowed() || this.stage === 'training' || this.stage === 'paused') return false;
    const devices = this.view().devices;
    if (((mode !== 'cpu' || task === 'compare') && !devices.cuda) || (task !== 'selector' && !devices.adapter)) return false;
    this.comparison = [];
    this.task = task;
    this.begin(task === 'compare' ? 'cpu' : mode);
    return true;
  }

  private begin(mode: Mode) {
    const task = this.task;
    this.mode = mode;
    this.phase = task === 'adapter' ? 'adapter' : 'selector';
    this.started = Date.now();
    this.step = 0;
    this.stage = 'training';
    if (task === 'adapter') {
      this.launch();
      return;
    }
    this.samples = [];
    this.weights = Array(dimensions).fill(0);
    for (const [family, rows] of this.data.projected) {
      if (this.data.families[family].split !== 'train') continue;
      const misses = rows.filter((r) => !r[0]);
      for (const hit of rows.filter((r) => r[0]))
        for (const miss of misses) {
          this.samples.push(hit.slice(2).map((v, i) => v - miss[i + 2]));
        }
    }
    if (!this.samples.length) {
      this.stage = 'failed';
      return;
    }
    if (mode === 'cpu') this.schedule();
    else this.launch();
  }

  private launch() {
    this.step = 0;
    if (this.phase === 'adapter') this.started = Date.now();
    try {
      const run = worker(this.dir, this.mode, this.phase === 'selector' ? this.samples : null, (n) => {
        if (this.process !== run) return;
        if (!this.allowed()) this.pause();
        this.step = n;
      });
      this.process = run;
      run.result
        .then(({ weights, adapter }) => {
          if (this.process !== run) return;
          this.process = undefined;
          const finish = () => {
            try {
              if (weights) {
                this.weights = weights;
                this.finishSelector();
              } else if (adapter) {
                adapter.ms = Math.max(0, Date.now() - this.started);
                const next = [adapter, ...this.adapters].slice(0, 8);
                this.saveAdapters!(next);
                this.adapters = next;
                this.step = 43;
                if (this.task === 'compare') {
                  this.comparison.push({ mode: this.mode, selector: this.history[0].ms!, adapter: adapter.ms });
                  if (this.mode !== 'hybrid') {
                    this.begin(this.mode === 'cpu' ? 'rtx' : 'hybrid');
                    return;
                  }
                }
                this.stage = 'done';
              }
            } catch {
              this.stage = 'failed';
            }
          };
          if (!this.allowed()) this.pause();
          if (this.stage === 'paused') this.deferred = finish;
          else finish();
        })
        .catch(() => {
          if (this.process !== run) return;
          this.process = undefined;
          this.samples = [];
          this.stage = 'failed';
        });
    } catch {
      this.stage = 'failed';
    }
  }

  private finishSelector() {
    this.step = passes;
    if (!this.weights.every(Number.isFinite)) throw new Error('Invalid weights');
    const at = Date.now();
    const result: Saved = {
      at,
      mode: this.mode,
      ms: at - this.started,
      check: trial(this.weights),
      digest: this.data.digest,
      pairs: this.samples.length,
      weights: this.weights.slice(),
      validation: assess(this.data, this.weights, 'validation'),
      score: assess(this.data, this.weights, 'test'),
    };
    const next = [result, ...this.history].slice(0, 8);
    this.save(next);
    this.history = next;
    this.samples = [];
    if (this.task === 'all' || this.task === 'compare') {
      this.phase = 'adapter';
      this.launch();
    } else this.stage = 'done';
  }

  pause() {
    if (this.stage !== 'training') return false;
    clearTimeout(this.timer);
    this.process?.pause();
    this.pausedAt = Date.now();
    this.stage = 'paused';
    return true;
  }

  resume() {
    if (this.closed || this.stage !== 'paused' || !this.allowed()) return false;
    this.started += Date.now() - this.pausedAt;
    this.stage = 'training';
    if (this.deferred) {
      const finish = this.deferred;
      this.deferred = undefined;
      finish();
    } else if (this.process) this.process.resume();
    else this.schedule();
    return true;
  }

  stop() {
    if (this.stage !== 'training' && this.stage !== 'paused') return false;
    clearTimeout(this.timer);
    this.stage = 'stopped';
    this.process?.stop();
    this.process = undefined;
    this.deferred = undefined;
    this.samples = [];
    this.weights = [];
    return true;
  }

  close() {
    this.closed = true;
    this.stop();
  }

  private schedule() {
    // Yield between passes so the owner switch and normal jobs keep priority.
    this.timer = setTimeout(() => {
      if (this.closed || this.stage !== 'training') return;
      try {
        if (!this.allowed()) {
          this.pause();
          return;
        }
        const grad: number[] = Array(dimensions).fill(0);
        for (const x of this.samples) {
          const p = 1 / (1 + Math.exp(dot(this.weights, x)));
          for (let i = 0; i < dimensions; i++) grad[i] += x[i] * p;
        }
        for (let i = 0; i < dimensions; i++) this.weights[i] += 0.35 * (grad[i] / this.samples.length - 0.01 * this.weights[i]);
        this.step++;
        if (this.step < passes) {
          this.schedule();
          return;
        }
        this.finishSelector();
      } catch {
        this.stage = 'failed';
        this.samples = [];
      }
    }, 1);
  }
}
