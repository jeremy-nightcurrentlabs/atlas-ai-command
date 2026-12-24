// The test room of Atlas Proof: a separate Electron app without any window you can see. It opens work an AI made and marks it.
//
// The work is taken to be hostile. It runs in Chromium's own sandbox (there is no switch here to turn that off), in a fresh
// session kept in memory for every check, with no way to the internet, to files, to other windows, to downloads or to
// permissions. The checks are plain data: press, type, look.
//
// Only src/core/proof/marker.ts starts this. They talk over Node's message channel; nothing is read from the command line.
//   in:  { t: 'job', id, work, names, checks: [{ n, check }], basics, picture, atOnce }   { t: 'stop', id }
//   out: { t: 'hello', room } { t: 'cannot', why } { t: 'alive' } { t: 'began', id, n } { t: 'done', id, n, ... } { t: 'end', id }
// n is the place of a check in the list; -1 stands for the basics.
const { app, BrowserWindow, protocol, session, nativeImage } = require('electron');
const fs = require('node:fs');
const os = require('node:os');

const W = 1280, H = 800;
const OPEN_MS = 6000;          // no sign of life for this long while it opens: it froze
const OPEN_MOST_MS = 25_000;   // the page must have opened by then. On a slow computer a page with many parts needs its time
const FROZE_MS = 4000;         // no answer for this long: it froze
const CLOSE_AFTER_MS = 500;    // nobody closes a page in the same moment as pressing something: it has this long to store it
const LOOK_MS = 1000;          // how long a check waits for something to show up
const CORES = 1.6;             // one page may keep this many processor cores busy, for HOT seconds in a row
const HOT = 12;
const PAGE_MB = 700;           // one page may use this much memory
const HOME = 'atlas-room://work/';
const MAX_RELOADS = 20, MAX_ERRORS = 20;

const tell = m => { try { if (process.connected) process.send(m); } catch { /* the core is gone; 'disconnect' closes the room */ } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
process.on('disconnect', () => { try { fs.rmSync(process.env.ATLAS_ROOM_DIR, { recursive: true, force: true }); } catch { /* still in use; Atlas sweeps up later */ } app.exit(0); });   // the core is gone
process.on('unhandledRejection', () => { /* a page that is closed while it is being looked at */ });
if (!process.send) { console.error('The test room is started by Atlas itself.'); app.exit(2); }

app.setName('Atlas test room');
if (process.env.ATLAS_ROOM_DIR) { app.setPath('userData', process.env.ATLAS_ROOM_DIR); app.setPath('sessionData', process.env.ATLAS_ROOM_DIR); }
app.disableHardwareAcceleration();
app.enableSandbox();
const flag = (n, v) => app.commandLine.appendSwitch(n, v);
flag('host-resolver-rules', 'MAP * ~NOTFOUND');                       // no name and no address can be looked up, prefetch included
flag('proxy-server', 'atlas-nowhere.invalid:1'); flag('proxy-bypass-list', '<-loopback>');
flag('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp'); flag('webrtc-ip-handling-policy', 'disable_non_proxied_udp');
flag('disable-background-networking'); flag('disable-component-update'); flag('disable-domain-reliability'); flag('no-pings'); flag('disable-breakpad');
flag('disable-quic'); flag('lang', 'en-US'); flag('force-device-scale-factor', '1'); flag('mute-audio');
flag('disable-renderer-backgrounding'); flag('disable-background-timer-throttling'); flag('disable-backgrounding-occluded-windows');
flag('js-flags', '--max-old-space-size=600');
require('v8').setFlagsFromString('--expose_gc'); const sweep = require('vm').runInNewContext('gc');     // used further down, against pictures that pile up
if (process.platform === 'darwin') { try { app.setActivationPolicy('prohibited'); app.dock?.hide(); } catch { /* older macOS */ } }
protocol.registerSchemesAsPrivileged([{ scheme: 'atlas-room', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.on('window-all-closed', () => { /* stay for the next job */ });

// sandbox without allow-modals, allow-popups, allow-downloads and allow-top-navigation: those are refused by Chromium itself.
const RULES = "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:; worker-src blob: data:; style-src 'unsafe-inline' data: blob:; "
  + "img-src 'self' data: blob:; media-src 'self' data: blob:; font-src data: blob:; connect-src 'self' data: blob:; frame-src 'none'; object-src 'none'; "
  + "form-action 'self'; base-uri 'none'; sandbox allow-scripts allow-same-origin allow-forms; report-uri /blocked";

// ---------- inside the page

// Runs in the page's own world, before anything of the page, in every frame. Message boxes answer at once, as if a person pressed OK.
// It is comfort, not the lock: a page that gets round it meets the sandbox rules above, which show no box, no print window and no picker.
// Chromium keeps no cookies for an address like ours, so document.cookie is made here. The room keeps them, for this one check.
const COMFORT = `(() => {
  // A page that reads its storage before the browser knows whose page it is gets an empty one that nothing keeps. So it waits here for a moment, until the room has heard that it is open.
  if (window.top === window && location.protocol === 'atlas-room:') try { const x = new XMLHttpRequest(); x.open('GET', '/here', false); x.send(); } catch {}
  const send = window.atlasSaid, S = String; delete window.atlasSaid; let told = 0;      // only a message box that really came up counts as shown
  const say = t => { if (++told > 200) return; try { send(S(t).slice(0, 500)); } catch {} };
  const fix = (o, k, v) => { try { Object.defineProperty(o, k, { value: v, writable: true, configurable: true }); } catch {} };
  fix(window, 'alert', function alert(t = '') { say(t); });
  fix(window, 'confirm', function confirm(t = '') { say(t); return true; });
  fix(window, 'prompt', function prompt(t = '', d = '') { say(t); return S(d); });
  fix(window, 'print', function print() {});
  for (const k of Object.keys(console)) if (typeof console[k] === 'function') fix(console, k, () => {});
  for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) { try { delete window[k]; } catch {} }
  const keep = window.atlasJar, Ask = XMLHttpRequest, top = window.top === window; let kept = null; delete window.atlasJar;
  const jar = () => { if (!kept) { kept = new Map(); if (top) try { const x = new Ask(); x.open('GET', '/jar', false); x.send(); for (const c of JSON.parse(x.responseText)) kept.set(c[0], c); } catch {} } return kept; };
  Object.defineProperty(Document.prototype, 'cookie', { configurable: true, enumerable: true,
    get() { const now = Date.now(); return [...jar().values()].filter(c => c[2] === null || c[2] > now).map(c => c[0] ? c[0] + '=' + c[1] : c[1]).join('; '); },
    set(v) {
      const [pair, ...more] = S(v).split(';'), at = pair.indexOf('='), name = pair.slice(0, Math.max(at, 0)).trim(), value = pair.slice(at + 1).trim(); let ends = null, age = null;
      for (const m of more) { const [k, x = ''] = m.split(/=(.*)/s).map(y => y.trim()); if (/^max-age$/i.test(k) && /^-?\\d+$/.test(x)) age = Date.now() + x * 1000; else if (/^expires$/i.test(k) && Number.isFinite(Date.parse(x))) ends = Date.parse(x); else if (/^httponly$/i.test(k)) return; }
      ends = age ?? ends; if ((!name && !value) || name.length + value.length > 4096) return;
      if (ends !== null && ends <= Date.now()) jar().delete(name); else if (jar().has(name) || jar().size < 100) jar().set(name, [name, value, ends]);
      if (keep && top) keep(JSON.stringify([...jar().values()]));
    } });
  const ex = Document.prototype.execCommand, run = Reflect.apply, low = S.prototype.toLowerCase;
  fix(Document.prototype, 'execCommand', function execCommand(c, ...a) { c = S(c); const l = run(low, c, []); return l === 'copy' || l === 'cut' || l === 'paste' ? true : run(ex, this, [c, ...a]); });
})()`;

// Runs in a world of its own that the page cannot reach: it sees the same page, but none of the page's changes to the browser's
// functions. Everything is taken from the prototypes, because an element named "children" or "getElementById" can hide the usual way.
const EYES = `var eyes = (() => {
  const get = (C, k) => { const f = Object.getOwnPropertyDescriptor(C.prototype, k).get; return el => f.call(el); };
  const put = (C, k) => { const f = Object.getOwnPropertyDescriptor(C.prototype, k).set; return (el, v) => f.call(el, v); };
  const fn = (C, k) => { const f = C.prototype[k]; return (el, ...a) => f.apply(el, a); };
  const byId = fn(Document, 'getElementById'), at = fn(Document, 'elementFromPoint'), active = get(Document, 'activeElement'), body = get(Document, 'body');
  const seen = fn(Element, 'checkVisibility'), rectOf = fn(Element, 'getBoundingClientRect'), rectsOf = fn(Element, 'getClientRects'), into = fn(Element, 'scrollIntoView');
  const matches = fn(Element, 'matches'), closest = fn(Element, 'closest'), all = fn(Element, 'querySelectorAll'), kids = get(Element, 'childElementCount');
  const attr = fn(Element, 'getAttribute'), words = get(HTMLElement, 'innerText'), has = fn(Node, 'contains'), textOf = get(Node, 'textContent'), on = fn(EventTarget, 'addEventListener'), fire = fn(EventTarget, 'dispatchEvent');
  const labelsOf = el => el instanceof HTMLInputElement ? [...(get(HTMLInputElement, 'labels')(el) || [])] : [];
  const typeOf = get(HTMLInputElement, 'type'), focus = fn(HTMLElement, 'focus'), blur = fn(HTMLElement, 'blur'), editable = get(HTMLElement, 'isContentEditable');
  const count = { mouseup: 0, keyup: 0 }; let refused = null;
  for (const k of Object.keys(count)) on(window, k, e => { if (e.isTrusted) count[k]++; }, true);
  on(window, 'invalid', e => { const el = e.target; if (e.isTrusted && !refused && isField(el)) refused = { on: attr(el, 'id') || attr(el, 'name') || 'a field', says: get(el instanceof HTMLInputElement ? HTMLInputElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLTextAreaElement, 'validationMessage')(el) }; }, true);
  const isField = el => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
  const visible = el => seen(el, { checkOpacity: true, checkVisibilityCSS: true });
  const value = el => {
    if (el instanceof HTMLTextAreaElement) return get(HTMLTextAreaElement, 'value')(el);
    if (el instanceof HTMLSelectElement) return [...get(HTMLSelectElement, 'selectedOptions')(el)].map(o => get(HTMLOptionElement, 'label')(o)).join(', ');
    if (/^(checkbox|radio)$/.test(typeOf(el))) return get(HTMLInputElement, 'checked')(el) ? 'on' : 'off';
    return get(HTMLInputElement, 'value')(el);
  };
  const shown = el => {
    if (!visible(el)) return '';
    if (isField(el)) return value(el);
    const own = el instanceof HTMLElement ? words(el) : textOf(el);
    const inside = [...all(el, 'input,textarea,select')].filter(f => visible(f) && !(f instanceof HTMLInputElement && /^(checkbox|radio|hidden|password)$/.test(typeOf(f)))).map(value);
    return [own, ...inside].join('\\n').trim();
  };
  const nameOf = el => { const id = attr(el, 'id'); if (id) return '"' + id + '"'; const t = textOf(el).trim().replace(/\\s+/g, ' ').slice(0, 40); return t && el !== body(document) ? 'something that says "' + t + '"' : 'something else'; };
  const outside = r => r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth;
  // Where a person would press to hit this element, or why nobody could.
  const spot = (el, accept) => {
    let r = rectOf(el); const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx >= innerWidth || cy >= innerHeight) into(el, { block: 'center', inline: 'center', behavior: 'instant' });
    r = rectOf(el); if (r.width < 1 || r.height < 1) return { no: 'hidden' };
    const boxes = [r, ...[...rectsOf(el)].slice(0, 4)]; let by = null, inView = false;
    for (const b of boxes) for (const [fx, fy] of [[.5, .5], [.25, .5], [.75, .5], [.5, .25], [.5, .75], [.1, .1], [.9, .1], [.1, .9], [.9, .9]]) {
      const x = b.left + b.width * fx, y = b.top + b.height * fy;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      inView = true; const hit = at(document, x, y);
      if (hit && accept(hit)) return { x: Math.round(Math.min(Math.max(x, Math.ceil(b.left)), Math.max(Math.ceil(b.left), b.right - 1))), y: Math.round(Math.min(Math.max(y, Math.ceil(b.top)), Math.max(Math.ceil(b.top), b.bottom - 1))) };
      by = by || hit;
    }
    if (!inView) return { no: 'away' };
    return by && !has(by, el) ? { no: 'covered', by: nameOf(by) } : { no: 'dead' };
  };
  // The thing inside el that has these words on it: a button first, else the innermost one. Signs beside the words do not matter.
  const saying = (el, says) => {
    const low = s => String(s || '').trim().replace(/\\s+/g, ' ').toLowerCase(), bare = s => low(low(s).replace(/[^\\p{L}\\p{N} ]/gu, '')), on = e => [e instanceof HTMLInputElement ? value(e) : textOf(e), attr(e, 'aria-label'), attr(e, 'title')];
    const l = [...all(el, '*')].slice(0, 5000).filter(visible), btn = e => matches(e, 'button,a,summary,[role=button],input[type=button],input[type=submit]');
    for (const same of [e => on(e).some(t => low(t) === low(says)), e => bare(says) && on(e).some(t => bare(t) === bare(says))]) { const m = l.filter(same), b = m.find(btn); if (b || m.length) return b || m.find(e => !m.some(x => x !== e && has(e, x))); }
    return null;
  };
  // How far along a slider of the browser stands, from 0 to 1, and how far one of its steps goes.
  const rangeOf = el => { const g = k => get(HTMLInputElement, k)(el), num = (v, d) => v !== '' && Number.isFinite(Number(v)) ? Number(v) : d, lo = num(g('min'), 0), hi = Math.max(lo, num(g('max'), 100)), step = g('step') === 'any' ? 0 : num(g('step'), 1); return { at: hi > lo ? (Number(g('value')) - lo) / (hi - lo) : 0, step: hi > lo ? step / (hi - lo) : 1 }; };
  const sliderIn = el => { const l = el ? [...all(el, 'input[type=range]')].filter(visible) : []; return l.length === 1 ? l[0] : el; };   // the name may stand for a box with the slider in it
  return {
    ready: () => true,
    refused: () => refused,
    count: k => count[k],
    frames: () => new Promise(r => { let n = 0; const f = () => ++n > 1 ? r(true) : requestAnimationFrame(f); requestAnimationFrame(f); setTimeout(r, 200, true); }),
    there: ids => ids.filter(id => byId(document, id)),
    drawn: () => [...all(body(document), 'canvas')].some(visible),
    page: () => { const b = body(document); return b ? shown(b) : ''; },
    look: id => { const el = byId(document, id); if (!el) return null; return { text: shown(el), visible: visible(el), kids: kids(el), field: isField(el), leaf: !kids(el), control: matches(el, 'button,a,input[type=button],input[type=submit]'), canvas: el instanceof HTMLCanvasElement }; },
    box: id => { const el = byId(document, id); if (!el || !visible(el)) return null; let r = rectOf(el); if (outside(r)) { into(el, { block: 'center', behavior: 'instant' }); r = rectOf(el); }
      const x = Math.max(0, Math.round(r.left)), y = Math.max(0, Math.round(r.top)); return { x, y, width: Math.min(innerWidth, Math.round(r.right)) - x, height: Math.min(innerHeight, Math.round(r.bottom)) - y }; },
    place: id => { const el = byId(document, id); if (!el || !visible(el)) return null; const r = rectOf(el); return { x: r.left + r.width / 2 + scrollX, y: r.top + r.height / 2 + scrollY }; },
    press: (id, item, says) => {
      let el = byId(document, id); if (!el) return { no: 'missing' };
      if (item) { const l = [...all(el, ':scope > *')]; if (l.length < item) return { no: 'noitem', n: l.length, item }; el = l[item - 1]; }
      if (says) { el = saying(el, says); if (!el) return { no: 'nowords', says }; }
      if (matches(el, ':disabled')) return { no: visible(el) ? 'disabled' : 'hidden' };
      const labels = labelsOf(el), ok = h => h === el || has(el, h) || labels.some(l => l === h || has(l, h));
      if (visible(el)) { const s = spot(el, ok); if (!s.no) return s; if (!labels.length) return s; }
      for (const l of labels) if (visible(l)) { const s = spot(l, h => h === l || has(l, h)); if (!s.no) return s; }
      return { no: 'hidden' };
    },
    // Where to press the mouse and where to let go. to: the id of another part, or how far along the part itself, from 0 to 100.
    pull: (id, to) => {
      const el = typeof to === 'number' ? sliderIn(byId(document, id)) : byId(document, id); if (!el) return { no: 'missing' }; if (matches(el, ':disabled')) return { no: visible(el) ? 'disabled' : 'hidden' }; if (!visible(el)) return { no: 'hidden' };
      const part = e => spot(e, h => h === e || has(e, h)), a = part(el); if (a.no) return a;
      if (typeof to === 'string') {
        const goal = byId(document, to); if (!goal) return { no: 'missing', at: to }; if (!visible(goal)) return { no: 'hidden', at: to };
        const b = part(goal); if (b.no) return { ...b, at: to };
        const c = part(el), was = rectOf(el), d = part(goal), now = rectOf(el); if (c.no || d.no || was.top !== now.top || was.left !== now.left) return { no: 'far', at: to };   // looking for one moved the other out of sight
        return { ...c, X: d.x, Y: d.y };
      }
      const range = el instanceof HTMLInputElement && typeOf(el) === 'range', wide = e => rectOf(e).width;
      // The name may stand for the whole slider or only for its handle. A handle goes along the bar it lies in.
      const small = (e, bar) => visible(e) && wide(e) >= 4 && wide(e) <= wide(bar) / 4;
      const up = get(Node, 'parentElement')(el), bar = !range && attr(el, 'role') === 'slider' && up && small(el, up) ? up : el;
      const handle = range ? null : bar !== el ? el : [...all(el, '[role=slider],*')].slice(0, 50).findLast(e => attr(e, 'role') === 'slider' && small(e, el)) || (kids(el) <= 3 && !textOf(el).trim() ? [...all(el, '*')].findLast(e => small(e, el)) : null);
      const r = rectOf(bar), tall = r.height > r.width * 1.5 && (range || !!handle), len = tall ? r.height : r.width, go = f => tall ? { x: r.left + r.width / 2, y: Math.max(r.top + 1, Math.floor(r.bottom - f * len)) } : { x: Math.min(r.right - 1, Math.ceil(r.left + f * len)), y: r.top + r.height / 2 };   // pages are told whole pixels
      const inside = p => p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight, end = go(to / 100); if (!inside(end)) return { no: 'far', at: id };
      let from = handle ? part(handle) : null;
      if (!from || from.no) { const p = range ? go(rangeOf(el).at) : go(to > 50 ? .2 : .8), h = inside(p) && at(document, p.x, p.y); from = h && (h === el || has(el, h)) ? p : a; }   // no handle: a stretch of the part, long enough to draw a line
      return { x: from.x, y: from.y, X: end.x, Y: end.y, range, tall, len, mid: tall ? r.top + len / 2 : r.left + len / 2, want: to / 100 };
    },
    at: id => rangeOf(sliderIn(byId(document, id))),
    kind: id => {   // what can be done with a field
      const el = byId(document, id); if (!el) return 'missing';
      if (matches(el, ':disabled')) return 'disabled';
      if (el instanceof HTMLSelectElement) return 'list';
      if (el instanceof HTMLTextAreaElement) return get(HTMLTextAreaElement, 'readOnly')(el) ? 'readonly' : 'text';
      if (el instanceof HTMLInputElement) { const t = typeOf(el); if (/^(date|time|datetime-local|month|week|color|range)$/.test(t)) return 'set'; if (/^(checkbox|radio|button|submit|reset|file|image|hidden)$/.test(t)) return 'nofield'; return get(HTMLInputElement, 'readOnly')(el) ? 'readonly' : 'text'; }
      return el instanceof HTMLElement && editable(el) ? 'text' : 'nofield';
    },
    grab: id => { const el = byId(document, id); if (active(document) !== el) focus(el);   // everything in it is selected, so typing replaces it
      if (el instanceof HTMLInputElement) fn(HTMLInputElement, 'select')(el); else if (el instanceof HTMLTextAreaElement) fn(HTMLTextAreaElement, 'select')(el); else getSelection().selectAllChildren(el);
      return active(document) === el; },
    set: (id, v) => { const el = byId(document, id); put(HTMLInputElement, 'value')(el, v); const got = get(HTMLInputElement, 'value')(el); fire(el, new Event('input', { bubbles: true })); fire(el, new Event('change', { bubbles: true })); return got; },
    leave: id => { const el = byId(document, id); if (!el || active(document) !== el) return false; blur(el); return true; },
    back: id => { const el = byId(document, id); if (el && el instanceof HTMLElement) focus(el); },
    choose: (id, want) => {
      const el = byId(document, id); if (!el) return { no: 'missing' }; if (matches(el, ':disabled')) return { no: 'disabled' };
      const low = s => String(s).trim().replace(/\\s+/g, ' ').toLowerCase(), w = low(want);
      if (el instanceof HTMLSelectElement) {
        if (!visible(el)) return { no: 'hidden' };
        const o = [...get(HTMLSelectElement, 'options')(el)], label = x => get(HTMLOptionElement, 'label')(x), val = x => get(HTMLOptionElement, 'value')(x);
        const pick = o.find(x => low(label(x)) === w) || o.find(x => low(val(x)) === w) || o.find(x => w && low(label(x)).startsWith(w));
        if (!pick) return { no: 'option', has: o.slice(0, 12).map(label) };
        if (get(HTMLOptionElement, 'disabled')(pick)) return { no: 'optionoff' };
        focus(el); if (get(HTMLOptionElement, 'selected')(pick)) return { same: true };
        put(HTMLOptionElement, 'selected')(pick, true); fire(el, new Event('input', { bubbles: true })); fire(el, new Event('change', { bubbles: true })); return {};
      }
      // A group of round buttons, or tiles to press: find the one with these words and say which it is.
      const inside = [...all(el, 'input[type=radio],input[type=checkbox],button,[role=option],[role=radio],option,label,li,a')].slice(0, 200);
      const hit = inside.find(x => low(x instanceof HTMLInputElement ? get(HTMLInputElement, 'value')(x) : textOf(x)) === w || labelsOf(x).some(l => low(textOf(l)) === w));
      if (!hit) return { no: inside.length ? 'option' : 'nolist', has: inside.map(x => (x instanceof HTMLInputElement ? get(HTMLInputElement, 'value')(x) : textOf(x)).trim().slice(0, 40)).filter(Boolean).slice(0, 12) };
      const labels = labelsOf(hit), target = visible(hit) ? hit : labels.find(visible); if (!target) return { no: 'hidden' };
      return spot(target, h => h === target || has(target, h));
    },
  };
})()`;

// ---------- one opened page

class Froze extends Error { constructor(m = 'froze') { super(m); this.froze = true; } }
class Gone extends Error { constructor(m) { super(m); this.gone = true; } }
class No extends Error { }            // a check that did not pass: the message is the sentence
const CUT = '\u0002';                 // in such a sentence: what was seen ends here, and what was expected begins
const FROZE = 'it froze: the page stopped reacting. Look for a loop that never ends.';
const TOO_BUSY = 'it kept the processor of this PC far too busy for a long time and had to be closed. Look for work that runs on several threads and never ends.';
const TOO_BIG = 'it kept using more and more memory and had to be closed. Look for something that grows without end.';

const pages = new Set();
let opened = 0;

const short = (s, n = 80) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const q = (s, n) => '"' + short(s, n) + '"';
const plainError = d => {
  const e = d.exception, text = e ? (e.description ? String(e.description).split('\n')[0] : 'value' in e ? String(e.value) : d.text) : d.text;
  // A script tag of its own starts counting at its place in the file, so this is the line of the file.
  const own = !d.url || d.url.startsWith(HOME) || d.stackTrace?.callFrames?.[0]?.url?.startsWith(HOME);
  return short(String(text).replace(/^Uncaught (\(in promise\) )?/, ''), 260) + (own && d.lineNumber > 0 ? ' (line ' + (d.lineNumber + 1) + ')' : '');
};

class Page {
  constructor(work) {
    this.work = work; this.errors = []; this.asked = new Map(); this.loads = 0; this.eyes = null; this.eyesWait = []; this.closed = false; this.opening = true; this.jar = []; this.said = []; this.saidCalls = 0;
    this.lost = new Promise((_, no) => { this.lose = no; }); this.lost.catch(() => { });
    pages.add(this);
  }
  // Something outside this one file that the page wants. Kept as a sentence part.
  wants(url) {
    if (this.asked.size >= 20) return;
    let u; try { u = new URL(url); } catch { return; }
    if (/^(data|blob|about|devtools|chrome):$/.test(u.protocol)) return;
    if (u.protocol === 'atlas-room:') { if (!/^\/(favicon\.ico|blocked|work\.js)?$/.test(u.pathname)) this.asked.set(url, 'another file, ' + q(decodeURI(u.pathname.slice(1)))); return; }
    this.asked.set(url, u.protocol === 'file:' ? 'a file on this PC, ' + q(url) : q(url, 120));
  }
  serve(req) {
    let u; try { u = new URL(req.url); } catch { return new Response('', { status: 404 }); }
    if (u.pathname === '/blocked') { req.text().then(t => { const r = JSON.parse(t)['csp-report']; this.wants(r['blocked-uri']); }).catch(() => { }); return new Response(null, { status: 204 }); }
    const head = { 'content-security-policy': RULES, 'cache-control': 'no-store', 'x-dns-prefetch-control': 'off', 'x-content-type-options': 'nosniff' };
    if (u.pathname === '/here') return Promise.race([this.came, sleep(3000)]).then(() => new Response(null, { status: 204, headers: head }));
    if (u.pathname === '/jar') return new Response(JSON.stringify(this.jar), { headers: { ...head, 'content-type': 'application/json' } });
    if (u.pathname === '/work.js' && this.work.kind === 'functions') return new Response(this.work.content, { headers: { ...head, 'content-type': 'text/javascript; charset=utf-8' } });
    if (u.pathname !== '/') { this.wants(req.url); return new Response('', { status: 404, headers: head }); }
    if (this.loads++ > MAX_RELOADS) return new Response(null, { status: 204 });
    this.came = new Promise(r => { this.come = r; });
    const body = this.work.kind === 'functions' ? '<!doctype html><meta charset="utf-8"><title>Functions</title><body><script src="/work.js"></script>' : this.work.content;
    return new Response(body, { headers: { ...head, 'content-type': 'text/html; charset=utf-8' } });
  }
  async open() {
    const ses = this.ses = session.fromPartition('room-' + ++opened, { cache: false });   // no "persist:", so it is only ever in memory
    ses.setPermissionRequestHandler((_w, _p, cb) => cb(false)); ses.setPermissionCheckHandler(() => false); ses.setDevicePermissionHandler(() => false);
    ses.setSpellCheckerEnabled(false); ses.on('will-download', e => e.preventDefault());
    ses.on('select-hid-device', (e, _d, cb) => { e.preventDefault(); cb(); }); ses.on('select-serial-port', (e, _l, _w, cb) => { e.preventDefault(); cb(''); }); ses.on('select-usb-device', (e, _d, cb) => { e.preventDefault(); cb(); });
    ses.webRequest.onBeforeRequest((d, cb) => { const ok = /^(atlas-room:\/\/work\/|data:|blob:|about:)/.test(d.url); if (!ok) this.wants(d.url); cb({ cancel: !ok }); });
    const self = this; ses.protocol.handle('atlas-room', r => self.serve(r));
    await ses.setProxy({ mode: 'fixed_servers', proxyRules: 'atlas-nowhere.invalid:1', proxyBypassRules: '<-loopback>' });
    await this.show();
  }
  // Closes the page as a person closes a tab, and opens the file again in a new window with the same session: what it stored is there,
  // what it only had in mind (sessionStorage too) is gone.
  async reopen() {
    const win = this.win, wc = this.wc, shut = new Promise(r => win.once('closed', r));
    await sleep(CLOSE_AFTER_MS); await this.eye('frames'); win.close();                         // the page hears it (beforeunload, pagehide), and cannot hold it up
    await this.hold(shut);
    if (this.closed) throw new Gone('the page is closed.');
    this.eyes = this.wc = this.dbg = null; this.loads = 0; if (!wc.isDestroyed()) wc.close();
    await this.show();
  }
  async show() {
    const ses = this.ses; this.win = new BrowserWindow({
      show: false, width: W, height: H, useContentSize: true, frame: false, enableLargerThanScreen: true, skipTaskbar: true, focusable: false,
      webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false, webviewTag: false, webSecurity: true,
        allowRunningInsecureContent: false, offscreen: true, backgroundThrottling: false, spellcheck: false, disableDialogs: true, navigateOnDragDrop: false, enableWebSQL: false, devTools: true },
    });
    const wc = this.wc = this.win.webContents;
    wc.setAudioMuted(true); wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); wc.setFrameRate(60);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    const stay = (e, url) => { const u = String(url ?? e.url).split(/[?#]/)[0]; if (u !== HOME) { e.preventDefault(); this.wants(url ?? e.url); } };
    wc.on('will-frame-navigate', e => stay(e, e.url)); wc.on('will-navigate', e => stay(e, e.url)); wc.on('will-redirect', e => stay(e, e.url));
    wc.on('did-navigate', () => this.come?.()); wc.on('will-attach-webview', e => e.preventDefault()); wc.on('will-prevent-unload', e => e.preventDefault());
    wc.on('select-bluetooth-device', (e, _l, cb) => { e.preventDefault(); cb(''); }); wc.on('login', e => e.preventDefault());
    wc.on('render-process-gone', (_e, d) => this.wc === wc && this.lose(new Gone(/oom|memory/.test(d.reason) ? TOO_BIG : 'the page crashed.')));
    await this.hold(wc.loadURL('about:blank'), OPEN_MS);
    const d = this.dbg = wc.debugger; d.attach('1.3');
    d.on('message', (_e, m, p) => { if (this.dbg === d) try { this.heard(m, p); } catch { /* not a message we know */ } });
    this.main = (await this.cdp('Page.getFrameTree')).frameTree.frame.id;
    await Promise.all([this.cdp('Runtime.enable'), this.cdp('Page.enable'), this.cdp('Log.enable'), this.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }), this.cdp('Page.setInterceptFileChooserDialog', { enabled: true })]);
    await this.cdp('Runtime.addBinding', { name: 'atlasJar' }); await this.cdp('Runtime.addBinding', { name: 'atlasSaid' }); await this.cdp('Page.addScriptToEvaluateOnNewDocument', { source: COMFORT });
    await this.cdp('Page.addScriptToEvaluateOnNewDocument', { source: EYES, worldName: 'atlas' });
    await this.calm(wc);
    this.pid = wc.getOSProcessId();
    try { os.setPriority(this.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it runs as everything else does */ }      // a page that computes a lot must not slow down the room, or the owner
    if (this.closed) throw new Gone('the page is closed.');
    this.eyes = null; const loaded = new Promise(r => { this.loaded = r; });
    wc.loadURL(HOME).catch(() => { });
    // A page that still answers is only slow. One that no longer answers has frozen.
    const end = Date.now() + OPEN_MOST_MS; let open = false; void loaded.then(() => { open = true; });
    while (!open) {
      if (Date.now() > end) throw new Gone(`it was still opening after ${OPEN_MOST_MS / 1000} seconds.`);
      const alive = d.sendCommand('Runtime.evaluate', { expression: '1' }).catch(() => { });      // the old page may go while it is asked: that is an answer too
      await this.hold(Promise.race([loaded, alive]), OPEN_MS); await this.hold(Promise.race([loaded, sleep(250)]));
    }
    await this.see('ready()');
    await this.calm(wc);
  }
  // A blinking cursor is no change of the page, nor is the ring around a button that was pressed, nor are words marked blue because the mouse was dragged across them. (Chromium takes the second rule only from the page's own side.)
  calm(wc) { return Promise.all([wc.insertCSS('*{caret-color:transparent!important}:is(button,a,input):focus{outline:none!important}', { cssOrigin: 'user' }), wc.insertCSS('*::selection{color:currentcolor!important;background:transparent!important}', { cssOrigin: 'author' })]).catch(() => { }); }
  heard(m, p) {
    if (m === 'Runtime.executionContextCreated') { const c = p.context; if (c.name === 'atlas' && c.auxData?.frameId === this.main) { this.eyes = c.uniqueId; this.said = []; for (const r of this.eyesWait.splice(0)) r(); } }
    else if (m === 'Runtime.executionContextsCleared') this.eyes = null;
    else if (m === 'Runtime.bindingCalled' && p.name === 'atlasJar') this.keepJar(p.payload);
    else if (m === 'Runtime.bindingCalled' && p.name === 'atlasSaid') { if (++this.saidCalls > 2000) { this.lose(new Gone('it kept opening message boxes without end.')); this.close(); } else if (this.said.length < 50) this.said.push(String(p.payload).slice(0, 500)); }
    else if (m === 'Input.dragIntercepted') this.dragged = p.data;
    else if (m === 'Page.loadEventFired') this.loaded?.();
    else if (m === 'Runtime.exceptionThrown') this.error(plainError(p.exceptionDetails));
    else if (m === 'Log.entryAdded' && p.entry.source === 'security') { const u = /^[^']*'([^']+)'[^]*violates the following Content Security Policy/.exec(p.entry.text); if (u) this.wants(u[1]); }
  }
  keepJar(text) {
    let l; try { l = JSON.parse(text); } catch { return; }
    if (!Array.isArray(l) || l.length > 100 || text.length > 500_000 || l.some(c => !Array.isArray(c) || c.length !== 3 || typeof c[0] !== 'string' || typeof c[1] !== 'string' || !(c[2] === null || Number.isFinite(c[2])))) return;
    this.jar = l;
  }
  error(t) { if (this.errors.length < MAX_ERRORS && !this.errors.includes(t)) this.errors.push(t); }
  // Waits for the page, but never longer than ms, and stops at once when the page is lost.
  hold(p, ms = FROZE_MS) { let t; const late = new Promise((_, no) => { t = setTimeout(no, ms, new Froze()); }); p.catch?.(() => { }); return Promise.race([this.lost, p, late]).finally(() => clearTimeout(t)); }
  cdp(m, o, ms) { return this.hold(this.dbg.sendCommand(m, o), ms); }
  async see(call) {
    for (let n = 0; ; n++) {
      if (!this.eyes) await this.hold(new Promise(r => this.eyesWait.push(r)));
      let a; try { a = await this.cdp('Runtime.evaluate', { expression: 'eyes.' + call, uniqueContextId: this.eyes, returnByValue: true, awaitPromise: true }); }
      catch (e) { if (e.froze || e.gone || n > 5) throw e; await sleep(50); continue; }    // the page opened itself again in between
      if (a.exceptionDetails) throw new Error(plainError(a.exceptionDetails));
      return a.result.value;
    }
  }
  eye(name, ...args) { return this.see(name + '(' + args.map(a => JSON.stringify(a)).join(',') + ')'); }
  async shot() { const s = await this.cdp('Page.captureScreenshot', { format: 'png' }); return s.data; }
  async pixels(id) {
    const b = await this.eye('box', id); if (!b || b.width < 1 || b.height < 1) return null;
    const direct = this.closed ? null : await this.hold(this.wc.capturePage(b)).catch(e => { if (e.froze || e.gone) throw e; return null; });
    const i = direct && !direct.isEmpty() ? direct : nativeImage.createFromBuffer(Buffer.from(await this.shot(), 'base64')).crop(b);
    return { w: b.width, h: b.height, px: i.toBitmap() };
  }
  input(e) { if (this.closed) throw new Gone('the page is closed.'); this.wc.sendInputEvent(e); }
  // Real events go another way than our questions, so wait until the page has had them.
  async had(kind, n) { const end = Date.now() + 600; while (await this.eye('count', kind) < n && Date.now() < end) await sleep(5); }
  close() {
    if (this.closed) return; this.closed = true; pages.delete(this); this.lose(new Gone('the page is closed.'));
    try { this.dbg?.detach(); } catch { /* not attached */ }
    try { if (this.wc && !this.wc.isDestroyed()) this.wc.forcefullyCrashRenderer(); } catch { /* already gone */ }   // a page in an endless loop does not close by asking
    try { this.win?.destroy(); } catch { /* already gone */ }
    this.work = { kind: 'page', content: '' }; const s = this.ses; if (s) { s.closeAllConnections().catch(() => { }); s.clearStorageData().catch(() => { }); }
  }
}

// Closes a page that eats memory; leaves altogether when the shared parts of the room do.
// Every picture a page draws comes through the room, 60 a second. They are small to JavaScript and large in truth, so it would let them pile up to gigabytes. Hence the sweeping.
setInterval(() => tell({ t: 'alive' }), 1000).unref();
setInterval(() => {
  if (!pages.size) return;
  sweep(); const all = app.getAppMetrics(), now = Date.now(); let shared = 0;
  // Threads of its own (workers) can keep every core busy while the page itself still answers.
  for (const p of pages) { const used = all.find(m => m.pid === p.pid)?.cpu.cumulativeCPUUsage; if (used === undefined) continue; const w = p.heat; if (!w || w.pid !== p.pid) p.heat = { pid: p.pid, at: now, used, hot: 0 }; else if (now - w.at >= 1000) { w.hot = (used - w.used) / ((now - w.at) / 1000) > CORES ? w.hot + 1 : 0; w.at = now; w.used = used; if (w.hot >= HOT) { p.lose(new Gone(TOO_BUSY)); p.close(); } } }
  for (const m of all) { const mb = m.memory.workingSetSize / 1024; if (m.type !== 'Tab') { shared += mb; continue; } if (mb > PAGE_MB) for (const p of pages) if (p.pid === m.pid) { p.lose(new Gone(TOO_BIG)); p.close(); } }
  if (shared > 2000) app.exit(77);
}, 300).unref();

// ---------- the steps

const KEYS = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', ' ': 'Space', Spacebar: 'Space', Esc: 'Escape', Return: 'Enter', Del: 'Delete' };
const NAMED = new Set(['Left', 'Right', 'Up', 'Down', 'Space', 'Escape', 'Enter', 'Delete', 'Tab', 'Backspace', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Shift', 'Control', 'Alt', ...Array.from({ length: 12 }, (_, i) => 'F' + (i + 1))]);
function keyOf(key) {
  const k = KEYS[key] ?? (/^Key[A-Z]$/.test(key) ? key[3].toLowerCase() : /^Digit\d$/.test(key) ? key[5] : key);
  if (NAMED.has(k)) return { code: k, char: k === 'Space' ? ' ' : k === 'Enter' ? '\r' : null, mods: k === 'Shift' || k === 'Control' || k === 'Alt' ? [k.toLowerCase()] : [] };
  if ([...k].length !== 1) return null;
  return { code: k, char: k, mods: k !== k.toLowerCase() || /[~!@#$%^&*()_+{}|:"<>?]/.test(k) ? ['shift'] : [] };
}
const keyName = k => k === ' ' ? 'Space' : k;
const span = ms => ms % 1000 ? ms + ' milliseconds' : ms === 1000 ? '1 second' : ms / 1000 + ' seconds';
const didWords = s => {
  const times = s.times > 1 ? ' ' + s.times + ' times' : '';
  if (s.do === 'click') return 'pressing ' + (s.says ? q(s.says) + ' in ' : '') + (s.item ? 'item ' + s.item + ' of ' : '') + q(s.on) + times;
  if (s.do === 'type') return s.text === '' ? 'emptying ' + q(s.on) : 'typing ' + q(s.text) + ' in ' + q(s.on);
  if (s.do === 'double') return 'double-clicking ' + q(s.on);
  if (s.do === 'right') return 'pressing ' + q(s.on) + ' with the right mouse button';
  if (s.do === 'drag') return 'dragging ' + q(s.on) + ' to ' + (typeof s.to === 'number' ? s.to + '% of its width' : q(s.to));
  if (s.do === 'reopen') return 'closing the page and opening it again';
  if (s.do === 'choose') return 'choosing ' + q(s.option) + ' in ' + q(s.on);
  if (s.do === 'press') return s.holdMs ? 'holding the key ' + keyName(s.key) + ' down for ' + span(s.holdMs) + times : 'pressing the key ' + keyName(s.key) + times;
  return 'waiting ' + span(s.ms);
};
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const after = did => did.length ? 'After ' + (did.length > 6 ? 'several steps, the last ones ' : '') + list(did.slice(-6)) + ', ' : 'Right after opening, ';
const WHY_NOT = {
  missing: on => 'there is no part called ' + q(on) + ' on the page.',
  noitem: (on, r) => 'there is no item ' + r.item + ' in the part ' + q(on) + '. It has ' + (r.n || 'no') + (r.n === 1 ? ' thing' : ' things') + ' in it. Each must be a child element of its own.',
  nowords: (on, r) => 'nothing in the part ' + q(on) + ' that can be seen has the words ' + q(r.says) + ' on it.',
  hidden: on => 'the part ' + q(on) + ' cannot be seen, so nobody could use it.',
  disabled: on => 'the part ' + q(on) + ' is switched off (disabled), so nobody could use it.',
  covered: (on, r) => 'the part ' + q(on) + ' cannot be pressed: ' + r.by + ' lies on top of it.',
  away: on => 'the part ' + q(on) + ' is outside the page, where nobody can reach it.',
  far: (on, r) => r.at === on ? 'the part ' + q(on) + ' does not fit on the screen, so it cannot be dragged that far.' : 'the parts ' + q(on) + ' and ' + q(r.at) + ' are too far apart to be on the screen together, so one cannot be dragged to the other.',
  dead: on => 'the part ' + q(on) + ' does not react to the mouse.',
  readonly: on => 'the part ' + q(on) + ' cannot be typed in: it is read only.',
  nofield: on => 'the part ' + q(on) + ' is not a field one can type in.',
  list: on => 'the part ' + q(on) + ' is a list to choose from, not a field to type in.',
  nolist: on => 'the part ' + q(on) + ' is not a list to choose from.',
  option: (on, r) => 'the list ' + q(on) + ' has no such choice. It has: ' + list((r.has ?? []).map(x => q(x, 40))) + '.',
  optionoff: on => 'that choice in ' + q(on) + ' is switched off (disabled).',
};

// The first number shown: 1,234.50 and -3 and 12,5 are all read the way a person would.
function firstNumber(s) {
  const m = /(?<![\p{L}\d.,])[-−]?\s?[$€£¥]?\s?(\d[\d,]*(?:\.\d+)?|\.\d+)(e[+-]?\d+)?/iu.exec(s) ?? /(\d[\d,]*(?:\.\d+)?|\.\d+)(e[+-]?\d+)?/i.exec(s);
  if (!m) return null;
  let d = m[1].replace(/,$/, ''); d = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(d) ? d.replace(/,/g, '') : /^\d+,\d+$/.test(d) ? d.replace(',', '.') : d.replace(/,/g, '');
  const n = Number(d + (m[2] ?? '')); return /^[-−]/.test(m[0].trim()) ? -n : n;
}
const plain = s => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
const compare = (is, a, b, near) => is === 'more' ? a > b : is === 'less' ? a < b : Math.abs(a - b) <= near;
const NEED = { equal: '', more: 'more than ', less: 'less than ' };

function differs(a, b) {   // do two pictures of a part differ in a way one could see
  if (!a || !b) return !!a !== !!b;
  if (a.w !== b.w || a.h !== b.h || a.px.length !== b.px.length) return Math.abs(a.w - b.w) > 1 || Math.abs(a.h - b.h) > 1;
  if (a.px.equals(b.px)) return false;
  let n = 0; for (let i = 0; i < a.px.length; i++) if (Math.abs(a.px[i] - b.px[i]) > 24) { if (++n >= 4) return true; i |= 3; }
  return false;
}

function same(got, want) {   // JSON values; the order of keys does not matter
  if (typeof got === 'number' && typeof want === 'number') return got === want || Math.abs(got - want) <= 1e-9 * Math.max(Math.abs(got), Math.abs(want), 1e-300) || (want === 0 && Math.abs(got) <= 1e-9);
  if (Array.isArray(want)) return Array.isArray(got) && got.length === want.length && want.every((x, i) => same(got[i], x));
  if (want && typeof want === 'object') { if (!got || typeof got !== 'object' || Array.isArray(got)) return false; const k = Object.keys(want); return k.length === Object.keys(got).length && k.every(x => Object.hasOwn(got, x) && same(got[x], want[x])); }
  return got === want;
}
const show = v => { const s = JSON.stringify(v); return short(s === undefined ? 'nothing' : s, 160); };
const unmark = v => typeof v === 'string' && v.startsWith('\u0001') ? v.slice(1) : null;
const isGlobal = n => /^[A-Za-z_$][\w$]*$/.test(n) ? `(typeof ${n} === 'undefined' ? undefined : ${n})` : `globalThis[${JSON.stringify(n)}]`;

async function callStep(page, s) {
  const said = s.call + '(' + s.with.map(show).join(', ') + ')';
  const expression = `(async () => { const $f$ = ${isGlobal(s.call)}; if (typeof $f$ !== 'function') return { no: 1 };
    let $v$; try { $v$ = await $f$(...${JSON.stringify(s.with).replace(/</g, '\\u003c')}); } catch (e) { return { threw: String(e && e.message || e).slice(0, 300) }; }
    if ($v$ === undefined) return { nothing: 1 };
    try { return { json: JSON.stringify($v$, (_k, x) => typeof x === 'number' && !Number.isFinite(x) ? '\\u0001' + x : typeof x === 'bigint' ? Number(x) : x) ?? '"\\u0001something that is not plain data"' }; } catch { return { json: '"\\u0001something that is not plain data"' }; } })()`;
  const a = await page.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, timeout: FROZE_MS - 500 }).catch(e => { throw e.gone ? e : new Froze(said); });
  if (a.exceptionDetails) throw /terminated/i.test(JSON.stringify(a.exceptionDetails)) ? new Froze(said) : new No(said + ' could not be tried: ' + plainError(a.exceptionDetails));
  const r = a.result.value ?? {};
  if (r.no) throw new No('There is no function called ' + q(s.call) + '.');
  if (r.threw !== undefined) throw new No(said + ' stopped with an error: ' + q(r.threw, 200) + CUT + '. ' + show(s.gives) + ' was expected.');
  if (r.nothing) { if (s.gives === null) return; throw new No(said + ' gave nothing back' + CUT + ', but ' + show(s.gives) + ' was expected.'); }
  if (typeof r.json !== 'string') { throw new No(said + ' gave no usable answer.'); }
  let got; try { got = JSON.parse(r.json); } catch { throw new No(said + ' gave no usable answer.'); }
  if (!same(got, s.gives)) throw new No(said + ' gave ' + (unmark(got) ?? show(got)) + CUT + ', but ' + show(s.gives) + ' was expected.');
}

async function keyDown(page, k, repeat) { page.input({ type: 'keyDown', keyCode: k.code, modifiers: repeat ? [...k.mods, 'isAutoRepeat'] : k.mods }); if (k.char) page.input({ type: 'char', keyCode: k.char === '\r' ? 'Enter' : k.char, modifiers: k.mods }); }

// Tries again for a moment, the way a person looks twice. try_ gives '' when it is right, or the sentence.
async function patiently(try_, ms = LOOK_MS) { const end = Date.now() + ms; let why; for (; ;) { why = await try_(); if (!why || Date.now() >= end) return why; await sleep(60); } }

async function mouse(page, x, y, button = 'left', clicks = 1) {
  const n = await page.eye('count', 'mouseup');
  page.input({ type: 'mouseMove', x, y });
  for (let clickCount = 1; clickCount <= clicks; clickCount++) { page.input({ type: 'mouseDown', x, y, button, clickCount }); await sleep(20); page.input({ type: 'mouseUp', x, y, button, clickCount }); if (clickCount < clicks) await sleep(60); }
  await page.had('mouseup', n + clicks); await page.eye('frames');
}
// Presses the mouse, moves it in small steps as a hand does, and lets go. When the page makes a drag of the browser out of it
// (draggable="true"), Chromium hands that drag to us instead of to the desktop, and we carry it on: dragover, drop and dragend are real.
async function drag(page, on, p) {
  const ease = 14, at = f => ({ x: p.x + (p.X - p.x) * f, y: p.y + (p.Y - p.y) * f }); let last = at(0), held = null, over = false;
  const send = (type, q, o) => page.cdp('Input.dispatchMouseEvent', { type, x: q.x, y: q.y, button: 'left', ...o });
  const carry = (type, q) => page.cdp('Input.dispatchDragEvent', { type, x: q.x, y: q.y, data: held });
  const move = async q => { last = q; if (!held) { await send('mouseMoved', q, { buttons: 1 }); held = page.dragged; } if (held) { if (!over) { over = true; await carry('dragEnter', q); } await carry('dragOver', q); } await sleep(16); };
  page.dragged = null; await page.cdp('Input.setInterceptDrags', { enabled: true });
  await send('mouseMoved', last, { button: 'none' }); await send('mousePressed', last, { buttons: 1, clickCount: 1 }); await sleep(30);
  for (let i = 1; i <= ease; i++) await move(at(i / ease));
  // A slider of the browser: its handle does not run over the whole width, so go on until it stands there, as a person looking at it does.
  if (p.range && !held) for (let i = 0, turned = false; i < 12; i++) {
    const s = await page.eye('at', on), off = p.want - s.at; if (Math.abs(off) <= Math.max(s.step / 2, 0.002) + 1e-9) break;
    if (!turned && Math.abs(1 - s.at - p.want) < Math.abs(off) - 0.02) { turned = true; await move(p.tall ? { x: last.x, y: 2 * p.mid - last.y } : { x: 2 * p.mid - last.x, y: last.y }); continue; }   // it runs the other way round
    const by = Math.sign(off) * Math.max(0.5, Math.abs(off) * (p.len - 16)) * (turned ? -1 : 1); await move(p.tall ? { x: last.x, y: last.y - by } : { x: last.x + by, y: last.y });
  }
  await page.eye('frames'); await move(last);                          // a moment over the place before letting go
  if (held) await carry('drop', last);
  await send('mouseReleased', last, { buttons: 0, clickCount: 1 }); await page.eye('frames');
}
// off: a switched off part may be pressed. Nothing happens then, as for a person, and the next look says whether that is right.
async function pressOn(page, on, ask, off) { let r; await patiently(async () => { r = await ask(); return r.no; }); if (r.no && !(off && r.no === 'disabled')) throw new No('@' + (WHY_NOT[r.no] ?? WHY_NOT.hidden)(r.no === 'far' ? on : r.at ?? on, r)); return r; }

async function runCheck(page, check) {
  const did = [], base = new Map(), fresh = new Map(); let typed = null, looked = 0;
  const watched = [...new Set(check.steps.filter(s => s.see === 'changed' || s.see === 'moved').map(s => s.on))], moving = new Set(check.steps.filter(s => s.see === 'moved').map(s => s.on));
  // A button is drawn differently while the pointer is on it. The hand goes away first, and what fades gets time to.
  let hand = false;
  const aside = async () => { if (!hand) return; hand = false; page.input({ type: 'mouseLeave', x: 0, y: 0 }); await page.eye('frames'); await sleep(350); };
  const snap = async on => { const look = await page.eye('look', on); if (look?.control) await aside(); return { look, px: await page.pixels(on), at: moving.has(on) ? await page.eye('place', on) : null }; };
  const lookedAt = async on => { fresh.delete(on); if (watched.includes(on)) base.set(on, await snap(on)); };
  // Some pages only work a field out when a person moves on from it. So when a look fails right after typing, move on and look again.
  const look = async (try_, within = 0) => { let why = await patiently(try_, Math.max(LOOK_MS, within)); if (why && within) why = why.replace(/\.$/, '') + ', also after waiting ' + span(within) + '.'; if (why && typed && await page.eye('leave', typed)) { const was = typed; await page.eye('frames'); why = await patiently(try_, 500); await page.eye('back', was); typed = null; } if (why) throw new No('@' + why); };
  try {
    for (const on of watched) base.set(on, await snap(on));
    for (const s of check.steps) {
      if (s.call !== undefined) { await callStep(page, s); looked++; continue; }
      if (s.do) {
        // After reopening, "changed" means: since right before the page was closed. Once something is done there, a wait too, it means: since it was opened again.
        for (const [on, was] of fresh) base.set(on, was);
        fresh.clear();
        if (s.do === 'reopen') {
          page.input({ type: 'mouseLeave', x: 0, y: 0 }); if (typed) await page.eye('leave', typed); typed = null; await page.eye('frames');   // the hand goes to the corner of the window: nothing lights up under it any more
          for (const on of watched) base.set(on, await snap(on));
          await page.reopen(); await page.eye('frames');
          for (const on of watched) fresh.set(on, await snap(on));
        }
        else if (s.do === 'drag') { const p = await pressOn(page, s.on, () => page.eye('pull', s.on, s.to), true); if (!p.no) await drag(page, s.on, p); typed = null; }
        else if (s.do === 'double' || s.do === 'right') { const p = await pressOn(page, s.on, () => page.eye('press', s.on), true); if (!p.no) await mouse(page, p.x, p.y, s.do === 'right' ? 'right' : 'left', s.do === 'right' ? 1 : 2); typed = null; }
        else if (s.do === 'click') for (let i = 0; i < Math.max(1, s.times ?? 1); i++) { const p = await pressOn(page, s.on, () => page.eye('press', s.on, s.item ?? 0, s.says ?? ''), true); if (!p.no) await mouse(page, p.x, p.y); typed = null; }
        else if (s.do === 'type') {
          const kind = await pressOn(page, s.on, async () => { const k = await page.eye('kind', s.on); return k === 'text' || k === 'set' ? { k } : { no: k }; });
          const p = await pressOn(page, s.on, () => page.eye('press', s.on));
          if (kind.k === 'set') { const got = await page.eye('set', s.on, s.text); if (s.text && plain(got) !== plain(s.text)) throw new No('@the part ' + q(s.on) + ' does not take ' + q(s.text) + '.'); }
          else {
            await mouse(page, p.x, p.y); await page.eye('grab', s.on);
            const chars = [...s.text.replace(/\r\n?/g, '\n')], n = await page.eye('count', 'keyup');
            for (const c of chars.length ? chars : ['\b']) { const k = c === '\b' ? { code: 'Backspace', char: null, mods: [] } : c === '\n' ? keyOf('Enter') : c === '\t' ? keyOf(' ') : keyOf(c) ?? { code: c, char: c, mods: [] }; await keyDown(page, k); page.input({ type: 'keyUp', keyCode: k.code, modifiers: k.mods }); }
            await page.had('keyup', n + Math.max(1, chars.length)); typed = s.on;
          }
          await page.eye('frames');
        } else if (s.do === 'choose') { let r; await patiently(async () => { r = await page.eye('choose', s.on, s.option); return r.no; }); if (r.no) throw new No('@' + (WHY_NOT[r.no] ?? WHY_NOT.hidden)(s.on, r)); if (r.x !== undefined) await mouse(page, r.x, r.y); await page.eye('frames'); typed = null; }
        else if (s.do === 'press') {
          const k = keyOf(s.key); if (!k) throw new No('There is no key called ' + q(s.key) + '.');
          for (let i = 0; i < Math.max(1, s.times ?? 1); i++) {
            const n = await page.eye('count', 'keyup'), from = Date.now(), hold = s.holdMs ?? 0; await keyDown(page, k);
            await sleep(Math.max(35, Math.min(hold, 400)));                         // long enough for a game loop to see the key down
            while (Date.now() - from < hold) { await keyDown(page, k, true); await sleep(33); }   // a key held down repeats, as on a real keyboard
            page.input({ type: 'keyUp', keyCode: k.code, modifiers: k.mods }); await page.had('keyup', n + 1); await page.eye('frames');
          }
        } else if (s.do === 'wait') await page.hold(sleep(s.ms), s.ms + FROZE_MS);
        if (!['wait', 'press', 'reopen'].includes(s.do)) hand = true;
        did.push(didWords(s)); continue;
      }
      await page.eye('frames');
      if (s.see === 'text') await look(async () => {
        const l = s.on === undefined ? { text: [await page.eye('page'), ...page.said].join('\n'), visible: true } : await page.eye('look', s.on); if (!l) return WHY_NOT.missing(s.on);
        if (plain(l.text).includes(plain(s.has)) !== !!s.not) return '';
        if (s.on === undefined) return s.not ? 'the page still showed ' + q(s.has) + '.' : 'the page did not show ' + q(s.has) + ' anywhere. It showed ' + (plain(l.text) ? q(l.text, 160) : 'no words') + '.' + (await page.eye('drawn') ? ' Words drawn in a canvas cannot be read here; put them in an element of their own.' : '');
        if (s.not) return 'the part ' + q(s.on) + ' showed ' + q(l.text) + CUT + ', which should not have ' + q(s.has) + ' in it.';
        if (!l.visible) return 'the part ' + q(s.on) + ' could not be seen' + CUT + '. It should show ' + q(s.has) + '.';
        return 'the part ' + q(s.on) + ' showed ' + (plain(l.text) ? q(l.text) : l.canvas ? 'only a picture (words drawn in a canvas cannot be read here; put them in an element of their own)' : 'nothing') + CUT + ', but ' + q(s.has) + ' was expected.';
      }, s.within);
      else if (s.see === 'empty') await look(async () => {
        const l = await page.eye('look', s.on); if (!l) return WHY_NOT.missing(s.on); const bare = !plain(l.text) && !l.kids;
        return bare !== !!s.not ? '' : s.not ? 'the part ' + q(s.on) + ' was empty' + CUT + ', but it should show something.' : 'the part ' + q(s.on) + ' showed ' + (plain(l.text) ? q(l.text) : 'something') + CUT + ', but it should be empty.';
      }, s.within);
      else if (s.see === 'number') await look(async () => {
        const l = await page.eye('look', s.on); if (!l) return WHY_NOT.missing(s.on); const n = firstNumber(l.text);
        if (n !== null && compare(s.is, n, s.than, 0.005 + 1e-9)) return '';
        const need = CUT + ', but ' + NEED[s.is] + s.than + ' was expected.'; if (!l.visible) return 'the part ' + q(s.on) + ' could not be seen' + need;
        return 'the part ' + q(s.on) + ' showed ' + (plain(l.text) ? (n === null ? q(l.text) + ', which has no number in it' : q(l.text)) : l.canvas ? 'only a picture (numbers drawn in a canvas cannot be read here; put them in an element of their own)' : 'nothing') + need;
      }, s.within);
      else if (s.see === 'count') await look(async () => {
        const l = await page.eye('look', s.on); if (!l) return WHY_NOT.missing(s.on); if (compare(s.is, l.kids, s.than, 0)) return '';
        return 'the part ' + q(s.on) + ' had ' + l.kids + (l.kids === 1 ? ' thing' : ' things') + ' in it' + CUT + ', but ' + NEED[s.is] + s.than + ' was expected.';
      }, s.within);
      else if (s.see === 'changed') {
        const was = base.get(s.on) ?? { look: null, px: null };
        if (s.not) await sleep(250);                                                 // give it the chance to change
        const now = async () => {
          const l = await page.eye('look', s.on); if (!l && !was.look) return null; if (!l || !was.look) return true;
          if (l.text !== was.look.text || l.visible !== was.look.visible || l.kids !== was.look.kids) return true;
          if (s.not && l.leaf && plain(l.text)) return false;                        // words only: a button that lights up under the mouse has not changed
          if (l.control) await aside();
          return differs(was.px, await page.pixels(s.on));
        };
        const said = was.look && plain(was.look.text) && !was.look.canvas ? q(was.look.text) : '';
        if (s.not) { const c = await now(); if (c === null) throw new No('@' + WHY_NOT.missing(s.on)); if (c) { const l = await page.eye('look', s.on); throw new No('@the part ' + q(s.on) + ' changed' + (l && plain(l.text) !== plain(was.look?.text ?? '') ? ' from ' + (said || 'nothing') + ' to ' + (plain(l.text) ? q(l.text) : 'nothing') : '') + CUT + ', but it should have stayed the same.'); } }
        else await look(async () => { const c = await now(); return c === null ? WHY_NOT.missing(s.on) : c ? '' : 'the part ' + q(s.on) + (said ? ' still showed ' + said + '.' : ' still looked the same.'); });
      } else if (s.see === 'moved') {
        const from = base.get(s.on)?.at; if (s.not) await sleep(250);
        const gone = async () => { const at = await page.eye('place', s.on); if (!at || !from) return null; const x = at.x - from.x, y = at.y - from.y; return s.way ? { left: -x, right: x, up: -y, down: y }[s.way] >= 2 : Math.hypot(x, y) >= 2; };
        const way = s.way ? ' ' + s.way : '';
        if (s.not) { const g = await gone(); if (g === null) throw new No('@' + WHY_NOT[await page.eye('look', s.on) ? 'hidden' : 'missing'](s.on)); if (g) throw new No('@the part ' + q(s.on) + ' moved' + way + CUT + ', but it should have stayed where it was.'); }
        else await look(async () => { const g = await gone(); return g === null ? WHY_NOT[await page.eye('look', s.on) ? 'hidden' : 'missing'](s.on) : g ? '' : 'the part ' + q(s.on) + ' did not move' + way + '.'; });
      } else throw new No('This check has a step the test room does not know.');
      if (s.on !== undefined) await lookedAt(s.on);
      looked++;
    }
    return { ok: true };
  } catch (e) {
    const at = did.length + looked, doing = check.steps[at], sofar = doing?.do ? [...did, didWords(doing)] : did;
    if (e.froze) return { ok: false, froze: true, why: e.message !== 'froze' ? e.message + ' never came back: it froze. Look for a loop that never ends.' : after(sofar) + FROZE };
    if (e.gone) return { ok: false, why: after(sofar) + e.message };
    const err = page.errors[0], no = await page.eye('refused').catch(() => null);   // the browser itself stops a form with a field it finds wrong, and says so only in a small balloon
    const also = (no ? ' The browser did not accept what was in ' + q(no.on) + ' and stopped the form: ' + q(no.says, 160) + '.' : '') + (err ? ' The page also reported an error: ' + q(err, 200) + '.' : '');
    if (!(e instanceof No)) return { ok: false, why: after(did) + 'this could not be tried: ' + short(e.message, 160) };
    const saw = e.message.split(CUT)[0].replace(/^@/, ''), m = e.message.replaceAll(CUT, ''); return { ok: false, at, saw: short(saw, 300), why: short((m[0] === '@' ? after(did) + m.slice(1) : m) + also, 900) };
  }
}

// ---------- the basics

async function runBasics(page, job, openFailed) {
  const fn = job.work.kind === 'functions', out = {}; let picture;
  const set = (id, why) => { out[id] = why ? { id, ok: false, why } : { id, ok: true }; };
  let lost = openFailed;
  if (!lost) try {
    const partIds = job.names.filter(n => n.is !== 'function' && !fn).map(n => n.name), fns = job.names.filter(n => fn || n.is === 'function').map(n => n.name);
    let missing = [], blank = !fn; const from = Date.now();
    for (; ;) {
      const there = partIds.length ? await page.eye('there', partIds) : []; missing = partIds.filter(p => !there.includes(p));
      if (fns.length) { const a = await page.cdp('Runtime.evaluate', { expression: '[' + fns.map(n => `(() => { try { return typeof ${isGlobal(n)} === 'function' } catch { return false } })()`).join(',') + ']', returnByValue: true }); fns.forEach((n, i) => { if (a.result?.value?.[i] !== true) missing.push(n); }); }
      if (blank) blank = isBlank(await page.shot());
      const past = Date.now() - from; if (past > 1500 || (past > (fn ? 150 : 400) && !missing.length && !blank)) break; await sleep(100);
    }
    set('named', missing.length ? (missing.length === 1 ? 'The part ' : 'These parts are missing: ') + list(missing.map(m => q(m))) + (missing.length === 1 ? ' is missing' : '') + (fn ? '. Each must be a function at the top level of the file.' : '. Each needs an element with exactly that id.') : '');
    if (!fn) set('shows', blank ? 'The page stayed empty after opening.' : '');
    await page.eye('frames'); if (job.picture) picture = await page.shot();
  } catch (e) { lost = e; }
  const errs = page.errors;
  set('opens', errs.length ? 'An error came up while opening it: ' + q(errs[0], 260) + (errs.length > 1 ? ', and ' + (errs.length - 1) + ' more.' : '.') : lost && !lost.froze ? 'While opening, ' + (lost.message || 'it closed.') : '');
  set('answers', lost ? (lost.froze ? 'While opening, ' + FROZE : 'While opening, ' + lost.message) : '');
  const asked = [...page.asked.values()];
  set('alone', asked.length ? 'It asks for ' + list(asked.slice(0, 4)) + (asked.length > 4 ? ' and ' + (asked.length - 4) + ' more' : '') + '. Everything must be inside the one file.' : '');
  if (!out.named) set('named', 'This could not be looked at, because it did not open properly.');
  if (!fn && !out.shows) set('shows', 'Nothing could be seen, because it did not open properly.');
  return { basics: ['opens', ...(fn ? [] : ['shows']), 'answers', 'alone', 'named'].map(k => out[k]), errors: errs, picture, lost: lost ? (lost.froze ? 'froze' : 'closed') : '' };
}
function isBlank(png) {   // one flat colour from corner to corner
  const px = nativeImage.createFromBuffer(Buffer.from(png, 'base64')).toBitmap(); let n = 0;
  for (let i = 4; i < px.length; i += 4) if (Math.abs(px[i] - px[0]) + Math.abs(px[i + 1] - px[1]) + Math.abs(px[i + 2] - px[2]) > 12 && ++n > 12) return false;
  return true;
}

// ---------- jobs

const jobs = new Map();
async function runJob(job) {
  const todo = [...(job.basics ? [-1] : []), ...job.checks.map((_, i) => i)]; let dead = '';   // dead: it does not even open, so nothing else can be tried
  const one = async i => {
    const n = i < 0 ? -1 : job.checks[i].n; tell({ t: 'began', id: job.id, n });
    if (dead) { tell({ t: 'done', id: job.id, n, marked: { ok: false, why: dead }, errors: [] }); return; }
    const page = new Page(job.work); job.pages.add(page);
    try {
      let failed = null; try { await page.open(); } catch (e) { failed = e; }
      if (job.stopped) return;
      if (i < 0) { const r = await runBasics(page, job, failed); if (r.lost) dead = 'It ' + (r.lost === 'froze' ? 'froze' : 'had to be closed') + ' while opening, so this could not be tried.'; tell({ t: 'done', id: job.id, n, ...r }); return; }
      const m = failed ? { ok: false, froze: !!failed.froze, why: failed.froze ? 'While opening, ' + FROZE : 'While opening, ' + (failed.gone ? failed.message : 'something went wrong: ' + short(failed.message)) } : await runCheck(page, job.checks[i].check);
      if (!job.stopped) tell({ t: 'done', id: job.id, n, marked: { ok: m.ok, ...(m.why ? { why: m.why } : {}), ...(m.saw ? { at: m.at, saw: m.saw } : {}) }, froze: !!m.froze, errors: page.errors, asked: [...page.asked.values()] });
    } finally { page.close(); job.pages.delete(page); }
  };
  const lane = async () => { while (todo.length && !job.stopped) await one(todo.shift()); };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(8, job.atOnce)) }, lane));
  jobs.delete(job.id); if (!job.stopped) tell({ t: 'end', id: job.id });
}
process.on('message', m => {
  if (m?.t === 'job') { const job = { ...m, pages: new Set(), stopped: false }; jobs.set(m.id, job); ready.then(() => runJob(job)).catch(e => { tell({ t: 'broke', id: m.id, why: short(e?.message, 200) }); }); }
  else if (m?.t === 'stop') { const j = jobs.get(m.id); if (j) { j.stopped = true; for (const p of j.pages) p.close(); jobs.delete(m.id); } }
  else if (m?.t === 'end') app.exit(0);
});

// Before saying hello the room tries itself once: opens a page, presses a button, reads the answer, and sees that the sandbox is on.
async function tryItself() {
  const page = new Page({ kind: 'page', content: '<!doctype html><button id="go" onclick="this.textContent=\'yes\'">no</button>' });
  try {
    await page.hold(page.open(), 15000);
    if (process.platform === 'linux') { const s = /Seccomp:\s*(\d)/.exec(fs.readFileSync('/proc/' + page.pid + '/status', 'utf8')); if (s?.[1] !== '2') return 'the sandbox of the browser part is not on.'; }
    else if (app.getAppMetrics().find(m => m.pid === page.pid)?.sandboxed === false) return 'the sandbox of the browser part is not on.';
    const r = await runCheck(page, { steps: [{ do: 'click', on: 'go' }, { see: 'text', on: 'go', has: 'yes' }] });
    return r.ok ? '' : 'its own trial page did not work: ' + r.why;
  } catch (e) { return 'its own trial page did not open (' + (e.froze ? 'no answer' : short(e.message)) + ').'; }
  finally { page.close(); }
}
const ready = app.whenReady().then(async () => {
  const why = await tryItself();
  if (why) { tell({ t: 'cannot', why }); await sleep(200); app.exit(3); return; }
  tell({ t: 'hello', room: 'Atlas test room 1, Chromium ' + process.versions.chrome.split('.')[0], cores: os.availableParallelism() });
});
