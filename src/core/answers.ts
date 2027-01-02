// "Undo everything this answer changed." Atlas keeps the earlier version of each file it changes (see workspace.ts). This
// remembers which of them belong to one answer, its helpers included, and puts them all back in one go.
//
//   - What the file tools changed is known here, and what a command changed as far as before-command.ts found it out. What cannot
//     be restored is named with the reason ("lost").
//   - The steps are taken back one by one, the last first, so moving, deleting and writing in any order come out right.
//   - A file somebody changed after a step of the answer is left alone from there on, and named. Only when the person chooses it
//     for that file ("over") is it restored all the same, and then a copy of theirs is kept first.
//   - Undoing keeps a copy too, so it can be taken back with "Older copies of files".
//   - It is there after a restart too, for the newest answers: one file for each in Atlas's own folder, with names of files,
//     fingerprints and the ids of kept copies. No words of a request, a plan or an answer stand in it, and nothing of what is in the files.
//
// The same memory tells a model what its earlier answers in a conversation did (told): which files, whether that was undone,
// and which lines of its list nobody confirmed. It comes from here and not from the screen. The list is never written to disk, so after a restart only the files are told.
import fs from './rooms/fs.ts';
import path from 'node:path';
import { log } from './log.ts';
import { writeFileAtomic } from './paths.ts';
import { Workspaces, isUnreadable, oneFile, printOf, unreadable } from './workspace.ts';
import type { Job, PlanLine } from './jobs.ts';

/** What became of a file in all. orig null: the answer made it. after null: it is gone now. */
type Was = { orig: string | null; after: string | null; dir?: boolean };
/** Who did a step, when it was not a file tool. unsure: a command that was cut off when Atlas closed, or the person after that. */
export type By = 'command' | 'unsure';
/** One thing that was done. folders: those that had to be made for it. made: nothing was there before. was: its fingerprint before the step. lost: why the version from before is not there. */
type Step = ({ do: 'write'; path: string; kept?: string; made: boolean; after: string | null; was?: string | null; folders: string[] } | { do: 'delete'; path: string; kept?: string; dir: boolean; was?: string | null }
  | { do: 'move'; from: string; path: string; after: string | null; dir: boolean; folders: string[] } | { do: 'folder'; path: string; folders: string[] }) & { by?: By; lost?: string; at?: number };
type Answer = { ws: string; steps: Step[]; files: Map<string, Was>; folders: string[]; moves: [string, string][]; own: string[];      // own: every folder it made, also on the way to a file
  back?: Map<string, Back>;                                                                       // files the person put back one by one, by the name the answer left them under
  mark?: Set<unknown>;                                                                            // the steps there were when somebody wanted to be able to come back to here
  user?: string; result?: Job['result']; plan?: PlanLine[]; undone?: string[]; at: number };      // at: when something last happened to it. The rest is known once the answer has ended. undone: what was put back
/** One file that was put back alone. was: its name before the answer (null: the answer had made it). now: its name after it (null: deleted). kept: the copy of what the answer had made of it. */
type Back = { change: Change; steps: Step[]; was: string | null; now: string | null; print: string | null; kept?: { id: string; path: string } };
type Change = 'made' | 'changed' | 'deleted' | 'moved';
/** state: here, as the answer left it; edited, changed after the answer; back, put back by the person. later: what is there now is from a later answer, not from the person. was: its earlier name, when it was moved. */
export type Reviewed = { path: string; change: Change; was?: string; state: 'here' | 'edited' | 'back'; later?: boolean; dir?: boolean; private?: boolean; by?: By; lost?: string };
/** What restoring would do with one file now. ready: it is put back. edited: it is left, unless the person chooses it. lost: it cannot be put back. */
export type Preview = { path: string; change: Change; was?: string; by?: By; state: 'ready' | 'edited' | 'lost' | 'back'; why?: string; private?: boolean; dir?: boolean };
/** Where capitals make no difference in names, they make none here. */
const key = (p: string) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);
/** Is p that folder, or in it? */
const under = (p: string, dir: string) => key(p) === key(dir) || key(p).startsWith(key(dir) + '/');
const MOST = 60, MOST_TOLD = 2000;
/** The fingerprint of a file that is not followed any further. */
const LOST = 'lost';
const NOTHING = 'Atlas remembers the changes of the newest answers. Older versions are under "Older copies of files".';
const MIDDLE = 'it was also changed in the middle of this answer, so only what came after that was undone';
const UNSURE = 'it changed around the time Atlas was closed, so this may be your own change', NO_COPY = 'no copy of it was kept', TAKEN = 'something new has that name now', GONE = 'it is not there any more', NOT_READ = 'it cannot be read now, so it was left as it is';
const HEAD = 'What your earlier answers in this conversation did, as Atlas remembers it. It is background: what the person asks for now counts. A command may have changed more.\n';
const flat = (s: string) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 220);
/** Some of a list, and how many more there are. */
const some = (l: string[], most: number, by = ', ') => l.slice(0, most).join(by) + (l.length > most ? ` and ${l.length - most} more` : '');

export class Answers {
  private ws: Workspaces; private all = new Map<string, Answer>(); private dir?: string; private later?: Set<string>; private newest = 0;
  /** dir: where the record is kept. Without it, it is in memory only. */
  constructor(ws: Workspaces, dir?: string) { this.ws = ws; this.dir = dir; if (dir) this.load(dir); }

  // ---------- on disk

  private file(id: string): string | null { return this.dir && /^[\w-]{1,80} [\w-]{1,40}$/.test(id) ? path.join(this.dir, `${id.replace(' ', '.')}.json`) : null; }
  private load(dir: string) {
    let names: string[] = []; try { names = fs.readdirSync(dir); } catch { return; }
    const there = new Set(this.ws.list().map(w => w.id)), found: [string, Answer][] = [];
    for (const n of names) {
      const m = /^([\w-]+)\.([\w-]+)\.json$/.exec(n); if (!m) continue;
      if (!there.has(m[2])) { fs.rmSync(path.join(dir, n), { force: true }); continue; }
      try {
        const { back, ...v } = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
        const a: Answer = { ...v, ws: m[2], at: Number(v.at) || 0, files: new Map(), folders: [], moves: [], own: [], ...(back ? { back: new Map(back) } : {}) };
        this.recount(a); found.push([`${m[1]} ${m[2]}`, a]);
      } catch { log('answers', 'the record of one answer could not be read, so its changes cannot be undone'); }
    }
    for (const [id, a] of found.sort((x, y) => x[1].at - y[1].at)) { this.all.set(id, a); this.newest = a.at; }
    this.prune();
  }
  /** Written after every step, so that nothing is forgotten when Atlas ends suddenly. */
  private save(answer: string, ws: string) {
    const id = `${answer} ${ws}`, file = this.file(id), a = this.all.get(id); if (!file || !a) return;
    if (this.later) { this.later.add(id); return; }
    a.at = this.newest = Math.max(Date.now(), this.newest + 1);       // never the same twice, so the order is certain
    try {
      if (!a.steps.length && !a.back?.size && !a.undone?.length) { fs.rmSync(file, { force: true }); return; }
      fs.mkdirSync(this.dir!, { recursive: true });
      writeFileAtomic(file, JSON.stringify({ at: a.at, steps: a.steps, user: a.user, result: a.result, undone: a.undone, ...(a.back?.size ? { back: [...a.back] } : {}) }));
    } catch (e) { log('answers', 'what an answer changed could not be written down: ' + (e as Error).message); }
  }
  /** Many steps at once, such as all files a command changed: written down once, at the end. */
  together<T>(fn: () => T): T {
    if (this.later) return fn();
    const ids = this.later = new Set<string>();
    try { return fn(); } finally { this.later = undefined; for (const id of ids) { const at = id.lastIndexOf(' '); this.save(id.slice(0, at), id.slice(at + 1)); } }
  }
  /** Only the newest stay. One that has not ended, such as work that waits to be resumed, goes last. */
  private prune() {
    while (this.all.size > MOST) {
      const all = [...this.all], old = (this.all.size > MOST * 2 ? undefined : all.slice(0, -1).find(([, a]) => a.result)) ?? (this.all.size > MOST * 2 ? all[0] : undefined); if (!old) return;
      this.all.delete(old[0]); const f = this.file(old[0]); if (f) fs.rmSync(f, { force: true });
    }
  }
  /** What is still there of an answer, worked out anew from its steps. */
  private recount(a: Answer) { a.files.clear(); a.folders = []; a.moves = []; a.own = []; for (const s of a.steps) this.count(a, s); }
  /** The answers of a workspace with something to put back, the newest first. result: not there while it has not ended. */
  list(ws: string): { answer: string; at: number; result?: Job['result']; files: number }[] {
    return [...this.all].filter(([, a]) => a.ws === ws && a.steps.length).map(([id, a]) => ({ answer: id.slice(0, id.lastIndexOf(' ')), at: a.at, ...(a.result ? { result: a.result } : {}), files: a.files.size + a.moves.length })).sort((x, y) => y.at - x.at);
  }

  /** One answer in one workspace. Work in a second workspace gets a line of its own. */
  private of(answer: string | undefined, ws: string): Answer | null {
    if (!answer) return null;
    const key = `${answer} ${ws}`; let a = this.all.get(key);
    if (!a) { this.all.set(key, a = { ws, steps: [], files: new Map(), folders: [], moves: [], own: [], at: Date.now() }); this.prune(); }
    return a;
  }
  private full(ws: string, p: string) { return this.ws.resolve(this.ws.get(ws), p); }
  private print(ws: string, p: string): string | null { try { return printOf(this.full(ws, p)); } catch { return unreadable(); } }        // not to be had, such as a link that leads out, is not the same as not there
  /** One file under two names that differ only in capitals. The disk decides, not the system. */
  private one(ws: string, x: string, y: string): boolean { try { return key(x) === key(y) || oneFile(this.full(ws, x), this.full(ws, y)); } catch { return false; } }
  /** The name it is known by already, where capitals make no difference. */
  private known(a: Answer, p: string): string { return a.files.has(p) ? p : [...a.files.keys()].find(k => key(k) === key(p)) ?? p; }

  wrote(answer: string | undefined, ws: string, r: { path: string; kept?: string; created: boolean; was?: string | null; folders?: string[]; by?: By }) {
    const a = this.of(answer, ws); if (!a) return;
    const after = this.print(ws, r.path);
    // The same file again, as this answer left it: still one step, with the version from before it.
    const last = a.steps.findLast(s => s.do !== 'write' || key(s.path) === key(r.path));
    if (last?.do === 'write' && !a.mark?.has(last) && !r.created && !last.lost && last.by === r.by && last.after === r.was) { last.after = after; last.at = Date.now(); this.count(a, last); this.save(answer!, ws); return; }
    this.add(answer!, a, { do: 'write', path: r.path, kept: r.kept, made: r.created, after, was: r.created ? null : r.was, folders: r.folders ?? [], ...(r.by ? { by: r.by } : {}) });
  }
  madeFolder(answer: string | undefined, ws: string, p: string, folders: string[] = [p], by?: By) { const a = this.of(answer, ws); if (a) this.add(answer!, a, { do: 'folder', path: p, folders, ...(by ? { by } : {}) }); }
  deleted(answer: string | undefined, ws: string, path: string, kept: string | undefined, dir: boolean, by?: By) {
    const a = this.of(answer, ws); if (a) this.add(answer!, a, { do: 'delete', path, kept, dir, was: kept ? this.ws.keptPrint(ws, kept) ?? undefined : undefined, ...(by ? { by } : {}) });
  }
  moved(answer: string | undefined, ws: string, from: string, to: string, dir: boolean, folders: string[] = [], by?: By) {
    const a = this.of(answer, ws); if (a) this.add(answer!, a, { do: 'move', from, path: to, after: this.print(ws, to), dir, folders, ...(by ? { by } : {}) });
  }
  /** Did the file tools of another answer than `except` do something to this file since then? For a command that ran meanwhile: that is not its work. */
  wroteSince(ws: string, path: string, at: number, except: string): boolean {
    const hit = (s: Step, p: string) => key(p) === key(path) || ((s.do === 'move' || s.do === 'delete') && s.dir && under(path, p));
    return [...this.all].some(([id, a]) => a.ws === ws && id !== `${except} ${ws}` && a.steps.some(s => !s.by && (s.at ?? 0) >= at && (hit(s, s.path) || (s.do === 'move' && hit(s, s.from)))));
  }
  /** A command changed or deleted this, and there is no copy from before. why: in words that follow the name of the file. */
  lost(answer: string | undefined, ws: string, path: string, why: string, change: 'changed' | 'deleted' = 'changed') {
    const a = this.of(answer, ws); if (!a) return;
    const last = a.steps.findLast(s => key(s.path) === key(path));
    if (last?.lost && last.do === (change === 'deleted' ? 'delete' : 'write')) return;
    this.add(answer!, a, { ...(change === 'deleted' ? { do: 'delete', path, dir: false } : { do: 'write', path, made: false, after: LOST, folders: [] }), by: 'command', lost: why });
  }
  private add(answer: string, a: Answer, s: Step) { s.at = Date.now(); a.steps.push(s); this.count(a, s); this.save(answer, a.ws); }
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
      if (w.dir || this.stepsOf(a!, p).steps.some(s => s.lost) || [p, w.orig ?? p].some(f => Workspaces.describe(f.split('/').pop()!, 0).sensitive)) continue;
      const first = w.orig === null ? undefined : a!.steps.find(s => (s.do === 'write' || s.do === 'delete') && !!s.kept && (key(s.path) === key(w.orig!) || key(s.path) === key(p))) as { kept?: string } | undefined;
      const before = w.orig === null ? null : first?.kept ? this.ws.keptText(ws, first.kept) : undefined; if (before === undefined || (w.orig !== null && before === null)) continue;
      let after: string | null = null;
      if (w.after !== null) { try { if (this.print(ws, p) !== w.after) continue; const f: any = this.ws.read(ws, p); if (f.kind !== 'text' || f.sensitive) continue; after = String(f.text); } catch { continue; } }
      out.push({ path: p, before, after });
    }
    return out;
  }

  /** over: files the person chose to restore although they were changed later, by the names preview gives them. A copy of what is there is kept first.
   *  only: take back these steps and leave the others as if they were not there. again: some of it was left, and can be undone later when what is in its way is gone. */
  undo(answer: string, ws: string, only?: Set<Step>, over?: Set<string>): { undone: string[]; left: { path: string; why: string }[]; again: boolean } {
    const a = this.all.get(`${answer} ${ws}`);
    if (!a?.steps.length) throw Object.assign(new Error('There is nothing to undo for this answer. ' + NOTHING), { status: 404 });
    if (!this.ws.get(ws).write) throw Object.assign(new Error('Atlas may only read here. Allow changes first.'), { status: 403 });
    const done = new Set<string>(), left = new Map<string, string>(), stay: Step[] = [], held = new Set<string>(), safe = new Set<string>();
    // Chosen by the person: every step that made these files what they are is taken back, whatever is there now.
    const chosen = new Set<Step>(), earlier = new Set<Step>();
    for (const p of over ?? []) { const had = this.entry(a, p); if (had) for (const [i, s] of this.stepsOf(a, had[0]).steps.entries()) { chosen.add(s); if (i) earlier.add(s); } }
    // Something that is left as it is holds everything the answer did to it, around it and inside it before.
    const isHeld = (p: string) => [...held].some(h => h === key(p) || h.startsWith(key(p) + '/') || key(p).startsWith(h + '/'));
    const leave = (s: Step, why: string) => {
      stay.unshift(s); held.add(key(s.path)); if (s.do === 'move') held.add(key(s.from));
      if (why) left.set(s.path, done.has(s.path) && !s.lost ? MIDDLE : why);
    };
    for (const s of [...a.steps].reverse()) {
      if (only && !only.has(s)) { stay.unshift(s); continue; }
      if (isHeld(s.path) || (s.do === 'move' && isHeld(s.from))) {
        const by = [...left.keys()].find(p => under(p, s.path) || under(s.path, p) || (s.do === 'move' && (under(p, s.from) || under(s.from, p))));
        leave(s, left.has(s.path) || s.do === 'folder' || !by ? '' : `it goes together with ${by}, which was left`); continue;
      }
      try {
        const must = chosen.has(s);
        // Nothing is known of what was there before. With an older version to come, that one is meant.
        if (s.lost) { if (!must || !earlier.has(s)) leave(s, s.lost); continue; }
        if (s.by === 'unsure' && !must) { leave(s, UNSURE); continue; }
        const is = this.print(ws, s.path), again = safe.has(key(s.path));
        if (s.do === 'write') {
          if (is !== s.after && !must) { leave(s, is === null ? GONE : isUnreadable(is) ? NOT_READ : 'it was changed after this answer wrote it'); continue; }
          if (!s.kept && !s.made) { leave(s, NO_COPY); continue; }
          if (s.kept) this.ws.restore(ws, s.kept, again); else if (is !== null) this.ws.delete(ws, s.path);
          safe.add(key(s.path));
        } else if (s.do === 'delete') {
          if (is !== null && !must) { leave(s, isUnreadable(is) ? NOT_READ : TAKEN); continue; }
          if (!s.kept) { leave(s, NO_COPY); continue; }
          this.ws.restore(ws, s.kept, is === null || again); safe.add(key(s.path));
        } else if (s.do === 'move') {
          const other = this.print(ws, s.from), onlyCapitals = this.one(ws, s.from, s.path);
          if (is !== s.after && (!must || is === null)) { leave(s, is === null ? GONE : isUnreadable(is) ? NOT_READ : 'it was changed after this answer moved it'); continue; }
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
    this.recount(a); this.save(answer, ws);
    return { undone, left: [...left].map(([path, why]) => ({ path, why })), again: stay.length > 0 };
  }

  /** Where an answer stands now, for backTo: the steps themselves and not their number, because the person may put single files back meanwhile. What it does from here on is kept apart from what it did before. */
  mark(answer: string, ws: string): Set<unknown> { const a = this.all.get(`${answer} ${ws}`), mark = new Set<unknown>(a?.steps); if (a) a.mark = mark; return mark; }
  /** Did it do anything since then? */
  acted(answer: string, ws: string, mark: Set<unknown>): boolean { return this.all.get(`${answer} ${ws}`)?.steps.some(s => !mark.has(s)) === true; }
  /** Takes back only what an answer did since that mark: a repair that made things worse. It is part of the work and no undoing by the person, so nobody is told that these files were restored.
   *  Nobody asked the person, and who changed a file while a command ran is not known. So of what commands wrote only the files go back that the answer wrote itself. */
  backTo(answer: string, ws: string, mark: Set<unknown>): { undone: string[]; left: { path: string; why: string }[] } {
    const a = this.all.get(`${answer} ${ws}`), own = new Set(a?.steps.flatMap(s => (s.by ? [] : s.do === 'move' ? [key(s.from), key(s.path)] : [key(s.path)]))), late = a?.steps.filter(s => !mark.has(s) && (!s.by || (s.by === 'command' && (s.do !== 'write' || own.has(key(s.path)))))); if (!a || !late?.length) return { undone: [], left: [] };
    const was = a.undone, out = this.undo(answer, ws, new Set(late)); a.undone = was; this.save(answer, ws); return out;
  }

  // ---------- one file at a time

  /** A file by the name the screens know it by: a deleted one by the name it had. */
  private entry(a: Answer, path: string): [string, Was] | undefined { return [...a.files].find(([p, w]) => (w.after === null ? w.orig ?? p : p) === path); }

  private asLeft(ws: string, path: string, w: Was) { const is = this.print(ws, path); return w.after === LOST ? is !== null : is === w.after; }
  /** by: a command had a hand in it. lost: the version from before the answer is not there. */
  private whose(steps: Step[]): { by?: By; lost?: string } {
    const by = steps.some(s => s.by === 'unsure') ? 'unsure' as const : steps.some(s => s.by === 'command') ? 'command' as const : undefined, lost = steps[0]?.lost;
    return { ...(by ? { by } : {}), ...(lost ? { lost } : {}) };
  }

  /** Is this file now as another answer left it that worked on it after these steps? */
  private laterLeft(ws: string, path: string, steps: Step[]): boolean {
    const since = Math.max(0, ...steps.map(s => s.at ?? 0)), is = this.print(ws, path);
    return [...this.all.values()].some(a => a.ws === ws && a.steps.some(s => !steps.includes(s) && !s.lost && (s.at ?? 0) >= since
      && ((s.do === 'write' || s.do === 'move') && key(s.path) === key(path) ? s.after === is : is === null && (s.do === 'delete' || s.do === 'move') && key(s.do === 'move' ? s.from : s.path) === key(path))));
  }

  /** All an answer changed, for a look at it file by file. What was put back stays on the list. */
  review(answer: string, ws: string): Reviewed[] {
    const a = this.all.get(`${answer} ${ws}`); if (!a) return [];
    const secret = (...l: (string | null)[]) => (l.some(p => p && Workspaces.describe(p.split('/').pop()!, 0).sensitive) ? { private: true } : {});
    const now = [...a.files].map(([p, w]): Reviewed => {
      const path = w.after === null ? w.orig ?? p : p, moved = w.after !== null && w.orig !== null && w.orig !== p, steps = this.stepsOf(a, p).steps, here = this.asLeft(ws, path, w);
      return { path, change: w.after === null ? 'deleted' : w.orig === null ? 'made' : moved ? 'moved' : 'changed', ...(moved ? { was: w.orig! } : {}), state: here ? 'here' : 'edited', ...(!here && this.laterLeft(ws, path, steps) ? { later: true } : {}), ...this.whose(steps), ...(w.dir ? { dir: true } : {}), ...secret(path, w.orig) };
    });
    const back = [...a.back ?? []].filter(([p]) => !now.some(f => f.path === p)).map(([path, b]): Reviewed => ({ path, change: b.change, ...(b.was && b.was !== path ? { was: b.was } : {}), state: 'back', ...this.whose(b.steps), ...secret(path, b.was) }));
    const by = (what: 'move' | 'folder', path: string) => this.whose(a.steps.filter(s => s.do === what && key(s.path) === key(path)));
    const folders = [...a.moves.map(([was, path]): Reviewed => ({ path, was, change: 'moved', state: 'here', ...by('move', path), dir: true })), ...a.folders.map((path): Reviewed => ({ path, change: 'made', state: 'here', ...by('folder', path), dir: true }))];
    return [...now, ...back, ...folders].sort((x, y) => x.path.localeCompare(y.path));
  }

  /** What undoing the answer would do now, file by file. It changes nothing. */
  preview(answer: string, ws: string): Preview[] {
    const a = this.all.get(`${answer} ${ws}`); if (!a) return [];
    const out = this.review(answer, ws).map((f): Preview & { whole?: string } => {
      const { lost, state, later: _later, ...rest } = f, had = this.entry(a, f.path), say = (st: Preview['state'], why?: string) => ({ ...rest, state: st, ...(why ? { why } : {}) });
      if (state === 'back') return say('back');
      if (lost) return say('lost', lost);
      if (!had) {        // a folder
        if (f.change !== 'made') return say('ready');
        let inside: string[] = []; try { inside = fs.readdirSync(this.full(ws, f.path)); } catch { return say('ready'); }
        const mine = (p: string) => a.own.some(o => key(o) === key(p)) || [...a.files].some(([n, w]) => key(n) === key(p) && w.after !== null && w.orig !== p) || a.moves.some(([, to]) => key(to) === key(p));
        return inside.every(n => mine(`${f.path}/${n}`)) ? say('ready') : say('edited', 'something else is in it now');
      }
      const [, w] = had, { steps, together } = this.stepsOf(a, had[0]), whole = together ? { whole: together } : {};
      if (steps.some((s, i) => (s.do === 'delete' || (s.do === 'write' && !s.made)) && !s.lost && !(s.kept && this.ws.keptPrint(ws, s.kept, true)) && !steps.slice(0, i).some(x => x.lost))) return { ...say('lost', NO_COPY), ...whole };
      if (state === 'edited') { const is = this.print(ws, f.path); return { ...say('edited', isUnreadable(is) ? NOT_READ : w.after === null ? TAKEN : is === null ? GONE : 'it was changed after this answer'), ...whole }; }
      if (steps.some(s => s.by === 'unsure')) return { ...say('edited', UNSURE), ...whole };
      // Between two steps it was not as the first of them had left it: somebody changed it in the middle.
      let last: string | null | undefined;
      for (const s of steps) {
        if (s.do === 'folder') continue;
        const was = s.do === 'move' ? s.after : s.was;
        if (s.lost || (last !== undefined && was !== undefined && last !== was)) return { ...say('edited', s.lost ?? MIDDLE), ...whole };
        last = s.do === 'delete' ? null : s.after === LOST ? undefined : s.after;
      }
      return { ...say('ready'), ...whole };
    });
    // A folder that was moved or deleted goes back in one piece, or not at all.
    for (const s of a.steps) if ((s.do === 'move' || s.do === 'delete') && s.dir) {
      const all = out.filter(f => under(f.path, s.path) || f.whole === s.path), stays = all.find(f => f.state === 'edited' || f.state === 'lost');
      if (stays) for (const f of all) if (f.state === 'ready') Object.assign(f, { state: 'edited', why: `it goes together with ${stays.path}, which is left` });
    }
    return out.map(({ whole, ...f }) => f);
  }

  /** The files an answer changed that are not any more as it left them. */
  since(answer: string, ws: string): { path: string; now: 'changed' | 'gone' | 'new' }[] {
    const a = this.all.get(`${answer} ${ws}`), out: { path: string; now: 'changed' | 'gone' | 'new' }[] = [];
    for (const [p, w] of a?.files ?? []) {
      const path = w.after === null ? w.orig ?? p : p; if (this.asLeft(ws, path, w)) continue;
      out.push({ path, now: w.after === null ? 'new' : this.print(ws, path) === null ? 'gone' : 'changed' });
    }
    return out;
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
      const [p, w] = this.entry(a, path)!, steps = this.stepsOf(a, p).steps, first = steps.find(s => (s.do === 'write' || s.do === 'delete') && !!s.kept) as { kept?: string } | undefined;
      after = now(w.after === null ? null : p);
      // Moved and nothing else: the text is the same on both sides.
      before = w.orig === null ? null : steps[0]?.lost ? undefined : first?.kept ? this.ws.keptText(ws, first.kept) ?? undefined : w.after === null ? undefined : after;
    }
    return before === undefined || after === undefined ? none('This is not a text file, or it is too large, so the change cannot be shown line by line.') : { before, after };
  }

  /** The steps that made one file what it is, from its name at the end back to its first. together: the folder it was moved with. */
  private stepsOf(a: Answer, path: string): { steps: Step[]; together?: string } {
    const steps: Step[] = []; let at = path;
    for (const s of [...a.steps].reverse()) {
      if (s.do === 'folder') continue;
      const mine = key(s.path) === key(at);
      // What had this name before went away under another one: that is another file.
      if (!mine && steps.length && s.do === 'move' && !s.dir && key(s.from) === key(at)) break;
      if (!mine && (s.do === 'move' || s.do === 'delete') && s.dir && under(at, s.path)) return { steps, together: s.path };
      if (!mine) continue;
      steps.unshift(s); if (s.do === 'move') at = s.from;
    }
    return { steps };
  }

  /** Puts one file back to how it was before the answer. One that was changed since is left alone, and the reason is said. */
  putBack(answer: string, ws: string, path: string): { done: boolean; why?: string } {
    const a = this.all.get(`${answer} ${ws}`), had = a && this.entry(a, path);
    if (!a || !had) throw Object.assign(new Error('There is nothing to put back for that file. ' + NOTHING), { status: 404 });
    const [p, w] = had, change = this.review(answer, ws).find(f => f.path === path)!.change, { steps, together } = this.stepsOf(a, p);
    if (together) return { done: false, why: `it was moved or deleted together with the folder ${together}. Use "Undo these changes" to take back everything` };
    const kept = new Set(this.ws.kept(ws).map((k: any) => k.id)), folders = steps.map(s => (s.do === 'delete' ? [] : [...s.folders]));
    const r = this.undo(answer, ws, new Set(steps));
    if (r.left.length) return { done: false, why: r.left[0].why };
    steps.forEach((s, i) => { if (s.do !== 'delete') s.folders = folders[i].filter(f => this.print(ws, f) === null); });
    // The first copy made just now is what the answer had left. A later one can only be of a step in between.
    const copy = this.ws.kept(ws).filter((k: any) => !kept.has(k.id) && !k.dir).at(-1) as { id: string; path: string } | undefined, was = w.orig;
    (a.back ??= new Map()).set(path, { change, steps, was, now: w.after === null ? null : p, print: was === null ? null : this.print(ws, was), kept: copy && { id: copy.id, path: copy.path } });
    this.save(answer, ws);
    return { done: true };
  }

  /** Takes back a putBack: the file is again as the answer had left it. */
  bringBack(answer: string, ws: string, path: string): { done: boolean; why?: string } {
    const a = this.all.get(`${answer} ${ws}`), b = a?.back?.get(path);
    if (!a || !b) throw Object.assign(new Error('That file was not put back, so there is nothing to take back.'), { status: 404 });
    if (!this.ws.get(ws).write) throw Object.assign(new Error('Atlas may only read here. Allow changes first.'), { status: 403 });
    const taken = (p: string) => ({ done: false, why: `something new is called "${p}" now` }), moved = b.was !== null && b.now !== null && b.was !== b.now;
    if (b.was !== null && this.print(ws, b.was) !== b.print) return { done: false, why: 'it was changed after you put it back' };
    if (b.now !== null && (b.was === null || moved) && !this.one(ws, b.now, b.was ?? '') && this.print(ws, b.now) !== null) return taken(b.now);
    if (b.now === null) this.ws.delete(ws, b.was!);
    else {
      // The copy goes to the name it was made under, which is the one before the move or the one after it.
      const first = b.kept?.path !== b.now;
      if (b.kept && first) this.ws.restore(ws, b.kept.id);
      if (moved) this.ws.rename(ws, b.was!, b.now);
      if (b.kept && !first) this.ws.restore(ws, b.kept.id);
    }
    a.back!.delete(path); a.steps.push(...b.steps); a.undone = a.undone?.filter(p => p !== b.was && p !== b.now);
    this.recount(a); this.save(answer, ws);
    return { done: true };
  }

  /** An answer has ended: whose it was, how it ended, and its list. */
  ended(job: Job) {
    if (!job.workspaceId || job.helperOf) return;
    const a = job.plan?.length ? this.of(job.id, job.workspaceId) : this.all.get(`${job.id} ${job.workspaceId}`);
    if (a) { a.user = job.userId; a.result = job.result; a.plan = job.plan; this.save(job.id, job.workspaceId); }
  }

  /** What earlier answers of one conversation did, for the model, in at most about `share` letters. ids: the newest last. Only this person's own answers in this workspace count. */
  told(ids: string[], user: string, ws: string, share: number): string {
    const out: string[] = [], named = new Set<string>(), plain = (p: string) => !Workspaces.describe(p, 0).sensitive;
    let room = Math.min(MOST_TOLD, share) - HEAD.length;
    for (const [n, id] of ids.toReversed().entries()) {
      const a = this.all.get(`${id} ${ws}`);
      if (!a || a.user !== user) continue;
      // A line that a newer list names too is told with that one.
      const open = (a.plan ?? []).filter(l => !l.done && !l.skip && !named.has(l.what.toLowerCase())).map(l => `"${flat(l.what)}"`);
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
