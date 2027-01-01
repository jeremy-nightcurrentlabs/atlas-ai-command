// Proof: ask for something that can be tried out, agree what "done" means, and let models try until a sealed exam is passed.
// Four moments on one screen: ask, agree, working, result. Beside them the earlier proofs. The core does the work
// (src/core/proof); this only shows it. Everything written here by a person or a model is put in as text, never as a page.
import { h, swap, api, act, modal, confirmBox, toast, conn, plural, dur, ago, when, bytes } from './util.js';
import { icon, mark } from './icons.js';
import { seal } from './safety.js';
import { remember } from './guards.js';
import { makePreview } from './ws-preview.js';

const EXAMPLES = [
  ['A small game', 'A game where I steer a basket with the arrow keys and catch falling apples. Show the score. Three missed apples and the game is over, with a button to play again.'],
  ['A calculator', 'A tip calculator: I type the bill, choose 10, 15 or 20 percent and how many people share. It shows the tip and what each person pays.'],
  ['A tool in one page', 'A shopping list: I can add things, tick them off and remove the ticked ones. It shows how many are left.'],
];
const BASICS = { opens: 'It opens without errors', shows: 'Something can be seen', answers: 'It does not freeze', alone: 'It needs nothing from the internet', named: 'Every agreed part is there' };
const PART = { button: 'button', field: 'field to type in', choice: 'choice', output: 'shows a result', area: 'area', function: 'function' };
const STATE = {
  planning: ['star', 'Getting ready'], agree: ['pause', 'Waiting for you'], exam: ['star', 'Working'], trying: ['star', 'Working'],
  done: ['go', 'Passed'], almost: ['pause', 'Not everything passed'], stopped: ['grey', 'Stopped'], failed: ['stop', 'Did not work'],
};
/** The sign and the word for where a proof stands. One that ended with a question about a check waits for its owner. */
const stand = p => (p.state === 'almost' && p.trouble ? STATE.agree : STATE[p.state] || STATE.failed);
const MOMENTS = ['Ask', 'Agree', 'Working', 'Result'];
const MOMENT = { planning: 1, agree: 1, exam: 2, trying: 2, done: 3, almost: 3, stopped: 3, failed: 3 };
const LONGEST = 200, MARKS = 48;

let root, live, first = true;
let home = null, homeError = '';                  // the last answer of GET /api/proof
let open = '', view = null, viewError = '';       // the proof in front. '' is the empty page to ask on
let checked = null;                               // a proof file from somebody else: { name, busy, out, error }
let drawnMain = '', drawnList = '', draft = null; // draft: what the owner is changing in the plan, kept apart from news
const els = {};
const url = (id, more = '') => `/api/proof/${encodeURIComponent(id)}${more}`;
const say = (b, w) => [icon(b, 17), h('span', { text: w })];
const low = at => when(at).replace(/^(Today|Yesterday) /, w => w.toLowerCase());     // inside a sentence
const list = v => (Array.isArray(v) ? v : []);

export function init(el, l) {
  root = el; live = l;
  els.said = h('p', { class: 'sr-only', role: 'status' });
  els.trouble = h('div', { class: 'proof-trouble' });
  els.steps = h('ol', { class: 'proof-steps', 'aria-label': 'Where this proof stands' });
  els.main = h('div', { class: 'proof-main' });
  els.list = h('aside', { class: 'panel proof-list', 'aria-label': 'Your proofs' });
  els.find = h('input', { type: 'search', class: 'proof-find', id: 'proof-find', placeholder: 'Search', 'aria-label': 'Search your proofs by name', autocomplete: 'off', hidden: true, oninput: () => renderList() });
  els.fresh = h('button', { type: 'button', class: 'btn proof-new', 'data-key': 'proof-new', onclick: () => go('') }, say('plus', 'Ask for something new'));
  // In a narrow window the list and the work take turns: this is the way back to the list.
  els.back = h('button', { type: 'button', class: 'btn ghost proof-back', 'data-key': 'proof-back', onclick: () => { go('', false); els.list.scrollIntoView({ block: 'start' }); const t = els.list.querySelector('h2'); t.tabIndex = -1; t.focus({ preventScroll: true }); } }, say('left', 'Your proofs'));
  els.list.addEventListener('keydown', e => {
    const p = e.key === 'Delete' && home?.proofs.find(x => 'proof-row-' + x.id === e.target.dataset?.key);
    if (p && (p.state === 'agree' || MOMENT[p.state] === 3)) { e.preventDefault(); removeRow(p); }       // one that is being worked on is stopped first
  });
  buildAsk();
  els.body = h('div', { class: 'proof-body' }, els.list, h('div', { class: 'proof-front' }, els.steps, els.main));
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Proof' }), h('div', { class: 'head-acts' }, els.back, els.fresh), h('p', { class: 'lead', text: 'Say what you want made. Atlas keeps trying until one passes a test that was fixed before the work began.' })),
    els.said, els.trouble,
    els.body);
  live.on('proof', e => { if (!root.hidden) soon(e?.id); });
  live.on('connection', on => { if (on && !root.hidden) soon(open); });
  live.on('state', () => { if (!root.hidden) render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !root.hidden) soon(open); });
  setInterval(() => { if (!root.hidden && !document.hidden) for (const t of root.querySelectorAll('[data-since]')) t.textContent = dur(Date.now() - Number(t.dataset.since)); }, 1000);
}

export async function show() {
  render();
  await loadHome();
  // The first time, go to the proof that is under way or waits for an answer, unless something is being typed.
  if (first && home) {
    first = false;
    const going = home.proofs.find(p => p.state === 'agree') || home.proofs.find(p => MOMENT[p.state] < 3);
    if (!open && !checked && !els.ask.value && going) return go(going.id, false);
  }
  if (open) loadView();
}

// ---------------- reading ----------------

let timer = 0, mine = false;
/** News can come many times a second: ask at most three times a second. News of another proof only changes the list. */
function soon(id) {
  if (!id || id === open || !view) mine = true;
  timer ||= setTimeout(() => { timer = 0; loadHome(); if (open && mine) loadView(); mine = false; }, 300);
}
let homeN = 0, viewN = 0;
async function loadHome() {
  const n = ++homeN;
  try {
    const v = await api('/api/proof', { noPin: true });
    if (n !== homeN) return;
    home = { room: v?.room || { can: false }, brains: list(v?.brains), suggest: v?.suggest || {}, proofs: list(v?.proofs) }; homeError = '';
  } catch (e) { if (n !== homeN) return; homeError = e.message; }
  render();
}
async function loadView() {
  const n = ++viewN, id = open;
  try {
    const v = await api(url(id), { noPin: true });
    if (n === viewN && id === open) took(v);
  } catch (e) {
    if (n !== viewN || id !== open) return;
    if (e.status === 404) { toast('That proof is no longer there.', true); go(''); return; }
    viewError = e.message; render();
  }
}
/** A fresh picture of the proof in front, from a read or as the answer to a button. */
function took(v) {
  if (!v || v.id !== open) return;
  viewN++;
  const before = view?.state;
  view = v; viewError = '';
  if (before && before !== v.state) els.said.textContent = `${v.title || 'Proof'}: ${stand(v)[1]}`;
  render();
}
function go(id, focus = true) {
  open = id; view = null; viewError = ''; checked = null; viewN++;
  render();
  // In a narrow window the list has made room for the work, and the pressed row went with it.
  if (focus && id && !els.list.offsetHeight) { document.activeElement?.blur(); lost = true; }
  if (id) loadView();
  if (focus && !id) els.ask.focus();
  // On a narrow window the list is under the work, so go up to what was opened.
  if (focus && els.steps.getBoundingClientRect().top < 0) root.scrollIntoView();
}

// ---------------- drawing ----------------

function render() {
  if (root.hidden) return;
  els.body.classList.toggle('at-work', !!open || !!checked);
  els.fresh.hidden = els.back.hidden = !open && !checked;
  renderTrouble();
  renderSteps();
  renderList();
  renderMain();
  // What is drawn while Atlas is not answering is switched off like the rest of the screen, and switched on again with it.
  if (!conn.online) for (const x of root.querySelectorAll('button, input, select, textarea')) if (!x.disabled) { x.disabled = true; x.dataset.offline = '1'; }
}

function renderTrouble() {
  const key = conn.online ? homeError : '';
  if (els.trouble.dataset.key === key) return;
  els.trouble.dataset.key = key;
  swap(els.trouble, key ? h('p', { class: 'note bad' }, icon('warn', 17), h('span', { text: key })) : null);
}

function renderSteps() {
  const at = checked ? -1 : open ? (view && view.state !== 'failed' ? MOMENT[view.state] ?? 0 : -1) : 0;
  els.steps.hidden = at < 0;
  if (els.steps.dataset.at === String(at)) return;
  els.steps.dataset.at = String(at);
  swap(els.steps, MOMENTS.map((w, i) => h('li', { class: i < at ? 'was' : i === at ? 'now' : '', 'aria-current': i === at ? 'step' : null },
    h('span', { class: 'proof-dot', 'aria-hidden': 'true' }, i < at ? icon('check', 13) : String(i + 1)), h('span', { text: w }), i < at ? h('span', { class: 'sr-only', text: ', done' }) : null)));
}

const FEW = 6;
function renderList() {
  const every = home?.proofs, rows = every?.filter(p => `${p.title || ''} ${p.ask || ''}`.toLowerCase().includes(els.find.value.trim().toLowerCase()));
  els.find.hidden = !every || (every.length < FEW && !els.find.value);
  const key = JSON.stringify([open, !!checked, every, els.find.value, Math.floor(Date.now() / 60_000)]);
  if (key === drawnList) return;
  drawnList = key;
  const at = els.list.querySelector('.proof-rows')?.scrollTop || 0;
  swap(els.list,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Your proofs' }), every?.length ? h('span', { class: 'count', text: String(every.length) }) : null), els.find,
    !rows ? null : rows.length ? h('ul', { class: 'proof-rows' }, rows.map(p => {
      const [tone, word] = stand(p);
      return h('li', {}, h('button', { type: 'button', class: `proof-row${p.id === open ? ' on' : ''}`, 'aria-current': p.id === open ? 'true' : null, 'data-key': 'proof-row-' + p.id, onclick: () => go(p.id) },
        h('span', { class: 'proof-row-name', text: p.title || 'Untitled' }), h('span', { class: 'proof-row-line' }, h('span', { class: `pill ${tone}`, text: word }),
          h('span', { class: 'proof-row-sub', text: `${ago(p.createdAt)}${p.tries ? `, ${plural(p.tries, 'try', 'tries')}` : ''}` }))));
    })) : h('p', { class: 'empty', text: every.length ? 'No proof has these words in its name.' : 'Nothing yet. What you ask for is listed here.' }));
  const box = els.list.querySelector('.proof-rows'); if (box) box.scrollTop = at;
}

function renderMain() {
  if (checked) return draw(JSON.stringify(['file', checked]), fileView);
  if (!open) { updateAsk(); return draw('ask', () => els.askPanel); }
  if (!view) return draw('wait' + open + viewError, () => h('div', { class: 'panel' }, viewError ? h('p', { class: 'note bad' }, icon('warn', 17), h('span', { text: viewError })) : h('span', { class: 'working', text: 'Opening...' })));
  // The plan being agreed is drawn once and then left alone, so news never takes away what is being typed.
  if (view.state === 'agree') { draw('agree' + open, agreeView); els.agreeNews?.(); return; }
  const sw = live.state?.switch?.state || 'open';
  if (MOMENT[view.state] < 3) return draw(JSON.stringify([view, sw]), () => workingView(sw));
  return draw(JSON.stringify(view), view.state === 'done' ? doneView : almostView);
}
let lost = false;
/** A button whose work draws the screen anew: the keyboard goes on at the new heading, or stays on the button when nothing came of it. */
async function press(btn, fn) {
  lost = true;
  const out = await act(btn, fn);
  if (out === undefined) { lost = false; if (btn.isConnected && document.activeElement === document.body) btn.focus({ preventScroll: true }); }
  return out;
}
function draw(key, make) {
  if (drawnMain === key) return;
  drawnMain = key;
  els.agreeNews = null;
  if (els.main.contains(document.activeElement)) lost = true;
  swap(els.main, make());
  // The button that was pressed is gone: a person with a keyboard or a screen reader goes on at the new heading.
  if (lost && document.activeElement === document.body) toHeading(); else lost = false;
}
function toHeading() { const t = els.main.querySelector('h2'); if (t) { lost = false; t.tabIndex = -1; t.focus({ preventScroll: true }); } }

// ---------------- 1. ask ----------------

function buildAsk() {
  els.ask = h('textarea', { id: 'proof-ask', rows: 5, maxlength: 4000, 'data-key': 'proof-ask', placeholder: 'For example: a page where I type two dates and it tells me how many days are between them', oninput: () => updateAsk() });
  els.askGo = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'proof-go' }, say('send', 'Next: see the plan'));
  els.room = h('div', { class: 'proof-room' });
  els.file = h('input', { type: 'file', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', accept: '.atlasproof,.json', onchange: () => { const f = els.file.files[0]; els.file.value = ''; if (f) checkFile(f); } });
  els.fileGo = h('button', { type: 'button', class: 'btn', 'data-key': 'proof-file', onclick: () => els.file.click() }, say('upload', 'Choose the proof file'));
  const form = h('form', { onsubmit: e => { e.preventDefault(); ask(); } },
    h('label', { class: 'proof-q', for: 'proof-ask', text: 'What should Atlas make?' }), els.ask,
    h('div', { class: 'proof-tryrow' }, h('span', { class: 'proof-tryword', text: 'Examples:' }),
      EXAMPLES.map(([name, words], i) => h('button', { type: 'button', class: 'proof-chip', 'data-key': 'proof-ex' + i, onclick: () => example(words) }, name))),
    h('div', { class: 'proof-fit' },
      h('p', {}, icon('check', 16), h('span', {}, h('strong', { text: 'Works for ' }), 'things that can be tried out: a small game, a calculator, a tool in one page, a set of functions.')),
      h('p', {}, icon('cross', 16), h('span', {}, h('strong', { text: 'Does not work for ' }), 'a letter, a picture, or anything that needs the internet. Use Try it for those.')),
      h('p', {}, icon('store', 16), h('span', { text: 'What you ask here and what is made stay in a folder of their own on this PC until you delete the proof.' }))),
    els.room,
    h('div', { class: 'row end proof-go' }, h('span', { class: 'hint grow', text: 'Nothing is made yet. First you see what Atlas thinks "done" means, and can change it.' }), els.askGo));
  els.ask.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ask(); } });
  els.askPanel = h('div', { class: 'stack' }, h('div', { class: 'panel proof-ask' }, form),
    h('div', { class: 'panel proof-check' }, h('div', { class: 'grow' }, h('h2', { text: 'Somebody sent you a proof file?' }),
      h('p', { text: 'Atlas looks whether it was changed and runs every check again on this PC. The work inside runs only in the closed test room.' })), els.file, els.fileGo));
}

async function example(words) {
  const own = els.ask.value.trim();
  if (own && !EXAMPLES.some(e => e[1] === own) && !(await confirmBox('Put the example in the box?', 'It takes the place of what you typed.', 'Use the example', false))) return;
  els.ask.value = words; els.ask.focus(); updateAsk();
}

function updateAsk() {
  const room = home?.room, brains = home?.brains;
  const why = !home ? '' : room.can !== true ? 'room' : !brains.length ? 'brains' : '';
  const key = why + (room?.why || '');
  if (els.room.dataset.key !== key) {
    els.room.dataset.key = key;
    swap(els.room, why === 'room' ? h('div', { class: 'note warn' }, icon('warn', 17), h('span', {}, h('strong', { text: 'The test room is not available on this PC, so nothing can be proved here. ' }), room.why || '', ' Earlier proofs can still be read.'))
      : why === 'brains' ? h('div', { class: 'note' }, icon('info', 17), h('span', {}, 'There is no brain that can write yet. ', h('a', { href: '#/brains/models', text: 'Get one on the Models screen.' }))) : null);
  }
  if (conn.online) { els.askGo.disabled = !home || !!why || !els.ask.value.trim() || els.askGo.dataset.busy === '1'; els.fileGo.disabled = !home || why === 'room'; }
}

async function ask() {
  const words = els.ask.value.trim();
  if (!words || els.askGo.disabled) return;
  els.askGo.dataset.busy = '1';
  const out = await press(els.askGo, () => api('/api/proof', { method: 'POST', body: { ask: words }, pinFor: 'start a new proof' }));
  delete els.askGo.dataset.busy;
  updateAsk();
  if (!out?.id) { lost = false; return; }
  els.ask.value = ''; lost = true;
  go(out.id, false); loadHome();
}

// ---------------- 2. agree ----------------

function untilMorning() {
  const d = new Date(); d.setHours(7, 0, 0, 0);
  if (d - Date.now() < 3_600_000) d.setDate(d.getDate() + 1);
  return new Date(Math.min(d, Date.now() + 24 * 3_600_000));       // Atlas tries for a day at most
}
/** How long Atlas may try. The choice lives in `keep`, so it survives a redraw. */
function howLong(keep, name) {
  keep.long ||= 'morning'; keep.tries ||= 20;
  const n = h('input', { type: 'number', class: 'narrow', min: 1, max: LONGEST, step: 1, value: keep.tries, 'aria-label': 'How many tries', 'data-key': name + '-n', oninput: () => { keep.tries = n.valueAsNumber; } });
  const pick = (key, words, sub) => {
    const r = h('input', { type: 'radio', name, value: key, checked: keep.long === key, 'data-key': `${name}-${key}`, onchange: () => { keep.long = key; } });
    // Typing or clicking in the number chooses it. Only passing through with the Tab key does not.
    if (key === 'tries') for (const e of ['input', 'pointerdown']) n.addEventListener(e, () => { r.checked = true; keep.long = key; });
    return h('label', { class: 'proof-long' }, r, h('span', {}, h('span', { class: 'strong' }, words), h('span', { class: 'hint', text: sub })));
  };
  return h('fieldset', { class: 'proof-longs' }, h('legend', { text: 'How long may Atlas try?' }),
    pick('morning', 'Until morning', `Until ${when(untilMorning()).replace(/^Today /, '')}`), pick('hour', '1 hour', 'It stops sooner when one passes'), pick('tries', ['Up to ', n, ' tries'], 'At most 24 hours'));
}
function readLong(keep) {
  if (keep.long === 'hour') return { hours: 1, tries: LONGEST };
  if (keep.long === 'morning') return { hours: Math.min(24, Math.max(.1, Math.round((untilMorning() - Date.now()) / 36_000) / 100)), tries: LONGEST };
  if (!Number.isInteger(keep.tries) || keep.tries < 1 || keep.tries > LONGEST) throw new Error(`Choose between 1 and ${LONGEST} tries.`);
  return { hours: 24, tries: keep.tries };
}

function agreeView() {
  const id = open, plan = view.plan || { title: view.title, kind: 'page', done: [], names: [] };
  if (draft?.id !== id) draft = { id, done: list(plan.done).map(String), worker: '', examiner: '' };
  const d = draft, rows = h('ol', { class: 'proof-done' }), undo = h('p', { class: 'proof-undo', role: 'status', hidden: true });
  const add = h('button', { type: 'button', class: 'btn small', 'data-key': 'proof-add', onclick: () => { d.done.push(''); lines(d.done.length - 1); } }, say('plus', 'Add something'));
  const lines = focus => {
    swap(rows, d.done.map((t, i) => h('li', {},
      h('textarea', { rows: 1, maxlength: 400, value: t, 'data-key': 'proof-done-' + i, 'aria-label': `Done means, number ${i + 1}`, oninput: e => { d.done[i] = e.target.value; },
        onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); if (d.done.length < 12 && d.done[i].trim()) { d.done.splice(i + 1, 0, ''); lines(i + 1); } } } }),
      h('button', { type: 'button', class: 'btn small quiet-danger', 'aria-label': `Remove number ${i + 1}`, onclick: () => { const [was] = d.done.splice(i, 1); lines(Math.min(i, d.done.length - 1)); putBack(i, was); } }, say('remove', 'Remove')))));
    add.disabled = d.done.length >= 12; undo.hidden = true;
    if (focus !== undefined) (rows.querySelectorAll('textarea')[focus] || add).focus();
  };
  /** A line that was removed can be put back, until the list is changed in another way. An empty one is no loss. */
  const putBack = (i, was) => {
    if (!was.trim()) return;
    undo.hidden = false;
    swap(undo, h('span', { text: `Removed: ${was}` }), h('button', { type: 'button', class: 'btn small', 'data-key': 'proof-undo', onclick: () => { d.done.splice(i, 0, was); lines(i); } }, say('history', 'Undo')));
  };
  lines();

  const worker = h('select', { id: 'proof-worker', 'data-key': 'proof-worker' }), examiner = h('select', { id: 'proof-examiner', 'data-key': 'proof-examiner' });
  const warn = h('div', { class: 'proof-who-note', 'aria-live': 'polite' });
  let had = '', noted = '';
  const news = () => {
    const brains = home?.brains || [], key = JSON.stringify(brains);
    if (key !== had) {
      had = key;
      // A brain that is gone falls back to the suggestion.
      for (const [el, k] of [[worker, 'worker'], [examiner, 'examiner']]) {
        el.replaceChildren(...brains.map(b => h('option', { value: b.id, text: `${b.name}, ${b.place ? 'on ' + b.place : 'on another PC'}` })));
        const want = [d[k], home?.suggest?.[k], brains[0]?.id].find(x => brains.some(b => b.id === x));
        if (want) el.value = want;
        if (d[k] && d[k] !== want) d[k] = '';
      }
    }
    const w = brains.find(b => b.id === worker.value), x = brains.find(b => b.id === examiner.value);
    const same = w && x && (w.id === x.id || (w.name === x.name && w.family === x.family)), kin = !same && w && x && w.family && w.family === x.family;
    const far = [w, x].filter((b, i, a) => b?.internet && a.indexOf(b) === i).map(b => b.name);
    const words = JSON.stringify([same, kin, far, home?.room]);
    if (words !== noted) {
      noted = words;
      swap(warn,
        same ? h('p', { class: 'note warn' }, icon('warn', 17), h('span', { text: 'The same model would write the exam and do the work. A model often misses its own mistakes, so a pass says less. Choose two different ones if you can.' })) : null,
        kin ? h('p', { class: 'note' }, icon('info', 17), h('span', { text: 'These two are from the same family, so they may miss the same things.' })) : null,
        far.length ? h('p', { class: 'note warn' }, icon('warn', 17), h('span', { text: `${far.join(' and ')} ${far.length > 1 ? 'are' : 'is'} outside your own network. What you asked for is sent there.` })) : null,
        home && home.room.can !== true ? h('p', { class: 'note warn' }, icon('warn', 17), h('span', { text: `The test room is not available, so this cannot start. ${home.room.why || ''}` })) : null);
    }
    if (conn.online && !go1.dataset.busy) go1.disabled = !w || !x || home?.room.can !== true;
  };
  worker.addEventListener('change', () => { d.worker = worker.value; news(); });
  examiner.addEventListener('change', () => { d.examiner = examiner.value; news(); });

  const go1 = h('button', { type: 'submit', class: 'btn primary proof-yes', 'data-key': 'proof-yes' }, say('check', 'Agree and start'));
  const names = list(plan.names);
  els.agreeNews = news;
  const form = h('form', { class: 'panel proof-agree', novalidate: true },
    titleRow(), asked(),
    h('h3', { text: 'Done means' }),
    h('p', { class: 'hint', text: 'The exam is written from this list. Change the words, add what is missing, remove what you do not want.' }),
    rows, undo, h('div', {}, add),
    names.length ? h('div', { class: 'detail-only proof-names' }, h('h3', { text: 'The agreed parts' }), h('p', { class: 'hint', text: 'The names the work and the exam both use, so the test room can find each part.' }),
      h('ul', {}, names.map(n => h('li', {}, h('span', { class: 'fig strong', text: n.name }), h('span', { class: 'muted', text: `${PART[n.is] || n.is}: ${n.means}` }))))) : null,
    h('div', { class: 'proof-who' },
      h('div', { class: 'field' }, h('label', { for: 'proof-worker', text: 'Who does the work' }), worker),
      h('div', { class: 'field' }, h('label', { for: 'proof-examiner', text: 'Who writes the secret exam' }), examiner)),
    warn, howLong(d, 'proof-long'),
    h('div', { class: 'row end proof-go' }, h('span', { class: 'hint grow', text: 'After this the exam is written and locked. Your own chats still go first.' }), go1));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (go1.disabled) return;
    const done = d.done.map(t => t.trim()).filter(Boolean);
    if (!done.length) { toast('Say at least one thing that "done" means.', true); return; }
    go1.dataset.busy = '1';
    const out = await press(go1, async () => api(url(id, '/agree'), { method: 'POST', body: { plan: { ...plan, done }, worker: worker.value, examiner: examiner.value, ...readLong(d) }, pinFor: 'start working on this' }));
    delete go1.dataset.busy;
    if (out) { if (draft === d) draft = null; lost = true; took(out); loadHome(); }
  });
  news();
  return form;
}

// ---------------- parts every moment uses ----------------

function titleRow() {
  const id = open, busy = MOMENT[view.state] < 3 && view.state !== 'agree';
  const del = h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'proof-del', onclick: () => remove(id, del) }, say('remove', 'Delete'));
  const stop = h('button', { type: 'button', class: 'btn small danger-outline', 'data-key': 'proof-stop', onclick: () => press(stop, async () => { const v = await api(url(id, '/stop'), { method: 'POST', pinFor: 'stop this proof' }); took(v); loadHome(); return v; }) }, say('stop', 'Stop'));
  return h('div', { class: 'proof-title' }, h('h2', { text: view.title || 'Untitled' }), busy ? stop : del);
}
const sureToDelete = what => confirmBox(`Delete "${what}"?`, ['The work, the exam and the card are deleted from this PC. This cannot be undone.', 'Copies you downloaded or saved stay where they are.'], 'Delete');
async function remove(id, btn) {
  if (!(await sureToDelete(view?.title || 'this proof'))) return;
  await press(btn, async () => { await api(url(id), { method: 'DELETE', pinFor: 'delete this proof' }); toast('Deleted.'); if (open === id) go(''); loadHome(); return true; });
}
/** Delete pressed on a row of the list. The keyboard goes on at the row that takes its place. */
async function removeRow(p) {
  const at = home.proofs.findIndex(x => x.id === p.id);
  if (!(await sureToDelete(p.title || 'this proof'))) return;
  await act(null, async () => {
    await api(url(p.id), { method: 'DELETE', pinFor: 'delete this proof' });
    toast('Deleted.');
    if (open === p.id) go('', false);
    await loadHome();
    const rows = els.list.querySelectorAll('.proof-row');
    (rows[Math.min(at, rows.length - 1)] || els.ask).focus();
  });
}
const asked = () => (view.ask ? remember('proof-asked-' + open, h('details', { class: 'tech proof-asked' }, h('summary', { 'data-key': 'proof-asked', text: 'What you asked for' }), h('p', { class: 'proof-words', text: view.ask }))) : null);

const short = p => String(p || '').slice(0, 12).replace(/(.{4})(?=.)/g, '$1 ');
const print = p => h('span', { class: 'proof-print', title: 'The first part of the fingerprint', text: short(p) });

const reached = n => n.basics >= n.basicsOf && n.open >= n.openOf;       // only then are the secret checks tried
const total = (n, v) => n.basicsOf + n.openOf + Math.max(n.secretOf || 0, v?.checks?.secretCount || 0);
const got = n => n.basics + n.open + (n.secret || 0);
/** Whether the secret checks were tried on it. At the end the best ones get the whole exam, whatever they passed. */
const sat = (n, full) => !!n.secretOf && (reached(n) || n.secret > 0 || !!full);
const inWords = (n, full) => (n.trouble && !n.basicsOf ? n.trouble
  : `basics ${n.basics} of ${n.basicsOf}, open checks ${n.open} of ${n.openOf}, ${sat(n, full) ? `secret checks ${n.secret} of ${n.secretOf}` : 'secret checks not reached'}`);

/** One mark for each try: three bars, for the secret checks, the open checks and the basics. */
function marks(v, busy) {
  const notes = list(v.notes), shown = notes.slice(-MARKS);
  const bar = (part, of, on = true) => h('i', { class: on ? (of && part >= of ? 'full' : 'part') : 'none' }, on && of ? h('b', { style: { width: `${Math.round(part / of * 100)}%` } }) : null);
  return h('div', { class: 'proof-tries' },
    h('div', { class: 'proof-key', 'aria-hidden': 'true' }, h('span', { text: 'Secret checks' }), h('span', { text: 'Open checks' }), h('span', { text: 'Basics' })),
    h('ol', { class: 'proof-marks', 'aria-label': 'The tries so far' },
      shown.map(n => h('li', { class: n.passed ? 'won' : '', title: `Try ${n.n}: ${inWords(n)}` }, h('span', { class: 'sr-only', text: `Try ${n.n}: ${n.passed ? 'passed everything' : inWords(n)}` }),
        h('span', { class: 'proof-bars', 'aria-hidden': 'true' }, bar(n.secret, n.secretOf, sat(n)), bar(n.open, n.openOf), bar(n.basics, n.basicsOf)), h('span', { class: 'proof-n', 'aria-hidden': 'true', text: n.n }))),
      busy ? h('li', { class: 'going' }, h('span', { class: 'sr-only', text: 'The next try is being made' }), h('span', { class: 'proof-bars', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), h('span', { class: 'proof-n', 'aria-hidden': 'true', text: (notes.at(-1)?.n || 0) + 1 })) : null));
}
const everyTry = v => (list(v.notes).length ? remember('proof-every-' + open, h('details', { class: 'tech' }, h('summary', { 'data-key': 'proof-every', text: `Every try in words (${v.notes.length})` }),
  h('ol', { class: 'proof-every' }, [...v.notes].reverse().map(n => h('li', {}, h('span', { class: 'strong', text: `Try ${n.n}: ` }), n.passed ? 'passed everything' : inWords(n), h('span', { class: 'muted', text: `. ${n.mended ? `Mended ${plural(n.mended, 'time')}, took` : 'Took'} ${dur(n.ms)}.${n.trouble && n.basicsOf ? ` ${n.trouble}` : ''}` })))))) : null);

function bestLine(v, words) {
  const b = v.best;
  if (!b) return null;
  const full = list(v.checks?.secret).some(c => list(v.results?.checks).some(m => m.id === c.id));
  return h('div', { class: 'proof-best' }, h('span', { class: 'proof-label', text: words }),
    h('span', {}, h('strong', { text: `Try ${b.n} passed ${got(b)} of ${total(b, v)} checks` }), h('span', { class: 'muted block small', text: inWords(b, full) })));
}

// ---------------- 3. working ----------------

function workingView(sw) {
  const v = view, notes = list(v.notes), sealed = !!v.examPrint;
  const what = v.doing?.what || { planning: 'Working out what "done" means', exam: 'The exam is being written', trying: 'Working on a try' }[v.state];
  const held = { paused: 'Atlas is paused. This carries on when you press Open on the Dashboard.', held: 'Atlas is stopped. This carries on when you press Open on the Dashboard.', draining: 'Atlas is finishing up and starts nothing new. This carries on when you press Open on the Dashboard.' }[sw];
  const now = h('div', { class: 'panel proof-now' }, titleRow(),
    h('p', { class: 'proof-doing' }, h('span', { class: held ? '' : 'working' }, h('span', { text: what })), v.doing?.since && !held ? h('span', { class: 'proof-since fig', 'data-since': v.doing.since, 'aria-hidden': 'true', text: dur(Date.now() - v.doing.since) }) : null),
    held ? h('p', { class: 'note warn' }, icon('paused', 16), h('span', { text: held })) : null,
    v.trouble ? h('p', { class: 'note' }, icon('info', 17), h('span', { text: v.trouble })) : null,
    v.state === 'trying' ? [marks(v, true), bestLine(v, 'Best so far') || h('p', { class: 'muted', text: 'The first try is being made.' })] : null,
    v.state === 'planning' ? h('p', { class: 'muted', text: 'In a moment you see the list and can change it. Nothing is made before you agree.' })
      : h('p', { class: 'muted small', text: (v.endsAt || v.triesOf ? `If nothing has passed, Atlas stops ${[v.endsAt ? when(v.endsAt).replace(/^Today /, 'at ') : '', v.triesOf ? `after ${plural(v.triesOf, 'try', 'tries')}` : ''].filter(Boolean).join(' or ')}. ` : '') + 'You can close this window. Atlas goes on while the PC is on.' }),
    asked(), notes.length ? everyTry(v) : null);
  if (v.state === 'planning') return now;
  const openChecks = list(v.checks?.open), n = v.checks?.secretCount;
  return h('div', { class: 'stack' }, now, h('div', { class: 'panel proof-sealed' },
    h('div', { class: 'proof-seal-top' }, h('span', { class: `proof-lock${sealed ? '' : ' not'}`, 'aria-hidden': 'true' }, icon(sealed ? 'lock' : 'pencil', 22)),
      h('div', { class: 'grow' }, h('h3', { text: sealed ? 'The exam is locked' : 'The exam is being written' }),
        h('p', { class: 'muted', text: sealed ? `${n ? `${plural(n, 'check')} ${n === 1 ? 'stays' : 'stay'} secret until the end. ` : ''}Locked ${low(v.examSealedAt)}, before the first try. A change would change the fingerprint.` : 'It is locked before the first try, so nobody can change it afterwards.' })),
      sealed ? h('div', { class: 'proof-fp' }, h('span', { class: 'proof-label', text: 'Fingerprint' }), print(v.examPrint)) : null),
    openChecks.length ? [h('p', { class: 'proof-label', text: 'Checks the worker is shown' }), h('ul', { class: 'proof-plain' }, openChecks.map(c => h('li', { text: c.says })))] : null,
    v.worker || v.examiner ? h('p', { class: 'muted small', text: [v.worker ? `The work: ${by(v.worker)}` : '', v.examiner ? `The exam: ${by(v.examiner)}` : ''].filter(Boolean).join('. ') + '.' }) : null));
}
const PLAIN = ['this PC', 'the internet', 'another server', 'a server on the network'];
/** Who did it. On somebody else's card "this PC" is theirs. */
const by = (b, theirs) => (!b ? 'unknown' : `${b.model}${!b.place ? '' : theirs && b.place === 'this PC' ? ', on the PC that made this card' : `, on ${b.place}${PLAIN.includes(b.place) ? '' : ' (as that PC reported it)'}`}`);

// ---------------- 4. the card ----------------

const sayOf = (card, id) => list(card.exam?.checks).find(c => c.id === id)?.says || 'A check without words';
const tick = (m, words, extra) => h('li', { class: m.ok ? 'ok' : 'no' }, h('span', { class: `check-sign ${m.ok ? 'go' : 'stop'}` }, icon(m.ok ? 'check' : 'cross', 14)),
  h('span', {}, h('span', { class: 'sr-only', text: m.ok ? 'Passed: ' : 'Not passed: ' }), words, extra ? h('span', { class: 'hint', text: extra }) : null));

/** How much the exam notices. Never a percentage and never a judgement of the work: some faults change nothing anybody could see. */
const strengthWords = (s, measuring) => (measuring ? 'Atlas is now breaking copies of the finished work in small ways, to see how many the exam notices. You can use the work already.'
  : !Number.isInteger(s?.made) || !Number.isInteger(s?.noticed) ? 'How many small faults this exam would notice was not measured.'
    : `Atlas broke copies of the finished work in ${s.made} small ways. The exam noticed ${s.noticed === s.made ? `all ${s.made}` : s.noticed || 'none'}. This is only a rough sign of how closely the exam looks, because some small faults change nothing you could see.${s.noticed * 2 < s.made ? ' It noticed fewer than half, so try the work yourself before you rely on it.' : ''}`);

/** The proof card. `r` is what was marked: the card's own results, or the ones found again on this PC. */
function cardView(card, r, { picture = null, theirs = false, mine = true, measuring = false, acts = null, more = null } = {}) {
  const basics = list(r?.basics), checks = list(r?.checks), all = [...basics, ...checks], good = all.filter(m => m.ok).length, whole = all.length > 0 && good === all.length;
  const secret = new Set(list(card.exam?.checks).map(c => c.id).filter(id => !list(card.exam?.open).includes(id)));
  const dropped = list(card.dropped), row = (k, v) => h('div', {}, h('dt', { text: k }), h('dd', {}, v));
  const full = (k, v) => h('div', {}, h('dt', { text: k }), h('dd', { class: 'proof-full', text: v || '' }));
  return h('article', { class: `proof-card ${whole ? 'go' : 'pause'}`, 'aria-label': 'The proof card' },
    h('header', { class: 'proof-card-top' }, h('span', { class: 'proof-brand' }, mark(22), h('span', { text: 'Atlas Proof' })), h('span', { class: 'proof-card-date', text: when(card.madeAt) })),
    h('div', { class: 'proof-verdict' }, seal(whole ? 'good' : 'bad'),
      h('div', { class: 'grow' }, h('h2', { text: card.plan?.title || 'Untitled' }), h('p', { class: 'proof-score', text: all.length ? `${theirs ? 'Here it passed' : 'Passed'} ${good} of ${all.length} checks` : 'No checks were run' }),
        h('p', { class: 'proof-quote', text: card.ask || '' }))),
    acts,
    h('div', { class: `proof-card-body${picture ? '' : ' alone'}` }, picture,
      h('section', { class: 'proof-checked' }, h('h3', { text: 'What was checked' }), h('ul', { class: 'proof-ticks' },
        checks.map(m => tick(m, sayOf(card, m.id), m.ok ? '' : m.why)), basics.map(m => tick(m, BASICS[m.id] || m.id, m.ok ? '' : m.why)))),
      h('section', { class: 'proof-unchecked' }, h('h3', { text: 'What was not checked' }), h('ul', {}, list(card.notChecked).map(t => h('li', {}, icon('eye', 16), h('span', { text: t })))),
        h('p', { class: 'proof-strength', text: strengthWords(card.strength, measuring) }))),
    dropped.length ? h('section', { class: 'proof-dropped' }, h('h3', { text: 'Taken out by the owner, after the exam was locked' }), h('ul', { class: 'proof-plain' }, dropped.map(d => h('li', { text: d.says })))) : null,
    list(card.plan?.done).length ? h('section', { class: 'proof-dropped' }, h('h3', { text: 'The agreed list' }), h('ol', { class: 'proof-plain' }, card.plan.done.map(t => h('li', { text: t })))) : null,
    h('dl', { class: 'proof-facts' },
      row('The work', by(card.worker, !mine)), row('The exam', by(card.examiner, !mine)),
      row('Tries', `Try ${card.wonAt} of ${card.tries}`), row('Secret checks', `${checks.filter(m => secret.has(m.id)).length} of ${checks.length} in the exam`),
      row('Exam locked', [`${when(card.examSealedAt)} `, print(card.examPrint)]), row('The file', print(card.workPrint))),
    remember('proof-prints-' + card.id, h('details', { class: 'tech' }, h('summary', { 'data-key': 'proof-prints', text: 'Full fingerprints and signature' }),
      h('dl', { class: 'proof-fulls' }, full('The exam', card.examPrint), full('The file', card.workPrint), full('The Atlas that signed', card.key), full('Its signature', card.sig), full('Test room', r?.room)),
      h('p', { class: 'hint', text: 'The signature says which Atlas made this card. It does not say that the PCs or models behind it were honest.' }))), more);
}

const kindName = () => (view.plan?.kind === 'functions' ? 'js' : 'html');
const fileName = () => `${(view.title || 'proof').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).toLowerCase() || 'proof'}.${kindName()}`;
const download = (path, words, key, cls = 'btn') => h('a', { class: cls, href: url(open, path), download: '', 'data-key': key }, say('download', words));
/** "Open" for a page: it runs right here, closed in like a page in the Workspace, and never as an ordinary page. Gives the button and its place. */
function opener(cls = 'btn') {
  const id = open, place = h('div', { class: 'proof-live', hidden: true }), btn = h('button', { type: 'button', class: cls, 'data-key': 'proof-open', 'aria-expanded': 'false' });
  const set = on => {
    swap(btn, say(on ? 'cross' : 'eye', on ? 'Close the page' : 'Open it')); btn.setAttribute('aria-expanded', String(on)); place.hidden = !on;
    swap(place, on ? makePreview({ base: url(id), path: 'index.html', name: view?.title || 'the page', alone: true }).el : null);
    if (on) place.scrollIntoView({ block: 'nearest' });
  };
  btn.addEventListener('click', () => set(place.hidden)); set(false);
  return [btn, place];
}
/** The picture the test room took. When there is none, nothing is shown in its place. */
function shot() {
  const img = h('img', { src: `${url(open, '/picture')}?t=${view.card?.wonAt || view.best?.n || 0}`, alt: 'The work, as it looked in the test room', onerror: () => fig.remove() });
  const fig = h('figure', { class: 'proof-shot' }, img, h('figcaption', { text: 'As it looked in the test room' }));
  return fig;
}

function doneView() {
  const v = view, card = v.card;
  if (!card) return h('div', { class: 'panel' }, titleRow(), h('p', { class: 'note bad' }, icon('warn', 17), h('span', { text: 'This one passed, but its card cannot be read.' })));
  const picture = card.plan?.kind === 'functions' ? null : shot();
  const [openIt, place] = card.plan?.kind === 'functions' ? [] : opener('btn primary');
  return cardView(card, card.results, { picture, measuring: v.measuring === true, more: everyTry(v),
    acts: h('div', { class: 'proof-take' },
      h('div', { class: 'row wrap' }, openIt, download('/work', 'Download the file', 'proof-work', openIt ? 'btn' : 'btn primary'), saveButton(), download('/file', 'Download the proof file', 'proof-out'), h('span', { class: 'grow' }), titleRow().lastChild), place,
      h('p', { class: 'hint', text: `${card.plan?.kind === 'functions' ? 'The file is one JavaScript file.' : 'Open runs it here, closed in. The file is one page for your browser.'}${v.size >= 1024 ? ` ${bytes(v.size)}.` : ''} The proof file holds the work, the exam and the card, so somebody else can run the checks again on their own Atlas.` })) });
}

function saveButton() {
  const btn = h('button', { type: 'button', class: 'btn', 'data-key': 'proof-save', 'aria-haspopup': 'dialog' }, say('save', 'Save to a workspace'));
  btn.addEventListener('click', async () => {
    const id = open, name = fileName();
    const got = await act(btn, () => api('/api/workspaces', { noPin: true }));
    btn.focus({ preventScroll: true });         // where the keyboard comes back to when the box closes
    if (got) saveBox(id, name, list(got.workspaces).filter(w => w.write && w.exists !== false && !w.waiting));
  });
  return btn;
}
function saveBox(id, name, spaces) {
  return modal(done => {
    if (!spaces.length) return [h('h2', { id: 'dialog-title', text: 'Save to a workspace' }), h('p', { text: 'There is no workspace yet that Atlas may change. Add a folder on the Workspace screen and choose "Atlas may edit here". Or download the file instead.' }),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Close' }), h('a', { class: 'btn primary', href: '#/workspace', text: 'Go to Workspace' }))];
    const where = h('select', { id: 'proof-ws' }, spaces.map(w => h('option', { value: w.id, text: w.name })));
    const path = h('input', { id: 'proof-path', type: 'text', value: name, maxlength: 300, spellcheck: 'false' });
    const error = h('p', { class: 'note bad', role: 'alert', hidden: true }), save = h('button', { type: 'submit', class: 'btn primary', text: 'Save' });
    const form = h('form', {}, h('h2', { id: 'dialog-title', text: 'Save to a workspace' }), h('div', { class: 'field' }, h('label', { for: 'proof-ws', text: 'Workspace' }), where),
      h('div', { class: 'field' }, h('label', { for: 'proof-path', text: 'File name' }), path), error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), save));
    form.addEventListener('submit', async e => {
      e.preventDefault(); error.hidden = true;
      const bad = m => { error.textContent = m; error.hidden = false; };
      if (!path.value.trim()) return bad('Type a name for the file.');
      if (!conn.online) return bad('Atlas is not answering, so this cannot be saved right now.');
      save.disabled = true; done.busy(true);
      try {
        const out = await api(url(id, '/save'), { method: 'POST', body: { workspaceId: where.value, path: path.value.trim() }, pinFor: `save the file ${path.value.trim()}` });
        done.busy(false); done(true); toast(`Saved as ${out?.path || path.value.trim()} in ${spaces.find(w => w.id === where.value)?.name || 'the workspace'}.`);
      } catch (err) { done.busy(false, err.message); bad(err.message); save.disabled = false; }
      return undefined;
    });
    return form;
  }, { calm: true });
}

/** Nothing passed everything, or it was stopped, or it went wrong. */
function almostView() {
  const v = view, notes = list(v.notes), disputed = new Set(list(v.disputed)), secret = list(v.checks?.secret), checks = [...list(v.checks?.open), ...secret];
  const last = new Map(list(v.results?.checks).map(m => [m.id, m])), busy = !!v.doing, bestNo = new Set([...last.values()].filter(m => !m.ok).map(m => m.id));      // last: how the best try did. busy: kept tries are being marked again
  const failed = v.state === 'failed', tried = notes.length > 0, passed = new Set(list(v.passed));
  const head = failed ? 'This did not work' : v.state === 'stopped' ? (v.trouble ? 'This ended early' : 'You stopped this') : 'No try passed everything';
  const text = failed ? v.trouble || 'Something went wrong.' : !tried ? 'No try was finished.' : v.state === 'stopped' ? `${plural(notes.length, 'try was', 'tries were')} made and none passed everything.` : `Atlas made ${plural(notes.length, 'try', 'tries')}. Nothing here has passed the exam, so there is no proof card.`;
  const keep = keeps[open] ||= {};
  const no = between(v, checks);          // then trying the work comes first, and that button is the gold one
  const again = h('button', { type: 'submit', class: `btn${no.length ? '' : ' primary'}`, 'data-key': 'proof-again' }, say('refresh', v.examPrint ? 'Keep trying' : 'Carry on'));
  again.disabled = busy;
  const id = open, more = howLong(keep, 'proof-more');
  const hint = v.plan?.kind === 'functions' ? 'It did not pass, so expect something to be wrong with it.' : 'It did not pass, so expect something to be wrong with it. Open the file with your browser.';
  const [openIt, place] = v.size && v.plan?.kind !== 'functions' ? opener(no.length ? 'btn primary' : 'btn') : [];
  return h('div', { class: 'stack' },
    h('div', { class: 'panel proof-almost' }, titleRow(),
      h('div', { class: `note ${failed ? 'bad' : v.state === 'almost' ? 'warn' : ''} proof-plainly` }, icon(failed ? 'cross' : v.state === 'stopped' ? 'held' : 'warn', 20), h('span', {}, h('strong', { text: head + '. ' }), text)),
      !failed && v.trouble ? h('p', { class: 'proof-words', text: v.trouble }) : null,
      busy ? h('p', { class: 'proof-doing' }, h('span', { class: 'working', text: v.doing.what })) : null,
      tried ? h('div', { class: 'proof-bestrow' }, v.best && v.plan?.kind !== 'functions' ? shot() : null,
        h('div', { class: 'grow stack' }, bestLine(v, 'The best try'), marks(v, false), v.size && !no.length ? h('div', { class: 'row wrap' }, openIt, download('/work', 'Download the best try', 'proof-work'), h('span', { class: 'hint', text: hint })) : null)) : null,
      no.length ? null : place,
      no.length ? deciding(v, no, busy, () => { const t = more.querySelector('input:checked'); more.scrollIntoView({ block: 'center' }); t.focus({ preventScroll: true }); }, openIt, place) : null,
      asked(), everyTry(v),
      failed ? h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn primary', 'data-key': 'proof-anew', onclick: () => { const t = v.ask || ''; go(''); if (!els.ask.value.trim()) els.ask.value = t; updateAsk(); } }, say('refresh', 'Ask again'))) : null),
    checks.length && !failed ? h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h2', { text: 'The exam' }), h('span', { class: 'proof-fp row' }, h('span', { class: 'proof-label', text: 'Fingerprint' }), print(v.examPrint))),
      h('p', { class: 'muted', text: disputed.size || bestNo.size ? 'If a check asks for something you do not want, or cannot be right, take it out. The best tries are then marked again. If one passes, its card says that you took the check out.' : checks.every(c => passed.has(c.id)) ? 'Each check was passed by at least one try, but no single try passed them all.' : 'Now that this has ended, the secret checks can be read too.' }),
      h('ul', { class: 'proof-exam' }, checks.map(c => {
        // Tries that were not kept are not known here, so "no try" is only said when there were none.
        const never = disputed.has(c.id), unseen = !never && !passed.has(c.id), why = last.get(c.id)?.why, best = why ? ` The best try: ${why}` : '';
        const btn = never || bestNo.has(c.id) ? h('button', { type: 'button', disabled: busy, class: 'btn small', 'data-key': 'proof-drop-' + c.id, 'aria-label': `This check is wrong: ${c.says}`, onclick: () => drop(id, [c], btn) }, 'This check is wrong') : null;
        return h('li', {}, h('span', { class: `check-sign ${unseen ? 'info' : never ? 'pause' : 'go'}` }, icon(unseen ? 'lock' : never ? 'cross' : 'check', 14)),
          h('span', { class: 'grow' }, h('span', { text: c.says }), h('span', { class: `hint${unseen || never || bestNo.has(c.id) ? '' : ' plain'}`, text: unseen ? (secret.includes(c) && notes.length ? 'Not tried: no try got through the open checks first' : 'Not tried') : never ? `${notes.length > 5 ? 'None of the best tries' : 'No try'} passed this.${best}` : `At least one try passed this${bestNo.has(c.id) ? `, but the best one did not.${best}` : ''}` })), btn);
      })),
      list(v.dropped).length ? [h('p', { class: 'proof-label', text: 'You took out' }), h('ul', { class: 'proof-plain' }, v.dropped.map(d => h('li', { text: d.says })))] : null) : null,
    failed ? null : h('form', { class: 'panel', onsubmit: e => { e.preventDefault(); if (!again.disabled) press(again, async () => { const v = await api(url(id, '/again'), { method: 'POST', body: readLong(keep), pinFor: 'keep trying' }); took(v); loadHome(); return v; }); } },
      more, h('div', { class: 'row end proof-go' }, h('span', { class: 'hint grow', text: v.examPrint ? 'The exam stays the same, with the same fingerprint.' : !v.plan || !v.worker ? 'You still see the list and agree before anything is made.' : 'The exam is written and locked first.' }), again)));
}
const keeps = {};

/** The one or two checks that alone stand between the best try and a pass, when Atlas ended because of them. */
function between(v, checks) {
  if (v.state !== 'almost' || !v.trouble || !list(v.results?.basics).every(m => m.ok)) return [];
  const no = list(v.results?.checks).filter(m => !m.ok).map(m => ({ c: checks.find(c => c.id === m.id), why: m.why })).filter(x => x.c);
  return no.length > 2 ? [] : no;
}
/** Only the owner can say whether the work or the check is wrong. Read, try, decide: in that order, with everything needed at hand. */
function deciding(v, no, busy, more, openIt, place) {
  const id = open, two = no.length > 1, page = v.plan?.kind !== 'functions';
  const right = h('button', { type: 'button', class: 'btn', disabled: busy, 'data-key': 'proof-right', onclick: () => drop(id, no.map(x => x.c), right) }, say('check', `The work is right: take the ${two ? 'checks' : 'check'} out`));
  const step = (title, ...rest) => h('li', {}, h('h3', { text: title }), rest);
  return h('ol', { class: 'proof-decide' },
    step(`Read the ${two ? 'two checks' : 'check'} it did not pass`, h('ul', { class: 'proof-plain' }, no.map(x => h('li', {}, h('span', { class: 'strong', text: x.c.says }), x.why ? h('span', { class: 'hint', text: `What happened: ${x.why}` }) : null)))),
    step(page ? 'Try the work yourself' : 'Compare it with what you wanted', h('div', { class: 'row wrap' }, openIt, download('/work', 'Download the best try', 'proof-work', openIt ? 'btn' : 'btn primary')), place,
      h('p', { class: 'hint', text: page ? 'Open runs it right here. Or download it: you get one file, named after this proof. Look in your Downloads folder, or where you chose to put it, and double-click it: it opens in your browser, outside Atlas. Then do what the check says. Nobody has looked through its code, so type nothing private in it.'
        : 'The file holds functions for another program, so it does nothing when you open it. Without a program to try them in, go by what happened above: is that the answer you wanted?' })),
    step('Say which one is right', h('div', { class: 'row wrap' }, right, h('button', { type: 'button', class: 'btn', disabled: busy, 'data-key': 'proof-wrong', onclick: more }, say('refresh', 'The work is wrong: keep trying'))),
      h('p', { class: 'hint', text: `${two ? 'If only one of the two checks is wrong, take out just that one in the list below. ' : ''}The next tries are not told which check failed, so it can end here again.` })));
}

async function drop(id, l, btn) {
  const it = l.length > 1 ? 'them' : 'it';
  if (!(await confirmBox(l.length > 1 ? 'Take these checks out?' : 'Take this check out?', [...l.map(c => c.says), `Atlas marks the best tries again without ${it}. If one passes then, its card says that you took ${it} out after the exam was locked.`], `Take ${it} out`, false))) return;
  const v = await press(btn, async () => { const v = await api(url(id, '/drop'), { method: 'POST', body: { checks: l.map(c => c.id) }, pinFor: `take out ${l.length > 1 ? 'two checks' : 'a check'}` }); took(v); loadHome(); return v; });
  if (v?.state === 'almost' || v?.state === 'stopped') toast('Taken out. Still no try passes everything.');
}

// ---------------- a proof file from somebody else ----------------

let fileN = 0;
async function checkFile(f) {
  const n = ++fileN;
  checked = { name: f.name, busy: true };
  open = ''; view = null; viewN++;
  render();
  const end = o => { if (n !== fileN || !checked) return; checked = { name: f.name, ...o }; els.said.textContent = o.error || 'The file has been checked.'; render(); };
  if (f.size > 8_000_000) return end({ error: 'This file is too large to be a proof file.' });
  let body = null;
  try { body = JSON.parse(await f.text()); } catch { /* told below */ }
  if (!body || body.atlasProof !== 1) return end({ error: 'This is not a proof file. A proof file ends in .atlasproof and is made by Atlas.' });
  try { end({ out: await api('/api/proof/check', { method: 'POST', body, pinFor: 'check this proof file' }) }); } catch (e) { end({ error: e.message }); }
  return undefined;
}

function fileView() {
  const c = checked, out = c.out;
  const top = h('div', { class: 'proof-title' }, h('h2', { text: c.busy ? 'Checking a proof file' : c.error || !out?.card ? 'This file could not be checked' : 'A proof file, checked again' }), h('button', { type: 'button', class: 'btn small', 'data-key': 'proof-file-close', onclick: () => go('') }, say('cross', 'Close')));
  const which = h('p', { class: 'muted proof-words', text: c.name });
  if (c.busy) return h('div', { class: 'panel' }, top, which, h('span', { class: 'working', text: 'Running every check again in the test room...' }));
  if (c.error || !out?.card) return h('div', { class: 'panel' }, top, which, h('p', { class: 'note bad' }, icon('warn', 17), h('span', { text: c.error || 'There is no card in this file.' })));
  const r = out.report, all = r ? [...list(r.basics), ...list(r.checks)] : [], good = all.filter(m => m.ok).length, sound = out.signed && out.sameWork && out.sameExam;
  const passed = all.length > 0 && good === all.length;
  const line = (ok, yes, no) => tick({ ok }, ok ? yes : no);
  const verdict = !sound ? ['bad', 'cross', 'Do not rely on this card.', out.why || 'The file was changed after it was signed.']
    : !r ? ['warn', 'warn', 'The file is unchanged, but the checks could not be run here.', out.why || '']
      : passed ? ['good', 'check', `Passed again, here on this PC: ${good} of ${all.length} checks.`, 'The file is as it was when it was signed.'] : ['warn', 'warn', `Here it passed only ${good} of ${all.length} checks.`, out.why || 'The file is unchanged, but this PC got a different result than the card says.'];
  const pic = typeof r?.picture === 'string' && /^[A-Za-z0-9+/=]+$/.test(r.picture) ? h('figure', { class: 'proof-shot' }, h('img', { src: 'data:image/png;base64,' + r.picture, alt: 'The work, as it looked in the test room' }), h('figcaption', { text: 'As it looked in the test room here' })) : null;
  return h('div', { class: 'stack' }, h('div', { class: 'panel' }, top, which,
    h('div', { class: `note ${verdict[0]} proof-plainly` }, icon(verdict[1], 20), h('span', {}, h('strong', { text: verdict[2] + ' ' }), verdict[3])),
    h('ul', { class: 'proof-ticks proof-sound' },
      line(out.signed, out.mine ? 'Signed by this Atlas' : 'The signature fits the card. It was made by another Atlas', 'The signature does not fit the card'),
      line(out.sameWork, 'The work is the one that was signed', 'The work is not the one that was signed'), line(out.sameExam, 'The exam is the one that was locked', 'The exam is not the one that was locked')),
    h('p', { class: 'hint', text: `${sound ? `A signature says which Atlas made the card. It does not say who that is, or that they were honest. ${r ? 'What counts is that the checks were run again here. ' : ''}` : 'Ask whoever sent it for the file as Atlas made it. '}The work was not opened outside the test room.` })),
  // A card that was changed is never shown as one.
  sound ? cardView(out.card, r, { picture: pic, theirs: true, mine: out.mine === true }) : null);
}
