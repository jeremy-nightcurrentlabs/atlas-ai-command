// CodeForge: a tab on the Tools screen with a switch for each of its parts. What stands under a switch is a module of its own.
import { h, swap, api, act, toast } from './util.js';
import * as adapters from './codeforge-adapters.js';
import * as benchmarks from './codeforge-benchmarks.js';

const PARTS = [
  { key: 'runtime', title: 'CodeForge Runtime', sub: 'Repairs code in the Workspace when tests of your project keep failing. When this is on, there is a CodeForge switch beside "Answered by" in the Workspace, and you turn it on for each brain.' },
  { key: 'second', under: 'runtime', title: 'Second look', sub: 'When all tests pass, the model solves the work once more without seeing its first version. Where the two give different results, you see both and choose. Your files stay as they are until you do. It needs up to 3 more answers from the model each time, and only looks at files that are new.' },
  { key: 'adapters', title: 'CodeForge Adapters', sub: 'Small add-ons for a model on this PC. The model itself is never changed.', mod: adapters },
  { key: 'benchmarks', title: 'CodeForge Benchmarks', sub: 'Compares how well a model does with and without CodeForge, on the same work.', mod: benchmarks },
].filter(p => !p.mod || p.mod.ready);          // a part that is not built yet is not shown
let root, live, head, view = null, error = '';
const boxes = {};

export function init(el, l) {
  root = el; live = l;
  head = h('p', { class: 'hint' });
  root.append(h('div', { class: 'page-head' }, h('h1', { text: 'CodeForge' }),
    h('p', { class: 'lead', text: 'Extra help for coding with models on this PC. Everything here is off until you turn it on, and Atlas works without it.' })), head);
  for (const p of PARTS) {
    const line = h('div', {}), body = h('div', { class: 'codeforge-body', id: `codeforge-${p.key}` });
    boxes[p.key] = { line, body }; p.mod?.init(body, l);
    if (p.under) boxes[p.under].line.after(line); else root.append(h('div', { class: 'panel', 'data-key': `codeforge-panel-${p.key}` }, line, body));
  }
  let seen = '';
  live.on('state', st => { const k = JSON.stringify(st.parts?.codeforge ?? null); if (k !== seen) { seen = k; if (!root.hidden) load(); } });
}
export function show() { load(); }

async function load() {
  try { view = await api('/api/codeforge', { noPin: true }); error = ''; } catch (e) { error = e.message; }
  render();
}

function render() {
  head.className = error ? 'note bad' : 'hint'; swap(head, error || (view ? `CodeForge ${view.version}` : 'Loading...'));
  for (const p of PARTS) {
    const { line, body } = boxes[p.key], on = !!view?.on[p.key], ready = !p.mod || p.mod.ready;
    const box = h('input', { type: 'checkbox', role: 'switch', id: `codeforge-on-${p.key}`, 'data-key': `codeforge-on-${p.key}`, checked: on, disabled: !view || (!ready && !on) || (p.under && !view.on[p.under]) });
    box.addEventListener('change', () => act(box, async () => {
      try { view = await api('/api/codeforge', { method: 'POST', body: { [p.key]: box.checked } }); toast(box.checked ? `${p.title} is on.` : `${p.title} is off.`); } finally { render(); }
    }));
    swap(line, h('label', { class: 'check-line', for: box.id }, box, h('span', {}, h('strong', { translate: p.under ? null : 'no', text: p.title }), h('span', { class: 'check-sub', text: p.sub }), ready ? null : h('span', { class: 'check-sub', text: 'This is not ready yet.' }))));
    line.classList.toggle('codeforge-under', !!p.under); body.hidden = !ready || !p.mod; if (view && ready) p.mod?.show(on);
  }
}
