// "Which programs?": the other programs that hold memory of the graphics card, so that the person knows what to close.
import { h, swap, api, modal, mem } from './util.js';
import { icon } from './icons.js';

export const programsButton = key => h('button', { type: 'button', class: 'linkish', 'data-key': key, 'aria-haspopup': 'dialog', onclick: showPrograms, text: 'Which programs?' });

export function showPrograms() {
  return modal(done => {
    const body = h('div', { class: 'stack', 'aria-live': 'polite' });
    const again = h('button', { type: 'button', class: 'btn', 'data-key': 'gpu-programs-again', onclick: load }, icon('refresh', 16), h('span', { text: 'Look again' }));
    async function load() {
      again.disabled = true; swap(body, h('p', { class: 'working', text: 'Looking...' }));
      try {
        const r = await api('/api/gpu/programs');
        swap(body, !r.known ? h('p', { class: 'note' }, icon('info', 18), h('span', { text: 'This PC does not tell Atlas which programs use the graphics card.' }))
          : !r.programs.length ? h('p', { class: 'empty', text: 'No other program was found on the graphics card.' })
            : h('ul', { class: 'rows gpu-programs' }, r.programs.map(p => h('li', { class: 'row' }, h('span', { class: 'grow', translate: 'no', text: (p.name || '?') + (p.count > 1 ? ` (${p.count})` : '') }), h('b', { text: p.mb === null ? '' : mem(p.mb) })))),
        r.known && r.programs.length ? h('p', { class: 'hint', text: 'Close a program in the usual way to free its memory. The numbers are approximate and may not add up exactly, because programs can share memory. Leave programs that belong to your system alone.' }) : null,
        r.own ? h('p', { class: 'hint', text: 'Only programs of your own user account can be seen.' }) : null);
      } catch (e) { swap(body, h('p', { class: 'note bad', text: e.message })); }
      again.disabled = false;
    }
    void load();
    return [h('h2', { id: 'dialog-title', text: 'Programs on the graphics card' }), body, h('div', { class: 'row end' }, again, h('button', { type: 'button', class: 'btn primary', onclick: () => done(null), text: 'Close' }))];
  });
}
