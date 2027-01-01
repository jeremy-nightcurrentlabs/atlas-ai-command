// The closed room: opens one web page out of sight, presses its keys and buttons, and says what happened.
//
// It is this same app, started a second time by the core (src/core/try-page.ts) with "--try-page". What keeps it closed:
//   - no internet: every request that is not for a file of the page itself is refused, names are never looked up;
//     The one exception is ATLAS_TRY_SITE (src/core/parts/browser.ts), which opens an address instead of a file:
//       "here": a server the core just started for this trial, on its own ports of this PC, and nothing else;
//       "web":  a website the owner said yes to, and what it loads. Never this PC, the home network or another site;
//   - no files: it asks the core for each file by name, and the core applies the rules of the workspace;
//   - the page runs in the browser's own sandbox, with no bridge to this program, and is gone when the trial ends.
// It draws without the graphics card, so a loaded model keeps all of its memory.
const { app, BrowserWindow, protocol, session } = require('electron');

const net = require('node:net');

const SITE = process.env.ATLAS_TRY_SITE || '';
const HOME = 'atlas-try://page/';
const WIDE = 1100, HIGH = 800;
const SETTLE = 300, ONE_STEP = 8000, MOST_SAID = 30;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const send = m => { try { process.send(m); } catch { app.exit(1); } };

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('enable-unsafe-swiftshader');       // 3D pages still draw, on the processor
if (SITE !== 'web') app.commandLine.appendSwitch('host-resolver-rules', SITE ? 'MAP * ~NOTFOUND, EXCLUDE localhost' : 'MAP * ~NOTFOUND');
if (SITE) { app.commandLine.appendSwitch('disable-quic'); app.commandLine.appendSwitch('disable-blink-features', 'WebTransport'); }
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
if (process.env.ATLAS_TRY_DIR) app.setPath('userData', process.env.ATLAS_TRY_DIR);
if (app.dock) app.dock.hide();
protocol.registerSchemesAsPrivileged([{ scheme: 'atlas-try', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
process.on('disconnect', () => app.exit(0));                     // the core is gone: so is this
app.on('window-all-closed', () => {});

// ---------- files, by asking the core
const asked = new Map(); let nextFile = 1, job = null;
process.on('message', m => {
  if (m && m.type === 'file') { const done = asked.get(m.id); asked.delete(m.id); if (done) done(m); }
  if (m && m.type === 'open' && !job) { job = m; app.whenReady().then(() => trial(m)).then(r => send({ type: 'done', ...r }), e => send({ type: 'failed', why: String((e && e.message) || e).slice(0, 300) })); }
});
const file = path => new Promise(done => { const id = nextFile++; asked.set(id, done); send({ type: 'file', id, path }); });

// ---------- what runs inside the page

// Before the page's own scripts: message boxes would stop everything, so they are answered at once and noted.
const FIRST = `(() => { const say = (k, t) => { try { atlasTrySays(JSON.stringify([k, String(t ?? '').slice(0, 300)])); } catch {} };
  window.alert = t => say('alert', t); window.confirm = t => (say('confirm', t), true); window.prompt = (t, d) => (say('prompt', t), d ?? ''); window.print = () => {};
  // Sound: which notes were started, until when, and whether anything really comes out. A listener stands beside every way out.
  const S = [], out = new Map(), own = Symbol(), firsts = new WeakMap(), AN = window.AudioNode?.prototype; if (!AN) return;
  const ear = c => { let e = out.get(c); if (!e) { e = c.createAnalyser(); e.fftSize = 16384; e[own] = true; out.set(c, e); } return e; };
  const live = c => !(window.OfflineAudioContext && c instanceof OfflineAudioContext);
  const { connect, disconnect } = AN;
  AN.connect = function (to, ...a) { const r = connect.call(this, to, ...a); try { if (live(this.context) && to === this.context.destination) connect.call(this, ear(this.context)); } catch {} return r; };
  AN.disconnect = function (...a) { const r = disconnect.apply(this, a); try { if (a[0] === this.context.destination && out.has(this.context)) disconnect.call(this, ear(this.context)); } catch {} return r; };
  const set = AudioParam.prototype.setValueAtTime; AudioParam.prototype.setValueAtTime = function (v, t) { if (!firsts.has(this)) firsts.set(this, v); return set.call(this, v, t); };
  for (const K of ['AudioScheduledSourceNode', 'AudioBufferSourceNode']) { const P = window[K]?.prototype; if (!P) continue;
    if (Object.hasOwn(P, 'start')) { const start = P.start; P.start = function (when = 0, ...a) { window.__atlasClock?.tie(); const r = start.call(this, when, ...a); try { if (live(this.context) && S.length < 5000) { const at = Math.max(when, this.context.currentTime), n = { node: this, c: this.context, at, end: this.buffer && !this.loop ? at + (a[1] ?? this.buffer.duration) / (this.playbackRate.value || 1) : Infinity, hz: this.frequency ? firsts.get(this.frequency) ?? this.frequency.value : 0 }; S.push(n); this.addEventListener('ended', () => { n.end = Math.min(n.end, n.c.currentTime); }); } } catch {} return r; }; }
    if (Object.hasOwn(P, 'stop')) { const stop = P.stop; P.stop = function (when = 0) { const r = stop.call(this, when); try { const n = S.findLast(n => n.node === this); if (n) { const e = Math.max(when, this.context.currentTime); n.plan ??= e; if (n.end > this.context.currentTime) n.end = e; } } catch {} return r; }; } }
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], name = hz => { const m = Math.round(12 * Math.log2(hz / 440)) + 69; return m > 0 && m < 128 ? names[m % 12] + (Math.floor(m / 12) - 1) : '?'; };
  Object.defineProperty(window, '__atlasSound', { enumerable: false, value: () => {
    const media = [...document.querySelectorAll('audio,video')].filter(e => !e.paused && !e.ended && !e.muted && e.volume > 0).length;
    if (!S.length && !out.size && !media) return null;
    let peak = 0; for (const [c, e] of out) { if (c.state !== 'running') continue; const b = new Float32Array(e.fftSize); e.getFloatTimeDomainData(b); for (const v of b) peak = Math.max(peak, Math.abs(v)); }
    // Sources that start together are one note: a tone is often made of several.
    const groups = l => { const g = []; for (const n of l.sort((a, b) => a.at - b.at)) { const p = g.at(-1); if (p && p.c === n.c && n.at - p.at < 0.02) { if (n.hz && (!p.hz || n.hz < p.hz)) p.hz = n.hz; p.end = Math.max(p.end, n.end); p.plan = Math.max(p.plan, n.plan ?? n.end); } else g.push({ c: n.c, at: n.at, end: n.end, plan: n.plan ?? n.end, hz: n.hz }); } return g; };
    const real = S.filter(n => n.end > n.at + 0.001 && n.c.state !== 'closed'), t = n => n.c.currentTime;
    return { heard: peak > 0.001 || media > 0, now: groups(real.filter(n => n.at <= t(n) && n.end > t(n))).length, later: groups(real.filter(n => n.at > t(n))).length, held: [...out.keys()].some(c => c.state === 'suspended'),
      notes: groups(S.filter(n => n.hz)).slice(0, 120).map(n => name(n.hz) + (n.plan > n.at && n.plan - n.at < 60 ? ' ' + (Math.round((n.plan - n.at) * 100) / 100) + 's' : '')) }; } }); })()`;

// The page's clock. While Atlas looks, a game went on: "press ArrowUp, wait 1000" had passed three seconds in it, a right check failed, and
// a model repaired what worked for half an hour. So the page's time stands still while it is looked at, and runs exactly as long as a step says.
// Timers, drawing, dates and the moving parts of a style sheet all go by it. Once sound was started it runs like any clock, because sound cannot wait.
const CLOCK = `(() => { if (window.top !== window) return; const P = Performance.prototype, real = P.now, D = Date, raf = window.requestAnimationFrame.bind(window), set = window.setTimeout.bind(window), clear = window.clearTimeout.bind(window);
  const birth = D.now() - real.call(performance); let gone = 0, since = real.call(performance), going = true, until = Infinity, done = null, frames = 0, ids = 1, wake = null, asked = false, tied = false; const timers = new Map(), draws = new Map(), slow = new Map();
  const now = () => { const t = gone + real.call(performance) - since; return !going ? gone : tied ? t : Math.min(until, t); };
  P.now = function () { return now(); };
  window.Date = new Proxy(D, { construct: (t, a, n) => Reflect.construct(t, a.length ? a : [birth + now()], n), apply: () => new D(birth + now()).toString(), get: (t, k) => (k === 'now' ? () => Math.floor(birth + now()) : Reflect.get(t, k)) });
  const next = () => { let n = null; for (const t of timers.values()) if (!n || t.due < n.due || (t.due === n.due && t.id < n.id)) n = t; return n; };
  const plan = () => { clear(wake); wake = null; if (!going) return; const n = next(); if (n) wake = set(tick, Math.max(0, n.due - now())); };
  const tick = () => { if (!going) return; const n = next(); if (n && n.due <= now()) { if (n.every === null) timers.delete(n.id); else n.due = Math.max(n.due + Math.max(4, n.every), now() - 1000); plan(); if (typeof n.f === 'function') n.f.apply(window, n.args); else (0, eval)(String(n.f)); } else plan(); };
  const add = (f, ms, every, args) => { const id = ids++; ms = Math.max(0, Number(ms) || 0); timers.set(id, { id, f, args, due: now() + ms, every: every ? ms : null }); plan(); return id; }, drop = id => { timers.delete(Number(id)); };
  window.setTimeout = (f, ms, ...a) => add(f, ms, false, a); window.setInterval = (f, ms, ...a) => add(f, ms, true, a); window.clearTimeout = drop; window.clearInterval = drop;
  const frame = () => { asked = false; if (!going) return; frames++; const l = [...draws]; draws.clear(); const t = now(); for (const [, f] of l) queueMicrotask(() => { f(t); }); queueMicrotask(end); };
  const draw = () => { if (!asked && going) { asked = true; raf(frame); } };
  window.requestAnimationFrame = f => { const id = ids++; draws.set(id, f); draw(); return id; }; window.cancelAnimationFrame = id => { draws.delete(id); };
  // What a style sheet moves.
  const moves = () => document.getAnimations?.().filter(a => a.playState === 'running') ?? [];
  const still = () => { for (const a of moves()) if (a.playbackRate) { slow.set(a, a.playbackRate); a.playbackRate = 0; } }, again = () => { for (const [a, r] of slow) try { a.playbackRate = r; } catch {} slow.clear(); };
  const stop = () => { gone = now(); going = false; clear(wake); still(); }, go = () => { if (going) return; since = real.call(performance); going = true; again(); plan(); if (draws.size) draw(); };
  // It ends when the time is up and what was due in it is done, with at least two pictures drawn.
  const end = () => { if (!done) return; if (now() < until || frames < 2 || next()?.due <= until) return void (draws.size ? draw() : set(() => { if (done && going) { frames++; try { tick(); } finally { end(); } } }, Math.max(1, Math.min(16, until - now())))); const d = done; done = null; if (!tied) stop(); until = Infinity; d(); };
  const self = { stop: () => { if (!tied) stop(); }, go, tie: () => { if (tied) return; gone = now(); since = real.call(performance); tied = true; go(); }, real: () => real.call(performance), run: ms => new Promise(ok => { go(); gone = now(); since = real.call(performance); until = gone + ms; frames = 0; done = ok; draw(); end(); }),
    /** Nothing is on its way: the page looks the same until somebody does something. soon: how long until the last thing that comes once and within ms. */
    idle: () => !tied && !draws.size && !timers.size && !moves().length && !slow.size && !document.querySelector('video,marquee,iframe,embed,object'),
    soon: ms => { const t = gone; if (tied || draws.size) return 0; let last = 0; for (const n of timers.values()) if (n.every !== null) return 0; else if (n.due - t <= ms) last = Math.max(last, n.due - t); return last; },
    drawn: () => new Promise(ok => raf(() => raf(ok))) };
  Object.defineProperty(window, '__atlasClock', { enumerable: false, value: self }); })()`;

// Can what is there to be clicked really be hit? A bulb that sits behind another looks fine in a picture, and nobody notices.
// It is asked twice, about a second apart, and once more right after when something was found. Only what lies under the same thing
// each time, in the same place, counts: a snowflake passing by does not, nor one that happens to be back where it was. A false alarm sends a model off to repair what works, so whatever is in doubt is left out.
const HITS = `(() => {
  const clock = () => (window.__atlasClock ? window.__atlasClock.real() : performance.now()), heard = new WeakMap(), KINDS = ['click', 'pointerdown', 'mousedown'], { addEventListener } = EventTarget.prototype; const past = [];
  EventTarget.prototype.addEventListener = function (k, f, ...a) { try { if (f && KINDS.includes(k) && this instanceof Element) { if (!heard.has(this)) heard.set(this, new Set()); heard.get(this).add(f); } } catch {} return addEventListener.call(this, k, f, ...a); };
  const does = e => [...(heard.get(e) ?? []), ...KINDS.map(k => e['on' + k]).filter(Boolean), ...(e.getAttribute('onclick') ? [e.getAttribute('onclick')] : [])];
  const kind = e => e.localName + (e.classList[0] ? '.' + e.classList[0] : '');
  const name = e => { const k = kind(e), all = e.id ? [] : [...document.querySelectorAll(e.localName + (e.classList[0] ? '.' + CSS.escape(e.classList[0]) : ''))], w = (e.innerText || e.getAttribute('aria-label') || (e.type !== 'password' && e.value) || e.textContent || e.title || '').toString().split(/[^!-\uFFFF]+/).join(' ').trim();
    return (e.id ? e.localName + '#' + e.id : k).slice(0, 60) + (w && !/^(select|style|script)$/.test(e.localName) ? ' "' + w.slice(0, 30) + '"' : '') + (all.length > 1 ? ' number ' + (all.indexOf(e) + 1) : ''); };
  const clear = c => c === 'none' || c === 'transparent' || /^rgba.*, 0[)]$/.test(c) || /[/] 0[)]$/.test(c);
  // Nothing of it can be seen: such a cover that listens itself is there to make a small thing easier to hit. What a canvas shows is not known.
  const blank = e => !e.checkVisibility({ opacityProperty: true }) || e.localName === 'canvas' || (!e.textContent.trim() && [e, ...[...e.querySelectorAll('*')].slice(0, 30)].every(x => { if (/^(img|video|canvas|input|select|textarea|use|image|iframe)$/.test(x.localName)) return false; const s = getComputedStyle(x);
    return x instanceof SVGElement ? x.localName === 'g' || x.localName === 'svg' || ((clear(s.fill) || s.fillOpacity === '0') && (clear(s.stroke) || s.strokeOpacity === '0')) : clear(s.backgroundColor) && s.backgroundImage === 'none' && s.boxShadow === 'none' && !parseFloat(s.borderTopWidth); }));
  const measure = ms => {
    const until = clock() + ms, all = document.querySelectorAll('body *'), page = innerWidth * innerHeight, acts = new Map(), under = new Map(); let of = 0;
    if (all.length > 6000) return null;
    const box = e => e.getBoundingClientRect(), area = e => { const r = box(e); return r.width * r.height; }, mid = e => { const r = box(e); return [r.left + r.width / 2, r.top + r.height / 2]; };
    // What can be clicked, and how that is known: by its nature, by a listener of its own, or only by the hand the mouse turns into.
    for (const e of all) { if (clock() > until) return 'late';
      if (e.matches('button,a[href],[role=button],input,select,textarea,label,summary')) { if (!e.disabled && e.type !== 'hidden') acts.set(e, 'nature'); }
      else if (does(e).length) acts.set(e, 'listens'); else if (getComputedStyle(e).cursor === 'pointer' && getComputedStyle(e.parentElement).cursor !== 'pointer') acts.set(e, 'hand'); }
    const above = (e, ok) => { for (let p = e.parentElement; p; p = p.parentElement) if (acts.has(p) && ok(p)) return p; return null; };
    for (const [e, how] of acts) { if (clock() > until) return 'late';
      const r = box(e), [x, y] = mid(e), size = r.width * r.height;
      if (r.width < 2 || r.height < 2 || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (how !== 'nature' && size > page / 4) continue;                                        // a whole board that listens for its squares
      if (how === 'hand' && above(e, p => area(p) < size * 8)) continue;                        // a part of a thing that is asked itself
      if (e.localName === 'label' && acts.has(e.control) && e.control.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const h = document.elementFromPoint(x, y), tag = h?.closest('label'); if (!h) continue;
      if (e.contains(h) || h.contains(e) || (tag && (tag.control === e || tag === e.closest('label'))) || (e.localName === 'label' && e.control?.contains(h))) { of++; continue; }
      // Is it there at all, further down? If not, its middle is a hole, is cut off or lets clicks through, and nothing lies over it.
      const pile = document.elementsFromPoint(x, y); if (!pile.some(p => e.contains(p))) continue;
      of++; let own = null, layer = null;
      for (let p = h; p && !p.contains(e); p = p.parentElement) { if (!own && acts.has(p)) own = p; if (pile.includes(p) && area(p) > page / 5) layer = p; }
      const by = own ?? h, other = kind(by) !== kind(e), [bx, by2] = mid(by), near = Math.hypot(bx - x, by2 - y) < 3;
      if (own && (other || near) && blank(own)) continue;
      if (other && (does(by).some(f => does(e).includes(f)) || Object.entries(by.dataset).some(([k, v]) => v && e.dataset[k] === v) || (how === 'hand' && above(e, p => p.contains(h) && area(p) <= page / 4)))) continue;     // both lead to the same place
      const c = layer ?? by, [cx, cy] = mid(c); under.set(e, { c, dx: cx - x, dy: cy - y, layer: !!layer, big: other && area(c) > size * 4 }); }
    return { of, under };
  };
  Object.defineProperty(window, '__atlasHits', { enumerable: false, value: (ms = 30) => { try {
    const now = measure(ms); if (now === 'late') return now; if (!now) { past.length = 0; return null; } past.push(now); if (past.length < 2) return null;
    let l = [...now.under].filter(([e, a]) => past.every(was => { const b = was.under.get(e); return b && b.c === a.c && Math.hypot(a.dx - b.dx, a.dy - b.dy) < 2; }));
    l = l.filter(([e, a]) => !l.some(([f, b]) => f !== e && f.contains(e) && b.c === a.c));
    // One large thing over many others is a start screen, a dialog or an open menu, and may be meant: it is named once, not what is under it.
    const per = new Map(); for (const [, a] of l) if (a.layer || a.big) per.set(a.c, (per.get(a.c) ?? 0) + 1);
    const over = [...per].filter(([c, n]) => n > 3 || c.getBoundingClientRect().width * c.getBoundingClientRect().height > innerWidth * innerHeight / 2).sort((a, b) => b[1] - a[1])[0];
    l = l.filter(([, a]) => !a.layer && !(per.get(a.c) > 3)); if (!l.length && !over) return null;
    return { of: now.of, count: l.length, some: l.slice(0, 3).map(([e, a]) => [name(e), name(a.c)]), ...(over ? { over: { what: name(over[0]), things: over[1] } } : {}) };
  } catch { return null; } } }); })()`;

// The page as text, each word about where it stands on the screen, so that a board or a table can be read as one.
const LOOK = `(() => {
  const W = 100, unit = innerWidth / W, bits = [], marks = [], root = document.body; if (!root) return { text: '', marks, more: false, buttons: [], canvas: 0 };
  const seen = e => !e.checkVisibility || e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const add = (r, s) => { s = s.replace(/\\s+/g, ' ').trim(); if (s && r && r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth) bits.push({ x: r.left, y: r.top + Math.min(r.height, 30) / 2, s: s.slice(0, 400) }); };
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n, tries = 0;
  while ((n = walk.nextNode()) && bits.length < 800 && tries++ < 20000) { const p = n.parentElement; if (!n.data.trim() || !p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TEXTAREA)$/.test(p.tagName) || !seen(p)) continue;
    const g = document.createRange(); g.selectNodeContents(n); const rs = g.getClientRects(); add(rs[0], n.data); for (const r of [...rs].slice(0, 40)) marks.push([r.left, r.top, r.width, r.height]); }
  for (const e of [...document.querySelectorAll('input,textarea,select')].slice(0, 100)) if (seen(e) && e.type !== 'hidden') { const r = e.getBoundingClientRect(); if (!/^(checkbox|radio|range|color)$/.test(e.type)) marks.push([r.left, r.top, r.width, r.height]); add(r,
    e.tagName === 'SELECT' ? '[' + (e.selectedOptions[0]?.text ?? '') + ']' : /^(checkbox|radio)$/.test(e.type) ? (e.checked ? '[x]' : '[ ]') : /^(button|submit|reset)$/.test(e.type) ? e.value : '[' + (e.value || e.placeholder || '') + ']'); }
  // The outline of what has the focus is not a change either; nor is a button that grew with its new words.
  const f = document.activeElement; if (f && f !== root) { const r = f.getBoundingClientRect(); for (const x of [r.left, r.right]) marks.push([x - 4, r.top - 4, 8, r.height + 8]); for (const y of [r.top, r.bottom]) marks.push([r.left - 4, y - 4, r.width + 8, 8]); }
  const labels = [...document.querySelectorAll('button,[role=button]')].slice(0, 200).filter(seen).map(e => { const r = e.getBoundingClientRect(); return [r.left - 2, r.top - 2, r.width + 4, r.height + 4, e.innerText || '']; });
  // Buttons with words on them, sliders and boxes to tick: that these look pressed is not yet what the person wanted. A square of a game has no words, and counts.
  const pad = 6, controls = [...document.querySelectorAll('button,[role=button],input[type=range],input[type=checkbox],input[type=radio],input[type=button],input[type=submit]')].slice(0, 200).filter(e => seen(e) && (/^(range|checkbox|radio)$/.test(e.type) || /[\\p{L}\\p{N}][^]*[\\p{L}\\p{N}]|[\u25B6\u25A0\u23F8\u23F9]/u.test(e.innerText || (e.tagName === 'INPUT' ? e.value : '')))).map(e => { const r = e.getBoundingClientRect(); return [r.left - pad, r.top - pad, r.width + 2 * pad, r.height + 2 * pad]; }).filter(r => r[2] * r[3] < innerWidth * innerHeight * 0.04);
  bits.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = []; for (const b of bits) { const last = rows.at(-1); if (last && b.y - last.y < 10) last.l.push(b); else rows.push({ y: b.y, l: [b] }); }
  let text = rows.map(r => { let s = ''; for (const b of r.l.sort((a, b) => a.x - b.x)) { const at = Math.max(0, Math.round(b.x / unit)); s = s ? s + ' '.repeat(Math.max(1, at - s.length)) + b.s : ' '.repeat(at) + b.s; } return s; }).join('\\n');
  const lead = Math.min(...text.split('\\n').map(l => l.length - l.trimStart().length)); if (lead > 0 && isFinite(lead)) text = text.split('\\n').map(l => l.slice(lead)).join('\\n');
  const buttons = [...document.querySelectorAll('button,a[href],[role=button],input[type=button],input[type=submit]')].filter(seen).map(e => (e.innerText || e.value || e.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 40)).filter(Boolean);
  return { labels, controls, marks: marks.slice(0, 1500), wide: innerWidth, high: innerHeight, text: text.slice(0, 2500), more: text.length > 2500, all: root.innerText.slice(0, 30000), buttons: [...new Set(buttons)].slice(0, 25), canvas: document.querySelectorAll('canvas').length, modules: !!document.querySelector('script[type=module][src]') };
})()`;

// "type Ada in #name": the field that is meant, by selector, label, placeholder or name. It gets the focus, so the words go there.
const FIELD = what => `(() => { const want = ${JSON.stringify(what)}, low = want.toLowerCase().replace(/\\s+field$/, ''), tidy = s => (s || '').replace(/\\s+/g, ' ').replace(/[:*]/g, '').trim().toLowerCase();
  const fields = [...document.querySelectorAll('input,textarea,select,[contenteditable=""],[contenteditable=true]')].filter(e => !e.disabled && !/^(hidden|button|submit|reset|checkbox|radio|file|image)$/.test(e.type) && (!e.checkVisibility || e.checkVisibility({ visibilityProperty: true })));
  let e; if (/[#.\\[]/.test(want) || /^(input|textarea|select)$/.test(want)) try { const f = document.querySelector(want); if (fields.includes(f)) e = f; } catch {}
  e ??= fields.find(f => [f.id, f.name, f.placeholder, f.getAttribute('aria-label'), ...[...(f.labels ?? [])].map(l => l.innerText)].some(n => n && tidy(n) === low));
  if (!e) return false; e.scrollIntoView({ block: 'center' }); e.focus(); return true; })()`;

// The middle of the part that is on the screen, of something larger than that, such as a long column.
const VISIBLE = 'const l = Math.max(0, r.left), t = Math.max(0, r.top), w = Math.min(innerWidth, r.right) - l, h = Math.min(innerHeight, r.bottom) - t; if (w > 4 && h > 4) return { x: l + w / 2, y: t + h / 2 };';
const FIND = (what, still) => `(() => { const want = ${JSON.stringify(what)}, low = want.toLowerCase();
  const seen = e => !e.checkVisibility || e.checkVisibility({ visibilityProperty: true });
  const word = e => (e.innerText || e.value || e.getAttribute('aria-label') || e.title || e.placeholder || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const small = l => l.sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height - b.getBoundingClientRect().width * b.getBoundingClientRect().height)[0];
  const press = [...document.querySelectorAll('button,a,[role=button],input,select,textarea,label,summary,[onclick]')].filter(seen), all = [...document.querySelectorAll('body *')].filter(seen);
  let e = small(press.filter(e => word(e) === low)) ?? small(all.filter(e => word(e) === low));
  if (!e) try { e = document.querySelector(want); } catch {}
  e ??= small(press.filter(e => word(e).includes(low)));
  // A play button often has only the sign for it. And a word that stands in some other text is clicked too, but said: that is seldom the button that was meant.
  if (!e && low === 'play') e = small(press.filter(e => /^[\u25B6\u25BA\u23F5]/.test(word(e))));
  let loose = false; if (!e) { e = small(all.filter(e => word(e).includes(low))); loose = !!e && getComputedStyle(e).cursor !== 'pointer'; }
  if (!e) return null; ${still ? '' : "e.scrollIntoView({ block: 'center', inline: 'center' });"} const r = e.getBoundingClientRect(); ${still ? VISIBLE : ''} return { x: r.left + r.width / 2, y: r.top + r.height / 2, loose }; })()`;

// ---------- keys
const NAMED = { arrowleft: ['ArrowLeft', 37], arrowup: ['ArrowUp', 38], arrowright: ['ArrowRight', 39], arrowdown: ['ArrowDown', 40], enter: ['Enter', 13, '\r'], escape: ['Escape', 27], space: [' ', 32, ' ', 'Space'], tab: ['Tab', 9], backspace: ['Backspace', 8], delete: ['Delete', 46],
  home: ['Home', 36], end: ['End', 35], pageup: ['PageUp', 33], pagedown: ['PageDown', 34], shift: ['Shift', 16, '', 'ShiftLeft'], control: ['Control', 17, '', 'ControlLeft'], alt: ['Alt', 18, '', 'AltLeft'], meta: ['Meta', 91, '', 'MetaLeft'] };
for (const [short, long] of [['left', 'arrowleft'], ['up', 'arrowup'], ['right', 'arrowright'], ['down', 'arrowdown'], ['esc', 'escape'], ['return', 'enter'], ['spacebar', 'space'], ['ctrl', 'control']]) NAMED[short] = NAMED[long];
const HELD = { ctrl: 2, control: 2, strg: 2, shift: 8, alt: 1, option: 1, meta: 4, cmd: 4, command: 4, win: 4 };
// What a browser itself does with these in a field. A page that takes the keys for itself gets them first.
const EDIT = { a: 'selectAll', z: 'undo', y: 'redo', c: 'copy', x: 'cut', v: 'paste' };
function key(name) {
  // "Ctrl+Z", "Shift+Tab". A plus sign by itself is a key.
  const parts = name.split(/(?<=[^+\s])\s*[+-]\s*(?=\S)/), held = parts.slice(0, -1).map(p => HELD[p.toLowerCase()]);
  if (held.length && held.every(Boolean)) {
    const modifiers = held.reduce((a, b) => a | b, 0), k = key(parts.at(-1)); if (!k) return null;
    const plain = !(modifiers & 7), letter = k.key.length === 1 && /[a-z]/i.test(k.key), low = k.key.toLowerCase(), sign = letter ? (modifiers & 8 ? k.key.toUpperCase() : low) : k.key;
    const does = (modifiers & 6) && letter ? (low === 'z' && modifiers & 8 ? 'redo' : EDIT[low]) : undefined;
    return { ...k, key: sign, text: plain && k.text ? (letter ? sign : k.text) : undefined, modifiers, ...(does ? { commands: [does] } : {}), held: parts.slice(0, -1).map(p => key({ 2: 'control', 8: 'shift', 1: 'alt' }[HELD[p.toLowerCase()]] ?? 'meta')) };
  }
  const n = NAMED[name.toLowerCase()];
  if (n) return { key: n[0], code: n[3] ?? n[0], windowsVirtualKeyCode: n[1], ...(n[2] ? { text: n[2] } : {}) };
  if ([...name].length !== 1) return null;
  const up = name.toUpperCase(), code = /[A-Z]/.test(up) ? 'Key' + up : /\d/.test(up) ? 'Digit' + up : '';
  return { key: name, code, windowsVirtualKeyCode: code ? up.charCodeAt(0) : 0, text: name };
}

// ---------- one trial
// Addresses of this PC, of the network it is on, and others that are not the open internet.
const near = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) near.addSubnet(a, n, 'ipv4');
const isNear = ip => { const v = net.isIP(ip); if (v === 4) return near.check(ip); if (v !== 6) return true;
  return !/^[23]/.test(ip) || /^2002:/i.test(ip) || /^2001:0?:/i.test(ip); };           // of IPv6, only ordinary public addresses, and none that wrap an older one
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** For an address: what may be loaded, and where the page itself may go. */
function rules(site, ses) {
  const first = new URL(site.url), ports = new Set((site.ports ?? []).map(String));
  if (SITE === 'here') { const ok = async u => /^(http|ws):$/.test(u.protocol) && LOCAL.test(u.hostname) && ports.has(u.port || '80'); return { load: ok, go: u => /^http:$/.test(u.protocol) && LOCAL.test(u.hostname) && ports.has(u.port || '80') }; }
  const known = new Map(), bare = h => h.replace(/^www\./, '');
  const open = h => { if (!known.has(h)) known.set(h, (async () => { const ip = h.replace(/^\[|\]$/g, ''); if (net.isIP(ip)) return !isNear(ip); try { const r = await ses.resolveHost(h); return r.endpoints.length > 0 && r.endpoints.every(e => !isNear(e.address)); } catch { return false; } })()); return known.get(h); };
  return { load: async u => /^(https?|wss?):$/.test(u.protocol) && await open(u.hostname),
    go: u => { const a = bare(first.hostname), b = bare(u.hostname); return /^https?:$/.test(u.protocol) && (a === b || a.endsWith('.' + b) || b.endsWith('.' + a)); } };
}

/** "score" or "bulbs.length" changes nothing on the page, so its picture need not be compared again: half of all steps are like that. Anything not known to be harmless is looked at as before. */
const HARMLESS = new Set('getElementById querySelector querySelectorAll getItem parse stringify slice map filter reduce join toFixed String Number Boolean round floor ceil abs hypot min max includes indexOf find findIndex some every keys values entries getBoundingClientRect getComputedStyle getPropertyValue getAttribute trim split parseFloat parseInt isNaN toString toLowerCase toUpperCase elementFromPoint isArray at charAt'.split(' '));
function onlyReads(js) {
  const code = js.replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, "''");
  return !/[`\/]|\+\+|--|\b(?:new|delete|function|await|yield|import|throw|while|for)\b|\]\s*\(|\)\s*\(/.test(code) && !/(?<![=!<>])=(?![=>])/.test(code) && [...code.matchAll(/([\w$]+)\s*\(/g)].every(m => HARMLESS.has(m[1]) || m[1] === 'return' || m[1] === 'typeof');
}

async function trial({ start, steps, site, pictures, halt, glance, looks: compare }) {
  const faults = [], outside = new Set(), missing = new Set(), boxes = []; let dead = '', answer;
  const fault = t => { t = t.replaceAll(HOME, '').replace(/\s+/g, ' ').trim().slice(0, 400); const was = faults.find(f => f.text === t); if (was) was.times++; else if (faults.length < MOST_SAID) faults.push({ text: t, times: 1, step: now }); };
  let now = 0;                                                    // the step being done; 0 while the page opens

  const ses = session.fromPartition('try');                       // in memory only
  const may = SITE ? rules(site, ses) : null;
  // Everything that is not meant to be reached is sent to a proxy that is not there. A website uses the ordinary way out.
  if (SITE === 'web') await ses.setProxy({ mode: 'system' });
  else await ses.setProxy({ proxyRules: 'http://127.0.0.1:9', proxyBypassRules: ['<-loopback>', ...(may ? site.ports.flatMap(p => [`localhost:${p}`, `127.0.0.1:${p}`, `[::1]:${p}`]) : [])].join(';') });
  ses.setPermissionRequestHandler((_w, _p, cb) => cb(false)); ses.setPermissionCheckHandler(() => false);
  ses.on('will-download', e => e.preventDefault());
  if (may) {
    ses.webRequest.onBeforeRequest((d, cb) => { void (async () => {
      let ok = /^(data|blob|about|devtools):/.test(d.url);
      if (!ok) { try { const u = new URL(d.url); ok = await may.load(u) && (d.resourceType !== 'mainFrame' || may.go(u)); } catch { ok = false; } if (!ok && outside.size < 20) outside.add(d.url.slice(0, 200)); }
      cb({ cancel: !ok });
    })(); });
    ses.webRequest.onHeadersReceived((d, cb) => cb({ responseHeaders: { ...d.responseHeaders, 'Content-Security-Policy': [...Object.entries(d.responseHeaders ?? {}).filter(([k]) => /^content-security-policy$/i.test(k)).flatMap(([, v]) => v), "webrtc 'block'"] } }));
    // A script or a picture the server does not have is missing, as with a file. What the page asks for in its scripts may well be refused.
    if (SITE === 'here') ses.webRequest.onCompleted(d => {
      if (d.resourceType === 'mainFrame') answer ??= { status: d.statusCode, html: /html/i.test(Object.entries(d.responseHeaders ?? {}).find(([k]) => /^content-type$/i.test(k))?.[1]?.[0] ?? 'html') };
      else if (d.statusCode >= 400 && /^(?:script|stylesheet|image|font|media|subFrame)$/.test(d.resourceType)) { const p = new URL(d.url).pathname; if (p !== '/favicon.ico' && missing.size < 20) missing.add(`${p.slice(0, 150)} (the server answered ${d.statusCode})`); }
    });
  } else ses.webRequest.onBeforeRequest((d, cb) => { const ok = /^(atlas-try|data|blob|about):/.test(d.url); if (!ok && !/^devtools:/.test(d.url) && outside.size < 20) outside.add(d.url.slice(0, 200)); cb({ cancel: !ok }); });
  ses.protocol.handle('atlas-try', async req => {
    let path = ''; try { path = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, ''); } catch { /* not a path */ }
    const f = path ? await file(path) : { ok: false };
    if (!f.ok) { if (path !== 'favicon.ico' && missing.size < 20) missing.add(`${path.slice(0, 150)}${f.why ? ` (${f.why})` : ''}`); return new Response('', { status: 404 }); }
    return new Response(Buffer.from(f.body, 'base64'), { headers: { 'Content-Type': f.kind, 'Content-Security-Policy': "webrtc 'block'", 'Cache-Control': 'no-store' } });
  });

  const win = new BrowserWindow({ show: false, width: WIDE, height: HIGH, webPreferences: { offscreen: true, session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, disableDialogs: true, spellcheck: false } });
  const wc = win.webContents, cdp = (m, p) => wc.debugger.sendCommand(m, p);
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const mayGo = u => { if (!may) return u.startsWith(HOME); try { return may.go(new URL(u)); } catch { return false; } };
  const stay = (e, url) => { if (!mayGo(String(url ?? e.url))) { e.preventDefault(); if (outside.size < 20) outside.add(String(url ?? e.url).slice(0, 200)); } };
  wc.on('will-navigate', stay); wc.on('will-redirect', stay);
  wc.on('render-process-gone', (_e, d) => { dead = `The page crashed (${d.reason}).`; });

  await wc.loadURL('about:blank');                                // there must be a page before it can be listened to
  wc.debugger.attach('1.3');
  const scripts = new Map();
  wc.debugger.on('message', (_e, m, p) => {
    if (m === 'Runtime.exceptionThrown') { const d = p.exceptionDetails, says = String(d.exception?.description ?? d.exception?.value ?? d.text).split('\n')[0]; fault(`${says} (${d.url ? d.url.slice(0, 200) + ' ' : ''}line ${d.lineNumber + 1})`); }
    else if (m === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'assert')) fault('console.' + p.type + ': ' + p.args.map(a => a.value ?? a.description ?? '').join(' '));
    else if (m === 'Input.dragIntercepted') held = p.data;
    else if (m === 'Debugger.paused') paused(p);
    else if (m === 'Debugger.scriptParsed') scripts.set(p.scriptId, p.url);
    else if (m === 'Runtime.bindingCalled' && p.name === 'atlasTrySays' && boxes.length < MOST_SAID) { try { const [kind, text] = JSON.parse(p.payload); boxes.push({ kind: String(kind).slice(0, 10), text: String(text).slice(0, 300), step: now }); } catch { /* not ours */ } }
  });
  await Promise.all([cdp('Page.enable'), cdp('Runtime.enable')]);
  if (SITE !== 'web') await cdp('Debugger.enable');
  await cdp('Runtime.addBinding', { name: 'atlasTrySays' });
  if (!SITE) await cdp('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FIRST });
  if (SITE !== 'web') await cdp('Page.addScriptToEvaluateOnNewDocument', { source: HITS });
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });

  // ---- What a debugger knows. A model that only hears "it stopped answering", or gets a wrong value, guesses for many rounds where that comes from.
  const mineToo = u => (u ?? '').startsWith(SITE ? site.url : HOME), called = u => SITE ? new URL(u).pathname.slice(1) || 'the page' : decodeURIComponent(u.slice(HOME.length)).split(/[?#]/)[0];
  const from = c => c.url || scripts.get(c.location?.scriptId ?? c.scriptId) || '';
  const spots = f => (f ?? []).filter(c => mineToo(from(c))).slice(0, 5).map(c => `${c.functionName ? c.functionName + '()' : 'the script'}, ${called(from(c))} line ${c.location.lineNumber + 1}`);
  const brief = o => o.type === 'string' ? JSON.stringify(o.value.slice(0, 60)) : 'value' in o ? String(o.value) : /^(array|set|map)$/.test(o.subtype) || o.className === 'Object' ? `${o.subtype === 'array' ? '' : o.description + ' '}${JSON.stringify((o.preview?.properties ?? o.preview?.entries ?? []).map(q => q.name && o.subtype !== 'array' ? `${q.name}: ${q.value}` : q.value ?? q.value?.description).slice(0, 8)).replaceAll('"', '').slice(0, 100)}` : String(o.unserializableValue ?? o.description ?? o.type).split('\n')[0].slice(0, 60);
  let pausing = null, watched = [], watches = 0, thrown = 0;
  async function paused(p) {
    if (pausing) { const done = pausing; pausing = null; done(p); return; }
    // An error the page catches itself is never reported by it: it only shows a wrong result.
    if (p.reason === 'exception' || p.reason === 'promiseRejection') { const at = spots(p.callFrames)[0]; if (at && !/__atlas/.test(p.data?.description ?? '')) { thrown++; watched.push(`error ${brief(p.data ?? {})} thrown in ${at}`); } }
    if (thrown === 60) { thrown++; cdp('Debugger.setPauseOnExceptions', { state: 'none' }).catch(() => {}); }
    cdp('Debugger.resume').catch(() => {});
  }
  /** Where a page that no longer answers is, with the values it has there. */
  async function whereNow() {
    if (SITE === 'web') return undefined;
    try {
      const p = await soon(new Promise((ok, no) => { pausing = ok; cdp('Debugger.pause').catch(no); }), 1500), f = p.callFrames.find(c => mineToo(from(c))), vars = [];
      for (const sc of f?.scopeChain ?? []) { if (!/^(local|block|closure)$/.test(sc.type) || vars.length >= 10) continue; const r = await soon(cdp('Runtime.getProperties', { objectId: sc.object.objectId, ownProperties: true, generatePreview: true }), 1000); for (const v of r.result) if (v.value && v.value.type !== 'function' && v.name !== 'arguments' && v.name !== 'this' && vars.length < 10) vars.push(`${v.name} = ${brief(v.value)}`); }
      return f ? { at: spots(p.callFrames), vars } : undefined;
    } catch { return undefined; } finally { pausing = null; }
  }
  /** "watch 114: word, i": the values at a line each time it runs, without a change to the file. "watch errors": also those the page catches itself. */
  async function watch(s) {
    if (SITE === 'web') return { said: 'nothing can be watched on a website' };
    if (s.text === 'errors') { await cdp('Debugger.setPauseOnExceptions', { state: 'all' }); watches++; return; }
    const m = /^(?:(\S+?)[: ]\s*)?(\d+)$/.exec(s.at), name = m[1] ?? (SITE ? '' : start), line = +m[2], n = ++watches;
    for (const e of s.list) { try { new Function(`return (${e}\n)`); } catch (err) { return { said: `"${e.slice(0, 80)}" cannot be watched: ${String(err.message).slice(0, 120)}` }; } }
    const condition = `(() => { const w = globalThis.__atlasWatched ??= [], v = []; ${s.list.map(e => `try { const x = (${e}\n); let t; try { t = typeof x === 'function' ? 'a function' : x instanceof Element ? x.outerHTML.slice(0, 80) : x instanceof Set || x instanceof Map ? x.constructor.name + ' ' + JSON.stringify([...x]) : JSON.stringify(x); } catch { t = String(x); } v.push([${JSON.stringify(e.slice(0, 60))}, String(t).slice(0, 160)]); } catch (e) { v.push([${JSON.stringify(e.slice(0, 60))}, 'failed: ' + e.message]); }`).join(' ')} if (w.length < 400) w.push([${n}, v]); else w.more = (w.more ?? 0) + 1; return false; })()`;
    const where = SITE ? { urlRegex: name ? name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[?#].*)?$' : '^' + site.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:[?#].*)?$' } : { url: HOME + name.split('/').map(encodeURIComponent).join('/') };
    const r = await soon(cdp('Debugger.setBreakpointByUrl', { lineNumber: line - 1, ...where, condition })); lines.set(n, `${m[1] ? m[1] + ' ' : ''}line ${line}`);
    const real = r.locations[0]?.lineNumber; if (real === undefined) return { said: `there is no script at ${lines.get(n)}, so nothing is watched there` };
    if (real !== line - 1) { lines.set(n, `${m[1] ? m[1] + ' ' : ''}line ${real + 1}`); return { note: `nothing runs at line ${line} itself, so line ${real + 1} is watched` }; }
  }
  const lines = new Map();
  /** What the watched lines saw since the last time. */
  async function saw() {
    if (!watches) return undefined;
    const r = (await ask(`(() => { const w = globalThis.__atlasWatched ?? []; globalThis.__atlasWatched = []; return { w, more: w.more ?? 0 }; })()`)).result?.value ?? { w: [], more: 0 }, all = [...r.w.map(([n, v]) => `${lines.get(n)}: ${v.map(([e, t]) => `${e} = ${t}`).join(', ')}`), ...watched]; watched = [];
    const out = []; for (const l of all) { const o = out.at(-1); if (o?.[0] === l) o[1]++; else out.push([l, 1]); }
    // The first ones show how it began, the last ones how it ended.
    const say = out.map(([l, n]) => l + (n > 1 ? ` (${n} times in a row)` : '')), MANY = 30;
    return say.length > MANY ? [...say.slice(0, 20), `... ${say.length - MANY + r.more} more ...`, ...say.slice(20 - MANY)] : say;
  }

  // exact: no more of the page's time passes than the steps say. Else more pictures are compared, which tells better whether something changed where everything moves.
  const exact = !SITE && !compare, ACT = 300, FRAME = 40;
  // A page caught in an endless loop never answers: every question to it has a time limit.
  const soon = (p, ms = ONE_STEP) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('stuck')), ms); })]).finally(() => clearTimeout(t)); };
  const ask = async (expression, more = {}) => { const r = await soon(cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true, ...more })); return r; };
  const clock = async (what, ms = 0) => { try { const r = await soon(cdp('Runtime.evaluate', { expression: `window.__atlasClock?.${what}`, returnByValue: true, awaitPromise: true }), ONE_STEP + ms); if (r.exceptionDetails) throw new Error('gone'); return r.result?.value; } catch (e) { if (e.message === 'stuck') throw e; await sleep(ms || 50); return undefined; } };
  /** Lets this much of the page's time pass. */
  const run = ms => (SITE ? sleep(ms) : clock(`run(${ms})`, ms));
  const idle = async () => !SITE && await clock('idle()') === true;
  // was: the last two calm looks. noise: how much two looks differ by themselves; lasting: the same for what stays changed.
  // pulse: how much differed between the newest looks, without what passes by: lights that run or blink. null: there was only one look.
  let held = null, was = [], marks = [], labels = [], controls = [], noise = 0, lasting = 0, stir = 0, pulse = null, spot = null;
  const beat = l => { let m = null; for (let i = 0; i < l.length; i++) for (let k = 0; k < i; k++) m = Math.max(m ?? 0, differs([l[k]], [l[i]], marks)); return m; };
  // Pictures for a model that can see: where it asked to look, or else how the page is at the end.
  const pics = [], wants = steps.filter(s => s.do === 'look').length;
  const keep = async () => { if (!pictures || pics.length >= 3) return; try { const i = await soon(wc.capturePage(), 3000); if (!i.isEmpty()) pics.push({ step: now, data: i.resize({ width: 900 }).toJPEG(80).toString('base64') }); } catch { /* then without */ } };
  // How the page looks, without what only passes by: of several moments the middle value of every point. Falling snow is gone
  // from it, a lamp that has another color is not.
  const PW = 440, PH = 320, MOMENTS = 5;
  const shot = async () => { if (!SITE) await soon(clock('drawn()'), 1000).catch(() => {}); return (await soon(wc.capturePage(), 2000)).resize({ width: PW, height: PH }).toBitmap(); };
  /** once: this very moment. Where nothing is on its way, one moment is like the next. */
  const calm = async (once = false) => {
    const many = once || await idle() ? 1 : MOMENTS, all = []; for (let i = 0; i < many; i++) { if (i) await run(exact ? FRAME : 60); try { all.push(await shot()); } catch { return null; } }
    if (all.some(b => b.length !== PW * PH * 4)) return null;
    if (many === 1) return { out: all[0], all };
    const out = new Uint8Array(PW * PH * 4), v = new Array(MOMENTS);
    for (let i = 0; i < out.length; i++) { if (i % 4 === 3) continue; for (let k = 0; k < MOMENTS; k++) v[k] = all[k][i]; v.sort((a, b) => a - b); out[i] = v[MOMENTS >> 1]; }
    return { out, all };
  };
  /** How much of the page looks different, in percent, leaving out where text stands or stood. Given several looks before or
   *  after, only what differs between all of them counts: a snowflake is seldom twice in one place, a lamp is. */
  const differs = (before, after, marks, much = 36) => {
    const pairs = before.flatMap(a => after.map(b => [a, b]));
    const skip = new Uint8Array(PW * PH); let n = 0, of = 0;
    for (const [x, y, w, h] of marks) for (let r = Math.max(0, Math.floor(y * PH) - 1); r <= Math.min(PH - 1, Math.ceil((y + h) * PH) + 1); r++) for (let c = Math.max(0, Math.floor(x * PW) - 1); c <= Math.min(PW - 1, Math.ceil((x + w) * PW) + 1); c++) skip[r * PW + c] = 1;
    for (let p = 0; p < PW * PH; p++) { if (skip[p]) continue; of++; const i = p * 4; if (pairs.every(([a, b]) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > much)) n++; }
    return of ? n / of * 100 : 0;
  };
  // Where all lights run or twinkle, any two moments differ, and a new pattern does not stand out in them. What each place looks like
  // on average over two seconds does tell one pattern from another. usual: that average before the step, usualSelf: how much two of them differ by themselves.
  let usual = null, usualSelf = 0; const BUSY = 0.3;
  const average = async () => {
    const sum = new Float32Array(PW * PH * 4); let n = 0;
    for (let passed = 0; passed < 2000 || n < 8; n++) { if (n > 40) break; const from = Date.now(); let b; try { b = await shot(); } catch { return null; } if (b.length !== sum.length) return null; for (let i = 0; i < b.length; i++) sum[i] += b[i]; const took = Date.now() - from; await run(SITE ? 70 : 70 + took); passed += 70 + took; }
    for (let i = 0; i < sum.length; i++) sum[i] /= n; return sum;
  };
  const same0 = c => c?.all.length === 1;
  /** glance: only the words and the sound, without comparing pictures. */
  const look = async (quiet = false, glance = false, once = false) => {
    const first = exact && !glance ? await calm(once) : null, v = (await ask(SITE === 'web' ? LOOK.replaceAll('2500', '6000') : LOOK)).result?.value ?? { text: '', buttons: [], canvas: 0, marks: [] };
    const part = ([x, y, w, h, s]) => [x / v.wide, y / v.high, w / v.wide, h / v.high, s], at = (v.marks ?? []).map(part), tags = (v.labels ?? []).map(part), held = (v.controls ?? []).map(part); delete v.marks; delete v.labels; delete v.controls;
    const other = (l, k) => l.filter(a => !k.some(b => a[4] === b[4])); const wide0 = v.wide, high0 = v.high; delete v.wide; delete v.high;
    if (glance) return { ...v, moved: null, ...await heard() };
    const near = [...marks, ...at, ...other(tags, labels), ...other(labels, tags)], most = [...near, ...controls, ...held]; let now, moved = null, only = false, seenAverage = false, livelier = false, stirs = 0; const looks = [];
    // "Nothing changed" is said only after three looks over about a second: a lamp that flashes may be dark at the first.
    for (let tries = 0; tries < 3; tries++) {
      if (tries) await run(180);
      if (!(now = tries ? await calm() : first ?? await calm())) break;
      looks.push(now.out);
      // What passes by or flashes is measured on its own: more of it than before counts as a change too.
      // Tried after the first look, because it tells more there than two more looks do.
      if (!exact && !quiet && !tries && usual && noise > BUSY) {
        const old = usual, a = await average(), d = a ? differs([old], [a], near, 60) : 0; seenAverage = true; usual = a;
        // A pattern that takes four seconds to come round differs from itself by as much: only what is still there at the next average counts.
        if (d > Math.max(0.3, usualSelf * 1.8)) { const b = usual = await average(), drift = b ? differs([a], [b], near, 60) : d; if (b && d > drift * 1.8 && differs([old], [b], near, 60) > drift * 1.8) { moved = Math.round(d * 100) / 100; break; } }
      }
      stirs = Math.max(stirs, ...now.all.map(p => differs([now.out], [p], [...at, ...held])));
      const same = now.all.length === 1; if (quiet) { if (tries || same || exact) break; continue; }
      if (!was.length) break;
      // A change is much more than the page does by itself, or it is small and still there at the next look.
      const here = async marks => {
        const m = differs(was.slice(-1), [now.out], marks); if (m > Math.max(0.006, noise * 2.5)) return m;
        if (m <= 0.006 || exact) return 0;
        if (looks.length < 2) { await run(150); const c = await calm(); if (c) looks.push(c.out); }
        const l = differs(was, looks.slice(-2), marks); return looks.length > 1 && l > Math.max(0.006, lasting * 2.5) ? l : 0;
      };
      moved = await here(most); only = !moved && (moved = await here(near)) > 0;
      moved = moved ? Math.max(0.01, Math.round(moved * 100) / 100) : 0;
      livelier = stirs > Math.max(0.02, stir * 2.5); if ((moved && !only) || livelier || same || exact) break;
    }
    // A pattern that flashed and now stands still can look the same at that moment: that the flashing is gone is a change too.
    let calmer = !quiet && was.length > 0 && looks.length > 2 && !moved && !livelier && stir > Math.max(0.02, stirs * 2.5);
    // Where snow falls all the time, the lights are looked at without it: they ran before, and at none of several looks over two seconds do they any more.
    const ran = pulse; pulse = beat(looks);
    if (!calmer && !quiet && ran > 0.1 && looks.length > 2 && (!moved || only) && pulse * 4 < ran) {
      calmer = true;
      for (let i = 0; i < 5 && calmer; i++) { await run(150); const c = await calm(); if (!c || Math.max(...looks.map(l => differs([l], [c.out], near))) * 4 >= ran) calmer = false; }
    }
    if (!quiet && !seenAverage) usual = null;
    // Right where it was clicked: did something change there, and does that place not change by itself?
    let near1;
    if (spot && !quiet && was.length > 1 && looks.length) {
      const [px, py] = [spot.x / wide0 * PW, spot.y / high0 * PH], r = Math.max(6, 24 / wide0 * PW), here = (a, b) => { let n = 0; for (let y = Math.max(0, Math.floor(py - r)); y <= Math.min(PH - 1, py + r); y++) for (let x = Math.max(0, Math.floor(px - r)); x <= Math.min(PW - 1, px + r); x++) { const i = (y * PW + x) * 4; if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 36) n++; } return n; };
      if (here(was[0], was[1]) < 3) { near1 = here(was.at(-1), looks.at(-1)) >= 4; if (near1 && !moved) moved = 0.01; }
    }
    spot = null;
    if (quiet && !once) { if (was.length) for (const l of looks) noise = Math.max(noise, differs(was.slice(-1), [l], near)); if (was.length > 1 && looks.length > 1) lasting = Math.max(lasting, differs(was, looks, near)); }
    if (looks.length) { was = [...was, ...looks, ...(same0(now) ? looks.slice(-1) : [])].slice(-2); stir = quiet ? Math.max(stir, stirs) : stirs; } marks = at; labels = tags; controls = held;
    const self = quiet ? Math.round(noise * 100) / 100 : 0;
    return { ...v, moved: quiet ? null : moved, ...(self ? { self } : {}), ...(only && moved ? { only } : {}), ...(livelier ? { livelier } : {}), ...(calmer ? { calmer } : {}), ...(near1 !== undefined ? { near: near1 } : {}), ...await heard() };
  };

  async function heard() { const sound = (await ask('window.__atlasSound?.() ?? null')).result?.value ?? null; return sound ? { sound } : {}; }
  // Only an extra: when it gives no answer, the trial goes on without it.
  // On a busy PC the short time for it may run out before anything is known: then it is asked again with more time, or a covered bulb would go unnamed.
  const hits = async () => { if (SITE === 'web') return null; try { for (const ms of [30, 90, 250]) { const v = (await soon(cdp('Runtime.evaluate', { expression: `window.__atlasHits?.(${ms}) ?? null`, returnByValue: true, timeout: 500 }), 1000)).result?.value ?? null; if (v !== 'late') return v; await sleep(50); } } catch { /* only an extra */ } return null; };

  /** Where something is that a step names: words on it, a selector, "120,200" or "js ...". still: without moving the page. */
  async function place(text, s, still) {
    const spot = /^\s*(\d{1,4})\s*,\s*(\d{1,4})\s*$/.exec(text); if (spot) return { x: +spot[1], y: +spot[2] };
    if (/^js\s/i.test(text)) {
      const r = await ask(`(() => { let p = (${text.slice(3)}\n); if (typeof p === 'function') p = p(); if (p instanceof Element) { ${still ? '' : "p.scrollIntoView({ block: 'center', inline: 'center' });"} const r = p.getBoundingClientRect(); ${still ? VISIBLE : ''} return { x: r.left + r.width / 2, y: r.top + r.height / 2, own: true }; } return Array.isArray(p) ? { x: +p[0], y: +p[1] } : { x: +p?.x, y: +p?.y }; })()`, { timeout: 3000 });
      const at = r.result?.value; if (r.exceptionDetails || !(Number.isFinite(at?.x) && Number.isFinite(at.y) && at.x >= 0 && at.y >= 0)) return { said: `"${text.slice(0, 100)}" gave no place on the page, so nothing was ${DONE[s?.do] ?? 'dragged'}. It must give [x, y] or a thing with x and y${r.exceptionDetails ? `. It failed: ${String(r.exceptionDetails.exception?.description ?? '').split('\n')[0].slice(0, 160)}` : ''}` };
      return at;
    }
    const at = s?.x === undefined ? (await ask(FIND(text, still))).result?.value : { x: s.x, y: s.y };
    return at ?? { said: `nothing on the page is called "${text}", so nothing was ${DONE[s?.do] ?? 'dragged'}` };
  }
  const DONE = { click: 'clicked', double: 'clicked', right: 'clicked', hover: 'pointed at', drag: 'dragged' }, inside = p => p.x >= 0 && p.y >= 0 && p.x < WIDE && p.y < HIGH;
  /** With the button down, in small moves. A page with its own way of dragging follows the mouse; one that uses draggable="true" gets what a browser sends then, which has to be handed on by hand here. */
  async function drag(from, to) {
    const mouse = (type, p, more) => soon(cdp('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more }));
    held = null; await soon(cdp('Input.setInterceptDrags', { enabled: true }));
    try {
      await mouse('mousePressed', from); const many = 12;
      for (let n = 1; n <= many; n++) {
        const p = { x: from.x + (to.x - from.x) * n / many, y: from.y + (to.y - from.y) * n / many };
        if (held) await soon(cdp('Input.dispatchDragEvent', { type: 'dragOver', x: p.x, y: p.y, data: held }));
        else { await mouse('mouseMoved', p); await run(FRAME / 2); if (held) await soon(cdp('Input.dispatchDragEvent', { type: 'dragEnter', x: p.x, y: p.y, data: held })); }
        await run(FRAME / 2);
      }
      if (held) { await soon(cdp('Input.dispatchDragEvent', { type: 'dragOver', x: to.x, y: to.y, data: held })); await soon(cdp('Input.dispatchDragEvent', { type: 'drop', x: to.x, y: to.y, data: held })); }
      await mouse('mouseReleased', to);
    } finally { held = null; await soon(cdp('Input.setInterceptDrags', { enabled: false })); }
  }
  let loose = false, pure = false;
  async function doStep(s) {
    loose = false;
    if (s.do === 'look') return void await keep();
    if (s.do === 'watch') return watch(s);
    if (s.do === 'wait') return void await run(s.ms);
    if (s.do === 'reload') { await soon(new Promise(ok => { wc.once('did-finish-load', ok); wc.reload(); }), 12000); return void await run(500); }
    if (s.do === 'js') { let r = null; pure = !watches && onlyReads(s.text);
      // Chromium itself can say whether a script changes anything: it stops one that would, before it does. "rows().length" only reads, so no time passes for it.
      if (exact && !pure && !watches) { r = await ask(s.text, { timeout: 500, replMode: true, returnByValue: false, throwOnSideEffect: true }).catch(e => { if (e.message === 'stuck') throw e; return { exceptionDetails: {} }; }); pure = !r.exceptionDetails && r.result?.subtype !== 'promise'; }
      if (!pure || !r) { if (!pure && !SITE) await clock('go()'); r = await soon(cdp('Runtime.evaluate', { expression: s.text, awaitPromise: true, userGesture: true, replMode: true, returnByValue: false }), 5000); }
      // An answer that comes later (a promise) is waited for, but not for ever: that is slow, not stuck.
      const id = r.result?.objectId;
      if (id && !r.exceptionDetails) {
        if (r.result.subtype === 'promise') { let t; r = await Promise.race([cdp('Runtime.awaitPromise', { promiseObjectId: id, returnByValue: true }), new Promise(ok => { t = setTimeout(() => ok(null), 8000); })]); clearTimeout(t); if (!r) return { said: 'no answer came within 8 seconds' }; }
        else r = await soon(cdp('Runtime.callFunctionOn', { objectId: id, functionDeclaration: 'function () { return this; }', returnByValue: true })).catch(e => { if (e.message === 'stuck') throw e; return { result: { description: r.result.description } }; });
      }
      if (r.exceptionDetails) { const at = spots(r.exceptionDetails.stackTrace?.callFrames.map(c => ({ ...c, location: c }))).slice(0, 3); return { said: 'that failed: ' + String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n')[0].slice(0, 300) + (at.length ? ` (in ${at.join(', called from ')})` : '') }; } const v = r.result; return { said: String(v.type === 'undefined' ? 'undefined' : JSON.stringify(v.value ?? v.description ?? null)).slice(0, 800) }; }
    if (s.do === 'type') {
      // Only where such a field is really there: "type meet me in Paris" is ordinary text.
      // 'type "" in #name' and "type   in #name" empty the field, which is how one tries what a page does with nothing typed. Two quotes were typed instead.
      const none = /^\s*(?:""|''|``|nothing|(?:an? )?empty(?: text| string)?)?\s*(?:in|into)\s+(\S[\s\S]*)$/i.exec(s.text);
      if (none && (await ask(FIELD(none[1].trim().replace(/^the\s+/i, '').replace(/^(["'])(.+)\1$/, '$2')))).result?.value === true) {
        await ask(`(() => { const e = document.activeElement; if (e.isContentEditable) e.textContent = ''; else Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value')?.set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`); return;
      }
      const m = /^([\s\S]+?)\s+(?:in|into)\s+((?:(?!\s(?:in|into)\s)[\s\S])+)$/i.exec(s.text); let words = s.text;
      if (m) {
        const field = m[2].trim().replace(/^the\s+/i, '').replace(/^(["'])(.+)\1$/, '$2');
        if ((await ask(FIELD(field))).result?.value === true) {
          words = m[1].replace(/^(["'])([\s\S]+)\1$/, '$2');
          // Who names a field means what stands in it afterwards. Typed behind the old text, 100000 and then 12000 became 10000012000, and a right calculator was "repaired".
          await ask(`(() => { const e = document.activeElement; if (e.select) e.select(); else getSelection().selectAllChildren(e); })()`);
        }
        else if (/^(#[\w-]+|\.[\w-]+|(input|textarea)?\[[^\]]+\])$/.test(field)) return { said: `there is no field ${field} on the page, so nothing was typed` };
      }
      const chosen = (await ask(`(() => { const e = document.activeElement, v = ${JSON.stringify(words.trim())}.toLowerCase(); if (e?.tagName !== 'SELECT') return null;
        const o = [...e.options], i = [o.findIndex(o => o.text.trim().toLowerCase() === v), o.findIndex(o => o.value.toLowerCase() === v)].find(i => i >= 0) ?? -1; if (i < 0) return o.slice(0, 20).map(o => o.text.trim()).join(', ');
        e.selectedIndex = i; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return ''; })()`)).result?.value;
      if (chosen === '') return;
      if (typeof chosen === 'string') return { said: `the list has no choice "${words.slice(0, 60)}". It has: ${chosen.slice(0, 300)}` };
      // A date, a time or a color is not typed letter by letter as it is written: the browser would put the digits in the wrong places.
      const set = (await ask(`(() => { const e = document.activeElement, v = ${JSON.stringify(words.trim())}; if (!e || e.tagName !== 'INPUT' || !/^(date|time|month|week|datetime-local|color|range)$/.test(e.type)) return null;
        const was = e.value; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); const ok = e.type === 'range' ? e.value !== '' && !isNaN(v) : e.type === 'color' ? e.value === v.toLowerCase() : e.value !== '';
        if (!ok) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, was); return e.type; }
        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return ''; })()`)).result?.value;
      if (set === '') return;
      if (set) return { said: `"${words.slice(0, 60)}" does not fit this ${set} field, so it was left as it was. Write it as ${{ date: '2026-12-31', time: '14:30', month: '2026-12', week: '2026-W52', 'datetime-local': '2026-12-31T14:30', color: '#ff8800', range: 'a number' }[set]}` };
      for (const c of words) { const k = key(c); await soon(cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...k })); await soon(cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined })); }
      return;
    }
    for (let i = 0; i < s.times; i++) {
      if (s.do === 'press' || s.do === 'hold') {
        const whole = key(s.text); if (!whole) return { said: `there is no key called "${s.text}". Use names such as ArrowLeft, Enter, Space, a single letter or Ctrl+Z.` };
        const { held = [], ...k } = whole; let down = 0; for (const h of held) { down |= { Control: 2, Shift: 8, Alt: 1, Meta: 4 }[h.key]; await soon(cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...h, text: undefined, modifiers: down })); }
        if (!exact && !i && !usual && noise > BUSY) usual = await average();
        if (!exact && !i && pulse === null && noise > 0.1) { const l = []; for (let n = 0; n < 2; n++) { const c = await calm(); if (c) l.push(c.out); } if (l.length > 1) { was = l; pulse = beat(l); } }     // do the lights run at this moment?
        await soon(cdp('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k }));
        // A game that looks in every picture which keys are down sees nothing of a key that is up again at once.
        if (s.do === 'press' && !SITE) await run(FRAME);
        if (s.do === 'hold') { for (const end = Date.now() + s.ms, t = { at: 0 }; SITE ? Date.now() < end : t.at < s.ms; t.at += 40) { await run(40); await soon(cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k, text: undefined, autoRepeat: true })); } }
        await soon(cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k, commands: undefined, text: undefined }));
        for (const h of held.toReversed()) { down &= ~{ Control: 2, Shift: 8, Alt: 1, Meta: 4 }[h.key]; await soon(cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...h, text: undefined, modifiers: down })); }
      } else {
        let at, end;
        // Where the mouse lets go is brought into view first, and measured again once the start is: both must be on the screen at the same time.
        if (s.to) { end = await place(s.to); if (end.said) return end; }
        at = await place(s.text, s); if (at.said) return at;
        if (s.to) { end = await place(s.to, undefined, true); if (end.said) return end; if (!inside(end)) return { said: `"${s.text}" and "${s.to}" are too far apart to be on the screen at the same time, so nothing was dragged` }; }
        else if (s.by) end = { x: at.x + s.by[0], y: at.y + s.by[1] };
        loose = !!at.loose; if (s.x !== undefined || (/^js\s/.test(s.text) && !at.own)) spot = at;
        const b = { x: at.x, y: at.y, button: 'left', clickCount: 1 };
        await soon(cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }));
        if (!i) { if (!exact) await run(120); const l = []; for (let k = 0; k < 2; k++) { const c = await calm(exact); if (c) l.push(c.out); if (exact || c?.all.length === 1) { if (c) l.push(c.out); break; } } if (l.length) was = l; if (l.length > 1) pulse = beat(l); }     // a button that only lights up under the mouse has done nothing yet
        if (s.do === 'hover') continue;
        if (s.do === 'drag') { await drag(at, end); continue; }
        if (s.do === 'right') b.button = 'right';
        for (let n = 1; n <= (s.do === 'double' ? 2 : 1); n++) { b.clickCount = n; await soon(cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...b })); await soon(cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b })); }
      }
      if (s.times > 1) await run(Math.max(40, Math.min(250, 6000 / s.times)));
    }
  }

  // What a step set in motion gets a moment. Something that comes once and soon, such as a search that waits until nobody types any more, is waited for.
  const settle = async wait => { if (SITE) return sleep(SETTLE); if (exact && wait) return; await run(exact ? ACT - 4 * FRAME : SETTLE); const more = wait ? 0 : await clock('soon(600)'); if (more > 0) await run(more + 5); };
  const seen = []; let stuck = -1, hang;
  try {
    const at = may ? site.url : HOME + start.split('/').map(encodeURIComponent).join('/');
    await soon(wc.loadURL(at).catch(e => { if (!/ERR_ABORTED/.test(String(e))) throw e; }), 12000);
    await run(700); await hits(); if (!glance && !await idle()) { if (!exact) await look(true); await look(true); } seen.push(await look(true, glance));     // several times: what moves by itself is learned first
    if (!exact && !glance && noise > BUSY && steps.some(s => s.do === 'press' || s.do === 'click')) { usual = await average(); const b = await average(), c = usual && b ? await average() : null; if (c) { usualSelf = Math.max(differs([usual], [b], marks, 60), differs([b], [c], marks, 60), differs([usual], [c], marks, 60)); usual = c; } else usual = null; }
    let covered = await hits(); if (covered) { await run(150); covered = await hits(); } if (covered) seen[0].covered = covered;
    // Atlas's own checks end here when the page broke while it opened: nothing after that says anything, and the model waits for it.
    if (halt && steps.length && faults.some(f => !f.text.startsWith('console.'))) return { seen, faults, boxes, pictures: pics, outside: [...outside], missing: [...missing], answer, halted: true };
    for (const s of steps) { now++; const r = await doStep(s), wait = s.do === 'wait', reads = (s.do === 'js' && pure) || s.do === 'watch' || (exact && s.do === 'look');
      // Asking a server, or waiting for it, paints nothing on a page without a canvas. Three looks after each question made trying a small server take 25 seconds.
      const asks = !!SITE && !seen.at(-1).canvas && (wait || (s.do === 'js' && /\bfetch\s*\(/.test(s.text)));
      if (!reads) await settle(wait); seen.push({ ...await look(wait, reads || glance || asks, exact && wait), ...r, ...(loose ? { loose } : {}) }); const w = await saw(); if (w) seen.at(-1).watched = w; if (dead) break; }
    if (!wants && !dead) await keep();
  } catch (e) { if (dead || String(e.message) === 'stuck') { stuck = now; if (!dead) hang = await whereNow(); } else throw e; }
  return { seen, faults, boxes, pictures: pics, outside: [...outside], missing: [...missing], answer, ...(stuck >= 0 || dead ? { stuck: Math.max(stuck, 0), dead, hang } : {}) };
}
