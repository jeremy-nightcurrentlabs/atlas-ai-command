// Several models on one graphics card: the window where the owner chooses which ones stay loaded. The rules are in the core
// (core/parts/together.ts). keepLoaded() opens it from any screen.
import { h, swap, api, act, modal, toast, mem, num, nameNode, wordsOf } from './util.js';
import { icon } from './icons.js';

const KIND = { text: 'Answers', picture: 'Pictures', video: 'Videos' };
const STATE = { busy: ['go', 'Working'], idle: ['go', 'Ready'], loading: ['finish', 'Starting'] };

let opening = false;              // a second press while the list is being read must not open a second window

export async function keepLoaded() {
  if (opening) return;
  opening = true;
  let data;
  try { data = await api('/api/together'); } catch (e) { toast(e.message, true); return; } finally { opening = false; }
  const picked = new Set(data.chosen);
  let asked = 0;
  await modal(done => {
    const list = h('ul', { class: 'rows together-list' }), room = h('div', { class: 'together-room' }), said = h('p', { class: 'note bad', role: 'alert', hidden: true });
    const save = h('button', { type: 'button', class: 'btn primary', 'data-key': 'together-save', text: 'Save' });
    const complain = e => { said.textContent = e.message; said.hidden = false; };
    const drawRoom = () => {
      const on = data.models.filter(m => picked.has(m.id)), total = data.roomMb || 1;
      const words = !on.length ? 'Nothing is kept loaded' : data.fits ? 'They fit together' : 'Too much for this card';
      swap(room,
        h('div', { class: 'mem-bar', role: 'img', 'aria-label': `${mem(data.needMb)} of ${mem(data.roomMb)}` }, on.map(m => h('span', { class: data.fits ? 'atlas' : 'over', title: m.name, style: { width: `${m.needMb / Math.max(total, data.needMb) * 100}%` } }))),
        h('p', { class: 'mem-words', role: 'status' }, h('strong', { text: words }), h('span', { text: `${mem(data.needMb)} of ${mem(data.roomMb)}` })));
      save.disabled = !data.fits;
    };
    const drawList = () => swap(list, data.models.map(m => {
      const id = `together-${m.id}`, on = picked.has(m.id), pill = STATE[m.state];
      const box = h('input', { type: 'checkbox', id, checked: on, 'data-key': id });
      box.addEventListener('change', () => { if (box.checked) picked.add(m.id); else picked.delete(m.id); look(); });
      return h('li', { class: 'row-item' }, box,
        h('label', { class: 'grow', for: id },
          h('span', { class: 'strong' }, nameNode(m.name)),
          h('span', { class: 'row-sub' }, h('span', { text: KIND[m.kind] }), h('span', { text: `About ${mem(m.needMb)}` }), m.ctx ? h('span', { text: `Remembers about ${num(wordsOf(m.ctx))} words at a time` }) : null, pill ? h('span', { class: `pill ${pill[0]}`, text: pill[1] }) : null),
          m.why ? h('span', { class: 'row-sub', text: m.why }) : null));
    }));
    /** What the choice would take. Nothing is changed yet. */
    async function look() {
      const mine = ++asked;
      save.disabled = true; said.hidden = true;
      try {
        const d = await api(`/api/together?ids=${[...picked].map(encodeURIComponent).join(',')}`);
        if (mine !== asked) return;
        data = d; drawRoom(); drawList();
      } catch (e) { if (mine === asked) complain(e); }
    }
    save.addEventListener('click', () => act(save, async () => {
      await api('/api/together', { method: 'POST', body: { ids: [...picked] }, pinFor: 'change which models stay loaded' });
      toast(picked.size ? 'Saved. Atlas loads them one after the other.' : 'Saved.');
      done(true);
    }));
    drawRoom(); drawList();
    return [
      h('h2', { id: 'dialog-title', text: 'Keep models loaded' }),
      h('p', { text: 'Models you choose here stay on the graphics card side by side, so they start at once and can work at the same time. The more you choose, the less each keeps in mind.' }),
      data.models.length ? [room, list] : h('p', { class: 'note' }, icon('info', 16), h('span', { text: 'There is no model on this PC yet that Atlas can keep loaded. Get one under Brains, Models.' })),
      h('p', { class: 'hint', text: 'When another model needs the room, these make way for it and come back afterwards.' }),
      said,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), data.models.length ? save : null),
    ];
  }, { calm: true });
}
