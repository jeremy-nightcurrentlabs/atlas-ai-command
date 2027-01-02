// The settings of the home assistant on the phone: one list with what each one is now, and a page for each that has more to it. All of
// them are kept on the PC and are the ones of its own screens (../home-checkins.js, ../home-memory.js). A change counts at once.
import { make, box, button, icon, own, pc, dialog, sure, say, section, link, named, toggle as switchOf, segments, empty, press, put, calmly, open } from './kit.js';
import { wantsEars } from './voice.js';
import { askInternet, clock, daysField, daysWords, field, input, look, note, select, townBox, two, when } from './home-setup-parts.js';

const AGAIN = 20_000, FEW = 6, LONGEST = 500;      // from how many memories on a search box helps, and letters in one of them
const OFTEN = { 30: 'Every 30 minutes', 60: 'Every hour', 120: 'Every 2 hours', 240: 'Every 4 hours' };
const SPEED = { 0.8: 'Slow', 1: 'Normal', 1.2: 'Quicker', 1.5: 'Fast' };
const IDEAS = ['Tell me if rain is coming', 'Tell me when it will freeze', 'Tell me when a parcel is out for delivery'], FACTS = ['The bins go out on Tuesday', 'Maya is allergic to nuts', 'I take a size 11 shoe'];
const hour = n => (n === 24 ? 'Midnight' : clock(`${n}:00`)), things = n => (n === 1 ? '1 thing' : `${n} things`), flat = s => s.normalize('NFKC').toLowerCase();

/** A switch that keeps the keyboard when its page is drawn again. */
const flick = (title, ...a) => named(switchOf(title, ...a), `hs-${title}`);

/** setup: opens the set-up. */
export function settings({ setup }) {
  look();
  /** What the PC said last: { setup, checkins, memory, voice, more, routines }. */
  const now = {}, wrong = {}, from = { setup: '/home-setup', checkins: '/home-checkins', more: '/home/settings', memory: '/home-memory', voice: '/home-voice', routines: '/home-routines' };
  let at = 0, asked = 0, sub = null, again1 = null;       // sub: draws the page that lies on top. again1: all of it anew, when a box on it shows what was not saved
  const page = open('Settings', { look: again }), { el } = page; el.classList.add('hs');

  async function load(names = Object.keys(from)) {
    at = Date.now(); const mine = asked;
    await Promise.all(names.map(async k => {
      try { const v = await pc(from[k]); if (mine !== asked) return; now[k] = v; delete wrong[k]; } catch (e) { if (mine === asked) wrong[k] = e.message; }
      if (page.open()) calmly('home-settings', draw);
    }));
  }
  function again() { if (Date.now() - at > AGAIN) load(['setup', 'checkins', 'more']); }
  function draw() { if (!page.open()) return; main(); sub?.(); }
  /** Saves one thing and shows how it is then. A box that is on the way to the PC is not drawn over by an older answer. */
  async function save(k, path, body, words = 'Saved.', as = '') {
    asked++; const v = await pc(path, body, as); asked++;
    if (k === 'more') now.more = { ...now.more, place: v.place }; else now[k] = v;
    if (words) say(words); draw(); return v;
  }
  /** The same for what is no switch: what did not work is said, and the page shows how it really is. */
  const keep = async (...a) => { try { return await save(...a); } catch (e) { say(e.message, true); again1?.(); draw(); return null; } };
  /** A page on top. fill() gives its parts; boxes to type in are made once by whoever calls. */
  function over(words, fill) {
    const o = open(words, { look: again, closed() { sub = null; again1 = null; draw(); } }); o.el.classList.add('hs'); again1 = () => { o.el.textContent = ''; }; sub = () => { if (o.open()) put(o.el, fill()); }; sub(); return o;
  }

  // ---------- the list

  const briefWhen = b => `${daysWords(b.days.filter(d => !b.also?.days.includes(d)))} at ${clock(b.at)}`;
  /** What Home does right now, in plain sentences. */
  function status() {
    const c = now.checkins, r = now.routines?.routines.filter(x => x.on).length ?? 0; if (!c) return null;
    const { brief: b, eye: e } = c, on = b.on || (e.on && e.list.length > 0) || r > 0, l = make('ul', 'hs-status');
    const say1 = (path, good, words) => { const li = make('li', good ? '' : 'idle'); li.append(icon(path, 18), make('span', '', words)); l.append(li); };
    say1('sun', b.on, b.on ? (b.days.length === 7 && !b.also ? `Your summary comes every day at ${clock(b.at)}.` : `Your summary comes at ${clock(b.at)}.`) : 'No summary comes by itself.');
    say1('search', e.on && e.list.length, e.on && e.list.length ? (e.list.length === 1 ? 'Atlas keeps an eye on 1 thing.' : `Atlas keeps an eye on ${e.list.length} things.`) : 'Atlas keeps an eye on nothing right now.');
    if (now.routines) say1('play', r, r === 1 ? '1 routine is on.' : r ? `${r} routines are on.` : 'No routine is on.');
    const lamp = make('h2', 'mg-lamp' + (on ? '' : ' paused'), on ? 'Home is at work' : 'Home does nothing by itself yet');
    return box('mg-card hs-now', lamp, l);
  }
  function main() {
    const { checkins: c, more: m, memory: y, voice: v, setup: s } = now;
    if (!c && !m) { const bad = wrong.checkins ?? wrong.more; put(el, [['wait', bad ? empty('no', 'This could not be read', bad, button('Try again', '', () => load())) : Date.now() - begun > 300 ? make('p', 'small hs-center', 'One moment...') : null]]); return; }
    const all = [['now', status()]];
    if (c) {
      const { brief: b, eye: e } = c, room = c.rooms.find(r => r.space === c.space);
      all.push(['self', section('By itself',
        link('sun', 'Your summary of the day', 'What the day brings, in one message.', brief, b.on ? clock(b.at) : 'Off'),
        link('search', 'Keep an eye on', 'Speaks up when something on your list happens.', eye, e.on ? String(e.list.length) : 'Off'),
        c.rooms.length || c.space ? link('chat', 'Where Atlas tells you', 'On the Home screen, and in a chat if you like.', where, c.space ? room ? own(make('span', 'mg-value', room.name)) : 'In a chat' : 'Home') : null,
        c.quiet ? link('clock', 'Quiet hours', c.quiet.on ? `From ${clock(c.quiet.from)} to ${clock(c.quiet.until)}, only reminders make a sound.` : 'A time in which only reminders make a sound.', quiet, c.quiet.on ? 'On' : 'Off') : null)]);
    }
    all.push(['you', section('About you',
      m ? link('home', 'Where you live', 'For the weather, and for what is on near you.', town, m.place.town ? own(make('span', 'mg-value', m.place.town)) : 'Not set') : null,
      y ? link('brain', 'What it remembers', 'Facts you told it, so that answers fit you.', memory, String(y.mine.length)) : null)]);
    if (v) all.push(['voice', section('Voice on the PC', flick('Read answers aloud', 'You hear them at the PC, not on this phone.', v.settings.aloud, aloud => save('voice', '/home-voice/settings', { aloud }, aloud ? 'Atlas reads its answers aloud.' : 'Saved.')),
      flick('Read reminders aloud', 'When they are due, while Atlas is open in a window.', v.settings.reminders, reminders => save('voice', '/home-voice/settings', { reminders }, reminders ? 'Atlas reads your reminders aloud.' : 'Saved.')),
      link('chat', 'How it sounds', 'Who speaks, and how fast.', voice, SPEED[v.settings.speed] ?? ''))]);
    // This phone could be spoken to, and only the PC does not write it down yet.
    if (v && wantsEars()) all.push(['ears', note('chat', 'You can talk to Atlas on this phone once speech to text is on your PC. You get it there, under "Voice".')]);
    if (s) {
      const done = !!s.doneAt, begun1 = Object.keys(s.answers).length > 0;
      all.push(['setup', section('Set-up', link('list', done ? 'Go through the set-up again' : begun1 ? 'Go on with the set-up' : 'Set up Home', done ? 'Your answers, the plan, and what came of it.' : 'Atlas asks about your day and makes a plan of it.', setup, begun1 || done ? `${s.counts.done} of ${s.counts.all}` : ''))]);
    }
    if (s && m) all.push(['pc', joined(s.ready, m)]);
    put(el, all);
  }
  /** What is connected. Keys and passwords are typed at the PC, so here it is only shown. */
  function joined(ready, m) {
    const line = (path, name, on, words) => { const t = make('span', 'mg-link-text'); t.append(make('span', 'mg-link-title', name), words instanceof Node ? words : make('span', 'small', words)); return box('hs-fact', icon(path, 20), t, make('span', `hs-tag${on ? ' good' : ''}`, on ? 'Ready' : 'Not set up yet')); };
    const names = l => own(make('span', 'small', l.join(', ')));
    const net = ready.internet ? line('overview', 'Internet', true, 'Used for the weather and for searches.') : link('overview', 'Internet', 'Atlas may not use the internet yet', async e => { const got = await askInternet(e, 'Only the name of the town, and where it lies on the map, go to the weather service Open-Meteo.com, and in the United States to weather.gov.'); if (got) { now.setup = got; say('Atlas may use the internet now.'); draw(); } }, 'Allow');
    const part = section('Connected', net, line('calendar', 'Your calendar', m.calendars.length, m.calendars.length ? names(m.calendars) : 'Your appointments then join the summary.'), line('mail', 'Email', m.mailboxes.length, m.mailboxes.length ? names(m.mailboxes) : 'For parcels, unread email and bills.'),
      line('bulb', 'Smart home', ready.devices, ready.devices ? 'Your Home Assistant is connected.' : 'Needs your Home Assistant'), line('search', 'Searches', ready.search, ready.search ? 'Atlas can look for things on the web.' : 'Needs a key for web search'), line('card', 'A text model', ready.model, ready.model ? 'It runs on your PC.' : 'Needs a text model on your PC'));
    part.append(make('p', 'small hs-under', 'These are connected on the PC, because passwords and keys are typed there only.')); return part;
  }

  // ---------- the summary

  function brief() {
    const t = input('time', two(now.checkins.brief.at)), late = input('time', two(now.checkins.brief.also?.at ?? '9:00')), name = input('text', now.checkins.brief.name, { maxlength: 60 });
    const set = (body, words) => keep('checkins', '/home-checkins/brief', body, words), b1 = () => now.checkins.brief;
    t.addEventListener('change', () => { if (!t.value) t.value = two(b1().at); else if (t.value !== two(b1().at)) set({ at: t.value }, `Your summary now comes at ${clock(t.value)}.`); });
    late.addEventListener('change', () => { if (late.value && b1().also) set({ also: { at: late.value, days: b1().also.days } }, `At the weekend it now comes at ${clock(late.value)}.`); });
    name.addEventListener('change', () => { if (name.value.trim() !== b1().name) set({ name: name.value.trim() }); });
    const at1 = field('At', t), at2 = field('At the weekend at', late), called = field('It greets you as', name, 'Leave it empty for no name.'); at1.classList.add('hs-line'); at2.classList.add('hs-line');
    const PATH = { weather: 'sun', calendar: 'calendar', reminders: 'bell', parcels: 'home', mail: 'mail', finds: 'search', self: 'gear' };
    over('Your summary of the day', () => {
      const b = b1(), c = now.checkins, weekend = [0, 6].some(d => b.days.includes(d)), ready = b.parts.filter(p => p.ready), missing = b.parts.filter(p => !p.ready);
      const make1 = button(b.busy ? 'Putting it together...' : 'Make one now', 'hs-wide', async x => { x.textContent = 'Putting it together...'; if (await press(x, () => save('checkins', '/home-checkins/brief/now', {}, 'Your summary is here')) === null) draw(); }); make1.disabled = b.busy;
      return [['on', section('What it does', flick('Send it by itself', b.on ? `${briefWhen(b)}.` : 'What the day brings, in one message. Atlas puts it together by itself, without a model.', b.on, on => save('checkins', '/home-checkins/brief', { on }, on ? `Your summary comes at ${clock(b1().at)}.` : 'No summary comes by itself any more.')))],
        ['when', box('mg-card hs-form', at1, box('hs-field', make('span', 'hs-label', 'On these days'), daysField(b.days, 'On these days', days => set({ days }, `It comes: ${daysWords(days)}`), 'brief')))],
        ['late', weekend ? section('At the weekend', flick('Another time at the weekend', 'So that you can sleep in.', !!b.also, on => save('checkins', '/home-checkins/brief', { also: on ? { at: late.value || '09:00', days: [0, 6].filter(d => b1().days.includes(d)) } : null })), b.also ? box('hs-form in', at2) : null) : null],
        ['name', box('mg-card hs-form', called)],
        ['parts', section('What belongs in it', ...ready.map(p => flick(p.name, '', p.on, on => save('checkins', '/home-checkins/brief', { off: b1().parts.filter(x => (x.id === p.id ? !on : !x.on)).map(x => x.id) }))))],
        ['more', missing.length ? section('More can go in', ...missing.map(p => (p.id === 'weather' ? link('sun', p.name, 'Save your town', town) : box('hs-fact', icon(PATH[p.id], 20), box('mg-link-text', make('span', 'mg-link-title', p.name), make('span', 'small', `${p.missing}. That is done on the PC.`)))))) : null],
        ['last', box('hs-stack', make1, make('p', 'small hs-center', b.last ? `The last one was made ${when(b.last, c.now)}${b.came ? `, ${b.came}` : ''}.` : b.came ? `${b.came[0].toUpperCase()}${b.came.slice(1)}.` : 'There has been none yet.'))],
        ['text', b.text ? section('The last one', own(make('p', 'hs-summary', b.text))) : null]];
    });
  }

  // ---------- keeping an eye

  function eye() {
    let gone = null, looking = false, told = null;
    const set = (body, words) => keep('checkins', '/home-checkins/eye', body, words), hours = (a, z) => Array.from({ length: z - a + 1 }, (_, i) => [String(a + i), hour(a + i)]);
    const text = input('text', '', { maxlength: 200, placeholder: 'Tell me if rain is coming', enterkeyhint: 'done' }), add = button('Add', 'primary', () => more(text.value)), form = adder('One more thing', text, add, () => more(text.value));
    async function more(words) { if (!words.trim()) { text.focus(); return; } gone = null; const had = now.checkins.eye.list.length, was = now.checkins.eye.on; add.disabled = true; if (await keep('checkins', '/home-checkins/list', { text: words.trim() }, 'Added to the list.')) { if (words === text.value) text.value = ''; if (!had && !was) await set({ on: true }, 'Atlas looks by itself from now on.'); } add.disabled = false; }
    over('Keep an eye on', () => {
      const { eye: e, now: n } = now.checkins, far = e.brainId && e.brains.find(x => x.id === e.brainId && !x.here), lost = e.brainId && !e.brains.some(x => x.id === e.brainId), here = e.brains.filter(x => x.here);
      const list = e.list.map(i => {
        const off = button(undefined, 'icon-btn', async x => { const got = await press(x, () => save('checkins', `/home-checkins/list/${i.id}`, {}, '', 'delete')); if (got) { gone = i.text; draw(); } }); off.append(icon('trash')); off.setAttribute('aria-label', `Take "${i.text}" off the list`);
        return box('hs-item', own(make('span', '', i.text)), off);
      });
      const last = e.last ? `Looked ${when(e.last, n)}, ${e.came.replace(/\.$/, '')}.` : e.on ? 'It has not looked yet.' : '';
      const look1 = button(looking || e.busy ? 'Looking...' : 'Look now', 'hs-wide', async () => {
        looking = true; told = null; draw();
        try { const v = await pc('/home-checkins/eye/now', {}); asked++; now.checkins = v; told = v.said ? v.said.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2)) : null; if (!told) say('Atlas looked, and there is nothing new to tell.'); } catch (x) { say(x.message, true); }
        looking = false; draw();
      }); look1.disabled = looking || e.busy || !e.list.length;
      const often = field('How often', select(e.choices.map(x => [String(x), OFTEN[x]]), String(e.every), v => set({ every: Number(v) }))), a = field('From', select(hours(0, 23), String(e.from), v => set({ from: Number(v) }))), z = field('Until', select(hours(1, 24), String(e.to), v => set({ to: Number(v) })));
      const brain = field('Which model', select([['', 'A model on your PC'], ...(lost ? [[e.brainId, 'The one you chose is gone']] : []), ...(far ? [[far.id, far.name, true]] : []), ...here.map(x => [x.id, x.name, true])], e.brainId, v => set({ brainId: v })), far ? `What Atlas sees is sent ${far.online ? 'over the internet' : 'over your network'} to ${far.name} each time it looks.` : 'It compares your list with what Atlas knows. It cannot do anything else.');
      for (const x of [often, a, z]) x.classList.add('hs-line');
      return [['on', section('What it does', flick('Look by itself', 'Now and then a model compares your list with the weather, your calendar, reminders, parcels and email, and speaks up only when something fits.', e.on, on => save('checkins', '/home-checkins/eye', { on }, on ? 'Atlas looks by itself from now on.' : 'Atlas does not look by itself any more.')))],
        ['list', section('Your list', ...list, list.length ? null : make('p', 'hs-none', 'Nothing is on the list yet.'), gone ? box('hs-item', make('span', 'small', 'Taken off the list.'), button('Undo', 'hs-text', () => { const t = gone; gone = null; keep('checkins', '/home-checkins/list', { text: t }, ''); })) : null)],
        ['add', e.list.length < e.most ? form : null],
        ['ideas', e.list.length < 1 ? box('hs-pills', ...IDEAS.map(t => button(t, 'hs-pill', () => more(t)))) : null],
        ['told', told ? section('Something you wanted to know', ...told.map(t => own(make('p', 'hs-none', t)))) : null],
        ['when', box('mg-card hs-form', often, a, z)], ['brain', box('mg-card hs-form', brain)],
        ['now', box('hs-stack', look1, last ? make('p', 'small hs-center', last) : null, e.waits ? make('p', 'small hs-center', `It waits for a better moment. ${e.waits}`) : null, e.wait ? note('no', 'It did not work three times in a row, so Atlas tries less often until it does.', 'bad') : null)]];
    });
  }
  /** A box to type one line in, with its button. */
  function adder(label, text, go, run) {
    const l = make('label', '', label), f = make('form', 'hs-add'); text.id = `hs-add-${label.length}`; l.htmlFor = text.id; go.type = 'submit';
    f.append(l, box('hs-add-line', text, go)); f.addEventListener('submit', e => { e.preventDefault(); }); text.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); run(); } }); return f;
  }
  function where() {
    over('Where Atlas tells you', () => {
      const c = now.checkins, all = [['', 'On the Home screen only'], ...c.rooms.map(r => [r.space, r.name, true]), ...(c.space && !c.rooms.some(r => r.space === c.space) ? [[c.space, 'A chat that cannot be reached right now']] : [])];
      return [['pick', picks(all, c.space, space => keep('checkins', '/home-checkins/chat', { space }), 'Where Atlas tells you')], ['why', make('p', 'small hs-pad', 'A chat has to be encrypted, with nobody in it but you and Atlas. That is looked at again each time.')],
        ['held', c.held ? note('no', `Something was not said in that chat ${when(c.held, c.now)}, because it could not be reached or you were not alone in it. It stands on the Home screen.`, 'bad') : null]];
    });
  }
  /** One setting for the phones and the PC, by the clock of the PC. */
  function quiet() {
    const q = () => now.checkins.quiet, from = input('time', q().from), until = input('time', q().until);
    const set = async (body, words) => { await keep('checkins', '/home-checkins/quiet', body, words); from.value = q().from; until.value = q().until; };
    for (const [k, t] of [['from', from], ['until', until]]) t.addEventListener('change', () => { if (!t.value) t.value = q()[k]; else if (t.value !== q()[k]) set({ [k]: t.value }, 'Saved.'); });
    const a = field('From', from), z = field('Until', until); a.classList.add('hs-line'); z.classList.add('hs-line');
    over('Quiet hours', () => [
      ['on', section('What it does', flick('Quiet hours', 'Finished work, your summary and what Atlas keeps an eye on reach your phone when the quiet ends. Reminders still come, and questions come without a sound.', q().on, on => save('checkins', '/home-checkins/quiet', { on }, on ? 'Quiet hours are on.' : 'Quiet hours are off.')))],
      ['when', box('mg-card hs-form', a, z)], ['pc', make('p', 'small hs-pad', 'The times are those of your PC. Until the quiet ends, it reads nothing aloud by itself but reminders.')]]);
  }
  /** One of a list: [[value, words, theirs, more], ...]. */
  function picks(all, chosen, pick, label) {
    const g = box('mg-card mg-list hs-choices', ...all.map(([v, words, theirs, more]) => {
      const b = button(undefined, 'hs-choice', () => pick(v)), t = make('span', 'mg-link-text'), n = make('span', 'mg-link-title', words), m = make('span', 'hs-mark'); if (theirs) own(n); m.append(icon('done', 16));
      t.append(n); if (more) t.append(make('span', 'small', more)); b.append(t, m); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(v === chosen)); b.dataset.k = `hs-pick-${v}`; return b;
    })); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', label); return g;
  }

  // ---------- where one lives, and what it remembers

  function town() {
    const zip = input('text', now.more.place.zip, { maxlength: 5, inputmode: 'numeric' }), zipSave = button('Save', '', x => press(x, () => save('more', '/home/settings', { zip: zip.value.trim() })));
    const t = townBox({ value: now.more.place.town, sent: now.setup?.questions.find(q => q.id === 'place')?.sent ?? '', again: () => sub?.() });
    const save1 = button('Save', 'primary hs-wide', async x => {
      const words = t.text.value.trim(); x.disabled = true;
      // An empty box means: no town any more. Otherwise the town is looked up once, so that it is the right one.
      if (words && words !== now.more.place.town && !(t.found.of === words && ['bad', 'later', 'ok'].includes(t.found.state))) { await t.go(); if (t.found.state !== 'ok' && t.found.state !== 'later') { x.disabled = false; return; } }
      const name = t.text.value.trim(); if (await keep('more', '/home/settings', { town: name }, name ? `Saved. The weather is now the one of ${name}.` : 'Saved.')) load(['checkins', 'setup']); x.disabled = false;
    });
    const zipBox = box('mg-card hs-form', box('hs-add-line end', field('ZIP code', zip, 'Used only to look for cars near you, when a search does not name a place.'), zipSave));
    over('Where you live', () => [['town', box('mg-card hs-form', t.el, save1)], ['zip', zipBox]]);
  }
  const sureAll = () => sure('Let everyone know this?', 'Atlas may then use it for anybody you added, and say it in any chat room it is in, also with others there.', 'Yes, for everyone');
  function memory() {
    const text = input('text', '', { maxlength: LONGEST, enterkeyhint: 'done' }), go = button('Remember', 'primary', () => add(text.value)), form = adder('What should it remember?', text, go, () => add(text.value)), find = input('search', '', { placeholder: 'Search', 'aria-label': 'Search what it remembers' });
    async function add(words) { if (!words.trim()) { text.focus(); return; } go.disabled = true; const v = await keep('memory', '/home-memory', { text: words.trim(), all: false }, ''); if (v) { say(v.had ? 'Atlas knew that already.' : 'Atlas will remember that.'); text.value = ''; } go.disabled = false; }
    find.addEventListener('input', () => sub?.());
    over('What it remembers', () => {
      const { mine } = now.memory, q = flat(find.value).split(/\s+/).filter(Boolean), some = q.length ? mine.filter(m => q.every(w => flat(m.text).includes(w))) : mine;
      return [['add', form], ['ideas', mine.length ? null : box('hs-pills', ...FACTS.map(t => button(t, 'hs-pill', () => { text.value = t; text.focus(); })))], ['find', mine.length >= FEW || find.value ? find : null],
        ['list', mine.length ? some.length ? section(things(some.length), ...some.map(m => link(null, own(make('span', '', m.text)), m.all ? 'For everyone in the household' : '', () => fact(m)))) : make('p', 'small hs-center', 'None of them has these words.') : empty('brain', 'Nothing yet', 'Tell your assistant a fact once, and later answers fit you.')],
        ['kept', make('p', 'small hs-pad', 'All of it is kept on your PC until you delete it. Do not put passwords here.')]];
    });
  }
  function fact(m) {
    dialog(end => {
      const t = make('textarea'), bad = make('p', 'problem'); t.rows = 3; t.maxLength = LONGEST; t.value = m.text; t.dir = 'auto'; bad.setAttribute('role', 'alert'); let all = m.all;
      const go = button('Save', 'primary', async () => {
        if (all && !m.all && !await sureAll()) return;
        go.disabled = true; try { await save('memory', `/home-memory/${m.id}`, { ...(t.value.trim() === m.text ? {} : { text: t.value }), all }, 'Saved.', 'patch'); end(true); } catch (e) { bad.textContent = e.message; go.disabled = false; }
      });
      const off = button('Delete', 'hs-text bad', async () => { if (!await sure('Delete this?', 'Atlas does not know it any more after that.', 'Delete it')) return; try { await save('memory', `/home-memory/${m.id}`, {}, 'Deleted.', 'delete'); end(true); } catch (e) { bad.textContent = e.message; } });
      return [make('h2', '', 'Change what it remembers'), field('The words', t), box('hs-in-sheet', flick('For everyone in the household', '', m.all, async on => { all = on; })), bad, off, box('mg-buttons', button('Cancel', '', () => end(false)), go)];
    });
  }
  function voice() {
    over('How it sounds', () => {
      const v = now.voice, set = (body, words) => keep('voice', '/home-voice/settings', body, words), s = box('hs-field', make('span', 'hs-label', 'Speed'), segments('Speed', v.speeds.map(x => [x, SPEED[x] ?? String(x)]), v.settings.speed, speed => set({ speed })));
      return [['speed', s], ['who', v.speakers.length ? box('hs-field', make('span', 'hs-label', 'The voice'), picks([...v.speakers.map(x => [x.id, x.name, true, x.accent]), ['pc', 'A voice of the computer']], v.settings.who, who => set({ who }), 'The voice')) : note('chat', 'The voices of Atlas are not on the PC yet. You get them there, under "Voice".')]];
    });
  }

  const begun = Date.now(), slow = setTimeout(draw, 320);
  load().finally(() => clearTimeout(slow));
}
