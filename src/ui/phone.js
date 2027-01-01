// The owner's own phone, on the People screen: a code that lets one phone in, and the phones that are in.
// A phone sees what Atlas is doing and can answer its questions, so it is kept apart from invitations.
import { h, swap, api, act, toast, confirmBox, ago, when } from './util.js';
import { icon } from './icons.js';

let el, live, view = null, error = '', draft = '', copy = () => null, again = () => {};
let fresh = null;            // the code just made: it is shown once, here
let count = -1, end = 0, wall = null, net = '';

/** el: the panel it draws in. copyBtn: the Copy button of the People screen. reload: reads that screen again. */
export function init(panel, l, copyBtn, reload) {
  el = panel; live = l; copy = copyBtn; again = reload;
  live.on('state', st => { const n = st.parts?.phones?.count ?? 0; if (n !== count) { count = n; if (!el.closest('[hidden]')) load(true); } });
}

export async function load(changed = false) {
  const had = view?.phones.length ?? 0;
  try { view = await api('/api/phones', { noPin: true }); error = ''; } catch (e) { error = e.message; }
  // The phone has used the code: it is in, so the code is put away.
  if (changed && fresh && view && !view.waiting && view.phones.length > had) { toast(`${fresh.name} can manage Atlas now.`); fresh = null; }
  render();
}

function madeCode() {
  const over = Date.now() >= fresh.until;
  const done = h('button', { type: 'button', class: 'btn', 'data-key': 'phone-cancel' }, h('span', { text: over ? 'Put away' : 'Cancel this code' }));
  done.addEventListener('click', () => act(done, async () => { await api('/api/phones/code/cancel', { method: 'POST', noPin: true }); fresh = null; await load(); }));
  return h('div', { class: 'people-fresh', role: 'status' },
    h('p', { class: 'people-fresh-title' }, icon('key', 18), h('span', { text: `The code for ${fresh.name}` })),
    h('p', { class: 'strong', text: 'Only for a phone of your own. Never send this code to anyone: whoever uses it can say yes in your name.' }),
    h('ol', { class: 'chat-steps' },
      h('li', { text: 'On the phone, open the Atlas app and type this link. A browser works too.' }),
      view?.home ? h('li', { text: 'The phone has to be on the Wi-Fi of this PC.' }) : null,
      h('li', { text: 'Type the code. If the phone is signed in as a guest, press "Sign out" there first.' })),
    h('div', { class: 'people-link' }, h('span', { class: 'mono', id: 'phone-link', text: fresh.link }), copy(fresh.link, 'The link', 'phone-copy-link')),
    h('div', { class: 'people-code-row' }, h('span', { class: 'people-code mono', tabindex: '-1', id: 'phone-code', text: fresh.code }), copy(fresh.code, 'The code', 'phone-copy-code')),
    h('p', { class: 'row-sub', text: over ? 'This code has run out. Make a new one.' : `It works once, until ${when(fresh.until)}.` }),
    wallNote(),
    h('div', { class: 'row end' }, done));
}

/** A firewall that keeps the phone out says nothing on the phone, so it is said here. */
async function askWall() { try { ({ wall } = await api('/api/phones/wall', { noPin: true })); } catch { wall = null; } render(); }
function wallNote() {
  if (!wall || wall.state === 'open') return null;
  const go = wall.can ? h('button', { type: 'button', class: 'btn small', 'data-key': 'phone-wall' }, icon('unlock', 15), h('span', { text: 'Let Atlas through' })) : null;
  go?.addEventListener('click', () => act(go, async () => { await api('/api/link/firewall', { method: 'POST', body: {}, pinFor: 'let Atlas through the firewall' }); toast('Your phone can reach Atlas now.'); await askWall(); }));
  const shut = wall.state === 'shut';
  return h('div', { class: 'note warn' }, icon('warn', 18), h('div', { class: 'grow' },
    h('strong', { text: shut ? 'Windows Firewall keeps your phone out. ' : 'A firewall is on. ' }),
    h('span', { text: wall.can ? (shut ? 'Let Atlas through first. Windows asks you for permission.' : 'If the phone gets no answer, let Atlas through.')
      : wall.command ? 'If the phone gets no answer, type this in a terminal here:' : 'An administrator can allow Atlas in the settings of Windows Firewall.' }),
    wall.command ? h('code', { class: 'link-command mono', text: wall.command }) : null), go);
}

/** Opens the door on the home network, encrypted. The phone app then checks the certificate with the code. */
function homeWifi(main) {
  const { nets } = view;
  if (!nets.length) return null;
  if (!nets.some(n => n.address === net)) net = nets[0].address;
  const go = h('button', { type: 'button', class: main ? 'btn' : 'btn small', 'data-key': 'phone-home' }, icon('lock', main ? 17 : 15), h('span', { text: 'Use my home Wi-Fi' }));
  go.addEventListener('click', async () => {
    if (!(await confirmBox('Let your phone in over your home Wi-Fi?', ['Atlas answers on your home network, encrypted, and only to a phone or person that you gave a code.', view.open ? 'The link changes. Anybody who uses the old link needs the new one.' : 'It works while the phone is on the same network. You can turn this off again at any time, above.'], 'Yes, use my home Wi-Fi', false))) return;
    await act(go, async () => { await api('/api/door', { method: 'POST', body: { mode: 'address', address: net, encrypt: true }, pinFor: 'open Atlas on your home network' }); toast('Saved. Now make a code for your phone.'); await again(); });
  });
  if (nets.length < 2) return h('div', { class: main ? 'row end' : 'row' }, go);
  const pick = h('select', { id: 'phone-net', 'data-key': 'phone-net' }, nets.map(n => h('option', { value: n.address, text: `${n.name}, ${n.address}`, selected: n.address === net })));
  pick.addEventListener('change', () => { net = pick.value; });
  return h('div', {}, h('div', { class: 'field' }, h('label', { for: 'phone-net', text: 'Which network is the phone on?' }), pick), h('div', { class: main ? 'row end' : 'row' }, go));
}

function phoneRow(p) {
  const off = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'phone-off-' + p.id }, h('span', { text: 'Take off' }));
  off.addEventListener('click', async () => {
    if (!(await confirmBox(`Take ${p.name} off the list?`, 'It is signed out at once and cannot see or answer anything any more. To let it in again, make a new code.', 'Take it off'))) return;
    act(off, async () => { view = await api(`/api/phones/${p.id}`, { method: 'DELETE', noPin: true }); toast(`${p.name} is off the list.`); render(); });
  });
  return h('li', {}, h('div', { class: 'grow' }, h('div', { class: 'strong', text: p.name }), h('div', { class: 'row-sub', text: `Added ${when(p.addedAt)}. Last used ${ago(p.lastUsed)}.` })), off);
}

function form() {
  const name = h('input', { type: 'text', id: 'phone-name', value: draft, maxlength: 40, autocomplete: 'off', 'data-key': 'phone-name', placeholder: 'For example: My phone' });
  name.addEventListener('input', () => { draft = name.value; });
  const go = h('button', { type: 'submit', class: 'btn', 'data-key': 'phone-go' }, icon('plus', 17), h('span', { text: 'Make a code for my phone' }));
  const f = h('form', { novalidate: '' }, h('div', { class: 'field' }, h('label', { for: 'phone-name', text: 'What is the phone called?' }), name), h('div', { class: 'row end' }, go));
  f.addEventListener('submit', e => {
    e.preventDefault();
    act(go, async () => {
      fresh = await api('/api/phones/code', { method: 'POST', body: { name: draft.trim() || 'My phone' }, pinFor: 'let a phone manage Atlas' });
      draft = ''; wall = null; void askWall(); await load(); el.querySelector('#phone-code')?.focus();
      clearTimeout(end); end = setTimeout(() => { if (fresh) render(); }, Math.max(0, fresh.until - Date.now()) + 500);
    });
  });
  return f;
}

export function render() {
  if (!el) return;
  if (!view) { swap(el, h('h2', { text: 'Your own phone' }), error ? h('p', { class: 'note bad', text: error }) : null); return; }
  const ready = view.open && view.encrypted;
  swap(el,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Your own phone' })),
    h('p', { class: 'question-sub', text: 'See what Atlas is doing from your phone, stop or pause it, and say yes or no when it asks. This is for you alone. People you invite never get this.' }),
    fresh ? madeCode() : null,
    view.phones.length ? h('ul', { class: 'people-invites' }, view.phones.map(phoneRow)) : null,
    fresh ? null : ready ? form()
      : h('p', { class: 'note' }, icon('info', 18), h('span', { text: view.nets.length
        ? 'At home, your phone needs nothing but your own Wi-Fi. To reach Atlas from anywhere, choose "From anywhere, with the free app Tailscale" above instead.'
        : 'This PC is not on a home network right now. Connect it, or choose "From anywhere, with the free app Tailscale" above.' })),
    fresh || view.home ? null : homeWifi(!ready));
}
