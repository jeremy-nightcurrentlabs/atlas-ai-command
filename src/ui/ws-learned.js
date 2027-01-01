// The window "What Atlas learned" of the Workspace.
import { h, api, modal, confirmBox, toast, when } from './util.js';
import { icon } from './icons.js';

export const label = (ico, text, size = 17) => [icon(ico, size), h('span', { text })];
/** A box with more in it gets more room. */
export const widen = el => { queueMicrotask(() => el.closest('dialog')?.classList.add('wide')); return el; };

/** Ctrl+A in what a program printed chooses that, and not the whole screen. */
export function selectAll(e) {
  if (e.key.toLowerCase() !== 'a' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  e.preventDefault();
  document.getSelection().selectAllChildren(e.currentTarget);
}

/** Solutions that worked, which Atlas looks up for new requests (see solutions.ts): the owner turns it on, looks at them, deletes them, and names projects to leave out. */
export async function learned() {
  let v, open = false;
  try { v = await api('/api/solutions'); } catch (e) { if (!e.cancelled) toast(e.message, true); return; }
  const BY = { tests: 'Its tests passed', list: 'Atlas tried it out', checker: 'A checker tried it out' };
  while (v) {
    const what = await modal(done => {
      const wait = v.list.filter(s => s.waits), used = v.list.filter(s => !s.waits);
      const part = (title, text) => (text ? [h('h4', { text: title }), h('pre', { class: 'ws-learned', translate: 'no', text })] : null);
      const row = s => h('li', {},
        h('details', { class: 'grow' }, h('summary', {}, h('span', { class: 'strong', translate: 'no', text: s.asked.slice(0, 120) }),
          h('div', { class: 'row-sub' }, h('span', { translate: 'no', text: s.project }), h('span', { text: `, ${when(s.at)}. ` }), h('span', { text: BY[s.by] ?? '' })),
          s.never ? h('div', { class: 'row-sub', text: 'Not used, because its project is left out.' }) : null),
        part('You asked', s.asked.length > 120 ? s.asked : ''), part('What failed on the way', s.failed), part('What was tried and did not work', s.tried), part('What solved it', s.change)),
        s.waits ? h('button', { type: 'button', class: 'btn small nowrap', 'data-key': `learn-use-${s.id}`, onclick: () => done({ approve: s.id }) }, label('check', 'Use it', 15)) : null,
        h('button', { type: 'button', class: 'btn small nowrap quiet-danger', onclick: () => done({ forget: s.id }) }, label('remove', 'Delete', 15)));
      const project = p => h('li', {},
        h('label', { class: 'check-line grow' }, h('input', { type: 'checkbox', checked: p.never, disabled: p.fixed, onchange: e => done({ project: p.id, never: e.target.checked }) }),
          h('span', {}, h('span', { translate: 'no', text: p.name }), p.fixed ? h('span', { class: 'check-sub', text: 'It belongs to a project that is left out.' }) : null)),
        p.never && !p.fixed && p.kept ? h('button', { type: 'button', class: 'btn small quiet-danger', onclick: () => done({ project: p.id, forget: true }) }, label('remove', 'Delete what was saved from it', 15)) : null);
      return widen(h('div', { class: 'ws-learn' },
        h('h2', { id: 'dialog-title', text: 'What Atlas learned' }),
        h('p', { text: 'When code that Atlas wrote is proven to work, it keeps your request and the change on this PC, and looks at it again when you ask for something similar.' }),
        h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: v.on, 'data-key': 'learn-on', onchange: e => done({ on: e.target.checked }) }), h('span', { text: 'Keep solutions that work and use them again' })),
        !v.on && v.list.length ? h('p', { class: 'note', text: 'This is off. What was saved before is still here, but Atlas does not use it.' }) : null,
        h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: v.review, 'data-key': 'learn-review', onchange: e => done({ review: e.target.checked }) }),
          h('span', {}, h('span', { text: 'Let me look at each one before it is used' }), h('span', { class: 'check-sub', text: 'When this is off, only those that Atlas is less sure of wait for you.' }))),
        h('p', { class: 'hint', text: 'Only models on this PC see them, never one on the internet or on another PC. Atlas takes out passwords, keys, mail addresses, phone numbers and card numbers that it recognizes. It cannot recognize names or business secrets, so look for those yourself.' }),
        wait.length ? [h('div', { class: 'ws-learn-head' }, h('h3', { text: 'Waiting for you' }), wait.length > 1 ? h('button', { type: 'button', class: 'btn small', 'data-key': 'learn-use-all', onclick: () => done({ approve: 'all' }), text: 'Use all of them' }) : null),
          h('ul', { class: 'ws-kept', 'data-key': 'learn-wait' }, wait.map(row))] : null,
        used.length ? [h('h3', { text: v.on ? 'Atlas uses these' : 'Saved before' }), h('ul', { class: 'ws-kept' }, used.map(row))] : null,
        v.list.length ? null : h('p', { class: 'empty', text: 'Nothing has been learned yet.' }),
        v.projects.length ? h('details', { class: 'ws-learn-out', open, ontoggle: e => { open = e.target.open; } }, h('summary', { text: 'Projects to leave out' }),
          h('p', { class: 'hint', text: 'Nothing is saved from a project that you tick here, and what was saved from it before is not used.' }), h('ul', { class: 'ws-kept' }, v.projects.map(project))) : null,
        h('div', { class: 'row end' }, v.list.length > 1 ? h('button', { type: 'button', class: 'btn quiet-danger', onclick: () => done({ forget: 'all' }), text: 'Delete all' }) : null, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Close' }))));
    }, { calm: true });
    if (!what) return;
    if (what.forget === 'all' && !(await confirmBox('Delete everything that Atlas learned?', 'It is deleted from this PC and cannot be brought back.', 'Delete all'))) continue;
    try { v = await api('/api/solutions', { method: 'POST', body: what }); } catch (e) { if (!e.cancelled) toast(e.message, true); return; }
  }
}
