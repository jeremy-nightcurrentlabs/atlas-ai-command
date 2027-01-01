// Brains: the one list, where each brain has its own settings (tuning.js), adding a brain, the engines, and the idle unload setting.
import { h, swap, api, act, toast, modal, confirmBox, mb, bytes, BRAIN_KIND, VARIANT, friendlyName, nameNode } from './util.js';
import { refusal } from './page-settings.js';
import { icon } from './icons.js';
import { withBrowse } from './pick-model.js';
import { planForm } from './plans.js';
import { onlineForm } from './online.js';
import * as tuning from './tuning.js';
import * as adapters from './adapters.js';
import { acrossLink } from './brains-across.js';
import { keepLoaded } from './together.js';
import { unloadModel } from './unload.js';

let root, live;
let els = {};
let addMode = 'store';
let keep = {};              // what was typed in the add form, by field id, so a refusal does not lose it
let engines = null, enginesError = '';
const found = { store: null, ollama: null, openai: null };   // discovery results per form
const foundError = { store: '', ollama: '', openai: '' };
const foundStatus = { store: 0, ollama: 0, openai: 0 };
let addRefused = '';        // the core's own words when Safety does not allow a brain

export function init(el, l) {
  root = el; live = l;
  els.open = h('button', { type: 'button', class: 'btn primary small brains-add', 'data-key': 'brain-add-open', 'aria-expanded': 'false', 'aria-controls': 'brain-add', onclick: () => showAdd(els.add.hidden) }, icon('plus', 15), h('span', { text: 'Add a brain' }));
  els.list = h('div', { id: 'brain-list' });
  els.add = h('div', { id: 'brain-add', class: 'panel', hidden: true });
  els.add.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target.matches('input[type="search"], input[type="password"]') && e.target.value)) { e.preventDefault(); showAdd(false); els.open.focus({ preventScroll: true }); } });
  els.engines = h('div', { id: 'brain-engines' });
  els.settings = h('div', { id: 'brain-settings' });
  els.adapters = h('div', { id: 'brain-adapters', class: 'panel adapters' });
  adapters.init(els.adapters, live);
  els.share = h('div', { id: 'brain-share', class: 'panel', hidden: true });
  els.pool = h('div', { id: 'brain-pool' });
  els.rows = h('ul', { class: 'brain-rows' });
  els.empty = h('div', { class: 'brains-empty', hidden: true }, h('p', { text: 'No brains yet. Download a model, or add one you already have.' }),
    h('div', { class: 'row wrap' }, h('a', { class: 'btn', href: '#/brains/models', 'data-key': 'brains-to-models' }, icon('download', 16), h('span', { text: 'Choose a model' })),
      h('button', { type: 'button', class: 'btn', onclick: () => showAdd(true) }, icon('plus', 16), h('span', { text: 'Add a brain' }))));
  els.itself = h('div', { class: 'brains-foot' });
  els.trouble = h('div', {});
  els.list.append(h('div', { class: 'panel flush' }, els.empty, els.rows, els.itself), els.trouble);
  tuning.init(live, () => { if (!root.hidden) renderList(live.state); });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Brains' }), h('button', { type: 'button', class: 'btn small', 'data-key': 'brains-keep-loaded', onclick: () => keepLoaded() }, icon('models', 14), h('span', { text: 'Keep models loaded' })), els.open,
      h('p', { class: 'lead', text: 'A brain is an AI model that can answer or draw.' })),
    h('div', { class: 'stack' }, els.add, els.list, els.pool, els.share, acrossLink('brains-across'),
      h('div', { class: 'brains-more detail-only' }, els.settings, els.engines, els.adapters)));
  live.on('state', st => { if (!root.hidden) { renderList(st); renderShare(st); renderSettings(st); } });
  live.on('safety', () => { if (!root.hidden) renderShare(live.state); });
}

export function show(st) {
  if (st) { renderList(st); renderSettings(st); renderShare(st); }
  loadEngines();
  tuning.load();
  adapters.show();
}

/** The form for a new brain is there only while it is wanted. */
function showAdd(on) {
  els.add.hidden = !on;
  els.open.setAttribute('aria-expanded', on ? 'true' : 'false');
  els.open.classList.toggle('primary', !on);
  if (!on) { if (!els.open.contains(document.activeElement)) els.open.focus({ preventScroll: true }); return; }
  renderAdd();
  if (addMode === 'store' && !found.store) discover('store');
  els.add.scrollIntoView({ block: 'nearest' });
  els.add.querySelector('input[name="addmode"]:checked')?.focus({ preventScroll: true });
}

// ---------------- sharing an online brain with invited people ----------------
// A brain on the internet runs on the owner's own account with that service, so invited people
// cannot use it unless the owner says so here. Off unless switched on.

let shareKey = '';
function renderShare(st) {
  const online = new Set((live.safety?.brains || []).filter(b => b.where === 'internet').map(b => b.id));
  const list = (st?.brains || []).filter(b => !b.managed && b.kind !== 'chatgpt' && b.kind !== 'grok' && b.kind !== 'online' && online.has(b.id));
  const key = JSON.stringify(list.map(b => [b.id, b.name, b.config?.shareWithOthers === true]));
  if (key === shareKey && els.share.hidden === !list.length) return;
  shareKey = key;
  els.share.hidden = !list.length;
  if (!list.length) return;
  swap(els.share,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Online brains and the people you invite' })),
    h('p', { class: 'question-sub', text: 'These brains are online services on your own account. People you invite cannot use them unless you share them here. Check your provider\'s terms before sharing a key.' }),
    h('ul', { class: 'share-rows' }, list.map(b => {
      const on = b.config?.shareWithOthers === true;
      const set = async (to, btn) => {
        if (to && !(await confirmBox(`Share ${b.name} with people you invite?`, ['What they ask this brain is sent to that online service on your account, and counts as your use of it.', 'Check your provider\'s terms before sharing a key.', 'You can change this back at any time.'], 'Yes, share it', false))) return;
        act(btn, async () => { await api(`/api/brains/${encodeURIComponent(b.id)}`, { method: 'PATCH', body: { config: { shareWithOthers: to } } }); toast(to ? `Saved: people you invite may use ${b.name}.` : `Saved: ${b.name} is for you alone.`); });
      };
      const seg = h('div', { class: 'seg-buttons', role: 'group', 'aria-label': `Share ${b.name} with people I invite` }, [[false, 'Off'], [true, 'On']].map(([v, word]) => {
        const btn = h('button', { type: 'button', class: `seg-btn${on === v ? ' on' : ''}`, 'aria-pressed': on === v ? 'true' : 'false', 'data-key': `share-${v ? 'on' : 'off'}-${b.id}`, text: word });
        btn.addEventListener('click', () => { if (on !== v) set(v, btn); });
        return btn;
      }));
      return h('li', {},
        h('div', { class: 'grow' }, h('div', { class: 'strong', text: b.name }),
          h('div', { class: 'row-sub', text: on ? 'Shared with people I invite. Their group must also allow this brain.' : 'Share with people I invite: off. Only you can use it.' })),
        seg);
    })));
}

// ---------------- the list ----------------

function canDo(b) {
  const c = b.caps || {};
  const bits = [];
  if (c.text) bits.push('Writes answers');
  if (c.image) bits.push('Draws pictures');
  if (c.video) bits.push('Makes videos');
  if (c.hears) bits.push(c.text ? 'Hears speech' : 'Writes down speech');
  return bits.join(', ') || 'Nothing yet';
}

function memoryWord(b) {
  if (!b.usesLocalGpu) return 'Uses no graphics memory on this PC';
  if (!b.needMb) return 'Not known yet';
  return `${mb(b.needMb)} (${b.measured ? 'measured' : 'estimated'})${b.sharesFromMb ? `. Can share with ordinary memory instead, from ${mb(b.sharesFromMb)}, if you allow that on the Models screen` : ''}`;
}

function loadedWord(b, st) {
  if (b.keyGone) return { text: 'Its key is gone', tone: 'stop' };
  const l = (st.loaded || []).find(x => x.brainId === b.id);
  if (!l) return b.managed ? { text: 'Asleep, starts when needed', tone: 'grey' } : { text: 'Runs elsewhere', tone: 'grey' };
  if (l.state === 'busy') return { text: 'Working', tone: 'go' };
  if (l.state === 'loading') return { text: 'Starting', tone: 'finish' };
  return { text: 'Ready', tone: 'go' };
}

const rows = new Map();        // brain id -> its row. A row stays the same element, so that an open list or a typed word in it is not lost.
const opened = new Map();      // brain id -> whether its settings are open
const kindIcon = b => icon(b.caps?.video ? 'video' : b.caps?.image && !b.caps?.text ? 'picture' : 'try', 17);

function newRow(id) {
  const r = { li: h('li', { class: 'brain-row', 'data-brain': id }), head: h('div', { class: 'brain-head' }), fold: h('div', { class: 'brain-fold', id: 'brain-fold-' + id, hidden: true }), seen: '', drawn: '' };
  r.li.append(r.head, r.fold);
  return r;
}

function removeButton(b) {
  const rm = h('button', { type: 'button', class: 'btn small ghost brain-remove', 'data-key': 'rm-' + b.id, 'aria-label': `Remove ${b.name}` }, icon('remove', 14), h('span', { text: 'Remove' }));
  rm.addEventListener('click', async () => {
    const own = b.managed ? await act(rm, async () => (await api(`/api/brains/${encodeURIComponent(b.id)}/files`)).bytes) : 0;
    if (own === undefined) return;
    const say = await removeBox(b, own);
    if (say) act(rm, async () => {
      const out = await api(`/api/brains/${encodeURIComponent(b.id)}${say === 'files' ? '?files=delete' : ''}`, { method: 'DELETE' });
      if (out.left) toast(`Removed ${b.name}, but its file could not be deleted. You can delete it on the Models screen, under Downloads.`, true);
      else toast(out.freedBytes ? `Removed ${b.name}. ${bytes(out.freedBytes)} is free again.` : `Removed ${b.name}.`);
    });
  });
  return rm;
}

/** Asks before a brain is removed. Its file goes too only when that is ticked, and the tick is there only for a file Atlas downloaded and nothing else uses. */
function removeBox(b, own) {
  return modal(done => {
    const too = h('input', { type: 'checkbox', id: 'rm-files', 'data-key': 'rm-files' });
    return [
      h('h2', { id: 'dialog-title', text: `Remove ${b.name}?` }),
      h('p', { text: `Atlas will forget this brain, and nobody can use it until you add it again. If it is loaded it is unloaded now.${own ? '' : ' No files are deleted from this PC.'}` }),
      own ? h('label', { class: 'check-line', for: 'rm-files' }, too, h('span', {}, `Also delete the file (${bytes(own)})`, h('span', { class: 'check-sub', text: 'Without this tick the file stays. You can add it again or delete it on the Models screen.' }))) : null,
      h('div', { class: 'row end' },
        h('button', { type: 'button', class: 'btn', onclick: () => done(''), text: 'Cancel' }),
        h('button', { type: 'button', class: 'btn danger', 'data-key': 'rm-go', onclick: () => done(too.checked ? 'files' : 'only'), text: 'Remove it' })),
    ];
  });
}

function renameButton(b) {
  const btn = h('button', { type: 'button', class: 'btn small ghost brain-rename', 'data-key': 'name-' + b.id, title: 'Rename', 'aria-label': `Rename ${b.name}` }, icon('pencil', 14));
  btn.addEventListener('click', async () => {
    const name = await modal(done => {
      const input = h('input', { type: 'text', id: 'brain-new-name', 'data-key': 'brain-new-name', value: b.name, maxlength: 80, autocomplete: 'off' });
      const err = h('p', { class: 'pin-error', role: 'alert', hidden: true }), go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'brain-rename-go', text: 'Save the name' });
      return h('form', { onsubmit: async e => {
        e.preventDefault();
        const to = input.value.trim();
        if (!to) { err.textContent = 'Type a name first.'; err.hidden = false; return; }
        if (to === b.name) { done(''); return; }
        go.disabled = true; done.busy(true);
        try { await api(`/api/brains/${encodeURIComponent(b.id)}`, { method: 'PATCH', body: { name: to }, pinFor: `rename ${b.name} to ${to}` }); done(to); return; }
        catch (x) { if (x.cancelled) { done(''); return; } err.textContent = x.message; err.hidden = false; done.busy(false, x.message); }
        go.disabled = false;
      } }, h('h2', { id: 'dialog-title', text: `Rename ${b.name}` }),
      h('div', { class: 'field' }, h('label', { for: 'brain-new-name', text: 'New name' }), input), err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(''), text: 'Cancel' }), go));
    }, { calm: true });
    if (name) { toast(`Saved: it is now called ${name}.`); const st = await api('/api/state').catch(() => null); if (st) { live.state = st; live.emit('state', st); } }
  });
  return btn;
}

/** "Try it" opens that screen with this brain chosen. One that only writes down speech has nothing to try there. */
const canTry = b => !b.keyGone && (b.caps?.text || b.caps?.image || b.caps?.video);

function drawRow(r, b, st) {
  const lw = loadedWord(b, st), tune = tuning.of(b.id), kept = (st.loaded || []).some(x => x.brainId === b.id && x.kept);
  // Something that needs the owner is not left folded away, unless the owner folds it.
  const open = !!tune && (opened.get(b.id) ?? !!tune.problem);
  const seen = JSON.stringify([b.name, b.kind, b.where, b.company, b.caps, b.needMb, b.measured, b.sharesFromMb, b.fileBytes, b.resume, lw, kept, open, tuning.stamp(b.id)]);
  if (r.seen === seen) return;
  r.seen = seen;
  const set = tune ? h('button', { type: 'button', class: 'btn small ghost brain-set', 'data-key': 'set-' + b.id, 'aria-expanded': open ? 'true' : 'false', 'aria-controls': r.fold.id, 'aria-label': `Settings: ${b.name}` },
    icon('sliders', 15), h('span', { text: 'Settings' })) : null;
  set?.addEventListener('click', () => { opened.set(b.id, !open); drawRow(r, b, live.state); });
  const loaded = (st.loaded || []).some(x => x.brainId === b.id);
  const off = loaded ? h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'unload-' + b.id, 'aria-label': `Unload ${b.name}` }, icon('unload', 14), h('span', { text: 'Unload' })) : null;
  off?.addEventListener('click', () => unloadModel(off, b.id, b.name));
  swap(r.head,
    h('span', { class: 'kind-ico', 'aria-hidden': 'true' }, kindIcon(b)),
    h('div', { class: 'brain-words' },
      h('div', { class: 'brain-name' }, h('span', { class: 'strong' }, nameNode(b.name)), renameButton(b), tuning.pills(b.id), kept ? h('span', { class: 'pill grey', text: 'Kept loaded' }) : null),
      h('div', { class: 'brain-what' }, h('span', { text: canDo(b) }), h('span', { text: b.online && b.company ? `Online, at ${b.company}` : cap1(b.where || '') }), b.fileBytes ? h('span', { text: `${bytes(b.fileBytes)} on disk` }) : null),
      h('div', { class: 'brain-what detail-only' }, h('span', { text: BRAIN_KIND[b.kind] || b.kind }), h('span', { text: `Memory it needs: ${memoryWord(b)}` }), b.resume ? h('span', { text: `On pause: ${b.resume}` }) : null)),
    h('span', { class: `pill ${lw.tone} brain-now`, text: lw.text }),
    h('div', { class: 'brain-acts' }, off, canTry(b) ? h('a', { class: 'btn small ghost', href: '#/try/' + b.id, 'data-key': 'try-' + b.id, 'aria-label': `Try it: ${b.name}` }, icon('try', 14), h('span', { text: 'Try it' })) : null, set, removeButton(b)));
  r.fold.hidden = !open;
  if (!open) { swap(r.fold); r.drawn = ''; return; }
  const drawn = tuning.stamp(b.id);
  if (r.drawn !== drawn) { r.drawn = drawn; swap(r.fold, tuning.part(b.id), h('p', { class: 'hint', text: 'The more a brain keeps in mind, the longer the conversations and the bigger the projects it can work on. It also takes more memory and can be slower. Atlas chooses what suits this PC.' })); }
}

let order = '', footSeen = '', poolDrawn = '';
function renderList(st) {
  if (!st) return;
  const brains = (st.brains || []).filter(b => !b.pool), lent = (st.brains || []).filter(b => b.pool);
  poolNews(st);
  for (const id of rows.keys()) if (!brains.some(b => b.id === id)) { rows.delete(id); opened.delete(id); }
  for (const b of brains) { if (!rows.has(b.id)) rows.set(b.id, newRow(b.id)); drawRow(rows.get(b.id), b, st); }
  const now = JSON.stringify(brains.map(b => b.id));
  if (now !== order) { order = now; els.rows.replaceChildren(...brains.map(b => rows.get(b.id).li)); }
  els.empty.hidden = !!brains.length; els.rows.hidden = !brains.length;
  const foot = `${tuning.itselfStamp()} ${tuning.problem()}`;
  if (foot !== footSeen) {
    footSeen = foot;
    swap(els.itself, tuning.itself());
    swap(els.trouble, tuning.problem() ? h('p', { class: 'note bad', text: tuning.problem() }) : null);
  }
  const pool = JSON.stringify([lent, poolView]);
  if (pool !== poolDrawn) { poolDrawn = pool; swap(els.pool, poolList(lent)); els.pool.hidden = !els.pool.firstChild; }
}

// Brains that other PCs in the pool lend. They are not this PC's to rename or remove: the pool is managed on the People screen.
let poolView = null, poolSeen = '';
/** The pool's own list says which PCs are not answering: their brains are hidden, and the panel says so. */
function poolNews(st) {
  const key = JSON.stringify([st.pool || null, (st.brains || []).filter(b => b.pool).length]);
  if (key === poolSeen) return;
  poolSeen = key;
  if (!st.pool?.on || !st.pool.peers) { poolView = null; return; }
  api('/api/pool', { noPin: true }).then(v => { poolView = v; if (!root.hidden) renderList(live.state); }, () => {});
}

function poolList(lent) {
  const down = (poolView?.on ? poolView.peers : []).filter(p => !p.reachable && !lent.some(b => b.pool.peerId === p.id));
  if (!lent.length && !down.length) return null;
  const pcs = [...new Set(lent.map(b => b.pool.peerName))];
  return h('div', { class: 'panel pool-brains-panel', id: 'brains-pool' },
    h('div', { class: 'panel-head' }, h('h2', { text: 'On your linked PCs' }), h('a', { class: 'linkish', href: '#/people/pool', 'data-key': 'brains-to-pool', text: 'Open "Share with other PCs"' })),
    h('p', { class: 'question-sub', text: 'These brains are lent to you by other PCs. They take no room on this PC\'s graphics card. To stop using a PC, remove it under "Share with other PCs".' }),
    pcs.map(pc => h('div', { class: 'pool-brains-pc' },
      h('h3', { class: 'people-sub' }, icon('server', 16), h('span', { text: pc })),
      h('p', { class: 'row-sub', text: `Runs on ${pc}. That PC's owner could see what you ask.` }),
      h('ul', { class: 'share-rows' }, lent.filter(b => b.pool.peerName === pc).map(b => h('li', {},
        h('span', { class: 'kind-ico', 'aria-hidden': 'true' }, kindIcon(b)),
        h('div', { class: 'grow' }, h('div', { class: 'strong', text: b.pool.name || b.name }),
          h('div', { class: 'row-sub', text: canDo(b) }))))))),
    down.map(p => h('div', { class: 'pool-brains-pc', 'data-key': 'brains-pool-down-' + p.id },
      h('h3', { class: 'people-sub' }, icon('server', 16), h('span', { text: p.name }), h('span', { class: 'pill stop', text: 'Not answering' })),
      h('p', { class: 'row-sub', text: `${p.name} is not answering just now, so its brains are hidden. They come back by themselves when it answers again.` }))));
}

const cap1 = t => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');

// ---------------- add a brain ----------------

const MODES = [
  { key: 'store', ico: 'store', label: 'Models already on this PC', sub: 'Models another program downloaded earlier. Atlas runs them itself, so that program does not need to be running.' },
  { key: 'ollama', ico: 'server', label: 'Ollama', sub: 'The program Ollama, on this PC or your network. It runs its own models, and Atlas sends work to it.' },
  { key: 'openai', ico: 'plug', label: 'LM Studio or a similar program', sub: 'Any program that runs models and gives an address ending in /v1, on this PC or your network.' },
  { key: 'online', ico: 'connectors', label: 'A model on the internet', sub: 'Claude, GPT, Gemini, Grok and many others, with a key of your own. What you ask it is sent to that company.' },
  { key: 'chatgpt', ico: 'lock', label: 'Your ChatGPT plan', sub: 'Sign in with ChatGPT and use your own plan. What you ask it is sent to OpenAI.' },
  { key: 'grok', ico: 'lock', label: 'Your Grok plan', sub: 'Sign in with Grok and use your own subscription. What you ask it is sent to xAI.' },
  { key: 'file', ico: 'file', label: 'A model file on this PC', sub: 'A model you downloaded yourself, or the files of a picture model.' },
];

async function discover(mode, url) {
  foundError[mode] = ''; foundStatus[mode] = 0; found[mode] = 'loading'; delete keep[mode + '-pick']; renderAdd();
  try {
    if (mode === 'store') found.store = await api('/api/discover/ollama-store');
    if (mode === 'ollama') found.ollama = await api('/api/discover/ollama?url=' + encodeURIComponent(url));
    if (mode === 'openai') found.openai = await api('/api/discover/openai?url=' + encodeURIComponent(url));
  } catch (e) { found[mode] = null; foundError[mode] = e.message; foundStatus[mode] = e.status || 0; }
  renderAdd();
}

async function addBrain(btn, name, kind, config) {
  if (!name.trim()) { toast('Give the brain a name.', true); return; }
  await run(btn, async () => {
    const b = await api('/api/brains', { method: 'POST', body: { name: name.trim(), kind, config } });
    toast(`Added ${b.name}.`);
    const st = await api('/api/state'); live.state = st; live.emit('state', st); tuning.load();
  });
}

/** Add a brain: a refusal from Safety (403) stays on the screen, with the button that allows it. */
async function run(btn, fn) {
  addRefused = '';
  if (btn) btn.disabled = true;
  try { await fn(); keep = {}; showAdd(false); } catch (e) { if (e.status === 403) { addRefused = e.message; } else if (!e.cancelled) toast(e.message, true); else toast(e.message); }
  if (btn && btn.isConnected) btn.disabled = false;
  if (addRefused) renderAdd();
}

function field(id, label, input, hint, browse = false) {
  input.id = id;
  return h('div', { class: 'field' }, h('label', { for: id, text: label }), browse ? withBrowse(input) : input, hint ? h('span', { class: 'hint', text: hint }) : null);
}

function pickList(mode, items, toOption) {
  if (found[mode] === 'loading') return h('p', { class: 'muted', text: 'Looking...' });
  if (foundError[mode]) {
    // The core passes some network errors through as-is ("fetch failed"); say it plainly.
    const raw = foundError[mode];
    const plain = /fetch failed|ECONNREFUSED|ENOTFOUND|timed? ?out|abort/i.test(raw)
      ? 'Nothing answered at that address. Check that the server is running and the address is right.' : raw;
    // Refused by the Safety choice: the core's words as they are, with the button that allows it.
    if (foundStatus[mode] === 403) return refusal(raw, { then: () => { found[mode] = null; foundError[mode] = ''; discover(mode); } });
    return h('p', { class: 'note bad', text: plain });
  }
  if (!items) return null;
  if (!items.length) return h('p', { class: 'empty', text: 'No models found there.' });
  const now = items[keep[mode + '-pick']] ? Number(keep[mode + '-pick']) : 0;
  const sel = h('select', { size: Math.min(6, Math.max(2, items.length)) }, items.map((it, i) => h('option', { value: String(i), ...toOption(it), selected: i === now })));
  sel.addEventListener('change', () => { keep[sel.id] = sel.value; });
  return sel;
}

function renderAdd() {
  if (els.add.hidden) return;
  const kinds = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'What kind of brain' }, MODES.map(m => {
    const id = 'add-' + m.key;
    const input = h('input', { type: 'radio', name: 'addmode', id, value: m.key, checked: addMode === m.key, 'data-key': id });
    input.addEventListener('change', () => { addMode = m.key; keep = {}; renderAdd(); if (m.key === 'store' && !found.store) discover('store'); });
    return h('label', { for: id, class: `choice-item${addMode === m.key ? ' on' : ''}` }, input, icon(m.ico, 17), h('span', { text: m.label }));
  }));
  const refused = addRefused; addRefused = '';
  swap(els.add, h('div', { class: 'panel-head' }, h('h2', { text: 'Add a brain' }),
    h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'brain-add-close', onclick: () => showAdd(false) }, icon('cross', 15), h('span', { text: 'Close' }))),
    h('div', { class: 'add-two' }, kinds,
      h('div', { class: 'add-form' }, h('p', { class: 'add-about', text: MODES.find(m => m.key === addMode).sub }), formFor(addMode), refused ? refusal(refused, { then: renderAdd }) : null)));
}

/** A path as it was typed or pasted. Windows puts quotes round one that is copied with "Copy as path". */
const pathOf = el => el.value.trim().replace(/^"(.*)"$/, '$1').trim();

function remember(form) {
  for (const el of form.querySelectorAll('input[type="text"], input[type="url"]')) {
    if (el.id && (el.id.endsWith('-name') ? keep[el.id] : keep[el.id] !== undefined)) el.value = keep[el.id];
    el.addEventListener('input', () => { if (el.id) keep[el.id] = el.value; });
  }
  return form;
}

function formFor(mode) { return remember(buildForm(mode)); }

function buildForm(mode) {
  const name = h('input', { type: 'text', placeholder: 'A name you will recognise' });
  const addBtn = h('button', { type: 'submit', class: 'btn primary' }, icon('plus', 15), h('span', { text: 'Add this brain' }));

  if (mode === 'store') {
    const items = Array.isArray(found.store) ? found.store : null;
    const sel = pickList('store', items, it => ({ text: `${it.name}  (${bytes(it.sizeBytes)})` }));
    const idLine = h('span', { class: 'hint' });
    const pick = it => { if (!keep[name.id]) name.value = friendlyName(it.name); idLine.textContent = `Its name there is ${it.name}`; };
    if (sel instanceof HTMLSelectElement) pick(items[Number(sel.value)]), sel.id = 'store-pick', sel.addEventListener('change', () => pick(items[Number(sel.value)]));
    return h('form', { onsubmit: e => {
      e.preventDefault();
      const it = items?.[Number(sel?.value)];
      if (!it) { toast('Pick a model first.', true); return; }
      addBrain(addBtn, name.value, 'builtin-text', { modelPath: it.modelPath, ctx: 8192, thinking: false });
    } },
      h('div', { class: 'field' }, h('label', { for: 'store-pick', text: 'Models found on this PC' }), sel || h('span'),
        h('button', { type: 'button', class: 'btn small', 'data-key': 'store-again', onclick: () => discover('store') }, icon('refresh', 13), h('span', { text: 'Refresh' }))),
      field('store-name', 'Name', name), idLine, h('div', { class: 'row end' }, addBtn));
  }

  if (mode === 'ollama' || mode === 'openai') {
    const isOllama = mode === 'ollama';
    const url = h('input', { type: 'url', value: found[mode + 'Url'] || (isOllama ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1') });
    const items = Array.isArray(found[mode]) ? found[mode] : null;
    const sel = pickList(mode, items, it => (isOllama ? { text: `${it.name}${it.sizeBytes ? '  (' + bytes(it.sizeBytes) + ')' : ''}` } : { text: String(it) }));
    const label = it => (isOllama ? it.name : String(it));
    const idLine = h('span', { class: 'hint' });
    const pick = it => { if (!keep[name.id]) name.value = friendlyName(label(it)); idLine.textContent = `The server calls it ${label(it)}`; };
    if (sel instanceof HTMLSelectElement) pick(items[Number(sel.value)]), sel.id = mode + '-pick', sel.addEventListener('change', () => pick(items[Number(sel.value)]));
    const find = h('button', { type: 'button', class: 'btn nowrap', 'data-key': `${mode}-find` }, icon('search', 15), h('span', { text: 'Find models' }));
    find.addEventListener('click', () => { found[mode + 'Url'] = url.value.trim(); discover(mode, url.value.trim()); });
    url.dataset.key = `${mode}-url`;
    url.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (url.value.trim()) find.click(); } });
    return h('form', { onsubmit: e => {
      e.preventDefault();
      const it = items?.[Number(sel?.value)];
      if (!it) { toast('Press Find models and pick one first.', true); return; }
      const u = found[mode + 'Url'] || url.value.trim();
      addBrain(addBtn, name.value, mode, isOllama ? { url: u, model: it.name, sizeBytes: it.sizeBytes } : { url: u, model: String(it) });
    } },
      h('div', { class: 'field' }, h('label', { for: mode + '-url', text: 'Address' }),
        h('div', { class: 'row' }, Object.assign(url, { id: mode + '-url' }), find),
        h('span', { class: 'hint', text: isOllama ? 'Usually http://127.0.0.1:11434 on this PC.' : 'The address usually ends in /v1. Many such programs on this PC use http://127.0.0.1:1234/v1.' })),
      sel ? (sel instanceof HTMLSelectElement ? h('div', { class: 'field' }, h('label', { for: mode + '-pick', text: 'Models found' }), sel) : sel) : null,
      items?.length ? field(mode + '-name', 'Name', name) : null,
      items?.length ? idLine : null,
      items?.length ? h('div', { class: 'row end' }, addBtn) : null);
  }

  if (mode === 'online') return onlineForm({ live, run, redraw: () => { if (addMode === mode) renderAdd(); } });
  if (mode === 'chatgpt' || mode === 'grok') return planForm(mode, { live, run, redraw: () => { if (addMode === mode) renderAdd(); } });

  // A model file on this PC: text or picture.
  const kindSel = h('select', { id: 'file-kind' }, h('option', { value: 'text', text: 'A text model (one model file)' }), h('option', { value: 'image', text: 'A picture model (three files)' }));
  kindSel.value = found.fileKind || 'text';
  kindSel.addEventListener('change', () => { found.fileKind = kindSel.value; renderAdd(); });
  if (kindSel.value === 'text') {
    const path = h('input', { type: 'text', placeholder: 'C:\\Models\\my-model.gguf' });
    return h('form', { onsubmit: e => {
      e.preventDefault();
      if (!pathOf(path)) { toast('Type where the model file is.', true); return; }
      addBrain(addBtn, name.value || friendlyName(pathOf(path)), 'builtin-text', { modelPath: pathOf(path), ctx: 8192 });
    } },
      h('div', { class: 'field' }, h('label', { for: 'file-kind', text: 'What kind of model' }), kindSel),
      field('file-path', 'Where the model file is', path, 'The full path to a model file (.gguf, the usual format for downloaded text models), for example C:\\Models\\qwen.gguf', true),
      field('file-name', 'Name', name), h('div', { class: 'row end' }, addBtn));
  }
  const dm = h('input', { type: 'text', placeholder: 'C:\\Models\\picture-model.gguf' });
  const llm = h('input', { type: 'text', placeholder: 'C:\\Models\\text-encoder.gguf' });
  const vae = h('input', { type: 'text', placeholder: 'C:\\Models\\vae.safetensors' });
  return h('form', { onsubmit: e => {
    e.preventDefault();
    if (!pathOf(dm) || !pathOf(llm) || !pathOf(vae)) { toast('Fill in all three paths.', true); return; }
    addBrain(addBtn, name.value || friendlyName(pathOf(dm)), 'builtin-image',
      { diffusionModel: pathOf(dm), llm: pathOf(llm), vae: pathOf(vae), steps: 8, cfg: 1 });
  } },
    h('div', { class: 'field' }, h('label', { for: 'file-kind', text: 'What kind of model' }), kindSel),
    field('file-dm', 'Picture model file', dm, null, true),
    field('file-llm', 'Text encoder file', llm, 'The file that helps the picture model understand your words.', true),
    field('file-vae', 'Picture finisher file (VAE)', vae, 'The small file that turns the result into a picture.', true),
    field('file-name', 'Name', name), h('div', { class: 'row end' }, addBtn));
}

// ---------------- engines and settings ----------------

async function loadEngines() {
  try { engines = await api('/api/engines'); enginesError = ''; } catch (e) { enginesError = e.message; }
  renderEngines();
}

function renderEngines() {
  const part = (title, e) => {
    if (!e) return null;
    return h('div', { class: 'engine' },
      h('div', { class: 'strong', text: title }),
      e.preferred ? h('div', { class: 'muted small', text: `Best for this PC: the version for ${VARIANT[e.preferred] || e.preferred}` }) : null,
      h('ul', { class: 'engine-list' }, (e.backends || []).map(b => h('li', {},
        h('span', { class: `pill ${b.installed ? 'go' : 'grey'}` }, b.installed ? icon('check', 11) : null, b.installed ? 'Installed' : 'Not installed'), ' ', VARIANT[b.backend] || b.backend))),
      (e.backends || []).some(b => !b.installed) ? h('p', { class: 'hint', text: 'Not installed is fine: Atlas downloads it the first time it is needed.' }) : null);
  };
  const text = els.engines.querySelector('details')?.open;
  swap(els.engines, h('details', { class: 'tech', open: !!text }, h('summary', { 'data-key': 'brain-engines' }, icon('down', 14), 'What runs the models'),
    h('p', { class: 'muted small', text: 'The programs Atlas uses to run built-in models.' }),
    enginesError ? h('p', { class: 'note bad', text: enginesError }) : null,
    engines ? [part('For text', engines.text), part('For pictures and videos', engines.picture),
      h('p', { class: 'details', text: `Text part build ${engines.text?.build || 'unknown'}, picture part build ${engines.picture?.build || 'unknown'}` })] : h('p', { class: 'muted', text: 'Looking...' })));
}

let idleSeen = -1;
function renderSettings(st) {
  const min = Math.round((st?.settings?.idleUnloadMs ?? 300000) / 60000);
  // The same setting stands behind the Settings button: a change made there is shown here too.
  if (min === idleSeen) return;
  idleSeen = min;
  const wasOpen = els.settings.querySelector('details')?.open;
  const input = h('input', { id: 'idle-min', type: 'number', min: 0, max: 1440, value: min, class: 'narrow' });
  const save = h('button', { type: 'submit', class: 'btn', 'data-key': 'idle-save', text: 'Save' });
  swap(els.settings, h('details', { class: 'tech', open: !!wasOpen }, h('summary', { 'data-key': 'brain-room' }, icon('down', 14), 'Freeing room'),
    h('form', { class: 'row wrap baseline', onsubmit: e => {
      e.preventDefault();
      const v = Number(input.value);
      if (!input.value || !(v >= 0)) { toast('Type a number of minutes.', true); return; }
      act(save, async () => {
        const out = await api('/api/settings', { method: 'POST', body: { idleUnloadMs: Math.round(v * 60000) } });
        if (live.state) live.state.settings = out;
        toast(v === 0 ? 'Models will stay ready until you unload them.' : `Saved. Unused models are unloaded after ${v} minutes.`);
      });
    } },
      h('label', { for: 'idle-min', text: 'Free the graphics card after a pause of' }), input, h('span', { text: 'minutes' }), save),
    h('p', { class: 'hint', text: '0 means never. The model starts again when it is needed.' })));
}
