// File tools: what a brain uses to look at and change files in the owner's workspaces.
// Each one is a thin wrapper over core.workspaces, which is what keeps every path inside the chosen
// folder, refuses changes in look-only folders and keeps a copy before anything is changed or deleted.
// None of that is done again here. What this file adds: files that usually hold passwords are never
// handed to a brain, answers are plain text, and long answers are cut with a note saying so.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Core } from '../core.ts';
import type { Part } from '../parts.ts';
import type { ToolCtx, ToolDef } from '../tools/types.ts';
import { MOST_STEPS, of, parseSteps, report, roomCommand, tryPage, type Site, type Step, type Trial } from '../try-page.ts';
import { CHECKED_AGAIN, scratch } from './plan.ts';
import { aiLog } from '../log.ts';
import { locate, named, placeholder, unnumbered } from '../patch.ts';
import { faultIn } from '../codecheck.ts';
import { LEFT } from '../toolbox.ts';
import { lost, WHOLE_LETTERS, WHOLE_LINES } from '../small.ts';
import { Workspaces, type Hit } from '../workspace.ts';
import { isTest } from '../codemap.ts';
import { mereTry } from '../test-trail.ts';
import { askedToDelete } from '../deletes.ts';

type Args = Record<string, any>;

// A model that copies an older change it still sees shortened would write the note into the file (see makeRoom in toolbox.ts).
/** What a workspace says of a path that leads nowhere (workspace.ts). */
const NOWHERE = /^(?:That path leads outside the workspace|That file was not found|That name cannot be used on Windows|That is not a file path|there is no such file)/;
const COPIED = 'Nothing was written, because the text has the note that stands for text Atlas left out to save room. Read the file with read_file and send the real text.';
const MAX_ENTRIES = 500;          // names in one folder listing
const MAX_LINES = 4000;           // lines of a file in one answer
// The registry hands a brain at most 60,000 characters of any answer, so a file is cut a little before
// that: the note saying where to continue then still arrives.
const MAX_FILE_CHARS = 56_000;
const MAX_DIFF_CHARS = 58_000;
// A search is asked often, and small models have little memory: enough to choose from, not everything.
const MAX_SEARCH_CHARS = 12_000, MAX_HITS = 80, MAX_HITS_FILE = 20, MAX_NAMES = 20, MAX_FOUND = 100, MAX_CONTEXT = 5;
const MAX_PATH = 150;             // in tools that change something, so the owner is shown the whole path when asked
const MAX_NOTE = 200;             // a version's note, for the same reason
const PRIVATE = 'That file usually holds passwords or keys. Files like that are never handed to a brain.';

const WORKSPACE = { type: 'string', description: 'The name or id of the workspace. Leave out to use the workspace this request is about.' };
const text = (v: unknown, what: string, max: number): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} is needed.`);
  if (v.length > max) throw new Error(`${what} can be up to ${max} characters long.`);
  return v;
};
const shown = (p: unknown) => String(p ?? '').replace(/\\/g, '/').replace(/^\/+/, '').slice(0, MAX_PATH);
/** Whole sentences, one after the other: each of them has its own translation (tools/words.ts). Names stand in quotation marks, so they are never translated. */
const said = (...all: string[]) => all.filter(Boolean).join(' ');
const size = (n: number) => n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const lines = (s: string) => { if (!s) return 0; const n = s.split('\n').length; return s.endsWith('\n') ? n - 1 : n; };
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** Matches with the lines around them, file by file. The matching lines have a ">" in front, and lines that belong to two matches come once. */
function withLines(hits: Hit[]): string {
  const files = new Map<string, Map<number, { text: string; hit: boolean }>>();
  for (const h of hits) {
    const at = files.get(h.path) ?? new Map(); files.set(h.path, at);
    for (const l of h.near ?? []) if (l.line === h.line || !at.has(l.line)) at.set(l.line, { text: l.text, hit: l.line === h.line });
  }
  return [...files].map(([p, at]) => { let last = 0; return `${p}\n` + [...at].sort((a, b) => a[0] - b[0]).map(([n, l]) => { const gap = last && n > last + 1 ? '  ...\n' : ''; last = n; return `${gap}${l.hit ? '>' : ' '} ${n}: ${l.text}`; }).join('\n'); }).join('\n\n');
}

function tools(core: Core): ToolDef[] {
  const ws = core.workspaces;
  const here = (ctx?: ToolCtx) => ws.list().filter(w => w.exists && (!w.wide || core.guards.lifted('folders', ctx)));

  /** The workspace a brain means: by id, or by name whatever the capitals, or the one the request is about. */
  const find = (value: unknown, ctx: ToolCtx) => {
    const all = here(ctx);
    const want = typeof value === 'string' && value.trim() ? value.trim() : ctx.workspaceId;
    const names = core.guards.strict(ctx) ? '' : all.length ? `The workspaces are: ${all.map(w => `"${w.name}"`).join(', ')}.` : 'No workspace has been added yet. The owner adds a folder in the Workspace screen.';
    if (!want) throw new Error(`Say which workspace. ${names}`);
    const byName = all.filter(w => w.name.toLowerCase() === want.toLowerCase());
    const w = all.find(x => x.id === want) ?? (byName.length === 1 ? byName[0] : undefined);
    if (!w && byName.length > 1) throw new Error(`More than one workspace is called "${want}". Use its id instead: ${byName.map(x => x.id).join(', ')}.`);
    if (!w) throw new Error(`There is no workspace called "${want.slice(0, 80)}". ${names}`);
    return w;
  };
  /** For the sentence shown to the owner: never throws, and says so when the call is going to be refused anyway. */
  const where = (args: Args, ctx: ToolCtx) => {
    try { const w = find(args.workspace, ctx); return { name: w.name, w, note: w.write ? '' : `The workspace "${w.name}" is set to look only, so this will be refused.` }; }
    catch { return { name: '?', w: null, note: 'The workspace could not be found, so this will be refused.' }; }
  };
  const exists = (w: { id: string } | null, p: unknown) => { try { return !!w && fs.existsSync(ws.resolve(ws.get(w.id), p)); } catch { return false; } };
  const isFolder = (w: { id: string } | null, p: unknown) => { try { return !!w && fs.statSync(ws.resolve(ws.get(w.id), p)).isDirectory(); } catch { return false; } };

  /** Is this one of the files that are never handed to a brain? Looks at the name asked for and at the file it really is
   *  (a link, or a shortened Windows name, can point at a private file under another name). */
  const isPrivate = (id: string, p: unknown, ctx: ToolCtx): boolean => {
    if (core.guards.lifted('private', ctx)) return false;             // the owner lifted this safeguard
    if (typeof p !== 'string') return false;
    const names = [p.replace(/[\\/]+$/, '')];
    try { const full = ws.resolve(ws.get(id), p); names.push(full); if (fs.existsSync(full)) names.push(fs.realpathSync.native(full)); } catch { /* the workspace refuses this path itself, with its own words */ }
    return names.some(n => Workspaces.describe(path.basename(n), 0).sensitive || Workspaces.inGit(n === names[0] ? n : path.relative(ws.get(id).path, n)));
  };
  const notPrivate = (id: string, p: unknown, ctx: ToolCtx) => { if (isPrivate(id, p, ctx)) throw new Error(PRIVATE); };

  const anyWorkspace = (ctx?: ToolCtx) => here(ctx).length > 0;
  // Trying out pages: one at a time, and only where the window of Atlas is installed.
  const room = roomCommand(); let trying: Promise<unknown> = Promise.resolve();
  // The checks of a list are many and short: some of them run side by side.
  const SIDE = 3; let beside = 0; const waiting: (() => void)[] = [];
  const aside = async <T>(go: () => Promise<T>): Promise<T> => { while (beside >= SIDE) await new Promise<void>(r => waiting.push(r)); beside++; try { return await go(); } finally { beside--; waiting.shift()?.(); } };
  /** One trial of a page of a workspace, under the rules of the file tools. Also used by the checks of the list (parts/plan.ts). */
  const pages = core.parts.pages = { room, find, async trial(w: { id: string; path: string }, p: string, steps: Step[], ctx: ToolCtx, pictures = false, longest?: number, /** a check of Atlas itself: beside others, and ended when the page breaks while it opens. 'whole': not ended. 'glance': without comparing pictures */ side: boolean | 'whole' | 'glance' = false, looks?: boolean): Promise<{ start: string; trial: Trial }> {
    const read = (f: string) => {
      notPrivate(w.id, f, ctx);
      const full = ws.resolve(ws.get(w.id), f);
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Error('there is no such file');
      if (fs.statSync(full).size > 30 * 1024 * 1024) throw new Error('too large for a trial');
      return fs.readFileSync(full);
    };
    const start = path.relative(w.path, ws.resolve(ws.get(w.id), meant(ws.get(w.id), p, true))).replace(/\\/g, '/');
    read(start);
    const go = () => tryPage({ start, steps, read, signal: ctx.signal, command: pages.room, pictures, longest, halt: side === true || side === 'glance', glance: side === 'glance', ...(looks === undefined ? {} : { looks }) });
    if (side) return { start, trial: await aside(go) };
    const turn = trying.then(go);
    trying = turn.catch(() => {});
    return { start, trial: await turn };
  },
  /** The same browser for a page of a server that parts/trials.ts has just started. It reaches the ports of that server and nothing else. */
  site: (site: Site, steps: Step[], signal: AbortSignal, o: { longest?: number; halt?: boolean; glance?: boolean; looks?: boolean } = {}): Promise<Trial> => aside(() => tryPage({ start: '', site, steps, signal, command: pages.room, ...o })),
  /** Said before a round in which a file that is there would not fit into the answer: a model wrote one anew for two minutes, ran out of room, and nothing was kept. */
  long(job: { workspaceId?: string; touchedAny?: string[] }, room: number): string {
    let most = 0, name = '';
    try {
      const w = ws.get(job.workspaceId!), top = fs.readdirSync(w.path, { withFileTypes: true }).filter(e => e.isFile()).slice(0, 200).map(e => e.name);
      for (const f of new Set([...(job.touchedAny ?? []), ...top])) if (/\.(?:html?|css|m?[jt]sx?|py)$/i.test(f)) { try { const n = fs.statSync(ws.resolve(w, f)).size; if (n > most && n < 200_000) { most = n; name = f; } } catch { /* gone, or not to be read */ } }
    } catch { return ''; }
    const needs = Math.round(most / 3.2);
    return needs > 1500 && needs > room * 0.8 ? `[Atlas] ${name.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 120)} is about ${needs} tokens long, and there is room for about ${Math.max(0, Math.floor(room / 100) * 100)} in this answer. Written anew with write_file it would be cut off and lost. Change it with edit_file, one part at a time.` : '';
  } };
  const hasTests = (id: string): boolean => { try { return core.parts.checks.project(id).checks.some((c: any) => c.what === 'tests'); } catch { return false; } };
  /** The tests that were there say how the program must keep working. A model that had broken it changed them until they agreed with its mistake. Said once for each file: the request may really ask for it. */
  const keepsTests = (w: { id: string; path: string }, p: string, was: string, now: string, ctx: ToolCtx) => {
    const m = about(ctx), full = nameOf(w.id, p); if (!ctx.jobId || m.made.has(full) || !isTest(path.relative(w.path, full).replace(/\\/g, '/'))) return;
    // Only lines that were there before this answer. It was also said of tests the model had just added itself, which was not true, and then those that were given stood open.
    const given = m.given.get(full) ?? was; m.given.set(full, given); if (m.kept?.has(full)) return;
    const flat = (l: string) => l.replace(/\s+/g, ' ').trim(), left = new Set(now.split('\n').map(flat)), there = new Set(was.split('\n').map(flat)), gone = given.split('\n').map(flat).filter(l => /assert|expect|should|\b(?:test|it|describe)\s*\(|def test/i.test(l) && there.has(l) && !left.has(l));
    if (!gone.length) return;
    (m.kept ??= new Set()).add(full);
    throw new Error(`${shown(p)} was not changed, because this takes out or alters what its tests expect: ${gone.slice(0, 3).map(l => `"${l.slice(0, 140)}"`).join(', ')}${gone.length > 3 ? ` and ${gone.length - 3} more lines` : ''}. These tests were there before you: they say how the program must keep working for those who use it, also what it answers. Leave them as they are, add new ones beside them, and repair the code until all pass. Only if the request itself asks for the different behavior, send this once more.`);
  };
  /** A small model that writes a file anew forgets parts of it. Much is gone: nothing is written, once for each file, because the person may really want it gone. A little: it is written, and said. */
  const shrinks = (w: { id: string }, p: string, was: string, now: string, ctx: ToolCtx): string => {
    const l = ctx.small && !ctx.remote ? lost(was, now, p) : null; if (!l) return '';
    const m = about(ctx), full = nameOf(w.id, p), names = `${l.gone.slice(0, 12).join(', ')}${l.gone.length > 12 ? ` and ${l.gone.length - 12} more` : ''}`;
    if (l.much && ctx.jobId && !m.shrunk?.has(full)) {
      (m.shrunk ??= new Set()).add(full); aiLog(ctx.jobId, 'a file written anew had lost much of the old one', { gone: l.gone.length, before: lines(was), after: lines(now) });
      throw Object.assign(new Error(`Nothing was written, because the new text of ${shown(p)} has lost much of what is in the file: ${lines(was)} lines before, ${lines(now)} now. Send the whole file once more, with everything that must stay. Only if all of that should go, send the same again.`), names ? { forModel: `Missing in the new text: ${names}.` } : {});
    }
    return names ? `\n\n[Atlas] These were in the file before and are gone now: ${names}. If you did not mean that, put them back.` : '';
  };
  // For each answer still going on: the files it made itself, and how often it tried its pages.
  const mine = new Map<string, { made: Set<string>; trials: number; same: number; /** test files as they were before it changed them */ given: Map<string, string>; /** tests it wanted to change or delete, and was told to keep */ kept?: Set<string>; /** lines of a file it was shown with their numbers */ shown?: Map<string, { text: string; spans: [number, number][] }>; /** changes to a file that did not work, in a row */ missed?: Map<string, number>; /** files whose new text had lost much of the old one, and that was said */ shrunk?: Set<string> }>();
  const about = (ctx: ToolCtx) => { const id = ctx.jobId ?? ''; let m = mine.get(id); if (!m) { m = { made: new Set(), given: new Map(), trials: 0, same: 0 }; if (id) mine.set(id, m); } return m; };
  core.tools.on('job ended', (id: string) => { mine.delete(id); readBy.delete(id); });
  /** Which lines of which file an answer has read. A model read the same eight lines eleven times and changed nothing. The text is given all the same, because it may have been shortened in its memory. */
  const readBy = new Map<string, { file: string; from: number; to: number }[]>();
  const seenBefore = (ctx: ToolCtx, file: string, from: number, to: number): string => {
    const id = ctx.jobId; if (!id) return '';
    const all = readBy.get(id) ?? [], n = all.filter(r => r.file === file && r.from <= from && r.to >= to).length + 1; readBy.set(id, [...all, { file, from, to }].slice(-200));
    return n < 3 ? '' : `\n\n[You have now read these lines ${n} times, and the file has not changed since. Reading them again shows nothing new. Make the change with edit_file now, or go on with the next open thing.${/\.(?:html?|m?js)$/i.test(file) && core.tools.offer(ctx, ['try_page']).length ? ' ' + LOST : ''}]`;
  };
  /** Remembers which lines an answer was shown with their numbers, and how the file was then: only those can be changed by number. */
  const showed = (ctx: ToolCtx, full: string, text: string, from: number, to: number) => { if (!ctx.jobId || to < from) return; const all = (about(ctx).shown ??= new Map()), was = all.get(full); all.set(full, { text, spans: [...(was?.text === text ? was.spans : []), [from, to] as [number, number]].slice(-50) }); };
  /** A piece of a file with line numbers, whole lines only, so that nothing is lost when they are replaced. */
  const piece = (ctx: ToolCtx, full: string, text: string, from: number, to: number): string => {
    const all = text.replace(/\r\n/g, '\n').split('\n'), out: string[] = []; let n = Math.max(1, from), size = 0;
    for (; n <= Math.min(to, all.length); n++) { const row = `${n}: ${all[n - 1]}`; if ((size += row.length + 1) > 5000) break; out.push(row); }      // registry.ts cuts what is much longer
    showed(ctx, full, text, Math.max(1, from), n - 1); return out.join('\n');
  };
  /**
   * What a model is told when a change did not work. A small model misquoted the same file 17 times in one answer, and was told each time
   * to copy it exactly, which is what it cannot do. From the second time on it may name the lines by number, then write the file anew,
   * and in the end it is to stop.
   */
  const missed = (ctx: ToolCtx, full: string, name: string, raw: string, why: string, near?: { line: number; text: string }, put = '', same = ''): Error => {
    const all = (about(ctx).missed ??= new Map()), n = (all.get(full) ?? 0) + 1; all.set(full, n);
    if (n === 6) aiLog(ctx.jobId ?? '--------', 'changes to one file did not work', { inARow: n });
    // A model on another PC may not have been allowed to read here, so it is not shown any lines.
    if (ctx.remote) return new Error(why);
    const text = raw.replace(/\r\n/g, '\n'), rows = text.split('\n').length, there = put.trim().length >= 20 ? text.indexOf(put.trim()) : -1;
    // More than one place: they are named, so that the next try can say which.
    const at: number[] = []; if (same) for (let i = text.indexOf(same); i >= 0 && at.length < 8; i = text.indexOf(same, i + same.length)) at.push(text.slice(0, i).split('\n').length);
    const done = at.length ? `It begins at these lines: ${at.join(', ')}.\n` : there < 0 ? '' : `The new text is in the file already, at line ${text.slice(0, there).split('\n').length}. This change may be done: then go on with the next thing.\n`;
    const small = !!ctx.small && rows <= WHOLE_LINES && text.length <= WHOLE_LETTERS;
    // Copying is what a small model cannot do, and writing is what it can. So a short file is sent whole from the second time on.
    if (small && n >= 2) return Object.assign(new Error(why), { forModel: `${done}That was change ${n} in a row that did not work on ${name}. Do not use edit_file for this file again. Send the whole file with write_file: all of it as it is here, with your change in it.${n >= 6 ? ' If the program works without this change, leave it out, finish, and say in your answer what you could not change.' : ''}\n${text.length <= 6000 ? `The file as it is now:\n${text}` : 'Read it once with read_file first, without its line numbers in what you send.'}` });
    if (n < 2) return Object.assign(new Error(why), near || done ? { forModel: `${done}${near ? `The lines that come closest, as they are in the file now:\n${near.text}` : ''}`.trim() } : {});
    const lines = near ? piece(ctx, full, raw, near.line, near.line + near.text.split('\n').length - 1) : text.length <= 4000 ? piece(ctx, full, raw, 1, rows) : '';
    const how = `That was change ${n} in a row that did not work on ${name}. Do not copy the old text again. Name the lines by their number instead: call edit_file with "find" set to "lines 12-18" (with the right numbers) and "replace" set to the new text for exactly those lines.`;
    const anew = n >= 3 && text.length <= 12_000 ? ` Or write the whole file anew with write_file.` : '', stop = n >= 6 ? ` If the page or program works without this change, leave it out, finish, and say in your answer what you could not change.` : '';
    return Object.assign(new Error(why), { forModel: `${done}${how}${anew}${stop}\n${lines ? `The file as it is now:\n${lines}` : 'Read the part you want to change with read_file first, to see its numbers.'}` });
  };
  /** The lines a change names by number, or null when it does not. */
  const byNumber = (args: any, text: string): { from: number; to: number } | null => (args.all === true || typeof args.find !== 'string' || text.includes(args.find) ? null : named(args.find));
  /** For the owner who is asked: the text that really goes. */
  const goes = (args: any, ctx: ToolCtx): string => {
    const f = String(args.find ?? ''); if (!named(f)) return f;
    try { const w = find(args.workspace, ctx); if (isPrivate(w.id, args.path, ctx)) return f; const r: any = ws.read(w.id, args.path); if (r.kind !== 'text' || r.sensitive) return f; const t = r.text.replace(/\r\n/g, '\n'), l = byNumber(args, t); return l ? t.split('\n').slice(l.from - 1, l.to).join('\n') : f; } catch { return f; }
  };
  /** After a change: the tests that failed and are gone with it, said while they can still be put back. */
  const took = (w: { id: string }, ctx: ToolCtx) => { const said = core.parts.checks?.lost(ctx, w.id); return said ? `\n\n[Atlas] ${said}` : ''; };
  const nameOf = (id: string, p: unknown) => ws.resolve(ws.get(id), p);
  const wrote = (w: { id: string }, p: string, ctx: ToolCtx, created = false, line?: number) => { const m = about(ctx); m.same = 0; core.parts.checks?.tried(ctx, p, line); if (created) m.made.add(nameOf(w.id, p)); };
  const LOST = 'If a value is still wrong and you do not see why, do not guess and do not read the code once more: use the steps "watch <line>: <the values there>" and "watch errors" before the step that goes wrong, and follow the value to the first line where it is not what it should be.';
  const enough = (ctx: ToolCtx, watching = false) => {
    const hint = watching ? '' : ' ' + LOST;
    const m = about(ctx); m.trials++; m.same++;
    if (m.trials >= 12) return `\n\nThis was trial ${m.trials} in this answer. Repair only what the person asked for and is still wrong. If nothing is, take out anything you added for testing and finish now with a short answer in words.${hint}`;
    return m.same >= 3 ? `\n\nThis was trial ${m.same} of the same version. If what the person asked for works, stop testing and finish now with a short answer in words: what was wrong, what you changed, what you tried.${hint}` : '';
  };
  /** After a page or its script is written, the brain is told to try it: small models stop at "written" otherwise. */
  const nowTry = (w: { id: string }, p: string, ctx: ToolCtx) => {
    if (!room || ctx.remote || !/\.(html?|m?js|css)$/i.test(p) || !core.tools.offer(ctx, ['try_page']).length) return '';
    // A script counts only where there is a page it could belong to: beside it, or in the top folder.
    const pages = (dir: string) => { try { return fs.readdirSync(ws.resolve(ws.get(w.id), dir)).some(f => /\.html?$/i.test(f)); } catch { return false; } };
    if (!/\.html?$/i.test(p) && !pages(path.posix.dirname(p)) && !pages('.')) return '';
    if (!ctx.root && !scratch(p, core.jobs.live.get(ctx.jobId ?? '')) && core.jobs.live.get(ctx.jobId ?? '')?.plan?.length) return ' This has not been tried yet. Send the lines this is about with keep_plan now, each with its check: Atlas tries them all at once and tells you what does not work.';
    return ` This has not been tried yet. ${/\.html?$/i.test(p) ? 'Open it with try_page now' : 'Open the page that uses it with try_page now'}, use it the way a person would, and repair what is wrong before you say it is finished.`;
  };
  /** What changed belongs to the answer the person sees, also when a helper did it. */
  const answerOf = (ctx: ToolCtx) => ctx.root ?? ctx.jobId;
  /** May this go without a question where Atlas works freely? Only what this answer made itself, or what the person named for it. A command that deletes goes by the same (parts/terminal.ts). */
  const mayGo = core.parts.mayGo = (w: { id: string; path: string }, p: string, ctx: ToolCtx, /** also when nothing is there */ gone = false): boolean => {
    try {
      const full = nameOf(w.id, p); if (!fs.existsSync(full)) return gone;
      if (about(ctx).made.has(full) && !isFolder(w, p)) return true;
      const of = core.jobs.live.get(answerOf(ctx) ?? ''); if (of?.aloud) return false;      // spoken words may be misheard, so they name nothing that may go
      const said = of?.messages?.findLast(m => m.role === 'user' && !m.own)?.content ?? '';
      return askedToDelete(said, path.relative(w.path, full).replace(/\\/g, '/'));
    } catch { return false; }
  };
  /** What was checked before this change is out of date, for the report at the end of the answer. */
  const old = (w: { id: string }, ctx: ToolCtx, ...files: string[]) => { if (w.id === ctx.workspaceId) for (const f of files) core.jobs.outdate(answerOf(ctx), f); };
  /** After a change: code that cannot even be read is said at once. Otherwise the model is told to try its page. */
  const after = async (w: { id: string }, p: string, now: string, ctx: ToolCtx, whole = false) => {
    const fault = await faultIn(p, now);
    if (!fault) { const list = await core.parts.plan?.written?.(ctx, p) ?? '', seen = [await core.parts.firstLook?.after(ctx, p, whole) ?? '', list].filter(Boolean).join('\n\n'); return (seen?.includes(CHECKED_AGAIN) ? '' : nowTry(w, p, ctx)) + (seen ? `\n\n${seen}` : ''); }
    aiLog(ctx.jobId ?? '--------', 'wrote code that cannot be read', { kind: path.extname(p).slice(0, 8) });
    // The reason can name something in the file. A model on another PC may not have been allowed to read it.
    const at = ctx.small && !ctx.remote ? Number(/^line (\d+)/.exec(fault)?.[1] ?? 0) : 0;      // a small model gets the lines at once, instead of a step to read them
    if (at) return ` BUT the file is broken as it is now, at ${fault}. Repair that first. The lines there:\n${piece(ctx, nameOf(w.id, p), now, at - 6, at + 4)}`;
    return ` BUT the file is broken as it is now, at ${ctx.remote ? /^line \d+/.exec(fault)?.[0] ?? 'a place that was not found' : fault}. Repair that first: read the lines around it, then use edit_file.`;
  };
  /** Who else uses what is declared differently now. It names other files, so a model on another PC is not told. */
  const others = (w: { id: string }, p: string, was: string, now: string, ctx: ToolCtx) => (ctx.remote ? '' : core.parts.codeMap?.changed(w.id, p, was, now) ?? '');
  const anyChangeable = (ctx?: ToolCtx) => here(ctx).some(w => w.write);
  // In a folder without a version history these can only fail, and saving asks the owner first: an answer waited five minutes for a yes that could not have helped.
  const history = (ctx: ToolCtx) => { if (!ctx.workspaceId) return true; try { return ws.hasHistory(ctx.workspaceId); } catch { return true; } };
  /**
   * The file a path stands for. Small models give the whole path on the PC, a web address, or the name of the project in front, and then
   * nothing worked for a whole answer. Only what is inside the workspace is ever meant, and the rules for private files hold as before.
   * known: only a file that is there already may be meant by the end of a path. For writing and deleting that would be a guess.
   */
  const meant = (w: { id: string; path: string; name: string }, p: string, known: boolean): string => {
    if (exists(w, p)) return p;
    let s = p.trim().replace(/^["'`<]+|["'`>]+$/g, '').replace(/\\/g, '/');
    const net = /^(https?|file):\/\/([^/]*)(\/[^?#]*)?/i.exec(s);
    if (net) { try { s = decodeURIComponent(net[3] ?? '/'); } catch { return p; } if (/^\/[a-z]:\//i.test(s)) s = s.slice(1); }
    const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b), root = `${w.path.replace(/\\/g, '/').replace(/\/+$/, '')}/`;
    const inside = same(s.slice(0, root.length), root); if (inside) s = s.slice(root.length);
    else if (same(`${s}/`, root)) return '.';
    const parts = s.split('/').filter(x => x && x !== '.'), plain = parts.join('/'); if (!plain) return p;
    if (exists(w, plain) || (inside && !parts.includes('..'))) return plain;
    // A plain path that is not there stays what it is: the model may only want to know whether there is such a file.
    const own = [w.name, path.basename(w.path), 'workspace'].some(x => x.toLowerCase() === parts[0].toLowerCase());
    if (known && (net || own || parts.includes('..') || /^(?:\/|[a-z]:)/i.test(s))) { const tail = parts.filter(x => x !== '..'); for (let i = 0; i < tail.length; i++) { const t = tail.slice(i).join('/'); if (exists(w, t) && !isFolder(w, t)) return t; } }
    return p;
  };
  const tidy = (known: boolean) => (args: any, ctx: ToolCtx): string | undefined => {
    if (typeof args.path !== 'string') return undefined;
    const t = meant(find(args.workspace, ctx), args.path, known); return t === args.path ? undefined : t;
  };
  /** A path that leads nowhere: the model is told which files there are, so that it does not guess again. */
  const paths = (def: Omit<ToolDef, 'group' | 'risk'>): Partial<ToolDef> => (!def.parameters.properties.path ? {} : {
    tidy: tidy(/^(?:read_file|edit_file|try_page)$/.test(def.name)),
    async run(args, ctx) {
      try { return await def.run(args, ctx); } catch (e) {
        const x = e as Error & { forModel?: string }; if (ctx.remote || x.forModel || !NOWHERE.test(x.message)) throw e;
        try {
          const w = find(args.workspace, ctx), f = ws.findFiles(w.id, '**/*').files.filter(f => !f.sensitive).slice(0, 40).map(f => f.path);
          x.forModel = `Paths begin inside the workspace "${w.name}", for example "${f[0] ?? 'index.html'}", without a drive, a web address or "..". ${f.length ? `The files that are there: ${f.join(', ')}` : 'There is no file in it yet.'}`;
        } catch { /* the plain reason will do */ }
        throw e;
      }
    },
  });
  const look = (def: Omit<ToolDef, 'group' | 'risk'>): ToolDef => ({ group: 'Files', risk: 'look', available: anyWorkspace, ...def, ...paths(def) });
  // Change tools are not offered at all while no workspace allows changes, so nothing is asked of the owner for nothing.
  const change = (def: Omit<ToolDef, 'group' | 'risk'>): ToolDef => ({ group: 'Files', risk: 'change', available: anyChangeable, free: (args, ctx) => !!find(args.workspace, ctx).free, ...def, ...paths(def) });

  return [
    look({
      name: 'list_workspaces', title: 'List the workspaces',
      description: 'Lists the folders on this PC the owner has chosen to share (workspaces), and whether files in each may be changed or only looked at. Use it first when you do not know which workspace to work in.',
      parameters: { type: 'object', properties: {} },
      available: () => true,
      async run(_args, ctx) {
        const all = here(ctx);
        if (!all.length) return 'No workspace has been added yet. The owner adds a folder in the Workspace screen.';
        return `${count(all.length, 'workspace')}:\n` + all.map(w => `- "${w.name}" (id ${w.id}): ${w.write ? 'files may be looked at and changed' : 'look only, nothing may be changed'}`).join('\n');
      },
    }),

    look({
      name: 'list_files', title: 'List the files in a folder',
      description: 'Lists what is in one folder of a workspace: folders first, then files with their sizes. Use it to find your way around before reading or changing files. Leave "path" out for the top folder.',
      parameters: { type: 'object', properties: { workspace: WORKSPACE, path: { type: 'string', description: 'The folder inside the workspace, for example "src/pages". Leave out for the top folder.' } } },
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const t = ws.tree(w.id, args.path ?? '');
        const rows = t.entries.slice(0, MAX_ENTRIES).map((e: any) => e.dir ? `folder  ${e.path}/` : `file    ${e.path}  (${size(e.size)}${e.sensitive && !core.guards.lifted('private', ctx) ? ', private: cannot be read' : ''})`);
        const more = t.entries.length > MAX_ENTRIES || t.more ? `\n[Only the first ${MAX_ENTRIES} are shown. There are more.]` : '';
        return `${t.path ? `The folder ${t.path}` : 'The top folder'} of "${w.name}" holds ${count(Math.min(t.entries.length, MAX_ENTRIES), 'item')}${rows.length ? ':' : '.'}\n${rows.join('\n')}${more}`;
      },
    }),

    look({
      name: 'read_file', title: 'Read a file',
      description: 'Returns the text of one file in a workspace, each line starting with its line number and a colon (the numbers are not part of the file). Use it before changing a file, and to answer questions about code or notes. For a long file, read it in parts with "fromLine" and "toLine". Pictures and other files that are not text cannot be read, and files that usually hold passwords are never returned.',
      parameters: { type: 'object', required: ['path'], properties: { workspace: WORKSPACE, path: { type: 'string', description: 'The file, for example "src/app.js".' },
        fromLine: { type: 'integer', description: 'The first line to return. 1 if left out.' }, toLine: { type: 'integer', description: 'The last line to return. Left out: as many as fit.' } } },
      reads(args, ctx) { const w = find(args.workspace, ctx); notPrivate(w.id, args.path, ctx); return `${w.id} ${fs.statSync(ws.resolve(ws.get(w.id), args.path)).mtimeMs}`; },
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        notPrivate(w.id, args.path, ctx);
        const f: any = ws.read(w.id, args.path);
        if (f.sensitive && !core.guards.lifted('private', ctx)) throw new Error(PRIVATE);
        if (f.kind === 'image' || f.kind === 'pdf') throw new Error(`${f.path} is a ${f.kind === 'pdf' ? 'PDF' : 'picture'}, not text, so it cannot be read this way.`);
        if (f.kind !== 'text') throw new Error(f.message ?? 'That is not a text file, so there is nothing to read in it.');
        const all: string[] = f.text.split(/\r?\n/);
        if (all.length > 1 && all[all.length - 1] === '') all.pop();
        const from = args.fromLine ?? 1, to = Math.min(args.toLine ?? all.length, all.length);
        if (from < 1 || (args.toLine !== undefined && args.toLine < from)) throw new Error('"fromLine" starts at 1, and "toLine" cannot be before it.');
        if (from > all.length) return `${f.path} in "${w.name}" has only ${count(all.length, 'line')}.`;
        const out: string[] = []; let chars = 0, last = from - 1, cutInLine = false;
        for (let n = from; n <= to && out.length < MAX_LINES; n++) {
          let row = `${n}: ${all[n - 1]}`;
          if (chars + row.length + 1 > MAX_FILE_CHARS) {
            if (out.length) break;
            row = row.slice(0, MAX_FILE_CHARS); cutInLine = true;     // one enormous line: give what fits
          }
          out.push(row); chars += row.length + 1; last = n;
        }
        const head = `${f.path} in "${w.name}", ${from === last ? `line ${from}` : `lines ${from} to ${last}`} of ${all.length}:`;
        showed(ctx, nameOf(w.id, args.path), f.text, from, cutInLine ? last - 1 : last);
        const cut = cutInLine ? `\n[Line ${last} is too long to show whole, so it was cut.]` : last < to ? `\n[Cut here because it is long. Lines ${last + 1} to ${to} were left out: ask again with "fromLine" set to ${last + 1}.]` : '';
        return `${head}\n${out.join('\n')}${cut}${seenBefore(ctx, `${w.id}|${f.path}|${f.changedAt}`, from, last)}`;
      },
    }),

    look({
      name: 'search_files', title: 'Search the files',
      description: 'Finds text in the files of a workspace and in their names, and returns each place with its file and line number. Use it to find where something is defined or mentioned. Usually "query" is enough: it looks for exactly that text, and capitals do not matter. To find files by name, give only "files": they are listed with the last changed first. Private files are left out, and so are folders such as node_modules and dist unless "files" names them.',
      parameters: { type: 'object', properties: { workspace: WORKSPACE, query: { type: 'string', description: 'The text to look for, 2 to 200 characters.' },
        files: { type: 'string', description: 'Only these files, for example "*.css", "src" or "src/**/*.{js,ts}".' },
        pattern: { type: 'boolean', description: 'true: "query" is a regular expression, for example "function \\w+Score". It is tried on one line at a time.' },
        context: { type: 'integer', description: `How many lines to show before and after each match, up to ${MAX_CONTEXT}.` },
        matchCase: { type: 'boolean', description: 'true: capitals must be the same.' } } },
      async run(args, ctx) {
        const w = find(args.workspace, ctx), files: string | undefined = args.files?.trim() || undefined;
        if (!args.query) {
          if (!files) throw new Error('Give "query", the text to look for, or "files", for example "*.js", to find files by name.');
          const f = ws.findFiles(w.id, files), early = f.complete ? '' : '\n[The search stopped early because there are very many files. Name a folder in "files".]';
          if (!f.files.length) return `No file in "${w.name}" matches "${files}".${early}`;
          const rows = f.files.slice(0, MAX_FOUND).map(x => `- ${x.path} (${size(x.size)}${x.sensitive && !core.guards.lifted('private', ctx) ? ', private: cannot be read' : ''})`);
          return `${count(f.files.length, 'file')} in "${w.name}" for "${files}", the last changed first:\n${rows.join('\n')}${f.files.length > MAX_FOUND ? `\n[Only the first ${MAX_FOUND} are shown.]` : ''}${early}`;
        }
        // One file that takes all the room hides the others, unless it is the one that was asked for.
        const o = { matchCase: args.matchCase === true, files, context: Math.max(0, Math.min(MAX_CONTEXT, args.context ?? 0)), perFile: files && !/[*?,]/.test(files) ? undefined : MAX_HITS_FILE };
        const r = args.pattern === true ? await ws.searchPattern(w.id, args.query, { ...o, signal: ctx.signal }) : ws.search(w.id, args.query, o);
        const slow = r.slow ? ' The pattern took too long, so it was stopped before all files were searched. Use a simpler one (no repeats inside repeats, such as "(a+)+"), or name fewer files in "files".' : '';
        if (!r.hits.length && !r.names.length) {
          const why = files ? r.filesLooked ? ` Only the files for "${files}" were searched.` : ` There is no file for "${files}", so nothing was searched.` : '';
          const hint = args.pattern === true ? /\\n/.test(r.query) ? ' A pattern is tried on one line at a time, so it cannot go over the end of a line.' : ''
            : /^\S*\*\S*\.\w+$/.test(r.query) ? ' To find files by name, put this in "files" and leave out "query".'
            : /[|\\^$]|[.\])][*+]/.test(r.query) ? ' This looked for exactly this text. If it is a regular expression, set "pattern" to true.' : '';
          return `Nothing in "${w.name}" matches "${r.query}".${why}${slow || (r.complete ? '' : ' The search stopped early because there are very many files.')}${hint}`;
        }
        const out: string[] = [], shownHits = r.hits.slice(0, MAX_HITS);
        if (r.names.length) out.push(`Files with it in their name:\n${r.names.slice(0, MAX_NAMES).map(n => `- ${n}`).join('\n')}${r.names.length > MAX_NAMES ? '\n- and others' : ''}`);
        if (r.hits.length) out.push(`${count(r.hits.length, 'line')} with it:\n${o.context ? withLines(shownHits) : shownHits.map(h => `${h.path}:${h.line}: ${h.text}`).join('\n')}`);
        let all = `Search for "${r.query}" in "${w.name}"${files ? `, only in "${files}"` : ''}.\n${out.join('\n\n')}`;
        const cut = all.length > MAX_SEARCH_CHARS || r.hits.length > MAX_HITS;
        if (all.length > MAX_SEARCH_CHARS) all = all.slice(0, all.lastIndexOf('\n', MAX_SEARCH_CHARS));
        const some = r.more.slice(0, 5).map(m => `${m.count} more in ${m.path}`).join(', ');
        return all + (some ? `\n[Not shown: ${some}${r.more.length > 5 ? ', and more in other files' : ''}.]` : '') + (slow ? `\n[${slow.trim()}]` : '')
          + (cut || !r.complete && !slow ? '\n[There are more matches than are shown here. Search for something more exact, or name the files in "files", to see the rest.]' : '');
      },
    }),

    look({
      name: 'try_page', title: 'Try out a web page',
      description: 'Opens an HTML file of a workspace in a closed browser without internet, does the steps you give and tells you, after each one, what the page shows, whether anything besides the text changed, what can be heard, and which faults it reported. Use it after every change to a web page or a game, before you say it is finished. Try each thing it should do. Every call opens the page anew with nothing saved, so make the entries you need in the same call. Steps: "press ArrowLeft x3" (or Enter, Space, a letter, "press Ctrl+Z"), "hold ArrowRight 800", "click New game" (the words on it, a CSS selector or "120,200"), "double click Milk", "right click Milk", "hover Menu", "drag Milk to #done" (with the real mouse; both are named as in click; or "drag .knob by 40,0"), "type hello in #name" (or in the field with that label; it replaces what stood there, and "type \"\" in #name" empties it; a date as 2026-12-31, and for a list the choice), "wait 500" (milliseconds; the clock of the page stands still between the steps, so it moves on by exactly this, and by 300 with a press or a click), "look" (a picture of the page at that moment, for models that can see; without it you get one of the end), "js score" (gives the value of any script expression; it may also set things up, such as an almost finished game; never put test code into the file itself), "watch 114: word, list.length" (from then on you see these values each time line 114 runs, or "watch app.js 20: total" for another file; give it before the step that runs the line), "watch errors" (from then on also errors that the page catches itself). When a value is wrong and you do not see why at once, watch the lines it comes through: that shows it in one trial, and reading the code again does not.',
      parameters: { type: 'object', required: ['path'], properties: { workspace: WORKSPACE, path: { type: 'string', description: 'The page, for example "game.html".' },
        steps: { type: 'array', items: { type: 'string' }, description: `What to do on the page, in order, up to ${MOST_STEPS}. For example ["click New game", "press ArrowLeft", "js score"]. "click js [ball.x, ball.y]" clicks where a script says something is, and "reload" opens the page again with what it saved. Leave out to only open it.` } } },
      available: ctx => !!room && anyWorkspace(ctx) && !ctx.remote,
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const p = text(args.path, 'The path of the page', MAX_PATH), steps = parseSteps(args.steps);
        if (!/\.html?$/i.test(p)) throw new Error('Only a web page (a file ending in .html) can be tried. For a script or a style sheet, try the page that uses it.');
        const began = Date.now(), { start, trial: t } = await pages.trial(w, p, steps, ctx, !!ctx.show);
        if (w.id === ctx.workspaceId) core.jobs.opens(answerOf(ctx), p.replace(/\\/g, '/').replace(/^(?:\.?\/)+/, ''), t.faults.filter(f => !f.text.startsWith('console.')).length + t.missing.length + (t.stuck === undefined ? 0 : 1), began);
        aiLog(ctx.jobId ?? '--------', 'tried a page', { steps: steps.length, faults: t.faults.reduce((n, f) => n + f.times, 0), stuck: t.stuck !== undefined, missingFiles: t.missing.length, internet: t.outside.length });
        if (t.pictures?.length) ctx.show?.(t.pictures.map(p => ({ of: of(p.step, steps), data: p.data })));
        const over = Array.isArray(args.steps) ? args.steps.length - steps.length : 0;
        return (over > 0 ? `Only the first ${steps.length} steps were done. ${over} did not fit in one trial: do them in the next one.\n\n` : '') + report(start, steps, t, undefined, !!ctx.show) + enough(ctx, steps.some(s => s.do === 'watch'));
      },
    }),

    change({
      name: 'write_file', title: 'Write a file',
      description: 'Creates a file in a workspace, or replaces everything in a file that is already there, with the text you give. Use it for new files and for complete rewrites. To change part of a file, use edit_file instead. Folders that are missing are made. A copy of a replaced file is kept, so the owner can put it back.',
      parameters: { type: 'object', required: ['path', 'content'], properties: { workspace: WORKSPACE, path: { type: 'string', description: 'The file, for example "notes/plan.md".' }, content: { type: 'string', description: 'The whole text of the file.' } } },
      summary(args, ctx) {
        const at = where(args, ctx);
        const how = exists(at.w, args.path) ? ['This replaces the file that is there now.', 'A copy of it is kept.'] : ['This creates a new file.'];
        return said(`Write the file "${shown(args.path)}" in "${at.name}" (${count(lines(String(args.content ?? '')), 'line')}).`, ...how, at.note);
      },
      detail: args => `The whole text of the file:\n\n${String(args.content ?? '')}`,
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const p = text(args.path, 'The path of the file', MAX_PATH);
        if (typeof args.content !== 'string') throw new Error('The text of the file is needed.');
        if (args.content.includes(LEFT)) throw new Error(COPIED);
        // "The rest stays the same" instead of the rest: writing that would lose everything else in the file.
        const had = !isPrivate(w.id, p, ctx) && exists(w, p) && !isFolder(w, p) ? ws.read(w.id, p) as any : null;
        const gap = had?.kind === 'text' && args.content.length < had.text.length ? placeholder(args.content, had.text) : null;
        if (gap) throw Object.assign(new Error(`Nothing was written, because the text has a line that stands for code you left out, and the file would have lost that code. Use edit_file to change only a part, or write the whole file.`), { forModel: `The line: ${gap}` });
        if (had?.kind === 'text' && args.content.replace(/\r\n/g, '\n') === had.text.replace(/\r\n/g, '\n')) throw new Error('That is word for word what is in this file already, so nothing was written and nothing is different now. If something does not work, the reason is still there: change something, or look somewhere else.');
        if (had?.kind === 'text') keepsTests(w, p, had.text, args.content, ctx);
        const less = had?.kind === 'text' ? shrinks(w, p, had.text, args.content, ctx) : '';
        const r = ws.write(w.id, p, args.content); about(ctx).missed?.delete(nameOf(w.id, p)); wrote(w, r.path, ctx, r.created); core.answers.wrote(answerOf(ctx), w.id, r); old(w, ctx, r.path);
        return `${r.created ? 'Created' : 'Replaced'} the file ${r.path} in "${w.name}" (${count(lines(args.content), 'line')}).${r.kept ? ' A copy of the earlier version is kept.' : ''}${await after(w, r.path, args.content, ctx, true)}${had?.kind === 'text' ? others(w, r.path, had.text, args.content, ctx) : ''}${less}${took(w, ctx)}`;
      },
    }),

    change({
      name: 'edit_file', title: 'Change part of a file',
      description: 'Changes one place in a text file: the text in "find" is replaced by the text in "replace". "find" must be in the file exactly once, so include enough of the surrounding lines to make it the only match (or set "all" to change every place, for example for a new name), written exactly as in the file (without the line numbers read_file shows). Read the file first. Use this for small changes, and write_file for whole new files. A copy of the earlier version is kept.',
      parameters: { type: 'object', required: ['path', 'find', 'replace'], properties: { workspace: WORKSPACE, path: { type: 'string', description: 'The file to change.' },
        find: { type: 'string', description: 'The exact text to replace. It must be in the file exactly once.' }, replace: { type: 'string', description: 'The text to put in its place. Empty to take the text out.' }, all: { type: 'boolean', description: 'true: change every place with exactly this text.' } } },
      summary(args, ctx) {
        const at = where(args, ctx);
        const path = shown(args.path), old = count(lines(goes(args, ctx)), 'line'), now = count(lines(String(args.replace ?? '')), 'line');
        return said(args.all === true ? `Change the file "${path}" in "${at.name}", everywhere in it: replace ${old} of text with ${now}.` : `Change the file "${path}" in "${at.name}": replace ${old} of text with ${now}.`, 'A copy of the present version is kept.', at.note);
      },
      detail: (args, ctx) => `This text goes:\n\n${goes(args, ctx)}\n\nThis text comes in its place:\n\n${String(args.replace ?? '') || '(nothing)'}`,
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const p = text(args.path, 'The path of the file', MAX_PATH);
        if (typeof args.find !== 'string' || !args.find) throw new Error('The text to find is needed.');
        if (typeof args.replace !== 'string') throw new Error('The text to put in its place is needed.');
        if ((args.find + args.replace).includes(LEFT)) throw new Error(COPIED);
        if (!w.write) throw new Error(`"${w.name}" is set to look only. The owner must allow changes for this workspace first.`);
        // Whether a piece of text is in a private file is itself something a brain is not told.
        notPrivate(w.id, p, ctx);
        const f: any = ws.read(w.id, p);
        if (f.sensitive && !core.guards.lifted('private', ctx)) throw new Error(PRIVATE);
        if (f.kind !== 'text') throw new Error(f.message ?? 'That is not a text file, so it cannot be changed this way.');
        const full = nameOf(w.id, p), miss = (why: string, near?: { line: number; text: string }, put = '', same = '') => missed(ctx, full, f.path, f.text, why, near, put, same);
        if (args.find === args.replace) throw miss('"find" and "replace" are the same, so nothing would change.', undefined, ctx.small ? args.replace : '');
        // The brain is shown and writes plain line ends. Only the piece it changes is touched: its lines get the ends the file mostly has.
        const raw: string = f.text, before = raw.replace(/\r\n/g, '\n'), eol = (t: string) => (f.lineEnding === 'crlf' ? t.replace(/\r?\n/g, '\r\n') : t);
        const find1 = args.find.replace(/\r\n/g, '\n'), put1 = args.replace.replace(/\r\n/g, '\n');
        /** Puts t in place of the pieces that begin at `at` (in the text with plain line ends, in order) and are `long` letters long. One walk through the file, however many there are. */
        const put = (at: number[], long: number, t: string) => {
          const out: string[] = [], piece = eol(t); let i = 0, k = 0, from = 0;
          const to = (n: number) => { while (k < n) { i += raw[i] === '\r' && raw[i + 1] === '\n' ? 2 : 1; k++; } return i; };
          for (const a of at) { out.push(raw.slice(from, to(a)), piece); from = to(a + long); }
          return out.join('') + raw.slice(from);
        };
        let now: string, line: number, how = '';
        const by = byNumber(args, before);
        if (by) {
          const seen = about(ctx).shown?.get(full), rows = before.split('\n'), last = rows.length > 1 && rows.at(-1) === '' ? rows.length - 1 : rows.length;
          if (by.to > last) throw miss(`${f.path} has only ${count(last, 'line')}. Nothing was changed.`);
          const known = seen?.text === raw && Array.from({ length: by.to - by.from + 1 }, (_, i) => by.from + i).every(n => seen.spans.some(([a, b]) => n >= a && n <= b));
          if (!known) throw Object.assign(new Error(`Nothing was changed, because ${seen && seen.text !== raw ? `${f.path} has changed since you saw it, so its lines may have other numbers now` : 'you have not seen all of those lines yet'}.`), ctx.remote ? {} : { forModel: `The lines as they are now. Use these numbers:\n${piece(ctx, full, raw, by.from - 8, by.to + 8)}` });
          const at = rows.slice(0, by.from - 1).reduce((n, l) => n + l.length + 1, 0), long = rows.slice(by.from - 1, by.to).join('\n').length, fresh = unnumbered(put1, by.from);
          // Empty takes the lines out whole. Otherwise a line end at the end of the new text is the one that is there already.
          line = by.from; now = fresh ? put([at], long, fresh.replace(/\n$/, '')) : put([at], long + (at + long < before.length ? 1 : 0), '');
        } else if (args.all === true) {
          const at: number[] = []; for (let i = before.indexOf(find1); i >= 0; i = before.indexOf(find1, i + find1.length)) at.push(i);
          if (!at.length) throw miss(`The text to find is not in ${f.path}. Nothing was changed. Read the file again and copy the text exactly.`, undefined, put1);
          line = before.slice(0, at[0]).split('\n').length; now = put(at, find1.length, put1); how = `, in ${count(at.length, 'place')}, the first`;
        } else {
          const at = locate(before, find1, put1);
          if (!('from' in at)) {
            if (at.times) throw miss(`The text to find is in ${f.path} ${at.times} times, so it is not clear which one is meant. Nothing was changed. Include more of the lines around it.`, undefined, '', find1);
            throw miss(`The text to find is not in ${f.path}. Nothing was changed. Read the file again and copy the text exactly.`, at.near, put1);
          }
          line = before.slice(0, at.from).split('\n').length; now = put([at.from], at.to - at.from, at.put);
          if (at.how === 'spaces') how = ' (the spaces at the start of the lines were taken from the file)';
        }
        if (now === raw) throw new Error('That is how the file is already, so nothing would change.');
        keepsTests(w, p, raw, now, ctx);
        const r = ws.write(w.id, p, now, { expectChangedAt: f.changedAt }); about(ctx).missed?.delete(full); wrote(w, r.path, ctx, false, line); core.answers.wrote(answerOf(ctx), w.id, r); old(w, ctx, r.path);
        return `Changed ${r.path} in "${w.name}"${how} at line ${line}. A copy of the earlier version is kept.${await after(w, r.path, now, ctx)}${others(w, r.path, raw, now, ctx)}${took(w, ctx)}`;
      },
    }),

    change({
      name: 'make_folder', title: 'Make a folder',
      description: 'Makes a new, empty folder in a workspace. Use it only when an empty folder is wanted: write_file makes missing folders by itself.',
      parameters: { type: 'object', required: ['path'], properties: { workspace: WORKSPACE, path: { type: 'string', description: 'The new folder, for example "notes/2025".' } } },
      summary(args, ctx) { const at = where(args, ctx); return said(`Make the folder "${shown(args.path)}" in "${at.name}".`, at.note); },
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const r = ws.makeFolder(w.id, text(args.path, 'The path of the folder', MAX_PATH)); core.answers.madeFolder(answerOf(ctx), w.id, r.path, r.folders);
        return `Made the folder ${r.path} in "${w.name}".`;
      },
    }),

    change({
      name: 'rename_file', title: 'Rename or move a file',
      description: 'Gives a file or folder in a workspace a new name, or moves it to another folder of the same workspace. Use it to rename or reorganise. It refuses when something with the new name is already there.',
      parameters: { type: 'object', required: ['from', 'to'], properties: { workspace: WORKSPACE, from: { type: 'string', description: 'The file or folder as it is now.' }, to: { type: 'string', description: 'Its new path.' } } },
      summary(args, ctx) { const at = where(args, ctx); return said(`Rename "${shown(args.from)}" to "${shown(args.to)}" in "${at.name}".`, at.note); },
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const from = text(args.from, 'The present path', MAX_PATH), to = text(args.to, 'The new path', MAX_PATH);
        // Under another name a private file would no longer be recognised as private.
        if (isPrivate(w.id, from, ctx)) throw new Error('That file usually holds passwords or keys. Files like that are not renamed by a brain.');
        const was = path.relative(w.path, nameOf(w.id, from)).replace(/\\/g, '/'), dir = isFolder(w, from);
        const r = ws.rename(w.id, from, to); core.answers.moved(answerOf(ctx), w.id, was, r.path, dir, r.folders); old(w, ctx, was, r.path);
        return `Renamed ${shown(from)} to ${r.path} in "${w.name}".`;
      },
    }),

    change({
      name: 'delete_file', title: 'Delete a file',
      // Working freely is no yes to losing a file that was there before the request.
      free(args, ctx) { const w = find(args.workspace, ctx); return !!w.free && mayGo(w, String(args.path), ctx); },
      noAsk(args, ctx) { const w = find(args.workspace, ctx); return !!ctx.jobId && about(ctx).made.has(nameOf(w.id, args.path)) && !isFolder(w, args.path); },
      description: 'Deletes a file, or a folder with everything in it, from a workspace. Use it only when the person asked for something to be removed. A copy is kept by Atlas, so the owner can put it back.',
      parameters: { type: 'object', required: ['path'], properties: { workspace: WORKSPACE, path: { type: 'string', description: 'The file or folder to delete.' } } },
      summary(args, ctx) {
        const at = where(args, ctx);
        return said(isFolder(at.w, args.path) ? `Delete the folder "${shown(args.path)}" and everything in it from "${at.name}".` : `Delete the file "${shown(args.path)}" from "${at.name}".`, 'A copy is kept, so it can be put back.', at.note);
      },
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const p = text(args.path, 'The path', MAX_PATH);
        const full = nameOf(w.id, p), dir = isFolder(w, p), m = about(ctx), rel = path.relative(w.path, full).replace(/\\/g, '/'), key = `delete ${full}`;
        // A file it made only to look at something goes without a word.
        const own = m.made.has(full) && mereTry(rel);
        // A model wrote good tests for six repairs, and tidied them away as its last step. Said once: it may still be what the person wants.
        if (ctx.jobId && !dir && !own && isTest(rel) && !m.kept?.has(key) && hasTests(w.id)) {
          (m.kept ??= new Set()).add(key); const red: string[] = core.parts.checks?.failing(ctx, rel) ?? [];
          throw new Error(`${shown(p)} was not deleted. It is a test in a project that keeps tests, and it guards what works: leave it there. ${red.length ? `${red.length === 1 ? 'One test in it' : `${red.length} tests in it`} failed when last run, and that would be forgotten. ` : ''}If it fails, repair the code. Only if the person does not want this test, or it was a mere try of your own, call delete_file once more.`);
        }
        const { kept } = ws.delete(w.id, p); core.answers.deleted(answerOf(ctx), w.id, rel, kept, dir); old(w, ctx, rel); m.made.delete(full);
        return `Deleted ${shown(p)} from "${w.name}". A copy is kept, so the owner can put it back.${took(w, ctx)}`;
      },
    }),

    look({
      available: ctx => anyWorkspace(ctx) && history(ctx),
      name: 'file_history', title: 'See what has changed',
      description: 'Says where a workspace stands in its version history: the branch it is on and which files were added, changed or deleted since the last saved version. Use it before save_version, or to see what work is unsaved. Use show_changes to see the changes inside one file.',
      parameters: { type: 'object', properties: { workspace: WORKSPACE } },
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const s = await ws.gitStatus(w.id);
        if (!s.repo) return `"${w.name}": ${s.message}`;
        const word = (f: { staged: string; unstaged: string }) => f.unstaged === '?' ? 'new' : f.staged === 'U' ? 'in conflict' : [f.staged, f.unstaged].includes('D') ? 'deleted' : f.staged === 'A' ? 'new' : f.staged === 'R' ? 'renamed' : 'changed';
        const sync = [s.ahead ? `${count(s.ahead, 'saved version')} not yet sent to the shared copy` : '', s.behind ? `${count(s.behind, 'newer version')} in the shared copy not yet fetched` : ''].filter(Boolean).join(', ');
        const head = `"${w.name}" is on the branch ${s.branch || '(none)'}${sync ? ` (${sync})` : ''}.`;
        if (!s.files.length) return `${head}\nNothing has changed since the last saved version.`;
        const rows = s.files.slice(0, 300).map(f => `- ${word(f)}: ${f.path}${f.was ? ` (was ${f.was})` : ''}`);
        return `${head}\n${count(s.files.length, 'file')} changed since the last saved version:\n${rows.join('\n')}${s.files.length > 300 ? '\n[Only the first 300 are shown.]' : ''}`;
      },
    }),

    look({
      available: ctx => anyWorkspace(ctx) && history(ctx),
      name: 'show_changes', title: 'See the changes in a file',
      description: 'Shows what changed inside one file since the last saved version, as removed lines (starting with -) and added lines (starting with +). Use it to review work before saving a version. Files that usually hold passwords are never shown.',
      parameters: { type: 'object', required: ['path'], properties: { workspace: WORKSPACE, path: { type: 'string', description: 'The file to compare with its last saved version.' } } },
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        notPrivate(w.id, args.path, ctx);
        const s = await ws.gitStatus(w.id);
        if (!s.repo) return `"${w.name}": ${s.message}`;
        // Only a file the history lists as changed is compared. (A folder is not: that would show every file in it, private ones too.)
        const rel = path.relative(w.path, ws.resolve(w, args.path)).replace(/\\/g, '/');
        if (!s.files.some(f => f.path === rel)) return `${rel || 'That'} in "${w.name}" has not changed since the last saved version. Give the path of one changed file: file_history lists them.`;
        const r = await ws.gitDiff(w.id, rel);
        if (!r.diff.trim()) return `${r.path} in "${w.name}" has no changes that can be shown as text.`;
        const cut = r.cut || r.diff.length > MAX_DIFF_CHARS;
        return `Changes in ${r.path} in "${w.name}" since the last saved version:\n${r.diff.slice(0, MAX_DIFF_CHARS)}${cut ? '\n[Cut here because it is long. The rest of the changes were left out.]' : ''}`;
      },
    }),

    change({
      available: ctx => anyChangeable(ctx) && history(ctx),
      name: 'save_version', title: 'Save a version',
      description: 'Saves a version of everything that has changed in a workspace into its version history, with a short note saying what changed (a commit of all changes). Use it when a piece of work is finished and the person wants it kept. It does not send anything anywhere. Use file_history first to see what would be saved.',
      parameters: { type: 'object', required: ['message'], properties: { workspace: WORKSPACE, message: { type: 'string', description: `A short note saying what changed, up to ${MAX_NOTE} characters.` } } },
      summary(args, ctx) { const at = where(args, ctx); return said(`Save a version of everything changed in "${at.name}", with the note: "${String(args.message ?? '').slice(0, MAX_NOTE)}".`, at.note); },
      async run(args, ctx) {
        const w = find(args.workspace, ctx);
        const note = text(args.message, 'A short note saying what changed', MAX_NOTE).trim();
        if (/[\r\n\0]/.test(note)) throw new Error('The note must be one line.');
        if (!w.write) throw new Error(`"${w.name}" is set to look only. The owner must allow changes for this workspace first.`);
        const before = await ws.gitStatus(w.id);
        if (!before.repo) throw new Error(`${before.message} The owner can start it in the Workspace screen.`);
        if (!before.files.length) return `Nothing has changed in "${w.name}" since the last saved version, so there was nothing to save.`;
        await ws.gitDo(w.id, { action: 'save', all: true, message: note });
        return `Saved a version of ${count(before.files.length, 'changed file')} in "${w.name}" with the note "${note}".`;
      },
    }),
  ];
}

export const part: Part = {
  name: 'file-tools',
  install(d) { for (const t of tools(d.core)) d.core.tools.register(t); },
};
