// What can be done with a finished picture: keep it, show it in its folder, save a copy somewhere.
// Atlas deletes its own copy of a picture after the time set on the Safety screen. A kept copy
// goes into the person's own Pictures folder, where Atlas never deletes anything.
import { h, swap, api, act, toast, modal } from './util.js';
import { icon } from './icons.js';

const STORE = 'atlas.kept';
const listeners = new Set();
let days;                   // how long Atlas holds its own copies: undefined until asked

/** Which pictures were kept from this window, and where. Remembered on this PC only. */
function keptAll() { try { return JSON.parse(window.atlasKeep.get(STORE) || '{}') || {}; } catch { return {}; } }
export function keptPath(id) { return keptAll()[id] || ''; }
function remember(id, path) {
  const all = keptAll(); delete all[id]; all[id] = path;
  const ids = Object.keys(all); for (const old of ids.slice(0, Math.max(0, ids.length - 300))) delete all[old];
  window.atlasKeep.set(STORE, JSON.stringify(all));
  for (const fn of listeners) fn(id);
}
/** Tells a screen when a picture was kept, so it can mark its row without asking the core again. */
export function onKept(fn) { listeners.add(fn); }

const daysWords = n => (n === 1 ? '1 day' : `${n} days`);
async function readDays() {
  try { const v = await api('/api/safety', { noPin: true }); days = v?.settings?.keepPicturesDays || 0; } catch { /* the line stays general */ }
  return days;
}

const videoAddress = id => `/api/videos/${encodeURIComponent(id)}.webm`;
const address = id => `/api/pictures/${encodeURIComponent(id)}.png`;

/** "Pictures > Atlas" for the usual place; otherwise the last two folder names. */
function placeWords(folder) {
  const parts = String(folder || '').split(/[\\/]+/).filter(Boolean);
  return parts.slice(-2).join(' > ') || 'your Pictures folder';
}
const folderOf = path => String(path).replace(/[\\/][^\\/]*$/, '');

async function showInFolder(id, btn) {
  await act(btn, async () => {
    const out = await api(`/api/pictures/${encodeURIComponent(id)}/show`, { method: 'POST' });
    toast(out.kept ? 'The folder with your saved copy is open on this PC.' : 'The folder is open on this PC. This is Atlas\'s own copy, which it deletes later.');
  });
}

/**
 * The picture itself. When Atlas's own copy is gone, words stand in its place instead of a broken image.
 * `gone` is called then, so the buttons beside it can change too.
 */
export function pictureImg(id, cls, alt, gone, madeAt) {
  const img = h('img', { class: cls, src: address(id), alt: alt || 'The picture that was made' });
  if (cls === 'pic-big') enlarges(img);
  img.addEventListener('error', () => {
    // Only a picture older than the time on the Safety screen is said to have been deleted for its age.
    const said = n => (n && (!madeAt || Date.now() - madeAt >= n * 86_400_000) ? `This picture was deleted after ${daysWords(n)}.` : 'This picture is no longer on this PC.');
    const words = h('span', { text: said(days) });
    img.replaceWith(h('div', { class: `${cls} placeholder`, role: 'img', 'aria-label': 'This picture is no longer there' }, icon('picture', 22), words));
    if (days === undefined) readDays().then(n => { words.textContent = said(n); });
    if (gone) gone();
  }, { once: true });
  return img;
}

/** Makes a picture open large, by a click or with Enter. */
export function enlarges(img) {
  img.tabIndex = 0; img.classList.add('can-grow'); img.setAttribute('role', 'button'); img.title = 'Show it large';
  const open = e => { e.stopPropagation(); modal(() => h('div', { class: 'pic-large' }, h('h2', { id: 'dialog-title', class: 'sr-only', text: 'The picture' }), h('img', { src: img.src, alt: img.alt })), { calm: true }); };
  img.addEventListener('click', open);
  img.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } });
  return img;
}

/** A finished video, with the buttons of a player. Words stand in its place when it is gone. */
export function videoPlayer(id, cls, about, gone) {
  const v = h('video', { class: cls, src: videoAddress(id), controls: true, loop: true, playsinline: true, preload: 'auto', 'aria-label': about || 'The video that was made' });
  v.addEventListener('error', () => {
    v.replaceWith(h('div', { class: `${cls} placeholder`, role: 'img', 'aria-label': 'This video is not there' }, icon('video', 22), h('span', { text: 'This video cannot be shown. It may have been deleted for its age.' })));
    api(`/api/pictures/${encodeURIComponent(id)}/where`).then(w => { if (!w.here && gone) gone(); }).catch(() => {});
  }, { once: true });
  return v;
}

/** The buttons and lines under a finished picture, or a finished video. */
export function pictureActions(id, kind = 'image') {
  const video = kind === 'video', thing = video ? 'video' : 'picture';
  const box = h('div', { class: 'pic-keep', 'data-picture': id });
  let gone = false;
  const draw = () => {
    const path = keptPath(id);
    const show = h('button', { type: 'button', class: 'btn', 'data-key': 'pic-show' }, icon('folder', 17), h('span', { text: 'Show in folder' }));
    show.addEventListener('click', () => showInFolder(id, show));
    if (gone) {
      // Atlas's own copy is gone. A kept copy is still where it was put.
      swap(box, path ? [
        h('p', { class: 'pic-kept-line' }, icon('check', 17), h('span', {}, 'You saved a copy. It is in ', h('strong', { text: placeWords(folderOf(path)) }), '.')),
        h('p', { class: 'pic-path mono', 'data-key': 'pic-path', text: path }),
        h('div', { class: 'row wrap' }, show),
      ] : h('p', { class: 'pic-keep-line', text: 'It was not saved, so it cannot be brought back. You can make it again with the same words and the same seed.' }));
      return;
    }
    const keep = path
      ? h('button', { type: 'button', class: 'btn kept', 'data-key': 'pic-keep', disabled: true }, icon('check', 17), h('span', { text: 'Saved to Pictures' }))
      : h('button', { type: 'button', class: 'btn', 'data-key': 'pic-keep' }, icon('download', 17), h('span', { text: 'Save to Pictures' }));
    if (!path) keep.addEventListener('click', () => act(keep, async () => {
      const out = await api(`/api/pictures/${encodeURIComponent(id)}/keep`, { method: 'POST' });
      remember(id, out.path);
      toast(out.already ? `This ${thing} was already saved. Atlas will not delete that copy.` : 'Saved. Atlas will not delete this copy.');
      draw();
      box.querySelector('[data-key="pic-show"]')?.focus({ preventScroll: true });
    }));
    // The core sends this address as a file to save, under a readable name; the window's own sign-in goes with it.
    const save = h('a', { class: 'btn', 'data-key': 'pic-save', href: (video ? videoAddress(id) : address(id)) + '?download=1', download: `Atlas ${thing} ${id.slice(0, 8)}.${video ? 'webm' : 'png'}` }, icon('file', 17), h('span', { text: 'Save somewhere else...' }));
    const setting = h('a', { class: 'linkish', href: '#/settings/keep', 'data-key': 'pic-setting', text: 'Change how long' });
    const line = path
      ? h('p', { class: 'pic-kept-line', role: 'status' }, icon('check', 17), h('span', {}, 'Saved in ', h('strong', { text: placeWords(folderOf(path)) }), '. Atlas never deletes anything there.'))
      : h('p', { class: 'pic-keep-line' }, h('span', { 'data-days': '', text: lineWords() }), ' ', setting);
    swap(box, h('div', { class: 'row wrap pic-keep-row' }, keep, show, save), line,
      path ? h('p', { class: 'pic-path mono detail-only', 'data-key': 'pic-path', text: path }) : null);
  };
  const lineWords = () => (days === undefined ? `This ${thing} is deleted after a while unless you save it.`
    : days ? `This ${thing} is deleted after ${daysWords(days)} unless you save it.`
      : `This ${thing} is not deleted by itself. Save it to have a copy in your own Pictures folder.`);
  draw();
  readDays().then(() => { const el = box.querySelector('[data-days]'); if (el) el.textContent = lineWords(); });
  box.markGone = () => { gone = true; draw(); };
  return box;
}

/** A picture or a video with its buttons, in a window of its own. Used where a list knows only that a picture was made. */
export function openPicture(id, words, madeAt, kind = 'image') {
  return modal(done => {
    const actions = pictureActions(id, kind);
    return h('div', { class: 'pic-dialog' },
      h('h2', { id: 'dialog-title', text: kind === 'video' ? 'The video' : 'The picture' }),
      words ? h('p', { class: 'muted', text: words }) : null,
      h('div', { class: 'pic-frame small' }, kind === 'video' ? videoPlayer(id, 'pic-big', '', () => actions.markGone()) : pictureImg(id, 'pic-big', 'The picture that was made', () => actions.markGone(), madeAt)),
      actions,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', 'data-key': 'pic-close', onclick: () => done(false), text: 'Close' })));
  }, { calm: true });
}

// ---------------- a picture a brain asked for while answering ----------------

const claimed = new Set();        // picture jobs that already have a card
const lately = [];                // picture jobs that finished a moment ago, in case one ends before its card exists
let watching = false;

/**
 * A card under an answer: "Making your picture...", then the picture with its buttons.
 * The tool that starts the picture does not say which job it started, so the card takes the newest
 * picture job of the same space that has no card yet. `id` is used instead when it is known.
 * o: { space, id, skip(jobId) -> true for a job that belongs to something else on the screen, wrote() }
 */
export function chatPicture(live, o = {}) {
  if (!watching) { watching = true; live.on('finished', j => { if (j.kind === 'image') { lately.push({ j, at: Date.now() }); if (lately.length > 12) lately.shift(); } }); }
  const el = h('div', { class: 'chat-pic', 'data-key': 'chat-pic' });
  const p = { el, jobId: o.id || '', done: false };
  const mine = j => j.kind === 'image' && (j.space || 'dashboard') === (o.space || 'dashboard') && (!j.userId || j.userId === 'owner') && !claimed.has(j.id) && !(o.skip && o.skip(j.id));
  const working = (line, bar) => { swap(el, h('p', { class: 'chat-pic-line', role: 'status' }, h('span', { class: 'working', text: 'Making your picture...' }), line ? h('span', { class: 'chat-pic-step', text: line }) : null), bar || null); o.wrote?.(); };
  const finish = j => {
    if (p.done) return; p.done = true;
    if (j.result === 'ok') {
      const actions = pictureActions(j.id);
      swap(el, h('p', { class: 'chat-pic-line done' }, icon('check', 16), h('span', { text: 'Your picture is ready.' })),
        h('div', { class: 'pic-frame small' }, pictureImg(j.id, 'pic-big', j.prompt || 'The picture that was made', () => actions.markGone())), actions);
    } else swap(el, h('p', { class: 'note bad', text: j.result === 'stopped' ? 'The picture was stopped.' : (j.detail || 'The picture could not be made.') }));
    o.wrote?.();
  };
  const look = st => {
    if (p.done) return;
    if (!p.jobId) {
      const now = [...(st?.jobs || []), ...(st?.queue || [])].filter(mine).pop();
      if (now) p.jobId = now.id;
      else { const gone = lately.filter(x => Date.now() - x.at < 60_000 && mine(x.j)).pop(); if (gone) { p.jobId = gone.j.id; claimed.add(p.jobId); finish(gone.j); return; } }
      if (p.jobId) claimed.add(p.jobId);
    }
    const j = p.jobId ? (st?.jobs || []).find(x => x.id === p.jobId) : null;
    const line = !j ? '' : j.state === 'queued' ? 'It is waiting for its turn.' : j.state === 'paused' ? 'Paused by the owner.' : j.progress?.total ? `Step ${j.progress.done} of ${j.progress.total}` : 'Getting ready...';
    if (p.line !== line) { p.line = line; working(line); }
  };
  // made: it was made before this screen was opened.
  if (o.made && !(live.state?.jobs || []).some(j => j.id === o.id)) { finish({ id: o.id, result: 'ok' }); return p; }
  working('');
  look(live.state);
  live.on('state', look);
  live.on('finished', j => { if (j.kind !== 'image' || p.done) return; if (!p.jobId && mine(j)) { p.jobId = j.id; claimed.add(j.id); } if (j.id === p.jobId) finish(j); });
  return p;
}
