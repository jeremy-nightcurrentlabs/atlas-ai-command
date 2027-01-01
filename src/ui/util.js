// Small helpers shared by every screen: building elements, talking to the core, formatting numbers.

import { locale } from './words.js';

/** Build an element. attrs: class, text, on<Event>, dataset keys via data-*, anything else as attribute. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'selected') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c === undefined || c === null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

/** Where the cursor stands in a box to type in, what is marked there, and how far it is scrolled. Null for anything else. */
function caretOf(el) {
  if (!el?.matches('input, textarea')) return null;
  try { return el.selectionStart === null ? null : { from: el.selectionStart, to: el.selectionEnd, way: el.selectionDirection, top: el.scrollTop, left: el.scrollLeft }; } catch { return null; }
}
function putCaret(el, c) {
  if (!c || !el.matches('input, textarea')) return;
  try { el.setSelectionRange(c.from, c.to, c.way); el.scrollTop = c.top; el.scrollLeft = c.left; } catch { /* a box without a cursor of its own, such as one for a number */ }
}
/**
 * Replace the children of a container (screens re-draw often from live updates). The keyboard stays on the element it was on: on the
 * same one if it is used again, otherwise on the one with the same data-key, or the same id for a box to type in. The cursor and
 * what was marked in a box stay too.
 */
export function swap(container, ...children) {
  const active = document.activeElement, had = active && active !== container && container.contains(active) ? active : null, caret = caretOf(had);
  container.replaceChildren();
  append(container, children);
  if (!had) return;
  const find = had.dataset.key ? `[data-key="${CSS.escape(had.dataset.key)}"]` : had.id && caret ? '#' + CSS.escape(had.id) : '';
  const again = container.contains(had) ? had : find ? container.querySelector(find) : null;
  if (!again) return;
  if (document.activeElement !== again) again.focus({ preventScroll: true });
  if (document.activeElement === again) putCaret(again, caret);
}

/** What stands where a list should be when it could not be read: the reason, and a button that reads it again. */
export function loadFailed(text, again, cls = '') {
  const btn = h('button', { type: 'button', class: 'btn small', 'data-key': 'load-again', text: 'Try again' });
  btn.addEventListener('click', () => act(btn, again));
  return h('div', { class: `note bad load-failed ${cls}`.trim(), role: 'alert' }, h('span', { text }), btn);
}

// ---- the PIN: a ticket for this screen only, kept in memory only (never in storage) ----
const lock = { ticket: '', until: 0, timer: 0 };
const lockWatchers = [];
export const isUnlocked = () => !!lock.ticket && Date.now() < lock.until;
export const unlockedUntil = () => (isUnlocked() ? lock.until : 0);
export function onLockChange(fn) { lockWatchers.push(fn); }
function setTicket(ticket, until) {
  lock.ticket = ticket || ''; lock.until = Number(until) || 0;
  clearTimeout(lock.timer);
  if (lock.ticket) lock.timer = setTimeout(() => setTicket('', 0), Math.max(1000, lock.until - Date.now()));
  for (const fn of lockWatchers) { try { fn(); } catch (e) { console.warn(e); } }
}
/** Keep the ticket the core hands back when a PIN is entered, set or changed. */
export function keepTicket(out) { if (out && out.ticket) setTicket(out.ticket, out.unlockedUntil); return out; }
export function forgetTicket() { setTicket('', 0); }
/** Lock every screen again. */
export async function lockNow() {
  setTicket('', 0);
  try { await send('/api/safety/lock', { method: 'POST' }); } catch { /* it is locked here either way */ }
}

async function send(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin', signal: opts.signal };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  if (opts.file) { init.headers['Content-Type'] = 'application/octet-stream'; init.body = opts.file; }
  if (isUnlocked()) init.headers['X-Atlas-Unlock'] = lock.ticket;
  let res;
  try { res = await fetch(path, init); } catch { throw new Error('Atlas is not answering. Is it still running?'); }
  let data = null;
  try { data = await res.json(); } catch { /* empty answer */ }
  return { ok: res.ok, status: res.status, data };
}

/**
 * Talk to the core. Throws an Error carrying the plain text the core sent back (and .status).
 * If the core says the PIN is needed (423), the PIN is asked for here, once, and the same
 * request is then sent again by itself, so nobody has to press their button twice.
 */
export async function api(path, opts = {}) {
  let r = await send(path, opts);
  if (r.status === 423 && !opts.noPin) {
    if (lock.ticket) setTicket('', 0);
    if (!(await askPin(opts.pinFor))) {
      const stop = new Error('Nothing was changed, because the PIN was not entered.');
      stop.status = 423; stop.cancelled = true;
      throw stop;
    }
    r = await send(path, opts);
  }
  if (!r.ok) {
    const err = new Error((r.data && r.data.error) || `Something went wrong (${r.status}).`);
    err.status = r.status; err.refused = r.data?.refused;
    throw err;
  }
  return r.data;
}

// ---- numbers for people ----
const formats = new Map();
export function num(n) {
  const l = locale() ?? 'en-US';
  if (!formats.has(l)) formats.set(l, new Intl.NumberFormat(l));
  return formats.get(l).format(Math.round(Number(n) || 0));
}
export const mb = n => `${num(n)} MB`;
export function gb(nMb) {
  const g = (Number(nMb) || 0) / 1024;
  return `${g >= 10 ? g.toFixed(0) : g.toFixed(1)} GB`;
}
/** Memory: MB below 1 GB, otherwise both readable forms are too much, so GB with one decimal. */
export const mem = nMb => (nMb >= 1024 ? gb(nMb) : mb(nMb));
/** Do other programs hold much of the graphics card? The Dashboard and the Models screen go by the same rule. */
export const heldByOthers = (otherMb, totalMb) => totalMb > 0 && otherMb > Math.max(1024, totalMb * .25);
export function bytes(b) {
  const n = Number(b) || 0;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${num(n / 1024 ** 2)} MB`;
  return `${num(n / 1024)} KB`;
}

export function dur(ms) {
  const n = Math.max(0, Number(ms) || 0);
  if (n < 1000) return n === 0 ? '0 s' : 'under 1 s';
  const sec = Math.round(n / 1000);
  if (sec < 60) return `${sec} s`;
  const min = Math.floor(sec / 60), rs = sec % 60;
  if (min < 60) return rs ? `${min} min ${rs} s` : `${min} min`;
  const hr = Math.floor(min / 60), rm = min % 60;
  return rm ? `${hr} h ${rm} min` : `${hr} h`;
}

export function ago(at) {
  const d = Date.now() - Number(at);
  if (!at || d < 0) return 'just now';
  const sec = Math.round(d / 1000);
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec} seconds ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return min === 1 ? '1 minute ago' : `${min} minutes ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return hr === 1 ? '1 hour ago' : `${hr} hours ago`;
  const days = Math.round(hr / 24);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return new Date(at).toLocaleDateString(locale());
}

export function clock(at) {
  return new Date(Number(at)).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function when(at) {
  const d = new Date(Number(at)), today = new Date();
  const time = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

export const plural = (n, one, many = one + 's') => `${num(n)} ${n === 1 ? one : many}`;
export const cap = t => (t ? String(t).charAt(0).toUpperCase() + String(t).slice(1) : '');
/** The core says who by user id (owner, kid). Show it as a name. */
export const who = id => cap(id || 'owner');
export const kindWord = k => (k === 'image' ? 'Picture' : k === 'video' ? 'Video' : 'Answer');

/** A waiting reason from the core, as a sentence. */
export function plainReason(r) {
  if (!r) return 'Waiting in line';
  const t = String(r).replace(/^waiting:\s*/i, 'Waiting: ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Picture stages in plain words. Unknown stages are left out. */
const STAGES = [
  [/load/i, 'loading the model'],
  [/encod|condition|prompt|text/i, 'reading the description'],
  [/sampl|denois|diffus|step/i, 'drawing'],
  [/vae|decod|sav|finish|upscal/i, 'finishing the picture'],
];
export function stageWord(stage, kind) {
  if (!stage) return '';
  if (kind === 'video') return /^encoding$/i.test(stage) ? 'saving the video' : stageWord(stage).replace('drawing', 'making the video').replace('picture', 'video');
  for (const [re, word] of STAGES) if (re.test(stage)) return word;
  return '';
}
/** Picture progress as a row of steps (or a plain bar when there are very many). */
export function stepBar(p) {
  const total = Math.max(1, Number(p.total) || 1), done = Math.max(0, Math.min(total, Number(p.done) || 0));
  const attrs = { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': p.total, 'aria-valuenow': p.done };
  if (total <= 40) return h('div', { class: 'steps', ...attrs }, Array.from({ length: total }, (_, i) => h('i', { class: i < done ? 'on' : null })));
  return h('div', { class: 'bar', ...attrs }, h('span', { style: { width: `${(done / total) * 100}%` } }));
}
export function stepText(p, kind) {
  const st = stageWord(p.stage, kind);
  return `Step ${p.done} of ${p.total}${st ? ', ' + st : ''}`;
}

/** "huihui_ai/qwen3.5-abliterated:4B" -> "Qwen3.5 Abliterated 4B". */
export function friendlyName(id) {
  const raw = String(id || '').split(/[\\/]/).pop().replace(/\.(gguf|safetensors|bin)$/i, '');
  const [base, tag] = raw.split(':');
  const word = w => (/^\d+(\.\d+)?[bkm]$/i.test(w) ? w.toUpperCase() : /^[a-z]/i.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w);
  const parts = base.split(/[-_ ]+/).filter(Boolean).map(word);
  if (tag && tag.toLowerCase() !== 'latest') {
    if (/^\d+(\.\d+)?[bkm]$/i.test(tag)) parts.push(tag.toUpperCase());
    else return `${parts.join(' ')} (${tag})`;
  }
  return parts.join(' ') || raw;
}

/** A brain name that never breaks inside its bracket part ("(5 GB)"). */
export function nameNode(name) {
  const m = /^(.*?)\s*(\([^()]*\))\s*$/.exec(String(name || ''));
  if (!m || !m[1]) return h('span', { class: 'bname', text: name || '' });
  return h('span', { class: 'bname' }, m[1] + ' ', h('span', { class: 'nowrap', text: m[2] }));
}

/** About how many words so many tokens are, for "Remembers about 6,000 words at a time". */
export const wordsOf = tokens => Math.max(1000, Math.round(tokens * 0.75 / 1000) * 1000);
export const TOKENS_HINT = 'Tokens are pieces of words. Brains read and write in tokens.';

export const BRAIN_KIND = {
  'builtin-text': 'Built-in text model',
  'builtin-image': 'Built-in picture model',
  'builtin-video': 'Built-in video model',
  ollama: 'Ollama',
  openai: 'LM Studio or a similar program',
  chatgpt: 'Your ChatGPT plan',
  grok: 'Your Grok plan',
  online: 'Model on the internet',
};

export const VARIANT = { cuda: 'NVIDIA cards', vulkan: 'AMD, Intel and other cards', metal: 'Apple chips', cpu: 'processor only' };

const crossSign = size => s('svg', { viewBox: '0 0 20 20', width: size, height: size, 'aria-hidden': 'true' }, s('path', { d: 'M5.2 5.2l9.6 9.6M14.8 5.2l-9.6 9.6', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));

// ---- dialogs ----
// One helper for every box that asks something. The browser's own dialog keeps the keyboard
// inside the box, closes on Escape, and puts focus back on the button that opened it.
// Every box can be left in the same ways, whatever is inside it: the cross in its corner (always in
// sight, also when the box scrolls), Escape, and going to another screen. A press beside the box
// closes it too, unless there is something to fill in, so a stray press never loses typed words.
/**
 * build(done) returns the children. done(value) closes the box and gives the value back; leaving gives null.
 * A box that sends something says so with done.busy(true), and done.busy(false, words) when it failed. Leaving
 * meanwhile takes the box away at once, but the answer waits for what really happened: a change that was
 * made is never reported as cancelled, and a failure is said at the bottom of the window.
 * `firm` is for a question that must be answered or put aside on purpose: a press beside it does
 * nothing, and it stays when the screen behind it changes.
 * Leaving by the cross, Escape or another screen asks first when something was typed that would be lost. `keeps` is for a box
 * that has nothing to lose, or that keeps what was typed by itself.
 */
export function modal(build, { calm = false, label = 'dialog-title', firm = false, keeps = false } = {}) {
  return new Promise(resolve => {
    const box = h('dialog', { class: 'confirm', 'aria-labelledby': label });
    const opener = document.activeElement;
    let finished = false, gone = false, busy = false;
    const away = () => {
      if (gone) return;
      gone = true;
      window.removeEventListener('hashchange', moved);
      if (box.open) box.close();
      box.remove();
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    };
    const done = v => {
      if (finished) return;
      finished = true;
      away(); resolve(v);
    };
    // The words that stood in each box when the person first came to it. Redrawn boxes are known by their id.
    const before = new Map(), typing = 'textarea, input:not([type]), input:is([type="text"], [type="email"], [type="url"], [type="password"], [type="number"], [type="tel"])';
    const nameOf = el => el.id || el.dataset.key || el;
    box.addEventListener('focusin', e => { if (e.target.matches(typing) && !before.has(nameOf(e.target))) before.set(nameOf(e.target), e.target.value); });
    const typed = () => !keeps && [...box.querySelectorAll(typing)].some(el => before.has(nameOf(el)) && before.get(nameOf(el)) !== el.value);
    let wondering = false;
    const leave = async () => {
      if (finished || gone || wondering) return;
      if (busy) { away(); return; }
      if (typed()) {
        wondering = true;
        // At a second Escape the browser closes a box without asking. It is opened again, with the keyboard where it was.
        const at = box.contains(document.activeElement) ? document.activeElement : null;
        await new Promise(r => { setTimeout(r); });
        if (gone) return;
        if (!box.open) { box.showModal(); at?.focus(); }
        const go = await confirmBox('Leave unsaved changes?', 'What you typed here is not saved.', 'Leave without saving', true, 'Keep typing');
        wondering = false;
        if (!go) return;
        if (busy) { away(); return; }
      }
      done(null);
    };
    done.busy = (on, words = '') => {
      busy = on;
      if (on || !gone || finished) return;
      if (words) toast(words, true);
      done(null);
    };
    // The address is compared, because a change made just before the box opened is only told afterwards.
    const from = location.hash;
    const moved = () => { if (!firm && location.hash !== from) leave(); };
    const cross = h('div', { class: 'box-x' }, h('button', { type: 'button', 'data-key': 'box-close', 'aria-label': 'Close', title: 'Close', onclick: leave },
      crossSign(18)));
    append(box, [cross, h('div', { class: `confirm-mark${calm ? ' calm' : ''}`, 'aria-hidden': 'true' }), build(done)]);
    // An Escape pressed inside a file chooser in the box belongs to the chooser, not to the box.
    box.addEventListener('cancel', e => { if (e.target !== box) return; e.preventDefault(); leave(); });
    // The browser may close the box by itself without asking first. Whoever waits for the answer still gets one.
    box.addEventListener('close', e => { if (e.target === box) leave(); });
    // Both the press and the release must be beside the box: marking text and letting go outside is not leaving.
    const beside = e => { const r = box.getBoundingClientRect(); return e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
    let pressed = false;
    box.addEventListener('pointerdown', e => { pressed = beside(e); });
    box.addEventListener('click', e => { if (pressed && beside(e) && !firm && !box.querySelector('input, textarea, select')) leave(); pressed = false; });
    window.addEventListener('hashchange', moved);
    document.body.append(box);
    box.showModal();
    // Never the cross by itself, or Enter would close a box that has only just opened. With nothing else to press yet, the title.
    let first = box.querySelector('[autofocus], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), .btn:not(:disabled)');
    if (!first) { first = box.querySelector('h2'); if (first) first.tabIndex = -1; }
    if (first) first.focus();
  });
}

/** A gentle question with Cancel and one plainly named answer. Resolves true or false. */
export function confirmBox(title, text, okLabel = 'Yes', danger = true, noLabel = 'Cancel') {
  return modal(done => [
    h('h2', { id: 'dialog-title', text: title }),
    [].concat(text).map(t => (t instanceof Node ? t : h('p', { text: t }))),
    h('div', { class: 'row end' },
      h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: noLabel }),
      h('button', { type: 'button', class: danger ? 'btn danger' : 'btn primary', onclick: () => done(true), text: okLabel })),
  ], { calm: !danger }).then(v => v === true);
}

/** The button beside a hidden box to type in, with Show and Hide in words. */
export function showButton(input) {
  const eye = h('button', { type: 'button', class: 'btn', 'aria-controls': input.id, text: 'Show' });
  eye.addEventListener('click', () => { const hide = input.type === 'text'; input.type = hide ? 'password' : 'text'; eye.textContent = hide ? 'Show' : 'Hide'; input.focus(); });
  return eye;
}
/** A box to type a PIN in, with Show and Hide in words. */
export function pinField(id, label, hint) {
  const input = h('input', { id, type: 'password', autocomplete: 'off', inputmode: 'text', spellcheck: 'false', maxlength: 64 });
  return { input, el: h('div', { class: 'field' }, h('label', { for: id, text: label }), h('div', { class: 'pin-row' }, input, showButton(input)), hint ? h('span', { class: 'hint', text: hint }) : null) };
}

let asking = null;
/**
 * Ask for the PIN. Resolves true once this screen is unlocked, false if the person cancels.
 * `then` is an optional plain line naming what the PIN is for ("save the file notes.md").
 */
export function askPin(then = '') {
  if (asking) return asking;
  asking = modal(done => {
    const f = pinField('pin-ask', 'Your PIN');
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', text: 'Unlock' });
    const form = h('form', {},
      h('h2', { id: 'dialog-title', text: 'Enter your PIN' }),
      then ? h('p', { class: 'pin-then' }, h('span', { text: 'Then Atlas will: ' }), h('strong', { text: then })) : null,
      h('p', { text: 'A PIN is asked for before changes on this PC. Once it is entered, this screen stays unlocked for ten minutes.' }),
      f.el, error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!f.input.value) { error.textContent = 'Type your PIN first.'; error.hidden = false; f.input.focus(); return; }
      go.disabled = true;
      try {
        const r = await send('/api/safety/unlock', { method: 'POST', body: { pin: f.input.value } });
        if (r.ok && r.data && r.data.ticket) { keepTicket(r.data); done(true); return; }
        // The core's own words: they also say how long to wait after too many tries.
        error.textContent = (r.data && r.data.error) || 'That did not work. Try again.';
      } catch (err) { error.textContent = err.message; }
      error.hidden = false; go.disabled = false; f.input.select(); f.input.focus();
    });
    return form;
  }, { calm: true, keeps: true }).then(v => { asking = null; return v === true; });
  return asking;
}

// ---- a quiet message at the bottom of the window ----
let toastEl = null, toastTimer = 0, toastUntil = 0, toastOver = false, toastFrom = null;
/** page-settings.js puts a finder here: which setting is behind a refusal, and how to change it. */
export const repairs = { find: () => null };
function makeToast() {
  toastEl = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
  document.body.append(toastEl);
  // It stays while the mouse is over it. An ordinary message lets a press through to what is under it, so its place is measured.
  window.addEventListener('pointermove', e => {
    if (!toastEl.classList.contains('show')) return;
    const r = toastEl.getBoundingClientRect(), over = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (over !== toastOver) { toastOver = over; waitToast(); }
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { toastOver = false; waitToast(); });
  toastEl.addEventListener('focusin', e => { if (e.relatedTarget && !toastEl.contains(e.relatedTarget)) toastFrom = e.relatedTarget; waitToast(); });
  toastEl.addEventListener('focusout', () => setTimeout(waitToast));
  toastEl.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); clearToast(); } });
}
/** Takes the message away when its time is over, and not while somebody is at it. */
function waitToast() {
  clearTimeout(toastTimer);
  if (!toastEl?.classList.contains('show') || toastOver || toastEl.contains(document.activeElement)) return;
  toastTimer = setTimeout(clearToast, Math.max(1500, toastUntil - Date.now()));
}
/**
 * A short message. The second argument is true for something that went wrong, or { bad, undo }: undo is what the "Undo" button does.
 * A message with a button stays longer.
 */
export function toast(text, opts = false) {
  const { bad = false, undo = null } = typeof opts === 'object' && opts ? opts : { bad: !!opts };
  if (!toastEl) makeToast();
  const fix = bad ? repairs.find(String(text)) : null;
  const back = undo ? h('button', { type: 'button', class: 'btn small', 'data-key': 'toast-undo', text: 'Undo' }) : null;
  back?.addEventListener('click', () => { clearToast(); act(null, undo); });
  swap(toastEl, h('span', { text }), back,
    fix ? h('button', { type: 'button', class: 'btn small', 'data-key': 'toast-fix', onclick: () => { clearToast(); fix.run(); } }, fix.label) : null,
    h('button', { type: 'button', class: 'toast-x', 'data-key': 'toast-close', 'aria-label': 'Close', title: 'Close', onclick: clearToast }, crossSign(15)));
  toastEl.classList.toggle('has-fix', !!fix || !!back);
  toastEl.classList.toggle('bad', bad);
  toastEl.classList.add('show');
  toastUntil = Date.now() + (fix ? 20_000 : back ? 10_000 : bad ? 7000 : 3500);
  waitToast();
}
/** Take the quiet message away at once, so it does not sit over a question that has just opened. */
export function clearToast() {
  clearTimeout(toastTimer); toastOver = false;
  if (!toastEl) return;
  const inside = toastEl.contains(document.activeElement);
  toastEl.classList.remove('show');
  if (inside) { if (toastFrom?.isConnected) toastFrom.focus({ preventScroll: true }); else document.activeElement.blur(); }
  toastFrom = null;
}

// ---- a message that stays until it is dismissed (a reminder that has come due) ----
let noticesEl = null;
/** Shows a card at the top of the screen, in the flow of the page, so it lies over nothing. It stays until the person presses the button. */
export function notice(title, lines, { ico = null, okLabel = 'Dismiss', key = '' } = {}) {
  if (!noticesEl) {
    noticesEl = h('div', { class: 'notices', role: 'region', 'aria-label': 'Messages that are waiting for you' });
    (document.getElementById('top-lines') ?? document.body).append(noticesEl);
    // The Workspace fits its columns into the window, so it is told how much room is taken (approvals.css).
    new ResizeObserver(() => document.documentElement.style.setProperty('--notice-h', `${noticesEl.offsetHeight ? noticesEl.offsetHeight + 14 : 0}px`)).observe(noticesEl);
  }
  if (key) noticesEl.querySelector(`[data-notice="${CSS.escape(key)}"]`)?.remove();
  const card = h('div', { class: 'notice-card', role: 'alert', 'data-notice': key || '' },
    h('div', { class: 'notice-head' }, ico, h('strong', { text: title })),
    [].concat(lines).filter(Boolean).map(t => h('p', { text: t })),
    h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn small', onclick: () => card.remove(), text: okLabel })));
  const cards = () => [...noticesEl.querySelectorAll('.notice-card')];
  const tidy = () => {
    noticesEl.querySelector('.notice-all')?.remove();
    const n = cards().length;
    if (n > 1) noticesEl.prepend(h('button', { type: 'button', class: 'btn small notice-all', onclick: () => { for (const c of cards()) c.remove(); tidy(); }, text: `Dismiss all ${n}` }));
  };
  card.querySelector('.btn').addEventListener('click', tidy);
  noticesEl.append(card);
  // Never more than three cards at once: the oldest makes room.
  while (cards().length > 3) cards()[0].remove();
  tidy();
  return card;
}

/** Run an action from a button: disable it while busy, show any error plainly. */
export const conn = { online: true };
export async function act(button, fn) {
  if (!conn.online) { toast('Atlas is not answering, so this cannot be done right now.', true); return undefined; }
  // A button that is off loses the keyboard. It gets it back, or the one drawn in its place does.
  const had = !!button && document.activeElement === button, key = button?.dataset.key;
  if (button) button.disabled = true;
  try { return await fn(); } catch (e) { toast(e.message, true); return undefined; } finally {
    if (button) button.disabled = false;
    if (had && document.activeElement === document.body) (button.isConnected ? button : key && document.querySelector(`[data-key="${CSS.escape(key)}"]`))?.focus({ preventScroll: true });
  }
}

/** A pool brain is called "Writer on Sam's PC". Beside a "Ran on Sam's PC" tag the plain name is enough. */
export const plainBrain = (name, pc) => (pc && typeof name === 'string' && name.endsWith(` on ${pc}`) ? name.slice(0, -(` on ${pc}`).length) : name);
