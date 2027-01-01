// Email: your mailboxes in Atlas, who may be written to, and the drafts that wait for you.
import { h, swap, api, act, toast, confirmBox, modal, when, plural, loadFailed, showButton } from './util.js';
import { icon } from './icons.js';
import { lookAgain, makeInbox, setMailboxes } from './email-inbox.js';

let root, live, view = null, error = '', seen = '';
const els = {};

export function init(el, l) {
  root = el; live = l;
  els.boxes = h('section', { class: 'panel', 'aria-label': 'Mailboxes' });
  els.trusted = h('section', { class: 'panel', 'aria-label': 'Trusted addresses' });
  els.drafts = h('section', { class: 'panel', 'aria-label': 'Drafts' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Email' }),
      h('p', { class: 'lead', text: 'A brain can find and read your email, sum it up, and write drafts. Nothing is ever sent before you have read it and said yes.' })),
    h('div', { class: 'stack' }, makeInbox(writeBox), els.drafts, els.boxes, els.trusted,
    h('p', { class: 'tools-honest' }, icon('info', 16), h('span', { text: 'Your password stays in a private file on this PC. A brain on this PC keeps your email on this PC. A brain on the internet sees every email it reads.' }))));
  live.on('state', st => { const k = JSON.stringify(st?.email ?? st?.parts?.email ?? null); if (k !== seen) { seen = k; if (!root.hidden) load(); } });
  live.on('tool', () => { if (!root.hidden) load(); });
}
export function show() { if (!view) render(); load(); lookAgain(); }

async function load() {
  try { view = await api('/api/email', { noPin: true }); error = ''; } catch (e) { error = e.message; }
  render();
}
const button = (text, ico, key, fn, cls = 'btn small') => h('button', { type: 'button', class: cls, 'data-key': key, onclick: e => fn(e.currentTarget) }, icon(ico, 15), h('span', { text }));

function render() {
  if (!view) { swap(els.boxes, error ? loadFailed(error, load) : h('p', { class: 'working', text: 'Reading...' })); els.trusted.hidden = els.drafts.hidden = true; return; }
  els.trusted.hidden = els.drafts.hidden = !view.accounts.length;
  renderBoxes(); renderTrusted(); renderDrafts(); setMailboxes(view.accounts);
}

// ---------------- mailboxes ----------------

function renderBoxes() {
  if (!view.accounts.length) {
    swap(els.boxes, h('div', { class: 'em-empty' }, h('p', { text: 'No mailbox is connected yet. You need a password that your email service makes for one app, not your usual one.' }),
      button('Add a mailbox', 'plus', 'em-add', addBox, 'btn primary')));
    return;
  }
  swap(els.boxes, h('div', { class: 'panel-head' }, h('h2', { text: 'Your mailboxes' }), button('Add another', 'plus', 'em-add', addBox)),
    h('ul', { class: 'em-rows' }, view.accounts.map(boxRow)));
}
function boxRow(a) {
  const pick = (to, text) => h('button', { type: 'button', class: `seg-btn${a.send === to ? ' on' : ''}`, 'aria-pressed': String(a.send === to), 'data-key': `em-send-${a.id}-${to}`, text, onclick: async e => {
    const btn = e.currentTarget; if (a.send === to) return;
    if (to && !(await confirmBox(`Allow sending from ${a.address}?`, ['A brain can then ask to send a draft. You see the whole email each time and say yes or no.', 'It can only go to addresses on your trusted list.'], 'Allow it', false))) return;
    await act(btn, async () => { view = await api(`/api/email/accounts/${a.id}`, { method: 'PATCH', body: { send: to }, pinFor: 'change what this mailbox may do' }); render(); toast(to ? 'Saved: sending is on, to trusted addresses only.' : 'Saved: nothing can be sent from this mailbox.'); });
  } });
  return h('li', { class: 'em-row' },
    h('div', { class: 'grow' }, h('div', { class: 'strong em-address', text: a.address }), h('div', { class: 'row-sub', text: a.name ? `Signs as ${a.name}` : 'No name to sign with' })),
    h('div', { class: 'seg-buttons', role: 'group', 'aria-label': `What Atlas may do with ${a.address}` }, pick(false, 'Read only'), pick(true, 'Read and send')),
    button('Remove', 'remove', `em-del-${a.id}`, async btn => {
      if (!(await confirmBox(`Remove ${a.address} from Atlas?`, ['Atlas forgets its password and its drafts. The mailbox itself stays as it is.'], 'Remove it'))) return;
      await act(btn, async () => { view = await api(`/api/email/accounts/${a.id}`, { method: 'DELETE', pinFor: 'remove this mailbox' }); render(); toast('The mailbox is removed from Atlas.'); });
    }, 'btn small ghost'));
}
const input = (id, label, attrs = {}, hint = null) => { const el = h('input', { id, type: 'text', autocomplete: 'off', spellcheck: 'false', ...attrs }); return { el, box: h('div', { class: 'field' }, h('label', { for: id, text: label }), el, hint ? h('span', { class: 'hint' }, hint) : null) }; };

function addBox() {
  return modal(done => {
    const address = input('em-address', 'Your email address', { type: 'email', required: true }), name = input('em-name', 'Your name, as you sign emails');
    const pass = input('em-pass', 'App password (not your usual one)', { type: 'password', required: true });
    const shown = h('div', { class: 'pin-row em-pass' }, showButton(pass.el)); pass.el.replaceWith(shown); shown.prepend(pass.el);
    const imap = input('em-imap', 'Server for reading (IMAP)', { placeholder: 'imap.example.com' }), smtp = input('em-smtp', 'Server for sending (SMTP)', { placeholder: 'smtp.example.com' });
    const service = h('select', { id: 'em-service' }, h('option', { value: '', text: 'Choose for me' }), view.services.filter(s => !s.no).map(s => h('option', { value: s.name, text: s.name })), h('option', { value: 'own', text: 'Another one: I type its servers' }));
    const send = h('input', { type: 'checkbox', id: 'em-send' }), help = h('p', { class: 'hint em-help' }), servers = h('div', { hidden: true }, imap.box, smtp.box), err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const chosen = () => (service.value && service.value !== 'own' ? view.services.find(s => s.name === service.value) : service.value ? null : view.services.find(s => s.domains.includes(address.el.value.trim().toLowerCase().split('@')[1])));
    // An address of a service that Atlas does not know needs its servers, so the boxes for them open. Not before the address is finished.
    let strange = '';
    const domain = () => (service.value ? '' : /^[^\s@]+@([^\s@]+\.[^\s@.]{2,})$/.exec(address.el.value.trim().toLowerCase())?.[1] ?? '');
    const draw = e => {
      const s = chosen(), at = s ? '' : domain();
      if (e?.type === 'change' || at !== strange) strange = e?.type === 'change' ? at : '';
      servers.hidden = service.value !== 'own' && !strange;
      swap(help, strange ? `Atlas does not know the mail servers of ${strange}. Type them above: they stand on the help pages of your email service, under IMAP.` : s?.no ? s.no : s ? ['Make it here: ', h('a', { href: s.help, target: '_blank', rel: 'noreferrer', text: `passwords at ${s.name}` }), s.name === 'Gmail' ? '. Google calls it an app password, and needs 2-Step Verification to be on.' : '. Do not use your usual password.'] : 'Make a password for one app at your email service. Do not use your usual one. For your own domain, choose the service above.');
    };
    for (const ev of ['input', 'change']) address.el.addEventListener(ev, draw); service.addEventListener('change', draw); draw();
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'em-save', text: 'Connect' });
    const form = h('form', { class: 'em-form' }, h('h2', { id: 'dialog-title', text: 'Add a mailbox' }), address.box, h('div', { class: 'field' }, h('label', { for: 'em-service', text: 'Email service' }), service), servers, pass.box, help, name.box,
      h('label', { class: 'check-line', for: 'em-send' }, send, h('span', { text: 'Atlas may also send from it, each time with my yes, to trusted addresses only' })), err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault(); go.disabled = true; go.textContent = 'Trying it...'; err.hidden = true; done.busy(true);
      const s = service.value && service.value !== 'own' ? view.services.find(x => x.name === service.value) : null;
      const own = !servers.hidden && (service.value === 'own' || imap.el.value.trim()) ? { imap: imap.el.value, smtp: smtp.el.value } : s ? { service: s.name } : {};
      try { done(await api('/api/email/accounts', { method: 'POST', body: { address: address.el.value, name: name.el.value, password: pass.el.value, send: send.checked, ...own }, pinFor: 'add this mailbox' })); return; }
      catch (e2) { if (!e2.cancelled) { err.textContent = e2.message; err.hidden = false; } done.busy(false, e2.cancelled ? '' : e2.message); }
      go.disabled = false; go.textContent = 'Connect';
    });
    return form;
  }, { calm: true }).then(out => { if (out) { view = out; render(); toast('The mailbox is connected.'); } });
}

// ---------------- who may be written to ----------------

async function trust(btn, address, trusted) {
  await act(btn, async () => { view = await api('/api/email/trusted', { method: 'POST', body: { address, trusted }, pinFor: 'change the trusted addresses' }); render(); toast(trusted ? `${address.trim()} is trusted now.` : `Nothing can be sent to ${address} any more.`); });
}
function renderTrusted() {
  const typed = els.trusted.querySelector('input')?.value ?? '', field = h('input', { type: 'email', id: 'em-trust', 'data-key': 'em-trust', placeholder: 'name@example.com', autocomplete: 'off', spellcheck: 'false', value: typed, 'aria-label': 'An address to trust' });
  const add = h('button', { type: 'submit', class: 'btn', 'data-key': 'em-trust-add' }, icon('plus', 15), h('span', { text: 'Trust it' }));
  const form = h('form', { class: 'em-trust' }, field, add);
  form.addEventListener('submit', async e => { e.preventDefault(); const a = field.value; if (!a.trim()) { field.focus(); return; } const before = view; await trust(add, a, true); if (view !== before) { const f = els.trusted.querySelector('input'); f.value = ''; f.focus(); } });
  swap(els.trusted,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Trusted addresses' }), h('span', { class: 'panel-meta', text: view.trusted.length ? plural(view.trusted.length, 'address', 'addresses') : '' })),
    h('p', { class: 'question-sub', text: 'Atlas sends email to these addresses and to nobody else, whoever asks. Only you can change this list.' }),
    view.trusted.length ? h('ul', { class: 'em-rows' }, view.trusted.map(a => h('li', { class: 'em-row' }, h('span', { class: 'grow em-address', text: a }), button('Remove', 'cross', `em-untrust-${a}`, btn => trust(btn, a, false), 'btn small ghost')))) : h('p', { class: 'empty', text: 'Nobody yet, so nothing can be sent.' }), form);
}

// ---------------- drafts ----------------

function renderDrafts() {
  swap(els.drafts,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Drafts' }), h('span', { class: 'panel-meta', text: view.drafts.length ? 'newest first' : '' })),
    view.drafts.length ? h('ul', { class: 'em-drafts' }, view.drafts.map(draftCard)) : h('p', { class: 'empty', text: 'No drafts. Write an email above, or ask a brain on "Try it", with tools on: "Answer the last email from Nick."' }));
}
function draftCard(d) {
  const box = view.accounts.find(a => a.id === d.account), notes = [...d.found.must, ...d.found.look];
  const trustOne = a => button('Trust this address', 'plus', `em-trust-${d.id}-${a}`, btn => trust(btn, a, true));
  const sendIt = button('Send', 'send', `em-go-${d.id}`, async btn => {
    if (!(await confirmBox('Send this email?', [`From ${box?.address} to ${[...d.to, ...d.cc].join(', ')}.`, `Subject: ${d.subject}`, ...(d.found.must.length ? [`Atlas noticed: ${d.found.must.join(' ')}`] : [])], 'Send it', d.found.must.length > 0))) return;
    await act(btn, async () => { const out = await api(`/api/email/drafts/${d.id}/send`, { method: 'POST', body: { print: d.print }, pinFor: 'send this email' }); view = out; render(); toast(out.copy ? 'The email is sent.' : 'The email is sent. No copy could be put in your Sent folder.'); });
  }, `btn small${view.drafts.length === 1 ? ' primary' : ''}`);
  sendIt.disabled = !!d.locked;
  return h('li', { class: 'em-draft' },
    h('div', { class: 'em-draft-head' }, h('div', { class: 'grow' }, h('div', { class: 'strong', text: d.subject || '(no subject)' }), h('div', { class: 'row-sub em-address', text: `To ${[...d.to, ...d.cc].join(', ')}` })), h('time', { class: 'row-sub', text: when(d.at) })),
    h('div', { class: 'em-text', text: d.text }),
    notes.length ? h('ul', { class: 'em-notes' }, notes.map(n => h('li', {}, icon('warn', 15), h('span', { text: n })))) : null,
    d.locked ? h('p', { class: 'em-locked' }, icon('lock', 15), h('span', { text: d.locked }), d.untrusted?.length === 1 ? trustOne(d.untrusted[0]) : null) : null,
    d.locked && d.untrusted?.length > 1 ? h('ul', { class: 'em-rows' }, d.untrusted.map(a => h('li', { class: 'em-row' }, h('span', { class: 'grow em-address', text: a }), trustOne(a)))) : null,
    h('div', { class: 'row wrap' }, sendIt, button('Change', 'pencil', `em-edit-${d.id}`, () => editDraft(d)),
      button('Save to my email\'s Drafts folder', 'folder', `em-hand-${d.id}`, btn => act(btn, async () => { const o = await api(`/api/email/drafts/${d.id}/hand-over`, { method: 'POST', body: {}, pinFor: 'put this draft in your mailbox' }); toast(`It is in the folder "${o.folder}" of your mailbox. Nothing was sent.`); })),
      button('Delete', 'remove', `em-drop-${d.id}`, async btn => { if (await confirmBox('Delete this draft?', [d.subject], 'Delete it')) await act(btn, async () => { view = await api(`/api/email/drafts/${d.id}`, { method: 'DELETE', pinFor: 'delete this draft' }); render(); toast('The draft is deleted.'); }); }, 'btn small ghost')));
}
/** A new email, or an answer to one (ref). It becomes a draft like every other, and goes through the same checks before it is sent. */
function writeBox({ account, ref, to, subject = '' }) {
  const re = ref && subject && !/^re\s*:/i.test(subject) ? `Re: ${subject}` : subject;
  draftBox({ title: ref ? 'Answer this email' : 'Write an email', ok: 'Save as a draft', to, subject: re, answer: !!ref, path: '/api/email/drafts', more: { account, ...(ref ? { answer: ref } : {}) } }).then(out => {
    if (!out) return;
    view = out; render(); toast('The draft is saved. Read it once more, then press Send.');
    els.drafts.scrollIntoView({ block: 'start' }); els.drafts.querySelector(`[data-key="em-edit-${out.made}"]`)?.focus({ preventScroll: true });
  });
}
function editDraft(d) {
  draftBox({ title: 'Change this draft', ok: 'Save', to: d.to.join(', '), cc: d.cc.join(', '), subject: d.subject, text: d.text, path: `/api/email/drafts/${d.id}` }).then(out => { if (out) { view = out; render(); toast('The draft is saved.'); } });
}
function draftBox(o) {
  return modal(done => {
    const to = input('em-to', 'To', { value: o.to ?? '', required: true }), cc = input('em-cc', 'Copy to', { value: o.cc ?? '' }), subject = input('em-subject', 'Subject', { value: o.subject ?? '' }), text = h('textarea', { id: 'em-body', rows: 12 }); text.value = o.text ?? '';
    if (o.answer) setTimeout(() => text.focus());
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true }), go = h('button', { type: 'submit', class: 'btn primary', text: o.ok });
    const form = h('form', { class: 'em-form' }, h('h2', { id: 'dialog-title', text: o.title }), to.box, cc.box, subject.box, h('div', { class: 'field' }, h('label', { for: 'em-body', text: 'Text' }), text), err, h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault(); go.disabled = true; done.busy(true);
      try { done(await api(o.path, { method: 'POST', body: { ...o.more, to: to.el.value, cc: cc.el.value, subject: subject.el.value, text: text.value }, pinFor: 'save this draft' })); return; }
      catch (e2) { if (!e2.cancelled) { err.textContent = e2.message; err.hidden = false; } done.busy(false, e2.cancelled ? '' : e2.message); }
      go.disabled = false;
    });
    return form;
  }, { calm: true });
}
