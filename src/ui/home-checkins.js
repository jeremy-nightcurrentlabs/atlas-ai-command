// Home, Abilities, "Automatic updates": the summary of the day, and the list Atlas keeps an eye on.
import { h, swap, api, act, toast, notice, confirmBox, plural } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';

const DAYS = [1, 2, 3, 4, 5, 6, 0];
const OFTEN = { 30: 'Every 30 minutes', 60: 'Every hour', 120: 'Every 2 hours', 240: 'Every 4 hours' };
const URL = '/api/home-checkins';
const el = {};
let view = null, error = '', open = false, asked = 0;

const dayName = (d, weekday) => new Date(2023, 0, 1 + d).toLocaleDateString(locale(), { weekday });      // January 1, 2023 was a Sunday
const hourName = n => new Date(2023, 0, 1, n % 24).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
/** "at 14:00", "yesterday at 14:00", "on Tuesday, 3 March at 14:00" */
function when(ms) {
  const d = new Date(ms), n = new Date(view.now), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((day(n) - day(d)) / 86_400_000), at = `at ${d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`;
  return days === 0 ? at : days === 1 ? `yesterday ${at}` : `on ${d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })} ${at}`;
}

async function load() {
  const mine = ++asked;
  try { const v = await api(URL, { noPin: true }); if (mine !== asked) return; view = v; error = ''; } catch (e) { if (mine !== asked) return; error = e.message; }
  draw();
}
/** Saves one thing. When that did not work, the screen shows again how it really is. */
async function save(path, body, method = 'POST') {
  asked++;
  try { view = await api(URL + path, { method, body }); error = ''; return true; }
  catch (e) { if (!e.cancelled) toast(e.message, true); return false; }
  finally { draw(); }
}
const button = (key, ico, label, press, off = false) => { const b = h('button', { type: 'button', class: 'btn small', 'data-key': key, disabled: off }, icon(ico, 15), h('span', { text: label })); b.addEventListener('click', () => press(b)); return b; };
const tick = (key, on, label, press) => { const b = h('input', { type: 'checkbox', 'data-key': key, checked: on }); b.addEventListener('change', () => press(b.checked)); return h('label', { class: 'check-line' }, b, h('span', { text: label })); };
const choice = (id, label, list, now, press) => { const s = h('select', { id, 'data-key': id }, list.map(([v, words]) => h('option', { value: v, selected: v === now, text: words }))); s.addEventListener('change', () => press(s.value)); return h('div', { class: 'field' }, h('label', { for: id, text: label }), s); };

function drawBrief() {
  const b = view.brief, missing = b.parts.filter(p => !p.ready), places = [...new Map(missing.map(p => [p.missing, p])).values()];
  if (document.activeElement !== el.time) el.time.value = b.at;
  if (document.activeElement !== el.late) el.late.value = b.also?.at ?? '';
  if (document.activeElement !== el.name) el.name.value = b.name;
  // At the weekend there can be another time, and it goes away with the days themselves.
  el.lateBox.hidden = !(b.also?.days ?? [0, 6]).some(d => b.days.includes(d));
  swap(el.briefTop, h('h3', { text: 'Your summary of the day' }),
    h('p', { class: 'home-p', text: 'What the day brings, in one message. Atlas puts it together by itself, without a model.' }),
    tick('ck-brief-on', b.on, 'Send it by itself', on => save('/brief', { on })));
  swap(el.days, DAYS.map(d => { const on = b.days.includes(d); return h('button', { type: 'button', class: `seg-btn${on ? ' on' : ''}`, 'data-key': 'ck-day-' + d, 'aria-pressed': on ? 'true' : 'false', 'aria-label': dayName(d, 'long'), text: dayName(d, 'short'),
    onclick: () => { const days = on ? b.days.filter(x => x !== d) : [...b.days, d]; if (days.length) save('/brief', { days }); else toast('Leave at least one day. To stop it, turn it off above.'); } }); }));
  swap(el.briefMore, h('h4', { class: 'home-sub', text: 'What belongs in it' }),
    h('div', { class: 'ck-parts' }, b.parts.filter(p => p.ready).map(p => tick('ck-part-' + p.id, p.on, p.name, on => save('/brief', { off: b.parts.filter(x => (x.id === p.id ? !on : !x.on)).map(x => x.id) })))),
    places.length ? h('p', { class: 'home-p ck-missing' }, 'More can go in: ', places.map((p, i) => [i ? ', ' : '', h('a', { href: p.link, 'data-key': 'ck-set-' + p.id, text: p.missing })]), '.') : null,
    h('div', { class: 'row wrap ck-do' }, button('ck-brief-now', 'refresh', b.busy ? 'Putting it together...' : 'Make one now', btn => act(btn, async () => { view = await api(`${URL}/brief/now`, { method: 'POST', body: {} }); open = true; draw(); }), b.busy),
      h('span', { class: 'row-sub', role: 'status', text: b.last ? `The last one was made ${when(b.last)}${b.came ? `, ${b.came}` : ''}.` : b.came ? `${b.came[0].toUpperCase()}${b.came.slice(1)}.` : 'There has been none yet.' })),
    b.text ? h('details', { class: 'ck-last', open, ontoggle: e => { open = e.target.open; } }, h('summary', { 'data-key': 'ck-last', text: 'Read the last one' }), h('div', { class: 'ck-text', translate: 'no', text: b.text })) : null);
}

/** Asked before anything is sent to a model that is not on this PC. */
async function pickBrain(id) {
  const b = view.eye.brains.find(x => x.id === id);
  if (b && !b.here && !(await confirmBox(`Let ${b.name} do this?`, [`This model does not run on this PC. Each time Atlas looks, your list and what it sees are sent ${b.online ? 'to that service on the internet' : 'to another computer on your network'}: the weather in your town, your calendar, reminders, parcels, news of your searches, and the senders and subjects of unread email.`, b.online ? 'It may cost money each time.' : ''].filter(Boolean), 'Use it for this', false))) { draw(); return; }
  save('/eye', { brainId: id, ...(b && !b.here ? { sent: true } : {}) });
}
function drawEye() {
  const e = view.eye, hours = (a, z) => Array.from({ length: z - a + 1 }, (_, i) => [String(a + i), a + i === 24 ? 'Midnight' : hourName(a + i)]), far = e.brains.find(b => b.id === e.brainId && !b.here), gone = e.brainId && !e.brains.some(b => b.id === e.brainId);
  swap(el.eyeTop, h('h3', { text: 'Keep an eye on' }),
    h('p', { class: 'home-p', text: 'Write what you want to hear about. Now and then a model compares your list with the weather, your calendar, reminders, parcels, your searches, and the senders and subjects of unread email. It speaks up only when something fits. It cannot do anything else.' }),
    tick('ck-eye-on', e.on, 'Look by itself', on => save('/eye', { on })),
    e.list.length ? h('ul', { class: 'home-list ck-list' }, e.list.map(i => h('li', {}, h('span', { translate: 'no', text: i.text }),
      h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'ck-del-' + i.id, title: 'Take it off the list', onclick: ev => act(ev.currentTarget, async () => { if (await save('/list/' + i.id, undefined, 'DELETE')) toast('Taken off the list.', { undo: () => save('/list', { text: i.text }) }); }) }, icon('remove', 16), h('span', { class: 'sr-only', text: `Take "${i.text}" off the list` })))))
      : h('p', { class: 'empty', text: 'Nothing is on the list yet.' }));
  el.add.hidden = e.list.length >= e.most;
  const last = e.last ? `Looked ${when(e.last)}, ${e.came.replace(/\.$/, '')}.` : e.on ? 'It has not looked yet.' : '';
  swap(el.eyeMore,
    h('div', { class: 'ck-fields' },
      choice('ck-every', 'How often', e.choices.map(n => [String(n), OFTEN[n]]), String(e.every), v => save('/eye', { every: Number(v) })),
      choice('ck-from', 'From', hours(0, 23), String(e.from), v => save('/eye', { from: Number(v) })), choice('ck-to', 'Until', hours(1, 24), String(e.to), v => save('/eye', { to: Number(v) })),
      choice('ck-brain', 'Which model', [['', 'A model on this PC'], ...(gone ? [[e.brainId, 'The one you chose is gone']] : []), ...e.brains.map(b => [b.id, b.here ? b.name : `${b.name} (${b.online ? 'on the internet' : 'on your network'})`])], e.brainId, pickBrain)),
    far ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `What Atlas sees is sent ${far.online ? 'over the internet' : 'over your network'} to ${far.name} each time it looks.` })) : null,
    h('div', { class: 'row wrap ck-do' }, button('ck-eye-now', 'eye', e.busy ? 'Looking...' : 'Look now', async btn => {
      btn.disabled = true; btn.querySelector('span').textContent = 'Looking...'; asked++;
      try { view = await api(`${URL}/eye/now`, { method: 'POST', body: {} }); if (view.said) notice('Something you wanted to know', view.said.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2)), { ico: icon('eye', 20), key: 'checkins' }); else toast('Atlas looked, and there is nothing new to tell.'); } catch (x) { if (!x.cancelled) toast(x.message, true); await load(); }
      draw();
    }, e.busy || !e.list.length), h('span', { class: 'row-sub', role: 'status', text: last })),
    e.waits ? h('p', { class: 'row-sub', text: `It waits for a better moment. ${e.waits}` }) : null,
    e.wait ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: 'It did not work three times in a row, so Atlas tries less often until it does.' })) : null);
}
function drawWhere() {
  const known = view.rooms.some(r => r.space === view.space), list = [['', 'On the Home screen only'], ...view.rooms.map(r => [r.space, `Also in the chat ${r.name}`]), ...(view.space && !known ? [[view.space, 'Also in a chat that cannot be reached right now']] : [])];
  // Without a chat there is nothing to choose.
  el.where.hidden = list.length < 2;
  if (!el.where.hidden) swap(el.where, choice('ck-room', 'Where Atlas tells you', list, view.space, space => save('/chat', { space })), h('span', { class: 'hint', text: 'A chat has to be encrypted, with nobody in it but you and Atlas. That is looked at again each time.' }),
    view.held ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `Something was not said in that chat ${when(view.held)}, because it could not be reached or you were not alone in it. It stands on the Home screen.` })) : null);
}
function drawQuiet() {
  const q = view.quiet;
  for (const [k, t] of [['from', el.quietFrom], ['until', el.quietUntil]]) if (document.activeElement !== t) t.value = q[k];
  swap(el.quietTop, h('h3', { text: 'Quiet hours' }),
    h('p', { class: 'home-p', text: 'Finished work, your summary and what Atlas keeps an eye on reach your phone when the quiet ends. Reminders still come, and questions come without a sound. Until then this PC reads nothing aloud by itself but reminders.' }),
    tick('ck-quiet-on', q.on, 'Quiet hours', on => save('/quiet', { on })));
}
function draw() {
  if (!el.root) return;
  el.wait.hidden = !!view; el.body.hidden = !view;
  if (!view) { swap(el.wait, error ? h('span', { class: 'note bad', text: error }) : 'One moment...'); return; }
  swap(el.meta, view.eye.on && view.eye.list.length ? `Keeps an eye on ${plural(view.eye.list.length, 'thing')}` : '');
  drawBrief(); drawEye(); drawWhere(); drawQuiet();
}

export const panel = {
  init(live) {
    el.meta = h('span', { class: 'panel-meta' }); el.wait = h('p', { class: 'working', text: 'One moment...' });
    // The boxes a person types in are made once, so that news from the core never takes away what is being typed.
    el.time = h('input', { type: 'time', id: 'ck-time', 'data-key': 'ck-time' });
    el.time.addEventListener('blur', () => { if (view && el.time.value && el.time.value !== view.brief.at) save('/brief', { at: el.time.value }); });
    el.time.addEventListener('keydown', e => { if (e.key === 'Enter') el.time.blur(); });
    el.late = h('input', { type: 'time', id: 'ck-late', 'data-key': 'ck-late', 'aria-describedby': 'ck-late-hint' });
    el.late.addEventListener('blur', () => { if (view && el.late.value !== (view.brief.also?.at ?? '')) save('/brief', { also: el.late.value ? { at: el.late.value, days: view.brief.also?.days ?? [0, 6] } : null }); });
    el.name = h('input', { type: 'text', id: 'ck-name', maxlength: 60, autocomplete: 'given-name', 'data-key': 'ck-name', 'aria-describedby': 'ck-name-hint' });
    el.name.addEventListener('blur', () => { if (view && el.name.value.trim() !== view.brief.name) save('/brief', { name: el.name.value.trim() }); });
    for (const x of [el.late, el.name]) x.addEventListener('keydown', e => { if (e.key === 'Enter') x.blur(); });
    el.lateBox = h('div', { class: 'field' }, h('label', { for: 'ck-late', text: 'At the weekend' }), el.late, h('span', { class: 'hint', id: 'ck-late-hint', text: 'Leave it empty for the same time.' }));
    el.text = h('input', { type: 'text', id: 'ck-text', maxlength: 200, autocomplete: 'off', 'data-key': 'ck-text', placeholder: 'Tell me if rain is coming' });
    const go = h('button', { type: 'submit', class: 'btn', 'data-key': 'ck-add' }, icon('plus', 16), h('span', { text: 'Add' }));
    el.add = h('form', { class: 'field ck-add', onsubmit: async e => { e.preventDefault(); const text = el.text.value.trim(); if (!text) { el.text.focus(); return; } await act(go, async () => { if (await save('/list', { text })) el.text.value = ''; }); el.text.focus(); } }, h('label', { for: 'ck-text', text: 'One more thing' }), h('div', { class: 'row' }, el.text, go));
    for (const [k, name] of [['from', 'quietFrom'], ['until', 'quietUntil']]) {
      const t = el[name] = h('input', { type: 'time', id: `ck-quiet-${k}`, 'data-key': `ck-quiet-${k}` });
      t.addEventListener('blur', () => { if (view && t.value && t.value !== view.quiet[k]) save('/quiet', { [k]: t.value }); });
      t.addEventListener('keydown', e => { if (e.key === 'Enter') t.blur(); });
    }
    for (const k of ['quietTop', 'briefTop', 'briefMore', 'eyeTop', 'eyeMore', 'where']) el[k] = h('div', { class: 'ck-' + k.toLowerCase() });
    el.days = h('div', { class: 'seg-buttons ck-days', role: 'group', 'aria-label': 'On these days' });
    el.body = h('div', { hidden: true }, h('div', { class: 'ck-two' },
      h('div', {}, el.briefTop, h('div', { class: 'ck-fields ck-when' }, h('div', { class: 'field' }, h('label', { for: 'ck-time', text: 'At' }), el.time), h('div', { class: 'field' }, h('label', { text: 'On' }), el.days), el.lateBox, h('div', { class: 'field' }, h('label', { for: 'ck-name', text: 'It greets you as' }), el.name, h('span', { class: 'hint', id: 'ck-name-hint', text: 'Leave it empty for no name.' }))), el.briefMore),
      h('div', {}, el.eyeTop, el.add, el.eyeMore)), el.where,
      h('div', { class: 'ck-where' }, el.quietTop, h('div', { class: 'ck-fields' }, h('div', { class: 'field' }, h('label', { for: 'ck-quiet-from', text: 'From' }), el.quietFrom), h('div', { class: 'field' }, h('label', { for: 'ck-quiet-until', text: 'Until' }), el.quietUntil))));
    el.root = h('section', { class: 'panel', id: 'home-checkins' }, h('div', { class: 'panel-head' }, h('h2', { text: 'Automatic updates' }), el.meta), el.wait, el.body);
    let seen = '';
    live.on('state', st => { const k = JSON.stringify([st.parts?.checkins, st.parts?.home?.watching, st.parts?.email, st.parts?.channels, (st.brains || []).length]); if (k !== seen) { seen = k; if (el.root.offsetParent) load(); } });
    live.on('checkins', n => notice(n.title, [...n.lines, n.more ? `And ${n.more} more.` : '', 'All of it stands on the Home screen, in the chat.'], { ico: icon('bell', 20), key: 'checkins' }));
    return el.root;
  },
  show() { load(); },
};
