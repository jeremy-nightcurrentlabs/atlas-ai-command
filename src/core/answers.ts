// "Undo everything this answer changed." Atlas keeps the earlier version of each file it changes (see workspace.ts). This
// remembers which of them belong to one answer, its helpers included, and puts them all back in one go.
//
//   - Only what the file tools changed is known here. What a command changed is not.
//   - A file somebody changed after the answer is left alone and named.
//   - Undoing keeps a copy too, so it can be taken back with "Kept versions".
//   - Kept in memory: it is there until Atlas is closed, for the newest answers.
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Workspaces } from './workspace.ts';

type Was = { orig: string | null; kept?: string; after: string | null; dir?: boolean };      // orig null: the answer made it. after null: it is gone now
type Answer = { ws: string; files: Map<string, Was>; folders: string[]; moves: [string, string][] };
const MOST = 60;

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
    if (!left.length) for (const [from, to] of a.moves.splice(0).reverse()) { try { this.ws.rename(ws, to, from); undone.push(from); } catch (e) { left.push({ path: to, why: (e as Error).message }); } }
    if (!a.files.size && !a.moves.length) this.all.delete(key);
    return { undone: [...new Set(undone)], left };
  }
}
