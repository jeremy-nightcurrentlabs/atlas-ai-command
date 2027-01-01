// The Models screen: what this computer can run, good choices by task, every model in the
// list, and downloads with their progress. Nothing is fetched from the internet by this file:
// it only asks the core, and the core only goes out when the owner presses Download or Refresh.
import { h, swap, api, act, toast, bytes, gb, plural, dur, heldByOthers, confirmBox, loadFailed } from './util.js';
import { need, refusal } from './page-settings.js';
import { locale } from './words.js';
import { icon } from './icons.js';
import { remember } from './guards.js';
import { steady } from './steady.js';

let root, live, cat = null, error = '';
let task = 'all', query = '', shown = 24;
// The two ticks above the list, and its order, stay as the owner left them.
const SORT = 'atlas.models.sort', SHOW_ALL = 'atlas.models.all', ABLITERATED = 'atlas.models.abliterated';
let sort = window.atlasKeep.get(SORT) || 'fit';
let onlyWide = false;           // only what runs on several PCs together (Shared Model Split)
let onlyRuns = window.atlasKeep.get(SHOW_ALL) !== '1', showAbliterated = window.atlasKeep.get(ABLITERATED) === '1';
let refreshNote = '', refreshing = false;
const refused = new Map();      // model id -> the core's own words when a download was refused
const spots = new Map();        // download key -> the places on screen that show that download
const els = {};
let inUse = () => false;        // whether the person is pressing in a part, or has marked text in it

const FIT = {
  great: { label: 'Runs well', cls: 'great', ico: 'check' },
  inside: { label: 'Runs, but not fast', cls: 'ok', ico: 'check' },            // graphics built into the processor
  ok: { label: 'Fits, only just', cls: 'ok', ico: 'check' },
  split: { label: 'Runs with your other PCs', cls: 'mixed', ico: 'server' },       // Shared Model Split
  mixed: { label: 'Slower, uses memory too', cls: 'mixed', ico: 'clock' },
  shared: { label: 'Shares card and memory', cls: 'mixed', ico: 'check' },     // a model of experts: made for this
  slow: { label: 'Slow, no graphics card', cls: 'slow', ico: 'clock' },
  no: { label: 'Too big for this computer', cls: 'no', ico: 'cross' },
};
const RUN = [
  { key: 'gpu', name: 'Graphics card only', sub: 'Recommended. A model must fit on the graphics card, and it answers quickly.' },
  { key: 'mixed', name: 'Graphics card and the PC\'s memory', sub: 'Lets bigger models run by using the computer\'s memory too. Models made for sharing keep much of their speed. Others are noticeably slower.' },
];
const BUSY = ['waiting', 'downloading', 'checking'];

export function init(el, l) {
  root = el; live = l;
  els.computer = h('div', { id: 'models-computer' });
  els.run = h('div', { id: 'models-run' });
  els.pc = h('div', { class: 'panel models-pc' }, els.computer, els.run);
  els.downloads = h('div', { class: 'panel', id: 'models-downloads', hidden: true });
  els.good = h('div', { class: 'panel', id: 'models-good' });
  els.all = h('div', { class: 'panel', id: 'models-all' });
  els.list = h('div', { class: 'model-grid', id: 'models-list' });
  els.more = h('div', { class: 'models-more' });
  els.count = h('span', { class: 'panel-meta', role: 'status' });
  els.fresh = h('div', { id: 'models-refresh' });
  els.wait = h('div', { class: 'panel' }, h('p', { class: 'working', text: 'Reading the list of models...' }));
  swap(root,
    h('div', { class: 'page-head' }, h('h1', { text: 'Models' }),
      h('p', { class: 'lead', text: 'Download a model that suits this computer. It becomes a brain.' })),
    h('div', { class: 'stack models' }, els.wait, els.downloads, els.pc, els.good, els.all, els.fresh));
  inUse = steady(root, () => { if (live.connected) onState(); });
  live.on('state', onState);
  window.addEventListener('keydown', e => {
    if (e.key.toLowerCase() !== 'f' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || !cat || !els.list.offsetParent || document.querySelector('dialog[open]')) return;
    const box = els.all.querySelector('#models-search');
    e.preventDefault(); box.focus(); box.select(); box.scrollIntoView({ block: 'center' });
  });
  live.on('look', () => { if (cat) renderList(); });
  live.on('safety', () => { if (cat && !root.hidden) load(); });
  render();
}

export function show() { load(); }

/** From "Across PCs": the whole list, cut down to what the PCs run together. */
export function showAcross() {
  onlyWide = true; task = 'all'; query = ''; shown = 24;
  location.hash = '#/brains/models';
  load().then(() => els.all.scrollIntoView({ block: 'start' }));
}

async function load() {
  try { cat = await api('/api/catalog'); error = ''; refreshing = !!cat.refreshing; }
  catch (e) { error = e.message || 'Atlas is not answering, so the list of models could not be read.'; }
  render();
}

// ---------------- downloads: one picture from the catalogue answer and the live state ----------------

function downloads() {
  const out = new Map();
  for (const d of cat?.downloads || []) out.set(d.key, d);
  for (const d of live?.state?.downloads || []) out.set(d.key, d);
  return [...out.values()];
}
const downloadFor = key => downloads().find(d => d.key === key);
let lastSig = '', lastDone = '';

function onState() {
  if (!cat || root.hidden) return;
  const list = downloads();
  const sig = JSON.stringify(list.map(d => [d.key, d.state, d.doneBytes, d.keptBytes, d.error]));
  if (sig === lastSig || inUse(root)) return;
  lastSig = sig;
  const done = list.filter(d => d.state === 'done').map(d => d.key).join('|');
  // A finished download is a new brain: read the list again so "already here" is right everywhere.
  if (done !== lastDone) { lastDone = done; load(); return; }
  renderDownloads();
  for (const places of spots.values()) for (const p of places) if (p.el.isConnected) p.draw();
}

function pct(d) { return d.totalBytes > 0 ? Math.min(100, Math.floor(d.doneBytes / d.totalBytes * 100)) : 0; }

/** Every file is here already, for example because its brain was removed. */
const whole = d => !d.loose && d.totalBytes > 0 && d.doneBytes >= d.totalBytes;

function stateWords(d) {
  if (d.state === 'waiting') return 'Waiting to start';
  if (d.state === 'downloading') return `Downloading: ${pct(d)}% (${bytes(d.doneBytes)} of ${bytes(d.totalBytes)})`;
  if (d.state === 'checking') return 'Checking the download is genuine';
  if (d.state === 'done') return 'Ready. It is in your brains.';
  if (d.loose) return `Takes up ${bytes(d.keptBytes)}. No brain uses it, and it is not in the list of models any more.`;
  if (d.state === 'cancelled' && whole(d)) return `All of it is on this computer (${bytes(d.totalBytes)}), but it is not one of your brains.`;
  if (d.state === 'cancelled') return d.keptBytes ? `Paused at ${pct(d)}%. ${bytes(d.doneBytes)} of ${bytes(d.totalBytes)} is kept on this computer.` : 'Paused. Nothing is kept on this computer.';
  if (d.state === 'failed') return (d.error ? `The download did not finish. ${d.error}` : 'The download did not finish.') + (d.keptBytes ? ` ${bytes(d.keptBytes)} is kept on this computer.` : '');
  return '';
}

/** How fast it goes and how long it still takes. In whole minutes, so that the words do not jump about. */
function paceWords(d) {
  if (d.state !== 'downloading' || !d.perSecond) return '';
  const left = (d.totalBytes - d.doneBytes) / d.perSecond * 1000;
  return `${bytes(d.perSecond)} a second, ${left < 60_000 ? 'less than a minute left' : `about ${dur(Math.ceil(left / 60_000) * 60_000)} left`}`;
}
const pace = d => (paceWords(d) ? h('span', { class: 'dl-pace', text: paceWords(d) }) : null);

function progressBar(d) {
  const p = d.state === 'checking' || d.state === 'done' ? 100 : pct(d);
  return h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': p, 'aria-label': `${d.name}: ${stateWords(d)}` }, h('span', { style: { width: p + '%' } }));
}

/** Takes a finished download, or one that left nothing behind, off the list. Nothing is deleted: a finished model stays in the brains. */
function clearButton(d) {
  const b = h('button', { type: 'button', class: 'btn small', 'data-key': 'clear-' + d.key }, icon('cross', 15), h('span', { text: 'Clear' }));
  b.setAttribute('aria-label', `Clear ${d.name} from this list`);
  b.addEventListener('click', () => act(b, async () => { await api('/api/catalog/clear', { method: 'POST', body: { key: d.key } }); await load(); }));
  return b;
}

/** Deletes what a stopped download left on the disk. */
function discardButton(d) {
  const b = h('button', { type: 'button', class: 'btn small', 'data-key': 'discard-' + d.key }, icon('cross', 15), h('span', { text: 'Delete' }));
  b.setAttribute('aria-label', `Delete the files of ${d.name}`);
  b.addEventListener('click', async () => {
    if (!(await confirmBox(`Delete ${d.name}?`, [`This deletes ${bytes(d.keptBytes)} from this computer and cannot be undone.`, d.loose ? 'No brain uses this file.' : 'To use this model later, you would have to download it from the beginning.'], 'Delete it'))) return;
    act(b, async () => {
      try { const out = await api('/api/catalog/discard', { method: 'POST', body: { key: d.key }, pinFor: `delete the files of ${d.name}` }); toast(`Deleted. ${bytes(out.freedBytes)} is free again.`); }
      finally { await load(); }
    });
  });
  return b;
}

/** Starts a stopped download again. It goes on from what is already here. */
function carryOnButton(d) {
  const b = h('button', { type: 'button', class: 'btn small', 'data-key': 'carry-' + d.key, disabled: !cat.canFetch }, icon('download', 15), h('span', { text: carryOnWords(d) }));
  b.setAttribute('aria-label', `${carryOnWords(d)}: ${d.name}`);
  b.addEventListener('click', () => act(b, async () => {
    try { await api('/api/catalog/download', { method: 'POST', body: { id: d.id, file: d.key.slice(d.id.length + 1) }, pinFor: `download the model ${d.name}` }); }
    finally { await load(); }
  }));
  return b;
}
const carryOnWords = d => (whole(d) ? 'Add to brains' : d.keptBytes || d.state === 'cancelled' ? 'Carry on' : 'Try again');

function cancelButton(d) {
  const b = h('button', { type: 'button', class: 'btn small', 'data-key': 'cancel-' + d.key }, icon('paused', 15), h('span', { text: 'Pause' }));
  b.setAttribute('aria-label', `Pause the download of ${d.name}`);
  b.addEventListener('click', () => act(b, async () => { await api('/api/catalog/cancel', { method: 'POST', body: { key: d.key } }); toast(`Paused ${d.name}. You can carry on or delete it under Downloads.`); await load(); }));
  return b;
}
const tryLink = id => h('a', { class: 'btn small', href: id ? '#/try/' + id : '#/try' }, icon('try', 15), h('span', { text: 'Try it' }));

function renderDownloads() {
  const list = downloads();
  els.downloads.hidden = !list.length;
  if (!list.length) return;
  const idle = list.filter(d => !BUSY.includes(d.state) && d.state !== 'done').reduce((n, d) => n + (d.keptBytes || 0), 0);
  keepFocus(els.downloads, () => swap(els.downloads,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Downloads' }), idle ? h('span', { class: 'panel-meta', text: `Not in use: ${bytes(idle)}` }) : null),
    h('ul', { class: 'dl-list' }, list.map(d => h('li', { class: `dl ${d.state}` },
      h('div', { class: 'grow' },
        h('div', { class: 'strong', text: d.name }),
        h('div', { class: `dl-words ${d.state}`, role: d.state === 'failed' ? 'alert' : null },
          d.state === 'done' ? icon('check', 16) : d.state === 'failed' ? icon('warn', 16) : null, h('span', { text: stateWords(d) }), pace(d)),
        BUSY.includes(d.state) ? progressBar(d) : null),
      h('div', { class: 'row wrap dl-go' }, BUSY.includes(d.state) ? cancelButton(d) : d.state === 'done' ? [tryLink(d.brainId), clearButton(d)] : [d.loose ? null : carryOnButton(d), d.keptBytes ? discardButton(d) : clearButton(d)]))))));
}

/** Redraw a part of the screen and put the keyboard back on the same button if it was there. */
function keepFocus(box, draw) {
  const key = box.contains(document.activeElement) ? document.activeElement.dataset?.key : '';
  draw();
  if (key) box.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

// ---------------- the action beside a model: Download, its progress, or "already here" ----------------

function startDownload(btn, m, v) {
  refused.delete(m.id);
  return act(btn, async () => {
    try {
      await api('/api/catalog/download', { method: 'POST', body: { id: m.id, file: v.file }, pinFor: `download the model ${m.name}` });
      toast(`Downloading ${m.name}. You can keep using Atlas meanwhile.`);
    } catch (e) {
      if (e.cancelled) { toast(e.message); return; }
      refused.set(m.id, { text: e.message });
    }
    await load();
  });
}

/** One place that offers a file of a model. It redraws itself as the download moves. */
function action(m, v, { main = false, label = 'Download' } = {}) {
  const key = `${m.id}/${v.file}`;
  const el = h('div', { class: 'model-action' });
  const draw = () => keepFocus(el, () => {
    const d = downloadFor(key);
    if (v.installed || d?.state === 'done') {
      swap(el, h('span', { class: 'dl-words done' }, icon('check', 16), h('span', { text: d?.state === 'done' ? 'Ready. It is in your brains.' : 'Already in your brains' })), m.hears && !m.tasks.includes('chat') ? null : tryLink(v.brainId || d?.brainId));
    } else if (d && BUSY.includes(d.state)) {
      swap(el, h('div', { class: 'grow' }, h('div', { class: 'dl-words', text: stateWords(d) }), progressBar(d)), cancelButton(d));
    } else {
      const off = !cat.canFetch;
      const b = h('button', { type: 'button', class: `btn small${main ? ' primary' : ''}`, disabled: off || !v.usable, 'data-key': 'get-' + key, 'aria-label': `${d?.keptBytes ? carryOnWords(d) : label} ${m.name}, ${bytes(v.downloadBytes || v.sizeBytes)}` },
        icon('download', 15), h('span', { text: d?.keptBytes ? carryOnWords(d) : label }));
      b.addEventListener('click', () => startDownload(b, m, v));
      swap(el, b, d && whole(d) && d.keptBytes ? discardButton(d) : null,
        off ? h('span', { class: 'model-why', text: 'Downloads are off' }) : !v.usable ? h('span', { class: 'model-why', text: v.fit === 'no' ? 'Too big for this computer' : 'To use it, choose "Graphics card and the PC\'s memory" at the top' }) : null,
        d?.state === 'failed' ? h('span', { class: 'dl-words failed', role: 'alert' }, icon('warn', 16), h('span', { text: stateWords(d) })) : null);
    }
  });
  if (!spots.has(key)) spots.set(key, []);
  spots.get(key).push({ el, draw });
  draw();
  return el;
}

function refusedNote(m) {
  const r = refused.get(m.id);
  if (!r) return null;
  return refusal(r.text, { then: () => { refused.delete(m.id); return load(); } });
}

const best = m => m.variants.find(v => v.file === m.best) || m.variants[0];
/** With only the models for several PCs in the list, a card is about the file that is meant for them. */
const shownFile = m => (onlyWide && m.variants.find(v => v.file === m.wide)) || best(m);
const fitOf = v => (v.fit === 'mixed' && v.experts ? 'shared' : v.fit === 'great' && cat.hardware?.gpu?.builtIn ? 'inside' : v.fit);
const fitBadge = v => { const f = FIT[fitOf(v)] || FIT.no; return h('div', { class: 'fits' }, h('span', { class: `fit ${f.cls}` }, icon(f.ico, 14), h('span', { text: f.label })), v.busy ? h('span', { class: 'fit-now', text: 'Not enough room on the graphics card right now' }) : null); };
const sizeOf = v => bytes(v.downloadBytes || v.sizeBytes);

// ---------------- the whole screen ----------------

function render() {
  const ready = !!cat;
  els.wait.hidden = ready && !error;
  if (!ready) swap(els.wait, error ? loadFailed(error, load) : h('p', { class: 'working', text: 'Reading the list of models...' }));
  for (const k of ['pc', 'good', 'all', 'fresh']) els[k].hidden = !ready;
  if (!ready) { els.downloads.hidden = true; return; }
  els.wait.hidden = true;
  spots.clear();
  renderComputer(); renderRun(); renderDownloads(); renderGood(); renderAll(); renderFresh();
}

function renderComputer() {
  const hw = cat.hardware || {}, g = hw.gpu || {};
  const fact = (words, cls = '') => h('li', { class: cls || null, text: words });
  // The plain sentence comes from the list itself: the biggest file the core says fits on the card.
  const fits = cat.models.filter(m => m.kind === 'text').flatMap(m => m.variants).filter(v => v.fit === 'great' || v.fit === 'ok');
  const top = fits.reduce((n, v) => Math.max(n, v.sizeBytes || 0), 0);
  const sentence = !g.found ? 'No graphics card was found, so models run on the processor. That works, but it is slow. Small models are the best choice.'
    : g.builtIn ? (top ? `Models up to about ${Math.round(top / 1e9) || 1} GB run on the graphics built into your processor. They share ordinary memory, so they are slower than a graphics card.` : 'The graphics built into your processor share ordinary memory, and too little of it is free for the models in this list.')
    : top ? `Models up to about ${Math.round(top / 1e9)} GB run fully on your graphics card.`
      : 'Your graphics card is small, so the models in this list will run slowly or not at all.';
  swap(els.computer,
    h('h2', { class: 'pc-says', text: sentence }),
    h('ul', { class: 'pc-facts', 'aria-label': 'Your computer' },
      g.found ? fact(`${g.name || 'Graphics card'}: ${gb(g.totalMb)} of ${g.builtIn ? 'shared ' : ''}memory`) : null,
      g.found ? fact(`${gb(g.otherProgramsMb)} used by other programs${g.exact ? '' : ' (an estimate)'}`) : null,
      fact(`Memory: ${gb(hw.ramMb)}, ${gb(hw.ramFreeMb)} free now`),
      fact(`${hw.cpu?.name || 'Processor'}: ${plural(hw.cpu?.cores || 0, 'core')}`, 'detail-only'),
      fact(`Free disk space: ${gb(hw.diskFreeMb)}`)),
    // The same rule as on the Dashboard: it never says "plenty of room" while this is here.
    heldByOthers(g.otherProgramsMb, g.totalMb) && cat.models.some(m => m.busy) ? h('p', { class: 'note', role: 'status' }, icon('info', 18), h('span', { text: 'Other programs are using much of your graphics card right now. You can still download models. They start when there is room on the card again.' })) : null);
}

function renderRun() {
  const now = cat.runMode;
  const opt = r => {
    const on = now === r.key;
    const b = h('button', { type: 'button', class: `seg-btn${on ? ' on' : ''}`, role: 'radio', 'aria-checked': on ? 'true' : 'false', 'data-key': 'run-' + r.key, text: r.name });
    b.addEventListener('click', () => { if (!on) act(b, async () => {
      await api('/api/settings', { method: 'POST', body: { runMode: r.key } });
      toast(`Saved: ${r.name.toLowerCase()}. The advice below has been worked out again.`);
      await load();
      els.run.querySelector(`[data-key="run-${r.key}"]`)?.focus();
    }); });
    return b;
  };
  swap(els.run,
    h('div', {}, h('h3', { class: 'question', id: 'q-run', text: 'How should models run?' }),
      h('p', { class: 'question-sub', text: cat.hardware?.gpu?.found === false ? 'No graphics card was found, so this makes no difference to the advice below.' : (RUN.find(r => r.key === now) || RUN[0]).sub })),
    h('div', { class: 'seg-buttons', role: 'radiogroup', 'aria-labelledby': 'q-run' }, RUN.map(opt)));
}

const UNTRIED = 'New in this list. Set up as its makers advise, but not yet tried by the makers of Atlas.';

const byLine = (m, v, more) => h('div', { class: 'pick-by' }, h('span', { text: `by ${m.publisher}` }), h('span', { class: 'figure', text: sizeOf(v) }), more);

function pickRow(m, main) {
  const v = best(m);
  return h('li', { class: 'pick' },
    h('div', { class: 'pick-words' }, h('div', { class: 'pick-name', text: m.name }), byLine(m, v),
      m.terms ? h('p', { class: 'model-note', text: m.terms }) : null,
      m.untried ? h('p', { class: 'model-note', text: UNTRIED }) : null),
    fitBadge(v),
    action(m, v, { main }),
    refusedNote(m));
}

function renderGood() {
  const byId = new Map(cat.models.map(m => [m.id, m]));
  const rows = (cat.tasks || []).map(([id, label]) => ({ id, label, models: (cat.recommended?.[id] || []).map(x => byId.get(x)).filter(Boolean).slice(0, 3) })).filter(r => r.models.length);
  swap(els.good,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Good choices for this computer' })),
    rows.length ? rows.map((r, i) => h('section', { class: 'good-row', 'aria-label': r.label },
      h('h3', { class: 'good-task', text: r.label }),
      h('ul', { class: 'picks' }, r.models.map((x, j) => pickRow(x, i + j === 0)))))
      : h('p', { class: 'empty', text: cat.runMode === 'mixed' || cat.hardware?.gpu?.found === false ? 'Nothing in the list suits this computer as it is now.' : 'Nothing in the list suits this computer as it is set now. Try "Graphics card and the PC\'s memory" above.' }));
}

const taskMatch = (m, t) => t === 'all' || (t === 'pictures' ? m.kind === 'picture' : t === 'videos' ? m.kind === 'video' : m.tasks.includes(t) || (t === 'coding' && m.tasks.includes('coding-general')));

function card(m) {
  const v = shownFile(m);
  const labels = (cat.tasks || []).filter(([id]) => taskMatch(m, id)).map(([, l]) => l);
  const others = m.variants.length > 1 || v.tokensPerSecond;
  const speed = x => (x.tokensPerSecond ? `Measured here: about ${Math.round(x.tokensPerSecond * 0.75)} words a second` : '');
  return h('li', { class: `model-card${m.usable ? '' : ' cannot'}` },
    h('div', { class: 'pick-words' },
      h('h3', { class: 'model-name', text: m.name }),
    byLine(m, v, [m.readsPictures ? h('span', { text: 'Reads pictures' }) : null, m.hears ? h('span', { text: 'Hears speech' }) : null, labels.length ? h('span', { class: 'model-tasks', text: 'Good for: ' + labels.join(', ').toLowerCase() }) : null]),
    h('p', { class: 'model-words', text: v.words || m.words }),
    m.abliterated ? h('p', { class: 'model-note' }, h('strong', { text: 'Abliterated. ' }), 'Its built-in refusals were taken out, so it answers things the original would not. It can also be a little less accurate.') : null,
    m.note ? h('p', { class: 'model-note', text: m.note }) : null,
    m.terms ? h('p', { class: 'model-note', text: m.terms }) : null,
    m.untried ? h('p', { class: 'model-note', text: UNTRIED }) : null),
    fitBadge(v),
    action(m, v),
    refusedNote(m),
    h('div', { class: 'model-detail detail-only' },
      h('div', { class: 'model-facts' },
        h('span', {}, 'Licence: ', h('span', { class: 'figure', text: m.licence || 'not stated' })),
        m.paramsB ? h('span', {}, 'Size of the model: ', h('span', { class: 'figure', text: `${m.paramsB} billion parameters` })) : null,
        speed(v) ? h('span', { text: speed(v) }) : null,
        m.page ? h('a', { href: m.page, target: '_blank', rel: 'noopener noreferrer' }, 'See it on Hugging Face') : null),
      others ? remember('models-files-' + m.id, h('details', { class: 'variants' },
        h('summary', { 'data-key': 'files-' + m.id }, h('span', { text: `All ${plural(m.variants.length, 'file')} of this model` }), h('span', { class: 'check-more' }, h('span', { class: 'closed', text: 'Show' }), h('span', { class: 'opened', text: 'Hide' }))),
        h('ul', { class: 'variant-list' }, m.variants.map(x => h('li', { class: 'variant' },
          h('div', { class: 'grow' },
            h('div', { class: 'variant-name' }, h('span', { class: 'figure', text: x.quant || x.file }), h('span', { class: 'figure', text: sizeOf(x) }), fitBadge(x), x.file === m.best ? h('span', { class: 'tag', text: 'Suggested' }) : null),
            h('div', { class: 'variant-sub', text: [x.words, x.needMb ? (fitOf(x) === 'shared' ? '' : `Needs ${gb(x.needMb)}, ${x.onCardPct}% on the graphics card.`) : '', speed(x)].filter(Boolean).join(' ') })),
          action(m, x)))))) : null));
}

/** Every model the owner wants to see: abliterated ones only when asked for. */
const inView = () => cat.models.filter(m => showAbliterated || !m.abliterated);

const named = m => { const q = query.trim().toLowerCase(); return !q || `${m.name} ${m.publisher}`.toLowerCase().includes(q); };
const fits = m => (!onlyRuns || m.usable) && (!onlyWide || m.wide);
const SORTS = [['fit', 'Best fit'], ['small', 'Smallest first'], ['new', 'Newest'], ['used', 'Most used']];
const ORDER = {
  fit: m => Object.keys(FIT).indexOf(shownFile(m).fit),
  small: m => shownFile(m).downloadBytes || shownFile(m).sizeBytes,
  new: m => -(Date.parse(m.createdAt) || 0),
  used: m => -(m.downloads || 0),
};

function filtered() {
  const by = ORDER[sort] || ORDER.fit;
  return inView().filter(m => taskMatch(m, task) && fits(m) && named(m)).map(m => [by(m), m]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

/** Why a name that was typed finds nothing, when the model is there but not shown, and a button that shows it. */
function hiddenHits() {
  const hits = query.trim() ? inView().filter(named) : [], n = hits.length;
  if (!n) return null;
  const big = hits.every(m => !m.usable);
  const b = h('button', { type: 'button', class: 'btn', 'data-key': 'models-show-hits' }, icon('eye', 16), h('span', { text: n === 1 ? 'Show it' : 'Show them' }));
  // The list is opened for now only: what the owner ticked is not changed for the next time.
  b.addEventListener('click', () => { if (hits.some(m => !m.usable)) onlyRuns = false; onlyWide = false; if (!hits.every(m => taskMatch(m, task))) task = 'all'; shown = 24; renderAll(); els.all.querySelector('#models-search')?.focus({ preventScroll: true }); });
  return h('div', { class: 'empty models-hits' }, h('p', { text: big ? (n === 1 ? '1 model matches, but it is too big for this computer as it is set now.' : `${n} models match, but they are too big for this computer as it is set now.`)
    : n === 1 ? '1 model matches, but the choices above hide it.' : `${n} models match, but the choices above hide them.` }), b);
}

function renderList() {
  const list = filtered();
  els.count.textContent = `${plural(list.length, 'model')} of ${inView().length}`;
  const hidden = inView().filter(m => taskMatch(m, task) && !m.usable && named(m)).length;
  swap(els.list, list.length ? h('ul', { class: 'model-cards' }, list.slice(0, shown).map(card))
    : hiddenHits() || h('p', { class: 'empty', text: query.trim() ? 'No model in the list has that name. Check the spelling, or clear the search box.' : onlyWide ? 'No model here runs on your PCs together right now.' : 'No model here runs on this computer as it is set now.' }));
  const more = list.length > shown ? h('button', { type: 'button', class: 'btn', onclick: () => { shown += 24; renderList(); } }, icon('down', 16), h('span', { text: `Show ${Math.min(24, list.length - shown)} more` })) : null;
  swap(els.more, more, list.length && onlyRuns && !onlyWide && hidden ? h('p', { class: 'models-hidden' }, h('span', { text: `${plural(hidden, 'model')} too big for this computer ${hidden === 1 ? 'is' : 'are'} not shown.` }), ' ',
    h('button', { type: 'button', class: 'linkish', 'data-key': 'models-show-big', onclick: () => { onlyRuns = false; renderAll(); els.all.querySelector('#models-only')?.focus({ preventScroll: true }); }, text: hidden === 1 ? 'Show it' : 'Show them' })) : null);
}

function renderAll() {
  const chip = (id, label) => {
    const b = h('button', { type: 'button', class: `chip${task === id ? ' on' : ''}`, 'aria-pressed': task === id ? 'true' : 'false', 'data-key': 'chip-' + id, text: label });
    b.addEventListener('click', () => { task = id; shown = 24; renderAll(); els.all.querySelector(`[data-key="chip-${id}"]`)?.focus(); });
    return b;
  };
  const search = h('input', { type: 'search', id: 'models-search', placeholder: 'Type part of a name', value: query, autocomplete: 'off', 'data-key': 'models-search' });
  search.addEventListener('input', () => { query = search.value; shown = 24; renderList(); });
  const order = h('select', { id: 'models-sort', 'data-key': 'models-sort' }, SORTS.map(([id, label]) => h('option', { value: id, text: label, selected: id === sort })));
  order.addEventListener('change', () => { sort = order.value; window.atlasKeep.set(SORT, sort === 'fit' ? '' : sort); shown = 24; renderList(); });
  const only = h('input', { type: 'checkbox', id: 'models-only', checked: onlyRuns });
  only.addEventListener('change', () => { onlyRuns = only.checked; window.atlasKeep.set(SHOW_ALL, onlyRuns ? '' : '1'); shown = 24; renderList(); });
  const wide = h('input', { type: 'checkbox', id: 'models-wide', checked: onlyWide });
  wide.addEventListener('change', () => { onlyWide = wide.checked; shown = 24; renderList(); });
  const abl = h('input', { type: 'checkbox', id: 'models-abliterated', checked: showAbliterated, 'aria-describedby': 'models-abliterated-about' });
  abl.addEventListener('change', () => { showAbliterated = abl.checked; window.atlasKeep.set(ABLITERATED, showAbliterated ? '1' : ''); shown = 24; about.hidden = !showAbliterated; renderList(); });
  const about = h('p', { class: 'model-note models-about', id: 'models-abliterated-about', hidden: !showAbliterated,
    text: 'Most models refuse some requests. In these copies of known models that was taken out ("abliterated"). Listed here: ones from four long-standing publishers, made from a known maker\'s model, with at least 5,000 downloads in the last month and 50 likes. Atlas has not tested them. What this PC refuses to other people stays the same, whichever model is used. These are text models.' });
  swap(els.all,
    h('div', { class: 'panel-head' }, h('h2', { text: 'All models' }), els.count),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Show models for' }, chip('all', 'Everything'), (cat.tasks || []).map(([id, label]) => chip(id, label))),
    h('div', { class: 'models-tools' },
      h('div', { class: 'field models-search' }, h('label', { for: 'models-search', text: 'Search by name' }), search),
      h('div', { class: 'field models-sort' }, h('label', { for: 'models-sort', text: 'Order' }), order),
      h('label', { class: 'tick', for: 'models-only' }, only, h('span', { text: 'Show only what runs on this computer' })),
      onlyWide || cat.models.some(m => m.wide) ? h('label', { class: 'tick', for: 'models-wide' }, wide, h('span', { text: 'Show only what runs on several PCs together' })) : null,
      h('label', { class: 'tick', for: 'models-abliterated' }, abl, h('span', { text: 'Show models with their refusals removed' }))),
    about,
    els.list, els.more);
  renderList();
}

function renderFresh() {
  const at = cat.updatedAt ? new Date(cat.updatedAt) : null;
  const date = at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString(locale(), { year: 'numeric', month: 'long', day: 'numeric' }) : 'not known';
  const busy = refreshing || cat.refreshing;
  const b = h('button', { type: 'button', class: 'btn', disabled: !cat.canFetch || busy, 'data-key': 'refresh' }, icon('refresh', 16), h('span', { text: 'Look for new models' }));
  b.addEventListener('click', async () => {
    refreshing = true; refreshNote = ''; renderFresh();
    try {
      const out = await api('/api/catalog/refresh', { method: 'POST' });
      const added = [...(out?.added || []), ...(showAbliterated ? out?.abliterated || [] : [])];
      refreshNote = added.length ? `Added ${plural(added.length, 'model')}: ${added.join(', ')}.` : 'Nothing new. The list is up to date.';
    } catch (e) { refreshNote = ''; toast(e.message, true); }
    refreshing = false;
    await load();
  });
  swap(els.fresh, cat.canFetch ? null : need('downloads', 'You can read the list, but no model can be fetched.', { title: 'Downloads are off.', then: load }),
    h('div', { class: 'fresh-row' },
      h('div', { class: 'grow' },
        h('div', { class: 'strong', text: `List last updated ${date}` }),
        h('div', { class: 'row-sub', text: cat.refreshed ? 'Looking for new models asks Hugging Face for its newest list. It can take up to a minute. New picture and video models come with updates of Atlas.' : 'This is the list that came with Atlas. Looking for new models asks Hugging Face for its newest list. It can take up to a minute. New picture and video models come with updates of Atlas.' }),
        busy ? h('p', { class: 'working', role: 'status', text: 'Looking for new models. This can take up to a minute...' }) : null,
        refreshNote && !busy ? h('p', { class: 'dl-words done', role: 'status' }, icon('check', 16), h('span', { text: refreshNote })) : null),
      h('div', { class: 'fresh-act' }, b)),
    h('p', { class: 'honest', text: 'Suggestions are based on what fits your computer and what many people use. Atlas has not tested every model.' }));
}
