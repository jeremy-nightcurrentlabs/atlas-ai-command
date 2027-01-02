// The Workspace page of the owner's phone (../../ui/member/workspace.js). desk.ts says what the words in this list mean.
import { lineDiff } from '../linediff.ts';
import { Workspaces } from '../workspace.ts';
import { asksHere, DeskError, NOT_FREE, type Allowed, type Asked } from './desk.ts';

/** Saved versions: what the phone may do with them. Naming who saves, and where a project is sent to, is set on the PC. */
const GIT = new Set(['stage', 'stage-all', 'unstage', 'save', 'undo-file', 'branch', 'switch', 'fetch', 'pull', 'push']);
/** Letters of one answer's changes, and of one file's. */
const MOST_CHANGES = 400_000, MOST_ONE = 60_000, MOST_FILES = 200, MOST_KEPT = 500, WORDS = 160;

const isPrivate = (p: unknown) => Workspaces.describe(String(p ?? '').split(/[\\/]/).pop()!, 0).sensitive;
/** The folder where git keeps its own things may hold a key for the address, and no page shows it. */
const notGit = (a: Asked) => { if (Workspaces.inGit(a.query.get('path') ?? '')) throw new DeskError(403, 'That can only be done on the PC'); };
/** What is in a file that usually holds passwords or keys needs the PIN, where one is set. */
const guarded = (a: Asked, p: unknown) => { if (isPrivate(p)) a.core.safety.needUnlocked(a.ticket); };
/** Is this an address on a network? Anything else is a place on this PC. */
const NET = /^(?:https?|ssh|git):\/\/|^[\w.-]{2,}@[\w.-]+:/;
/** Where a folder stands, without the name and the email address in its versions (only whether there are any), and without an address that is a place on this PC. */
function stands(out: any) {
  if (!out?.repo) return out;
  const { who, remote, sendsTo, upstream, ...s } = out, to = String(sendsTo || remote || '');
  return { ...s, files: s.files.map((f: any) => (isPrivate(f.path) ? { ...f, private: true } : f)), sent: !!upstream, signs: !!(who?.name && who.email), sends: !!to, sendsTo: NET.test(to) ? to : '',
    sendsToNote: s.sendsToNote && [remote, sendsTo].reduce((t: string, x: string) => (x && !NET.test(x) ? t.replaceAll(x, () => '...') : t), s.sendsToNote) };
}
/** One of the owner's own answers. Of work that was forgotten since Atlas was started only the files are known, and only the owner works in a workspace. */
function mine(a: Asked, id: string) {
  const j = a.core.jobs.get(id);
  if (j && (j.userId !== 'owner' || j.helperOf)) throw new DeskError(404, 'Atlas does not know that answer any more');
  return j;
}
/** What was asked for, in the owner's own words. '': not known any more. */
function about(a: Asked, id: string): string {
  const said = a.core.jobs.get(id)?.messages?.findLast(m => m.role === 'user' && !m.own)?.content, s = typeof said === 'string' ? said.replaceAll(/\s+/g, ' ').trim() : '';
  return s.length > WORDS ? s.slice(0, WORDS - 3).trimEnd() + '...' : s;
}
/** What one answer changed here, file by file, with the lines before and after. */
function changes(a: Asked) {
  const [ws, id] = a.ids, { answers, workspaces } = a.core, j = mine(a, id), all = answers.changes(id, ws), { steps, undone } = answers.stands(id, ws);
  if (!all.length && !undone) throw new DeskError(404, 'Atlas does not know that answer any more');
  const texts = new Map(answers.texts(id, ws).map(t => [t.path, t])); let room = MOST_CHANGES;
  const files = all.slice(0, MOST_FILES).map(c => { const t = texts.get(c.path), diff = t && room > 0 ? lineDiff(t.before, t.after, Math.min(room, MOST_ONE)) : ''; room -= diff.length; return { path: c.path, change: c.change, diff }; });
  return { about: about(a, id), files, more: all.length - files.length, undone: undone && !steps, canUndo: steps && (!j || !!j.result) && workspaces.get(ws).write };
}
/** A kept copy beside the file as it is now. */
function beside(out: any, a: Asked) {
  const [ws] = a.ids, { workspaces } = a.core, k = workspaces.kept(ws).find(x => x.id === a.query.get('kept')), text = out?.text;
  if (!k || typeof text !== 'string') return { text: null };
  guarded(a, k.path);
  let now: string | null = null, there = true;
  try { const f: any = workspaces.read(ws, k.path); if (f.kind === 'text') now = String(f.text); } catch (e) { if ((e as { status?: number }).status !== 404) throw e; there = false; }
  return { text, there, same: now === text, diff: now === null || now === text ? '' : lineDiff(now, text, MOST_ONE) };
}

export const workspaceDesk: Allowed[] = [
  { ask: 'GET /workspaces/<ws>/tree', check: notGit },
  { ask: 'GET /workspaces/<ws>/file', exact: true, check: notGit, seen: (out, a) => { guarded(a, out.name); return out; } },
  { ask: 'GET /workspaces/<ws>/raw', check: notGit },
  { ask: 'GET /workspaces/<ws>/search' },
  { ask: 'POST /workspaces/<ws>/file' },
  { ask: 'POST /workspaces/<ws>/folder', check(a) { if (a.body?.other !== undefined) throw new DeskError(400, 'No such address'); } },
  { ask: 'POST /workspaces/<ws>/rename' },
  { ask: 'POST /workspaces/<ws>/delete' },
  // Where a link leads may be a place on this PC, so it is left out.
  { ask: 'GET /workspaces/<ws>/kept', seen: out => out.slice(0, MOST_KEPT).map(({ id, path, why, at, dir, size }: any) => ({ id, path, why, at, dir, size })) },
  { ask: 'GET /workspaces/<ws>/kept/text', exact: true, seen: beside },
  { ask: 'POST /workspaces/<ws>/restore' },
  { ask: 'GET /workspaces/<ws>/git', seen: stands },
  { ask: 'GET /workspaces/<ws>/git/diff', exact: true, check(a) { notGit(a); guarded(a, a.query.get('path')); } },
  { ask: 'GET /workspaces/<ws>/git/log' },
  { ask: 'GET /workspaces/<ws>/git/version', seen: (out, a) => ({ ...out, files: out.files.map((f: any) => (isPrivate(f.path) && a.core.safety.locked(a.ticket) ? { ...f, diff: '', cut: true } : f)) }) },
  { ask: 'GET /workspaces/<ws>/git/branches' },
  { ask: 'POST /workspaces/<ws>/git', check(a) { if (!GIT.has(a.body?.action)) throw new DeskError(403, 'That can only be done on the PC'); }, seen: stands },
  { ask: 'GET /ide/<ws>/tests', seen: (out, a) => (out.can && !asksHere(a.core, a.ids[0]) ? { ...out, can: false, need: 'pc', why: NOT_FREE } : out) },
  { ask: 'POST /ide/<ws>/tests', check(a) { if (!asksHere(a.core, a.ids[0])) throw new DeskError(403, NOT_FREE); } },
  { ask: 'POST /ide/<ws>/tests/stop' },
  // The last answers that changed files here, what each of them changed, and taking that back. The same as /answers/<id> in phones.ts,
  // but also for work from before Atlas was started. Only looking, and an undo that keeps a copy and asks for the PIN as on the PC.
  { ask: 'GET /tasks/finished', check(a) { if (!a.phones.folder(a.query.get('workspaceId'))) throw new DeskError(404, 'That workspace is not there any more'); },
    seen: (out, a) => ({ tasks: out.tasks.filter((t: any) => (a.core.jobs.get(t.id)?.userId ?? 'owner') === 'owner').map((t: any) => ({ ...t, about: about(a, t.id) })) }) },
  { ask: 'GET /workspaces/<ws>/answers/<id>', exact: true, own: changes },
  { ask: 'POST /workspaces/<ws>/undo-answer', check(a) { mine(a, String(a.body?.answer)); } },
];
