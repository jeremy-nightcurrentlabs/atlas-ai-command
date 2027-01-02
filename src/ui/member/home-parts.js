// What the parts of the Home page share: what the PC said last, sending a change, the way back from it, and the PC's own clock.
import { make, box, button, iconButton, icon, pc, say, dialog, section, calmly } from './kit.js';
import { locale } from './words.js';

// ---------- small drawings that kit.js does not have

const MORE = {
  send: 'M12 19V5M6 11l6-6 6 6',
  dots: 'M12 5.500h.01M12 12h.01M12 18.500h.01',
  plug: 'M9 3.500v5M15 3.500v5M6.500 8.500h11v3a5.500 5.500 0 0 1-11 0zM12 17v3.500',
  heat: 'M10 13.500V6a2 2 0 1 1 4 0v7.500a4 4 0 1 1-4 0zM12 10v6.500',
  blind: 'M4 4.500h16M6 4.500v12h12v-12M6 8.500h12M6 12.500h12M12 16.500V20',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3M12 14.500v2',
  gate: 'M4 20V9l8-5 8 5v11M7.500 20v-8h9v8M7.500 16h9',
  tv: 'M4 5.500h16v11H4zM9 20h6',
  fan: 'M12 10.500a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zM12 10.500c-2-3-1-7 2-7s2.500 5-.5 7.500M13.500 12c3-2 7-1 7 2s-5 2.500-7.500-.5M12 13.500c2 3 1 7-2 7s-2.500-5 .5-7.500M10.500 12c-3 2-7 1-7-2s5-2.500 7.500.5',
  scene: 'M12 3.500l1.900 5.600 5.600 1.900-5.600 1.900L12 18.500l-1.900-5.600L4.500 11l5.600-1.900zM19 16.500v4M17 18.500h4',
  sensor: 'M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2zM8.500 15.500a5 5 0 0 1 0-7M15.500 8.500a5 5 0 0 1 0 7M5.700 18.300a9 9 0 0 1 0-12.600M18.300 5.700a9 9 0 0 1 0 12.600',
  less: 'M5 12h14',
  ring: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
  ringed: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM8.500 12.300l2.400 2.400 4.600-5',
};
export function sign(name, size = 20) { if (!MORE[name]) return icon(name, size); const s = icon('home', size); s.firstChild.setAttribute('d', MORE[name]); return s; }
/** A round button with one of these drawings, 44 wide to the finger. */
export function small(label, name, run, cls = '') { const b = button(undefined, `hm-small ${cls}`, run); b.setAttribute('aria-label', label); b.append(sign(name)); return b; }

// ---------- what the PC said

const PLACE = { home: '/home', setup: '/home-setup', reminders: '/reminders', calendar: '/home-calendar', checkins: '/home-checkins', devices: '/home-devices', lists: '/home-lists', routines: '/home-routines' };
/** The last answer of each, and why the last request did not work. */
export const got = {}, bad = {};
const round = {}, busy = {}, read = {}, watchers = new Set();
let skew = 0, zone;
/** draw is called after every change, until the function that this gives back is called. */
export function watch(draw) { watchers.add(draw); return () => watchers.delete(draw); }
export function tell() { for (const draw of watchers) calmly(draw, draw); }
function take(name, v) {
  got[name] = v; delete bad[name]; read[name] = Date.now();
  if (typeof v?.now === 'number') skew = v.now - Date.now();
  if (name === 'home' && v.zone !== zone) { try { new Intl.DateTimeFormat('en', { timeZone: v.zone }); zone = v.zone; } catch { zone = undefined; } }
}
/** Reads these. One that is being changed right now is left alone: its answer comes with the change. */
export const load = (...names) => Promise.all(names.map(async name => {
  if (busy[name]) return;
  const mine = round[name] = (round[name] ?? 0) + 1;
  try { const v = await pc(PLACE[name]); if (mine === round[name]) take(name, v); else return; } catch (e) { if (mine !== round[name]) return; bad[name] = e.message; read[name] = Date.now(); }
  tell();
}));
/** Reads what is older than this many seconds. */
export const fresh = (seconds, ...names) => load(...names.filter(n => Date.now() - (read[n] ?? 0) > seconds * 1000 - 500));
/**
 * Sends one change. whole: the answer is everything of this kind as it is now, otherwise it is read again.
 * guess(old): how it will look, shown at once. When the change does not work, the old state comes back and the error goes on.
 */
export async function change(name, path, body, { as = '', whole = false, guess } = {}) {
  const was = got[name], alone = !busy[name]; busy[name] = (busy[name] ?? 0) + 1; round[name] = (round[name] ?? 0) + 1; const mine = round[name];
  if (guess && was) { got[name] = guess(was); tell(); }
  let out, failed = null;
  try { out = await pc(path, body ?? {}, as); } catch (e) { failed = e; }
  busy[name]--; const last = alone && mine === round[name];
  if (failed && last) { got[name] = was; tell(); } else if (whole && last) { take(name, out); tell(); } else if (!busy[name]) await load(name);
  if (failed) throw failed;
  return out;
}
const gone = [];
/** f forgets what a part keeps for itself. */
export const onForget = f => { gone.push(f); };
/** This phone is no longer let in: nothing of the home stays in the page. */
export function forget() { for (const o of [got, bad, read]) for (const k of Object.keys(o)) delete o[k]; for (const k of Object.keys(round)) round[k]++; watchers.clear(); quiet(); for (const f of gone) f(); }

// ---------- the line at the bottom with a way back

let strip = null, timer = 0;
export function quiet() { clearTimeout(timer); strip?.remove(); strip = null; }
/** Says what was done. */
export function said(words, wrong = false) { quiet(); say(words, wrong); }
/** Says what was done, with a button that takes it back. */
export function undoable(words, back) {
  said(''); const mine = strip = box(document.querySelector('.mg-over:not([hidden]) .hm-dock') ? 'hm-undo high' : 'hm-undo', make('span', '', words), button('Undo', 'hm-undo-go', async b => { b.disabled = true; try { await back(); if (strip === mine) quiet(); } catch (e) { said(e.message, true); } }));
  strip.setAttribute('role', 'status'); document.body.append(strip); timer = setTimeout(quiet, 7000);
}
/** Does something and says what did not work. Gives the answer, or null. */
export async function attempt(work, words = '') { try { const out = await work(); if (words) said(words); return out ?? true; } catch (e) { said(e.message, true); return null; } }

// ---------- the clock of the PC. A phone may be in another place than the home

export const today = () => Date.now() + skew;
const inZone = o => (zone ? { ...o, timeZone: zone } : o);
const PARTS = { hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' };
/** What a clock in the home shows at this moment. */
export function wall(ms) { const p = {}; for (const x of new Intl.DateTimeFormat('en-US', inZone(PARTS)).formatToParts(ms)) p[x.type] = Number(x.value); return p; }
const two = n => String(n).padStart(2, '0');
export const isoDay = ms => { const w = wall(ms); return `${w.year}-${two(w.month)}-${two(w.day)}`; };
export const isoTime = ms => { const w = wall(ms); return `${two(w.hour)}:${two(w.minute)}`; };
/** Days counted in a row, in the home. */
export const dayNo = ms => { const w = wall(ms); return Date.UTC(w.year, w.month - 1, w.day) / 86_400_000; };
/** "2026-12-24" so many days after today in the home. */
export const dayAhead = n => new Date((dayNo(today()) + n) * 86_400_000).toISOString().slice(0, 10);
export const clock = ms => new Date(ms).toLocaleTimeString(locale(), inZone({ hour: 'numeric', minute: '2-digit' }));
/** "07:30" as people here write it. */
export const clockOf = at => { const [h, m] = at.split(':').map(Number); return new Date(2024, 0, 15, h, m).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' }); };
export function dayWord(ms) {
  const n = dayNo(ms) - dayNo(today()); if (n === 0) return 'Today'; if (n === 1) return 'Tomorrow'; if (n === -1) return 'Yesterday';
  return new Date(ms).toLocaleDateString(locale(), inZone({ weekday: 'long', day: 'numeric', month: 'long', ...(wall(ms).year === wall(today()).year ? {} : { year: 'numeric' }) }));
}
export const when = ms => `${dayWord(ms)} at ${clock(ms)}`;
/** A line for forms with a time in them, when the phone is in another time zone than the PC. */
export function otherZone() { const w = wall(Date.now()), d = new Date(); return w.hour === d.getHours() && w.minute === d.getMinutes() ? null : make('p', 'small', `Times are those of your PC. There it is ${clock(today())} now.`); }

// ---------- pieces of a page

/** A card with its title over it, and a small button beside the title. */
export function part(title, act, ...rows) { const s = section(title, ...rows.filter(Boolean)); if (act) s.prepend(box('hm-head', s.firstChild, act)); return s; }
export const plus = (label, run) => iconButton(label, 'add', 'hm-plus', run);
/** What went wrong, with a way to try it again. */
export const failed = (words, again) => box('mg-empty', make('p', 'problem', words), box('mg-acts', button('Try again', '', async b => { b.disabled = true; await again(); b.disabled = false; })));
/** A name over a box to type in. */
export function field(words, input, hint = '') {
  input.id ||= `hm-${Math.random().toString(36).slice(2, 9)}`; const l = make('label', '', words); l.htmlFor = input.id;
  return box('hm-field', l, input, hint ? make('p', 'small', hint) : null);
}
export function input(value, most, more = {}) { const i = make('input'); i.type = 'text'; i.value = value ?? ''; if (most) i.maxLength = most; i.autocomplete = 'off'; Object.assign(i, more); return i; }
export function select(all, chosen) { const s = make('select'); for (const [v, words] of all) { const o = make('option', '', words); o.value = v; o.selected = v === chosen; s.append(o); } return s; }
/**
 * A sheet with boxes to type in. work() does what the button says. What went wrong is shown in the sheet, and what was typed stays.
 * Gives the answer of work(), or false.
 */
export function ask(title, ok, fields, work) {
  let first;
  return dialog(end => {
    const f = make('form', 'hm-form'), problem = make('p', 'problem'), go = make('button', 'primary', ok); problem.setAttribute('role', 'alert'); go.type = 'submit'; f.noValidate = true;
    f.append(make('h2', '', title), ...fields, problem, box('mg-buttons', button('Cancel', '', () => end(false)), go)); first = f.querySelector('input, textarea');
    f.addEventListener('submit', async e => { e.preventDefault(); if (go.disabled) return; go.disabled = true; problem.textContent = ''; try { end(await work() ?? true); } catch (x) { problem.textContent = x.message; go.disabled = false; } });
    return [f];
  }, () => { first?.focus(); });
}
/** Asks for a few words, such as a name. */
export function askWords(title, label, value, ok, most, work) {
  const i = input(value, most, { enterKeyHint: 'done' }); i.dir = 'auto';
  return ask(title, ok, [field(label, i)], () => { const v = i.value.trim(); if (!v) throw new Error('Type a few words first.'); return work(v); });
}
