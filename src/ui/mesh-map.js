// The live map of the mesh: this PC in the middle, the other PCs around it, a line for each link and
// small moving dots for work under way. Everything is made once and then brought up to date in place,
// so a dot never jumps, and the keyboard stays on the PC the person has reached.
import { h, s, swap, dur, plural } from './util.js';
import { icon } from './icons.js';

/** How a link is, in words. The line pattern for each is in mesh.css, under the same name. */
export const LINK = {
  live: 'Live',
  late: 'News is late',
  checking: 'Checking',
  older: 'Older Atlas',
  lost: 'Not answering',
  paused: 'Paused',
  off: 'Off',
};
export const linkOf = n => (LINK[n?.link] ? n.link : 'checking');
export const POSITION = { open: 'Open', paused: 'Paused', draining: 'Finishing', held: 'Held' };
/** Is what this PC last said about itself still worth showing as a figure? */
export const known = n => n.key === 'me' || ['live', 'late', 'older', 'paused'].includes(linkOf(n));
// A PC that keeps its queue to itself, or runs an older Atlas, still says how many are waiting and running.
const counted = (n, state, said) => { const c = (n.work || []).filter(w => w.state === state).length; return n.hidden && !c ? Math.max(0, Number(said) || 0) : c; };
export const waitingOf = n => counted(n, 'queued', n.waiting);
export const runningOf = n => counted(n, 'running', n.running);
const pct = n => Math.max(0, Math.min(100, Math.round(Number(n.busyPct) || 0)));

/** "NVIDIA GeForce RTX 4090" -> "RTX 4090", "Intel(R) Arc(TM) A770 Graphics" -> "Arc A770". The full name is in the details. */
export const shortCard = gpu => {
  if (!gpu?.name) return '';
  const all = String(gpu.name).replace(/\((TM|R|C)\)|[\u2122\u00ae]/gi, ' ').replace(/\s*\(built in\b.*$/i, '').replace(/\s+/g, ' ').trim();
  const short = all.replace(/\b(NVIDIA|AMD|Intel|GeForce|Radeon(?= RX)|Graphics( card)?|Corporation)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return (short || all) + (gpu.builtIn ? ', built in' : '');
};

/** A short piece of the line itself, used beside its words. */
export const lineSample = kind => s('svg', { viewBox: '0 0 30 8', width: 30, height: 8, class: 'mesh-sample', 'aria-hidden': 'true', focusable: 'false' },
  s('path', { d: 'M1 4H29', class: `mesh-line is-${kind}` }));

const LABEL = 98;          // room for the words under a dial
const TAU = Math.PI * 2;
const still = window.matchMedia('(prefers-reduced-motion: reduce)');

/** Where every PC stands, for this much room. Gives the height it needs as well. */
export function layout(w, n, least = 0) {
  const at = [], count = Math.max(1, n);           // with no other PC, the place for the first one is kept
  if (w < 700 || (count > 8 && w < 940)) {
    // Narrow: rows and columns, this PC in the middle.
    const cols = w >= 700 ? 5 : 3, mid = (cols - 1) / 2, dial = 60, meDial = 92, rowH = 174;
    let cells;
    if (cols === 3 && count <= 8) {
      const T = [0, -1], B = [0, 1], c = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
      cells = [[B], [T, B], [c[0], c[1], B], c, [...c, T], [...c, T, B], [...c, T, B, [-1, 0]], [...c, T, B, [-1, 0], [1, 0]]][count - 1];
    } else {
      const all = [];
      for (let r = -10; r <= 10; r++) for (let c = -mid; c <= mid; c++) if (r || c) all.push([c, r]);
      const far = ([c, r]) => (Math.abs(r) + (r > 0 ? 0 : .1)) * 10 + Math.abs(c);
      cells = all.sort((a, b) => far(a) - far(b)).slice(0, count);
    }
    cells = [...cells].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    const up = Math.max(0, ...cells.map(c => -c[1])), down = Math.max(0, ...cells.map(c => c[1]));
    const need = (up + down + 1) * rowH + 44, H = Math.max(need, least), cw = w / cols;
    const me = { x: w / 2, y: 22 + up * rowH + meDial / 2 + (H - need) / 2, r: meDial / 2 };
    for (const [c, r] of cells) at.push({ x: w / 2 + c * cw, y: me.y + r * rowH, r: dial / 2, cell: [c, r] });
    return { me, at, H, width: Math.min(cw - 6, 170), cell: cw, orbits: [] };
  }
  if (count <= 8) {
    const dial = 88, H = Math.max(640, least), top = dial / 2 + 22, low = H - 16 - LABEL - dial / 2;
    const ry = (low - top) / 2, rx = Math.min(w / 2 - 100, ry * 2.5), me = { x: w / 2, y: top + ry, r: 66 };
    const from = count % 4 ? 0 : Math.PI / count;       // nobody straight above or below this PC, where there is least room
    for (let i = 0; i < count; i++) { const a = from + (i / count) * TAU; at.push({ x: me.x + Math.cos(a) * rx, y: me.y + Math.sin(a) * ry, r: dial / 2 }); }
    return { me, at, H, width: 180, orbits: [[rx, ry]] };
  }
  const dial = 64, H = Math.max(910, least), top = dial / 2 + 16, ry = (H - 14 - LABEL - dial / 2 - top) / 2, rx = w / 2 - 82;
  const me = { x: w / 2, y: top + ry, r: 50 }, inner = Math.max(3, Math.round(count * .35)), outer = count - inner;
  const ring = (k, x, y, from) => { for (let i = 0; i < k; i++) { const a = from + (i / k) * TAU; at.push({ x: me.x + Math.cos(a) * x, y: me.y + Math.sin(a) * y, r: dial / 2 }); } };
  // The inner ring is turned so that a line to the outer ring passes between its PCs, not behind them.
  const gap = turn => { let g = 9; for (let i = 0; i < inner; i++) for (let k = 0; k < outer; k++) { const d = Math.abs((turn + (i / inner - k / outer) * TAU) % (TAU)); g = Math.min(g, d, TAU - d); } return g; };
  let turn = 0;
  for (let i = 1; i < 36; i++) if (gap(TAU / inner * i / 36) > gap(turn) + .001) turn = TAU / inner * i / 36;
  ring(inner, rx * .5, ry * .54, -Math.PI / 2 + turn);
  ring(outer, rx, ry, -Math.PI / 2);
  return { me, at, H, width: 138, orbits: [[rx * .5, ry * .54], [rx, ry]] };
}

/** A gentle curve between two places, as on a chart. In rows and columns it goes round a PC that stands in between. */
function curve(a, b, bow, plan) {
  const dx = b.x - a.x, dy = b.y - a.y;
  let cx = (a.x + b.x) / 2 - dy * bow, cy = (a.y + b.y) / 2 + dx * bow;
  if (b.cell) {
    const [c, r] = b.cell;
    if (c === 0 && Math.abs(r) > 1) cx = a.x + plan.cell * (r > 0 ? .98 : -.98);
    else if (r === 0 && Math.abs(c) > 1) cy = a.y - 150;
  }
  return { a, b, cx, cy };
}
const along = (q, t) => { const u = 1 - t; return [u * u * q.a.x + 2 * u * t * q.cx + t * t * q.b.x, u * u * q.a.y + 2 * u * t * q.cy + t * t * q.b.y]; };
const pathOf = q => `M${q.a.x.toFixed(1)} ${q.a.y.toFixed(1)}Q${q.cx.toFixed(1)} ${q.cy.toFixed(1)} ${q.b.x.toFixed(1)} ${q.b.y.toFixed(1)}`;

/** The ring that says how busy a PC is, with the star of the mark at the end of it. */
function dialEl(me) {
  const R = me ? 42 : 40;
  const arc = s('circle', { class: 'mesh-busy', cx: 50, cy: 50, r: R, pathLength: 100, transform: 'rotate(-90 50 50)', 'stroke-dasharray': '0 100' });
  const star = s('g', { class: 'mesh-star' }, s('circle', { cx: 50, cy: 50 - R, r: 4.6 }));
  const read = h('span', { class: 'mesh-read' });
  const el = h('span', { class: 'mesh-dial', 'aria-hidden': 'true' },
    s('svg', { viewBox: '0 0 100 100', focusable: 'false' },
      s('circle', { class: 'mesh-face', cx: 50, cy: 50, r: 48.5 }),
      me ? s('circle', { class: 'mesh-ticks', cx: 50, cy: 50, r: 33, pathLength: 180 }) : null,
      s('circle', { class: 'mesh-track', cx: 50, cy: 50, r: R }), arc, star),
    read);
  return { el, arc, star, read };
}

/**
 * The map. o.pick(key) is called when a PC is pressed; o.add is the address where a PC is added;
 * o.tall() says how much height there is to fill (0: only what is needed).
 */
export function createMap(o) {
  const gBack = s('g', { class: 'mesh-back' }), gPeers = s('g', { class: 'mesh-between' }), gLines = s('g'), gFlow = s('g', { class: 'mesh-flows' });
  const svg = s('svg', { class: 'mesh-sky', 'aria-hidden': 'true', focusable: 'false' }, gBack, gPeers, gLines, gFlow);
  const list = h('div', { class: 'mesh-nodes', role: 'group', 'aria-label': 'The PCs in your mesh. Press one to see its models and its queue.' });
  const el = h('div', { class: 'mesh-stage' }, svg, list);
  const nodes = new Map(), lines = new Map(), between = new Map(), flows = new Map();
  let view = null, picked = '', plan = null, places = new Map(), sized = '', ghost = null, raf = 0;

  function nodeEl(key) {
    const me = key === 'me', d = dialEl(me);
    const name = h('span', { class: 'mesh-name' }), card = h('span', { class: 'mesh-card' }), health = h('span', { class: 'mesh-health' }), wait = h('span', { class: 'mesh-wait' });
    const btn = h('button', { type: 'button', class: `mesh-node${me ? ' me' : ''}`, 'data-key': 'mesh-node-' + key, 'aria-pressed': 'false', onclick: () => o.pick(key) },
      d.el, h('span', { class: 'mesh-label' }, name, card, health, wait));
    return { btn, arc: d.arc, star: d.star, read: d.read, name, card, health, wait, news: 0, sig: '' };
  }

  function paintNode(n) {
    const it = nodes.get(n.key), me = n.key === 'me', link = me ? 'me' : linkOf(n), k = known(n), busy = pct(n), waits = waitingOf(n);
    const held = n.state && n.state !== 'open';
    const word = me ? (held ? POSITION[n.state] : 'This PC') : held && k && link !== 'paused' ? POSITION[n.state] : LINK[link];
    const card = shortCard(n.gpu) || (n.gpu === null && k ? 'No graphics card' : '');
    const waitWord = !k ? '' : waits ? `${waits} waiting` : runningOf(n) ? 'Working' : 'Free';
    const sig = JSON.stringify([n.name, link, n.state, k, busy, waits, word, card, waitWord]);
    if (n.lastNewsAt && n.lastNewsAt !== it.news) {
      // One quiet blink of the ring when news arrives from that PC.
      if (it.news && !me && !still.matches && link === 'live') it.star.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' });
      it.news = n.lastNewsAt;
    }
    if (it.sig === sig) return;
    it.sig = sig;
    it.btn.dataset.link = link; it.btn.dataset.state = n.state || 'open'; it.btn.classList.toggle('unknown', !k);
    it.arc.setAttribute('stroke-dasharray', k ? `${busy} 100` : '0 100');
    it.arc.classList.toggle('none', !k || !busy);
    it.star.style.transform = `rotate(${(k ? busy : 0) * 3.6}deg)`;
    swap(it.read, !k ? icon(link === 'checking' ? 'clock' : 'off', 24) : held ? [icon(n.state, me ? 26 : 20), h('small', { text: `${busy}%` })] : [h('b', { text: `${busy}%` }), h('small', { text: 'busy' })]);
    it.name.textContent = n.name || 'A PC';
    it.card.textContent = card; it.card.hidden = !card;
    swap(it.health, me ? null : lineSample(link), h('span', { text: word }));
    it.wait.textContent = waitWord; it.wait.hidden = !waitWord; it.wait.classList.toggle('has', waits > 0);
    it.btn.setAttribute('aria-label', [`${n.name || 'A PC'}${me ? ', this PC' : ''}`, card, me ? (held ? POSITION[n.state] : '') : `link: ${word}`, k ? `${busy} percent busy` : 'how busy it is, is not known', k ? `${plural(waits, 'request')} waiting` : ''].filter(Boolean).join('. ') + '.');
  }

  function sync(map, parent, keys, make) {
    for (const [k, v] of map) if (!keys.has(k)) { (v.el || v.btn).remove(); map.delete(k); }
    for (const k of keys) if (!map.has(k)) { const v = make(k); map.set(k, v); parent.append(v.el || v.btn); }
  }

  function place() {
    const w = el.clientWidth;
    if (!w || !view) return;
    const peers = view.nodes, least = o.tall ? o.tall() : 0;
    const key = [w, least, peers.length].join();
    if (key !== sized) {
      sized = key;
      plan = layout(w, peers.length, least);
      el.style.height = plan.H + 'px';
      svg.setAttribute('viewBox', `0 0 ${w} ${plan.H}`);
      const { me } = plan, ring = r => s('circle', { class: 'mesh-sweep', cx: me.x, cy: me.y, r });
      gBack.replaceChildren(...(plan.orbits.length ? [] : [150, 300, 450, 600].filter(r => r < plan.H).map(ring)),
        ...plan.orbits.flatMap(([rx, ry]) => [s('ellipse', { class: 'mesh-orbit', cx: me.x, cy: me.y, rx, ry }), s('ellipse', { class: 'mesh-scale', cx: me.x, cy: me.y, rx, ry })]),
        s('path', { class: 'mesh-axis', d: `M${me.x} 0V${plan.H}M0 ${me.y}H${w}` }),
        s('circle', { class: 'mesh-bezel', cx: me.x, cy: me.y, r: me.r + 13, pathLength: 240 }),
        s('circle', { class: 'mesh-bezel major', cx: me.x, cy: me.y, r: me.r + 16, pathLength: 240 }));
    }
    places = new Map([['me', plan.me]]);
    peers.forEach((n, i) => places.set(n.key, plan.at[i]));
    const put = (b, p) => { Object.assign(b.style, { left: p.x + 'px', top: p.y - p.r + 'px', width: plan.width + 'px' }); b.style.setProperty('--dial', p.r * 2 + 'px'); };
    for (const [k, v] of nodes) put(v.btn, places.get(k));
    if (ghost) put(ghost, plan.at[0]);
    peers.forEach((n, i) => {
      const L = lines.get(n.key); L.q = curve(plan.me, plan.at[i], i % 2 ? .07 : -.07, plan);
      L.el.setAttribute('d', pathOf(L.q));
    });
    for (const L of between.values()) {
      const a = places.get(L.ends[0]), b = places.get(L.ends[1]), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, ox = mx - plan.me.x, oy = my - plan.me.y;
      const near = Math.hypot(ox, oy) < 60;       // two PCs opposite each other: go round this PC, not through it
      L.q = { a, b, cx: near ? mx - (b.y - a.y) * .5 : mx + ox * .3, cy: near ? my + (b.x - a.x) * .5 : my + oy * .3 };
      L.el.setAttribute('d', pathOf(L.q));
    }
    if (still.matches) step(0);
  }

  /** The way a piece of work travels, in its own direction. */
  function wayOf(f) {
    const a = places.get(f.from), b = places.get(f.to);
    if (!a || !b) return null;
    if (f.from === f.to) return { orbit: a };
    const L = lines.get(f.from === 'me' ? f.to : f.to === 'me' ? f.from : '') || between.get([f.from, f.to].sort().join('|'));
    if (!L || !L.q) return { q: { a, b, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }, turn: false };
    return { q: L.q, turn: L.q.a !== a };
  }

  function step(now) {
    const seen = new Map();
    for (const f of flows.values()) {
      const way = wayOf(f), slow = f.state === 'queued', lane = `${f.from}>${f.to}`, nth = seen.get(lane) || 0;
      seen.set(lane, nth + 1);
      if (!way) { f.el.setAttribute('visibility', 'hidden'); continue; }
      f.el.setAttribute('visibility', 'visible');
      const base = still.matches ? .62 - nth * .16 : (now / (slow ? 6400 : way.orbit ? 5200 : 2800) + nth * .37) % 1;
      f.dots.forEach((dot, i) => {
        let x, y;
        const t = base - i * (still.matches ? .06 : .028);
        if (way.orbit) { const a = t * TAU - Math.PI / 2, r = way.orbit.r + 14.5; x = way.orbit.x + Math.cos(a) * r; y = way.orbit.y + Math.sin(a) * r; }
        else {
          const { q } = way, len = Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) || 1, p0 = q.a.r / len, p1 = 1 - q.b.r / len;
          const u = p0 + (p1 - p0) * Math.max(0, Math.min(1, t));
          [x, y] = along(q, way.turn ? 1 - u : u);
        }
        dot.setAttribute('cx', x.toFixed(1)); dot.setAttribute('cy', y.toFixed(1));
      });
    }
  }
  const run = now => { raf = 0; if (!el.isConnected || !el.clientWidth || document.hidden || still.matches || !flows.size) return; step(now); raf = requestAnimationFrame(run); };
  const wake = () => { if (still.matches) { step(0); return; } if (!raf && flows.size) raf = requestAnimationFrame(run); };

  function paintPick() {
    el.classList.toggle('picking', !!picked);
    for (const [k, v] of nodes) { v.btn.classList.toggle('on', k === picked); v.btn.setAttribute('aria-pressed', String(k === picked)); }
    for (const [k, L] of lines) L.el.classList.toggle('on', k === picked || picked === 'me');
    for (const L of between.values()) L.el.classList.toggle('on', L.ends.includes(picked));
  }

  new ResizeObserver(() => { place(); wake(); }).observe(el);
  document.addEventListener('visibilitychange', wake);
  still.addEventListener('change', wake);

  return {
    el,
    wake,
    fit: place,
    /** Bring the map up to date with a new view. */
    update(v, pick) {
      view = v; picked = pick;
      const peers = v.nodes, keys = new Set(['me', ...peers.map(n => n.key)]);
      sync(nodes, list, keys, nodeEl);
      sync(lines, gLines, new Set(peers.map(n => n.key)), () => ({ el: s('path', {}) }));
      if (!peers.length && !ghost) {
        ghost = h('a', { class: 'mesh-node ghost', href: o.add, 'data-key': 'mesh-ghost', onclick: o.onAdd || null }, h('span', { class: 'mesh-dial', 'aria-hidden': 'true' }, icon('plus', 30)),
          h('span', { class: 'mesh-label' }, h('span', { class: 'mesh-name', text: 'Add a PC' }), h('span', { class: 'mesh-card', text: 'Its models join yours' })));
        list.append(ghost);
      } else if (peers.length && ghost) { ghost.remove(); ghost = null; }
      const pairs = new Map();
      for (const p of v.links || []) if (Array.isArray(p) && p[0] !== p[1] && p[0] !== 'me' && p[1] !== 'me' && keys.has(p[0]) && keys.has(p[1])) { const e = [p[0], p[1]].sort(); pairs.set(e.join('|'), e); }
      sync(between, gPeers, new Set(pairs.keys()), k => ({ el: s('path', { class: 'mesh-line is-between' }), ends: pairs.get(k) }));
      gPeers.classList.toggle('many', pairs.size > 24);
      const now = new Map();
      for (const [i, f] of (v.flows || []).slice(0, 60).entries()) now.set(`${f.jobId ?? 'n' + i}|${f.from}|${f.to}`, f);
      sync(flows, gFlow, new Set(now.keys()), () => { const dots = [4.6, 3.3, 2.2].map((r, i) => s('circle', { r, class: `mesh-dot t${i}` })); return { el: s('g', {}, dots), dots }; });
      for (const [k, f] of now) { const it = flows.get(k); it.from = f.from; it.to = f.to; it.state = f.state; it.el.setAttribute('class', `mesh-flow${f.state === 'queued' ? ' queued' : ''}`); }
      for (const n of [v.me, ...peers]) paintNode(n);
      const live = new Set([...now.values()].filter(f => f.state !== 'queued').flatMap(f => [f.from, f.to]));
      for (const n of peers) lines.get(n.key).el.setAttribute('class', `mesh-line is-${linkOf(n)}${live.has(n.key) ? ' carries' : ''}`);
      paintPick();
      place(); wake();
    },
  };
}

/** What the lines and dots mean: only the kinds that are on the map right now. */
export function legend(v) {
  const kinds = [...new Set(v.nodes.map(linkOf))].sort((a, b) => Object.keys(LINK).indexOf(a) - Object.keys(LINK).indexOf(b));
  const item = (sign, words) => h('li', {}, sign, h('span', { text: words }));
  const dot = cls => s('svg', { viewBox: '0 0 14 14', width: 14, height: 14, 'aria-hidden': 'true' }, s('g', { class: 'mesh-flow ' + cls }, s('circle', { class: 'mesh-dot t0', cx: 7, cy: 7, r: 4.6 })));
  const between = (v.links || []).some(p => p[0] !== 'me' && p[1] !== 'me'), fl = v.flows || [];
  return h('ul', { class: 'mesh-legend', 'aria-label': 'What the lines and dots mean' },
    kinds.map(k => item(lineSample(k), LINK[k])),
    between ? item(lineSample('between'), 'Linked with each other') : null,
    fl.some(f => f.state !== 'queued') ? item(dot(''), 'Work under way') : null,
    fl.some(f => f.state === 'queued') ? item(dot('queued'), 'Work waiting') : null);
}

/** A time still to come. It is an estimate, so from a minute and a half on it is told in whole minutes. */
export const seconds = left => (left < 1000 ? 'under 1 s' : left < 90_000 ? `${Math.round(left / 1000)} s` : dur(Math.round(left / 60_000) * 60_000));
