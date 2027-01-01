// Text that was typed in the Workspace and not saved yet: a copy goes to Atlas's own folder while the person types, so that it is still
// there after a crash or a power cut. It is offered when the file is opened again. A private file has none.
import { h, api, when } from './util.js';
import { icon } from './icons.js';

const SOON = 2000, LARGE = 200_000, LARGE_SOON = 10_000;

/** o: { base(), changed(tab), use(tab, text) }. A tab gets: kept (there is a copy of what is typed in it now), found (one from before, not answered yet). */
export function draftDesk(o) {
  const text = tab => (tab.editor ? tab.editor.value() : tab.draft);
  const may = tab => tab.type === 'file' && tab.info.kind === 'text' && !tab.info.sensitive;
  /** One after the other, so that a copy never comes after the order to throw it away. */
  const line = (tab, run) => { tab.draftLine = (tab.draftLine ?? Promise.resolve()).then(run).catch(() => {}); return tab.draftLine; };
  const send = (base, what, body) => api(`${base}/draft${what}`, { method: 'POST', body, noPin: true });

  /** Called at every change of the text. */
  function note(tab) {
    if (!may(tab) || tab.found) return;      // what is still offered is not written over
    if (!tab.dirty) { drop(tab); return; }
    if (tab.draftTimer) return;
    const base = o.base();
    tab.draftTimer = setTimeout(() => {
      tab.draftTimer = 0;
      const now = text(tab); if (!tab.dirty || typeof now !== 'string') return;
      tab.kept = true;
      line(tab, () => send(base, '', { path: tab.path, text: now, changedAt: tab.changedAt }));
    }, (text(tab) ?? '').length > LARGE ? LARGE_SOON : SOON);
  }
  /** It was saved, or closed without saving. */
  function drop(tab) {
    clearTimeout(tab.draftTimer); tab.draftTimer = 0;
    if (!tab.kept) return;
    tab.kept = false;
    const base = o.base();
    line(tab, () => send(base, '/drop', { path: tab.path }));
  }
  /** Is there one from before for a file that was just opened? */
  async function look(tab) {
    if (!may(tab) || !tab.info.write) return;
    const base = o.base();
    let d; try { ({ draft: d } = await api(`${base}/draft?path=${encodeURIComponent(tab.path)}`, { noPin: true })); } catch { return; }
    if (!d || tab.kept || tab.dirty || base !== o.base()) return;
    if (d.text === tab.saved) { tab.kept = true; drop(tab); return; }
    tab.found = d; o.changed(tab);
  }
  /** The question over the open file, or null. */
  function bar(tab) {
    const d = tab.found; if (!d) return null;
    const answer = use => { tab.found = null; tab.kept = true; if (use) o.use(tab, d.text); else { drop(tab); if (tab.dirty) note(tab); } o.changed(tab); };
    return h('div', { class: 'ws-banner ws-found', role: 'note' }, icon('history', 17),
      h('span', { class: 'grow' }, h('span', { text: `Atlas kept text you typed here and did not save, from ${when(d.at)}.` }), ' ',
        Math.abs(d.changedAt - tab.changedAt) > 2 ? h('span', { text: 'The file has changed since then.' }) : null),
      h('button', { type: 'button', class: 'btn small primary', 'data-key': 'draft-use', onclick: () => answer(true), text: 'Use it' }),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'draft-drop', onclick: () => answer(false), text: 'Throw it away' }));
  }
  return { note, drop, look, bar };
}
