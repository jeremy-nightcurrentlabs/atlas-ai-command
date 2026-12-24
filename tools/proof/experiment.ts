// The Proof experiment. It asks one question honestly: can models that fit in a home PC write exams good enough to trust, and
// do many tries beat one?
//
// Thirty small jobs with known right answers (tasks.ts) go through the real Proof code: an examiner writes an exam, a worker
// tries until the exam is passed. Then every piece of work is also marked with the hand-written TRUTH checks, which neither
// model ever sees. The number that matters most is the FALSE PASS: work the exam let through that is not right.
//
// ON YOUR OWN PC, in the Atlas folder (close Atlas first, so that the graphics card is free):
//   node tools/proof/experiment.ts --worker C:\models\worker.gguf --examiner C:\models\examiner.gguf
// It starts the text engine Atlas already has in its "engines" folder, one model at a time: first all the exams, then all the
// tries. The files are the .gguf models Atlas downloaded. Use two models of different families, for example a Qwen and a Gemma.
// Instead of a file you can give the address of any server that speaks the OpenAI way: --worker http://127.0.0.1:1234/v1
// Everything is written to the output folder as it comes. If it stops, the same command goes on where it was.
// Start with a short one: --pick 6 --tries 3. On Linux without a screen, put "xvfb-run -a" in front.
//
//   --worker, --examiner   a .gguf file, or an address (http...)
//   --worker-model, --examiner-model   the model's name, for a server that has several
//   --tasks a,b,c          only these jobs (or: all, functions, pages). Default all
//   --pick 10              only the first 10, after mixing them by the seed, 2 functions to every 3 pages
//   --skip 10              leave out the first 10 of that order: jobs an earlier run did not touch, to test a change honestly
//   --tries 8  --mends 2   how many tries for a job, and how often a try may be put right
//   --minutes 60           start no new job after this many minutes of tries (a job that has begun is finished)
//   --room 6000            the longest answer, in tokens     --memory 8192   what a model keeps in mind, in tokens
//   --parallel 1           how many jobs at once. Without a graphics card 4 is about twice as fast, but it takes more memory
//   --seed 1               the same seed mixes the jobs and starts the models the same way
//   --think                let models that can think first do so (slower). Off unless you say so
//   --engine <file>        another llama-server     --engine-args="-t 4"   more settings for it
//   --out <folder>         default: proof-experiment
//   --report               only write the summary again from what is already in the folder
// What comes out: results.jsonl (one line for each exam and each try), summary.md (in plain words), answers/ (all the models wrote).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { spawn, type ChildProcess } from 'node:child_process';
import { TASKS, work, brokenWork, faults, type Task } from './tasks.ts';
import { summary, type Rec, type ExamRec, type TryRec, type Setup } from './summary.ts';
import { makeExam, runProof, openOf } from '../../src/core/proof/run.ts';
import { readWork, workPrompt } from '../../src/core/proof/exam.ts';
import { makeMarker } from '../../src/core/proof/marker.ts';
import { bundledEnginesDir } from '../../src/core/engines/fetch.ts';
import { streamLines } from '../../src/core/brains/types.ts';
import type { Ask, Marker, Report, Work } from '../../src/core/proof/types.ts';

const { values: a } = parseArgs({ options: {
  worker: { type: 'string' }, examiner: { type: 'string' }, 'worker-model': { type: 'string' }, 'examiner-model': { type: 'string' },
  tasks: { type: 'string', default: 'all' }, pick: { type: 'string' }, skip: { type: 'string', default: '0' }, tries: { type: 'string', default: '8' }, mends: { type: 'string', default: '2' }, minutes: { type: 'string' },
  room: { type: 'string', default: '6000' }, memory: { type: 'string', default: '8192' }, parallel: { type: 'string', default: '1' }, seed: { type: 'string', default: '1' }, think: { type: 'boolean', default: false },
  engine: { type: 'string' }, 'engine-args': { type: 'string', default: '' }, out: { type: 'string', default: 'proof-experiment' }, report: { type: 'boolean', default: false },
} });
const quit = (m: string): never => { console.error(m); process.exit(2); };
const whole = (v: string, name: string, least: number) => { const n = Number(v); return Number.isInteger(n) && n >= least ? n : quit(`--${name} needs a whole number of ${least} or more.`); };
const out = path.resolve(a.out), file = path.join(out, 'results.jsonl');
const read = (): Rec[] => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').flatMap(l => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } }) : [];     // a line cut off by a crash is left out
const report = () => { const s = summary(read()); fs.writeFileSync(path.join(out, 'summary.md'), s); return s; };
if (a.report) { console.log(report()); process.exit(0); }

// ---------- which jobs, in which order: settled before any model is asked

const seed = whole(a.seed, 'seed', 0), tries = whole(a.tries, 'tries', 1), mends = whole(a.mends, 'mends', 0), room = whole(a.room, 'room', 200), memory = whole(a.memory, 'memory', 2048), parallel = whole(a.parallel, 'parallel', 1);
const number = (...of: unknown[]) => crypto.createHash('sha256').update(JSON.stringify([seed, ...of])).digest().readUInt32LE(0);
const mixed = (l: Task[]) => l.map(t => ({ t, k: number('order', t.id) })).sort((x, y) => x.k - y.k).map(x => x.t);
function chosen(): Task[] {
  const ids = a.tasks.split(',').map(s => s.trim()).filter(Boolean), unknown = ids.filter(i => !['all', 'functions', 'pages'].includes(i) && !TASKS.some(t => t.id === i));
  if (unknown.length) quit(`There is no job called ${unknown.join(', ')}. There are: ${TASKS.map(t => t.id).join(', ')}`);
  const l = TASKS.filter(t => ids.includes('all') || ids.includes(t.id) || ids.includes(t.plan.kind === 'page' ? 'pages' : 'functions'));
  const f = mixed(l.filter(t => t.plan.kind === 'functions')), p = mixed(l.filter(t => t.plan.kind === 'page')), all: Task[] = [];
  while (f.length || p.length) for (const from of [p, f, p, f, p]) { const t = from.shift(); if (t) all.push(t); }
  const from = whole(a.skip, 'skip', 0);
  return all.slice(from, a.pick ? from + whole(a.pick, 'pick', 1) : undefined);
}
const jobs = chosen();

// ---------- the models

type Cost = { ms: number; tokens: number; asks: number };
type Brain = { ask(on: { task: string; role: string; n: number; cost: Cost }): Ask; close(): Promise<void> };
const freePort = () => new Promise<number>((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }); });
function engineFile(): string {
  if (a.engine) return a.engine;
  const root = bundledEnginesDir(), exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  const found = fs.existsSync(root) ? (fs.readdirSync(root, { recursive: true }) as string[]).filter(f => path.basename(f) === exe).sort((x, y) => Number(/cpu/.test(x)) - Number(/cpu/.test(y))) : [];
  return found.length ? path.join(root, found[0]) : quit(`There is no text engine in ${root}. Run "npm run engines", or name one with --engine.`);
}
const running = new Set<ChildProcess>();
async function brain(where: string, model: string | undefined, key: string): Promise<Brain> {
  let base = where.replace(/\/$/, ''), child: ChildProcess | undefined;
  if (!/^https?:/.test(where)) {
    if (!fs.existsSync(where)) quit(`There is no file ${where}.`);
    const port = await freePort(), exe = engineFile(), log = fs.openSync(path.join(out, `engine-${key}.log`), 'a');
    const args = ['-m', path.resolve(where), '--host', '127.0.0.1', '--port', String(port), '-c', String(memory * parallel), '-np', String(parallel), '--no-webui', '--jinja', ...a['engine-args'].split(' ').filter(Boolean)];
    child = spawn(exe, args, { cwd: path.dirname(exe), stdio: ['ignore', log, log], windowsHide: true }); running.add(child);
    let gone = ''; child.once('error', e => { gone = e.message; }); child.once('exit', c => { gone ||= `it stopped with code ${c}`; running.delete(child!); });
    base = `http://127.0.0.1:${port}/v1`;
    console.log(`Starting the engine for ${path.basename(where)}`);
    for (let i = 0; ; i++) {
      if (gone || i > 600) quit(`The engine did not start (${gone || 'it took too long'}). See ${path.join(out, `engine-${key}.log`)}`);
      if (await fetch(`http://127.0.0.1:${port}/health`).then(r => r.ok, () => false)) break;
      await new Promise(r => setTimeout(r, 1000));
    }
  }
  return {
    ask: ({ task, role, n, cost }) => {
      let k = 0;
      return async (messages, o) => {
        k++;
        const began = Date.now(); let text = '', cut = false, words = 0, ended = false;
        const res = await fetch(base + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: o?.signal, body: JSON.stringify({
          messages, stream: true, stream_options: { include_usage: true }, ...(model ? { model } : {}), max_tokens: Math.min(room, o?.maxTokens ?? room), temperature: o?.temperature ?? 0.3,
          seed: number('ask', task, role, n, k) % 2 ** 31, ...(child ? { cache_prompt: true, chat_template_kwargs: { enable_thinking: a.think } } : {}) }) });
        if (!res.ok) throw new Error(`The model server answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
        for await (const l of streamLines(res)) {
          if (!l.startsWith('data:')) continue;
          const d = l.slice(5).trim(); if (d === '[DONE]') { ended = true; break; }
          let j: any; try { j = JSON.parse(d); } catch { continue; }
          if (j.error) throw new Error('The model server reported an error');
          text += j.choices?.[0]?.delta?.content ?? '';
          if (j.choices?.[0]?.finish_reason) { ended = true; cut = j.choices[0].finish_reason === 'length'; }
          words = j.usage?.completion_tokens ?? j.timings?.predicted_n ?? words;
        }
        if (!ended) throw new Error('The model server stopped in the middle of an answer');
        cost.ms += Date.now() - began; cost.tokens += words; cost.asks++;
        const dir = path.join(out, 'answers', task); fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${role}-${n}-${k}.txt`), messages.map(m => `### ${m.role}\n${m.content}`).join('\n\n') + `\n\n### answer (${words} tokens, ${Math.round((Date.now() - began) / 1000)} s${cut ? ', cut off' : ''})\n${text}\n`);
        return { text, cut };
      };
    },
    close: async () => { if (child && running.has(child)) { const gone = new Promise(r => child!.once('exit', r)); child.kill(); await gone; } } };
}
const nothing = (): Cost => ({ ms: 0, tokens: 0, asks: 0 });
/** So many at once, taken in order. What goes wrong in one stops the whole run: the results so far are safe. */
async function together(l: Task[], go: (t: Task) => Promise<void>, enough = () => false): Promise<void> {
  const left = [...l];
  await Promise.all(Array.from({ length: parallel }, async () => { while (left.length && !enough()) await go(left.shift()!); }));
}

// ---------- the run

if (!a.worker || !a.examiner) quit('Say which models to use: --worker and --examiner. The first lines of this file explain how.');
fs.mkdirSync(out, { recursive: true });
const real = makeMarker(), can = await real.can();
// One piece of work in the test room at a time, so that jobs side by side do not slow each other's clocks.
let door: Promise<unknown> = Promise.resolve();
const marker: Marker = { can: () => real.can(), close: () => real.close(), mark: (r, signal) => { const p = door.then(() => real.mark(r, signal)); door = p.catch(() => {}); return p; } };
if (!can.can) quit(`The test room cannot be used here: ${can.why}`);
const put = (r: Rec) => fs.appendFileSync(file, JSON.stringify(r) + '\n');
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { for (const c of running) c.kill(); report(); process.exit(1); });
process.on('exit', () => { for (const c of running) c.kill(); });

const short = (w: string) => (/^https?:/.test(w) ? w : path.basename(w));
const setup: Setup = { kind: 'setup', at: Date.now(), worker: short(a.worker!), examiner: short(a.examiner!), workerModel: a['worker-model'], examinerModel: a['examiner-model'], tasks: jobs.map(t => t.id), tries, mends, seed, room, memory, parallel, think: a.think, minutes: a.minutes ? Number(a.minutes) : undefined,
  code: crypto.createHash('sha256').update(['../../src/core/proof/exam.ts', '../../src/core/proof/run.ts', '../../src/core/proof/marker.ts', '../../src/marker/room.cjs', './tasks.ts'].map(f => fs.readFileSync(new URL(f, import.meta.url), 'utf8')).join('')).digest('hex').slice(0, 12) };     // the prompts, the marking and the jobs: a run is about one version of them
const before = read(), old = before.find((r): r is Setup => r.kind === 'setup');
// Two different runs in one folder would be added up as if they were one.
if (old && JSON.stringify({ ...old, at: 0 }) !== JSON.stringify({ ...JSON.parse(JSON.stringify(setup)), at: 0 })) quit(`${out} holds a run with other settings, or made with another version of Atlas. Choose another --out, or the same settings to go on with it.`);
if (!old) put(setup); else console.log('Going on with the run in this folder.');

const truly = async (t: Task, w: Work | undefined): Promise<{ ok: boolean; fails: string[] }> => {
  if (!w) return { ok: false, fails: ['there was no usable file'] };
  const fails = faults(t, await marker.mark({ work: w, names: t.plan.names, checks: t.truth }));
  return { ok: fails.length === 0, fails };
};
const failed = (r: Report) => new Set(r.checks.filter(m => !m.ok).map(m => m.id));
const basicsOk = (r: Report) => r.basics.every(m => m.ok);

const examOf = (t: Task) => read().find((r): r is ExamRec => r.kind === 'exam' && r.task === t.id);
const todo = jobs.filter(t => !examOf(t));
if (todo.length) {
  const b = await brain(a.examiner!, a['examiner-model'], 'examiner');
  await together(todo, async t => {
    let rec: ExamRec;
    const c = nothing();
    let s = number('open', t.id);
    const random = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
    let made: Awaited<ReturnType<typeof makeExam>> | undefined, trouble = '';
    try { made = await makeExam({ ask: b.ask({ task: t.id, role: 'exam', n: 1, cost: c }), plan: t.plan, marker, random }); }
    catch (e) { if ((e as Error).constructor.name !== 'ProofError') throw e; trouble = (e as Error).message; }
    if (!made) rec = { kind: 'exam', task: t.id, trouble, ...c };
    else {
      const exam = made.exam, on = (w: Work) => marker.mark({ work: w, names: t.plan.names, checks: exam.checks });
      const right = await on(work(t)), wrong = failed(right), sound = exam.checks.filter(x => !wrong.has(x.id));
      const broken: ExamRec['broken'] = [];
      for (const x of t.broken) {
        const r = await on(brokenWork(t, x)), f = failed(r);
        broken.push({ what: x.what, caught: !basicsOk(r) || f.size > 0, caughtFairly: !basicsOk(r) || sound.some(y => f.has(y.id)) });
      }
      rec = { kind: 'exam', task: t.id, exam, weak: made.weak.length, unsure: made.unsure.length, other: made.other.length, against: made.against.length, againstRight: made.against.length ? made.against.length - failed(await marker.mark({ work: work(t), names: t.plan.names, checks: made.against })).size : 0, unsureWrong: made.unsure.length ? failed(await marker.mark({ work: work(t), names: t.plan.names, checks: made.unsure })).size : 0, ...c, broken,
        wrong: exam.checks.filter(x => wrong.has(x.id)).map(x => ({ id: x.id, open: exam.open.includes(x.id), says: x.says, steps: x.steps, why: right.checks.find(m => m.id === x.id)?.why ?? '' })) };
    }
    put(rec); report();
    console.log(`${t.id}: ${rec.exam ? `exam of ${rec.exam.checks.length}, ${rec.wrong!.length} wrong, broken versions missed ${rec.broken!.filter(x => !x.caught).length} of ${rec.broken!.length}` : rec.trouble} (${Math.round(rec.ms / 1000)} s)`);
  });
  await b.close();
}

const since = Date.now(), over = () => a.minutes !== undefined && Date.now() - since > Number(a.minutes) * 60_000;
const triesOf = (t: Task) => read().filter((r): r is TryRec => r.kind === 'try' && r.task === t.id);
const finished = (t: Task) => { const l = triesOf(t); return l.length >= (examOf(t)?.exam ? tries : 1) || l.some(r => r.handed); };
if (jobs.some(t => !finished(t))) {
  const b = await brain(a.worker!, a['worker-model'], 'worker');
  await together(jobs.filter(t => !finished(t)), async t => {
    const exam = examOf(t)?.exam;
    const say = (r: TryRec) => { put(r); report(); console.log(`${t.id} try ${r.n}: first answer ${r.first.ok ? 'right' : 'wrong'}, after mends ${r.last.ok ? 'right' : 'wrong'}, exam ${r.handed ? 'PASSED' : 'not passed'} (${Math.round(r.ms / 1000)} s)`); };
    if (!exam) {
      // No exam, so Proof has nothing to hand over. The single answer still counts for the comparison.
      const c = nothing(), x = await b.ask({ task: t.id, role: 'work', n: 1, cost: c })(workPrompt({ plan: t.plan, open: [], request: t.request }), { temperature: 0.3 });
      const got = readWork(x.text, t.plan.kind, x.cut), first = await truly(t, 'work' in got ? got.work : undefined);
      say({ kind: 'try', task: t.id, n: 1, first, last: first, examPass: false, handed: false, examFails: [], mended: 0, ...c });
      return;
    }
    // One try at a time, so that the first answer of each can be looked at by itself.
    for (let n = triesOf(t).length + 1, why = ''; n <= tries && why !== 'passed'; n++) {
    const texts: { text: string; cut: boolean }[] = [], c = nothing(), f = b.ask({ task: t.id, role: 'work', n, cost: c });
    const ask: Ask = async (m, o) => { const x = await f(m, o); texts.push(x); return x; };
    ({ why } = await runProof({ ask, plan: t.plan, exam, marker, tries: n, mends, memory, request: t.request, from: n - 1, onTry: async (note, made) => {
      const got = texts[0] ? readWork(texts[0].text, t.plan.kind, texts[0].cut) : undefined, firstWork = got && 'work' in got ? got.work : undefined;
      const first = await truly(t, firstWork), last = made.work && made.work.content === firstWork?.content ? first : await truly(t, made.work);
      // The exam in full, also for work that Proof itself would have stopped at the open checks: it says whether right work was turned away.
      const full = made.work ? (made.full ? made.report! : await marker.mark({ work: made.work, names: t.plan.names, checks: exam.checks })) : undefined;
      say({ kind: 'try', task: t.id, n: note.n, first, last, handed: note.passed, examPass: !!full && basicsOk(full) && failed(full).size === 0, examFails: full ? [...failed(full)] : [], openOk: note.open, openOf: openOf(exam).length, mended: note.mended, trouble: note.trouble, ...c });
    } }));
    }
  }, over);
  if (over()) console.log('The time was up: no new job was started after that.');
  await b.close();
}
await marker.close();
console.log('\n' + report());
process.exit(0);
