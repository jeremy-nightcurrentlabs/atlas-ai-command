// Reminders: what is coming, a form to add one, and the last ones that were delivered.
import { h, swap, api, act, toast, modal, confirmBox, who, plural, loadFailed } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';

let root, live;
let view = null, error = '';
let people = [];
let draft = null;              // what is typed in the add form, kept across redraws
let addError = '', adding = false;
let wanted = '';              // a reminder another screen asked to open
const els = {};

const REPEATS = [['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Monday to Friday)'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['days:2', 'Every other day'], ['weeks:2', 'Every other week'], ['months:12', 'Every year']];
const REPEAT_WORD = { none: '', daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', monthly: 'Every month' };
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** The repeat in words, also one that was set in a chat, such as "on:1,3" or "hours:2". */
function repeatWord(repeat) {
  const known = REPEAT_WORD[repeat] ?? REPEATS.find(([k]) => k === repeat)?.[1]; if (known !== undefined) return known;
  if (repeat.startsWith('on:')) return 'Every ' + repeat.slice(3).split(',').map(Number).sort((a, b) => (a || 7) - (b || 7)).map(d => WEEKDAY[d]).join(', ');
  const [unit, n] = repeat.split(':'); return n === '1' ? `Every ${unit.slice(0, -1)}` : `Every ${n} ${unit}`;
}
function aheadWord(ahead) { const [unit, x] = ahead.split(':'), n = Number(x), hours = unit === 'minutes' && n % 60 === 0; return `Also ${plural(hours ? n / 60 : n, hours ? 'hour' : unit.slice(0, -1))} before`; }
const two = n => String(n).padStart(2, '0');
const dateOf = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const timeOf = d => `${two(d.getHours())}:${two(d.getMinutes())}`;
/** "Thursday 24 December at 09:00", and "Today" or "Tomorrow" when it is. */
export function plainWhen(ms, now = Date.now()) {
  const d = new Date(ms), n = new Date(now);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), today = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
  const days = Math.round((day - today) / 86_400_000);
  const date = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday'
    : d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== n.getFullYear() ? { year: 'numeric' } : {}) });
  return `${date} at ${d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`;
}
const personName = id => people.find(p => p.id === id)?.name || who(id);
const texters = () => (live.state?.brains || []).filter(b => b.caps?.text);
function blank() {
  const d = new Date(Date.now() + 3_600_000); d.setMinutes(0, 0, 0);
  return { text: '', kind: 'remind', mode: 'when', date: dateOf(d), time: timeOf(d), minutes: '20', repeat: 'none', userId: 'owner', brainId: '' };
}

export function init(el, l) {
  root = el; live = l;
  els.add = h('div', { class: 'panel', id: 'rem-add' });
  els.open = h('div', { class: 'panel', id: 'rem-open' });
  els.doneMeta = h('span', { class: 'home-fold-meta' }); els.doneList = h('div', { class: 'home-fold-body' });
  els.done = h('details', { class: 'panel home-fold', id: 'rem-done', hidden: true }, h('summary', { 'data-key': 'rem-done-fold' }, icon('down', 15), h('h2', { text: 'Finished' }), els.doneMeta), els.doneList);
  els.calendar = h('div', { class: 'panel', id: 'rem-calendar' });
  els.delivered = h('div', { class: 'panel', id: 'rem-delivered' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Reminders' }),
      h('p', { class: 'lead', text: 'Atlas tells you at the time you set. A reminder can also be a question that a brain answers at that time.' })),
    h('div', { class: 'grid rem-page' }, els.open, els.add, h('div', { class: 'stack' }, els.calendar, els.delivered, els.done)));
  let seen = '';
  live.on('state', st => { const k = JSON.stringify(st.parts?.reminders ?? null); if (k !== seen) { seen = k; if (!root.hidden) load(); } });
  live.on('reminder', () => { if (!root.hidden) load(); });
  live.on('look', () => { if (view) render(); });
}

export function show() { if (!view) render(); load(); loadCalendar(); }

async function load() {
  try {
    view = await api('/api/reminders', { noPin: true }); error = '';
    try { people = (await api('/api/people', { noPin: true })).people || []; } catch { people = []; }
  } catch (e) { error = e.message; }
  render();
  if (wanted && view && !root.hidden) { const r = view.reminders.find(x => x.id === wanted); wanted = ''; if (r) change(r); }
}
/** Goes to the reminders and opens this one. */
export function openReminder(id) { wanted = id; location.hash = '#/home/reminders'; }

function render() {
  if (!view) {
    swap(els.open, error ? loadFailed(error, load) : h('p', { class: 'working', text: 'Reading your reminders...' }));
    els.add.hidden = els.delivered.hidden = els.done.hidden = true;
    return;
  }
  els.add.hidden = els.delivered.hidden = false;
  renderOpen(); renderDone(); renderDelivered();
  // Somebody is filling in the form right now: news from the core does not draw it anew under their hands.
  if (!draft || !els.add.contains(document.activeElement)) renderAdd();
}

// ---------------- the calendars, read only ----------------

let cal = null, calError = '', calAsked = 0;
async function loadCalendar() {
  const mine = ++calAsked;
  try { const v = await api('/api/home-calendar', { noPin: true }); if (mine !== calAsked) return; cal = v; calError = ''; } catch (e) { if (mine !== calAsked) return; calError = e.message; }
  renderCalendar();
}
function calWhen(e) {
  const d = new Date(e.start), n = new Date(cal.now), midnight = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((midnight(d) - midnight(n)) / 86_400_000);
  const day = days <= 0 ? 'Today' : days === 1 ? 'Tomorrow' : d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  return e.day || days < 0 ? day : `${day} at ${d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`;
}
function renderCalendar() {
  const add = h('button', { type: 'button', class: 'btn small', 'data-key': 'cal-add', onclick: calendarBox }, icon('plus', 15), h('span', { text: 'Add a calendar' }));
  const head = h('div', { class: 'panel-head' }, h('h2', { text: 'On your calendar' }), h('span', { class: 'panel-meta', text: cal?.calendars.length ? 'The next seven days' : '' }));
  if (!cal) { swap(els.calendar, head, calError ? h('p', { class: 'note bad', text: calError }) : h('p', { class: 'working', text: 'Reading your calendar...' })); return; }
  swap(els.calendar, head,
    calError ? h('p', { class: 'note bad', text: calError }) : null,
    !cal.calendars.length ? h('p', { class: 'home-p', text: 'Atlas can read your calendar and tell you what is on. It never changes anything in it.' })
      : cal.trouble ? h('p', { class: 'note bad', text: cal.trouble })
        : cal.entries.length ? h('ul', { class: 'home-list' }, cal.entries.map(e => h('li', {}, h('span', { class: 'home-when', text: calWhen(e) }), h('span', { translate: 'no', text: e.place ? `${e.title}, ${e.place}` : e.title }), h('span', { class: 'row-sub', translate: 'no', text: e.labels.join(', ') }))))
          : h('p', { class: 'empty', text: cal.notes.length ? 'Nothing in the next seven days that Atlas could read.' : 'Nothing in the next seven days.' }),
    cal.more ? h('p', { class: 'row-sub', text: `And ${cal.more} more.` }) : null,
    cal.notes.map(t => h('p', { class: 'note warn', text: t })),
    cal.calendars.length ? h('h3', { class: 'home-sub', text: 'Your calendars' }) : null,
    h('div', { class: 'cal-list' }, cal.calendars.map(c => h('div', { class: 'row' }, h('span', { class: 'strong grow', translate: 'no', text: c.label }),
      h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'cal-del-' + c.id, onclick: async e => { const b = e.currentTarget; if (await confirmBox(`Remove the calendar ${c.label}?`, 'Atlas forgets its address. The calendar itself stays as it is.', 'Remove it')) act(b, async () => { await api('/api/home-calendar/' + c.id, { method: 'DELETE' }); toast('Removed.'); await loadCalendar(); }); } }, h('span', { text: 'Remove' })))),
      h('div', { class: 'row end' }, add)));
}
function calendarBox() {
  modal(done => {
    const label = h('input', { type: 'text', id: 'cal-label', maxlength: 40, autocomplete: 'off', placeholder: 'For example: Family' }), address = h('input', { type: 'password', id: 'cal-address', maxlength: 2000, autocomplete: 'off', spellcheck: 'false' });
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true }), go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'cal-go' }, h('span', { text: 'Add the calendar' }));
    return h('form', { class: 'home-box', onsubmit: async e => {
      e.preventDefault(); go.disabled = true; err.hidden = true; done.busy(true);
      try { await api('/api/home-calendar', { method: 'POST', body: { label: label.value, address: address.value } }); address.value = ''; done(true); return; }
      catch (x) { if (!x.cancelled) { err.textContent = x.message; err.hidden = false; } done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    } }, h('h2', { id: 'dialog-title', text: 'Add a calendar' }),
      h('p', { class: 'home-p', text: 'Google, Outlook, iCloud, Fastmail and others offer a private address of your calendar. Look in the settings of the calendar on their website. Google calls it "Secret address in iCal format".' }),
      h('p', { class: 'home-p', text: 'Whoever has this address can read the calendar, so treat it like a password. Atlas keeps it in a file on this PC and does not show it again.' }),
      h('div', { class: 'field' }, h('label', { for: 'cal-label', text: 'Its name here' }), label),
      h('div', { class: 'field' }, h('label', { for: 'cal-address', text: 'The private address' }), address), err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
  }, { calm: true }).then(ok => { if (ok) { toast('Added. Atlas can read it now.'); loadCalendar(); } });
}

// ---------------- the fields, shared by "add" and "change" ----------------

/** A choice of one of two, as one bar: [value, words, key]. */
/** A routine at set times waits as ".run its name". People see the name. */
export const isRoutine = text => /^\.run\s+\S/.test(text);
export const plainText = text => isRoutine(text) ? text.replace(/^\.run\s+/, '') : text;
const either = (label, now, list, pick) => h('div', { class: 'seg-buttons rem-either', role: 'radiogroup', 'aria-label': label }, list.map(([v, words, key]) => {
  const b = h('button', { type: 'button', class: `seg-btn${v === now ? ' on' : ''}`, role: 'radio', 'aria-checked': v === now ? 'true' : 'false', 'data-key': key, text: words });
  b.addEventListener('click', () => { if (v !== now) pick(v); });
  return b;
}));

/** Builds the fields for one reminder. read() gives back what is typed; body() gives what to send. */
function fields(v, idp) {
  const detailed = window.atlasLook.view() === 'detailed';
  const text = h('textarea', { id: idp + 'text', rows: 3, maxlength: 2000, value: v.text, 'data-key': idp + 'text', placeholder: v.kind === 'ask' ? 'For example: What is the weather forecast for today?' : 'For example: Take the bread out of the oven' });
  const date = h('input', { id: idp + 'date', type: 'date', value: v.date, 'data-key': idp + 'date' });
  const time = h('input', { id: idp + 'time', type: 'time', value: v.time, 'data-key': idp + 'time' });
  const minutes = h('input', { id: idp + 'minutes', type: 'number', min: 1, max: 100000, step: 1, value: v.minutes, 'data-key': idp + 'minutes' });
  const repeat = h('select', { id: idp + 'repeat', 'data-key': idp + 'repeat' }, [...REPEATS, ...(REPEATS.some(([k]) => k === v.repeat) ? [] : [[v.repeat, repeatWord(v.repeat)]])].map(([k, w]) => h('option', { value: k, selected: v.repeat === k, text: w })));
  const whoSel = people.length > 1 ? h('select', { id: idp + 'who', 'data-key': idp + 'who' }, people.map(p => h('option', { value: p.id, selected: v.userId === p.id, text: p.id === 'owner' ? 'Me' : p.name }))) : null;
  const brains = texters();
  const brain = h('select', { id: idp + 'brain', 'data-key': idp + 'brain' }, h('option', { value: '', text: 'Any brain that can answer' }), brains.map(b => h('option', { value: b.id, selected: v.brainId === b.id, text: b.name })));
  const read = () => ({ ...v, text: text.value, date: date.value, time: time.value, minutes: minutes.value, repeat: repeat.value, userId: whoSel ? whoSel.value : v.userId, brainId: brain.value });
  const pick = (patch, redraw) => { Object.assign(v, read(), patch); redraw(); };
  const build = redraw => [
    either('What should happen at that time', v.kind, [['remind', 'Just remind me', idp + 'kind-remind'], ['ask', 'Ask Atlas this', idp + 'kind-ask']], kind => pick({ kind }, redraw)),
    h('div', { class: 'field' }, h('label', { for: idp + 'text', text: v.kind === 'ask' ? 'What should Atlas be asked?' : 'What should Atlas remind you about?' }), text,
      h('span', { class: 'hint', text: v.kind === 'ask' ? 'A brain answers these words then, and you get the answer.' : 'Atlas shows you these words.' })),
    either('When', v.mode, [['when', 'On a day, at a time', idp + 'mode-when'], ['minutes', 'In a number of minutes', idp + 'mode-minutes']], mode => pick({ mode }, redraw)),
    v.mode === 'when'
      ? h('div', { class: 'rem-when' },
        h('div', { class: 'field' }, h('label', { for: idp + 'date', text: 'Day' }), date),
        h('div', { class: 'field' }, h('label', { for: idp + 'time', text: 'Time' }), time))
      : h('div', { class: 'field rem-min' }, h('label', { for: idp + 'minutes', text: 'How many minutes from now?' }), h('div', { class: 'row' }, minutes, h('span', { text: 'minutes' }))),
    h('div', { class: 'field' }, h('label', { for: idp + 'repeat', text: 'Should it come back?' }), repeat),
    whoSel ? h('div', { class: 'field' }, h('label', { for: idp + 'who', text: 'Who is it for?' }), whoSel) : null,
    v.kind === 'ask' && detailed ? h('div', { class: 'field' }, h('label', { for: idp + 'brain', text: 'Answered by' }), brain) : null,
  ];
  const body = (forUpdate) => {
    const r = read();
    const b = { text: r.text, repeat: r.repeat, kind: r.kind, brainId: r.brainId || null };
    if (r.mode === 'when') b.when = `${r.date}T${r.time || '09:00'}`; else b.inMinutes = Number(r.minutes);
    if (!forUpdate) b.userId = r.userId;
    return b;
  };
  /** A plain sentence when something obvious is missing, before the core is asked. */
  const problem = () => {
    const r = read();
    if (!r.text.trim()) return 'Type a few words saying what it is about.';
    if (r.mode === 'when' && !r.date) return 'Choose the day.';
    if (r.mode === 'minutes' && !(Number(r.minutes) > 0)) return 'Type how many minutes from now, more than zero.';
    return '';
  };
  return { build, read, body, problem };
}

/** Enter makes a new line in the words. With Ctrl it sends the form. */
const quickly = form => form.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });

// ---------------- add ----------------

function renderAdd() {
  if (!draft) draft = blank();
  const f = fields(draft, 'rem-'), mine = draft;
  const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'rem-add-go', disabled: adding }, icon('plus', 17), h('span', { text: draft.kind === 'ask' ? 'Add the scheduled request' : 'Add the reminder' }));
  const form = h('form', { class: 'rem-form', novalidate: '' },
    h('div', { class: 'panel-head' }, h('h2', { text: 'Add a reminder' })),
    f.build(() => { addError = ''; renderAdd(); }),
    addError ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: addError })) : null,
    h('div', { class: 'row end' }, go));
  // A box that is taken off the screen still says that it changed: what stood in it does not belong to the next reminder.
  for (const kind of ['input', 'change']) form.addEventListener(kind, () => { if (draft === mine) Object.assign(draft, f.read()); });
  quickly(form);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (adding || draft !== mine) return;
    Object.assign(draft, f.read());
    addError = f.problem();
    if (addError) { renderAdd(); if (!draft.text.trim()) els.add.querySelector('#rem-text').focus(); return; }
    go.disabled = adding = true;
    try {
      const r = await api('/api/reminders', { method: 'POST', body: f.body(false) });
      toast(`${r.kind === 'ask' ? 'Scheduled request' : 'Reminder'} set for ${plainWhen(r.dueAt)}.`);
      draft = null; addError = ''; adding = false;
      await load();
      if (!root.hidden && document.activeElement === document.body) els.add.querySelector('#rem-text')?.focus({ preventScroll: true });
    } catch (err) { adding = false; addError = err.cancelled ? '' : err.message; renderAdd(); }
  });
  swap(els.add, form);
}

// ---------------- what is coming ----------------

/** "Done". One that repeats goes on to its next time, unless all ends it. It can be taken back from the message. */
const finish = (btn, r, all = false) => act(btn, async () => {
  const now = await api(`/api/reminders/${r.id}/done`, { method: 'POST', body: { all } });
  toast(now.done ? 'Marked as done. It will not come up again.' : `Done this time. Next: ${plainWhen(now.dueAt)}.`, { undo: async () => {
    try { await api(`/api/reminders/${r.id}/undo`, { method: 'POST' }); } catch (e) { if (!e.cancelled) toast(e.message, true); }
    if (!root.hidden) await load();
  } });
  if (!root.hidden) await load();
});

/** "Done" and "In 10 minutes" on the card of a reminder that came due. again: shows the card once more. */
export function dueButtons(card, r, again) {
  const row = card.querySelector('.row'), off = row.querySelector('.btn'), close = () => off.click();
  const done = h('button', { type: 'button', class: 'btn small', 'data-key': 'due-done-' + r.id }, icon('check', 15), h('span', { text: 'Done' }));
  // At its time it was finished, or moved to its next time, already. Ahead of time there is still something to call off.
  done.addEventListener('click', () => { close(); if (r.early) finish(null, r); else toast('Done.', { undo: again }); });
  const later = r.kind === 'ask' ? null : h('button', { type: 'button', class: 'btn small', 'data-key': 'due-later-' + r.id }, icon('clock', 15), h('span', { text: 'In 10 minutes' }));
  later?.addEventListener('click', () => act(later, async () => {
    const anew = () => api('/api/reminders', { method: 'POST', body: { text: r.text, inMinutes: 10, kind: 'remind', userId: r.userId, space: r.space, ...(r.forId ? { forId: r.forId } : {}) } });
    let out;
    // The same one waits again. One that repeats, or was deleted meanwhile, gets a single one beside it.
    try { out = r.done && !r.early ? await api(`/api/reminders/${r.id}`, { method: 'PATCH', body: { inMinutes: 10 } }) : await anew(); } catch (e) { if (e.cancelled) return; if (e.status !== 404) throw e; out = await anew(); }
    close(); toast(`Reminder set for ${plainWhen(out.dueAt)}.`); if (!root.hidden) await load();
  }));
  row.prepend(...[later, done].filter(Boolean));
}

function change(r) {
  const d = new Date(r.dueAt);
  const v = { text: r.text, kind: r.kind, mode: 'when', date: dateOf(d), time: timeOf(d), minutes: '20', repeat: r.repeat, userId: r.userId, brainId: r.brainId || '' };
  return modal(done => {
    const holder = h('div', {});
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'rem-save' }, h('span', { text: 'Save the changes' }));
    let f;
    const draw = () => { f = fields(v, 'reme-'); swap(holder, f.build(draw)); };
    draw();
    const form = h('form', { class: 'rem-form' }, h('h2', { id: 'dialog-title', text: 'Change this reminder' }), holder, err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
    quickly(form);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (go.disabled) return;
      const p = f.problem();
      if (p) { err.textContent = p; err.hidden = false; return; }
      go.disabled = true; done.busy(true);
      try {
        const b = f.body(true);
        // The time is only sent when it was changed, so a reminder whose time has passed can still have its words changed.
        const same = b.when === `${dateOf(d)}T${timeOf(d)}`;
        if (same) delete b.when;
        done(await api(`/api/reminders/${r.id}`, { method: 'PATCH', body: b }));
        return;
      } catch (e2) { if (!e2.cancelled) { err.textContent = e2.message; err.hidden = false; } done.busy(false, e2.cancelled ? '' : e2.message); }
      go.disabled = false;
    });
    return form;
  }, { calm: true }).then(async out => { if (out) { toast(`Saved. It is set for ${plainWhen(out.dueAt)}.`); await load(); } });
}

function row(r, now) {
  const mine = r.userId === 'owner', told = r.forId === 'room' ? 'For everyone in the room' : r.forId ? `For ${personName(r.forId)}` : '';
  const edit = h('button', { type: 'button', class: 'btn small ghost rem-pic', title: 'Change', 'data-key': 'rem-edit-' + r.id, onclick: () => change(r) }, icon('pencil', 16), h('span', { class: 'sr-only', text: 'Change' }));
  const again = r.repeat !== 'none';
  const done = h('button', { type: 'button', class: 'btn small ghost', title: again ? 'Done this time. It comes back at its next time.' : null, 'data-key': 'rem-done-' + r.id }, icon('check', 15), h('span', { text: 'Done' }));
  done.addEventListener('click', () => finish(done, r));
  const end = again ? h('button', { type: 'button', class: 'btn small ghost', title: 'It does not come back any more', 'data-key': 'rem-end-' + r.id, onclick: e => finish(e.currentTarget, r, true) }, h('span', { text: 'End it' })) : null;
  const del = h('button', { type: 'button', class: 'btn small ghost rem-pic rem-del', title: 'Delete', 'data-key': 'rem-del-' + r.id }, icon('remove', 16), h('span', { class: 'sr-only', text: 'Delete' }));
  del.addEventListener('click', async () => {
    if (!(await confirmBox('Delete this reminder?', [`"${r.text.slice(0, 160)}"`, 'Its words are wiped from this PC.'], 'Delete it'))) return;
    act(del, async () => { await api(`/api/reminders/${r.id}`, { method: 'DELETE' }); toast('The reminder is deleted.'); await load(); });
  });
  const wait = h('button', { type: 'button', class: 'btn small ghost rem-pic', title: r.paused ? 'Go on' : 'Pause', 'data-key': 'rem-pause-' + r.id }, icon(r.paused ? 'open' : 'paused', 16), h('span', { class: 'sr-only', text: r.paused ? 'Go on' : 'Pause' }));
  wait.addEventListener('click', () => act(wait, async () => { await api(`/api/reminders/${r.id}`, { method: 'PATCH', body: { paused: !r.paused } }); await load(); }));
  return h('li', { class: 'rem-item' },
    h('div', { class: 'rem-time' }, h('div', { class: 'rem-when-line', text: plainWhen(r.dueAt, now) }),
      r.repeat !== 'none' ? h('div', { class: 'rem-repeat' }, icon('refresh', 14), h('span', { text: repeatWord(r.repeat) + (r.until ? ` until ${new Date(r.until).toLocaleDateString(locale(), { day: 'numeric', month: 'long', ...(new Date(r.until).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) })}` : '') + (r.times ? `, ${plural(r.times, 'time')} to go` : '') })) : null,
      r.ahead ? h('div', { class: 'rem-repeat' }, icon('bell', 14), h('span', { text: aheadWord(r.ahead) })) : null),
    h('div', { class: 'rem-what' },
      h('div', { class: 'rem-text', text: plainText(r.text) }),
      h('div', { class: 'tool-tags' },
        isRoutine(r.text) ? h('span', { class: 'tag' }, icon('refresh', 14), h('span', { text: 'Routine' })) : null,
        r.kind === 'ask' && !isRoutine(r.text) ? h('span', { class: 'tag' }, icon('try', 14), h('span', { text: 'Atlas answers this' })) : null,
        r.paused ? h('span', { class: 'tag' }, icon('paused', 14), h('span', { text: 'Paused' })) : null,
        told ? h('span', { class: 'tag people-tag' }, icon('people', 14), h('span', { text: told })) : null,
        mine ? null : h('span', { class: 'tag people-tag' }, icon('people', 14), h('span', { text: told ? `From ${personName(r.userId)}` : `For ${personName(r.userId)}` })))),
    h('div', { class: 'rem-do' }, r.done || (r.paused && again) ? null : done, r.done ? null : end, r.done || (r.repeat === 'none' && !r.paused) ? null : wait, r.done ? null : edit, del));
}

function renderOpen() {
  const now = view.now || Date.now();
  const open = view.reminders.filter(r => !r.done).sort((a, b) => a.dueAt - b.dueAt);
  swap(els.open,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Coming up' }), h('span', { class: 'panel-meta', text: open.length ? plural(open.length, 'reminder') : '' })),
    open.length ? h('ul', { class: 'rem-rows' }, open.map(r => row(r, now)))
      : h('p', { class: 'empty', text: 'Nothing is waiting. Add a reminder with the form, or ask a brain to set one with "Let Atlas use tools" switched on.' }));
}

function renderDone() {
  const now = view.now || Date.now();
  const done = view.reminders.filter(r => r.done).sort((a, b) => b.dueAt - a.dueAt).slice(0, 20);
  els.done.hidden = !done.length;
  els.doneMeta.textContent = String(done.length);
  swap(els.doneList, h('p', { class: 'hint', text: 'Kept until you delete them.' }), h('ul', { class: 'rem-rows' }, done.map(r => row(r, now))));
}

function renderDelivered() {
  const list = (view.delivered || []).slice(0, window.atlasLook.view() === 'detailed' ? 20 : 5);
  // With nothing delivered there is nothing to say, except to somebody who wants every detail.
  els.delivered.hidden = !list.length && window.atlasLook.view() !== 'detailed';
  swap(els.delivered,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Delivered lately' }), h('span', { class: 'panel-meta', text: list.length ? 'newest first' : '' })),
    list.length ? h('ul', { class: 'rem-rows delivered' }, list.map(d => h('li', { class: 'rem-item' },
      h('div', { class: 'rem-time' }, h('div', { class: 'rem-when-line', text: plainWhen(d.at, view.now) }), d.late ? h('div', { class: 'rem-repeat', text: 'late: Atlas was not running at its time' }) : null),
      h('div', { class: 'rem-what' },
        h('div', { class: 'rem-text', text: d.text }),
        d.answer ? h('div', { class: 'rem-answer' }, h('span', { class: 'rem-answer-label', text: 'Atlas answered: ' }), d.answer) : null,
        d.userId !== 'owner' ? h('div', { class: 'tool-tags' }, h('span', { class: 'tag people-tag' }, icon('people', 14), h('span', { text: `For ${personName(d.userId)}` }))) : null))))
      : h('p', { class: 'empty', text: 'Nothing has been delivered since Atlas started. This list is not kept when Atlas closes.' }));
}
