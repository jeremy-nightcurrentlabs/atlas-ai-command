// "Undo everything this answer changed." Atlas keeps the earlier version of each file it changes (see workspace.ts). This
// remembers which of them belong to one answer, its helpers included, and puts them all back in one go.
//
//   - Only what the file tools changed is known here. What a command changed is not.
//   - A file somebody changed after the answer is left alone and named.
//   - Undoing keeps a copy too, so it can be taken back with "Kept versions".
//   - Kept in memory: it is there until Atlas is closed, for the newest answers.
//
// The same memory tells a model what its earlier answers in a conversation did (told): which files, whether that was undone,
// and which lines of its list nobody confirmed. It comes from here and not from the screen, and it is never written to disk.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { Workspaces } from './workspace.ts';
import type { Job, PlanLine } from './jobs.ts';

type Was = { orig: string | null; kept?: string; after: string | null; dir?: boolean };      // orig null: the answer made it. after null: it is gone now
type Answer = { ws: string; files: Map<string, Was>; folders: string[]; moves: [string, string][];
  user?: string; result?: Job['result']; plan?: PlanLine[]; undone?: string[] };                  // known once the answer has ended. undone: what was put back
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
    if (!a) { this.all.set(key, a = { ws, files: new Map(), folders: [], moves: [] }); while (this.all.size > MOST) this.all.delete(this.all.keys().next().value!); }
    return a;
  }
  private full(ws: string, p: string) { return this.ws.resolve(this.ws.get(ws), p); }
  private print(ws: string, p: string): string | null {
    try { const f = this.full(ws, p); return fs.statSync(f).isDirectory() ? 'folder' : crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { return null; }
  }

  wrote(answer: string | undefined, ws: string, r: { path: string; kept?: string; created: boolean }) {
    const a = this.of(answer, ws); if (!a) return;
    const had = a.files.get(r.path), after = this.print(ws, r.path);
    if (had) had.after = after; else a.files.set(r.path, { orig: r.created ? null : r.path, kept: r.kept, after });
  }
  madeFolder(answer: string | undefined, ws: string, p: string) { this.of(answer, ws)?.folders.push(p); }
  deleted(answer: string | undefined, ws: string, p: string, kept: string | undefined, dir: boolean) {
    const a = this.of(answer, ws); if (!a) return;
    const had = a.files.get(p);
    if (dir) a.files.set(p, { orig: p, kept, after: null, dir });
    else if (!had) a.files.set(p, { orig: p, kept, after: null });
    else if (had.orig === null) a.files.delete(p);          // made and taken away again by the same answer
    else had.after = null;
  }
  moved(answer: string | undefined, ws: string, from: string, to: string, dir: boolean) {
    const a = this.of(answer, ws); if (!a) return;
    if (!dir) { const had = a.files.get(from) ?? { orig: from, after: null }; a.files.delete(from); a.files.set(to, { ...had, after: this.print(ws, to) }); return; }
    // A whole folder: what is known about the files in it goes along, and the folder itself goes back at the very end.
    const at = (p: string) => (p === from || p.startsWith(from + '/') ? to + p.slice(from.length) : p);
    a.files = new Map([...a.files].map(([p, w]) => [at(p), { ...w, orig: w.orig === null ? null : at(w.orig) }]));
    a.folders = a.folders.map(at); a.moves.push([from, to]);
  }

  undo(answer: string, ws: string): { undone: string[]; left: { path: string; why: string }[] } {
    const key = `${answer} ${ws}`, a = this.all.get(key);
    const undone: string[] = [], left: { path: string; why: string }[] = [];
    if (!a || !(a.files.size || a.folders.length || a.moves.length)) throw Object.assign(new Error('There is nothing to undo for this answer. Atlas remembers changes until it is closed. Older versions are under "Kept versions".'), { status: 404 });
    if (!this.ws.get(ws).write) throw Object.assign(new Error('This workspace is look only. Allow changes first.'), { status: 403 });
    // Folders that were deleted come back first: files the answer had changed before that are in them.
    for (const [now, was] of [...a.files].sort((x, y) => Number(!!y[1].dir) - Number(!!x[1].dir) || x[0].length - y[0].length)) {
      try {
        const is = this.print(ws, now);
        if (is !== was.after) { left.push({ path: now, why: is === null ? 'it is not there any more' : 'it was changed after this answer' }); continue; }
        const back = was.orig;
        if (back !== null && back !== now && fs.existsSync(this.full(ws, back))) { left.push({ path: now, why: `there is a new "${back}" in its old place` }); continue; }
        if (back === null) this.ws.delete(ws, now);
        else if (was.kept) { this.ws.restore(ws, was.kept, back); if (back !== now && is !== null) this.ws.delete(ws, now); }
        else if (back !== now) this.ws.rename(ws, now, back);
        a.files.delete(now); undone.push(back ?? now);
      } catch (e) { left.push({ path: now, why: (e as Error).message }); }
    }
    for (const p of [...a.folders].reverse()) { try { fs.rmdirSync(this.full(ws, p)); undone.push(p); } catch { /* something is in it, or it is gone */ } }
    a.folders = [];
    if (undone.length) a.undone = [...new Set([...(a.undone ?? []), ...undone])];
    if (!left.length) for (const [from, to] of a.moves.splice(0).reverse()) { try { this.ws.rename(ws, to, from); undone.push(from); } catch (e) { left.push({ path: to, why: (e as Error).message }); } }
    return { undone: [...new Set(undone)], left };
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
