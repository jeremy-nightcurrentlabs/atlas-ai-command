// Find on a screen: the small bar that Ctrl+F opens in the desktop app on a screen without a search of its own. A browser has its own.
// In a previewed page, which the screen cannot read, the page's own helper looks (ws-point.js).
// It looks through the words that can be seen, and marks them without touching the page, so a button is never drawn anew by it.
import { h } from './util.js';
import { icon } from './icons.js';

const MOST = 1000;
/**
 * Where the words stand. parts: [{ text, block }]: the pieces of text in their order, and which paragraph each belongs to. Words may go
 * on from one piece to the next, such as into bold letters, but never into another paragraph. Gives [[piece, place], [piece, place]].
 */
export function places(parts, words) {
  const low = s => { const l = s.toLowerCase(); return l.length === s.length ? l : s; }, want = low(words.trim().replace(/\s+/g, ' ')), out = []; if (!want) return out;
  for (let i = 0; i < parts.length && out.length < MOST;) {
    let end = i, all = ''; const starts = [];
    while (end < parts.length && parts[end].block === parts[i].block) { starts.push(all.length); all += low(parts[end].text).replace(/\s/g, ' '); end++; }
    const at = n => { let k = starts.length - 1; while (starts[k] > n) k--; return [i + k, n - starts[k]]; };
    for (let f = all.indexOf(want); f >= 0 && out.length < MOST; f = all.indexOf(want, f + want.length)) { const last = at(f + want.length - 1); out.push([at(f), [last[0], last[1] + 1]]); }
    i = end;
  }
  return out;
}

let bar = null, field, count, found = [], now = 0, timer = 0, back = null, changes = null, inside = null;      // inside: a previewed page, { look(words, told), step(by), end() }
const marks = (name, list) => { if (list.length) CSS.highlights.set(name, new Highlight(...list)); else CSS.highlights.delete(name); };
export const canFind = () => !!globalThis.CSS?.highlights && typeof globalThis.Highlight === 'function';

const say = (n, of) => { const words = field.value.trim() ? (of ? `${n} of ${of}` : 'Nothing found') : ''; if (count.textContent !== words) count.textContent = words; };
function look(stay) {
  if (inside) { if (!stay) inside.look(field.value, say); return; }
  const root = document.getElementById('main'), nodes = [], parts = [], inline = new Map(), seen = new Map(), was = stay ? found[now]?.startContainer : null, wasAt = now;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const p = n.parentElement; if (!n.data.trim() && !/ /.test(n.data)) continue;
    if (!seen.has(p)) seen.set(p, !p.closest('script, style, textarea, select') && p.checkVisibility({ visibilityProperty: true }) && p.getClientRects().length > 0);
    if (!seen.get(p)) continue;
    let block = p;
    for (;; block = block.parentElement) { if (!inline.has(block)) inline.set(block, getComputedStyle(block).display === 'inline'); if (!inline.get(block) || block === root) break; }
    nodes.push(n); parts.push({ text: n.data, block });
  }
  found = places(parts, field.value).map(([a, b]) => { const r = new Range(); r.setStart(nodes[a[0]], a[1]); r.setEnd(nodes[b[0]], b[1]); return r; });
  const same = found.findIndex(r => r.startContainer === was);
  now = Math.max(0, !stay ? found.findIndex(r => r.getBoundingClientRect().bottom > 0) : same < 0 || found[wasAt]?.startContainer === was ? Math.min(wasAt, found.length - 1) : same);
  show(!stay);
}
function show(move = true) {
  const r = found[now];
  marks('atlas-find', found); marks('atlas-find-now', r ? [r] : []);
  if (r) CSS.highlights.get('atlas-find-now').priority = 1;
  say(now + 1, found.length);
  if (!r || !move) return;
  const inSight = () => { const b = r.getBoundingClientRect(); return b.top > 70 && b.bottom < window.innerHeight - 30; };
  if (!inSight()) r.startContainer.parentElement.scrollIntoView({ block: 'center' });
  if (!inSight()) window.scrollBy(0, r.getBoundingClientRect().top - window.innerHeight / 2);
}
const step = by => { if (inside) { inside.step(by); return; } if (!found.length) return; now = (now + by + found.length) % found.length; show(); };

/** only: close it when it looks in this page. */
export function closeFind(only) {
  if (!bar?.isConnected || (only?.look && only !== inside)) return;
  inside?.end(); inside = null;
  clearTimeout(timer); changes.disconnect(); bar.remove(); found = []; marks('atlas-find', []); marks('atlas-find-now', []);
  if (back?.isConnected) back.focus({ preventScroll: true });
}
/** page: the previewed page to look in. Without it, the screen. */
export function openFind(page = null) {
  if (bar?.isConnected && page !== inside) closeFind();
  if (!bar) {
    const b = (key, ico, words, fn) => h('button', { type: 'button', class: 'btn small ghost', 'data-key': key, 'aria-label': words, title: words, onclick: fn }, icon(ico, 16));
    field = h('input', { type: 'text', id: 'find-words', 'aria-label': 'Find on this screen', placeholder: 'Find on this screen', autocomplete: 'off', spellcheck: 'false' });
    count = h('span', { class: 'find-count', role: 'status' });
    bar = h('div', { class: 'find-bar', role: 'search' }, field, count, b('find-back', 'up', 'The one before', () => step(-1)), b('find-on', 'down', 'The next one', () => step(1)), b('find-close', 'cross', 'Close', () => closeFind()));
    field.addEventListener('input', () => look(false));
    bar.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); } else if (e.key === 'Enter' && e.target === field && !e.isComposing) { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
    });
    window.addEventListener('hashchange', () => closeFind());
    // The screens are drawn again while one looks: what is marked is looked up again, without moving the page.
    changes = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(() => { if (bar.isConnected && field.value.trim()) look(true); }, 250); });
  }
  if (!bar.isConnected) {
    back = document.activeElement === document.body ? null : document.activeElement;
    inside = page; field.placeholder = page ? 'Find on this page' : 'Find on this screen'; field.setAttribute('aria-label', field.placeholder);
    document.body.append(bar); changes.observe(document.getElementById('main'), { childList: true, subtree: true, characterData: true });
    if (field.value) look(false);
  }
  field.focus(); field.select();
}
