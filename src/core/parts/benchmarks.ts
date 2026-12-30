// One temporary, local model. Use the same engine for both sides, with an
// explicit adapter scale per request. No commands, workspace access or tools.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { BuiltinTextBrain } from '../brains/adapters.ts';
import { engineAuth } from '../engines/key.ts';
import { writeFileAtomic } from '../paths.ts';
import { modelMark, STRENGTHS } from '../adapters.ts';
import { answer, compare, integerRule, problems, type Problem } from '../academy/problems.ts';
import { repairGap } from '../academy/feedback.ts';
import { assessWeb, webAnswers } from '../academy/web-assessment.ts';
import { freshCount, freshExam } from '../academy/exam.ts';
import { functionalProblems } from '../academy/functional.ts';
import { diagnose, diagnosticAnswers, grammar } from '../academy/diagnostic.ts';
import type { Part, PartDeps } from '../parts.ts';
import type { Laid, Score } from './adapters.ts';

const ID = 'codeforge-benchmark';
const legacy = 'codeforge-paired-v1';
const unconstrained = 'codeforge-paired-v2';
const constrained = 'codeforge-paired-v3';
const suite = 'codeforge-paired-v4';
const coreExam: Problem[] = [...problems, ...functionalProblems.map(p => ({
  ...p, id: 'function-' + p.id, category: 'Function tests',
}))];
export const taskCount = coreExam.length + freshCount;
type Side = 'stock' | 'adapter';
type Pair = { id: string; category: string; stock: boolean; adapter: boolean; format?: Record<Side,'valid'|'shape'|'unreadable'|'limit'> };
type Report = Score & { examSeed?: string; suite: string; brainId: string; name: string; checks: Pair[]; lora: Laid };
type Answer = { text: string; tokens: number; truncated?: boolean };
type Diagnostic = Awaited<ReturnType<typeof diagnose>> & {at:number; ref:string; brainId:string; strength:number; sha256:string; mark:string};
type Status = {
  diagnostic:boolean;
  ref: string;
  brainId: string;
  phase: 'loading' | 'running' | 'stopping' | 'stopped' | 'failed' | 'done';
  done: number;
  total: number;
  name: string;
  brainName: string;
  strength: number;
  message: string;
  runId: string;
};
const setup = () => ({
  solved: 0,
  firstTry: 0,
  of: 0,
  tokens: 0,
  seconds: 0,
  unreadable: 0,
  byCategory: {} as Record<string, { solved: number; of: number }>,
});

// Old reports only stored aggregate parse failures. Never infer missing per-answer data.
export function breakdown(r: Pick<Report,'checks'|'setups'|'against'>){
  const {stock,adapter}=r.setups;
  if(!stock || !adapter)return;
  const groups=[...new Set(r.checks.map(c=>c.category))].map(name=>{
    const group=r.checks.filter(c=>c.category===name);
    return {name,of:group.length,stock:group.filter(c=>c.stock).length,adapter:group.filter(c=>c.adapter).length};
  });
  const shared=r.checks.filter(c=>c.format?.stock==='valid'&&c.format.adapter==='valid');
  const counts=(side:Side)=>({
    valid:r.checks.filter(c=>c.format?.[side]==='valid').length,
    shape:r.checks.filter(c=>c.format?.[side]==='shape').length,
    limit:r.checks.filter(c=>c.format?.[side]==='limit').length,
    correct:shared.filter(c=>c[side]).length,
  });
  const decision = pairedDecision(r.checks);
  return {groups,blocked:'blocked' in decision ? decision.blocked : undefined,p:r.against?.adapter?.p, seconds:[stock.seconds,adapter.seconds], tokens:[stock.tokens,adapter.tokens],
    paired:r.checks.every(c=>c.format)?{of:shared.length,stock:counts('stock'),adapter:counts('adapter')}:undefined};
}

// A win in formatting-heavy exercises cannot mask a loss in another group.
export function pairedDecision(checks: Pair[]) {
  const result = compare(checks.filter(p => p.adapter && !p.stock).length, checks.filter(p => p.stock && !p.adapter).length, checks.length);
  if ((checks.length === coreExam.length || checks.length === taskCount) && result.verdict === 'better') {
    if (checks.length === taskCount) {
      const fresh = checks.slice(coreExam.length);
      if (fresh.filter(c => c.adapter).length <= fresh.filter(c => c.stock).length)
        return { ...result, verdict: 'unclear', blocked: 'Fresh exam' };
    }
    for (const category of new Set(checks.map(c => c.category))) {
      const rows = checks.filter(c => c.category === category);
      if (rows.filter(c => c.adapter).length < rows.filter(c => c.stock).length ||
          (category === 'Function tests' && !rows.some(c => c.adapter))) return {...result, verdict:'unclear', blocked:category};
    }
  }
  return result;
}

// An incomplete or inconsistent record must never unlock activation after restart.
export function complete(r: any): r is Report {
  const current = r?.suite === suite;
  if (current && (typeof r.examSeed !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(r.examSeed))) return false;
  const tasks = current ? [...coreExam, ...freshExam(r.examSeed)] : r?.suite === legacy ? problems : coreExam;
  if (
    (!current && r?.suite !== constrained && r?.suite !== unconstrained && r?.suite !== legacy) ||
    r.finished !== true ||
    r.tasks !== tasks.length ||
    typeof r.lora?.id !== 'string' ||
    !STRENGTHS.includes(r.lora.strength) ||
    !Array.isArray(r.checks) ||
    r.checks.length !== tasks.length
  )
    return false;
  const checks: Pair[] = r.checks;
  if (
    !checks.every(
      (p, i) =>
        p?.id === tasks[i].id && p.category === tasks[i].category && typeof p.stock === 'boolean' && typeof p.adapter === 'boolean',
    )
  )
    return false;
  for (const side of ['stock', 'adapter'] as const) {
    const s = r.setups?.[side];
    if (r.suite !== legacy || checks.some(p => p.format !== undefined)) {
      for (const pair of checks) {
        const format = pair.format?.[side];
        if ((current || r.suite === constrained) && format !== 'valid') return false;
        if (!format || !['valid', 'shape', 'limit', 'unreadable'].includes(format)) return false;
        if (pair[side] && format !== 'valid') return false;
      }
      if (s?.unreadable !== checks.filter(p => ['limit', 'unreadable'].includes(p.format![side])).length) return false;
    }
    if (s?.of !== r.tasks || s.solved !== checks.filter((p) => p[side]).length || !Number.isInteger(s.unreadable)) return false;
    for (const category of new Set(checks.map((p) => p.category))) {
      const row = s.byCategory?.[category],
        group = checks.filter((p) => p.category === category);
      if (row?.of !== group.length || row.solved !== group.filter((p) => p[side]).length) return false;
    }
  }
  const result = pairedDecision(checks);
  const saved = r.against?.adapter;
  return saved?.verdict === result.verdict && saved.p === result.p && saved.gained === result.gained && saved.lost === result.lost;
}

export async function runPairs(ask: (task: Problem, side: Side) => Promise<Answer>, progress: (n: number) => void, signal: AbortSignal) {
  const examSeed = randomUUID();
  const exam = [...coreExam, ...freshExam(examSeed)];
  const setups = { stock: setup(), adapter: setup() };
  const checks: Pair[] = [];
  for (const [i, task] of exam.entries()) {
    const pair: Pair = { id: task.id, category: task.category, stock: false, adapter: false, format:{stock:'unreadable',adapter:'unreadable'} };
    const order: Side[] = i % 4 < 2 ? ['stock', 'adapter'] : ['adapter', 'stock'];
    for (const side of order) {
      signal.throwIfAborted();
      const stats = setups[side],
        start = performance.now();
      const { text, tokens, truncated } = await ask(task, side);
      signal.throwIfAborted();
      const parsed=answer(text);
      pair.format![side]=truncated?'limit':parsed===null?'unreadable':task.formatted(parsed)?'valid':'shape';
      const passed = pair.format![side] === 'valid' && task.grade(text);
      if (truncated || parsed === null) stats.unreadable++;
      pair[side] = passed;
      stats.of++;
      stats.tokens += tokens;
      stats.seconds += (performance.now() - start) / 1000;
      const group = (stats.byCategory[task.category] ??= { solved: 0, of: 0 });
      group.of++;
      if (passed) {
        stats.solved++;
        stats.firstTry++;
        group.solved++;
      }
      progress(setups.stock.of + setups.adapter.of);
    }
    checks.push(pair);
  }
  signal.throwIfAborted();
  for (const s of Object.values(setups)) {
    s.tokens = Math.round(s.tokens / s.of);
    s.seconds = Number((s.seconds / s.of).toFixed(2));
  }
  return { examSeed, setups, checks, against: { adapter: pairedDecision(checks) } };
}

function engineOrigin(url: string) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.username || endpoint.password)
    throw new Error('A local model engine is required.');
  return endpoint.origin;
}

async function localAnswer(url: string, prompt: string, scale: number, abort: AbortSignal, grammar: string, budget: number): Promise<Answer> {
  abort.throwIfAborted();
  const signal = AbortSignal.any([abort, AbortSignal.timeout(90_000)]);
  const response = await fetch(engineOrigin(url) + '/v1/chat/completions', {
    method: 'POST',
    redirect: 'error',
    signal,
    headers: { ...engineAuth(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', content: prompt }],
      temperature: 0,
      seed: 4201,
      max_tokens: budget,
      grammar,
      stream: false,
      cache_prompt: false,
      chat_template_kwargs: { enable_thinking: false },
      lora: [{ id: 0, scale }],
    }),
  });
  if (!response.ok) throw new Error('The local model rejected a comparison request (' + response.status + ').');
  const reply = await response.json().catch(() => null) as any;
  signal.throwIfAborted();
  const choice = reply?.choices?.[0],
    text = choice?.message?.content;
  if (typeof text !== 'string' || choice.finish_reason !== 'stop' || choice.message.reasoning_content?.trim() || choice.message.thinking?.trim())
    throw new Error('The model stopped before a complete reply arrived.');
  return { text, tokens: reply.usage?.completion_tokens ?? 0 };
}

async function examAnswer(url: string, task: Problem, scale: number, signal: AbortSignal) {
  const reply = await localAnswer(url, task.prompt, scale, signal, task.grammar, 1024);
  let value: unknown;
  try { value = JSON.parse(reply.text); } catch { /* Never expose parser excerpts. */ }
  if (!task.formatted(value) || (task.category === 'Function tests' && reply.text.length > 256))
    throw new Error('The engine did not return the required JSON shape. No comparison was saved.');
  return reply;
}

const probeGrammar = 'root ::= "{\\"answers\\":[" integer "," integer "," integer "," integer "]}"\n' + integerRule;

export async function probeAnswer(url: string, prompt: string, strength: number, signal: AbortSignal, review=false): Promise<string> {
  if (strength !== 0 && strength !== 1) throw new Error('Probe strength must be 0 or 1.');
  if (review) return (await localAnswer(url,prompt,strength,signal,'root ::= [0-3]',4)).text;
  const { text } = await localAnswer(url, prompt, strength, signal, probeGrammar, 128);
  let value;
  try { value = JSON.parse(text); } catch { throw new Error('Invalid probe JSON.'); }
  if (!Array.isArray(value?.answers) || Object.keys(value).length !== 1 ||
      value.answers.length !== 4 || !value.answers.every(Number.isSafeInteger))
    throw new Error('Expected an answers object containing four integers.');
  return text;
}

export async function verifyLoaded(url: string, file: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const check = await fetch(engineOrigin(url) + '/lora-adapters', {
    headers: engineAuth(),
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  const loaded = check.ok ? ((await check.json()) as any) : null;
  signal.throwIfAborted();
  if (!Array.isArray(loaded) || loaded.length !== 1 || loaded[0]?.id !== 0 || path.resolve(loaded[0].path) !== path.resolve(file))
    throw new Error('The local engine could not verify the loaded adapter.');
}

// Reattaching an overnight report must not move it ahead of a later
// comparison at the same strength. Also repair old ordering on reload.
function newestFirst(a: Report, b: Report) {
  // A timestamp tie must never let a pass hide an inconclusive or failed test.
  const pass = (r: Report) => Number(r.against?.adapter?.verdict === 'better');
  return (b.at ?? 0) - (a.at ?? 0) || pass(a) - pass(b);
}
function recent(reports: Report[]) {
  return reports.sort(newestFirst).slice(0, 40);
}

function install({ core, routes, pin, readJson, fail, changed }: PartDeps) {
  const { governor, brains, ownerSwitch } = core;
  const file = path.join(core.paths.root, 'codeforge-comparisons.json');
  const diagnosticsFile=path.join(core.paths.root,'codeforge-diagnostics-v1.json');
  let diagnostics: Diagnostic[]=[];
  try{
    const saved=JSON.parse(fs.readFileSync(diagnosticsFile,'utf8'));
    if(Array.isArray(saved)) diagnostics=saved.filter(d=>Array.isArray(d?.rows)&&d.rows.length===32&&d.rows.every((row:any)=>typeof row?.name==='string'&&typeof row.category==='string'&&[row.stock,row.adapter,row.gained,row.lost].every(n=>Number.isInteger(n)&&n>=0&&n<=16))).slice(0,8);
  }catch{/* No prior diagnostics. */}
  let history: Report[] = [];
  try {
    const records = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(records)) history = recent(records.filter(complete));
  } catch {
    /* No completed comparisons on a new installation. */
  }
  function record(report: Report) {
    if (!complete(report) || report.suite !== suite) throw new Error('Cannot save an incomplete comparison.');
    const next = recent([report, ...history.filter((r) => r.runId !== report.runId)]);
    writeFileAtomic(file, JSON.stringify(next));
    history = next;
  }
  // An overnight comparison is private until the exact file is imported. It
  // must pass the same grading, model and adapter checks as a manual run.
  function attachNight(hash: string) {
    const pending = core.store.getSetting<Report[]>('academy.grades', []).find((r) => complete(r) && r.suite === suite && r.lora.sha256 === hash);
    const entry = core.parts.adapters.academyEntry(hash);
    if (!pending || !entry || !core.parts.codeforge.on('adapters')) return;
    const b = brains.get(pending.brainId);
    if (!b || b.row.config.modelPath !== pending.lora.model || modelMark(pending.lora.model) !== pending.lora.mark) return;
    const { lora } = core.parts.adapters.configWith(b.row.config, entry.ref, 1);
    if (history.some(r => r.suite === suite && r.lora.id === lora.id && r.lora.sha256 === hash &&
        r.lora.mark === lora.mark && r.lora.strength === 1 && (r.runId === pending.runId || newestFirst(r, pending) <= 0))) return;
    if (lora.sha256 === hash && lora.mark === pending.lora.mark) record({ ...pending, lora, name: entry.name });
  }
  let trial: BuiltinTextBrain | undefined, current: Status | undefined;
  let controller: AbortController | undefined, work: Promise<void> | undefined;
  const enabled = () => core.parts.codeforge.on('benchmarks') && core.parts.codeforge.on('adapters');
  const options = () =>
    brains
      .list()
      .filter(
        (b) =>
          b.row.kind === 'builtin-text' &&
          !b.pool &&
          typeof b.row.config.modelPath === 'string' &&
          !b.row.config.engineCmd &&
          !b.row.config.extraArgs?.length,
      )
      .map((b) => ({ id: b.row.id, name: b.row.name, adapters: core.parts.adapters.forBenchmark(b.row.id) }))
      .filter((b) => b.adapters.length);
  const view = () => ({
    current,
    busy: !!work,
    enabled: enabled(),
    open: ownerSwitch.state === 'open',
    tasks: taskCount,
    diagnostics: diagnostics.filter(d=>{
      const b=brains.get(d.brainId);
      if(!b || !enabled())return false;
      try{
        return modelMark(b.row.config.modelPath)===d.mark && core.parts.adapters.academyEntry(d.sha256)?.ref===d.ref;
      }catch{return false;}
    }).map(({mark,sha256,...d})=>d),
    options: options(),
    strengths: STRENGTHS,
    history: history.slice(0, 8).map(({ lora, examSeed, ...r }) => ({ ...r, outdated:r.suite !== suite, details:breakdown(r), ref: lora.id, strength: lora.strength })),
  });
  const stop = () => {
    if (controller && current && !controller.signal.aborted) {
      current.phase = 'stopping';
      controller.abort();
      governor.cancel(current.runId);
    }
  };
  const checkOpen = () => {
    if (ownerSwitch.state !== 'open' || !enabled()) stop();
  };
  ownerSwitch.on('change', checkOpen);

  async function run(brainId: string, ref: string, config: Record<string, any>, status: Status, ac: AbortController) {
    const signal = ac.signal,
      lora = config.lora as Laid;
    let grant: Awaited<ReturnType<typeof governor.acquire>> | undefined;
    const deadline = setTimeout(stop, (status.diagnostic?90:30) * 60_000);
    try {
      const b = brains.get(brainId)!;
      await core.safety.allowBrain(b);
      const forced = core.store.getSetting<string>('engine.llama.backend', 'auto');
      const engines = (await core.engineInfo()).text.backends;
      if (!engines.some((x: any) => x.installed && (forced === 'auto' || forced === x.backend)))
        throw new Error('Install the local text engine first.');
      signal.throwIfAborted();
      trial = new BuiltinTextBrain({
        id: ID,
        name: 'CodeForge comparison',
        kind: 'builtin-text',
        config: { ...config, ctx: 4096, mmprojPath: undefined, thinking: false },
      });
      grant = await governor.acquire({ id: status.runId, brainId: ID, userId: 'owner', priority: -5 });
      signal.throwIfAborted();
      const url = grant.engineUrl;
      if (!url || new URL(url).hostname !== '127.0.0.1') throw new Error('A local model engine is required.');
      await verifyLoaded(url, config.loraPath, signal);
      status.phase = 'running';
      const scale = (side: Side) => side === 'stock' ? 0 : lora.strength;
      const progress=(n:number)=>{status.done=n;};
      const result = status.diagnostic
        ? await diagnose(({prompt}, side) => localAnswer(url, prompt, scale(side), signal, grammar, 128), progress, signal)
        : await runPairs((task, side) => examAnswer(url, task, scale(side), signal), progress, signal);
      checkOpen();
      signal.throwIfAborted();
      const latest = brains.get(brainId);
      if (!latest) throw new Error('The model was removed during the comparison.');
      const updated = core.parts.adapters.configWith(latest.row.config, ref, lora.strength).lora;
      if (updated.mark !== lora.mark || updated.sha256 !== lora.sha256 || updated.model !== lora.model)
        throw new Error('The model or adapter changed during the comparison.');
      if('rows' in result){
        const next=[{...result,at:Date.now(),ref,brainId,strength:lora.strength,mark:lora.mark,sha256:lora.sha256},...diagnostics].slice(0,8);
        writeFileAtomic(diagnosticsFile,JSON.stringify(next));
        diagnostics=next;
        status.phase='done';
        return;
      }
      const report: Report = {
        suite,
        runId: status.runId,
        at: Date.now(),
        brainId,
        brainName: status.brainName,
        name: status.name,
        lora,
        finished: true,
        tasks: taskCount,
        rounds: 1,
        ...result,
      };
      record(report);
      status.phase = 'done';
    } catch (e) {
      status.phase = signal.aborted ? 'stopped' : 'failed';
      status.message = signal.aborted ? 'Comparison stopped. No score was saved.' : String((e as Error).message).slice(0, 300);
    } finally {
      clearTimeout(deadline);
      controller = undefined;
      grant?.release();
      await governor.unload(ID, 'comparison ended').catch(() => {});
      trial = undefined;
      work = undefined;
      if (!core.jobs.closing) changed();
    }
  }

  routes['GET /api/benchmarks'] = view;
  routes['POST /api/benchmarks'] = async (req) => {
    pin(req);
    const body = await readJson(req);
    pin(req);
    if (body?.action === 'stop' && Object.keys(body).length === 1) {
      stop();
      return view();
    }
    if (
      (body?.action !== 'start' && body?.action !== 'diagnose') ||
      Object.keys(body).length !== 4 ||
      typeof body.brainId !== 'string' ||
      typeof body.ref !== 'string' ||
      !STRENGTHS.includes(body.strength)
    )
      throw fail(400, 'Choose a model, adapter and strength.');
    if (work || core.jobs.closing || ownerSwitch.state !== 'open' || !enabled())
      throw fail(409, 'Check the owner switch and CodeForge switches, or wait for the current run.');
    if (core.parts.academy?.busy()) throw fail(409, 'Finish or stop Academy training before comparing adapters.');
    if (core.parts.realTasks?.busy()) throw fail(409, 'Wait for the real coding tasks to finish or stop them first.');
    const { brainId, ref, strength } = body;
    const model = options().find((m) => m.id === brainId),
      candidate = model?.adapters.find((a: { id: string }) => a.id === ref);
    if (!model || !candidate) throw fail(400, 'Select a compatible local model and adapter.');
    let config;
    try {
      config = core.parts.adapters.configWith(brains.get(brainId)!.row.config, ref, strength);
    } catch (e) {
      throw fail(409, (e as Error).message);
    }
    const diagnostic=body.action==='diagnose';
    current = {
      diagnostic,
      ref,
      brainId,
      phase: 'loading',
      done: 0,
      total: diagnostic?diagnosticAnswers:taskCount * 2,
      name: candidate.name,
      brainName: model.name,
      strength,
      message: '',
      runId: randomUUID(),
    };
    controller = new AbortController();
    work = run(brainId, ref, config, current, controller);
    return view();
  };
  core.parts.benchmarks = {
    attachNight,
    answers: taskCount * 2,
    webAnswers,
    repairGap,
    async evaluateWeb(url:string, file:string, signal:AbortSignal, progress:(n:number)=>void) {
      await verifyLoaded(url,file,signal);
      const report = await assessWeb(async (prompt,grammar,scale) => {
        const reply = await localAnswer(url,prompt,scale,signal,grammar,96);
        return reply.text;
      },progress,signal);
      await verifyLoaded(url,file,signal);
      return report;
    },
    nightDetails(hash:string,brainId:string,started:number,ended:number){
      const r=core.store.getSetting<Report[]>('academy.grades',[]).find(row=>complete(row)&&row.lora.sha256===hash&&row.brainId===brainId&&row.at>=started&&row.at<=ended);
      return r && breakdown(r);
    },
    async evaluateNight(url: string, file: string, signal: AbortSignal, progress: (n: number) => void) {
      await verifyLoaded(url, file, signal);
      return runPairs((task, side) => examAnswer(url, task, side === 'stock' ? 0 : 1, signal), progress, signal);
    },
    saveNight(
      result: Awaited<ReturnType<typeof runPairs>>,
      brainId: string,
      brainName: string,
      sha256: string,
      model: string,
      mark: string,
    ) {
      const report: Report = {
        suite,
        runId: randomUUID(),
        at: Date.now(),
        brainId,
        brainName,
        name: 'Overnight',
        lora: { id: 'overnight@1', version: 1, strength: 1, sha256, model, mark },
        finished: true,
        tasks: taskCount,
        rounds: 1,
        ...result,
      };
      if (report.suite !== suite || !complete(report)) throw new Error('Incomplete overnight comparison.');
      const prior = core.store.getSetting<Report[]>('academy.grades', []);
      core.store.setSetting('academy.grades', [report, ...prior.filter((r) => r.lora.sha256 !== sha256)].slice(0, 8));
      attachNight(sha256);
      const { gained, lost, verdict } = result.against.adapter;
      return {
        constrained: true,
        stock: result.setups.stock.solved,
        adapter: result.setups.adapter.solved,
        tasks: taskCount,
        gained,
        lost,
        verdict,
        details:breakdown(result),
        stockInvalid: result.setups.stock.unreadable,
        adapterInvalid: result.setups.adapter.unreadable,
      };
    },
    brain: () => trial,
    busy: () => !!work,
    progress: () => work && current,
    summaryFor(ref: string, hash: string) {
      const r = history.slice(0, 8).find((item) => item.suite === suite && item.lora.id === ref && item.lora.sha256 === hash);
      if (!r) return;
      const b = brains.get(r.brainId);
      if (!b || b.row.config.modelPath !== r.lora.model) return;
      try {
        if (modelMark(r.lora.model) !== r.lora.mark) return;
      } catch {
        return;
      }
      return {
        brainId: r.brainId,
        brainName: b.row.name,
        strength: r.lora.strength,
        stock: r.setups.stock!.solved,
        adapter: r.setups.adapter!.solved,
        tasks: r.tasks,
        won: r.against?.adapter?.verdict === 'better',
      };
    },
    scoresFor: (ref: string) => history.filter((r) => r.suite === suite && r.lora.id === ref),
    checkOpen,
    async close() {
      ownerSwitch.off('change', checkOpen);
      stop();
      await work;
    },
  };
}

export const part: Part = { name: 'benchmarks', install };
