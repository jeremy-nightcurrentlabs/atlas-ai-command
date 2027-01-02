// Home on the phone, "Set up Home": Atlas asks about somebody's day, one question at a time, and shows the plan it makes of the answers.
// It is the same set-up as on the PC (../home-setup.js). The questions, the plan and the answers come from the core and are kept there,
// so what was begun on one goes on on the other. The settings are in home-setup-settings.js.
import { make, box, button, icon, own, pc, dialog, sure, say, section, link, segments, empty, put, open } from './kit.js';
import { askInternet, clock, daysField, daysWords, field, input, look, monthDay, note, select, townBox, DAYS } from './home-setup-parts.js';
import { settings } from './home-setup-settings.js';

const URL = '/home-setup', AGAIN = 20_000;
/** What the set-up is called, here and on the Home page. */
const NAME = 'Set up Home', LATER = 'atlas.home.later';      // LATER: somebody said "Not now" on this phone

export function openSettings() { settings({ setup: () => wizard(false) }); }
export function openSetup() { wizard(false); }
/** What stands at the top of Home while the set-up is not done. view: GET /home-setup, or null. */
export function setupCard(view) {
  if (!view || view.doneAt) return null;
  look();
  const { done, all } = view.counts, begun = Object.keys(view.answers).length > 0;
  if (!begun) {
    try { if (localStorage.getItem(LATER)) return null; } catch { /* it is offered again */ }
    const card = box('mg-card hs-card', box('hs-card-head', icon('home', 24), make('h3', '', 'Let Atlas get to know your day')),
      make('p', '', 'About 20 short questions make your home assistant. You can stop whenever you like.'),
      box('mg-buttons', button('Not now', '', () => { try { localStorage.setItem(LATER, '1'); } catch { /* it is offered again next time */ } card.remove(); say('You find it in the settings of Home, behind the gear.'); }), button('Start', 'primary', () => wizard(true))));
    return card;
  }
  const bar = make('progress', 'mg-bar'); bar.max = all; bar.value = done; bar.setAttribute('aria-label', NAME);
  return box('mg-card hs-card', box('hs-card-head', icon('home', 24), box('', make('h3', '', NAME), make('p', 'small', done === all ? 'All answered' : `${done} of ${all} done`)),
    button(done === all ? 'Show me the plan' : 'Go on', 'mg-pill', () => wizard(true))), bar);
}

/** on: straight to where one stopped. */
function wizard(on) {
  look();
  let view = null, error = '', side = '', back = '', result = null, led = null, known = new Set(), busy = false, asked = 0, shown = '', place = null, town = null, at = Date.now(), byTab = false;
  const drafts = {}, touched = new Set(), other = new Set();      // question id -> the answer as it stands on the screen; where something was changed; times where "Another time" was pressed
  // A tap on the page's own button at the bottom means "out of here". The arrow means one step back.
  const tab = e => { byTab = !!e.target.closest?.('.mg-nav'); setTimeout(() => { byTab = false; }); };
  document.addEventListener('click', tab, true);
  const page = open(NAME, { leave, closed() { document.removeEventListener('click', tab, true); }, look: now });
  const { el } = page; el.classList.add('hs');
  const close = button(undefined, 'icon-btn', async () => { await keep(); page.close(); }); close.append(icon('close', 22)); close.setAttribute('aria-label', 'Close'); page.acts(close);

  // ---------- talking to the core

  const question = id => view?.questions.find(q => q.id === id);
  const asks = () => view.asks.map(question).filter(Boolean), left = () => asks().filter(q => !(q.id in view.answers));
  const pageNow = () => side || (question(view.at) ? 'q:' + view.at : view.at === 'plan' ? 'plan' : view.doneAt ? 'overview' : 'open');
  const same = v => JSON.stringify({ ...v, now: 0 });
  async function load() {
    const mine = ++asked; at = Date.now();
    try {
      const v = await pc(URL); if (mine !== asked || !page.open()) return;
      const first = !view; if (view && same(view) === same(v)) return;
      view = v; error = '';
      if (first && on && !v.at && !v.doneAt) { const next = left()[0]; await move(next ? next.id : 'plan'); return; }
    } catch (e) { if (mine !== asked || view) return; error = e.message; }
    draw();
  }
  /** What was changed on the PC meanwhile. Nobody is disturbed while they answer something. */
  function now() { if (Date.now() - at > AGAIN && !busy && !touched.size && view && side !== 'done') load(); }
  /** Takes over what the core says now, and sees what came into the plan with it. */
  function take(v) {
    const was = view; asked++; at = Date.now(); view = v; error = '';
    for (const k of Object.keys(drafts)) if (!touched.has(k)) delete drafts[k];
    if (!was) return;
    const old = new Map(was.plan.map(i => [i.id, i])), mark = i => JSON.stringify([i.title, i.at, i.days, i.also, i.deed.monthday, i.deed.hours]), here = v.plan.filter(i => i.on && i.group !== 'Good to know');
    const more = here.filter(i => !i.trouble && !old.has(i.id)), moved = here.filter(i => !i.trouble && old.has(i.id) && mark(old.get(i.id)) !== mark(i)), odd = here.filter(i => i.trouble && old.get(i.id)?.title !== i.title);
    if (more.length || moved.length || odd.length) led = { more, moved, odd };
  }
  /** Sends one thing. What went wrong is said at the bottom, and the page shows how it really is. */
  async function send(path, body, as = '') {
    if (busy) return null;
    busy = true; asked++; el.classList.add('busy');
    try { return await pc(URL + path, body, as); } catch (e) { say(e.message, true); return null; } finally { busy = false; el.classList.remove('busy'); }
  }
  async function move(to) { const v = await send('/at', { at: to }); if (v) { side = ''; back = ''; led = null; take(v); } draw(); }
  /** To one question, and after it back to where the person came from. */
  async function change(id) { known = new Set(view.asks); await move(id); if (view.at === id) { back = 'plan'; draw(); } }
  async function answer(q, value, then = '') {
    led = null; say('');
    const v = await send('/answer', { id: q.id, value }); if (!v) return;
    touched.delete(q.id); delete drafts[q.id]; take(v); await goOn(then); draw();
  }
  /** After an answer: back to the plan when somebody came from there, by way of the questions that this answer opened. */
  async function goOn(then) {
    const from = back, opened = from && !then ? left().find(q => !known.has(q.id))?.id : '', to = then || opened || from;
    back = opened ? from : ''; if (!to || view.at === to) return;
    const v = await send('/at', { at: to }), seen = led; if (v) { take(v); led = seen; }
  }
  /** What is on the screen as an answer. Choices that do not fit any more are left out. */
  function valueOf(q) {
    const mine = draftOf(q), out = { ...mine }, first = q.fields[0];
    for (const f of q.fields) if (f.kind === 'many') out[f.id] = f.options.filter(o => mine[f.id].includes(o.id) && fits(o, q, mine)).map(o => o.id);
    return ['one', 'text', 'town'].includes(first.kind) && !mine[first.id].trim() ? null : out;
  }
  /** Going away in the middle of a question: what was chosen there already still counts. */
  async function keep() { const q = !side && question(view?.at); if (q && touched.has(q.id)) { const v = valueOf(q); if (v) { const got = await send('/answer', { id: q.id, value: v }); if (got) view = got; } } }
  async function next(b) {
    const q = question(view.at); if (!q || busy) return;
    if (q.fields[0].kind === 'town') {
      if (!draftOf(q).town.trim()) { say('Type the name of your town, or press Skip.'); town.text.focus(); return; }
      b.disabled = true; const sure1 = await town.go(); b.disabled = false; if (!sure1) return;
    }
    await answer(q, valueOf(q));
  }
  function backStep() {
    const i = view.asks.indexOf(view.at); touched.delete(view.at); delete drafts[view.at];
    move(back || (i > 0 ? view.asks[i - 1] : ''));
  }
  /** The arrow at the top, and the way back of Android. false: one step back was done here instead. */
  async function leave() {
    if (byTab || !view) { await keep(); return true; }
    const p = pageNow();
    if (p === 'answers') { side = ''; draw(); return false; }
    if (p === 'plan') { if (!view.plan.length && !view.doneAt) return true; move(view.doneAt ? '' : lastAnswered()); return false; }
    if (p.startsWith('q:') && (back || view.asks.indexOf(view.at) > 0 || !view.doneAt)) { backStep(); return false; }
    return true;
  }
  const lastAnswered = () => [...asks()].reverse().find(q => q.id in view.answers)?.id ?? asks()[0].id;

  // ---------- the plan in words

  /** When one line of the plan happens. */
  function whenWords(i) {
    const d = i.deed; if (i.trouble || i.said) return i.trouble ?? i.said;
    if (d.hours) return `Every two hours, from ${clock(`${d.hours[0]}:00`)} to ${clock(`${d.hours[1]}:00`)}`;
    if (d.monthday) return `On day ${d.monthday} of every month at ${clock(i.at)}`;
    if (d.do === 'birthday') return `Every year on ${monthDay(d.month, d.day)}, and three days before`;
    if (i.at && !i.also && i.days?.length === 7) return `Every day at ${clock(i.at)}`;
    if (d.weeks) return `Every two weeks on ${daysWords(i.days)} at ${clock(i.at)}`;
    if (i.at) return [i, i.also].filter(Boolean).map(x => `${daysWords(x.days ?? DAYS)} at ${clock(x.at)}`).join(', ');
    return { buy: 'When it turns up or gets cheaper', own: 'At the time you wrote', eye: 'When it happens', memory: 'Atlas remembers this', voice: 'From now on', link: 'When you ask' }[d.do] ?? '';
  }
  const title = i => (['own', 'memory', 'buy', 'birthday'].includes(i.deed.do) || (i.deed.do === 'timed' && ['topics', 'touch'].includes(i.from)) ? own(make('span', '', i.title)) : make('span', '', i.title));
  const partsWaiting = i => (i.deed.do === 'summary' ? [...new Set((question('summary')?.fields[0].options ?? []).filter(o => o.needs && !view.ready[o.needs] && view.answers.summary?.what?.includes(o.id)).map(o => o.needs))] : []);
  const lines = () => view.plan.filter(i => i.on && i.group !== 'Good to know');
  const things = n => (n === 1 ? '1 thing' : `${n} things`);

  // ---------- the fields of a question

  const fits = (x, q, mine) => !x.if || [(x.if.q === q.id ? mine : drafts[x.if.q] ?? view.answers[x.if.q])?.[x.if.field]].flat().some(one => x.if.is.includes(String(one)));
  const draftOf = q => (drafts[q.id] ??= JSON.parse(JSON.stringify({ ...view.starting[q.id], ...view.answers[q.id] })));
  /** A change on the screen. What nobody touched still follows from the answers before it. */
  const set = (q, id, v, again = true) => { touched.add(q.id); draftOf(q)[id] = v; if (again) draw(); };

  function choices(q, f) {
    const mine = draftOf(q), many = f.kind === 'many', all = f.options.filter(o => fits(o, q, mine)), has = o => (many ? mine[f.id].includes(o.id) : mine[f.id] === o.id);
    const g = box('mg-card mg-list hs-choices', ...all.map(o => {
      const b = button(undefined, 'hs-choice', () => set(q, f.id, many ? (has(o) ? mine[f.id].filter(x => x !== o.id) : [...mine[f.id], o.id]) : o.id)), words = make('span', 'mg-link-text'), name = make('span', 'mg-link-title', o.label);
      words.append(name); if (o.best) { const best = make('span', 'hs-tag', 'Recommended'); name.append(' ', best); }
      for (const t of [o.tip, o.needs && !view.ready[o.needs] ? `${view.needs[o.needs].words}. You can add it afterwards.` : ''].filter(Boolean)) words.append(make('span', 'small', t));
      const mark = make('span', 'hs-mark' + (many ? ' many' : '')); mark.append(icon('done', 16)); b.append(words, mark);
      b.setAttribute('role', many ? 'checkbox' : 'radio'); b.setAttribute('aria-checked', String(has(o))); b.dataset.k = `hs-${f.id}-${o.id}`; return b;
    }));
    g.setAttribute('role', many ? 'group' : 'radiogroup'); g.setAttribute('aria-label', f.label); return g;
  }
  function timeField(q, f) {
    const mine = draftOf(q)[f.id], key = `${q.id}-${f.id}`, free = !f.quick || other.has(key) || !f.quick.includes(mine), t = input('time', mine, { 'aria-label': f.label }); t.dataset.k = 'hs-' + key;
    t.addEventListener('change', () => { if (t.value) { other.add(key); set(q, f.id, t.value, false); } else t.value = draftOf(q)[f.id]; });
    if (!f.quick) return t;
    const pill = (k, here, words, run) => { const b = button(words, 'hs-pill', run); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(here)); b.dataset.k = `hs-${key}-${k}`; return b; };
    const g = box('hs-pills', ...f.quick.map(v => pill(v, !free && v === mine, clock(v), () => { other.delete(key); set(q, f.id, v); })), pill('other', free, 'Another time', () => { other.add(key); set(q, f.id, mine); })); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', f.label);
    return box('hs-times', g, free ? t : null);
  }
  const isPair = (d, t) => d?.kind === 'days' && t?.kind === 'time' && !!d.if && d.if.is.length === 1 && JSON.stringify(d.if) === JSON.stringify(t.if);
  /** [a name for it, how it looks now]: only what is different is drawn again. */
  function fieldsOf(q) {
    const all = q.fields.filter(f => fits(f, q, draftOf(q))), out = [], mine = draftOf(q);
    for (let n = 0; n < all.length; n++) {
      const f = all[n], t = all[n + 1];
      if (isPair(f, t)) {
        // A chore with its day and its time belongs together.
        const name = q.fields.flatMap(x => x.options ?? []).find(o => o.id === f.if.is[0])?.label ?? f.label;
        const g = box('mg-card hs-pair', box('hs-line', make('h3', '', name), timeField(q, t)), daysField(mine[f.id], f.label, v => set(q, f.id, v, false), f.id)); g.setAttribute('role', 'group'); g.setAttribute('aria-label', name); out.push([f.id, g]); n++;
      } else out.push([f.id, one(q, f)]);
    }
    return out;
  }
  function one(q, f) {
    const mine = draftOf(q);
    if (f.kind === 'town') {
      if (!place.town) { town = townBox({ value: mine.town, sent: q.sent, changed: v => set(q, f.id, v, false), again: () => draw() }); place.town = town.el; }
      return place.town;
    }
    if (f.kind === 'text') {
      const t = f.single ? input('text', mine[f.id], { maxlength: 60 }) : make('textarea'); if (!f.single) { t.rows = 4; t.maxLength = 1500; t.value = mine[f.id]; t.dir = 'auto'; }
      t.dataset.k = `hs-${q.id}-${f.id}`; t.addEventListener('input', () => set(q, f.id, t.value, false)); if (f.single) t.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } });
      return field(f.label, t, f.hint);
    }
    if (f.kind === 'monthday') {
      const s = select(Array.from({ length: 31 }, (_, i) => [String(i + 1), String(i + 1)]), String(mine[f.id]), v => set(q, f.id, Number(v), false)), l = field(f.label, s); l.classList.add('hs-line'); return l;
    }
    // A question with one field has its title already: the words above the choices are there for a screen reader only.
    const only = q.fields.length === 1 || (q.fields[0] === f && ['one', 'many'].includes(f.kind)), label = only ? null : make('span', 'hs-label', f.label); label?.setAttribute('aria-hidden', 'true');
    if (f.kind === 'time') return box(`hs-field${f.quick ? '' : ' hs-line'}`, label, timeField(q, f));
    return box('hs-field', label, f.kind === 'days' ? daysField(mine[f.id], f.label, v => set(q, f.id, v, false), f.id) : choices(q, f));
  }

  // ---------- the pages

  const head = (words, more = '') => { const h = make('h2', 'hs-title', words); h.tabIndex = -1; return box('hs-head', h, more ? make('p', '', more) : null); };
  const foot = (...all) => box('hs-foot mg-dock', ...all);
  const big = (words, run, cls = 'primary') => button(words, `${cls} hs-wide`, run);

  function opening() {
    const some = left(), begun = Object.keys(view.answers).length > 0;
    return [['head', box('hs-hello', icon('home', 40), head('Let Atlas get to know your day', begun ? 'Your answers are still here. Go on where you stopped, or see what they make.' : 'Atlas asks about 20 short questions and builds your home assistant from the answers. It takes about five minutes, and you can stop whenever you like.'))],
      ['gives', box('hs-gives', note('clock', 'A day that runs with you, from your morning summary to the evening'), note('bell', 'Reminders for your home, the family, bills and birthdays'), note('sun', 'An eye on the weather, parcels and what you like'))],
      ['quiet', make('p', 'small hs-center', 'Your answers stay on your PC. You can read and delete them at any time.')],
      ['foot', foot(box('hs-stack', begun && some.length ? big('Go on', () => move(some[0].id)) : begun ? big('Show me the plan', () => move('plan')) : big('Start', () => move(asks()[0].id)),
        begun && some.length ? big('Show me the plan', () => move('plan'), '') : null, begun ? big('Start over', startOver, 'quiet') : null))]];
  }
  /** Where one is: the chapters, each a piece of the line, filled as far as it was answered. */
  function chapters(q) {
    const names = [...new Set(asks().map(x => x.chapter))], some = left().length, done = view.counts.done;
    const bar = box('hs-bar', ...names.map(name => { const l = asks().filter(x => x.chapter === name), p = make('span', name === q.chapter ? 'now' : ''), f = make('span'); f.style.width = `${l.filter(x => x.id in view.answers).length / l.length * 100}%`; p.append(f); return p; }));
    for (const [k, v] of Object.entries({ role: 'progressbar', 'aria-label': `Now: ${q.chapter}`, 'aria-valuemin': 0, 'aria-valuemax': view.counts.all, 'aria-valuenow': done })) bar.setAttribute(k, v);
    const n = lines().length, day = n ? button(undefined, 'hs-day', daySheet) : null; if (day) { day.dataset.k = 'hs-day'; day.append(icon('calendar', 16), make('span', '', things(n))); day.setAttribute('aria-label', `Your day so far: ${things(n)}`); }
    return box('hs-top', bar, box('hs-where', box('', make('strong', '', q.chapter), make('span', 'small', some > 1 ? `About ${some} left` : some ? 'The last question' : 'All answered')), day));
  }
  /** What the last answer led to, in a line or two. */
  function ledLine() {
    if (!led) return null;
    const names = l0 => { const l = l0.filter((i, n) => l0.findIndex(x => x.title === i.title) === n), p = make('p'); p.append(make('strong', '', l0 === led.more ? 'Added:' : 'Changed:')); for (const [n, i] of l.slice(0, 2).entries()) p.append(n ? ', ' : ' ', title(i)); if (l.length > 2) p.append(' ', make('span', '', `and ${l.length - 2} more`)); return p; };
    const l = led.more.length ? led.more : led.moved;
    return box('hs-led', l.length ? note('done', names(l), 'good') : null, ...led.odd.slice(0, 2).map(i => { const p = make('p'); p.append(own(make('span', '', i.title)), ': ', make('span', '', i.trouble), ' ', button('Change', 'hs-text', () => move(i.from))); return note('no', p, 'bad'); }));
  }
  function questionPage(q) {
    const first = !back && view.asks.indexOf(q.id) === 0;
    return [['top', chapters(q)], ['led', ledLine()], ['head', head(q.title, q.why)], ...fieldsOf(q),
      ['sent', q.fields[0].kind === 'town' && town?.found.state === 'ask' ? null : make('p', 'small', q.sent ?? 'Stays on your PC.')],
      ['foot', foot(back || !first ? button('Back', 'quiet', backStep) : null, make('span', 'hs-gap'), back ? null : button('Skip', '', () => answer(q, null)), button(back ? 'Done' : 'Next', 'primary', next))]];
  }

  const PARTS = [['Morning', '12:00'], ['Afternoon', '17:00'], ['Evening', '24:00']];
  /** The day so far, over the question. */
  function daySheet() {
    let kind = 'week';
    dialog(end => {
      const list = box('hs-sheet-day'), plan = new Map(view.plan.map(i => [i.id, i]));
      const fill = () => {
        const day = view.day[kind], eyes = lines().filter(i => i.group === 'Keeps an eye on'); let from = '00:00'; list.textContent = '';
        for (const [word, to] of PARTS) {
          const l = day.filter(x => x.at >= from && x.at < to); from = to; if (!l.length) continue;
          list.append(make('h3', '', word), ...l.map(x => box('hs-day-line', make('time', '', clock(x.at)), plan.has(x.id) ? title(plan.get(x.id)) : make('span', '', x.title))));
        }
        if (!day.length) list.append(make('p', 'small', 'Nothing at a fixed time on this day.'));
        if (eyes.length) list.append(make('h3', '', 'Keeps an eye on'), ...eyes.map(i => box('hs-day-line', title(i))));
      };
      fill();
      return [make('h2', '', 'Your day so far'), segments('Your day so far', [['week', 'Weekday'], ['free', 'Weekend']], kind, v => { kind = v; fill(); }), list, box('mg-buttons', button('Close', '', () => end(true)))];
    });
  }

  /** One line of the plan: when, what, and a switch. A touch on its words changes the time and the days. */
  function planLine(i, fixed) {
    const waits = i.needs ? [i.needs] : partsWaiting(i), running = view.running.includes(i.id), text = make('span', 'mg-link-text'), name = title(i); name.classList.add('mg-link-title');
    const not = fixed && !i.needs && result?.results.find(r => r.id === i.id && !r.ok), one1 = i.at && !i.deed.hours && !i.deed.monthday && !i.also && !i.deed.weeks;
    const words = not ? not.words : fixed && i.on && !i.needs && i.deed.do !== 'link' && !running ? 'Not set up right now' : one1 ? daysWords(i.days ?? DAYS) : whenWords(i);
    text.append(name, make('span', `small${i.trouble || not ? ' odd' : ''}`, words));
    if (i.on) for (const n of waits) text.append(make('span', i.needs ? 'small odd' : 'small', i.needs || !['calendar', 'email'].includes(n) ? `${view.needs[n].words}.` : n === 'calendar' ? 'Your calendar joins in as soon as you add it.' : 'Your email joins in as soon as you add it.'));
    const b = button(undefined, 'hs-plan-main', () => lineSheet(i)); b.dataset.k = 'hs-line-' + i.id;
    b.append(i.at ? make('time', 'hs-at', clock(i.at)) : box('hs-at', icon({ eye: 'search', buy: 'search', birthday: 'calendar', own: 'bell', memory: 'brain', voice: 'chat', link: 'bulb' }[i.deed.do] ?? 'clock', 18)), text);
    const here = i.on && (!fixed || running || !!i.needs || i.deed.do === 'link'), flip = button(undefined, 'hs-flip', () => turn(i, !here)); flip.append(make('span', 'mg-knob')); flip.setAttribute('role', 'switch'); flip.setAttribute('aria-checked', String(here)); flip.setAttribute('aria-label', i.title); flip.dataset.k = 'hs-on-' + i.id;
    return box(`hs-plan${here ? '' : ' idle'}`, b, i.trouble ? null : flip);
  }
  /** Changes one line. Once everything is set up, that is done at once; before, it is only a plan. */
  async function tweak(body) {
    const live = pageNow() === 'overview', v = await send('/item', body); if (!v) { draw(); return null; }
    take(v); led = null; draw(); if (!live) return v;
    say('Changing it...'); const r = await send('/go', {}); if (!r) return null;
    take(r.view); led = null; const said = r.results.find(x => x.id === body.id); say(body.on === false ? 'Turned off.' : said?.words || 'Saved.', said ? !said.ok : false); draw(); return v;
  }
  async function turn(i, on1) {
    // One that was taken away by hand is made again only when it is turned on anew.
    if (on1 && i.on) { const v = await send('/item', { id: i.id, on: false }); if (!v) return; take(v); }
    await tweak({ id: i.id, on: on1 });
  }
  /** The time and the days of one line, and what Atlas does then. */
  function lineSheet(i) {
    const d = i.deed, now1 = {}, command = d.do === 'meals' ? `.run weekly meal plan: people = ${d.people}` : ['timed', 'eye', 'buy'].includes(d.do) ? d.text : '', needs = i.needs ? [i.needs] : partsWaiting(i);
    dialog(end => {
      const t = i.at && !d.hours ? input('time', i.at) : null; t?.addEventListener('change', () => { if (t.value) now1.at = t.value; });
      const save = button('Save', 'primary', async () => { if (t && !t.value) { t.focus(); return; } end(true); if (Object.keys(now1).length) await tweak({ id: i.id, ...now1 }); });
      const c = command ? box('hs-field', make('span', 'hs-label', ['eye', 'buy'].includes(d.do) ? 'What Atlas looks for:' : command.startsWith('.') ? 'The command behind it:' : 'The words of the reminder:'), own(make('p', 'hs-command', command))) : null;
      const go = button('Change my answer', 'hs-text', () => { end(true); change(i.from); }), name = make('h2'); name.append(title(i));
      return [name, make('p', i.trouble ? 'problem' : '', whenWords(i) + (/[.]$/.test(whenWords(i)) ? '' : '.')), ...needs.map(n => (n === 'internet' ? box('hs-field', make('p', 'small', `${view.needs[n].words}.`), button('Allow the internet', '', async () => { end(true); await net(); })) : make('p', 'small', `${view.needs[n].words}. That is done on the PC.`))),
        t ? field('Time', t) : null, i.days ? box('hs-field', make('span', 'hs-label', 'Days'), daysField(i.days, 'Days', v => { now1.days = v; }, i.id)) : null, c, go,
        box('mg-buttons', button(t || i.days ? 'Cancel' : 'Close', '', () => end(false)), t || i.days ? save : null)].filter(Boolean);
    });
  }
  async function net() { const v = await askInternet(close, question('place').sent); if (v) { take(v); draw(); say('Atlas may use the internet now.'); } }

  /** The plan as a day: what comes at a time of the day, from morning to night, then the rest. */
  function planParts(list, fixed) {
    const daily = i => i.at && !i.deed.monthday && !i.deed.weeks && i.deed.do !== 'birthday', out = []; let from = '00:00';
    const put1 = (word, l) => { if (l.length) out.push([word, section(word, ...l.map(i => planLine(i, fixed)))]); };
    for (const [word, to] of PARTS) { put1(word, list.filter(i => daily(i) && i.at >= from && i.at < to).sort((a, b) => a.at.localeCompare(b.at))); from = to; }
    const rest = list.filter(i => !daily(i)); put1('Now and then', rest.filter(i => ['By itself', 'Reminders'].includes(i.group))); put1('Keeps an eye on', rest.filter(i => i.group === 'Keeps an eye on')); put1('Good to know', rest.filter(i => i.group === 'Good to know'));
    return out;
  }
  const netCard = l => (l.some(i => i.on && i.needs === 'internet') && !view.ready.internet ? box('mg-card hs-net', make('h3', '', 'Atlas may not use the internet yet'), make('p', '', 'The lines that need it wait until you allow it.'), button('Allow the internet', '', net)) : null);
  function planPage() {
    const some = left(), can = view.plan.some(i => i.on && !i.needs && !i.trouble), n = view.day.week.filter(x => !x.waits).length;
    if (!view.plan.length) return [['none', empty('calendar', 'There is nothing to set up yet', 'The plan is made of your answers. Answer a question or two, and it fills up.', button('To the questions', 'primary', () => move((some[0] ?? asks()[0]).id)))]];
    const go = button(view.doneAt ? 'Save the changes' : 'Turn it on', 'primary', setUp); go.disabled = !can && !view.doneAt;
    return [['head', head('Your day', view.doneAt ? 'Turn off what you do not want. It changes when you press the button below.' : 'Turn off what you do not want. Nothing is set up before you press the button below.')], ['led', ledLine()],
      ['often', n ? note('clock', `${n === 1 ? 'On a normal weekday you hear from Atlas once.' : `On a normal weekday you hear from Atlas ${n} times.`}${n > view.many ? ' That is a lot. Turn off what you would not miss, you can turn it on again at any time.' : ''}`) : null], ['net', netCard(view.plan)],
      ...planParts(view.plan, false),
      ['rest', some.length ? button(some.length === 1 ? 'Answer 1 more question' : `Answer ${some.length} more questions`, 'hs-text', () => move(some[0].id)) : null],
      ['foot', foot(button('Back', 'quiet', () => move(view.doneAt ? '' : lastAnswered())), make('span', 'hs-gap'), go)]];
  }
  async function setUp(b) {
    b.textContent = 'Setting it up...';
    const r = await send('/go', {}); if (r) { take(r.view); led = null; result = r; side = 'done'; } draw();
  }
  function donePage() {
    const line = r => view.plan.find(i => i.id === r.id), good = result.results.filter(r => r.ok && line(r)?.on), not = result.results.filter(r => !r.ok && line(r) && !line(r).needs), waits = view.plan.filter(i => i.on && i.needs), sum = view.plan.find(i => i.id === 'summary' && i.on), some = left();
    const needs = [...new Set([...partsWaiting(sum ?? { deed: {} }), ...waits.map(i => i.needs)])].filter(n => n !== 'internet');
    const fact = (path, r, cls) => { const t = make('span', 'mg-link-text'), n = title(line(r)); n.classList.add('mg-link-title'); t.append(n, make('span', 'small', r.words)); const x = box('hs-fact ' + cls, icon(path, 18), t); if (cls === 'bad') x.append(button('Change', 'hs-text', () => change(line(r).from))); return x; };
    return [['head', box('hs-hello', make('span', `hs-round${good.length ? '' : ' bad'}`), head(good.length ? 'Your home assistant is running' : 'Nothing could be set up', good.length ? (result.summary ? 'Here is your first summary, right away.' : 'Here is what Atlas does for you from now on.') : 'Atlas says below why. Your answers are kept.'))],
      ['sum', result.summary ? section('Your first summary', own(make('p', 'hs-summary', result.summary)), sum?.at ? make('p', 'small hs-pad', `From now on it comes by itself. ${whenWords(sum)}.`) : null) : null],
      ['bad', not.length ? section('This did not work', ...not.map(r => fact('no', r, 'bad'))) : null],
      ['good', good.length ? section('Running now', ...good.map(r => fact('done', r, 'good'))) : null], ['net', netCard(waits)],
      ['pc', needs.length ? section('On the PC', ...needs.map(n => box('hs-fact', icon({ calendar: 'calendar', email: 'mail', devices: 'bulb', search: 'search', model: 'card' }[n], 18), box('mg-link-text', make('span', 'mg-link-title', view.needs[n].do), make('span', 'small', `${view.needs[n].words}.`))))) : null],
      ['rest', some.length ? button(some.length === 1 ? 'Answer 1 more question' : `Answer ${some.length} more questions`, 'hs-text', () => move(some[0].id)) : null],
      ['foot', foot(good.length ? button('Undo', 'quiet', undo) : null, make('span', 'hs-gap'), button('Done', 'primary', () => page.close()))]].map(([k, x]) => { if (k === 'head') x.querySelector('.hs-round').append(icon(good.length ? 'done' : 'no', 28)); return [k, x]; });
  }
  function overview() {
    const on1 = view.plan.filter(i => i.on), fresh = on1.some(i => !i.needs && !i.trouble && i.deed.do !== 'link' && !view.running.includes(i.id)), some = left(), any = Object.keys(view.answers).length > 0;
    return [['head', head('Your home assistant is set up', on1.length ? 'This is what Atlas does for you. What you change here counts at once.' : `Your answers were deleted. What was set up still works: ${things(view.made)}.`)],
      ['acts', section('Change it', fresh ? link('done', 'Set up what is new', '', setUp) : null, on1.length ? link('edit', 'Change the plan', 'Times, days, and what is on', () => move('plan')) : null, any ? link('list', 'Change my answers', 'And what Atlas has stored', () => { side = 'answers'; draw(); }) : link('list', 'Answer the questions again', '', () => move(asks()[0].id)),
        some.length && any ? link('chat', some.length === 1 ? 'Answer 1 more question' : `Answer ${some.length} more questions`, '', () => move(some[0].id)) : null)],
      ['net', netCard(on1)], ...planParts(view.plan, true),
      ['end', section('Begin anew', link('refresh', 'Start over', 'Your answers are deleted and Atlas asks again.', startOver), link('undo', 'Take away what the set-up made', 'What you made yourself stays.', undo))]];
  }
  /** An answer as one line to read. */
  function answerWords(q) {
    const v = view.answers[q.id], p = make('span', 'small'); if (v === undefined || v === null) { p.textContent = v === null ? 'Skipped' : 'Not asked yet'; return p; }
    const all = q.fields.filter(f => fits(f, q, v)).flatMap(f => {
      const x = v[f.id]; if (f.kind === 'time') return clock(x); if (f.kind === 'days') return daysWords(x); if (f.kind === 'monthday') return `Day ${x} of the month`;
      return f.options ? f.options.filter(o => [x].flat().includes(o.id)).map(o => o.label) : x ? [own(make('span', '', x))] : [];
    });
    if (!all.length) p.textContent = 'Nothing chosen'; for (const [n, x] of all.entries()) p.append(n ? ' \u00B7 ' : '', x instanceof Node ? x : make('span', '', x)); return p;
  }
  function answersPage() {
    const all = view.questions.filter(q => q.id in view.answers || view.asks.includes(q.id));
    return [['head', head('Your answers', 'This is everything Atlas has stored from these questions. It is on your PC only.')],
      ...[...new Set(all.map(q => q.chapter))].map(name => [name, section(name, ...all.filter(q => q.chapter === name).map(q => link(null, q.title, answerWords(q), () => change(q.id))))]),
      ['forget', Object.keys(view.answers).length ? button('Delete my answers', 'stop', forget) : null]];
  }
  async function wipe() { const v = await send('', {}, 'delete'); if (!v) return null; take(v); side = ''; back = ''; result = null; led = null; touched.clear(); other.clear(); for (const k of Object.keys(drafts)) delete drafts[k]; return v; }
  async function forget() { if (await sure('Delete your answers?', 'They are deleted from your PC for good. What Atlas set up with them keeps working.', 'Yes, delete them') && await wipe()) say('Your answers are deleted.'); draw(); }
  async function startOver() { if (await sure('Start over?', 'Your answers are deleted and Atlas asks again from the first question. What is set up keeps working until you turn on the new plan.', 'Yes, start over') && await wipe()) await move(asks()[0].id); }
  async function undo() {
    if (!await sure('Take away what the set-up made?', 'The summary, the reminders and everything else from the plan are taken away. Your answers stay, and so does everything you made yourself.', 'Yes, take it away')) return;
    const v = await send('/undo', {}); if (v) { take(v); led = null; result = null; side = ''; say('Everything the set-up made is taken away.'); } draw();
  }

  // ---------- drawing

  function draw() {
    if (!page.open()) return;
    if (!view) {
      const again = button('Try again', '', () => { error = ''; draw(); load(); });
      put(el, [['wait', error ? empty('no', 'This could not be read', error, again) : make('p', 'small hs-center', 'One moment...')]]); return;
    }
    if (side === 'done' && !result) side = '';
    const now1 = pageNow(), q = now1.startsWith('q:') ? question(now1.slice(2)) : null, id = q ? now1 + JSON.stringify([view.answers[q.id], view.starting[q.id]]) : now1, moved = shown !== now1;
    // A new place for each page, so that no box keeps words of another one.
    if (place?.of !== id) { const el1 = box('hs-page'); place = { of: id, el: el1, town: null }; town = null; }
    put(place.el, q ? questionPage(q) : { open: opening, plan: planPage, done: donePage, overview, answers: answersPage }[now1]());
    if (place.el.parentNode !== el) { el.textContent = ''; el.append(place.el); }
    if (!moved) return;
    shown = now1; el.parentNode.scrollTop = 0; el.querySelector('.hs-title')?.focus({ preventScroll: true });
  }
  const slow = setTimeout(() => { if (!view) draw(); }, 300);
  load().finally(() => clearTimeout(slow));
}
