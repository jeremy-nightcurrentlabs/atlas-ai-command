// Before and after, side by side. Used for the Changes tab (from git's own diff) and for a
// change a brain suggests (worked out here, line by line). Written for Atlas: no library.
import { h, plural } from './util.js';

/** Rows from git's unified diff text: { kind: 'same'|'gone'|'new'|'both'|'skip', a, b, an, bn }. */
export function rowsFromUnified(diff) {
  const rows = [];
  let an = 0, bn = 0, gone = [], added = [], started = false;
  const flush = () => {
    const n = Math.max(gone.length, added.length);
    for (let k = 0; k < n; k++) {
      const g = gone[k], a = added[k];
      rows.push({ kind: g && a ? 'both' : g ? 'gone' : 'new', a: g?.text, an: g?.n, b: a?.text, bn: a?.n });
    }
    gone = []; added = [];
  };
  for (const line of String(diff || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (m) { flush(); if (started) rows.push({ kind: 'skip' }); started = true; an = Number(m[1]); bn = Number(m[2]); continue; }
    if (!started) continue;                       // the header lines before the first change
    if (line.startsWith('\\')) continue;          // "\ No newline at end of file"
    if (line.startsWith('-')) gone.push({ text: line.slice(1), n: an++ });
    else if (line.startsWith('+')) added.push({ text: line.slice(1), n: bn++ });
    else if (line.startsWith(' ') || line === '') { flush(); if (line === '' ) continue; rows.push({ kind: 'same', a: line.slice(1), b: line.slice(1), an: an++, bn: bn++ }); }
  }
  flush();
  return rows;
}

/** Rows for two whole texts. Unchanged stretches far from a change are folded away. */
export function rowsFromTexts(before, after) {
  const a = String(before).replace(/\r\n/g, '\n').split('\n'), b = String(after).replace(/\r\n/g, '\n').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const ma = a.slice(start, endA), mb = b.slice(start, endB);
  const ops = [];                                  // 's' same, 'g' gone, 'n' new, for the middle part
  if (ma.length * mb.length <= 4_000_000) {
    // longest common run of lines, the plain way
    const w = mb.length + 1, t = new Uint32Array((ma.length + 1) * w);
    for (let i = ma.length - 1; i >= 0; i--) for (let j = mb.length - 1; j >= 0; j--) t[i * w + j] = ma[i] === mb[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < ma.length && j < mb.length) {
      if (ma[i] === mb[j]) { ops.push('s'); i++; j++; } else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) { ops.push('g'); i++; } else { ops.push('n'); j++; }
    }
    while (i++ < ma.length) ops.push('g');
    while (j++ < mb.length) ops.push('n');
  } else { for (let i = 0; i < ma.length; i++) ops.push('g'); for (let j = 0; j < mb.length; j++) ops.push('n'); }

  const all = [];
  let an = 1, bn = 1;
  for (let k = 0; k < start; k++) all.push({ kind: 'same', a: a[k], b: b[k], an: an++, bn: bn++ });
  let gone = [], added = [];
  const flush = () => {
    const n = Math.max(gone.length, added.length);
    for (let k = 0; k < n; k++) all.push({ kind: gone[k] && added[k] ? 'both' : gone[k] ? 'gone' : 'new', a: gone[k]?.text, an: gone[k]?.n, b: added[k]?.text, bn: added[k]?.n });
    gone = []; added = [];
  };
  let i = start, j = start;
  for (const op of ops) {
    if (op === 's') { flush(); all.push({ kind: 'same', a: a[i], b: b[j], an: an++, bn: bn++ }); i++; j++; }
    else if (op === 'g') { gone.push({ text: a[i++], n: an++ }); }
    else { added.push({ text: b[j++], n: bn++ }); }
  }
  flush();
  for (let k = endA; k < a.length; k++) all.push({ kind: 'same', a: a[k], b: a[k], an: an++, bn: bn++ });
  // keep three unchanged lines round each change
  const keep = new Uint8Array(all.length);
  all.forEach((r, k) => { if (r.kind !== 'same') for (let d = -3; d <= 3; d++) if (k + d >= 0 && k + d < all.length) keep[k + d] = 1; });
  const rows = [];
  all.forEach((r, k) => { if (keep[k]) rows.push(r); else if (rows.length && rows[rows.length - 1].kind !== 'skip') rows.push({ kind: 'skip' }); });
  if (rows.length && rows[rows.length - 1].kind === 'skip') rows.pop();
  return rows;
}

export const countChanges = rows => ({ gone: rows.filter(r => r.kind === 'gone' || r.kind === 'both').length, added: rows.filter(r => r.kind === 'new' || r.kind === 'both').length });

/** "2 lines added", and nothing about what did not happen. */
export const linesWords = n => [n.gone && `${plural(n.gone, 'line')} removed`, n.added && `${plural(n.added, 'line')} added`].filter(Boolean).join(', ') || 'Nothing is different';

/**
 * The rows as a table. Wide: Before on the left, After on the right. Narrow (stacked): one column,
 * with the lines removed above the lines added. Signs and words, never colour alone.
 */
export function diffTable(rows, { before = 'Before', after = 'After', stacked = false } = {}) {
  if (!rows.length) return h('p', { class: 'empty', text: 'Nothing is different.' });
  const sign = (cls, mark, word) => h('td', { class: `df-s ${cls}` }, mark ? [h('span', { 'aria-hidden': 'true', text: mark }), h('span', { class: 'sr-only', text: word })] : null);
  const skip = span => h('tr', { class: 'df-skip' }, h('td', { colspan: span, text: 'Lines that did not change are left out here' }));
  if (stacked) {
    const body = [];
    let block = [];
    const flush = () => {
      for (const r of block) if (r.a !== undefined) body.push(h('tr', {}, h('td', { class: 'df-n', text: r.an ?? '' }), h('td', { class: 'df-n' }), sign('gone', '\u2212', 'Removed: '), h('td', { class: 'df-t gone', text: r.a })));
      for (const r of block) if (r.b !== undefined) body.push(h('tr', {}, h('td', { class: 'df-n' }), h('td', { class: 'df-n', text: r.bn ?? '' }), sign('added', '+', 'Added: '), h('td', { class: 'df-t added', text: r.b })));
      block = [];
    };
    for (const r of rows) {
      if (r.kind === 'same' || r.kind === 'skip') { flush(); body.push(r.kind === 'skip' ? skip(4) : h('tr', {}, h('td', { class: 'df-n', text: r.an }), h('td', { class: 'df-n', text: r.bn }), sign('', ''), h('td', { class: 'df-t', text: r.a }))); }
      else block.push(r);
    }
    flush();
    return h('div', { class: 'df-wrap', tabindex: 0, role: 'group', 'aria-label': 'Before and after' },
      h('p', { class: 'df-key' }, h('span', { class: 'df-key-item gone' }, h('b', { 'aria-hidden': 'true', text: '\u2212' }), ` ${before}: removed`), h('span', { class: 'df-key-item added' }, h('b', { 'aria-hidden': 'true', text: '+' }), ` ${after}: added`)),
      h('table', { class: 'df stacked' },
        h('colgroup', {}, h('col', { class: 'c-n' }), h('col', { class: 'c-n' }), h('col', { class: 'c-s' }), h('col')),
        h('tbody', {}, body)));
  }
  const side = (text, n, cls, mark, word) => [h('td', { class: 'df-n', text: n ?? '' }), sign(cls, mark, word), h('td', { class: `df-t ${cls}`, text: text ?? '' })];
  return h('div', { class: 'df-wrap', tabindex: 0, role: 'group', 'aria-label': 'Before and after' },
    h('table', { class: 'df' },
      h('colgroup', {}, h('col', { class: 'c-n' }), h('col', { class: 'c-s' }), h('col'), h('col', { class: 'c-n' }), h('col', { class: 'c-s' }), h('col')),
      h('thead', {}, h('tr', {}, h('th', { colspan: 3, text: before }), h('th', { colspan: 3, text: after }))),
      h('tbody', {}, rows.map(r => r.kind === 'skip' ? skip(6)
        : h('tr', {},
          side(r.a, r.an, r.kind === 'gone' || r.kind === 'both' ? 'gone' : r.kind === 'new' ? 'none' : '', r.kind === 'gone' || r.kind === 'both' ? '\u2212' : '', 'Removed: '),
          side(r.b, r.bn, r.kind === 'new' || r.kind === 'both' ? 'added' : r.kind === 'gone' ? 'none' : '', r.kind === 'new' || r.kind === 'both' ? '+' : '', 'Added: '))))));
}
