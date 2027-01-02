// What the files of the Workspace page share: which workspace is open, small helpers, and how code and changes are drawn.
import { make, box, button, icon, own, facts, pc, dialog, say, empty, choose } from './kit.js';

/** ws: the workspace that is open. off: the files that stay out of the next version. met: the private ones that were looked at for that. git: where its versions stand, or null while that is not known. tests, work, kept: what the rows under the files say. */
export const S = { all: null, ws: null, git: null, log: null, tests: null, work: null, jobs: [], off: new Set(), met: new Set(), note: '', failed: '' };
/** An address of the open workspace. */
export const at = end => `/workspaces/${S.ws.id}${end}`;
export const q = encodeURIComponent;
/** Everything on the page that shows files or versions, and reads them anew when something was changed. */
export const views = new Set();
export function changed() { for (const again of [...views]) again(); }

// ---------- words

const num = n => Number(n).toLocaleString();
export const plural = (n, one, many = one + 's') => `${num(n)} ${n === 1 ? one : many}`;
export const bytes = b => (b < 1024 ? plural(b, 'byte') : b < 1024 ** 2 ? `${num(Math.round(b / 1024))} KB` : `${num(Math.round(b / 1024 ** 2))} MB`);
export function when(time) {
  const d = new Date(time), now = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), ago = Math.round((day(now) - day(d)) / 86_400_000), clock = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return ago === 0 ? `Today ${clock}` : ago === 1 ? `Yesterday ${clock}` : d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
export const nameOf = p => p.replace(/\/$/, '').split('/').pop();
export const dirOf = p => p.split('/').slice(0, -1).join('/');
export const join = (dir, name) => (dir ? `${dir}/${name}` : name);
/** The name of a file, which may begin with a dot: it reads from the left in every language. */
export function named(text, cls = '') { const el = own(make('span', cls, text)); el.dir = 'ltr'; return el; }

// ---------- small things

/** What a file is, by its name. */
export function kindOf(name) {
  const end = /\.([a-z\d]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
  return /^(?:png|jpe?g|gif|webp|bmp|ico|svg|avif)$/.test(end) ? 'picture' : /^(?:md|markdown|txt|pdf|docx?|rtf|log)$/.test(end) ? 'text' : /^(?:csv|tsv|xlsx?|sqlite|db)$/.test(end) ? 'table'
    : /^(?:[cm]?[jt]sx?|json|html?|css|s[ac]ss|py|rs|go|java|cs|c|h|cpp|hpp|php|rb|sh|ps1|bat|sql|ya?ml|toml|xml|ini|swift|kt|lua|vue|svelte)$/.test(end) ? 'code' : 'file';
}
/** What else can be done with a file or folder. On these pages it takes the place of the menu of the whole app (workspace.css), so that there is one menu. */
export const moreButton = run => barButton('What you can do with it', icon('dots', 22), run);
/** A small button beside what there is to say about a file. */
export function toolButton(label, pic, run) { const b = barButton(label, icon(pic), run); b.classList.add('wk-tool'); return b; }
/** A button of the bar at the top. */
export function barButton(label, pic, run) { const b = button(undefined, 'icon-btn', run); b.setAttribute('aria-label', label); b.append(pic instanceof Node ? pic : icon(pic, 22)); return b; }
export function swap(place, ...parts) { place.textContent = ''; place.append(...parts.flat().filter(Boolean)); }
/** A row: a picture, a name, what there is to say about it, and something at its end. */
export function item(pic, title, words, run, end = null, arrow = true) {
  const b = button(undefined, 'mg-link-row wk-item', run), text = make('span', 'mg-link-text'), name = title instanceof Node ? title : make('span', '', title);
  name.classList.add('mg-link-title'); text.append(name); if (words) text.append(words instanceof Node ? words : make('span', 'small', words));
  if (pic) b.append(pic instanceof Node ? pic : icon(pic)); b.append(text);
  if (end) b.append(end instanceof Node ? end : make('span', 'mg-value', end)); if (arrow) b.append(icon('more', 18, 'mg-arrow')); return b;
}
/** One sheet with a few things to choose from. rows: [picture, name, what it means, answer, danger]. Gives the answer, or false. */
export const picks = (title, words, rows) => dialog(end => [title instanceof Node ? title : make('h2', '', title), words ? make('p', '', words) : '', ...rows.filter(Boolean).map(([pic, name, what, answer, danger]) => {
  const b = button(undefined, 'sheet-row mg-choice' + (danger ? ' danger' : ''), () => end(answer)), text = make('span', 'mg-choice-text'); text.append(make('span', 'mg-choice-title', name)); if (what) text.append(make('span', 'small', what)); b.append(icon(pic), text); return b;
}), box('mg-buttons', button('Cancel', '', () => end(false)))]);
export function heading(name) { const h = make('h2'); h.append(named(name)); return h; }
/** Asks for a name. work(name) does it; when that does not work, the reason stands in the sheet and the name stays. Gives what work gave, or false. */
export const askName = (title, words, start, yes, work) => dialog(end => {
  const f = make('form'), input = make('input'), label = make('label', '', 'Name'), problem = make('p', 'problem'), go = make('button', 'primary', yes);
  input.id = 'wk-name'; label.htmlFor = 'wk-name'; input.value = start; input.maxLength = 200; input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('autocapitalize', 'off'); input.dir = 'ltr'; problem.setAttribute('role', 'alert'); go.type = 'submit';
  f.append(title instanceof Node ? title : make('h2', '', title), words ? make('p', '', words) : '', label, input, problem, box('mg-buttons', button('Cancel', '', () => end(false)), go));
  f.addEventListener('submit', async e => {
    e.preventDefault(); const name = input.value.trim(); if (go.disabled) return;
    if (!name) { problem.textContent = 'Type a name first.'; return; }
    go.disabled = true; try { end(await work(name) ?? true); } catch (error) { problem.textContent = error.message; go.disabled = false; }
  });
  setTimeout(() => { input.focus(); const dot = start.lastIndexOf('.'); input.setSelectionRange(0, dot > 0 ? dot : start.length); });
  return [f];
});

const turns = new WeakMap(), full = new WeakSet();
/** Reads something and draws it in its place. What stands there stays until the new comes; what did not work is said, with a way to try again. */
export async function fill(place, load, draw) {
  const mine = {}; turns.set(place, mine); let out;
  const slow = setTimeout(() => { if (turns.get(place) === mine && !full.has(place)) swap(place, make('p', 'small wk-wait', 'Loading...')); }, 300);
  try { out = await load(); } catch (error) {
    clearTimeout(slow); if (turns.get(place) !== mine) return;
    if (full.has(place) && error.status !== 404) say(error.message, true);
    else { full.delete(place); swap(place, empty('refresh', 'This could not be read', error.message, button('Try again', 'mg-btn', () => fill(place, load, draw)))); }
    return;
  }
  clearTimeout(slow); if (turns.get(place) !== mine) return;
  full.add(place); draw(out);
}
/** A head that folds something open under it. fillIt(body) is called the first time. */
export function fold(head, fillIt, open = false) {
  const el = make('div', 'wk-fold'), b = button(undefined, 'mg-link-row wk-item', () => set(body.hidden)), body = make('div', 'wk-fold-body'); let made = false;
  const set = on => { body.hidden = !on; b.setAttribute('aria-expanded', String(on)); if (on && !made) { made = true; fillIt(body); } };
  b.append(...head, icon('unfold', 18, 'wk-open')); el.append(b, body); set(open); return el;
}
export async function copy(text) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch {      // the page has no https address in a private network, and then there is only the older way
    const t = make('textarea', 'sr'); t.value = text; t.readOnly = true; document.body.append(t); t.select(); try { ok = document.execCommand('copy'); } catch { /* not allowed here */ } t.remove();
  }
  say(ok ? 'Copied.' : 'Copying did not work.', !ok);
}

// ---------- to the chat

/** Goes to the chat with this workspace chosen and the words begun (member.js). */
export function toChat(text = '') { window.atlasChat?.({ workspace: { id: S.ws.id, name: S.ws.name }, text }); choose('chat'); }
export async function askAbout(path) {
  const how = await picks('Ask Atlas', '', [['text', 'Explain this file', '', 'explain'], ['search', 'Find mistakes', '', 'mistakes'], S.ws.write && ['spark', 'Change this...', '', 'change'], ['code', 'Ask something else', '', 'other']]);
  if (how) toChat({ explain: `Explain the file ${path} in plain words.`, mistakes: `Look for mistakes in the file ${path}. Say what is wrong and how to put it right.`, change: `In the file ${path}, change this: `, other: `About the file ${path}: ` }[how]);
}

// ---------- code, and what is different in it

const WRAP = 'atlas.wrap', STEP = 1000, LONG = 5000;
const wrapped = prose => { try { const v = localStorage.getItem(WRAP); return v === null ? prose : v === '1'; } catch { return prose; } };
/** The switch for long lines, for the text in box. */
export function wrapSwitch(el, prose) {
  const b = button(undefined, 'icon-btn wk-tool', () => { const on = el.classList.toggle('wrap'); b.setAttribute('aria-pressed', String(on)); try { localStorage.setItem(WRAP, on ? '1' : '0'); } catch { /* it lasts as long as the page */ } });
  b.append(icon('wrap')); b.setAttribute('aria-label', 'Wrap long lines'); b.setAttribute('aria-pressed', String(el.classList.contains('wrap'))); return b;
}
/** Where words stand in lines: [line, from, to]. Capitals make no difference. */
export function matches(lines, words) {
  const out = []; if (!words) return out; const re = new RegExp(words.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`), 'giu');
  for (const [i, l] of lines.entries()) for (const m of l.slice(0, LONG).matchAll(re)) out.push([i, m.index, m.index + m[0].length]);
  return out;
}
/**
 * A text with the numbers of its lines. line: the one to go to. A long text is drawn piece by piece as it is read.
 * find(words) marks them and gives how many there are. go(step) goes on to the next, or back, and gives which one it is.
 */
export function codeView(text, { line = 0, prose = false } = {}) {
  const lines = text.replaceAll('\r\n', '\n').split('\n'), el = make('div', 'wk-code' + (wrapped(prose) ? ' wrap' : '')), all = make('div', 'wk-lines'), end = make('div', 'wk-end');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  el.tabIndex = 0; el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'The text of this file'); el.setAttribute('translate', 'no'); el.style.setProperty('--digits', String(lines.length).length);
  let done = 0, by = new Map(), hits = [], now = -1; const shown = i => (lines[i].length > LONG ? lines[i].slice(0, LONG) + ' ...' : lines[i]) || ' ';
  const write = (d, i) => {
    const t = shown(i); let from = 0; d.textContent = '';
    for (const h of by.get(i) ?? []) { d.append(t.slice(from, h[1]), make('mark', h === hits[now] ? 'now' : '', t.slice(h[1], h[2]))); from = h[2]; }
    d.append(t.slice(from));
  }, again = some => { for (const i of some) if (i < done) write(all.children[i], i); };
  const more = to => {
    const part = document.createDocumentFragment();
    for (; done < Math.min(to, lines.length); done++) { const d = make('div', done + 1 === line ? 'wk-l here' : 'wk-l'); write(d, done); d.dataset.n = done + 1; part.append(d); }
    all.append(part); if (done >= lines.length) { watch?.disconnect(); end.remove(); }
  };
  const watch = window.IntersectionObserver ? new IntersectionObserver(seen => { if (seen.some(s => s.isIntersecting)) more(done + STEP); }, { rootMargin: '1200px' }) : null;
  el.append(all, end); more(watch ? Math.max(STEP, line + 200) : lines.length); if (done < lines.length) watch.observe(end);
  if (line) setTimeout(() => all.querySelector('.here')?.scrollIntoView({ block: 'center' }));
  el.find = words => { const was = [...by.keys()]; hits = matches(lines, words); now = -1; by = new Map(); for (const h of hits) { const l = by.get(h[0]); if (l) l.push(h); else by.set(h[0], [h]); } again(new Set([...was, ...by.keys()])); return hits.length; };
  el.go = step => {
    if (!hits.length) return 0; const was = hits[now]; now = now < 0 ? (step < 0 ? hits.length - 1 : 0) : (now + step + hits.length) % hits.length;
    const at = hits[now][0]; if (at >= done) more(at + 200); again(was ? [was[0], at] : [at]); el.scrollLeft = 0; all.querySelector('mark.now')?.scrollIntoView({ block: 'center', inline: 'nearest' }); return now + 1;
  };
  return el;
}

/** The lines of a diff as git writes it: [kind, number, text]. kind: '' the same, '-', '+', or '@' where lines were left out. */
export function diffLines(diff) {
  const out = []; let was = 0, now = 0, begun = false;
  for (const l of String(diff || '').replaceAll('\r\n', '\n').split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (m) { if (begun) out.push(['@']); begun = true; was = Number(m[1]); now = Number(m[2]); } else if (/^diff --git /.test(l)) { if (begun) out.push(['@']); begun = false; }
    else if (!begun || !l) continue;
    else if (l[0] === '-') out.push(['-', was++, l.slice(1)]);
    else if (l[0] === '+') out.push(['+', now++, l.slice(1)]);
    else if (l[0] === ' ') { out.push(['', now++, l.slice(1)]); was++; }
  }
  while (out.length && out[out.length - 1][0] === '@') out.pop();
  return out;
}
export const countOf = lines => ({ gone: lines.filter(l => l[0] === '-').length, added: lines.filter(l => l[0] === '+').length });
export const linesWords = n => [n.gone && `${plural(n.gone, 'line')} removed`, n.added && `${plural(n.added, 'line')} added`].filter(Boolean).join(', ') || 'Nothing is different';
/** Where a line and the one that took its place differ: from, and how many letters at the end are the same. null: they have little in common. */
export function differ(a, b) {
  const most = Math.min(a.length, b.length); let from = 0, end = 0;
  while (from < most && a[from] === b[from]) from++;
  while (end < most - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return a !== b && (from + end) * 3 >= Math.max(a.length, b.length) && a.trim() && b.trim() ? [from, end] : null;
}
const FIRST = 300;
/** Lines that went are red with a minus, lines that came are green with a plus. Inside a changed line the part that differs is stronger. */
export function diffView(lines) {
  const el = make('div', 'wk-diff'), marks = new Map(); el.setAttribute('translate', 'no');
  for (let i = 0; i < lines.length;) {
    if (lines[i][0] !== '-') { i++; continue; }
    let plus = i; while (lines[plus]?.[0] === '-') plus++;
    let end = plus; while (lines[end]?.[0] === '+') end++;
    if (plus - i === end - plus) for (let k = 0; k < plus - i; k++) { const d = differ(lines[i + k][2], lines[plus + k][2]); if (d) { marks.set(lines[i + k], d); marks.set(lines[plus + k], d); } }
    i = end;
  }
  const add = some => { for (const l of some) {
    if (l[0] === '@') { const s = make('div', 'wk-skip'); s.append(make('span', 'sr', 'Lines that did not change are left out here')); el.append(s); continue; }
    const d = make('div', 'wk-d' + (l[0] === '-' ? ' went' : l[0] === '+' ? ' came' : '')), t = make('span', 'wk-t'), m = marks.get(l), text = l[2].slice(0, LONG); d.dataset.n = l[1];
    if (l[0]) { const s = make('span', 'wk-s'); s.append(make('span', 'sr', l[0] === '-' ? 'Removed: ' : 'Added: ')); d.append(s); }
    if (m) t.append(text.slice(0, m[0]), make('b', '', text.slice(m[0], l[2].length - m[1])), text.slice(l[2].length - m[1])); else t.textContent = text || ' ';
    d.append(t); el.append(d);
  } };
  add(lines.slice(0, FIRST));
  if (lines.length > FIRST) { const more = button('Show all', 'wk-more', () => { more.remove(); add(lines.slice(FIRST)); }); el.append(more); }
  return el;
}
/** What git said about one file, or why it cannot be shown. */
export function shownDiff(diff, { cut = false, none = 'No line of it is different.' } = {}) {
  const lines = diffLines(diff), note = words => make('p', 'small wk-note', words);
  if (/^(?:Binary files |GIT binary patch)/m.test(diff)) return [note('This is not a text file, so the change cannot be shown line by line.')];
  if (!lines.length) return [note(cut ? 'This change is too long to be shown here.' : none)];
  return [diffView(lines), cut || /^\\ The rest is not shown/m.test(diff) ? note('This change is very long. Only the first part is shown.') : null].filter(Boolean);
}
export const STATE = { made: 'New', deleted: 'Deleted', changed: 'Changed' };
export function tag(words) { return make('span', 'wk-tag' + (words === 'New' ? ' new' : words === 'Deleted' ? ' deleted' : ''), words); }
/** Changed files in a card, each folded: what became of it, its name, and the lines. */
export function foldedFiles(files) {
  const few = files.length < 3;
  return box('mg-card mg-list', ...files.map(f => {
    const text = make('span', 'mg-link-text'), dir = dirOf(f.path.replace(/\/$/, '')), lines = f.diff ? diffLines(f.diff) : [], n = countOf(lines);
    text.append(named(nameOf(f.path), 'mg-link-title')); text.append(facts(dir ? named(dir) : '', lines.length ? linesWords(n) : ''));
    return fold([text, tag(STATE[f.change])], body => body.append(...shownDiff(f.diff, { cut: f.cut, none: 'There is nothing to show of this file.' })), few && lines.length > 0 && lines.length < 120);
  }));
}
export const read = path => pc(at(`/file?path=${q(path)}`));
