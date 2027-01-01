// The home assistant wizard: Atlas asks about somebody's day, and makes a plan for the home assistant out of the answers.
//
// This file is the thinking without the doing: the questions, which of them fit, what an answer may hold, and the plan. No model takes
// part, so the wizard works before one was downloaded. parts/home-setup.ts keeps the answers and sets the plan up with the abilities
// Home has already; home/setup-read.ts reads answers that were typed or said in somebody's own words.
//
//   - Three questions are enough for a first useful assistant. Every question can be skipped, and each has a good answer chosen already.
//   - The answers are about somebody's life. They stay in the database of this PC, are never written to a log, and can be deleted.
import type { Section } from './checkins.ts';
import { HomeError } from './search.ts';

// ---------- the questions, as data: the screen draws them and the conversation asks them from the same list

/** best: highlighted as recommended, and chosen from the start. tip: one helpful sentence. needs: what has to be there first. */
export type Option = { id: string; label: string; tip?: string; best?: true; needs?: Need; if?: If };
/** Only shown while another answer is one of these. */
export type If = { q: string; field: string; is: string[] };
export type Field =
  | { id: string; kind: 'town'; label: string }
  | { id: string; kind: 'time'; label: string; start: string; quick?: string[]; if?: If }
  | { id: string; kind: 'days'; label: string; start: number[]; if?: If }
  | { id: string; kind: 'monthday'; label: string; start: number; if?: If }
  | { id: string; kind: 'one' | 'many'; label: string; options: Option[]; if?: If }
  | { id: string; kind: 'text'; label: string; hint: string; if?: If };
/** ask: how it is said aloud. why: what Atlas does with the answer. sent: what leaves this PC because of it; without it nothing does. */
export type Question = { id: string; chapter: string; quick?: true; title: string; ask: string; why: string; sent?: string; fields: Field[] };
/** Something that has to be set up first. */
export type Need = 'internet' | 'calendar' | 'email' | 'search' | 'model' | 'devices';
export type Value = Record<string, string | string[] | number | number[]>;
/** An answer, or null for a question that was skipped. One that is not there was not asked yet. */
export type Answers = Record<string, Value | null>;

export const NEEDS: Record<Need, { words: string; link: string; do: string }> = {
  internet: { words: 'Atlas may not use the internet yet', link: '#/settings', do: 'Allow the internet' },
  calendar: { words: 'Needs your calendar', link: '#/home/reminders', do: 'Add a calendar' },
  email: { words: 'Needs your mailbox', link: '#/tools/email', do: 'Add your mailbox' },
  search: { words: 'Needs a key for web search', link: '#/home/searches', do: 'Add a search key' },
  model: { words: 'Needs a text model on this PC', link: '#/brains/models', do: 'Choose a model' },
  devices: { words: 'Needs your Home Assistant', link: '#/home/abilities', do: 'Connect it' },
};
const WEEKDAYS = [1, 2, 3, 4, 5], EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const often = (is: string): If => ({ q: 'often', field: 'what', is: [is] });

export const QUESTIONS: Question[] = [
  { id: 'place', chapter: 'The start', quick: true, title: 'Where do you live?', ask: 'Which town do you live in?', why: 'For the weather, and for what is on near you.',
    sent: 'Only the name of the town, and where it lies on the map, go to the weather service Open-Meteo.com, and in the United States to weather.gov.',
    fields: [{ id: 'town', kind: 'town', label: 'Your town' }] },
  { id: 'morning', chapter: 'The start', quick: true, title: 'When does your day begin?', ask: 'When do you get up?', why: 'Your morning summary is ready at this time.',
    fields: [{ id: 'at', kind: 'time', label: 'I get up at', start: '07:00', quick: ['06:00', '06:30', '07:00', '07:30', '08:00'] }, { id: 'days', kind: 'days', label: 'On these days', start: EVERY_DAY }] },
  { id: 'summary', chapter: 'The start', quick: true, title: 'What do you want to hear in the morning?', ask: 'What do you want to hear in the morning? For example the weather, your calendar and your reminders.', why: 'One short message with everything in it. Choose as many as you like.',
    fields: [{ id: 'what', kind: 'many', label: 'In my summary', options: [
      { id: 'weather', label: 'The weather', best: true, tip: 'With the official warnings, in the United States.' },
      { id: 'reminders', label: 'My reminders', best: true },
      { id: 'calendar', label: 'My calendar', best: true, needs: 'calendar', tip: 'Google, Apple and Outlook calendars work. Atlas only reads them.' },
      { id: 'parcels', label: 'Parcels on their way', needs: 'email', tip: 'Found in the emails of shops and carriers.' },
      { id: 'mail', label: 'Unread email', needs: 'email', tip: 'How many there are, and the starred ones.' },
      { id: 'finds', label: 'News of my searches', tip: 'When something you look for turns up or gets cheaper.' }] }] },

  { id: 'work', chapter: 'Your day', title: 'What is a normal weekday like?', ask: 'What is a normal weekday like? Do you go out to work or school, or are you at home?', why: 'So that Atlas speaks up before you leave, and not while you sleep.',
    fields: [{ id: 'kind', kind: 'one', label: 'Most weekdays', options: [{ id: 'out', label: 'I go out to work' }, { id: 'school', label: 'I go to school' }, { id: 'home', label: 'I work at home' }, { id: 'shifts', label: 'My hours change' }, { id: 'free', label: 'My days are my own' }] },
      { id: 'leave', kind: 'time', label: 'I leave at', start: '08:00', quick: ['07:00', '07:30', '08:00', '08:30', '09:00'], if: { q: 'work', field: 'kind', is: ['out', 'school'] } },
      { id: 'days', kind: 'days', label: 'On these days', start: WEEKDAYS, if: { q: 'work', field: 'kind', is: ['out', 'school'] } },
      { id: 'how', kind: 'one', label: 'How I get there', options: [{ id: 'car', label: 'By car' }, { id: 'transit', label: 'By bus or train' }, { id: 'bike', label: 'By bike' }, { id: 'walk', label: 'On foot' }], if: { q: 'work', field: 'kind', is: ['out', 'school'] } }] },
  { id: 'evening', chapter: 'Your day', title: 'A short look ahead in the evening?', ask: 'Do you want a short look at tomorrow in the evening?', why: 'The weather of tomorrow, and your calendar if you added one.',
    fields: [{ id: 'want', kind: 'one', label: 'In the evening', options: [{ id: 'yes', label: 'Yes, please', best: true, tip: 'Good for laying out clothes or setting an alarm.' }, { id: 'no', label: 'No, thank you' }] },
      { id: 'at', kind: 'time', label: 'At', start: '20:00', quick: ['18:00', '19:00', '20:00', '21:00'], if: { q: 'evening', field: 'want', is: ['yes'] } }] },

  { id: 'people', chapter: 'Your home', title: 'Who is at home with you?', ask: 'Who lives with you? A partner, children, pets?', why: 'The next question then has ideas that fit. Atlas keeps it on this PC.',
    fields: [{ id: 'who', kind: 'many', label: 'At home', options: [{ id: 'partner', label: 'A partner' }, { id: 'kids', label: 'Children' }, { id: 'older', label: 'An older relative' }, { id: 'mates', label: 'Housemates' }, { id: 'pets', label: 'Pets' }, { id: 'me', label: 'Just me' }] }] },
  { id: 'often', chapter: 'Your home', title: 'What should Atlas remind you of?', ask: 'What should I remind you of? For example the bins, your plants, or a bill.', why: 'Choose what fits. Each one has a time already, which you can change.',
    fields: [{ id: 'what', kind: 'many', label: 'Remind me of', options: [
      { id: 'bins', label: 'Putting the bins out', tip: 'The evening before they are collected works best.' }, { id: 'bills', label: 'Paying the rent or a bill' }, { id: 'plants', label: 'Watering the plants' },
      { id: 'pills', label: 'Taking medicine', tip: 'Atlas can only remind you while this PC is on. Do not rely on it alone for medicine you must not miss.' },
      { id: 'water', label: 'Drinking water', tip: 'Every two hours during the day.' }, { id: 'school', label: 'Packing the school bags', if: { q: 'people', field: 'who', is: ['kids'] } }, { id: 'pets', label: 'Feeding the pets', if: { q: 'people', field: 'who', is: ['pets'] } }] },
      { id: 'binsDays', kind: 'days', label: 'Bins on', start: [2], if: often('bins') }, { id: 'binsAt', kind: 'time', label: 'Bins at', start: '19:00', if: often('bins') },
      { id: 'billsDay', kind: 'monthday', label: 'Bill on day of the month', start: 1, if: often('bills') },
      { id: 'plantsDays', kind: 'days', label: 'Plants on', start: [6], if: often('plants') }, { id: 'pillsAt', kind: 'time', label: 'Medicine at', start: '08:00', if: often('pills') },
      { id: 'schoolAt', kind: 'time', label: 'School bags at', start: '19:30', if: often('school') }, { id: 'petsAt', kind: 'time', label: 'Pets at', start: '18:00', if: often('pets') },
      { id: 'own', kind: 'text', label: 'Something else', hint: 'One on each line, for example: every Sunday 5pm call Mum' }] },

  { id: 'likes', chapter: 'What you like', title: 'What do you like to do?', ask: 'What do you like to do? Music, sport, food, things with the family?', why: 'Every Thursday Atlas can tell you what is new near you.',
    sent: 'The name of your town and these words go to the search service you choose.',
    fields: [{ id: 'what', kind: 'many', label: 'I like', options: [{ id: 'music', label: 'Live music' }, { id: 'food', label: 'Food and markets' }, { id: 'sports', label: 'Sport' }, { id: 'outdoors', label: 'Being outdoors' }, { id: 'theater', label: 'Theater and film' }, { id: 'art', label: 'Art and museums' }, { id: 'kids', label: 'Things for children' }] }] },
  { id: 'watch', chapter: 'What you like', title: 'What should Atlas keep an eye on?', ask: 'What should I keep an eye on for you? Rain, frost, parcels, important email?', why: 'Atlas looks now and then during the day, and speaks up only when something fits.',
    fields: [{ id: 'what', kind: 'many', label: 'Tell me when', options: [
      { id: 'rain', label: 'Rain or snow is coming', best: true }, { id: 'frost', label: 'It will freeze tonight', tip: 'For the car, the plants and the pipes.' }, { id: 'storm', label: 'There is an official weather warning', best: true },
      { id: 'parcel', label: 'A parcel arrives today', needs: 'email' }, { id: 'mail', label: 'A bill or a deadline comes by email', needs: 'email' }, { id: 'soon', label: 'An appointment is less than an hour away', needs: 'calendar' }] }] },

  { id: 'voice', chapter: 'How Atlas talks', title: 'Should Atlas speak to you?', ask: 'Should I read my answers and reminders aloud?', why: 'You can talk with Atlas on Home either way.',
    fields: [{ id: 'how', kind: 'one', label: 'Atlas', options: [{ id: 'reminders', label: 'Says reminders aloud', best: true, tip: 'You hear them while you do something else. The PC has to be on.' }, { id: 'all', label: 'Says everything aloud' }, { id: 'quiet', label: 'Only writes' }] }] },
  { id: 'devices', chapter: 'How Atlas talks', title: 'Do you have smart lights or plugs?', ask: 'Do you have smart lights, plugs or a thermostat?', why: 'Atlas can then turn them on and off when you ask.',
    fields: [{ id: 'kind', kind: 'one', label: 'At home', options: [{ id: 'none', label: 'No' }, { id: 'hass', label: 'Yes, with Home Assistant', needs: 'devices' }, { id: 'other', label: 'Yes, with their own app', tip: 'The free program Home Assistant joins most brands, and Atlas works with it.', needs: 'devices' }] }] },
  { id: 'notes', chapter: 'How Atlas talks', title: 'Anything else Atlas should know?', ask: 'Is there anything else I should know about you?', why: 'Atlas remembers it for its answers. You can read and delete it at any time.',
    fields: [{ id: 'text', kind: 'text', label: 'Remember that', hint: 'One on each line, for example: we do not eat meat' }] },
];
const question = (id: string): Question => { const q = QUESTIONS.find(x => x.id === id); if (!q) throw new HomeError(404, 'That question does not exist.'); return q; };

// ---------- what an answer may hold

export const MOST_TEXT = 1500, MOST_LINES = 12;
const clock = (v: unknown): v is string => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const fits = (x: { if?: If }, qid: string, now: Value, all: Answers): boolean => {
  if (!x.if) return true;
  const v = (x.if.q === qid ? now : all[x.if.q])?.[x.if.field];
  return (Array.isArray(v) ? v : [v]).some(one => x.if!.is.includes(String(one)));
};
/** The options and fields of a question that fit what was answered so far. */
export const fieldsOf = (q: Question, now: Value, all: Answers): Field[] => q.fields.filter(f => fits(f as { if?: If }, q.id, now, all));
/** The answer that is chosen from the start. */
export function starting(id: string): Value {
  const out: Value = {};
  for (const f of question(id).fields) {
    if (f.kind === 'time' || f.kind === 'days' || f.kind === 'monthday') out[f.id] = f.start;
    else if (f.kind === 'many') out[f.id] = f.options.filter(o => o.best).map(o => o.id);
    else if (f.kind === 'one') out[f.id] = f.options.find(o => o.best)?.id ?? '';
    else out[f.id] = '';
  }
  return out;
}
export const textLines = (v: unknown): string[] => (typeof v === 'string' ? v : '').split('\n').map(l => l.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, MOST_LINES);
/** Looks an answer over, field by field. What is missing is as it was chosen from the start. */
export function checked(id: string, v: unknown): Value {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HomeError(400, 'That answer could not be read.');
  const q = question(id), given = v as Record<string, unknown>, out = starting(id), bad = (m: string) => new HomeError(400, m);
  for (const f of q.fields) {
    const x = given[f.id]; if (x === undefined) continue;
    if (f.kind === 'time') { if (!clock(x)) throw bad('Choose a time.'); out[f.id] = x; }
    else if (f.kind === 'days') { if (!Array.isArray(x) || !x.length || !x.every(n => EVERY_DAY.includes(n))) throw bad('Choose at least one day.'); out[f.id] = EVERY_DAY.filter(n => x.includes(n)); }
    else if (f.kind === 'monthday') { if (!Number.isInteger(x) || (x as number) < 1 || (x as number) > 31) throw bad('Choose a day from 1 to 31.'); out[f.id] = x as number; }
    else if (f.kind === 'many') { if (!Array.isArray(x) || !x.every(o => f.options.some(y => y.id === o))) throw bad('Choose from the list.'); out[f.id] = f.options.map(o => o.id).filter(o => x.includes(o)); }
    else if (f.kind === 'one') { if (x !== '' && !f.options.some(o => o.id === x)) throw bad('Choose from the list.'); out[f.id] = x as string; }
    else if (f.kind === 'town') { if (typeof x !== 'string' || x.length > 60 || /[\p{Cc}<>"]/u.test(x)) throw bad('Type the name of a town.'); out[f.id] = x.trim(); }
    else { if (typeof x !== 'string' || x.length > MOST_TEXT) throw bad(`Use up to ${MOST_TEXT.toLocaleString('en-US')} letters.`); out[f.id] = x.trim(); }
  }
  return out;
}

// ---------- the plan

/** What one line of the plan does when it is set up. parts/home-setup.ts knows how. */
export type Deed =
  | { do: 'summary'; off: Section[] }
  /** text begins with a dot: a command Atlas runs by itself at that time. Otherwise a reminder. */
  | { do: 'timed'; text: string; monthday?: number; hours?: [number, number] }
  /** The person's own words, with the time in them, read by home/when.ts. */
  | { do: 'own'; text: string }
  | { do: 'eye'; text: string } | { do: 'voice'; aloud: boolean; reminders: boolean } | { do: 'memory'; text: string } | { do: 'link' };
/** from: the question it comes from. at and days: when, where that can be changed. off: the person took it out. needs: cannot work yet because of this. */
export type Item = { id: string; from: string; group: 'By itself' | 'Reminders' | 'Keeps an eye on' | 'Good to know'; title: string; at?: string; days?: number[]; on: boolean; needs?: Need; deed: Deed; /** When it comes, for one that was written in the person's own words; or what is wrong with it. */ said?: string; trouble?: string };
/** What the person changed in the plan itself. */
export type Tweaks = Record<string, { on?: boolean; at?: string; days?: number[] }>;
export type Ready = Record<Need, boolean>;

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const asTime = (m: number) => { const n = (m + 1440) % 1440; return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };
const spoken = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}:${t.slice(3)} ${Number(t.slice(0, 2)) < 12 ? 'AM' : 'PM'}`;
const LIKES: Record<string, string> = { music: 'live music', food: 'food', sports: 'sports', outdoors: 'outdoor', theater: 'theater', art: 'art', kids: 'for kids' };
const EYES: Record<string, { text: string; needs?: Need }> = {
  rain: { text: 'Tell me when rain or snow is coming in the next hours' }, frost: { text: 'Tell me when it will freeze' }, storm: { text: 'Tell me about every official weather warning' },
  parcel: { text: 'Tell me when a parcel is out for delivery', needs: 'email' }, mail: { text: 'Tell me when an email is about a bill or a deadline', needs: 'email' }, soon: { text: 'Tell me when an appointment is less than an hour away', needs: 'calendar' },
};
/** Everything Atlas would set up for these answers. Skipped questions add nothing. */
export function plan(answers: Answers, tweaks: Tweaks, ready: Ready): Item[] {
  const out: Item[] = [], a = (q: string) => answers[q] ?? null, list = (v: unknown) => (Array.isArray(v) ? v as string[] : []), town = String(a('place')?.town ?? '');
  const add = (i: Omit<Item, 'on'>) => {
    const t = tweaks[i.id] ?? {}, missing = i.needs && !ready[i.needs] ? i.needs : undefined;
    out.push({ ...i, ...(i.at ? { at: t.at ?? i.at } : {}), ...(i.days ? { days: t.days ?? i.days } : {}), on: t.on ?? true, needs: missing });
  };
  const m = a('morning'), s = a('summary'), w = a('work'), e = a('evening'), o = a('often'), wake = String(m?.at ?? '07:00');
  if (s || m) {
    const want = s ? list(s.what) : ['weather', 'reminders', 'calendar'], all: Section[] = ['weather', 'calendar', 'reminders', 'parcels', 'mail', 'finds'];
    if (want.length) add({ id: 'summary', from: 'summary', group: 'By itself', title: 'Your morning summary', at: wake, days: (m?.days as number[] | undefined) ?? EVERY_DAY, deed: { do: 'summary', off: all.filter(x => !want.includes(x) || (x === 'weather' && !town)) } });
  }
  if (w && town && ['out', 'school'].includes(String(w.kind))) {
    const leave = String(w.leave), days = w.days as number[];
    add({ id: 'leave', from: 'work', group: 'By itself', title: 'The weather, half an hour before you leave', at: asTime(Math.max(0, minutes(leave) - 30)), days, needs: 'internet', deed: { do: 'timed', text: `.weather ${town} today` } });
    if (w.how === 'bike' || w.how === 'walk') add({ id: 'eye-way', from: 'work', group: 'Keeps an eye on', title: w.how === 'bike' ? 'Rain or ice on your ride' : 'Rain or ice on your walk', needs: 'model', deed: { do: 'eye', text: `Tell me when rain, snow or ice is likely around ${spoken(leave)}, when I leave` } });
  }
  if (e?.want === 'yes') {
    if (town) add({ id: 'evening', from: 'evening', group: 'By itself', title: 'The weather of tomorrow', at: String(e.at), days: EVERY_DAY, needs: 'internet', deed: { do: 'timed', text: `.weather ${town} tomorrow` } });
    if (ready.calendar) add({ id: 'evening-calendar', from: 'evening', group: 'By itself', title: 'Your calendar of tomorrow', at: String(e.at), days: EVERY_DAY, deed: { do: 'timed', text: '.calendar tomorrow' } });
  }
  const l = a('likes'), likes = list(l?.what);
  if (likes.length && town) for (const k of likes.slice(0, 3)) add({ id: `likes-${k}`, from: 'likes', group: 'By itself', title: `What is new near you: ${LIKES[k].replace(/^for /, '')}`, at: '18:00', days: [4], needs: ready.internet ? 'search' : 'internet', deed: { do: 'timed', text: `.events new ${LIKES[k]} in ${town} next 14 days` } });
  if (o) {
    const field = question('often').fields.find(f => f.id === 'what') as { options: Option[] }, has = list(o.what).filter(id => fits(field.options.find(x => x.id === id) ?? {}, 'often', o, answers)), each = (id: string, title: string, text: string, at: string, days: number[], more: { monthday?: number; hours?: [number, number] } = {}) => { if (has.includes(id)) add({ id, from: 'often', group: 'Reminders', title, at, ...(more.monthday || more.hours ? {} : { days }), deed: { do: 'timed', text, ...more } }); };
    each('bins', 'Put the bins out', 'Put the bins out', String(o.binsAt), o.binsDays as number[]);
    each('bills', 'Pay the rent or the bill', 'Pay the rent or the bill', '09:00', EVERY_DAY, { monthday: Number(o.billsDay) });
    each('plants', 'Water the plants', 'Water the plants', '10:00', o.plantsDays as number[]);
    each('pills', 'Take your medicine', 'Take your medicine', String(o.pillsAt), EVERY_DAY);
    each('water', 'Drink a glass of water', 'Drink a glass of water', '10:00', EVERY_DAY, { hours: [10, 18] });
    each('school', 'Pack the school bags', 'Pack the school bags', String(o.schoolAt), [0, 1, 2, 3, 4]);
    each('pets', 'Feed the pets', 'Feed the pets', String(o.petsAt), EVERY_DAY);
    for (const [i, t] of textLines(o.own).entries()) add({ id: `own-${i}`, from: 'often', group: 'Reminders', title: t, deed: { do: 'own', text: t } });
  }
  // Keeping an eye reads the weather of the saved town, so without one only the rest is left.
  for (const k of list(a('watch')?.what)) if (town || !['rain', 'frost', 'storm'].includes(k)) add({ id: `eye-${k}`, from: 'watch', group: 'Keeps an eye on', title: option('watch', 'what', k), needs: EYES[k].needs && !ready[EYES[k].needs!] ? EYES[k].needs : 'model', deed: { do: 'eye', text: EYES[k].text } });
  const v = a('voice'); if (v?.how) add({ id: 'voice', from: 'voice', group: 'Good to know', title: option('voice', 'how', String(v.how)), deed: { do: 'voice', aloud: v.how === 'all', reminders: v.how !== 'quiet' } });
  const d = a('devices'); if (d && ['hass', 'other'].includes(String(d.kind))) add({ id: 'devices', from: 'devices', group: 'Good to know', title: 'Your lights and plugs', needs: 'devices', deed: { do: 'link' } });
  const who = list(a('people')?.who).filter(x => x !== 'me'); if (who.length) { const t = `At home with me: ${who.map(x => option('people', 'who', x).toLowerCase()).join(', ')}`; add({ id: 'people', from: 'people', group: 'Good to know', title: t, deed: { do: 'memory', text: t } }); }
  for (const [i, t] of textLines(a('notes')?.text).entries()) add({ id: `note-${i}`, from: 'notes', group: 'Good to know', title: t, deed: { do: 'memory', text: t } });
  return out;
}
function option(q: string, field: string, id: string): string { const f = question(q).fields.find(x => x.id === field); return (f && 'options' in f && f.options.find(x => x.id === id)?.label) || id; }

/** The next question that was not asked yet, or null when all were. quick: only those of the short way. */
export const nextOf = (answers: Answers, quick = false): string | null => QUESTIONS.find(q => (!quick || q.quick) && !(q.id in answers))?.id ?? null;
