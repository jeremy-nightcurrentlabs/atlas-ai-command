// Asking another PC to share: the line at the top of every screen that says who asks for what, with Decline and Allow, the answer
// to what this PC asked, and the box to ask with. The core does the work (src/core/asks.ts); this only shows it.
//   - Nothing is allowed by accident: the buttons wake up a moment after a question appears, and Allow first says what it means.
//   - What the other PC wrote is shown in quotation marks, as its words and not as Atlas's.
import { h, swap, api, modal, confirmBox, toast } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';
import { timeBox } from './guards.js';

const ARM_MS = 700, MOST = 3;
let live, box;
const rows = new Map();           // the lines on the screen, by the id of their question
const gone = new Set();           // answered here a moment ago

// Whole sentences, with the name inside: in some languages it does not stand first.
const WANTS = { card: n => `${n} asks to use this graphics card.`, work: n => `${n} asks this PC to take its requests.` };
const GAVE = { card: n => `${n} lends you its graphics card.`, work: n => `${n} takes your requests now.` };
const REFUSED = { card: n => `${n} said no to lending its graphics card.`, work: n => `${n} said no to taking your requests.` };
const WHY = { card: ' It is for models that are too big for one PC.', work: ' They wait or fail there until you do.' };

export function init(l) {
  live = l;
  box = h('div', { id: 'asks-lines', class: 'asks-lines', role: 'region', 'aria-label': 'Requests between your PCs', hidden: true });
  document.getElementById('top-lines').prepend(box);
  live.on('state', draw);
}

function draw() {
  const { asks = [], sent = [] } = live.state?.asks || {};
  for (const b of document.querySelectorAll('button[data-ask]')) { const words = b.lastElementChild, now = label(b.dataset.ask); if (words.textContent !== now) words.textContent = now; }
  const all = [...asks.filter(q => !gone.has(q.id)).map(q => ({ ...q, in: true })), ...sent.filter(q => q.state !== 'waiting' && !gone.has(q.id))];
  const ids = new Set([...asks, ...sent].map(q => q.id));
  for (const id of gone) if (!ids.has(id)) gone.delete(id);
  const list = all.slice(0, MOST), key = q => q.id + JSON.stringify([q.name, q.note, q.state]);
  for (const [id, row] of rows) { const q = list.find(x => x.id === id); if (!q || row.key !== key(q)) { row.el.remove(); rows.delete(id); } }
  // A line that is there already is left alone, so a button never moves from under a finger while the core sends news.
  for (const q of list) if (!rows.has(q.id)) { const el = q.in ? question(q) : answered(q); rows.set(q.id, { el, key: key(q) }); box.append(el); }
  box.querySelector('.asks-more')?.remove();
  if (all.length > MOST) box.append(h('p', { class: 'asks-more', text: `And ${all.length - MOST} more. They appear here when these are answered.` }));
  box.hidden = !list.length;
}
const line = (ico, words, ...buttons) => h('div', { class: 'approval-banner', role: 'status' }, icon(ico, 22), h('div', { class: 'grow' }, words), h('div', { class: 'asks-acts' }, buttons));
const button = (key, cls, text, fn, off = false) => h('button', { type: 'button', class: 'btn ' + cls, 'data-key': key, disabled: off, onclick: e => fn(e.currentTarget), text });

// ---------------- another PC asks this one ----------------

function question(q) {
  const no = button('ask-no-' + q.id, '', 'Decline', () => say(q, { yes: false }, [no, yes]), true);
  const yes = button('ask-yes-' + q.id, 'primary', 'Allow...', () => allow(q), true);
  setTimeout(() => { no.disabled = yes.disabled = false; }, ARM_MS);
  return line('server', [h('strong', { text: WANTS[q.what](q.name) }), h('span', { class: 'approval-banner-sub', text: WHY[q.what] }),
    q.note ? h('span', { class: 'asks-note' }, h('span', { text: 'It says:' }), ' ', h('q', { class: 'given-name', translate: 'no', dir: 'auto', text: q.note })) : null], no, yes);
}

const send = (q, body, pinFor) => api(`/api/asks/${q.id}`, { method: 'POST', body, pinFor });
function done(q, words) { gone.add(q.id); draw(); toast(words); }

async function say(q, body, buttons) {
  for (const b of buttons) b.disabled = true;
  try { await send(q, body); done(q, `Declined. ${q.name} is told.`); }
  catch (e) { if (e.status === 404) done(q, 'That PC is no longer asking.'); else toast(e.message, true); }
  for (const b of buttons) b.disabled = false;
}

async function allow(q) {
  const pinFor = q.what === 'card' ? `lend this graphics card to ${q.name}` : `take requests from ${q.name}`;
  const post = async body => { try { await send(q, body, pinFor); } catch (e) { if (e.status === 404) { gone.add(q.id); draw(); } throw e; } };
  // Neither the card nor an answer goes out while this PC is held or takes nothing from others, so a yes turns that on, and says so.
  const words = [];
  if (live.state?.switch?.state !== 'open') words.push('Atlas on this PC is paused or held. A yes opens it again, and work that waits here starts.');
  if (live.state?.othersAllowed === false) words.push('This PC takes no requests from others now. A yes turns that on for every person and PC you let in, not only for this one.');
  if (q.what === 'card') {
    const open = words.length > 0, ok = await timeBox({
      kicker: 'Another PC asks to share', title: `Lend this graphics card to ${q.name}?`,
      words: [...words, `A part of a big model from ${q.name} then runs on this PC, while Atlas here is open.`, 'Your own work comes first: when it needs the card, Atlas takes it back.',
        'Parts of their models are kept on this disk, up to 40 GB, so that they load faster the next time. They are deleted when you lend to nobody any more.'],
      riskTitle: 'Only for a PC you trust fully',
      risk: 'The program that does this was not made to stand up to a hostile owner: someone who controls that PC and means harm could use it to break into this one. Say yes only for your own PCs, or for someone you trust fully.',
      times: [{ minutes: 60, name: '1 hour', tag: 'Safest' }, { minutes: 480, name: '8 hours' }, { minutes: null, name: 'Always, until I turn it off' }], first: 60,
      after: 'You can stop lending at any moment on the Brains screen, under Across PCs.',
      okLabel: m => (m === null ? 'Yes, always' : m === 60 ? 'Yes, for 1 hour' : 'Yes, for 8 hours'),
      send: minutes => post({ yes: true, minutes, open }),
    });
    if (ok) done(q, `Saved: ${q.name} may use this graphics card.`);
    return;
  }
  words.push(`You could see what ${q.name} sends, and its requests wait in line behind yours.`);
  if (!(await confirmBox(`Take requests from ${q.name}?`, words, 'Yes, take them', false))) return;
  try { await post({ yes: true }); done(q, `Saved: this PC takes requests from ${q.name}.`); }
  catch (e) { if (!e.cancelled) toast(e.message, true); }
}

// ---------------- what became of what this PC asked ----------------

const until = q => ` The loan ends at ${new Date(q.until).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}.`;
function answered(q) {
  const yes = q.state === 'yes', card = q.what === 'card';
  const words = yes ? GAVE[q.what](q.name) : q.state === 'no' ? REFUSED[q.what](q.name) : `${q.name} did not answer your request.`;
  const ok = button('ask-ok-' + q.id, 'small', 'OK', async () => { gone.add(q.id); draw(); try { await api(`/api/asks/${q.id}`, { method: 'DELETE' }); } catch (e) { gone.delete(q.id); toast(e.message, true); } });
  return line(yes ? 'check' : 'info', [h('strong', { text: words }),
    yes ? h('span', { class: 'approval-banner-sub' }, h('span', { text: card ? ' Big models on this PC can use it.' : ' Pick one of its models, or let Atlas choose.' }), q.until ? h('span', { text: until(q) }) : null) : null], ok);
}

// ---------------- asking ----------------

const CHOICES = [
  ['card', 'Its graphics card', 'For models that are too big for this PC alone. They then run on both cards together.', 'It lends you this already.'],
  ['work', 'To take my requests', 'When it is paused, or takes no requests from other PCs.', 'It takes your requests already.'],
];

/** A button that opens the box. peer: the PC that is chosen in it from the start. what: 'card' or 'work'. */
export const askButton = (key, { peer = '', what = 'card', cls = '' } = {}) => h('button', { type: 'button', class: ('btn ' + cls).trim(), 'data-key': key, 'data-ask': peer, onclick: () => askBox({ peer, what }) }, icon('hand', 16), h('span', { text: label(peer) }));
const label = peer => ((live?.state?.asks?.sent || []).some(q => q.peer === peer && q.state === 'waiting') ? 'Asked, no answer yet' : 'Ask to share');

/** Asks the owner of a linked PC to share something. */
export async function askBox({ peer = '', what = 'card' } = {}) {
  let view;
  try { view = await api('/api/asks', { noPin: true }); } catch (e) { toast(e.message, true); return; }
  if (!view.on || !view.peers.length) { toast('Link another PC first. Then you can ask it to share.', true); return; }
  let to = view.peers.some(p => p.id === peer) ? peer : (view.peers.find(p => p.reachable) || view.peers[0]).id, note = '';
  await modal(close => {
    const body = h('div', { class: 'ask-box' });
    const paint = () => {
      const p = view.peers.find(x => x.id === to), waits = w => view.sent.find(q => q.peer === to && q.what === w && q.state === 'waiting'), free = w => !p.has[w] && !waits(w);
      if (!free(what)) what = CHOICES.map(c => c[0]).find(free) || what;
      const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
      const pc = h('select', { id: 'ask-pc', 'data-key': 'ask-pc' }, view.peers.map(x => h('option', { value: x.id, selected: x.id === to, class: 'person-name', text: x.name })));
      pc.addEventListener('change', () => { to = pc.value; paint(); body.querySelector('#ask-pc').focus(); });
      const words = h('input', { type: 'text', id: 'ask-note', 'data-key': 'ask-note', maxlength: 140, value: note, autocomplete: 'off', placeholder: 'For example: for the big coding model, about an hour' });
      words.addEventListener('input', () => { note = words.value; });
      const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'ask-go', disabled: !free(what), text: 'Send the request' });
      const form = h('form', { novalidate: '' },
        h('div', { class: 'field' }, h('label', { for: 'ask-pc', text: 'Which PC?' }), pc, p.reachable ? null : h('span', { class: 'hint', text: `${p.name} does not answer right now, so it cannot be asked.` })),
        h('fieldset', { class: 'lift-times share-what' }, h('legend', { text: 'What do you ask for?' }), CHOICES.map(([id, name, sub, has]) => {
          const w = waits(id), input = h('input', { type: 'radio', name: 'ask-what', value: id, checked: id === what && free(id), disabled: !free(id), 'data-key': 'ask-what-' + id });
          input.addEventListener('change', () => { what = id; });
          const back = w ? button('ask-back-' + id, 'small', 'Take it back', async b => { b.disabled = true; try { view = await api(`/api/asks/${w.id}`, { method: 'DELETE' }); } catch (e) { toast(e.message, true); } paint(); }) : null;
          return h('div', { class: 'share-row' }, h('label', { class: 'lift-time' }, input, h('span', {}, h('span', { text: name }), h('span', { class: 'check-sub', text: p.has[id] ? has : w ? 'You asked. It is waiting for an answer there.' : sub }))), back);
        })),
        h('div', { class: 'field' }, h('label', { for: 'ask-note', text: 'A note for its owner (if you like)' }), words),
        what === 'card' && free('card') ? h('p', { class: 'row-sub', text: 'After a yes, big models here use that card by themselves. That PC is sent numbers and not your words, but a skilled owner there could work some of them out.' }) : null,
        err, h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', 'data-key': 'ask-close', onclick: () => close(), text: 'Close' }), go));
      form.addEventListener('submit', async e => {
        e.preventDefault(); if (go.disabled) return;
        go.disabled = true; close.busy(true);
        try {
          const r = await api('/api/asks', { method: 'POST', body: { peer: to, what, note }, pinFor: `ask ${p.name} to share` });
          close.busy(false); close();
          toast(r.state === 'already' ? `${p.name} shares this with you already.` : `Sent. ${p.name} now shows your request. You see the answer here.`);
          return;
        } catch (x) { err.textContent = x.cancelled ? 'The PIN was not entered, so nothing was sent.' : x.message; err.hidden = false; close.busy(false, x.message); }
        go.disabled = false;
      });
      swap(body, h('h2', { id: 'dialog-title', text: 'Ask another PC to share' }), h('p', { text: 'Its owner sees your request at the top of their Atlas, with Allow and Decline. Nothing is shared before they say yes.' }), form);
    };
    paint();
    return body;
  }, { calm: true });
}
