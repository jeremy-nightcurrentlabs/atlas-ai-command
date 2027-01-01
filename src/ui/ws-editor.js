// The Workspace text editor: a plain box to type in, laid over a coloured copy of the same text.
// Written for Atlas: no library. File text is only ever inserted as text.
import { h } from './util.js';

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
const MAX_COLOURED = 300_000;   // larger files are shown plain, so typing stays quick

/** The text as a fragment of plain text and coloured spans. */
export function colourise(text, language) {
  const frag = document.createDocumentFragment();
  const re = P[FAMILY[language]];
  if (!re || text.length > MAX_COLOURED) { frag.append(text); return frag; }
  re.lastIndex = 0;
  let at = 0, m;
  while ((m = re.exec(text))) {
    if (!m[0]) { re.lastIndex++; continue; }
    if (m.index > at) frag.append(text.slice(at, m.index));
    const kind = Object.keys(m.groups).find(k => m.groups[k] !== undefined) || 'p';
    frag.append(h('span', { class: 'tk-' + kind, text: m[0] }));
    at = m.index + m[0].length;
  }
  if (at < text.length) frag.append(text.slice(at));
  return frag;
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
 * Make an editor. o: { text, language, readOnly, onChange(text), onSave(), onCursor(line, col), onName(name, line), choices(chosen) }.
 * onName: a name was pressed with Ctrl held. choices: the buttons for the small bar on chosen text, or null for none.
 * Returns { el, value(), setValue(t), renew(t), place(), focus(), goTo(line), find(query, step), setReadOnly(b), chosen() }.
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
  let lines = 0, raf = 0, leaveNext = false;

  const repaint = () => {
    raf = 0;
    const text = area.value;
    paint.replaceChildren(colourise(text, o.language), '\n');
    const n = text.split('\n').length;
    if (n !== lines) {
      lines = n;
      let s = '';
      for (let i = 1; i <= n; i++) s += i + '\n';
      gutter.textContent = s;
      area.rows = n;
    }
  };
  const later = () => { if (!raf) raf = requestAnimationFrame(repaint); };
  const cursor = () => {
    if (!o.onCursor) return;
    const before = area.value.slice(0, area.selectionStart).split('\n');
    o.onCursor(before.length, before[before.length - 1].length + 1);
  };
  /** What is chosen: { text, from, to, name, line }. name: the one name that is chosen, or where the cursor stands. */
  const chosen = () => {
    const v = area.value, a = area.selectionStart, b = area.selectionEnd, text = v.slice(a, b);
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
    const lh = lineHeight(), pad = 12, tall = bar.offsetHeight + 6, top = pad + (c.from - 1) * lh - tall, under = pad + c.to * lh + 6;
    const low = scroll.scrollTop + scroll.clientHeight - tall;
    bar.style.top = `${top >= scroll.scrollTop ? top : under <= low ? under : scroll.scrollTop + 6}px`;
    const first = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1, probe = h('span', { text: area.value.slice(first, area.selectionStart).replace(/\t/g, '  ') });
    paint.append(probe); const x = probe.offsetWidth; probe.remove();
    const left = scroll.scrollLeft, room = scroll.clientWidth - gutter.offsetWidth - bar.offsetWidth - 10;
    bar.style.insetInlineStart = `${Math.max(left + 8, Math.min(14 + x, left + room))}px`;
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
    // Typing through the browser keeps Undo working.
    if (!document.execCommand || !document.execCommand('insertText', false, text)) area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  };

  area.value = o.text || '';
  area.readOnly = !!o.readOnly;
  area.addEventListener('input', () => { later(); o.onChange?.(area.value); cursor(); });
  for (const ev of ['keyup', 'click', 'focus']) area.addEventListener(ev, cursor);
  area.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); o.onSave?.(); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); o.onFind?.(); return; }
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
  repaint();

  const lineHeight = () => parseFloat(getComputedStyle(area).lineHeight) || 22;
  const showOffset = (start, end, take = true) => {
    if (take) area.focus({ preventScroll: true });
    area.setSelectionRange(start, end);
    const line = area.value.slice(0, start).split('\n').length;
    const top = (line - 1) * lineHeight();
    if (top < scroll.scrollTop || top > scroll.scrollTop + scroll.clientHeight - lineHeight() * 2) scroll.scrollTop = Math.max(0, top - scroll.clientHeight / 3);
    cursor();
  };

  // A choice in a box without the keyboard is not drawn by the browser. While the keyboard is in the line to find with, what was found is marked in the coloured copy.
  const mark = (start, end) => {
    if (!window.Highlight || !CSS.highlights) return;
    CSS.highlights.delete('ws-found');
    if (start === undefined) return;
    if (raf) { cancelAnimationFrame(raf); repaint(); }
    const range = new Range(), walk = document.createTreeWalker(paint, NodeFilter.SHOW_TEXT);
    for (let at = 0, n = walk.nextNode(); n; at += n.length, n = walk.nextNode()) {
      if (start >= at && start < at + n.length) range.setStart(n, start - at);
      if (end <= at + n.length) { range.setEnd(n, end - at); break; }
    }
    CSS.highlights.set('ws-found', new Highlight(range));
    // On a long line it may stand beside what can be seen.
    const there = range.getBoundingClientRect(), view = scroll.getBoundingClientRect(), from = view.left + gutter.offsetWidth;
    if (there.left < from || there.right > view.right) scroll.scrollLeft += there.left - from - scroll.clientWidth / 3;
  };
  area.addEventListener('focus', () => mark());

  return {
    el,
    value: () => area.value,
    setValue(t) { area.value = t; lines = 0; repaint(); },
    /** The text as it is on disk now: the place in it stays. */
    renew(t) { const a = area.selectionStart, b = area.selectionEnd, y = scroll.scrollTop, x = scroll.scrollLeft; this.setValue(t); area.setSelectionRange(Math.min(a, t.length), Math.min(b, t.length)); scroll.scrollTo(x, y); },
    chosen,
    /** Where the person was in the text. An element that is taken off the page and put back forgets it. */
    place() { scroll.scrollTo(place[0], place[1]); },
    focus: () => area.focus({ preventScroll: true }),
    setReadOnly(b) { area.readOnly = !!b; },
    goTo(line) {
      const parts = area.value.split('\n');
      const n = Math.max(1, Math.min(parts.length, line));
      let start = 0;
      for (let i = 0; i < n - 1; i++) start += parts[i].length + 1;
      showOffset(start, start + parts[n - 1].length);
    },
    /** Finds the next (step 1), the one before (step -1), or the one where the cursor stands or after it (step 0). The keyboard stays where it is, or the next Enter would write over what was found.
     * Returns { at, total } or null. */
    find(query, step = 1) {
      if (!query) { mark(); return null; }
      const hay = area.value.toLowerCase(), needle = query.toLowerCase();
      const all = [];
      for (let i = hay.indexOf(needle); i !== -1 && all.length < 5000; i = hay.indexOf(needle, i + needle.length)) all.push(i);
      if (!all.length) { mark(); return { at: 0, total: 0 }; }
      const here = step > 0 ? area.selectionEnd : area.selectionStart;
      let k = step >= 0 ? all.findIndex(i => i >= here) : all.length - 1 - [...all].reverse().findIndex(i => i < here);
      if (k < 0 || k >= all.length) k = step >= 0 ? 0 : all.length - 1;
      showOffset(all[k], all[k] + needle.length, false);
      if (document.activeElement !== area) mark(all[k], all[k] + needle.length);
      return { at: k + 1, total: all.length };
    },
  };
}
