// A second opinion on a finished piece of coding work, by a model the owner chose for it: mostly a stronger one on the internet.
//
// The way it goes: the work ends on this PC, checks included. Atlas packs what the reviewer needs and shows it. The owner sends it, or
// has allowed that beforehand for this project. The reviewer names faults. The owner picks which ones are repaired. Atlas makes the
// changes that were written out exactly, and the model on this PC does the rest and runs the tests, as an ordinary answer.
//
//   - Nothing of a project leaves this PC by this before the owner chose a reviewer for that project and sent it, or allowed it always.
//     Every switch that keeps online models out (parts/team.ts) counts here too, and is looked at again right before sending.
//   - What is sent is what was shown. When a file changed since, nothing is sent and the package is shown anew.
//   - Files that usually hold passwords never go along, keys in the text are blacked out, and files that look like data stay here
//     unless the owner lets one in. The owner can take out any file, also for good.
//   - What Atlas sends by itself has a limit in money for each month, and one in number for each day.
//   - The owner can also name a primary and a backup model for all projects. The backup is a model that is not on the internet. It takes the
//     place of the reviewer wherever a project has none of its own: the primary works, then the backup is loaded, looks, and repairs what it
//     found itself. The Governor takes the one off the card before the other goes on it. Without the backup the work stays as it is.
//   - Packages, answers and faults are in memory only and gone when Atlas closes. The record of changes says what was sent where, never the words.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Part, PartDeps } from '../parts.ts';
import type { Job } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { log } from '../log.ts';
import { reportOf, type ReportLine } from '../report.ts';
import { workWords } from '../told.ts';
import { budgetMb, calm, fitOf } from '../catalog.ts';
import { modelLabel, type Brain } from '../brains/types.ts';
import { brainFamily, guessSpeed } from '../mesh/scores.ts';
import { Workspaces } from '../workspace.ts';
import { ORDER, pack, readOpinion, repairAsk, standsNow, tokensOf, tryEdits, type Finding, type Opinion, type Pack, type Packed, type PackFile } from '../review.ts';

/** when: the owner presses the button, after work that Atlas could not confirm itself, or after every coding task. send: whether the package waits for the owner. repair: who picks the faults. never: files that never go along. */
/** brain '': the backup model of all projects, if there is one. NOBODY: none for this project. */
export type ReviewSettings = { brain: string; when: 'button' | 'unsure' | 'after'; send: 'ask' | 'always'; repair: 'ask' | 'self'; never: string[] };
/** For all projects. primary '': whichever is chosen under "Answered by". backup '': nobody. */
export type CodingModels = { primary: string; backup: string; when: ReviewSettings['when']; repair: ReviewSettings['repair'] };
export type FindingView = Finding & { state: 'open' | 'repairing' | 'made' | 'changed' | 'same' | 'unknown' };
/** What the screens get. ready: it waits for the owner's yes. left: changed files that cannot go along, and why. cost: in dollars, about; undefined: not known. */
export type ReviewView = { id: string; workspaceId: string; answer: string; round: number; by: 'you' | 'atlas'; /** skipped: the model that would look did the work itself. */ state: 'ready' | 'sending' | 'done' | 'failed' | 'stopped' | 'skipped'; createdAt: number;
  model: string; online: boolean; /** It is the backup model, which repairs what it finds itself. */ backup?: true; /** What Atlas's own checks found wrong. */ broken: string[]; company: string; files: Packed[]; left: { path: string; why: string }[]; tokens: number; cost?: number; print: string; hidden: number; jobId?: string; note?: string;
  opinion?: Omit<Opinion, 'findings'>; findings: FindingView[]; repair?: { jobId: string; made: number; state: 'running' | 'done' | 'failed' | 'stopped' } };
type Review = ReviewView & { brainId: string; answers: string[]; goal: string; coder: string; pack: Pack; off: Set<string>; on: Set<string>; earlier?: Finding[]; ctx: Partial<ToolCtx>; /** Found once, so that a look at the project in between does not change what was shown. */ around?: { near: string[]; names: string[] } };
/** What is remembered of finished work: only while Atlas runs. */
type Did = { ws: string; goal: string; coder: string; answers: string[]; list?: Job['plan']; checks: string[]; /** What was seen to be wrong, and that the work ended early. */ broken: string[]; /** The model that did it. */ by: string; sure: boolean; earlier?: Finding[]; round: number; ctx: Partial<ToolCtx> };

const KEY = 'review.workspaces', CODING = 'coding.models', NOBODY = 'none', SPENT = 'review.spent', BUDGET = 'review.budget', WHEN = ['button', 'unsure', 'after'], SEND = ['ask', 'always'], REPAIR = ['ask', 'self'];
const MOST_A_DAY = 30, USUAL_BUDGET = 10, MOST_DID = 60, MOST_KEPT = 20, MOST_NEAR = 8, MOST_NEVER = 200;
const MOST_LETTERS = 240_000;
/** About how long an answer is, its thinking included, for the price that is shown before. */
const ANSWER_TOKENS = 5000;
const CODE = /\.(html?|css|m?[jt]sx?|cjs|py|java|kt|cs|c|cc|cpp|h|hpp|go|rs|rb|php|swift|lua|sh|ps1|bat|sql|vue|svelte|json|ya?ml|toml|xml|svg)$/i;

/** The model itself: two entries with the same file, or the same model of the same server, are one. */
export function sameModel(a: Brain, b: Brain): boolean {
  const key = ({ row: { id, kind, config: c } }: Brain) => {
    if (typeof c.modelPath === 'string' && c.modelPath) { let f = path.resolve(c.modelPath); try { f = fs.realpathSync.native(f); } catch { /* as it is written */ } return process.platform === 'win32' ? f.toLowerCase() : f; }
    return typeof c.model === 'string' && c.model ? JSON.stringify([kind, c.url ?? c.provider ?? '', c.model]) : id;
  };
  return a.row.id === b.row.id || key(a) === key(b);
}
/** Who made a model, as far as its name says: two sizes from one maker tend to miss the same things. */
export function makerOf(family: string): string {
  if (/mistral|mixtral|ministral|devstral|codestral|magistral/.test(family)) return 'mistral';
  return /qwen|qwq|gemma|llama|phi|granite|deepseek|gpt-oss|glm|nemotron|inkling/.exec(family)?.[0].replace('qwq', 'qwen') ?? /^[a-z]+/.exec(family)?.[0] ?? family;
}
/** onCard: all of it runs on the graphics card. mark: how good it is at code. speed: words a second, about. */
export type Candidate = { id: string; name: string; maker: string; onCard: boolean; mark: number; speed: number };
const QUICK = 15;
/** The strongest model as the backup, and of the others, from another maker and fully on the card, the best that is quick. */
export function bestPair(list: Candidate[]): { primary: Candidate; backup: Candidate } | null {
  for (const backup of [...list].sort((a, b) => b.mark - a.mark)) {
    const can = list.filter(c => c.onCard && c.maker !== backup.maker), quick = can.filter(c => c.speed >= QUICK);
    const primary = quick.sort((a, b) => b.mark - a.mark)[0] ?? can.sort((a, b) => b.speed - a.speed)[0];
    if (primary) return { primary, backup };
  }
  return null;
}

function install(d: PartDeps) {
  const { core, routes, readJson, pin, fail } = d, { store, brains, jobs, workspaces, answers } = core;
  const all = new Map<string, Review>(), did = new Map<string, Did>();

  // ---------- what the owner chose

  const saved = (): Record<string, Partial<ReviewSettings>> => { const v = store.getSetting<unknown>(KEY, {}); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, Partial<ReviewSettings>> : {}; };
  const get = (ws: string): ReviewSettings => {
    const a = saved(), s = (Object.hasOwn(a, ws) ? a[ws] : undefined) ?? {}, b = typeof s.brain === 'string' && s.brain ? brains.get(s.brain) : undefined;
    // Anything damaged is read as the careful choice.
    return { brain: s.brain === NOBODY ? NOBODY : b?.caps.text && !b.pool ? b.row.id : '', when: WHEN.includes(s.when as string) ? s.when! : 'button', send: s.send === 'always' ? 'always' : 'ask', repair: s.repair === 'self' ? 'self' : 'ask', never: Array.isArray(s.never) ? s.never.filter(f => typeof f === 'string') : [] };
  };
  const put = (ws: string, next: ReviewSettings) => { const here = new Set(workspaces.list().map(w => w.id)); store.setSetting(KEY, { ...Object.fromEntries(Object.entries(saved()).filter(([id]) => here.has(id))), [ws]: next }); };
  const usable = (id: unknown): Brain | undefined => { const b = typeof id === 'string' && id ? brains.get(id) : undefined; return b?.caps.text && !b.pool ? b : undefined; };
  /** missing: a backup was chosen, and that model is not there any more. */
  const coding = (): CodingModels & { missing?: true } => {
    const v = store.getSetting<unknown>(CODING, {}), s = (v && typeof v === 'object' ? v : {}) as Partial<CodingModels>, backup = usable(s.backup)?.row.id ?? '';
    return { primary: usable(s.primary)?.row.id ?? '', backup, when: WHEN.includes(s.when as string) ? s.when! : 'unsure', repair: s.repair === 'ask' ? 'ask' : 'self', ...(s.backup && !backup ? { missing: true as const } : {}) };
  };
  /** Who looks at the work of this project, and how: its own choice first, then the backup model. */
  const chosen = (ws: string): ReviewSettings & { backup?: true } => {
    const s = get(ws); if (s.brain === NOBODY) return { ...s, brain: '' }; if (s.brain) return s;
    const c = coding(); return c.backup ? { ...s, brain: c.backup, when: c.when, repair: c.repair, send: 'ask', backup: true } : s;
  };
  const nameOf = (ws: string) => workspaces.list().find(w => w.id === ws)?.name ?? '';

  // ---------- money

  type Spent = { month: string; usd: number; day: string; n: number };
  const spent = (): Spent => { const day = new Date().toISOString().slice(0, 10), month = day.slice(0, 7), s = store.getSetting<Partial<Spent>>(SPENT, {}) ?? {}; return { month, usd: s.month === month && Number(s.usd) > 0 ? Number(s.usd) : 0, day, n: s.day === day && Number(s.n) > 0 ? Number(s.n) : 0 }; };
  const budget = (): number => { const n = store.getSetting<unknown>(BUDGET, USUAL_BUDGET); return typeof n === 'number' && n >= 0 && n <= 10_000 ? n : USUAL_BUDGET; };
  const costOf = (brainId: string, tokensIn: number, tokensOut: number): number | undefined => { const p = brains.get(brainId)?.row.config.price; return p && typeof p.in === 'number' && typeof p.out === 'number' ? (tokensIn * p.in + tokensOut * p.out) / 1_000_000 : undefined; };

  // ---------- the package

  /** A file as it is now. null: there is none. undefined: it may not be read or changed by this. */
  const textOf = (ws: string) => (p: string): string | null | undefined => {
    try {
      if (!p || Workspaces.describe(path.basename(p), 0).sensitive || Workspaces.inGit(p)) return undefined;
      const w = workspaces.get(ws), full = workspaces.resolve(w, p);
      if (!fs.existsSync(full)) return fs.lstatSync(full, { throwIfNoEntry: false }) ? undefined : null;
      const root = fs.realpathSync.native(w.path), real = fs.realpathSync.native(full);
      if (Workspaces.describe(path.basename(real), 0).sensitive || Workspaces.inGit(path.relative(root, real))) return undefined;
      const f: any = workspaces.read(ws, p); return f.kind === 'text' && !f.sensitive ? String(f.text) : undefined;
    } catch { return undefined; }
  };
  /** All that this work changed, from the first of its answers to now. */
  const changedIn = (ws: string, ids: string[]): { files: PackFile[]; left: { path: string; why: string }[] } => {
    const files = new Map<string, PackFile>(), left = new Map<string, string>(), now = textOf(ws);
    for (const id of ids) for (const f of answers.review(id, ws)) {
      if (f.dir || f.state === 'back') continue;
      if (f.private) { left.set(f.path, 'Files like this usually hold passwords or keys, so it never goes along.'); continue; }
      const after = now(f.path); if (after === undefined) { left.set(f.path, 'It is not a text file, or it is too large.'); continue; }
      const was = files.get(f.path) ?? (f.was ? files.get(f.was) : undefined); if (f.was) files.delete(f.was);
      let before: string | null | undefined = was ? was.before : undefined;
      if (!was) { const t = f.lost ? { why: f.lost } : answers.oneText(id, ws, f.path); before = 'why' in t && t.why ? undefined : (t as { before: string | null }).before; }
      if (before === after) { files.delete(f.path); continue; }
      files.set(f.path, { path: f.path, why: 'changed', change: after === null ? 'deleted' : before === null ? 'made' : was?.change === 'moved' ? 'moved' : f.change === 'deleted' ? 'changed' : f.change, ...(f.was ? { was: f.was } : {}), before, after });
    }
    return { files: [...files.values()], left: [...left].map(([p, why]) => ({ path: p, why })) };
  };
  const readme = (ws: string): PackFile | undefined => { const t = textOf(ws); for (const p of ['README.md', 'readme.md', 'Readme.md', 'README.txt', 'README']) { const after = t(p); if (after?.trim()) return { path: p, why: 'notes', after }; } return undefined; };

  /** Packs the work anew from the files as they are now. */
  const build = async (r: Review): Promise<void> => {
    const { files, left } = changedIn(r.workspaceId, r.answers), was = did.get(r.answer), b = brains.get(r.brainId); if (!b) throw fail(409, 'The model for the second opinion is not there any more. Choose another one.');
    if (!files.length) throw fail(409, left.length ? 'None of the files this work changed can go along, so there is nothing to look at.' : 'Nothing is different from before this work, so there is nothing to look at.');
    const { near, names } = r.around ??= (await core.parts.codeMap?.around(r.workspaceId, files.map(f => f.path))) ?? { near: [], names: [] } as { near: string[]; names: string[] }, read = textOf(r.workspaceId), notes = files.some(f => /(?:^|\/)readme/i.test(f.path)) ? undefined : readme(r.workspaceId);
    const more = near.filter(f => !files.some(x => x.path === f)).slice(0, MOST_NEAR).flatMap((p): PackFile[] => { const after = read(p); return after ? [{ path: p, why: 'near', after }] : []; });
    const ctx = b.row.config.ctx, room = Math.min(MOST_LETTERS, typeof ctx === 'number' ? Math.max(6000, Math.floor((ctx * 0.7) * 3) - ORDER.length) : b.managed ? 20_000 : MOST_LETTERS);
    r.pack = pack({ goal: r.goal, files: [...files, ...(notes ? [notes] : []), ...more], off: [...r.off, ...get(r.workspaceId).never.filter(f => !r.on.has(f))], on: r.on, list: was?.list, checks: was?.checks, names, earlier: r.earlier, room });
    r.files = r.pack.files; r.left = left; r.hidden = r.pack.hidden; r.tokens = tokensOf(r.pack.letters + ORDER.length);
    r.cost = r.online ? costOf(r.brainId, r.tokens, ANSWER_TOKENS) : undefined; r.print = crypto.createHash('sha256').update(`${r.brainId}\n${r.pack.text}`).digest('hex').slice(0, 24);
  };

  const view = (r: Review): ReviewView => { const { brainId, answers: _a, goal, coder, pack: _p, off, on, earlier, ctx, around, ...v } = r; return v; };
  const tell = (r: Review) => { if (all.get(r.id) === r) d.send('second-look', view(r)); };
  const ownCtx = (r: Review): ToolCtx => ({ userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: r.workspaceId, ...r.ctx });
  const reason = (r: Review, no: string) => `"${r.model}" cannot be asked, because ${no}.`;

  const tidy = (ws: string) => { const mine = [...all.values()].filter(x => x.workspaceId === ws && x.state !== 'sending' && x.repair?.state !== 'running'); for (const x of mine.slice(0, Math.max(0, mine.length - MOST_KEPT))) all.delete(x.id); };
  const prepare = async (answer: string, ws: string, by: 'you' | 'atlas', goal = ''): Promise<Review> => {
    const s = chosen(ws), b = s.brain ? brains.get(s.brain) : undefined; if (!b) throw fail(409, 'Choose who gives the second opinion');
    const was = did.get(answer); if (was && was.ws !== ws) throw fail(404, 'That answer is not from this workspace');
    if (jobs.live.has(answer) || jobs.held.has(answer)) throw fail(409, 'Atlas is still at work on this. Wait until it is finished.');
    const words = was?.goal || goal; if (!words) throw fail(409, 'Atlas does not know any more what was asked for here, so nobody can judge it.');
    const old = [...all.values()].find(r => r.answer === answer); if (old?.state === 'sending') throw fail(409, 'A second opinion on this is under way already.');
    const choice = (await core.parts.team.choices()).find((c: { id: string }) => c.id === b.row.id);
    const r: Review = { id: crypto.randomBytes(6).toString('hex'), workspaceId: ws, answer, round: was?.round ?? 1, by, state: 'ready', createdAt: Date.now(), model: b.row.name, online: choice?.online !== false, company: choice?.company ?? '', ...(s.backup ? { backup: true as const } : {}), broken: was?.broken ?? [], files: [], left: [], tokens: 0, print: '', hidden: 0, findings: [],
      brainId: b.row.id, answers: was?.answers ?? [answer], goal: words, coder: was?.coder ?? '', pack: { text: '', files: [], letters: 0, hidden: 0 }, off: new Set(), on: new Set(), earlier: was?.earlier, ctx: by === 'atlas' ? was?.ctx ?? {} : {} };
    // The owner's own press is not held to what the work was planned for, but the switches of the project still count.
    const no = await core.parts.team.blocked(ws, b.row.id, ownCtx(r)); if (no) throw fail(409, reason(r, no));
    await build(r);
    if (old) all.delete(old.id);
    all.set(r.id, r);
    tidy(ws); tell(r); return r;
  };

  // ---------- sending

  const send = async (r: Review, print?: string): Promise<void> => {
    if (r.state !== 'ready') throw fail(409, 'This was sent or stopped already.');
    const shown = r.print, sent = () => r.files.filter(f => f.send !== 'no').length;
    if (print !== undefined && print !== shown) throw fail(409, 'What would be sent is different from what you saw. Look at it once more.');
    // Taken before anything is waited for, so that two presses send it once.
    r.state = 'sending'; r.note = undefined;
    const back = (status: number, why: string) => { r.state = 'ready'; tell(r); return fail(status, why); };
    try { await build(r); } catch (e) { throw back((e as { status?: number }).status ?? 500, (e as Error).message); }
    if (r.print !== shown) throw back(409, 'Files changed since this was put together, so nothing was sent. Look at it once more, then send it.');
    const { text } = r.pack;       // exactly what the mark stands for, whatever happens while the switches are looked at
    if (!r.files.some(f => f.why === 'changed' && f.send !== 'no')) throw back(409, 'No changed file is left in it, so there is nothing to look at.');
    const no = await core.parts.team.blocked(r.workspaceId, r.brainId, ownCtx(r)); if (no) throw back(409, reason(r, no));
    if ((r.state as string) !== 'sending') return;      // stopped meanwhile
    let job: Job;
    try { job = jobs.submitText({ brainId: r.brainId, space: 'workspace', here: true, messages: [{ role: 'system', content: ORDER }, { role: 'user', content: text }] }); } catch (e) { throw back(409, (e as Error).message); }
    r.jobId = job.id;
    if (r.online) {
      const s = spent(); store.setSetting(SPENT, { ...s, n: s.n + 1 });
      store.logChange(r.by === 'atlas' ? 'atlas' : 'owner', `${sent()} ${sent() === 1 ? 'file' : 'files'} of the project "${nameOf(r.workspaceId)}" sent to "${r.model}" (${r.company}) for a second opinion`, null, null);
    }
    tell(r);
  };

  const finishReview = (r: Review, job: Job) => {
    if (r.state !== 'sending') return;
    if (r.online) { r.cost = costOf(r.brainId, job.tokensIn, job.tokensOut); if (r.cost) { const s = spent(); store.setSetting(SPENT, { ...s, usd: s.usd + r.cost }); } }
    if (job.result === 'stopped') { r.state = 'stopped'; r.note ??= 'Stopped. What was sent before that cannot be taken back.'; tell(r); return; }
    const said = job.partial.trim();
    if (job.result !== 'ok' || !said) { r.state = 'failed'; r.note = job.result === 'ok' ? 'The model gave no answer.' : job.detail || 'The model gave no answer.'; if (r.backup) r.note += ' The work stays as the first model left it.'; tell(r); return; }
    const { findings, ...opinion } = readOpinion(said, textOf(r.workspaceId), new Set(r.files.filter(f => f.send !== 'no').map(f => f.path)));
    r.opinion = opinion; r.findings = findings.map(f => ({ ...f, state: 'open' as const })); r.state = 'done';
    tell(r);
    // By itself only once, only what Atlas found in the files, and never a second round of it.
    const rule = chosen(r.workspaceId);
    if (r.round === 1 && rule.repair === 'self' && !!rule.backup === !!r.backup) {
      const ids = r.findings.filter(f => f.placed).map(f => f.id);
      if (ids.length || (r.backup && r.broken.length)) try { repair(r, ids); } catch (e) { r.note = `Atlas did not begin the repair by itself: ${(e as Error).message}`; tell(r); }
    }
  };

  // ---------- the repair

  const repair = (r: Review, ids: string[], other?: string): Job => {
    if (r.state !== 'done') throw fail(409, 'There is nothing to repair yet.');
    if (r.repair) throw fail(409, 'The repair was begun already.');
    const picked = r.findings.filter(f => ids.includes(f.id)), broken = r.backup ? r.broken : []; if (!picked.length && !broken.length) throw fail(400, 'Choose at least one thing to repair.');
    const w = workspaces.get(r.workspaceId), coder = r.backup ? r.brainId : other || r.coder;
    if (!w.write) throw fail(403, 'Atlas may only read here. Allow changes first.');
    if (!core.tools.enabled()) throw fail(409, 'Tools are switched off on the Tools screen, so Atlas cannot work on files. Switch them on first.');
    if (coder !== 'auto' && !brains.get(coder)?.caps.text) throw fail(409, 'The model that did this work is not there any more. Choose another one under "Answered by".');
    if ([...jobs.live.values(), ...jobs.held.values()].some(j => j.workspaceId === w.id && !j.helperOf)) throw fail(409, 'Atlas is at work in this workspace. Wait until that is finished.');
    if ((core.parts.flows?.held() ?? []).some((f: { workspaceId: string }) => f.workspaceId === w.id)) throw fail(409, 'Work that was cut off waits for you in this workspace. Resume it or leave it first.');
    // Worked out on the files as they are now: what does not fit any more goes to the model instead.
    const text = textOf(w.id), seen = new Set(r.files.filter(f => f.send !== 'no').map(f => f.path)); let texts = new Map<string, string>(); const made: FindingView[] = [], open: FindingView[] = [];
    for (const f of picked) { const t = f.edits.length ? tryEdits(f.edits, text, seen, texts) : { no: '' }; if ('texts' in t) { texts = t.texts; made.push(f); } else open.push(f); }
    const messages = [{ role: 'user' as const, content: repairAsk(r.goal, made, open, broken) }], after = r.answers;
    const job = jobs.submitText({ brainId: coder, space: 'workspace', workspaceId: w.id, tools: true, check: true, after, messages: [workWords(core, { workspaceId: w.id, space: 'workspace', messages }), ...messages] });
    job.whole = true;
    // The list of this work is what was chosen, and not what Atlas would read out of a text it wrote itself. Up to two things need none, as elsewhere (parts/plan.ts).
    if (picked.length > 2) job.plan = picked.map(f => ({ what: f.title, done: false, own: true as const }));
    // Before the model's first step: that waits for its turn, and this does not. All of it is a part of that answer, so it can be reviewed and undone with it.
    const failed: string[] = [];
    for (const [file, now] of texts) {
      try { const got = workspaces.write(w.id, file, now); answers.wrote(job.id, w.id, got); jobs.touched(job, [got.path]); jobs.outdate(job.id, got.path); } catch (e) { failed.push(file); log('review', 'a change could not be made: ' + (e as Error).message); }
    }
    if (failed.length) messages[0].content += `\n\n[Atlas] These files could not be changed after all, so make their changes yourself: ${failed.join(', ')}.`;
    for (const f of picked) f.state = 'repairing';
    r.repair = { jobId: job.id, made: made.filter(f => !f.edits.some(e => failed.includes(e.file))).length, state: 'running' };
    fixes.set(job.id, { r, made: new Set(made.map(f => f.id)), chosen: picked });
    tell(r); d.changed(); return job;
  };
  const fixes = new Map<string, { r: Review; made: Set<string>; chosen: FindingView[] }>();

  // ---------- when work ends

  const remember = (job: Job): Did => {
    const files = answers.review(job.id, job.workspaceId!), rep = reportOf(job, files), fix = fixes.get(job.id), was = fix && did.get(fix.r.answer), added = job.added ? (job.messages ?? []).filter(m => m.role === 'user' && !m.own).slice(-job.added).map(m => m.content.slice(0, 4000)) : [];
    const words = (l: ReportLine) => l.text + (l.names?.length ? ` ${l.names.join('; ')}` : ''), early = job.result === 'failed' ? [`The work ended early: ${job.detail || '-'}`.slice(0, 400)] : [];
    const now: Did = { ws: job.workspaceId!, goal: fix ? fix.r.goal : [job.goal ?? '', ...added].filter(Boolean).join('\n\nAdded later:\n'), coder: job.auto ? 'auto' : job.brainId, answers: fix ? [...fix.r.answers, job.id] : [job.id], list: fix ? was?.list : job.plan?.filter(l => !l.skip).map(l => ({ ...l })), sure: rep?.result === 'checked' && job.result === 'ok', by: job.brainId,
      broken: [...(rep?.failed ?? []).map(words), ...early],
      checks: [...early, ...(rep ? [...rep.failed, ...rep.unchecked, ...rep.passed].filter(l => !l.list).map(words) : [])], round: fix ? fix.r.round + 1 : 1, ...(fix ? { earlier: fix.chosen } : {}), ctx: { space: job.space, remote: job.touchedBy ?? job.ranOn, later: job.later } };
    did.delete(job.id); did.set(job.id, now); while (did.size > MOST_DID) did.delete(did.keys().next().value!);
    return now;
  };
  const skip = (answer: string, now: Did, b: Brain, backup: boolean) => {
    const r: Review = { id: crypto.randomBytes(6).toString('hex'), workspaceId: now.ws, answer, round: now.round, by: 'atlas', state: 'skipped', createdAt: Date.now(), model: b.row.name, online: false, company: '', ...(backup ? { backup: true as const } : {}), broken: now.broken, files: [], left: [], tokens: 0, print: '', hidden: 0, findings: [],
      note: backup ? 'The model that did this work is also your checker, so nobody else has checked it.' : 'The model that did this work also gives the second opinion in this project, so nobody else has checked it.',
      brainId: b.row.id, answers: now.answers, goal: now.goal, coder: now.coder, pack: { text: '', files: [], letters: 0, hidden: 0 }, off: new Set(), on: new Set(), ctx: now.ctx };
    all.set(r.id, r); tidy(now.ws); tell(r);
  };
  const byItself = async (job: Job, now: Did) => {
    const s = chosen(now.ws), b = s.brain ? brains.get(s.brain) : undefined;
    // Work that ended early is only the business of the backup: a reviewer on the internet costs money.
    if (!s.backup && job.result !== 'ok') return;
    if (!b || s.when === 'button' || (s.when === 'unsure' && now.sure) || now.round > 1 || !job.touchedAny?.some(f => CODE.test(f)) || jobs.closing) return;
    // Nobody judges their own work by itself. That is said, so that nobody thinks it was looked at.
    const by = brains.get(now.by); if (by && sameModel(by, b)) { skip(job.id, now, b, !!s.backup); return; }
    if (await core.parts.team.blocked(now.ws, b.row.id, { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: now.ws, ...now.ctx })) return;
    const r = await prepare(job.id, now.ws, 'atlas');
    if (chosen(now.ws).send !== 'always' && r.online) return;       // it waits for the owner
    if (r.online) {
      const { usd, n } = spent(), most = budget();
      const no = n >= MOST_A_DAY ? `Atlas sends at most ${MOST_A_DAY} a day by itself, and that is reached.` : r.cost !== undefined && usd + r.cost > most ? `With this one, your limit of $${most} a month would be passed.` : '';
      if (no) { r.note = `${no} It was not sent. You can still send it yourself.`; tell(r); return; }
    }
    if (jobs.live.size && [...jobs.live.values()].some(j => j.workspaceId === now.ws && !j.helperOf)) return;       // the owner went on already: what is on disk is not this work any more
    await send(r);
  };
  jobs.on('finished', (job: Job) => {
    const mine = [...all.values()].find(r => r.jobId === job.id && r.state === 'sending'); if (mine) { finishReview(mine, job); return; }
    if (job.kind !== 'text' || job.helperOf || job.userId !== 'owner' || !job.workspaceId || !workspaces.list().some(w => w.id === job.workspaceId)) return;
    const fix = fixes.get(job.id);
    if (!job.touchedAny?.length && !fix) return;
    try {
      const now = remember(job);
      if (fix) {
        fixes.delete(job.id);
        const text = textOf(fix.r.workspaceId); for (const f of fix.chosen) f.state = standsNow(f, fix.made.has(f.id), text);
        fix.r.repair!.state = job.result === 'ok' ? 'done' : job.result!; tell(fix.r); return;
      }
      if (job.result !== 'stopped') setImmediate(() => { byItself(job, now).catch(e => log('review', 'no second opinion: ' + (e as Error).message)); });
    } catch (e) { log('review', 'the end of an answer could not be looked at: ' + (e as Error).message); }
  });

  const stop = (r: Review, note?: string) => {
    if (r.state === 'ready') { all.delete(r.id); r.state = 'stopped'; d.send('second-look', { ...view(r), gone: true }); return; }
    if (r.state !== 'sending') return;
    if (note) r.note = note;
    if (r.jobId) void jobs.stopJob(r.jobId).catch(() => {}); else { r.state = 'stopped'; r.note ??= 'Stopped before anything was sent.'; tell(r); }
  };
  /** The owner chose something stricter: what is under way is looked at again at once. */
  const again = () => { for (const r of all.values()) if (r.state === 'sending') void core.parts.team.blocked(r.workspaceId, r.brainId, ownCtx(r)).then((no: string) => { if (no) stop(r, `Stopped, because ${no}.`); }); };
  core.parts.team.onChange(again);
  const before = workspaces.onSaved;
  workspaces.onSaved = () => { before?.(); const here = new Set(workspaces.list().map(w => w.id)); for (const r of [...all.values()]) if (!here.has(r.workspaceId)) { stop(r); all.delete(r.id); } for (const [id, x] of [...did]) if (!here.has(x.ws)) did.delete(id); };

  // ---------- for the screens

  const W = '([0-9a-f]{12})', R = '/api/second-look/of/([0-9a-f]{12})';
  const place = (id: string) => { const w = workspaces.list().find(x => x.id === id); if (!w) throw fail(404, 'That workspace does not exist'); return w; };
  const one = (id: string) => { const r = all.get(id); if (!r) throw fail(404, 'That second opinion is not there any more. Ask for it again.'); return r; };
  const names = (v: unknown): string[] => { if (!Array.isArray(v) || v.length > MOST_NEVER || v.some(f => typeof f !== 'string' || f.length > 1000)) throw fail(400, 'Choose the files'); return [...new Set(v as string[])]; };
  /** Where a model of this PC would run, in the words of the Models page. null: another program runs it, so Atlas cannot tell. */
  const fitOn = (b: Brain, hw: Awaited<ReturnType<typeof core.catalog.hardware>>) => {
    if (b.row.kind !== 'builtin-text' && !(b.row.kind === 'ollama' && b.place === 'this-pc')) return null;
    const size = (f: unknown) => { try { return typeof f === 'string' ? fs.statSync(f).size : 0; } catch { return 0; } }, c = b.row.config, bytes = b.row.kind === 'ollama' ? Number(c.sizeBytes) || 0 : size(c.modelPath); if (!bytes) return null;
    const f = fitOf(bytes, size(c.mmprojPath), hw, core.catalog.runMode(), undefined, b.experts?.()); return { ...f, mb: bytes / 1_048_576 };
  };
  const fitFor = (b: Brain, hw: Awaited<ReturnType<typeof core.catalog.hardware>>) => (b.row.kind === 'builtin-text' ? fitOn(b, hw) : null);
  /** A primary and a backup out of the models that are on this PC already and fit it. Only a proposal: the owner presses, or not. */
  const proposal = (ids: string[], hw: Awaited<ReturnType<typeof core.catalog.hardware>>) => {
    const { scores } = core.mesh, name = ({ id, name: n }: Candidate) => ({ id, name: n });
    const pair = bestPair(ids.flatMap((id): Candidate[] => {
      const b = brains.get(id)!, f = b.row.config.tools === false ? null : fitOn(b, hw); if (!f || f.fit === 'no') return [];
      const family = brainFamily(b), onCard = f.fit === 'great' || f.fit === 'ok', e = b.experts?.(), mb = e ? e.expertsMb + e.inputMb + e.restMb : f.mb;
      // A model of experts uses a small part of itself for each word (see mesh.ts).
      return [{ id, name: b.row.name, maker: makerOf(family), onCard, mark: scores.mark(family, 'coding', modelLabel(b.row), mb), speed: scores.speed(id) ?? guessSpeed(e ? mb / 4 : mb, onCard) }];
    }));
    return pair && { primary: name(pair.primary), backup: name(pair.backup) };
  };
  /** The entries that are the same model carry the same mark. */
  const twins = <T extends { id: string }>(list: T[]): (T & { twin: string })[] => { const seen: Brain[] = []; return list.map(c => { const b = brains.get(c.id)!; let one = seen.find(x => sameModel(x, b)); if (!one) seen.push(one = b); return { ...c, twin: one.row.id }; }); };
  const codingPage = async () => {
    const hw = calm(await core.catalog.hardware()), room = hw.gpu.found ? budgetMb(hw) : 0;
    const choices: { id: string; online: boolean }[] = (await core.parts.team.choices()).map((c: { id: string; online: boolean }) => { const b = brains.get(c.id)!, f = c.online ? null : fitFor(b, hw); return { ...c, ...(b.managed && b.usesLocalGpu ? { needMb: b.needMb() } : {}), ...(f ? { fit: f.fit, fitWords: f.words } : {}) }; });
    return { models: coding(), choices: twins(choices), roomMb: room, suggest: proposal(choices.filter(c => !c.online).map(c => c.id), hw) };
  };
  const page = async (ws: string) => ({ settings: get(ws), coding: coding(), choices: twins((await core.parts.team.choices()).map((c: { id: string }) => { const p = brains.get(c.id)?.row.config.price; return { ...c, ...(p ? { price: p } : {}) }; })), budget: budget(), spent: spent().usd, reviews: [...all.values()].filter(r => r.workspaceId === ws).map(view) });
  Object.assign(routes, {
    'GET /api/coding-models': () => codingPage(),
    // { primary?, backup?, when?, repair? } for all projects.
    'PUT /api/coding-models': async req => {
      const b = await readJson(req), { missing, ...was } = coding(), next = { ...was }; if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail(400, 'Choose one of the models in the list');
      const choices: { id: string; online: boolean }[] = await core.parts.team.choices(), one = (v: unknown) => { const c = v === '' ? null : choices.find(x => x.id === v); if (c === undefined) throw fail(400, 'Choose one of the models in the list'); return c; };
      if (b.primary !== undefined) next.primary = one(b.primary)?.id ?? '';
      if (b.backup !== undefined) {
        const c = one(b.backup); if (c?.online) throw fail(400, 'The checker works in every project, so it cannot be one on the internet. For one project you can choose such a model for a second opinion.');
        next.backup = c?.id ?? '';
      }
      if (b.when !== undefined) { if (!WHEN.includes(b.when)) throw fail(400, 'Choose when the checker works'); next.when = b.when; }
      if (b.repair !== undefined) { if (!REPAIR.includes(b.repair)) throw fail(400, 'Choose who picks what is repaired'); next.repair = b.repair; }
      const first = brains.get(next.primary), second = brains.get(next.backup);
      if (first && second && sameModel(first, second)) throw fail(400, 'Choose two different models. A model that looks at its own work tends to miss the same things again.');
      store.setSetting(CODING, next);
      const name = (id: string) => brains.get(id)?.row.name ?? '-';
      if (was.primary !== next.primary || was.backup !== next.backup || missing) store.logChange('owner', `Models for coding. Main model: ${name(next.primary)}. Checker: ${name(next.backup)}`, null, null);
      if (was.backup !== next.backup) for (const r of [...all.values()]) if (r.backup && r.state === 'ready') stop(r);
      d.changed(); return codingPage();
    },
    [`GET /api/second-look/${W}`]: (_q, _r, _u, m) => page(place(m[1]).id),
    [`PUT /api/second-look/${W}`]: async (req, _r, _u, m) => {
      const b = await readJson(req), w = place(m[1]), was = get(w.id), next = { ...was };
      if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail(400, 'Choose who gives the second opinion');
      if (b.brain !== undefined) { if (b.brain !== '' && b.brain !== NOBODY && !(await core.parts.team.choices()).some((c: { id: string }) => c.id === b.brain)) throw fail(400, 'Choose one of the models in the list'); next.brain = b.brain; }
      if (b.when !== undefined) { if (!WHEN.includes(b.when)) throw fail(400, 'Choose who gives the second opinion'); next.when = b.when; }
      if (b.send !== undefined) { if (!SEND.includes(b.send)) throw fail(400, 'Choose who gives the second opinion'); next.send = b.send; }
      if (b.repair !== undefined) { if (!REPAIR.includes(b.repair)) throw fail(400, 'Choose who gives the second opinion'); next.repair = b.repair; }
      if (b.never !== undefined) next.never = names(b.never);
      const most = b.budget; if (most !== undefined && !(typeof most === 'number' && most >= 0 && most <= 10_000)) throw fail(400, 'Type an amount in dollars, from 0 to 10,000');
      // "Always" lets code leave this PC without a question, so it needs the PIN, and so does every choice made while it holds. So does more money.
      if (next.send === 'always' || (most !== undefined && most > budget())) pin(req);
      if (most !== undefined && most !== budget()) { store.setSetting(BUDGET, most); store.logChange('owner', `Second opinions that Atlas sends by itself: at most $${most} a month`, null, null); }
      put(w.id, next);
      if (was.brain !== next.brain || was.send !== next.send || was.when !== next.when) store.logChange('owner', `Second opinion in the project "${w.name}": ${next.brain === NOBODY ? 'nobody' : next.brain ? `by "${brains.get(next.brain)?.row.name}", ${next.send === 'always' ? 'sent without asking' : 'Atlas asks before it sends'}` : 'as for all projects'}`, null, null);
      // A package that waits was made for the model that was chosen then.
      if (was.brain !== next.brain) for (const r of [...all.values()]) if (r.workspaceId === w.id && r.state === 'ready') stop(r);
      d.changed(); return page(w.id);
    },
    // { answer, goal? } goal: only used when Atlas does not know any more what was asked for.
    [`POST /api/second-look/${W}`]: async (req, _r, _u, m) => {
      const b = await readJson(req), w = place(m[1]); if (typeof b?.answer !== 'string' || !/^[\w-]{1,64}$/.test(b.answer)) throw fail(400, 'That answer is not from this workspace');
      return view(await prepare(b.answer, w.id, 'you', typeof b.goal === 'string' ? b.goal.trim().slice(0, 20_000) : ''));
    },
    /** Word for word what is sent. */
    [`GET ${R}/text`]: (_q, _r, _u, m) => { const r = one(m[1]); return { order: ORDER, text: r.pack.text }; },
    // { off, on, never? } the files that stay here this time, the data that may go along, and what never goes along in this project.
    [`POST ${R}/files`]: async (req, _r, _u, m) => {
      const b = await readJson(req), r = one(m[1]); if (r.state !== 'ready') throw fail(409, 'This was sent or stopped already.');
      const off = names(b?.off ?? []), on = names(b?.on ?? []); r.off = new Set(off); r.on = new Set(on);
      if (b?.never !== undefined) { const s = get(r.workspaceId); if (s.send === 'always') pin(req); put(r.workspaceId, { ...s, never: names(b.never) }); }
      await build(r); r.note = undefined; tell(r); return view(r);
    },
    // { print } the mark of the package that was on the screen: only that one is sent.
    [`POST ${R}/send`]: async (req, _r, _u, m) => { const b = await readJson(req), r = one(m[1]); if (typeof b?.print !== 'string') throw fail(400, 'What would be sent is different from what you saw. Look at it once more.'); r.by = 'you'; r.ctx = {}; await send(r, b.print); return view(r); },
    [`POST ${R}/stop`]: (_q, _r, _u, m) => { const r = one(m[1]); stop(r); return view(r); },
    // { findings: ids, brainId? }
    [`POST ${R}/repair`]: async (req, _r, _u, m) => { const b = await readJson(req), r = one(m[1]), job = repair(r, names(b?.findings ?? []), typeof b?.brainId === 'string' && b.brainId ? b.brainId : undefined); return { jobId: job.id, model: job.brainName, review: view(r) }; },
  } satisfies PartDeps['routes']);
}

export const part: Part = { name: 'online-review', install };
