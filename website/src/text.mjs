// Turns the finished HTML of a page into plain text or Markdown. Parts that are hidden or only for the eye are left out,
// and labels such as "Tested with stand-ins" stay in as words.
const VOID = new Set(['img', 'br', 'hr', 'source', 'input', 'meta', 'link']);
const SKIP = new Set(['svg', 'script', 'style', 'button', 'form', 'noscript', 'nav']);
export const decode = s => s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

function tree(html) {
  const top = { tag: '', attrs: '', kids: [] }, open = [top];
  for (const m of html.matchAll(/<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|[^>"])*)>|[^<]+/gi)) {
    if (m[0].startsWith('<!--')) continue;
    if (!m[2]) { open.at(-1).kids.push(decode(m[0])); continue; }
    const tag = m[2].toLowerCase();
    if (m[1]) { const i = open.findLastIndex(x => x.tag === tag); if (i > 0) open.length = i; continue; }
    const node = { tag, attrs: m[3], kids: [] }; open.at(-1).kids.push(node);
    if (!VOID.has(tag) && !m[3].endsWith('/')) open.push(node);
  }
  return top;
}
const attr = (n, k) => new RegExp(`\\s${k}="([^"]*)"`).exec(n.attrs)?.[1];
const gone = n => SKIP.has(n.tag) || /\shidden(\s|=|$)/.test(n.attrs) || /\saria-hidden="true"/.test(n.attrs) || /\sclass="(?:keys|status|page-end|side|jump)"/.test(n.attrs);

export function markdown(html, link = u => u) {
  const line = s => s.replace(/\s+/g, ' ').replace(/ ([.,;:])(?=\s|$)/g, '$1').replace(/\)\[/g, ') [').trim();
  const flat = n => typeof n === 'string' ? n.replace(/\s+/g, ' ') : gone(n) ? '' : n.tag === 'br' ? ' ' : n.tag === 'img' ? '' : wrap(n, n.kids.map(flat).join(''));
  const wrap = (n, s) => {
    if (!s.trim()) return s;
    if (n.tag === 'a') { const h = attr(n, 'href'); return h && !h.startsWith('#') ? `[${s.trim()}](${link(decode(h))})` : s; }
    if (/^(strong|b)$/.test(n.tag)) return `**${s.trim()}**`;
    if (n.tag === 'code') return '`' + s.trim() + '`';
    if (n.tag === 'span' && /class="(state|since)/.test(n.attrs)) return ` (${s.trim()}) `;
    return s;
  };
  const isBlock = n => typeof n !== 'string' && /^(p|h[1-6]|ul|ol|li|dl|dt|dd|div|section|article|figure|figcaption|pre|table|details|summary|main|header)$/.test(n.tag);
  const block = n => {
    if (gone(n)) return [];
    const text = () => line(n.kids.map(flat).join(''));
    switch (n.tag) {
      case 'h1': case 'h2': case 'h3': return ['#'.repeat(+n.tag[1]) + ' ' + text()];
      case 'summary': return ['### ' + text()];
      case 'dt': return [`**${text()}**`];
      case 'pre': { const raw = x => typeof x === 'string' ? x : x.kids.map(raw).join(''); return ['```\n' + raw(n).trim() + '\n```']; }
      case 'ul': case 'ol': { let i = 0; const l = n.kids.filter(k => k.tag === 'li' && !gone(k)).map(k => (n.tag === 'ol' ? `${++i}. ` : '- ') + kids(k).join('\n\n').replace(/\n/g, '\n   ')); return l.length ? [l.join('\n')] : []; }
      case 'table': {
        const rows = []; (function walk(x) { for (const k of x.kids) if (k.tag === 'tr') rows.push(k.kids.filter(c => c.tag === 'th' || c.tag === 'td').map(c => line(c.kids.map(flat).join('')).replace(/\|/g, '\\|'))); else if (k.kids) walk(k); })(n);
        const w = Math.max(...rows.map(r => r.length)), head = /<|thead/.test(n.kids.map(k => k.tag).join()) ? rows.shift() : Array(w).fill('');
        const row = r => `| ${Array.from({ length: w }, (_, i) => r[i] ?? '').join(' | ')} |`; return [[row(head), row(Array(w).fill('---')), ...rows.map(row)].join('\n')];
      }
      case 'img': { const alt = attr(n, 'alt'); return alt ? [`(Picture: ${decode(alt)})`] : []; }
      default: return kids(n);
    }
  };
  const kids = n => { const out = []; let run = ''; const flush = () => { const t = line(run); if (t) out.push(t); run = ''; };
    for (const k of n.kids) { const deep = k.kids && !gone(k) && k.kids.some(function has(x) { return isBlock(x) || (x.kids ?? []).some(has) || x.tag === 'img'; }); if (isBlock(k) || k.tag === 'img' || deep) { flush(); out.push(...block(k)); } else run += flat(k); } flush(); return out; };
  return kids(tree(html)).join('\n\n');
}
export const plain = html => markdown(html, () => '').replace(/\[([^\]]*)\]\(\)/g, '$1').replace(/\*\*|`|^#+ /gm, '').replace(/\s+/g, ' ').trim();
