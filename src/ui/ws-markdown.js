// A small, safe Markdown reader for the Workspace preview and for answers from a brain.
// Written for Atlas: no library. Nothing in the file is ever treated as HTML: every piece of
// text becomes a text node, links are limited to web addresses, and raw HTML shows as plain text.
import { h } from './util.js';
import { codeBlock } from './ws-editor.js';

const FENCE_LANG = { js: 'javascript', jsx: 'javascript', ts: 'typescript', py: 'python', sh: 'shell', bash: 'shell', yml: 'yaml', htm: 'html', md: 'markdown', ps1: 'powershell', 'c#': 'csharp', cs: 'csharp' };
const langOf = word => { const w = (word || '').trim().toLowerCase().split(/\s+/)[0]; return FENCE_LANG[w] || w; };

/**
 * Inline text: `code`, **bold**, *italic*, [links](https://...), ![pictures](in-this-folder.png).
 * o.image(src) may return an address for a picture inside the workspace, or null.
 * o.link(href) may return { path, open } for a link to a file inside the workspace, or null.
 * o.code(block, pre) may wrap a piece of code, for example to put Copy above it.
 * o.said: a line of a chat. The ends of its lines and the numbers of its lists stay as written, and a bare web address is a link.
 */
function inline(text, o) {
  const out = [];
  const re = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(\*\*|__)(?=\S)([\s\S]+?\S)\7|(\*|_)(?=\S)([^*_]*?\S)\9(?![\w*])|<((?:https?:\/\/)[^\s>]+)>|(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)*_`])/g;
  let at = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > at) out.push(text.slice(at, m.index));
    if (m[1]) out.push(h('code', { text: m[2] }));
    else if (m[4] !== undefined && m[3] !== undefined) {
      const src = o.image ? o.image(m[4]) : null;
      out.push(src ? h('img', { src, alt: m[3], loading: 'lazy' }) : h('span', { class: 'md-missing', text: `[Picture: ${m[3] || m[4]}]` }));
    } else if (m[5] !== undefined) {
      const safe = /^https?:\/\//i.test(m[6]), there = safe ? null : o.link?.(m[6]);
      out.push(safe ? h('a', { href: m[6], target: '_blank', rel: 'noopener noreferrer' }, inline(m[5], { ...o, said: false })) : there ? h('a', { href: location.hash || '#', role: 'button', title: there.path, onclick: e => { e.preventDefault(); there.open(); }, onauxclick: e => e.preventDefault() }, inline(m[5], o)) : h('span', { class: 'md-link', title: m[6] }, inline(m[5], o)));
    } else if (m[7]) out.push(h('strong', {}, inline(m[8], o)));
    else if (m[9]) out.push(h('em', {}, inline(m[10], o)));
    else if (m[11]) out.push(h('a', { href: m[11], target: '_blank', rel: 'noopener noreferrer', text: m[11] }));
    else if (m[12]) out.push(o.said ? h('a', { href: m[12], target: '_blank', rel: 'noopener noreferrer', text: m[12] }) : m[12]);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

/** Markdown text as an element. Also returns the code blocks found, in order. */
export function renderMarkdown(text, o = {}) {
  const root = h('div', { class: 'md' });
  const blocks = [];
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  const isBlank = l => !l.trim(), br = o.said ? '\n' : ' ';
  const listRe = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

  const list = (indent) => {
    const first = listRe.exec(lines[i]);
    const ordered = /\d/.test(first[2]);
    const el = h(ordered ? 'ol' : 'ul'), from = parseInt(first[2], 10);
    while (i < lines.length) {
      const m = listRe.exec(lines[i]);
      if (!m || m[1].length < indent) break;
      if (m[1].length > indent + 1) { if (el.lastChild) el.lastChild.append(list(m[1].length)); else break; continue; }
      let body = m[3]; i++;
      // lines that carry on the same item
      while (i < lines.length && !isBlank(lines[i]) && !listRe.test(lines[i]) && /^\s+/.test(lines[i])) body += br + lines[i++].trim();
      const task = /^\[([ xX])\]\s+(.*)$/.exec(body);
      el.append(task ? h('li', { class: 'md-task' }, h('span', { class: 'md-box', text: task[1] === ' ' ? 'To do:' : 'Done:' }), ' ', inline(task[2], o)) : h('li', {}, inline(body, o)));
      if (o.said && ordered && /\d/.test(m[2]) && (el.children.length === 1 || parseInt(m[2], 10) !== from)) el.lastChild.value = parseInt(m[2], 10);
      while (i < lines.length && isBlank(lines[i]) && i + 1 < lines.length && listRe.test(lines[i + 1])) i++;
    }
    return el;
  };

  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    let m;
    if ((m = /^\s{0,3}(```+|~~~+)(.*)$/.exec(line))) {
      const fence = m[1], lang = langOf(m[2]); const code = []; i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) code.push(lines[i++]);
      i++;
      const textOf = code.join('\n');
      // "before" is the text just above the code, where an answer often names the file.
      const block = { language: lang, text: textOf, before: lines.slice(Math.max(0, i - code.length - 5), Math.max(0, i - code.length - 2)).join('\n') };
      blocks.push(block);
      const pre = codeBlock(textOf, lang);
      root.append(o.code ? o.code(block, pre) : pre);
    } else if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line))) {
      root.append(h('h' + Math.min(6, m[1].length + 1), { class: 'md-h' + m[1].length }, inline(m[2], o))); i++;
    } else if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line)) { root.append(h('hr')); i++; }
    else if (/^\s{0,3}>/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i])) quote.push(lines[i++].replace(/^\s{0,3}>\s?/, ''));
      root.append(h('blockquote', {}, renderMarkdown(quote.join('\n'), o).el));
    } else if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const head = cells(line); i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && !isBlank(lines[i])) rows.push(cells(lines[i++]));
      root.append(h('div', { class: 'md-table' }, h('table', {},
        h('thead', {}, h('tr', {}, head.map(c => h('th', {}, inline(c, o))))),
        h('tbody', {}, rows.map(r => h('tr', {}, head.map((_, k) => h('td', {}, inline(r[k] || '', o)))))))));
    } else if (listRe.test(line)) root.append(list(listRe.exec(line)[1].length));
    else {
      const para = [];
      while (i < lines.length && !isBlank(lines[i]) && !/^\s{0,3}(```+|~~~+|#{1,6}\s|>)/.test(lines[i]) && !listRe.test(lines[i])) para.push(lines[i++].trim());
      root.append(h('p', {}, inline(para.join(br), o)));
    }
  }
  return { el: root, blocks };
}
