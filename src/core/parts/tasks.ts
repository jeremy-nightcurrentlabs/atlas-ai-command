// Work in a workspace that Atlas was closed in the middle of. It does not go on by itself: jobs.ts holds it, and here the person sees
// how far it came and chooses. Resume it, restore the files to how they were before it, or leave everything as it is.
//
//   - A task is one answer, or the way of working (flows.ts) that answer is a step of.
//   - Nothing that was cut off is done again by itself, and no yes from before counts. The model hears what was cut off and which
//     files are different now, and is told that what the person changed stays.
//   - What changed while Atlas was closed is found by names, sizes and dates. No file is read for it.
//   - Its words are on disk only while it is held. Of finished answers only the files are known (answers.ts), and those can be restored too.
import type { Part, PartDeps } from '../parts.ts';
import type { Job, PlanLine, Ran, Under } from '../jobs.ts';
import type { FlowKind, FlowView } from '../flows.ts';
import type { Preview, Reviewed } from '../answers.ts';
import { log } from '../log.ts';
import { Workspaces } from '../workspace.ts';

/** mine: the task had a hand in this file. Otherwise somebody else changed it while Atlas was closed. */
export type Since = { path: string; now: 'changed' | 'gone' | 'new'; mine: boolean };
/** cut: what was being done when Atlas closed. trouble: why it cannot be resumed as things are. id: the answer, or the flow when its step had no answer yet. */
export type Task = { id: string; flowId?: string; kind?: FlowKind; workspaceId: string; goal: string; plan?: PlanLine[]; planText?: string; startedAt: number; closedAt: number;
  files: Reviewed[]; since: Since[]; cut?: { tool: string; title: string; what: string }; ran?: Ran[]; model: string; state: 'held'; trouble?: string };
export type TaskPreview = { files: Preview[]; commands: boolean; write: boolean };
type HeldFlow = FlowView & { jobId?: string; brainId: string };
type Held = { id: string; job?: Job; flow?: HeldFlow; workspaceId: string };

const MOST_SINCE = 200, MOST_NAMED = 30, MOST_FINISHED = 20;
/** The project is looked through at most this often for the screens. */
const FRESH_MS = 3000;
const GONE = 'The workspace of this task was removed from Atlas, so it cannot be resumed or restored. What it changed is still in the folder.';
const flat = (s: string, n = 200) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, n);

/** What the model is told when the work goes on. */
export function resumeNote(o: { closedAt: number; cut?: Under; since: Since[]; restored?: boolean }): string {
  const names = o.since.filter(f => !Workspaces.describe(f.path.split('/').pop()!, 0).sensitive), said = names.slice(0, MOST_NAMED).map(f => `- ${flat(f.path)} (${f.now === 'gone' ? 'not there any more' : f.now})`);
  return [`[Atlas] Atlas was closed while you were in the middle of this, on ${new Date(o.closedAt).toLocaleString('en-US')}, and the person wants you to go on now. Do not start over: go on from where you were.`,
    o.cut ? `This was cut off, and it is not known how far it came: ${flat(o.cut.title, 80)}${o.cut.what ? `, ${flat(o.cut.what, 400)}` : ''}. Atlas did not do it again. See how things stand before you ask for it anew.` : '',
    names.length ? `These files are different from how they were when Atlas closed:\n${said.join('\n')}${names.length > said.length ? `\nand ${names.length - said.length} more` : ''}\nSomebody else changed them. What they changed stays: work with it, and do not put your earlier version back.` : '',
    o.restored ? 'The person took back some of what you had changed. Do not make those changes again unless the request needs them.' : '',
    'Read a file again before you change it. What you tested before may not hold any more, so test again at the end.'].filter(Boolean).join('\n\n');
}

async function install(d: PartDeps) {
  const { core } = d, { jobs, workspaces, answers } = core;
  const flows = (): HeldFlow[] => core.parts.flows?.held() ?? [];
  // A command that was cut off by a crash: what it left is found by comparing with the copies from before it.
  const ready: Promise<void> = Promise.resolve(core.parts.beforeCommand?.recover([...jobs.held.keys(), ...jobs.live.keys()])).catch(e => { log('tasks', 'what the last command changed could not be found out: ' + (e as Error).message); });

  const all = (): Held[] => {
    const f = flows(), of = new Map(f.filter(x => x.jobId).map(x => [x.jobId!, x]));
    return [...[...jobs.held.values()].map((job): Held => ({ id: job.id, job, flow: of.get(job.id), workspaceId: job.workspaceId! })),
      ...f.filter(x => !x.jobId || !jobs.held.has(x.jobId)).map((flow): Held => ({ id: flow.id, flow, workspaceId: flow.workspaceId }))];
  };
  const find = (id: string) => all().find(t => t.id === id || t.flow?.id === id);
  const closedAt = (t: Held) => t.job?.heldSince ?? t.flow!.createdAt;
  const there = (id: string) => workspaces.list().find(w => w.id === id);

  // ---------- what is different now

  const looked = new Map<string, { at: number; since: Since[] }>();
  /** Files that are not as they were when Atlas closed: those of the task by their fingerprints, all others by their dates. */
  const sinceOf = (t: Held, fresh = false): Since[] => {
    const had = looked.get(t.id); if (had && !fresh && Date.now() - had.at < FRESH_MS) return had.since;
    const w = there(t.workspaceId); if (!w?.exists || w.waiting) return [];
    const mine = answers.since(t.id, w.id).map((f): Since => ({ ...f, mine: true })), own = new Set(answers.review(t.id, w.id).flatMap(f => [f.path, f.was])), out = [...mine];
    try {
      const at = closedAt(t);
      for (const f of workspaces.findFiles(w.id, '**').files) { if (f.changedAt <= at || out.length >= MOST_SINCE) break; if (!own.has(f.path) && !mine.some(m => m.path === f.path)) out.push({ path: f.path, now: 'changed', mine: false }); }
    } catch (e) { log('tasks', 'the project could not be looked through: ' + (e as Error).message); }
    looked.set(t.id, { at: Date.now(), since: out });
    return out;
  };
  const cutOf = (t: Held) => t.job?.under?.findLast(u => !u.asking);
  /** Why it cannot go on as things are. undefined: it can. */
  const trouble = (t: Held): string | undefined => {
    const w = there(t.workspaceId); if (!w) return GONE;
    if (!w.exists || w.waiting) return w.why ?? 'The folder of this workspace is not there right now. Connect the drive it is on or put the folder back. Then you can resume.';
    try { if (t.flow) core.parts.flows.ready(t.flow.id); else if (!w.write && t.job?.touchedAny?.length) return 'This workspace is look only now, so the work cannot go on. Allow changes in it first.'; else if (!core.tools.enabled()) return 'Tools are switched off on the Tools screen, so Atlas cannot work on files. Switch them on first.'; } catch (e) { return (e as Error).message; }
    return t.job && !t.flow && !core.brains.get(t.job.brainId) ? 'The model that worked on this is not there any more. Choose another one.' : undefined;
  };
  const view = (t: Held): Task => {
    const w = there(t.workspaceId), { job, flow } = t, cut = cutOf(t), why = trouble(t);
    return { id: t.id, ...(flow ? { flowId: flow.id, kind: flow.kind, ...(flow.plan ? { planText: flow.plan } : {}) } : {}), workspaceId: t.workspaceId, goal: flow?.goal ?? job?.goal ?? '', ...(job?.plan ? { plan: job.plan } : {}),
      startedAt: flow?.createdAt ?? job!.createdAt, closedAt: closedAt(t), files: w ? answers.review(t.id, w.id) : [], since: sinceOf(t), ...(cut ? { cut: { tool: cut.tool, title: cut.title, what: cut.what } } : {}), ...(job?.ran ? { ran: job.ran } : {}),
      model: job?.brainName ?? core.brains.get(flow!.brainId)?.row.name ?? 'Atlas', state: 'held', ...(why ? { trouble: why } : {}) };
  };
  const tell = (workspaceId: string) => { d.send('tasks', { workspaceId }); d.changed(); };

  // ---------- what the person chooses

  /** Held work must be there; a finished answer is known by its workspace. */
  const place = (id: string, url: URL) => {
    const t = find(id), ws = t?.workspaceId ?? url.searchParams.get('workspaceId') ?? '', w = there(ws);
    if (!w) throw d.fail(404, t ? GONE : 'That workspace does not exist');
    if (!t && jobs.live.has(id)) throw d.fail(409, 'Atlas is still at work on this. Wait until it is finished, or stop it first.');
    return { t, w, id: t?.id ?? id };
  };
  const held = (id: string) => { const t = find(id); if (!t) throw d.fail(404, 'That work is not waiting any more'); return t; };
  const leave = async (t: Held, note: string, detail?: string) => { looked.delete(t.id); if (t.flow) await core.parts.flows.leave(t.flow.id, note); if (t.job) jobs.dropHeld(t.job.id, detail); tell(t.workspaceId); };
  const going = new Set<string>();

  Object.assign(d.routes, {
    'GET /api/tasks': async (_req, _res, url) => { await ready; const ws = url.searchParams.get('workspaceId'); return { tasks: all().filter(t => !ws || t.workspaceId === ws).map(view).sort((a, b) => b.closedAt - a.closedAt) }; },
    'GET /api/tasks/finished': (_req, _res, url) => {
      const w = workspaces.get(url.searchParams.get('workspaceId') ?? ''), busy = (id: string) => jobs.live.has(id) || jobs.held.has(id);
      return { tasks: answers.list(w.id).filter(a => !busy(a.answer) && a.files > 0).slice(0, MOST_FINISHED).map(a => ({ id: a.answer, at: a.at, result: a.result, files: a.files })) };
    },
    'GET /api/tasks/([\\w-]{1,64})/preview': async (_req, _res, url, m) => {
      await ready;
      const { w, id } = place(m[1], url), files = answers.preview(id, w.id);
      return { files, commands: files.some(f => f.by), write: w.write } satisfies TaskPreview;
    },
    // { brainId? } another model does the rest. A yes for an online one is asked for anew, so the answer may come before the work goes on.
    'POST /api/tasks/([\\w-]{1,64})/resume': async (req, _res, _url, m) => {
      d.pin(req); const b = await d.readJson(req); await ready;
      const t = held(m[1]), other = b?.brainId === undefined ? undefined : String(b.brainId);
      if (going.has(t.id)) throw d.fail(409, 'This is being resumed already.');
      const why = trouble(t); if (why && !(other && there(t.workspaceId)?.exists)) throw d.fail(409, why);
      const since = sinceOf(t, true), note = resumeNote({ closedAt: closedAt(t), cut: cutOf(t), since, restored: answers.stands(t.id, t.workspaceId).undone }), job = t.job;
      if (job && since.length) {
        // What was checked was another project than the one that is there now.
        job.ran = job.ran?.map(r => ({ ...r, stale: true }));
        for (const l of job.plan ?? []) if (l.by === 'atlas') l.rev = -1;
      }
      going.add(t.id);
      try {
        if (t.flow) await begun(core.parts.flows.resume(t.flow.id, note, other)); else jobs.resumeHeld(job!.id, { note, brainId: other });
      } finally { going.delete(t.id); }
      looked.delete(t.id); tell(t.workspaceId);
      return { jobId: job?.id ?? core.parts.flows.jobOf(t.flow!.id), ...(t.flow ? { flowId: t.flow.id } : {}) };
    },
    // { over? } files that were changed later and are restored all the same. A copy of what is there is kept first.
    'POST /api/tasks/([\\w-]{1,64})/restore': async (req, _res, url, m) => {
      d.pin(req); const b = await d.readJson(req); await ready;
      const over: unknown = b?.over ?? []; if (!Array.isArray(over) || over.some(p => typeof p !== 'string')) throw d.fail(400, 'Choose the files to restore');
      const { t, w, id } = place(m[1], url);
      if (going.has(id)) throw d.fail(409, 'Atlas is still at work on this. Wait until it is finished, or stop it first.');
      // Held work that had changed nothing yet has nothing to restore, and ends.
      const out = t && !answers.stands(id, w.id).steps ? { undone: [], left: [], again: false } : answers.undo(id, w.id, undefined, new Set(over as string[]));
      core.parts.solutions?.forget(id);
      const files = answers.preview(id, w.id);
      if (t && !out.again) await leave(t, 'Everything is as it was before this work.', 'its changes were taken back after Atlas was closed'); else tell(w.id);
      return { ...out, files };
    },
    'POST /api/tasks/([\\w-]{1,64})/leave': async (req, _res, _url, m) => { d.pin(req); await ready; const t = held(m[1]); await leave(t, 'Not resumed. What it changed so far stays, and can be undone.'); return { ok: true }; },
  } satisfies PartDeps['routes']);

  // The owner takes a workspace out: its held work goes with it, and the record of changes says so.
  let known = new Set(workspaces.list().map(w => w.id));
  const before = workspaces.onSaved;
  workspaces.onSaved = () => {
    before?.();
    setImmediate(() => {
      if (jobs.closing) return;
      const now = new Set(workspaces.list().map(w => w.id)), gone = all().filter(t => known.has(t.workspaceId) && !now.has(t.workspaceId)); known = now;
      for (const t of gone) { core.store.logChange('owner', 'Work that was cut off ended, because its workspace was removed', null, null); void leave(t, 'Its workspace was removed.').catch(() => {}); }
    });
  };
}
/** Asking the owner about an online model may take minutes. The screen is answered at once, and follows the flow. */
const begun = (work: Promise<void>) => { work.catch(() => { /* the step says why */ }); return Promise.race([work, new Promise<void>(r => { setTimeout(r, 150).unref(); })]); };

export const part: Part = { name: 'tasks', install };
