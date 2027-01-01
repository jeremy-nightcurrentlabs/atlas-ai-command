// Dashboard: the owner switch, the graphics card, what is running, who is waiting, recent decisions.
import { h, swap, api, act, confirmBox, toast, mb, mem, dur, ago, clock, plural, who, kindWord, plainReason, stepText, stageWord, stepBar, nameNode, TOKENS_HINT, plainBrain, heldByOthers } from './util.js';
import { icon } from './icons.js';
import { linkButton } from './link.js';
import { verdictWords } from './safety.js';
import { renderPanel as renderHeat } from './heat.js';
import { keepLoaded } from './together.js';
import { unloadModel } from './unload.js';
import { programsButton } from './gpu-programs.js';
import { steady } from './steady.js';

const POSITIONS = {
  open: { label: 'Running', tone: 'go', text: 'Atlas is working normally.' },
  paused: { label: 'Paused', tone: 'pause', text: 'Running work was stopped and its place saved. Graphics memory is free. Press Open to carry on.' },
  draining: { label: 'Finishing', tone: 'finish', text: 'Running work is finishing. New work waits. Graphics memory will be freed when it ends.' },
  held: { label: 'Stopped', tone: 'stop', text: 'Nothing is running. New work waits until you press Open.' },
};

const BUTTONS = [
  { action: 'resume', label: 'Open', tone: 'go', state: 'open', hint: 'Let work run' },
  { action: 'pause', label: 'Pause', tone: 'pause', state: 'paused', hint: 'Stop for now and free the graphics card' },
  { action: 'drain', label: 'Finish this, then stop', tone: 'finish', state: 'draining', hint: 'Let running work end, start nothing new' },
  { action: 'stop', label: 'Stop', tone: 'stop', state: 'held', hint: 'End all work now' },
];

let root, live;
let lastReport = null;     // the report from our own Pause or Stop press
let busy = false;
let shownState = null;     // the switch position last drawn, so a change can be marked once
let drawnSwitch = '';      // what the switch says now: it is drawn again only when that changes
let inUse = () => false;   // whether the person is pressing in a part, or has marked text in it
const gpuEls = {};

/** The three ways to begin: what one comes to Atlas for, one press away. */
const STARTS = [
  ['workspace', 'folder', 'Open a project', 'Build and change code with Atlas.'],
  ['try', 'try', 'Ask a question', 'Or have a picture or a video made.'],
  ['brains/models', 'models', 'Get a model', 'See which ones suit this computer.'],
];

export function init(el, l) {
  root = el; live = l;
  gpuEls.head = h('div', { class: 'panel-head' });
  gpuEls.note = h('div', {});
  gpuEls.bar = h('div', { class: 'mem-bar', role: 'img' });
  gpuEls.words = h('p', { class: 'mem-words' });
  gpuEls.legend = h('ul', { class: 'legend mem-legend' });
  gpuEls.approx = h('div', { class: 'detail-only' });
  gpuEls.loaded = h('div', { class: 'loaded' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Dashboard' })),
    h('div', { id: 'dash-switch', class: 'panel switch' }),
    h('nav', { class: 'starts', 'aria-label': 'Begin' }, STARTS.map(([to, ico, name, sub]) => h('a', { class: 'panel start-card', href: '#/' + to, 'data-key': 'start-' + ico },
      icon(ico, 20), h('span', { class: 'grow' }, h('span', { class: 'strong', text: name }), h('span', { class: 'row-sub', text: sub })), icon('right', 16)))),
    h('div', { class: 'dash-grid' },
      h('div', { class: 'stack' },
        h('div', { class: 'panel dash-now' }, h('div', { id: 'dash-working' }), h('div', { id: 'dash-waiting' })),
        h('div', { id: 'dash-safety', class: 'panel' }),
        h('div', { id: 'dash-pool-box', class: 'panel dash-pool-box', hidden: true }, h('a', { id: 'dash-pool', class: 'dash-pool', href: '#/people/pool', 'data-key': 'dash-pool' }), linkButton('dash-link-more', 'small')),
        h('div', { id: 'dash-link', class: 'panel dash-link', hidden: true }, h('div', { class: 'grow' }, h('h2', { class: 'strong', text: 'Another PC with Atlas?' }), h('p', { class: 'row-sub', text: 'Press this on both PCs, then Accept on one. They can then use each other\'s models.' })), linkButton('dash-link-start', ''))),
      h('div', { class: 'stack' },
        h('div', { id: 'dash-gpu', class: 'panel gpu' }, gpuEls.head, gpuEls.note, gpuEls.bar, gpuEls.words, gpuEls.legend, gpuEls.approx, gpuEls.loaded),
        h('div', { id: 'dash-busy', class: 'panel', hidden: true }),
        h('div', { id: 'dash-heat', class: 'panel' }),
        h('div', { id: 'dash-events', class: 'panel log detail-only' }))));
  inUse = steady(root, () => { if (!root.hidden && live.connected) render(live.state); });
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
  const at = id => root.querySelector(id);
  if (!inUse(at('#dash-gpu'))) renderGpu(st);
  if (!inUse(at('#dash-busy'))) renderBusy(at('#dash-busy'), st?.busy);
  if (st && !inUse(at('#dash-heat'))) renderHeat(at('#dash-heat'), st.heat);
  if (!inUse(at('#dash-working'))) renderWorking(st);
  if (!inUse(at('#dash-waiting'))) renderWaiting(st);
  if (!inUse(at('#dash-events'))) renderEvents(st);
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
  const report = rep && state !== 'open' && !stale ? reportText(rep, st) : '', hot = state === 'paused' && !!st?.heat?.tripped;
  const now = JSON.stringify([state, stale, report, rep?.at, hot]);
  if (now === drawnSwitch || (!changed && inUse(el))) return;
  drawnSwitch = now;
  swap(el,
    h('div', { class: 'switch-read' },
      h('span', { class: 'switch-sign', 'aria-hidden': 'true' }, icon(stale ? 'off' : POSITIONS[state] ? state : 'open', 20)),
      h('div', { class: 'switch-words' },
        h('h2', { class: 'eyebrow', text: stale ? 'Last known' : 'Atlas' }),
        h('div', { class: 'switch-now', 'aria-live': 'polite' }, h('span', { text: pos.label })),
        h('p', { class: 'switch-text', text: stale ? 'Atlas is not answering, so this may be out of date.' : hot ? 'Atlas paused itself because this PC got too hot. Running work kept its place. Press Open when it has cooled down.' : pos.text }),
        report ? h('p', { class: 'report' }, report, ' ', h('span', { class: 'report-at', text: `(at ${clock(rep.at)})` })) : null)),
    h('div', { class: 'switch-keys', role: 'group', 'aria-label': 'Atlas' },
      BUTTONS.map(b => {
        const on = b.state === state;
        const btn = h('button', { type: 'button', class: `key ${b.tone}${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', 'data-key': 'sw-' + b.action },
          icon(stale ? 'lock' : b.state, 16),
          // The lit key carries the name of the position, so it agrees with the big word beside it.
          h('span', { class: 'key-label', text: on && !stale ? pos.label : b.label }),
          h('span', { class: 'key-hint', text: stale ? 'Not available now' : on ? 'You are here' : b.hint }));
        btn.addEventListener('click', () => press(b, btn));
        return btn;
      })));
}

// ---------------- graphics card: one bar, a piece for each loaded model ----------------

function drawBar(loaded, other, free, total, label, card) {
  // Not "plenty" while the Models screen says that other programs use much of the card.
  const share = total ? free / total : 0, much = card && heldByOthers(other, total);
  gpuEls.bar.setAttribute('aria-label', label);
  const piece = (cls, size, title) => (size > 0 ? h('span', { class: cls, title, style: { width: `${Math.min(100, size / total * 100)}%` } }) : null);
  swap(gpuEls.bar, loaded.map(l => piece('atlas', Number(l.vramMb) || 0, l.name)), piece('other', other, 'Other programs'));
  // One plain sentence. The Detailed view adds the figures below it.
  swap(gpuEls.words, h('strong', { text: share >= 0.4 && !much ? 'Plenty of room' : share >= 0.15 ? 'Some room left' : 'Nearly full' }), h('span', { text: `${mem(free)} free of ${mem(total)}` }));
}

function renderGpu(st) {
  if (!st) return;
  const g = st.gpu || {};
  const loaded = st.loaded || [];
  const atlas = loaded.reduce((a, l) => a + (Number(l.vramMb) || 0), 0);
  const other = Math.max(0, (g.usedMb || 0) - atlas);
  const free = Math.max(0, g.freeMb || 0);
  const total = g.totalMb || atlas + other + free || 1;
  const system = g.kind === 'system';

  swap(gpuEls.head,
    h('h2', { text: 'Graphics card memory' }), h('span', { class: 'panel-meta', text: system ? '' : g.name || 'Unknown card' }),
    h('button', { type: 'button', class: 'btn small', 'data-key': 'keep-loaded', onclick: () => keepLoaded() }, icon('models', 14), h('span', { text: 'Keep models loaded' })));
  swap(gpuEls.note, system ? h('p', { class: 'note warn' }, icon('warn', 16), h('span', { text: 'No graphics card was found. Models run on the processor, slowly.' })) : null);
  drawBar(loaded, other, free, total, `${system ? 'Memory of this computer' : 'Graphics memory'}: ${mem(atlas)} Atlas models, ${mem(other)} other programs, ${mem(free)} free, of ${mem(total)}`, !system);
  swap(gpuEls.legend,
    h('li', {}, h('i', { class: 'sw atlas' }), h('span', { text: 'Atlas models' }), h('b', { text: mem(atlas) })),
    h('li', {}, h('i', { class: 'sw other' }), h('span', {}, h('span', { text: 'Other programs' }), system || other < 1 ? null : [' ', programsButton('gpu-programs')]), h('b', { text: mem(other) })),
    h('li', {}, h('i', { class: 'sw free' }), h('span', { text: 'Free' }), h('b', { text: mem(free) })));
  swap(gpuEls.approx, g.exact === false ? h('p', { class: 'hint', text: system ? 'These numbers are for the whole memory of this computer. How much of it a model takes is not measured exactly.'
    : g.builtIn ? 'These numbers are approximate. The graphics are built into the processor and borrow ordinary memory, so what other programs leave free counts too.'
      : 'These numbers are approximate. This card does not report its memory exactly.' }) : null);
  swap(gpuEls.loaded,
    loaded.length === 0
      ? h('p', { class: 'row-sub', text: 'No model is loaded. The room is free for other programs.' })
      : h('ul', { class: 'rows' }, loaded.map(l => {
          const name = (st.brains || []).find(b => b.id === l.brainId)?.name || l.name;       // it may have been renamed since it was loaded
          const stateWord = l.state === 'busy' ? 'Working' : l.state === 'loading' ? 'Loading' : `Idle for ${dur(Date.now() - (l.lastUsed || l.loadedAt))}`;
          const btn = h('button', { type: 'button', class: 'btn small', title: l.kept ? 'Unload: frees the room a model takes. It is then no longer kept loaded.' : 'Unload: frees the room a model takes. Atlas loads it again when it is needed.', 'data-key': 'unload-' + l.brainId }, icon('unload', 14), h('span', { text: 'Unload' }));
          btn.addEventListener('click', () => unloadModel(btn, l.brainId, name));
          return h('li', { class: 'row-item model' },
            h('i', { class: 'sw atlas', 'aria-hidden': 'true' }),
            h('div', { class: 'grow' },
              h('div', { class: 'strong' }, nameNode(name)),
              h('div', { class: 'row-sub' }, h('span', { class: 'detail-only' }, h('span', { class: 'fig', text: mb(l.vramMb) }), system ? ' of memory' : ' of graphics memory'),
                h('span', { class: `pill ${l.state === 'busy' ? 'go' : l.state === 'loading' ? 'finish' : 'grey'}`, text: stateWord }), l.kept ? h('span', { class: 'pill grey', text: 'Kept loaded' }) : null)),
            btn);
        })));
}

// ---------------- what makes the PC busy ----------------

/** The processor and the memory, with everything that runs on this PC. In words first, and a bar. */
function renderBusy(el, b) {
  el.hidden = !b?.memTotalMb; if (el.hidden) return;
  const share = Math.round(b.memUsedMb / b.memTotalMb * 100), row = (name, pct, [tone, word], sub) => h('li', { class: 'heat-row' },
    h('div', { class: 'heat-top' }, h('span', { class: 'strong', text: name }), h('span', { class: `pill ${tone}`, text: word }), h('span', { class: 'heat-num', text: pct === null ? '--' : `${pct}%` })),
    h('div', { class: 'heat-bar', 'aria-hidden': 'true' }, h('span', { class: 'heat-fill', style: { width: `${pct ?? 0}%` } })), h('p', { class: 'row-sub', text: sub }));
  const cpu = b.cpuPct === null ? ['grey', 'Measuring'] : b.cpuPct >= 80 ? ['pause', 'Very busy'] : b.cpuPct >= 35 ? ['go', 'Working'] : ['go', 'Mostly free'];
  swap(el, h('div', { class: 'panel-head' }, h('h2', { text: 'How busy this PC is' })), h('ul', { class: 'heat-rows' },
    row('Processor', b.cpuPct, cpu, 'Atlas and every other program together.'),
    row('Memory', share, share >= 90 ? ['pause', 'Nearly full'] : share >= 70 ? ['go', 'Some room left'] : ['go', 'Plenty of room'], `${mem(b.memUsedMb)} of ${mem(b.memTotalMb)} in use. ${share >= 90 ? 'Close a program you do not need if the PC is slow.' : 'Large models may use some of the rest.'}`)));
}

// ---------------- working now ----------------

function progressOf(j, st) {
  if (j.state === 'paused') return h('span', { class: 'pill pause' }, icon('paused', 11), 'Paused, place saved');
  const loading = (st.loaded || []).find(l => l.brainId === j.brainId && l.state === 'loading');
  if (loading) return h('span', { class: 'doing', text: 'Starting the AI model...' });
  if (j.kind === 'image' || j.kind === 'video') {
    const p = j.progress;
    if (j.kind === 'video' && p && !p.total && stageWord(p.stage, 'video')) return h('span', { class: 'doing', text: `Now ${stageWord(p.stage, 'video')}...` });
    if (!p || !p.total) return h('span', { class: 'doing', text: 'Getting ready...' });
    return h('div', { class: 'prog' }, stepBar(p), h('span', { class: 'prog-text', text: stepText(p, j.kind) }));
  }
  return h('span', { class: 'doing live', title: TOKENS_HINT }, j.thinking ? 'Thinking' : 'Writing', j.tokensOut ? h('span', { class: 'fig detail-only', text: ` · ${j.tokensOut} tokens so far` }) : '');
}

/** Stops one piece of work, running or waiting. */
function stopButton(j) {
  const btn = h('button', { type: 'button', class: 'btn small danger-outline', 'data-key': 'stopjob-' + j.id }, icon('stop', 14), h('span', { text: 'Stop this' }));
  btn.addEventListener('click', async () => {
    if (!(await confirmBox('Stop this one?', `${(j.userName || who(j.userId))}'s ${kindWord(j.kind).toLowerCase()} will end now. What was done so far is kept.`, 'Stop it'))) return;
    act(btn, () => api(`/api/jobs/${encodeURIComponent(j.id)}/stop`, { method: 'POST' }));
  });
  return btn;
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
        const btn = stopButton(j);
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

/** Takes every waiting request out of the line. What runs goes on. */
function clearButton(waits) {
  if (!waits.length) return null;
  const btn = h('button', { type: 'button', class: 'btn small danger-outline queue-clear', 'data-key': 'queue-clear' }, icon('remove', 14), h('span', { text: 'Clear queue' }));
  btn.addEventListener('click', async () => {
    const n = waits.length, others = waits.filter(x => x.userId !== 'owner').length;
    const words = [n === 1 ? '1 waiting request will be removed.' : `${n} waiting requests will be removed.`,
      others === 0 ? '' : others === 1 ? '1 of them is from another person or PC.' : `${others} of them are from other people or PCs.`,
      'This cannot be undone. Running work goes on.'].filter(Boolean);
    if (!(await confirmBox('Clear the queue?', words, 'Clear queue'))) return;
    act(btn, async () => {
      const { removed } = await api('/api/queue/clear', { method: 'POST', body: { ids: waits.map(x => x.id) } });
      toast(removed === 1 ? 'Removed 1 waiting request.' : `Removed ${removed} waiting requests.`);
    });
  });
  return btn;
}

function renderWaiting(st) {
  const el = root.querySelector('#dash-waiting');
  if (!st) return;
  const q = st.queue || [];
  el.hidden = q.length === 0;      // "Nobody else is waiting" stands above already
  swap(el, q.length === 0 ? null : [h('h3', { class: 'sub-head' }, h('span', { text: 'Waiting in line' }), h('span', { class: 'count', text: String(q.length) }), clearButton(q.filter(x => x.waits))),
      h('ol', { class: 'rows numbered' }, q.map(item => h('li', { class: 'row-item' },
        h('div', { class: 'grow' },
          h('div', { class: 'strong' }, `${(item.userName || who(item.userId))} · ${kindWord(item.kind)} · `, nameNode(item.brainName)),
          h('div', { class: 'row-sub', text: plainReason(item.reason) })),
        h('span', { class: 'fig nowrap wait-time', text: `waiting ${dur(item.waitingMs)}` }),
        // Not for a test of a model or a loan: those have no request behind them.
        item.kind ? stopButton(item) : null)))]);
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
  root.querySelector('#dash-pool-box').hidden = !p?.on || !p.peers;
  root.querySelector('#dash-link').hidden = !p || p.peers > 0;
  if (!p?.on) return;
  const all = p.peers > 0 && p.reachable === p.peers;
  swap(el,
    h('span', { class: 'kind-ico', 'aria-hidden': 'true' }, icon('server', 17)),
    h('span', { class: 'grow' },
      h('span', { class: 'strong', text: `${p.reachable} of ${p.peers} linked ${p.peers === 1 ? 'PC' : 'PCs'} answering` }),
      h('span', { class: 'row-sub', text: p.auto ? 'Your requests may go to a free PC when this PC is busy.' : 'A request goes to another PC only when you pick a brain there.' })),
    h('span', { class: `pill ${all ? 'go' : p.reachable ? 'pause' : 'stop'}`, text: all ? 'All answering' : p.reachable ? 'Some not answering' : 'None answering' }),
    icon('right', 16));
}

function renderSafety(v) {
  const el = root.querySelector('#dash-safety');
  if (!el) return;
  if (!v) { swap(el, h('div', { class: 'panel-head' }, h('h2', { text: 'Safety' })), h('p', { class: 'muted', text: 'Checking...' })); return; }
  const w = verdictWords(v);
  swap(el, h('a', { class: `safe-card ${w.state === 'good' ? 'go' : 'pause'}`, href: '#/settings/safety', 'data-key': 'open-safety' },
    h('span', { class: 'check-sign' }, icon(w.state === 'good' ? 'check' : 'warn', 16)),
    h('span', { class: 'grow' }, h('span', { class: 'strong', text: w.line }), h('span', { class: 'row-sub', text: w.sub })), icon('right', 16)));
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
