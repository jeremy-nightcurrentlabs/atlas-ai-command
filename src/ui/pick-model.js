// "Browse" beside a box for the path of a model file: a chooser that shows folders and model files, and nothing else.
import { h, swap, api, modal, bytes } from './util.js';
import { icon } from './icons.js';

/** Resolves the full path of a model file, or null. */
function chooseModelFile() {
  return modal(done => {
    const at = h('p', { class: 'fc-why', role: 'status' }), list = h('ul', { class: 'fc-list' }); let turn = 0;
    const row = (cls, ico, name, more, fn) => h('li', {}, h('button', { type: 'button', class: `fc-row${cls}`, onclick: fn }, icon(ico, 20), h('span', { class: 'grow', ...(cls ? {} : { translate: 'no' }), text: name }), more));
    const open = async path => {
      const mine = ++turn;
      swap(list, h('li', {}, h('span', { class: 'working', text: 'Opening...' })));
      let now;
      try { now = await api(`/api/folders?models=1${path ? `&path=${encodeURIComponent(path)}` : ''}`, { pinFor: 'show the folders of this PC' }); } catch (e) {
        if (mine !== turn) return; if (e.cancelled) { done(null); return; }
        swap(list, row(' up', 'up', 'Back to the start', null, () => open('')), h('li', {}, h('p', { class: 'note bad', text: e.message }))); return;
      }
      if (mine !== turn) return;
      at.textContent = now.path || 'Open the place where the model file is.'; if (now.path) at.setAttribute('translate', 'no'); else at.removeAttribute('translate');
      swap(list, now.path ? row(' up', 'up', 'Up one level', null, () => open(now.parent || '')) : null,
        now.folders.map(f => row('', 'folder', f.name, h('span', { class: 'fc-open' }, icon('right', 14)), () => open(f.path))),
        now.files.map(f => row('', 'models', f.name, h('span', { class: 'fc-open' }, bytes(f.bytes)), () => done(f.path))),
        now.path && !now.files.length ? h('li', {}, h('p', { class: 'empty', text: now.folders.length ? 'No model files right here. Look in the folders.' : 'No model files here.' })) : null);
      list.scrollTop = 0; if (path) list.querySelector('button')?.focus({ preventScroll: true });
    };
    open('');
    return h('div', { class: 'fc' }, h('h2', { id: 'dialog-title', text: 'Choose a model file' }), h('p', { text: 'You see folders and model files (.gguf and .safetensors). Press a file to use it.' }), at, list,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' })));
  }, { calm: true });
}

/** The box for a path, with the button beside it. What is chosen counts as if it had been typed. */
export function withBrowse(input) {
  const btn = h('button', { type: 'button', class: 'btn', 'data-key': `${input.id || 'path'}-browse`, 'aria-haspopup': 'dialog' }, icon('folder', 16), h('span', { text: 'Browse' }));
  btn.addEventListener('click', async () => {
    const path = await chooseModelFile(); if (!path) return;
    input.value = path; for (const ev of ['input', 'change']) input.dispatchEvent(new Event(ev, { bubbles: true }));
    if (input.isConnected) input.focus();
  });
  return h('div', { class: 'path-row' }, input, btn);
}
