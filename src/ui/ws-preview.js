// The live preview of a web page in a workspace: the page runs in a closed frame, and refreshes by itself when
// a file it uses has changed. What keeps the frame closed is in src/core/parts/preview.ts.
import { h, swap, api } from './util.js';
import { icon } from './icons.js';
import { startPointing, pointTools } from './ws-point.js';

export const isPage = path => /\.html?$/i.test(path);
const KEEP_EVERY = 120_000, LONGEST_LOAD = 4000;
const running = new Map();                  // what is on screen now, by the id the core gave it

/** Called once: listens for "refresh" from the core, and keeps the keyboard with the person. */
export function startPreviews(live) {
  live.on('preview', d => running.get(d.id)?.refresh(d.at));
  startPointing();
  // Atlas was away for a moment, perhaps started again: ask whether the previews still stand.
  live.on('connection', on => { if (on) for (const p of [...running.values()]) p.keep(); });
  // A page may not take the keyboard while the person types elsewhere. Only a click on it or the Tab key gives it that.
  let last = null, tabbed = 0;
  document.addEventListener('focusin', e => { if (!e.target.classList?.contains('ws-html')) last = e.target; });
  document.addEventListener('keydown', e => { if (e.key === 'Tab') tabbed = Date.now(); }, true);
  window.addEventListener('blur', () => {
    const f = document.activeElement;
    if (!f?.classList?.contains('ws-html') || f.dataset.may || f.matches(':hover') || Date.now() - tabbed < 500) return;
    f.blur(); if (last?.isConnected) last.focus({ preventScroll: true });
  });
}

/**
 * One preview. It runs while its element is on screen: hidden, it stops, so a game makes no sound out of sight.
 * alone: a finished page that stands in no workspace (Atlas Proof), so there is nothing to change in it by pointing.
 */
export function makePreview({ base, path, name, alone = false }) {
  const top = h('div'), stage = h('div', { class: 'ws-live-stage' });
  const again = h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-live-reload', title: 'Start the page again', onclick: async () => { if (await keep()) show(first, true); } }, icon('refresh', 15), h('span', { text: 'Reload' }));
  const say = h('span', { class: 'grow', role: 'status', text: alone ? 'Closed in: no internet, and nothing the page saves is kept.' : 'This updates by itself. The page has no internet here.' });
  const point = pointTools({ name, path, say });      // pointing at a thing on the page, and the faults the page ran into (ws-point.js)
  const note = h('p', { class: 'ws-preview-note ws-live-note' }, icon('eye', 16), say, alone ? null : point.button, again);
  const el = h('div', { class: 'ws-live' }, top, note, point.bar, stage);
  let mine = null, root = '', first = '', on = false, turn = 0, timer = 0;

  /** The new page loads behind the old one and takes its place when it is there, so nothing flickers. */
  function show(at, focus) {
    for (const f of stage.querySelectorAll('.coming')) f.remove();
    const old = stage.querySelector('.ws-html');
    const f = h('iframe', { class: 'ws-html' + (old ? ' coming' : ''), sandbox: 'allow-scripts allow-forms', allow: "focus-without-user-activation 'none'", referrerpolicy: 'no-referrer', title: `Preview of ${name}` });
    let done = false;
    const ready = () => {
      if (done || !f.isConnected) return; done = true;
      const had = focus || (old && document.activeElement === old);
      f.classList.remove('coming');
      for (const x of [...stage.children]) if (x !== f) x.remove();
      point.use(f);
      if (had) { f.dataset.may = '1'; f.focus({ preventScroll: true }); setTimeout(() => delete f.dataset.may, 300); }
    };
    f.addEventListener('load', ready, { once: true });
    setTimeout(ready, LONGEST_LOAD);              // a page that never finishes loading is shown as far as it got
    f.src = root + at;
    stage.append(f);
    point.watch(f, root);
  }
  async function start() {
    const t = ++turn;
    let p;
    try { p = await api(`${base}/preview`, { method: 'POST', body: { path } }); }
    catch (e) { if (t === turn && on) swap(stage, h('p', { class: 'note bad', text: e.message })); return; }
    if (t !== turn || !on) { api(`/api/previews/${p.id}`, { method: 'DELETE' }).catch(() => {}); return; }
    forget(); mine = p.id; root = p.root; first = p.at;
    running.set(mine, { refresh: at => show(at), keep });
    timer = setInterval(keep, KEEP_EVERY);
    stage.querySelector('.note')?.remove();
    show(first);
  }
  function forget() {
    clearInterval(timer);
    if (mine) { running.delete(mine); api(`/api/previews/${mine}`, { method: 'DELETE' }).catch(() => {}); }
    mine = null;
  }
  /** Still wanted. If the core has ended it (Atlas was started again, the PC slept), a new one starts and the answer is false. */
  async function keep() {
    if (mine) try { await api(`/api/previews/${mine}`, { method: 'POST' }); return true; } catch (e) { if (e.status !== 404) return false; }
    if (on) await start();
    return false;
  }
  new ResizeObserver(([r]) => {
    const now = r.contentRect.width > 0;
    if (now === on) return;
    on = now;
    if (on) start(); else { turn++; forget(); swap(stage); point.use(null); }
  }).observe(el);

  return { el, finder: point.finder, above: (banner, unsaved) => swap(top, banner, unsaved ? h('p', { class: 'ws-preview-note' }, icon('pencil', 16), h('span', { text: 'This is the saved file. Save to see your latest changes here.' })) : null) };
}
