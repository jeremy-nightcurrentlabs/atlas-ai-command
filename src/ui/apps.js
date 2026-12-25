// Programs on this PC that use Atlas for their AI help, such as a mail program. The core's side is in core/parts/apps.ts.
import { h, swap, api, act, toast, confirmBox, modal, ago } from './util.js';
import { icon } from './icons.js';

let el, view = null, error = '', name = '', last = '';

export function init(box) { el = box; render(); }
/** The state of Atlas came in: read again when something here changed. */
export function hear(st, hidden) {
  const now = JSON.stringify(st?.parts?.apps ?? null); if (now === last) return;
  last = now; if (!hidden) load();
}
export async function load() {
  try { view = await api('/api/apps', { noPin: true }); error = ''; } catch (e) { error = e.message; }
  render();
}

async function copy(text, what) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied.`); } catch { toast('Copying did not work. Select the text and press Ctrl+C.', true); }
}
const line = (label, value) => {
  const b = h('button', { type: 'button', class: 'btn small', 'aria-label': `Copy: ${label}` }, 'Copy');
  b.addEventListener('click', () => copy(value, label));
  return h('div', { class: 'cn-app-line' }, h('span', { text: label }), h('code', { text: value }), b);
};

/** Shown once, right after a program was connected: the key cannot be read again. */
const filled = (who, out) => modal(done => [
  h('h2', { id: 'dialog-title', text: `Now copy these into ${who}` }),
  h('p', { text: 'Look in its settings for AI or Assistant. As provider choose "Custom" or "OpenAI-compatible", not Ollama. Then fill in:' }),
  h('div', { class: 'cn-app-fill' }, line('Address', out.address), line('Key', out.key), line('Model', out.any)),
  h('p', { class: 'hint', text: `The model "${out.any}" lets Atlas choose. You can also type the name of one of your models.` }),
  h('p', { class: 'note' }, icon('lock', 18), h('span', { text: 'The key is shown only now. If you lose it, remove the program here and connect it again.' })),
  out.problem ? h('p', { class: 'note warn', role: 'alert' }, icon('warn', 18), h('span', { text: out.problem })) : null,
  h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn primary', text: 'I have copied them', onclick: () => done(true) })),
], { calm: true, firm: true });

function row(a) {
  const off = h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'app-remove-' + a.id }, icon('remove', 15), h('span', { text: 'Remove' }), h('span', { class: 'sr-only', text: ` ${a.name}` }));
  off.addEventListener('click', async () => {
    if (!(await confirmBox(`Remove "${a.name}"?`, ['Its key stops working at once.', 'You can connect it again at any time, with a new key.'], 'Remove it'))) return;
    act(off, async () => { view = await api(`/api/apps/${a.id}`, { method: 'DELETE', pinFor: 'remove a program' }); toast(`Removed "${a.name}".`); render(); });
  });
  return h('li', {}, h('div', {}, h('div', { class: 'strong', text: a.name }), h('div', { class: 'row-sub', text: a.lastUsed ? `Last used ${ago(a.lastUsed)}` : 'Not used yet' })), off);
}

function render() {
  if (!el) return;
  const had = el.contains(document.activeElement) ? document.activeElement.id : '';
  const top = [h('div', { class: 'panel-head' }, h('h2', { id: 'cn-apps-title', text: 'Programs on this PC' })),
    h('p', { class: 'question-sub', text: 'Let another program on this PC, such as your mail program, use your Atlas models for its AI help. It works with programs that accept an "OpenAI-compatible" address.' })];
  if (!view) { swap(el, top, h('p', { class: error ? 'note bad' : 'working', text: error || 'Reading the list of programs...' })); return; }
  const input = h('input', { type: 'text', id: 'app-name', maxlength: 60, autocomplete: 'off', placeholder: 'For example: Forward Email', value: name });
  input.addEventListener('input', () => { name = input.value; });
  const go = h('button', { type: 'submit', class: 'btn', 'data-key': 'app-add' }, icon('plus', 17), h('span', { text: 'Connect it' }));
  const form = h('form', { class: 'cn-ownform' }, h('div', { class: 'field' }, h('label', { for: 'app-name', text: 'Which program?' }), input), h('div', { class: 'cn-foot' }, go));
  form.addEventListener('submit', e => {
    e.preventDefault();
    const who = input.value.trim(); if (!who) { toast('Type the name of the program first.', true); input.focus(); return; }
    act(go, async () => {
      const out = await api('/api/apps', { method: 'POST', body: { name: who }, pinFor: 'connect a program' });
      name = ''; const { key: _key, id: _id, ...rest } = out; view = rest; render();
      await filled(who, out);
    });
  });
  swap(el, top,
    view.problem ? h('p', { class: 'note warn', role: 'alert' }, icon('warn', 18), h('span', { text: view.problem })) : null,
    view.apps.length ? h('ul', { class: 'cn-app-list' }, view.apps.map(row)) : null, form,
    h('p', { class: 'hint', text: 'A program can only ask your models on this PC. What it sends stays on this PC, and it cannot see your files, your conversations or your settings. Each program has its own key.' }));
  if (had) document.getElementById(had)?.focus();
}
