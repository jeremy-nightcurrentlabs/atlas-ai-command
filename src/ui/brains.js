// Brains: the one list, adding a brain four simple ways, the engines, and the idle unload setting.
import { h, swap, api, act, toast, confirmBox, mb, bytes, BRAIN_KIND, VARIANT, friendlyName, nameNode } from './util.js';
import { icon } from './icons.js';
import { planForm } from './plans.js';
import { onlineForm } from './online.js';
import * as tuning from './tuning.js';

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
  els.list = h('div', { id: 'brain-list' });
  els.add = h('div', { id: 'brain-add', class: 'panel' });
  els.engines = h('div', { id: 'brain-engines', class: 'panel' });
  els.side = h('div', { class: 'stack detail-only' });
  els.settings = h('div', { id: 'brain-settings', class: 'panel' });
  els.tuning = h('div', { id: 'brain-tuning', class: 'panel', hidden: true });
  tuning.init(els.tuning, live);
  els.share = h('div', { id: 'brain-share', class: 'panel', hidden: true });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Brains' }),
      h('p', { class: 'lead', text: 'A brain is an AI model that can answer or draw. Here is every brain Atlas knows about. Add one or remove one here.' })),
    els.list, els.tuning, els.share,
    h('div', { class: 'grid brains-lower' }, els.add, (els.side.append(els.settings, els.engines), els.side)));
  live.on('state', st => { if (!root.hidden) { renderList(st); renderShare(st); } });
  live.on('safety', () => { if (!root.hidden) renderShare(live.state); });
  renderAdd();
}

export function show(st) {
  if (st) { renderList(st); renderSettings(st); renderShare(st); }
  loadEngines();
  tuning.load();
  if (addMode === 'store' && !found.store) discover('store');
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
  if (!l) return b.managed ? { text: 'Not loaded', tone: 'grey' } : { text: 'Runs elsewhere', tone: 'grey' };
  if (l.state === 'busy') return { text: 'Loaded, working', tone: 'go' };
  if (l.state === 'loading') return { text: 'Loading', tone: 'finish' };
  return { text: 'Loaded, idle', tone: 'go' };
}

function renderList(st) {
  if (!st) return;
  const brains = (st.brains || []).filter(b => !b.pool);
  const lent = (st.brains || []).filter(b => b.pool);
  poolNews(st);
  if (!brains.length) { swap(els.list, h('div', { class: 'panel' }, h('p', { class: 'empty', text: 'No brains yet. Add one below.' })), poolList(lent)); return; }
  swap(els.list, h('div', { class: 'panel flush' }, h('div', { class: 'table-wrap' }, h('table', { class: 'table brains' },
    h('thead', {}, h('tr', {},
      [['Name'], ['Kind', 1], ['Where it runs'], ['What it can do'], ['Memory it needs', 1], ['On pause', 1], ['Now'], ['']].map(([t, d]) => h('th', { scope: 'col', class: d ? 'detail-only' : null }, t || h('span', { class: 'sr-only', text: 'Remove' }))))),
    h('tbody', {}, brains.map(b => {
      const lw = loadedWord(b, st);
      const rm = h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'rm-' + b.id }, icon('remove', 14), h('span', { text: 'Remove' }));
      rm.addEventListener('click', async () => {
        if (!(await confirmBox(`Remove ${b.name}?`, 'Atlas will forget this brain, and nobody can use it until you add it again. If it is loaded it is unloaded now. No files are deleted from this PC.', 'Remove it'))) return;
        act(rm, async () => { await api(`/api/brains/${encodeURIComponent(b.id)}`, { method: 'DELETE' }); toast(`Removed ${b.name}.`); });
      });
      return h('tr', {},
        h('td', { class: 'strong name-cell' }, h('div', { class: 'name-in' }, h('span', { class: 'kind-ico', 'aria-hidden': 'true' }, icon(b.caps?.video ? 'video' : b.caps?.image && !b.caps?.text ? 'picture' : 'try', 17)), nameNode(b.name))),
        h('td', { class: 'detail-only', text: BRAIN_KIND[b.kind] || b.kind }),
        h('td', { text: b.online && b.company ? `Online, at ${b.company}` : cap1(b.where || '') }),
        h('td', { text: canDo(b) }),
        h('td', { class: 'fig detail-only', text: memoryWord(b) }),
        h('td', { class: 'detail-only', text: cap1(b.resume) }),
        h('td', {}, h('span', { class: `pill ${lw.tone}`, text: lw.text })),
        h('td', { class: 'right' }, rm));
    }))))), poolList(lent));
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
    h('div', { class: 'panel-head' }, h('h2', { text: 'On other PCs in your pool' }), h('a', { class: 'linkish', href: '#/people/pool', 'data-key': 'brains-to-pool', text: 'Open the Pool tab' })),
    h('p', { class: 'question-sub', text: 'These brains are lent to you by other PCs. They take no room on this PC\'s graphics card. To stop using a PC, remove it on the Pool tab.' }),
    pcs.map(pc => h('div', { class: 'pool-brains-pc' },
      h('h3', { class: 'people-sub' }, icon('server', 16), h('span', { text: pc })),
      h('p', { class: 'row-sub', text: `Runs on ${pc}. That PC's owner could see what you ask.` }),
      h('ul', { class: 'share-rows' }, lent.filter(b => b.pool.peerName === pc).map(b => h('li', {},
        h('span', { class: 'kind-ico', 'aria-hidden': 'true' }, icon(b.caps?.video ? 'video' : b.caps?.image && !b.caps?.text ? 'picture' : 'try', 17)),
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
  { key: 'ollama', ico: 'server', label: 'A model server on this PC or your network', sub: 'A program that keeps its own models and lists them at its address. Atlas sends work to it.' },
  { key: 'openai', ico: 'plug', label: 'Another model server', sub: 'Any program that offers the common /v1 address, on this PC or your network.' },
  { key: 'online', ico: 'connectors', label: 'A model on the internet', sub: 'Claude, GPT, Gemini, Grok and many others, with a key of your own. What you ask it is sent to that company.' },
  { key: 'chatgpt', ico: 'lock', label: 'Your ChatGPT plan', sub: 'Sign in with ChatGPT and use your own plan. What you ask it is sent to OpenAI.' },
  { key: 'grok', ico: 'lock', label: 'Your Grok plan', sub: 'Sign in with Grok and use your own subscription. What you ask it is sent to xAI.' },
  { key: 'file', ico: 'file', label: 'A model file on this PC', sub: 'A model you downloaded yourself, or the files of a picture model.' },
];

async function discover(mode, url) {
  foundError[mode] = ''; foundStatus[mode] = 0; found[mode] = 'loading'; renderAdd();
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

/** A refusal that mentions the Safety screen, with a button that goes there. */
function refusedNote(text) {
  return h('div', { class: 'note warn', role: 'alert' }, icon('safety', 20), h('div', {}, h('div', { text }), h('a', { class: 'btn small', href: '#/safety/choices' }, icon('safety', 15), h('span', { text: 'Open Safety' }))));
}

/** Add a brain: a refusal from Safety (403) stays on the screen with a way to the Safety screen. */
async function run(btn, fn) {
  addRefused = '';
  if (btn) btn.disabled = true;
  try { await fn(); } catch (e) { if (e.status === 403) { addRefused = e.message; } else if (!e.cancelled) toast(e.message, true); else toast(e.message); }
  if (btn && btn.isConnected) btn.disabled = false;
  if (addRefused) renderAdd();
}

function field(id, label, input, hint) {
  input.id = id;
  return h('div', { class: 'field' }, h('label', { for: id, text: label }), input, hint ? h('span', { class: 'hint', text: hint }) : null);
}

function pickList(mode, items, toOption) {
  if (found[mode] === 'loading') return h('p', { class: 'muted', text: 'Looking...' });
  if (foundError[mode]) {
    // The core passes some network errors through as-is ("fetch failed"); say it plainly.
    const raw = foundError[mode];
    const plain = /fetch failed|ECONNREFUSED|ENOTFOUND|timed? ?out|abort/i.test(raw)
      ? 'Nothing answered at that address. Check that the server is running and the address is right.' : raw;
    // Refused by the Safety choice: the core's words as they are, with the way to the Safety screen.
    if (foundStatus[mode] === 403) return refusedNote(raw);
    return h('p', { class: 'note bad', text: plain });
  }
  if (!items) return null;
  if (!items.length) return h('p', { class: 'empty', text: 'No models found there.' });
  const sel = h('select', { size: Math.min(6, Math.max(2, items.length)) }, items.map((it, i) => h('option', { value: String(i), ...toOption(it), selected: i === 0 })));
  return sel;
}

function renderAdd() {
  const tabs = h('div', { class: 'choice', role: 'radiogroup', 'aria-label': 'What kind of brain' }, MODES.map(m => {
    const id = 'add-' + m.key;
    const input = h('input', { type: 'radio', name: 'addmode', id, value: m.key, checked: addMode === m.key });
    input.addEventListener('change', () => { addMode = m.key; keep = {}; renderAdd(); if (m.key === 'store' && !found.store) discover('store'); });
    return h('label', { for: id, class: `choice-item${addMode === m.key ? ' on' : ''}` }, input,
      h('span', { class: 'choice-ico', 'aria-hidden': 'true' }, icon(m.ico, 18)),
      h('span', { class: 'choice-words' }, h('span', { class: 'strong', text: m.label }), h('span', { class: 'muted small block', text: m.sub })));
  }));
  const refused = addRefused; addRefused = '';
  swap(els.add, h('div', { class: 'panel-head' }, h('h2', { text: 'Add a brain' })),
    h('p', { class: 'muted', text: 'Choose where the brain is. Nothing is downloaded or changed on this PC by adding one.' }),
    tabs, h('div', { class: 'add-form' }, formFor(addMode)), refused ? refusedNote(refused) : null);
}

function remember(form) {
  for (const el of form.querySelectorAll('input[type="text"], input[type="url"]')) {
    if (el.id && keep[el.id] !== undefined && el.id.endsWith('-name') === false) el.value = keep[el.id];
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
    const pick = it => { name.value = friendlyName(it.name); idLine.textContent = `Its name there is ${it.name}`; };
    if (items?.length) pick(items[0]);
    if (sel instanceof HTMLSelectElement) sel.id = 'store-pick', sel.addEventListener('change', () => pick(items[Number(sel.value)]));
    return h('form', { onsubmit: e => {
      e.preventDefault();
      const it = items?.[Number(sel?.value)];
      if (!it) { toast('Pick a model first.', true); return; }
      addBrain(addBtn, name.value, 'builtin-text', { modelPath: it.modelPath, ctx: 8192, thinking: false });
    } },
      h('div', { class: 'field' }, h('label', { for: 'store-pick', text: 'Models found on this PC' }), sel || h('span'),
        h('button', { type: 'button', class: 'btn small', onclick: () => discover('store') }, icon('refresh', 13), h('span', { text: 'Look again' }))),
      field('store-name', 'Name', name), idLine, h('div', { class: 'row end' }, addBtn));
  }

  if (mode === 'ollama' || mode === 'openai') {
    const isOllama = mode === 'ollama';
    const url = h('input', { type: 'url', value: found[mode + 'Url'] || (isOllama ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:1234/v1') });
    const items = Array.isArray(found[mode]) ? found[mode] : null;
    const sel = pickList(mode, items, it => (isOllama ? { text: `${it.name}${it.sizeBytes ? '  (' + bytes(it.sizeBytes) + ')' : ''}` } : { text: String(it) }));
    const label = it => (isOllama ? it.name : String(it));
    const idLine = h('span', { class: 'hint' });
    const pick = it => { name.value = friendlyName(label(it)); idLine.textContent = `The server calls it ${label(it)}`; };
    if (items?.length) pick(items[0]);
    if (sel instanceof HTMLSelectElement) sel.id = mode + '-pick', sel.addEventListener('change', () => pick(items[Number(sel.value)]));
    const find = h('button', { type: 'button', class: 'btn nowrap' }, icon('search', 15), h('span', { text: 'Find models' }));
    find.addEventListener('click', () => { found[mode + 'Url'] = url.value.trim(); discover(mode, url.value.trim()); });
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
      if (!path.value.trim()) { toast('Type where the model file is.', true); return; }
      addBrain(addBtn, name.value || friendlyName(path.value), 'builtin-text', { modelPath: path.value.trim(), ctx: 8192 });
    } },
      h('div', { class: 'field' }, h('label', { for: 'file-kind', text: 'What kind of model' }), kindSel),
      field('file-path', 'Where the model file is', path, 'The full path to a model file (.gguf, the usual format for downloaded text models), for example C:\\Models\\qwen.gguf'),
      field('file-name', 'Name', name), h('div', { class: 'row end' }, addBtn));
  }
  const dm = h('input', { type: 'text', placeholder: 'C:\\Models\\picture-model.gguf' });
  const llm = h('input', { type: 'text', placeholder: 'C:\\Models\\text-encoder.gguf' });
  const vae = h('input', { type: 'text', placeholder: 'C:\\Models\\vae.safetensors' });
  return h('form', { onsubmit: e => {
    e.preventDefault();
    if (!dm.value.trim() || !llm.value.trim() || !vae.value.trim()) { toast('Fill in all three paths.', true); return; }
    addBrain(addBtn, name.value || friendlyName(dm.value), 'builtin-image',
      { diffusionModel: dm.value.trim(), llm: llm.value.trim(), vae: vae.value.trim(), steps: 8, cfg: 1 });
  } },
    h('div', { class: 'field' }, h('label', { for: 'file-kind', text: 'What kind of model' }), kindSel),
    field('file-dm', 'Picture model file', dm),
    field('file-llm', 'Text encoder file', llm, 'The file that helps the picture model understand your words.'),
    field('file-vae', 'Picture finisher file (VAE)', vae, 'The small file that turns the result into a picture.'),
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
      h('ul', { class: 'variants' }, (e.backends || []).map(b => h('li', {},
        h('span', { class: `pill ${b.installed ? 'go' : 'grey'}` }, b.installed ? icon('check', 11) : null, b.installed ? 'Installed' : 'Not installed'), ' ', VARIANT[b.backend] || b.backend))),
      (e.backends || []).some(b => !b.installed) ? h('p', { class: 'hint', text: 'Not installed is fine: Atlas downloads it the first time it is needed.' }) : null);
  };
  swap(els.engines, h('div', { class: 'panel-head' }, h('h2', { text: 'What runs the models' })),
    h('p', { class: 'muted small', text: 'The programs Atlas uses to run built-in models.' }),
    enginesError ? h('p', { class: 'note bad', text: enginesError }) : null,
    engines ? [part('For text', engines.text), part('For pictures and videos', engines.picture),
      h('details', { class: 'tech' }, h('summary', { text: 'Technical details' }),
        h('p', { class: 'details', text: `Text part build ${engines.text?.build || 'unknown'}, picture part build ${engines.picture?.build || 'unknown'}` }))] : h('p', { class: 'muted', text: 'Looking...' }));
}

function renderSettings(st) {
  const min = Math.round((st.settings?.idleUnloadMs ?? 300000) / 60000);
  const input = h('input', { id: 'idle-min', type: 'number', min: 0, max: 1440, value: min, class: 'narrow' });
  const save = h('button', { type: 'submit', class: 'btn', text: 'Save' });
  swap(els.settings, h('div', { class: 'panel-head' }, h('h2', { text: 'Freeing room' })),
    h('form', { class: 'row wrap baseline', onsubmit: e => {
      e.preventDefault();
      const v = Number(input.value);
      if (!(v >= 0)) { toast('Type a number of minutes.', true); return; }
      act(save, async () => {
        const out = await api('/api/settings', { method: 'POST', body: { idleUnloadMs: Math.round(v * 60000) } });
        if (live.state) live.state.settings = out;
        toast(v === 0 ? 'Models will stay loaded until you unload them.' : `Saved. Unused models are unloaded after ${v} minutes.`);
      });
    } },
      h('label', { for: 'idle-min', text: 'Unload a model nobody has used for' }), input, h('span', { text: 'minutes' }), save),
    h('p', { class: 'hint', text: '0 means never. Unloading frees graphics memory for other programs.' }));
}
