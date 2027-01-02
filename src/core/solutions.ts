// What worked before. When an answer changed code and that was confirmed (all tests of the project passed after the last change,
// Atlas's own checks of its list held, or a checker that tried it found nothing wrong), Atlas keeps what was asked, what had
// failed on the way, and the lines that were changed. For a new request the ones most like it are looked up by their words.
//
//   - No model is trained. It is one file, solutions.json in Atlas's data folder, that only the owner's account can read.
//   - Nothing is kept until the owner turns it on, and nothing leaves this PC: who may be told what is decided in parts/solutions.ts.
//   - Files that usually hold passwords are left out, and keys and personal details in the others are blacked out (private.ts).
//   - One that waits for the owner's look is told to nobody.
//   - What the owner undoes is forgotten, and one that did not help several times is not told any more.
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import path from 'node:path';
import { FILTER, clean } from './private.ts';

export type Text = { path: string; before: string | null; after: string | null };
export type By = 'tests' | 'list' | 'checker';
export type Solution = { id: string; at: number; ws: string; project: string; asked: string; failed?: string; by: By; files: string[]; change: string; good: number; bad: number;
  tried?: Tried;                                                   // what was tried on the way and did not work
  waits?: boolean;                                                 // for the owner to look at it: told to nobody until then
  filter?: number };                                               // which filter it went through (see private.ts)
/** An attempt whose tests failed: the change as it was then, and what the tests said. */
export type Tried = { change: string; failed: string };
const MOST = 400, MOST_CHANGE = 6000, MOST_ASKED = 700, MOST_FAILED = 900, MOST_TRIED = 2500;

export const isTest = (p: string) => /(^|\/)(tests?|__tests__|specs?)\/|[._-](test|spec)\.\w+$|(^|\/)test_[^/]+\.py$/i.test(p);

/** What changed from one text to another: removed lines with "-", new ones with "+", and two lines around them. */
export function changeOf(before: string, after: string, most = 4000): string {
  const a = before.replace(/\r\n/g, '\n').split('\n'), b = after.replace(/\r\n/g, '\n').split('\n');
  let s = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length; while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const x = a.slice(s, ea), y = b.slice(s, eb), rows: [string, string][] = [];
  if (x.length * y.length > 2_000_000) rows.push(...x.map(l => ['-', l] as [string, string]), ...y.map(l => ['+', l] as [string, string]));
  else {
    const w = y.length + 1, t = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    for (let i = 0, j = 0; i < x.length || j < y.length;) {
      if (i < x.length && j < y.length && x[i] === y[j]) { rows.push([' ', x[i]]); i++; j++; }
      else if (j >= y.length || (i < x.length && t[(i + 1) * w + j] >= t[i * w + j + 1])) rows.push(['-', x[i++]]); else rows.push(['+', y[j++]]);
    }
  }
  const all: [string, string][] = [...a.slice(Math.max(0, s - 2), s).map(l => [' ', l] as [string, string]), ...rows, ...a.slice(ea, ea + 2).map(l => [' ', l] as [string, string])];
  const near = all.map((_, i) => all.slice(Math.max(0, i - 2), i + 3).some(r => r[0] !== ' ')), out: string[] = [];
  for (const [i, r] of all.entries()) if (near[i]) out.push(r[0] + r[1].slice(0, 300)); else if (near[i - 1]) out.push('...');
  const text = out.join('\n'); return text.length > most ? `${text.slice(0, text.lastIndexOf('\n', most) + 1 || most)}[the rest is left out]` : text;
}

/** All changes of an answer in one text, the code before its tests, each file with its share of the room. */
export function changesOf(texts: Text[], most = MOST_CHANGE): string {
  // Cleaned before they are compared: a key that is cut in half, or whose first line did not change, would not be known as one.
  const list = texts.map(t => ({ path: clean(t.path), before: t.before && clean(t.before), after: t.after && clean(t.after) })).filter(t => t.before !== t.after).sort((a, b) => Number(isTest(a.path)) - Number(isTest(b.path))), out: string[] = []; let room = most;
  for (const [i, t] of list.entries()) {
    if (room < 200) { out.push(`(${list.length - i} more files)`); break; }
    const head = t.before === null ? `NEW ${t.path}` : t.after === null ? `DELETED ${t.path}` : `CHANGED ${t.path}`, share = Math.max(200, Math.floor(room / Math.max(1, Math.min(3, list.length - i))));
    const text = t.after === null ? head : `${head}\n${changeOf(t.before ?? '', t.after, share)}`; out.push(text); room -= text.length;
  }
  return out.join('\n\n');
}

// Words that say nothing about what a task is about.
const COMMON = new Set(('the and for that this with from have has had are was were will would should could can not but you your they them its into when then than there here what which who how why '
  + 'please make made makes add adds added new use used uses using want need also only just like work works working file files code app program project change changes changed fix fixed repair repaired build create '
  + 'write test tests line lines all any each every one two some more most out get set let const function return value values true false null undefined import export string number').split(' '));
/** The words of a text: names in code are taken apart (parseCsvRow: parse, csv, row), endings are cut. */
export function wordsOf(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of s.normalize('NFKC').replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []) {
    if (COMMON.has(w) || /^\d+$/.test(w) || w.length > 40) continue;
    const stem = /^[a-z]+$/.test(w) && w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, '') : w; if (stem.length > 1 && !COMMON.has(stem)) out.add(stem);
  }
  return out;
}
/** How much two texts have in common, from 0 to 1. */
const alike = (a: Set<string>, b: Set<string>) => { const both = [...a].filter(w => b.has(w)).length; return both / Math.max(1, a.size + b.size - both); };
const linesOf = (s: string) => new Set(s.split('\n').filter(l => /^[+-]/.test(l)).map(l => l[0] + l.slice(1).replace(/\s+/g, ' ').trim()).filter(l => l.length > 1));
/** The very same change, wherever it was made. */
const sameChange = (a: Solution, b: Solution) => alike(linesOf(a.change), linesOf(b.change)) >= 0.9;
/** The same thing twice: asked in the same words, or in nearly the same words and solved in nearly the same way. Of one project only. */
const isDouble = (a: Solution, b: Solution) => a.ws === b.ws && (a.asked.toLowerCase() === b.asked.toLowerCase() || (alike(wordsOf(a.asked), wordsOf(b.asked)) >= 0.6 && alike(linesOf(a.change), linesOf(b.change)) >= 0.7));
const kindOf = (p: string) => { const e = /\.(\w+)$/.exec(p)?.[1].toLowerCase() ?? ''; return /^(?:[mc]?[jt]sx?|vue|svelte|html?|css)$/.test(e) ? 'web' : e; };

export class Solutions {
  private file: string; private list: Solution[]; private never: () => Set<string>;
  /** agreed: the owner turned it on. What was kept before that waits for a look. never: the projects that nothing may be told from. */
  constructor(dir: string, o: { agreed?: boolean; never?: () => Set<string> } = {}) {
    this.file = path.join(dir, 'solutions.json'); this.never = o.never ?? (() => new Set());
    let had: any = []; try { had = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* none yet */ }
    this.list = (Array.isArray(had) ? had : []).filter(s => s && typeof s.id === 'string' && typeof s.asked === 'string' && typeof s.change === 'string' && Array.isArray(s.files)).map(s => ({ ...s, good: Number(s.good) || 0, bad: Number(s.bad) || 0 }));
    // Kept by an earlier version: all of it stays, but it goes through the filter of today.
    const old = this.list.filter(s => (s.filter ?? 0) < FILTER); if (!old.length) return;
    for (const s of old) {
      if (s.filter === undefined && !o.agreed) s.waits = true;
      s.asked = clean(s.asked); s.change = clean(s.change); s.files = s.files.map(f => clean(String(f))); if (s.failed) s.failed = clean(String(s.failed));
      if (s.tried) s.tried = { change: clean(String(s.tried.change)), failed: clean(String(s.tried.failed)) };
      s.filter = FILTER;
    }
    this.save();
  }
  /** false: it could not be written, so the file still holds what it held before. */
  private save(): boolean {
    const next = `${this.file}.new`;
    try { fs.writeFileSync(next, JSON.stringify(this.list), { mode: 0o600 }); fs.renameSync(next, this.file); return true; } catch { try { fs.rmSync(next, { force: true }); } catch { /* tried again next time */ } return false; }
  }
  all(): Solution[] { return [...this.list].reverse(); }
  /** Those that may be told. */
  private ready(): Solution[] { const never = this.never(); return this.list.filter(s => !s.waits && !never.has(s.ws)); }
  any(): boolean { return this.ready().length > 0; }
  get(id: string): Solution | undefined { return this.ready().find(s => s.id === id); }
  waiting(): number { return this.list.filter(s => s.waits).length; }

  /** Deletes one, those of some projects, or all of them. Throws when the file could not be written: then nothing is deleted. */
  forget(which?: string | ((s: Solution) => boolean)): boolean {
    const had = this.list, gone = typeof which === 'function' ? which : (s: Solution) => which === undefined || s.id === which;
    this.list = had.filter(s => !gone(s)); if (this.list.length === had.length) return false;
    if (!this.save()) { this.list = had; throw new Error('Atlas could not write its list, so nothing was deleted. Look whether the disk is full, and try again.'); }
    return true;
  }
  /** The owner looked at it: it may be used from now on, in place of what it is a newer version of. */
  approve(which?: string): number {
    const now = this.list.filter(s => s.waits && (which === undefined || s.id === which)); for (const s of now) { delete s.waits; this.list = this.list.filter(o => o === s || !this.older(o, s)); }
    if (now.length) this.save(); return now.length;
  }
  private older(o: Solution, than: Solution) { return isDouble(o, than) && (o.at < than.at || (o.at === than.at && this.list.indexOf(o) < this.list.indexOf(than))); }

  /** by: how it was confirmed. Without that nothing is kept. waits: the owner looks at it first. */
  add(s: { id?: string; ws: string; project: string; asked: string; failed?: string; tried?: { texts: Text[]; failed: string }; by: By; waits?: boolean; texts: Text[] }): Solution | null {
    if (!Object.hasOwn(BY, s.by)) return null;
    const change = changesOf(s.texts), asked = clean(s.asked.trim()).slice(0, MOST_ASKED); if (!change || wordsOf(asked).size < 2) return null;
    const attempt = s.tried ? changesOf(s.tried.texts, MOST_TRIED) : '';
    const made: Solution = { id: s.id ?? crypto.randomBytes(6).toString('hex'), at: Date.now(), ws: s.ws, project: s.project, asked, ...(s.failed ? { failed: clean(s.failed).slice(0, MOST_FAILED) } : {}),
      ...(attempt && attempt !== change ? { tried: { change: attempt, failed: clean(s.tried!.failed).slice(0, MOST_FAILED) } } : {}),
      by: s.by, files: s.texts.filter(t => t.before !== t.after).map(t => clean(t.path)).slice(0, 30), change, good: 0, bad: 0, ...(s.waits ? { waits: true } : {}), filter: FILTER };
    // The same thing again: the newer one counts, with what is known of the older one. While it waits, the older one stays in use.
    const doubles = this.list.filter(o => o.id !== made.id && isDouble(o, made));
    if (made.waits && doubles.some(o => !o.waits && sameChange(o, made))) return null;
    for (const o of doubles) {
      if (made.waits && !o.waits) continue;
      if (sameChange(o, made)) { made.good += o.good; made.bad += o.bad; if (!made.failed && o.failed) made.failed = o.failed; if (!made.tried && o.tried) made.tried = o.tried; }
      this.list = this.list.filter(x => x !== o);
    }
    this.list = this.list.filter(o => o.id !== made.id); this.list.push(made);
    // Too many: those that never helped go first, the oldest before the others.
    while (this.list.length > MOST) { const worst = this.list.slice(0, -20).reduce((a, b) => ((b.good - b.bad) < (a.good - a.bad) ? b : a)); this.list = this.list.filter(o => o !== worst); }
    this.save(); return made;
  }
  /** It was told to an answer, and that answer ended well or not. */
  rate(ids: string[], good: boolean) { let any = false; for (const s of this.list) if (ids.includes(s.id)) { if (good) s.good++; else s.bad++; any = true; } if (any) this.save(); }

  /** Those most like a request, the best first. ws: solutions of the same project count a little more. */
  like(request: string, o: { ws?: string; files?: string[]; most?: number; least?: number } = {}): { s: Solution; score: number }[] {
    const pool = this.ready().filter(s => !(s.bad >= 3 && s.bad > s.good * 2)), q = wordsOf(request); if (!q.size || !pool.length) return [];
    const docs = pool.map(s => ({ s, main: wordsOf(s.asked), rest: wordsOf(`${s.failed ?? ''} ${s.files.join(' ')} ${s.change}`) })), n = docs.length;
    // A rare word says more than one that is in every solution.
    const weigh = new Map([...q].map(w => [w, Math.log(1 + (n + 1) / (1 + docs.filter(d => d.main.has(w) || d.rest.has(w)).length))])), whole = [...weigh.values()].reduce((a, b) => a + b, 0);
    const kinds = new Set((o.files ?? []).map(kindOf).filter(Boolean));
    const found = docs.map(d => {
      let got = 0, shared = 0;
      for (const [w, v] of weigh) if (d.main.has(w)) { got += v; shared++; } else if (d.rest.has(w)) { got += v * 0.5; shared += 0.5; }
      // Both ways: a long request shares a word or two with everything.
      const back = d.main.size ? [...d.main].filter(w => q.has(w)).length / d.main.size : 0;
      let score = (got / whole) * 0.7 + back * 0.3;
      if (d.s.ws === o.ws) score *= 1.25; else if (kinds.size && !d.s.files.some(f => kinds.has(kindOf(f)))) score *= 0.5;
      return { s: d.s, shared, score: score * (3 + d.s.good) / (3 + d.s.bad) };
    }).filter(x => x.shared >= 2 && x.score >= (o.least ?? 0.3)).sort((a, b) => b.score - a.score);
    // The same change made in two projects is told once.
    return found.filter((x, i) => !found.slice(0, i).some(y => sameChange(x.s, y.s))).slice(0, o.most ?? 2);
  }
  /** Those that met the same failure on the way. */
  met(failure: string, o: { not?: string[] } = {}): Solution | null {
    const say = (t: string) => new Set((t.match(/^ {2,}[^\s\d>|].*$/gm) ?? [t]).flatMap(l => [...wordsOf(l)])), q = say(failure); if (q.size < 3) return null;
    let best: { s: Solution; n: number } | null = null;
    for (const s of this.ready()) {
      if (!s.failed || o.not?.includes(s.id)) continue;
      const d = say(s.failed), n = [...q].filter(w => d.has(w)).length / Math.max(3, Math.min(q.size, d.size)); if (n >= 0.6 && n > (best?.n ?? 0)) best = { s, n };
    }
    return best?.s ?? null;
  }
}

const BY: Record<By, string> = { tests: 'all tests of the project passed after it', list: 'Atlas confirmed it by trying', checker: 'a checker tried it and found nothing wrong' };
const flat = (s: string, n: number) => { const t = s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim(); return t.length > n ? `${t.slice(0, n)}...` : t; };
/** One of them for the model, in at most about `most` letters. */
export function tell(s: Solution, here: boolean, most: number): string {
  const head = `[${s.id}] ${here ? 'In this project' : `In another project ("${flat(s.project, 60)}")`}, on ${new Date(s.at).toISOString().slice(0, 10)}. Asked: "${flat(s.asked, 260)}"\n${s.failed ? `On the way this failed: ${flat(s.failed, 260)}\n` : ''}What solved it (${BY[s.by]}):\n`;
  // The attempt comes after what solved it, and only in full when there is room: a short text should not show the wrong way first.
  const tried = s.tried && most >= 2000 ? `\nDo NOT do it this way. It was tried first, and the tests failed (${flat(s.tried.failed, 200)}):\n${s.tried.change.slice(0, Math.floor(most * 0.25)).replace(/<\/?earlier_solution>/gi, '')}` : '';
  const room = Math.max(200, most - head.length - tried.length), t = s.change.replace(/<\/?earlier_solution>/gi, '');
  return `<earlier_solution>\n${head}${t.length > room ? `${t.slice(0, t.lastIndexOf('\n', room) + 1 || room)}[There is more: past_solutions with "id": "${s.id}"]` : t}${tried}\n</earlier_solution>`;
}
