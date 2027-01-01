// First-time setup: a guided walk-through shown by itself the first time Atlas opens, and again
// from "Run setup again". One idea per page. Every page can be skipped and nobody is ever trapped:
// the way out and the owner switch are always in the bar at the top.
import { h, swap, api, act, toast, confirmBox, bytes, gb, plural, friendlyName } from './util.js';
import { need } from './page-settings.js';
import { langPicker } from './lang-picker.js';
import { icon, mark, wordmark } from './icons.js';
import { withBrowse } from './pick-model.js';
import { REACH, WIDER, option, setPin } from './safety.js';
import { chooseFolder } from './workspace.js';
import { addedWords, whereLine, HONEST, MEMORY_LINE } from './connectors.js';

let box, live, banner;
let data = null;            // the last answer of GET /api/setup
let at = 0;                 // which page is showing
let open = false;
let dismissed = false;      // the person left setup for now in this window
let wantModels = false;     // "Choose a different one" was pressed on the brain page
let extra = { workspaces: null, connectors: null };
// The brain and pictures pages: what is opened, and what was typed, is kept while the page redraws.
const more = { brain: false, pictures: false };
let working = false;        // the main button is doing what was asked; nothing else may be pressed
let cnFailed = false;       // a connector could not be added on this visit to the page
let way = '';               // 'store' or 'file': which way of adding a brain is open
let store = null;           // models found on this PC: null, 'loading', a list, or { error }
const draft = { pick: -1, storeName: '', filePath: '', fileName: '', error: '' };
const ticked = new Set();   // connector ids ticked on the connectors page
const cnResult = new Map(); // connector id -> [words, bad]
let lastSig = '';
const els = {};
// "Start Atlas when I sign in", on the last page: what the core says now, and the tick (on unless changed).
let startInfo = null, startTick = true, startAgain = false;   // on a second run the box shows what the owner chose before

const LAMP = { open: 'Running', paused: 'Paused', draining: 'Finishing', held: 'Stopped' };
const RUN = [
  { key: 'gpu', name: 'Graphics card only', tag: 'Recommended', sub: 'Fastest. A model must fit on the graphics card.' },
  { key: 'mixed', name: 'Graphics card and the PC\'s memory', sub: 'Lets bigger models run by using the computer\'s memory too. Answers are noticeably slower.' },
];
const BUSY = ['waiting', 'downloading', 'checking'];

export function init(el, l) {
  box = el; live = l;
  banner = document.getElementById('setup-banner');
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Setting up Atlas');
  els.lamp = h('button', { type: 'button', class: 'setup-lamp', 'data-key': 'setup-lamp' });
  els.lamp.addEventListener('click', () => leave('#/', 'The owner switch is on the Dashboard. Setup is waiting for you: press "Continue setup" when you are ready.'));
  els.close = h('button', { type: 'button', class: 'btn', 'data-key': 'setup-close' }, icon('cross', 16), h('span', { text: 'Skip setup for now' }));
  els.close.addEventListener('click', () => finish('', 'Setup is closed. To do it later, press "Run setup again" at the bottom of any screen.'));
  els.steps = h('ol', { class: 'setup-steps' });
  els.where = h('p', { class: 'setup-where', 'aria-live': 'polite' });
  els.page = h('div', { class: 'setup-page', tabindex: '-1' });
  els.back = h('button', { type: 'button', class: 'btn', 'data-key': 'setup-back' }, icon('left', 17), h('span', { text: 'Back' }));
  els.back.addEventListener('click', () => go(at - 1));
  els.skip = h('button', { type: 'button', class: 'btn ghost', 'data-key': 'setup-skip' }, h('span', { text: 'Skip without adding' }));
  els.skip.addEventListener('click', () => next());
  els.next = h('button', { type: 'button', class: 'btn primary', 'data-key': 'setup-next' });
  els.next.addEventListener('click', mainPress);
  box.append(
    h('header', { class: 'setup-bar' },
      h('span', { class: 'setup-brand' }, mark(28), wordmark(12)),
      h('span', { class: 'setup-title', text: 'Setup' }),
      h('div', { class: 'setup-bar-end' }, els.lamp, els.close)),
    h('nav', { class: 'setup-progress', 'aria-label': 'Steps of setup' }, els.steps, els.where),
    h('main', { class: 'setup-main' }, els.page),
    h('footer', { class: 'setup-foot' }, h('div', { class: 'setup-foot-in' }, els.back, h('span', { class: 'grow' }), els.skip, els.next)));
  live.on('state', sync);
  live.on('connection', renderLamp);
  window.addEventListener('atlas-look', () => { if (open) renderPage(); });
}

/** Called with every picture of the core: opens setup the first time, and keeps its pages fresh. */
function sync(st) {
  if (!st) return;
  renderLamp();
  if (st.setupDone === false && !open && !dismissed) { start(); return; }
  if (st.setupDone === true && !open) { dismissed = false; renderBanner(); return; }
  renderBanner();
  if (!open) return;
  const sig = JSON.stringify([(st.brains || []).length, (st.downloads || []).map(d => [d.key, d.state, d.doneBytes]), st.safety, st.connectors, st.runMode]);
  if (sig === lastSig) return;
  const structure = JSON.stringify([(st.brains || []).length, (st.downloads || []).map(d => [d.key, d.state]), st.safety, st.connectors, st.runMode]);
  lastSig = sig;
  if (structure !== sync.last) { sync.last = structure; reload(); } else drawDownloads();
}

/** "Run setup again": the core forgets what was seen, and the walk-through opens at the start. */
export async function runAgain(btn) {
  await act(btn, async () => {
    await api('/api/setup', { method: 'POST', body: { done: false } });
    dismissed = false; startAgain = true; startInfo = null; wantModels = false; ticked.clear(); cnResult.clear(); more.brain = false; more.pictures = false;
    await start(0);
  });
}

async function start(page) {
  open = true; dismissed = false;
  document.body.classList.add('in-setup');
  box.hidden = false;
  renderBanner();
  await reload(true);
  // Carry on where the person left off: the first page that is not done yet.
  const first = data ? data.steps.findIndex(s => !s.done) : 0;
  go(page ?? (first < 0 ? data.steps.length - 1 : first), true);
}

function hide() {
  open = false;
  document.body.classList.remove('in-setup');
  box.hidden = true;
  renderBanner();
}

/** Leave setup for now without finishing it. A line on the screens offers the way back. */
function leave(hash, words) {
  dismissed = true;
  hide();
  if (hash) location.hash = hash;
  if (words) toast(words);
  document.getElementById('main')?.focus({ preventScroll: true });
}

async function finish(hash, words) {
  try { await api('/api/setup', { method: 'POST', body: { done: true } }); } catch (e) { toast(e.message, true); }
  if (live.state) live.state.setupDone = true;
  dismissed = false;
  hide();
  if (hash) location.hash = hash;
  if (words) toast(words);
  document.getElementById('main')?.focus({ preventScroll: true });
}

function renderBanner() {
  if (!banner) return;
  const showIt = !open && dismissed && live.state?.setupDone === false;
  banner.hidden = !showIt;
  if (!showIt) { if (banner.firstChild) swap(banner); return; }
  if (banner.firstChild) return;
  const cont = h('button', { type: 'button', class: 'btn small', 'data-key': 'setup-continue' }, icon('wand', 16), h('span', { text: 'Continue setup' }));
  cont.addEventListener('click', () => start());
  const never = h('button', { type: 'button', class: 'btn small', 'data-key': 'setup-never', text: 'I am done with setup' });
  never.addEventListener('click', () => finish('', 'Setup is closed. To do it later, press "Run setup again" at the bottom of any screen.'));
  swap(banner, icon('wand', 20), h('span', { class: 'grow' }, h('strong', { text: 'Setup is not finished. ' }), 'You can carry on with it whenever you like.'), cont, never);
}

function renderLamp() {
  if (!els.lamp) return;
  const state = live.connected && live.state ? (live.state.switch?.state || 'open') : 'off';
  els.lamp.dataset.state = state;
  swap(els.lamp, icon(state, 15), h('span', {}, h('span', { class: 'setup-lamp-label', text: 'Atlas: ' }), h('span', { class: 'setup-lamp-word', text: LAMP[state] || 'No answer' })));
  els.lamp.setAttribute('aria-label', `Atlas: ${LAMP[state] || 'no answer'}. Leave setup for now and go to the Dashboard, where the switch is.`);
}

async function reload(quiet) {
  try { data = withPointer(await api('/api/setup', { noPin: true })); }
  catch (e) { if (!data) data = null; if (!quiet) toast(e.message, true); }
  if (open && !quiet) { renderSteps(); renderPage(true); }
}

// One page is the screens' own: a pointer to the People screen, placed just before the last page.
// It asks nothing and sets nothing, so the core has no step for it.
let peopleSeen = false;
function withPointer(d) {
  if (!d || !Array.isArray(d.steps) || d.steps.some(s => s.id === 'people')) return d;
  const i = d.steps.findIndex(s => s.id === 'finish');
  d.steps.splice(i < 0 ? d.steps.length : i, 0, { id: 'people', title: 'People and chat', done: peopleSeen, optional: true });
  return d;
}

const step = id => data?.steps.find(s => s.id === id) || {};
const isLast = () => !!data && at === data.steps.length - 1;

function seen(id) { if (id === 'people') peopleSeen = true; api('/api/setup', { method: 'POST', body: { seen: id }, noPin: true }).catch(() => {}); const s = step(id); if (s && 'done' in s && !['brain', 'finish'].includes(id)) s.done = true; }

function next() { if (data) { seen(data.steps[at].id); go(at + 1); } }

function go(i, first) {
  if (!data) { renderPage(); return; }
  at = Math.max(0, Math.min(data.steps.length - 1, i));
  extra = { workspaces: null, connectors: null };
  cnFailed = false; for (const [k, r] of cnResult) if (r[1]) cnResult.delete(k);
  way = ''; draft.error = ''; draft.pick = -1;
  renderSteps();
  renderPage();
  box.scrollTop = 0; els.page.parentElement.scrollTop = 0;
  if (!first) els.page.focus({ preventScroll: true });
  const id = data.steps[at].id;
  if (id === 'workspace') api('/api/workspaces').then(o => { extra.workspaces = o.workspaces || []; if (open && data.steps[at].id === 'workspace') renderPage(true); }).catch(() => {});
  if (id === 'connectors' || id === 'finish') api('/api/connectors').then(o => { extra.connectors = o; if (open && ['connectors', 'finish'].includes(data.steps[at].id)) renderPage(true); }).catch(() => {});
  if (id === 'finish') api('/api/startup', { noPin: true }).then(o => { if (startAgain && !startInfo) startTick = !!o.atSignIn; startInfo = o; if (open && data.steps[at].id === 'finish') renderPage(true); }).catch(() => { startInfo = null; });
  if (id === 'finish') api('/api/workspaces').then(o => { extra.workspaces = o.workspaces || []; if (open && data.steps[at].id === 'finish') renderPage(true); }).catch(() => {});
}

function renderSteps() {
  if (!data) return;
  swap(els.steps, data.steps.map((s, i) => {
    const b = h('button', { type: 'button', class: `setup-step${i === at ? ' now' : ''}${s.done && i !== at ? ' done' : ''}`, 'data-key': 'setup-step-' + s.id, title: s.title + (s.done && i !== at ? ' (done)' : ''), 'aria-current': i === at ? 'step' : null },
      h('span', { class: 'setup-step-name', text: s.title }),
      h('span', { class: 'sr-only', text: i === at ? ' (you are here)' : s.done ? ' (done)' : s.optional ? ' (optional)' : '' }));
    b.addEventListener('click', () => { if (i !== at) go(i); });
    return h('li', {}, b);
  }));
  const s = data.steps[at];
  els.where.textContent = `Step ${at + 1} of ${data.steps.length}: ${s.title}${s.optional ? ' (optional)' : ''}`;
  els.back.hidden = at === 0;
  renderMain();
}

// ---------------- the main button ----------------
// One rule for every step: whatever the person picked on the page is done by the main button
// before it moves on, and it never moves on while that is still under way.

/** The connectors on the page that are ticked and not yet added. */
function cnPending() {
  const v = extra.connectors;
  if (!v || !v.allowed || data?.steps[at]?.id !== 'connectors') return [];
  return cnShown(v).filter(x => x.here && !x.c.added && ticked.has(x.c.id)).map(x => x.c);
}

/** What the main button would do first on this page: null when there is nothing waiting. */
function waiting() {
  const id = data?.steps[at]?.id;
  if (id === 'connectors') {
    const n = cnPending().length;
    if (n) return { words: n === 1 ? 'Add this one and continue' : `Add these ${n} and continue`, busy: n === 1 ? 'Adding it...' : `Adding ${n}...`, run: addTicked };
    return null;
  }
  if (id === 'brain') {
    if (way === 'store' && Array.isArray(store) && store[draft.pick]) return { words: 'Use this one and continue', busy: 'Adding it...', run: () => useBrain(null, draft.storeName, { modelPath: store[draft.pick].modelPath, ctx: 8192, thinking: false }) };
    if (way === 'file' && draft.filePath.trim()) return { words: 'Use this file and continue', busy: 'Adding it...', run: () => useBrain(null, fileName(), { modelPath: draft.filePath.trim(), ctx: 8192 }) };
  }
  return null;
}

function renderMain() {
  if (!data) return;
  const w = waiting();
  const id = data.steps[at].id;
  const words = working ? (w?.busy || 'Working...') : w ? w.words : at === 0 ? 'Start' : isLast() ? 'Start using Atlas' : id === 'connectors' && cnFailed ? 'Continue' : 'Next';
  swap(els.next, h('span', { text: words }), working ? null : icon(w ? 'check' : 'send', 17));
  els.next.classList.toggle('busy', working);
  goldOnce();
  els.next.disabled = working; els.back.disabled = working; els.skip.disabled = working; els.close.disabled = working;
  if (working) els.next.setAttribute('aria-busy', 'true'); else els.next.removeAttribute('aria-busy');
  // One button goes on. Only while something is picked there is a second one, which leaves it out.
  els.skip.hidden = !w || working;
}

/** One gold button at a time: while the page still offers its own (a download, a folder), Next stands back. */
function goldOnce() {
  const w = !!waiting();
  for (const b of els.page.querySelectorAll('[data-gold]')) b.classList.toggle('primary', !w && !b.closest('.setup-add'));
  els.next.classList.toggle('primary', !els.page.querySelector('.btn.primary:not(:disabled)'));
}

async function mainPress() {
  if (working || !data) return;
  const w = waiting();
  if (!w) { if (isLast()) { await applyStart(); finish('#/', 'Atlas is ready.'); } else next(); return; }
  const from = at;
  working = true; renderMain();
  let ok = false;
  try { ok = await w.run(); } catch (e) { toast(e.message, true); }
  working = false;
  if (ok && open && at === from) { next(); return; }
  renderMain();
}

/** Adds every ticked connector, one after the other. The PIN is asked for once, before the first. */
async function addTicked() {
  const list = cnPending();
  let failed = 0, stopped = false;
  for (const c of list) { cnResult.set(c.id, ['Waiting...', false, true]); }
  for (const c of list) {
    cnResult.set(c.id, ['Adding...', false, true]); renderPage(true);
    try {
      const res = addedWords(c.name, await api('/api/connectors', { method: 'POST', body: { id: c.id }, pinFor: list.length === 1 ? `add the connector ${c.name}` : `add ${list.length} connectors` }));
      cnResult.set(c.id, res);
      if (res[1]) failed++;
      ticked.delete(c.id);
    } catch (e) {
      if (e.cancelled) { stopped = true; break; }
      cnResult.set(c.id, [e.message, true]); failed++; ticked.delete(c.id);
    }
  }
  // The PIN was not entered: nothing more is tried, and what is still ticked stays ticked.
  if (stopped) for (const c of list) if (cnResult.get(c.id)?.[2]) cnResult.delete(c.id);
  try { extra.connectors = await api('/api/connectors', { noPin: true }); } catch { /* the rows keep what they show */ }
  if (failed) cnFailed = true;
  renderPage(true);
  if (stopped) { toast('Nothing more was added, because the PIN was not entered.'); return false; }
  if (failed) { toast(failed === 1 ? 'One could not be added. The reason is on its row.' : `${failed} could not be added. The reasons are on their rows.`, true); return false; }
  toast(list.length === 1 ? `Added ${list[0].name}.` : `Added ${list.length} connectors.`);
  return true;
}

/** The connectors this page shows: a few that can be added right here, then two that need more first. */
function cnShown(v) {
  const ok = c => c.trusted && (c.added || c.available);
  const here = c => c.signIn === 'none' && !c.needs;
  const easy = v.connectors.filter(c => ok(c) && here(c));
  const local = easy.filter(c => c.kind === 'local' && !/web/i.test(c.category)).slice(0, 2);
  const remote = easy.filter(c => c.kind === 'remote').slice(0, 4 - local.length);
  const later = v.connectors.filter(c => ok(c) && !here(c) && !c.added).slice(0, 2);
  return [...local, ...remote].map(c => ({ c, here: true })).concat(later.map(c => ({ c, here: false })));
}

function renderPage(keep) {
  if (data) renderMain();
  if (!data) {
    swap(els.page, h('div', { class: 'setup-card' }, h('h1', { text: 'Setting up Atlas' }), h('p', { class: 'working', text: 'Getting ready...' }),
      h('p', { class: 'setup-lead', text: 'If this stays here, Atlas is not answering. You can close setup with the button at the top.' })));
    return;
  }
  const s = data.steps[at];
  const top = keep ? els.page.parentElement.scrollTop : 0;
  swap(els.page, h('div', { class: `setup-card setup-${s.id}` }, PAGES[s.id] ? PAGES[s.id](s) : h('h1', { text: s.title })));
  if (keep) els.page.parentElement.scrollTop = top;
  drawDownloads();
}

const head = (title, lead, more) => [h('h1', { text: title }), lead ? h('p', { class: 'setup-lead', text: lead }) : null, more ? h('p', { class: 'setup-more', text: more }) : null];
const fact = (ico, label, value, sub) => h('li', { class: 'fact' }, icon(ico, 20),
  h('div', {}, h('div', { class: 'fact-label', text: label }), h('div', { class: 'fact-value', text: value }), sub ? h('div', { class: 'fact-sub', text: sub }) : null));
const tick = (text, kind = 'go') => h('p', { class: `setup-tick ${kind}` }, icon(kind === 'go' ? 'check' : kind === 'pause' ? 'warn' : 'info', 18), h('span', { text }));

// ---------------- starting with the computer (on the last page) ----------------

/** The tick box on the last page. Not shown when this computer cannot do it, or before the core has answered. */
function startLine() {
  if (!startInfo || startInfo.can === false) return null;
  const box = h('input', { type: 'checkbox', id: 'setup-start', 'data-key': 'setup-start', checked: startTick, disabled: working });
  box.addEventListener('change', () => { startTick = box.checked; });
  return h('label', { class: 'check-line setup-start', for: 'setup-start' }, box,
    h('span', {}, 'Start Atlas when I sign in to this computer',
      h('span', { class: 'check-sub', text: 'Atlas then waits quietly near the clock, ready when you need it. You can change this in Settings.' })));
}

/** Does what the tick box says, when the guide finishes from its last page. Only a change is sent. */
async function applyStart() {
  if (!startInfo || startInfo.can === false || data?.steps[at]?.id !== 'finish') return;
  if (!!startInfo.atSignIn === startTick) return;
  try {
    startInfo = await api('/api/startup', { method: 'POST', body: { atSignIn: startTick }, pinFor: startTick ? 'let Atlas start when you sign in' : 'stop Atlas starting by itself' });
  } catch (e) { toast(e.cancelled ? 'Atlas was not set to start by itself, because the PIN was not entered. You can do it in Settings.' : e.message, true); }
}

// ---------------- downloads: the same live picture the Models screen uses ----------------

const keyOf = sg => `${sg.id}/${sg.file}`;
const downloadFor = sg => (live.state?.downloads || []).find(d => d.key === keyOf(sg) && (d.state !== 'cancelled' || d.keptBytes > 0));
const pct = d => (d.totalBytes > 0 ? Math.min(100, Math.floor(d.doneBytes / d.totalBytes * 100)) : 0);
function stateWords(d) {
  if (d.state === 'waiting') return 'Waiting to start';
  if (d.state === 'downloading') return `Downloading: ${pct(d)}% (${bytes(d.doneBytes)} of ${bytes(d.totalBytes)})`;
  if (d.state === 'checking') return 'Checking the download is genuine';
  if (d.state === 'done') return 'Ready. It is in your brains.';
  if (d.state === 'cancelled') return `Paused at ${pct(d)}%. ${bytes(d.doneBytes)} of ${bytes(d.totalBytes)} is kept on this computer.`;
  if (d.state === 'failed') return d.error ? `The download did not finish. ${d.error}` : 'The download did not finish.';
  return '';
}

/** The recommended model of a page, with its one big button or its progress. */
function suggestionCard(sg, canFetch, label) {
  const slot = h('div', { class: 'setup-dl', 'data-dl': keyOf(sg) });
  slot._sg = sg; slot._canFetch = canFetch; slot._label = label;
  return h('div', { class: 'setup-suggest' },
    h('div', { class: 'setup-suggest-top' },
      h('span', { class: 'tag', text: 'Recommended for this computer' }),
      h('h2', { class: 'setup-suggest-name', text: sg.name }),
      h('p', { class: 'setup-suggest-size' }, 'Download size: ', h('span', { class: 'strong', text: bytes(sg.downloadBytes) })),
      h('p', { class: 'setup-suggest-words', text: sg.words })),
    slot);
}

function drawDownloads() {
  if (!open) return;
  for (const slot of box.querySelectorAll('[data-dl]')) {
    const sg = slot._sg; if (!sg) continue;
    const d = downloadFor(sg);
    // While it runs only the figures change, so that a press on "Pause" is never lost to a new button.
    const bar = slot.querySelector('.bar');
    if (!sg.installed && d && BUSY.includes(d.state) && bar && slot._state === d.state) {
      const p = d.state === 'checking' ? 100 : pct(d);
      slot.querySelector('.setup-dl-words').textContent = stateWords(d);
      bar.setAttribute('aria-valuenow', p); bar.setAttribute('aria-label', `${d.name}: ${stateWords(d)}`); bar.firstChild.style.width = p + '%';
      continue;
    }
    slot._state = d?.state;
    if (sg.installed || d?.state === 'done') { swap(slot, tick(sg.installed && !d ? 'This one is already here. It is in your brains.' : 'Ready. It is in your brains.')); continue; }
    if (d && BUSY.includes(d.state)) {
      const p = d.state === 'checking' ? 100 : pct(d);
      const cancel = h('button', { type: 'button', class: 'btn small', 'data-key': 'dl-cancel-' + d.key }, icon('paused', 15), h('span', { text: 'Pause' }));
      cancel.addEventListener('click', () => act(cancel, async () => { await api('/api/catalog/cancel', { method: 'POST', body: { key: d.key } }); toast(`Paused ${d.name}. You can carry on here or under Models.`); }));
      swap(slot,
        h('p', { class: 'setup-dl-words', role: 'status', text: stateWords(d) }),
        h('div', { class: 'bar big', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': p, 'aria-label': `${d.name}: ${stateWords(d)}` }, h('span', { style: { width: p + '%' } })),
        h('p', { class: 'setup-more', text: 'You can carry on with setup while it downloads.' }),
        cancel);
      continue;
    }
    const btn = h('button', { type: 'button', class: 'btn primary', 'data-gold': '', 'data-key': 'dl-go-' + keyOf(sg), disabled: !slot._canFetch }, icon('download', 17), h('span', { text: d?.state === 'failed' ? 'Try the download again' : d ? 'Carry on' : slot._label }));
    btn.addEventListener('click', () => act(btn, async () => {
      try {
        await api('/api/catalog/download', { method: 'POST', body: { id: sg.id, file: sg.file } });
        toast(`Downloading ${sg.name}. You can carry on meanwhile.`);
      } catch (e) {
        if (e.cancelled) { toast(e.message); return; }
        slot._refused = e.message; drawDownloads();
      }
    }));
    swap(slot,
      d?.state === 'failed' ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: stateWords(d) + ' You can try again, or use one of the other two choices below.' })) : null,
      d?.state === 'cancelled' ? h('p', { class: 'setup-dl-words', role: 'status', text: stateWords(d) }) : null,
      slot._refused ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: slot._refused })) : null,
      !slot._canFetch ? need('downloads', 'Downloads are off, so Atlas cannot fetch this for you now.', { then: () => reload() }) : null,
      btn,
      slot._canFetch ? h('p', { class: 'setup-more', text: 'It is fetched once from the internet, checked, and then runs on this computer only.' }) : null);
  }
  goldOnce();
}

// ---------------- adding a brain without leaving the guide ----------------

/** Two names are the same model when their letters and digits match ("Z-Image Turbo" and "z image turbo"). */
const sameName = (a, b) => String(a).toLowerCase().replace(/[^a-z0-9]/g, '') === String(b).toLowerCase().replace(/[^a-z0-9]/g, '');

/** Choices that are not needed now, folded away under one line. */
function addMore(key, words, inside) {
  const d = h('details', { class: 'setup-add', open: more[key] }, h('summary', { 'data-key': 'setup-add-' + key }, icon('plus', 17), h('span', { text: words })), h('div', { class: 'setup-add-in' }, inside));
  d.addEventListener('toggle', () => { more[key] = d.open; });
  return d;
}

async function findStore() {
  store = 'loading';
  try { store = await api('/api/discover/ollama-store', { noPin: true }); if (!Array.isArray(store)) store = []; }
  catch (e) { store = { error: e.message }; }
  draft.pick = -1; draft.storeName = '';
  if (open && data?.steps[at]?.id === 'brain') renderPage(true);
}

/** Adds a text brain with the same call the Brains screen uses, then shows the page as done. */
async function useBrain(btn, name, config) {
  draft.error = '';
  if (!name.trim()) { draft.error = 'Give the brain a name first.'; renderPage(true); return false; }
  const own = !working;
  if (own) { working = true; renderMain(); }
  if (btn) btn.disabled = true;
  let ok = false;
  try {
    const b = await api('/api/brains', { method: 'POST', body: { name: name.trim(), kind: 'builtin-text', config }, pinFor: `add the brain ${name.trim()}` });
    toast(`Added ${b.name}. It is in your brains.`);
    way = ''; more.brain = false; draft.filePath = ''; draft.fileName = ''; draft.pick = -1;
    const st = await api('/api/state', { noPin: true }).catch(() => null); if (st) { live.state = st; live.emit('state', st); }
    ok = true;
  } catch (e) { draft.error = e.cancelled ? 'Nothing was added, because the PIN was not entered.' : e.message; }
  if (own) working = false;
  if (ok) await reload(); else renderPage(true);
  return ok;
}

/** Enter in a box does what the button under it does. */
const onEnter = (input, btn) => input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); btn.click(); } });

const fileName = () => draft.fileName.trim() || friendlyName(draft.filePath.trim().split(/[\\/]/).pop().replace(/\.gguf$/i, ''));

const wrong = () => (draft.error ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: draft.error })) : null);

function storeBox() {
  const again = h('button', { type: 'button', class: 'btn small', 'data-key': 'brain-store-again', onclick: () => { findStore(); renderPage(true); } }, icon('refresh', 15), h('span', { text: 'Refresh' }));
  if (store === 'loading' || store === null) return h('div', { class: 'setup-waybox' }, h('p', { class: 'working', text: 'Looking for models on this PC...' }));
  if (!Array.isArray(store)) return h('div', { class: 'setup-waybox' }, h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: store.error })), again);
  if (!store.length) return h('div', { class: 'setup-waybox' }, h('p', { class: 'strong', text: 'No models were found on this PC.' }),
    h('p', { class: 'setup-more', text: 'Use the recommended download above, or "Use a model file" if you have a file of your own.' }), again);
  const name = h('input', { type: 'text', id: 'setup-store-name', 'data-key': 'brain-store-name', value: draft.storeName, maxlength: 60, autocomplete: 'off' });
  name.addEventListener('input', () => { draft.storeName = name.value; });
  const picked = !!store[draft.pick];
  const use = h('button', { type: 'button', class: 'btn', 'data-key': 'brain-store-use', disabled: !picked }, icon('check', 17), h('span', { text: 'Use this one' }));
  use.addEventListener('click', () => { const it = store[draft.pick]; if (it) useBrain(use, draft.storeName, { modelPath: it.modelPath, ctx: 8192, thinking: false }); });
  onEnter(name, use);
  return h('div', { class: 'setup-waybox' },
    h('h3', { class: 'setup-way-title', id: 'setup-store-title', text: 'Models found on this PC' }),
    h('p', { class: 'setup-more', text: 'Pick one. Atlas runs it itself, and nothing is downloaded or changed.' }),
    h('div', { class: 'setup-picks', role: 'radiogroup', 'aria-labelledby': 'setup-store-title' }, store.map((it, i) => {
      const on = i === draft.pick;
      const b = h('button', { type: 'button', class: `setup-pick${on ? ' on' : ''}`, role: 'radio', 'aria-checked': on ? 'true' : 'false', 'data-key': 'brain-store-pick-' + i },
        h('span', { class: 'setup-pick-dot', 'aria-hidden': 'true' }), h('span', { class: 'grow strong', text: it.name }), h('span', { class: 'setup-pick-size', text: it.sizeBytes ? bytes(it.sizeBytes) : '' }));
      b.addEventListener('click', () => { draft.pick = i; draft.storeName = friendlyName(it.name); renderPage(true); });
      return b;
    })),
    picked ? h('div', { class: 'field' }, h('label', { for: 'setup-store-name', text: 'What Atlas should call it' }), name) : null,
    wrong(),
    h('div', { class: 'row wrap' }, use, again),
    picked ? h('p', { class: 'setup-more', text: 'The button at the bottom does the same, and then moves on.' }) : null);
}

function fileBox() {
  const path = h('input', { type: 'text', id: 'setup-file-path', class: 'mono', 'data-key': 'brain-file-path', value: draft.filePath, autocomplete: 'off', spellcheck: 'false', placeholder: 'C:\\Models\\my-model.gguf' });
  const name = h('input', { type: 'text', id: 'setup-file-name', 'data-key': 'brain-file-name', value: draft.fileName, maxlength: 60, autocomplete: 'off' });
  path.addEventListener('input', () => { const was = !!draft.filePath.trim(); draft.filePath = path.value; if (was !== !!path.value.trim()) renderMain(); });
  path.addEventListener('change', () => { if (!draft.fileName.trim() && path.value.trim()) { draft.fileName = friendlyName(path.value.trim().split(/[\\/]/).pop().replace(/\.gguf$/i, '')); name.value = draft.fileName; } });
  name.addEventListener('input', () => { draft.fileName = name.value; });
  const use = h('button', { type: 'button', class: 'btn', 'data-key': 'brain-file-use' }, icon('check', 17), h('span', { text: 'Use this file' }));
  use.addEventListener('click', () => {
    if (!draft.filePath.trim()) { draft.error = 'Type where the model file is first.'; renderPage(true); return; }
    useBrain(use, fileName(), { modelPath: draft.filePath.trim(), ctx: 8192 });
  });
  onEnter(path, use); onEnter(name, use);
  return h('div', { class: 'setup-waybox' },
    h('h3', { class: 'setup-way-title', text: 'A model file on this PC' }),
    h('div', { class: 'field' }, h('label', { for: 'setup-file-path', text: 'Where the model file is' }), withBrowse(path),
      h('span', { class: 'hint', text: 'The full path to a model file (.gguf, the usual format for downloaded text models).' })),
    h('div', { class: 'field' }, h('label', { for: 'setup-file-name', text: 'What Atlas should call it' }), name),
    wrong(),
    h('div', { class: 'row wrap' }, use));
}

// ---------------- the pages ----------------

const SYSTEM = /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac/.test(navigator.userAgent) ? 'macOS' : 'this computer';

function segGroup(id, label, items, now, pick, inside) {
  return h('div', { class: 'setup-look-group' }, h('span', { class: 'setup-look-label', id, text: label }),
    h('div', { class: 'seg-buttons big', role: 'group', 'aria-labelledby': id }, items.map(([key, word, more]) => {
      const b = h('button', { type: 'button', class: `seg-btn${now === key ? ' on' : ''}`, 'aria-pressed': now === key ? 'true' : 'false', 'data-key': `${id}-${key}`, 'aria-label': typeof more === 'string' ? `${word}. ${more}` : word },
        inside ? inside(key, more) : null, h('span', { text: word }));
      b.addEventListener('click', () => pick(key));
      return b;
    })));
}

const PAGES = {
  welcome() {
    return [
      h('div', { class: 'setup-hero' }, mark(68)),
      h('h1', { class: 'setup-big', text: 'Welcome to Atlas' }),
      h('p', { class: 'setup-lead', text: 'Your own AI, running on your own computer.' }),
      h('p', { class: 'setup-more', text: 'Pick a model, open a project, start building. You can skip any part of this.' }),
      h('div', { class: 'setup-look' },
        h('h2', { class: 'question', text: 'First, how would you like Atlas to look?' }),
        segGroup('setup-colours', 'Colors', [['night', 'Night', 'Always dark'], ['day', 'Day', 'Always light'], ['auto', 'Auto', `Follows ${SYSTEM}`]], window.atlasTheme.get(), v => window.atlasTheme.set(v), key => icon(key, 18)),
        segGroup('setup-size', 'Text size', [['smaller', 'Smaller', 11], ['small', 'Small', 13], ['normal', 'Normal', 15], ['large', 'Large', 18], ['larger', 'Larger', 21]], window.atlasLook.size(), v => window.atlasLook.setSize(v), (key, px) => h('span', { class: 'size-a', 'aria-hidden': 'true', style: { fontSize: px + 'px' }, text: 'A' })),
        h('div', { class: 'setup-look-group' }, h('label', { class: 'setup-look-label', for: 'setup-lang', text: 'Language' }), langPicker('setup-lang')),
        h('p', { class: 'setup-more', text: 'You can change all of this at any time. Press "Display" in the menu.' })),
    ];
  },

  computer(s) {
    const hw = s.hardware || {}, g = hw.gpu || {};
    const now = live.state?.runMode || step('brain').runMode || 'gpu';
    const opt = r => {
      const on = now === r.key;
      const b = h('button', { type: 'button', class: `option${on ? ' on' : ''}`, role: 'radio', 'aria-checked': on ? 'true' : 'false', 'data-key': 'run-' + r.key },
        h('span', { class: 'option-name' }, r.name, r.tag ? h('span', { class: 'tag', text: r.tag }) : null), h('span', { class: 'option-sub', text: r.sub }));
      b.addEventListener('click', () => { if (!on) act(b, async () => {
        await api('/api/settings', { method: 'POST', body: { runMode: r.key } });
        if (live.state) live.state.runMode = r.key;
        toast(`Saved: ${r.name.toLowerCase()}.`);
        await reload();
      }); });
      return b;
    };
    return [
      head('Your computer', 'Atlas looked at this computer so it can suggest models that suit it.', g.found ? '' : s.words),
      h('ul', { class: 'facts setup-facts' },
        fact('card', 'Graphics card', g.found ? `${gb(g.totalMb)} of ${g.builtIn ? 'shared ' : ''}memory` : 'None found', g.found ? g.name : 'Models will run on the processor'),
        fact('chip', 'Memory', gb(hw.ramMb), `${gb(hw.ramFreeMb)} free now`),
        fact('store', 'Free disk space', gb(hw.diskFreeMb), 'for new models')),
      h('h2', { class: 'question', id: 'setup-q-run', text: 'How should models run?' }),
      h('p', { class: 'question-sub', text: (g.found === false ? 'This is for computers with a graphics card, so you can press Next. ' : '') + 'If you are not sure, leave it as it is and press Next. You can change it later on the Models screen.' }),
      h('div', { class: 'options two', role: 'radiogroup', 'aria-labelledby': 'setup-q-run' }, RUN.map(opt)),
    ];
  },

  brain(s) {
    const sg = s.suggestion;
    const have = s.have || [];
    const names = have.join(', ');
    const sameAsHave = !!sg && (sg.installed || have.some(n => sameName(n, sg.name)));
    const other = h('button', { type: 'button', class: 'linkish', 'data-key': 'brain-other' }, 'See every model Atlas can download');
    other.addEventListener('click', () => { wantModels = true; toast('Fine. The Models screen opens when setup ends, so you can choose there.'); next(); });
    const server = h('button', { type: 'button', class: 'linkish', 'data-key': 'brain-server' }, 'Open the Brains screen');
    server.addEventListener('click', () => leave('#/brains', 'This is the Brains screen. Press "Add a brain" at the top right, then "Continue setup" above it.'));
    const wayBtn = (key, ico, name, sub) => {
      const on = way === key;
      const b = h('button', { type: 'button', class: `option${on ? ' on' : ''}`, 'aria-expanded': on ? 'true' : 'false', 'data-key': 'brain-way-' + key },
        h('span', { class: 'option-name' }, icon(ico, 18), name), h('span', { class: 'option-sub', text: sub }));
      b.addEventListener('click', () => { way = on ? '' : key; draft.error = ''; if (way === 'store' && !Array.isArray(store)) findStore(); renderPage(true); });
      return b;
    };
    const choices = [
      sg && !sameAsHave ? suggestionCard(sg, s.canFetch !== false, 'Download it')
        : !sg && !have.length ? s.canFetch === false ? need('downloads', 'Downloads are off, so Atlas cannot suggest a model to fetch.', { then: () => reload() }) : h('p', { class: 'note' }, icon('info', 18), h('span', { text: 'Atlas could not find a model in its list that suits this computer. Use one of the choices below.' })) : null,
      h('h2', { class: 'question', text: sg && !sameAsHave ? 'Or use one you already have' : 'Use one you already have' }),
      h('div', { class: 'options two setup-ways' },
        wayBtn('store', 'store', 'Use a model already on this PC', 'Atlas looks for models that another program downloaded earlier, and lists them here.'),
        wayBtn('file', 'file', 'Use a model file', 'You downloaded a model file yourself and know where it is.')),
      way === 'store' ? storeBox() : way === 'file' ? fileBox() : null,
      h('p', { class: 'setup-more setup-elsewhere' }, other, '. This opens the Models screen after setup ends.'),
      h('p', { class: 'setup-more setup-elsewhere' }, 'Ollama, LM Studio or a similar program is the rare case. ', server, '. That opens another screen and puts this guide aside. Press "Continue setup" at the top of the screen to come back.'),
    ];
    if (have.length) return [
      head('You already have a brain', 'A brain is an AI model. Atlas thinks with it, on this computer.'),
      tick(`You already have ${have.length === 1 ? 'a brain' : plural(have.length, 'brain')}: ${names}.`),
      h('p', { class: 'setup-ready', text: 'Nothing more is needed here. Press Next.' }),
      addMore('brain', 'Add another', choices),
    ];
    return [
      head('Atlas needs a brain to think with.', 'A brain is an AI model. It is downloaded once, and from then on it runs on this computer.'),
      ...choices,
    ];
  },

  safety(s) {
    const now = s.reach || 'pc';
    const rank = k => REACH.findIndex(r => r.key === k);
    const pick = async (r, btn) => {
      if (rank(r.key) > rank(now)) {
        const [title, text, yes] = WIDER[r.key];
        if (!(await confirmBox(title, [text, 'You can change this back at any time.'], yes, false))) return;
      }
      await act(btn, async () => { await api('/api/safety', { method: 'POST', body: { reach: r.key } }); toast(`Saved: ${r.name.toLowerCase()}.`); live.checkSafety(); await reload(); });
    };
    const pin = h('button', { type: 'button', class: 'btn', 'data-key': 'setup-pin' }, icon('lock', 17), h('span', { text: 'Turn on a PIN' }));
    pin.addEventListener('click', async () => {
      const out = await setPin(false);
      if (!out) return;
      toast('The PIN is on. Atlas will ask for it before changes.');
      const st = await api('/api/state').catch(() => null); if (st) { live.state = st; live.emit('state', st); }
      await reload();
    });
    return [
      head('Keeping things private', 'Atlas starts in its safest setting. Nothing here needs changing unless you want it to. To keep it as it is, press Next.'),
      h('h2', { class: 'question', id: 'setup-q-reach', text: 'Where may Atlas send your work?' }),
      h('p', { class: 'question-sub', text: 'Your work is what you ask and the answers and pictures you get back.' }),
      h('div', { class: 'options', role: 'radiogroup', 'aria-labelledby': 'setup-q-reach' }, REACH.map(r => option(now === r.key, r.name, r.sub, r.tag, 'setup-reach-' + r.key, btn => pick(r, btn)))),
      h('div', { class: 'setup-pin' }, h('div', { class: 'grow' }, h('h2', { class: 'question', text: 'Would you like a PIN? (optional)' }),
      h('p', { class: 'question-sub', text: 'Stops other people in the house changing settings. This guards against accidents and casual changes by people you share this PC with.' })),
      s.pinSet ? tick('A PIN is on. Atlas asks for it before changes.') : pin),
      h('p', { class: 'setup-more', text: 'The owner switch always works without the PIN, so you can always pause or stop Atlas.' }),
    ];
  },

  pictures(s) {
    const sg = s.suggestion;
    const have = s.have?.length ? s.have : (live.state?.brains || []).filter(b => b.caps?.image && !b.pool).map(b => b.name);
    const canFetch = step('brain').canFetch !== false;
    const sameAsHave = !!sg && (sg.installed || have.some(n => sameName(n, sg.name)));
    if (have.length) return [
      head('Pictures are ready', 'You describe a picture in words and Atlas draws it, on this computer.'),
      tick(`Atlas can already make pictures. It will use: ${have.join(', ')}.`),
      h('p', { class: 'setup-ready', text: 'Nothing more is needed here. Press Next.' }),
      sg && !sameAsHave ? addMore('pictures', 'Add another picture model', [suggestionCard(sg, canFetch, 'Download it')]) : null,
    ];
    return [
      head('Would you like Atlas to make pictures too?', 'You describe a picture in words and Atlas draws it, on this computer. This part is optional.'),
      sg ? suggestionCard(sg, canFetch, 'Download it')
        : h('p', { class: 'note' }, icon('info', 18), h('span', { text: 'Atlas has no picture model in its list that suits this computer. You can look again later on the Models screen.' })),
      h('p', { class: 'setup-more', text: 'Not now? Press "Next". You can add a picture model later on the Models screen.' }),
    ];
  },

  workspace() {
    const had = (extra.workspaces || []).length > 0;
    const add = h('button', { type: 'button', class: 'btn', 'data-gold': had ? null : '', 'data-key': 'setup-folder' }, icon('folder', 17), h('span', { text: had ? 'Add another folder' : 'Choose a folder' }));
    add.addEventListener('click', async () => {
      const pick = await chooseFolder({ title: 'Choose a folder', intro: 'Choose the folder Atlas may open, or make a new one with "New folder". Atlas cannot see anything outside it.', okLabel: 'Choose this folder', askMode: true });
      if (!pick) return;
      await act(add, async () => {
        const w = await api('/api/workspaces', { method: 'POST', body: { path: pick.path, write: pick.write } });
        if (pick.free) await api(`/api/workspaces/${w.id}`, { method: 'PATCH', body: { free: true } });
        toast(`Added "${w.name}". ${pick.free ? 'Atlas may work freely here.' : pick.write ? 'Atlas may edit here, and asks first.' : 'Atlas may only read here.'}`);
        extra.workspaces = (await api('/api/workspaces')).workspaces || [];
        await reload();
      });
    });
    const list = extra.workspaces || [];
    return [
      head('Give Atlas a folder to work in', 'A workspace is a folder on this PC that you let Atlas open, so it can read your notes, documents, a website or code with you. It cannot see anything outside the folder you choose. This part is optional.'),
      h('ul', { class: 'setup-points' },
        h('li', {}, icon('eye', 18), h('span', {}, h('span', { class: 'strong', text: 'Atlas may only read here' }), ' is how every folder starts. Nothing in it can be changed.')),
        h('li', {}, icon('pencil', 18), h('span', {}, h('span', { class: 'strong', text: 'Atlas may edit here' }), ' means it may also edit, add and delete files in that folder. It asks you before each change, and keeps a copy of anything it changes or deletes, so you can put it back.'))),
      list.length ? tick(`Atlas may open: ${list.map(w => w.name).join(', ')}.`) : null,
      list.length ? h('ul', { class: 'setup-done-list' }, list.map(w => h('li', {}, icon('check', 18), h('span', { class: 'strong', text: w.name }), h('span', { class: 'tag plain', text: w.write ? 'Atlas may edit here' : 'Atlas may only read here' })))) : null,
      list.length ? h('p', { class: 'setup-ready', text: 'Nothing more is needed here. Press Next.' }) : null,
      add,
      h('p', { class: 'setup-more', text: list.length ? 'You can also add folders later on the Workspace screen.' : 'Press "Choose a folder" to pick one that is already there, or to make a new empty one. Not now? Press "Skip for now". You can add a folder later on the Workspace screen.' }),
    ];
  },

  connectors() {
    const v = extra.connectors;
    if (!v) return [head('Connect other services', 'Connectors let Atlas use other services and tools. This part is optional.'), h('p', { class: 'working', text: 'Reading the list of connectors...' })];
    const show = cnShown(v);
    const canTick = show.some(x => x.here && !x.c.added);
    const n = cnPending().length;
    const added = show.filter(x => x.c.added).map(x => x.c.name);
    const row = ({ c, here }) => {
      const res = cnResult.get(c.id);
      const inside = h('span', { class: 'grow' },
        h('span', { class: 'setup-tick-name' }, c.name,
          c.added ? h('span', { class: 'pill go' }, icon('check', 14), 'Added') : null,
          !here ? h('span', { class: 'tag plain', text: 'Set up later on the Tools screen' }) : null),
        h('span', { class: 'setup-tick-what', text: c.what }),
        !here ? h('span', { class: 'setup-tick-needs' }, icon('lock', 16), h('span', { text: c.signIn === 'key' ? 'Needs a code you copy from that website first, so it cannot be added on this page.' : c.needs === 'workspaces' ? 'Needs you to choose which folders it may use first, so it cannot be added on this page.' : 'Needs a sign-in first, so it cannot be added on this page.' })) : null,
        here ? h('span', { class: 'setup-tick-leaves' }, h('span', { class: 'strong', text: 'What leaves this computer: ' }), c.leaves) : null,
        here ? h('span', { class: 'setup-tick-where', text: whereLine(c) }) : null,
        res ? h('span', { class: `setup-tick-result${res[1] ? ' bad' : ''}${res[2] ? ' wait' : ''}`, role: 'status' }, res[2] ? h('span', { class: 'working', 'aria-hidden': 'true' }) : icon(res[1] ? 'warn' : 'check', 16), h('span', { text: res[0] })) : null);
      // Added ones, and ones that need more first, are plain rows: there is nothing to tick.
      if (c.added || !here) return h('li', {}, h('div', { class: `setup-tickcard still${c.added ? ' done' : ' later'}`, 'data-key': 'sc-row-' + c.id }, h('span', { class: 'setup-tick-mark', 'aria-hidden': 'true' }, icon(c.added ? 'check' : 'lock', 18)), inside));
      const boxEl = h('input', { type: 'checkbox', id: 'sc-' + c.id, 'data-key': 'sc-' + c.id, disabled: !v.allowed || working });
      boxEl.checked = ticked.has(c.id);
      boxEl.addEventListener('change', () => { if (boxEl.checked) ticked.add(c.id); else ticked.delete(c.id); if (cnResult.get(c.id)?.[1]) cnResult.delete(c.id); renderPage(true); });
      return h('li', {}, h('label', { class: `setup-tickcard${boxEl.checked ? ' on' : ''}`, for: 'sc-' + c.id }, boxEl, inside));
    };
    return [
      head('Connect other services', 'Connectors let Atlas use other services and tools. This part is optional.'),
      !v.allowed ? need('connectors', 'Connectors are off, so none can be added now.', { then: async () => { extra.connectors = await api('/api/connectors', { noPin: true }); renderPage(true); } }) : null,
      added.length && !canTick ? tick(`Already added: ${added.join(', ')}.`) : null,
      added.length && !canTick ? h('p', { class: 'setup-ready', text: 'Nothing more is needed here. Press Next.' }) : null,
      v.allowed && canTick ? h('p', { class: 'setup-ready', id: 'setup-cn-how', role: 'status', text: n ? (n === 1 ? 'One is ticked. Press "Add this one and continue" at the bottom and Atlas adds it.' : `${n} are ticked. Press "Add these ${n} and continue" at the bottom and Atlas adds them.`) : cnFailed ? 'Press Continue to move on, or tick one to try it again.' : 'Tick any you would like, then press the button at the bottom. Want none? Press Next.' }) : null,
      show.length ? h('ul', { class: 'setup-ticks' }, show.map(row)) : h('p', { class: 'note' }, icon('info', 18), h('span', { text: 'There is no connector without a sign-in that this computer can use right now. The Connectors tab on the Tools screen has the whole list. Press Next.' })),
      h('p', { class: 'setup-more', text: 'The Connectors tab on the Tools screen has the whole list, including ones that need a key.' }),
      h('p', { class: 'setup-more setup-honest' }, icon('info', 17), h('span', { text: HONEST })),
      h('p', { class: 'setup-more setup-honest', 'data-key': 'setup-memory-line' }, icon('chip', 17), h('span', { text: MEMORY_LINE })),
    ];
  },

  people() {
    return [
      head('People and chat', 'Atlas is yours alone to begin with. Later you can let family or friends use it too.', 'There is nothing to choose here now. This page only tells you where to find it. Press Next.'),
      h('ul', { class: 'setup-pointer' },
        h('li', {}, icon('people', 24), h('span', {}, h('strong', { text: 'Invite people. ' }), 'You can invite people later under People. Each person gets a code that works once, and can ask questions, make pictures and download files a model writes for them. They cannot see or change files on this PC.')),
        h('li', {}, icon('try', 24), h('span', {}, h('strong', { text: 'Write to Atlas from a chat app. ' }), 'The People screen says how, under "Chat apps".')),
        h('li', {}, icon('server', 24), h('span', {}, h('strong', { text: 'Share work with another PC. ' }), 'If a friend or another room also has Atlas, the two PCs can help each other when one is busy. The People screen says how, under "Share with other PCs". It is off until you turn it on.')),
        h('li', {}, icon('safety', 24), h('span', {}, h('strong', { text: 'Nothing is shared until you say so. ' }), 'Nobody else can connect to this PC until you allow it on the People screen.'))),
    ];
  },

  finish() {
    const st = live.state || {};
    const brains = (st.brains || []).length;
    const busy = (st.downloads || []).filter(d => BUSY.includes(d.state));
    const failed = (st.downloads || []).filter(d => d.state === 'failed');
    const safety = step('safety');
    const reach = REACH.find(r => r.key === (safety.reach || 'pc'));
    const pics = (st.brains || []).some(b => b.caps?.image);
    const ws = extra.workspaces, cn = extra.connectors;
    const cnOn = cn ? cn.connectors.filter(c => c.added && c.enabled).length : (st.connectors || 0);
    const row = (kind, title, text) => h('li', { class: kind }, h('span', { class: 'setup-sum-ico', 'aria-hidden': 'true' }, icon(kind === 'go' ? 'check' : kind === 'pause' ? 'warn' : 'info', 17)),
      h('span', {}, h('span', { class: 'strong', text: title + ': ' }), text));
    const ready = brains > 0;
    const leaveTo = async (hash, words) => { await applyStart(); finish(hash, words); };
    const first = h('button', { type: 'button', class: 'btn', 'data-key': 'setup-first' }, icon('try', 17), h('span', { text: 'Ask your first question' }));
    first.addEventListener('click', () => leaveTo('#/try', 'This is Try it. With "Answer" chosen, type a question and press Enter.'));
    const build = h('button', { type: 'button', class: 'btn', 'data-key': 'setup-build' }, icon('workspace', 17), h('span', { text: 'Open your project' }));
    build.addEventListener('click', () => leaveTo('#/workspace', 'This is the Workspace. Say what you want built or changed.'));
    const day = h('button', { type: 'button', class: 'btn', 'data-gold': '', 'data-key': 'setup-home' }, icon('home', 17), h('span', { text: 'Let Atlas set up your day' }));
    day.addEventListener('click', () => leaveTo('#/home/setup', ''));
    const toModels = h('button', { type: 'button', class: 'btn', 'data-key': 'setup-models' }, icon('models', 17), h('span', { text: 'Open Models to choose a brain' }));
    toModels.addEventListener('click', () => leaveTo('#/models', 'This is the Models screen. Pick a model and press Download.'));
    return [
      h('div', { class: 'setup-hero' }, mark(52)),
      head(ready ? 'Atlas is ready' : busy.length ? 'Nearly there' : 'Atlas is set up, but has no brain yet',
        ready ? 'Here is what was set up. Everything can be changed later.' : busy.length ? 'Your brain is still downloading. Atlas tells you on the Models screen when it is ready.' : 'Atlas needs a brain before it can answer. You can pick one on the Models screen.'),
      h('ul', { class: 'setup-summary' },
        row(ready ? 'go' : 'info', 'Brains', ready ? `${plural(brains, 'brain')} ready to use.` : 'None yet.'),
        busy.map(d => row('info', 'Still downloading', `${d.name}. ${stateWords(d)}.`)),
        failed.map(d => row('pause', 'Did not download', `${d.name}. You can try again on the Models screen.`)),
        row('go', 'Where your work may go', reach ? reach.name : 'This PC only'),
        row(safety.pinSet ? 'go' : 'info', 'PIN', safety.pinSet ? 'On. Atlas asks for it before changes.' : 'Not set. You can turn one on at any time in Settings.'),
        row(pics ? 'go' : 'info', 'Pictures', pics ? 'Atlas can make pictures.' : 'Not set up. A picture model can be added on the Models screen.'),
        row(ws && ws.length ? 'go' : 'info', 'Folders', ws ? (ws.length ? `${ws.map(w => w.name).join(', ')}.` : 'None chosen. A folder can be added on the Workspace screen.') : 'Looking...'),
        row(cnOn ? 'go' : 'info', 'Connectors', cnOn ? `${plural(cnOn, 'connector')} on.` : 'None added. The Connectors tab on the Tools screen has the list.')),
      startLine(),
      h('div', { class: 'setup-finish-actions' }, day, ready && ws?.length ? build : null, ready ? first : null, !ready || wantModels ? toModels : null),
      h('p', { class: 'setup-more', text: 'To go through this again later, press "Run setup again" at the bottom of any screen.' }),
    ];
  },
};
