// Home, "Set up": Atlas asks about somebody's day, one question at a time, and shows the plan it makes of the answers.
// The questions, the plan and what was answered come from the core (/api/home-setup). Here they are only drawn.
import { h, swap, api, toast, confirmBox, modal, plural } from './util.js';
import { locale } from './words.js';
import { icon, mark } from './icons.js';

const URL = '/api/home-setup', DAYS = [1, 2, 3, 4, 5, 6, 0];
const el = {};
let live = null, talker = null;
let view = null, error = '', asked = 0, busy = false;
let side = '';                  // a page of this screen's own: 'done', 'answers' or '' for what view.at says
let back = '';                  // where a changed answer leads to, when one came from the plan or from the list of answers
let shown = '';                 // the page on the screen now; a new one gets the keyboard
let result = null;              // the answer of "Set it up"
let heard = '', saidWords = ''; // what Atlas answered to somebody's own words, and words not sent yet
let led = null;                 // what the last answer led to: { more, when, odd }, lines of the plan
let known = new Set();          // the questions there were when somebody went to change an answer
let trouble = '', more = false;
const drafts = {}, touched = new Set();      // question id -> the answer as it stands on the screen, not sent yet; and where something was changed
const other = new Set();        // time fields where "Another time" was pressed
let town = { of: '', state: '', words: '' };   // what came of looking the town up: 'busy', 'ok', 'ask', 'later' or 'bad'

// ---------------- small helpers ----------------

const question = id => view?.questions.find(q => q.id === id);
const pageNow = () => (view ? side || (question(view.at) ? 'q:' + view.at : view.at === 'plan' ? 'plan' : view.doneAt ? 'overview' : 'open') : '');
const clock = t => new Date(2023, 0, 1, Number(t.slice(0, 2)), Number(t.slice(3))).toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
const dayName = (d, weekday) => new Date(2023, 0, 1 + d).toLocaleDateString(locale(), { weekday });      // January 1, 2023 was a Sunday
const own = text => h('span', { translate: 'no', text });      // what somebody typed is never translated
function daysWords(days) {
  const k = [...days].sort((a, b) => a - b).join('');
  return k === '0123456' ? 'Every day' : k === '12345' ? 'Monday to Friday' : k === '06' ? 'Saturday and Sunday' : DAYS.filter(d => days.includes(d)).map(d => dayName(d, days.length > 2 ? 'short' : 'long')).join(', ');
}
/** When one line of the plan happens, in plain words. */
function whenWords(i) {
  const d = i.deed;
  if (i.trouble || i.said) return i.trouble ?? i.said;
  if (d.hours) return `Every two hours, from ${clock(`${d.hours[0]}:00`.padStart(5, '0'))} to ${clock(`${d.hours[1]}:00`.padStart(5, '0'))}`;
  if (d.monthday) return `On day ${d.monthday} of every month at ${clock(i.at)}`;
  if (d.do === 'birthday') return `Every year on ${new Date(2024, d.month - 1, d.day).toLocaleDateString(locale(), { day: 'numeric', month: 'long' })}, and three days before`;
  if (i.at && !i.also && i.days?.length === 7) return `Every day at ${clock(i.at)}`;
  if (d.weeks) return `Every two weeks on ${daysWords(i.days)} at ${clock(i.at)}`;
  if (i.at) return [i, i.also].filter(Boolean).map(x => `${daysWords(x.days ?? DAYS)} at ${clock(x.at)}`).join(', ');
  return { buy: 'When it turns up or gets cheaper', own: 'At the time you wrote', eye: 'When it happens', memory: 'Atlas remembers this', voice: 'From now on', link: 'When you ask' }[d.do] ?? '';
}
const fits = (x, q, now) => {
  if (!x.if) return true;
  const v = (x.if.q === q.id ? now : drafts[x.if.q] ?? view.answers[x.if.q])?.[x.if.field];
  return [v].flat().some(one => x.if.is.includes(String(one)));
};
/** A change on the screen. What nobody touched still follows from the answers before it. */
const put = (q, id, v) => { touched.add(q.id); draftOf(q)[id] = v; };
const draftOf = q => (drafts[q.id] ??= structuredClone({ ...view.starting[q.id], ...view.answers[q.id] }));
const button = (key, cls, words, press, ico) => h('button', { type: 'button', class: `btn ${cls}`, 'data-key': 'hs-' + key, onclick: e => press(e.currentTarget) }, ico && ico !== 'send' ? icon(ico, 17) : null, h('span', { text: words }), ico === 'send' ? icon(ico, 17) : null);
const quiet = (key, words, press) => h('button', { type: 'button', class: 'linkish', 'data-key': 'hs-' + key, onclick: press, text: words });
const title = text => h('h1', { class: 'hs-title', tabindex: '-1', text });
const bad = () => (trouble ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: trouble })) : null);

// ---------------- talking to the core ----------------

const look = v => JSON.stringify({ ...v, now: 0 });
async function load() {
  if (busy) return;
  const mine = ++asked;
  try { const v = await api(URL, { noPin: true }); if (mine !== asked) return; const same = view && !error && look(v) === look(view); view = v; error = ''; if (same) return; }
  catch (e) { if (mine !== asked) return; error = e.message; if (view) return; }
  draw();
}
/** Takes over what the core says now, and sees what came into the plan with it. */
function take(v) {
  const was = view; asked++; view = v; error = '';
  for (const k of Object.keys(drafts)) if (!touched.has(k)) delete drafts[k];
  if (!was || was.at === v.at && was.answers === v.answers) return;
  const old = new Map(was.plan.map(i => [i.id, i])), mark = i => JSON.stringify([i.title, i.at, i.days, i.also, i.deed.monthday, i.deed.hours]), on = v.plan.filter(i => i.on && i.group !== 'Good to know');
  const more = on.filter(i => !i.trouble && !old.has(i.id)), when = on.filter(i => !i.trouble && old.has(i.id) && mark(old.get(i.id)) !== mark(i)), odd = on.filter(i => i.trouble && old.get(i.id)?.title !== i.title);
  if (more.length || when.length || odd.length) led = { more, when, odd, at: Date.now() };
}
/** Sends one thing. The screen then shows how it really is; what went wrong is said in its place. */
async function send(path, body, method = 'POST') {
  if (busy) return null;
  busy = true; asked++; trouble = ''; waiting();
  try { return await api(URL + path, { method, body }); }
  catch (e) { if (!e.cancelled) trouble = e.message; return null; }
  finally { busy = false; }
}
async function move(at) { side = ''; back = ''; const v = await send('/at', { at }); if (v) { take(v); heard = ''; led = null; } draw(); }
/** To one question, and after it back to where the person came from. */
const change = id => { known = new Set(view.asks); move(id).then(() => { if (view.at === id) { back = 'plan'; draw(); } }); };

async function answer(q, value, then = '') {
  led = null;
  const v = await send('/answer', { id: q.id, value });
  if (!v) { draw(); return; }
  touched.delete(q.id); delete drafts[q.id]; take(v); heard = '';
  await goOn(then); draw();
}
/** After an answer: back to the plan when somebody came from there, by way of the questions that this answer opened. */
async function goOn(then = '') {
  const from = back, opened = from && !then ? left().find(q => !known.has(q.id))?.id : '', to = then || opened || from;
  back = opened ? from : '';
  if (!to || view.at === to) return;
  const v = await send('/at', { at: to }), seen = led; if (v) { take(v); led = seen; }
}
/** "Finish now": what was chosen on this page still counts. */
function finish() { const q = question(view.at); if (q && touched.has(q.id) && !q.fields.some(f => f.kind === 'town')) answer(q, valueOf(q), 'plan'); else move('plan'); }
/** What is on the screen as an answer. Choices that do not fit any more are left out. */
function valueOf(q) {
  const now = draftOf(q), out = structuredClone(now), first = q.fields[0];
  for (const f of q.fields) if (f.kind === 'many') out[f.id] = f.options.filter(o => now[f.id].includes(o.id) && fits(o, q, now)).map(o => o.id);
  return ['one', 'text'].includes(first.kind) && !now[first.id].trim() ? null : out;
}
async function next() {
  const q = question(view?.at); if (!q || busy || side) return;
  const f = q.fields.find(x => x.kind === 'town');
  if (f) {
    const typed = draftOf(q)[f.id].trim();
    if (!typed) { trouble = 'Type the name of your town, or press Skip.'; draw(); document.getElementById('hs-town')?.focus(); return; }
    if (town.of !== typed || town.state === 'ask') { await check(q, f); return; }
  }
  await answer(q, valueOf(q));
}
/** Looks the town up, so that the person sees at once that it is the right one. */
async function check(q, f) {
  const typed = draftOf(q)[f.id].trim(); if (!typed || busy) return;
  town = { of: typed, state: 'busy', words: '' }; trouble = ''; busy = true; draw();
  try {
    const r = await api(URL + '/town', { method: 'POST', body: { town: typed } });
    const name = r.name.length <= 60 ? r.name : typed; put(q, f.id, name); town = { of: name, state: 'ok', words: r.now };
  } catch (e) {
    const ask = e.status === 409, unknown = e.status === 404;      // anything else says nothing about the name: this PC may be offline
    town = { of: typed, state: ask ? 'ask' : unknown ? 'bad' : 'later', words: ask ? '' : unknown ? e.message : 'The weather could not be looked up just now. Atlas keeps the town and tries again later.' };
    if (e.cancelled) town = { of: '', state: '', words: '' };
  }
  busy = false; draw();
  el.page.querySelector(town.state === 'ask' ? '[data-key="hs-net-yes"]' : '#hs-town')?.focus({ preventScroll: true });
}
async function allow(then) {
  const v = await send('/internet', {});
  if (v) take(v);
  draw();
  if (v) await then?.();
}

// ---------------- the fields of a question ----------------

const set = (q, id, v) => { put(q, id, v); draw(); };
const needWords = n => (n && !view.ready[n] ? `${view.needs[n].words}. You can add it afterwards.` : '');

function choices(q, f) {
  const now = draftOf(q), many = f.kind === 'many', list = f.options.filter(o => fits(o, q, now)), long = list.some(o => o.tip || o.needs);
  const has = o => (many ? now[f.id].includes(o.id) : now[f.id] === o.id);
  const pick = o => set(q, f.id, many ? (has(o) ? now[f.id].filter(x => x !== o.id) : [...now[f.id], o.id]) : o.id);
  const box = h('div', { class: `options hs-options${long ? ' two' : ' hs-short'}${many ? ' hs-many' : ''}`, role: many ? 'group' : 'radiogroup', 'aria-label': f.label }, list.map(o => {
    const sub = [o.tip, needWords(o.needs)].filter(Boolean);
    return h('button', { type: 'button', class: `option${has(o) ? ' on' : ''}`, role: many ? 'checkbox' : 'radio', 'aria-checked': String(has(o)), 'data-key': `hs-${f.id}-${o.id}`, onclick: () => pick(o) },
      h('span', { class: 'option-name' }, o.label, o.best ? h('span', { class: 'tag', text: 'Recommended' }) : null), sub.map(t => h('span', { class: 'hint', text: t })));
  }));
  // The arrow keys go through the answers, as in every list where one is chosen.
  box.addEventListener('keydown', e => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]; if (!step) return;
    e.preventDefault();
    const all = [...box.children], to = (all.indexOf(document.activeElement) + step + all.length) % all.length;
    all[to].focus(); if (!many) pick(list[to]);
  });
  return box;
}
function timeField(q, f) {
  const now = draftOf(q)[f.id], key = `${q.id}-${f.id}`, free = !f.quick || other.has(key) || !f.quick.includes(now), id = 'hs-' + key;
  const input = h('input', { type: 'time', id, 'data-key': id, value: now, 'aria-label': f.label, required: true });
  input.addEventListener('change', () => { if (input.value) { put(q, f.id, input.value); other.add(key); } else input.value = draftOf(q)[f.id]; });
  input.addEventListener('input', () => { if (input.value) put(q, f.id, input.value); });
  const pill = (k, on, words, press) => h('button', { type: 'button', class: `hs-pill${on ? ' on' : ''}`, role: 'radio', 'aria-checked': String(on), 'data-key': `${id}-${k}`, onclick: press }, h('span', { text: words }));
  return h('div', { class: 'hs-times' },
    f.quick ? h('div', { class: 'hs-pills', role: 'radiogroup', 'aria-label': f.label }, f.quick.map(t => pill(t, !free && t === now, clock(t), () => { other.delete(key); set(q, f.id, t); })),
      pill('other', free, 'Another time', () => { other.add(key); draw(); document.getElementById(id)?.focus(); })) : null,
    free ? input : null);
}
function daysField(days, key, label, press) {
  return h('div', { class: 'hs-days' }, h('div', { class: 'seg-buttons ck-days', role: 'group', 'aria-label': label }, DAYS.map(d => {
    const on = days.includes(d);
    return h('button', { type: 'button', class: `seg-btn${on ? ' on' : ''}`, 'data-key': `hs-${key}-${d}`, 'aria-pressed': String(on), 'aria-label': dayName(d, 'long'), text: dayName(d, 'short'),
      onclick: () => { const all = on ? days.filter(x => x !== d) : [...days, d]; if (all.length) press(all); else toast('Leave at least one day.'); } });
  })), h('span', { class: 'hs-days-words', text: daysWords(days) }));
}
function townField(q, f) {
  const input = h('input', { type: 'text', id: 'hs-town', 'data-key': 'hs-town', maxlength: 60, autocomplete: 'address-level2', placeholder: 'For example: Austin', value: draftOf(q)[f.id], 'aria-describedby': 'hs-town-says' });
  input.addEventListener('input', () => { put(q, f.id, input.value); if (trouble) { trouble = ''; draw(); } else if (town.state && town.of !== input.value.trim()) { town = { of: '', state: '', words: '' }; draw(); } });
  const s = town.state, yes = button('net-yes', 'primary', 'Yes', () => allow(() => check(q, f))), no = button('net-no', 'ghost', 'Not now', () => { town.state = 'later'; draw(); });
  return h('div', { class: 'hs-town' },
    h('div', { class: 'hs-town-row' }, input, button('check', '', 'Check', () => (draftOf(q)[f.id].trim() ? check(q, f) : next()), 'search')),
    h('div', { id: 'hs-town-says', class: 'hs-town-says', 'aria-live': 'polite' },
      s === 'busy' ? h('p', { class: 'working', text: 'Looking it up...' })
        : s === 'ok' ? h('p', { class: 'hs-found' }, icon('check', 18), h('span', {}, h('strong', { translate: 'no', text: town.of }), town.words ? ['. ', h('span', { text: `${town.words.replace(/\.$/, '')}.` })] : '.'))
          : s === 'later' ? h('p', { class: 'hint', text: town.words || 'Atlas keeps the town. The weather waits until you allow the internet.' })
            : s === 'bad' ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', {}, h('span', { text: `${town.words.replace(/\.$/, '')}.` }), ' ', h('span', { text: 'You can change it, or press Next to keep it as it is.' }))) : null),
    s === 'ask' ? netCard(yes, no) : null);
}
const NET = ['May Atlas use the internet for the weather?', 'Your safety setting then becomes "Internet services too", so online AI services that you add yourself would also work. You can change it in Settings at any time.'];
const netCard = (yes, no) => h('section', { class: 'hs-ask', 'aria-labelledby': 'hs-net' }, h('h2', { id: 'hs-net', text: NET[0] }), h('p', { text: question('place').sent }), h('p', { class: 'hint', text: NET[1] }), h('div', { class: 'row wrap' }, yes, no));
/** The same question as a box, where a line of the plan waits for the internet. */
async function askNet() {
  const ok = await modal(done => [h('h2', { id: 'dialog-title', text: NET[0] }), h('p', { text: question('place').sent }), h('p', { text: NET[1] }), h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Not now' }), h('button', { type: 'button', class: 'btn primary', onclick: () => done(true), text: 'Yes' }))], { calm: true });
  if (ok) await allow();
}
/** A chore with its day and its time, on one row. */
const isPair = (d, t) => d?.kind === 'days' && t?.kind === 'time' && !!d.if && d.if.is.length === 1 && JSON.stringify(d.if) === JSON.stringify(t.if);
function pair(q, d, t) {
  const now = draftOf(q), name = q.fields.flatMap(f => f.options ?? []).find(o => o.id === d.if.is[0])?.label ?? d.label;
  return h('div', { class: 'hs-pair', role: 'group', 'aria-label': name }, h('span', { class: 'hs-label', text: name }), daysField(now[d.id], `${q.id}-${d.id}`, d.label, v => set(q, d.id, v)), timeField(q, t));
}
function fieldsOf(q) {
  const list = q.fields.filter(f => fits(f, q, draftOf(q))), out = [];
  for (let n = 0; n < list.length; n++) if (isPair(list[n], list[n + 1])) { const row = pair(q, list[n], list[++n]); if (out.at(-1)?.className === 'hs-pairs') out.at(-1).append(row); else out.push(h('div', { class: 'hs-pairs' }, row)); } else out.push(field(q, list[n]));
  return out;
}
function field(q, f) {
  const now = draftOf(q), id = `hs-${q.id}-${f.id}`;
  if (f.kind === 'town') return h('div', { class: 'hs-field' }, h('label', { class: 'hs-label', for: 'hs-town', text: f.label }), townField(q, f));
  if (f.kind === 'text') {
    const t = h(f.single ? 'input' : 'textarea', { id, ...(f.single ? { type: 'text', autocomplete: 'off' } : { rows: 4 }), 'data-key': id, maxlength: f.single ? 60 : 1500, value: now[f.id], 'aria-describedby': id + '-hint' });
    t.addEventListener('input', () => { put(q, f.id, t.value); });
    return h('div', { class: 'hs-field' }, h('label', { class: 'hs-label', for: id, text: f.label }), t, h('span', { class: 'hint', id: id + '-hint', text: f.hint }));
  }
  if (f.kind === 'monthday') {
    const s = h('select', { id, 'data-key': id }, Array.from({ length: 31 }, (_, i) => h('option', { value: i + 1, selected: now[f.id] === i + 1, text: String(i + 1) })));
    s.addEventListener('change', () => { put(q, f.id, Number(s.value)); });
    return h('div', { class: 'hs-field hs-line' }, h('label', { class: 'hs-label', for: id, text: f.label }), s);
  }
  // A question with one field has its title already: the words above the choices are there for a screen reader only.
  const only = q.fields.length === 1 || (q.fields[0] === f && ['one', 'many'].includes(f.kind));
  return h('div', { class: `hs-field${(f.kind === 'days' || f.kind === 'time') && !q.fields.some(x => x.quick) ? ' hs-line' : ''}` }, only ? null : h('span', { class: 'hs-label', 'aria-hidden': 'true', text: f.label }),
    f.kind === 'time' ? timeField(q, f) : f.kind === 'days' ? daysField(now[f.id], `${q.id}-${f.id}`, f.label, d => set(q, f.id, d)) : choices(q, f));
}

// ---------------- the pages ----------------

/** Own words, typed or said, are read and answered in English only. In another language the questions are answered with presses. */
const inEnglish = () => (locale() ?? 'en').startsWith('en');
const talkButton = () => (inEnglish() && talker?.button && !talker.button.hidden ? talker.button : null);

const asks = () => view.asks.map(question).filter(Boolean), left = () => asks().filter(q => !(q.id in view.answers));
const GIVES = [['clock', 'A day that runs with you, from your morning summary to the evening'], ['bell', 'Reminders for your home, the family, bills and birthdays'], ['eye', 'An eye on the weather, parcels and what you like']];
function opening() {
  const begun = Object.keys(view.answers).length, some = left();
  return [h('div', { class: 'hs-hello' }, mark(56), title('Let Atlas get to know your day'),
    h('p', { class: 'hs-lead', text: begun ? 'Your answers are still here. Go on where you stopped, or see what they make.' : 'Atlas asks about 20 short questions and builds your home assistant from the answers. It takes about five minutes, and you can stop whenever you like.' }),
    h('ul', { class: 'hs-gives' }, GIVES.map(([ico, text]) => h('li', {}, icon(ico, 19), h('span', { text })))), bad(),
    h('div', { class: 'hs-acts' }, begun && some.length ? button('on', 'primary big', 'Go on', () => move(some[0].id)) : begun ? button('on', 'primary big', 'Show me the plan', () => move('plan')) : button('start', 'primary big', 'Start', () => move(asks()[0].id)),
      begun ? [some.length ? button('see', 'big', 'Show me the plan', () => move('plan')) : null, button('over', 'big ghost', 'Start over', startOver)] : talkButton()),
    h('p', { class: 'hs-quiet' }, icon('lock', 15), h('span', { text: 'Your answers stay on this PC. You can read and delete them at any time.' })))];
}

/** Where one is: the chapters, each a piece of the line, filled as far as it was answered. */
function chapters(q) {
  const all = Map.groupBy(asks(), x => x.chapter), names = [...all.keys()], here = names.indexOf(q.chapter), some = left().length;
  const done = Object.keys(view.answers).filter(id => view.asks.includes(id)).length;
  return [h('div', { class: 'hs-chapters', role: 'progressbar', 'aria-label': `Now: ${q.chapter}`, 'aria-valuemin': 0, 'aria-valuemax': view.asks.length, 'aria-valuenow': done }, names.map((name, n) => {
    const l = all.get(name), part = l.filter(x => x.id in view.answers).length / l.length;
    return h('div', { class: `hs-chapter${n === here ? ' now' : part === 1 ? ' done' : ''}`, 'aria-hidden': 'true' }, h('span', { class: 'hs-piece' }, h('span', { style: { width: `${part * 100}%` } })), h('span', { class: 'hs-chapter-name', text: name }));
  })), h('div', { class: 'hs-progress' }, h('strong', { class: 'hs-here', text: q.chapter }), h('span', { text: some > 1 ? `About ${some} left` : some ? 'The last question' : 'All answered' }), h('span', { class: 'grow' }), dayButton(), talkButton())];
}
/** What the last answer led to, in one line. */
function ledLine() {
  if (!led) return null;
  const names = list => list.slice(0, 2).flatMap((i, n) => [n ? ', ' : '', ['own', 'buy'].includes(i.deed.do) ? own(i.title) : h('span', { text: i.title })]), more = list => (list.length > 2 ? [' ', h('span', { text: `and ${list.length - 2} more` })] : null);
  return [[led.more, 'Added:'], [led.more.length ? [] : led.when, 'Changed:']].filter(([l]) => l.length).map(([l, word]) => h('p', { class: 'hs-led' }, icon('check', 16), h('span', {}, h('strong', { text: word }), ' ', names(l), more(l))))
    .concat(led.odd.slice(0, 2).map(i => h('p', { class: 'hs-led odd' }, icon('warn', 16), h('span', {}, own(i.title), ': ', h('span', { text: i.trouble }), ' ', quiet('odd-' + i.id, 'Change', () => move(i.from))))));
}
function questionPage(q) {
  // Where the person can write their own words already, a second box would only be in the way.
  const net = town.state === 'ask' && q.fields.some(f => f.kind === 'town'), words = q.fields.every(f => !['town', 'text'].includes(f.kind) || (f.kind === 'text' && q.fields.length > 1)), some = view.plan.some(i => i.on);
  const goesBack = button('back', 'hs-back', back ? 'Cancel' : 'Back', goBack, back ? null : 'left'); if (!back) goesBack.title = 'Back';
  return [h('div', { class: 'hs-notes', id: 'hs-notes' }, heardLine(), ledLine()), h('h1', { class: 'hs-title', tabindex: '-1', 'aria-describedby': 'hs-notes', text: q.title }), h('p', { class: 'hs-lead', text: q.why }),
    h('div', { class: 'hs-fields' }, fieldsOf(q)), bad(),
    words && inEnglish() ? sayBox() : null,
    net ? null : h('p', { class: 'hs-quiet' }, icon(q.sent ? 'info' : 'lock', 15), h('span', { text: q.sent ?? 'Stays on this PC.' })),
    h('div', { class: 'hs-foot' }, goesBack, !back && some ? button('finish', 'ghost', 'Finish now', finish) : null, h('span', { class: 'grow' }),
      back ? null : button('skip', 'ghost', 'Skip', () => answer(q, null)), button('next', net ? '' : 'primary', back ? 'Done' : 'Next', next, back ? 'check' : 'send'))];
}
function goBack() {
  const i = view.asks.indexOf(view.at);
  touched.delete(view.at); delete drafts[view.at];
  move(back || (i > 0 ? view.asks[i - 1] : ''));
}

// ---------------- the day so far: what the answers make of it ----------------

let kind = 'week', dayOpen = false, dayKey = '', dayFor = '';
const PARTS = [['Morning', '12:00'], ['Afternoon', '17:00'], ['Evening', '24:00']];
const lines = () => view.plan.filter(i => i.on && i.group !== 'Good to know');
const things = n => (n === 1 ? '1 thing' : `${n} things`);
/** In a window that is not wide the day stands behind this button. */
const dayButton = () => lines().length > 0 && h('button', { type: 'button', class: `hs-day-open${led ? ' fresh' : ''}`, 'data-key': 'hs-day-open', 'aria-expanded': String(dayOpen), 'aria-controls': 'hs-day', onclick: () => { dayOpen = !dayOpen; drawDay(); drawTop(); } }, h('span', { text: 'Your day so far:' }), ' ', h('strong', { text: things(lines().length) }), icon('down', 14));
function drawDay() {
  const page = pageNow(), has = page.startsWith('q:') || (['plan', 'overview'].includes(page) && lines().length > 0);
  el.wrap.classList.toggle('with-day', has); el.day.hidden = !has;
  el.day.classList.toggle('open', dayOpen || !page.startsWith('q:'));
  if (!has) { dayKey = ''; return; }
  const key = JSON.stringify([kind, view.plan, view.day, page.startsWith('q:'), locale()]); if (key === dayKey) return;
  dayKey = key;
  const now = led ? new Set([...led.more, ...led.when].map(i => i.id)) : new Set(), by = new Map(view.plan.map(i => [i.id, i])), list = view.day[kind], daily = new Set([...view.day.week, ...view.day.free].map(x => x.id));
  const name = i => (['own', 'buy'].includes(i.deed.do) ? own(i.title) : h('span', { text: i.title }));
  // What is new glows for a moment. When the list is drawn again meanwhile, the glow goes on where it was.
  const glow = id => (now.has(id) ? { class: 'fresh', style: { animationDelay: `-${Date.now() - led.at}ms` } } : {});
  const eyes = lines().filter(i => i.group === 'Keeps an eye on'), rare = lines().filter(i => i.group !== 'Keeps an eye on' && !daily.has(i.id) && !i.trouble);
  const short = (word, l) => (l.length ? h('section', {}, h('h3', { text: word }), h('ul', { class: 'hs-short-list' }, l.map(i => h('li', glow(i.id), name(i), i.group === 'Keeps an eye on' ? null : h('span', { class: 'hs-day-when', text: whenWords(i) }))))) : null);
  let from = '00:00';
  const where = page.startsWith('q:') ? 'q' : page, top = dayFor === where ? el.day.scrollTop : 0; dayFor = where;
  swap(el.day, h('div', { class: 'hs-day-head' }, h('h2', { id: 'hs-day-title', text: page.startsWith('q:') ? 'Your day so far' : 'Your day' }),
    h('div', { class: 'seg-buttons', role: 'group', 'aria-labelledby': 'hs-day-title' }, [['week', 'Weekday'], ['free', 'Weekend']].map(([k, word]) => h('button', { type: 'button', class: `seg-btn${kind === k ? ' on' : ''}`, 'aria-pressed': String(kind === k), 'data-key': 'hs-kind-' + k, text: word, onclick: () => { kind = k; drawDay(); } })))),
  list.length ? PARTS.map(([word, to]) => { const l = list.filter(x => x.at >= from && x.at < to); from = to; return l.length ? h('section', {}, h('h3', { text: word }), h('ol', { class: 'hs-line-list' }, l.map(x => h('li', { ...glow(x.id), class: [now.has(x.id) ? 'fresh' : '', x.waits ? 'waits' : ''].join(' ').trim() || null },
    h('time', { datetime: x.at, text: clock(x.at) }), h('span', { class: 'hs-day-name' }, by.has(x.id) ? name(by.get(x.id)) : h('span', { text: x.title }), x.waits ? h('span', { class: 'sr-only', text: ' (waits until something is added)' }) : null))))) : null; })
    : h('p', { class: 'hs-day-none', text: lines().length ? 'Nothing at a fixed time on this day.' : 'Still empty. With every answer it fills up here.' }),
  list.some(x => x.waits) ? h('p', { class: 'hs-day-key', text: 'A ring: this still needs something, such as the internet or a calendar.' }) : null,
  short('Keeps an eye on', eyes), short('Now and then', rare));
  const first = where === 'q' ? el.day.querySelector('.fresh') : null;
  el.day.scrollTop = first && el.day.scrollHeight > el.day.clientHeight ? Math.max(0, first.getBoundingClientRect().top - el.day.getBoundingClientRect().top - 90) : top;
}
function drawTop() { const q = side ? null : question(view.at); swap(el.top, q ? chapters(q) : null); el.top.hidden = !q; }
function sayBox() {
  const input = h('input', { type: 'text', id: 'hs-say', 'data-key': 'hs-say', maxlength: 1500, autocomplete: 'off', placeholder: 'Or say it in your own words', 'aria-label': 'Or say it in your own words', value: saidWords });
  input.addEventListener('input', () => { saidWords = input.value; });
  return h('form', { class: 'hs-say', onsubmit: e => { e.preventDefault(); say(); } }, input, h('button', { type: 'submit', class: 'btn ghost', 'data-key': 'hs-say-go', 'aria-label': 'Send your words', title: 'Send your words' }, icon('send', 17)));
}
/** What Atlas understood, without the next question: that one is the title already. */
const understood = reply => reply.replace(question(view.at)?.ask ?? '', '').trim();
async function say() {
  const text = saidWords.trim(); if (!text) return;
  led = null;
  const was = view.at, r = await send('/say', { text });
  if (r) { if (r.understood) { touched.delete(was); delete drafts[was]; } take(r.view); if (r.understood) { saidWords = ''; heard = understood(r.reply); } else trouble = r.reply; }
  if (r?.understood && back && view.at !== was) await goOn();
  draw();
}

/** An answer as one line to read. */
function answerWords(q, v) {
  if (v === undefined) return 'Not asked yet';
  if (v === null) return 'Skipped';
  const out = q.fields.filter(f => fits(f, q, v)).flatMap(f => {
    const x = v[f.id];
    if (f.kind === 'time') return clock(x);
    if (f.kind === 'days') return daysWords(x);
    if (f.kind === 'monthday') return `Day ${x} of the month`;
    if (f.kind === 'one' || f.kind === 'many') return f.options.filter(o => [x].flat().includes(o.id)).map(o => o.label);
    return x ? [own(x)] : [];
  });
  return out.length ? out.flatMap((x, i) => [i ? ' · ' : '', typeof x === 'string' ? h('span', { text: x }) : x]) : 'Nothing chosen';
}
const answerRow = q => h('li', { class: 'hs-row' }, h('div', { class: 'hs-row-main' }, h('span', { class: 'hs-row-name', text: q.title }), h('span', { class: 'hs-row-when' }, answerWords(q, view.answers[q.id]))),
  h('button', { type: 'button', class: 'linkish', 'data-key': 'hs-again-' + q.id, 'aria-label': `Change: ${q.title}`, onclick: () => change(q.id), text: q.id in view.answers ? 'Change' : 'Answer' }));

const heardLine = () => (heard ? h('p', { class: 'hs-heard' }, icon('check', 16), own(heard)) : null);

/** What a line still waits for, with the way to it. */
const JOINS = { calendar: 'Your calendar joins in as soon as you add it.', email: 'Your email joins in as soon as you add it.' };
function waitsFor(n, part = false) {
  const x = view.needs[n];
  return h('span', { class: 'hs-needs' }, h('span', { text: (part && JOINS[n]) || `${x.words}.` }), ' ', n === 'internet' ? quiet('do-internet', x.do, askNet) : h('a', { href: x.link, 'data-key': 'hs-do-' + n, text: x.do }));
}
/** The parts of the summary that wait: the summary itself works without them. */
const partsWaiting = i => (i.deed.do === 'summary' ? [...new Set((question('summary')?.fields[0].options ?? []).filter(o => o.needs && !view.ready[o.needs] && view.answers.summary?.what?.includes(o.id)).map(o => o.needs))] : []);
function planRow(i, fixed) {
  const say = text => (['own', 'memory', 'buy'].includes(i.deed.do) ? own(text) : h('span', { text })), waits = i.needs ? [i.needs] : partsWaiting(i), not = fixed && !i.needs && result?.results.find(r => r.id === i.id && !r.ok);
  const flip = h('button', { type: 'button', class: 'hs-switch', role: 'switch', 'aria-checked': String(i.on), 'aria-label': i.title, 'data-key': 'hs-on-' + i.id, onclick: () => tweak({ id: i.id, on: !i.on }) });
  return h('li', { class: `hs-row${i.on ? '' : ' off'}` }, h('div', { class: 'hs-row-main' }, h('span', { class: 'hs-row-name' }, say(i.title)), h('span', { class: `hs-row-when${i.trouble ? ' odd' : ''}`, text: not ? `This did not work. ${not.words}` : fixed && !i.needs && i.deed.do !== 'link' && !view.running.includes(i.id) ? 'Not set up right now' : whenWords(i) }), i.on ? waits.map(n => waitsFor(n, !i.needs)) : null),
    fixed ? null : h('button', { type: 'button', class: 'linkish', 'data-key': 'hs-change-' + i.id, 'aria-label': `Change: ${i.title}`, onclick: () => change(i.from), text: 'Change' }), fixed || i.trouble ? null : flip, !fixed && more ? finer(i) : null);
}
async function tweak(body) { const v = await send('/item', body); if (v) take(v); draw(); }
/** More options: the time and the days of one line, and what Atlas does then. */
function finer(i) {
  const d = i.deed, id = 'hs-at-' + i.id, time = i.at && !d.hours ? h('input', { type: 'time', id, 'data-key': id, value: i.at, 'aria-label': `Time: ${i.title}` }) : null, command = d.do === 'meals' ? `.run weekly meal plan: people = ${d.people}` : ['timed', 'eye', 'buy'].includes(d.do) ? d.text : '';
  time?.addEventListener('change', () => { if (time.value) tweak({ id: i.id, at: time.value }); });
  if (!time && !command) return null;
  return h('div', { class: 'hs-finer' }, time, i.days ? daysField(i.days, 'at-' + i.id, `Days: ${i.title}`, days => tweak({ id: i.id, days })) : null,
    command ? h('p', { class: 'hs-command' }, h('span', { text: ['eye', 'buy'].includes(d.do) ? 'What Atlas looks for:' : command.startsWith('.') ? 'The command behind it:' : 'The words of the reminder:' }), ' ', h('code', { text: command })) : null);
}
function groups(list, fixed) {
  return [...Map.groupBy(list, i => i.group)].map(([g, items]) => h('section', { class: 'hs-group' }, h('h2', { text: g }), h('ul', { class: 'hs-list' }, items.map(i => planRow(i, fixed)))));
}
const can = () => view.plan.filter(i => i.on && !i.needs && !i.trouble);
/** How often Atlas speaks up on a normal weekday, and a kind word when that is a lot. */
function howOften() {
  const n = view.day.week.filter(x => !x.waits).length;
  return n ? h('p', { class: `hs-often${n > view.many ? ' much' : ''}` }, icon(n > view.many ? 'info' : 'clock', 18), h('span', {}, h('span', { text: n === 1 ? 'On a normal weekday you hear from Atlas once.' : `On a normal weekday you hear from Atlas ${n} times.` }), n > view.many ? [' ', h('span', { text: 'That is a lot. Turn off what you would not miss, you can turn it on again at any time.' })] : null)) : null;
}
function planPage() {
  const some = left(), n = can().length, ready = !!view.doneAt;
  if (!view.plan.length) return [title('There is nothing to set up yet'), h('p', { class: 'hs-lead', text: 'The plan is made of your answers. Answer a question or two, and it fills up.' }), bad(), h('div', { class: 'hs-acts start' }, button('first', 'primary big', 'To the questions', () => move((some[0] ?? asks()[0]).id)))];
  return [title('This is your plan'), h('p', { class: 'hs-lead', text: ready ? 'Turn off what you do not want. It changes when you press the button below.' : 'Turn off what you do not want. Nothing is set up before you press the button below.' }), heardLine(), ledLine(), howOften(), bad(),
    groups(view.plan),
    h('button', { type: 'button', class: 'hs-more', 'aria-expanded': String(more), 'data-key': 'hs-finer', onclick: () => { more = !more; draw(); } }, icon('down', 15), h('span', { text: 'More options' }), h('span', { class: 'hint', text: 'Times, days, and the commands behind each line' })),
    h('div', { class: 'hs-foot' }, button('back', '', 'Back', () => move(ready ? '' : lastAnswered()), 'left'), h('span', { class: 'grow' }),
      (() => { const b = button('go', 'primary', ready ? 'Save the changes' : 'Set it up', setUp, 'check'); b.disabled = !n && !ready; return b; })()),
    some.length ? h('p', { class: 'hs-quiet' }, h('span', { text: some.length === 1 ? '1 question is left.' : `${some.length} questions are left.` }), quiet('rest', 'Answer them', () => move(some[0].id))) : null];
}
const lastAnswered = () => asks().findLast(q => q.id in view.answers)?.id ?? asks()[0].id;
/** The first summary is shown right here, so its message at the corner would only cover the buttons. */
let going = false;
const hush = () => document.querySelector('[data-notice="checkins"]')?.remove();
async function setUp() {
  going = true;
  const r = await send('/go', {});
  setTimeout(() => { going = false; }, 1500);
  if (r) { take(r.view); result = r; side = 'done'; }
  draw();
}

/** Each title on its own, so that each can be translated. */
const each1 = l => { const t = [...new Set(l.map(i => i.title))]; return t.length ? t.flatMap((x, n) => [n ? ' · ' : '', h('span', { text: x })]) : 'It then joins the summary.'; };
const PHONE = ['#/people/chat', 'Have it on your phone', 'The same assistant in a chat app.'];
function donePage() {
  const line = r => view.plan.find(i => i.id === r.id), good = result.results.filter(r => r.ok && line(r)?.on), not = result.results.filter(r => !r.ok && line(r) && !line(r).needs), sum = view.plan.find(i => i.id === 'summary' && i.on), waits = view.plan.filter(i => i.on && i.needs), some = left();
  const wanted = partsWaiting(sum ?? { deed: {} }), step = ([href, words, sub]) => h('li', { class: 'hs-row' }, h('div', { class: 'hs-row-main' }, h('a', { href, 'data-key': 'hs-step-' + href, text: words }), h('span', { class: 'hs-row-when' }, sub)));
  return [title(good.length ? 'Your home assistant is running' : 'Nothing could be set up'), h('p', { class: 'hs-lead', text: good.length ? (result.summary ? 'Here is your first summary, right away.' : 'Here is what Atlas does for you from now on.') : 'Atlas says below why. Your answers are kept.' }), bad(),
    result.summary ? h('section', { class: 'hs-summary', 'aria-label': 'Your first summary' }, h('p', { translate: 'no', text: result.summary }), sum?.at ? h('p', { class: 'hint', text: `From now on it comes by itself. ${whenWords(sum)}.` }) : null) : null,
    not.length ? h('section', { class: 'hs-group' }, h('h2', { text: 'This did not work' }), h('ul', { class: 'hs-list' }, not.map(r => h('li', { class: 'hs-row' }, icon('warn', 18, 'hs-not'), h('div', { class: 'hs-row-main' }, h('span', { class: 'hs-row-name', text: line(r).title }), h('span', { class: 'hs-row-when', text: r.words })), h('button', { type: 'button', class: 'linkish', 'data-key': 'hs-fix-' + r.id, 'aria-label': `Change: ${line(r).title}`, onclick: () => change(line(r).from), text: 'Change' }))))) : null,
    good.length ? h('details', { class: 'hs-running', open: good.length <= 6 }, h('summary', { 'data-key': 'hs-running' }, icon('down', 15), h('h2', { text: 'Running now' }), h('span', { class: 'hint', text: things(good.length) })), h('ul', { class: 'hs-list hs-tight' }, good.map(r => h('li', { class: 'hs-row' }, icon('check', 18, 'hs-yes'), h('div', { class: 'hs-row-main' }, h('span', { class: 'hs-row-name', text: line(r).title }), h('span', { class: 'hs-row-when', text: r.words })))))) : null,
    h('section', { class: 'hs-group' }, h('h2', { text: 'Small next steps' }), h('ul', { class: 'hs-list hs-tight' },
      [...new Set([...wanted, ...waits.map(i => i.needs)])].map(n => (n === 'internet' ? h('li', { class: 'hs-row' }, h('div', { class: 'hs-row-main' }, waitsFor(n))) : step([view.needs[n].link, view.needs[n].do, n === 'calendar' ? 'Your appointments then join the summary.' : each1(waits.filter(i => i.needs === n))]))), step(PHONE))),
    h('div', { class: 'hs-acts start' }, button('home', 'primary', 'Go to your assistant', () => { side = ''; location.hash = '#/home'; }), some.length ? button('rest', '', some.length === 1 ? 'Answer 1 more question' : `Answer ${some.length} more questions`, () => move(some[0].id)) : null, button('over-view', 'ghost', 'See everything that is set up', () => { side = ''; draw(); }))];
}

function overview() {
  const on = view.plan.filter(i => i.on), fresh = can().some(i => i.deed.do !== 'link' && !view.running.includes(i.id)), some = left();
  return [title('Your home assistant is set up'), h('p', { class: 'hs-lead', text: on.length ? 'This is what Atlas does for you.' : `Your answers were deleted. ${plural(view.made, 'thing')} that the wizard set up still works.` }), bad(),
    on.length ? groups(on, true) : null,
    h('div', { class: 'hs-acts start' }, fresh ? button('rest-up', '', 'Set up what is new', setUp, 'check') : null, on.length ? button('to-plan', '', 'Change the plan', () => move('plan'), 'pencil') : null, Object.keys(view.answers).length ? button('answers', '', 'Change my answers', () => { side = 'answers'; draw(); }) : button('start', 'primary', 'Answer the questions again', () => move(some[0].id)),
      some.length && Object.keys(view.answers).length ? button('rest', 'ghost', some.length === 1 ? 'Answer 1 more question' : `Answer ${some.length} more questions`, () => move(some[0].id)) : null),
    h('div', { class: 'hs-quiet hs-links' }, quiet('stored', 'What Atlas has stored', () => { side = 'answers'; draw(); }), quiet('start-over', 'Start over', startOver), quiet('undo', 'Take away what the wizard set up', undo))];
}
function answersPage() {
  return [title('Your answers'), h('p', { class: 'hs-lead', text: 'This is everything Atlas has stored from these questions. It is on this PC only.' }), bad(), h('ul', { class: 'hs-list' }, view.questions.filter(q => q.id in view.answers || view.asks.includes(q.id)).map(answerRow)),
    h('div', { class: 'hs-foot still' }, button('back', '', 'Back', () => { side = ''; draw(); }, 'left'), h('span', { class: 'grow' }), Object.keys(view.answers).length ? button('forget', 'quiet-danger', 'Delete my answers', forget, 'remove') : null)];
}
async function wipe() { const v = await send('', undefined, 'DELETE'); if (v) { take(v); side = ''; back = ''; result = null; heard = ''; led = null; touched.clear(); other.clear(); town = { of: '', state: '', words: '' }; for (const k of Object.keys(drafts)) delete drafts[k]; } return v; }
async function forget() {
  if (!(await confirmBox('Delete your answers?', 'They are deleted from this PC for good. What Atlas set up with them keeps working.', 'Yes, delete them'))) return;
  if (await wipe()) toast('Your answers are deleted.');
  draw();
}
async function startOver() {
  if (!(await confirmBox('Start over?', 'Your answers are deleted and Atlas asks again from the first question. What is set up keeps working until you press "Set it up" again.', 'Yes, start over'))) return;
  if (await wipe()) await move(asks()[0].id); else draw();
}
async function undo() {
  if (!(await confirmBox('Take away what the wizard set up?', 'The summary, the reminders and everything else from the plan are taken away. Your answers stay, and so does everything you made yourself.', 'Yes, take it away'))) return;
  const v = await send('/undo', {}); if (v) { take(v); result = null; toast('Everything the wizard set up is taken away.'); }
  draw();
}

// ---------------- drawing ----------------

/** While something is sent: nothing can be pressed twice, and the button that was pressed shows that it works. */
function waiting() {
  for (const b of el.page.querySelectorAll('button:not(.live-go)')) { b.classList.toggle('busy', b === document.activeElement); b.setAttribute('aria-disabled', 'true'); }
}
function draw() {
  if (!view) { swap(el.page, title('Set up your home assistant'), error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'One moment...' })); return; }
  if (side === 'done' && !result) side = '';
  const now = pageNow(), q = question(now.slice(2)), from = document.activeElement, caret = from?.selectionStart, moved = now !== shown;
  drawTop(); drawDay();
  if (moved) saidWords = '';
  const all = q && now.startsWith('q:') ? questionPage(q) : { open: opening, plan: planPage, done: donePage, overview, answers: answersPage }[now]();
  // Beside or above the plan stands the day, and the title comes before both.
  if (!q && !el.day.hidden) { el.top.hidden = false; swap(el.top, all.splice(0, 2)); }
  swap(el.page, all);
  const at = document.activeElement;
  if (!moved && caret !== null && caret !== undefined && at !== from && at.dataset?.key === from.dataset.key && at.type !== 'time') at.setSelectionRange(caret, caret);
  if (!moved) return;
  shown = now;
  if (el.root.hidden) return;
  document.getElementById('main').scrollTop = 0; window.scrollTo(0, 0);
  el.wrap.querySelector('.hs-title').focus({ preventScroll: true });      // so that a screen reader says where one is
  if (q) talker?.says?.(q);
}
/** Enter goes on, from wherever one is. Keys that do something there already keep it. */
function enter(e) {
  const on = document.activeElement === el.wrap.querySelector('.hs-title');
  // Somebody who simply starts to type means the box that is there for it.
  const box = on && !side && question(view?.at)?.fields[0], writes = box && (box.kind === 'town' ? document.getElementById('hs-town') : box.kind === 'text' ? document.getElementById(`hs-${view.at}-${box.id}`) : null);
  if (writes && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) { writes.focus(); return; }
  if (on && e.key === 'Enter' && !e.repeat && pageNow() === 'open') { e.preventDefault(); el.page.querySelector('.btn.primary')?.click(); return; }
  if (e.key !== 'Enter' || e.repeat || e.isComposing || e.shiftKey || e.defaultPrevented || !question(view?.at) || side) return;
  const t = e.target;
  if (t.id === 'hs-say' || t.closest('.hs-foot, .hs-ask, .hs-top, .hs-day, a, .linkish, .seg-btn, [data-key="hs-check"]') || (t.tagName === 'TEXTAREA' && !e.ctrlKey && !e.metaKey) || t.tagName === 'SELECT' || talker?.panel?.contains(t) || talker?.button?.contains(t)) return;
  e.preventDefault(); next();
}

export async function init(root, l) {
  live = l; el.root = root;
  el.page = h('div', { class: 'hs-page' });
  el.live = h('div', { class: 'hs-live' });
  el.page.addEventListener('click', e => { if (busy && e.target.closest('button:not(.live-go)')) { e.preventDefault(); e.stopPropagation(); } }, true);
  el.top = h('div', { class: 'hs-top', hidden: true }); el.day = h('aside', { class: 'hs-day', id: 'hs-day', 'aria-labelledby': 'hs-day-title', hidden: true });
  el.wrap = h('div', { class: 'hs-wrap' }, el.top, el.page, el.day);
  root.append(el.live, el.wrap);
  root.addEventListener('keydown', enter);
  let seen = '';
  live.on('state', st => { const k = JSON.stringify([st.parts?.home, st.parts?.channels, st.safety, (st.brains || []).length]); if (k !== seen) { seen = k; if (!root.hidden) load(); } });
  live.on('checkins', () => { if (going) setTimeout(hush); else if (!root.hidden) load(); });
  live.on('connection', on => { if (on && !root.hidden) load(); });
  live.on('look', () => { if (!root.hidden) draw(); });
  // Talking about it is a part of its own. The questions work without it.
  try {
    const { talk } = await import('./home-setup-live.js');
    talker = talk({ view: () => view, set(v, words = '') {
        const was = view?.at, had = JSON.stringify(view?.answers[was]); if (was !== v.at) led = null; if (was !== v.at || had !== JSON.stringify(v.answers[was])) { touched.delete(was); delete drafts[was]; }
        take(v); trouble = '';
        if (was !== v.at) { back = ''; side = ''; }
        heard = understood(words); draw();
      } }, l);
    if (talker.panel) el.live.append(talker.panel);
    if (!root.hidden) draw();
  } catch { talker = null; }
}
export function show() { side = ''; shown = ''; draw(); load(); }

// ---------------- the ways in, on Home and at the end of the first-time setup ----------------

/** Whether the wizard was never finished. Anything that goes wrong means: say nothing about it. */
export async function unfinished() {
  try { return !(await api(URL, { noPin: true })).doneAt; } catch { return false; }
}
