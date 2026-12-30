// CodeForge: a tab on the Tools screen with a switch for each of its parts. What stands under a switch is a module of its own.
import { h, swap, api, act, toast } from './util.js';
import * as adapters from './codeforge-adapters.js';
import * as benchmarks from './codeforge-benchmarks.js';
import * as tasks from './codeforge-tasks.js';

const PARTS = [
  { key: 'runtime', title: 'Code repair', help: 'Tries to fix code when project tests keep failing. Choose Coding mode in Workspace to use it with a local model.' },
  { key: 'second', under: 'runtime', title: 'Second look', help: 'Requires code repair. After tests pass, the model independently solves the task again for new files only. If results differ, your files stay unchanged until you choose. This can take up to 3 extra replies.' },
  { key: 'adapters', title: 'Adapters', help: 'Adapters are small add-ons for local models. The original model stays unchanged.', mod: adapters },
  { key: 'benchmarks', title: 'Benchmarks', help: 'Compare a local model with and without an adapter. Results never turn an adapter on automatically.', mod: benchmarks },
].filter(p => !p.mod || p.mod.ready);          // a part that is not built yet is not shown
let root, live, head, view = null, error = '';
const boxes = {};

export function init(el, l) {
  root = el; live = l;
  el.addEventListener('benchmark-complete', () => adapters.show(!!view?.on.adapters));
  el.addEventListener('benchmark-review', e => {
    boxes.adapters.fold.open = true;
    adapters.review(e.detail);
  });
  el.addEventListener('adapter-change', benchmarks.refresh);
  head = h('p', { class: 'hint' });
  root.append(h('div', { class: 'page-head' }, h('h1', { text: 'CodeForge' }),
    h('a', { href: '#/academy', text: 'Manage all saved versions in Academy' })), head);
  for (const p of PARTS) {
    const line = h('div', {}), body = h('div', { class: 'codeforge-body', id: `codeforge-${p.key}` });
    const label = h('label', { class: 'check-line', for: `codeforge-on-${p.key}` });
    const help = h('p', { class: 'hint', id: `codeforge-help-${p.key}`, hidden: true, text: p.help });
    const button = h('button', { type: 'button', class: 'btn small', text: '?',
      'aria-label': `Help for ${p.title}`, 'aria-controls': help.id, 'aria-expanded': 'false',
      onClick() {
        help.hidden = !help.hidden;
        this.setAttribute('aria-expanded', String(!help.hidden));
      } });
    line.classList.toggle('codeforge-under', !!p.under);
    line.append(h('div', { class: 'row wrap' }, label, button), help);
    const fold = p.mod && h('details', {class:'tech'},
      h('summary', {text:p.key==='adapters'?'Advanced · Import, export and versions':'Advanced · Manual comparisons'}), body);
    if (fold) fold.addEventListener('toggle', () => {
      if (fold.open && p.key === 'benchmarks') benchmarks.refresh();
    });
    const more = p.key === 'benchmarks' && h('div', { class: 'codeforge-body', id: 'codeforge-tasks' }), extra = more && h('details', { class: 'tech', 'data-key': 'codeforge-tasks-fold' }, h('summary', { text: 'Real coding tasks · With and without code repair' }), more);
    if (more) tasks.init(more, l);
    boxes[p.key] = { line, label, body, fold, extra }; p.mod?.init(body, l);
    if (p.under) boxes[p.under].line.after(line); else root.append(h('div', { class: 'panel', 'data-key': `codeforge-panel-${p.key}` }, line, fold || body, extra || null));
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
  const panels = [];
  head.className = error ? 'note bad' : 'hint'; swap(head, error || (view ? `CodeForge ${view.version}` : 'Loading...'));
  for (const p of PARTS) {
    const { label, body } = boxes[p.key], on = !!view?.on[p.key], ready = !p.mod || p.mod.ready;
    const box = h('input', { type: 'checkbox', role: 'switch', id: `codeforge-on-${p.key}`, 'data-key': `codeforge-on-${p.key}`, checked: on, disabled: !view || (!ready && !on) || (p.under && !view.on[p.under]) });
    box.addEventListener('change', () => act(box, async () => {
      try { view = await api('/api/codeforge', { method: 'POST', body: { [p.key]: box.checked } }); toast(box.checked ? `${p.title} is on.` : `${p.title} is off.`); } finally { render(); }
    }));
    swap(label, box, h('strong', { text: p.title }), p.under && !view?.on[p.under] ? h('span', {class:'check-sub',text:'Requires Code repair'}) : null, ready ? null : h('span', { class: 'check-sub', text: 'This is not ready yet.' }));
    if (boxes[p.key].fold) boxes[p.key].fold.hidden = !on;
    if (boxes[p.key].extra) { boxes[p.key].extra.hidden = !on; if (view) tasks.show(on); }
    body.hidden = !ready || !p.mod; if (view && ready) panels.push(p.mod?.show(on));
  }
  void Promise.all(panels).then(benchmarks.focusPanel);
}
