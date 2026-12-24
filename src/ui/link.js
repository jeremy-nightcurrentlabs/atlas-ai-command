// Linking two PCs: the panel on the Pool tab, and the question that appears on every screen when another PC asks.
// The core does the work and says what happened (src/core/link.ts); this only shows it.
//   - The question is never answered by accident: its buttons wake up a moment after it appears, and closing the box
//     only puts it aside. A line at the top of the screen keeps it in sight.
import { h, swap, api, act, modal, toast, clearToast } from './util.js';
import { icon } from './icons.js';

const ARM_MS = 700;
let live, line, lineKey = '', box = null, shown = '';
const aside = new Set(), gone = new Set();
let after = () => {};             // draws the Pool tab again

// ---------------- the question from another PC ----------------

const asks = () => (live.state?.link?.asks || []).filter(q => !gone.has(q.id));

export function init(l) {
  live = l;
  line = h('div', { id: 'link-line', class: 'approval-banner', role: 'status', hidden: true });
  document.getElementById('top-lines').prepend(line);
  live.on('state', sync);
  setInterval(() => { if (!box && asks().some(q => !aside.has(q.id))) sync(); }, 1500);      // another box was in the way
}

function sync() {
  const list = asks(), now = list[0];
  const waits = !box && list.find(q => aside.has(q.id));
  const key = waits ? waits.id : '';
  if (key !== lineKey) {
    lineKey = key; line.hidden = !key;
    if (key) swap(line, icon('server', 22), h('div', { class: 'grow' }, h('strong', { text: `${waits.name} asks to be linked with this PC.` }), h('span', { class: 'approval-banner-sub', text: ' It is waiting for your answer.' })),
      h('button', { type: 'button', class: 'btn primary', 'data-key': 'link-answer-now', onclick: () => { aside.clear(); sync(); }, text: 'Answer now' }));
  }
  if (box) { if (!list.some(q => q.id === shown)) { const over = !gone.has(shown); box('closed'); if (over) toast('That PC is no longer asking.'); } return; }
  if (!now || aside.has(now.id) || document.querySelector('dialog[open]')) return;
  question(now);
}

/** The number both screens show, big enough to read across a room. */
const digits = n => h('p', { class: 'link-number', 'aria-label': 'The number is ' + n.replace(/\D/g, '').split('').join(' '), text: n });
const mineTick = id => h('input', { type: 'checkbox', id, 'data-key': id });
const mineLine = (box, name) => h('label', { class: 'check-line link-mine', for: box.id }, box, h('span', {}, `${name} is my own PC`,
  h('span', { class: 'check-sub', text: 'It may then send as many requests as it likes. Otherwise the limit of your first group holds (100 a day, unless you changed it).' })));

function question(q) {
  clearToast(); shown = q.id;
  modal(done => {
    box = done;
    const mine = mineTick('link-mine-in');
    const no = h('button', { type: 'button', class: 'btn', 'data-key': 'link-no', disabled: true }, icon('cross', 16), h('span', { text: 'Decline' }));
    const yes = h('button', { type: 'button', class: 'btn', 'data-key': 'link-yes', disabled: true }, icon('check', 16), h('span', { text: 'Accept' }));
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const say = async to => {
      no.disabled = yes.disabled = true; done.busy(true);
      try {
        await api(`/api/link/asks/${q.id}`, { method: 'POST', body: { yes: to, ...(to ? { mine: mine.checked } : {}) }, pinFor: `link this PC with ${q.name}` });
        gone.add(q.id); done.busy(false); done('answered');
        toast(to ? `Accepted. Now say yes on ${q.name} too: it asks whether both numbers are the same.` : `Declined. ${q.name} is not linked.`);
        return;
      } catch (e) { err.textContent = e.cancelled ? 'The PIN was not entered, so nothing was done.' : e.message; err.hidden = false; done.busy(false, e.message); }
      no.disabled = yes.disabled = false;
    };
    no.addEventListener('click', () => say(false)); yes.addEventListener('click', () => say(true));
    setTimeout(() => { no.disabled = yes.disabled = false; }, ARM_MS);
    return [
      h('span', { class: 'approval-kicker', text: 'Another PC asks to be linked' }),
      h('h2', { id: 'link-title', tabindex: '-1', autofocus: '', text: `Link this PC with ${q.name}?` }),
      h('p', { text: `Accept only if ${q.name} shows this same number right now:` }), digits(q.number),
      h('p', { text: 'Each PC may then use the models on the other one. What a request says can be seen by the owner of the PC that answers it. Neither PC can open the other one\'s files.' }),
      q.back === 'refused' || q.back === 'silent' ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `This PC cannot reach ${q.name} yet, so the link would work one way only. The firewall there is probably keeping this PC out.` })) : null,
      mineLine(mine, q.name), err,
      h('div', { class: 'approval-buttons' }, no, yes),
      h('p', { class: 'row-sub', text: `It asked from ${q.address}.` })];
  }, { calm: true, label: 'link-title', firm: true }).then(how => { box = null; if (how === null) aside.add(shown); shown = ''; sync(); });
}

// ---------------- the panel on the Pool tab ----------------

let view = null, error = '', address = '', pick = '', typing = false, lastSig = '', root = null;

export async function load() {
  try { view = await api('/api/link', { noPin: true }); error = ''; } catch (e) { error = e.message; }
  draw();
}
/** el: where to draw. again: called when a link was made, so the rest of the tab is read again. */
export function panel(el, l, again) {
  root = el; after = again;
  l.on('state', st => { const s = JSON.stringify([st.link, st.door, st.pool?.on, st.safety?.reach]); if (s === lastSig || root.closest('.subscreen')?.hidden) return; const was = view?.out?.state; lastSig = s; load().then(() => { if (view?.out?.state === 'linked' && was !== 'linked') after(); }); });
}

const NET = { home: 'Home network', tailscale: 'Tailscale', vpn: 'VPN' };
const NET_SUB = { home: 'For two PCs in the same house. Nothing to install.', tailscale: 'Also away from home. Tailscale must be signed in on both PCs with the same account, or shared between them.', vpn: 'Both PCs must be on this VPN.' };

async function send(btn, path, body, pinFor, ok) {
  await act(btn, async () => { view = await api('/api/link' + path, { method: 'POST', body: body ?? {}, pinFor }); if (ok) toast(ok); draw(); });
  if (view) load();
}
const button = (key, cls, ico, text, fn, off = false) => { const b = h('button', { type: 'button', class: 'btn ' + cls, 'data-key': key, disabled: off }, ico ? icon(ico, 16) : null, h('span', { text })); b.addEventListener('click', () => fn(b)); return b; };

function draw() {
  if (!root) return;
  const head = h('div', { class: 'panel-head' }, h('h2', { text: 'Link two PCs' }), view?.ready ? h('span', { class: 'pill go' }, icon('check', 14), 'This PC is ready') : null);
  if (!view) { swap(root, head, h('p', { class: error ? 'note bad' : 'working', text: error || 'Looking at this PC...' })); return; }
  const at = document.activeElement?.id === 'link-address';
  swap(root, head, ...(view.out ? asking(view.out) : view.ready ? search() : prepare()));
  if (at) document.getElementById('link-address')?.focus();
}

function nets() {
  if (view.nets.length < 2) return null;
  const now = view.nets.find(n => n.now) || view.nets.find(n => n.kind === 'home') || view.nets[0];
  if (!view.nets.some(n => n.address === pick)) pick = now.address;
  return h('div', { class: 'link-nets' }, h('p', { class: 'strong', id: 'q-link-net', text: 'Which network are both PCs on?' }),
    h('div', { class: 'people-addresses', role: 'radiogroup', 'aria-labelledby': 'q-link-net' }, view.nets.map((n, i) => {
      const r = h('input', { type: 'radio', name: 'link-net', id: 'link-net-' + i, checked: n.address === pick, 'data-key': 'link-net-' + i });
      r.addEventListener('change', () => { pick = n.address; draw(); });
      return h('label', { class: 'people-address', for: r.id }, r, h('span', {}, h('span', { class: 'strong', text: `${NET[n.kind]} (${n.address})` }), h('span', { class: 'row-sub', text: NET_SUB[n.kind] })));
    })));
}

function prepare() {
  const none = !view.nets.length, does = [
    'Other PCs on the network you choose can find this one by its name, and ask.',
    'Nothing is linked until you press Accept.',
    'Atlas may send your work to PCs you link, and no further than your own networks.',
    ...(view.address && pick && pick !== view.address ? ['People you invited must use a new link, because this PC moves to the other network.'] : [])];
  const choice = nets();
  return [
    h('p', { class: 'question-sub', text: 'Do this on both PCs. After that they find each other, one asks, and the other one shows Accept and Decline.' }),
    none ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: 'This PC is not on a home network, a VPN or Tailscale right now. Connect it to the same network as the other PC first.' })) : choice,
    h('ul', { class: 'link-does' }, does.map(t => h('li', { text: t }))),
    view.problem ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: view.problem })) : null,
    h('div', { class: 'row' }, button('link-ready', 'primary big', 'check', 'Get this PC ready', b => send(b, '/ready', pick ? { address: pick } : {}, 'get this PC ready to be linked', 'This PC is ready. Do the same on the other PC.'), none))];
}

function wall() {
  const w = view.wall;
  if (!w || w.state === 'open') return null;
  const fix = w.can ? button('link-wall', 'small', 'unlock', 'Let Atlas through', b => send(b, '/firewall', {}, 'let Atlas through the firewall', 'Windows lets other PCs on your networks reach Atlas now.')) : null;
  return h('div', { class: 'note warn link-wall' }, icon('warn', 18), h('div', { class: 'grow' },
    w.state === 'shut' ? h('span', {}, h('strong', { text: 'Windows Firewall keeps other PCs out. ' }), 'The other PC cannot find this one until Atlas is let through.', w.can ? ' Windows asks you for permission.' : ' An administrator can allow it in the settings of Windows Firewall.')
      : h('span', {}, h('strong', { text: 'A firewall is on. ' }), 'If the other PC cannot find this one, ', w.command ? 'type this in a terminal here:' : 'let Atlas through.'),
    w.command ? h('code', { class: 'link-command mono', text: w.command }) : null), fix);
}

const STATE = { ready: '', linked: 'Linked already', closed: 'Atlas is there, but not ready. Press "Get this PC ready" on that PC.', old: 'Its Atlas is too old. Update it there, or link with a code.' };

function search() {
  const look = button('link-look', view.found.length ? 'small' : 'primary', 'search', view.looking ? 'Looking...' : view.lookedAt ? 'Look again' : 'Find the other PC', b => send(b, '/look', {}, 'look for other PCs'), view.looking);
  const ask = to => b => send(b, '/ask', { address: to }, 'ask another PC to be linked');
  const input = h('input', { type: 'text', id: 'link-address', class: 'mono', value: address, maxlength: 60, autocomplete: 'off', spellcheck: 'false', 'data-key': 'link-address', placeholder: view.address });
  input.addEventListener('input', () => { address = input.value; });
  const form = h('form', { class: 'row wrap', novalidate: '' }, input, h('button', { type: 'submit', class: 'btn small', 'data-key': 'link-address-go', text: 'Ask this PC' }));
  form.addEventListener('submit', e => { e.preventDefault(); if (!address.trim()) { toast('Type the address the other PC shows first.', true); return; } ask(address.trim())(form.querySelector('button')); });
  const byHand = h('details', { class: 'people-steps', 'data-key': 'link-by-hand', open: typing ? '' : null }, h('summary', {}, h('span', { text: 'It is not in the list?' })),
    h('div', { class: 'link-by-hand' }, h('p', { text: 'Check that you pressed "Get this PC ready" on the other PC, and chose the same network there. You can also type the address that PC shows:' }), form));
  byHand.addEventListener('toggle', () => { typing = byHand.open; });
  const stop = button('link-off', 'small', 'eye', 'Stop being found', b => send(b, '/may-ask', { on: false }, 'stop other PCs from finding this one', 'Saved: other PCs can no longer find this one or ask. PCs you linked stay linked.'));
  return [
    h('p', { class: 'link-me' }, 'This PC is called ', h('strong', { text: view.name }), ' and its address is ', h('strong', { class: 'mono', text: view.address }), '.'),
    wall(),
    view.found.length ? h('ul', { class: 'people-rows link-found' }, view.found.map((f, i) => h('li', {}, h('span', { class: 'person-ico', 'aria-hidden': 'true' }, icon('server', 18)),
      h('span', { class: 'grow' }, h('span', { class: 'person-name', text: f.name || 'A PC with Atlas' }), h('span', { class: 'row-sub', text: [f.address, STATE[f.state]].filter(Boolean).join('. ') })),
      f.state === 'ready' ? button('link-ask-' + i, 'primary', 'send', 'Ask to link', ask(f.link)) : null))) : view.looking ? h('p', { class: 'working', role: 'status', text: 'Looking for other PCs on this network. This takes a few seconds.' })
      : view.foundWords ? h('p', { class: 'note', role: 'status' }, icon('info', 18), h('span', { text: view.foundWords })) : null,
    h('div', { class: 'row wrap link-acts' }, look, view.nets.length > 1 ? button('link-net-change', 'small', null, 'Use another network', () => changeNet()) : null, stop),
    byHand];
}

async function changeNet() {
  await modal(done => {
    const others = view.nets.filter(n => !n.now);
    return [h('h2', { id: 'dialog-title', text: 'Use another network' }), h('p', { text: 'Both PCs must use the same one. People you invited and PCs that are linked already need the new address.' }),
      h('div', { class: 'link-choices' }, others.map((n, i) => button('link-to-' + i, '', null, `${NET[n.kind]} (${n.address})`, b => { done(true); pick = n.address; send(b, '/ready', { address: n.address }, 'change the network for linking', 'Saved. Choose the same network on the other PC.'); }))),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }))];
  }, { calm: true });
}

let mineOut = false;
function asking(o) {
  const cancel = (text = 'Stop asking') => button('link-cancel', '', null, text, b => send(b, '/cancel'));
  if (o.state === 'linked' || o.state === 'failed' || o.state === 'no' || o.state === 'over') {
    const good = o.state === 'linked';
    const words = o.words || (o.state === 'no' ? `${o.name} said no. Nothing was linked.` : `${o.name} did not answer in time. Nothing was linked. You can ask again.`);
    return [h('p', { class: `note ${good ? '' : 'warn'}`, role: 'status' }, icon(good ? 'check' : 'warn', 18), h('span', { text: words })),
      good ? h('p', { class: 'question-sub', text: 'Next, say below what may go to other PCs, and whether models there may work on your files.' }) : wall(),
      h('div', { class: 'row' }, cancel(good ? 'Done' : 'Back'))];
  }
  if (o.state === 'linking') return [h('p', { class: 'working', role: 'status', text: `Linking with ${o.name}...` })];
  const mine = mineTick('link-mine-out'); mine.checked = mineOut; mine.addEventListener('change', () => { mineOut = mine.checked; });
  const back = o.back === 'refused' || o.back === 'silent' ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `${o.name} cannot reach this PC yet, so the link would work one way only. The firewall of this PC is probably keeping it out.` })) : null;
  return [
    h('p', { class: 'strong', role: 'status', text: o.state === 'yes' ? `${o.name} said yes.` : `Asking ${o.name}. Go to that PC and press Accept.` }),
    h('p', { text: `Does ${o.name} show this same number?` }), digits(o.number), back, back ? wall() : null,
    o.checked ? h('p', { class: 'working', text: `Waiting for the yes on ${o.name}...` }) : mineLine(mine, o.name),
    h('div', { class: 'row wrap' }, o.checked ? null : button('link-same', 'primary', 'check', 'Yes, it is the same number', b => send(b, '/confirm', { mine: mine.checked }, `link this PC with ${o.name}`)), cancel(o.checked ? 'Stop asking' : 'No, stop')),
    h('p', { class: 'row-sub', text: 'The number proves that you are talking to that PC, and not to somebody else on the network.' })];
}
