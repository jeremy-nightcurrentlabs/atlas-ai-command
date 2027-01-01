// Saved versions in the Changes tab of the Workspace: what one of them changed, and the small box that asks whose name goes into them.
import { h, modal, plural } from './util.js';
import { label } from './ws-learned.js';
import { rowsFromUnified, countChanges, diffTable } from './ws-diff.js';

const STATE = { made: 'New', deleted: 'Deleted', changed: 'Changed' };

/** What one saved version changed, file by file. v: what the core answered. open: the paths that are unfolded, kept by the caller. */
export function versionView(v, { stacked, open }) {
  const one = f => {
    const rows = rowsFromUnified(f.diff), n = countChanges(rows), binary = /^(Binary files |GIT binary patch)/m.test(f.diff);
    const body = f.cut ? h('p', { class: 'wi-note', text: 'This change is too long to be shown here.' })
      : binary ? h('p', { class: 'wi-note', text: 'This is not a text file, so the change cannot be shown line by line.' })
        : rows.length ? diffTable(rows, { before: 'Before', after: 'In this version', stacked }) : h('p', { class: 'wi-note', text: 'No line of it is different.' });
    return h('details', { class: 'ws-ver-file', open: open.has(f.path), ontoggle: e => { if (e.currentTarget.open) open.add(f.path); else open.delete(f.path); } },
      h('summary', {}, h('span', { class: 'ws-name', translate: 'no', text: f.path }), h('span', { class: `ws-state ${STATE[f.change].toLowerCase()}`, text: STATE[f.change] }),
        rows.length ? h('span', { class: 'ws-ver-n', text: [n.gone && `${plural(n.gone, 'line')} taken out`, n.added && `${plural(n.added, 'line')} put in`].filter(Boolean).join(', ') }) : null), body);
  };
  return h('div', { class: 'ws-ver', tabindex: 0 }, v.files.length ? v.files.map(one) : h('p', { class: 'wi-note', text: 'This version changed no files.' }),
    v.more ? h('p', { class: 'hint', text: `And ${plural(v.more, 'more file')}.` }) : null);
}

/** Asks for the name and email address that git writes into every version. save(who) keeps them, and throws the reason when they are not taken. Answers whether they are kept. */
export function askWho(start, save) {
  return modal(done => {
    const field = (id, text, type, value, auto) => { const input = h('input', { id, type, 'data-key': id, value: value || '', maxlength: 200, autocomplete: auto, spellcheck: 'false' }); return [input, h('div', { class: 'field' }, h('label', { for: id, text }), input)]; };
    const [name, nameRow] = field('who-name', 'Your name', 'text', start.name, 'name'), [email, emailRow] = field('who-email', 'Your email address', 'text', start.email, 'email');
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'who-go' }, label('save', 'Save'));
    const form = h('form', {}, h('h2', { id: 'dialog-title', text: 'Who saves this version?' }),
      h('p', { text: 'Your name and email address are written into every version you save. Whoever gets this project with its versions can read them, for example on GitHub.' }),
      nameRow, emailRow, h('p', { class: 'hint', text: 'Atlas keeps them for this project only. Nothing is sent to this address.' }), error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault(); if (go.disabled) return;
      go.disabled = true;
      try { await save({ name: name.value.trim(), email: email.value.trim() }); done(true); return; }
      catch (err) { if (!err.cancelled) { error.textContent = err.message; error.hidden = false; } }
      go.disabled = false;
    });
    queueMicrotask(() => (name.value ? email : name).focus());
    return form;
  }, { calm: true });
}
