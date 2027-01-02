// The code that matters for a request, picked before the model's first step. A small model opens files one after another and fills
// its memory with what it does not need, or changes one place and never learns of the other. Here Atlas scores every file by the
// words of the request (in its names, its text, its path), lets a file lend some of its score to those it imports and those that
// import it, and tells the best few: what is in them, who uses them, which tests touch them, and the code of the best places.
// And after an edit: when something is declared differently now, the places in other files that use it.
import fs from './rooms/fs.ts';
import path from 'node:path';
import { readmeFor } from './brief.ts';
import { extract, isTest, langOf, viewOf, type CodeMap, type Def } from './codemap.ts';
import { wordsOf } from './solutions.ts';

const MOST_FILES = 2500, MOST_BYTES = 12_000_000, SHOWN = 6;
type Scored = { f: string; score: number; own: number; words: Set<string>; text: string; named: Def[] };

/** Files and names that stand in the request as they are in the project. */
function namedIn(request: string, m: CodeMap): { files: Set<string>; names: Set<string> } {
  const v = viewOf(m), files = new Set<string>(), names = new Set<string>();
  for (const w of request.match(/[\w$./\\-]*[\w$]/g) ?? []) {
    if (/[./\\]/.test(w)) { for (const f of v.files(w).slice(0, 3)) files.add(f); for (const p of w.split('.')) if (p !== w && v.byName.has(p) && p.length > 3) names.add(p); }
    // An everyday word is a name only when it is written like one, or in quotes.
    if (v.byName.has(w) && (/[a-z][A-Z]|_|\d/.test(w) || new RegExp(`[\`'"]${w.replace(/\$/g, '\\$')}(?:\\(\\))?[\`'"]|\\b${w.replace(/\$/g, '\\$')}\\(`).test(request))) names.add(w);
  }
  return { files, names };
}

export function score(m: CodeMap, root: string, request: string, open = ''): Scored[] {
  const v = viewOf(m), q = wordsOf(request), files = Object.keys(m.files), named = namedIn(request, m); if (!files.length || (q.size < 2 && !named.files.size && !named.names.size)) return [];
  let bytes = 0; const rows: { f: string; name: Map<string, number>; body: Map<string, number>; size: number; text: string }[] = [];
  for (const f of files.length > MOST_FILES ? files.filter(f => named.files.has(f) || [...wordsOf(f)].some(w => q.has(w)) || m.files[f].defs.some(d => [...wordsOf(d.n)].some(w => q.has(w)))).slice(0, MOST_FILES) : files) {
    const rec = m.files[f]; let text = '';
    if ((bytes += rec.size) <= MOST_BYTES) { try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { /* names alone */ } }
    const count = (l: Iterable<string>) => { const c = new Map<string, number>(); for (const t of l) for (const w of wordsOf(t)) if (q.has(w)) c.set(w, (c.get(w) ?? 0) + 1); return c; };
    rows.push({ f, name: count([f, ...rec.defs.map(d => d.n)]), body: count(text.split('\n')), size: rec.size, text });
  }
  // A word that is in every file says nothing.
  const idf = new Map([...q].map(w => [w, Math.log(1 + (rows.length + 1) / (1 + rows.filter(r => r.name.has(w) || r.body.has(w)).length))])), mean = rows.reduce((n, r) => n + r.size, 0) / rows.length || 1;
  const own = new Map(rows.map(r => {
    let n = 0; for (const [w, v] of idf) { const b = r.body.get(w) ?? 0; n += v * ((r.name.has(w) ? 1.6 : 0) + (b ? (b * 2.2) / (b + 1.2 * (0.25 + 0.75 * r.size / mean)) : 0)); }
    if (named.files.has(r.f) || r.f === open) n += 8; n += 6 * new Set(m.files[r.f].defs.filter(d => named.names.has(d.n)).map(d => d.n)).size;
    return [r.f, n * (isTest(r.f) && !named.files.has(r.f) ? 0.6 : 1)] as const;
  }));
  return rows.map(r => {
    const near = new Set([...m.files[r.f].imps.flatMap(i => (i.to && !i.to.endsWith('/') ? [i.to] : [])), ...v.importersOf(r.f).map(x => x.f)]), lent = Math.max(0, ...[...near].map(f => own.get(f) ?? 0));
    return { f: r.f, own: own.get(r.f)!, score: own.get(r.f)! + 0.25 * lent, words: new Set([...r.name.keys(), ...r.body.keys()]), text: r.text, named: m.files[r.f].defs.filter(d => named.names.has(d.n)) };
  }).filter(x => x.own > 0).sort((a, b) => b.score - a.score);
}

const flat = (s: string, n: number) => { const t = s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim(); return t.length > n ? `${t.slice(0, n)}...` : t; };
/** What the model is told: the README that belongs to the files that fit, and those files. '' : there is no README, and nothing stands out. room: letters, for each of the two. */
export function relevant(m: CodeMap, root: string, request: string, o: { open?: string; room: number }): string {
  const all = score(m, root, request, o.open), fits = all.length > 0 && all[0].own >= 2 && (all[0].words.size >= 2 || all[0].named.length > 0 || all[0].own >= 8);
  return [readmeFor(root, { near: fits ? (all.find(x => !isTest(x.f)) ?? all[0]).f : undefined, open: o.open, request, most: o.room }), fits ? codeFor(m, all, request, o.room) : ''].filter(Boolean).join('\n\n');
}
/** '' : the project is so small that there is nothing to pick. */
export function codeFor(m: CodeMap, all: Scored[], request: string, most: number): string {
  const files = Object.keys(m.files); if (files.length < 4 || most < 700) return '';
  const best = all.filter(x => x.score >= all[0].score * 0.3).slice(0, SHOWN), v = viewOf(m), q = wordsOf(request), out: string[] = []; let room = Math.min(7000, most) - 420;
  /** The places in a file that say most of the request's words, the smallest that do. */
  const places = (x: Scored) => {
    const lines = x.text.split('\n');
    return m.files[x.f].defs.filter(d => d.e - d.l < 90 || x.named.includes(d)).map(d => {
      const w = new Set([...wordsOf(d.n)].filter(w => q.has(w)).flatMap(w => [w, `${w}!`])); for (const l of lines.slice(d.l - 1, Math.min(d.e, d.l + 120))) for (const t of wordsOf(l)) if (q.has(t)) w.add(t);
      return { d, n: w.size * (d.e > d.l ? 1 : 0.4) + (x.named.includes(d) ? 10 : 0) - (d.e - d.l) / 60 };
    }).filter(p => p.n > 0.5).sort((a, b) => b.n - a.n);
  };
  const picked = best.map(x => ({ x, p: places(x) }));
  for (const { x, p } of picked) {
    const by = v.importersOf(x.f).map(i => i.f), code = by.filter(f => !isTest(f)), tests = [...new Set([...by, ...files.filter(f => isTest(f) && p.slice(0, 3).some(({ d }) => Object.hasOwn(m.files[f].ids, d.n)))])].filter(isTest);
    const row = `- ${x.f}${isTest(x.f) ? ' (a test)' : ''}${code.length ? `, used by ${code.slice(0, 4).join(', ')}${code.length > 4 ? ` and ${code.length - 4} more` : ''}` : ''}${tests.length ? `, tested by ${tests.slice(0, 2).join(', ')}` : ''}${p.length ? `: ${p.filter(({ d }, i) => p.findIndex(o => o.d.n === d.n && o.d.in === d.in) === i).slice(0, 5).map(({ d }) => `${d.in ? `${d.in}.` : ''}${d.n} (${d.e > d.l ? `lines ${d.l} to ${d.e}` : `line ${d.l}`})`).join(', ')}` : ''}`;
    if (row.length > room) break; out.push(flat(row, 600)); room -= row.length + 1;
  }
  if (!out.length) return '';
  // What the best files are tied to is named too. In half the saved runs that were told only the best files, the model came upon the one left out a round later, and that one had a fault as well.
  const tied = [...new Set(best.flatMap(x => [...m.files[x.f].imps.map(i => i.to ?? ''), ...v.importersOf(x.f).map(i => i.f)]))].filter(f => m.files[f] && !best.some(x => x.f === f)); let names = '';
  for (const f of tied) { if (names.length + f.length > Math.min(400, room / 4)) break; names += `${names ? ', ' : ''}${flat(f, 200)}`; }
  if (names) { out.push(`Not picked, but tied to these: ${names}.`); room -= out.at(-1)!.length + 1; }
  // The code itself of the best places, so that the first step need not be spent on finding it.
  const shown: string[] = [], first = picked.flatMap(({ x, p }, i) => p.slice(0, i ? 1 : 3).filter(({ d }) => d.e > d.l).map(({ d, n }) => ({ x, d, n: n * (x.score / best[0].score) }))).sort((a, b) => b.n - a.n), had: { f: string; l: number; e: number }[] = [];
  for (const { x, d } of first.slice(0, 5)) {
    if (had.some(h => h.f === x.f && d.l <= h.e && d.e >= h.l)) continue;
    const lines = x.text.split('\n').slice(d.l - 1, Math.min(d.e, d.l + 59)).map((l, i) => `${d.l + i}: ${l.replace(/\r$/, '').slice(0, 200)}`), text = `${x.f}\n${lines.join('\n')}${d.e > d.l + 59 ? `\n(it goes on to line ${d.e})` : ''}`;
    if (text.length > room) continue; shown.push(text); room -= text.length; had.push({ f: x.f, l: d.l, e: d.e });
  }
  return `The code that fits this request best, picked by Atlas from the names and words in ${files.length} files. It can be wrong or not all: check with code_find and code_impact before you change something that other files use.\n${out.join('\n')}${shown.length ? `\nAs it is now, with line numbers:\n<code>\n${shown.join('\n\n')}\n</code>` : ''}`;
}

/** How it is called: its name and what it takes, without its body. */
const says = (d: Def): string => {
  const from = d.s.indexOf('('), start = (from < 0 ? d.s : d.s.slice(0, from)).replace(/^export\s+(?:default\s+)?/, ''); if (from < 0) return start;
  let deep = 0; for (let i = from; i < d.s.length; i++) { if ('([{'.includes(d.s[i])) deep++; else if (')]}'.includes(d.s[i]) && --deep === 0) return start + d.s.slice(from, i + 1).replace(/\s+/g, ''); }
  return start + d.s.slice(from);
};
/** After an edit: what other files use and is gone now, or is declared differently. '' : nothing. */
export function changedFor(m: CodeMap, f: string, before: string, after: string): string {
  const lang = langOf(f); if (!lang || !m.files[f] || isTest(f)) return '';
  const v = viewOf(m), a = extract(before, lang).defs, b = extract(after, lang).defs, id = (d: Def) => `${d.in ?? ''}.${d.n}`, out: string[] = [];
  for (const d of a) {
    if (!['function', 'method', 'class', 'type', 'constant', 'macro'].includes(d.k) || a.filter(x => id(x) === id(d)).length > 1) continue;
    const now = b.find(x => id(x) === id(d)); if (now && (says(now) === says(d) || !['function', 'method', 'macro'].includes(d.k))) continue;
    const old = m.files[f].defs.find(x => id(x) === id(d)); if (!old) continue;
    const uses = v.usesOf({ f, d: old }).filter(u => u.f !== f && !u.maybe); if (!uses.length) continue;
    const by = [...new Map(uses.map(u => [u.f, uses.filter(x => x.f === u.f).map(x => x.l)]))].slice(0, 6).map(([p, l]) => `${p} (${l.length > 1 ? 'lines' : 'line'} ${l.slice(0, 5).join(', ')})`).join(', ');
    out.push(now ? `${d.n} is declared differently now (before: ${flat(d.s, 120)}), and these use it: ${by}.` : `${d.n} is not in this file any more, and these use it: ${by}.`);
    if (out.length === 4) break;
  }
  return out.length ? `\n\n[Atlas] ${out.join('\n')}\nLook at each of these places, and change those that do not fit any more.` : '';
}
