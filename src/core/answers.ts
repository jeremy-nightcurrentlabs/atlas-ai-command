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
/** One thing that was done. folders: those that had to be made for it. */
type Step = { do: 'write'; path: string; kept?: string; after: string | null; folders: string[] } | { do: 'delete'; path: string; kept?: string }
  | { do: 'move'; from: string; path: string; after: string | null; folders: string[] } | { do: 'folder'; path: string; folders: string[] };
type Answer = { ws: string; steps: Step[]; files: Map<string, Was>; folders: string[]; moves: [string, string][];
  user?: string; result?: Job['result']; plan?: PlanLine[]; undone?: string[] };                  // known once the answer has ended. undone: what was put back
/** Where capitals make no difference in names, they make none here. */
const key = (p: string) => (process.platform === 'win32' || process.platform === 'darwin' ? p.toLowerCase() : p);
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
    if (!a) { this.all.set(key, a = { ws, steps: [], files: new Map(), folders: [], moves: [] }); while (this.all.size > MOST) this.all.delete(this.all.keys().next().value!); }
    return a;
  }
  private full(ws: string, p: string) { return this.ws.resolve(this.ws.get(ws), p); }
  private print(ws: string, p: string): string | null { try { return printOf(this.full(ws, p)); } catch { return null; } }
  /** The name it is known by already, where capitals make no difference. */
  private known(a: Answer, p: string): string { return a.files.has(p) ? p : [...a.files.keys()].find(k => key(k) === key(p)) ?? p; }

  wrote(answer: string | undefined, ws: string, r: { path: string; kept?: string; created: boolean; was?: string | null; folders?: string[] }) {
    const a = this.of(answer, ws); if (!a) return;
    const p = this.known(a, r.path), had = a.files.get(p), after = this.print(ws, r.path);
    if (had) { had.after = after; had.dir = undefined; } else a.files.set(p, { orig: r.created ? null : r.path, after });
    // The same file again, as this answer left it: still one step, with the version from before it.
    const last = a.steps.findLastIndex(s => s.do !== 'write' || key(s.path) === key(r.path)), same = a.steps[last];
    if (same?.do === 'write' && !r.created && same.after === r.was) { same.after = after; return; }
    a.steps.push({ do: 'write', path: r.path, kept: r.kept, after, folders: r.folders ?? [] });
  }
  madeFolder(answer: string | undefined, ws: string, p: string, folders: string[] = [p]) { const a = this.of(answer, ws); if (a) { a.folders.push(p); a.steps.push({ do: 'folder', path: p, folders }); } }
  deleted(answer: string | undefined, ws: string, path: string, kept: string | undefined, dir: boolean) {
    const a = this.of(answer, ws); if (!a) return;
    a.steps.push({ do: 'delete', path, kept });
    const p = this.known(a, path), had = a.files.get(p);
    if (dir) { for (const [k, w] of [...a.files]) if (k.startsWith(p + '/') && w.orig === null) a.files.delete(k); a.files.set(p, { orig: p, after: null, dir }); }
    else if (!had) a.files.set(p, { orig: p, after: null });
    else if (had.orig === null) a.files.delete(p);          // made and taken away again by the same answer
    else had.after = null;
  }
  moved(answer: string | undefined, ws: string, from: string, to: string, dir: boolean, folders: string[] = []) {
    const a = this.of(answer, ws); if (!a) return;
    a.steps.push({ do: 'move', from, path: to, after: dir ? 'folder' : this.print(ws, to), folders });
    if (!dir) { const k = this.known(a, from), had = a.files.get(k) ?? { orig: from, after: null }; a.files.delete(k); a.files.set(to, { ...had, after: this.print(ws, to) }); return; }
    const at = (p: string) => (p === from || p.startsWith(from + '/') ? to + p.slice(from.length) : p);
    a.files = new Map([...a.files].map(([p, w]) => [at(p), { ...w, orig: w.orig === null ? null : at(w.orig) }]));
    a.folders = a.folders.map(at); a.moves.push([from, to]);
  }

  /** What an answer did to files, for the screen. Empty: there is nothing to undo either. */
  changes(answer: string, ws: string): { path: string; change: 'made' | 'changed' | 'deleted' }[] {
    const a = this.all.get(`${answer} ${ws}`);
    if (!a?.steps.length) return [];
    return [...[...a.files].map(([path, w]) => ({ path, change: w.after === null ? 'deleted' as const : w.orig === null ? 'made' as const : 'changed' as const })),
      ...a.moves.map(([, to]) => ({ path: to + '/', change: 'changed' as const })), ...a.folders.map(p => ({ path: p + '/', change: 'made' as const }))];
  }

  undo(answer: string, ws: string): { undone: string[]; left: { path: string; why: string }[] } {
    const a = this.all.get(`${answer} ${ws}`);
    if (!a?.steps.length) throw Object.assign(new Error('There is nothing to undo for this answer. Atlas remembers changes until it is closed. Older versions are under "Kept versions".'), { status: 404 });
    if (!this.ws.get(ws).write) throw Object.assign(new Error('This workspace is look only. Allow changes first.'), { status: 403 });
    const done = new Set<string>(), left = new Map<string, string>(), stay: Step[] = [], held = new Set<string>(), safe = new Set<string>();
    // Something that is left as it is holds everything the answer did to it, around it and inside it before.
    const isHeld = (p: string) => [...held].some(h => h === key(p) || h.startsWith(key(p) + '/') || key(p).startsWith(h + '/'));
    const leave = (s: Step, why: string) => { stay.unshift(s); held.add(key(s.path)); if (s.do === 'move') held.add(key(s.from)); if (why) left.set(s.path, why); };
    for (const s of [...a.steps].reverse()) {
      if (isHeld(s.path) || (s.do === 'move' && isHeld(s.from))) { leave(s, ''); continue; }
      try {
        const is = this.print(ws, s.path), again = safe.has(key(s.path));
        if (s.do === 'write') {
          if (is !== s.after) { leave(s, is === null ? 'it is not there any more' : 'it was changed after this answer wrote it'); continue; }
          if (s.kept) this.ws.restore(ws, s.kept, again); else this.ws.delete(ws, s.path);
        } else if (s.do === 'delete') {
          if (is !== null) { leave(s, 'something new has that name now'); continue; }
          if (!s.kept) { leave(s, 'no copy of it was kept'); continue; }
          this.ws.restore(ws, s.kept);
        } else if (s.do === 'move') {
          const other = this.print(ws, s.from), onlyCapitals = key(s.from) === key(s.path);
          if (is !== s.after) { leave(s, is === null ? 'it is not there any more' : 'it was changed after this answer moved it'); continue; }
          if (other !== null && !onlyCapitals) { leave(s, `something new is called "${s.from}" now`); continue; }
          this.ws.rename(ws, s.path, s.from); done.add(s.from);
        }
        if (s.do !== 'delete') for (const p of [...s.folders].reverse()) { try { fs.rmdirSync(this.full(ws, p)); } catch { /* something is in it, or it is gone */ } }
        safe.add(key(s.path)); done.add(s.path);
      } catch (e) { leave(s, (e as Error).message); }
    }
    a.steps = stay;
    const undone = [...done].filter(p => !isHeld(p));
    a.undone = [...new Set([...(a.undone ?? []), ...undone])];
    const back = new Set(undone.map(key));
    for (const [p, w] of [...a.files]) if (back.has(key(p)) || (w.orig !== null && back.has(key(w.orig)))) a.files.delete(p);
    if (!stay.length) { a.files.clear(); a.moves = []; }
    a.folders = a.folders.filter(p => this.print(ws, p) !== null && stay.length);
    return { undone, left: [...left].map(([path, why]) => ({ path, why })) };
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
