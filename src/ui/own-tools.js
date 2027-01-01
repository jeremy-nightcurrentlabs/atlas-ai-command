// Your own tools: tools the owner makes, and drafts a brain suggested (which do nothing until approved).
import { h, swap, api, act, toast, modal, confirmBox, loadFailed } from './util.js';
import { icon } from './icons.js';
import { option } from './safety.js';
import { riskTag, spaceWords } from './approvals.js';
import { typingIn } from './people.js';

let root, live;
let view = null, error = '';
let spaces = [];              // workspaces, for the "program in a workspace" kind
let form = null;              // the tool being made or changed: { id?, ...fields }, kept while typing
let aside = null;             // a new tool that was being typed when another one was opened to change it
let editFrom = '';            // the tool as it was when it was opened to change it
let formError = '';
let making = false;           // the form is there only while it is wanted
const els = {};

const KINDS = [
  { key: 'instructions', name: 'Saved instructions', ico: 'file',
    sub: 'Words you write once, such as how you like a letter set out. The brain reads them when it needs them. Nothing leaves this PC.' },
  { key: 'web', name: 'A request to a web service', ico: 'upload',
    sub: 'Atlas asks one fixed address on the internet for something, such as the weather. Only what you put in the address is sent.' },
  { key: 'command', name: 'A program in a workspace', ico: 'terminal',
    sub: 'Atlas runs one program in one of your workspace folders, such as a script that tidies files.' },
];
const KIND_WORD = { instructions: 'Saved instructions', web: 'Request to a web service', command: 'Program in a workspace' };
const TYPES = [['text', 'Words'], ['number', 'A number'], ['yesno', 'Yes or no']];
const blank = () => ({ name: '', title: '', description: '', kind: 'instructions', params: [], everyone: false, text: '', method: 'GET', url: '', body: '', secretHeaderName: '', secret: '', dropSecret: false, workspaceId: '', program: '', args: '', nameTouched: false });
const slug = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
const spaceName = id => spaces.find(w => w.id === id)?.name || id;

export function init(el, l) {
  root = el; live = l;
  els.drafts = h('div', { id: 'own-drafts' });
  els.list = h('div', { class: 'panel flush', id: 'own-list' });
  els.form = h('div', { class: 'panel', id: 'own-form', hidden: true });
  // Escape puts the form away like Cancel, but asks before changes that were typed are lost.
  els.form.addEventListener('keydown', e => { if (e.key !== 'Escape' || e.isComposing) return; e.preventDefault(); mayLeave().then(ok => { if (ok && making) showForm(false); }); });
  els.open = h('button', { type: 'button', class: 'btn primary own-make', 'data-key': 'own-make', 'aria-expanded': 'false', 'aria-controls': 'own-form', hidden: true, onclick: () => showForm(!making) }, icon('plus', 16), h('span', { text: 'Make a tool' }));
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Your own tools' }), els.open,
      h('p', { class: 'lead', text: 'Make a tool for something you do often. A brain can then use it for you. A tool a brain suggests does nothing until you approve it here.' })),
    h('div', { class: 'stack' }, els.drafts, els.form, els.list));
  let seen = '';
  // The core says when the list changes (a brain suggested a tool, for example).
  live.on('state', st => { const k = JSON.stringify(st.parts?.ownTools ?? null) + (st.approvals || []).length; if (k !== seen) { seen = k; if (!root.hidden) load(); } });
  live.on('tool', u => { if (!root.hidden && u?.tool === 'suggest_tool') load(); });
  live.on('look', () => { if (view) render(); });
}

export function show() { if (!view) render(); load(); }

async function load() {
  try {
    view = await api('/api/own-tools', { noPin: true }); error = '';
    try { spaces = (await api('/api/workspaces', { noPin: true })).workspaces || []; } catch { spaces = []; }
  } catch (e) { error = e.message; }
  render();
}

function render() {
  if (!view) {
    swap(els.drafts);
    swap(els.list, error ? loadFailed(error, load, 'pad') : h('p', { class: 'working pad', text: 'Reading your tools...' }));
    els.form.hidden = els.open.hidden = true;
    return;
  }
  if (els.form.firstChild) keep();
  renderDrafts(); renderList();
  if (!making || !typingIn(els.form)) renderForm();
}

/** Opens the form for a new tool, or puts it away. What was typed for a new one stays until it is made. */
function showForm(on) {
  if (!on) { keep(); if (form?.id) form = null; }
  making = on; formError = '';
  renderList(); renderForm();
  if (on) { els.form.scrollIntoView({ block: 'nearest' }); els.form.querySelector('.option.on')?.focus({ preventScroll: true }); }
  else (els.open.hidden ? els.list : root).querySelector('[data-key="own-make"], [data-key="own-make-first"]')?.focus({ preventScroll: true });
}

// ---------------- exactly what a tool does ----------------

/** The lines that say exactly what a tool would send or run. Used for drafts and in the list. */
function exactly(t) {
  const row = (k, v, mono) => h('div', { class: 'own-what-row' }, h('span', { class: 'own-what-k', text: k }), h('span', { class: `own-what-v${mono ? ' mono' : ''}`, text: v }));
  const rows = [];
  if (t.kind === 'instructions') rows.push(row('It gives the brain these words', t.text || '', false));
  if (t.kind === 'web') {
    rows.push(row('It sends a request to', `${t.method || 'GET'} ${t.url || ''}`, true));
    if (t.body) rows.push(row('With this', t.body, true));
    if (t.secretHeaderName) rows.push(row('A key travels in', `${t.secretHeaderName}${t.hasSecret ? ' (a key is saved)' : ' (no key is saved yet)'}`, true));
  }
  if (t.kind === 'command') {
    rows.push(row('It runs this program', t.program || '', true));
    rows.push(row('Given', (t.args || []).length ? (t.args || []).join('\n') : 'nothing', true));
    rows.push(row('In the workspace', spaceName(t.workspaceId), false));
  }
  if ((t.params || []).length) rows.push(row('Details to fill in', t.params.map(p => `{${p.name}}${p.required ? ' (always needed)' : ''}${p.description ? ': ' + p.description : ''}`).join('\n'), false));
  return h('div', { class: 'own-what' }, rows);
}

// ---------------- suggested by a brain ----------------

function renderDrafts() {
  const drafts = view.tools.filter(t => t.state === 'draft');
  els.drafts.hidden = !drafts.length;
  swap(els.drafts, drafts.map(t => {
    const approve = h('button', { type: 'button', class: `btn${drafts.length === 1 && !making ? ' primary' : ''}`, 'data-key': 'own-approve-' + t.id }, icon('check', 16), h('span', { text: 'Approve' }));
    approve.addEventListener('click', async () => {
      if (t.kind !== 'instructions' && !(await confirmBox(`Approve "${t.title}"?`, [t.kind === 'web' ? 'Brains will be able to send this request to the internet. Atlas still asks you before each use.' : 'Brains will be able to run this program on this PC. Atlas still asks you before each use.', 'Read the lines above once more. You can switch the tool off or remove it at any time.'], 'Yes, approve it', false))) return;
      act(approve, async () => { await api(`/api/own-tools/${t.id}/approve`, { method: 'POST' }); toast(`"${t.title}" is now one of your tools.`); await load(); });
    });
    const del = h('button', { type: 'button', class: 'btn quiet-danger', 'data-key': 'own-delete-' + t.id }, icon('remove', 16), h('span', { text: 'Delete' }));
    del.addEventListener('click', async () => {
      if (!(await confirmBox('Delete this?', t.title, 'Delete it'))) return;
      act(del, async () => { await api(`/api/own-tools/${t.id}`, { method: 'DELETE' }); toast('The suggestion is deleted.'); await load(); });
    });
    return h('section', { class: 'panel own-draft', 'aria-label': `Suggested tool: ${t.title}` },
      h('div', { class: 'own-draft-kicker' }, icon('hand', 16), h('span', { text: 'Atlas suggested a tool' })),
      h('h2', { class: 'own-title', text: t.title }),
      h('p', { class: 'own-desc', text: t.description }),
      h('div', { class: 'tool-tags' }, h('span', { class: 'tag', text: KIND_WORD[t.kind] }), riskTag(t.risk),
              t.kind === 'command' ? h('span', { class: 'tag ask-tag', text: 'Always asks first' }) : null, t.suggestedBy ? h('span', { class: 'own-from', text: `Suggested from ${spaceWords(t.suggestedBy)}` }) : null),
      h('p', { class: 'own-exact-label', text: 'Exactly what it would do:' }),
      exactly(t),
      h('p', { class: 'hint', text: 'It does nothing and no brain can use it unless you press Approve.' }),
      h('div', { class: 'row wrap end' }, del, approve));
  }));
}

// ---------------- the list ----------------

function renderList() {
  const tools = view.tools.filter(t => t.state !== 'draft');
  const detailed = window.atlasLook.view() === 'detailed';
  els.open.hidden = !tools.length && !making;
  els.open.setAttribute('aria-expanded', making ? 'true' : 'false');
  els.open.classList.toggle('primary', !making && view.tools.length === tools.length);
  els.list.hidden = !tools.length && making;
  swap(els.list,
    tools.length ? h('ul', { class: 'own-rows' }, tools.map(t => {
      const sw = (to, word) => {
        const now = (t.state === 'on') === to;
        const b = h('button', { type: 'button', class: `seg-btn${now ? ' on' : ''}`, 'aria-pressed': now ? 'true' : 'false', 'data-key': `own-${t.id}-${to ? 'on' : 'off'}`, text: word });
        b.addEventListener('click', () => { if (!now) act(b, async () => { await api(`/api/own-tools/${t.id}`, { method: 'PATCH', body: { state: to ? 'on' : 'off' } }); toast(to ? `"${t.title}" is on.` : `"${t.title}" is off. No brain can use it.`); await load(); }); });
        return b;
      };
      const tryBtn = h('button', { type: 'button', class: 'btn small', 'data-key': 'own-try-' + t.id, onclick: () => tryTool(t) }, icon('try', 15), h('span', { text: 'Try it' }));
      const edit = h('button', { type: 'button', class: 'btn small', 'data-key': 'own-edit-' + t.id, onclick: () => startEdit(t) }, icon('pencil', 15), h('span', { text: 'Change' }));
      const rm = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'own-remove-' + t.id }, icon('remove', 15), h('span', { text: 'Remove' }));
      rm.addEventListener('click', async () => {
        if (!(await confirmBox(`Remove "${t.title}"?`, ['The tool is deleted and no brain can use it any more.', t.hasSecret ? 'Its saved key is deleted too.' : 'You can make it again at any time.'], 'Remove it'))) return;
        act(rm, async () => { await api(`/api/own-tools/${t.id}`, { method: 'DELETE' }); if (form?.id === t.id) { form = null; making = false; } toast(`Removed "${t.title}".`); await load(); });
      });
      return h('li', { class: `own-row${t.state === 'off' ? ' is-off' : ''}` },
        h('div', { class: 'own-row-top' },
          h('div', { class: 'grow' },
            h('div', { class: 'tool-title' }, h('span', { class: 'strong', text: t.title }), h('span', { class: 'tool-name detail-only', text: t.toolName })),
            h('div', { class: 'row-sub', text: t.description }),
            h('div', { class: 'tool-tags' }, h('span', { class: 'tag', text: KIND_WORD[t.kind] }), riskTag(t.risk),
              t.everyone && t.kind !== 'command' ? h('span', { class: 'tag people-tag' }, icon('people', 14), h('span', { text: 'Also for people you invited' })) : null,
              t.hasSecret ? h('span', { class: 'tag' }, icon('key', 14), h('span', { text: 'A key is saved' })) : null)),
          h('div', { class: 'seg-buttons on-off', role: 'group', 'aria-label': `${t.title} on or off` }, sw(true, 'On'), sw(false, 'Off'))),
        detailed ? exactly(t) : null,
        t.kind === 'command' ? trustBox(t) : null,
        h('div', { class: 'row wrap own-row-acts' }, tryBtn, edit, rm));
    })) : h('div', { class: 'own-empty' }, h('p', { text: 'You have not made a tool yet. It can be saved instructions, a request to a web service, or a program in a workspace.' }),
      h('button', { type: 'button', class: `btn${view.tools.length ? '' : ' primary'}`, 'data-key': 'own-make-first', onclick: () => showForm(true) }, icon('plus', 16), h('span', { text: 'Make a tool' }))));
}

// A program tool asks every time unless the owner says they trust it. Trust only makes "Allow" possible on the Tools tab.
function trustBox(t) {
  const on = t.trusted === true;
  const box = h('input', { type: 'checkbox', id: 'own-trust-' + t.id, 'data-key': 'own-trust-' + t.id, checked: on });
  box.addEventListener('change', async () => {
    const to = box.checked;
    if (to && !(await confirmBox(`Trust "${t.title}"?`, ['You will then be able to set this tool to Allow on the Tools tab, so it runs a program on this PC without asking you.', 'A brain fills in the blanks. Text it read on a web page or in a file could steer what it puts there.', 'If you change what the tool runs, the trust is taken away again.'], 'Yes, I trust it'))) { box.checked = false; return; }
    try {
      await api(`/api/own-tools/${t.id}`, { method: 'PATCH', body: { trusted: to }, pinFor: to ? `mark "${t.title}" as trusted` : `stop trusting "${t.title}"` });
      toast(to ? `Saved: "${t.title}" is trusted. It still asks first until you set it to Allow on the Tools tab.` : `Saved: "${t.title}" asks every time again.`);
    } catch (e) { if (!e.cancelled) toast(e.message, true); }
    await load();
  });
  return h('div', { class: 'own-trust' },
    h('p', { class: 'own-trust-state' }, h('span', { class: `pill ${on ? 'pause' : 'go'}`, text: on ? 'Trusted: may run without asking when set to Allow' : 'Asks every time' }),
      on ? h('a', { class: 'linkish', href: '#/tools', 'data-key': 'own-trust-tools-' + t.id, text: 'Choose Ask first or Allow on the Tools tab' }) : null),
    h('label', { class: 'check-line', for: 'own-trust-' + t.id }, box, h('span', {}, 'I trust this tool. It may be set to run without asking.',
      h('span', { class: 'check-sub' }, 'Take care: a brain fills in the blanks. Text it read on a web page or in a file could steer what it puts there.'))));
}

// ---------------- trying a tool ----------------

function tryTool(t) {
  const inputs = (t.params || []).map(p => {
    const id = 'try-' + p.name;
    const input = p.type === 'yesno' ? h('select', { id }, h('option', { value: '', text: p.required ? 'Choose' : 'Leave empty' }), h('option', { value: 'yes', text: 'Yes' }), h('option', { value: 'no', text: 'No' }))
      : h('input', { id, type: p.type === 'number' ? 'number' : 'text', step: 'any' });
    return { p, input, el: h('div', { class: 'field' }, h('label', { for: id, text: `${p.name}${p.required ? '' : ' (optional)'}` }), input, p.description ? h('span', { class: 'hint', text: p.description }) : null) };
  });
  return modal(done => {
    const out = h('div', { class: 'own-try-out', 'aria-live': 'polite' });
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'own-try-go' }, icon('try', 16), h('span', { text: 'Try it now' }));
    const f = h('form', { class: 'own-try' },
      h('h2', { id: 'dialog-title', text: `Try "${t.title}"` }),
      h('p', { text: t.kind === 'web' ? 'This sends the real request to the service, once.' : t.kind === 'command' ? 'This runs the real program on this PC, once.' : 'This shows what a brain would be given.' }),
      inputs.length ? inputs.map(i => i.el) : h('p', { class: 'hint', text: 'This tool has no details to fill in.' }),
      out,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Close' }), go));
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const args = {};
      for (const { p, input } of inputs) {
        const v = input.value;
        if (v === '') continue;
        args[p.name] = p.type === 'number' ? Number(v) : p.type === 'yesno' ? v === 'yes' : v;
      }
      go.disabled = true;
      swap(out, h('p', { class: 'working', text: 'Trying it...' }));
      try {
        const r = await api(`/api/own-tools/${t.id}/try`, { method: 'POST', body: { args } });
        swap(out, h('p', { class: `own-try-verdict ${r.ok ? 'ok' : 'bad'}` }, icon(r.ok ? 'check' : 'warn', 17), h('span', { text: r.ok ? 'It worked. This is what a brain would get back:' : 'It did not work:' })),
          h('pre', { class: 'own-try-text', tabindex: '0', text: r.text || '(nothing)' }));
      } catch (err) { swap(out, h('p', { class: 'own-try-verdict bad' }, icon('warn', 17), h('span', { text: err.message }))); }
      go.disabled = false;
    });
    return f;
  }, { calm: true, keeps: true });
}

// ---------------- the form: make one, or change one ----------------

/** Changes to a tool that were typed and not saved are not put away without a question. What is typed for a new tool is kept anyway. */
async function mayLeave() {
  if (!form?.id) return true;
  if (els.form.firstChild) keep();
  return JSON.stringify(body()) === editFrom || confirmBox('Leave unsaved changes?', `What you changed in "${form.title}" is not saved.`, 'Leave without saving', true, 'Keep typing');
}
async function startEdit(t) {
  if (making && form?.id === t.id) { els.form.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); els.form.querySelector('#own-title')?.focus({ preventScroll: true }); return; }
  if (!(await mayLeave())) return;
  if (form && !form.id) { if (els.form.firstChild) keep(); aside = form; }
  form = { ...blank(), ...t, args: (t.args || []).join('\n'), params: (t.params || []).map(p => ({ ...p })), secret: '', dropSecret: false, nameTouched: true };
  formError = ''; making = true;
  renderList(); renderForm();
  keep(); editFrom = JSON.stringify(body());
  els.form.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  els.form.querySelector('#own-title')?.focus({ preventScroll: true });
}

/** Reads what is typed into `form`, so a redraw never loses it. */
function keep() {
  if (!form) return;
  const q = id => els.form.querySelector('#' + id);
  for (const k of ['title', 'name', 'description', 'text', 'url', 'body', 'secretHeaderName', 'secret', 'program', 'args']) { const el = q('own-' + k); if (el) form[k] = el.value; }
  const m = q('own-method'); if (m) form.method = m.value;
  const w = q('own-workspace'); if (w) form.workspaceId = w.value;
  const ev = q('own-everyone'); if (ev) form.everyone = ev.checked;
  const ds = q('own-drop-secret'); if (ds) form.dropSecret = ds.checked;
  form.params = [...els.form.querySelectorAll('.own-param')].map(row => ({
    name: row.querySelector('.own-param-name').value, description: row.querySelector('.own-param-desc').value,
    type: row.querySelector('.own-param-type').value, required: row.querySelector('.own-param-req').checked }));
}

function body() {
  const f = form;
  const b = { name: f.name.trim(), title: f.title, description: f.description, kind: f.kind, everyone: f.kind === 'command' ? false : !!f.everyone,
    params: f.params.filter(p => p.name.trim()).map(p => ({ name: p.name.trim(), description: p.description, type: p.type, required: !!p.required })) };
  if (f.kind === 'instructions') b.text = f.text;
  if (f.kind === 'web') {
    b.method = f.method; b.url = f.url.trim();
    if (f.method === 'POST') b.body = f.body;
    b.secretHeaderName = f.secretHeaderName.trim();
    if (f.secret) b.secret = f.secret; else if (f.dropSecret) b.secret = null;
  }
  if (f.kind === 'command') { b.workspaceId = f.workspaceId; b.program = f.program; b.args = f.args.split('\n').map(a => a.replace(/\r$/, '')).filter(a => a !== ''); }
  return b;
}

async function save(btn) {
  keep();
  formError = '';
  if (!form.title.trim()) formError = 'Give the tool a title: a few plain words, such as "Weather for my town".';
  else if (!form.description.trim()) formError = 'Say in a sentence what a brain should use the tool for.';
  if (formError) { renderForm(); return; }
  if (!conn()) return;
  btn.disabled = true;
  try {
    const saved = form.id ? await api(`/api/own-tools/${form.id}`, { method: 'PATCH', body: body() }) : await api('/api/own-tools', { method: 'POST', body: body() });
    const lost = !!form.id && view?.tools?.find(x => x.id === form.id)?.trusted === true && saved?.trusted !== true;
    toast(lost ? `Saved your changes to "${saved?.title || form.title}". What it runs changed, so it is no longer trusted and asks every time again.` : form.id ? `Saved your changes to "${saved?.title || form.title}".` : `"${saved?.title || form.title}" is made and switched on.`, lost);
    form = null; making = false;
    await load();
    els.open.focus({ preventScroll: true });
  } catch (e) {
    // The core's own sentence says what is wrong. Everything typed stays where it is.
    formError = e.cancelled ? 'Nothing was saved, because the PIN was not entered. What you typed is still here.' : e.message;
    renderForm();
  }
  btn.disabled = false;
}
const conn = () => { if (live.connected) return true; toast('Atlas is not answering, so this cannot be done right now.', true); return false; };

function renderForm() {
  els.form.hidden = !making;
  if (!making) { swap(els.form); return; }
  if (!form) { form = aside ?? blank(); aside = null; }
  const f = form;
  const editing = !!f.id;
  const detailed = window.atlasLook.view() === 'detailed';
  const field = (id, label, input, hint) => h('div', { class: 'field' }, h('label', { for: id, text: label }), input, hint ? h('span', { class: 'hint', text: hint }) : null);
  const text = (k, attrs = {}) => h('input', { id: 'own-' + k, type: 'text', value: f[k] || '', 'data-key': 'own-' + k, autocomplete: 'off', spellcheck: 'false', ...attrs });
  const area = (k, rows, attrs = {}) => h('textarea', { id: 'own-' + k, rows, value: f[k] || '', 'data-key': 'own-' + k, spellcheck: 'false', ...attrs });

  const title = text('title', { maxlength: 80, spellcheck: 'true', placeholder: 'For example: Weather for my town' });
  const name = text('name', { maxlength: 40, placeholder: 'weather_for_my_town' });
  title.addEventListener('input', () => { if (!f.nameTouched) name.value = slug(title.value); });
  name.addEventListener('input', () => { f.nameTouched = true; });

  const kinds = h('div', { class: 'options own-kinds', role: 'radiogroup', 'aria-label': 'What kind of tool' }, KINDS.map(k => {
    const noCommands = k.key === 'command' && !view.commands;
    const o = option(f.kind === k.key, k.name, noCommands ? 'Running programs is not available in this copy of Atlas.' : k.sub, '', 'own-kind-' + k.key, () => { keep(); form.kind = k.key; formError = ''; renderForm(); });
    if (noCommands || (editing && f.kind !== k.key)) o.disabled = true;
    return o;
  }));

  const params = h('div', { class: 'own-params' }, f.params.map((p, i) => h('div', { class: 'own-param' },
    h('div', { class: 'field' }, h('label', { for: `own-p-name-${i}`, text: 'Short name' }), h('input', { id: `own-p-name-${i}`, 'data-key': `own-p-name-${i}`, class: 'own-param-name', type: 'text', value: p.name, maxlength: 30, placeholder: 'town', spellcheck: 'false' })),
    h('div', { class: 'field grow' }, h('label', { for: `own-p-desc-${i}`, text: 'What it is' }), h('input', { id: `own-p-desc-${i}`, 'data-key': `own-p-desc-${i}`, class: 'own-param-desc', type: 'text', value: p.description || '', maxlength: 300, placeholder: 'The name of the town' })),
    h('div', { class: 'field' }, h('label', { for: `own-p-type-${i}`, text: 'Kind' }), h('select', { id: `own-p-type-${i}`, class: 'own-param-type' }, TYPES.map(([v, w]) => h('option', { value: v, selected: (p.type || 'text') === v, text: w })))),
    h('label', { class: 'check-line own-param-need' }, h('input', { type: 'checkbox', class: 'own-param-req', checked: !!p.required }), h('span', { text: 'Always needed' })),
    h('button', { type: 'button', class: 'btn small quiet-danger', onclick: () => { keep(); form.params.splice(i, 1); renderForm(); els.form.querySelector('[data-key="own-add-param"]').focus({ preventScroll: true }); } }, icon('remove', 15), h('span', { text: 'Take out' })))));
  const addParam = h('button', { type: 'button', class: 'btn small', 'data-key': 'own-add-param', disabled: f.params.length >= 12, onclick: () => { keep(); form.params.push({ name: '', description: '', type: 'text', required: false }); renderForm(); els.form.querySelector(`#own-p-name-${form.params.length - 1}`).focus(); } }, icon('plus', 15), h('span', { text: 'Add a detail' }));

  let kindFields;
  if (f.kind === 'instructions') {
    kindFields = field('own-text', 'The instructions', area('text', 6, { spellcheck: 'true', placeholder: 'For example: Start with "Dear ...". Keep it to one page. End with my name and telephone number.' }), 'A detail written as {name} is filled in each time the tool is used.');
  } else if (f.kind === 'web') {
    const method = h('select', { id: 'own-method', 'data-key': 'own-method', onchange: () => { keep(); renderForm(); } }, [['GET', 'Ask for something (GET)'], ['POST', 'Send something (POST)']].map(([v, w]) => h('option', { value: v, selected: f.method === v, text: w })));
    const techOpen = form.techOpen ?? (window.atlasLook?.view() === 'detailed' || f.method === 'POST' || !!f.secretHeaderName || !!f.hasSecret);
    const tech = h('details', { class: 'own-tech', open: techOpen ? '' : null }, h('summary', {}, h('span', { class: 'closed', text: 'Show the technical details (kind of request, a key)' }), h('span', { class: 'opened', text: 'Hide the technical details' })));
    tech.addEventListener('toggle', () => { if (form) form.techOpen = tech.open; });
    kindFields = [
      h('p', { class: 'note' }, icon('upload', 18), h('span', { text: 'Each use sends this request over the internet. Atlas asks you before every use unless you choose otherwise on the Tools tab, and your Safety choice of where work may go still applies.' })),
      field('own-url', 'The address', text('url', { placeholder: 'https://example.com/weather?town={town}', inputmode: 'url' }), 'The name of the service must be fixed. A {detail} may only come after it: in the path or after the question mark.'),
      tech,
    ];
    tech.append(...[
      field('own-method', 'What the request does', method),
      f.method === 'POST' ? field('own-body', 'What is sent (optional)', area('body', 4, { placeholder: '{ "town": "{town}" }' }), 'JSON text. Put each {detail} that is words inside "quotes".') : null,
      h('div', { class: 'own-two' },
        field('own-secretHeaderName', 'If the service needs a key: the name of the header that carries it (optional)', text('secretHeaderName', { maxlength: 64, placeholder: 'X-Api-Key' })),
        field('own-secret', f.hasSecret ? 'A key is saved. Type a new one only to replace it' : 'The key (optional)', h('input', { id: 'own-secret', type: 'password', value: f.secret || '', autocomplete: 'off', spellcheck: 'false', maxlength: 4000, 'data-key': 'own-secret' }), 'Once saved, the key is never shown again, here or anywhere else.')),
      f.hasSecret ? h('label', { class: 'check-line' }, h('input', { type: 'checkbox', id: 'own-drop-secret', checked: !!f.dropSecret }), h('span', { text: 'Delete the saved key' })) : null,
    ].filter(Boolean));
  } else {
    const usable = spaces;
    if (!f.workspaceId && usable.length) f.workspaceId = usable[0].id;
    kindFields = [
      h('p', { class: 'note warn' }, icon('terminal', 18), h('span', { text: 'A program can do anything you can do on this PC. The workspace must allow commands: you switch that on in the workspace itself.' })),
      usable.length
        ? field('own-workspace', 'The workspace it runs in', h('select', { id: 'own-workspace', 'data-key': 'own-workspace' }, usable.map(w => h('option', { value: w.id, selected: w.id === f.workspaceId, text: w.name }))))
        : h('p', { class: 'note' }, icon('info', 18), h('span', {}, 'You have no workspace yet. ', h('a', { href: '#/workspace', text: 'Add a folder on the Workspace screen first.' }))),
      field('own-program', 'The program', text('program', { maxlength: 300, placeholder: 'node' }), 'Only its name or full path. What it is given goes below.'),
      field('own-args', 'What it is given, one per line', area('args', 4, { placeholder: 'tidy.js\n{folder}' }), 'Each line is handed to the program as one piece. A {detail} is filled in each time.'),
    ];
  }

  const saveBtn = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'own-save' }, icon(editing ? 'save' : 'plus', 17), h('span', { text: editing ? 'Save the changes' : 'Make this tool' }));
  const cancel = h('button', { type: 'button', class: 'btn', 'data-key': 'own-cancel', onclick: () => showForm(false), text: 'Cancel' });
  const formEl = h('form', { class: 'own-form', novalidate: '' },
    h('div', { class: 'panel-head' }, h('h2', { text: editing ? `Change "${f.title}"` : 'Make a tool' })),
    h('p', { class: 'own-step', text: '1. What kind of tool is it?' }),
    kinds,
    editing ? h('p', { class: 'hint', text: 'The kind of a tool cannot be changed. Make a new tool for another kind.' }) : null,
    h('p', { class: 'own-step', text: '2. Say what it is' }),
    h('div', { class: 'own-two' },
      field('own-title', 'Title', title, 'A few plain words. You see this when Atlas asks to use it.'),
      h('div', { class: detailed ? '' : 'own-name-simple' }, field('own-name', 'Name for brains', name, 'Lower case letters, digits and underscores. It is filled in from the title.'))),
    field('own-description', 'What should a brain use it for?', area('description', 2, { spellcheck: 'true', maxlength: 1000, placeholder: 'For example: Use this when I ask what the weather will be.' })),
    h('p', { class: 'own-step', text: '3. Details to fill in each time (optional)' }),
    h('p', { class: 'hint own-step-hint', text: `A detail is something that changes from one use to the next, such as the name of a town. Write it as {town} below. Up to 12. You have ${f.params.length}.` }),
    params, addParam,
    h('p', { class: 'own-step', text: `4. ${f.kind === 'instructions' ? 'The words' : f.kind === 'web' ? 'The request' : 'The program'}` }),
    kindFields,
    f.kind === 'command'
      ? h('p', { class: 'hint own-always', 'data-key': 'own-always' }, icon('hand', 16), h('span', { text: ' A tool that runs a program is only for you, and Atlas asks you every time before it runs, unless you later mark it as trusted in the list above. Changing what it runs takes that trust away.' }))
      : h('label', { class: 'check-line own-everyone' }, h('input', { type: 'checkbox', id: 'own-everyone', checked: !!f.everyone }), h('span', { text: 'People I invite may use this tool too' })),
    formError ? h('p', { class: 'note bad own-error', role: 'alert' }, icon('warn', 18), h('span', { text: formError })) : null,
    h('div', { class: 'row end wrap' }, cancel, saveBtn));
  formEl.addEventListener('submit', e => { e.preventDefault(); save(saveBtn); });
  swap(els.form, formEl);
}
