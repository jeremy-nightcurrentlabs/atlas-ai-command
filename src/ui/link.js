// Linking two PCs: one button, one box that shows how it goes, and the question that appears on every screen when
// another PC asks. The core does the work and says what happened (src/core/link.ts); this only shows it.
//   - The owner presses "Link another PC" on both PCs. The one that finds the other asks it, and Accept there does the rest.
//   - The question is never answered by accident: its buttons wake up a moment after it appears, and closing the box
//     only puts it aside. A line at the top of the screen keeps it in sight.
import { h, swap, api, act, modal, toast, clearToast, plural } from './util.js';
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
  live.on('state', st => { sync(); follow(st); });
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
  if (!now || aside.has(now.id)) return;
  if (link && document.querySelectorAll('dialog[open]').length === 1 && !link.last) link.done('question');       // the other PC was quicker: its question takes the place of this box
  if (document.querySelector('dialog[open]')) return;
  question(now);
}

/** The number both screens show, big enough to read across a room. */
const digits = n => h('p', { class: 'link-number', 'aria-label': 'The number is ' + n.replace(/\D/g, '').split('').join(' '), text: n });

function question(q) {
  clearToast(); shown = q.id;
  modal(done => {
    box = done;
    const no = h('button', { type: 'button', class: 'btn', 'data-key': 'link-no', disabled: true }, icon('cross', 16), h('span', { text: 'Decline' }));
    const yes = h('button', { type: 'button', class: 'btn', 'data-key': 'link-yes', disabled: true }, icon('check', 16), h('span', { text: 'Accept' }));
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const say = async to => {
      no.disabled = yes.disabled = true; done.busy(true);
      try {
        await api(`/api/link/asks/${q.id}`, { method: 'POST', body: { yes: to }, pinFor: `link this PC with ${q.name}` });
        gone.add(q.id); done.busy(false); done(to ? 'yes' : 'no');
        if (!to) toast(`Declined. ${q.name} is not linked.`);
        return;
      } catch (e) { err.textContent = e.cancelled ? 'The PIN was not entered, so nothing was done.' : e.message; err.hidden = false; done.busy(false, e.message); }
      no.disabled = yes.disabled = false;
    };
    no.addEventListener('click', () => say(false)); yes.addEventListener('click', () => say(true));
    setTimeout(() => { no.disabled = yes.disabled = false; }, ARM_MS);
    return [
      h('span', { class: 'approval-kicker', text: 'Another PC asks to be linked' }),
      h('h2', { id: 'link-title', tabindex: '-1', autofocus: '', text: `Link this PC with ${q.name}?` }),
      h('p', { text: `Press Accept if ${q.name} shows this same number right now:` }), digits(q.number),
      h('p', { text: 'Atlas then sets up and saves the link on both PCs. Each may use the models on the other one, and the owner of the PC that answers can see what a request says. Neither PC can open the other one\'s files.' }),
      q.back === 'refused' || q.back === 'silent' ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `This PC cannot reach ${q.name} yet, so the link would work one way only. The firewall there is probably keeping this PC out.` })) : null,
      err,
      h('div', { class: 'approval-buttons' }, no, yes),
      h('p', { class: 'row-sub', text: `It asked from ${q.address}.` })];
  }, { calm: true, label: 'link-title', firm: true }).then(how => { box = null; if (how === null) aside.add(shown); shown = ''; if (how === 'yes') open(q.id); else sync(); });
}

// ---------------- the box: looking, asking, and what became of it ----------------

let view = null, error = '', address = '', typing = false, lastSig = '', root = null;
let link = null;                  // the box while it is open: { done, body, id, last }

export async function load() {
  try { view = await api('/api/link', { noPin: true }); error = ''; } catch (e) { error = e.message; }
  draw(); drawBox();
}

/** The one button of linking. It stands on the Dashboard, the Mesh screen and the Pool tab. */
export const startLink = e => { e?.preventDefault?.(); open(); };
export const linkButton = (key, cls = 'primary') => h('button', { type: 'button', class: 'btn ' + cls, 'data-key': key, onclick: () => open() }, icon('plus', 17), h('span', { text: 'Link another PC' }));

/** id: a question that was just accepted here. Without it this PC looks for the other one, and asks it. */
function open(id = '') {
  if (link) return;
  modal(done => { link = { done, id, last: '', body: h('div', { class: 'link-box', 'aria-live': 'polite' }) }; return link.body; }, { calm: true, label: 'link-title', firm: true }).then(how => {
    const o = view?.out; link = null;
    // Leaving the box while the other PC has not answered means: stop asking. A result that was seen is put away.
    if (!id && o && how !== 'question' && o.state !== 'linking') api('/api/link/cancel', { method: 'POST', body: {} }).then(load, () => {});
    after(); sync();
  });
  drawBox();
  if (id) load(); else look();
}

async function look() {
  error = '';
  if (view) view.looking = true;
  drawBox();
  try {
    view = await api('/api/link/look', { method: 'POST', body: {}, pinFor: 'look for your other PC' });
    const ready = view.found.filter(f => f.state === 'ready');
    // Exactly one PC is ready: that is the one. The owner there still has to say yes.
    if (link && !view.out && !asks().length && ready.length === 1) return await ask(ready[0].link);
  } catch (e) { error = e.cancelled ? 'The PIN was not entered, so nothing was done.' : e.message; if (view) view.looking = false; }
  drawBox(); draw();
}
async function ask(to) {
  error = '';
  try { view = await api('/api/link/ask', { method: 'POST', body: { address: to }, pinFor: 'ask another PC to be linked' }); if (!link) api('/api/link/cancel', { method: 'POST', body: {} }).catch(() => {}); }
  catch (e) { error = e.cancelled ? 'The PIN was not entered, so nothing was done.' : e.message; }
  drawBox(); draw();
}

async function send(btn, path, body, pinFor, ok) {
  await act(btn, async () => { view = await api('/api/link' + path, { method: 'POST', body: body ?? {}, pinFor }); if (ok) toast(ok); });
  load();
}
const button = (key, cls, ico, text, fn, off = false) => { const b = h('button', { type: 'button', class: 'btn ' + cls, 'data-key': key, disabled: off }, ico ? icon(ico, 16) : null, h('span', { text })); b.addEventListener('click', () => fn(b)); return b; };
const title = text => h('h2', { id: 'link-title', tabindex: '-1', text });
const working = text => h('p', { class: 'working', role: 'status', text });
const close = (text = 'Close', cls = '') => button('link-close', cls, null, text, () => link?.done('closed'));

function drawBox() {
  if (!link) return;
  const now = link.id ? live.state?.link?.accepted?.find(a => a.id === link.id) || view?.accepted?.find(a => a.id === link.id) : view?.out;
  const what = link.id ? answered(now) : now ? asking(now) : looking();
  const key = document.activeElement?.closest?.('.link-box') ? document.activeElement.dataset.key : '';
  const at = key === 'link-address' ? document.activeElement.selectionStart : 0;
  swap(link.body, ...what);
  if (key) { const el = link.body.querySelector(`[data-key="${key}"]`); el?.focus(); if (key === 'link-address') el?.setSelectionRange(at, at); }
}

const STATE = { linked: 'Linked already', closed: 'Press "Link another PC" on that PC too', old: 'Its Atlas is too old. Update it there first.' };

function looking() {
  const found = view?.found || [], ready = found.filter(f => f.state === 'ready'), busy = !view || view.looking;
  if (error) return [title('Link another PC'), h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: error })), wall(), h('div', { class: 'row end' }, close(), button('link-look', 'primary', 'refresh', 'Try again', () => look()))];
  if (busy) return [title('Link another PC'), working('Looking for your other PC. This takes a few seconds.'), h('div', { class: 'row end' }, close('Cancel'))];
  const list = found.length ? h('ul', { class: 'people-rows link-found' }, found.map((f, i) => h('li', {}, h('span', { class: 'person-ico', 'aria-hidden': 'true' }, icon('server', 18)),
    h('span', { class: 'grow' }, h('span', { class: 'person-name', text: f.name || 'A PC with Atlas' }), h('span', { class: 'row-sub', text: [f.address, STATE[f.state]].filter(Boolean).join('. ') })),
    f.state === 'ready' ? button('link-ask-' + i, 'primary', null, 'Link this one', b => { b.disabled = true; ask(f.link); }) : null))) : null;
  if (ready.length) return [title('Which PC?'), list, byAddress(), h('div', { class: 'row end' }, close('Cancel'))];
  return [title('Now press it on the other PC'),
    h('p', { text: 'Open Atlas on the other PC and press "Link another PC" there too. This PC then shows you who asks, and you press Accept.' }),
    view.open ? working(`${view.name} can be found for ${minutes()}. Waiting for the other PC...`) : h('p', { class: 'note' }, icon('info', 18), h('span', { text: 'The time is up, so this PC can no longer be found. Press "Look again" when the other PC is ready.' })),
    list, wall(), byAddress(),
    h('div', { class: 'row end' }, close('Cancel'), button('link-look', '', 'refresh', 'Look again', () => look()))];
}
const minutes = () => plural(Math.max(1, Math.ceil((view.until - Date.now()) / 60_000)), 'more minute');

/** For a network where looking around does not work. */
function byAddress() {
  const input = h('input', { type: 'text', id: 'link-address', class: 'mono', value: address, maxlength: 60, autocomplete: 'off', spellcheck: 'false', 'data-key': 'link-address', 'aria-label': 'The address of the other PC', placeholder: '192.168.0.20' });
  input.addEventListener('input', () => { address = input.value; });
  const form = h('form', { class: 'row wrap', novalidate: '' }, input, h('button', { type: 'submit', class: 'btn small', 'data-key': 'link-address-go', text: 'Ask this PC' }));
  form.addEventListener('submit', e => { e.preventDefault(); if (address.trim()) ask(address.trim()); });
  const el = h('details', { class: 'people-steps', 'data-key': 'link-by-hand', open: typing ? '' : null }, h('summary', {}, h('span', { text: 'They do not find each other?' })),
    h('div', { class: 'link-by-hand' }, h('p', { text: 'Both PCs must be on the same home network (not its guest Wi-Fi), or both on Tailscale with the same account. You can also type the address of the other PC.' }),
      h('p', {}, 'This PC: ', h('strong', { class: 'mono', text: view.nets.map(n => n.address + (view.port === 47800 ? '' : ':' + view.port)).join(' or ') || 'no network' })), form));
  el.addEventListener('toggle', () => { typing = el.open; });
  return el;
}

function asking(o) {
  if (o.state === 'linked') return linked(o.words, o.peer, [h('p', { class: 'row-sub', text: `The number was ${o.number}. If ${o.name} showed another one, or nobody pressed Accept there, undo this link.` })],
    button('link-undo', '', null, 'Undo', async b => { await send(b, '/undo', {}, 'undo this link', 'The link was taken away again.'); if (!view?.out) link?.done('closed'); }));
  if (o.state === 'linking') return [title('Link another PC'), working(`${o.name} said yes. Setting up the link...`)];
  if (o.state !== 'waiting') {
    const words = o.words || (o.state === 'no' ? `${o.name} said no. Nothing was linked.` : `${o.name} did not answer in time. Nothing was linked.`);
    return [title('Not linked'), h('p', { class: 'note warn', role: 'status' }, icon('warn', 18), h('span', { text: words })), wall(),
      h('div', { class: 'row end' }, close(), button('link-again', 'primary', 'refresh', 'Try again', async b => { await send(b, '/cancel'); look(); }))];
  }
  const back = o.back === 'refused' || o.back === 'silent';
  return [title(`Press Accept on ${o.name}`), h('p', { text: 'It shows this same number:' }), digits(o.number),
    back ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `${o.name} cannot reach this PC yet, so the link would work one way only. The firewall of this PC is probably keeping it out.` })) : null, back ? wall() : null,
    working('Waiting for Accept. The rest is done for you.'),
    h('div', { class: 'row end' }, close('Stop asking'))];
}

/** This PC said yes. The other one now joins, and this one joins it back. */
function answered(a) {
  if (!a || a.state === 'over') return [title('Not linked'), h('p', { class: 'note warn', role: 'status' }, icon('warn', 18), h('span', { text: 'The other PC did not finish. Look at what it shows, and try again.' })), h('div', { class: 'row end' }, close())];
  if (a.state === 'waiting' || !a.peer) return [title(`Linking with ${a.name}`), working('Setting up the link on both PCs...'), h('div', { class: 'row end' }, close())];
  return linked(`${a.name} and this PC are linked. Each can now use the other's models.`, a.peer, [], null);
}

/** What the owner may still want, in the same box: nobody should have to look for it on another screen. */
function linked(words, peer, more, undo) {
  link.last = 'linked';
  const p = view?.peers?.find(x => x.id === peer);
  const row = (key, on, text, sub, label, fn) => h('li', {}, h('span', { class: 'person-ico', 'aria-hidden': 'true' }, icon(on ? 'check' : 'info', 18)), h('span', { class: 'grow' }, h('span', { class: 'strong', text }), sub ? h('span', { class: 'row-sub', text: sub }) : null), label ? button(key, 'small', null, label, fn) : null);
  const rows = p ? [
    !p.reachable ? row('', false, `${p.name} does not answer yet`, p.words) : p.models ? row('', true, `${plural(p.models, 'model')} on ${p.name} can be used here`) : row('', false, `No model on ${p.name} yet`, 'Add one there, on its Brains screen. It then appears here by itself.'),
    view.auto ? row('', true, 'Your requests may go to a free PC when this PC is busy') : row('link-auto', false, 'Atlas does not send work to other PCs by itself yet', 'A request goes there only when you pick a model on that PC.', 'Turn on', async b => { await act(b, async () => { await api('/api/pool', { method: 'POST', body: { auto: true }, pinFor: 'let your requests go to a free PC' }); }); load(); }),
    p.hands ? row('', true, `Models on ${p.name} may work on your files`) : p.handsAble ? row('link-hands', false, `Models on ${p.name} may not work on your files yet`, 'They answer, but cannot help with a workspace.', 'Allow', async () => { const { handsBox } = await import('./people-pool.js'); await handsBox(p.id, p.name, { always: true }); load(); }) : null] : [working('Asking the other PC what it has...')];
  return [title('Linked'), h('p', { class: 'note', role: 'status' }, icon('check', 18), h('span', { text: words })), h('ul', { class: 'people-rows link-found' }, rows), wall(), ...more, h('div', { class: 'row end' }, undo, close('Done', 'primary'))];
}

function wall() {
  const w = view?.wall;
  if (!w || w.state === 'open') return null;
  const fix = w.can ? button('link-wall', 'small', 'unlock', 'Let Atlas through', b => send(b, '/firewall', {}, 'let Atlas through the firewall', 'Windows lets other PCs on your networks reach Atlas now.')) : null;
  return h('div', { class: 'note warn link-wall' }, icon('warn', 18), h('div', { class: 'grow' },
    w.state === 'shut' ? h('span', {}, h('strong', { text: 'Windows Firewall keeps other PCs out. ' }), 'The other PC cannot find this one until Atlas is let through.', w.can ? ' Windows asks you for permission.' : ' An administrator can allow it in the settings of Windows Firewall.')
      : h('span', {}, h('strong', { text: 'A firewall is on. ' }), 'If the other PC cannot find this one, ', w.command ? 'type this in a terminal here:' : 'let Atlas through.'),
    w.command ? h('code', { class: 'link-command mono', text: w.command }) : null), fix);
}

// ---------------- the panel on the Pool tab ----------------

/** el: where to draw. again: called when a link was made, so the rest of the tab is read again. */
export function panel(el, _l, again) { root = el; after = again; }

function follow(st) {
  const s = JSON.stringify([st.link, st.pool]); if (s === lastSig) return;
  lastSig = s;
  if (link || (root && !root.closest('.subscreen')?.hidden)) load();
}

function draw() {
  if (!root) return;
  const mins = view?.open ? h('p', { class: 'working' }, `${view.name} can be found for ${minutes()}.`) : null;
  swap(root, h('div', { class: 'people-ask' },
    h('div', { class: 'grow' }, h('h2', { class: 'question', text: 'Link two PCs' }),
      h('p', { class: 'question-sub', text: 'Press this button on both PCs. One of them then shows who is asking, and you press Accept there. Atlas sets up and saves the rest.' })),
    h('div', { class: 'row wrap' }, mins ? button('link-stop', 'small', 'eye', 'Stop being found', b => send(b, '/stop')) : null, linkButton('link-start'))),
  error && !link ? h('p', { class: 'note bad', text: error }) : null, mins);
}
