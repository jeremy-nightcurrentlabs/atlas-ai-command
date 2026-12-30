// "Your browser" on the Tools screen: the switch, which browser, which sites, when Atlas asks, and the buttons for the window.
import { h, swap, api, act, toast, confirmBox, when } from './util.js';
import { icon } from './icons.js';
import { option } from './safety.js';

const WHERE = '/api/browser-control';
let view = null, error = '', hooked = false, last = '';
const els = {};
async function load() { try { view = await api(WHERE, { noPin: true }); error = ''; } catch (e) { if (!e.cancelled) error = e.message; } draw(); }
const send = (btn, path, body, done) => act(btn, async () => { view = await api(WHERE + path, { method: 'POST', body: body || {}, pinFor: 'change what Atlas may do in your browser' }); draw(); if (done) toast(done); });
const save = (btn, body) => send(btn, '', body, 'Saved.');
const button = (key, ico, words, fn, cls = 'btn small') => { const b = h('button', { type: 'button', class: cls, 'data-key': `bc-${key}` }, icon(ico, 16), h('span', { text: words })); b.addEventListener('click', () => fn(b)); return b; };

async function turnOn(btn) {
  if (await confirmBox('Let Atlas use a browser?', ['Atlas opens a separate window of your browser and can read pages, click and type there. You can watch it and stop it at any time.',
    'It does not see your own tabs, passwords or sign-ins. Whatever you sign in to in Atlas\'s window, Atlas can use as you.',
    'A website can try to mislead a model. That is why Atlas asks before each new site and before it sends, buys or deletes anything. If your model runs on the internet, it sees the pages too.'], 'Yes, turn it on', false)) { els.open = true; await save(btn, { on: true }); }
}
async function never(btn) {
  if (await confirmBox('Stop asking before important steps?', ['Atlas can then send messages, buy things, post and delete in your name without asking, on every site it may use.', 'Models make mistakes, and a website can mislead them. There may be no way to undo it.'], 'Yes, stop asking')) await save(btn, { ask: 'never' });
}
async function anySite(btn, on) {
  if (!on || await confirmBox('Let Atlas use every website?', ['Atlas then opens and uses any website without asking first, also the ones you are signed in to in its window.', 'A website can try to mislead a model into carrying what it read on one site over to another.'], 'Yes, every website')) await save(btn, { anySite: on });
}
async function forget(btn) {
  if (await confirmBox('Delete the sign-ins of Atlas\'s browser?', ['This closes the window and deletes its sign-ins, cookies and history. Your own browser is not touched.'], 'Delete them')) await send(btn, '/forget', {}, 'Deleted.');
}

function sites(v) {
  const box = h('input', { type: 'text', id: 'bc-site', 'data-key': 'bc-site', placeholder: 'example.com', autocomplete: 'off', spellcheck: 'false', maxlength: 200 });
  box.value = els.typed || ''; box.addEventListener('input', () => { els.typed = box.value; });
  const form = h('form', { class: 'chromium-line' }, box, h('button', { type: 'submit', class: 'btn', 'data-key': 'bc-add', text: 'Add' }), button('any', 'warn', 'Allow every website...', b => anySite(b, true), 'btn ghost'));
  form.addEventListener('submit', e => { e.preventDefault(); const s = box.value.trim(); if (s) { els.typed = ''; save(form.querySelector('[data-key="bc-add"]'), { sites: [...v.sites, s] }); } });
  return [h('h3', { text: 'Sites Atlas may use without asking' }),
    h('p', { class: 'hint', text: 'For every other site Atlas asks once in each answer. Important steps are still asked about.' }),
    v.sites.length ? h('ul', { class: 'trusted-rows bc-list' }, v.sites.map(s => h('li', {}, h('span', { class: 'strong', text: s }), button(`site-${s}`, 'remove', 'Remove', b => save(b, { sites: v.sites.filter(x => x !== s) }), 'btn small ghost')))) : null,
    h('label', { class: 'sr-only', for: 'bc-site', text: 'Website' }), form];
}

function draw() {
  const el = els.root; if (!el) return;
  const v = view, row = (sub, acts, status) => h('div', { class: 'ask-row' },
    h('div', { class: 'grow' }, h('h2', { class: 'question', text: 'Your browser' }), status || null, sub ? h('p', { class: 'question-sub', text: sub }) : null), acts);
  const what = 'Atlas can open websites in Brave, Chrome, Edge, Vivaldi or Chromium on this PC, and read, click and type there while you watch.';
  if (!v) { swap(el, row(what), h('p', { class: error ? 'note bad' : 'working', text: error || 'Looking...' })); return; }
  if (!v.browsers.length) { swap(el, row(what), h('p', { class: 'note', text: 'No Brave, Chrome, Edge, Vivaldi or Chromium was found on this PC. Install one of them, then come back here.' })); return; }
  if (!v.on) { swap(el, row(what, button('on', 'check', 'Turn it on', turnOn, 'btn'))); return; }
  const pick = h('select', { id: 'bc-browser', 'data-key': 'bc-browser' }, v.browsers.map(b => h('option', { value: b.id, text: b.name })));
  pick.value = v.browser; pick.addEventListener('change', () => save(pick, { browser: pick.value }));
  // What Atlas may do there is one press away; what it does right now stands in the row.
  const choices = h('details', { class: 'fold-more', open: els.open }, h('summary', { 'data-key': 'bc-choices' }, icon('down', 14), h('span', { text: 'What Atlas may do there' })),
    h('div', { class: 'bc-choices' },
      v.browsers.length > 1 ? h('div', { class: 'field inline' }, h('label', { for: 'bc-browser', text: 'Which browser' }), pick) : null,
      h('div', {}, h('h3', { id: 'bc-ask', text: 'When does Atlas ask you?' }),
        h('div', { class: 'options', role: 'radiogroup', 'aria-labelledby': 'bc-ask' },
          option(v.ask === 'important', 'Before important steps', 'Before it sends, buys, posts, deletes or agrees to something.', 'Usual', 'bc-important', b => save(b, { ask: 'important' })),
          option(v.ask === 'every', 'Before every step', 'Before each click and each word it types.', 'Safest', 'bc-every', b => save(b, { ask: 'every' })),
          option(v.ask === 'never', 'Never', 'Atlas does everything by itself on the sites it may use.', '', 'bc-never', never))),
      h('div', { class: 'bc-sites' }, v.anySite ? [h('p', { class: 'note', text: 'Atlas may use every website without asking.' }), button('any', 'hand', 'Ask me about new sites again', b => anySite(b, false))] : sites(v)),
      h('p', { class: 'hint', text: 'Passwords, codes and card numbers are typed by you only. Downloads are off in this window.' }),
      button('forget', 'remove', 'Delete its sign-ins...', forget, 'btn small quiet-danger')));
  choices.addEventListener('toggle', () => { els.open = choices.open; });
  const done = v.done.length ? h('details', { class: 'fold-more', 'data-key': 'bc-done', open: els.openDone }, h('summary', { 'data-key': 'bc-done-open' }, icon('down', 14), h('span', { text: 'What Atlas did there' })), h('ul', { class: 'tools-used' }, v.done.map(x => h('li', {}, h('span', { class: 'grow', text: x.words }), h('span', { class: 'row-sub', text: x.site }), h('time', { text: when(x.at) }))))) : null;
  done?.addEventListener('toggle', () => { els.openDone = done.open; });
  swap(el,
    row('', h('div', { class: 'chromium-line' },
      !v.running ? button('open', 'eye', 'Open the window to sign in to sites', b => send(b, '/open'))
        : [v.held ? button('go', 'check', 'Let Atlas go on', b => send(b, '/hold', { held: false }), 'btn small primary') : button('hold', 'hand', 'Let me use it', b => send(b, '/hold', { held: true })),
          button('close', 'stop', 'Close the window', b => send(b, '/close'))],
      button('off', 'cross', 'Turn it off', b => save(b, { on: false }), 'btn small ghost')),
    h('p', { role: 'status', class: 'question-sub', text: !v.running ? 'The window is closed. Atlas opens it when it needs it.' : v.held ? 'You are using the window. Atlas waits.' : 'The window is open, and Atlas may use it.' })),
    choices, done);
}

export function browserControl(live) {
  els.root = h('div', { class: 'your-browser' });
  if (!hooked) { hooked = true; live.on('state', st => { const k = JSON.stringify(st.parts?.browserControl); if (k !== last) { last = k; if (view) load(); } }); }
  draw(); load(); return els.root;
}
