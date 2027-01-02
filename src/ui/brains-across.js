// Brains, "Across PCs": Shared Model Split on a page of its own. A model that is too big for one PC runs on the graphics cards of several.
// Which PCs run it, what they can run together, and which PCs may use this card. The work is in src/core/split.ts.
import { h, swap, api, act, toast, confirmBox, bytes, plural } from './util.js';
import { icon } from './icons.js';
import { linkButton } from './link.js';
import { showAcross } from './models.js';
import { askButton } from './asks.js';
import { locale } from './words.js';

let root, view = null, cat = null, seen = '', timer = 0;
const els = {};
const gb = mb => `${(mb / 1024).toFixed(1)} GB`;
const MOST = 6;

export function init(el, live) {
  root = el;
  els.now = h('div', { class: 'stack', hidden: true });
  els.pcs = h('div', { class: 'panel', id: 'across-pcs' }, h('p', { class: 'working', text: 'Looking at your PCs...' }));
  els.models = h('div', { class: 'panel', id: 'across-models', hidden: true });
  els.lend = h('div', { class: 'panel', id: 'across-lend', hidden: true });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'One model on several PCs' }),
      h('p', { class: 'lead', text: 'A model that is too big for one PC runs on the graphics cards of several PCs together.' })),
    h('div', { class: 'stack' }, els.now, els.pcs, els.models, els.lend));
  live.on('state', () => { if (root.hidden || !root.offsetParent) return; clearTimeout(timer); timer = setTimeout(load, 500); });
}

export function show() { load(); }

async function load() {
  let next; try { next = await api('/api/split', { noPin: true }); }
  catch (e) { if (!view) swap(els.pcs, h('p', { class: 'note bad', role: 'alert', text: e.message })); return; }      // else the page stays as it was
  await take(next);
}
/** Shows an answer of the core. The list of models is asked for again only when the PCs are not what they were. */
async function take(next) {
  const room = JSON.stringify([next.use, next.here?.totalMb, next.others.map(o => [o.id, o.on, o.state])]);
  const k = JSON.stringify(next); if (k === seen && room === cat?.room) return;
  seen = k; view = next; render();
  if (cat?.room === room) return;
  try { const c = await api('/api/catalog'); cat = { room, canFetch: c.canFetch, models: c.models.filter(m => m.wide && !m.abliterated) }; } catch { return; }      // the PCs stand there all the same
  renderModels();
}
/** Saves a choice and shows what the core says it is now. */
async function save(path, body, pinFor, words) {
  try { const next = await api(path, { method: 'POST', body, pinFor }); toast(words); seen = ''; await take(next); }
  catch (e) { if (!e.cancelled) toast(e.message, true); render(); }
}

function check(id, on, words, sub, change, off = false) {
  const box = h('input', { type: 'checkbox', id, 'data-key': id, checked: on, disabled: off });
  box.addEventListener('change', () => change(box.checked, () => { box.checked = on; }));
  return h('label', { class: 'check-line pool-choice', for: id }, box, h('span', {}, h('span', { translate: 'no', text: words }), h('span', { class: 'check-sub', text: sub })));
}

// ---------------- the PCs that run a big model together ----------------

const SAYS = {
  ready: o => `${gb(o.offer.freeMb)} of its graphics card is free for you`,
  busy: () => 'Its graphics card is in use just now',
  asks: () => 'It does not lend you its graphics card yet. Ask its owner here.',
  older: () => 'It has another version of Atlas. Both PCs need the same one for this.',
  away: () => 'It is not answering. Is it on, and is Atlas open there?',
};

function pickPc(o, to) {
  const on = view.others.filter(x => (x.id === o.id ? to : x.on)).map(x => x.id), all = on.length === view.others.length;
  // Every PC ticked means: also one that is linked later. Nobody ticked means: off.
  save('/api/split', on.length ? { use: true, pcs: all ? null : on } : { use: false }, 'choose which PCs run big models',
    to ? `Saved: big models may use the graphics card of ${o.name}.` : on.length ? `Saved: big models no longer use ${o.name}.` : 'Saved: big models use only this PC.');
}

/** A card that is busy right now is idle again later, so it counts for what the PCs can run. */
const able = o => o.state === 'ready' || o.state === 'busy';

function renderPcs() {
  const { others, here } = view, ready = others.filter(o => o.on && able(o));
  const head = h('div', { class: 'panel-head' }, h('h2', { text: 'Which PCs run it?' }), here && ready.length ? h('span', { class: 'panel-meta', text: `${gb(view.togetherMb)} together` }) : null);
  if (!view.poolOn || !others.length) {
    swap(els.pcs, head,
      h('p', { text: 'You need a second PC with Atlas on it. Press this on both PCs, then Accept on one.' }),
      h('div', { class: 'row wrap' }, linkButton('across-link'), view.poolOn ? null : h('a', { class: 'btn', href: '#/people/pool', 'data-key': 'across-pool', text: 'Share work with my linked PCs' })));
    return;
  }
  swap(els.pcs, head,
    h('p', { class: 'question-sub', text: 'Tick one PC or several. Atlas uses as few of them as a model needs, because every PC more makes it slower.' }),
    here ? check('across-me', true, 'This PC', `${gb(here.idleMb)} to use. It always takes part.`, () => {}, true)
      : h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: 'This PC has no graphics card that Atlas can measure, so it cannot take part.' })),
    others.map(o => h('div', { class: `across-pc ${o.state}` }, check('across-' + o.id, o.on, o.name, SAYS[o.state](o), to => pickPc(o, to)), o.state === 'asks' ? askButton('across-ask-' + o.id, { peer: o.id, cls: 'small' }) : null)),
    h('p', { class: 'row-sub across-know', text: 'The other PCs are sent numbers and not your words, but a skilled owner there could work some of them out. Use a network cable, not Wi-Fi.' }),
    h('div', { class: 'row wrap' }, linkButton('across-link', 'small')));
}

// ---------------- what they can run ----------------

const wideOf = m => m.variants.find(v => v.file === m.wide);

function renderModels() {
  const { others, here } = view, on = others.filter(o => o.on), ready = on.some(able);
  els.models.hidden = !view.poolOn || !others.length || !here;
  if (els.models.hidden) return;
  const list = cat?.models || [], mine = view.models;
  const why = !on.length ? 'Tick a PC above, and the models that you can run together stand here.'
    : !ready ? 'None right now, because no ticked PC has a graphics card free for you. What each one says stands above.'
      : 'No model in the list needs this. What fits on one PC runs there, and is quicker.';
  swap(els.models,
    h('div', { class: 'panel-head' }, h('h2', { text: 'What you can run together' }), list.length ? h('span', { class: 'panel-meta', text: plural(list.length, 'model') }) : null),
    mine.length ? [h('h3', { class: 'people-sub', text: 'Already in your brains' }), h('ul', { class: 'across-list' }, mine.map(b => h('li', {}, h('span', { class: 'grow strong', translate: 'no', text: b.name }), h('span', { class: 'row-sub', text: `Needs ${gb(b.needMb)}` }),
      h('span', { class: 'row-sub', text: !ready ? 'Not possible right now' : b.needMb * 1.03 <= view.togetherMb * .92 ? 'Runs with your other PCs' : 'Needs more than these PCs have' }))))] : null,
    !cat ? h('p', { class: 'working', text: 'Reading the list of models...' }) : !list.length ? h('p', { class: 'empty', text: why }) : [
      mine.length ? h('h3', { class: 'people-sub', text: 'To download' }) : null,
      h('ul', { class: 'across-list' }, list.slice(0, MOST).map(m => h('li', {}, h('span', { class: 'grow' }, h('span', { class: 'strong', translate: 'no', text: m.name }), h('span', { class: 'row-sub', text: `by ${m.publisher}` })), h('span', { class: 'row-sub figure', text: bytes(wideOf(m).downloadBytes) })))),
      h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'btn primary', 'data-key': 'across-all', onclick: showAcross }, icon('models', 16), h('span', { text: list.length > MOST ? `Show all ${list.length} and download` : 'Choose one to download' })))],
    h('p', { class: 'row-sub across-know', text: 'It makes bigger models possible, not faster ones. The model is downloaded to this PC only. The first start takes a few minutes, because the other PCs are sent their part.' }));
}

// ---------------- lending this card ----------------

function lendLine(g) {
  return check('split-lend-' + g.id, g.on, g.name, g.until ? `May use this graphics card until ${new Date(g.until).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}. Your own work comes first.` : 'May use this graphics card. Your own work comes first.',
    async (to, undo) => {
      if (to && !(await confirmBox(`Lend this graphics card to ${g.name}?`, [
        `A part of a big model from ${g.name} then runs on this PC, while Atlas here is open.`,
        'The program that does this was not made to stand up to a hostile owner: someone who controls that PC and means harm could use it to break into this one. Say yes only for your own PCs, or for someone you trust fully.',
        `Parts of their models are kept on this disk, up to 40 GB, so that they load faster the next time. They are deleted when you lend to nobody any more.`], 'Yes, lend it', false))) return undo();
      save('/api/split/lend', { id: g.id, on: to }, to ? `lend this graphics card to ${g.name}` : `stop lending this graphics card to ${g.name}`, to ? `Saved: ${g.name} may use this graphics card.` : `Saved: ${g.name} may no longer use this graphics card.`);
    });
}
function renderLend() {
  els.lend.hidden = !view.guests.length;
  if (els.lend.hidden) return;
  swap(els.lend, h('div', { class: 'panel-head' }, h('h2', { text: 'Lend this graphics card' })),
    h('p', { class: 'question-sub', text: 'For big models of your other PCs. Say yes only for a PC you trust as much as your own.' }),
    view.boxed === false ? h('p', { class: 'note', text: 'This PC cannot run the lending program with reduced rights. Atlas still checks every message it gets. On most Linux PCs, installing bubblewrap adds the second protection.' }) : null, view.guests.map(lendLine));
}

function lentNote() {
  const back = h('button', { type: 'button', class: 'btn small', 'data-key': 'split-back' }, h('span', { text: 'Take it back now' }));
  back.addEventListener('click', () => act(back, async () => { const next = await api('/api/split/back', { method: 'POST' }); seen = ''; toast('This graphics card is yours again.'); await take(next); }));
  return h('div', { class: 'note split-lent', role: 'status' }, icon('server', 18), h('span', { text: `${gb(view.lent.mb)} of this graphics card is lent to ${view.lent.name} right now.` }), back);
}

function render() {
  if (!view) return;
  els.now.hidden = !view.lent && !view.using.length;
  swap(els.now, view.lent ? lentNote() : null,
    view.using.length ? h('p', { class: 'note', role: 'status' }, icon('server', 18), h('span', { text: `A model of this PC is running together with ${view.using.join(' and ')}.` })) : null);
  renderPcs(); renderModels(); renderLend();
}

/** The way here from the screens where somebody looks for it. */
export const acrossLink = (key, attrs = {}) => h('a', { class: 'panel across-way', href: '#/brains/across', 'data-key': key, ...attrs }, icon('server', 20),
  h('span', { class: 'grow' }, h('span', { class: 'strong', text: 'Too big for one PC?' }), h('span', { class: 'row-sub', text: 'Run one model on the graphics cards of several PCs together.' })), icon('right', 16));
