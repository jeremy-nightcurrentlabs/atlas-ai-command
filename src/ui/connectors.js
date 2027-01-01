// Connectors: links from Atlas to other services and tools. Nothing is connected until the owner
// adds it, and adding always shows what will leave this computer first.
import { h, swap, api, act, toast, confirmBox, modal, pinField, plural, loadFailed } from './util.js';
import { need, refusal } from './page-settings.js';
import { icon } from './icons.js';
import { signInPart, signInFlow } from './connector-signin.js';
import * as apps from './apps.js';

let root, live, els = {};
let view = null, error = '', lastCount = -1;
const checked = new Map();     // connector id -> { ok, text } from the last "Check it works"
const openTools = new Map();   // connector id -> whether the person opened or closed "What it can do"
const busy = new Set();        // connector ids being checked right now
const opened = new Map();      // connector id -> whether the person folded its row open or closed
let query = '', kind = '';     // what the list of connectors to add is narrowed to

const OFF_WORDS = 'Connectors are off';
export const MEMORY_LINE = 'Each connector you switch on takes some of a model\'s memory. On small models, switch on only the ones you use.';
export const HONEST = 'A brain can use a connector you have switched on, when tools are allowed. On the Tools screen you choose whether Atlas asks you first.';

export function init(el, l) {
  root = el; live = l;
  els.off = h('div', { id: 'cn-off', hidden: true });
  els.mine = h('section', { class: 'panel flush', id: 'cn-mine', 'aria-label': 'Your connectors', hidden: true });
  els.list = h('section', { class: 'panel', id: 'cn-list', 'aria-labelledby': 'cn-list-title' });
  els.own = h('div', { class: 'panel detail-only', id: 'cn-own' });
  els.search = h('input', { type: 'search', id: 'cn-search', 'data-key': 'cn-search', autocomplete: 'off', spellcheck: 'false', placeholder: 'Search by name or what it does', 'aria-label': 'Search by name or what it does' });
  els.search.addEventListener('input', () => { query = els.search.value.trim(); renderCan(); });
  els.count = h('span', { class: 'sr-only', role: 'status' });
  els.chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Show connectors for' });
  els.can = h('div', {});
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Connectors' }),
      h('p', { class: 'lead', text: 'Connectors let Atlas use other services and tools. Nothing is connected until you add it.' })),
    h('div', { class: 'stack' }, els.off, els.mine, els.list, els.own, els.apps = h('section', { class: 'panel', id: 'cn-apps', 'aria-labelledby': 'cn-apps-title' }),
      h('div', { class: 'cn-honests' },
        h('p', { class: 'tools-honest' }, icon('info', 16), h('span', { text: HONEST })),
        h('p', { class: 'tools-honest', 'data-key': 'cn-memory-line' }, icon('chip', 16), h('span', { text: MEMORY_LINE })))));
  apps.init(els.apps);
  live.on('state', st => {
    apps.hear(st, root.hidden);
    if (root.hidden || !st) return;
    if (typeof st.connectors === 'number' && st.connectors !== lastCount) load();
  });
  live.on('look', () => { if (view && !root.hidden) render(); });
  live.on('safety', () => { if (view && !root.hidden && live.safety?.settings && live.safety.settings.connectors !== view.allowed) load(); });
}

export function show() { if (!view) render(); load(); apps.load(); }

async function load() {
  try { view = await api('/api/connectors'); error = ''; lastCount = live.state?.connectors ?? lastCount; }
  catch (e) { error = e.message || 'Atlas is not answering, so the connectors could not be read.'; }
  render();
}

/** One connector as the core sees it now, after a change. */
const fresh = id => (view?.connectors || []).find(c => c.id === id);

function render() {
  if (!view) {
    swap(els.list, error ? loadFailed(error, load) : h('p', { class: 'working', text: 'Reading the list of connectors...' }));
    els.own.hidden = els.off.hidden = els.mine.hidden = true;
    return;
  }
  els.off.hidden = view.allowed;
  if (!view.allowed) swap(els.off, need('connectors', 'You can read the list, but nothing can be added, changed or used until connectors are allowed again.', { title: 'Connectors are off.', then: load }));
  const mine = view.connectors.filter(c => c.added);
  els.mine.hidden = !mine.length;
  swap(els.mine, h('ul', { class: 'fold-list' }, mine.map(mineRow)));
  const cats = (view.categories || []).filter(cat => view.connectors.some(c => !c.added && c.category === cat));
  if (kind && !cats.includes(kind)) kind = '';
  const chip = (id, label) => h('button', { type: 'button', class: `chip${kind === id ? ' on' : ''}`, 'aria-pressed': kind === id ? 'true' : 'false', 'data-key': 'cn-kind-' + (id || 'all'), text: label, onclick: () => { kind = id; render(); } });
  // The box to search in stays the same one, so typing is never cut off when the list is drawn again.
  if (!els.list.contains(els.search)) swap(els.list,
    h('div', { class: 'cn-find' }, h('h2', { class: 'question', id: 'cn-list-title', text: 'Add a connector' }), els.chips, els.search), els.count, els.can);
  swap(els.chips, chip('', 'Everything'), cats.map(cat => chip(cat, cat)));
  renderCan();
  els.own.hidden = false;
  renderOwn();
}

/** What can be added, narrowed to the kind and the words the person chose. */
function renderCan() {
  const words = query.toLowerCase();
  const list = view.connectors.filter(c => !c.added && (!kind || c.category === kind) && (!words || `${c.name} ${c.maker} ${c.what} ${c.category}`.toLowerCase().includes(words)));
  const order = view.categories || [];
  list.sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category));
  // Email is no connector, but many people look for it here.
  const mail = words.length > 2 && ['gmail', 'email', 'e-mail', 'mailbox', 'inbox', 'imap', 'outlook', 'icloud'].some(w => w.startsWith(words) || words.includes(w));
  swap(els.can, mail ? h('p', { class: 'note' }, icon('mail', 18), h('span', {}, 'Your email has a place of its own. ', h('a', { href: '#/tools/email', 'data-key': 'cn-to-email', text: 'Go to Email' }))) : null,
    list.length ? h('ul', { class: 'cn-items' }, list.map(card)) : mail ? null
    : h('p', { class: 'empty', text: query ? `Nothing found for "${query}".` : 'Everything here is added.' }));
  if (words || kind) els.count.textContent = plural(list.length, 'connector');
}

function stateOf(c) {
  if (!c.added) return ['grey', null, 'Not added'];
  if (c.problem) return ['pause', 'warn', 'Needs attention'];
  if (!c.enabled) return ['grey', null, 'Off'];
  if (c.signIn === 'account' && !c.signedIn) return ['pause', 'warn', 'Sign-in needed'];
  return ['go', 'check', 'On'];
}

export const whereLine = c => (c.kind === 'local' ? 'Where it runs: this PC' : `Goes to: ${c.where}`);

/** Where it goes. The address itself is a Detailed matter; Simple says in words that it goes out. */
const wherePart = c => h('span', { class: 'cn-where' }, icon(c.kind === 'local' ? 'lock' : 'send', 14), c.kind === 'local' ? h('span', { text: whereLine(c) })
  : [h('span', { class: 'detail-only', text: whereLine(c) }), h('span', { class: 'simple-only', text: 'Goes to: a service on the internet' })]);
const notListed = c => (c.trusted ? null : h('span', { class: 'tag plain warn', text: 'Not from the trusted list' }));
/** No connector brings a picture of its own, so each gets the first letter of its name, in a color that stays the same. */
const picture = c => h('span', { class: 'cn-ico cn-letter', 'aria-hidden': 'true', translate: 'no', style: { color: `var(--data-${[...c.name].reduce((n, x) => (n * 31 + x.codePointAt(0)) % 997, 7) % 8 + 1})` } }, [...c.name.replace(/^[^\p{L}\p{N}]+/u, '')][0]?.toUpperCase() ?? '?');

/** One connector that can be added. */
function card(c) {
  const off = !view.allowed;
  const add = c.available ? h('button', { type: 'button', class: 'btn small', 'data-key': 'add-' + c.id, disabled: off, title: off ? OFF_WORDS : null }, icon('plus', 15), h('span', { text: 'Add' }), h('span', { class: 'sr-only', text: ` ${c.name}` })) : null;
  add?.addEventListener('click', () => addFlow(c, add));
  const needs = c.signIn === 'key' ? 'Needs a code you copy from that website' : c.signIn === 'account' ? (c.register ? 'Needs your account there, and a one-time registration' : 'Needs your account there') : c.needs === 'workspaces' ? 'Works in workspaces you choose' : '';
  return h('li', { class: `cn-item${c.available ? '' : ' dim'}`, 'data-id': c.id }, picture(c),
    h('div', { class: 'grow' },
      h('div', { class: 'cn-title' }, h('h3', { class: 'cn-name', text: c.name }), h('span', { class: 'cn-maker', text: c.trusted ? `by ${c.maker}` : c.maker }), notListed(c)),
      h('p', { class: 'cn-what', text: c.what }),
      h('p', { class: 'cn-meta' }, wherePart(c), needs ? h('span', { text: needs }) : null),
      c.available ? null : h('p', { class: 'cn-why' }, icon('info', 15), h('span', { text: c.unavailableWhy || 'This one cannot be added on this PC yet.' }))),
    add);
}

/** One connector you added: how it stands and its switch, with everything else one press away. */
function mineRow(c) {
  const [tone, ico, word] = stateOf(c), id = 'cn-fold-' + c.id;
  // Something that needs the person is not left folded away, unless they fold it.
  const open = opened.get(c.id) ?? !!(c.problem || (c.enabled && c.signIn === 'account' && !c.signedIn) || checked.has(c.id));
  const fold = h('div', { class: 'fold-part cn-part', id, hidden: !open });
  if (open) swap(fold, addedPart(c));
  const head = h('button', { type: 'button', class: 'fold-open', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': id, 'data-key': 'cn-open-' + c.id }, icon('down', 16), picture(c),
    h('span', { class: 'fold-text' },
      h('span', { class: 'fold-name' }, h('span', { class: 'strong', text: c.name }), h('span', { class: 'fold-count', text: c.trusted ? `by ${c.maker}` : c.maker }),
        word === 'On' || word === 'Off' ? null : h('span', { class: `pill ${tone}` }, ico ? icon(ico, 14) : null, word), notListed(c)),
      h('span', { class: 'fold-sub', text: c.what })));
  head.addEventListener('click', () => { opened.set(c.id, !open); render(); });
  return h('li', { class: `fold-row${c.enabled ? '' : ' is-off'}`, 'data-id': c.id }, h('div', { class: 'fold-head' }, head, onOff(c)), fold);
}

function onOff(c) {
  const off = !view.allowed;
  const sw = (to, label) => {
    const b = h('button', { type: 'button', class: `seg-btn${c.enabled === to ? ' on' : ''}`, 'aria-pressed': c.enabled === to ? 'true' : 'false', 'data-key': `sw-${c.id}-${to ? 'on' : 'off'}`, disabled: off, text: label });
    b.addEventListener('click', async () => { if (c.enabled !== to) await act(b, async () => {
      await api(`/api/connectors/${c.id}`, { method: 'PATCH', body: { enabled: to } });
      checked.delete(c.id);
      toast(to ? `"${c.name}" is on.` : `"${c.name}" is off. It is not used until you turn it on again.`);
      await load();
    });
    if (document.activeElement === document.body) els.mine.querySelector(`[data-key="${CSS.escape(b.dataset.key)}"]`)?.focus({ preventScroll: true }); });
    return b;
  };
  return h('div', { class: 'seg-buttons on-off', role: 'group', 'aria-label': `${c.name} on or off` }, sw(true, 'On'), sw(false, 'Off'));
}

function addedPart(c) {
  const off = !view.allowed;
  const detailed = window.atlasLook.view() === 'detailed';
  const ask = h('input', { type: 'checkbox', id: 'ask-' + c.id, 'data-key': 'ask-' + c.id, disabled: off });
  ask.checked = c.ask !== false;
  ask.addEventListener('change', () => act(ask, async () => {
    try { await api(`/api/connectors/${c.id}`, { method: 'PATCH', body: { ask: ask.checked } }); toast(ask.checked ? 'Saved: Atlas asks you each time.' : 'Saved: Atlas does not ask each time.'); }
    catch (e) { ask.checked = !ask.checked; throw e; }
    await load();
  }));
  const check = h('button', { type: 'button', class: 'btn small', 'data-key': 'check-' + c.id, disabled: off || !c.enabled || busy.has(c.id) || (c.signIn === 'account' && !c.signedIn) },
    busy.has(c.id) ? h('span', { class: 'working', text: 'Checking...' }) : [icon('refresh', 16), h('span', { text: 'Check it works' })]);
  check.addEventListener('click', () => checkNow(c));
  const remove = h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'remove-' + c.id, disabled: off }, icon('remove', 16), h('span', { text: 'Remove' }));
  remove.addEventListener('click', async () => {
    if (!(await confirmBox(`Remove "${c.name}"?`, ['Atlas forgets this connector and stops using it.', c.hasKey ? 'Its key is deleted too.' : c.signedIn ? 'You are signed out of it too.' : 'You can add it again at any time.'], 'Remove it'))) return;
    act(remove, async () => { await api(`/api/connectors/${c.id}`, { method: 'DELETE' }); checked.delete(c.id); openTools.delete(c.id); opened.delete(c.id); toast(`Removed "${c.name}".${c.hasKey ? ' Its key is deleted too.' : ''}`); await load(); });
  });
  const res = checked.get(c.id);
  const tools = c.tools || [];
  const open = openTools.has(c.id) ? openTools.get(c.id) : detailed;
  const d = tools.length ? h('details', { class: 'fold-more cn-tools' },
    h('summary', { 'data-key': 'tools-' + c.id }, icon('down', 14), h('span', { text: `What it can do (${tools.length})` })),
    h('ul', {}, tools.map(t => h('li', {}, h('span', { class: 'cn-tool', text: t.name }), t.description ? h('span', { class: 'cn-tool-what', text: t.description }) : null)))) : null;
  if (d) { d.open = open; d.addEventListener('toggle', () => openTools.set(c.id, d.open)); }
  return h('div', { class: 'cn-added' },
    signInPart(c, { off, reload: load }),
    c.problem ? h('p', { class: 'note warn', role: 'alert' }, icon('warn', 18), h('span', { text: c.problem })) : null,
    res && !c.problem ? h('p', { class: `cn-result${res.ok ? ' ok' : ''}`, role: 'status' }, icon(res.ok ? 'check' : 'warn', 16), h('span', { text: res.text })) : null,
    h('p', { class: 'cn-meta' }, wherePart(c), c.signIn === 'key' ? h('span', { text: c.hasKey ? 'A key is saved' : 'Needs a code you copy from that website' }) : null, c.needs === 'workspaces' ? h('span', { text: 'Works in workspaces you choose' }) : null),
    h('label', { class: 'check-line', for: 'ask-' + c.id }, ask, h('span', { text: 'Ask me each time before it is used' })),
    d,
    !tools.length && c.enabled && !c.problem && (c.signIn !== 'account' || c.signedIn) ? h('p', { class: 'row-sub', text: 'Press "Check it works" to connect and see what it can do.' }) : null,
    h('div', { class: 'cn-foot' }, check, remove, off ? h('span', { class: 'cn-offword', text: OFF_WORDS }) : null));
}

async function checkNow(c) {
  if (busy.has(c.id)) return;
  busy.add(c.id); render();
  try {
    const out = await api(`/api/connectors/${c.id}/check`, { method: 'POST' });
    checked.set(c.id, { ok: true, text: `It works. It offers ${plural((out.tools || []).length, 'thing')} it can do.` });
    toast(`"${c.name}" works.`);
  } catch (e) {
    if (!e.cancelled) { checked.set(c.id, { ok: false, text: e.message }); toast(e.message, true); }
  }
  busy.delete(c.id);
  await load();
  els.mine.querySelector(`[data-key="check-${CSS.escape(c.id)}"]`)?.focus();
}

// ---------------- adding: one page that says what leaves this computer ----------------

/** The confirmation page. Resolves the core's answer, or null when the person cancels. */
export function addDialog(c) {
  return modal(done => {
    const key = c.signIn === 'key' ? pinField('cn-key', `Key from ${c.maker}`, c.keyHelp || 'Paste the key the service gave you.') : null;
    if (key) key.input.maxLength = 4000;
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'cn-add-go' }, icon('plus', 17), h('span', { text: 'Add it' }));
    const say = t => { error.textContent = t; error.hidden = false; };
    const picks = new Set();
    const wsBox = h('div', { class: 'cn-ws' });
    if (c.needs === 'workspaces') {
      go.disabled = true;
      swap(wsBox, h('p', { class: 'working', text: 'Reading your workspaces...' }));
      api('/api/workspaces').then(out => {
        const list = out.workspaces || [];
        if (!list.length) { swap(wsBox, h('p', { class: 'note' }, icon('info', 18), h('span', {}, 'You have no workspace yet. Add a folder on the Workspace screen first, then come back here.'))); return; }
        swap(wsBox, h('fieldset', { class: 'cn-ws-set' }, h('legend', { text: 'Which workspaces may it use?' }),
          list.map(w => {
            const box = h('input', { type: 'checkbox', id: 'cnw-' + w.id, 'data-key': 'cnw-' + w.id });
            box.addEventListener('change', () => { if (box.checked) picks.add(w.id); else picks.delete(w.id); go.disabled = !picks.size; });
            return h('label', { class: 'check-line', for: 'cnw-' + w.id }, box, h('span', {}, h('span', { class: 'strong', text: w.name }), ` (${w.write ? 'Atlas may edit here' : 'Atlas may only read here'})`));
          })));
      }).catch(e => swap(wsBox, h('p', { class: 'note bad', text: e.message })));
    }
    const form = h('form', { class: 'cn-confirm' },
      h('h2', { id: 'dialog-title', text: `Add "${c.name}"?` }),
      h('p', { text: c.what }),
      h('div', { class: 'cn-leaves' },
        h('h3', { text: 'What leaves this computer' }),
        h('p', { text: c.leaves }),
        h('p', { class: 'cn-where' }, icon(c.kind === 'local' ? 'lock' : 'send', 15), h('span', { text: whereLine(c) }))),
      key ? key.el : null,
      key ? h('p', { class: 'hint', text: 'The key is kept in a private file on this PC. It is never shown again and never sent to these screens.' }) : null,
      c.signIn === 'account' ? h('p', { class: 'hint', text: 'Next you sign in, on the page of the service in your own browser. Atlas never sees your password.' }) : null,
      c.needs === 'workspaces' ? wsBox : null,
      h('p', { class: 'hint', text: 'Atlas will ask you each time before this connector is used. You can turn it off or remove it at any time.' }),
      error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (key && !key.input.value.trim()) { say('Paste the key first.'); key.input.focus(); return; }
      go.disabled = true; done.busy(true);
      try {
        const body = { id: c.id };
        if (key) body.key = key.input.value.trim();
        if (c.needs === 'workspaces') body.workspaces = [...picks];
        done(await api('/api/connectors', { method: 'POST', body }));
        return;
      } catch (err) { say(err.message); done.busy(false, err.cancelled ? '' : err.message); }
      go.disabled = false;
    });
    return form;
  }, { calm: true });
}

/** What to tell the person after the core answered an add. */
export function addedWords(name, out) {
  if (out && out.signIn) return [`Added "${name}". Now sign in to it.`, false];
  if (out && out.connected) return [`Added "${name}". It works and offers ${plural((out.tools || []).length, 'thing')} it can do.`, false];
  return [`Added "${name}", but it could not connect. ${out?.problem || ''}`.trim(), true];
}

async function addFlow(c, btn) {
  const out = await addDialog(c);
  if (!out) return;
  const [words, bad] = addedWords(c.name, out);
  toast(words, bad);
  if (out.connected) checked.set(c.id, { ok: true, text: `It works. It offers ${plural((out.tools || []).length, 'thing')} it can do.` });
  opened.set(c.id, true);
  await load();
  if (out.signIn) await askSignIn(c.id);
  els.mine.querySelector(`[data-key="${out.signIn ? 'signin' : 'check'}-${CSS.escape(c.id)}"]`)?.focus();
}

/** Straight on to signing in, for a connector that was just added and wants an account. */
async function askSignIn(id) {
  const c = fresh(id);
  if (!c) return;
  await signInFlow(c);
  await load();
}

// ---------------- add your own (Detailed view) ----------------

const keepOwn = { url: '', name: '', key: '' };

function renderOwn() {
  const off = !view.allowed;
  const url = h('input', { id: 'own-url', 'data-key': 'own-url', type: 'url', placeholder: 'https://', spellcheck: 'false', autocomplete: 'off', value: keepOwn.url, disabled: off });
  const name = h('input', { id: 'own-name', 'data-key': 'own-name', type: 'text', maxlength: 60, autocomplete: 'off', value: keepOwn.name, disabled: off });
  const key = pinField('own-key', 'Key (only if the service needs one)', 'Kept in a private file on this PC and never shown again.');
  key.input.value = keepOwn.key; key.input.maxLength = 4000; key.input.disabled = off; key.input.dataset.key = 'own-key';
  const refused = h('div', { class: 'cn-refused' });
  const go = h('button', { type: 'submit', class: 'btn', 'data-key': 'own-go', disabled: off }, icon('plus', 17), h('span', { text: 'Add my own connector' }));
  const form = h('form', { class: 'cn-ownform' },
    h('div', { class: 'field' }, h('label', { for: 'own-url', text: 'Address of the connector' }), url, h('span', { class: 'hint', text: 'An https address that speaks the Model Context Protocol.' })),
    h('div', { class: 'field' }, h('label', { for: 'own-name', text: 'Name (your own words)' }), name),
    key.el, refused,
    h('div', { class: 'cn-foot' }, go, off ? h('span', { class: 'cn-offword', text: OFF_WORDS }) : null));
  form.addEventListener('input', () => { keepOwn.url = url.value; keepOwn.name = name.value; keepOwn.key = key.input.value; });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    swap(refused);
    if (!url.value.trim()) { swap(refused, h('p', { class: 'note bad', role: 'alert', text: 'Type the address of the connector first.' })); url.focus(); return; }
    let host = url.value.trim(); try { host = new URL(host).host || host; } catch { /* the core says what is wrong with it */ }
    if (!(await confirmBox('Add a connector that is not from the trusted list?', [`Requests will go to ${host}. Atlas has not looked at this connector, so only add it if you know and trust who runs it.`, 'You can remove it at any time.'], 'Yes, add it', false))) return;
    go.disabled = true;
    try {
      const body = { url: url.value.trim() };
      if (name.value.trim()) body.name = name.value.trim();
      if (key.input.value.trim()) body.key = key.input.value.trim();
      const out = await api('/api/connectors', { method: 'POST', body });
      const [words, bad] = addedWords(name.value.trim() || host, out);
      toast(words, bad);
      keepOwn.url = keepOwn.name = keepOwn.key = '';
      await load();
      if (out.signIn) await askSignIn(out.id);
      return;
    } catch (err) {
      if (!err.cancelled) swap(refused, refusal(err.message, { then: () => swap(refused) }));
    }
    go.disabled = false;
  });
  swap(els.own,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Add your own' }), h('span', { class: 'tag plain warn', text: 'Not from the trusted list' })),
    h('p', { class: 'question-sub', text: 'For a connector you know that is not in the list above. Atlas has not looked at it, so it is marked as not from the trusted list wherever it shows.' }),
    form);
}
