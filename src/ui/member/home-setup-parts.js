// What the set-up (home-setup.js) and the settings (home-setup-settings.js) of the home assistant share: times and days in words, and
// the boxes to choose them with. The words are those of the PC's own screens (../home-setup.js, ../home-checkins.js).
import { make, box, button, icon, own, say, sure, pc, press } from './kit.js';
import { locale } from './words.js';

/** The look of these pages, loaded with the first of them. */
export function look() {
  if (document.getElementById('hs-look')) return;
  const l = make('link'); l.id = 'hs-look'; l.rel = 'stylesheet'; l.href = 'home-setup.css'; document.head.append(l);
}

export const DAYS = [1, 2, 3, 4, 5, 6, 0];
/** "7:05" and "07:05" are the same time. */
export const two = t => t.padStart(5, '0');
export const clock = t => new Date(2023, 0, 1, Number(t.split(':')[0]), Number(t.split(':')[1])).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
export const dayName = (d, weekday) => new Date(2023, 0, 1 + d).toLocaleDateString(locale(), { weekday });      // January 1, 2023 was a Sunday
export function daysWords(days) {
  const k = [...days].sort((a, b) => a - b).join('');
  return k === '0123456' ? 'Every day' : k === '12345' ? 'Monday to Friday' : k === '06' ? 'Saturday and Sunday' : DAYS.filter(d => days.includes(d)).map(d => dayName(d, days.length > 2 ? 'short' : 'long')).join(', ');
}
/** "at 14:00", "yesterday at 14:00", "on Tuesday, 3 March at 14:00" */
export function when(ms, now) {
  const d = new Date(ms), n = new Date(now), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((day(n) - day(d)) / 86_400_000), at = `at ${d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' })}`;
  return days === 0 ? at : days === 1 ? `yesterday ${at}` : `on ${d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })} ${at}`;
}
export const monthDay = (month, day) => new Date(2024, month - 1, day).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });

let ids = 0;
/** Words above a box to type in or to choose from, and a hint below it. */
export function field(label, input, hint = '') {
  input.id ||= `hs-f${++ids}`;
  const l = make('label', '', label), small = hint ? make('p', 'small', hint) : null; l.htmlFor = input.id;
  if (small) { small.id = input.id + '-hint'; input.setAttribute('aria-describedby', small.id); }
  return box('hs-field', l, input, small);
}
export function input(type, value, more = {}) {
  const i = make('input'); i.type = type; i.value = value; i.autocomplete = 'off';
  for (const [k, v] of Object.entries(more)) i.setAttribute(k, v);
  if (type === 'text') i.dir = 'auto';
  return i;
}
/** all: [[value, words], ...]. A value in words of somebody: [value, words, true]. */
export function select(all, now, pick) {
  const s = make('select');
  for (const [v, words, theirs] of all) { const o = make('option', '', words); o.value = v; if (v === now) o.setAttribute('selected', ''); if (theirs) own(o); s.append(o); }
  s.value = now; s.addEventListener('change', () => pick(s.value, s)); return s;
}
/** The seven days as buttons. press gets the days as they should be; at least one always stays. */
export function daysField(days, label, pick, key = '') {
  const g = box('hs-days', ...DAYS.map(d => {
    const b = button(dayName(d, 'short'), '', () => {
      const all = days.includes(d) ? days.filter(x => x !== d) : [...days, d];
      if (!all.length) { say('Leave at least one day.'); return; }
      days = all; for (const [i, x] of DAYS.entries()) g.children[i].setAttribute('aria-pressed', String(days.includes(x)));
      pick(days);
    });
    b.dataset.k = `hs-day-${key}-${d}`; b.setAttribute('aria-pressed', String(days.includes(d))); b.setAttribute('aria-label', dayName(d, 'long')); return b;
  }));
  g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); return g;
}
export const NET = ['May Atlas use the internet for the weather?', 'Your safety setting then becomes "Internet services too", so online AI services that you add yourself would also work. You can change it in Settings at any time.'];
/** Lets Atlas reach the internet, where the person agrees. The PC wants its PIN for it. Gives the set-up as it is then, or null. */
export const allowInternet = b => press(b, () => pc('/home-setup/internet', {}));
/** The same where no question stands on the page yet. */
export const askInternet = async (b, sent) => (await sure(NET[0], `${sent ? sent + ' ' : ''}${NET[1]}`, 'Yes') ? allowInternet(b) : null);
/** A line with a small picture in front. */
export const note = (path, words, cls = '') => box('hs-note ' + cls, icon(path, 18), words instanceof Node ? words : make('p', '', words));

/**
 * The town, with a look at whether it is the right one. value: what stands there. saved(town): what to do with it. Gives { el, go }.
 * go() looks the town up first and says what the weather is there, so that one sees that it is the right place.
 */
export function townBox({ value, sent, changed, again }) {
  const found = { of: '', state: '', words: '' }, says = make('div', 'hs-says'); says.setAttribute('aria-live', 'polite');
  const text = input('text', value, { maxlength: 60, autocomplete: 'address-level2', placeholder: 'For example: Austin', enterkeyhint: 'search' }); text.dataset.k = 'hs-town';
  const set = (state, of = '', words = '') => { Object.assign(found, { state, of, words }); draw(); again?.(); };
  function draw() {
    const { state, of, words } = found; says.textContent = '';
    if (state === 'busy') says.append(make('p', 'small', 'Looking it up...'));
    else if (state === 'ok') { const p = make('p'); p.append(own(make('strong', '', of)), '. ', make('span', '', words ? `${words.replace(/\.$/, '')}.` : '')); says.append(note('done', p, 'good')); }
    else if (state === 'bad') says.append(note('no', `${words.replace(/\.$/, '')}.`, 'bad'), make('p', 'small', 'You can change it, or go on to keep it as it is.'));
    else if (state === 'later') says.append(note('clock', words || 'Atlas keeps the town. The weather waits until you allow the internet.'));
    else if (state === 'ask') says.append(box('mg-card hs-net', make('h3', '', NET[0]), make('p', '', sent), make('p', 'small', NET[1]), box('hs-two', button('Not now', '', () => set('later', text.value.trim())), button('Yes', 'primary', async b => { if (await allowInternet(b)) await go(); }))));
  }
  text.addEventListener('input', () => { changed?.(text.value); if (found.state) set(''); });
  text.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); text.blur(); if (text.value.trim()) go(); } });
  /** true: it may be kept as it is. false: there is something to look at first. */
  async function go() {
    const typed = text.value.trim();
    if (!typed) { text.focus(); return false; }
    if (found.of === typed && ['ok', 'bad', 'later'].includes(found.state)) return true;
    if (found.state === 'busy') return false;
    set('busy', typed);
    try { const r = await pc('/home-setup/town', { town: typed }), name = r.name.length <= 60 ? r.name : typed; if (found.of !== typed) return false; text.value = name; changed?.(name); set('ok', name, r.now); }
    catch (e) {
      if (found.of !== typed) return false;
      // Anything else says nothing about the name: this PC may be offline.
      if (e.status === 409) set('ask', typed); else if (e.status === 404) set('bad', typed, e.message); else set('later', typed, 'The weather could not be looked up just now. Atlas keeps the town and tries again later.');
    }
    return false;
  }
  return { el: box('hs-field', field('Your town', text), says), go, text, found };
}
