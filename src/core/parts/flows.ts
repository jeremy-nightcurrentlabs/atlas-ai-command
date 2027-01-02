// Runs the ways of working (flows.ts): a few ordinary answers in a row that a person follows and steers in the Workspace.
//
//   - Every step is a job like any other. The work itself is the same request the Workspace sends, with the plan the person agreed to
//     as part of their words, so the list, the tests, the checker, undoing and the questions to the owner work in it unchanged.
//   - Making a plan and looking get only tools that look, whatever the workspace allows.
//   - One at a time in each workspace: two would change the same files.
//   - What was asked and planned is on disk only while a flow is unfinished, as with any request. After a restart a plan still waits
//     for its go, and work that was cut off is held until the person resumes or leaves it (tasks.ts): nobody may be there to watch it.
//   - Which model does which part is up to parts/team.ts where that is there. Otherwise the model that was chosen does all of it.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Part, PartDeps } from '../parts.ts';
import type { Job } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { runsOnInternet, type Brain, type ChatMessage } from '../brains/types.ts';
import { writeFileAtomic } from '../paths.ts';
import { log } from '../log.ts';
import { levelOf } from '../effort.ts';
import { workWords } from '../told.ts';
import { KINDS, MOST_CONTEXT, MOST_TYPED, checkAtEnd, checkNow, isKind, lookOrder, lookTools, planAsk, planFrom, planOrder, workAsk, workOrder, type FlowKind, type FlowStep, type FlowView, type StepId } from '../flows.ts';

/** Finished flows are remembered until Atlas closes, the newest ones of each workspace. */
const MOST_KEPT = 20;
const AUTO = 'auto', ASK_SHOWS = 200;
const PAUSED = 'Atlas is paused, so this waits. Press Open on the Dashboard to carry on.';
const AGAIN = 'Atlas was closed since this plan was made. Read it again before you say go.';
const BEFORE = 'Before this, something was read that belongs to this work. Keep it in mind.';
const LOOK_ONLY = 'Atlas may only read here, so nothing can be changed. Allow changes first, or choose "Review my changes" or "Explain this project".';

/** held: its job waits because the owner paused Atlas. far: a model on another PC wrote the plan, so the stricter rules hold for the work too. by: the model of the running step, when it is another one than was chosen for the whole. cut: why that step was stopped. aloud: the wish was spoken, see jobs.ts. turn: grows with every start and stop, so that what comes late is known as late. */
type Flow = FlowView & { aloud?: true; brainId: string; context?: string; after?: string[]; far?: string; turn: number; jobId?: string; held?: boolean; ac?: AbortController; by?: string; cut?: string };
type Again = { plan: string; say: string };

function install(d: PartDeps) {
  const { core } = d, { jobs, tools, brains, workspaces } = core;
  const file = path.join(core.paths.root, 'flows.json');
  const all = new Map<string, Flow>(), told = new Map<string, string>();
  let saved = '';

  const open = (f: Flow) => f.state === 'running' || f.state === 'waiting' || f.state === 'held';
  const stepOf = (f: Flow, id: StepId) => f.steps.find(s => s.id === id);
  const view = (f: Flow): FlowView => ({ id: f.id, workspaceId: f.workspaceId, kind: f.kind, goal: f.goal, state: f.state, ...(f.plan === undefined ? {} : { plan: f.plan }), ...(f.answer ? { answer: f.answer } : {}), steps: f.steps.map(s => (f.held && s.jobId && s.jobId === f.jobId ? { ...s, note: [s.note, PAUSED].filter(Boolean).join(' ') } : { ...s })), createdAt: f.createdAt });
  const save = () => {
    const now = JSON.stringify([...all.values()].filter(open).map(({ ac, turn, held, by, cut, ...f }) => f));
    if (now === saved) return;
    try { if (now === '[]') fs.rmSync(file, { force: true }); else writeFileAtomic(file, now); saved = now; } catch (e) { log('flows', 'the work under way could not be kept: ' + (e as Error).message); }
  };
  /** Tells the screens, when something is different. */
  const tell = (f: Flow) => {
    const v = view(f), now = JSON.stringify(v);
    if (told.get(f.id) === now) return;
    told.set(f.id, now); save(); d.send('flow', v);
  };
  const forget = (f: Flow) => { all.delete(f.id); told.delete(f.id); };

  // ---------- who does a part

  const text = (v: unknown, most: number, what: string): string => {
    if (v === undefined || v === null) return '';
    if (typeof v !== 'string') throw d.fail(400, `${what} must be text`);
    if (v.length > most) throw d.fail(413, `${what} is too long. Use at most ${most.toLocaleString('en-US')} letters.`);
    return v.trim();
  };
  /** Why a model cannot work on files here. '' : it can. */
  const cannot = (b: Brain | undefined): string => {
    if (!b?.caps.text) return b ? `"${b.row.name}" does not write answers. Choose a text model.` : 'That model is not there any more. Choose another one.';
    if (b.row.config.tools === false) return `"${b.row.name}" is set to work without tools, so it cannot read or change files. Choose another model.`;
    const hands = b.pool ? core.pool.handsOf(b) : null;
    return hands && !(hands.able && hands.on) ? `"${b.row.name}" is on ${b.pool!.peerName}, and models on that PC may not work on your files. Choose a model on this PC.` : '';
  };
  /** Can this kind of work be done here at this moment? Throws in words for the person. */
  const ready = (workspaceId: string, kind: FlowKind, brainId: string) => {
    const w = workspaces.get(workspaceId);
    if (!w.write && !KINDS[kind].looks) throw d.fail(403, LOOK_ONLY);
    if (!tools.enabled()) throw d.fail(409, 'Tools are switched off on the Tools screen, so Atlas cannot work on files. Switch them on first.');
    const no = brainId === AUTO ? '' : cannot(brains.get(brainId)); if (no) throw d.fail(400, no);
    return w;
  };
  const nameOf = (id: string) => brains.get(id)?.row.name;
  /** What Atlas asks with, under the number of the flow, so that one yes can count for all its parts. */
  const asker = (f: Flow, signal = new AbortController().signal): ToolCtx => ({ userId: 'owner', isOwner: true, space: 'workspace', workspaceId: f.workspaceId, jobId: f.id, signal, remote: f.far });
  /** The model of this step was permitted by the owner. Does that still hold? */
  const holds = (f: Flow, by = f.by) => !by || !core.parts.team || core.parts.team.still(f.workspaceId, by, asker(f)) === true;

  /** The model for a part. An online one only after a yes. Without one, the model that was chosen does the part, and the step says so. */
  const pick = async (f: Flow, step: FlowStep, signal: AbortSignal): Promise<{ id: string; note?: string }> => {
    const team = core.parts.team, part = step.id === 'build' ? 'build' : f.kind === 'review' ? 'check' : 'plan';
    let b: Brain | undefined;
    try { const got = await team?.brainFor?.(part, f.workspaceId, f.brainId), id = typeof got === 'string' ? got : got?.row?.id; b = id && id !== f.brainId ? brains.get(id) : undefined; if (id && id !== f.brainId && id !== AUTO && !b) return { id: f.brainId, note: 'The model chosen for this part is not there any more, so another one does it.' }; }
    catch { /* the model that was chosen does it */ }
    if (!b) return { id: f.brainId };
    const instead = nameOf(f.brainId), by = instead ? `"${instead}" does this part` : 'Atlas chooses another one';
    if (cannot(b)) return { id: f.brainId, note: `"${b.row.name}" cannot work on files here, so ${by}.` };
    const slow = setTimeout(() => { if (signal.aborted) return; step.note = `Atlas asks you first whether "${b!.row.name}" may be used.`; tell(f); }, ASK_SHOWS);
    let may = false;
    try { may = await team.allowed?.(f.workspaceId, b, asker(f, signal), part) === true; } catch { /* that is a no */ } finally { clearTimeout(slow); }
    return may ? { id: b.row.id } : { id: f.brainId, note: `"${b.row.name}" was not used, so ${by}.` };
  };

  // ---------- the steps

  const end = (f: Flow, state: 'done' | 'failed' | 'stopped') => {
    f.state = state; f.turn++; f.ac?.abort(); f.ac = undefined; f.jobId = f.by = undefined;
    for (const s of f.steps) if (s.state === 'running' || s.state === 'waiting' || s.state === 'held' || s.state === 'todo') { s.state = 'skipped'; if (s.id === 'check') delete s.note; }
    f.context = undefined;
    tools.jobEnded(f.id);
    tell(f);
    const old = [...all.values()].filter(x => x.workspaceId === f.workspaceId && !open(x));
    for (const x of old.slice(0, Math.max(0, old.length - MOST_KEPT))) forget(x);
  };
  const failed = (f: Flow, step: FlowStep, why: string) => { step.state = 'failed'; step.note = why; end(f, 'failed'); };

  /** Which files changed, for a look over the changes: from the version history, else from what the last answers did. */
  const changedIn = async (f: Flow): Promise<{ files: string[]; known: boolean }> => {
    if (f.kind !== 'review') return { files: [], known: false };
    const did = [...new Set((f.after ?? []).flatMap(id => core.answers.changes(id, f.workspaceId)).filter(c => c.change !== 'deleted' && !c.path.endsWith('/')).map(c => c.path))];
    try { const s = await workspaces.gitStatus(f.workspaceId); if (s.repo) return { files: s.files.map(x => x.path), known: true }; } catch { /* no history to be had */ }
    return { files: did, known: did.length > 0 };
  };

  const start = async (f: Flow, id: 'plan' | 'build' | 'look', again?: Again) => {
    const step = stepOf(f, id)!, turn = ++f.turn, ac = f.ac = new AbortController();
    core.parts.team?.joins(f.id);
    f.state = 'running'; f.by = f.cut = undefined; Object.assign(step, { state: 'running', note: undefined, jobId: undefined, model: undefined, online: undefined, company: undefined });
    tell(f);
    // Atlas is closing: what is under way stays on disk as it is, and nothing new begins.
    const late = () => jobs.closing || f.turn !== turn || f.state !== 'running';
    try {
      const changed = id === 'look' ? await changedIn(f) : { files: [], known: false }; if (late()) return;
      let who = await pick(f, step, ac.signal); if (late()) return;
      // Right before anything goes to it: is it still allowed?
      if (who.id !== f.brainId && !holds(f, who.id)) who = { id: f.brainId, note: `"${nameOf(who.id) ?? 'The chosen model'}" may not be used any more, so it was not.` };
      // The question may have waited for minutes: the workspace is looked at again.
      const w = ready(f.workspaceId, f.kind, who.id);
      const messages: ChatMessage[] = [{ role: 'user', content: id === 'plan' ? planAsk(f.goal, f.context, again) : id === 'build' ? workAsk(f.goal, f.plan ?? '', f.context) : planAsk(f.goal, f.context) }];
      if (id === 'build') { const told = workWords(core, { workspaceId: w.id, space: 'workspace', messages }), more = workOrder(f.kind, !!f.plan); messages.unshift(more ? { ...told, content: `${told.content} ${more}`, ...(told.short ? { short: `${told.short}\n${more}` } : {}) } : told); }
      else messages.unshift({ role: 'system', own: true, content: id === 'plan' ? planOrder(f.kind, w.name) : lookOrder(f.kind, w.name, changed.files, changed.known) });
      // What earlier answers of the conversation read, and the step that made the plan, goes along: it need not be read again.
      const made = id === 'build' ? stepOf(f, 'plan')?.jobId : undefined, before = [...f.after ?? [], made].filter((x): x is string => !!x && jobs.readings.knows(x));
      if (before.length) messages.splice(1, 0, ...before.flatMap(read => [{ role: 'user' as const, own: true, content: BEFORE }, { role: 'assistant' as const, content: 'I have read it.', read }]));
      // Words of strangers that came into the conversation before this count here too.
      const talks = core.parts.talks, said = talks?.current(`ws:${w.id}`), heard = (f.after ?? []).some(x => jobs.get(x)?.heard) || (!!said && !!talks.outside(said));
      const job = jobs.submitText({ brainId: who.id, messages, space: 'workspace', workspaceId: w.id, flowId: f.id, aloud: f.aloud, after: f.after, ...(heard ? { heard: 'earlier' as const } : {}), ...(id === 'build' ? { tools: true, check: true } : { tools: [...lookTools(f.kind).filter(n => tools.get(n)?.risk === 'look'), ...(f.aloud ? ['look_up'] : [])] }) });
      if (made) jobs.readings.hand(made, job.id);
      if (id === 'build' && f.far) job.touchedBy ??= f.far;       // before its first step: that waits for a turn
      if (who.id !== f.brainId) f.by = who.id;
      core.parts.team?.joins(f.id, job.id);
      f.jobId = step.jobId = job.id; step.note = who.note;
      onJob(job);
      tell(f);
    } catch (e) { if (!late()) failed(f, step, (e as Error).message); }
  };

  const flowOf = (job: Job) => [...all.values()].find(f => f.jobId === job.id && f.state === 'running');
  /** How a job stands, on the step it is for. */
  const onJob = (job: Job) => {
    if (job.helperOf) return;
    const f = flowOf(job), step = f?.steps.find(s => s.jobId === job.id); if (!f || !step || job.result) return;
    // The owner took the permission back, or allows less by now: it ends here, not after the last word.
    if (!f.cut && !holds(f)) { f.cut = `Stopped, because "${job.brainName}" may not be used here any more.`; void jobs.stopJob(job.id); return; }
    who(step, job);
    f.held = (job.state === 'queued' || job.state === 'paused') && core.ownerSwitch.state !== 'open';
    if (step.id === 'build') {
      const check = stepOf(f, 'check')!; delete check.note; Object.assign(check, checkNow(job));
      const h = job.helpers?.findLast(x => x.role === 'checker' || x.role === 'tester'), by = h && jobs.get(h.id); if (by) who(check, by);
    }
    tell(f);
  };
  const who = (step: FlowStep, job: Job) => {
    const b = brains.get(job.awayId ?? job.brainId); step.model = job.brainName; step.online = b ? runsOnInternet(b) : undefined;
    step.company = step.online && b ? (brains.view(b) as { company?: string }).company : undefined;
  };

  const onFinished = (job: Job) => {
    if (job.helperOf) return;
    const f = flowOf(job), step = f?.steps.find(s => s.jobId === job.id); if (!f || !step) return;
    who(step, job); f.held = false;
    const said = job.partial.trim(); f.jobId = undefined;
    if (step.id !== 'plan' && said) f.answer = said;
    if (job.result === 'stopped') { stopped(step, job); if (f.cut) step.note = step.note!.replace('Stopped.', f.cut); end(f, 'stopped'); return; }
    if (job.result !== 'ok') { failed(f, step, job.detail || 'The model gave no answer.'); return; }
    if (step.id !== 'plan') {
      step.state = 'done';
      const check = stepOf(f, 'check'); if (check) { delete check.note; Object.assign(check, checkAtEnd(job, core.answers.review(job.id, f.workspaceId))); }
      end(f, 'done'); return;
    }
    const { plan, cut } = planFrom(said);
    f.plan = plan; f.far ??= job.touchedBy ?? job.ranOn; f.state = step.state = 'waiting';
    const note = !plan ? 'The model wrote no plan. Write one yourself, say what you want and have it made anew, or stop.' : cut ? 'The plan was very long, so only its first part is kept. Read it before you say go.' : '';
    if (note) step.note = [step.note, note].filter(Boolean).join(' ');
    tell(f);
  };
  const stopped = (step: FlowStep, job?: Job) => { step.state = 'skipped'; step.note = job?.touchedAny?.length ? 'Stopped. What it changed so far stays, and can be undone.' : 'Stopped.'; };

  /** detail: why work that was held ends, for the history. */
  const stop = async (f: Flow, detail = 'stopped by the owner') => {
    if (!open(f)) return;
    const job = f.jobId ? jobs.live.get(f.jobId) ?? jobs.held.get(f.jobId) : undefined, step = f.steps.find(s => s.state === 'running' || s.state === 'waiting' || s.state === 'held');
    if (step) stopped(step, job);
    if (step?.id === 'build' && job?.partial.trim()) f.answer = job.partial.trim();
    // Ended first: what the job still says after this is late.
    end(f, 'stopped');
    if (job && !jobs.dropHeld(job.id, detail)) await jobs.stopJob(job.id);
  };

  // ---------- after a restart, and when a folder goes

  try {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8')) as Flow[]; let at = 0;
    for (const f of Array.isArray(kept) ? kept : []) {
      if (typeof f?.id !== 'string' || !isKind(f.kind) || !Array.isArray(f.steps) || !workspaces.list().some(w => w.id === f.workspaceId)) { if (typeof f?.jobId === 'string') void jobs.stopJob(f.jobId).catch(() => {}); continue; }      // held work without its folder is still told about (tasks.ts)
      // The job knows the work it belongs to, also when Atlas was closed before this was noted here.
      const step = f.steps.find(s => s.state === 'running' || s.state === 'waiting' || s.state === 'held'), job = f.jobId ??= [...jobs.held.values()].find(j => j.flowId === f.id)?.id; f.turn = at++;
      if (!step) { if (job) void jobs.stopJob(job).catch(() => {}); continue; }
      all.set(f.id, f);
      if (step.state === 'waiting') { if (!step.note?.includes(AGAIN)) step.note = [step.note, AGAIN].filter(Boolean).join(' '); continue; }
      f.state = step.state = 'held'; step.note = 'Atlas was closed before this was finished.';
      const check = stepOf(f, 'check'); if (check) { check.state = 'todo'; delete check.note; }
      // Without its job the step begins anew: the job had ended, or there was none yet.
      if (job && !jobs.held.has(job)) { f.jobId = undefined; void jobs.stopJob(job).catch(() => {}); }
    }
    save();
  } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { log('flows', 'the work that was under way could not be read'); fs.rmSync(file, { force: true }); } }

  /** The person wants a held flow to go on. The model of its step is chosen as at the beginning, so an online one needs a new yes. */
  const resume = async (f: Flow, note: string, brainId?: string): Promise<void> => {
    const step = f.steps.find(s => s.state === 'held'), job = f.jobId ? jobs.held.get(f.jobId) : undefined;
    if (f.state !== 'held' || !step) throw d.fail(409, 'This is not waiting to be resumed any more.');
    if (brainId) f.brainId = brainId;
    if (job?.touchedBy) f.far ??= job.touchedBy;
    ready(f.workspaceId, f.kind, f.brainId);
    if (!job) { f.jobId = undefined; return start(f, step.id as 'plan' | 'build' | 'look'); }
    const turn = ++f.turn, ac = f.ac = new AbortController(), late = () => jobs.closing || f.turn !== turn || f.state !== 'running';
    core.parts.team?.joins(f.id);
    f.state = step.state = 'running'; f.by = f.cut = undefined; delete step.note; tell(f);
    /** It could not go on: it is held as before, with the reason. */
    const back = (why: string) => { f.turn++; f.state = step.state = 'held'; f.by = undefined; step.note = why; tell(f); };
    try {
      let who = await pick(f, step, ac.signal); if (late()) return;
      if (who.id !== f.brainId && !holds(f, who.id)) who = { id: f.brainId, note: `"${nameOf(who.id) ?? 'The chosen model'}" may not be used any more, so it was not.` };
      ready(f.workspaceId, f.kind, who.id);
      if (who.id !== f.brainId) f.by = who.id;
      core.parts.team?.joins(f.id, job.id);
      step.note = who.note;
      onJob(jobs.resumeHeld(job.id, { note, brainId: who.id }));
      tell(f);
    } catch (e) { if (late()) return; back((e as Error).message); throw e; }
  };
  /** For parts/tasks.ts. */
  core.parts.flows = {
    held: () => [...all.values()].filter(f => f.state === 'held').map(f => ({ ...view(f), jobId: f.jobId, brainId: f.brainId })),
    /** The work a job is a step of, whatever state it is in. */
    of: (jobId: string) => { const f = [...all.values()].find(x => x.jobId === jobId); return f && { ...view(f), jobId: f.jobId, brainId: f.brainId }; },
    jobOf: (id: string) => all.get(id)?.jobId,
    resume: (id: string, note: string, brainId?: string) => { const f = all.get(id); if (!f) throw d.fail(404, 'That is not there any more. Start it again.'); return resume(f, note, brainId); },
    leave: async (id: string, note?: string, detail?: string) => { const f = all.get(id); if (!f) return; const step = f.steps.find(s => s.state === 'held'); await stop(f, detail); if (note && step) { step.note = note; tell(f); } },
    ready: (id: string) => { const f = all.get(id); if (f) ready(f.workspaceId, f.kind, f.brainId); },
  };

  const before = workspaces.onSaved;
  workspaces.onSaved = () => {
    before?.();
    // Looked at a moment later: the list is being written right now.
    setImmediate(() => { if (jobs.closing || !all.size) return; const there = new Set(workspaces.list().map(w => w.id)); for (const f of [...all.values()]) if (!there.has(f.workspaceId)) { void stop(f).catch(() => {}); forget(f); } });
  };
  const paused = () => { for (const f of all.values()) { const j = f.jobId ? jobs.live.get(f.jobId) : undefined; if (j) onJob(j); } };
  core.parts.team?.onChange(paused);
  jobs.on('job', onJob); jobs.on('finished', onFinished); core.ownerSwitch.on('change', paused);

  // ---------- what the screens ask for

  const ID = '([0-9a-f]{12})';
  const get = (id: string) => { const f = all.get(id); if (!f) throw d.fail(404, 'That is not there any more. Start it again.'); return f; };
  const waiting = (id: string) => {
    const f = get(id);
    if (f.state === 'running') throw d.fail(409, 'Atlas is still at work on this. Wait until the plan is there, or stop it.');
    if (f.state === 'held') throw d.fail(409, 'This was cut off when Atlas closed. Resume it or leave it first.');
    if (f.state !== 'waiting') throw d.fail(409, 'This has ended already. Start it again.');
    return f;
  };
  Object.assign(d.routes, {
    'GET /api/flows': (_req, _res, url) => { const id = url.searchParams.get('workspaceId'); return { flows: [...all.values()].filter(f => !id || f.workspaceId === id).map(view) }; },
    'POST /api/flows': async req => {
      const b = await d.readJson(req);
      if (b.live === true) core.parts.home?.workAloud.may();
      if (!isKind(b.kind)) throw d.fail(400, 'Choose what Atlas should do');
      const k = KINDS[b.kind as FlowKind], goal = text(b.goal, MOST_TYPED, 'What you want') || k.goal, context = text(b.context, MOST_CONTEXT, 'What goes along with it') || undefined;
      if (!goal) throw d.fail(400, b.kind === 'fix' ? 'Say what goes wrong' : 'Say what you want to have built');
      const brainId = String(b.brainId ?? ''), w = ready(String(b.workspaceId ?? ''), b.kind, brainId);
      const other = [...all.values()].find(f => f.workspaceId === w.id && open(f));
      if (other) throw d.fail(409, other.state === 'held' ? `Work that was cut off when Atlas closed waits for you in this workspace ("${KINDS[other.kind].title}"). Resume it or leave it first.` : other.state === 'waiting' ? `A plan is waiting for you in this workspace ("${KINDS[other.kind].title}"). Say go or stop it first.` : `Atlas is still at work in this workspace ("${KINDS[other.kind].title}"). Wait until it is finished, or stop it first.`);
      const f: Flow = { id: crypto.randomBytes(6).toString('hex'), workspaceId: w.id, kind: b.kind, goal, state: 'running', createdAt: Date.now(), brainId, context, turn: 0, aloud: b.live === true || b.aloud === true || undefined,
        after: Array.isArray(b.after) ? b.after.filter((x: unknown): x is string => typeof x === 'string' && x.length <= 64).slice(-4) : undefined,
        steps: Object.entries(k.steps).map(([id, title]) => ({ id: id as StepId, title: title!, state: 'todo' })) };
      all.set(f.id, f);
      // A small wish is done quicker than a plan for it is read.
      const plan = stepOf(f, 'plan'), small = !!plan && levelOf(goal) === 'easy';
      if (small) { plan.state = 'skipped'; plan.note = 'This is small, so it is done without a plan.'; }
      await begun(start(f, k.looks ? 'look' : small ? 'build' : 'plan'));
      return view(f);
    },
    [`POST /api/flows/${ID}/go`]: async (req, _res, _u, m) => {
      const b = await d.readJson(req), f = waiting(m[1]), plan = b.plan === undefined ? f.plan ?? '' : text(b.plan, MOST_TYPED, 'The plan');
      if (!plan) throw d.fail(400, 'The plan is empty. Write what should be done, or stop.');
      ready(f.workspaceId, f.kind, f.brainId);
      f.plan = plan; const step = stepOf(f, 'plan')!; step.state = 'done'; delete step.note;
      core.parts.team?.again(f.id);
      await begun(start(f, 'build'));
      return view(f);
    },
    // plan: what the person had changed in it before they asked for it anew.
    [`POST /api/flows/${ID}/again`]: async (req, _res, _u, m) => {
      const b = await d.readJson(req), f = waiting(m[1]), say = text(b.say, MOST_TYPED, 'What should be different'), plan = b.plan === undefined ? f.plan ?? '' : text(b.plan, MOST_TYPED, 'The plan');
      if (b.live === true) { core.parts.home?.workAloud.may(); f.aloud = true; }
      if (!say) throw d.fail(400, 'Say what should be different');
      ready(f.workspaceId, f.kind, f.brainId);
      core.parts.team?.again(f.id);
      await begun(start(f, 'plan', { plan: plan || '(none)', say }));
      return view(f);
    },
    [`POST /api/flows/${ID}/stop`]: async (req, _res, _u, m) => {
      const f = get(m[1]);
      // Work that was cut off when Atlas closed: with this it cannot be resumed any more. Stopping what is at work never needs the PIN.
      if (f.state === 'held' || (f.jobId && jobs.held.has(f.jobId))) d.pin(req);
      await stop(f); return view(f);
    },
  } satisfies PartDeps['routes']);
}
/** The answer to the screen has the number of the job in it when that is there at once. It never waits for a question to the owner. */
const begun = (going: Promise<void>) => Promise.race([going, new Promise<void>(r => { setTimeout(r, 100).unref(); })]);

export const part: Part = { name: 'flows', install };
