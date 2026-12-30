// What is different between two versions of a text, line by line, in the form git shows it: "@@" before each piece, then
// lines beginning with a space (the same), "-" (was there) or "+" (new). For the owner's phone, which has no git.

const AROUND = 3;                       // lines shown before and after a change
const MOST_WORK = 1_000_000;            // pairs of lines compared at most: beyond that the middle is shown as wholly new
const cut = (s: string) => { const l = s.replace(/\r\n/g, '\n').split('\n'); if (l.at(-1) === '') l.pop(); return l; };

/** null: there is no such version. most: about how many letters, after which it says that there is more. */
export function lineDiff(before: string | null, after: string | null, most = 40_000): string {
  const a = cut(before ?? ''), b = cut(after ?? '');
  let head = 0, end = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (end < a.length - head && end < b.length - head && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const x = a.slice(head, a.length - end), y = b.slice(head, b.length - end);
  if (!x.length && !y.length) return '';
  let rows: [' ' | '-' | '+', string][] = a.slice(0, head).map(l => [' ', l]);
  if (x.length * y.length > MOST_WORK) rows = rows.concat(x.map(l => ['-', l]), y.map(l => ['+', l]));      // not push(...): a file may have a million lines
  else {
    // The longest row of lines that both have, from the back.
    const w = y.length + 1, same = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) same[i * w + j] = x[i] === y[j] ? same[(i + 1) * w + j + 1] + 1 : Math.max(same[(i + 1) * w + j], same[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { rows.push([' ', x[i]]); i++; j++; }
      else if (i < x.length && (j >= y.length || same[(i + 1) * w + j] >= same[i * w + j + 1])) rows.push(['-', x[i++]]);
      else rows.push(['+', y[j++]]);
    }
  }
  rows = rows.concat(a.slice(a.length - end).map(l => [' ', l]));
  const out: string[] = []; let size = 0, was = 1, now = 1;
  for (let at = 0; at < rows.length;) {
    let first = at; while (first < rows.length && rows[first][0] === ' ') first++;
    if (first === rows.length) break;
    // One piece: changes with no more than twice that many equal lines between them.
    let last = first; for (let k = first; k < rows.length && k - last <= AROUND * 2; k++) if (rows[k][0] !== ' ') last = k;
    const from = Math.max(at, first - AROUND), to = Math.min(rows.length, last + AROUND + 1), piece = rows.slice(from, to);
    was += from - at; now += from - at;                                // everything passed over is equal
    const olds = piece.filter(r => r[0] !== '+').length, news = piece.filter(r => r[0] !== '-').length;
    out.push(`@@ -${olds ? was : was - 1},${olds} +${news ? now : now - 1},${news} @@`);
    for (const [sign, line] of piece) {
      if ((size += line.length + 2) > most) { out.push('\\ The rest is not shown, because it is long.'); return out.join('\n'); }
      out.push(sign + line);
    }
    was += olds; now += news; at = to;
  }
  return out.join('\n');
}
