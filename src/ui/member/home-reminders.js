// What comes next: reminders, the calendar and what Atlas does at set times, on one line of time. And the reminders as a page of their own.
import { make, box, button, dialog, facts, own, link, open, put, segments, sure, icon } from './kit.js';
import { got, bad, load, fresh, watch, change, said, undoable, attempt, sign, part, plus, failed, field, select, today, dayNo, dayWord, dayAhead, when, clock, clockOf, isoDay, isoTime, otherZone } from './home-parts.js';
import { brief, openBrief } from './home-talk.js';
import { render } from './md.js';

const REPEATS = [['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Monday to Friday)'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['days:2', 'Every other day'], ['weeks:2', 'Every other week'], ['months:12', 'Every year']];
const SHORT = { none: '', weekdays: 'Every weekday' }, WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** The repeat in words, also one that was set in a chat, such as "on:1,3" or "hours:2". */
export function repeatWord(repeat) {
  const known = SHORT[repeat] ?? REPEATS.find(([k]) => k === repeat)?.[1]; if (known !== undefined) return known;
  if (repeat.startsWith('on:')) return `Every ${repeat.slice(3).split(',').map(Number).sort((a, b) => (a || 7) - (b || 7)).map(d => WEEKDAY[d]).join(', ')}`;
  const [unit, n] = repeat.split(':'); return n === '1' ? `Every ${unit.slice(0, -1)}` : `Every ${n} ${unit}`;
}
/** A routine at set times waits as ".run its name". People see the name. */
const isRoutine = text => /^\.run\s+\S/.test(text), plain = text => (isRoutine(text) ? text.replace(/^\.run\s+/, '') : text);
const kindWord = r => (isRoutine(r.text) ? 'Routine' : r.kind === 'ask' ? 'Atlas answers this' : '');
const waiting = () => (got.reminders?.reminders ?? []).filter(r => !r.done);

/** "Done". One that repeats goes on to its next time, unless all ends it. */
async function finish(r, all = false) {
  const out = await attempt(() => change('reminders', `/reminders/${r.id}/done`, { all }, { guess: v => ({ ...v, reminders: v.reminders.filter(x => x.id !== r.id) }) })); if (!out) return;
  undoable(out.done ? 'Marked as done. It will not come up again.' : `Done this time. Next: ${when(out.dueAt)}.`, () => change('reminders', `/reminders/${r.id}/undo`));
}
function row(r, time) {
  const text = button(undefined, 'hm-what', () => editReminder(r)), t = make('span', 'hm-time', time); text.append(own(make('span', 'hm-what-text', plain(r.text))));
  const f = facts(kindWord(r), repeatWord(r.repeat), r.paused && 'Paused'); if (f.firstChild) text.append(f); text.dataset.k = `reminder ${r.id}`;
  const tick = r.paused ? null : button(undefined, 'hm-small quiet', () => finish(r)); if (tick) { tick.append(sign('ring', 24)); tick.setAttribute('aria-label', `Done: ${plain(r.text)}`); tick.dataset.k = `done ${r.id}`; }
  return box('hm-event', t, text, tick);
}
function entry(e) {
  const text = box('hm-what', own(make('span', 'hm-what-text', e.title))), place = e.place && own(make('span', '', e.place)), label = e.labels?.length && own(make('span', '', e.labels.join(', '))), f = facts(place, label || 'Calendar'); text.append(f);
  return box('hm-event', make('span', 'hm-time', e.day ? 'All day' : e.start < today() && dayNo(e.start) < dayNo(today()) ? `Until ${clock(e.end)}` : clock(e.start)), text, box('hm-small', icon('calendar')));
}

/** The next two days, or what comes first after them when there is nothing. */
export function todaySection() {
  const now = today(), first = dayNo(now), rows = [];
  const all = [...waiting().filter(r => !r.paused).map(r => ({ at: r.dueAt, r })), ...(got.calendar?.entries ?? []).filter(e => e.end > now || e.start > now).map(e => ({ at: Math.max(e.start, e.day || e.start < now ? now - (e.day ? 1 : 0) : 0), e }))].sort((a, b) => a.at - b.at);
  const near = all.filter(x => dayNo(x.at) <= first + 1), show = near.length ? near.slice(0, 7) : all.slice(0, 3); let day = null;
  for (const x of show) { const n = Math.max(first, dayNo(x.at)); if (n !== day && (n !== first || day !== null)) rows.push(make('h3', 'hm-day', dayWord(x.at))); day = n; rows.push(x.r ? row(x.r, clock(x.r.dueAt)) : entry(x.e)); }
  if (!show.some(x => dayNo(x.at) <= first)) rows.unshift(make('p', 'hm-none', 'Nothing more today.'));
  const b = brief(); let sum = null;
  if (b) {
    const words = b.busy ? 'Putting it together...' : b.text ? when(b.at) : b.next ? `It comes at ${clockOf(b.next)}.` : 'The weather, your calendar and your reminders in one message.';
    sum = link('sun', 'Your summary of the day', words, () => openBrief(settings), b.anew ? make('span', 'hm-new', 'New') : ''); sum.dataset.k = 'brief';
  }
  if (got.calendar?.trouble) rows.push(make('p', 'problem hm-none', got.calendar.trouble));
  const more = waiting().length; let rest = null;
  if (more || got.reminders?.delivered.length) { rest = link('bell', 'All reminders', '', openReminders, more ? String(more) : ''); rest.dataset.k = 'all reminders'; }
  return part('Today', plus('Add a reminder', () => editReminder(null)), sum, ...rows, rest);
}
let settings = () => {};
/** What the button for the settings does. home.js says it. */
export function withSettings(f) { settings = f; }

// ---------- all of them

/** One that was told already: what came of it, and a way to be told again. */
function told(d) {
  const row = link(null, own(make('span', '', plain(d.text))), when(d.at), async () => {
    const again = [['In 10 minutes', { inMinutes: 10 }], ['In 1 hour', { inMinutes: 60 }], ['Tomorrow morning', { when: `${dayAhead(1)}T09:00` }]];
    const pick = await dialog(end => {
      const answer = own(make('div', 'say hm-answer')); if (d.answer) render(answer, d.answer);
      return [own(make('h2', '', plain(d.text))), d.answer ? answer : '', make('h3', 'hm-again', d.kind === 'ask' ? 'Do it again' : 'Remind me again'), box('hm-chips', ...again.map(([words, at]) => button(words, 'hm-chip', () => end(at)))), box('mg-buttons', button('Close', '', () => end(false)))].filter(Boolean);
    });
    if (pick) { const r = await attempt(() => change('reminders', '/reminders', { text: d.text, kind: d.kind, ...pick })); if (r) said(`Reminder set for ${when(r.dueAt)}.`); }
  }); row.classList.add('hm-told'); return row;
}
export function openReminders() {
  const o = open('Reminders', { closed: () => stop(), look: () => fresh(10, 'reminders') });
  const draw = () => {
    if (!o.open()) return; const v = got.reminders, l = waiting().sort((a, b) => a.dueAt - b.dueAt), days = new Map(), done = (v?.delivered ?? []).slice(0, 10);
    for (const r of l) { const n = r.paused ? 'Paused' : dayWord(r.dueAt); days.set(n, [...(days.get(n) ?? []), r]); }
    put(o.el, [['bad', !v && bad.reminders ? failed(bad.reminders, () => load('reminders')) : null],
      ['none', v && !l.length ? box('mg-empty', icon('bell', 28), make('h3', '', 'Nothing is waiting'), make('p', '', 'Atlas tells you at the time you set.'), box('mg-acts', button('Add a reminder', 'primary', () => editReminder(null)))) : null],
      ...[...days].map(([name, all]) => [name, part(name, null, ...all.map(r => row(r, clock(r.dueAt))))]),
      ['told', done.length ? part('Delivered lately', null, ...done.map(told)) : null]]);
  };
  o.acts(plusBar('Add a reminder', () => editReminder(null))); const stop = watch(draw); draw(); load('reminders');
}
const plusBar = (label, run) => { const b = button(undefined, 'icon-btn', run); b.setAttribute('aria-label', label); b.append(icon('add', 24)); return b; };

// ---------- one of them, or a new one

const PAST = 'That time has already passed. Choose another one.';
/** The times that are offered with one touch. Each is a moment, or a day and a time in the home. */
function offers() {
  const hour = Number(isoTime(today()).slice(0, 2));
  return [['10', 'In 10 minutes'], ['60', 'In 1 hour'], ...(hour < 17 ? [[`${dayAhead(0)}T18:00`, 'This evening']] : []), [`${dayAhead(1)}T09:00`, 'Tomorrow morning'], ['own', 'Another time']];
}
export function editReminder(r) {
  const was = r && { text: r.text, when: `${isoDay(r.dueAt)}T${isoTime(r.dueAt)}`, repeat: r.repeat, kind: r.kind }, v = { text: '', when: '', pick: r ? 'own' : '', repeat: 'none', kind: 'remind', ...was }; let saved = false;
  const text = make('textarea'), day = make('input'), time = make('input'), chips = box('hm-chips'), line = make('p', 'small hm-set'), problem = make('p', 'problem'), routine = !!r && isRoutine(r.text);
  text.rows = 2; text.maxLength = 2000; text.dir = 'auto'; text.value = plain(v.text); text.readOnly = routine; day.type = 'date'; time.type = 'time'; problem.setAttribute('role', 'alert'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'When');
  [day.value, time.value] = (v.when || `${isoDay(today() + 3_600_000)}T${isoTime(today() + 3_600_000).slice(0, 2)}:00`).split('T'); day.min = dayAhead(0);
  const fine = box('hm-two', field('Day', day), field('Time', time)), repeat = select([...REPEATS, ...(REPEATS.some(([k]) => k === v.repeat) ? [] : [[v.repeat, repeatWord(v.repeat)]])], v.repeat);
  const what = field('What should Atlas remind you about?', text), label = what.firstChild;
  const ask = kind => { v.kind = kind; label.textContent = kind === 'ask' ? 'What should Atlas be asked?' : 'What should Atlas remind you about?'; text.placeholder = kind === 'ask' ? 'For example: What is the weather forecast for today?' : 'For example: Take the bread out of the oven'; };
  const pick = (k, touched = true) => {
    v.pick = k; fine.hidden = k !== 'own'; problem.textContent = ''; for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.pick === k));
    line.textContent = !k || k === 'own' ? '' : /^\d+$/.test(k) ? when(today() + Number(k) * 60_000) : `${dayWord(Date.parse(`${k}:00Z`) + (today() - Date.parse(`${isoDay(today())}T${isoTime(today())}:00Z`)))} at ${clockOf(k.slice(11))}`; line.hidden = !line.textContent; if (k === 'own' && touched) time.focus();
  };
  for (const [k, words] of offers()) { const b = button(words, 'hm-chip', () => pick(k)); b.dataset.pick = k; chips.append(b); }
  const at = () => `${day.value}T${time.value || '09:00'}`, dirty = () => text.value.trim() !== plain(was?.text ?? '') || (r ? at() !== was.when || repeat.value !== was.repeat || v.pick !== 'own' : false);
  const o = open(r ? 'Change this reminder' : 'New reminder', { leave: async () => saved || !dirty() || await sure('Leave without saving?', 'What you typed here is not kept.', 'Leave') });
  const save = button(r ? 'Save the changes' : 'Add the reminder', 'primary hm-wide', async () => {
    problem.textContent = ''; const words = routine ? r.text : text.value.trim(); if (!words) { problem.textContent = 'Type a few words saying what it is about.'; text.focus(); return; }
    if (!v.pick) { problem.textContent = 'Choose when.'; return; } if (v.pick === 'own' && !day.value) { problem.textContent = 'Choose the day.'; return; }
    const body = { text: words, repeat: repeat.value, kind: v.kind }, moved = v.pick !== 'own' || !r || at() !== was.when;
    // The time is only sent when it was changed, so one whose time has passed can still have its words changed.
    if (moved) { if (/^\d+$/.test(v.pick)) body.inMinutes = Number(v.pick); else body.when = v.pick === 'own' ? at() : v.pick; if (body.when && body.when <= `${isoDay(today())}T${isoTime(today())}`) { problem.textContent = PAST; return; } }
    save.disabled = true;
    try { const out = await change('reminders', r ? `/reminders/${r.id}` : '/reminders', body, { as: r ? 'patch' : '' }); saved = true; o.close(); said(r ? `Saved. It is set for ${when(out.dueAt)}.` : `Reminder set for ${when(out.dueAt)}.`); } catch (e) { problem.textContent = e.message; }
    save.disabled = false;
  });
  const act = (sign1, words, run) => { const b = button(undefined, 'mg-link-row', run); b.append(icon(sign1), make('span', 'mg-link-text', words)); return b; };
  const done = async work => { const out = await attempt(work); if (out) { saved = true; o.close(); } return out; };
  ask(v.kind); pick(v.pick, false);
  o.el.append(what, routine ? '' : segments('What should happen at that time', [['remind', 'Just remind me'], ['ask', 'Have Atlas answer it']], v.kind, ask), box('hm-field', make('h2', 'hm-label', 'When'), chips, line, fine, otherZone()), field('Repeat', repeat), box('hm-go', problem, save));
  if (r) {
    o.el.append(box('mg-card mg-list', r.repeat === 'none' && !r.paused ? null : act(r.paused ? 'play' : 'pause', r.paused ? 'Go on' : 'Pause', () => done(() => change('reminders', `/reminders/${r.id}`, { paused: !r.paused }, { as: 'patch' }))),
      r.repeat === 'none' ? null : act('done', 'End it. It does not come back any more', async () => { saved = true; o.close(); await finish(r, true); }),
      act('trash', 'Delete', async () => { if (await sure('Delete this reminder?', 'Its words are wiped from this PC.', 'Delete it') && await done(() => change('reminders', `/reminders/${r.id}`, {}, { as: 'delete' }))) said('The reminder is deleted.'); })));
  } else setTimeout(() => text.focus({ preventScroll: true }));
  for (const el of [...o.el.childNodes]) if (el.nodeType === 3) el.remove();
}
