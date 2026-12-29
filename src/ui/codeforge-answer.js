// What CodeForge adds to Ask Atlas: which brains have its switch on, and under an answer the second version of its code.
import { h, swap, api, act, toast } from './util.js';
import { icon } from './icons.js';
import { rowsFromTexts, countChanges, diffTable } from './ws-diff.js';

/** CodeForge repairs code that fails its tests, instead of Atlas's own way (see codeforge.ts). Off until it is turned on, and remembered for each brain. */
const FORGE = 'atlas.codeforge', forgeOn = () => { try { const l = JSON.parse(window.atlasKeep.get(FORGE) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; } };
export const forges = id => forgeOn().includes(id), setForge = (id, on) => window.atlasKeep.set(FORGE, JSON.stringify([...forgeOn().filter(x => x !== id), ...(on ? [id] : [])].slice(-100)));
/** It works with brains on this PC. For one that runs elsewhere there is nothing to turn on. */
export const canForge = b => !!b && !b.pool && b.place !== 'cloud';

/** The version from CodeForge's second look. Nothing is written until the person uses it. answer: which one. o.write: may files be changed here. o.used(paths): it is in the files now. o.left(): the person does not want it. */
export function adviceBox(answer, o) {
  const box = h('div', { class: 'ws-prop codeforge-advice', 'data-key': 'codeforge-advice' });
  const say = text => swap(box, h('p', { class: 'hint', text }));
  const show = async () => {
    let a; try { a = await api(`/api/codeforge/advice?answer=${encodeURIComponent(answer)}`, { noPin: true }); } catch (e) { say(e.message); return; }
    if (a.used) { say('The second version is in your files now. "Undo these changes" takes back the whole answer.'); return; }
    if (!a.now) { say('CodeForge had a second version, but the files were changed since, so it no longer fits them.'); return; }
    const use = h('button', { type: 'button', class: 'btn small primary', 'data-key': 'codeforge-use' }, icon('check', 15), h('span', { text: 'Use the second version' })), leave = h('button', { type: 'button', class: 'btn small', 'data-key': 'codeforge-leave' }, 'Keep it as it is');
    use.addEventListener('click', () => act(use, async () => {
      const out = await api('/api/codeforge/advice', { method: 'POST', body: { answer }, pinFor: 'use the second version' }); toast('The second version is in your files now.'); await show(); o.used(out.files);
    }));
    leave.addEventListener('click', () => { say('Your files stay as the answer left them.'); o.left(); });
    swap(box,
      h('p', { class: 'ws-prop-line', text: 'CodeForge has a second version for you to look at' }),
      h('p', { text: 'The model solved this once more, and the two versions do not always give the same result. All tests of your project pass with both. This is advice and can be wrong, so compare it with what you asked for.' }),
      a.calls.length ? h('table', { class: 'codeforge-calls' }, h('thead', {}, h('tr', {}, ['Called with', 'Now it gives', 'The second version gives'].map(text => h('th', { scope: 'col', text })))),
        h('tbody', {}, a.calls.map(c => h('tr', {}, [c.call, c.now, c.then].map(t => h('td', {}, t ? h('code', { translate: 'no', text: t }) : 'an error')))))) : null,
      a.open ? h('p', { class: 'hint', text: 'For some values it stayed unclear which version is right.' }) : null,
      a.files.map(f => { const rows = rowsFromTexts(f.before, f.after), n = countChanges(rows); return h('details', { class: 'codeforge-file' }, h('summary', {}, h('strong', { translate: 'no', text: f.path }), ' ', h('span', { class: 'hint', text: `${n.gone} out, ${n.added} in` })), diffTable(rows, { before: 'Now', after: 'Second version', stacked: true })); }),
      h('div', { class: 'row wrap' }, o.write ? use : h('span', { class: 'hint', text: 'Look only: it cannot be applied here.' }), leave));
  };
  void show(); return box;
}
