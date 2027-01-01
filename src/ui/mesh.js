// Mesh: every PC that shares its models and its queue, as a live map. Also shown in a window of its own
// (mesh.html), so nothing here may import app.js: everything comes in through init().
import { h, swap, api, act, toast, dur, mem, ago, plural, num, friendlyName, cap, loadFailed } from './util.js';
import { startLink } from './link.js';
import { icon } from './icons.js';
import { acrossLink } from './brains-across.js';
import { option } from './safety.js';
import { optionsList } from './answer-tools.js';
import { createMap, legend, lineSample, LINK, linkOf, known, waitingOf, runningOf, POSITION, seconds } from './mesh-map.js';

const POOL = '/#/people/pool';
let root, live, windowed = false, map;
let view = null, error = '', gotAt = 0, picked = '', allChoices = false;
let scores = null, scoresError = '', scoresAt = 0, task = '';
let trial = { text: '', busy: false, out: null, error: '' };
const els = {}, drawn = {};

export function init(el, l, o = {}) {
  root = el; live = l; windowed = !!o.windowed;
  map = createMap({
    pick, add: POOL, onAdd: windowed ? toPool : startLink,
    // In its own window the map takes all the height there is.
    tall: () => (windowed ? Math.round(window.innerHeight / (Number(getComputedStyle(document.documentElement).getPropertyValue('--scale')) || 1)) - 28 - [els.head, els.invite, els.foot].reduce((a, x) => a + (x?.offsetHeight || 0), 0) : 0),
  });
  els.summary = h('p', { class: 'mesh-summary' });
  els.legend = h('div'); els.guests = h('p', { class: 'mesh-guests', hidden: true });
  els.invite = h('div', { class: 'mesh-invite', hidden: true });
  els.note = h('div', { class: 'mesh-problem' });
  els.open = windowed ? null : h('button', { type: 'button', class: 'btn small mesh-window', 'data-key': 'mesh-window', onclick: openWindow }, icon('window', 16), h('span', { text: 'Open in its own window' }));
  els.more = h('a', { class: 'btn small mesh-more', href: POOL, 'data-key': 'mesh-add-more', hidden: true, onclick: windowed ? toPool : startLink }, icon('plus', 16), h('span', { text: 'Link another PC' }));
  els.panel = h('div', { class: 'panel mesh-map' }, els.head = h('div', { class: 'mesh-map-head' }, els.summary, els.more), els.invite, map.el, els.foot = h('div', { class: 'mesh-map-foot' }, els.legend, els.guests));
  els.detail = h('div', {}); els.shareWork = h('div', { class: 'mesh-share' }); els.shareVotes = h('div', { class: 'mesh-share' });
  els.detailBox = h('div', { class: 'mesh-detail', id: 'mesh-detail' }, els.detail, els.shareWork);
  els.choices = h('div', { class: 'panel', id: 'mesh-choices' });
  els.prefs = h('div', { class: 'panel', id: 'mesh-prefs' });
  els.trial = h('div', { class: 'panel', id: 'mesh-trial' });
  els.rank = h('div', {}); els.rankBox = h('div', { class: 'panel', id: 'mesh-rank' }, els.rank, els.shareVotes);
  els.body = h('div', { class: 'mesh-body', hidden: true },
    els.top = h('div', { class: 'mesh-top' }, els.panel, els.detailBox),
    windowed ? null : acrossLink('mesh-across'),
    h('div', { class: 'mesh-pair' }, h('div', { class: 'stack' }, els.prefs, els.trial), els.choices), els.rankBox);
  root.append(h('div', { class: 'page-head' }, h('h1', { text: 'Mesh' }), els.open, h('p', { class: 'lead', text: 'Your PCs, the models they share, and what each one is working on right now.' })), els.note, els.body);
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && picked && !document.querySelector('dialog[open]')) { const k = picked; pick(k); root.querySelector(`[data-key="mesh-node-${CSS.escape(k)}"]`)?.focus(); } });
  let seen = '';
  live.on('mesh', () => soon());
  live.on('state', st => {
    // This PC's own work shows at once, whether or not the mesh says something new.
    const k = JSON.stringify([st.switch?.state, (st.jobs || []).map(j => [j.id, j.state]), (st.queue || []).map(j => j.id), (st.loaded || []).map(m => [m.brainId, m.state]), st.pool || null]);
    if (k !== seen || Date.now() - gotAt > 14_000) { seen = k; soon(); }
  });
  live.on('connection', on => { if (on) soon(); });
  live.on('look', () => { if (view) render(); });
  document.addEventListener('visibilitychange', () => soon());
  window.addEventListener('resize', () => { if (view && !root.hidden) { els.top.classList.toggle('beside', !!picked && roomBeside()); map.fit(); } });
  setInterval(tick, 1000);
  renderTrial();
}

export function show() { if (!view) render(); load(); loadScores(); map.wake(); }

// ---------------- reading ----------------

const inFront = () => !root.hidden && !document.hidden;
let timer = 0, busy = false, again = false;
/** News can come many times a second: ask at most a few times a second, and never twice at once. */
function soon() {
  if (!inFront()) return;
  if (busy) { again = true; return; }
  if (!timer) timer = setTimeout(() => { timer = 0; load(); }, Math.max(60, 350 - (Date.now() - gotAt)));
}
async function load() {
  if (busy) { again = true; return; }
  busy = true;
  try { take(await api('/api/mesh', { noPin: true })); error = ''; }
  catch (e) { error = e.message; }
  gotAt = Date.now(); busy = false;
  render();
  if (again) { again = false; soon(); }
  if (view && Date.now() - scoresAt > 20_000) loadScores();
}
let viewAt = Date.now();
function take(v) {
  if (!v || !v.me) return;
  v.nodes = (v.nodes || []).slice(0, 40); v.me.key = 'me';
  view = v; viewAt = Date.now();
}
async function loadScores() {
  if (!inFront()) return;
  scoresAt = Date.now();
  try { scores = await api('/api/mesh/scores', { noPin: true }); scoresError = ''; } catch (e) { scoresError = e.message; }
  renderRank();
}

// ---------------- drawing ----------------

const nodeOf = key => (key === 'me' ? view.me : view.nodes.find(n => n.key === key));
/** Redraw a part only when what it shows has changed, so a selection or a half-made click is not disturbed. */
function part(name, data, draw) { const k = JSON.stringify(data); if (drawn[name] === k) return; drawn[name] = k; draw(); }

function render() {
  part('note', [error, !!view], () => swap(els.note, error ? loadFailed(view ? `The mesh could not be read just now, so this may be out of date. ${error}` : error, load) : view ? null : h('p', { class: 'working', text: 'Looking at the mesh...' })));
  els.body.hidden = !view;
  if (!view) return;
  if (picked && !nodeOf(picked)) picked = '';
  renderHead();
  els.top.classList.toggle('beside', !!picked && roomBeside());
  map.update(view, picked);
  // Times run on between two readings (tick), so they are not a reason to draw again.
  const still = n => ({ ...n, waitMs: 0, lastNewsAt: 0, rttMs: 0, busyPct: 0, work: (n.work || []).map(w => ({ ...w, leftMs: Number.isFinite(w.leftMs), forMs: 0 })) });
  if (picked) part('detail', ['one', picked, still(nodeOf(picked)), view.auto, view.on], () => renderOne(nodeOf(picked)));
  else part('detail', ['all', still(view.me), view.nodes.map(still)], renderAll);
  part('choices', [view.decisions, allChoices], renderChoices);
  part('prefs', [view.mode, view.shareWork, view.shareVotes, view.on, view.auto, view.nodes.length], renderPrefs);
  els.shareWork.hidden = !!picked;          // it is about this PC's own queue
  tick();
}

function renderHead() {
  const n = view.nodes, up = n.filter(x => linkOf(x) === 'live' || linkOf(x) === 'late' || linkOf(x) === 'older').length;
  const all = [view.me, ...n.filter(known)], running = all.reduce((a, x) => a + runningOf(x), 0), waits = all.reduce((a, x) => a + waitingOf(x), 0);
  const alone = !view.on || !n.length;
  part('head', [up, n.length, running, waits, alone, view.on], () => {
    swap(els.summary, h('strong', { text: alone ? 'Only this PC' : `${plural(n.length + 1, 'PC')} in your mesh` }),
      h('span', { text: [alone ? '' : `${up} of ${n.length} other${n.length === 1 ? '' : 's'} answering`, running ? `${running} running` : 'nothing running', waits ? `${waits} waiting` : 'nothing waiting'].filter(Boolean).join(', ') }));
    els.invite.hidden = !alone; els.more.hidden = alone;
    const go = h('a', { class: 'btn primary', href: POOL, 'data-key': 'mesh-add', onclick: windowed ? toPool : n.length ? null : startLink }, icon('plus', 17), h('span', { text: n.length ? 'Share work with my linked PCs' : 'Link another PC' }));
    swap(els.invite, h('div', { class: 'grow' }, h('p', { class: 'strong', text: !view.on && n.length ? 'Sharing work is off, so the other PCs are not asked for anything.' : 'This PC works on its own for now.' }),
      h('p', { text: 'Press this on both PCs, then Accept on one. The two then share their models and their waiting lines. Each request then goes to the best model on the PC that can do it soonest.' })), go);
  });
  part('legend', [[...new Set(n.map(linkOf))].sort(), (view.links || []).length > 0, (view.flows || []).map(f => f.state).sort()], () => swap(els.legend, legend(view)));
  // A PC that is on the map already is not named again.
  const g = (view.guests || []).filter(x => !x.nodeId || !nodeOf(x.nodeId));
  part('guests', g, () => { els.guests.hidden = !g.length; els.guests.textContent = g.length ? `${n.length ? 'Also allowed to' : 'PCs that may'} send work here: ${g.map(x => `${x.name}${x.live ? ' (linked now)' : ''}`).join(', ')}.` : ''; });
}

/** Room for the details beside the map: a wide window, and wider still when there are many PCs. */
const roomBeside = () => !windowed && !document.documentElement.classList.contains('le1180') && (view.nodes.length <= 8 || root.clientWidth >= 1360);

function pick(key) {
  picked = picked === key ? '' : key;
  render();
  if (!picked || roomBeside()) return;
  // On a phone or in a low window the details can be out of sight: bring their top into view.
  const r = els.detailBox.getBoundingClientRect(), low = window.innerHeight;
  if (r.top > low - 170) els.detailBox.scrollIntoView({ block: document.documentElement.classList.contains('le720') ? 'start' : 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

/** Brings the times on the screen up to date without asking again. */
function tick() {
  if (!view || root.hidden) return;
  const gone = live.connected === false ? 0 : Date.now() - viewAt;
  for (const el of els.detail.querySelectorAll('[data-work]')) {
    const [key, i] = JSON.parse(el.dataset.work), w = nodeOf(key)?.work?.[i];
    if (w) el.textContent = timeWords(w, gone);
  }
  for (const el of els.detail.querySelectorAll('[data-fact]')) {
    const [key, f] = JSON.parse(el.dataset.fact), n = nodeOf(key);
    if (n) { const words = FACT[f](n, gone); if (el.textContent !== words) el.textContent = words; }
  }
}
function timeWords(w, gone) {
  if (!Number.isFinite(w.leftMs)) return w.state === 'running' ? `running for ${seconds((w.forMs || 0) + gone)}` : `waiting for ${seconds((w.forMs || 0) + gone)}`;
  const left = w.leftMs - gone;
  if (left <= 0) return w.state === 'running' ? 'nearly done' : 'nearly its turn';
  return w.state === 'running' ? `about ${seconds(left)} left` : `takes about ${seconds(left)}`;
}
const FACT = {
  busy: n => `${Math.round(n.busyPct || 0)}%`,
  wait: (n, gone) => { const ms = (n.waitMs || 0) - gone; return ms < 1000 ? 'Can start now' : `About ${seconds(ms)}`; },
  trip: n => (Number.isFinite(n.rttMs) ? `${num(Math.max(1, n.rttMs))} ms` : 'Not measured'),
  news: n => (n.lastNewsAt ? ago(n.lastNewsAt) : 'None yet'),
  rest: n => (n.restUntil > Date.now() ? `Left alone for ${seconds(n.restUntil - Date.now())}, because its last work failed` : 'No'),
};
const fact = (n, f) => h('span', { 'data-fact': JSON.stringify([n.key, f]) });

// ---- queues ----

const modelWord = m => (m ? (/[:/_\\]|\.gguf$/i.test(m) ? friendlyName(m) : m) : 'Another model');
function workRow(n, w, i) {
  const running = w.state === 'running';
  return h('li', { class: `mesh-work${running ? ' running' : ''}${w.mine ? ' mine' : ''}` },
    h('span', { class: 'mesh-work-ico', 'aria-hidden': 'true' }, icon(w.kind === 'video' ? 'video' : w.kind === 'picture' || w.kind === 'image' ? 'picture' : 'try', 17)),
    h('div', { class: 'grow' },
      h('div', { class: 'mesh-work-top' }, h('span', { class: 'strong', text: cap(w.taskWords || w.task || 'Work') })),
      h('div', { class: 'row-sub mesh-work-top' }, h('span', { text: modelWord(w.model) }), w.mine ? h('span', { class: 'mesh-tag', text: 'Yours' }) : null, n.key === 'me' && w.who && !w.mine ? h('span', { class: 'mesh-tag quiet', text: `For ${w.who}` }) : null)),
    h('div', { class: 'mesh-work-end' }, h('span', { class: `mesh-run${running ? ' on' : ''}` }, icon(running ? 'open' : 'clock', 14), running ? 'Running' : 'Waiting'), h('span', { class: 'mesh-time', 'data-work': JSON.stringify([n.key, i]) })));
}
function queueList(n, most = 99) {
  const work = n.work || [];
  if (!known(n)) return h('p', { class: 'empty', text: 'What it is working on is not known right now.' });
  const some = [runningOf(n) ? `${runningOf(n)} running` : '', waitingOf(n) ? `${waitingOf(n)} waiting` : ''].filter(Boolean).join(', ') || 'nothing running or waiting';
  if (!work.length && n.hidden) return h('p', { class: 'empty', text: `${linkOf(n) === 'older' ? 'It runs an older Atlas, which only says how many' : 'It keeps its queue to itself and only says how many'}: ${some}.` });
  if (!work.length) return h('p', { class: 'empty', text: n.state && n.state !== 'open' ? 'Nothing is running or waiting.' : 'Nothing is running or waiting. It is free.' });
  const order = work.map((w, i) => [w, i]).sort((a, b) => (a[0].state === 'running' ? 0 : 1) - (b[0].state === 'running' ? 0 : 1) || a[1] - b[1]);
  return [h('ul', { class: 'mesh-queue' }, order.slice(0, most).map(([w, i]) => workRow(n, w, i))),
    work.length > most ? h('button', { type: 'button', class: 'linkish', 'data-key': 'mesh-more-' + n.key, onclick: () => pick(n.key) }, `Show ${work.length - most} more`) : null];
}
const linkWord = n => h('span', { class: 'mesh-linkword' }, lineSample(linkOf(n)), h('span', { text: LINK[linkOf(n)] }));

function renderAll() {
  swap(els.detail, h('div', { class: 'panel-head' }, h('h2', { text: 'Queues' }), h('span', { class: 'mesh-tip', text: 'Press a PC on the map to see its models.' })),
    h('div', { class: 'mesh-queues' }, [view.me, ...view.nodes].map(n => h('section', { class: 'mesh-queue-row', 'aria-label': `Queue of ${n.name}` },
      h('h3', {}, h('button', { type: 'button', class: 'mesh-queue-name', 'data-key': 'mesh-q-' + n.key, onclick: () => pick(n.key) }, icon('server', 17), h('span', { text: n.name })), n.key === 'me' ? h('span', { class: 'mesh-tag quiet', text: 'This PC' }) : linkWord(n)),
      h('div', { class: 'mesh-queue-work' }, queueList(n, 4))))));
}

function renderOne(n) {
  const me = n.key === 'me', k = known(n), models = [...(n.models || [])].sort((a, b) => (b.loaded ? 1 : 0) - (a.loaded ? 1 : 0));
  const line = (name, value, cls) => h('div', { class: cls || null }, h('dt', { text: name }), h('dd', {}, value));
  const speed = m => (Number.isFinite(m.tps) && m.tps > 0 ? [h('span', { class: 'simple-only', text: `about ${num(Math.max(1, m.tps * .75))} words a second` }), h('span', { class: 'detail-only', text: `${num(m.tps)} tokens a second` })] : m.kind === 'picture' ? 'draws pictures' : m.kind === 'video' ? 'makes videos' : 'speed not measured yet');
  const card = n.gpu?.name ? `${n.gpu.name}${n.gpu.totalMb ? `, ${mem(n.gpu.freeMb || 0)} of ${mem(n.gpu.totalMb)} free` : ''}` : k ? 'No graphics card' : 'Not known';
  swap(els.detail,
    h('div', { class: 'mesh-one-head' }, h('span', { class: 'person-ico', 'aria-hidden': 'true' }, icon('server', 17)), h('h2', { class: 'mesh-one-name', text: n.name }), me ? h('span', { class: 'mesh-tag quiet', text: 'This PC' }) : linkWord(n),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'mesh-all', onclick: () => pick(n.key) }, icon('left', 15), h('span', { text: 'Show every queue' }))),
    !me && n.words ? h('p', { class: 'mesh-words', text: n.words }) : null,
    me ? null : h('p', {}, h('a', { class: 'btn small', href: `${POOL}/${n.key}`, 'data-key': 'mesh-to-pool', onclick: windowed ? toPool : null }, icon('sliders', 15), h('span', { text: 'Rename, remove or change what it may do' }))),
    h('div', { class: 'mesh-one' },
      h('div', {}, h('h3', { class: 'people-sub', text: 'Its queue' }), queueList(n)),
      h('div', {}, h('h3', { class: 'people-sub', text: me ? 'Its models' : 'Models it lends you' }),
        models.length ? h('ul', { class: 'mesh-models' }, models.map(m => h('li', {}, h('span', { class: 'mesh-work-ico', 'aria-hidden': 'true' }, icon(m.kind === 'video' ? 'video' : m.kind === 'picture' ? 'picture' : 'try', 17)),
          h('div', { class: 'grow' }, h('div', { class: 'strong', text: m.name || modelWord(m.family) }), h('div', { class: 'row-sub' }, speed(m))),
          h('span', { class: `mesh-loaded${m.loaded ? ' on' : ''}` }, m.loaded ? icon('check', 14) : icon('clock', 14), m.loaded ? 'Ready' : Number.isFinite(m.loadMs) && m.loadMs > 0 ? `Starts in about ${seconds(m.loadMs)}` : 'Asleep, starts when needed'))))
          : h('p', { class: 'empty', text: k ? (me ? 'There is no model on this PC yet.' : 'It lends you no model yet. Its owner chooses that.') : 'Its models are not known right now.' })),
      h('div', {}, h('h3', { class: 'people-sub', text: 'How it is' }), h('dl', { class: 'mesh-facts' },
        me ? null : line('Link', LINK[linkOf(n)]),
        line('Atlas', k ? POSITION[n.state] || POSITION.open : 'Not known'),
        line('Busy, last ten minutes', k ? fact(n, 'busy') : 'Not known'),
        line('Wait for new work', k ? fact(n, 'wait') : 'Not known'),
        line('Graphics card', card),
        me ? null : line('Reply time', fact(n, 'trip')),
        me ? null : line('Last heard from', fact(n, 'news')),
        me ? null : line('Work you sent there', num(n.sentHere || 0)),
        me || !(n.restUntil > Date.now()) ? null : line('Resting', fact(n, 'rest')),
        me ? null : line('Sent there by itself', !view.auto ? 'No, that is off for every PC' : n.auto === false ? 'No, only when you pick it' : 'Yes, Atlas may send work there'),
        me || !Number.isFinite(n.trust) ? null : line('Keeps its promised times', `${Math.round(n.trust * 100)}% trusted`, 'detail-only')))));
}

// ---- recent choices ----

/** The reason often opens with the kind of task. Where that stands above it already, it is not said twice. */
const reason = d => { const t = `${d.taskWords}: `, w = String(d.why || ''); return d.taskWords && w.startsWith(t) ? w.slice(t.length) : w; };

function renderChoices() {
  const list = view.decisions || [], shown = allChoices ? list : list.slice(0, 5);
  swap(els.choices, h('div', { class: 'panel-head' }, h('h2', { text: 'Recent choices' }), h('span', { class: 'panel-meta detail-only', text: list.length ? `last ${list.length}` : '' })),
    list.length ? h('ol', { class: 'mesh-choices' }, shown.map(d => h('li', {},
      h('div', { class: 'mesh-choice-top' }, h('span', { class: 'strong', text: cap(d.taskWords || d.task || 'Work') }), h('span', { class: 'mesh-choice-to' }, icon('send', 14), h('span', { text: [modelWord(d.model), d.where ? `on ${d.where}` : ''].filter(Boolean).join(' ') })), h('span', { class: 'mesh-when', text: ago(d.at) })),
      h('p', { text: reason(d) }),
      d.ms > 0 ? h('p', { class: 'row-sub detail-only', text: `Expected to take about ${dur(d.ms)}` }) : null)))
      : h('p', { class: 'empty', text: 'None yet. Ask something with "Automatic (Atlas chooses)" and the reason for the choice appears here.' }),
    list.length > 5 ? h('button', { type: 'button', class: 'linkish', 'data-key': 'mesh-choices-all', 'aria-expanded': String(allChoices), onclick: () => { allChoices = !allChoices; render(); } }, allChoices ? 'Show fewer' : `Show all ${list.length}`) : null);
}

// ---- preferences ----

function renderPrefs() {
  const save = (body, btn, said, pinFor) => act(btn, async () => { try { take(await api('/api/mesh', { method: 'POST', body, pinFor })); toast(said); } catch (e) { if (!e.cancelled) toast(e.message, true); } drawn.prefs = ''; render(); });
  const mode = (key, name, sub, tag) => option(view.mode === key, name, sub, tag, 'mesh-mode-' + key, btn => save({ mode: key }, btn, `Saved: ${name.toLowerCase()}.`, 'change how it chooses a model'));
  const tick1 = (key, words, sub, on, off) => {
    const box = h('input', { type: 'checkbox', id: 'mesh-' + key, 'data-key': 'mesh-' + key, checked: !!view[key] });
    box.addEventListener('change', () => save({ [key]: box.checked }, box, box.checked ? on : off, 'change what your mesh shares'));
    return h('label', { class: 'check-line pool-choice', for: 'mesh-' + key }, box, h('span', {}, words, h('span', { class: 'check-sub', text: sub })));
  };
  const place = !view.on ? 'Sharing work is off, so all work stays on this PC. ' : !view.auto ? 'Work goes to another PC only when you pick one of its brains. ' : 'Which PCs are linked, and what may go to them, is set under "Share with other PCs". ';
  swap(els.prefs,
    h('h2', { class: 'question', id: 'q-mesh', text: 'How should Atlas choose?' }),
    h('p', { class: 'question-sub', text: 'This is for requests left on "Automatic (Atlas chooses)". A brain you pick by hand is always used as you picked it.' }),
    h('div', { class: 'options mesh-modes', role: 'radiogroup', 'aria-labelledby': 'q-mesh' },
      mode('balanced', 'Balanced', 'A good answer without a long wait.', 'Recommended'),
      mode('best', 'Best answers', 'The best model, even if you wait longer.'),
      mode('fastest', 'Fastest', 'Whatever can answer soonest.')),
    h('p', { class: 'mesh-pool-note' }, place, h('a', { href: POOL, 'data-key': 'mesh-pool', onclick: windowed ? toPool : null, text: 'Open "Share with other PCs"' })));
  // What is shared stands under the thing that is shared: the queue under the queues, the votes under the rankings.
  swap(els.shareWork, tick1('shareWork', 'Share my queue with my other PCs', 'They see what kind of work is waiting here and for how long, so they can plan around it. Never the words, and never who asked.', 'Saved: your other PCs can see your queue.', 'Saved: your queue stays on this PC.'));
  swap(els.shareVotes, tick1('shareVotes', 'Share my votes with my other PCs', 'Your thumbs up and down then help them choose too. Only the totals for each model are sent.', 'Saved: your votes help your other PCs.', 'Saved: your votes stay on this PC.'));
}

// ---- try the choice ----

function renderTrial() {
  const input = h('textarea', { id: 'mesh-try', rows: 2, 'data-key': 'mesh-try', value: trial.text, maxlength: 4000, placeholder: 'For example: write a small web page for my bakery' });
  input.addEventListener('input', () => { trial.text = input.value; });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); input.form.requestSubmit(); } });
  const form = h('form', { onsubmit: async e => {
    e.preventDefault();
    if (!trial.text.trim() || trial.busy) return;
    trial.busy = true; trial.error = ''; renderTrial();
    try { trial.out = await api('/api/mesh/explain', { method: 'POST', body: { text: trial.text.trim() }, noPin: true }); } catch (x) { trial.out = null; trial.error = x.message; }
    trial.busy = false; renderTrial();
  } },
  h('div', { class: 'field' }, h('label', { for: 'mesh-try', text: 'Type a request to see who would get it. It is not run.' }), input),
  h('div', { class: 'row end' }, h('button', { type: 'submit', class: 'btn', 'data-key': 'mesh-try-go', disabled: trial.busy }, icon('eye', 16), h('span', { text: 'Show the choice' }))));
  const r = trial.out;
  swap(els.trial, h('div', { class: 'panel-head' }, h('h2', { text: 'Test the choice' })), form,
    trial.error ? h('p', { class: 'note bad', role: 'alert', text: trial.error }) : null,
    r ? h('div', { class: 'mesh-trial-out', role: 'status' }, h('p', {}, h('strong', { text: `${cap(r.taskWords || r.task || 'Work')}. ` }), h('span', { text: reason(r) })), optionsList(r.options)) : null);
}

// ---- rankings ----

function renderRank() {
  if (!scores) { swap(els.rank, h('div', { class: 'panel-head' }, h('h2', { text: 'Model rankings' })), h('p', { class: scoresError ? 'note bad' : 'working', text: scoresError || 'Reading the rankings...' })); return; }
  const tasks = scores.tasks || [];
  if (!tasks.some(t => t.id === task)) task = tasks[0]?.id || '';
  part('rank', [scores, task, scoresError], () => {
    const now = tasks.find(t => t.id === task);
    const rows = (scores.models || []).filter(m => m.scores?.[task]).sort((a, b) => b.scores[task].score - a.scores[task].score);
    const chips = h('div', { class: 'seg-buttons mesh-chips', role: 'group', 'aria-label': 'Kind of task' }, tasks.map(t => h('button', { type: 'button', class: `seg-btn${t.id === task ? ' on' : ''}`, 'aria-pressed': String(t.id === task), 'data-key': 'mesh-task-' + t.id, onclick: () => { task = t.id; renderRank(); }, text: cap(t.words || t.id) })));
    swap(els.rank, h('div', { class: 'panel-head' }, h('h2', { text: 'Model rankings' })),
      h('p', { class: 'question-sub', text: 'How well each model does at each kind of task. The mark starts from what the model is, and moves with the thumbs people give to answers. Your own stars count most.' }),
      scoresError ? h('p', { class: 'note bad', text: scoresError }) : null, chips,
      rows.length ? h('table', { class: 'table mesh-table' }, h('caption', { class: 'sr-only', text: `Models ranked for: ${now?.words || task}` }),
        h('thead', {}, h('tr', {}, ['Model', 'Mark', 'Votes', 'Your stars'].map(t => h('th', { scope: 'col', text: t })))),
        h('tbody', {}, rows.map((m, i) => rankRow(m, m.scores[task], i, now))))
        : h('p', { class: 'empty', text: 'No model does this kind of task yet.' }));
  });
}
function rankRow(m, sc, i, t) {
  const mark = Math.max(0, Math.min(100, Math.round(sc.score || 0))), name = m.name || modelWord(m.family), stars = sc.stars || 0;
  const set = (n, btn) => act(btn, async () => {
    try {
      const out = await api('/api/mesh/stars', { method: 'POST', body: { family: m.family, task: t.id, stars: n }, pinFor: n ? `give ${name} ${plural(n, 'star')}` : `clear the stars of ${name}` });
      if (out && out.models && out.tasks) scores = out; else await loadScores();
      toast(n ? `Saved: ${plural(n, 'star')} for ${name}.` : `Saved: your stars for ${name} are cleared.`);
    } catch (e) { if (!e.cancelled) toast(e.message, true); }
    renderRank();
  });
  return h('tr', {},
    h('td', { class: 'mesh-rank-name' }, h('div', { class: 'mesh-rank-in' }, h('span', { class: 'mesh-place', 'aria-hidden': 'true', text: String(i + 1) }), h('div', {}, h('strong', { text: name }), h('div', { class: 'row-sub', text: (m.where || []).length ? `On ${m.where.map(w => (w === 'This PC' ? 'this PC' : w)).join(', ')}` : '' })))),
    h('td', { class: 'mesh-mark' }, h('div', { class: 'mesh-mark-in' }, h('span', { class: 'fig', text: String(mark) }), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: { width: mark + '%' } })))),
    h('td', { class: 'mesh-votes' }, h('span', { class: 'mesh-vote', title: 'Good' }, icon('thumbup', 16), h('span', { class: 'sr-only', text: 'Good: ' }), num(sc.up || 0)), h('span', { class: 'mesh-vote', title: 'Not good' }, icon('thumbdown', 16), h('span', { class: 'sr-only', text: 'Not good: ' }), num(sc.down || 0)), h('div', { class: 'row-sub detail-only', text: `${plural(sc.runs || 0, 'run')}` })),
    h('td', { class: 'mesh-stars' }, h('div', { class: 'mesh-stars-in', role: 'group', 'aria-label': `Your stars for ${name}: ${stars ? stars + ' of 5' : 'none'}` },
      [1, 2, 3, 4, 5].map(n => h('button', { type: 'button', class: `mesh-star-btn${n <= stars ? ' on' : ''}`, 'data-key': `mesh-star-${m.family}-${n}`, 'aria-pressed': String(n === stars), 'aria-label': plural(n, 'star'), onclick: e => set(n === stars ? null : n, e.currentTarget) }, icon(n <= stars ? 'starfull' : 'star', 21))),
      stars ? h('button', { type: 'button', class: 'linkish', 'data-key': `mesh-star-${m.family}-0`, onclick: e => set(null, e.currentTarget), text: 'Clear' }) : null)));
}

// ---------------- the window of its own ----------------

let other = null;
function openWindow() {
  if (other && !other.closed) { other.focus(); return; }
  other = window.open('/mesh.html', 'atlas-mesh');
}
/** From the window of its own, the Pool tab opens in the main window, where the menu is. */
function toPool(e) {
  let main = null;
  try { main = window.opener && !window.opener.closed && window.opener.location.origin === location.origin ? window.opener : null; } catch { /* not ours */ }
  if (!main) return;                 // no main window: the link opens here
  e.preventDefault();
  main.location.hash = new URL(e.currentTarget.href).hash; main.focus();
  toast('"Share with other PCs" is open in the main Atlas window.');
}
