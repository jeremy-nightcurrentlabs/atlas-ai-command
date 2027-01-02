// What all pages of the owner share (owner.js and its pages): making things, asking the PC, sheets, lists, and the frame with its pages.
// Words go onto the page as text only. They are plain English here and are translated by ../words.js; what a person, a file or a model
// wrote goes through own().
let unlocked = { ticket: '', until: 0 };
/** The phone is no longer let in, or was signed out: the PIN is forgotten. */
export function lock() { unlocked = { ticket: '', until: 0 }; say(''); }

function make(tag, cls, text) { const d = document.createElement(tag); if (cls) d.className = cls; if (text !== undefined) d.textContent = text; return d; }
function box(cls, ...parts) { const d = make('div', cls); d.append(...parts.filter(Boolean)); return d; }
function button(words, cls, run) { const b = make('button', cls, words); b.type = 'button'; b.addEventListener('click', () => run(b)); return b; }
/** A button that is only a picture. It says its words to a screen reader. */
function iconButton(label, path, cls, run) { const b = button(undefined, 'mg-icon ' + cls, run); b.setAttribute('aria-label', label); b.append(icon(path)); return b; }
const PATHS = { pause: 'M9 6v12M15 6v12', stop: 'M8 8h8v8H8z', hold: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2', more: 'M9 6l6 6-6 6', done: 'M5 12.5l4.5 4.5L19 7.5', no: 'M6.5 6.5l11 11M17.5 6.5l-11 11', key: 'M12 3l7 3v5.500c0 4.300-2.900 7.800-7 9.500-4.100-1.700-7-5.200-7-9.500V6zM9 12l2.200 2.200L15.200 10',
  back: 'M15 5l-7 7 7 7',
  add: 'M12 5v14M5 12h14',
  close: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  overview: 'M4 13h4l2.500-7 4 12 2.500-5h3',
  chat: 'M4.500 5h15v11h-8L7 19.500V16H4.500z',
  folder: 'M3.500 6h6l2 2.500h9V19h-17z',
  home: 'M4 11l8-7 8 7M6 9.500V20h12V9.500M10 20v-5.500h4V20',
  control: 'M5 7h8M17 7h2M5 12h2M11 12h8M5 17h6M15 17h4M15 5v4M9 10v4M13 15v4',
  file: 'M6.500 3.500h7l4 4v13h-11zM13.500 3.500v4h4',
  search: 'M11 4.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM16 16l4 4',
  edit: 'M16.500 4.500a2.100 2.100 0 0 1 3 3L8 19l-4 1 1-4z',
  trash: 'M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13',
  undo: 'M4 9h10a5.500 5.500 0 0 1 0 11H9M8 5L4 9l4 4',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  list: 'M9 6h11M9 12h11M9 18h11M4.500 6h.01M4.500 12h.01M4.500 18h.01',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600L7 7M17 17l1.400 1.400M18.400 5.600L17 7M7 17l-1.400 1.400',
  bulb: 'M9 17h6M10 20.500h4M12 3.500a6 6 0 0 0-3.500 10.900V17h7v-2.600A6 6 0 0 0 12 3.500z',
  calendar: 'M5 6h14v14H5zM5 10.500h14M9 3.500V7M15 3.500V7',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M4.200 7.500l2.600 1.500M17.200 15l2.600 1.500M4.200 16.500L6.800 15M17.200 9l2.600-1.500',
  branch: 'M7 4v16M7 15c0-4 10-3 10-8M17 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  refresh: 'M19.500 12a7.500 7.500 0 1 1-2.200-5.300L19.500 9M19.500 4.500V9H15',
  down: 'M12 4v11M7 10.500l5 5 5-5M5 20h14',
  up: 'M12 20V9M7 13.500l5-5 5 5M5 4h14',
  card: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  clock: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM12 7.500V12l3 2',
  play: 'M8 5.500v13l11-6.500z',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  brain: 'M12 5a3 3 0 0 0-5.500 1.500A3.500 3.500 0 0 0 5 12.500 3.500 3.500 0 0 0 8 18a3 3 0 0 0 4 1zM12 5a3 3 0 0 1 5.500 1.500A3.500 3.500 0 0 1 19 12.500 3.500 3.500 0 0 1 16 18a3 3 0 0 1-4 1M12 5v14',
};
function icon(path, size = 20) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  p.setAttribute('d', PATHS[path]); if (path === 'stop') svg.setAttribute('class', 'full'); svg.append(p); return svg;
}
/** Gives a button a name, so that it is found again after its part of the page was drawn anew. */
function named(b, key) { b.dataset.k = key; return b; }
/** Words from a person or a model: they keep their own direction, and are never translated. */
function own(el) { el.dir = 'auto'; el.setAttribute('translate', 'no'); return el; }
/** Short facts in a row, with a dot between them. */
function facts(...all) {
  const p = make('p', 'mg-facts');
  for (const f of all.filter(Boolean)) { if (p.firstChild) p.append(' \u00B7 '); p.append(typeof f === 'string' ? make('span', '', f) : f); }
  return p;
}
const time = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const gb = mb => (mb / 1024).toFixed(1).replace(/\.0$/, '');
function lasting(ms) {
  const min = Math.floor(ms / 60_000), hours = Math.floor(min / 60);
  return min < 1 ? 'Began just now' : min < 60 ? `Began ${min} min ago` : `Began ${hours} h ${min % 60} min ago`;
}
function bar(done, of, label) { const p = make('progress', 'mg-bar'); p.max = of; p.value = Math.min(done, of); p.setAttribute('aria-label', label); return p; }

/** One request. When the PC wants the PIN first, it is asked for here, and the request is made again. */
async function ask(path, body, how = 'json') {
  const headers = body === undefined ? {} : { 'Content-Type': 'application/json' };
  if (unlocked.ticket && Date.now() < unlocked.until) headers['x-atlas-unlock'] = unlocked.ticket;
  const r = await fetch('/api/owner' + path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (how === 'blob' && r.ok) return r.blob();
  const data = await r.json().catch(() => null);
  if (r.status === 423 && path !== '/unlock' && await pin()) return ask(path, body, how);
  if (!r.ok) throw Object.assign(new Error((data && data.error) || 'That did not work. Try again.'), { status: r.status });
  return data;
}

/**
 * One request to the PC's own screens (src/core/phone-desk/ has the list of what a phone may ask for).
 *   pc('/reminders')                        reads
 *   pc('/reminders', { text })              does something
 *   pc('/reminders/' + id, {}, 'delete')    also 'patch' and 'put'
 */
const pc = (path, body, as = '') => ask('/pc' + path + (as ? `${path.includes('?') ? '&' : '?'}as=${as}` : ''), as ? body ?? {} : body);
/** A picture from the PC as an address for an <img>. The page shows pictures only from its own bytes. */
async function pcPicture(path) {
  const blob = await ask('/pc' + path, undefined, 'blob');
  return new Promise((yes, no) => { const r = new FileReader(); r.onload = () => yes(r.result); r.onerror = no; r.readAsDataURL(blob); });
}

// ---------- boxes in front of the page

let titles = 0;        // the PIN may be asked for over another sheet
/** build: what stands in it. shown: called once it is on the page. */
function dialog(build, shown) {
  return new Promise(done => {
    const d = make('dialog', 'sheet mg-box');
    const from = document.activeElement?.dataset.k;
    const end = v => {
      if (d.close && d.open) d.close();
      d.remove();
      // The keyboard goes back to where it was, also when that part of the page was drawn anew in the meantime.
      if (from && document.activeElement === document.body) [...document.querySelectorAll('main [data-k]')].find(b => b.dataset.k === from)?.focus({ preventScroll: true });
      done(v);
    };
    d.append(...build(end));
    const title = d.querySelector('h2'); if (title) { title.id = `mg-title-${++titles}`; d.setAttribute('aria-labelledby', title.id); }
    d.addEventListener('cancel', e => { e.preventDefault(); end(false); });
    // A touch beside the sheet is a No. Only when it also began there: a finger that slides off the sheet closes nothing.
    const beside = e => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
    let began = false;
    d.addEventListener('pointerdown', e => { began = beside(e); });
    d.addEventListener('click', e => { if (began && beside(e)) end(false); });
    document.body.append(d);
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
    shown?.();
  });
}
/** One row of a sheet: a picture, what it does, and what that means. */
function choice(path, title, words, run) {
  const b = button(undefined, 'sheet-row mg-choice', run), text = make('span', 'mg-choice-text');
  text.append(make('span', 'mg-choice-title', title), make('span', 'small', words)); b.append(icon(path), text); return b;
}
const sure = (title, words, yes) => dialog(end => [make('h2', '', title), make('p', '', words),
  box('mg-buttons', button('Cancel', '', () => end(false)), button(yes, 'primary', () => end(true)))]);
function pin() {
  return dialog(end => {
    const f = make('form'), input = make('input'), label = make('label', '', 'Your PIN'), problem = make('p', 'problem');
    input.type = 'password'; input.id = 'mg-pin'; input.autocomplete = 'off'; label.htmlFor = 'mg-pin'; problem.setAttribute('role', 'alert');
    const go = make('button', 'primary', 'Go on'); go.type = 'submit';
    f.append(make('h2', '', 'Enter your PIN'), make('p', '', 'It is the PIN you set on the PC. This phone stays unlocked for ten minutes.'), label, input, problem, box('mg-buttons', button('Cancel', '', () => end(false)), go));
    f.addEventListener('submit', async e => {
      e.preventDefault(); go.disabled = true;
      try { const out = await ask('/unlock', { pin: input.value }); unlocked = { ticket: out.ticket, until: out.unlockedUntil }; end(true); }
      catch (err) { problem.textContent = err.message; input.value = ''; go.disabled = false; input.focus(); }
    });
    return [f];
  });
}
/** Does something, and says so in the line at the bottom when it did not work. */
const line = make('p', 'mg-said'); line.setAttribute('role', 'status'); line.hidden = true; line.addEventListener('click', () => { line.hidden = true; });
let quiet = 0;
/** Says in a line at the bottom what just happened, or what did not work. */
function say(words, bad = false) {
  clearTimeout(quiet); if (!line.isConnected) document.body.append(line); line.textContent = words; line.className = 'mg-said' + (bad ? ' bad' : ''); line.hidden = !words;
  if (words) quiet = setTimeout(() => { line.hidden = true; }, bad ? 8000 : 4000);
}

// ---------- lists and switches

const section = (title, ...parts) => { const s = make('section'); s.append(make('h2', 'mg-cap', title), box('mg-card mg-list', ...parts)); return s; };
/** A name on one side, what there is to say about it on the other. */
function row(name, value, more = '', done = 0, of = 0) {
  return box('mg-group', box('mg-row', make('span', '', name), make('span', 'mg-value', value)), more ? make('p', 'small', more) : null, of ? bar(done, of, name) : null);
}
/** A row that leads somewhere, or does something: a picture, a name, what there is to say about it, and an arrow. */
function link(path, title, words, run, value = '') {
  const b = button(undefined, 'mg-link-row', run), text = make('span', 'mg-link-text'), name = title instanceof Node ? title : make('span', '', title);
  name.classList.add('mg-link-title'); text.append(name); if (words) text.append(words instanceof Node ? words : make('span', 'small', words));
  if (path) b.append(icon(path)); b.append(text); if (value) b.append(value instanceof Node ? value : make('span', 'mg-value', value)); b.append(icon('more', 18)); b.lastChild.classList.add('mg-arrow'); return b;
}
/** A switch with its words. set(on) does it; when that does not work the switch goes back and the reason is said. */
function toggle(title, words, on, set) {
  const b = button(undefined, 'mg-switch', async () => {
    const now = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(now)); b.disabled = true;
    try { await set(now); } catch (e) { b.setAttribute('aria-checked', String(!now)); say(e.message, true); }
    b.disabled = false;
  }), text = make('span', 'mg-link-text'), name = title instanceof Node ? title : make('span', '', title);
  name.classList.add('mg-link-title'); text.append(name); if (words) text.append(make('span', 'small', words));
  b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on === true)); b.append(text, make('span', 'mg-knob')); return b;
}
/** One of a few: [[value, words], ...]. */
function segments(label, all, chosen, pick) {
  const g = box('mg-seg', ...all.map(([value, words]) => { const b = button(words, '', () => { for (const x of g.children) x.setAttribute('aria-pressed', String(x === b)); pick(value); }); b.setAttribute('aria-pressed', String(value === chosen)); return b; }));
  g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); return g;
}
/** What stands where there is nothing yet: a picture, a line, and what can be done about it. */
function empty(path, title, words, ...acts) { return box('mg-empty', icon(path, 28), make('h3', '', title), words ? make('p', '', words) : null, acts.length ? box('mg-acts', ...acts) : null); }
/** Does something for a button: it sleeps meanwhile, and what did not work is said. Gives the answer, or null. */
async function press(b, work, said = '') {
  b.disabled = true;
  try { const out = await work(); say(said); return out ?? true; } catch (e) { say(e.message, true); return null; } finally { b.disabled = false; }
}

// ---------- drawing. Only what is different is drawn again: the rest of the page, the scrolling and the keyboard stay where they are.

const drawn = new WeakMap();
/** Puts parts into a place on the page. all: [a name for the part, the part as it should be now]. */
function put(place, all) {
  const shown = drawn.get(place) ?? new Map(); drawn.set(place, shown);
  const list = all.filter(([, el]) => el), kept = [];
  for (const [key, el] of list) {
    const was = shown.get(key), html = was?.el === el ? was.html : el.outerHTML;
    if (was?.html === html && was.el.parentNode === place) { kept.push(was.el); continue; }
    const focus = was?.el.contains(document.activeElement) ? document.activeElement.dataset.k : undefined;
    if (was?.el.parentNode === place) was.el.replaceWith(el); else place.append(el);
    shown.set(key, { el, html }); kept.push(el);
    if (focus) [...el.querySelectorAll('[data-k]')].find(b => b.dataset.k === focus)?.focus({ preventScroll: true });
  }
  for (const [key, was] of shown) if (!kept.includes(was.el)) { was.el.remove(); shown.delete(key); }
  kept.forEach((el, i) => { if (place.children[i] !== el) place.insertBefore(el, place.children[i] ?? null); });
}
let finger = false; const later = new Map();
window.addEventListener('pointerdown', e => { finger = e.target instanceof Element && !!e.target.closest('main .mg'); });
// A little later, because the click comes after the finger has gone.
for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, () => { if (finger) setTimeout(() => { finger = false; const all = [...later.values()]; later.clear(); for (const f of all) f(); }, 350); });
/** Draws now, or once the finger has left the page: nothing is taken away from under it. key: a later call takes the place of an earlier one. */
function calmly(key, draw) { if (finger) later.set(key, draw); else draw(); }

// ---------- the frame: pages at the bottom, each with its own pages on top of each other, and the bar at the top

const PAGE = 'atlas.page';     // where the page that was open last is remembered
const pages = new Map(); let nav, title, backArrow, acts, here = '';
const top = p => p.over[p.over.length - 1];
/**
 * A page of the frame. part: { build(el), show?(), hide?(), look?(now), room? }. It is built when it is opened for the first time.
 * title(): a name for the bar in place of the page's own, for example that of a conversation. head() draws the bar anew.
 * look(now) is called with what the PC said last (phones.ts, status), about every five seconds while the page is open.
 */
function page(id, words, path, part) {
  const el = part.room ? null : make('section', 'mg'), b = button(undefined, '', () => (here === id ? home(id) : choose(id)));
  if (el) { el.id = `page-${id}`; el.hidden = true; document.getElementById('room').before(el); }
  b.dataset.tab = id; b.append(icon(path, 22), make('span', 'mg-tab-name', words)); nav.append(b);
  pages.set(id, { id, words, el, b, part, over: [], at: 0, built: !el }); return { el, b };
}
/** Tells that another page is open now, or lies on top: 'atlas-page' on window. */
const moved = () => window.dispatchEvent(new Event('atlas-page'));
/** A tap on the page that is open: back to where it begins, and to its top. */
async function home(id) { const p = pages.get(id); while (p.over.length) if (!await back()) return; if (p.el) p.el.parentNode.scrollTo({ top: 0, behavior: 'smooth' }); }
/**
 * Opens a page on top of the one that is open. words: its name, or a node (own(...) for a name somebody gave).
 * Gives { el, acts(...buttons), name(words), close() }. leave: asked before it closes; false keeps it open. closed: called once it is gone.
 * look(now): as above.
 */
function open(words, { leave, closed, look } = {}) {
  const p = pages.get(here), place = p.el.parentNode, was = top(p) ?? p; was.at = place.scrollTop;
  const el = make('section', 'mg mg-over'), o = { el, words, leave, closed, look, at: 0, buttons: [], from: document.activeElement };
  p.over.push(o); was.el.hidden = true; was.el.after(el); place.scrollTop = 0; head(); title.focus({ preventScroll: true });
  return { el, close: () => shut(p, o), acts(...all) { o.buttons = all; if (top(p) === o && here === p.id) head(); }, name(w) { o.words = w; if (top(p) === o && here === p.id) head(); }, open: () => p.over.includes(o) };
}
function shut(p, o) {
  const i = p.over.indexOf(o); if (i < 0) return;
  for (const x of p.over.splice(i).reverse()) { x.el.remove(); x.closed?.(); }
  const now = top(p) ?? p; if (here !== p.id) return;
  now.el.hidden = false; now.el.parentNode.scrollTop = now.at; head(); if (o.from?.isConnected) o.from.focus({ preventScroll: true });
}
let going = false;
/** One page back. false: there was none, or the page wants to stay. */
async function back() {
  const p = pages.get(here), o = p && top(p); if (!o || going) return false;
  going = true; try { if (o.leave && await o.leave() === false) return false; } finally { going = false; }
  shut(p, o); return true;
}
function head() {
  const p = pages.get(here); if (!p) return; const o = top(p), w = o?.words ?? p.part.title?.() ?? p.words; title.textContent = ''; title.classList.toggle('mg-long', !o && w !== p.words); title.append(typeof w === 'string' ? make('span', '', w) : w);
  backArrow.hidden = !o; document.body.classList.toggle('over', !!o); acts.textContent = ''; acts.append(...o?.buttons ?? p.part.buttons?.() ?? []); moved();
}
function choose(to, keep = true) {
  const was = pages.get(here), now = pages.get(to) ?? pages.get('now');
  if (was && was !== now) { const s = top(was) ?? was; if (s.el) { s.at = s.el.parentNode.scrollTop; s.el.hidden = true; } was.part.hide?.(); }
  here = now.id; document.body.dataset.page = now.part.room ? 'chat' : now.id;
  for (const p of pages.values()) p.b.setAttribute('aria-current', p === now ? 'page' : 'false');
  document.getElementById('room').hidden = !now.part.room;
  if (!now.built) { now.built = true; now.part.build(now.el); }
  const s = top(now) ?? now; if (s.el) { s.el.hidden = false; s.el.parentNode.scrollTop = s.at; }
  line.hidden = true; head(); now.part.show?.();
  if (keep) { try { localStorage.setItem(PAGE, now.id); } catch { /* not allowed here: it opens with the overview next time */ } }
}
const last = () => { try { const v = localStorage.getItem(PAGE); return { ask: 'chat', manage: 'now' }[v] ?? v ?? 'now'; } catch { return 'now'; } };
/** What the PC said, for the page that is open. */
function told(now) { const p = pages.get(here); if (!p) return; (top(p)?.look ?? (top(p) ? null : p.part.look))?.(now); }
function frame() {
  nav = make('nav', 'mg-nav'); nav.setAttribute('aria-label', 'Pages');
  title = make('h1', 'mg-title'); title.tabIndex = -1; acts = make('div', 'mg-bar-acts');
  backArrow = button(undefined, 'icon-btn mg-back', () => back()); backArrow.setAttribute('aria-label', 'Back'); backArrow.append(icon('back', 24)); backArrow.hidden = true;
  document.querySelector('.bar-mid').append(backArrow, title, acts); document.body.append(nav);
  // Android's own way back (the app, on-pc.js): a sheet first, then a page, then the overview.
  const sheets = window.atlasBack;
  window.atlasBack = () => { if (sheets?.()) return true; if (nav.hidden) return false; if (top(pages.get(here) ?? { over: [] })) { back(); return true; } if (here !== 'now') { choose('now'); return true; } return false; };
  // While somebody types, the keyboard needs the room.
  let most = 0, wide = 0;
  const fit = () => {
    if (wide !== innerWidth) { wide = innerWidth; most = 0; } most = Math.max(most, innerHeight);
    const f = document.activeElement, box = f && (f.tagName === 'TEXTAREA' || (f.tagName === 'INPUT' && !/^(?:checkbox|radio|range|button)$/.test(f.type)));
    document.body.classList.toggle('typing', !!box && (innerHeight < most - 120 || document.documentElement.classList.contains('keys')));
  };
  for (const e of ['resize', 'focusin', 'focusout']) window.addEventListener(e, () => setTimeout(fit)); window.visualViewport?.addEventListener('resize', () => setTimeout(fit)); fit();
  return nav;
}
/** Everything on the pages is taken away: this phone is no longer let in. */
function clear() { for (const p of pages.values()) { for (const o of p.over.splice(0)) { o.el.remove(); o.closed?.(); } p.part.clear?.(); if (p.el) { p.el.hidden = true; if (p.id !== 'now') { p.el.textContent = ''; p.built = false; } } } here = ''; title.textContent = ''; acts.textContent = ''; backArrow.hidden = true; document.body.classList.remove('over'); }
const isOpen = id => here === id;

export { make, box, button, iconButton, icon, named, own, facts, time, gb, lasting, bar, ask, pc, pcPicture, dialog, choice, sure, say, section, row, link, toggle, segments, empty, press, put, calmly, frame, head, page, open, back, choose, last, told, clear, isOpen };
