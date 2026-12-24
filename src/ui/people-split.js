// People, Pool tab: Shared Model Split. A model that is too big for one PC runs on the graphics cards of several.
// Two separate choices: may big models here use other PCs' cards, and which PCs may use this card.
import { h, swap, api, act, toast, confirmBox } from './util.js';
import { icon } from './icons.js';

let el, view = null, seen = '', timer = 0;
const gb = mb => `${(mb / 1024).toFixed(1)} GB`;

export function init(root, live) {
  el = root; el.hidden = true;
  live.on('state', () => { if (el.hidden || !el.offsetParent) return; clearTimeout(timer); timer = setTimeout(load, 500); });
}

export async function load() {
  let next; try { next = await api('/api/split', { noPin: true }); } catch { return; }      // the panel stays as it was
  const k = JSON.stringify(next); if (k === seen) return;
  seen = k; view = next; render();
}

/** Saves a choice and shows what the core says it is now. */
async function save(path, body, pinFor, words) {
  try { view = await api(path, { method: 'POST', body, pinFor }); toast(words); }
  catch (e) { if (!e.cancelled) toast(e.message, true); }
  seen = ''; render(); load();
}

function check(id, on, words, sub, change) {
  const box = h('input', { type: 'checkbox', id, 'data-key': id, checked: on });
  box.addEventListener('change', () => change(box.checked, () => { box.checked = on; }));
  return h('label', { class: 'check-line pool-choice', for: id }, box, h('span', {}, words, h('span', { class: 'check-sub', text: sub })));
}

function useLine() {
  return check('split-use', view.use, 'Let big models on this PC use the graphics cards of my other PCs',
    'Only a model that does not fit on this PC. The other PC works out a part of every word. It is sent numbers and not your words, but a skilled owner there could work some of them out.',
    to => save('/api/split', { use: to }, to ? 'let big models use other PCs' : 'stop big models using other PCs', to ? 'Saved: big models may use the cards of your other PCs.' : 'Saved: big models use only this PC.'));
}

function lendLine(g) {
  return check('split-lend-' + g.id, g.on, `${g.name} may use this graphics card`,
    'Your own work comes first. Say yes only for a PC you trust as much as your own.',
    async (to, undo) => {
      if (to && !(await confirmBox(`Lend this graphics card to ${g.name}?`, [
        `A part of a big model from ${g.name} then runs on this PC, while Atlas here is open.`,
        'The program that does this was not made to stand up to a hostile owner: someone who controls that PC and means harm could use it to break into this one. Say yes only for your own PCs, or for someone you trust fully.',
        `Parts of their models are kept on this disk, up to 40 GB, so that they load faster the next time. They are deleted when you lend to nobody any more.`], 'Yes, lend it', false))) return undo();
      save('/api/split/lend', { id: g.id, on: to }, to ? `lend this graphics card to ${g.name}` : `stop lending this graphics card to ${g.name}`, to ? `Saved: ${g.name} may use this graphics card.` : `Saved: ${g.name} may no longer use this graphics card.`);
    });
}

function lentNote() {
  const back = h('button', { type: 'button', class: 'btn small', 'data-key': 'split-back' }, h('span', { text: 'Take it back now' }));
  back.addEventListener('click', () => act(back, async () => { view = await api('/api/split/back', { method: 'POST' }); seen = ''; toast('This graphics card is yours again.'); render(); }));
  return h('div', { class: 'note split-lent', role: 'status' }, icon('server', 18), h('span', { text: `${gb(view.lent.mb)} of this graphics card is lent to ${view.lent.name} right now.` }), back);
}

function render() {
  const { guests, others, here } = view;
  el.hidden = !view.poolOn && !guests.length;
  if (el.hidden) return;
  const ready = view.use && others.some(o => o.offer);
  swap(el,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Shared Model Split' }), h('span', { class: 'panel-meta', text: view.use && here && ready ? `${gb(view.togetherMb)} together right now` : '' })),
    h('p', { class: 'question-sub', text: 'Run a model that is too big for one PC on the graphics cards of several PCs together. This makes bigger models possible, not faster ones: a model that fits on one PC is quicker there. Use a network cable, not Wi-Fi.' }),
    view.lent ? lentNote() : null,
    view.using.length ? h('p', { class: 'note', role: 'status' }, icon('server', 18), h('span', { text: `A model of this PC is running together with ${view.using.join(' and ')}.` })) : null,
    view.poolOn ? useLine() : null,
    view.poolOn && view.use ? h('ul', { class: 'pool-brains split-room' },
      here ? h('li', {}, icon('server', 15), h('span', { text: `This PC has ${gb(here.freeMb)} to use` })) : h('li', {}, icon('warn', 15), h('span', { text: 'This PC has no graphics card that Atlas can measure, so it cannot take part.' })),
      others.length ? others.map(o => h('li', {}, icon(o.offer ? 'server' : 'info', 15), h('span', { text: o.words }))) : h('li', {}, icon('info', 15), h('span', { text: 'Link another PC first.' }))) : null,
    h('h3', { class: 'people-sub', text: 'Lend this graphics card' }),
    guests.length ? guests.map(lendLine) : h('p', { class: 'row-sub', text: 'No other PC is linked to this one yet. Link one, and it appears here.' }));
}
