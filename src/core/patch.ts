// Finding the place a model wants to change in a file. Smaller models copy text almost right: the line numbers of read_file
// stay in, the spaces at the start of a line differ, a space at the end is missing. When there is exactly one place that can
// be meant, that is the place. When there is none, the model is shown the lines that come closest, so its next try is right.

export type Place = { from: number; to: number; put: string; how: 'exact' | 'numbers' | 'spaces' };
export type Miss = { times: number; near?: { line: number; text: string } };

const NUMBER = /^\s*\d+: ?/;
const numberOf = (r: string) => { const m = NUMBER.exec(r); return m ? parseInt(m[0], 10) : undefined; };
const count = (text: string, part: string) => { let n = 0; for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + part.length)) n++; return n; };
const indent = (s: string) => /^[ \t]*/.exec(s)![0];

/** text and find with plain line ends. */
export function locate(text: string, find: string, put: string): Place | Miss {
  // The sign some Windows programs put in front of a file is no part of its first line.
  if (text.startsWith('\uFEFF') && !find.startsWith('\uFEFF')) { const p = locate(text.slice(1), find, put); return 'from' in p ? { ...p, from: p.from + 1, to: p.to + 1 } : p; }
  const n = count(text, find);
  if (n === 1) { const from = text.indexOf(find); return { from, to: from + find.length, put, how: 'exact' }; }
  if (n > 1) return { times: n };
  const as = bySpaces(text, find, put);
  if ('from' in as || as.times) return as;
  // The line numbers read_file shows were copied along.
  const full = find.split('\n').filter(r => r.trim()), said = full.map(numberOf);
  if (!full.length || said.some((n, i) => n === undefined || (i > 0 && n <= said[i - 1]!))) return as;
  // In the new text only a line number is taken off, never a number that belongs to the text, such as "8080: web".
  const rows = put.split('\n'), first = rows.map(numberOf).find(n => n !== undefined), counted = first !== undefined && said.includes(first);
  const bare = (r: string) => r.replace(NUMBER, ''), mine = (n?: number) => counted && n !== undefined && n >= said[0]! && n < said[0]! + Math.max(rows.length, said.at(-1)! - said[0]! + 1);
  // Whole lines only: "x = 1" must not be found inside "max = 10".
  const again = bySpaces(text, find.split('\n').map(bare).join('\n'), rows.map(r => (mine(numberOf(r)) ? bare(r) : r)).join('\n'), true);
  return 'from' in again ? { ...again, how: 'numbers' } : again;
}

/** The same lines, with other spaces at their start or end. The new text gets the spaces the file uses. short: also a scrap such as "}", because its line was named. */
function bySpaces(text: string, find: string, put: string, short = false): Place | Miss {
  const lines = text.split('\n'), want = find.split('\n');
  while (want.length && !want[0].trim()) want.shift();
  while (want.length && !want[want.length - 1].trim()) want.pop();
  if (!want.length) return { times: 0 };
  const trimmed = lines.map(l => l.trim()), goal = want.map(l => l.trim()), hits: number[] = [];
  for (let i = 0; i + goal.length <= lines.length; i++) if (goal.every((g, k) => g === trimmed[i + k])) hits.push(i);
  // A short scrap such as "}" could be anywhere: only text that says something is matched this loosely.
  // Between two places a line number does not decide: the file may have changed since it was read.
  const at = hits.length === 1 && (short || goal.join('').length >= 8) ? hits[0] : -1;
  if (at >= 0) {
    const first = goal.findIndex(g => g), has = indent(lines[at + first]), had = indent(want[first]);
    // The whole piece must have moved by the same amount. Otherwise the spaces mean something, as they do in Python.
    const moved = goal.every((g, k) => !g || (lines[at + k].startsWith(has) && want[k].startsWith(had) && indent(lines[at + k]).slice(has.length) === indent(want[k]).slice(had.length)));
    const rows = put.replace(/^(?:[ \t]*\n)+/, '').replace(/(?:\n[ \t]*)+$/, '').split('\n');
    // More spaces are put in front of every line. Fewer: only when every line has them to give.
    const more = has.endsWith(had) ? has.slice(0, has.length - had.length) : null, less = had.endsWith(has) ? had.slice(0, had.length - has.length) : null;
    const shift = more !== null ? (r: string) => more + r : less !== null && rows.every(r => !r.trim() || r.startsWith(less)) ? (r: string) => r.slice(less.length) : null;
    if (moved && shift) {
      const from = lines.slice(0, at).reduce((n, l) => n + l.length + 1, 0), old = lines.slice(at, at + goal.length).join('\n');
      return { from, to: from + old.length, put: rows.map(r => (r.trim() ? shift(r) : r)).join('\n'), how: 'spaces' };
    }
    // Each depth has a width of its own: 3 spaces where the file has 2, and none where it has none. Every width must stand for one of the file, deeper ones for deeper ones.
    const wide = new Map<string, string>(), fits = !moved && goal.every((g, k) => { if (!g) return true; const a = indent(want[k]), b = indent(lines[at + k]), was = wide.get(a); wide.set(a, b); return was === undefined || was === b; });
    const steps = [...wide].sort((a, b) => a[0].length - b[0].length), new_ = rows.map(r => { const a = indent(r), base = steps.findLast(([w]) => a.startsWith(w)); return !r.trim() ? r : base ? base[1] + a.slice(base[0].length) + r.slice(a.length) : null; });
    if (fits && steps.every(([, b], i) => !i || (b.length > steps[i - 1][1].length && b.startsWith(steps[i - 1][1]))) && new_.every(r => r !== null)) {
      const from = lines.slice(0, at).reduce((n, l) => n + l.length + 1, 0);
      return { from, to: from + lines.slice(at, at + goal.length).join('\n').length, put: new_.join('\n'), how: 'spaces' };
    }
  }
  if (hits.length > 1) return { times: hits.length };
  return { times: 0, near: nearest(lines, trimmed, goal) };
}

/** The lines most like the ones that were looked for, a few more on each side. */
function nearest(lines: string[], trimmed: string[], goal: string[]): Miss['near'] {
  if (lines.length > 20_000) return undefined;
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}_$]{2,}/gu) ?? []);
  const full = new Set(goal.filter(g => g.length > 3)), all = words(goal.join(' '));
  if (!all.size) return undefined;
  const marks = trimmed.map(t => { let n = 0; const w = words(t); for (const x of w) if (all.has(x)) n++; return (full.has(t) ? 3 : 0) + (w.size ? n / Math.max(w.size, 3) : 0); });
  const size = Math.min(goal.length, 30); let now = 0, best = 0, at = -1;
  for (let i = 0; i < marks.length; i++) { now += marks[i]; if (i >= size) now -= marks[i - size]; if (now > best + 1e-9) { best = now; at = Math.max(0, i - size + 1); } }
  if (at < 0 || best < 0.6) return undefined;
  const from = Math.max(0, at - 2), rows = lines.slice(from, Math.min(lines.length, at + size + 2));
  return { line: from + 1, text: rows.map((r, i) => `${from + 1 + i}: ${r.slice(0, 200)}`).join('\n').slice(0, 1800) };
}

/**
 * "// ... rest of the code stays the same": a model that was asked for a whole file and wrote only the part it changed.
 * Written as it is, everything else in the file would be gone. Gives back the line.
 */
export function placeholder(text: string, before: string): string | null {
  const WHAT = '(?:the )?(?:rest of (?:the |your |my )?(?:\\w+ )?|(?:existing|previous|remaining|other|original) (?:\\w+ )?)(?:code|file|functions?|script|styles?|page|html|css|content|methods?|class)\\b';
  // It must say that something was left out: with three dots, or "unchanged", or "the same".
  const SAYS = new RegExp(`^\\W*${WHAT}[^;{}=]{0,60}?(?:\\b(?:remains?|stays?|is|are)\\b[^;{}=]{0,12}\\bsame\\b|\\bunchanged\\b|\\.{3}|…)[^;{}=]{0,20}$`, 'i'), DOTS = new RegExp(`^\\W*?(?:\\.{3}|…)\\s*\\(?${WHAT}[^;{}=]{0,20}$`, 'i');
  for (const row of text.split('\n')) if (/^\s*(?:\/\/|\/\*|#|<!--|\.{3}|…)/.test(row) && (SAYS.test(row) || DOTS.test(row)) && !before.includes(row.trim())) return row.trim().slice(0, 120);
  return null;
}
