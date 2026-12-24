// Dashboard: the owner switch, the graphics card, what is running, who is waiting, recent decisions.
import { h, s, swap, api, act, confirmBox, toast, mb, mem, num, dur, ago, clock, plural, who, kindWord, plainReason, stepText, stageWord, stepBar, nameNode, TOKENS_HINT, plainBrain } from './util.js';
import { icon } from './icons.js';
import { linkButton } from './link.js';
import { seal, verdictWords } from './safety.js';
import { renderPanel as renderHeat } from './heat.js';

const POSITIONS = {
  open: { label: 'Open', tone: 'go', text: 'Atlas is working normally.' },
  paused: { label: 'Paused', tone: 'pause', text: 'Running work was stopped and its place saved. Graphics memory is free. Press Open to carry on.' },
  draining: { label: 'Finishing', tone: 'finish', text: 'Running work is finishing. New work waits. Graphics memory will be freed when it ends.' },
  held: { label: 'Held', tone: 'stop', text: 'Nothing is running. New work waits until you press Open.' },
};

const BUTTONS = [
  { action: 'resume', label: 'Open', tone: 'go', state: 'open', hint: 'Let work run', more: 'Let work run. Atlas becomes Open.' },
  { action: 'pause', label: 'Pause', tone: 'pause', state: 'paused', hint: 'Stop now and save the place', more: 'Stop now and save the place. Atlas becomes Paused.' },
  { action: 'drain', label: 'Finish, then hold', tone: 'finish', state: 'draining', hint: 'Let running work end, start nothing new', more: 'Running work ends, nothing new starts. Then Atlas is Held.' },
  { action: 'stop', label: 'Stop', tone: 'stop', state: 'held', hint: 'End all work now and hold', more: 'End all work now. Atlas becomes Held.' },
];

let root, live;
let lastReport = null;     // the report from our own Pause or Stop press
let busy = false;
let shownState = null;     // the switch position last drawn, so a change can be marked once
const gpuEls = {};

export function init(el, l) {
  root = el; live = l;
  gpuEls.head = h('div', { class: 'panel-head' });
  gpuEls.note = h('div', {});
  gpuEls.gauge = buildGauge();
  gpuEls.legend = h('ul', { class: 'legend mem-legend' });
  gpuEls.approx = h('div', {});
  gpuEls.loaded = h('div', { class: 'loaded' });
  gpuEls.room = h('p', { class: 'room-line simple-only' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Dashboard' }), h('p', { class: 'lead', text: 'See what Atlas is doing, and pause or stop it at any time.' })),
    h('div', { id: 'dash-switch', class: 'panel switch' }),
    h('div', { class: 'dash-grid' },
      h('div', { id: 'dash-gpu', class: 'panel gpu' }, gpuEls.head, gpuEls.note,
        h('div', { class: 'gpu-body' }, gpuEls.gauge.el, h('div', { class: 'gpu-figures detail-only' }, gpuEls.legend, gpuEls.approx)),
        gpuEls.room,
        gpuEls.loaded),
      h('div', { class: 'stack dash-work' },
        h('div', { id: 'dash-working', class: 'panel' }),
        h('div', { id: 'dash-heat', class: 'panel' }),
        h('div', { id: 'dash-waiting', class: 'panel' })),
      h('div', { class: 'stack dash-side' },
        h('div', { id: 'dash-safety', class: 'panel' }),
        h('a', { id: 'dash-pool', class: 'panel dash-pool', href: '#/people/pool', 'data-key': 'dash-pool', hidden: true }),
        h('div', { id: 'dash-link', class: 'panel', hidden: true }, h('div', { class: 'panel-head' }, h('h2', { text: 'Another PC with Atlas?' })), h('p', { class: 'question-sub', text: 'Press this on both PCs, then Accept on one. They can then use each other\'s models.' }), h('div', { class: 'row' }, linkButton('dash-link-start', ''))),
        h('div', { id: 'dash-events', class: 'panel log detail-only' }))));
  live.on('safety', renderSafety);
  renderSafety(live.safety);
  live.on('state', render);
  // When Atlas stops or starts answering, the switch must say so at once.
  live.on('connection', () => { if (live.state) renderSwitch(live.state); });
}

export function show(st) { if (st) render(st); }

function render(st) {
  if (root.hidden && !st) return;
  renderSwitch(st);
  renderPool(st);
  renderGpu(st);
  if (st) renderHeat(root.querySelector('#dash-heat'), st.heat);
  renderWorking(st);
  renderWaiting(st);
  renderEvents(st);
}

// ---------------- owner switch ----------------

function reportText(r, st) {
  if (!r) return '';
  const parts = [];
  const kinds = [r.answers ? plural(r.answers, 'answer') : '', r.pictures ? plural(r.pictures, 'picture') : '', r.videos ? plural(r.videos, 'video') : ''].filter(Boolean).join(' and ') || plural(r.jobsPaused || r.jobsStopped, 'job');
  if (r.jobsPaused) parts.push(`Paused ${kinds}.`);
  if (r.jobsStopped) parts.push(`Ended ${kinds}.`);
  if (r.enginesStopped) parts.push(`Stopped ${plural(r.enginesStopped, 'model')}.`);
  if (r.jobsWaiting) {
    const q = st?.queue || [];
    const n = k => q.filter(x => x.kind === k).length, p = n('image'), v = n('video'), a = q.length - p - v;
    const w = q.length === r.jobsWaiting ? [a ? plural(a, 'answer') : '', p ? plural(p, 'picture') : '', v ? plural(v, 'video') : ''].filter(Boolean).join(' and ') : plural(r.jobsWaiting, 'piece', 'pieces') + ' of work';
    parts.push(`${w} waiting.`);
  }
  if (!parts.length) parts.push(r.action === 'stop' ? 'Nothing was running.' : 'Nothing was running, nothing to pause.');
  if (r.gpuBefore && r.gpuAfter) parts.push(`${r.gpuAfter.kind === 'system' ? 'Memory' : 'Graphics memory'} free: ${mb(r.gpuBefore.freeMb)} before, ${mb(r.gpuAfter.freeMb)} now.`);
  return parts.join(' ');
}

async function press(b, btn) {
  if (busy) return;
  if (b.action === 'stop') {
    const ok = await confirmBox('Stop everything?', 'Running work will be lost. Waiting work stays in line until you press Open.', 'Stop now');
    if (!ok) return;
  }
  busy = true;
  await act(btn, async () => {
    const out = await api('/api/switch', { method: 'POST', body: { action: b.action } });
    if (out && out.action) lastReport = out;
    if (b.action === 'resume') lastReport = null;
    if (live.state) { live.state.switch.state = out.state || b.state; if (out.action) live.state.switch.report = out; renderSwitch(live.state); }
  });
  busy = false;
}

function renderSwitch(st) {
  const el = root.querySelector('#dash-switch');
  const state = st?.switch?.state || 'open';
  const pos = POSITIONS[state] || POSITIONS.open;
  const rep = (st?.switch?.report && st.switch.report.state === state) ? st.switch.report : (lastReport && lastReport.state === state ? lastReport : null);
  const stale = !live.connected;           // Atlas is not answering: this is only the last position we heard
  const changed = !stale && shownState !== null && shownState !== state;
  shownState = state;
  el.dataset.tone = stale ? '' : pos.tone;
  el.classList.toggle('changed', changed);
  el.classList.toggle('stale', stale);
  swap(el,
    h('div', { class: 'switch-read' },
      h('div', { class: 'switch-dial', 'aria-hidden': 'true' }, dialRing(), icon(stale ? 'off' : POSITIONS[state] ? state : 'open', 26)),
      h('div', { class: 'switch-words' },
        h('h2', { class: 'eyebrow', text: 'Owner switch' }),
        h('div', { class: 'switch-now', 'aria-live': 'polite' }, stale ? h('span', { class: 'switch-last', text: 'Last known' }) : null, h('span', { text: pos.label })),
        h('p', { class: 'switch-text', text: stale ? 'Atlas is not answering, so this may be out of date.' : state === 'paused' && st?.heat?.tripped ? 'Atlas paused itself because this PC got too hot. Running work kept its place. Press Open when it has cooled down.' : pos.text }),
        rep && state !== 'open' && !stale ? h('p', { class: 'report' }, reportText(rep, st), ' ', h('span', { class: 'report-at', text: `(at ${clock(rep.at)})` })) : null)),
    h('div', { class: 'switch-keys', role: 'group', 'aria-label': 'Owner switch' },
      BUTTONS.map(b => {
        const on = b.state === state;
        const btn = h('button', {
          type: 'button', class: `key ${b.tone}${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false',
          'data-key': 'sw-' + b.action, title: stale ? 'Atlas is not answering' : b.hint,
        },
          h('span', { class: 'key-top' }, h('span', { class: 'key-glyph' }, icon(stale ? 'lock' : b.state, 18))),
          // The lit key carries the name of the position, so it agrees with the big word beside it.
          h('span', { class: 'key-label', text: on && !stale ? pos.label : b.label }),
          h('span', { class: 'key-hint', text: stale ? (on ? `Last known: ${pos.label}` : 'Not available now') : on ? 'You are here' : b.more }));
        btn.addEventListener('click', () => press(b, btn));
        return btn;
      })));
}

/** The ring round the big sign of the switch: the arc and star of the Atlas mark. */
function dialRing() {
  return s('svg', { viewBox: '0 0 64 64', class: 'dial-ring' },
    s('circle', { cx: 32, cy: 32, r: 29, class: 'dial-track' }),
    s('path', { d: 'M5.8 44.2A29 29 0 1 1 58.2 44.2', class: 'dial-arc' }),
    s('circle', { cx: 52.5, cy: 11.5, r: 3.2, class: 'dial-star' }));
}

// ---------------- graphics card: the memory dial ----------------

const G = { cx: 140, cy: 140, r: 106, from: 200, sweep: 220 };
const polar = (deg, r = G.r) => {
  const a = deg * Math.PI / 180;
  return [Math.round((G.cx + r * Math.cos(a)) * 100) / 100, Math.round((G.cy - r * Math.sin(a)) * 100) / 100];
};
const ARC = `M${polar(G.from).join(' ')}A${G.r} ${G.r} 0 1 1 ${polar(G.from - G.sweep).join(' ')}`;

function buildGauge() {
  const seg = cls => s('path', { d: ARC, pathLength: 1000, class: `dial-seg ${cls}`, 'stroke-dasharray': '0 1000' });
  const ticks = s('g', { class: 'dial-ticks' });
  const atlas = s('g', {});
  const other = seg('other');
  other.setAttribute('stroke', 'url(#dial-hatch)');
  // Free memory is an empty, outlined channel: an edge colour with the panel colour laid inside it.
  const freeEdge = seg('free-edge'), freeFill = seg('free-fill');
  const svg = s('svg', { viewBox: '0 0 280 200', class: 'dial', 'aria-hidden': 'true' },
    s('defs', {}, s('pattern', { id: 'dial-hatch', width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
      s('rect', { width: 5, height: 5, class: 'hatch-bg' }), s('rect', { width: 2.2, height: 5, class: 'hatch-line' }))),
    ticks,
    s('path', { d: ARC, class: 'dial-seg track' }),
    freeEdge, freeFill, other, atlas);
  const numEl = h('span', { class: 'dial-num detail-only', text: '0' });
  const subEl = h('span', { class: 'dial-sub detail-only', text: '' });
  const plainEl = h('span', { class: 'dial-plain simple-only', text: '' });
  const plainSub = h('span', { class: 'dial-plain-sub simple-only', text: '' });
  const zero = h('span', { class: 'dial-end left detail-only', text: '0' });
  const full = h('span', { class: 'dial-end right detail-only', text: '' });
  const el = h('div', { class: 'dial-wrap', role: 'img' }, svg,
    h('div', { class: 'dial-read' }, plainEl, plainSub, numEl, h('span', { class: 'dial-unit detail-only', text: 'MB free' }), subEl), zero, full);
  return { el, seg, ticks, atlas, other, freeEdge, freeFill, numEl, subEl, plainEl, plainSub, full, models: new Map(), total: 0, first: true };
}

function drawTicks(g, total) {
  const gs = gpuEls.gauge;
  if (gs.total === total) return;
  gs.total = total;
  let step = 1024;
  while (total / step > 12) step *= 2;
  const marks = [];
  for (let v = 0; v <= total + 1; v += step) marks.push([v, true]);
  if (total / step <= 6) for (let v = step / 2; v < total; v += step) marks.push([v, false]);
  gs.ticks.replaceChildren(...marks.map(([v, major]) => {
    const deg = G.from - (v / total) * G.sweep;
    const [x1, y1] = polar(deg, G.r + 13), [x2, y2] = polar(deg, G.r + (major ? 20 : 17));
    return s('line', { x1, y1, x2, y2, class: major ? 'major' : 'minor' });
  }));
  gs.full.textContent = mb(total);
}

function setSeg(path, start, len) {
  const l = Math.max(0, len * 1000 - (len > 0.012 ? 4 : 0));
  path.style.strokeDasharray = `${l} 1000`;
  path.style.strokeDashoffset = String(-start * 1000);
}

function drawGauge(loaded, other, free, total, label) {
  const gs = gpuEls.gauge;
  gs.el.setAttribute('aria-label', label);
  drawTicks(gs, total);
  gs.numEl.textContent = num(free);
  gs.subEl.textContent = `of ${mb(total)}`;
  // One plain sentence for the Simple view.
  const share = total ? free / total : 0;
  gs.plainEl.textContent = share >= 0.4 ? 'Plenty of room' : share >= 0.15 ? 'Some room left' : 'Nearly full';
  gs.plainSub.textContent = `about ${Math.round(share * 100)}% free`;
  // One brass piece of the arc for each loaded model.
  const seen = new Set();
  for (const l of loaded) {
    seen.add(l.brainId);
    if (!gs.models.has(l.brainId)) { const p = gs.seg('atlas'); gs.atlas.append(p); gs.models.set(l.brainId, p); }
  }
  for (const [id, p] of gs.models) if (!seen.has(id)) { p.remove(); gs.models.delete(id); }
  const apply = () => {
    let at = 0;
    for (const l of loaded) { const f = (Number(l.vramMb) || 0) / total; const p = gs.models.get(l.brainId); if (p) setSeg(p, at, f); at += f; }
    setSeg(gs.other, at, other / total);
    at = Math.min(1, at + other / total);
    const f = Math.max(0, Math.min(1 - at, free / total));
    setSeg(gs.freeEdge, at, f);
    setSeg(gs.freeFill, at + 0.0032, Math.max(0, f - 0.0064));
  };
  // Only the newest reading is ever drawn. The timer is a fallback for a window that is not being painted.
  gs.apply = apply;
  if (gs.queued) return;
  gs.queued = true;
  const run = () => { if (!gs.queued) return; gs.queued = false; gs.apply(); };
  if (gs.first) { gs.first = false; requestAnimationFrame(() => requestAnimationFrame(run)); } else requestAnimationFrame(run);
  setTimeout(run, 160);
}

function renderGpu(st) {
  if (!st) return;
  const g = st.gpu || {};
  const loaded = st.loaded || [];
  const atlas = loaded.reduce((a, l) => a + (Number(l.vramMb) || 0), 0);
  const other = Math.max(0, (g.usedMb || 0) - atlas);
  const free = Math.max(0, g.freeMb || 0);
  const total = g.totalMb || atlas + other + free || 1;
  const system = g.kind === 'system', shares = system || !!g.builtIn;      // no memory of its own
  gpuEls.room.textContent = `Brains need room ${shares ? 'in this computer\'s memory' : 'on the graphics card'} to work. Atlas makes room by itself.`;

  swap(gpuEls.head,
    h('h2', {}, h('span', { class: 'simple-only', text: 'Room for brains' }), h('span', { class: 'detail-only', text: 'Graphics card' })),
    h('span', { class: 'panel-meta detail-only', text: system ? 'None found' : `${g.name || 'Unknown card'} · ${mb(total)}` }));
  swap(gpuEls.note, system ? h('p', { class: 'note warn' }, icon('warn', 16), h('span', { text: 'No graphics card was found. Models run on the processor, slowly.' })) : null);
  drawGauge(loaded, other, free, total, `${system ? 'Memory of this computer' : 'Graphics memory'}: ${mem(atlas)} Atlas models, ${mem(other)} other programs, ${mem(free)} free, of ${mem(total)}`);
  swap(gpuEls.legend,
    h('li', {}, h('i', { class: 'sw atlas' }), h('span', { text: 'Atlas models' }), h('b', { text: mb(atlas) })),
    h('li', {}, h('i', { class: 'sw other' }), h('span', { text: 'Other programs' }), h('b', { text: mb(other) })),
    h('li', {}, h('i', { class: 'sw free' }), h('span', { text: 'Free' }), h('b', { text: mb(free) })));
  swap(gpuEls.approx, g.exact === false ? h('p', { class: 'hint', text: system ? 'These numbers are for the whole memory of this computer. How much of it a model takes is not measured exactly.'
    : g.builtIn ? 'These numbers are approximate. The graphics are built into the processor and borrow ordinary memory, so what other programs leave free counts too.'
      : 'These numbers are approximate. This card does not report its memory exactly.' }) : null);
  swap(gpuEls.loaded,
    h('h3', { class: 'sub-head' }, h('span', { text: 'Loaded models' }), loaded.length ? h('span', { class: 'count', text: String(loaded.length) }) : null),
    loaded.length ? h('p', { class: 'hint', text: 'Unload: frees the room a model takes. Atlas loads it again when it is needed.' }) : null,
    loaded.length === 0
      ? h('p', { class: 'empty', text: 'No model is loaded. The room is free for other programs.' })
      : h('ul', { class: 'rows' }, loaded.map(l => {
          const stateWord = l.state === 'busy' ? 'Working' : l.state === 'loading' ? 'Loading' : `Idle for ${dur(Date.now() - (l.lastUsed || l.loadedAt))}`;
          const btn = h('button', { type: 'button', class: 'btn small', 'data-key': 'unload-' + l.brainId }, icon('unload', 14), h('span', { text: 'Unload' }));
          btn.addEventListener('click', () => act(btn, async () => {
            await api(`/api/brains/${encodeURIComponent(l.brainId)}/unload`, { method: 'POST' });
            toast(`Unloaded ${l.name}.`);
          }));
          return h('li', { class: 'row-item model' },
            h('i', { class: 'sw atlas', 'aria-hidden': 'true' }),
            h('div', { class: 'grow' },
              h('div', { class: 'strong' }, nameNode(l.name)),
              h('div', { class: 'row-sub' }, h('span', { class: 'detail-only' }, h('span', { class: 'fig', text: mb(l.vramMb) }), system ? ' of memory' : ' of graphics memory'),
                h('span', { class: `pill ${l.state === 'busy' ? 'go' : l.state === 'loading' ? 'finish' : 'grey'}`, text: stateWord }))),
            btn);
        })));
}

// ---------------- working now ----------------

function progressOf(j, st) {
  if (j.state === 'paused') return h('span', { class: 'pill pause' }, icon('paused', 11), 'Paused, place saved');
  const loading = (st.loaded || []).find(l => l.brainId === j.brainId && l.state === 'loading');
  if (loading) return h('span', { class: 'doing', text: 'Starting the brain...' });
  if (j.kind === 'image' || j.kind === 'video') {
    const p = j.progress;
    if (j.kind === 'video' && p && !p.total && stageWord(p.stage, 'video')) return h('span', { class: 'doing', text: `Now ${stageWord(p.stage, 'video')}...` });
    if (!p || !p.total) return h('span', { class: 'doing', text: 'Getting ready...' });
    return h('div', { class: 'prog' }, stepBar(p), h('span', { class: 'prog-text', text: stepText(p, j.kind) }));
  }
  return h('span', { class: 'doing live', title: TOKENS_HINT }, j.thinking ? 'Thinking' : 'Writing', j.tokensOut ? h('span', { class: 'fig detail-only', text: ` · ${j.tokensOut} tokens so far` }) : '');
}

function renderWorking(st) {
  const el = root.querySelector('#dash-working');
  if (!st) return;
  const jobs = (st.jobs || []).filter(j => j.state === 'running' || j.state === 'paused');
  swap(el,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Right now' }), h('span', { class: 'panel-meta detail-only', text: countText(jobs) })),
    h('p', { class: 'busy-line', text: busyLine(jobs, st) }),
    h('p', { class: 'busy-sub', text: busySub(jobs, st) }),
    jobs.length === 0 ? null :
      h('ul', { class: 'rows' }, jobs.map(j => {
        const btn = h('button', { type: 'button', class: 'btn small danger-outline', 'data-key': 'stopjob-' + j.id }, icon('stop', 14), h('span', { text: 'Stop this' }));
        btn.addEventListener('click', async () => {
          if (!(await confirmBox('Stop this one?', `${(j.userName || who(j.userId))}'s ${kindWord(j.kind).toLowerCase()} will end now. What was done so far is kept.`, 'Stop it'))) return;
          act(btn, () => api(`/api/jobs/${encodeURIComponent(j.id)}/stop`, { method: 'POST' }));
        });
        return h('li', { class: 'row-item job' },
          h('span', { class: 'kind-ico', 'aria-hidden': 'true' }, icon(j.kind === 'image' ? 'picture' : j.kind === 'video' ? 'video' : 'try', 16)),
          h('div', { class: 'grow' },
            h('div', { class: 'strong' }, `${(j.userName || who(j.userId))} · ${kindWord(j.kind)}`),
            h('div', { class: 'row-sub' }, nameNode(plainBrain(j.brainName, j.ranOn)), j.ranOn ? h('span', { class: 'ran-on' }, icon('server', 13), h('span', { text: `Running on ${j.ranOn}` })) : null)),
          h('div', { class: 'progress-cell' }, progressOf(j, st)),
          btn);
      })));
}

function busyLine(jobs, st) {
  const state = st.switch?.state || 'open';
  const r = jobs.filter(j => j.state === 'running').length, p = jobs.length - r;
  if (r) return `Atlas is working on ${r === 1 ? '1 thing' : r + ' things'}`;
  if (p) return `${p === 1 ? '1 thing is' : p + ' things are'} paused, with the place saved`;
  if (state === 'held' || state === 'paused') return 'Atlas is resting until you press Open';
  return 'Atlas is ready. Nothing is running.';
}
function busySub(jobs, st) {
  const q = (st.queue || []).length;
  if (q) return `${q === 1 ? '1 more is' : q + ' more are'} waiting in line.`;
  return jobs.length ? 'Nobody else is waiting.' : 'Ask something on the Try it screen and it will show here.';
}

function countText(jobs) {
  const r = jobs.filter(j => j.state === 'running').length, p = jobs.length - r;
  return [r ? `${r} running` : '', p ? `${p} paused` : ''].filter(Boolean).join(', ');
}

// ---------------- waiting ----------------

function renderWaiting(st) {
  const el = root.querySelector('#dash-waiting');
  if (!st) return;
  const q = st.queue || [];
  swap(el,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Waiting in line' }), h('span', { class: 'panel-meta detail-only', text: q.length ? `${q.length} in line` : '' })),
    q.length === 0 ? h('p', { class: 'empty big' }, icon('clock', 26), h('span', { text: 'Nobody is waiting.' })) :
      h('ol', { class: 'rows numbered' }, q.map(item => h('li', { class: 'row-item' },
        h('div', { class: 'grow' },
          h('div', { class: 'strong' }, `${(item.userName || who(item.userId))} · ${kindWord(item.kind)} · `, nameNode(item.brainName)),
          h('div', { class: 'row-sub', text: plainReason(item.reason) })),
        h('span', { class: 'fig nowrap wait-time', text: `waiting ${dur(item.waitingMs)}` })))));
}


// ---------------- the Safety verdict, on the Dashboard too ----------------

// One line about the pool, only while it is on. It leads to the Pool tab.
let poolKey = '';
function renderPool(st) {
  const el = root.querySelector('#dash-pool');
  const p = st?.pool;
  const key = JSON.stringify(p || null);
  if (!el || key === poolKey) return;
  poolKey = key;
  el.hidden = !p?.on || !p.peers;
  root.querySelector('#dash-link').hidden = !p || p.peers > 0;
  if (!p?.on) return;
  const all = p.peers > 0 && p.reachable === p.peers;
  swap(el,
    h('span', { class: 'kind-ico', 'aria-hidden': 'true' }, icon('server', 17)),
    h('span', { class: 'grow' },
      h('span', { class: 'strong', text: `Pool: ${p.reachable} of ${p.peers} ${p.peers === 1 ? 'PC' : 'PCs'} answering` }),
      h('span', { class: 'row-sub', text: p.auto ? 'Your requests may go to a free PC when this PC is busy.' : 'A request goes to another PC only when you pick a brain there.' })),
    h('span', { class: `pill ${all ? 'go' : p.reachable ? 'pause' : 'stop'}`, text: all ? 'All answering' : p.reachable ? 'Some not answering' : 'None answering' }),
    icon('right', 16));
}

function renderSafety(v) {
  const el = root.querySelector('#dash-safety');
  if (!el) return;
  if (!v) { swap(el, h('div', { class: 'panel-head' }, h('h2', { text: 'Safety' })), h('p', { class: 'muted', text: 'Checking...' })); return; }
  const w = verdictWords(v);
  swap(el,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Safety' })),
    h('div', { class: 'safe-card' }, seal(w.state, true),
      h('div', { class: 'grow' }, h('p', { class: 'verdict-line', text: w.line }), h('p', { class: 'row-sub', text: w.sub })),
      h('a', { class: 'btn', href: '#/safety', 'data-key': 'open-safety' }, icon('safety', 16), h('span', { text: 'Open Safety' }))));
}

// ---------------- recent decisions ----------------

function renderEvents(st) {
  const el = root.querySelector('#dash-events');
  if (!st) return;
  const evs = [...(st.events || [])].sort((a, b) => b.at - a.at).slice(0, 8);
  swap(el,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Recent decisions' }), h('span', { class: 'panel-meta', text: evs.length ? 'newest first' : '' })),
    evs.length === 0 ? h('p', { class: 'empty big' }, icon('activity', 26), h('span', { text: 'Nothing has happened yet.' })) :
      h('ul', { class: 'events' }, evs.map(e => h('li', {},
        h('time', { text: clock(e.at), title: ago(e.at) }), h('span', { text: e.what })))));
}
