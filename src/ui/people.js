// People: who may use this rig besides the owner, what they may do, and how they reach it.
// Everything here asks the core and shows its answers. Changes go through api(), so the PIN
// prompt appears by itself when one is set.
import { h, swap, api, act, toast, confirmBox, modal, ago, when, plural, loadFailed } from './util.js';
import { icon } from './icons.js';
import { option } from './safety.js';
import * as phone from './phone.js';

let root, live;
let view = null, door = null, error = '';
let fresh = null;            // the invitation just made: its code is shown once, here, until put away
let pickAddress = false;     // the owner is choosing which private address to use
let inviteDraft = { name: '', groupId: '', days: 7, pc: false, both: false }, inviteError = '';
let inviting = false;        // the form for a new invitation is open
const opened = new Set();    // the people whose settings are open
const stepsOpen = new Map(); // the steps the owner opened or closed
const doorDraft = { port: null, address: '' };      // what was typed or picked for the door and is not saved yet
let timer = 0;
const els = {};

const detailed = () => window.atlasLook.view() === 'detailed';

/** Copies text for pasting elsewhere, and says so. */
export async function copyText(text, what) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied. You can paste it into a message.`); }
  catch {
    const t = h('textarea', { class: 'sr-only', 'aria-hidden': 'true' }); t.value = text; document.body.append(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* not allowed here */ }
    t.remove();
    toast(ok ? `${what} copied. You can paste it into a message.` : 'Copying did not work here. Select the text and copy it yourself.', !ok);
  }
}
const copyBtn = (text, what, key) => h('button', { type: 'button', class: 'btn small nowrap', 'data-key': key, onclick: () => copyText(text, what) }, icon('copy', 16), h('span', { text: 'Copy' }));

/** Somebody is filling in something in this part, so it is not drawn again under their hands. */
export const typingIn = box => box.contains(document.activeElement) && document.activeElement.matches('input, textarea, select');

/** A question with two answers, as one row: the words at the left, the two buttons at the right. */
export function yesNo(id, title, sub, on, keys, set, words = ['Yes', 'No']) {
  const pick = (to, word, key) => {
    const b = h('button', { type: 'button', class: `seg-btn${on === to ? ' on' : ''}`, role: 'radio', 'aria-checked': on === to ? 'true' : 'false', 'data-key': key, text: word });
    b.addEventListener('click', () => { if (on !== to) set(to, b); });
    return b;
  };
  return h('div', { class: 'people-ask' }, h('div', { class: 'grow' }, h('h2', { class: 'question', id, text: title }), h('p', { class: 'question-sub', text: sub })),
    h('div', { class: 'seg-buttons', role: 'radiogroup', 'aria-labelledby': id }, pick(true, words[0], keys[0]), pick(false, words[1], keys[1])));
}

/** The button that opens what can be set for one row, and the part it opens. */
export function rowFold(set, id, key, name, draw, parts) {
  const open = set.has(id), box = 'fold-' + key;
  const btn = h('button', { type: 'button', class: 'btn small ghost who-set', 'data-key': key, 'aria-expanded': String(open), 'aria-controls': box, 'aria-label': `Settings of ${name}`, onclick: () => { if (open) set.delete(id); else set.add(id); draw(); } },
    icon('sliders', 15), h('span', { text: 'Settings' }));
  return [btn, h('div', { class: 'who-fold', id: box, hidden: !open }, open ? parts() : null)];
}
export const factsLine = facts => h('dl', { class: 'who-facts' }, facts.map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v }))));

export function init(el, l) {
  root = el; live = l;
  els.open = h('button', { type: 'button', class: 'btn primary small people-add', 'data-key': 'invite-open', 'aria-expanded': 'false', 'aria-controls': 'people-invite', onclick: () => showInvite(!inviting) }, icon('plus', 15), h('span', { text: 'Invite someone' }));
  els.note = h('div', { class: 'people-note' });
  els.take = h('div', { id: 'people-take' });
  els.door = h('div', { id: 'people-door' });
  els.reach = h('div', { class: 'panel', id: 'people-reach' }, els.take, els.door);
  els.phone = h('div', { class: 'panel', id: 'people-phone' });
  els.list = h('div', { class: 'panel flush', id: 'people-list' });
  els.invite = h('div', { class: 'panel', id: 'people-invite', hidden: true });
  els.groups = h('div', { class: 'panel', id: 'people-groups' });
  els.invite.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.isComposing && !fresh) showInvite(false); });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'People' }), els.open,
      h('p', { class: 'lead', text: 'Who may use Atlas besides you, what they may do, and how they reach this computer.' })),
    els.note, h('div', { class: 'stack' }, els.invite, els.list, els.reach,
      h('div', { class: 'people-grid' }, els.groups, els.phone)));
  phone.init(els.phone, l, copyBtn, load);
  let seen = '';
  live.on('state', st => {
    const k = JSON.stringify([st.othersAllowed, st.door, (st.brains || []).map(b => b.id)]);
    if (k !== seen) { seen = k; later(); }
  });
  live.on('look', () => { if (view) render(); });
}

export function show() { if (!view) render(); load(); }
function later() { if (root.hidden) return; clearTimeout(timer); timer = setTimeout(load, 300); }

async function load() {
  try {
    [view, door] = await Promise.all([api('/api/people', { noPin: true }), api('/api/door', { noPin: true })]);
    phone.load();
    error = '';
  } catch (e) { error = e.message; }
  render();
}

function render() {
  const parts = [els.list, els.reach, els.phone, els.groups];
  const ready = !!view && !!door;
  swap(els.note, error ? loadFailed(error, load) : ready ? null : h('p', { class: 'working', text: 'Reading who may use Atlas...' }));
  els.open.hidden = !ready; els.invite.hidden = !ready || !inviting;
  for (const p of parts) p.hidden = !ready;
  if (!ready) return;
  renderTake(); renderDoor(); renderList(); renderGroups();
  if (inviting && !typingIn(els.invite)) renderInvite();
}

/** The form for an invitation is there only while it is wanted. */
function showInvite(on) {
  inviting = on;
  els.open.setAttribute('aria-expanded', String(on)); els.open.classList.toggle('primary', !on);
  els.invite.hidden = !on;
  if (!on) { els.open.focus({ preventScroll: true }); return; }
  renderInvite();
  els.invite.scrollIntoView({ block: 'nearest' });
  els.invite.querySelector(fresh ? '.people-code' : '#inv-name')?.focus({ preventScroll: true });
}

const groupName = id => view.groups.find(g => g.id === id)?.name || 'No group';
const brainsOnState = () => live.state?.brains || [];

// ---------------- the one switch ----------------

function renderTake() {
  const on = !!view.othersAllowed;
  const set = async (to, btn) => {
    if (to && !(await confirmBox('Take requests from other people?', ['People you have invited can then ask questions, make pictures and download files a model writes for them. They cannot see or change files on this PC. Your own work always goes first, and the owner switch pauses or stops everything.', 'You can change this back at any time.'], 'Yes, take their requests', false))) return;
    await act(btn, async () => {
      await api('/api/settings', { method: 'POST', body: { othersAllowed: to } });
      toast(to ? 'Saved: Atlas takes requests from the people you invited.' : 'Saved: only you can use Atlas now.');
      await load();
    });
  };
  swap(els.take, yesNo('q-take', 'Take requests from other people?', on ? 'They wait their turn behind your own work.' : 'Everyone else is told the owner is not taking requests.', on, ['take-on', 'take-off'], set));
}

// ---------------- how people reach this rig ----------------


async function setDoor(body, btn, words) {
  const closed = !door.open;
  await act(btn, async () => {
    door = { ...door, ...(await api('/api/door', { method: 'POST', body })) };
    pickAddress = false; doorDraft.port = null; doorDraft.address = '';
    toast(words);
    await load();
    // An invitation was waiting for the link: show it, now that there is one.
    if (closed && door.open && fresh) { els.invite.scrollIntoView({ block: 'nearest' }); els.invite.querySelector('[data-key="inv-copy-link"]')?.focus({ preventScroll: true }); }
  });
}
/** From an invitation without a link to the question that opens the door. */
function toDoor() {
  els.door.scrollIntoView({ block: 'start' });
  els.door.querySelector('[data-key="door-tailscale"]')?.focus({ preventScroll: true });
}

function doorSentence() {
  if (door.mode === 'off' && door.pcs?.length) return 'Only the PCs you linked can reach Atlas now. Nobody can open it in a browser from outside.';
  if (door.mode === 'off') return 'Nobody outside this computer can reach Atlas now.';
  if (door.open) return door.mode === 'tailscale' ? 'People you invite reach this computer through Tailscale.' : 'People you invite reach this computer over the private network you chose.';
  return 'Nobody can connect yet. See why below.';
}

// ---- people in a browser on a home network: not encrypted until the owner turns it on

const FIRST_TIME = 'The first time, the browser warns that it does not know this PC. That is expected: choose Advanced (Show Details on an iPhone or Mac), then go on to the page.';
async function setEncrypt(on, btn) {
  if (on) {
    if (!(await confirmBox('Encrypt the link for people in a browser?', ['Someone listening on your network can then no longer read what is asked and answered.', 'The first time, their browser warns that it does not know this PC. That is expected: it knows companies, not home computers. They choose to go on, and the link works. Some browsers ask again now and then.', 'People who already joined stay signed in and see the same warning. In the Atlas phone app there is no warning: the app checks this PC with the code you give out.'], 'Encrypt the link', false))) return;
  } else if (!(await confirmBox('Stop encrypting the link?', ['Anyone on the same network could then read what people ask in a browser, and what is answered. PCs you linked stay encrypted.', 'People who joined over the encrypted link need a new invitation.'], 'Stop encrypting', true))) return;
  return setDoor({ encrypt: on }, btn, on ? 'Saved: the link is encrypted. Send people the new link, which starts with https.' : 'Saved: the link is no longer encrypted.');
}
const encryptBtn = where => {
  const b = h('button', { type: 'button', class: 'btn small', 'data-key': where + '-encrypt' }, icon('lock', 15), h('span', { text: 'Encrypt the link' }));
  b.addEventListener('click', () => setEncrypt(true, b));
  return b;
};
const plainWarning = where => h('div', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('div', {},
  h('span', {}, h('strong', { text: 'People in a browser are not encrypted here. ' }), 'Anyone on your network could read what they ask and what is answered. PCs you linked are not affected.'),
  h('div', {}, encryptBtn(where))));
function encryptedNote() {
  const off = h('button', { type: 'button', class: 'btn small', 'data-key': 'door-encrypt-off' }, h('span', { text: 'Stop encrypting' }));
  off.addEventListener('click', () => setEncrypt(false, off));
  return h('div', { class: 'people-encrypted' },
    h('p', { class: 'note' }, icon('lock', 18), h('span', {}, h('strong', { text: 'People in a browser are encrypted here too. ' }), FIRST_TIME)),
    h('p', { class: 'row-sub detail-only' }, 'To check that it is really this PC, compare the SHA-256 fingerprint the browser shows for the certificate: ', h('span', { class: 'mono people-print', text: door.fingerprint })),
    off);
}

function steps(title, list, key, open) {
  return h('details', { class: 'people-steps', 'data-key': key, open: stepsOpen.get(key) ?? open ? '' : null },
    h('summary', { onclick: e => { stepsOpen.set(key, !e.currentTarget.parentElement.open); } }, h('span', { text: title }), h('span', { class: 'check-more' }, h('span', { class: 'closed', text: 'Show the steps' }), h('span', { class: 'opened', text: 'Hide the steps' }))),
    h('ol', {}, (list || []).map(t => h('li', { text: t }))));
}

function renderDoor() {
  const mode = door.mode;
  const others = (door.addresses || []).filter(a => a.kind !== 'tailscale');
  const choose = async (to, btn) => {
    if (to === 'off') return setDoor({ mode: 'off' }, btn, door.pcs?.length ? 'Saved: people can no longer connect. PCs you linked still work.' : 'Saved: nobody else can connect to this PC.');
    if (to === 'address') { pickAddress = true; renderDoor(); els.door.querySelector('.people-addresses input')?.focus(); return; }
    if (mode === 'off' && !(await confirmBox('Let the people you invite connect to this PC?', ['Atlas will answer on this computer\'s Tailscale address, for invited people only. They can ask questions, make pictures and download files a model writes for them. They cannot see or change files on this PC.', 'You can turn this off again at any time.'], 'Yes, through Tailscale', false))) return;
    return setDoor({ mode: 'tailscale' }, btn, 'Saved: people can connect through Tailscale.');
  };

  // The address list, when "Only at home, or through your own VPN" is being chosen or is the choice.
  let addressPart = null;
  if (pickAddress || mode === 'address') {
    let chosen = others.some(a => a.address === doorDraft.address) ? doorDraft.address : mode === 'address' && door.address ? door.address : (others[0]?.address || '');
    const list = others.length
      ? h('div', { class: 'people-addresses', role: 'radiogroup', 'aria-label': 'This computer\'s private network addresses' }, others.map((a, i) => {
        const r = h('input', { type: 'radio', name: 'door-address', id: 'door-a-' + i, value: a.address, checked: a.address === chosen, 'data-key': 'door-a-' + i });
        r.addEventListener('change', () => { chosen = doorDraft.address = a.address; });
        return h('label', { class: 'people-address', for: 'door-a-' + i }, r,
          h('span', {}, h('span', { class: 'strong mono', text: a.address }), h('span', { class: 'row-sub', text: a.words })));
      }))
      : h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: 'This computer has no other private network address right now. Connect to your home network or your VPN first.' }));
    const go = h('button', { type: 'button', class: 'btn', 'data-key': 'door-address-go', disabled: !others.length }, h('span', { text: mode === 'address' ? 'Use this address' : 'Let people connect at this address' }));
    go.addEventListener('click', async () => {
      const a = others.find(x => x.address === chosen);
      if (!a) return;
      const plain = a.kind === 'home';
      if (!(await confirmBox('Let people connect on this network?', [plain
        ? 'This is a home network. PCs you link are always encrypted by Atlas itself. When you invite a person, Atlas offers to encrypt their browser too.'
        : 'Atlas will answer on this address, for invited people only. Your VPN encrypts the connection.', 'You can turn this off again at any time.'], 'Yes, on this network', false))) return;
      setDoor({ mode: 'address', address: a.address }, go, 'Saved: people can connect at the address you chose.');
    });
    addressPart = h('div', { class: 'people-address-part' },
      h('p', { class: 'strong', text: 'Which address can the people you share with reach?' }), list,
      h('div', { class: 'row wrap' }, go, pickAddress && mode !== 'address' ? h('button', { type: 'button', class: 'btn', onclick: () => { pickAddress = false; renderDoor(); }, text: 'Cancel' }) : null));
  }

  // What is true right now: open with a link, or the reason it is not.
  let now = null;
  if (mode !== 'off' && door.open) {
    now = h('div', { class: 'people-open' },
      h('div', { class: 'row wrap' }, h('span', { class: 'pill go' }, icon('check', 14), 'Others can connect'), h('span', { class: 'row-sub', text: 'This is the link to send to the people you invite.' })),
      h('div', { class: 'people-link' }, h('span', { class: 'mono', id: 'door-link', text: door.webLink }), copyBtn(door.webLink, 'The link', 'door-copy')),
      // Linked PCs are always encrypted. The warning is for people in a browser, so it is here only once somebody uses one.
      !door.encrypted ? (door.guests ? plainWarning('door') : null) : door.plainNetwork ? encryptedNote() : null);
  } else if (mode !== 'off') {
    now = h('p', { class: 'note warn', role: 'status' }, icon('warn', 18), h('span', {}, h('strong', { text: 'Nobody can connect yet. ' }), door.problem || 'Atlas keeps trying.'));
  }

  // The port, for people who know what one is.
  const port = h('input', { type: 'number', id: 'door-port', min: 1024, max: 65535, value: doorDraft.port ?? door.port, 'data-key': 'door-port' });
  port.addEventListener('input', () => { doorDraft.port = port.value; });
  port.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!savePort.disabled) savePort.click(); } });
  const savePort = h('button', { type: 'button', class: 'btn small', 'data-key': 'door-port-save' }, h('span', { text: 'Save the port' }));
  savePort.addEventListener('click', () => {
    const n = Number(port.value);
    if (!Number.isInteger(n) || n < 1024 || n > 65535) { toast('The port is a whole number from 1024 to 65535.', true); return; }
    setDoor({ port: n }, savePort, `Saved: people connect through port ${n}.`);
  });

  swap(els.door,
    h('h2', { class: 'question', id: 'q-door', text: 'How do people reach this computer?' }),
    h('p', { class: 'question-sub', text: doorSentence() + ' Your own screens always stay on this PC only.' }),
    h('div', { class: 'options', role: 'radiogroup', 'aria-labelledby': 'q-door' },
      option(!pickAddress && mode === 'off', 'They cannot', door.pcs?.length ? 'People cannot connect. PCs you linked still work.' : 'Nobody else can connect to this PC yet.', 'Safest', 'door-off', btn => choose('off', btn)),
      option(!pickAddress && mode === 'tailscale', 'From anywhere, with the free app Tailscale', door.tailscale ? 'Private and encrypted between your devices and the people you share with.' : 'Private and encrypted. Tailscale is not running on this PC yet: the steps below say how.', 'Recommended', 'door-tailscale', btn => choose('tailscale', btn)),
      option(pickAddress || mode === 'address', 'Only at home, or through your own VPN', 'You pick the address.', '', 'door-address', btn => choose('address', btn))),
    addressPart, now,
    h('div', { class: 'people-help' },
      steps('How to set up Tailscale', door.help?.tailscale, 'help-tailscale', detailed() && mode === 'tailscale' && !door.open),
      steps('How to connect at home or through a VPN', door.help?.other, 'help-other', false)),
    h('div', { class: 'field inline detail-only people-port' }, h('label', { for: 'door-port', text: 'Port' }), port, savePort,
      h('span', { class: 'hint', text: 'The number after the colon in the link. Change it only if another program uses it.' })));
}

// ---------------- the people ----------------

function chooseGroup(p) {
  return modal(done => {
    const sel = h('select', { id: 'pg-group', 'data-key': 'pg-group' }, view.groups.map(g => h('option', { value: g.id, selected: g.id === p.groupId, text: g.name })));
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', text: 'Move them' });
    const form = h('form', {}, h('h2', { id: 'dialog-title', text: `Which group is ${p.name} in?` }),
      h('p', { text: 'A group decides which brains someone may use, how many requests a day, and whether they may make pictures.' }),
      h('div', { class: 'field' }, h('label', { for: 'pg-group', text: 'Group' }), sel), err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault(); go.disabled = true; done.busy(true);
      try { await api(`/api/people/${p.id}`, { method: 'PATCH', body: { groupId: sel.value } }); done(true); return; }
      catch (x) { err.textContent = x.message; err.hidden = false; done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    });
    return form;
  }, { calm: true });
}

function rename(p) {
  return modal(done => {
    const input = h('input', { type: 'text', id: 'pn-name', 'data-key': 'pn-name', value: p.name, maxlength: 60, autocomplete: 'off', spellcheck: 'false' });
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true }), go = h('button', { type: 'submit', class: 'btn primary', text: 'Save the name' });
    const form = h('form', {}, h('h2', { id: 'dialog-title', text: `Rename ${p.name}` }), h('div', { class: 'field' }, h('label', { for: 'pn-name', text: 'Name' }), input), err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) { err.textContent = 'Type a name first.'; err.hidden = false; input.focus(); return; }
      if (name === p.name) { done(false); return; }
      go.disabled = true; done.busy(true);
      try { await api(`/api/people/${p.id}`, { method: 'PATCH', body: { name } }); done(true); return; }
      catch (x) { err.textContent = x.message; err.hidden = false; done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    });
    queueMicrotask(() => input.select());
    return form;
  }, { calm: true });
}

function linkChat(p) {
  return modal(done => {
    const input = h('input', { type: 'text', id: 'pl-handle', 'data-key': 'pl-handle', placeholder: window.atlasLook?.view() === 'detailed' ? '@name:example.org' : '', autocomplete: 'off', spellcheck: 'false' });
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', text: 'Connect' });
    const form = h('form', {}, h('h2', { id: 'dialog-title', text: p.role === 'owner' ? 'Connect your chat account' : `Connect the chat account of ${p.name}` }),
      h('p', { text: 'When a message comes from this name in a Matrix chat, Atlas knows who is writing and what they may use.' }),
      h('div', { class: 'field' }, h('label', { for: 'pl-handle', text: 'Their Matrix name' }), input,
        h('span', { class: 'hint simple-only', text: 'This is the name their chat app shows for them. Copy it from the app and paste it here. With it, Atlas knows the messages are theirs.' }),
        h('span', { class: 'hint detail-only', text: 'It starts with @ and has a colon in it, for example @sam:example.org.' })), err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const handle = input.value.trim();
      if (!handle) { err.textContent = 'Type the Matrix name first.'; err.hidden = false; return; }
      go.disabled = true; done.busy(true);
      try { await api(`/api/people/${p.id}/link`, { method: 'POST', body: { kind: 'matrix', handle } }); done(true); return; }
      catch (x) { err.textContent = x.message; err.hidden = false; done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    });
    return form;
  }, { calm: true });
}

const pcTag = () => h('span', { class: 'tag pc-tag' }, icon('server', 13), h('span', { text: 'PC' }));

function personRow(p) {
  const owner = p.role === 'owner';
  const done = async (ok, words) => { if (ok) { toast(words); await load(); } };
  const b = (key, ico, label, fn, cls = '') => {
    const btn = h('button', { type: 'button', class: `btn small ${cls}`.trim(), 'data-key': `${key}-${p.id}` }, ico ? icon(ico, 15) : null, h('span', { text: label }));
    btn.addEventListener('click', () => fn(btn));
    return btn;
  };
  const pause = owner ? null : p.paused
    ? b('p-resume', 'open', 'Resume', btn => act(btn, async () => { await api(`/api/people/${p.id}`, { method: 'PATCH', body: { paused: false } }); toast(`${p.name} can use Atlas again.`); await load(); }), 'ghost')
    : b('p-pause', 'paused', 'Pause', btn => act(btn, async () => { await api(`/api/people/${p.id}`, { method: 'PATCH', body: { paused: true } }); toast(`${p.name} is paused. They are told the owner has paused their use.`); await load(); }), 'ghost');
  const acts = [b('p-rename', 'pencil', 'Rename', async () => done(await rename(p), 'Saved.'))];
  if (!owner) acts.push(b('p-group', 'people', 'Change group', async () => done(await chooseGroup(p), `${p.name} was moved.`)));
  if (!owner && detailed()) acts.push(b('p-pc', 'server', p.pc ? 'This is a person, not a PC' : 'This is another PC', btn => act(btn, async () => {
    await api(`/api/people/${p.id}`, { method: 'PATCH', body: { pc: !p.pc }, pinFor: p.pc ? `mark ${p.name} as a person` : `mark ${p.name} as a PC` });
    toast(p.pc ? `Saved: ${p.name} counts as a person.` : `Saved: ${p.name} counts as another PC. What it sends here is never passed on to a third PC.`); await load();
  })));
  if (!p.pc) acts.push(b('p-link', 'try', owner ? 'Connect your chat account' : 'Connect their chat account', async () => done(await linkChat(p), 'The chat account is connected.')));
  if (!owner) {
    acts.push(b('p-signout', 'lock', 'Sign out everywhere', async btn => {
      if (!(await confirmBox(`Sign ${p.name} out everywhere?`, `Every phone and computer ${p.name} signed in on will stop working with Atlas. They stay on your list, and you can send them a new invitation.`, 'Sign them out'))) return;
      act(btn, async () => { await api(`/api/people/${p.id}/sign-out`, { method: 'POST' }); toast(`${p.name} is signed out everywhere.`); await load(); });
    }));
    acts.push(b('p-remove', 'remove', 'Remove', async btn => {
      if (!(await confirmBox(`Remove ${p.name}?`, `${p.name} is signed out everywhere and taken off your list. The counts of what they did stay in Activity.`, 'Remove them'))) return;
      act(btn, async () => { await api(`/api/people/${p.id}`, { method: 'DELETE' }); toast(`${p.name} was removed.`); await load(); });
    }, 'quiet-danger'));
  }
  const handles = (p.handles || []).map(x => h('span', { class: 'people-handle' }, h('span', { class: 'mono', text: x.handle }),
    h('button', { type: 'button', class: 'linkish', 'data-key': `p-unlink-${p.id}`, 'aria-label': `Disconnect ${x.handle}`, onclick: async e => {
      if (!(await confirmBox('Disconnect this chat account?', `Messages from ${x.handle} will no longer count as ${owner ? 'you' : p.name}.`, 'Disconnect it'))) return;
      act(e.currentTarget, async () => { await api(`/api/people/${p.id}/unlink`, { method: 'POST', body: { kind: x.kind, handle: x.handle } }); toast('The chat account is disconnected.'); await load(); });
    } }, 'Disconnect')));
  const facts = owner
    ? [['Used today', plural(p.today, 'request')]]
    : [['Group', groupName(p.groupId)], ['Used today', plural(p.today, 'request')], ['Last seen', p.lastSeen ? ago(p.lastSeen) : 'Not yet'], ['Signed in on', p.keys ? plural(p.keys, 'device') : 'No device']];
  const [set, fold] = rowFold(opened, p.id, 'p-set-' + p.id, p.name, renderList, () => [
    h('p', { class: 'row-sub', text: p.pc ? `${p.name} is a linked PC. It sends requests here for its owner.` : owner ? 'Connect your chat account, so that Atlas knows it is you when you write to it from a chat app.' : `Connect their chat account, so that ${p.name} can write to Atlas from a chat app. Set it up first under "Chat apps".` }),
    handles.length ? h('div', { class: 'person-handles detail-only' }, h('span', { class: 'row-sub', text: 'Chat accounts:' }), handles) : null,
    handles.length ? h('p', { class: 'row-sub simple-only', text: `${plural(handles.length, 'chat account')} connected. The Detailed view shows them.` }) : null,
    h('div', { class: 'row wrap person-acts' }, acts)]);
  return h('li', { class: `who${p.paused ? ' is-paused' : ''}` },
    h('div', { class: 'who-head' },
      h('span', { class: 'person-ico', 'aria-hidden': 'true' }, icon(owner ? 'key' : p.pc ? 'server' : 'people', 17)),
      h('div', { class: 'who-words' },
        h('div', { class: 'who-name' }, h('strong', { class: 'person-name', text: p.name }), owner ? h('span', { class: 'tag', text: 'You, the owner' }) : null, p.pc ? pcTag() : null,
          p.paused ? h('span', { class: 'pill pause' }, icon('paused', 13), 'Paused by you') : null),
        factsLine(facts)),
      h('div', { class: 'who-acts' }, pause, set)),
    fold);
}

function renderList() {
  const people = view.people || [], invites = view.invites || [];
  const others = people.filter(p => p.role !== 'owner').length;
  swap(els.list,
    others && !view.othersAllowed ? h('p', { class: 'note warn pad' }, icon('warn', 18), h('span', { text: 'Everyone else is told the owner is not taking requests.' })) : null,
    h('ul', { class: 'who-rows', 'aria-label': 'People' }, people.map(personRow)),
    others || invites.length ? null : h('p', { class: 'empty who-empty', text: 'Nobody else yet. Make an invitation, and the person appears here when they have used it.' }),
    invites.length ? [h('h2', { class: 'who-title', text: 'Invitations not used yet' }), h('ul', { class: 'who-rows' }, invites.map(inviteRow))] : null);
}

function inviteRow(i) {
  const cancel = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'inv-cancel-' + i.id, 'aria-label': `Take the invitation for ${i.name} back` }, h('span', { text: 'Take back' }));
  cancel.addEventListener('click', async () => {
    if (!(await confirmBox(`Take the invitation for ${i.name} back?`, 'Its code stops working at once.', 'Take the invitation back', true, 'Keep it'))) return;
    act(cancel, async () => { await api(`/api/people/invites/${i.id}`, { method: 'DELETE' }); toast('The invitation was taken back.'); if (fresh && fresh.name === i.name) fresh = null; await load(); });
  });
  return h('li', { class: 'who' }, h('div', { class: 'who-head' }, h('span', { class: 'person-ico', 'aria-hidden': 'true' }, icon('clock', 17)),
    h('div', { class: 'who-words' }, h('div', { class: 'who-name' }, h('strong', { class: 'person-name', text: i.name }), i.pc ? pcTag() : null), h('div', { class: 'row-sub', text: `${groupName(i.groupId)}. Works until ${when(i.expiresAt)}.` })),
    h('div', { class: 'who-acts' }, cancel)));
}

// ---------------- invitations ----------------

function renderInvite() {
  const d = inviteDraft;
  if (!view.groups.some(g => g.id === d.groupId)) d.groupId = view.groups[0]?.id || '';
  const name = h('input', { type: 'text', id: 'inv-name', value: d.name, maxlength: 60, autocomplete: 'off', 'data-key': 'inv-name', placeholder: 'For example: Sam' });
  const group = h('select', { id: 'inv-group', 'data-key': 'inv-group' }, view.groups.map(g => h('option', { value: g.id, selected: g.id === d.groupId, text: g.name })));
  const days = h('input', { type: 'number', id: 'inv-days', min: 1, max: 30, value: d.days, 'data-key': 'inv-days' });
  const pc = h('input', { type: 'checkbox', id: 'inv-pc', 'data-key': 'inv-pc', checked: !!d.pc });
  const both = h('input', { type: 'checkbox', id: 'inv-both', 'data-key': 'inv-both', checked: !!d.both });
  const bothLine = h('label', { class: 'check-line', for: 'inv-both', hidden: !d.pc }, both, h('span', {}, 'Link both ways',
    h('span', { class: 'check-sub', text: 'This PC may then also send work there. It needs a yes on both sides: the other owner ticks the same box when typing the code.' })));
  pc.addEventListener('change', () => { bothLine.hidden = !pc.checked; });
  const read = () => { d.both = both.checked; d.name = name.value; d.groupId = group.value; d.days = days.value; d.pc = pc.checked; };
  for (const el of [name, group, days, pc, both]) el.addEventListener('input', () => read());
  const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'inv-go' }, icon('plus', 17), h('span', { text: 'Make the invitation' }));
  const form = h('form', { class: 'people-invite-form', novalidate: '' },
    h('div', { class: 'field' }, h('label', { for: 'inv-name', text: 'Who is it for?' }), name),
    h('div', { class: 'people-two' },
      h('div', { class: 'field' }, h('label', { for: 'inv-group', text: 'Their group' }), group),
      h('div', { class: 'field' }, h('label', { for: 'inv-days', text: 'Works for how many days?' }), h('div', { class: 'row' }, days, h('span', { text: 'days (1 to 30)' })))),
    h('label', { class: 'check-line', for: 'inv-pc' }, pc, h('span', {}, 'This invitation is for another PC',
      h('span', { class: 'check-sub' }, 'You need this only for a PC that Atlas cannot find. The easy way, without a code, is ', h('a', { href: '#/people/pool', text: 'Link two PCs' }), '.'))),
    bothLine,
    inviteError ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: inviteError })) : null,
    h('div', { class: 'row end' }, go));
  form.addEventListener('submit', async e => {
    e.preventDefault(); read();
    const n = Number(d.days);
    inviteError = !view.groups.length ? 'Add a group first, under Groups. Everyone you invite is in one group.' : !d.name.trim() ? (d.pc ? 'Type a name for the other PC first.' : 'Type the name of the person first.') : !Number.isInteger(n) || n < 1 || n > 30 ? 'An invitation lasts from 1 to 30 days.' : '';
    if (inviteError) { renderInvite(); if (!d.name.trim()) els.invite.querySelector('#inv-name').focus(); return; }
    go.disabled = true;
    try {
      const out = await api('/api/people/invite', { method: 'POST', body: { name: d.name.trim(), groupId: d.groupId, days: n, pc: !!d.pc, ...(d.pc && d.both ? { both: true } : {}) } });
      fresh = out; inviteDraft = { name: '', groupId: d.groupId, days: 7, pc: false, both: false }; inviteError = '';
      await load(); renderInvite();
      els.invite.querySelector('.people-code')?.focus();
      return;
    } catch (x) { inviteError = x.cancelled ? '' : x.message; }
    renderInvite();
  });

  let made = null;
  if (fresh) {
    const link = fresh.pc ? door.link : door.webLink;      // another PC takes the link that starts with http, and encrypts by itself
    made = h('div', { class: 'people-fresh', role: 'status' },
      h('p', { class: 'people-fresh-title' }, icon('check', 18), h('span', { text: `The invitation for ${fresh.name} is ready` })),
      h('p', { class: 'strong', text: fresh.pc ? 'Give the owner of that PC the link and this code. They type both under "Share with other PCs". The code works once.' : 'Send them the link and this code. The code works once.' }),
      h('div', { class: 'people-code-row' }, h('span', { class: 'people-code mono', tabindex: '-1', id: 'inv-code', text: fresh.code }), copyBtn(fresh.code, 'The code', 'inv-copy-code')),
      door.open
        ? h('div', { class: 'people-link' }, h('span', { class: 'mono', text: link }), copyBtn(link, 'The link', 'inv-copy-link'))
        : h('p', { class: 'note warn' }, icon('warn', 18), h('div', {}, h('span', { text: 'There is no link yet, because nobody outside this PC can reach Atlas. Choose how people reach it, and the link appears here.' }),
          h('div', {}, h('button', { type: 'button', class: 'btn small', 'data-key': 'inv-door', onclick: toDoor, text: 'Choose how people reach it' })))),
      fresh.pc || !door.open ? null : !door.encrypted ? plainWarning('inv') : door.plainNetwork ? h('p', { class: 'row-sub', text: 'Tell them: ' + FIRST_TIME }) : null,
      h('p', { class: 'row-sub', text: `Atlas does not keep the code, so it cannot be shown again. It works until ${when(fresh.expiresAt)}. If it gets lost, cancel the invitation and make a new one.` }),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', 'data-key': 'inv-done', onclick: () => { fresh = null; showInvite(false); } }, h('span', { text: 'I have sent it' }))));
  }

  swap(els.invite,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Invite someone' })),
    made || [
      h('p', { class: 'question-sub', text: 'An invitation is a code that works once. The person opens the link, types the code, and is signed in on that device.' }), form,
      h('p', { class: 'people-honest' }, icon('info', 16), h('span', { text: 'People you invite can ask questions, make pictures and download files a model writes for them. They cannot see or change files on this PC, and they never see your settings, your work, or each other.' }))]);
}

// ---------------- groups ----------------

function groupSentence(g) {
  const which = g.brains === 'local' ? 'Any brain on this PC' : g.brains.length ? plural(g.brains.length, 'chosen brain') : 'No brain yet';
  return `${which}. Up to ${plural(g.dailyJobs, 'request')} a day. ${g.pictures ? 'May make pictures.' : 'No pictures.'}`;
}

function editGroup(g) {
  const isNew = !g;
  const v = g ? { name: g.name, brains: g.brains === 'local' ? 'local' : [...g.brains], dailyJobs: g.dailyJobs, priority: g.priority, pictures: g.pictures } : { name: '', brains: 'local', dailyJobs: 100, priority: 5, pictures: true };
  return modal(done => {
    const name = h('input', { type: 'text', id: 'g-name', value: v.name, maxlength: 60, 'data-key': 'g-name', placeholder: 'For example: Grandchildren' });
    const daily = h('input', { type: 'number', id: 'g-daily', min: 1, max: 100000, value: v.dailyJobs, 'data-key': 'g-daily' });
    const prio = h('input', { type: 'number', id: 'g-prio', min: 0, max: 8, value: v.priority, 'data-key': 'g-prio' });
    const pics = h('input', { type: 'checkbox', id: 'g-pics', checked: v.pictures, 'data-key': 'g-pics' });
    const list = h('div', { class: 'people-brain-ticks' });
    const all = brainsOnState().filter(b => !b.caps?.video);
    const draw = () => {
      const chosen = v.brains === 'local' ? null : new Set(v.brains);
      swap(list,
        h('div', { class: 'options two', role: 'radiogroup', 'aria-label': 'Which brains' },
          option(v.brains === 'local', 'Brains on this PC', 'Every brain that runs on this computer, now and later.', '', 'g-local', () => { v.brains = 'local'; draw(); }),
          option(v.brains !== 'local', 'Only the ones I tick', 'You choose each brain below.', '', 'g-chosen', () => { v.brains = []; draw(); })),
        chosen ? (all.length ? h('div', { class: 'people-ticks' }, all.map(b => {
          const c = h('input', { type: 'checkbox', checked: chosen.has(b.id), 'data-key': 'g-b-' + b.id });
          c.addEventListener('change', () => { if (c.checked) v.brains.push(b.id); else v.brains = v.brains.filter(x => x !== b.id); });
          return h('label', { class: 'check-line' }, c, h('span', {}, b.name, h('span', { class: 'check-sub', text: `${b.caps?.image && !b.caps?.text ? 'Draws pictures' : 'Writes answers'}, ${b.where || 'on this PC'}` })));
        })) : h('p', { class: 'empty', text: 'There are no brains yet. Add one on the Brains screen.' })) : null);
    };
    draw();
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'g-save', text: isNew ? 'Add the group' : 'Save the changes' });
    const form = h('form', { class: 'people-group-form' },
      h('h2', { id: 'dialog-title', text: isNew ? 'Add a group' : `Change the group "${g.name}"` }),
      h('div', { class: 'field' }, h('label', { for: 'g-name', text: 'Name of the group' }), name),
      h('p', { class: 'strong people-form-q', text: 'Which brains may they use?' }), list,
      h('div', { class: 'people-two' },
        h('div', { class: 'field' }, h('label', { for: 'g-daily', text: 'Requests a day, each person' }), daily),
        h('div', { class: 'field' }, h('label', { for: 'g-prio', text: 'Priority, 0 to 8' }), prio),
        h('span', { class: 'hint', text: 'A higher priority goes first. Your own work is always ahead of everyone.' })),
      h('label', { class: 'check-line' }, pics, h('span', {}, 'May make pictures', h('span', { class: 'check-sub', text: 'Pictures use the graphics card for longer than answers do.' }))),
      err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const body = { name: name.value.trim(), brains: v.brains, dailyJobs: Number(daily.value), priority: Number(prio.value), pictures: pics.checked };
      const say = t => { err.textContent = t; err.hidden = false; };
      if (!body.name) return say('Give the group a name.');
      if (body.brains !== 'local' && !body.brains.length) return say('Tick at least one brain, or choose "Brains on this PC".');
      go.disabled = true; done.busy(true);
      try { await api(isNew ? '/api/groups' : `/api/groups/${g.id}`, { method: isNew ? 'POST' : 'PATCH', body }); done(true); return; }
      catch (x) { say(x.message); done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    });
    return form;
  }, { calm: true });
}

function renderGroups() {
  const after = async (ok, words) => { if (ok) { toast(words); await load(); } };
  const add = h('button', { type: 'button', class: 'btn small', 'data-key': 'g-add' }, icon('plus', 15), h('span', { text: 'Add a group' }));
  add.addEventListener('click', async () => after(await editGroup(null), 'The group was added.'));
  swap(els.groups,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Groups' }), add),
    h('p', { class: 'question-sub', text: 'A group says what its people may use. Everyone you invite is in one group, so one group always stays.' }),
    h('ul', { class: 'people-groups' }, view.groups.map(g => {
      const change = h('button', { type: 'button', class: 'btn small ghost', 'aria-label': `Change the group "${g.name}"`, 'data-key': 'g-edit-' + g.id }, icon('pencil', 15), h('span', { text: 'Change' }));
      change.addEventListener('click', async () => after(await editGroup(g), 'The group was changed.'));
      const del = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'g-del-' + g.id }, icon('remove', 15), h('span', { text: 'Delete' }));
      del.addEventListener('click', async () => {
        if (!(await confirmBox(`Delete the group "${g.name}"?`, 'A group can only be deleted when nobody is in it.', 'Delete the group'))) return;
        act(del, async () => { await api(`/api/groups/${g.id}`, { method: 'DELETE' }); toast('The group was deleted.'); await load(); });
      });
      const names = g.brains === 'local' ? '' : g.brains.map(id => brainsOnState().find(b => b.id === id)?.name || 'a brain that was removed').join(', ');
      return h('li', {},
        h('div', { class: 'grow' },
          h('div', { class: 'strong' }, g.name, h('span', { class: 'people-members', text: g.members ? plural(g.members, 'person', 'people') : 'nobody yet' })),
          h('div', { class: 'row-sub', text: groupSentence(g) }),
          h('div', { class: 'row-sub detail-only', text: `${names ? 'Brains: ' + names + '. ' : ''}Priority ${g.priority} of 8.` })),
        h('div', { class: 'row wrap' }, change, view.groups.length > 1 ? del : null));
    })));
}
