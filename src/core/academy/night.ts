import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, randomInt, createHash } from 'node:crypto';
import { BuiltinTextBrain } from '../brains/adapters.ts';
import { readParts } from '../engines/gguf.ts';
import { modelMark } from '../adapters.ts';
import type { Core } from '../core.ts';
import type { Coach } from './coach.ts';
import { capabilities, validAdapter, type Adapter } from './worker.ts';
import { checkedFile, features, nightWorker, verifyBase } from './night-worker.ts';

import { attempts, tune, type Tuning } from './deep.ts';
import { goals, topics, subjectsFor, plan, isGoal, type Goal } from './goals.ts';
import { practiceFeedback,feedbackTopics,type Feedback } from './feedback.ts';
import { labPlan, labValidation, usesWebLabs } from './labs.ts';
import type { WebReport } from './web-assessment.ts';
import { goalValidation, practicePlan, skillPrompts } from './transfer.ts';
import { boundaryLesson } from './boundaries.ts';
import { correction, familyFor } from './corrections.ts';
import { adaptiveIndices } from './curriculum.ts';
import { beats, due, focus, interval, patience, preservesPractice, probe, replies, selectionReason, updateSelection, type Probe } from './probes.ts';
import { probeAnswer, verifyLoaded } from '../parts/benchmarks.ts';

const ID = 'academy-night',
  key = 'academy.overnight.v1',
  minute = 60000;
const reserve = 30 * minute;
export function nightTimers(end: number, finish: () => void, stop: () => void) {
  const remaining = Math.max(0, end - Date.now());
  const limit = setTimeout(stop, remaining);
  const cutoff = setTimeout(finish, Math.max(0, remaining - reserve));
  return () => {
    clearTimeout(limit);
    clearTimeout(cutoff);
  };
}
// Leave space for CUDA buffers plus the host-side FP32 output matrix and batches.
class TrainingBrain extends BuiltinTextBrain {
  override engineSpec(...args: Parameters<BuiltinTextBrain['engineSpec']>) {
    const [env, room, wide] = args;
    return super.engineSpec(env, room ? { ...room, keepFreeMb: room.keepFreeMb + 768, ramFreeMb: Math.max(0,room.ramFreeMb - 3072) } : room, wide);
  }
}
type Feature = Awaited<ReturnType<Awaited<ReturnType<typeof features>>>>;
type RoundCache = {validation?: Feature[]};
type SubjectScore = { loss: number; exact: number };
type Subjects = Record<'base' | 'previous' | 'candidate', SubjectScore[]>;
export const subjects = ['Python', 'JavaScript', 'SQL', 'Algorithms'];

// Eight checks per general subject and four per goal. Enforce the original as
// well as the current champion so small regressions cannot compound unnoticed.
export function regressions(scores: Subjects, extra:string[] = [], transfer=false) {
  const names = [...subjects,...extra];
  for (const group of [scores?.base, scores?.previous, scores?.candidate]) {
    if (!Array.isArray(group) || group.length !== names.length ||
      !Array.from(group).every((s,i) => s && Number.isFinite(s.loss) && s.loss >= 0 &&
        Number.isInteger(s.exact) && s.exact >= 0 && s.exact <= (i<4 ? 8 : 4)))
      throw new Error('The worker did not return complete subject scores.');
  }
  const blocked = names.filter((_, i) => {
    const candidate = scores.candidate[i];
    return [scores.base[i], scores.previous[i]].some(ref =>
      candidate.exact < ref.exact || candidate.loss > ref.loss + 0.005);
  });
  if (transfer && extra.length) {
    const sum = (rows:SubjectScore[])=>rows.reduce((n,r)=>n+r.loss,0);
    if (sum(scores.candidate.slice(4)) > sum(scores.previous.slice(4))) blocked.push('Training goal');
    if (sum(scores.candidate.slice(0,4)) > sum(scores.previous.slice(0,4))) blocked.push('General coding');
  }
  return blocked;
}

type State = {
  curriculum?: 2;
  varied?: boolean;
  goal?: Goal;
  balancedPractice?: boolean;
  practical?: boolean;
  transfer?: boolean;
  restarts?: number;
  preferences?: number;
  calibrated?: number;
  skippedReviews?: number;
  feedback?: Feedback[];
  reviewing?: boolean;
  replays?: number;
  selectionNote?: string;
  layerCheck?: Probe;
  web?: WebReport;
  webNote?: string;
  topicMix?: Record<string,number>;
  corrections?: number;
  tuning?: Tuning;
  tuningStarted?: boolean;
  finalCheckNote?: string;
  probeSeed?: number;
  checks?: Probe[];
  selected?: { score: Probe; row: Adapter; subjects?: Subjects };
  stale?: number;
  rejectedInRow?: number;
  early?: string;
  mix?: number[];
  protectedRounds?: number;
  reducedSteps?: number;
  blocked?: string[];
  subjects?: Subjects;
  id: string;
  started: number;
  end: number;
  hours: number;
  brainId: string;
  name: string;
  card: string;
  phase: 'checking' | 'loading' | 'validation' | 'training' | 'fitting' | 'probing' | 'tuning' | 'grading' | 'paused' | 'done' | 'failed' | 'stopped';
  progress: number;
  examples: number;
  tokens: number;
  rounds: number;
  kept: number;
  rejected: number;
  cursor: number;
  validation: number;
  seed?: string;
  best?: Adapter;
  startLoss?: number;
  bestLoss?: number;
  lastLoss?: number;
  message: string;
  ended?: number;
  grading?: boolean;
  grade?: { constrained?: boolean; stock: number; adapter: number; tasks: number; verdict: string; gained: number; lost: number };
};
const terminal = (s: State) => ['done', 'stopped', 'failed', 'paused'].includes(s.phase);
export const improves = (row: Adapter, previous: number, best?: number) =>
  validAdapter(row) && row.after + 1e-5 < Math.min(previous, best ?? Infinity) && row.gpu > 0 && row.cpu === 0 && row.card.includes('RTX');

export class Night {
  private core: Core;
  private dir: string;
  private coach: () => Coach;
  private state?: State;
  private work?: Promise<void>;
  private cancel?: AbortController;
  private intent = '';
  private ticket = '';
  private trial?: BuiltinTextBrain;
  constructor(core: Core, dir: string, coach: () => Coach) {
    this.core = core;
    this.dir = dir;
    this.coach = coach;
    const s = core.store.getSetting<State | null>(key, null);
    if (s && typeof s === 'object' && Number.isSafeInteger(s.end)) {
      this.state = s;
      if (!terminal(s)) this.complete('paused', 'Atlas was interrupted. Resume from the last saved round.');
    }
  }
  brain = () => this.trial;
  busy = () => !!this.work;
  private model() {
    return this.core.brains.list().find((b) => {
      const c = b.row.config;
      if (b.row.kind !== 'builtin-text' || b.pool || c.engineCmd || c.extraArgs?.length || typeof c.modelPath !== 'string') return false;
      try {
        return fs.statSync(c.modelPath).size === 37308182816;
      } catch {
        return false;
      }
    });
  }
  view() {
    const m = this.model();
    return {
      model: m?.row.name,
      goals, topics,
      validationCount: 32 + (this.state?.balancedPractice ? subjectsFor(this.state.goal).length*4 : 0),
      probeReplies: replies + subjectsFor(this.state?.goal).length * 2 * (this.state?.balancedPractice ? skillPrompts : 1),
      feedbackReplies: this.state?.transfer ? feedbackTopics(this.state.goal).length : 0,
      layerReplies: attempts,
      gradingAnswers: this.core.parts.benchmarks?.answers ?? 120,
      webAnswers: this.core.parts.benchmarks?.webAnswers,
      busy: this.busy(),
      stopping: !!this.intent && this.busy(),
      run: this.state,
      previous: this.core.store.getSetting<State[]>('academy.mornings', []),
    };
  }
  private save() {
    this.core.store.setSetting(key, this.state!);
  }
  private complete(phase: State['phase'], message: string) {
    const s = this.state!;
    s.phase = phase;
    s.message = message;
    s.ended = Date.now();
    this.save();
    this.core.parts.phones?.trained?.(s.id, phase);       // the owner's phone hears of it
  }
  stop(intent = 'stop') {
    if (this.work) {
      if (this.intent !== 'stop') this.intent = intent;
      this.cancel?.abort();
      this.core.governor.cancel(this.ticket);
    } else if (intent === 'stop' && this.state?.phase === 'paused') this.complete('stopped', 'Stopped. Saved rounds are safe.');
  }
  async close() {
    this.stop('pause');
    await this.work;
  }
  start(hours: number, resume = false, goal:Goal = 'fullstack') {
    if (!resume && !isGoal(goal)) throw new Error('Choose a training goal.');
    const m = this.model(),
      prior = this.state,
      now = Date.now();
    if (this.work || this.core.jobs.closing || this.core.ownerSwitch.state !== 'open')
      throw new Error('Open the owner switch and finish the current run first.');
    if (!m || !capabilities(this.dir).cuda) throw new Error('Overnight training needs local Qwen4 35B Q4_K_M, Python and the CUDA engine.');
    if (resume) {
      if (!prior || !['paused', 'failed'].includes(prior.phase) || prior.brainId !== m.row.id || prior.end <= now)
        throw new Error('This run has expired. Start a fresh night from the original model.');
      prior.phase = 'checking';
      prior.message = '';
      delete prior.ended;
    } else {
      if (![2, 4, 8, 12].includes(hours)) throw new Error('Choose 2, 4, 8 or 12 hours.');
      if (prior)
        this.core.store.setSetting('academy.mornings', [prior, ...this.core.store.getSetting<State[]>('academy.mornings', [])].slice(0, 7));
      this.state = {
        curriculum: 2,
        varied: true,
        balancedPractice: true,
        practical: usesWebLabs(goal),
        transfer: usesWebLabs(goal),
        goal,
        corrections: 0,
        probeSeed: randomInt(2 ** 32),
        checks: [],
        protectedRounds: 0,
        id: randomUUID(),
        started: now,
        end: now + hours * 60 * minute,
        hours,
        brainId: m.row.id,
        name: m.row.name,
        card: '',
        phase: 'checking',
        progress: 0,
        examples: 0,
        tokens: 0,
        rounds: 0,
        kept: 0,
        rejected: 0,
        cursor: prior?.cursor ?? 0,
        validation: prior ? prior.validation + 32 : 0,
        message: '',
      };
    }
    this.intent = '';
    this.save();
    this.work = this.run(this.state!)
      .catch((e) => {
        const why = this.intent;
        this.complete(
          why === 'pause' ? 'paused' : why === 'stop' ? 'stopped' : why === 'deadline' ? 'done' : 'failed',
          why === 'pause'
            ? 'Paused at the last saved round. The original end time still applies.'
            : why === 'stop'
              ? 'Stopped. Completed rounds were kept.'
              : why === 'deadline'
                ? 'Time limit reached. No partial grade was saved.'
                : String(e.message ?? e).slice(0, 320),
        );
      })
      .finally(() => {
        this.cancel = undefined;
        this.work = undefined;
        this.intent = '';
      });
  }

  private async engine(config: Record<string, any>, signal: AbortSignal, use: (url: string) => Promise<void>) {
    const g = this.core.governor;
    this.ticket = randomUUID();
    const Brain = config.extraArgs ? TrainingBrain : BuiltinTextBrain;
    this.trial = new Brain({ id: ID, name: 'Academy overnight', kind: 'builtin-text', config });
    let grant;
    try {
      signal.throwIfAborted();
      grant = await g.acquire({ id: this.ticket, brainId: ID, userId: 'owner', priority: -5 });
      signal.throwIfAborted();
      if (!grant.engineUrl || new URL(grant.engineUrl).hostname !== '127.0.0.1') throw new Error('A local Qwen4 engine is required.');
      await use(grant.engineUrl);
    } finally {
      grant?.release();
      await g.unload(ID, 'overnight stage ended');
      this.trial = undefined;
    }
  }

  private async train(s: State, model: string, offset: number, url: string, signal: AbortSignal, cache:RoundCache) {
    const worker = nightWorker(this.dir, model, offset, signal);
    try {
      const ready = await worker.next();
      if (!ready.ready || !ready.card.includes('RTX')) throw new Error('An NVIDIA RTX card is required.');
      s.card = ready.card;
      const extract = await features(url, signal, s.curriculum === 2, s.varied, s.transfer);
      const goalTopics = s.balancedPractice ? subjectsFor(s.goal) : [];
      let count = 0;
      const collect = async (start: number, validation: boolean) => {
        s.phase = validation ? 'validation' : 'training';
        s.progress = 0;
        const rows:Feature[] = [];
        const indices = !validation && s.probeSeed !== undefined
          ? adaptiveIndices(start, focus(s.subjects?.candidate.slice(0,4).map(x => x.exact) ?? [], s.checks?.at(-1)))
          : undefined;
        const lessons = validation ? [] : s.practical
          ? labPlan(s.goal,start,s.checks?.at(-1)?.skills,s.transfer,s.feedback) : s.balancedPractice
          ? practicePlan(s.goal,start,s.checks?.at(-1)?.skills) : plan(s.goal,start);
        const general = 64 - lessons.length;
        if (indices) {
          s.mix = subjects.map((_,j) => indices.slice(0,general).filter(n => n % 4 === j).length);
          if (lessons.length) s.topicMix = Object.fromEntries(subjectsFor(s.goal).map(t=>[t,lessons.filter(l=>l.topic===t).length]));
        }
        const seen = [0,0,0,0];
        const misses = s.checks?.at(-1)?.misses;
        for (let i = 0; i < (validation ? 32 : 64); i++) {
          signal.throwIfAborted();
          if (i >= general) {
            rows.push(await extract(start+i,false,false,lessons[i-general]));
            s.progress = i+1;
            continue;
          }
          const index = indices?.[i] ?? start + i;
          const ordinal = seen[index % 4]++;
          // One boundary exercise per subject in new runs. Keep the
          // validation split and all correction slots untouched.
          if (indices && s.goal && ordinal === 2) {
            rows.push(await extract(index,false,false,boundaryLesson(index%4,Math.floor(start/64))));
            s.progress = i+1;
            continue;
          }
          const fix = !!indices && (ordinal + s.rounds) % 4 === 0;
          // Keep core practice for every subject before adding corrections.
          const family = indices && s.varied && misses && ordinal >= general / 8 && ordinal % 4 === 1
            ? familyFor(misses, index % 4, s.rounds + Math.floor(ordinal / 4)) : undefined;
          const extra = family === undefined ? undefined : correction(s.probeSeed!,index,family);
          if (extra) count++;
          rows.push(await extract(index, validation, fix, extra));
          s.progress = i + 1;
        }
        if (validation && goalTopics.length) {
          const validationTasks = s.practical ? labValidation : goalValidation;
          for (const task of validationTasks(s.goal,s.probeSeed!)) {
            signal.throwIfAborted();
            rows.push(await extract(start+rows.length,true,false,task));
            s.progress = rows.length;
          }
        }
        return rows;
      };
      // Practice reloads the same frozen model after every probe. Reuse its
      // immutable validation vectors in this run only. Never persist them.
      let validation:Feature[]|undefined = cache.validation ?? await collect(s.validation,true);
      if (s.practical && validation.reduce((bytes,r)=>bytes+r.x.length,0) <= 48*1024**2) {
        cache.validation = validation;
      }
      while (true) {
        const started = Date.now();
        count = 0;
        const batch = await collect(s.cursor, false);
        s.phase = 'fitting';
        const digest = s.best?.sha256 ?? s.seed;
        const out = await worker.next({
          validation,
          batch,
          start: digest ? checkedFile(this.dir, digest) : null,
          seed: 4201 + s.cursor,
          balanced: !!s.balancedPractice,
          topicCount: goalTopics.length,
          contrast: !!s.transfer,
          rate: 0.0015 / Math.sqrt(1 + s.kept / 12) * (s.transfer ? .7 ** (s.stale ?? 0) : 1),
        });
        signal.throwIfAborted();
        validation = undefined;
        if (
          ![out.previous, out.before, out.after, out.initial, out.final].every(Number.isFinite) ||
          out.tokens !== batch.reduce((n, r) => n + r.labels.length, 0)
        )
          throw new Error('The training worker returned invalid scores.');
        if (s.transfer && out.preferences !== batch.reduce((n,r)=>n+Number(!!r.choice)+Number(!!r.second),0))
          throw new Error('The trainer did not process all paired repairs.');
        if (s.transfer && out.calibrated !== batch.filter(r=>r.baselineGap!==undefined).length)
          throw new Error('The trainer did not use all measured repair scores.');
        const bytes = fs.readFileSync(worker.temp);
        if (
          bytes.length > 8 * 1024 ** 2 ||
          bytes.toString('ascii', 0, 4) !== 'GGUF' ||
          createHash('sha256').update(bytes).digest('hex') !== out.sha256
        )
          throw new Error('The checkpoint failed verification.');
        const { subjects: scores, ...measurements } = out;
        const blocked = s.curriculum === 2 ? regressions(scores,goalTopics.map(t=>topics[t]),s.transfer) : [];
        const row: Adapter = {
          ...measurements,
          mode: 'rtx',
          night: true,
          file: 'qwen4-' + out.sha256 + '.gguf',
          at: Date.now(),
          ms: Date.now() - started,
        };
        s.startLoss ??= out.previous;
        s.bestLoss ??= out.previous;
        s.lastLoss = row.after;
        s.blocked = blocked;
        if (blocked.length) s.protectedRounds = (s.protectedRounds ?? 0) + 1;
        if (!blocked.length && improves(row, out.previous, s.bestLoss)) {
          const dest = path.join(this.dir, row.file);
          if (!fs.existsSync(dest)) fs.renameSync(worker.temp, dest);
          else checkedFile(this.dir, row.sha256);
          this.coach().publishNight(row);
          s.best = row;
          if (s.curriculum === 2) s.subjects = scores;
          s.bestLoss = row.after;
          s.kept++;
          if (s.balancedPractice && (row.stepFraction ?? 1) < 1) s.reducedSteps = (s.reducedSteps ?? 0) + 1;
          s.rejectedInRow = 0;
        } else {
          s.rejected++;
          s.rejectedInRow = (s.rejectedInRow ?? 0) + 1;
        }
        fs.rmSync(worker.temp, { force: true });
        if (s.transfer) {
          s.preferences = (s.preferences ?? 0) + out.preferences;
          s.calibrated = (s.calibrated ?? 0) + out.calibrated;
          s.replays = (s.replays ?? 0) + (s.feedback?.length ?? 0);
          delete s.feedback;
        }
        s.rounds++;
        s.examples += 64;
        if (s.varied) s.corrections = (s.corrections ?? 0) + count;
        s.cursor += 64;
        s.tokens += row.tokens;
        this.save();
        if (s.probeSeed !== undefined && ((s.best && due(s.rounds, s.checks?.at(-1), s.varied, s.transfer)) || (s.rejectedInRow ?? 0) >= interval)) return;
      }
    } finally {
      await worker.close();
    }
  }

  private async run(s: State) {
    let finishing = false;
    const clearTimers = nightTimers(
      s.end,
      () => {
        if (!s.grading && s.phase !== 'tuning' && s.phase !== 'checking' && !finishing && !this.intent) this.stop('finish');
      },
      () => this.stop('deadline'),
    );
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const b = this.core.brains.get(s.brainId)!;
      const model = b.row.config.modelPath;
      const check = (this.cancel = new AbortController());
      await this.core.safety.allowBrain(b);
      const gpu = await this.core.gpu.measure(true);
      const backend = this.core.store.getSetting<string>('engine.llama.backend', 'auto');
      if (
        gpu.kind !== 'nvidia' ||
        !gpu.name.includes('RTX') ||
        !['auto', 'cuda'].includes(backend) ||
        !(await this.core.engineInfo()).text.backends.some((x: any) => x.backend === 'cuda' && x.installed)
      )
        throw new Error('Choose the CUDA text engine and check your RTX card.');
      s.card = gpu.name;
      if (s.seed) checkedFile(this.dir, s.seed);
      await verifyBase(model, check.signal);
      const head = readParts(model).parts.find((x) => x.name === 'output.weight');
      if (head?.kind !== 'Q8_0' || head.dims.join() !== '2048,248320') throw new Error('Unsupported Qwen4 output matrix.');
      const mark = modelMark(model);
      const config = {
        ...b.row.config,
        modelPath: model,
        ctx: 4096,
        mmprojPath: undefined,
        thinking: false,
        loraPath: undefined,
        lora: undefined,
      };
      const cache:RoundCache = {};
      const measure = async (row: Adapter, seed: number, signal: AbortSignal, learn=false) => {
        let measured: Probe | undefined;
        const file = checkedFile(this.dir, row.sha256);
        s.phase = 'probing';
        s.reviewing = false;
        s.progress = 0;
        await this.engine({ ...config, loraPath: file }, signal, async url => {
          await verifyLoaded(url, file, signal);
          const score = await probe(seed, s.rounds,
            (prompt, scale) => probeAnswer(url, prompt, scale, signal),
            signal, n => { s.progress = n; }, s.goal, s.balancedPractice, s.practical, s.transfer);
          let feedback: Feedback[]|undefined;
          if (learn && s.transfer && !finishing &&
              ((s.stale ?? 0) + 1 < patience || beats(score,s.selected?.score))) {
            s.reviewing = true;
            s.progress = 0;
            try {
              feedback = await practiceFeedback(s.goal,s.cursor,async prompt=>{
                const pick = await probeAnswer(url,prompt,1,signal,true);
                s.progress++;
                return pick;
              },signal,(prompt,good,bad)=>this.core.parts.benchmarks.repairGap(url,prompt,good,bad,signal));
            } catch {
              // The optional exercise must never discard a completed check.
              // Cancellation and verification of both files still apply.
              signal.throwIfAborted();
              s.skippedReviews = (s.skippedReviews ?? 0) + 1;
            } finally {
              s.reviewing = false;
            }
          }
          signal.throwIfAborted();
          await verifyLoaded(url,file,signal);
          checkedFile(this.dir, row.sha256);
          if (modelMark(model) !== mark) throw new Error('The base model changed during a practice check.');
          s.reviewing = false;
          measured = score;
          if (learn) s.feedback = feedback;
        });
        signal.throwIfAborted();
        if (!measured) throw new Error('Missing checkpoint comparison.');
        return measured;
      };
      const checkCandidate = async (row:Adapter,seed:number,signal:AbortSignal) => {
        const score = await measure(row,seed,signal,true);
        s.selectionNote = selectionReason(score,s.selected?.score);
        (s.checks ??= []).push(score);
        Object.assign(s, updateSelection(s.selected, { score, row, subjects: s.subjects }, s.stale));
        // A lower teacher-forced loss can still give worse app behavior.
        // Branch the next batch from the winning weights, keeping the new
        // exercise cursor and mistake feedback. Preserve the original file.
        if (s.transfer && !finishing && !s.early && s.stale && s.selected && row.sha256!==s.selected.row.sha256) {
          checkedFile(this.dir, s.selected.row.sha256);
          s.best = s.selected.row;
          s.bestLoss = s.best.after;
          s.subjects = s.selected.subjects;
          s.rejectedInRow = 0;
          s.restarts = (s.restarts ?? 0) + 1;
          this.coach().publishNight(s.best);
        }
        this.save();
      };
      while (!this.intent && !s.grading && !s.early && !s.tuningStarted && !s.tuning && Date.now() < s.end - reserve) {
        s.phase = 'loading';
        try {
          if (s.probeSeed !== undefined && (s.rejectedInRow ?? 0) >= interval) {
            s.early = 'No checkpoint passed the last ' + interval + ' rounds.';
            this.save();
            break;
          }
          if (s.probeSeed !== undefined && s.best && due(s.rounds, s.checks?.at(-1), s.varied, s.transfer)) {
            await checkCandidate(s.best, s.probeSeed, check.signal);
            continue;
          }
          await this.engine(
            { ...config, extraArgs: ['--embeddings', '--pooling', 'none', '--embd-normalize', '-1', '-b', '1024', '-ub', '1024'] },
            check.signal,
            (url) => this.train(s, model, head.at, url, check.signal, cache),
          );
        } catch (e) {
          if (this.intent !== 'finish') throw e;
          break;
        }
      }
      if (this.intent && this.intent !== 'finish') throw new Error('Interrupted.');
      this.intent = '';
      cache.validation = undefined;
      finishing = true;
      // Finishing between checks used to discard every improvement since the
      // last scheduled check. Compare the latest accepted weights on the same
      // prompts, preserving time for grading and the earlier winner on ties.
      const lastAccepted = s.rounds - (s.rejectedInRow ?? 0);
      const lastCheck = s.checks?.at(-1)?.round ?? 0;
      if (s.varied && s.best && s.probeSeed !== undefined && !s.tuningStarted && !s.grading &&
          lastAccepted > lastCheck && s.selected?.row.sha256 !== s.best.sha256) {
        delete s.finalCheckNote;
        const budget = Math.min(4 * minute, s.end - Date.now() - 22 * minute);
        if (budget >= minute) {
          const final = this.cancel = new AbortController();
          const timer = setTimeout(() => {
            final.abort();
            this.core.governor.cancel(this.ticket);
          },budget);
          try {
            await checkCandidate(s.best,s.probeSeed,final.signal);
          } catch (error) {
            if (this.intent || !final.signal.aborted) throw error;
            s.finalCheckNote = 'Last practice check timed out. No partial score counted.';
          } finally {
            clearTimeout(timer);
          }
          if (this.intent) throw new Error('Interrupted.');
        } else s.finalCheckNote = 'Skipped the last practice check to leave time for grading.';
      }
      // Restore the best independently checked weights before grading. Keep
      // the file, displayed validation scores and eventual grade together.
      if (s.selected && !s.tuning?.kept) {
        checkedFile(this.dir, s.selected.row.sha256);
        this.coach().publishNight(s.selected.row);
        s.best = s.selected.row;
        s.subjects = s.selected.subjects;
        s.bestLoss = s.best.after;
      }
      if (s.varied && s.best && !s.tuning && !s.grading && s.probeSeed !== undefined) {
        s.tuningStarted = true;
        s.phase = 'tuning';
        s.progress = 0;
        this.save();
        const controller = this.cancel = new AbortController();
        const budget = Math.min(8 * minute, s.end - Date.now() - 21 * minute);
        const timeout = setTimeout(() => { controller.abort(); this.core.governor.cancel(this.ticket); }, Math.max(0,budget));
        try {
          if (budget < minute) throw new Error('Not enough time before grading.');
          const result = await tune(this.dir,model,s.best,s.probeSeed,(files,use) => {
            const list = files.map(f=> /[",]/.test(f) ? '"' + f.replaceAll('"','""') + '"' : f).join(',');
            return this.engine({...config,extraArgs:['--lora',list]},controller.signal,use);
          },controller.signal,n=>{s.progress=n;},s.transfer ? s.goal : undefined);
          controller.signal.throwIfAborted();
          if (modelMark(model) !== mark) throw new Error('Model changed.');
          if (result.row && result.report.kept && s.practical) {
            if (!s.selected) throw new Error('No prior full-stack check to confirm layer tuning.');
            s.layerCheck = await measure(result.row,s.probeSeed,controller.signal);
            if (!preservesPractice(s.layerCheck,s.selected.score)) {
              result.report = {...result.report,kept:false,reason:'The tuned version lost correct answers on the practice check.'};
            }
          }
          if (result.row && result.report.kept) {
            this.coach().publishNight(result.row);
            s.best = result.row;
          }
          s.tuning = result.report;
        } catch (error) {
          if (this.intent && this.intent !== 'finish') throw error;
          s.tuning = {kept:false,scales:[],reason:controller.signal.aborted ? 'Layer tuning ended early.' : String((error as Error).message).slice(0,120)};
          this.intent = '';
        } finally {
          clearTimeout(timeout);
        }
        this.save();
      }
      const digest = s.best?.sha256 ?? s.seed;
      if (!digest || !s.rounds) {
        this.complete('done', s.rounds ? 'No checkpoint passed validation. The original model is unchanged.' : 'No complete round was available to grade.');
        return;
      }
      if (this.core.brains.get(s.brainId)?.row.config.modelPath !== model || modelMark(model) !== mark)
        throw new Error('Base model changed before grading.');
      const file = checkedFile(this.dir, digest);
      s.phase = 'grading';
      s.grading = true;
      s.progress = 0;
      this.save();
      const grade = (this.cancel = new AbortController());
      await this.engine({ ...config, loraPath: file }, grade.signal, async (url) => {
        const benchmark = this.core.parts.benchmarks;
        const verify = () => {
          grade.signal.throwIfAborted();
          checkedFile(this.dir, digest);
          if (this.core.brains.get(s.brainId)?.row.config.modelPath !== model || modelMark(model) !== mark)
            throw new Error('Base model changed during training.');
        };
        const progress = (n:number) => { s.progress = n; };
        if (!s.grade) {
          const result = await benchmark.evaluateNight(url, file, grade.signal, progress);
          verify();
          s.grade = benchmark.saveNight(result, s.brainId, s.name, digest, model, mark);
          if (s.practical) s.progress = 0;
          this.save();
        }
        // The general exam is final before any held-out web prompts run.
        // Only a complete paired web comparison is displayed. It cannot
        // grant permission to turn an adapter on or change the winner.
        if (s.practical && !s.web) {
          s.progress = 0;
          const remaining = s.end - Date.now() - 5000;
          if (remaining < 30000) {
            s.webNote = 'No time left for the full-stack check. The coding test is saved.';
            return;
          }
          const signal = AbortSignal.any([grade.signal,AbortSignal.timeout(Math.min(remaining,10*minute))]);
          try {
            const report = await benchmark.evaluateWeb(url,file,signal,progress);
            signal.throwIfAborted();
            verify();
            s.web = report;
            this.save();
          } catch (error) {
            if (grade.signal.aborted) throw error;
            verify();
            s.webNote = signal.aborted ? 'Full-stack check timed out. No partial score was used.' :
              'Full-stack check incomplete. The general coding test is saved.';
          }
        }
      });
      this.complete(
        'done',
        s.best ? 'Best checkpoint saved. Your live model is unchanged.' : 'No round improved validation. Kept the starting adapter.',
      );
    } finally {
      clearTimers();
    }
  }
}
