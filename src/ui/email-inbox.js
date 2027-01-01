// The inbox on the Email screen: the newest emails, one of them as plain words, and a search. Everything is read from the mailbox when
// it is looked at, and nothing is kept. An email is only ever shown as text: no pictures, no page, and links with their true address.
import { h, swap, api, act, when, bytes, plural, loadFailed } from './util.js';
import { icon } from './icons.js';

const STEP = 25;
let accounts = [], account = '', words = '', count = STEP, list = null, error = '', locked = false, letter = null, turn = 0, readAt = 0, writeTo = () => {};
const els = {};
const button = (text, ico, key, fn, cls = 'btn small') => h('button', { type: 'button', class: cls, 'data-key': key, onclick: e => fn(e.currentTarget) }, icon(ico, 15), h('span', { text }));
const named = p => p.name || p.address || 'No sender';
const whole = p => (p.name && p.name.toLowerCase() !== p.address ? `${p.name} <${p.address}>` : p.address);

/** answer({ account, ref, to, subject }) opens the box to write in; with no ref it is a new email. */
export function makeInbox(answer) {
  writeTo = answer;
  els.find = h('input', { type: 'search', id: 'em-find', placeholder: 'Search', 'aria-label': 'Search your email', autocomplete: 'off', spellcheck: 'false' });
  els.look = h('form', { class: 'em-find', role: 'search', onsubmit: e => { e.preventDefault(); words = els.find.value.trim(); count = STEP; read(); } }, els.find, h('button', { type: 'submit', class: 'btn', text: 'Search' }));
  // The small cross in the box empties it: then the newest are shown again.
  els.find.addEventListener('search', () => { if (!els.find.value && words) { words = ''; count = STEP; read(); } });
  els.head = h('div', { class: 'panel-head' }); els.bar = h('div', { class: 'em-bar' }); els.body = h('div', {});
  els.root = h('section', { class: 'panel', 'aria-label': 'Inbox', hidden: true }, els.head, els.bar, els.body);
  return els.root;
}

/** Called with each new list of mailboxes. What is open stays open. */
export function setMailboxes(now) {
  const was = accounts.map(a => a.id).join(); accounts = now;
  els.root.hidden = !now.length;
  if (!now.some(a => a.id === account)) { account = now[0]?.id ?? ''; letter = null; list = null; }
  if (was === now.map(a => a.id).join()) return;
  draw();
  if (account && !list) read(true);
}

/** Somebody comes back to this screen: a list that is some minutes old is read again, but never under an open email. */
export function lookAgain() { if (list && !letter && Date.now() - readAt > 2 * 60_000) read(true); }

/** quietly: Atlas looks by itself, so the PIN is not asked for. A button does that. */
async function read(quietly = false) {
  const mine = ++turn; letter = null; error = ''; locked = false; list = null; draw();
  try {
    const out = await api(`/api/email/list?${new URLSearchParams({ account, words, count })}`, { noPin: quietly, pinFor: 'show your inbox' });
    if (mine !== turn) return;
    list = out; readAt = Date.now();
  } catch (e) {
    if (mine !== turn) return;
    if (e.status === 423) locked = true; else error = e.message;
  }
  draw();
}
const openOne = (btn, r) => act(btn, async () => {
  const mine = turn, got = await api(`/api/email/message/${r.ref}`, { pinFor: 'show this email' });
  if (mine !== turn) return;
  letter = got; draw(); els.body.querySelector('h3')?.focus(); els.root.scrollIntoView({ block: 'start' });
});

function draw() {
  const pick = accounts.length > 1 ? h('select', { id: 'em-box', 'data-key': 'em-box', 'aria-label': 'Mailbox', onchange: e => { account = e.target.value; count = STEP; read(); } }, accounts.map(a => h('option', { value: a.id, translate: 'no', text: a.address, selected: a.id === account }))) : null;
  swap(els.head, h('h2', { text: 'Inbox' }), h('div', { class: 'row wrap' }, button('Write an email', 'pencil', 'em-write', () => writeTo({ account })), button('Refresh', 'refresh', 'em-again', () => read())));
  els.bar.hidden = !!letter || locked;
  if (!els.bar.contains(els.look)) els.bar.append(els.look);
  els.bar.querySelector('select')?.remove(); if (pick) els.bar.prepend(pick);
  if (letter) { drawLetter(); return; }
  if (locked) { swap(els.body, h('div', { class: 'em-empty' }, h('p', { text: 'Your inbox is behind your PIN.' }), button('Show the inbox', 'unlock', 'em-unlock', () => read(), 'btn primary'))); return; }
  if (error) { swap(els.body, loadFailed(error, () => read())); return; }
  if (!list) { swap(els.body, h('p', { class: 'working', text: 'Reading your email...' })); return; }
  swap(els.body,
    list.note ? h('p', { class: 'question-sub', text: list.note }) : null,
    list.rows.length ? h('ul', { class: 'em-rows em-list' }, list.rows.map(row)) : h('p', { class: 'empty', text: words ? 'No email has these words.' : 'The inbox is empty.' }),
    list.rows.length < list.total && count < 200 ? button('Show older ones', 'down', 'em-more', () => more()) : null);
}
/** More of the same list. The ones that are there stay while it is read. */
async function more() {
  const mine = ++turn, btn = els.body.querySelector('[data-key="em-more"]');
  await act(btn, async () => {
    const out = await api(`/api/email/list?${new URLSearchParams({ account, words, count: count + 50 })}`, { pinFor: 'show your inbox' });
    if (mine !== turn) return;
    count += 50; list = out; draw();
  });
}
function row(r) {
  return h('li', {}, h('button', { type: 'button', class: `em-open${r.unread ? ' unread' : ''}`, 'data-key': `em-open-${r.ref}`, onclick: e => openOne(e.currentTarget, r) },
    h('span', { class: 'em-from', translate: 'no', text: named(r.from) }),
    h('span', { class: 'em-what' }, r.star ? icon('star', 14) : null, r.subject ? h('span', { translate: 'no', dir: 'auto', text: r.subject }) : h('span', { text: '(no subject)' })),
    h('span', { class: 'em-when' }, r.unread ? h('span', { class: 'pill finish', text: 'New' }) : null, h('time', { text: when(r.at) }))));
}

function drawLetter() {
  const e = letter, line = (label, l) => (l.length ? h('p', { class: 'row-sub em-address' }, h('span', { text: label }), ' ', h('span', { translate: 'no', text: l.map(whole).join(', ') })) : null);
  const back = e.careful.length === 0 ? null : h('ul', { class: 'em-notes' }, e.careful.map(t => h('li', {}, icon('warn', 15), h('span', { text: t }))));
  swap(els.body,
    h('div', { class: 'row wrap em-acts' }, button('Back to the list', 'left', 'em-back', () => { const ref = letter.ref; letter = null; draw(); els.body.querySelector(`[data-key="em-open-${ref}"]`)?.focus(); }),
      button('Answer', 'send', 'em-answer', () => writeTo({ account, ref: e.ref, to: e.answerTo, subject: e.subject }), 'btn small primary')),
    h('h3', { class: 'em-title', tabindex: -1, ...(e.subject ? { translate: 'no', dir: 'auto', text: e.subject } : { text: '(no subject)' }) }),
    line('From', [e.from]), line('To', e.to), line('Copy to', e.cc), h('p', { class: 'row-sub', text: when(e.at) }), back,
    e.text ? h('div', { class: 'em-letter', translate: 'no', dir: 'auto', text: e.text }) : h('p', { class: 'empty', text: 'This email has no words.' }),
    e.files.length ? h('div', {}, h('h4', { text: 'Attached files' }), h('ul', { class: 'em-links' }, e.files.map(f => h('li', { translate: 'no', text: `${f.name} (${bytes(f.bytes)})` }))), h('p', { class: 'hint', text: 'To open a file, use your usual email program.' })) : null,
    e.links.length ? h('details', { class: 'em-more' }, h('summary', { 'data-key': 'em-links', text: plural(e.links.length, 'link') }), h('p', { class: 'hint', text: 'The address shows where each link really goes.' }),
      h('ul', { class: 'em-links' }, e.links.map(l => h('li', { translate: 'no' }, h('span', { dir: 'auto', text: l.words }), h('code', { text: l.url }))))) : null,
    e.quoted ? h('details', { class: 'em-more' }, h('summary', { 'data-key': 'em-quoted', text: 'Older mail below this' }), h('div', { class: 'em-letter', translate: 'no', dir: 'auto', text: e.quoted })) : null,
    h('p', { class: 'hint', text: 'Reading an email here does not mark it as read in your mailbox, and no brain sees it.' }));
}
