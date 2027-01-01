// "Older copies of files" in the Workspace: the earlier copies by file, and a look at one before it is put back.
import { h, swap, api, modal, when, bytes, plural } from './util.js';
import { icon } from './icons.js';
import { label, widen } from './ws-learned.js';
import { rowsFromTexts, diffTable } from './ws-diff.js';
import { codeBlock } from './ws-editor.js';

/** The copies by file. The file with the newest copy comes first, and so does the newest copy of each. */
export function byFile(list) {
  const files = new Map();
  for (const k of list) files.set(k.path, [...(files.get(k.path) ?? []), k]);
  return [...files].map(([path, copies]) => ({ path, copies }));
}

const how = k => `${k.why === 'deleted' ? 'Kept when it was deleted' : 'Kept before it was changed'}, ${when(k.at)}${k.dir ? ', a folder' : `, ${k.size < 1024 ? plural(k.size, 'byte') : bytes(k.size)}`}`;
const plain = text => text.replace(/\r\n/g, '\n');

/** Shows them. base: the address of the workspace. The answer is the copy to put back, or null. */
export function keptWindow(list, { base, write }) {
  const open = new Set();      // the files whose copies are shown, also after a look at one of them
  return modal(done => {
    const box = h('div', { class: 'ws-kept-box' });
    const putBack = k => (write ? h('button', { type: 'button', class: 'btn small nowrap', 'data-key': `kept-back-${k.id}`, onclick: () => done(k) }, label('history', 'Put back', 15)) : null);
    const row = k => h('li', {}, h('div', { class: 'grow row-sub', text: how(k) }),
      k.dir ? null : h('button', { type: 'button', class: 'btn small nowrap', 'data-key': `kept-look-${k.id}`, onclick: () => look(k) }, label('eye', 'Look at it', 15)), putBack(k));
    const all = from => {
      swap(box, h('h2', { id: 'dialog-title', text: 'Older copies of files' }),
        h('p', { text: 'Each time a file is changed or deleted from Atlas, the earlier version is kept here. Putting one back keeps what is there now first, so that can be undone too.' }),
        list.length ? h('div', { class: 'ws-kept' }, byFile(list).map(({ path, copies }) => h('details', { open: open.has(path), ontoggle: e => { if (e.target.open) open.add(path); else open.delete(path); } },
          h('summary', { 'data-key': `kept-file-${path}` }, h('span', { class: 'strong', translate: 'no', text: path }), h('span', { class: 'row-sub', text: ` ${plural(copies.length, 'copy', 'copies')}, the newest ${when(copies[0].at)}` })),
          h('ul', {}, copies.map(row))))) : h('p', { class: 'empty', text: 'Nothing has been kept yet for this workspace.' }),
        !write && list.length ? h('p', { class: 'hint', text: 'Atlas may only read here, so nothing can be put back until changes are allowed.' }) : null,
        h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Close' })));
      if (from) box.querySelector(`[data-key="kept-look-${from.id}"]`)?.focus();
    };
    const look = async k => {
      const page = h('div', { class: 'ws-kept-look' }, h('p', { class: 'working', text: 'Opening...' }));
      const back = h('button', { type: 'button', class: 'btn', 'data-key': 'kept-all', onclick: () => all(k), text: 'Back to the list' });
      swap(box, h('h2', { id: 'dialog-title', translate: 'no', text: k.path }), h('p', { class: 'row-sub', text: how(k) }), page, h('div', { class: 'row end' }, back, putBack(k)));
      back.focus();
      let copy, now = null;
      try {
        copy = (await api(`${base}/kept/text?kept=${encodeURIComponent(k.id)}`)).text;
        now = await api(`${base}/file?path=${encodeURIComponent(k.path)}`).then(f => (f.kind === 'text' ? plain(f.text) : null), e => { if (e.status === 404) return null; throw e; });
      } catch (e) { swap(page, h('p', { class: 'note bad', text: e.message })); return; }
      if (typeof copy !== 'string') { swap(page, h('p', { class: 'note' }, icon('info', 17), h('span', { text: 'This copy cannot be shown here, because it is not text or is very large. It can still be put back.' }))); return; }
      copy = plain(copy);
      const whole = h('div', { class: 'ws-kept-text', tabindex: 0, role: 'group', 'aria-label': 'The copy' }, copy ? codeBlock(copy, '') : h('p', { class: 'empty', text: 'This copy is empty.' }));
      if (now === null) { swap(page, h('p', { class: 'hint', text: 'This file is not there now. This is the copy:' }), whole); return; }
      if (now === copy) { swap(page, h('p', { class: 'hint', text: 'The file is the same as this copy now.' }), whole); return; }
      const views = [['What is different', () => diffTable(rowsFromTexts(now, copy), { before: 'The file now', after: 'This copy' })], ['The whole copy', () => whole]];
      const show = at => swap(page, h('div', { class: 'seg-buttons', role: 'group', 'aria-label': 'How to show this copy' }, views.map(([text], i) => h('button', { type: 'button', class: `seg-btn${i === at ? ' on' : ''}`, 'aria-pressed': String(i === at), 'data-key': `kept-view-${i}`, onclick: () => show(i), text }))), views[at][1]());
      show(0);
    };
    all();
    return widen(box);
  }, { calm: true });
}
