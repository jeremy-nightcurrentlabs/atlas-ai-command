// "Undo everything this answer changed." Atlas keeps the earlier version of each file it changes (see workspace.ts). This
// remembers which of them belong to one answer, its helpers included, and puts them all back in one go.
//
//   - Only what the file tools changed is known here. What a command changed is not.
//   - The steps are taken back one by one, the last first, so moving, deleting and writing in any order come out right.
//   - A file somebody changed after a step of the answer is left alone from there on, and named.
//   - Undoing keeps a copy too, so it can be taken back with "Kept versions".
//   - Kept in memory: it is there until Atlas is closed, for the newest answers.
//
// The same memory tells a model what its earlier answers in a conversation did (told): which files, whether that was undone,
// and which lines of its list nobody confirmed. It comes from here and not from the screen, and it is never written to disk.
import fs from 'node:fs';
import { Workspaces, printOf } from './workspace.ts';
import type { Job, PlanLine } from './jobs.ts';

/** What became of a file in all. orig null: the answer made it. after null: it is gone now. */
type Was = { orig: string | null; after: string | null; dir?: boolean };
/** One thing that was done. folders: those that had to be made for it. made: nothing was there before. */
type Step = { do: 'write'; path: string; kept?: string; made: boolean; after: string | null; folders: string[] } | { do: 'delete'; path: string; kept?: string; dir: boolean }
  | { do: 'move'; from: string; path: string; after: string | null; dir: boolean; folders: string[] } | { do: 'folder'; path: string; folders: string[] };
type Answer = { ws: string; steps: Step[]; files: Map<string, Was>; folders: string[]; moves: [string, string][]; own: string[];      // own: every folder it made, also on the way to a file
  back?: Map<string, Back>;                                                                       // files the person put back one by one, by the name the answer left them under
  user?: string; result?: Job['result']; plan?: PlanLine[]; undone?: string[] };                  // known once the answer has ended. undone: what was put back
/** One file that was put back alone. was: its name before the answer (null: the answer had made it). now: its name after it (null: deleted). kept: the copy of what the answer had made of it. */
type Back = { change: Change; steps: Step[]; was: string | null; now: string | null; print: string | null; kept?: { id: string; path: string } };
type Change = 'made' | 'changed' | 'deleted' | 'moved';
/** state: here, as the answer left it; edited, changed after the answer; back, put back by the person. was: its earlier name, when it was moved. */
export type Reviewed = { path: string; change: Change; was?: string; state: 'here' | 'edited' | 'back'; dir?: boolean; private?: boolean };
/** Where capitals make no difference in names, they make none here. */
const key = (p: string) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);
/** Is p that folder, or in it? */
const under = (p: string, dir: string) => key(p) === key(dir) || key(p).startsWith(key(dir) + '/');
const MOST = 60, MOST_TOLD = 2000;
const HEAD = 'What your earlier answers in this conversation did, as Atlas remembers it. It is background: what the person asks for now counts. What a command changed is not named here.\n';
const flat = (s: string) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 220);
/** Some of a list, and how many more there are. */
const some = (l: string[], most: number, by = ', ') => l.slice(0, most).join(by) + (l.length > most ? ` and ${l.length - most} more` : '');

export class Answers {
  private ws: Workspaces; private all = new Map<string, Answer>();
  constructor(ws: Workspaces) { this.ws = ws; }

  /** One answer in one workspace. Work in a second workspace gets a line of its own. */
  private of(answer: string | undefined, ws: string): Answer | null {
    if (!answer) return null;
    const key = `${answer} ${ws}`; let a = this.all.get(key);
    if (!a) { this.all.set(key, a = { ws, steps: [], files: new Map(), folders: [], moves: [], own: [] }); while (this.ws.guest?.id !== ws && this.all.size > MOST) this.all.delete(this.all.keys().next().value!); }
    return a;
  }
  /** The folder of a benchmark was emptied: nothing in it can be put back. */
  drop(ws: string) { for (const [k, a] of this.all) if (a.ws === ws) this.all.delete(k); }
  private full(ws: string, p: string) { return this.ws.resolve(this.ws.get(ws), p); }
  private print(ws: string, p: string): string | null { try { return printOf(this.full(ws, p)); } catch { return null; } }
  /** The name it is known by already, where capitals make no difference. */
  private known(a: Answer, p: string): string { return a.files.has(p) ? p : [...a.files.keys()].find(k => key(k) === key(p)) ?? p; }

  wrote(answer: string | undefined, ws: string, r: { path: string; kept?: string; created: boolean; was?: string | null; folders?: string[] }) {
    const a = this.of(answer, ws); if (!a) return;
    const after = this.print(ws, r.path);
    // The same file again, as this answer left it: still one step, with the version from before it.
    const last = a.steps.findLast(s => s.do !== 'write' || key(s.path) === key(r.path));
    if (last?.do === 'write' && !r.created && last.after === r.was) { last.after = after; this.count(a, last); return; }
    this.add(a, { do: 'write', path: r.path, kept: r.kept, made: r.created, after, folders: r.folders ?? [] });
  }
  madeFolder(answer: string | undefined, ws: string, p: string, folders: string[] = [p]) { const a = this.of(answer, ws); if (a) this.add(a, { do: 'folder', path: p, folders }); }
  deleted(answer: string | undefined, ws: string, path: string, kept: string | undefined, dir: boolean) { const a = this.of(answer, ws); if (a) this.add(a, { do: 'delete', path, kept, dir }); }
  moved(answer: string | undefined, ws: string, from: string, to: string, dir: boolean, folders: string[] = []) {
    const a = this.of(answer, ws); if (a) this.add(a, { do: 'move', from, path: to, after: dir ? 'folder' : this.print(ws, to), dir, folders });
  }
  private add(a: Answer, s: Step) { a.steps.push(s); this.count(a, s); }
  /** Works a step into what became of each file in all. */
  private count(a: Answer, s: Step) {
    if (s.do !== 'delete') a.own.push(...s.folders);
    if (s.do === 'folder') { a.folders.push(s.path); return; }
    if (s.do === 'write') {
      const p = this.known(a, s.path), had = a.files.get(p);
      if (had) { had.after = s.after; had.dir = undefined; } else a.files.set(p, { orig: s.made ? null : s.path, after: s.after });
    } else if (s.do === 'delete' && !s.dir) {
      const p = this.known(a, s.path), had = a.files.get(p);
      if (!had) a.files.set(p, { orig: s.path, after: null });
      else if (had.orig === null) a.files.delete(p);          // made and taken away again by the same answer
      else had.after = null;
    } else if (s.do === 'delete') {
      const own = a.own.some(f => key(f) === key(s.path)), came = a.moves.findLast(([, to]) => key(to) === key(s.path));
      for (const [k, w] of [...a.files]) if (under(k, s.path) && (w.orig === null || own || under(w.orig, s.path))) { if (own && w.orig !== null) w.after = null; else a.files.delete(k); }
      a.own = a.own.filter(f => !under(f, s.path)); a.folders = a.folders.filter(f => !under(f, s.path)); a.moves = a.moves.filter(m => m !== came);
      if (!own) a.files.set(s.path, { orig: came?.[0] ?? s.path, after: null, dir: true });
    } else if (!s.dir) {
      const k = this.known(a, s.from), had = a.files.get(k) ?? { orig: s.from, after: null };
      a.files.delete(k); a.files.set(s.path, { ...had, after: s.after });
    } else {
      const at = (p: string) => (under(p, s.from) ? s.path + p.slice(s.from.length) : p), own = a.own.some(f => key(f) === key(s.from)), before = a.moves.find(([, to]) => key(to) === key(s.from));
      a.files = new Map([...a.files].map(([p, w]) => [at(p), { ...w, orig: w.orig === null || w.after === null ? w.orig : at(w.orig) }]));
      a.folders = a.folders.map(at); a.own = a.own.map(at);
      if (before) before[1] = s.path; else if (!own) a.moves.push([s.from, s.path]);
      a.moves = a.moves.filter(([from, to]) => key(from) !== key(to) || from !== to);
    }
  }

  /** What an answer did to files, for the screen. Empty: nothing is different in the end. */
  changes(answer: string, ws: string): { path: string; change: 'made' | 'changed' | 'deleted' }[] {
    const a = this.all.get(`${answer} ${ws}`);
    if (!a?.steps.length) return [];
    return [...[...a.files].map(([path, w]) => ({ path: w.after === null ? w.orig ?? path : path, change: w.after === null ? 'deleted' as const : w.orig === null ? 'made' as const : 'changed' as const })),
      ...a.moves.map(([, to]) => ({ path: to + '/', change: 'changed' as const })), ...a.folders.map(p => ({ path: p + '/', change: 'made' as const }))];
  }

  /** Is there something to undo, and was something undone? */
  stands(answer: string, ws: string): { steps: boolean; undone: boolean } { const a = this.all.get(`${answer} ${ws}`); return { steps: !!a?.steps.length, undone: !!a?.undone?.length }; }

  /** What an answer made of each file it changed, as text. Files that usually hold passwords, and any whose earlier text is gone, are left out. */
  texts(answer: string, ws: string): { path: string; before: string | null; after: string | null }[] {
    const a = this.all.get(`${answer} ${ws}`), out: { path: string; before: string | null; after: string | null }[] = [];
    for (const [p, w] of a?.files ?? []) {
      if (w.dir || [p, w.orig ?? p].some(f => Workspaces.describe(f.split('/').pop()!, 0).sensitive)) continue;
      const first = w.orig === null ? undefined : a!.steps.find(s => (s.do === 'write' || s.do === 'delete') && !!s.kept && (key(s.path) === key(w.orig!) || key(s.path) === key(p))) as { kept?: string } | undefined;
      const before = w.orig === null ? null : first?.kept ? this.ws.keptText(ws, first.kept) : undefined; if (before === undefined || (w.orig !== null && before === null)) continue;
      let after: string | null = null;
      if (w.after !== null) { try { if (this.print(ws, p) !== w.after) continue; const f: any = this.ws.read(ws, p); if (f.kind !== 'text' || f.sensitive) continue; after = String(f.text); } catch { continue; } }
      out.push({ path: p, before, after });
    }
    return out;
  }

  /** only: take back these steps and leave the others as if they were not there. again: some of it was left, and can be undone later when what is in its way is gone. */
  undo(answer: string, ws: string, only?: Set<Step>): { undone: string[]; left: { path: string; why: string }[]; again: boolean } {
    const a = this.all.get(`${answer} ${ws}`);
    if (!a?.steps.length) throw Object.assign(new Error('There is nothing to undo for this answer. Atlas remembers changes until it is closed. Older versions are under "Kept versions".'), { status: 404 });
    if (!this.ws.get(ws).write) throw Object.assign(new Error('This workspace is look only. Allow changes first.'), { status: 403 });
    const done = new Set<string>(), left = new Map<string, string>(), stay: Step[] = [], held = new Set<string>(), safe = new Set<string>();
    // Something that is left as it is holds everything the answer did to it, around it and inside it before.
    const isHeld = (p: string) => [...held].some(h => h === key(p) || h.startsWith(key(p) + '/') || key(p).startsWith(h + '/'));
    const leave = (s: Step, why: string) => {
      stay.unshift(s); held.add(key(s.path)); if (s.do === 'move') held.add(key(s.from));
      if (why) left.set(s.path, done.has(s.path) ? 'it was also changed in the middle of this answer, so only what came after that was undone' : why);
    };
    for (const s of [...a.steps].reverse()) {
      if (only && !only.has(s)) { stay.unshift(s); continue; }
      if (isHeld(s.path) || (s.do === 'move' && isHeld(s.from))) {
        const by = [...left.keys()].find(p => under(p, s.path) || under(s.path, p) || (s.do === 'move' && (under(p, s.from) || under(s.from, p))));
        leave(s, left.has(s.path) || s.do === 'folder' || !by ? '' : `it goes together with ${by}, which was left`); continue;
      }
      try {
        const is = this.print(ws, s.path), again = safe.has(key(s.path));
        if (s.do === 'write') {
          if (is !== s.after) { leave(s, is === null ? 'it is not there any more' : 'it was changed after this answer wrote it'); continue; }
          if (s.kept) this.ws.restore(ws, s.kept, again); else this.ws.delete(ws, s.path);
          safe.add(key(s.path));
        } else if (s.do === 'delete') {
          if (is !== null) { leave(s, 'something new has that name now'); continue; }
          if (!s.kept) { leave(s, 'no copy of it was kept'); continue; }
          this.ws.restore(ws, s.kept); safe.add(key(s.path));
        } else if (s.do === 'move') {
          const other = this.print(ws, s.from), onlyCapitals = key(s.from) === key(s.path);
          if (is !== s.after) { leave(s, is === null ? 'it is not there any more' : 'it was changed after this answer moved it'); continue; }
          if (other !== null && !onlyCapitals) { leave(s, `something new is called "${s.from}" now`); continue; }
          this.ws.rename(ws, s.path, s.from); done.add(s.from);
          // What is known to be kept moves along. Of anything else at that name nothing is known.
          for (const k of [...safe]) if (under(k, s.from) || under(k, s.path)) safe.delete(k);
          if (again && !s.dir) safe.add(key(s.from));
        }
        if (s.do !== 'delete') for (const p of [...s.folders].reverse()) { try { fs.rmdirSync(this.full(ws, p)); } catch { /* something is in it, or it is gone */ } }
        if (s.do === 'folder' && this.print(ws, s.path) !== null) { left.set(s.path, 'something else is in it now'); continue; }
        done.add(s.path);
      } catch (e) { leave(s, (e as Error).message); }
    }
    // A folder made for a file that goes, with others of this answer still in it, goes with the last of those.
    if (only) for (const s of only) if (!stay.includes(s) && s.do !== 'delete') for (const p of s.folders.filter(f => this.print(ws, f) !== null)) {
      const next = stay.find(o => o.do !== 'delete' && under(o.path, p) && !o.folders.includes(p)); if (next && next.do !== 'delete') next.folders = [p, ...next.folders].sort((x, y) => x.length - y.length);
    }
    a.steps = stay;
    const undone = [...done].filter(p => !isHeld(p));
    a.undone = [...new Set([...(a.undone ?? []), ...undone])];
    // What is still there of it is worked out anew from the steps that stay.
    a.files.clear(); a.folders = []; a.moves = []; a.own = [];
    for (const s of stay) this.count(a, s);
    return { undone, left: [...left].map(([path, why]) => ({ path, why })), again: stay.length > 0 };
  }

  // ---------- one file at a time

  /** A file by the name the screens know it by: a deleted one by the name it had. */
  private entry(a: Answer, path: string): [string, Was] | undefined { return [...a.files].find(([p, w]) => (w.after === null ? w.orig ?? p : p) === path); }

  /** All an answer changed, for a look at it file by file. What was put back stays on the list. */
  review(answer: string, ws: string): Reviewed[] {
    const a = this.all.get(`${answer} ${ws}`); if (!a) return [];
    const secret = (...l: (string | null)[]) => (l.some(p => p && Workspaces.describe(p.split('/').pop()!, 0).sensitive) ? { private: true } : {});
    const now = [...a.files].map(([p, w]): Reviewed => {
      const path = w.after === null ? w.orig ?? p : p, moved = w.after !== null && w.orig !== null && w.orig !== p;
      return { path, change: w.after === null ? 'deleted' : w.orig === null ? 'made' : moved ? 'moved' : 'changed', ...(moved ? { was: w.orig! } : {}), state: this.print(ws, path) === w.after ? 'here' : 'edited', ...(w.dir ? { dir: true } : {}), ...secret(path, w.orig) };
    });
    const back = [...a.back ?? []].filter(([p]) => !now.some(f => f.path === p)).map(([path, b]): Reviewed => ({ path, change: b.change, ...(b.was && b.was !== path ? { was: b.was } : {}), state: 'back', ...secret(path, b.was) }));
    const folders = [...a.moves.map(([was, path]): Reviewed => ({ path, was, change: 'moved', state: 'here', dir: true })), ...a.folders.map((path): Reviewed => ({ path, change: 'made', state: 'here', dir: true }))];
    return [...now, ...back, ...folders].sort((x, y) => x.path.localeCompare(y.path));
  }

  /** One file before the answer and after it, as text. after is what is there now, also when the person changed it since. why: it cannot be shown, and the reason. */
  oneText(answer: string, ws: string, path: string): { before: string | null; after: string | null; why?: string } {
    const a = this.all.get(`${answer} ${ws}`), f = this.review(answer, ws).find(x => x.path === path), none = (why: string) => ({ before: null, after: null, why });
    if (!a || !f) throw Object.assign(new Error('This answer did not change that file.'), { status: 404 });
    if (f.private) return none('Files like this usually hold passwords or keys, so what is in it is not shown here.');
    if (f.dir) return none('This is a folder. What is in it is not shown here.');
    const now = (p: string | null): string | null | undefined => {
      if (p === null || this.print(ws, p) === null) return null;
      try { const r: any = this.ws.read(ws, p); return r.kind === 'text' && !r.sensitive ? String(r.text) : undefined; } catch { return undefined; }
    };
    const b = f.state === 'back' ? a.back!.get(path)! : undefined;
    let before: string | null | undefined, after: string | null | undefined;
    if (b) { before = now(b.was); after = b.now === null ? null : b.kept ? this.ws.keptText(ws, b.kept.id) ?? undefined : before; }
    else {
      const [p, w] = this.entry(a, path)!, first = this.stepsOf(a, p).steps.find(s => (s.do === 'write' || s.do === 'delete') && !!s.kept) as { kept?: string } | undefined;
      after = now(w.after === null ? null : p);
      // Moved and nothing else: the text is the same on both sides.
      before = w.orig === null ? null : first?.kept ? this.ws.keptText(ws, first.kept) ?? undefined : w.after === null ? undefined : after;
    }
    return before === undefined || after === undefined ? none('This is not a text file, or it is too large, so the change cannot be shown line by line.') : { before, after };
  }

  /** The steps that made one file what it is, from its name at the end back to its first. together: the folder it was moved with. */
  private stepsOf(a: Answer, path: string): { steps: Step[]; together?: string } {
    const steps: Step[] = []; let at = path;
    for (const s of [...a.steps].reverse()) {
      if (s.do === 'folder') continue;
      const mine = key(s.path) === key(at);
      if (!mine && (s.do === 'move' || s.do === 'delete') && s.dir && under(at, s.path)) return { steps, together: s.path };
      if (!mine) continue;
      steps.unshift(s); if (s.do === 'move') at = s.from;
    }
    return { steps };
  }

  /** Puts one file back to how it was before the answer. One that was changed since is left alone, and the reason is said. */
  putBack(answer: string, ws: string, path: string): { done: boolean; why?: string } {
    const a = this.all.get(`${answer} ${ws}`), had = a && this.entry(a, path);
    if (!a || !had) throw Object.assign(new Error('There is nothing to put back for that file. Atlas remembers changes until it is closed. Older versions are under "Kept versions".'), { status: 404 });
    const [p, w] = had, change = this.review(answer, ws).find(f => f.path === path)!.change, { steps, together } = this.stepsOf(a, p);
    if (together) return { done: false, why: `it was moved or deleted together with the folder ${together}. Use "Undo these changes" to take back everything` };
    const kept = new Set(this.ws.kept(ws).map((k: any) => k.id)), folders = steps.map(s => (s.do === 'delete' ? [] : [...s.folders]));
    const r = this.undo(answer, ws, new Set(steps));
    if (r.left.length) return { done: false, why: r.left[0].why };
    steps.forEach((s, i) => { if (s.do !== 'delete') s.folders = folders[i].filter(f => this.print(ws, f) === null); });
    // The first copy made just now is what the answer had left. A later one can only be of a step in between.
    const copy = this.ws.kept(ws).filter((k: any) => !kept.has(k.id) && !k.dir).at(-1) as { id: string; path: string } | undefined, was = w.orig;
    (a.back ??= new Map()).set(path, { change, steps, was, now: w.after === null ? null : p, print: was === null ? null : this.print(ws, was), kept: copy && { id: copy.id, path: copy.path } });
    return { done: true };
  }

  /** Takes back a putBack: the file is again as the answer had left it. */
  bringBack(answer: string, ws: string, path: string): { done: boolean; why?: string } {
    const a = this.all.get(`${answer} ${ws}`), b = a?.back?.get(path);
    if (!a || !b) throw Object.assign(new Error('That file was not put back, so there is nothing to take back.'), { status: 404 });
    if (!this.ws.get(ws).write) throw Object.assign(new Error('This workspace is look only. Allow changes first.'), { status: 403 });
    const taken = (p: string) => ({ done: false, why: `something new is called "${p}" now` }), moved = b.was !== null && b.now !== null && b.was !== b.now;
    if (b.was !== null && this.print(ws, b.was) !== b.print) return { done: false, why: 'it was changed after you put it back' };
    if (b.now !== null && (b.was === null || moved) && key(b.now) !== key(b.was ?? '') && this.print(ws, b.now) !== null) return taken(b.now);
    if (b.now === null) this.ws.delete(ws, b.was!);
    else {
      // The copy goes to the name it was made under, which is the one before the move or the one after it.
      const first = b.kept?.path !== b.now;
      if (b.kept && first) this.ws.restore(ws, b.kept.id);
      if (moved) this.ws.rename(ws, b.was!, b.now);
      if (b.kept && !first) this.ws.restore(ws, b.kept.id);
    }
    a.back!.delete(path); a.steps.push(...b.steps); a.undone = a.undone?.filter(p => p !== b.was && p !== b.now);
    a.files.clear(); a.folders = []; a.moves = []; a.own = []; for (const s of a.steps) this.count(a, s);
    return { done: true };
  }

  /** An answer has ended: whose it was, how it ended, and its list. */
  ended(job: Job) {
    if (!job.workspaceId || job.helperOf) return;
    const a = job.plan?.length ? this.of(job.id, job.workspaceId) : this.all.get(`${job.id} ${job.workspaceId}`);
    if (a) { a.user = job.userId; a.result = job.result; a.plan = job.plan; }
  }

  /** What earlier answers of one conversation did, for the model, in at most about `share` letters. ids: the newest last. Only this person's own answers in this workspace count. */
  told(ids: string[], user: string, ws: string, share: number): string {
    const out: string[] = [], named = new Set<string>(), plain = (p: string) => !Workspaces.describe(p, 0).sensitive;
    let room = Math.min(MOST_TOLD, share) - HEAD.length;
    for (const [n, id] of ids.toReversed().entries()) {
      const a = this.all.get(`${id} ${ws}`);
      if (!a || a.user !== user) continue;
      // A line that a newer list names too is told with that one.
      const open = (a.plan ?? []).filter(l => !l.done && !named.has(l.what.toLowerCase())).map(l => `"${flat(l.what)}"`);
      for (const l of a.plan ?? []) named.add(l.what.toLowerCase());
      const now = (p: string) => { let there = true; try { there = fs.existsSync(this.full(ws, p)); } catch { /* said as it was */ } return flat(p) + (there ? '' : ' (not there now)'); };
      const files = [...a.files].filter(([p, w]) => plain(p) && plain(w.orig ?? p)), undone = (a.undone ?? []).filter(plain), still = files.filter(([, w]) => w.after !== null);
      const does = (k: number) => [
        ['made', still.filter(([, w]) => w.orig === null).map(([p]) => now(p)).concat(a.folders.map(p => now(p) + '/'))], ['changed', still.filter(([p, w]) => w.orig === p).map(([p]) => now(p))],
        ['moved', still.filter(([p, w]) => w.orig !== null && w.orig !== p).map(([p, w]) => `${flat(w.orig!)} to ${now(p)}`).concat(a.moves.map(([from, to]) => `${flat(from)}/ to ${now(to)}/`))],
        ['deleted', files.filter(([, w]) => w.after === null).map(([p, w]) => flat(w.orig ?? p) + (w.dir ? '/' : ''))],
      ].filter(([, l]) => l.length).map(([word, l]) => `${word as string} ${some(l as string[], k)}`).join('; ');
      const line = (k: number) => [does(k), undone.length ? `The person undid what it did to ${some(undone.map(now), k)}, so that is as it was before` : '', open.length ? `Not confirmed on its list: ${some(open, k, '; ')}` : ''].filter(Boolean).join('. ');
      if (!line(1)) continue;
      const text = [12, 6, 3, 1].map(k => `- Your ${n ? `answer ${n} before the last one` : 'last answer'}${a.result === 'ok' ? '' : ', which did not come to its end'}: ${line(k)}.`).find(t => t.length <= room);
      if (!text) break;
      out.push(text); room -= text.length;
    }
    return out.length ? HEAD + out.join('\n') : '';
  }
}
