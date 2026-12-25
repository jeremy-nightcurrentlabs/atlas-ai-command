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
    if (Object.hasOwn(P, 'start')) { const start = P.start; P.start = function (when = 0, ...a) { const r = start.call(this, when, ...a); try { if (live(this.context) && S.length < 5000) { const at = Math.max(when, this.context.currentTime), n = { node: this, c: this.context, at, end: this.buffer && !this.loop ? at + (a[1] ?? this.buffer.duration) / (this.playbackRate.value || 1) : Infinity, hz: this.frequency ? firsts.get(this.frequency) ?? this.frequency.value : 0 }; S.push(n); this.addEventListener('ended', () => { n.end = Math.min(n.end, n.c.currentTime); }); } } catch {} return r; }; }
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

// Can what is there to be clicked really be hit? A bulb that sits behind another looks fine in a picture, and nobody notices.
// It is asked twice, about a second apart, and once more right after when something was found. Only what lies under the same thing
// each time, in the same place, counts: a snowflake passing by does not, nor one that happens to be back where it was. A false alarm sends a model off to repair what works, so whatever is in doubt is left out.
const HITS = `(() => {
  const heard = new WeakMap(), KINDS = ['click', 'pointerdown', 'mousedown'], { addEventListener } = EventTarget.prototype; const past = [];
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
    const until = performance.now() + ms, all = document.querySelectorAll('body *'), page = innerWidth * innerHeight, acts = new Map(), under = new Map(); let of = 0;
    if (all.length > 6000) return null;
    const box = e => e.getBoundingClientRect(), area = e => { const r = box(e); return r.width * r.height; }, mid = e => { const r = box(e); return [r.left + r.width / 2, r.top + r.height / 2]; };
    // What can be clicked, and how that is known: by its nature, by a listener of its own, or only by the hand the mouse turns into.
    for (const e of all) { if (performance.now() > until) return 'late';
      if (e.matches('button,a[href],[role=button],input,select,textarea,label,summary')) { if (!e.disabled && e.type !== 'hidden') acts.set(e, 'nature'); }
      else if (does(e).length) acts.set(e, 'listens'); else if (getComputedStyle(e).cursor === 'pointer' && getComputedStyle(e.parentElement).cursor !== 'pointer') acts.set(e, 'hand'); }
    const above = (e, ok) => { for (let p = e.parentElement; p; p = p.parentElement) if (acts.has(p) && ok(p)) return p; return null; };
    for (const [e, how] of acts) { if (performance.now() > until) return 'late';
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

// Lights drawn on a canvas that hang on nothing: a tree and its lights are often worked out apart from each other, and no
// model noticed the row beside the tree in its picture. What is drawn in the first second and a half is written down as plain
// shapes. A light is a small colored circle that stays where it is. Whatever cannot be followed (pictures, ready-made paths) ends it: no word is better than a wrong one.
const LOOSE = `(() => {
  const C = window.CanvasRenderingContext2D?.prototype; if (!C) return;
  const paths = new WeakMap(), shapes = new Map(), dots = new Map(), paint = new Map(), from = new Map(); let blind = false, begun = 0, ops = 0;
  const on = () => { if (blind) return false; const t = performance.now(); if (!begun) begun = t; if (++ops > 400000) blind = true; return t - begun < 1500; };
  const put = (c, x, y) => { const m = c.getTransform(); return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]; };
  const path = c => { let p = paths.get(c); if (!p) paths.set(c, p = { subs: [], dot: null, at: [0, 0] }); return p; };
  const add = (c, ...l) => { const p = path(c); if (!p.subs.length) p.subs.push([]); for (const [x, y] of l) p.subs.at(-1).push(put(c, x, y)); p.at = l.at(-1); };
  const round = (cx, cy, rx, ry, turn, a, b, back) => { let d = b - a; if (back && d > 0) d -= Math.PI * 2; if (!back && d < 0) d += Math.PI * 2; d = Math.max(-Math.PI * 2, Math.min(Math.PI * 2, d)); return Array.from({ length: 17 }, (_, i) => { const w = a + d * i / 16, x = rx * Math.cos(w), y = ry * Math.sin(w); return [cx + x * Math.cos(turn) - y * Math.sin(turn), cy + x * Math.sin(turn) + y * Math.cos(turn)]; }); };
  const curve = (c, l) => { const p = [path(c).at, ...l]; add(c, ...Array.from({ length: 8 }, (_, i) => { let q = p; const t = (i + 1) / 8; while (q.length > 1) q = q.slice(1).map((b, k) => [q[k][0] + (b[0] - q[k][0]) * t, q[k][1] + (b[1] - q[k][1]) * t]); return q[0]; })); };
  const full = (a, b) => Math.abs(b - a) > 6.2;
  const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const steps = {
    beginPath: c => { paths.set(c, { subs: [], dot: null, at: [0, 0] }); }, moveTo: (c, x, y) => { path(c).subs.push([]); add(c, [x, y]); }, lineTo: (c, x, y) => add(c, [x, y]),
    arc: (c, x, y, r, a, b, back) => { const p = path(c); if (full(a, b)) { (p.dot ??= []).push([put(c, x, y), r * Math.sqrt(Math.abs(c.getTransform().a * c.getTransform().d - c.getTransform().b * c.getTransform().c))]); p.subs.push([]); } add(c, ...round(x, y, r, r, 0, a, b, back)); },
    ellipse: (c, x, y, rx, ry, turn, a, b, back) => { if (full(a, b)) path(c).subs.push([]); add(c, ...round(x, y, rx, ry, turn, a, b, back)); },
    arcTo: (c, x1, y1, x2, y2) => add(c, [x1, y1]), quadraticCurveTo: (c, a, b, x, y) => curve(c, [[a, b], [x, y]]), bezierCurveTo: (c, a, b, d, e, x, y) => curve(c, [[a, b], [d, e], [x, y]]),
    rect: (c, x, y, w, h) => { path(c).subs.push([]); add(c, ...box(x, y, w, h)); }, roundRect: (c, x, y, w, h) => { path(c).subs.push([]); add(c, ...box(x, y, w, h)); },
    fill: (c, how) => { if (how && typeof how === 'object') { blind = true; return; } const p = path(c); if (p.dot) for (const [at, r] of p.dot) dot(c, at, r); for (const s of p.subs) shape(c, s, 0); },
    stroke: (c, how) => { if (how) { blind = true; return; } for (const s of path(c).subs) shape(c, s, c.lineWidth * Math.sqrt(Math.abs(c.getTransform().a))); },
    fillRect: (c, x, y, w, h) => shape(c, box(x, y, w, h).map(p => put(c, ...p)), 0), strokeRect: (c, x, y, w, h) => shape(c, box(x, y, w, h).map(p => put(c, ...p)), c.lineWidth),
    putImageData: () => { blind = true; },
    drawImage: (c, i, ...a) => { const w = i.width, h = i.height; if (Math.max(w, h) <= 64) return; const m = c.getTransform();
      // A scene that was drawn once on a sheet of its own and is laid down whole, in the same place.
      if (i instanceof HTMLCanvasElement && !a[0] && !a[1] && !m.e && !m.f && (a.length === 2 || a.length === 4)) from.set(i, { to: c.canvas, k: m.a * (a.length === 4 ? a[2] / w : 1), l: m.d * (a.length === 4 ? a[3] / h : 1) }); else blind = true; } };
  const seen = (map, key, make) => { const t = performance.now(), old = map.get(key); if (old) old.last = t; else if (map.size < 3000) map.set(key, { ...make(), first: t, last: t }); else if (map === shapes) blind = true; };
  const ids = new WeakMap(); let next = 1; const id = c => { if (!ids.has(c)) ids.set(c, next++); return ids.get(c); };
  const shape = (c, pts, wide) => { paint.set(c.canvas, performance.now()); if (pts.length < 2 || (!wide && pts.length < 3) || c.globalAlpha < 0.05) return; const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; if (b[2] - b[0] < 12 && b[3] - b[1] < 12) return;
    seen(shapes, id(c.canvas) + ' ' + pts.length + ' ' + Math.round(wide) + ' ' + b.map(Math.round), () => ({ on: c.canvas, pts, b, wide })); };
  // Where a color stands on the wheel, in steps of 5 of 360. Below 0: black, white or gray.
  const hue = ([r, g, b]) => { const hi = Math.max(r, g, b), d = hi - Math.min(r, g, b); if (d <= 60) return -1; return Math.round(((hi === r ? (g - b) / d + 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60 % 360) / 5) * 5 % 360; };
  const dot = (c, at, r) => { const f = c.fillStyle; if (typeof f !== 'string') return; const n = f[0] === '#' ? [1, 3, 5].map(i => parseInt(f.slice(i, i + 2), 16)) : (f.match(/[0-9.]+/g) ?? []).slice(0, 3).map(Number); if (f[0] !== '#' && Number(f.match(/[0-9.]+/g)?.[3] ?? 1) < 0.4) return;
    seen(dots, id(c.canvas) + ' ' + at.map(Math.round), () => ({ on: c.canvas, at, r, colored: false, hues: new Set() })); const d = dots.get(id(c.canvas) + ' ' + at.map(Math.round)); if (d) { d.r = Math.min(d.r, r); const h = hue(n); if (h < 0) { if (Math.min(...n) > 200) d.white = true; } else { d.colored = true; d.hues.add(h); } } };
  for (const [k, f] of Object.entries(steps)) { const real = C[k]; if (real) C[k] = function (...a) { try { if (on()) f(this, ...a); } catch {} return real.apply(this, a); }; }
  Object.defineProperty(window, '__atlasLoose', { enumerable: false, value: () => { try {
    if (blind) return null;
    // Where a point of a canvas is on the screen. null: that canvas is not shown.
    const show = (c, n = 0) => { if (c.isConnected) { const r = c.getBoundingClientRect(); return r.width && c.width ? p => [r.left + p[0] * r.width / c.width, r.top + p[1] * r.height / c.height] : null; } const f = from.get(c), up = f && n < 3 ? show(f.to, n + 1) : null; return up && (p => up([p[0] * f.k, p[1] * f.l])); };
    const maps = new Map(), at = c => { if (!maps.has(c)) maps.set(c, show(c)); return maps.get(c); }, still = x => x.last >= paint.get(x.on) - 250 || !x.on.isConnected;
    const lights = [...dots.values()].filter(d => { if (!at(d.on) || !still(d)) return false; const all = [...dots.values()].filter(o => o.on === d.on), start = Math.min(...all.map(o => o.first)); return d.last - d.first >= (paint.get(d.on) - start - 100) * 0.5; }).map(d => { const m = at(d.on), [x, y] = m(d.at), [x2] = m([d.at[0] + d.r, d.at[1]]); return { x, y, r: x2 - x, colored: d.colored, white: d.white, hues: d.hues }; }).filter(d => d.r >= 2 && d.r <= 14);
    const bulbs = lights.filter(d => d.colored && d.x >= 0 && d.y >= 0 && d.x < innerWidth && d.y < innerHeight); if (bulbs.length < 10) return null;
    // One color for nearly all of them (a door knob may look like a light too), and no white ones between them. A light that changes its color has several.
    const like = h => bulbs.filter(l => [...l.hues].every(o => Math.abs((o - h + 540) % 360 - 180) <= 10)), hue = [...bulbs[bulbs.length >> 1].hues][0], same = like(hue), one = same.length >= bulbs.length * 0.9 && lights.filter(l => l.white && !l.colored && l.r >= same[0].r * 0.7).length < 3 ? ['red', 'orange', 'yellow', 'green', 'green', 'green', 'light blue', 'blue', 'blue', 'purple', 'pink', 'pink'][Math.round(hue / 30) % 12] : '';
    const things = [...shapes.values()].filter(s => at(s.on) && still(s)).map(s => { const m = at(s.on), pts = s.pts.map(m), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], k = m([1, 0])[0] - m([0, 0])[0], c = s.on.isConnected ? s.on.getBoundingClientRect() : { width: innerWidth, height: innerHeight }; return { pts, b, wide: s.wide * k, sky: (b[2] - b[0]) > c.width * 0.9 && (b[3] - b[1]) > c.height * 0.45 }; })
      // Not the sky, not the glow around a light, not a thin wire: a string of lights may hang in the air with them.
      .filter(s => !s.sky && Math.max(s.b[2] - s.b[0], s.b[3] - s.b[1]) >= 24 && (!s.wide || s.wide >= 4) && !lights.some(l => Math.hypot((s.b[0] + s.b[2]) / 2 - l.x, (s.b[1] + s.b[3]) / 2 - l.y) < 3 && Math.max(s.b[2] - s.b[0], s.b[3] - s.b[1]) < 120));
    if (things.length < 2) return null;
    const line = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t); };
    const holds = (s, l) => { const near = Math.max(16, l.r * 3) + s.wide / 2, { x, y } = l; if (x < s.b[0] - near || x > s.b[2] + near || y < s.b[1] - near || y > s.b[3] + near) return false; let inside = false; const n = s.pts.length;
      for (let i = 0, j = n - 1; i < n; j = i++) { const a = s.pts[i], b = s.pts[j]; if ((i || !s.wide) && line(x, y, a, b) <= near) return true; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside; } return inside && !s.wide; };
    // The house may also be made of the page's own elements, with only the lights on a canvas.
    const other = l => document.elementsFromPoint(l.x, l.y).some(e => e.localName !== 'canvas' && e !== document.body && e !== document.documentElement && !e.querySelector('canvas') && (getComputedStyle(e).backgroundImage !== 'none' || !/^rgba.*, 0[)]$/.test(getComputedStyle(e).backgroundColor) || e instanceof SVGElement || e.localName === 'img'));
    const air = bulbs.filter(l => !things.some(s => holds(s, l)) && !other(l)); if (getComputedStyle(document.body).backgroundImage.includes('url(')) return null;
    return { of: bulbs.length, count: air.length, some: air.slice(0, 30).map(l => [Math.round(l.x), Math.round(l.y)]), ...(one ? { one: [one, same.length] } : {}) };
  } catch { return null; } } }); })()`;

// Snow that is worked out and never drawn: a page moved its flakes in every picture, its stars were taken for them, and the
// line about falling snow was ticked. Written down is where things are drawn on a canvas, in whatever way. false is only said
// when the page itself speaks of snow or rain, draws again and again, and next to nothing is drawn in a new place.
const FALLS = `(() => {
  const C = window.CanvasRenderingContext2D?.prototype; if (!C) return; const been = new Set(); let frames = 0, fresh = 0, last = 0, begun = 0, lost = false, film = null;
  const mark = (c, x, y) => { const t = performance.now(); if (film) { if (!film.length || t - film.at(-1).end > 4) film.push({ t, end: t, at: new Map() }); const f = film.at(-1), m = c.getTransform(), p = [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]; f.end = t; if (f.at.size < 500) f.at.set(p.map(v => Math.round(v * 20)).join(), p); }
    if (!begun) begun = t; if (t - begun > 3000) return; if (t - last > 4 && t - begun > 300) frames++; last = t; const m = c.getTransform(), k = Math.round((m.a * x + m.c * y + m.e) * 5) + ' ' + Math.round((m.b * x + m.d * y + m.f) * 5); if (been.has(k)) return; if (been.size > 60000) { lost = true; return; } been.add(k); if (t - begun > 300) fresh++; };
  for (const [k, at] of Object.entries({ arc: 0, ellipse: 0, rect: 0, roundRect: 0, moveTo: 0, lineTo: 0, fillRect: 0, strokeRect: 0, drawImage: 1, fillText: 1, strokeText: 1 })) { const real = C[k]; if (real) C[k] = function (...a) { try { if (k !== 'drawImage' || a.length < 9) mark(this, +a[at], +a[at + 1]); else mark(this, +a[5], +a[6]); } catch {} return real.apply(this, a); }; }
  for (const k of ['fill', 'stroke']) { const real = C[k]; C[k] = function (...a) { try { if (a[0] && typeof a[0] === 'object') mark(this, 0, 0); } catch {} return real.apply(this, a); }; }
  const put = C.putImageData; C.putImageData = function (...a) { lost = true; return put.apply(this, a); };
  // How fast small things move, in pixels a second: each thing drawn in a new place belongs to the nearest place of the picture before that is empty now.
  Object.defineProperty(window, '__atlasPace', { enumerable: false, value: async () => {
    film = []; await new Promise(r => setTimeout(r, 900)); const l = film, all = []; film = null;
    for (let i = 1; i < l.length; i++) { const a = l[i - 1], b = l[i], gone = [...a.at].filter(([k]) => !b.at.has(k)).map(e => e[1]), came = [...b.at].filter(([k]) => !a.at.has(k)).map(e => e[1]);
      for (const p of came) { let d = 1e9; for (const q of gone) d = Math.min(d, Math.hypot(p[0] - q[0], p[1] - q[1])); if (d < 40) all.push(d / (b.t - a.t) * 1000); } }
    return all.length < 40 ? null : Math.round(all.sort((x, y) => x - y)[all.length >> 1]); } });
  Object.defineProperty(window, '__atlasFalls', { enumerable: false, value: () => { try {
    const said = [...document.scripts].map(s => s.textContent).join(' '); if (lost || frames < 10 || !/snow|flake|rain(?!bow)/i.test(said)) return null;
    if (fresh / frames >= 3) return true;
    // Flakes may also be elements of the page, or move by themselves.
    return document.getAnimations().length || document.querySelector('[class*=snow i],[id*=snow i],[class*=flake i],[class*=rain i],svg animate,svg animateTransform') ? null : false;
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
  return { labels, controls, marks: marks.slice(0, 1500), wide: innerWidth, high: innerHeight, text: text.slice(0, 2500), more: text.length > 2500, buttons: [...new Set(buttons)].slice(0, 25), canvas: document.querySelectorAll('canvas').length, modules: !!document.querySelector('script[type=module][src]') };
})()`;

// "type Ada in #name": the field that is meant, by selector, label, placeholder or name. It gets the focus, so the words go there.
const FIELD = what => `(() => { const want = ${JSON.stringify(what)}, low = want.toLowerCase().replace(/\\s+field$/, ''), tidy = s => (s || '').replace(/\\s+/g, ' ').replace(/[:*]/g, '').trim().toLowerCase();
  const fields = [...document.querySelectorAll('input,textarea,[contenteditable=""],[contenteditable=true]')].filter(e => !e.disabled && !/^(hidden|button|submit|reset|checkbox|radio|file|image)$/.test(e.type) && (!e.checkVisibility || e.checkVisibility({ visibilityProperty: true })));
  let e; if (/[#.\\[]/.test(want) || /^(input|textarea)$/.test(want)) try { const f = document.querySelector(want); if (fields.includes(f)) e = f; } catch {}
  e ??= fields.find(f => [f.id, f.name, f.placeholder, f.getAttribute('aria-label'), ...[...(f.labels ?? [])].map(l => l.innerText)].some(n => n && tidy(n) === low));
  if (!e) return false; e.scrollIntoView({ block: 'center' }); e.focus(); return true; })()`;

const FIND = what => `(() => { const want = ${JSON.stringify(what)}, low = want.toLowerCase();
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
  if (!e) return null; e.scrollIntoView({ block: 'center', inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, loose }; })()`;

// ---------- keys
const NAMED = { arrowleft: ['ArrowLeft', 37], arrowup: ['ArrowUp', 38], arrowright: ['ArrowRight', 39], arrowdown: ['ArrowDown', 40], enter: ['Enter', 13, '\r'], escape: ['Escape', 27], space: [' ', 32, ' ', 'Space'], tab: ['Tab', 9], backspace: ['Backspace', 8], delete: ['Delete', 46],
  home: ['Home', 36], end: ['End', 35], pageup: ['PageUp', 33], pagedown: ['PageDown', 34], shift: ['Shift', 16, '', 'ShiftLeft'], control: ['Control', 17, '', 'ControlLeft'], alt: ['Alt', 18, '', 'AltLeft'] };
for (const [short, long] of [['left', 'arrowleft'], ['up', 'arrowup'], ['right', 'arrowright'], ['down', 'arrowdown'], ['esc', 'escape'], ['return', 'enter'], ['spacebar', 'space'], ['ctrl', 'control']]) NAMED[short] = NAMED[long];
function key(name) {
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

async function trial({ start, steps, site, pictures, halt, glance }) {
  const faults = [], outside = new Set(), missing = new Set(), boxes = []; let dead = '';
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
  wc.debugger.on('message', (_e, m, p) => {
    if (m === 'Runtime.exceptionThrown') { const d = p.exceptionDetails, says = String(d.exception?.description ?? d.exception?.value ?? d.text).split('\n')[0]; fault(`${says} (${d.url ? d.url.slice(0, 200) + ' ' : ''}line ${d.lineNumber + 1})`); }
    else if (m === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'assert')) fault('console.' + p.type + ': ' + p.args.map(a => a.value ?? a.description ?? '').join(' '));
    else if (m === 'Runtime.bindingCalled' && p.name === 'atlasTrySays' && boxes.length < MOST_SAID) { try { const [kind, text] = JSON.parse(p.payload); boxes.push({ kind: String(kind).slice(0, 10), text: String(text).slice(0, 300), step: now }); } catch { /* not ours */ } }
  });
  await Promise.all([cdp('Page.enable'), cdp('Runtime.enable')]);
  await cdp('Runtime.addBinding', { name: 'atlasTrySays' });
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: FIRST });
  if (SITE !== 'web') await cdp('Page.addScriptToEvaluateOnNewDocument', { source: HITS });
  if (!SITE) for (const source of [LOOSE, FALLS]) await cdp('Page.addScriptToEvaluateOnNewDocument', { source });
  await cdp('Emulation.setFocusEmulationEnabled', { enabled: true });

  // A page caught in an endless loop never answers: every question to it has a time limit.
  const soon = (p, ms = ONE_STEP) => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('stuck')), ms); })]).finally(() => clearTimeout(t)); };
  const ask = async (expression, more = {}) => { const r = await soon(cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true, ...more })); return r; };
  // was: the last two calm looks. noise: how much two looks differ by themselves; lasting: the same for what stays changed.
  // pulse: how much differed between the newest looks, without what passes by: lights that run or blink. null: there was only one look.
  let was = [], marks = [], labels = [], controls = [], noise = 0, lasting = 0, stir = 0, pulse = null, spot = null;
  const beat = l => { let m = null; for (let i = 0; i < l.length; i++) for (let k = 0; k < i; k++) m = Math.max(m ?? 0, differs([l[k]], [l[i]], marks)); return m; };
  // Pictures for a model that can see: where it asked to look, or else how the page is at the end.
  const pics = [], wants = steps.filter(s => s.do === 'look').length;
  const keep = async () => { if (!pictures || pics.length >= 3) return; try { const i = await soon(wc.capturePage(), 3000); if (!i.isEmpty()) pics.push({ step: now, data: i.resize({ width: 900 }).toJPEG(80).toString('base64') }); } catch { /* then without */ } };
  // How the page looks, without what only passes by: of several moments the middle value of every point. Falling snow is gone
  // from it, a lamp that has another color is not.
  const PW = 440, PH = 320, MOMENTS = 5;
  const calm = async () => {
    const all = []; for (let i = 0; i < MOMENTS; i++) { if (i) await sleep(60); try { all.push((await soon(wc.capturePage(), 2000)).resize({ width: PW, height: PH }).toBitmap()); } catch { return null; } }
    if (all.some(b => b.length !== PW * PH * 4)) return null;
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
    for (const end = Date.now() + 2000; Date.now() < end || n < 8; n++) { if (n > 40) break; let b; try { b = (await soon(wc.capturePage(), 2000)).resize({ width: PW, height: PH }).toBitmap(); } catch { return null; } if (b.length !== sum.length) return null; for (let i = 0; i < b.length; i++) sum[i] += b[i]; await sleep(70); }
    for (let i = 0; i < sum.length; i++) sum[i] /= n; return sum;
  };
  /** glance: only the words and the sound, without comparing pictures. */
  const look = async (quiet = false, glance = false) => {
    const v = (await ask(SITE === 'web' ? LOOK.replaceAll('2500', '6000') : LOOK)).result?.value ?? { text: '', buttons: [], canvas: 0, marks: [] };
    const part = ([x, y, w, h, s]) => [x / v.wide, y / v.high, w / v.wide, h / v.high, s], at = (v.marks ?? []).map(part), tags = (v.labels ?? []).map(part), held = (v.controls ?? []).map(part); delete v.marks; delete v.labels; delete v.controls;
    const other = (l, k) => l.filter(a => !k.some(b => a[4] === b[4])); const wide0 = v.wide, high0 = v.high; delete v.wide; delete v.high;
    if (glance) return { ...v, moved: null, ...await heard() };
    const near = [...marks, ...at, ...other(tags, labels), ...other(labels, tags)], most = [...near, ...controls, ...held]; let now, moved = null, only = false, seenAverage = false, livelier = false, stirs = 0; const looks = [];
    // "Nothing changed" is said only after three looks over about a second: a lamp that flashes may be dark at the first.
    for (let tries = 0; tries < 3; tries++) {
      if (tries) await sleep(180);
      if (!(now = await calm())) break;
      looks.push(now.out);
      // What passes by or flashes is measured on its own: more of it than before counts as a change too.
      // Tried after the first look, because it tells more there than two more looks do.
      if (!quiet && !tries && usual && noise > BUSY) {
        const old = usual, a = await average(), d = a ? differs([old], [a], near, 60) : 0; seenAverage = true; usual = a;
        // A pattern that takes four seconds to come round differs from itself by as much: only what is still there at the next average counts.
        if (d > Math.max(0.3, usualSelf * 1.8)) { const b = usual = await average(), drift = b ? differs([a], [b], near, 60) : d; if (b && d > drift * 1.8 && differs([old], [b], near, 60) > drift * 1.8) { moved = Math.round(d * 100) / 100; break; } }
      }
      stirs = Math.max(stirs, ...now.all.map(p => differs([now.out], [p], [...at, ...held])));
      if (quiet) { if (tries) break; continue; }
      if (!was.length) break;
      // A change is much more than the page does by itself, or it is small and still there at the next look.
      const here = async marks => {
        const m = differs(was.slice(-1), [now.out], marks); if (m > Math.max(0.006, noise * 2.5)) return m;
        if (m <= 0.006) return 0;
        if (looks.length < 2) { await sleep(150); const c = await calm(); if (c) looks.push(c.out); }
        const l = differs(was, looks.slice(-2), marks); return looks.length > 1 && l > Math.max(0.006, lasting * 2.5) ? l : 0;
      };
      moved = await here(most); only = !moved && (moved = await here(near)) > 0;
      moved = moved ? Math.max(0.01, Math.round(moved * 100) / 100) : 0;
      livelier = stirs > Math.max(0.02, stir * 2.5); if ((moved && !only) || livelier) break;
    }
    // A pattern that flashed and now stands still can look the same at that moment: that the flashing is gone is a change too.
    let calmer = !quiet && was.length > 0 && looks.length > 2 && !moved && !livelier && stir > Math.max(0.02, stirs * 2.5);
    // Where snow falls all the time, the lights are looked at without it: they ran before, and at none of several looks over two seconds do they any more.
    const ran = pulse; pulse = beat(looks);
    if (!calmer && !quiet && ran > 0.1 && looks.length > 2 && (!moved || only) && pulse * 4 < ran) {
      calmer = true;
      for (let i = 0; i < 5 && calmer; i++) { await sleep(150); const c = await calm(); if (!c || Math.max(...looks.map(l => differs([l], [c.out], near))) * 4 >= ran) calmer = false; }
    }
    if (!quiet && !seenAverage) usual = null;
    // Right where it was clicked: did something change there, and does that place not change by itself?
    let near1;
    if (spot && !quiet && was.length > 1 && looks.length) {
      const [px, py] = [spot.x / wide0 * PW, spot.y / high0 * PH], r = Math.max(6, 24 / wide0 * PW), here = (a, b) => { let n = 0; for (let y = Math.max(0, Math.floor(py - r)); y <= Math.min(PH - 1, py + r); y++) for (let x = Math.max(0, Math.floor(px - r)); x <= Math.min(PW - 1, px + r); x++) { const i = (y * PW + x) * 4; if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 36) n++; } return n; };
      if (here(was[0], was[1]) < 3) { near1 = here(was.at(-1), looks.at(-1)) >= 4; if (near1 && !moved) moved = 0.01; }
    }
    spot = null;
    if (quiet) { if (was.length) for (const l of looks) noise = Math.max(noise, differs(was.slice(-1), [l], near)); if (was.length > 1 && looks.length > 1) lasting = Math.max(lasting, differs(was, looks, near)); }
    if (looks.length) { was = [...was, ...looks].slice(-2); stir = quiet ? Math.max(stir, stirs) : stirs; } marks = at; labels = tags; controls = held;
    const self = quiet ? Math.round(noise * 100) / 100 : 0;
    return { ...v, moved: quiet ? null : moved, ...(self ? { self } : {}), ...(only && moved ? { only } : {}), ...(livelier ? { livelier } : {}), ...(calmer ? { calmer } : {}), ...(near1 !== undefined ? { near: near1 } : {}), ...await heard() };
  };

  async function heard() { const sound = (await ask('window.__atlasSound?.() ?? null')).result?.value ?? null; return sound ? { sound } : {}; }
  // Only an extra: when it gives no answer, the trial goes on without it.
  // On a busy PC the short time for it may run out before anything is known: then it is asked again with more time, or a covered bulb would go unnamed.
  const hits = async () => { if (SITE === 'web') return null; try { for (const ms of [30, 90, 250]) { const v = (await soon(cdp('Runtime.evaluate', { expression: `window.__atlasHits?.(${ms}) ?? null`, returnByValue: true, timeout: 500 }), 1000)).result?.value ?? null; if (v !== 'late') return v; await sleep(50); } } catch { /* only an extra */ } return null; };

  let loose = false;
  async function doStep(s) {
    loose = false;
    if (s.do === 'look') return void await keep();
    if (s.do === 'wait') return void await sleep(s.ms);
    if (s.do === 'reload') { await soon(new Promise(ok => { wc.once('did-finish-load', ok); wc.reload(); }), 12000); return void await sleep(500); }
    if (s.do === 'js') { let r = await ask(s.text, { timeout: 3000, replMode: true, returnByValue: false });
      // An answer that comes later (a promise) is waited for, but not for ever: that is slow, not stuck.
      const id = r.result?.objectId;
      if (id && !r.exceptionDetails) {
        if (r.result.subtype === 'promise') { let t; r = await Promise.race([cdp('Runtime.awaitPromise', { promiseObjectId: id, returnByValue: true }), new Promise(ok => { t = setTimeout(() => ok(null), 8000); })]); clearTimeout(t); if (!r) return { said: 'no answer came within 8 seconds' }; }
        else r = await soon(cdp('Runtime.callFunctionOn', { objectId: id, functionDeclaration: 'function () { return this; }', returnByValue: true })).catch(e => { if (e.message === 'stuck') throw e; return { result: { description: r.result.description } }; });
      }
      if (r.exceptionDetails) return { said: 'that failed: ' + String(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text).split('\n')[0].slice(0, 300) }; const v = r.result; return { said: String(v.type === 'undefined' ? 'undefined' : JSON.stringify(v.value ?? v.description ?? null)).slice(0, 800) }; }
    if (s.do === 'type') {
      // Only where such a field is really there: "type meet me in Paris" is ordinary text.
      const m = /^([\s\S]+?)\s+(?:in|into)\s+((?:(?!\s(?:in|into)\s)[\s\S])+)$/i.exec(s.text); let words = s.text;
      if (m) {
        const field = m[2].trim().replace(/^the\s+/i, '').replace(/^(["'])(.+)\1$/, '$2');
        if ((await ask(FIELD(field))).result?.value === true) words = m[1].replace(/^(["'])([\s\S]+)\1$/, '$2');
        else if (/^(#[\w-]+|\.[\w-]+|(input|textarea)?\[[^\]]+\])$/.test(field)) return { said: `there is no field ${field} on the page, so nothing was typed` };
      }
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
        const k = key(s.text); if (!k) return { said: `there is no key called "${s.text}". Use names such as ArrowLeft, Enter, Space or a single letter.` };
        if (!i && !usual && noise > BUSY) usual = await average();
        if (!i && pulse === null && noise > 0.1) { const l = []; for (let n = 0; n < 2; n++) { const c = await calm(); if (c) l.push(c.out); } if (l.length > 1) { was = l; pulse = beat(l); } }     // do the lights run at this moment?
        await soon(cdp('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k }));
        if (s.do === 'hold') { const end = Date.now() + s.ms; while (Date.now() < end) { await sleep(40); await soon(cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k, text: undefined, autoRepeat: true })); } }
        await soon(cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined }));
      } else {
        let at;
        if (/^js\s/.test(s.text)) {
          const r = await ask(`(() => { let p = (${s.text.slice(3)}\n); if (typeof p === 'function') p = p(); return Array.isArray(p) ? { x: +p[0], y: +p[1] } : { x: +p?.x, y: +p?.y }; })()`, { timeout: 3000 });
          at = r.result?.value; if (r.exceptionDetails || !(Number.isFinite(at?.x) && Number.isFinite(at.y) && at.x >= 0 && at.y >= 0)) return { said: `"${s.text.slice(0, 100)}" gave no place on the page, so nothing was clicked. It must give [x, y] or a thing with x and y${r.exceptionDetails ? `. It failed: ${String(r.exceptionDetails.exception?.description ?? '').split('\n')[0].slice(0, 160)}` : ''}` };
        } else at = s.x === undefined ? (await ask(FIND(s.text))).result?.value : { x: s.x, y: s.y };
        if (!at) return { said: `nothing on the page is called "${s.text}", so nothing was clicked` };
        loose = !!at.loose; if (s.x !== undefined || /^js\s/.test(s.text)) spot = at;
        const b = { x: at.x, y: at.y, button: 'left', clickCount: 1 };
        await soon(cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y }));
        if (!i) { await sleep(120); const l = []; for (let k = 0; k < 2; k++) { const c = await calm(); if (c) l.push(c.out); } if (l.length) was = l; if (l.length > 1) pulse = beat(l); }     // a button that only lights up under the mouse has done nothing yet
        await soon(cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...b })); await soon(cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b }));
      }
      if (s.times > 1) await sleep(Math.max(40, Math.min(250, 6000 / s.times)));
    }
  }

  const seen = []; let stuck = -1;
  try {
    const at = may ? site.url : HOME + start.split('/').map(encodeURIComponent).join('/');
    await soon(wc.loadURL(at).catch(e => { if (!/ERR_ABORTED/.test(String(e))) throw e; }), 12000);
    await sleep(700); await hits(); if (!glance) { await look(true); await look(true); } seen.push(await look(true, glance));     // several times: what moves by itself is learned first
    if (!glance && noise > BUSY && steps.some(s => s.do === 'press' || s.do === 'click')) { usual = await average(); const b = await average(), c = usual && b ? await average() : null; if (c) { usualSelf = Math.max(differs([usual], [b], marks, 60), differs([b], [c], marks, 60), differs([usual], [c], marks, 60)); usual = c; } else usual = null; }
    let covered = await hits(); if (covered) { await sleep(150); covered = await hits(); } if (covered) seen[0].covered = covered;
    if (!SITE && !glance) { try { const air = (await soon(cdp('Runtime.evaluate', { expression: 'window.__atlasLoose?.() ?? null', returnByValue: true, timeout: 500 }), 1000)).result?.value; if (air) seen[0].air = air; const falls = (await soon(cdp('Runtime.evaluate', { expression: 'window.__atlasFalls?.() ?? null', returnByValue: true, timeout: 500 }), 1000)).result?.value; if (typeof falls === 'boolean') seen[0].falls = falls; } catch { /* only an extra */ } }
    // Atlas's own checks end here when the page broke while it opened: nothing after that says anything, and the model waits for it.
    if (halt && steps.length && faults.some(f => !f.text.startsWith('console.'))) return { seen, faults, boxes, pictures: pics, outside: [...outside], missing: [...missing], halted: true };
    for (const s of steps) { now++; const r = await doStep(s), reads = s.do === 'js' && onlyReads(s.text); if (!reads) await sleep(SETTLE); seen.push({ ...await look(s.do === 'wait', reads || glance), ...r, ...(loose ? { loose } : {}) }); if (dead) break; }
    if (!wants && !dead) await keep();
  } catch (e) { if (dead || String(e.message) === 'stuck') stuck = now; else throw e; }
  return { seen, faults, boxes, pictures: pics, outside: [...outside], missing: [...missing], ...(stuck >= 0 || dead ? { stuck: Math.max(stuck, 0), dead } : {}) };
}
