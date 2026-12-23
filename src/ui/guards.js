// Safeguards the owner may lift: the box that explains and asks for how long, and the line across
// the top of every screen while one is lifted.
//
// Things these pieces are careful about:
//   - Nothing is lifted by accident. The box opens with the shortest time chosen and with no button in
//     focus, so a second press of Enter does nothing. Escape and Cancel change nothing.
//   - The line stays for as long as something is lifted. It cannot be dismissed, only put back.
//   - The line sits under a waiting question (see init), so it never hides one.
//   - Putting back never asks for the PIN.
import { h, swap, api, act, modal, toast } from './util.js';
import { icon } from './icons.js';

/** The times on offer. Never guess a longer one for the person: the shortest is always chosen first. */
export const TIMES = [
  { minutes: 15, name: '15 minutes', tag: 'Safest' },
  { minutes: 60, name: '1 hour' },
  { minutes: 480, name: '8 hours' },
  { minutes: null, name: 'Until I turn it back on' },
];
const forWords = m => (m === null ? 'until you turn it back on' : m === 15 ? 'for 15 minutes' : m === 60 ? 'for 1 hour' : 'for 8 hours');
/** A title inside a sentence: "Asking before a command is run" -> "asking before a command is run". */
export const inLine = t => { const s = String(t || ''); return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s; };

let live = null, line = null, said = null;
let shown = '', openList = false;

// ---------------- time left ----------------

/** "12 minutes left", counted from now. Without a time: it stays that way until it is changed back. */
export function timeLeft(until, forever = 'until you put it back') {
  if (!until) return forever;
  const s = Math.ceil((until - Date.now()) / 1000);
  if (s <= 0) return 'ending now';
  if (s < 60) return s === 1 ? '1 second left' : `${s} seconds left`;
  const min = Math.ceil(s / 60);
  if (min < 60) return min === 1 ? '1 minute left' : `${min} minutes left`;
  const hr = Math.floor(min / 60), rest = min % 60;
  return `${hr === 1 ? '1 hour' : hr + ' hours'}${rest ? ` ${rest} min` : ''} left`;
}
/** The time left as a piece of text that keeps counting by itself, wherever it is shown. */
export function leftNode(until, forever) {
  return h('span', { class: 'guard-left', 'data-until': until || null, text: timeLeft(until, forever) });
}
setInterval(() => {
  for (const el of document.querySelectorAll('.guard-left[data-until]')) {
    const t = timeLeft(Number(el.dataset.until));
    if (el.textContent !== t) el.textContent = t;
  }
}, 1000);

// ---------------- what is lifted ----------------

const lifted = () => live?.state?.guards?.lifted || [];
/** Is this safeguard lifted right now? Answers { id, title, until } or null. */
export const isLifted = id => lifted().find(g => g.id === id) || null;

/** Every safeguard with its words: { guards, fixed, anyLifted }. */
export const loadGuards = () => api('/api/guards', { noPin: true });

/** The core's answer after a change, shown at once instead of at the next live update. */
function took(view) {
  if (live?.state && Array.isArray(view?.guards)) {
    live.state.guards = { ...live.state.guards, lifted: view.guards.filter(g => g.lifted).map(({ id, title, until }) => ({ id, title, until })) };
    live.emit('state', live.state);
  }
  return view;
}

/** Puts one safeguard back, or all of them when no id is given. */
export async function putBack(id, btn) {
  const title = id ? isLifted(id)?.title : '';
  return act(btn, async () => {
    took(await api('/api/guards', { method: 'POST', noPin: true, body: id ? { id, lift: false } : { all: true, lift: false } }));
    toast(title ? `Back on: ${inLine(title)}.` : 'Every safeguard is back on.');
    return true;
  });
}

// ---------------- the box ----------------

/**
 * A box that explains something the owner may allow, says plainly what could go wrong, and asks for how long.
 * `send(minutes)` does it; an error it throws is said in the box, which then stays open.
 * Answers true when it was done, false when nothing was changed.
 */
export function timeBox({ kicker, title, words = [], riskTitle, risk, times = TIMES, first = 15, after = '', okLabel, send }) {
  return modal(done => {
    let minutes = first, busy = false;
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'button', class: 'btn lift-go', 'data-key': 'lift-go', text: okLabel(minutes) });
    const cancel = h('button', { type: 'button', class: 'btn', 'data-key': 'lift-cancel', onclick: () => { if (!busy) done(false); }, text: 'Cancel' });
    go.addEventListener('click', async () => {
      if (busy) return;
      busy = true; done.busy(true); go.disabled = cancel.disabled = true; error.hidden = true;
      try { await send(minutes); done(true); return; }
      catch (e) { error.textContent = e.message; error.hidden = false; done.busy(false, e.cancelled ? '' : e.message); }
      busy = false; go.disabled = cancel.disabled = false;
      go.focus();
    });
    const pick = t => {
      const input = h('input', { type: 'radio', name: 'lift-time', value: String(t.minutes), checked: t.minutes === minutes, 'data-key': `lift-${t.minutes ?? 'always'}` });
      input.addEventListener('change', () => { if (input.checked) { minutes = t.minutes; go.textContent = okLabel(minutes); } });
      return h('label', { class: 'lift-time' }, input, h('span', { text: t.name }), t.tag ? h('span', { class: 'tag', text: t.tag }) : null);
    };
    queueMicrotask(() => go.closest('dialog')?.classList.add('lift'));
    return h('div', { class: 'lift-body' },
      h('p', { class: 'lift-kicker', text: kicker }),
      h('h2', { id: 'dialog-title', tabindex: '-1', autofocus: '', text: title }),
      [].concat(words).map(t => h('p', { class: 'lift-words', text: t })),
      h('div', { class: 'lift-risk', role: 'note' }, icon('warn', 22), h('div', {}, h('strong', { text: riskTitle }), h('p', { text: risk }))),
      h('fieldset', { class: 'lift-times' }, h('legend', { text: 'For how long?' }), times.map(pick)),
      after ? h('p', { class: 'lift-after', text: after }) : null,
      error,
      h('div', { class: 'row end' }, cancel, go));
  }).then(v => v === true);
}

/** Asks whether, and for how long, to lift one safeguard. Answers true when it was lifted. */
export async function liftBox(guard) {
  const ok = await timeBox({
    kicker: 'Turn a safeguard off for now?', title: guard.title,
    words: [`What it does: ${guard.words}`], riskTitle: 'What could go wrong without it', risk: guard.risk,
    after: 'A line at the top of every screen shows that it is off. You can put it back there at any moment.',
    okLabel: m => (m === null ? 'Turn it off until I turn it back on' : `Turn it off ${forWords(m)}`),
    send: async m => took(await api('/api/guards', { method: 'POST', body: { id: guard.id, lift: true, minutes: m }, pinFor: `turn off a safeguard ${forWords(m)}: ${inLine(guard.title)}` })),
  });
  if (ok) toast(`Off for now: ${inLine(guard.title)}.`);
  return ok;
}

/** Offers lifting by id, from a place where the safeguard is in the way. True when it is lifted afterwards. */
export async function offerLift(id) {
  if (isLifted(id)) return true;
  let guard;
  try { guard = (await loadGuards()).guards.find(g => g.id === id); }
  catch (e) { toast(e.message, true); return false; }
  if (!guard) { toast('This safeguard is not known here.', true); return false; }
  return guard.lifted || liftBox(guard);
}

/** A quiet button that offers lifting right where something was refused. `then` runs once it is lifted. */
export function liftButton(id, words, then, cls = 'linkish') {
  const btn = h('button', { type: 'button', class: `${cls} lift-offer`, 'data-key': 'lift-offer-' + id, 'aria-haspopup': 'dialog', text: words });
  btn.addEventListener('click', async () => { if (await offerLift(id)) then?.(); });
  return btn;
}

// ---------------- the line across the top of every screen ----------------

/**
 * Puts the line on the page, straight under the line for a waiting question. The two share one box that stays at
 * the top while the page scrolls, so they stand under each other and neither ever covers the other.
 */
export function init(l, questionEl) {
  live = l;
  document.head.append(h('link', { rel: 'stylesheet', href: 'guards.css' }));
  line = h('div', { id: 'guards-line', class: 'guards-line', role: 'region', 'aria-label': 'Safeguards that are off for now', hidden: true });
  said = h('p', { class: 'sr-only', role: 'status' });
  const top = h('div', { id: 'top-lines', class: 'top-lines' });
  questionEl.before(top);
  top.append(questionEl, line);
  top.after(said);
  live.on('state', drawLine);
}

function drawLine() {
  const list = lifted();
  const key = JSON.stringify([list, openList]);
  if (key === shown) return;                 // the minutes count by themselves; nothing is redrawn under the person's hands
  const before = shown ? JSON.parse(shown)[0].map(g => g.id).join() : '';
  shown = key;
  if (list.map(g => g.id).join() !== before) said.textContent = list.length ? `Safeguards that are off for now: ${list.map(g => inLine(g.title)).join('; ')}.` : before ? 'Every safeguard is on.' : '';
  if (live.safety) live.emit('safety', live.safety);      // the verdict on the Dashboard and the Safety screen speaks of it too
  line.hidden = !list.length;
  if (!list.length) { openList = false; swap(line); return; }
  const one = list.length === 1;
  const back = h('button', { type: 'button', class: 'btn small', 'data-key': 'guards-back' }, icon('safety', 16), h('span', { text: one ? 'Put back' : 'Put all back' }));
  back.addEventListener('click', () => putBack(one ? list[0].id : null, back));
  const each = one ? null : h('button', { type: 'button', class: 'btn small', 'data-key': 'guards-each', 'aria-expanded': String(openList), 'aria-controls': 'guards-each' }, h('span', { text: openList ? 'Hide the list' : 'Show each' }));
  each?.addEventListener('click', () => { openList = !openList; drawLine(); });
  swap(line,
    icon('unlock', 20),
    h('p', { class: 'guards-line-words' }, h('strong', { text: 'Off for now: ' }),
      one ? [inLine(list[0].title), ' (', leftNode(list[0].until), ')'] : [`${list.length} safeguards`, openList ? null : h('span', { class: 'guards-line-names' }, ': ', list.map((g, i) => [i ? ', ' : '', inLine(g.title), ' (', leftNode(g.until), ')']))]),
    h('div', { class: 'guards-line-acts' }, each, back),
    !one && openList ? h('ul', { id: 'guards-each', class: 'guards-each' }, list.map(g => {
      const b = h('button', { type: 'button', class: 'btn small', 'data-key': 'guards-back-' + g.id, 'aria-label': `Put back: ${inLine(g.title)}` }, h('span', { text: 'Put back' }));
      b.addEventListener('click', () => putBack(g.id, b));
      return h('li', {}, h('span', {}, g.title, ' (', leftNode(g.until), ')'), b);
    })) : null);
}

// ---------------- the list on the Safety screen ----------------

/** The Safeguards panel. `view` is the core's answer of GET /api/guards; `redraw` asks for it again. */
export function guardsPanel(view, redraw) {
  const row = g => {
    const btn = h('button', { type: 'button', class: 'btn small', 'data-key': 'guard-' + g.id, 'aria-label': g.lifted ? `Put back: ${inLine(g.title)}` : `Lift: ${inLine(g.title)}` },
      g.lifted ? [icon('safety', 16), h('span', { text: 'Put back' })] : h('span', { text: 'Lift...' }));
    btn.addEventListener('click', async () => { if (g.lifted ? await putBack(g.id, btn) : await liftBox(g)) redraw(); });
    return h('li', { class: g.lifted ? 'is-off' : '' },
      h('div', { class: 'grow' },
        h('h3', { text: g.title }),
        h('p', { class: `pill ${g.lifted ? 'pause' : 'go'}` }, icon(g.lifted ? 'unlock' : 'check', 14),
          h('span', {}, g.lifted ? (g.until ? ['Off for now (', leftNode(g.until), ')'] : 'Off, until you put it back') : 'On')),
        h('p', { class: 'row-sub', text: g.words })),
      btn);
  };
  return [
    h('div', { class: 'panel-head' }, h('h2', { text: 'Safeguards' })),
    h('p', { class: 'question-sub', text: 'Atlas starts careful. When a safeguard is in your way you can lift it, for a while or until you put it back. Atlas first says what could go wrong. Unless it says otherwise, this counts only for your own work on this PC, never for people you invited.' }),
    h('ul', { class: 'guards' }, view.guards.map(row)),
    view.fixed?.length ? [h('h3', { class: 'guards-fixed-head', text: 'What always stays on' }),
      h('ul', { class: 'guards-fixed' }, view.fixed.map(f => h('li', {}, icon('lock', 16), h('div', {}, h('strong', { text: f.title }), h('p', { class: 'row-sub', text: f.why })))))] : null,
  ];
}
