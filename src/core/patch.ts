// Finding the place a model wants to change in a file. Smaller models copy text almost right: the line numbers of read_file
// stay in, the spaces at the start of a line differ, a space at the end is missing. When there is exactly one place that can
// be meant, that is the place. When there is none, the model is shown the lines that come closest, so its next try is right.

export type Place = { from: number; to: number; put: string; how: 'exact' | 'numbers' | 'spaces' };
export type Miss = { times: number; near?: { line: number; text: string } };

const NUMBER = /^\s*\d+: ?/;
const count = (text: string, part: string) => { let n = 0; for (let i = text.indexOf(part); i >= 0; i = text.indexOf(part, i + part.length)) n++; return n; };
const indent = (s: string) => /^[ \t]*/.exec(s)![0];

/** text and find with plain line ends. */
export function locate(text: string, find: string, put: string): Place | Miss {
  const n = count(text, find);
  if (n === 1) { const from = text.indexOf(find); return { from, to: from + find.length, put, how: 'exact' }; }
  if (n > 1) return { times: n };
  // The line numbers read_file shows were copied along.
  const rows = find.split('\n'), full = rows.filter(r => r.trim());
  if (full.length && full.every(r => NUMBER.test(r))) {
    const bare = (s: string) => s.split('\n').map(r => r.replace(NUMBER, '')).join('\n');
    const putRows = put.split('\n').filter(r => r.trim());
    const again = locate(text, bare(find), putRows.length && putRows.every(r => NUMBER.test(r)) ? bare(put) : put);
    return 'from' in again ? { ...again, how: again.how === 'exact' ? 'numbers' : again.how } : again;
  }
  return bySpaces(text, find, put);
}

/** The same lines, with other spaces at their start or end. The new text gets the spaces the file uses. */
function bySpaces(text: string, find: string, put: string): Place | Miss {
  const lines = text.split('\n'), want = find.split('\n');
  while (want.length && !want[0].trim()) want.shift();
  while (want.length && !want[want.length - 1].trim()) want.pop();
  if (!want.length) return { times: 0 };
  const trimmed = lines.map(l => l.trim()), goal = want.map(l => l.trim()), hits: number[] = [];
  for (let i = 0; i + goal.length <= lines.length; i++) if (goal.every((g, k) => g === trimmed[i + k])) hits.push(i);
  // A short scrap such as "}" could be anywhere: only text that says something is matched this loosely.
  if (hits.length === 1 && goal.join('').length >= 8) {
    const at = hits[0], first = goal.findIndex(g => g), has = indent(lines[at + first]), had = indent(want[first]);
    // The whole piece must have moved by the same amount. Otherwise the spaces mean something, as they do in Python.
    const moved = goal.every((g, k) => !g || (lines[at + k].startsWith(has) && want[k].startsWith(had) && indent(lines[at + k]).slice(has.length) === indent(want[k]).slice(had.length)));
    if (moved) {
      const from = lines.slice(0, at).reduce((n, l) => n + l.length + 1, 0), old = lines.slice(at, at + goal.length).join('\n');
      const rows = put.replace(/^(?:[ \t]*\n)+/, '').replace(/(?:\n[ \t]*)+$/, '').split('\n');
      const shift = rows.every(r => !r.trim() || r.startsWith(had));
      return { from, to: from + old.length, put: rows.map(r => (r.trim() && shift ? has + r.slice(had.length) : r)).join('\n'), how: 'spaces' };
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
  const SAYS = /^\s*(?:\/\/|\/\*+|#|<!--|--|;)?\s*(?:\.{3}|…)?\s*\(?(?:the )?(?:rest of (?:the |your |my )?(?:\w+ )?(?:code|file|functions?|script|styles?|page|html|css|content|methods?|class)|(?:existing|previous|remaining|other|original) (?:\w+ )?(?:code|functions?|styles?|content|methods?|script)|(?:code|everything else|all (?:other|the rest)[\w ]*))\b[^;{}=]{0,60}?(?:(?:remains?|stays?|is|are|goes|continues?|as)\b[^;{}=]{0,20}(?:same|unchanged|before|here|above|is)\b|unchanged|\.{3}|…)[^;{}=]{0,20}$/i;
  for (const row of text.split('\n')) if (/^\s*(?:\/\/|\/\*|#|<!--|\.{3}|…)/.test(row) && SAYS.test(row) && !before.includes(row.trim())) return row.trim().slice(0, 120);
  return null;
}
