// The Models screen: what this computer can run, good choices by task, every model in the
// list, and downloads with their progress. Nothing is fetched from the internet by this file:
// it only asks the core, and the core only goes out when the owner presses Download or Refresh.
import { h, swap, api, act, toast, bytes, gb, plural, confirmBox } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';

let root, live, cat = null, error = '';
let task = 'all', query = '', shown = 24;
// The two ticks above the list stay as the owner left them.
const SHOW_ALL = 'atlas.models.all', ABLITERATED = 'atlas.models.abliterated';
let onlyRuns = window.atlasKeep.get(SHOW_ALL) !== '1', showAbliterated = window.atlasKeep.get(ABLITERATED) === '1';
let refreshNote = '', refreshing = false;
const refused = new Map();      // model id -> the core's own words when a download was refused
const spots = new Map();        // download key -> the places on screen that show that download
const els = {};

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
  { key: 'gpu', name: 'Graphics card only', tag: 'Fastest', sub: 'Recommended. A model must fit on the graphics card, and it answers quickly.' },
  { key: 'mixed', name: 'Graphics card and memory together', tag: '', sub: 'Lets bigger models run by using the computer\'s memory too. Models made for sharing keep much of their speed. Others are noticeably slower.' },
];
const BUSY = ['waiting', 'downloading', 'checking'];

export function init(el, l) {
  root = el; live = l;
  els.computer = h('div', { class: 'panel', id: 'models-computer' });
  els.run = h('div', { class: 'panel choice-card', id: 'models-run' });
  els.downloads = h('div', { class: 'panel', id: 'models-downloads', hidden: true });
  els.good = h('div', { class: 'panel', id: 'models-good' });
  els.all = h('div', { class: 'panel', id: 'models-all' });
  els.list = h('div', { class: 'model-grid', id: 'models-list' });
  els.more = h('div', { class: 'models-more' });
  els.count = h('span', { class: 'panel-meta', role: 'status' });
  els.fresh = h('div', { class: 'panel', id: 'models-refresh' });
  els.wait = h('div', { class: 'panel' }, h('p', { class: 'working', text: 'Reading the list of models...' }));
  swap(root,
    h('div', { class: 'page-head' }, h('h1', { text: 'Models' }),
      h('p', { class: 'lead', text: 'See which AI models suit this computer, and download one. A downloaded model becomes a brain.' })),
    h('div', { class: 'stack models' }, els.wait, els.computer, els.run, els.downloads, els.good, els.all, els.fresh));
  live.on('state', onState);
  live.on('look', () => { if (cat) renderList(); });
  live.on('safety', () => { if (cat && !root.hidden) load(); });
  render();
}

export function show() { load(); }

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
  if (sig === lastSig) return;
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
  if (d.state === 'cancelled') return d.keptBytes ? `Stopped at ${pct(d)}%. ${bytes(d.doneBytes)} of ${bytes(d.totalBytes)} is kept on this computer.` : 'Stopped. Nothing is kept on this computer.';
  if (d.state === 'failed') return (d.error ? `The download did not finish. ${d.error}` : 'The download did not finish.') + (d.keptBytes ? ` ${bytes(d.keptBytes)} is kept on this computer.` : '');
  return '';
}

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
  const b = h('button', { type: 'button', class: 'btn small primary', 'data-key': 'carry-' + d.key, disabled: !cat.canFetch }, icon('download', 15), h('span', { text: carryOnWords(d) }));
  b.setAttribute('aria-label', `${carryOnWords(d)}: ${d.name}`);
  b.addEventListener('click', () => act(b, async () => {
    try { await api('/api/catalog/download', { method: 'POST', body: { id: d.id, file: d.key.slice(d.id.length + 1) }, pinFor: `download the model ${d.name}` }); }
    finally { await load(); }
  }));
  return b;
}
const carryOnWords = d => (whole(d) ? 'Add to brains' : d.keptBytes ? 'Carry on' : 'Try again');

function cancelButton(d) {
  const b = h('button', { type: 'button', class: 'btn small', 'data-key': 'cancel-' + d.key }, icon('cross', 15), h('span', { text: 'Stop' }));
  b.setAttribute('aria-label', `Stop downloading ${d.name}`);
  b.addEventListener('click', () => act(b, async () => { await api('/api/catalog/cancel', { method: 'POST', body: { key: d.key } }); toast(`Stopped downloading ${d.name}. You can carry on or delete it under Downloads.`); await load(); }));
  return b;
}
const tryLink = () => h('a', { class: 'btn small primary', href: '#/try' }, icon('try', 15), h('span', { text: 'Try it' }));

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
          d.state === 'done' ? icon('check', 16) : d.state === 'failed' ? icon('warn', 16) : null, h('span', { text: stateWords(d) })),
        BUSY.includes(d.state) ? progressBar(d) : null),
      h('div', { class: 'row wrap dl-go' }, BUSY.includes(d.state) ? cancelButton(d) : d.state === 'done' ? [tryLink(), clearButton(d)] : [d.loose ? null : carryOnButton(d), d.keptBytes ? discardButton(d) : clearButton(d)]))))));
}

/** Redraw a part of the screen and put the keyboard back on the same button if it was there. */
function keepFocus(box, draw) {
  const key = box.contains(document.activeElement) ? document.activeElement.dataset?.key : '';
  draw();
  if (key) box.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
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
      refused.set(m.id, { text: e.message, safety: e.status === 403 });
    }
    await load();
  });
}

/** One place that offers a file of a model. It redraws itself as the download moves. */
function action(m, v, { small = false, label = 'Download' } = {}) {
  const key = `${m.id}/${v.file}`;
  const el = h('div', { class: 'model-action' });
  const draw = () => keepFocus(el, () => {
    const d = downloadFor(key);
    if (v.installed || d?.state === 'done') {
      swap(el, h('span', { class: 'dl-words done' }, icon('check', 16), h('span', { text: d?.state === 'done' ? 'Ready. It is in your brains.' : 'Already in your brains' })), tryLink());
    } else if (d && BUSY.includes(d.state)) {
      swap(el, h('div', { class: 'grow' }, h('div', { class: 'dl-words', text: stateWords(d) }), progressBar(d)), cancelButton(d));
    } else {
      const off = !cat.canFetch;
      const b = h('button', { type: 'button', class: `btn ${small ? 'small' : 'primary'}`, disabled: off || !v.usable, 'data-key': 'get-' + key, 'aria-label': `${d?.keptBytes ? carryOnWords(d) : label} ${m.name}, ${bytes(v.downloadBytes || v.sizeBytes)}` },
        icon('download', small ? 15 : 17), h('span', { text: d?.keptBytes ? carryOnWords(d) : label }));
      b.addEventListener('click', () => startDownload(b, m, v));
      swap(el, b,
        off ? h('span', { class: 'model-why', text: 'Turned off on the Safety screen' }) : !v.usable ? h('span', { class: 'model-why', text: v.fit === 'no' ? 'Too big for this computer' : 'To use it, choose "Graphics card and memory together" at the top' }) : null,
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
  return h('div', { class: `note ${r.safety ? 'warn' : 'bad'}`, role: 'alert' }, icon(r.safety ? 'safety' : 'warn', 20),
    h('div', {}, h('div', { text: r.text }), r.safety ? h('a', { class: 'btn small', href: '#/safety/choices' }, icon('safety', 15), h('span', { text: 'Open Safety' })) : null));
}

const best = m => m.variants.find(v => v.file === m.best) || m.variants[0];
const fitOf = v => (v.fit === 'mixed' && v.experts ? 'shared' : v.fit === 'great' && cat.hardware?.gpu?.builtIn ? 'inside' : v.fit);
const fitBadge = fit => { const f = FIT[fit] || FIT.no; return h('span', { class: `fit ${f.cls}` }, icon(f.ico, 14), h('span', { text: f.label })); };
const sizeOf = v => bytes(v.downloadBytes || v.sizeBytes);

// ---------------- the whole screen ----------------

function render() {
  const ready = !!cat;
  els.wait.hidden = ready && !error;
  if (!ready) swap(els.wait, error ? h('p', { class: 'note bad', role: 'alert', text: error }) : h('p', { class: 'working', text: 'Reading the list of models...' }));
  for (const k of ['computer', 'run', 'good', 'all', 'fresh']) els[k].hidden = !ready;
  if (!ready) { els.downloads.hidden = true; return; }
  els.wait.hidden = true;
  spots.clear();
  renderComputer(); renderRun(); renderDownloads(); renderGood(); renderAll(); renderFresh();
}

function renderComputer() {
  const hw = cat.hardware || {}, g = hw.gpu || {};
  const fact = (ico, label, value, sub, cls = '') => h('li', { class: `fact ${cls}`.trim() }, icon(ico, 20),
    h('div', {}, h('div', { class: 'fact-label', text: label }), h('div', { class: 'fact-value', text: value }), sub ? h('div', { class: 'fact-sub', text: sub }) : null));
  // The plain sentence comes from the list itself: the biggest file the core says fits on the card.
  const fits = cat.models.filter(m => m.kind === 'text').flatMap(m => m.variants).filter(v => v.fit === 'great' || v.fit === 'ok');
  const top = fits.reduce((n, v) => Math.max(n, v.sizeBytes || 0), 0);
  const sentence = !g.found ? 'No graphics card was found, so models run on the processor. That works, but it is slow. Small models are the best choice.'
    : g.builtIn ? (top ? `Models up to about ${Math.round(top / 1e9) || 1} GB run on the graphics built into your processor. They share ordinary memory, so they are slower than a graphics card.` : 'The graphics built into your processor share ordinary memory, and too little of it is free for the models in this list.')
    : top ? `Models up to about ${Math.round(top / 1e9)} GB run fully on your graphics card.`
      : 'Your graphics card is busy or small, so the models in this list will run slowly or not at all.';
  swap(els.computer,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Your computer' })),
    h('ul', { class: 'facts' },
      fact('card', 'Graphics card', g.found ? `${gb(g.totalMb)} of ${g.builtIn ? 'shared ' : ''}memory` : 'None found', g.found ? g.name : ''),
      g.found ? fact('usage', 'Other programs are using', `${gb(g.otherProgramsMb)} of it now`, g.exact ? '' : 'An estimate') : null,
      fact('chip', 'Memory', gb(hw.ramMb), `${gb(hw.ramFreeMb)} free now`),
      fact('chip', 'Processor', plural(hw.cpu?.cores || 0, 'core'), hw.cpu?.name || '', 'detail-only'),
      fact('store', 'Free disk space', gb(hw.diskFreeMb), 'for new models')),
    h('p', { class: 'computer-line', text: sentence }));
}

function renderRun() {
  const now = cat.runMode;
  const opt = r => {
    const on = now === r.key;
    const b = h('button', { type: 'button', class: `option${on ? ' on' : ''}`, role: 'radio', 'aria-checked': on ? 'true' : 'false', 'data-key': 'run-' + r.key },
      h('span', { class: 'option-name' }, r.name, r.tag ? h('span', { class: 'tag', text: r.tag }) : null), h('span', { class: 'option-sub', text: r.sub }));
    b.addEventListener('click', () => { if (!on) act(b, async () => {
      await api('/api/settings', { method: 'POST', body: { runMode: r.key } });
      toast(`Saved: ${r.name.toLowerCase()}. The advice below has been worked out again.`);
      await load();
      els.run.querySelector(`[data-key="run-${r.key}"]`)?.focus();
    }); });
    return b;
  };
  swap(els.run,
    h('h2', { class: 'question', id: 'q-run', text: 'How should models run?' }),
    h('p', { class: 'question-sub', text: cat.hardware?.gpu?.found === false ? 'No graphics card was found, so this makes no difference to the advice below.' : 'This changes which models are suggested below.' }),
    h('div', { class: 'options two', role: 'radiogroup', 'aria-labelledby': 'q-run' }, RUN.map(opt)));
}

const UNTRIED = 'New in this list. Set up as its makers advise, but not yet tried by the makers of Atlas.';

function miniCard(m) {
  const v = best(m);
  return h('li', { class: 'pick' },
    h('div', { class: 'pick-name', text: m.name }),
    h('div', { class: 'pick-by' }, h('span', { text: `by ${m.publisher}` }), h('span', { class: 'figure', text: sizeOf(v) })),
    fitBadge(fitOf(v)),
    m.terms ? h('p', { class: 'model-note', text: m.terms }) : null,
    m.untried ? h('p', { class: 'model-note', text: UNTRIED }) : null,
    action(m, v),
    refusedNote(m));
}

function renderGood() {
  const byId = new Map(cat.models.map(m => [m.id, m]));
  const rows = (cat.tasks || []).map(([id, label]) => ({ id, label, models: (cat.recommended?.[id] || []).map(x => byId.get(x)).filter(Boolean).slice(0, 3) })).filter(r => r.models.length);
  swap(els.good,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Good choices for this computer' })),
    h('p', { class: 'good-lead', text: 'Pick what you want to do, then press Download. Atlas does the rest.' }),
    rows.length ? rows.map(r => h('section', { class: 'good-row', 'aria-label': r.label },
      h('h3', { class: 'good-task', text: r.label }),
      h('ul', { class: 'picks' }, r.models.map(miniCard))))
      : h('p', { class: 'empty', text: cat.runMode === 'mixed' || cat.hardware?.gpu?.found === false ? 'Nothing in the list suits this computer as it is now.' : 'Nothing in the list suits this computer as it is set now. Try "Graphics card and memory together" above.' }));
}

const taskMatch = (m, t) => t === 'all' || (t === 'pictures' ? m.kind === 'picture' : t === 'videos' ? m.kind === 'video' : m.tasks.includes(t) || (t === 'coding' && m.tasks.includes('coding-general')));

function card(m) {
  const v = best(m);
  const labels = (cat.tasks || []).filter(([id]) => taskMatch(m, id)).map(([, l]) => l);
  const others = m.variants.length > 1 || v.tokensPerSecond;
  const speed = x => (x.tokensPerSecond ? `Measured here: about ${Math.round(x.tokensPerSecond * 0.75)} words a second` : '');
  return h('li', { class: `model-card${m.usable ? '' : ' cannot'}` },
    h('h3', { class: 'model-name', text: m.name }),
    h('div', { class: 'pick-by' }, h('span', { text: `by ${m.publisher}` }), h('span', { class: 'figure', text: sizeOf(v) }),
      m.readsPictures ? h('span', { class: 'reads', text: 'Reads pictures' }) : null),
    fitBadge(fitOf(v)),
    h('p', { class: 'model-words', text: m.words }),
    m.abliterated ? h('p', { class: 'model-note' }, h('strong', { text: 'Abliterated. ' }), 'Its built-in refusals were taken out, so it answers things the original would not. It can also be a little less accurate.') : null,
    m.note ? h('p', { class: 'model-note', text: m.note }) : null,
    m.terms ? h('p', { class: 'model-note', text: m.terms }) : null,
    m.untried ? h('p', { class: 'model-note', text: UNTRIED }) : null,
    labels.length ? h('p', { class: 'model-tasks', text: 'Good for: ' + labels.join(', ').toLowerCase() }) : null,
    action(m, v),
    refusedNote(m),
    h('div', { class: 'model-detail detail-only' },
      h('div', { class: 'model-facts' },
        h('span', {}, 'Licence: ', h('span', { class: 'figure', text: m.licence || 'not stated' })),
        m.paramsB ? h('span', {}, 'Size of the model: ', h('span', { class: 'figure', text: `${m.paramsB} billion parameters` })) : null,
        speed(v) ? h('span', { text: speed(v) }) : null,
        m.page ? h('a', { href: m.page, target: '_blank', rel: 'noopener noreferrer' }, 'See it on Hugging Face') : null),
      others ? h('details', { class: 'variants' },
        h('summary', {}, h('span', { text: `All ${plural(m.variants.length, 'file')} of this model` }), h('span', { class: 'check-more' }, h('span', { class: 'closed', text: 'Show' }), h('span', { class: 'opened', text: 'Hide' }))),
        h('ul', { class: 'variant-list' }, m.variants.map(x => h('li', { class: 'variant' },
          h('div', { class: 'grow' },
            h('div', { class: 'variant-name' }, h('span', { class: 'figure', text: x.quant || x.file }), h('span', { class: 'figure', text: sizeOf(x) }), fitBadge(fitOf(x)), x.file === m.best ? h('span', { class: 'tag', text: 'Suggested' }) : null),
            h('div', { class: 'variant-sub', text: [x.words, x.needMb ? (fitOf(x) === 'shared' ? '' : `Needs ${gb(x.needMb)}, ${x.onCardPct}% on the graphics card.`) : '', speed(x)].filter(Boolean).join(' ') })),
          action(m, x, { small: true }))))) : null));
}

/** Every model the owner wants to see: abliterated ones only when asked for. */
const inView = () => cat.models.filter(m => showAbliterated || !m.abliterated);

function filtered() {
  const q = query.trim().toLowerCase();
  return inView().filter(m => taskMatch(m, task) && (!onlyRuns || m.usable) && (!q || `${m.name} ${m.publisher}`.toLowerCase().includes(q)));
}

function renderList() {
  const list = filtered();
  els.count.textContent = `${plural(list.length, 'model')} of ${inView().length}`;
  const hidden = inView().filter(m => taskMatch(m, task) && !m.usable).length;
  swap(els.list, list.length ? h('ul', { class: 'model-cards' }, list.slice(0, shown).map(card))
    : h('p', { class: 'empty', text: query.trim() ? 'No model in the list has that name. Check the spelling, or clear the search box.' : 'No model here runs on this computer as it is set now.' }));
  const more = list.length > shown ? h('button', { type: 'button', class: 'btn', onclick: () => { shown += 24; renderList(); } }, icon('down', 16), h('span', { text: `Show ${Math.min(24, list.length - shown)} more` })) : null;
  swap(els.more, more, onlyRuns && hidden ? h('p', { class: 'models-hidden', text: `${plural(hidden, 'model')} too big for this computer ${hidden === 1 ? 'is' : 'are'} not shown.` }) : null);
}

function renderAll() {
  const chip = (id, label) => {
    const b = h('button', { type: 'button', class: `chip${task === id ? ' on' : ''}`, 'aria-pressed': task === id ? 'true' : 'false', 'data-key': 'chip-' + id, text: label });
    b.addEventListener('click', () => { task = id; shown = 24; renderAll(); els.all.querySelector(`[data-key="chip-${id}"]`)?.focus(); });
    return b;
  };
  const search = h('input', { type: 'search', id: 'models-search', placeholder: 'Type part of a name', value: query, autocomplete: 'off' });
  search.addEventListener('input', () => { query = search.value; shown = 24; renderList(); });
  const only = h('input', { type: 'checkbox', id: 'models-only', checked: onlyRuns });
  only.addEventListener('change', () => { onlyRuns = only.checked; window.atlasKeep.set(SHOW_ALL, onlyRuns ? '' : '1'); shown = 24; renderList(); });
  const abl = h('input', { type: 'checkbox', id: 'models-abliterated', checked: showAbliterated, 'aria-describedby': 'models-abliterated-about' });
  abl.addEventListener('change', () => { showAbliterated = abl.checked; window.atlasKeep.set(ABLITERATED, showAbliterated ? '1' : ''); shown = 24; about.hidden = !showAbliterated; renderList(); });
  const about = h('p', { class: 'model-note models-about', id: 'models-abliterated-about', hidden: !showAbliterated,
    text: 'Abliterated models are known models whose built-in refusals were taken out. Listed here: ones from four long-standing publishers, made from a known maker\'s model, with at least 5,000 downloads in the last month and 50 likes. Atlas has not tested them. What this PC refuses to other people stays the same, whichever model is used. These are text models.' });
  swap(els.all,
    h('div', { class: 'panel-head' }, h('h2', { text: 'All models' }), els.count),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Show models for' }, chip('all', 'Everything'), (cat.tasks || []).map(([id, label]) => chip(id, label))),
    h('div', { class: 'models-tools' },
      h('div', { class: 'field models-search' }, h('label', { for: 'models-search', text: 'Search by name' }), search),
      h('label', { class: 'tick', for: 'models-only' }, only, h('span', { text: 'Show only what runs on this computer' })),
      h('label', { class: 'tick', for: 'models-abliterated' }, abl, h('span', { text: 'Show abliterated models' }))),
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
  swap(els.fresh,
    h('div', { class: 'panel-head' }, h('h2', { text: 'The list of models' })),
    h('div', { class: 'fresh-row' },
      h('div', { class: 'grow' },
        h('div', { class: 'strong', text: `List last updated ${date}` }),
        h('div', { class: 'row-sub', text: cat.refreshed ? 'Looking for new models asks Hugging Face for its newest list. It can take up to a minute. New picture and video models come with updates of Atlas.' : 'This is the list that came with Atlas. Looking for new models asks Hugging Face for its newest list. It can take up to a minute. New picture and video models come with updates of Atlas.' }),
        busy ? h('p', { class: 'working', role: 'status', text: 'Looking for new models. This can take up to a minute...' }) : null,
        refreshNote && !busy ? h('p', { class: 'dl-words done', role: 'status' }, icon('check', 16), h('span', { text: refreshNote })) : null),
      h('div', { class: 'fresh-act' }, b, !cat.canFetch ? h('a', { class: 'model-why', href: '#/safety/choices', text: 'Turned off on the Safety screen' }) : null)),
    h('p', { class: 'honest', text: 'Suggestions are based on what fits your computer and what many people use. Atlas has not tested every model.' }));
}
