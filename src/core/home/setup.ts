// The home assistant wizard: Atlas asks about somebody's day, and makes a plan for the home assistant out of the answers.
//
// This file is the thinking without the doing: the questions, which of them fit, what an answer may hold, and the plan. No model takes
// part, so the wizard works before one was downloaded. parts/home-setup.ts keeps the answers and sets the plan up with the abilities
// Home has already; home/setup-read.ts reads answers that were typed or said in somebody's own words.
//
//   - It is a real interview about somebody's day, one short question at a time. What was answered decides which questions follow, and
//     which answer stands there already. Every question can be skipped, and the interview can end after any of them.
//   - The answers are about somebody's life. They stay in the database of this PC, are never written to a log, and can be deleted.
import type { Section } from './checkins.ts';
import { HomeError } from './search.ts';

// ---------- the questions, as data: the screen draws them and the conversation asks them from the same list

/** best: highlighted as recommended, and chosen from the start. tip: one helpful sentence. needs: what has to be there first. */
export type Option = { id: string; label: string; tip?: string; best?: true; needs?: Need; if?: If };
/** Only asked or shown while another answer is one of these. */
export type If = { q: string; field: string; is: string[] };
/** The time that stands there already comes from another answer: so many minutes after it. */
export type After = { q: string; field: string; plus: number };
export type Field =
  | { id: string; kind: 'town'; label: string; if?: If }
  | { id: string; kind: 'time'; label: string; start: string; after?: After; quick?: string[]; if?: If }
  | { id: string; kind: 'days'; label: string; start: number[]; if?: If }
  | { id: string; kind: 'monthday'; label: string; start: number; if?: If }
  | { id: string; kind: 'one' | 'many'; label: string; options: Option[]; if?: If }
  | { id: string; kind: 'text'; label: string; hint: string; single?: true; if?: If };
/** ask: how it is said aloud. why: what Atlas does with the answer. sent: what leaves this PC because of it; without it nothing does. */
export type Question = { id: string; chapter: string; title: string; ask: string; why: string; sent?: string; fields: Field[]; if?: If };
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
const WEEKDAYS = [1, 2, 3, 4, 5], WEEKEND = [0, 6], EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const when = (q: string, field: string, ...is: string[]): If => ({ q, field, is });
const T = (id: string, label: string, start: string, more: { quick?: string[]; after?: After; if?: If } = {}): Field => ({ id, kind: 'time', label, start, ...more });

export const QUESTIONS: Question[] = [
  { id: 'name', chapter: 'You', title: 'What should Atlas call you?', ask: 'First of all, what should I call you?', why: 'Your summary in the morning greets you by this name.', fields: [{ id: 'name', kind: 'text', label: 'Your first name', hint: 'For example: Sam', single: true }] },
  { id: 'place', chapter: 'You', title: 'Where do you live?', ask: 'Which town do you live in?', why: 'For the weather, and for what is on near you.',
    sent: 'Only the name of the town, and where it lies on the map, go to the weather service Open-Meteo.com, and in the United States to weather.gov.', fields: [{ id: 'town', kind: 'town', label: 'Your town' }] },

  { id: 'people', chapter: 'Your home', title: 'Who is at home with you?', ask: 'Who lives with you? A partner, children, pets?', why: 'The next questions then fit your home.',
    fields: [{ id: 'who', kind: 'many', label: 'At home', options: [{ id: 'partner', label: 'A partner' }, { id: 'kids', label: 'Children' }, { id: 'older', label: 'An older relative' }, { id: 'mates', label: 'Housemates' }, { id: 'pets', label: 'Pets' }, { id: 'me', label: 'Just me' }] }] },
  { id: 'kids', chapter: 'Your home', if: when('people', 'who', 'kids'), title: 'What does a day with the children look like?', ask: 'Tell me about the children. Do you take them to school or daycare, and do you pick them up?', why: 'Atlas speaks up in time for each of these.',
    fields: [{ id: 'what', kind: 'many', label: 'Remind me of', options: [{ id: 'go', label: 'Leaving for school or daycare', tip: 'Fifteen minutes before, so there is time for shoes and coats.' }, { id: 'pickup', label: 'Picking them up', tip: 'Twenty minutes before.' }, { id: 'bags', label: 'Packing the bags the evening before' }, { id: 'homework', label: 'Homework' }, { id: 'bed', label: 'Their bedtime' }] },
      T('goAt', 'We leave at', '07:45', { if: when('kids', 'what', 'go') }), T('pickupAt', 'I pick them up at', '15:30', { if: when('kids', 'what', 'pickup') }), T('homeworkAt', 'Homework at', '16:30', { if: when('kids', 'what', 'homework') }), T('bedAt', 'Their bedtime', '20:00', { if: when('kids', 'what', 'bed') }),
      { id: 'days', kind: 'days', label: 'School days', start: WEEKDAYS, if: when('kids', 'what', 'go', 'pickup', 'bags', 'homework') }] },
  { id: 'pets', chapter: 'Your home', if: when('people', 'who', 'pets'), title: 'What do your pets need?', ask: 'What do your pets need? Food, walks, medicine once a month?', why: 'Atlas reminds you at these times.',
    fields: [{ id: 'what', kind: 'many', label: 'Remind me of', options: [{ id: 'morning', label: 'Food in the morning' }, { id: 'evening', label: 'Food in the evening' }, { id: 'walk', label: 'Walks' }, { id: 'litter', label: 'Cleaning the litter box or cage' }, { id: 'monthly', label: 'Something once a month', tip: 'For example against fleas and ticks.' }] },
      T('morningAt', 'In the morning at', '07:15', { if: when('pets', 'what', 'morning') }), T('eveningAt', 'In the evening at', '18:00', { if: when('pets', 'what', 'evening') }), T('walk1', 'First walk at', '07:30', { if: when('pets', 'what', 'walk') }), T('walk2', 'Second walk at', '19:00', { if: when('pets', 'what', 'walk') }),
      { id: 'monthlyDay', kind: 'monthday', label: 'On this day of the month', start: 1, if: when('pets', 'what', 'monthly') }] },

  { id: 'morning', chapter: 'Your morning', title: 'When do you get up?', ask: 'When do you get up during the week, and is it later at the weekend?', why: 'Your morning summary is ready at this time.',
    fields: [T('at', 'From Monday to Friday at', '07:00', { quick: ['06:00', '06:30', '07:00', '07:30', '08:00'] }),
      { id: 'weekend', kind: 'one', label: 'At the weekend', options: [{ id: 'later', label: 'Later', best: true }, { id: 'same', label: 'At the same time' }, { id: 'off', label: 'Let me sleep', tip: 'No summary on Saturday and Sunday.' }] }, T('weekendAt', 'At the weekend at', '09:00', { quick: ['08:00', '08:30', '09:00', '09:30', '10:00'], if: when('morning', 'weekend', 'later') })] },
  { id: 'summary', chapter: 'Your morning', title: 'What do you want to hear first?', ask: 'What do you want to hear in the morning? For example the weather, your calendar and your reminders.', why: 'One short message with everything in it. Choose as many as you like.',
    fields: [{ id: 'what', kind: 'many', label: 'In my summary', options: [
      { id: 'weather', label: 'The weather', best: true, tip: 'With the official warnings, in the United States.' }, { id: 'reminders', label: 'My reminders', best: true },
      { id: 'calendar', label: 'My calendar', best: true, needs: 'calendar', tip: 'Google, Apple and Outlook calendars work. Atlas only reads them.' }, { id: 'parcels', label: 'Parcels on their way', needs: 'email', tip: 'Found in the emails of shops and carriers.' },
      { id: 'mail', label: 'Unread email', needs: 'email', tip: 'How many there are, and the starred ones.' }, { id: 'finds', label: 'News of my searches', tip: 'When something you look for turns up or gets cheaper.' }] }] },
  { id: 'start', chapter: 'Your morning', title: 'What belongs to a good morning?', ask: 'What belongs to a good morning for you? Exercise, a real breakfast, vitamins, some quiet time?', why: 'Atlas gives you a nudge a little after you get up. At the weekend it comes later too.',
    fields: [{ id: 'what', kind: 'many', label: 'Nudge me for', options: [{ id: 'stretch', label: 'Exercise or stretching' }, { id: 'breakfast', label: 'A real breakfast' }, { id: 'vitamins', label: 'Vitamins' }, { id: 'quiet', label: 'Reading or quiet time' }, { id: 'bed', label: 'Making the bed' }, { id: 'air', label: 'Letting fresh air in' }] }] },

  { id: 'work', chapter: 'Your working day', title: 'What is a normal weekday like?', ask: 'What is a normal weekday like? Do you go out to work or school, or are you at home?', why: 'So that Atlas speaks up at the right moments.',
    fields: [{ id: 'kind', kind: 'one', label: 'Most weekdays', options: [{ id: 'out', label: 'I go out to work' }, { id: 'school', label: 'I go to school' }, { id: 'home', label: 'I work at home' }, { id: 'shifts', label: 'My hours change' }, { id: 'free', label: 'My days are my own' }] }, { id: 'days', kind: 'days', label: 'On these days', start: WEEKDAYS, if: when('work', 'kind', 'out', 'school', 'home') }] },
  { id: 'way', chapter: 'Your working day', if: when('work', 'kind', 'out', 'school'), title: 'How do you get there?', ask: 'How do you get there, and when do you leave?', why: 'You hear the weather half an hour before you leave. By bike or on foot, also before the way home.',
    fields: [{ id: 'how', kind: 'one', label: 'I go', options: [{ id: 'car', label: 'By car' }, { id: 'transit', label: 'By bus or train' }, { id: 'bike', label: 'By bike' }, { id: 'walk', label: 'On foot' }] }, T('leave', 'I leave at', '08:00', { after: { q: 'morning', field: 'at', plus: 60 } }), T('back', 'I start for home at', '17:00'),
      { id: 'take', kind: 'many', label: 'Remind me to take', options: [{ id: 'lunch', label: 'My lunch' }, { id: 'keys', label: 'Keys, phone and wallet' }, { id: 'sports', label: 'My sports bag' }] }] },
  { id: 'breaks', chapter: 'Your working day', if: when('work', 'kind', 'home', 'free', 'shifts'), title: 'What gives your day a rhythm?', ask: 'What gives your day a rhythm? A lunch break, some fresh air, an end to the work?', why: 'At home the hours run away easily. Atlas keeps an eye on the clock.',
    fields: [{ id: 'what', kind: 'many', label: 'Remind me of', options: [{ id: 'lunch', label: 'Lunch', best: true }, { id: 'walk', label: 'Fresh air', tip: 'In the middle of the afternoon.' }, { id: 'stretch', label: 'Getting up and stretching', tip: 'In the morning and in the afternoon.' }, { id: 'stop', label: 'Ending the working day', if: when('work', 'kind', 'home') }] },
      T('lunchAt', 'Lunch at', '12:30', { if: when('breaks', 'what', 'lunch') }), T('stopAt', 'I stop working at', '17:30', { if: when('breaks', 'what', 'stop') })] },

  { id: 'dinner', chapter: 'Your evening', title: 'How do you do dinner?', ask: 'When do you have dinner, and would you like help with planning it?', why: 'Atlas can plan seven dinners with one shopping list, every Sunday.',
    fields: [T('at', 'We eat at', '18:30', { quick: ['17:30', '18:00', '18:30', '19:00', '20:00'] }), { id: 'help', kind: 'many', label: 'Help me with', options: [{ id: 'plan', label: 'A dinner plan for the week', needs: 'model', tip: 'With a shopping list. You can swap any dish.' }, { id: 'cook', label: 'A reminder to start cooking', tip: 'Three quarters of an hour before.' }, { id: 'thaw', label: 'A reminder to take something out of the freezer' }] },
      { id: 'many', kind: 'one', label: 'For how many', options: [{ id: '1', label: 'One' }, { id: '2', label: 'Two', best: true }, { id: '3', label: 'Three' }, { id: '4', label: 'Four' }, { id: '6', label: 'Five or more' }], if: when('dinner', 'help', 'plan') }] },
  { id: 'evening', chapter: 'Your evening', title: 'A short look ahead in the evening?', ask: 'Do you want a short look at tomorrow in the evening?', why: 'The weather of tomorrow, and your calendar if you added one.',
    fields: [{ id: 'want', kind: 'one', label: 'In the evening', options: [{ id: 'yes', label: 'Yes, please', best: true, tip: 'Good for laying out clothes or setting an alarm.' }, { id: 'no', label: 'No, thank you' }] }, T('at', 'At', '20:00', { quick: ['18:00', '19:00', '20:00', '21:00'], if: when('evening', 'want', 'yes') })] },
  { id: 'night', chapter: 'Your evening', title: 'When does your day end?', ask: 'When do you go to bed, and is there something you tend to forget before that?', why: 'After this Atlas stays quiet until the morning.',
    fields: [T('at', 'I go to bed at', '22:30', { quick: ['21:30', '22:00', '22:30', '23:00', '23:30'] }), { id: 'what', kind: 'many', label: 'Before that, remind me of', options: [{ id: 'wind', label: 'Slowing down', tip: 'Three quarters of an hour before, a good moment to put the screens away.' }, { id: 'doors', label: 'Doors, windows and lights' }, { id: 'charge', label: 'Charging my phone' }, { id: 'clothes', label: 'Laying out things for tomorrow' }] }] },

  { id: 'chores', chapter: 'Your week', title: 'What has to be done every week?', ask: 'What has to be done every week? The bins, laundry, plants, the shopping?', why: 'Choose what fits. Each one has a day and a time already, which you can change.',
    fields: [{ id: 'what', kind: 'many', label: 'Remind me of', options: [{ id: 'bins', label: 'Putting the bins out', tip: 'The evening before they are collected works best.' }, { id: 'plants', label: 'Watering the plants' }, { id: 'laundry', label: 'Laundry' }, { id: 'shop', label: 'The weekly shopping' }, { id: 'clean', label: 'Cleaning' }, { id: 'sheets', label: 'Fresh bed sheets', tip: 'Every two weeks.' }] },
      ...([['bins', 'Putting the bins out', 2, '19:00'], ['plants', 'Watering the plants', 6, '10:00'], ['laundry', 'Laundry', 6, '11:00'], ['shop', 'The weekly shopping', 6, '09:30'], ['clean', 'Cleaning', 6, '14:00'], ['sheets', 'Fresh bed sheets', 0, '10:30']] as const).flatMap(([id, name, day, at]): Field[] => [{ id: `${id}Days`, kind: 'days', label: `${name}: days`, start: [day], if: when('chores', 'what', id) }, T(`${id}At`, `${name}: time`, at, { if: when('chores', 'what', id) })])] },
  { id: 'bills', chapter: 'Your week', title: 'Which bills come every month?', ask: 'Which bills do you pay every month by yourself? Rent, a credit card, electricity?', why: 'Atlas reminds you in the morning of that day. Leave out what is paid by itself.',
    fields: [{ id: 'what', kind: 'many', label: 'Remind me of', options: [{ id: 'rent', label: 'Rent or mortgage' }, { id: 'card', label: 'Credit card' }, { id: 'power', label: 'Electricity, gas or water' }, { id: 'phone', label: 'Phone and internet' }] },
      ...([['rent', 'Rent or mortgage', 1], ['card', 'Credit card', 15], ['power', 'Electricity, gas or water', 20], ['phone', 'Phone and internet', 25]] as const).map(([id, name, day]): Field => ({ id: `${id}Day`, kind: 'monthday', label: `${name}: day of the month`, start: day, if: when('bills', 'what', id) }))] },
  { id: 'health', chapter: 'Your week', title: 'What do you want to do for yourself?', ask: 'Is there something you want to do for your health? Medicine, drinking water, exercise?', why: 'Small steps, at a time that fits you.',
    fields: [{ id: 'what', kind: 'many', label: 'Remind me of', options: [{ id: 'pills', label: 'Taking medicine', tip: 'Atlas can only remind you while this PC is on. Do not rely on it alone for medicine you must not miss.' }, { id: 'water', label: 'Drinking water', tip: 'Every two hours during the day.' }, { id: 'sport', label: 'Exercise' }, { id: 'outside', label: 'A walk outside' }] },
      { id: 'pillsWhen', kind: 'many', label: 'Medicine', options: [{ id: 'am', label: 'In the morning', best: true }, { id: 'noon', label: 'At noon' }, { id: 'pm', label: 'In the evening' }], if: when('health', 'what', 'pills') },
      { id: 'sportDays', kind: 'days', label: 'Exercise on', start: [1, 3, 5], if: when('health', 'what', 'sport') }, T('sportAt', 'Exercise at', '18:00', { after: { q: 'way', field: 'back', plus: 60 }, if: when('health', 'what', 'sport') }), T('outsideAt', 'Walk at', '16:00', { if: when('health', 'what', 'outside') })] },
  { id: 'dates', chapter: 'Your week', title: 'Whose birthday do you never want to forget?', ask: 'Whose birthday do you never want to forget? Tell me the names and the days.', why: 'Atlas tells you three days before, and on the day.', fields: [{ id: 'days', kind: 'text', label: 'Birthdays', hint: 'One on each line, for example: Mum, March 12' }] },
  { id: 'touch', chapter: 'Your week', title: 'Who do you want to keep in touch with?', ask: 'Is there somebody you want to call every week?', why: 'A small reminder once a week, so that it does not slip away.',
    fields: [{ id: 'who', kind: 'text', label: 'Call or visit', hint: 'For example: Grandma', single: true }, { id: 'days', kind: 'days', label: 'On these days', start: [0] }, T('at', 'At', '17:00')] },
  { id: 'own', chapter: 'Your week', title: 'What else should Atlas remind you of?', ask: 'Is there anything else I should remind you of? Say when, and what.', why: 'In your own words, with the time in them.', fields: [{ id: 'text', kind: 'text', label: 'Remind me', hint: 'One on each line, for example: every other Friday 6pm call Mum' }] },

  { id: 'likes', chapter: 'What you like', title: 'What do you like to do when you are free?', ask: 'What do you like to do when you are free? Music, sport, food, things with the family?', why: 'Once a week Atlas tells you what is new near you.', sent: 'The name of your town and these words go to the search service you choose.',
    fields: [{ id: 'what', kind: 'many', label: 'I like', options: [{ id: 'music', label: 'Live music' }, { id: 'food', label: 'Food and markets' }, { id: 'sports', label: 'Sport' }, { id: 'outdoors', label: 'Being outdoors' }, { id: 'theater', label: 'Theater and film' }, { id: 'art', label: 'Art and museums' }, { id: 'kids', label: 'Things for children' }] },
      { id: 'days', kind: 'days', label: 'Tell me on', start: [4], if: when('likes', 'what', 'music', 'food', 'sports', 'outdoors', 'theater', 'art', 'kids') }] },
  { id: 'topics', chapter: 'What you like', title: 'What do you like to keep up with?', ask: 'What do you like to keep up with? A team, a hobby, your line of work?', why: 'Every Saturday Atlas looks up what is new about it, with the sources.', sent: 'These words go to the search service you choose.', fields: [{ id: 'text', kind: 'text', label: 'Up to three things', hint: 'One on each line, for example: electric cars' }] },
  { id: 'buy', chapter: 'What you like', title: 'Is there something you want to buy at the right price?', ask: 'Is there something you want to buy when the price is right?', why: 'Atlas keeps looking, and tells you when it turns up or gets cheaper.', sent: 'These words go to the search service you choose.', fields: [{ id: 'text', kind: 'text', label: 'Keep looking for', hint: 'One on each line, for example: standing desk under 300' }] },
  { id: 'watch', chapter: 'What you like', title: 'What should Atlas keep an eye on?', ask: 'What should I keep an eye on for you? Rain, frost, parcels, important email?', why: 'Atlas looks now and then during the day, and speaks up only when something fits.',
    fields: [{ id: 'what', kind: 'many', label: 'Tell me when', options: [{ id: 'rain', label: 'Rain or snow is coming', best: true }, { id: 'frost', label: 'It will freeze tonight', tip: 'For the car, the plants and the pipes.' }, { id: 'storm', label: 'There is an official weather warning', best: true }, { id: 'parcel', label: 'A parcel arrives today', needs: 'email' }, { id: 'mail', label: 'A bill or a deadline comes by email', needs: 'email' }, { id: 'soon', label: 'An appointment is less than an hour away', needs: 'calendar' }] }] },

  { id: 'voice', chapter: 'How Atlas talks', title: 'Should Atlas speak to you?', ask: 'Should I read my answers and reminders aloud?', why: 'You can talk with Atlas on Home either way.',
    fields: [{ id: 'how', kind: 'one', label: 'Atlas', options: [{ id: 'reminders', label: 'Says reminders aloud', best: true, tip: 'You hear them while you do something else. The PC has to be on.' }, { id: 'all', label: 'Says everything aloud' }, { id: 'quiet', label: 'Only writes' }] }] },
  { id: 'devices', chapter: 'How Atlas talks', title: 'Do you have smart lights or plugs?', ask: 'Do you have smart lights, plugs or a thermostat?', why: 'Atlas can then turn them on and off when you ask.',
    fields: [{ id: 'kind', kind: 'one', label: 'At home', options: [{ id: 'none', label: 'No' }, { id: 'hass', label: 'Yes, with Home Assistant', needs: 'devices' }, { id: 'other', label: 'Yes, with their own app', tip: 'The free program Home Assistant joins most brands, and Atlas works with it.', needs: 'devices' }] }] },
  { id: 'notes', chapter: 'How Atlas talks', title: 'Anything else Atlas should know?', ask: 'Last question. Is there anything else I should know about you?', why: 'Atlas remembers it for its answers. You can read and delete it at any time.', fields: [{ id: 'text', kind: 'text', label: 'Remember that', hint: 'One on each line, for example: we do not eat meat' }] },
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
/** The fields of a question that fit what was answered so far. */
export const fieldsOf = (q: Question, now: Value, all: Answers): Field[] => q.fields.filter(f => fits(f, q.id, now, all));
/** The questions that fit what was answered so far, in their order. */
export const questionsFor = (all: Answers): Question[] => QUESTIONS.filter(q => fits(q, '', {}, all));
/** The next question that was not asked yet, or null when all were. */
export const nextOf = (all: Answers): string | null => questionsFor(all).find(q => !(q.id in all))?.id ?? null;
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const asTime = (m: number) => { const n = Math.min(1439, Math.max(0, m)); return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };
/** The answer that is chosen from the start. Some times follow from earlier answers. */
export function starting(id: string, all: Answers = {}): Value {
  const out: Value = {};
  for (const f of question(id).fields) {
    if (f.kind === 'time') { const t = f.after ? all[f.after.q]?.[f.after.field] : null; out[f.id] = clock(t) ? asTime(minutes(t) + f.after!.plus) : f.start; }
    else if (f.kind === 'days' || f.kind === 'monthday') out[f.id] = f.start;
    else if (f.kind === 'many') out[f.id] = f.options.filter(o => o.best).map(o => o.id);
    else if (f.kind === 'one') out[f.id] = f.options.find(o => o.best)?.id ?? '';
    else out[f.id] = '';
  }
  return out;
}
export const textLines = (v: unknown): string[] => (typeof v === 'string' ? v : '').split('\n').map(l => l.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, MOST_LINES);
/** Looks an answer over, field by field. What is missing is as it was chosen from the start. */
export function checked(id: string, v: unknown, all: Answers = {}): Value {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HomeError(400, 'That answer could not be read.');
  const q = question(id), given = v as Record<string, unknown>, out = starting(id, all), bad = (m: string) => new HomeError(400, m);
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
  /** name: whom it greets. */
  | { do: 'summary'; off: Section[]; name: string }
  /** text begins with a dot: a command Atlas runs by itself at that time. Otherwise a reminder. weeks: every so many weeks. */
  | { do: 'timed'; text: string; monthday?: number; hours?: [number, number]; weeks?: number }
  /** The person's own words, with the time in them, read by home/when.ts. */
  | { do: 'own'; text: string }
  /** Every year at nine, and three days before. */
  | { do: 'birthday'; name: string; month: number; day: number }
  /** The ready-made routine "weekly meal plan" for so many people. */
  | { do: 'meals'; people: number }
  /** A search that is kept, as with .watch. */
  | { do: 'buy'; text: string }
  | { do: 'eye'; text: string } | { do: 'voice'; aloud: boolean; reminders: boolean } | { do: 'memory'; text: string } | { do: 'link' };
export type Group = 'By itself' | 'Reminders' | 'Keeps an eye on' | 'Good to know';
/**
 * from: the question it comes from. at and days: when, where that can be changed. also: another time on other days, such as at the weekend.
 * on: false when the person took it out. needs: cannot work yet because of this. said, trouble: how the person's own words were read.
 */
export type Item = { id: string; from: string; group: Group; title: string; at?: string; days?: number[]; also?: { at: string; days: number[] }; on: boolean; needs?: Need; deed: Deed; said?: string; trouble?: string };
/** What the person changed in the plan itself. */
export type Tweaks = Record<string, { on?: boolean; at?: string; days?: number[] }>;
export type Ready = Record<Need, boolean>;

const spoken = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}:${t.slice(3)} ${Number(t.slice(0, 2)) < 12 ? 'AM' : 'PM'}`;
const LIKES: Record<string, string> = { music: 'live music', food: 'food', sports: 'sports', outdoors: 'outdoor', theater: 'theater', art: 'art', kids: 'for kids' };
const EYES: Record<string, { text: string; needs?: Need }> = {
  rain: { text: 'Tell me when rain or snow is coming in the next hours' }, frost: { text: 'Tell me when it will freeze' }, storm: { text: 'Tell me about every official weather warning' },
  parcel: { text: 'Tell me when a parcel is out for delivery', needs: 'email' }, mail: { text: 'Tell me when an email is about a bill or a deadline', needs: 'email' }, soon: { text: 'Tell me when an appointment is less than an hour away', needs: 'calendar' },
};
/** What is said at each, and how long after getting up. */
const START: Record<string, [string, number]> = { bed: ['Make the bed', 10], air: ['Let some fresh air in', 15], stretch: ['Exercise or stretch a little', 20], breakfast: ['Have a real breakfast', 35], vitamins: ['Take your vitamins', 40], quiet: ['Take some quiet time for yourself', 50] };
const TAKE: Record<string, string> = { lunch: 'your lunch', keys: 'your keys, phone and wallet', sports: 'your sports bag' };
const CHORES: Record<string, string> = { bins: 'Put the bins out', plants: 'Water the plants', laundry: 'Do the laundry', shop: 'Do the weekly shopping', clean: 'Clean', sheets: 'Put fresh sheets on the bed' };
const BILLS: Record<string, string> = { rent: 'Pay the rent or mortgage', card: 'Pay the credit card', power: 'Pay for electricity, gas or water', phone: 'Pay for phone and internet' };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "Mum, March 12", "12 March Mum", "Dad 3/14": whose birthday, and when. null: not certain. */
export function readBirthday(line: string): { name: string; month: number; day: number } | null {
  const M = String.raw`(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?`, N = String.raw`(\d{1,2})(?:st|nd|rd|th)?`, s = ` ${line.replace(/\b(?:birthday|is|on|the|of)\b/gi, ' ').replace(/['’]s\b/gi, '').replace(/\s+/g, ' ').trim()} `;
  let month = 0, day = 0, rest = '', m = new RegExp(String.raw`(?<![\p{L}\d])${M} ?${N}(?![\p{L}\d/])`, 'iu').exec(s);
  if (m) { month = MONTHS.indexOf(m[1].toLowerCase()) + 1; day = Number(m[2]); }
  else if ((m = new RegExp(String.raw`(?<![\p{L}\d])${N} ?${M}(?![\p{L}\d])`, 'iu').exec(s))) { month = MONTHS.indexOf(m[2].toLowerCase()) + 1; day = Number(m[1]); }
  // 3/14 can only be read one way. 3/4 cannot, so the person is asked to write the month.
  else if ((m = /(?<!\d)(\d{1,2})\/(\d{1,2})(?![\d/])/.exec(s))) { const [a, b] = [Number(m[1]), Number(m[2])]; if (a !== b && a <= 12 && b <= 12) return null; [month, day] = a <= 12 ? [a, b] : [b, a]; }
  if (!m) return null;
  rest = (s.slice(0, m.index) + s.slice(m.index + m[0].length)).replace(/(?:, ?)?\b(?:19|20)\d\d\b/, '').replace(/^[\s,:;、，-]+|[\s,:;、，-]+$/g, '');
  return rest && !/\d/.test(rest) && month >= 1 && month <= 12 && day >= 1 && day <= [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ? { name: rest.slice(0, 60), month, day } : null;
}

/** Everything Atlas would set up for these answers. Skipped questions add nothing, and neither do those that do not fit any more. */
export function plan(answers: Answers, tweaks: Tweaks, ready: Ready): Item[] {
  const out: Item[] = [], asked = new Set(questionsFor(answers).map(q => q.id)), a = (q: string) => (asked.has(q) ? answers[q] ?? null : null), town = String(a('place')?.town ?? '');
  const add = (i: Omit<Item, 'on'>) => { const t = tweaks[i.id] ?? {}; out.push({ ...i, ...(i.at ? { at: t.at ?? i.at } : {}), ...(i.days ? { days: t.days ?? i.days } : {}), on: t.on ?? true, needs: i.needs && !ready[i.needs] ? i.needs : undefined }); };
  /** What was ticked in an answer, without what does not fit any more. */
  const ticked = (q: string, field = 'what'): string[] => { const v = a(q), f = question(q).fields.find(x => x.id === field); return v && f && 'options' in f && fits(f, q, v, answers) ? f.options.filter(o => (v[field] as string[]).includes(o.id) && fits(o, q, v, answers)).map(o => o.id) : []; };
  const auto = (i: Omit<Item, 'on' | 'group' | 'deed'> & { text: string }) => { const { text, ...rest } = i; add({ ...rest, group: 'By itself', deed: { do: 'timed', text } }); };
  const remind = (id: string, from: string, text: string, at: string, days: number[], more: { also?: Item['also']; weeks?: number } = {}) => { add({ id, from, group: 'Reminders', title: text, at: asTime(minutes(at)), days, ...(more.also ? { also: more.also } : {}), deed: { do: 'timed', text, ...(more.weeks ? { weeks: more.weeks } : {}) } }); };
  const before = (t: unknown, n: number) => asTime(minutes(String(t)) - n);

  const m = a('morning'), s = a('summary'), wake = String(m?.at ?? '07:00'), weekend = String(m?.weekend || 'same'), late = weekend === 'later' ? String(m!.weekendAt) : wake;
  /** So long after getting up, on every day, or only during the week when the weekend is for sleeping. */
  const rising = (plus: number) => ({ at: before(wake, -plus), days: weekend === 'same' ? EVERY_DAY : WEEKDAYS, ...(weekend === 'later' ? { also: { at: before(late, -plus), days: WEEKEND } } : {}) });

  if (s || m) {
    const want = s ? ticked('summary') : ['weather', 'reminders', 'calendar'], all: Section[] = ['weather', 'calendar', 'reminders', 'parcels', 'mail', 'finds'];
    if (want.length) add({ id: 'summary', from: 'morning', group: 'By itself', title: 'Your morning summary', ...rising(0), deed: { do: 'summary', name: textLines(a('name')?.name)[0] ?? '', off: all.filter(x => !want.includes(x) || (x === 'weather' && !town)) } });
  }
  for (const k of ticked('start')) { const t = rising(START[k][1]); remind(`start-${k}`, 'start', START[k][0], t.at, t.days, { also: t.also }); }

  const kids = a('kids'), kd = (kids?.days as number[]) ?? WEEKDAYS, kk = ticked('kids');
  if (kk.includes('go')) remind('kids-go', 'kids', 'Get ready to leave with the children', before(kids!.goAt, 15), kd);
  if (kk.includes('pickup')) remind('kids-pickup', 'kids', 'Pick up the children', before(kids!.pickupAt, 20), kd);
  if (kk.includes('homework')) remind('kids-homework', 'kids', 'Time for homework', String(kids!.homeworkAt), kd);
  if (kk.includes('bags')) remind('kids-bags', 'kids', 'Pack the school bags', '19:00', [...new Set(kd.map(x => (x + 6) % 7))].sort((x, y) => x - y));
  if (kk.includes('bed')) remind('kids-bed', 'kids', 'Bedtime for the children', String(kids!.bedAt), EVERY_DAY);
  const pets = a('pets'), pk = ticked('pets');
  if (pk.includes('morning')) remind('pets-morning', 'pets', 'Feed the pets', String(pets!.morningAt), EVERY_DAY);
  if (pk.includes('evening')) remind('pets-evening', 'pets', 'Feed the pets', String(pets!.eveningAt), EVERY_DAY);
  if (pk.includes('walk')) for (const n of ['walk1', 'walk2']) remind(`pets-${n}`, 'pets', 'Walk the dog', String(pets![n]), EVERY_DAY);
  if (pk.includes('litter')) remind('pets-litter', 'pets', 'Clean the litter box or cage', '18:30', [1, 3, 5]);
  if (pk.includes('monthly')) add({ id: 'pets-monthly', from: 'pets', group: 'Reminders', title: 'The monthly care for your pets', at: '09:00', deed: { do: 'timed', text: 'The monthly care for your pets', monthday: Number(pets!.monthlyDay) } });

  const w = a('work'), way = a('way'), wd = (w?.days as number[]) ?? WEEKDAYS;
  if (way) {
    const leave = String(way.leave), slow = way.how === 'bike' || way.how === 'walk', take = ticked('way', 'take');
    if (town) auto({ id: 'leave', from: 'way', title: 'The weather, half an hour before you leave', at: before(leave, 30), days: wd, needs: 'internet', text: `.weather ${town} today` });
    if (take.length) remind('take', 'way', `Take ${take.map(t => TAKE[t]).join(', and ')}`, before(leave, 10), wd);
    if (slow && town) {
      auto({ id: 'back', from: 'way', title: 'The weather before the way home', at: before(way.back, 15), days: wd, needs: 'internet', text: `.weather ${town} today` });
      add({ id: 'eye-way', from: 'way', group: 'Keeps an eye on', title: way.how === 'bike' ? 'Rain or ice on your ride' : 'Rain or ice on your walk', needs: 'model', deed: { do: 'eye', text: `Tell me when rain, snow or ice is likely around ${spoken(leave)} or ${spoken(String(way.back))}, when I am on my way` } });
    }
  }
  const breaks = a('breaks'), bk = ticked('breaks'), bd = w?.kind === 'home' ? wd : EVERY_DAY;
  if (bk.includes('stretch')) { remind('break-am', 'breaks', 'Get up and stretch', '10:30', bd); remind('break-pm', 'breaks', 'Get up and stretch', '15:45', bd); }
  if (bk.includes('lunch')) remind('lunch', 'breaks', 'Time for lunch', String(breaks!.lunchAt), bd);
  if (bk.includes('walk')) remind('air', 'breaks', 'Get some fresh air', '14:30', bd);
  if (bk.includes('stop')) remind('stop', 'breaks', 'End the working day', String(breaks!.stopAt), bd);

  const dinner = a('dinner'), dk = ticked('dinner', 'help');
  if (dk.includes('plan')) add({ id: 'meals', from: 'dinner', group: 'By itself', title: 'Seven dinners and a shopping list', at: '10:00', days: [0], needs: 'model', deed: { do: 'meals', people: Number(dinner!.many) || 2 } });
  if (dk.includes('thaw')) remind('thaw', 'dinner', 'Take something out of the freezer for dinner', before(wake, -30), EVERY_DAY);
  if (dk.includes('cook')) remind('cook', 'dinner', 'Start cooking', before(dinner!.at, 45), EVERY_DAY);
  const e = a('evening');
  if (e?.want === 'yes') {
    if (town) auto({ id: 'evening', from: 'evening', title: 'The weather of tomorrow', at: String(e.at), days: EVERY_DAY, needs: 'internet', text: `.weather ${town} tomorrow` });
    if (ready.calendar) auto({ id: 'evening-calendar', from: 'evening', title: 'Your calendar of tomorrow', at: String(e.at), days: EVERY_DAY, text: '.calendar tomorrow' });
  }
  const night = a('night'), nk = ticked('night');
  // Somebody who goes to bed after midnight is reminded before midnight, on the day that is ending.
  const bed = (n: number) => { const t = minutes(String(night!.at)); return t < 300 ? asTime(1439 - Math.max(0, n - t)) : asTime(t - n); };
  if (nk.includes('clothes')) remind('night-clothes', 'night', 'Lay out your things for tomorrow', bed(60), EVERY_DAY);
  if (nk.includes('wind')) remind('night-wind', 'night', 'Slow down and put the screens away', bed(45), EVERY_DAY);
  if (nk.includes('doors')) remind('night-doors', 'night', 'Check the doors, windows and lights', bed(15), EVERY_DAY);
  if (nk.includes('charge')) remind('night-charge', 'night', 'Charge your phone', bed(10), EVERY_DAY);

  const c = a('chores'), b = a('bills'), h = a('health'), hk = ticked('health');
  for (const k of ticked('chores')) remind(k, 'chores', CHORES[k], String(c![`${k}At`]), c![`${k}Days`] as number[], k === 'sheets' ? { weeks: 2 } : {});
  for (const k of ticked('bills')) add({ id: `bill-${k}`, from: 'bills', group: 'Reminders', title: BILLS[k], at: '09:00', deed: { do: 'timed', text: BILLS[k], monthday: Number(b![`${k}Day`]) } });
  if (hk.includes('pills')) for (const k of ticked('health', 'pillsWhen')) { if (k === 'am') { const t = rising(30); remind('pills-am', 'health', 'Take your medicine', t.at, weekend === 'off' ? EVERY_DAY : t.days, { also: t.also }); } else remind(`pills-${k}`, 'health', 'Take your medicine', k === 'noon' ? '12:00' : '20:00', EVERY_DAY); }
  if (hk.includes('water')) add({ id: 'water', from: 'health', group: 'Reminders', title: 'Drink a glass of water', at: '10:00', deed: { do: 'timed', text: 'Drink a glass of water', hours: [10, 18] } });
  if (hk.includes('sport')) remind('sport', 'health', 'Time to exercise', String(h!.sportAt), h!.sportDays as number[]);
  if (hk.includes('outside')) remind('outside', 'health', 'Go for a walk outside', String(h!.outsideAt), EVERY_DAY);
  for (const [i, t] of textLines(a('dates')?.days).entries()) { const r = readBirthday(t); add({ id: `date-${i}`, from: 'dates', group: 'Reminders', title: r ? `Birthday: ${r.name}` : t, ...(r ? {} : { trouble: 'Write the name and the day with its month, for example: Mum, March 12' }), deed: { do: 'birthday', name: r?.name ?? '', month: r?.month ?? 0, day: r?.day ?? 0 } }); }
  const touch = a('touch'), who = textLines(touch?.who)[0]; if (who) remind('touch', 'touch', `Call ${who}`, String(touch!.at), touch!.days as number[]);
  for (const [i, t] of textLines(a('own')?.text).entries()) add({ id: `own-${i}`, from: 'own', group: 'Reminders', title: t, deed: { do: 'own', text: t } });

  const web: Need = ready.internet ? 'search' : 'internet', likes = ticked('likes').slice(0, 3);
  if (town) for (const k of likes) auto({ id: `likes-${k}`, from: 'likes', title: `What is new near you: ${option('likes', 'what', k)}`, at: '18:00', days: a('likes')!.days as number[], needs: web, text: `.events new ${LIKES[k]} in ${town} next 14 days` });
  for (const [i, t] of textLines(a('topics')?.text).slice(0, 3).entries()) auto({ id: `topic-${i}`, from: 'topics', title: `What is new: ${t}`, at: asTime(600 + i * 15), days: [6], needs: ready.internet && ready.search ? 'model' : web, text: `.research what is new this week about ${t.slice(0, 120)}` });
  for (const [i, t] of textLines(a('buy')?.text).slice(0, 5).entries()) add({ id: `buy-${i}`, from: 'buy', group: 'Keeps an eye on', title: t, needs: web, deed: { do: 'buy', text: t } });
  // Keeping an eye reads the weather of the saved town, so without one only the rest is left.
  for (const k of ticked('watch')) if (town || !['rain', 'frost', 'storm'].includes(k)) add({ id: `eye-${k}`, from: 'watch', group: 'Keeps an eye on', title: option('watch', 'what', k), needs: EYES[k].needs && !ready[EYES[k].needs!] ? EYES[k].needs : 'model', deed: { do: 'eye', text: EYES[k].text } });

  const v = a('voice'); if (v?.how) add({ id: 'voice', from: 'voice', group: 'Good to know', title: option('voice', 'how', String(v.how)), deed: { do: 'voice', aloud: v.how === 'all', reminders: v.how !== 'quiet' } });
  if (['hass', 'other'].includes(String(a('devices')?.kind))) add({ id: 'devices', from: 'devices', group: 'Good to know', title: 'Your lights and plugs', needs: 'devices', deed: { do: 'link' } });
  const home = ticked('people', 'who').filter(x => x !== 'me'); if (home.length) { const t = `At home with me: ${home.map(x => option('people', 'who', x).toLowerCase()).join(', ')}`; add({ id: 'people', from: 'people', group: 'Good to know', title: t, deed: { do: 'memory', text: t } }); }
  for (const [i, t] of textLines(a('notes')?.text).entries()) add({ id: `note-${i}`, from: 'notes', group: 'Good to know', title: t, deed: { do: 'memory', text: t } });
  return out;
}
function option(q: string, field: string, id: string): string { const f = question(q).fields.find(x => x.id === field); return (f && 'options' in f && f.options.find(x => x.id === id)?.label) || id; }

/** More than this on one day is a lot, and the screen says so kindly. */
export const MANY = 12;
/** One day of the week as the plan makes it, from morning to night: what comes at which time. Lines that are off are left out. */
export function dayOf(items: Item[], wd: number): { at: string; id: string; title: string; waits: boolean }[] {
  const out: { at: string; id: string; title: string; waits: boolean }[] = [];
  for (const i of items) {
    if (!i.on || !i.at || i.trouble || (i.deed.do === 'timed' && (i.deed.monthday || i.deed.weeks))) continue;
    const put = (at: string) => { out.push({ at, id: i.id, title: i.title, waits: !!i.needs }); };
    if (i.deed.do === 'timed' && i.deed.hours) { for (let n = minutes(i.at); n <= i.deed.hours[1] * 60; n += 120) put(asTime(n)); continue; }
    if (!i.days || i.days.includes(wd)) put(i.at); else if (i.also?.days.includes(wd)) put(i.also.at);
  }
  return out.sort((x, y) => x.at.localeCompare(y.at));
}
