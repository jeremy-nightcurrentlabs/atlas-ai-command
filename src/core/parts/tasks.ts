// Work in a workspace that Atlas was closed in the middle of. It does not go on by itself: jobs.ts holds it, and here the person sees
// how far it came and chooses. Resume it, restore the files to how they were before it, or leave everything as it is.
//
//   - A task is one answer, or the way of working (flows.ts) that answer is a step of.
//   - Nothing that was cut off is done again by itself, and no yes from before counts. The model hears what was cut off and which
//     files are different now, and is told that what the person changed stays.
//   - What changed while Atlas was closed is found by names, sizes and dates. No file is read for it.
//   - Its words are on disk only while it is held. Of finished answers only the files are known (answers.ts), and those can be restored too.
import type { Part, PartDeps } from '../parts.ts';
import type { ToolCtx } from '../tools/types.ts';
import type { Job, PlanLine, Ran, Under } from '../jobs.ts';
import type { FlowKind, FlowView } from '../flows.ts';
import type { Preview, Reviewed } from '../answers.ts';
import { log } from '../log.ts';
import { Workspaces } from '../workspace.ts';

/** mine: the task had a hand in this file. Otherwise somebody else changed it while Atlas was closed. */
export type Since = { path: string; now: 'changed' | 'gone' | 'new'; mine: boolean };
/** cut: what was being done when Atlas closed. trouble: why it cannot be resumed as things are. id: the answer, or the flow when its step had no answer yet.
 *  sinceMore: not everything could be looked at, so more may be different than since tells. choose: another model may be named with Resume.
 *  note: why it did not go on when it was last resumed. resuming: the owner is asked about its online model right now. */
export type Task = { id: string; flowId?: string; kind?: FlowKind; workspaceId: string; goal: string; plan?: PlanLine[]; planText?: string; startedAt: number; closedAt: number;
  files: Reviewed[]; since: Since[]; cut?: { tool: string; title: string; what: string }; ran?: Ran[]; model: string; state: 'held'; trouble?: string; sinceMore?: true; choose?: true; note?: string; resuming?: true };
export type TaskPreview = { files: Preview[]; commands: boolean; write: boolean };
type HeldFlow = FlowView & { jobId?: string; brainId: string };
type Held = { id: string; job?: Job; flow?: HeldFlow; workspaceId: string };

const MOST_SINCE = 200, MOST_NAMED = 30, MOST_FINISHED = 20;
/** The project is looked through at most this often for the screens. */
const FRESH_MS = 3000;
const GONE = 'The workspace of this task was removed from Atlas, so it cannot be resumed or restored. What it changed is still in the folder.';
const NOT_HERE = 'A command was cut off in this task, and what it changed can only be found out in its folder, which is not there right now. Connect the drive it is on or put the folder back, then try again. Nothing is lost until then.';
const BUSY = 'This is being resumed already.', WORKING = 'Atlas is still at work on this. Wait until it is finished, or stop it first.';
/** Tools that change files themselves. What a command changed is found by comparing (before-command.ts). */
const FILE_TOOL = /^(write|edit|delete|move|rename|copy|make)_/;
const flat = (s: string, n = 200) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, n);

/** What the model is told when the work goes on. */
export function resumeNote(o: { closedAt: number; cut?: Under; since: Since[]; more?: boolean; restored?: boolean }): string {
  const names = o.since.filter(f => !Workspaces.describe(f.path.split('/').pop()!, 0).sensitive), said = names.slice(0, MOST_NAMED).map(f => `- ${flat(f.path)} (${f.now === 'gone' ? 'not there any more' : f.now})`);
  return [`[Atlas] Atlas was closed while you were in the middle of this, on ${new Date(o.closedAt).toLocaleString('en-US')}, and the person wants you to go on now. Do not start over: go on from where you were.`,
    o.cut ? `This was cut off, and it is not known how far it came: ${flat(o.cut.title, 80)}${o.cut.what ? `, ${flat(o.cut.what, 400)}` : ''}. Atlas did not do it again. See how things stand before you ask for it anew.` : '',
    names.length ? `These files are different from how they were when Atlas closed:\n${said.join('\n')}${names.length > said.length ? `\nand ${names.length - said.length} more` : ''}\nSomebody else changed them. What they changed stays: work with it, and do not put your earlier version back.` : '',
    o.more ? 'Atlas could not look at everything in the project, so other files may be different too.' : '',
    o.restored ? 'The person took back some of what you had changed. Do not make those changes again unless the request needs them.' : '',
    'Read a file again before you change it. What you tested before may not hold any more, so test again at the end.'].filter(Boolean).join('\n\n');
}

async function install(d: PartDeps) {
  const { core } = d, { jobs, workspaces, answers } = core;
  const flows = (): HeldFlow[] => core.parts.flows?.held() ?? [];
  /** The work in steps that a job is a step of. It may be asking for its model right now, and is no less its own then. */
  const flowOf = (job: Job): HeldFlow | undefined => core.parts.flows?.of(job.id);
  // A command that was cut off by a crash: what it left is found by comparing with the copies from before it.
  const ready: Promise<void> = Promise.resolve(core.parts.beforeCommand?.recover([...jobs.held.keys(), ...jobs.live.keys()])).catch(e => { log('tasks', 'what the last command changed could not be found out: ' + (e as Error).message); });

  const all = (): Held[] => [...[...jobs.held.values()].map((job): Held => ({ id: job.id, job, flow: flowOf(job), workspaceId: job.workspaceId! })),
      ...flows().filter(x => !x.jobId || !jobs.held.has(x.jobId)).map((flow): Held => ({ id: flow.id, flow, workspaceId: flow.workspaceId }))];
  const find = (id: string) => all().find(t => t.id === id || t.flow?.id === id);
  const closedAt = (t: Held) => t.job?.heldSince ?? t.flow!.createdAt;
  const there = (id: string) => workspaces.list().find(w => w.id === id);

  // ---------- what is different now

  const looked = new Map<string, { at: number; since: Since[]; more: boolean }>();
  /** Files that are not as they were when Atlas closed: those of the task by their fingerprints, all others by their dates. */
  const sinceOf = (t: Held, fresh = false): { since: Since[]; more: boolean } => {
    const had = looked.get(t.id); if (had && !fresh && Date.now() - had.at < FRESH_MS) return had;
    const w = there(t.workspaceId); if (!w?.exists || w.waiting) return { since: [], more: true };
    const mine = answers.since(t.id, w.id).map((f): Since => ({ ...f, mine: true })), own = new Set(answers.review(t.id, w.id).flatMap(f => [f.path, f.was])), out = [...mine]; let more = false;
    try {
      const at = closedAt(t), { files, complete } = workspaces.findFiles(w.id, '**'); more = !complete;
      for (const f of files) {
        if (f.changedAt <= at) break;
        // What Atlas itself put back is nobody's change, as long as it is as it was right after that.
        if (own.has(f.path) || mine.some(m => m.path === f.path) || t.job?.putBack?.[f.path] === f.changedAt) continue;
        if (out.length >= MOST_SINCE) { more = true; break; }
        out.push({ path: f.path, now: 'changed', mine: false });
      }
    } catch (e) { more = true; log('tasks', 'the project could not be looked through: ' + (e as Error).message); }
    const got = { at: Date.now(), since: out, more }; looked.set(t.id, got); return got;
  };
  // Files can be put back from more than one place, also one by one while the task is held.
  const undo = answers.undo.bind(answers);
  answers.undo = (id, ws, only, over) => {
    const out = undo(id, ws, only, over); if (!jobs.held.has(id)) return out;
    looked.delete(id);
    try {
      const back = new Set(out.undone), left = new Set(out.left.map(l => l.path)), within = (p: string, all: Set<string>) => p.split('/').some((_, i, a) => all.has(a.slice(0, i + 1).join('/')));
      jobs.notePutBack(id, Object.fromEntries(workspaces.findFiles(ws, '**').files.filter(f => within(f.path, back) && !within(f.path, left)).map(f => [f.path, f.changedAt])));
    } catch (e) { log('tasks', 'what was put back could not be noted: ' + (e as Error).message); }
    return out;
  };
  const cutOf = (t: Held) => t.job?.under?.findLast(u => !u.asking);
  /** Why it cannot go on as things are. undefined: it can. other: another model was named, so that the one it had does not matter. */
  const trouble = (t: Held, other = false): string | undefined => {
    const w = there(t.workspaceId); if (!w) return GONE;
    if (!w.exists || w.waiting) return w.why ?? 'The folder of this workspace is not there right now. Connect the drive it is on or put the folder back. Then you can resume.';
    try { if (t.flow) { if (!other) core.parts.flows.ready(t.flow.id); } else if (!w.write && t.job?.touchedAny?.length) return 'This workspace is look only now, so the work cannot go on. Allow changes in it first.'; else if (!core.tools.enabled()) return 'Tools are switched off on the Tools screen, so Atlas cannot work on files. Switch them on first.'; } catch (e) { return (e as Error).message; }
    return t.job && !t.flow && !other && !core.brains.get(t.job.brainId) ? 'The model that worked on this is not there any more. Choose another one.' : undefined;
  };
  /** Another model than the one it had may be named with Resume: that one is gone, or the owner did not want it. */
  const mayChoose = (t: Held) => { const id = t.flow?.brainId ?? t.job!.brainId; return (id !== 'auto' && !core.brains.get(id)) || (!t.flow && tried.has(t.id)); };
  const view = (t: Held): Task => {
    const w = there(t.workspaceId), { job, flow } = t, cut = cutOf(t), why = trouble(t), { since, more } = sinceOf(t), note = tried.get(t.id);
    return { id: t.id, ...(flow ? { flowId: flow.id, kind: flow.kind, ...(flow.plan ? { planText: flow.plan } : {}) } : {}), workspaceId: t.workspaceId, goal: flow?.goal ?? job?.goal ?? '', ...(job?.plan ? { plan: job.plan } : {}),
      startedAt: flow?.createdAt ?? job!.createdAt, closedAt: closedAt(t), files: w ? answers.review(t.id, w.id) : [], since, ...(more ? { sinceMore: true as const } : {}), ...(cut ? { cut: { tool: cut.tool, title: cut.title, what: cut.what } } : {}), ...(job?.ran ? { ran: job.ran } : {}),
      model: job?.brainName ?? core.brains.get(flow!.brainId)?.row.name ?? 'Atlas', state: 'held', ...(why ? { trouble: why } : {}),
      ...(mayChoose(t) ? { choose: true as const } : {}), ...(note ? { note } : {}), ...(going.has(t.id) ? { resuming: true as const } : {}) };
  };
  const tell = (workspaceId: string) => { d.send('tasks', { workspaceId }); d.changed(); };

  // ---------- what the person chooses

  /** Held work must be there; a finished answer is known by its workspace. */
  const place = (id: string, url: URL) => {
    const t = find(id), ws = t?.workspaceId ?? url.searchParams.get('workspaceId') ?? '', w = there(ws);
    if (!w) throw d.fail(404, t ? GONE : 'That workspace does not exist');
    if (!t && jobs.live.has(id)) throw d.fail(409, WORKING);
    return { t, w, id: t?.id ?? id };
  };
  /** The drive may have been away when Atlas started: what a command left is found out now, before anybody decides anything. */
  const found = async (id: string) => { await ready; if (await core.parts.beforeCommand?.recoverOne(id) === false) throw d.fail(409, NOT_HERE); looked.delete(id); };
  const held = (id: string) => { const t = find(id); if (!t) throw d.fail(404, 'That work is not waiting any more'); return t; };
  const leave = async (t: Held, note: string, detail?: string) => { looked.delete(t.id); tried.delete(t.id); if (t.flow) await core.parts.flows.leave(t.flow.id, note, detail); if (t.job) jobs.dropHeld(t.job.id, detail); going.get(t.id)?.abort(); tell(t.workspaceId); };
  /** Being resumed, until that has really ended: a question about its model may wait for minutes. Nothing else happens to it meanwhile. */
  const going = new Map<string, AbortController>();
  /** Why it did not go on when it was last resumed. */
  const tried = new Map<string, string>();
  /** Steps that went on without the record of their work, and the online model each one was allowed. */
  const alone = new Map<string, { flowId: string; holds: () => boolean }>();

  /** A step of work in steps whose record is lost, so nobody knows any more what the owner allowed for it. An online model needs a yes first. */
  const goAlone = async (job: Job, note: string, other: string | undefined, signal: AbortSignal) => {
    const team = core.parts.team, flowId = job.flowId!, ws = job.workspaceId!, brain = core.brains.get(other && other !== 'auto' ? other : job.brainId);
    if (team && brain) {
      const ctx: ToolCtx = { userId: 'owner', isOwner: true, space: 'workspace', workspaceId: ws, jobId: flowId, signal, remote: job.touchedBy }, id = brain.row.id, holds = () => team.still(ws, id, ctx) === true;
      team.joins(flowId, job.id); team.again(flowId);
      const may = await team.allowed(ws, brain, ctx) === true;
      if (jobs.closing) return;
      if (signal.aborted) { core.tools.jobEnded(flowId); return; }
      if (!may || !holds()) { core.tools.jobEnded(flowId); throw d.fail(409, `"${brain.row.name}" was not allowed to work on this, so nothing was sent to it. The work still waits. Resume it again, or choose another model for it.`); }
      alone.set(job.id, { flowId, holds });
    }
    try { jobs.resumeHeld(job.id, { note, brainId: other }); } catch (e) { alone.delete(job.id); core.tools.jobEnded(flowId); throw e; }
  };
  core.parts.team?.onChange(() => { for (const [id, a] of alone) if (!a.holds()) void jobs.stopJob(id).catch(() => {}); });
  jobs.on('finished', (j: Job) => { const a = alone.get(j.id); if (a) { alone.delete(j.id); core.tools.jobEnded(a.flowId); } });

  /** What may not be as it was, though everything that can be restored is. '': nothing. */
  const notAll = (t: Held, id: string, ws: string, left: string[]): string => {
    const cut = cutOf(t), gone = [...new Set([...answers.preview(id, ws).filter(f => f.state === 'lost').map(f => f.path), ...left])], names = gone.slice(0, 5).join(', ') + (gone.length > 5 ? ` and ${gone.length - 5} more` : '');
    return [cut && FILE_TOOL.test(cut.tool) ? `Atlas was closed in the middle of "${flat(cut.title, 80)}"${cut.what ? ` (${flat(cut.what)})` : ''}, and it is not known how far that came. Look at that file.` : '', gone.length ? `Not restored: ${names}.` : ''].filter(Boolean).join(' ');
  };

  Object.assign(d.routes, {
    'GET /api/tasks': async (_req, _res, url) => {
      await ready; const ws = url.searchParams.get('workspaceId');
      // Work in steps that is just being resumed is shown with its steps, and what it asks.
      const mine = () => all().filter(t => (!ws || t.workspaceId === ws) && (!t.flow || t.flow.state === 'held'));
      for (const t of mine()) if (there(t.workspaceId)?.exists) await core.parts.beforeCommand?.recoverOne(t.id).catch(() => { /* told when it is resumed or restored */ });
      return { tasks: mine().map(view).sort((a, b) => b.closedAt - a.closedAt) }; },
    'GET /api/tasks/finished': (_req, _res, url) => {
      const w = workspaces.get(url.searchParams.get('workspaceId') ?? ''), busy = (id: string) => jobs.live.has(id) || jobs.held.has(id);
      return { tasks: answers.list(w.id).filter(a => !busy(a.answer) && a.files > 0).slice(0, MOST_FINISHED).map(a => ({ id: a.answer, at: a.at, result: a.result, files: a.files })) };
    },
    'GET /api/tasks/([\\w-]{1,64})/preview': async (_req, _res, url, m) => {
      await ready;
      const { w, id } = place(m[1], url); await found(id);
      const files = answers.preview(id, w.id);
      return { files, commands: files.some(f => f.by), write: w.write } satisfies TaskPreview;
    },
    // { brainId? } another model does the rest. A yes for an online one is asked for anew, so the answer may come before the work goes on.
    'POST /api/tasks/([\\w-]{1,64})/resume': async (req, _res, _url, m) => {
      d.pin(req); const b = await d.readJson(req); await ready;
      const other = b?.brainId === undefined ? undefined : String(b.brainId), id = held(m[1]).id;
      if (going.has(id)) throw d.fail(409, BUSY);
      await found(id);
      const t = held(id); if (going.has(id) || (t.flow && t.flow.state !== 'held')) throw d.fail(409, BUSY);
      const why = trouble(t, !!other); if (why) throw d.fail(409, why);
      const { since, more } = sinceOf(t, true), note = resumeNote({ closedAt: closedAt(t), cut: cutOf(t), since, more, restored: answers.stands(t.id, t.workspaceId).undone }), job = t.job;
      if (job && (since.length || more)) {
        // What was checked was another project than the one that is there now.
        job.ran = job.ran?.map(r => ({ ...r, stale: true }));
        for (const l of job.plan ?? []) if (l.by === 'atlas') l.rev = -1;
      }
      const ac = new AbortController(); let over = false; going.set(id, ac); tried.delete(id);
      const work = (async () => { if (t.flow) await core.parts.flows.resume(t.flow.id, note, other); else if (job!.flowId) await goAlone(job!, note, other, ac.signal); else jobs.resumeHeld(job!.id, { note, brainId: other }); })()
        .catch(e => { if (find(id)) tried.set(id, (e as Error).message); throw e; })
        .finally(() => { over = true; going.delete(id); looked.delete(id); if (!jobs.closing) tell(t.workspaceId); });
      await begun(work);
      if (!over) tell(t.workspaceId);
      const now = jobs.live.get(job?.id ?? core.parts.flows.jobOf(t.flow!.id) ?? '');
      return { jobId: job?.id ?? now?.id, ...(t.flow ? { flowId: t.flow.id } : {}), ...(now ? { model: now.brainName } : {}), ...(over ? {} : { asking: true }) };
    },
    // { over? } files that were changed later and are restored all the same. A copy of what is there is kept first.
    'POST /api/tasks/([\\w-]{1,64})/restore': async (req, _res, url, m) => {
      d.pin(req); const b = await d.readJson(req); await ready;
      const over: unknown = b?.over ?? []; if (!Array.isArray(over) || over.some(p => typeof p !== 'string')) throw d.fail(400, 'Choose the files to restore');
      await found(place(m[1], url).id);
      const { t, w, id } = place(m[1], url);
      if (going.has(id) || (t?.flow && t.flow.state !== 'held')) throw d.fail(409, BUSY);
      // Held work that had changed nothing yet has nothing to restore, and ends.
      const out = t && !answers.stands(id, w.id).steps ? { undone: [], left: [], again: false } : answers.undo(id, w.id, undefined, new Set(over as string[]));
      core.parts.solutions?.forget(id);
      const files = answers.preview(id, w.id);
      if (!t || out.again) { tell(w.id); return { ...out, files }; }
      const not = notAll(t, id, w.id, out.left.map(l => l.path));
      await leave(t, not ? `What Atlas could restore is as it was before this work. ${not}` : 'Everything is as it was before this work.', 'its changes were taken back after Atlas was closed');
      return { ...out, files, ...(not ? { note: not } : {}) };
    },
    'POST /api/tasks/([\\w-]{1,64})/leave': async (req, _res, _url, m) => {
      d.pin(req); const id = held(m[1]).id; if (!going.has(id)) await found(id);
      const t = held(id); if (going.has(id) || (t.flow && t.flow.state !== 'held')) throw d.fail(409, BUSY);
      await leave(t, 'Not resumed. What it changed so far stays, and can be undone.'); return { ok: true };
    },
  } satisfies PartDeps['routes']);

  // The owner takes a workspace out: its held work goes with it, and the record of changes says so.
  let known = new Set(workspaces.list().map(w => w.id));
  const before = workspaces.onSaved;
  workspaces.onSaved = () => {
    const were = all();       // before anybody else ends what is in it
    before?.();
    setImmediate(() => {
      if (jobs.closing) return;
      const now = new Set(workspaces.list().map(w => w.id)), gone = were.filter(t => known.has(t.workspaceId) && !now.has(t.workspaceId)); known = now;
      for (const t of gone) { core.store.logChange('owner', 'Work that was cut off ended, because its workspace was removed', null, null); void leave(t, 'Its workspace was removed.').catch(() => {}); }
    });
  };

  // What the card says rests on the workspace, the models and the switch for tools. When one of them is another now, the screens look again.
  const rests = () => { const models = core.brains.list().map(b => [b.row.id, b.row.name, b.row.config.tools]), on = core.tools.enabled(); return new Map(workspaces.list().map(w => [w.id, JSON.stringify([w.name, w.path, w.write, w.free, w.exists, w.waiting, on, models])])); };
  let was = rests(), soon = false;
  const logged = core.store.logged;
  core.store.logged = () => {
    logged?.();
    if (soon) return; soon = true;
    setImmediate(() => {
      soon = false; if (jobs.closing) return;
      const now = rests(), old = was; was = now;
      for (const id of new Set(all().map(t => t.workspaceId))) if (now.get(id) !== old.get(id)) tell(id);
    });
  };
}
/** Asking the owner about an online model may take minutes. The screen is answered at once, and follows the flow. */
const begun = (work: Promise<void>) => { work.catch(() => { /* the step says why */ }); return Promise.race([work, new Promise<void>(r => { setTimeout(r, 150).unref(); })]); };

export const part: Part = { name: 'tasks', install };
