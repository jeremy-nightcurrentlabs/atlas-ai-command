// The Workspace text editor: a plain box to type in, laid over a coloured copy of the same text.
// Written for Atlas: no library. File text is only ever inserted as text.
import { h } from './util.js';
import { makeHistory, placesOf, replaceAt } from './ws-history.js';

// ---------------- syntax colouring ----------------
// Each language family is one pattern with named groups. The group's first letter is the colour:
// c comment, s string, k keyword, n number, t tag or heading, a attribute or property, p punctuation mark.

const words = list => `\\b(?:${list})\\b`;
const C_WORDS = 'abstract|as|async|await|bool|boolean|break|case|catch|char|class|const|continue|def|default|delete|do|double|else|enum|export|extends|false|final|finally|float|fn|for|from|func|function|go|if|impl|implements|import|in|instanceof|int|interface|let|long|match|mut|namespace|new|nil|null|of|package|private|protected|pub|public|return|self|static|string|struct|super|switch|this|throw|true|try|type|typeof|undefined|use|using|val|var|void|while|yield';
const HASH_WORDS = 'and|as|assert|async|await|break|case|class|continue|def|del|do|done|elif|else|end|esac|except|export|false|False|fi|finally|for|foreach|from|function|global|if|import|in|is|lambda|local|None|not|null|or|param|pass|raise|return|then|true|True|try|unless|until|while|with|yield';
const SQL_WORDS = 'add|all|alter|and|as|asc|begin|between|by|case|commit|create|delete|desc|distinct|drop|else|end|exists|from|function|group|having|if|in|index|insert|into|is|join|key|left|like|limit|local|not|null|on|or|order|primary|return|right|select|set|table|then|union|update|values|view|where';

const P = {
  clike: new RegExp(`(?<c>\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$))|(?<s>"(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?|\`(?:\\\\[\\s\\S]|[^\`\\\\])*\`?)|(?<n>\\b(?:0x[\\da-fA-F]+|\\d[\\d_]*\\.?\\d*(?:e[+-]?\\d+)?)\\b)|(?<k>${words(C_WORDS)})`, 'g'),
  hash: new RegExp(`(?<c>#[^\\n]*)|(?<s>"""[\\s\\S]*?(?:"""|$)|'''[\\s\\S]*?(?:'''|$)|"(?:\\\\.|[^"\\\\\\n])*"?|'(?:\\\\.|[^'\\\\\\n])*'?)|(?<n>\\b\\d[\\d_]*\\.?\\d*\\b)|(?<a>^[ \\t]*[\\w.-]+(?=\\s*[:=]))|(?<k>${words(HASH_WORDS)})`, 'gm'),
  dash: new RegExp(`(?<c>--[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$))|(?<s>'(?:''|[^'\\n])*'?|"(?:\\\\.|[^"\\\\\\n])*"?)|(?<n>\\b\\d+\\.?\\d*\\b)|(?<k>${words(SQL_WORDS)})`, 'gi'),
  json: /(?<a>"(?:\\.|[^"\\\n])*"(?=\s*:))|(?<s>"(?:\\.|[^"\\\n])*"?)|(?<n>-?\b\d+\.?\d*(?:[eE][+-]?\d+)?\b)|(?<k>\b(?:true|false|null)\b)/g,
  css: /(?<c>\/\*[\s\S]*?(?:\*\/|$))|(?<s>"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(?<a>(?<=[{;\s])-{0,2}[a-zA-Z][\w-]*(?=\s*:[^{}]*?[;}\n]))|(?<n>#[\da-fA-F]{3,8}\b|-?\b\d+\.?\d*(?:px|em|rem|%|vh|vw|s|ms|deg|fr|ch)?)|(?<k>@[\w-]+|!important)|(?<t>(?<=^|[}\s,])[.#]?[a-zA-Z][\w-]*(?=[^{};]*\{))/gm,
  html: /(?<c><!--[\s\S]*?(?:-->|$))|(?<t><\/?[a-zA-Z][\w:-]*|\/?>|<!doctype[^>]*>)|(?<s>"[^"]*"?|'[^']*'?)|(?<a>\b[a-zA-Z_:][\w:.-]*(?==))/gi,
  markdown: /(?<s>^(?:```|~~~)[^\n]*\n[\s\S]*?(?:^(?:```|~~~)[ \t]*$|$(?![\s\S])))|(?<t>^#{1,6} [^\n]*)|(?<c>^>[^\n]*)|(?<n>`[^`\n]+`)|(?<k>^[ \t]*(?:[-*+]|\d+\.) )|(?<a>\[[^\]\n]*\]\([^)\n]*\))|(?<p>\*\*[^*\n]+\*\*|__[^_\n]+__)/gm,
  ini: /(?<c>^[ \t]*[;#][^\n]*)|(?<t>^\[[^\]\n]*\])|(?<a>^[ \t]*[\w.-]+(?=\s*=))|(?<s>"[^"\n]*"?)/gm,
  batch: /(?<c>^[ \t]*(?:rem\b|::)[^\n]*)|(?<s>"[^"\n]*"?)|(?<a>%[\w~]+%?)|(?<k>\b(?:echo|set|if|else|for|in|do|goto|call|exit|not|exist|setlocal|endlocal)\b)/gim,
};
const FAMILY = {
  javascript: 'clike', typescript: 'clike', java: 'clike', csharp: 'clike', c: 'clike', cpp: 'clike', go: 'clike', rust: 'clike', php: 'clike', swift: 'clike', kotlin: 'clike',
  python: 'hash', ruby: 'hash', shell: 'hash', powershell: 'hash', yaml: 'hash', toml: 'hash',
  sql: 'dash', lua: 'dash', json: 'json', css: 'css', html: 'html', xml: 'html', markdown: 'markdown', ini: 'ini', batch: 'batch',
};
const MANY_LINES = 1500;
const MAX_COLOURED = 300_000;   // larger files are shown plain, so typing stays quick

/** The pieces of a text in their order, as [colour, piece]. The colour of plain text is ''. */
function pieces(text, language) {
  const re = P[FAMILY[language]];
  if (!re || text.length > MAX_COLOURED) return [['', text]];
  const out = [];
  re.lastIndex = 0;
  let at = 0, m;
  while ((m = re.exec(text))) {
    if (!m[0]) { re.lastIndex++; continue; }
    if (m.index > at) out.push(['', text.slice(at, m.index)]);
    out.push([Object.keys(m.groups).find(k => m.groups[k] !== undefined) || 'p', m[0]]);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(['', text.slice(at)]);
  return out;
}
const piece = ([kind, text]) => (kind ? h('span', { class: 'tk-' + kind, text }) : text);

/** The text as a fragment of plain text and coloured spans. */
export function colourise(text, language) {
  const frag = document.createDocumentFragment();
  for (const p of pieces(text, language)) frag.append(piece(p));
  return frag;
}

/** The lines of a text, each as its pieces, or as plain text when it has no colours. Two lines that look the same have the same key. */
export function linesOf(text, language) {
  const all = pieces(text, language);
  if (all.length === 1 && !all[0][0]) return text.split('\n').map(line => ({ key: line, line }));
  const lines = [[]];
  for (const [kind, t] of all) for (const [i, part] of t.split('\n').entries()) { if (i) lines.push([]); if (part) lines.at(-1).push([kind, part]); }
  return lines.map(l => (l.every(([kind]) => !kind) ? { key: l.map(x => x[1]).join(''), line: l.map(x => x[1]).join('') } : { key: l.map(x => x.join('\u0001')).join('\u0002'), parts: l }));
}

/** A read-only coloured block with line numbers (used for code inside answers and previews). */
export function codeBlock(text, language) {
  const pre = h('pre', { class: 'ws-code' });
  pre.append(colourise(text, language));
  return pre;
}

// ---------------- the editor ----------------

const LANG_WORD = { javascript: 'JavaScript', typescript: 'TypeScript', html: 'HTML', css: 'CSS', json: 'JSON', markdown: 'Markdown', python: 'Python', text: 'Plain text', csv: 'Table of values', yaml: 'YAML', shell: 'Shell script', powershell: 'PowerShell', sql: 'SQL', xml: 'XML', csharp: 'C#', cpp: 'C++' };
export const languageWord = l => LANG_WORD[l] || (l ? l.charAt(0).toUpperCase() + l.slice(1) : 'Plain text');

const IN_NAME = /[\p{L}\p{N}_$]/u;
/** The name in the code at a place in the text, or ''. */
export function nameAt(text, at) {
  let from = at, to = at;
  while (from > 0 && IN_NAME.test(text[from - 1])) from--;
  while (to < text.length && IN_NAME.test(text[to])) to++;
  const name = text.slice(from, to);
  return /^\p{N}/u.test(name) || name.length > 200 ? '' : name;
}

/**
 * Make an editor. o: { text, language, readOnly, onChange(text), onSave(), onCursor(line, col), onName(name, line), choices(chosen), wrap }.
 * onName: a name was pressed with Ctrl held. choices: the buttons for the small bar on chosen text, or null for none.
 * wrap: long lines go on under themselves. setValue and renew can be taken back with Ctrl+Z, like what was typed.
 * Returns { el, value(), setValue(t), renew(t), place(), focus(), goTo(line), find(query, step), replace(query, words, all), setWrap(b), setReadOnly(b), chosen() }.
 */
export function makeEditor(o) {
  const gutter = h('div', { class: 'ed-gutter', 'aria-hidden': 'true' });
  const paint = h('pre', { class: 'ed-paint', 'aria-hidden': 'true' });
  const area = h('textarea', { class: 'ed-area', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', wrap: 'off', 'aria-label': o.label || 'The text of the file' });
  const body = h('div', { class: 'ed-body' }, paint, area);
  const scroll = h('div', { class: 'ed-scroll' }, h('div', { class: 'ed-inner' }, gutter, body));
  const el = h('div', { class: 'editor' }, scroll);
  let place = [0, 0];
  scroll.addEventListener('scroll', () => { if (el.isConnected) place = [scroll.scrollLeft, scroll.scrollTop]; });
  let raf = 0, leaveNext = false, now = o.text || '', wraps = false;

  // The coloured copy has one element for each line, and only the lines that changed are made again: in a large file that is what takes long.
  let keys = [], rows = [], tall = null, numbers = '', numbered = 0;
  const repaint = () => {
    raf = 0;
    const next = linesOf(now, o.language), was = rows.length, n = next.length;
    let top = 0, end = 0;
    while (top < n && top < was && next[top].key === keys[top]) top++;
    while (end < n - top && end < was - top && next[n - 1 - end].key === keys[was - 1 - end]) end++;
    const made = next.slice(top, n - end).map(l => h('div', {}, l.key ? l.parts?.map(piece) ?? l.line : h('br')));
    const stay = rows[was - end] ?? null, frag = document.createDocumentFragment();
    for (const el of rows.slice(top, was - end)) el.remove();
    for (const el of made) frag.append(el);
    paint.insertBefore(frag, stay);
    rows = rows.slice(0, top).concat(made, rows.slice(was - end));
    if (tall) tall = tall.slice(0, top).concat(made.map(() => 0), tall.slice(was - end));
    keys = next.map(l => l.key);
    number(); fence();
  };
  /** With very many lines the copy gets a fixed size, as large as what is in it. The browser then need not lay out everything around it again for each letter. */
  const fence = () => {
    const on = rows.length > MANY_LINES;
    if (on !== paint.classList.contains('fenced')) { paint.classList.toggle('fenced', on); paint.style.height = paint.style.width = ''; }
    if (!on || !paint.offsetWidth) return;
    const last = rows.at(-1), high = `${last.offsetTop + last.offsetHeight + 12}px`;
    if (paint.style.height !== high) paint.style.height = high;
    if (wraps) paint.style.width = ''; else if (paint.scrollWidth > paint.clientWidth) paint.style.width = `${paint.scrollWidth + 24}px`;
  };
  /** The line numbers. A line that goes on under itself keeps its number at its first row. */
  const number = () => {
    if (wraps ? !paint.offsetWidth : numbered === rows.length) return;      // not on the screen now: done when it is
    numbered = wraps ? 0 : rows.length;
    let text = '';
    if (!wraps) for (let i = 1; i <= rows.length; i++) text += i + '\n';
    else {
      const lh = lineHeight();
      tall ??= rows.map(() => 0);
      for (let i = 0; i < rows.length; i++) { tall[i] ||= Math.max(1, Math.round(rows[i].offsetHeight / lh)); text += i + 1 + '\n'.repeat(tall[i]); }
    }
    if (text !== numbers) { numbers = text; gutter.textContent = text; }
  };
  let wide = 0;
  new ResizeObserver(([r]) => { const w = r.contentRect.width; if (!w || w === wide) return; wide = w; if (wraps) tall = null; number(); fence(); }).observe(paint);
  const setWrap = on => {
    wraps = !!on; tall = null; wide = paint.offsetWidth;
    el.classList.toggle('wrap', wraps); area.wrap = wraps ? 'soft' : 'off';
    number(); fence();
  };
  /** Where a place in the text stands: its row in the copy, and how far from the start of the page of the editor. */
  const spot = at => {
    const row = now.slice(0, at).split('\n').length - 1, el = rows[row], col = at - (now.lastIndexOf('\n', at - 1) + 1), box = body.getBoundingClientRect(), k = box.width / body.offsetWidth || 1;
    const range = new Range(); range.selectNodeContents(el);
    for (let left = col, w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), n = w.nextNode(); n; left -= n.length, n = w.nextNode()) if (left <= n.length) { range.setStart(n, left); break; }
    const empty = !el.textContent;
    if (!empty) range.collapse(true);
    const r = (empty ? el : range).getBoundingClientRect();
    return { row, node: range.startContainer, off: range.startOffset, x: (r.left - box.left) / k, top: (r.top - box.top) / k };
  };
  const later = () => { if (!raf) raf = requestAnimationFrame(repaint); };
  const cursor = () => {
    if (!o.onCursor) return;
    const before = now.slice(0, area.selectionStart).split('\n');
    o.onCursor(before.length, before[before.length - 1].length + 1);
  };
  /** What is chosen: { text, from, to, name, line }. name: the one name that is chosen, or where the cursor stands. */
  const chosen = () => {
    const v = now, a = area.selectionStart, b = area.selectionEnd, text = v.slice(a, b);
    const from = v.slice(0, a).split('\n').length, name = nameAt(v, a);
    // A choice that ends at the start of a line does not mean that line.
    return { text, from, to: from + text.replace(/\n$/, '').split('\n').length - 1, line: from, name: !text || text === name ? name : '' };
  };

  // The small bar on chosen text. It is inside the page of the editor, so it moves along when the text is scrolled.
  const bar = h('div', { class: 'wi-bar', role: 'toolbar', 'aria-label': 'What to do with the chosen text', hidden: true });
  const hideBar = () => { bar.hidden = true; };
  const showBar = () => {
    if (document.activeElement !== area) return;
    const c = chosen(), list = c.text.trim() ? o.choices?.(c) : null;
    if (!list?.length) { hideBar(); return; }
    bar.replaceChildren(...list);
    bar.hidden = false;
    bar.style.maxWidth = `${Math.max(200, Math.min(720, scroll.clientWidth - gutter.offsetWidth - 24))}px`;
    // Above the first chosen line, or under the last one, and always where it can be seen.
    const lh = lineHeight(), high = bar.offsetHeight + 6, at = spot(area.selectionStart), top = at.top - high, under = spot(area.selectionEnd).top + lh + 6;
    const low = scroll.scrollTop + scroll.clientHeight - high;
    bar.style.top = `${top >= scroll.scrollTop ? top : under <= low ? under : scroll.scrollTop + 6}px`;
    const left = scroll.scrollLeft, room = scroll.clientWidth - gutter.offsetWidth - bar.offsetWidth - 10;
    bar.style.insetInlineStart = `${Math.max(left + 8, Math.min(at.x, left + room))}px`;
  };
  body.append(bar);
  // Shown when the choice is made, not while it is being made.
  area.addEventListener('pointerup', () => setTimeout(showBar));
  area.addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift') showBar(); else if (area.selectionStart === area.selectionEnd) hideBar(); });
  area.addEventListener('pointerdown', hideBar);
  area.addEventListener('input', hideBar);
  el.addEventListener('focusout', e => { if (!el.contains(e.relatedTarget)) hideBar(); });
  bar.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); hideBar(); area.focus({ preventScroll: true }); } });
  area.addEventListener('click', e => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) { const c = chosen(); if (c.name) o.onName?.(c.name, c.line); } });

  const insert = text => {
    sel = here(); whole = true;
    if (!document.execCommand || !document.execCommand('insertText', false, text)) area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
    area.dispatchEvent(new Event('input', { bubbles: true }));
    whole = false;
  };

  area.value = now;
  now = area.value;
  area.readOnly = !!o.readOnly;
  // What was typed can be taken back, a word at a time. The browser's own undo is kept out: two that do not know of each other would spoil the text.
  const history = makeHistory();
  let sel = [0, 0], whole = false;
  const here = () => [area.selectionStart, area.selectionEnd];
  const KINDS = { insertText: 'type', insertCompositionText: 'compose', deleteContentBackward: 'delete', deleteContentForward: 'delete' };
  /** Other text than the person typed: as one step. */
  const change = (text, chosenThen) => {
    if (text === now) return;
    const was = now, before = here();
    area.value = text; now = area.value;
    const [a, b] = chosenThen ?? before;
    area.setSelectionRange(Math.min(a, now.length), Math.min(b, now.length));
    history.note(was, now, before, here());
    repaint();
  };
  const travel = back => {
    if (area.readOnly) return;
    const to = back ? history.undo(now) : history.redo(now); if (!to) return;
    area.value = to.text; now = area.value;
    repaint(); hideBar();
    showOffset(...to.chosen);
    o.onChange?.(now);
  };
  area.addEventListener('beforeinput', e => {
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); travel(e.inputType === 'historyUndo'); return; }
    sel = here();
  });
  area.addEventListener('compositionend', () => history.close());
  area.addEventListener('input', e => {
    const was = now; now = area.value;
    if (was === now) return;
    history.note(was, now, sel, here(), whole ? '' : KINDS[e.inputType]);
    later(); o.onChange?.(now); cursor();
  });
  for (const ev of ['keyup', 'click', 'focus']) area.addEventListener(ev, cursor);
  area.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); o.onSave?.(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); o.onFind?.(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === 'z' || (e.key.toLowerCase() === 'y' && !e.shiftKey))) { e.preventDefault(); travel(e.key.toLowerCase() === 'z' && !e.shiftKey); return; }
    // The small bar by keyboard. It would otherwise only be reached with a mouse.
    if ((e.ctrlKey || e.metaKey) && e.key === '.') { e.preventDefault(); showBar(); bar.querySelector('button')?.focus(); return; }
    if (e.key === 'Escape') { hideBar(); leaveNext = true; return; }       // Escape, then Tab, leaves the editor by keyboard
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      if (leaveNext || area.readOnly) { leaveNext = false; return; }
      e.preventDefault();
      const start = area.selectionStart, end = area.selectionEnd, v = area.value;
      if (start === end && !e.shiftKey) { insert('  '); return; }
      // Several lines chosen: move them all in or out by two spaces.
      const from = v.lastIndexOf('\n', start - 1) + 1;
      const block = v.slice(from, end);
      const moved = e.shiftKey ? block.replace(/^( {1,2}|\t)/gm, '') : block.replace(/^/gm, '  ');
      area.setSelectionRange(from, end);
      insert(moved);
      area.setSelectionRange(from, from + moved.length);
      return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.altKey && !e.metaKey && !area.readOnly) {
      // The new line starts as far in as the line above.
      const v = area.value, from = v.lastIndexOf('\n', area.selectionStart - 1) + 1;
      const indent = /^[ \t]*/.exec(v.slice(from, area.selectionStart))[0];
      if (indent) { e.preventDefault(); insert('\n' + indent); }
    }
    leaveNext = false;
  });

  const lineHeight = () => parseFloat(getComputedStyle(area).lineHeight) || 22;
  const showOffset = (start, end, take = true) => {
    if (take) area.focus({ preventScroll: true });
    area.setSelectionRange(start, end);
    if (raf) { cancelAnimationFrame(raf); repaint(); }
    const { top } = spot(start);
    if (top < scroll.scrollTop || top > scroll.scrollTop + scroll.clientHeight - lineHeight() * 2) scroll.scrollTop = Math.max(0, top - scroll.clientHeight / 3);
    cursor();
  };

  // A choice in a box without the keyboard is not drawn by the browser. While the keyboard is in the line to find with, what was found is marked in the coloured copy.
  const mark = (start, end) => {
    if (!window.Highlight || !CSS.highlights) return;
    CSS.highlights.delete('ws-found');
    if (start === undefined) return;
    if (raf) { cancelAnimationFrame(raf); repaint(); }
    const first = spot(start), last = spot(end), range = new Range();
    range.setStart(first.node, first.off); range.setEnd(last.node, last.off);
    CSS.highlights.set('ws-found', new Highlight(range));
    // On a long line it may stand beside what can be seen.
    const there = range.getBoundingClientRect(), view = scroll.getBoundingClientRect(), from = view.left + gutter.offsetWidth;
    if (there.left < from || there.right > view.right) scroll.scrollLeft += there.left - from - scroll.clientWidth / 3;
  };
  area.addEventListener('focus', () => mark());

  repaint();
  if (o.wrap) setWrap(true);

  return {
    el,
    value: () => now,
    setValue(t) { change(t); },
    setWrap,
    /** The text as it is on disk now: the place in it stays. */
    renew(t) { const a = area.selectionStart, b = area.selectionEnd, y = scroll.scrollTop, x = scroll.scrollLeft; change(t, [a, b]); scroll.scrollTo(x, y); },
    chosen,
    /** Where the person was in the text. An element that is taken off the page and put back forgets it. */
    place() { scroll.scrollTo(place[0], place[1]); },
    focus: () => area.focus({ preventScroll: true }),
    setReadOnly(b) { area.readOnly = !!b; },
    goTo(line) {
      const parts = now.split('\n');
      const n = Math.max(1, Math.min(parts.length, line));
      let start = 0;
      for (let i = 0; i < n - 1; i++) start += parts[i].length + 1;
      showOffset(start, start + parts[n - 1].length);
    },
    /** Finds the next (step 1), the one before (step -1), or the one where the cursor stands or after it (step 0). The keyboard stays where it is, or the next Enter would write over what was found.
     * Returns { at, total } or null. */
    find(query, step = 1) {
      if (!query) { mark(); return null; }
      const all = placesOf(now, query, 5000);
      if (!all.length) { mark(); return { at: 0, total: 0 }; }
      const from = step > 0 ? area.selectionEnd : area.selectionStart;
      let k = step >= 0 ? all.findIndex(i => i >= from) : all.length - 1 - [...all].reverse().findIndex(i => i < from);
      if (k < 0 || k >= all.length) k = step >= 0 ? 0 : all.length - 1;
      showOffset(all[k], all[k] + query.length, false);
      if (document.activeElement !== area) mark(all[k], all[k] + query.length);
      return { at: k + 1, total: all.length };
    },
    /** Puts other words where the ones that were looked for stand: in the place that is chosen now, or everywhere. Returns how many were changed. */
    replace(query, words, all) {
      if (area.readOnly || !query) return 0;
      const [a, b] = here(), places = all ? placesOf(now, query) : placesOf(now.slice(a, b), query).length === 1 && b - a === query.length ? [a] : [];
      if (!places.length) return 0;
      change(replaceAt(now, places, query.length, words), all ? [a, a] : [a + words.length, a + words.length]);
      o.onChange?.(now); cursor();
      return places.length;
    },
  };
}
