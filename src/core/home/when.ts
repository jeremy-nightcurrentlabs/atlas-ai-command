// Reads a reminder written the way people write one: "me friday 3pm call the vet", "to stretch in 20 minutes",
// "every monday 9am bins". It is read by code, not by a model, so the time is never a guess: what cannot be
// read for certain is refused with an example.
import type { Repeat } from '../reminders.ts';
import { dayNo, fromDay, monthDays, onDay, today as dayOf, wall } from './zone.ts';

/** until: no repeat after this moment. times: how often in all. ahead: a word before it, as home/zone.ts writes it. */
export type Asked = { text: string; dueAt: number; repeat: Repeat; until?: number; times?: number; ahead?: string };

const DAY = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTH = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const FULL_DAYS = '(sunday|monday|tuesday|wednesday|thursday|friday|saturday)';
const MONTHS = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, 'half an': 0.5 };
const PART: Record<string, { h: number; m: number }> = { morning: { h: 8, m: 0 }, afternoon: { h: 14, m: 0 }, evening: { h: 18, m: 0 }, night: { h: 20, m: 0 } };
/** An hour said without am or pm is certain only next to a part of the day: "tonight at 9", "at 7 in the morning". */
const HOURS: Record<string, [number, number]> = { morning: [4, 11], afternoon: [12, 18], evening: [17, 23], night: [18, 23] };
const UNIT = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };
export const WHEN_HELP = 'Say when and what, for example: "remind me friday 3pm call the vet", "remind me in 20 minutes to stretch" or "remind me every monday 9am bins".';
const fail = (m = WHEN_HELP) => Object.assign(new Error(m), { status: 400 });
const nth = (list: string[], word: string) => list.findIndex(x => x.startsWith(word.toLowerCase().slice(0, 3)));

const CLOCK = "(?:noon|midday|midnight|\\d{1,2}(?:[:.]\\d{2})?(?: ?(?:am|pm|a\\.m\\.?|p\\.m\\.?|o'?clock))?)";
const SPAN = '(?:minutes?|mins?|hours?|hrs?|days?|weekdays?|weeks?|weekends?|months?|years?|mornings?|afternoons?|evenings?|nights?)';
const START = new RegExp(`^(?:(?:at |by )?(?:(?:a )?quarter|half|\\d{1,2}(?: minutes)?) (?:past|to) (?:\\d|noon|midnight)|(?:at|by|around|about|before|after|until|till|from) ${CLOCK}(?= |$)|(?:and|or|&|,|to|until|till|except|but not) (?:${DAYS}s?|${MONTHS}|the \\d|\\d{1,2}(?:[:.]\\d{2}| ?[ap]\\.?m)|a half|half)(?= |$|\\d)|(?:every|each) |on the \\d|in the (?:morning|afternoon|evening)|(?:a|an|\\d+) ${SPAN} (?:from|after|before|and)|(?:from|after|before|until|till|except) |\\d+ ?${SPAN}(?= |$)|\\d{1,2}(?:[:.]\\d{2})?(?: ?(?:am|pm|o'?clock)(?= |$)| ?(?:-|\u2013|to|and|or) ?\\d))`, 'i');
const END = new RegExp(`(?:^| )(?:before|after|until|till|except|from|and|or|every|each|next|last|the|between|(?:every|each) (?:other |second |\\d+ )?(?:${SPAN}|${DAYS}s?)|on the \\d{1,2}(?:st|nd|rd|th)?|(?:at|by|around|before|after|until|till|from) (?:the )?${CLOCK} ?(?:-|\u2013|to|and|or)|\\d{1,2} ?o'?clock)$`, 'i');
const END_CLOCK = new RegExp(` (?:at|by|around) ${CLOCK}$`, 'i');
/** Words about time that were not understood. Better to ask again than to remind at the wrong moment. */
function leftover(text: string, quoted: boolean, certain: boolean): string {
  const ask = `I am not sure about the time in that. ${WHEN_HELP}`;
  if (quoted) return /^(?:to|that|about|of|please|me|[\s,.:!-])*$/i.test(text) ? '' : ask;
  if (START.test(text) || END.test(text)) return ask;
  // "... that the match starts at 5" is fine once the time of the reminder itself is certain.
  return !certain && END_CLOCK.test(text) ? `I am not sure which time you mean. Add am or pm, for example "tomorrow at 5pm". ` + WHEN_HELP : '';
}

// ---------- repeats, ends, and a word ahead of time

const ONE = '(?:sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)s?', COUNT = `(\\d{1,4}|${Object.keys(NUMBER).filter(k => k !== 'half an').join('|')})`;
const A_DAY = `(?:\\d{4}-\\d{2}-\\d{2}|${MONTHS.replace('(', '(?:')} \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?|\\d{1,2}(?:st|nd|rd|th)? (?:of )?${MONTHS.replace('(', '(?:')}(?:,? \\d{4})?|tomorrow|(?:next )?${ONE})`;
const AHEAD = new RegExp(`(,)? ?(?:(?:and|with|plus) )?(?:(?:tell|remind) (?:me|us|them) )?(?:also |again )?(?:(?:a )?heads[- ]?up )?(half an|${COUNT}) ?(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?) (?:before|ahead|earlier|early|in advance|beforehand)(?: too| also| as well)?[ ,.!]*$`, 'i');
const OFTEN = /\b(?:every|each|daily|hourly|weekly|monthly|yearly|annually)\b/i;
/** A day written out, as a day on the calendar. A day of the week that is today could mean today or in a week, so it is asked for as a date. */
function readDay(said: string, now: number, zone: string): number {
  const today = dayOf(now, zone), here = fromDay(today), t = said.toLowerCase(); let m: RegExpExecArray | null;
  const real = (y: number, mo: number, d: number) => { if (mo < 0 || mo > 11 || d < 1 || d > monthDays(y, mo)) throw fail('That date does not exist.'); return dayNo(y, mo, d); };
  if (t === 'tomorrow') return today + 1;
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) return real(+m[1], +m[2] - 1, +m[3]);
  if ((m = new RegExp(`^(?:${MONTHS} (\\d{1,2})|(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTHS})(?:st|nd|rd|th)?(?:,? (\\d{4}))?$`).exec(t))) {
    const mo = nth(MONTH, m[1] ?? m[4]), d = Number(m[2] ?? m[3]); if (m[5]) return real(+m[5], mo, d);
    const next = here.mo > mo || (here.mo === mo && here.d > d); return real(here.y + (next ? 1 : 0), mo, d);
  }
  const wd = nth(DAY, t.replace(/^next /, '')), add = (wd - here.wd + 7) % 7;
  if (!add || t.startsWith('next ')) throw fail('Say that day as a date, for example "until dec 31".');
  return today + add;
}

/** Reads the request. now is a moment in milliseconds; the times are of the zone given, or else this PC's own. */
export function readReminder(input: string, now: number, zone = ''): Asked {
  if (input.length > 2300) throw fail('That is too long for a reminder. Use up to 2,000 letters.');
  let rest = ' ' + input.trim().replace(/\s+/g, ' ') + ' ';
  rest = rest.replace(/^ (?:me|us)\b/i, '');
  // What is inside quotes is what to be reminded of, never a time.
  const quoted = /["“]([^"”]{1,2000})["”]/.exec(rest)?.[1];
  if (quoted) rest = rest.replace(/["“][^"”]+["”]/, ' ');
  /** Takes a piece out of the sentence, at its start or its end only: a time in the middle belongs to the words. */
  const take = (re: string, needLead = false): RegExpExecArray | null => {
    for (const form of [`^(?: (?:on|at|by|this))* ${re}(?=[ ,:.!]|$)[,:]?`, `${needLead ? '(?: (?:on|by|this|and))+' : '(?: (?:on|at|by|this|and))*'} ${re} *[.!]? *$`]) {
      const m = new RegExp(form, 'i').exec(rest);
      if (m) { rest = ' ' + (rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length)).trim() + ' '; return m; }
    }
    return null;
  };

  let repeat: Repeat = 'none', day: number | null = null, date: { y?: number; m: number; d: number } | null = null, plus: number | null = null, later = 0;
  let time: { h: number; m: number } | null = null, nextWeek = false, midnight = false, dom = 0;
  // A part of the day stands for an hour only as long as no exact time is said: "tomorrow morning at 10am" is ten.
  let part = '', loose = true;
  const parted = (w?: string) => { const p = (w ?? '').toLowerCase(); if (PART[p] && !part) { part = p; if (!time) time = PART[p]; } };
  const exact = (h: number, m: number) => { time = { h, m }; loose = false; };
  const inPart = (said: string, m = 0) => {
    const [from, to] = HOURS[part], h = [Number(said), Number(said) + 12].find(x => x >= from && x <= to);
    if (h === undefined || m > 59) throw fail(`I am not sure which time you mean. Add am or pm, for example "at ${said}pm".`);
    exact(h, m);
  };
  // An end, a first day and a word ahead of time are read only where they are certain.
  const often = OFTEN.test(rest); let ahead = '', until: number | null = null, untilTime: { h: number; m: number } | null = null, times = 0, start: number | null = null, starting = false, bare: string | null = null, each = 0, inDay = false;
  if (often && /^ (?:for )?(?:\d{1,4}|[a-z]{2,7}) times\b/i.test(rest)) throw fail(`Say how often it comes back first, and then how many times, for example "every day 8am pills, 5 times".`);
  const num = (w: string) => NUMBER[w.toLowerCase()] ?? Number(w);
  let today = false;
  // Each kind of piece at most once, in any order.
  for (let round = 0; round < 14; round++) {
    let m: RegExpExecArray | null;
    if (!ahead && (m = AHEAD.exec(rest))) {
      const n = NUMBER[m[2].toLowerCase()] ?? Number(m[2]), u = m[4][0].toLowerCase();
      if (!m[1] && !quoted && /[^ ]/.test(rest.slice(0, m.index))) throw fail('If I should tell you ahead of time as well, put a comma in front of it, for example "remind me friday 3pm dentist, 1 hour before".');
      if (!(n > 0) || n * UNIT[u as 'm'] > 28 * UNIT.d) throw fail('I can tell you up to four weeks ahead.');
      ahead = u === 'd' ? `days:${n}` : u === 'w' ? `days:${n * 7}` : `minutes:${Math.round(n * (u === 'h' ? 60 : 1))}`; rest = rest.slice(0, m.index) + ' '; continue;
    }
    if (often) {
      if (until === null && (m = take(`(?:until|till|til|through|ending|ends)(?: on)? (${A_DAY})(?: (?:at )?(\\d{1,2})(?:[:.](\\d{2}))? ?(am|pm))?`))) {
        until = readDay(m[1], now, zone); if (m[2]) untilTime = { h: Number(m[2]) % 12 + (/^p/i.test(m[4]) ? 12 : 0), m: Number(m[3] ?? 0) }; if (m[2] && (+m[2] < 1 || +m[2] > 12 || untilTime!.m > 59)) throw fail('That time does not exist. ' + WHEN_HELP); continue;
      }
      if (until === null && each && (m = take('(?:until|till|til) (\\d{1,2})(?:[:.](\\d{2}))? ?(am|pm)'))) {
        until = dayOf(now, zone); today = true; untilTime = { h: Number(m[1]) % 12 + (/^p/i.test(m[3]) ? 12 : 0), m: Number(m[2] ?? 0) }; if (+m[1] < 1 || +m[1] > 12 || untilTime.m > 59) throw fail('That time does not exist. ' + WHEN_HELP); continue;
      }
      if (!times && (m = /^ (?:for )?(\d{1,4}|[a-z]{2,7}) times(?! (?:a|an|per|each|every|daily)\b)[ ,:]/i.exec(rest) ?? /(,)? (?:for )?(\d{1,4}|[a-z]{2,7}) times[ ,.!]*$/i.exec(rest))) {
        const word = m[2] ?? m[1], n = num(word), end = m.index > 0;
        if (Number.isInteger(n)) {
          if (n < 1 || n > 1000) throw fail('It can come from 1 to 1,000 times.');
          rest = end ? rest.slice(0, m.index) + ' ' : ' ' + rest.slice(m[0].length); times = n; if (end && !m[0].startsWith(',')) bare = rest.trim(); continue;
        }
      }
      if (start === null && (m = take(new RegExp(`(?:starting|beginning)(?: on| from)? (${A_DAY})`).source))) { start = readDay(m[1], now, zone); continue; }
      if (!starting && ((m = new RegExp(`^ (?:starting|beginning)(?: at)?(?= ${CLOCK} )`, 'i').exec(rest)) ?? (loose ? null : (m = / (?:starting|beginning)(?: at)? *$/i.exec(rest))))) { starting = true; rest = rest.slice(0, m!.index) + rest.slice(m!.index + m![0].length) + (m!.index ? ' ' : ''); continue; }
      if (repeat === 'none' && (m = take(`(?:every (half(?: an)?|${COUNT})? ?(hours?|hrs?|h|minutes?|mins?)|(hourly))`))) {
        const n = !m[1] ? 1 : /^half/i.test(m[1]) ? 0.5 : num(m[1]), minutes = m[4] ? 60 : n * (/^h/i.test(m[3]) ? 60 : 1);
        if (minutes < 15) throw fail('Every 15 minutes is the most often I can remind you.');
        if (minutes % 60 ? minutes > 1440 : minutes > 168 * 60) throw fail(`That is too long to count in ${/^h/i.test(m[3] ?? 'h') ? 'hours' : 'minutes'}. Say it in days.`);
        repeat = minutes % 60 ? `minutes:${minutes}` : `hours:${minutes / 60}`; each = minutes * UNIT.m; continue;
      }
      if (repeat === 'none' && day === null && (m = take(`every (?:other |2nd )${DAYS}(?: (morning|afternoon|evening|night))?`))) { if (/2nd/i.test(m[0])) throw fail(`Say "every other ${DAY[nth(DAY, m[1])]}" for once in two weeks. ${WHEN_HELP}`); repeat = 'weeks:2'; day = nth(DAY, m[1]); parted(m[2]); inDay = true; continue; }
      if (repeat === 'none' && (m = take(`every (?:(other)|${COUNT}) ?(day|week|month|year)s?`))) {
        const n = m[1] ? 2 : num(m[2]), u = m[3].toLowerCase(), most = { day: 366, week: 52, month: 24, year: 2 }[u]!; if (n < 1 || n > most) throw fail(`I can count up to ${most} ${u}s.`);
        repeat = u === 'year' ? `months:${n * 12}` : n === 1 ? ({ day: 'daily', week: 'weekly', month: 'monthly' } as Record<string, string>)[u] : `${u}s:${n}`; continue;
      }
      if (repeat === 'none' && (m = take('(?:every year|yearly|annually)'))) { repeat = 'months:12'; continue; }
      if (repeat === 'none' && !date && day === null && (m = take(`every ${MONTHS} (\\d{1,2})(?:st|nd|rd|th)?`))) { repeat = 'months:12'; date = { m: nth(MONTH, m[1]), d: Number(m[2]) }; continue; }
      if (repeat === 'none' && day === null && (m = take(`every (${ONE} ?(?:-|\u2013|to|through|thru) ?${ONE}|${ONE}(?:(?:, ?(?:and |& )?| and | & | ?/ ?)${ONE}){1,6})(?: (morning|afternoon|evening|night))?`))) {
        const said = m[1].toLowerCase().match(new RegExp(ONE, 'g'))!.map(w => nth(DAY, w)), range = said.length === 2 && !/,|&|\/| and /i.test(m[1]);
        const set = range ? Array.from({ length: (said[1] - said[0] + 7) % 7 + 1 }, (_, i) => (said[0] + i) % 7) : [...new Set(said)], all = set.toSorted((a, b) => a - b).join(',');
        repeat = set.length === 7 ? 'daily' : all === '1,2,3,4,5' ? 'weekdays' : set.length === 1 ? 'weekly' : `on:${all}`; if (set.length === 1) day = set[0]; parted(m[2]); inDay = true; continue;
      }
    }
    if (plus === null && !time && (m = take(`in (half an|\\d+(?:\\.\\d+)?|${Object.keys(NUMBER).filter(k => k !== 'half an').join('|')}) ?(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)( and a half|(?: and)? \\d{1,2} ?(?:m|mins?|minutes?))?`))) {
      const unit = UNIT[m[2][0].toLowerCase() as 'm'], more = m[3] ?? '';
      plus = (NUMBER[m[1].toLowerCase()] ?? Number(m[1])) * unit + (/half/i.test(more) ? unit / 2 : Number(/\d+/.exec(more)?.[0] ?? 0) * UNIT.m); continue;
    }
    if (repeat === 'none' && !dom && (m = take('(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: day)? of (?:every|each) month'))) { dom = Number(m[1]); if (dom < 1 || dom > 31) throw fail('That date does not exist.'); repeat = 'monthly'; continue; }
    if (repeat === 'none' && (m = take(`(?:every ?(day|weekday(?: (?:morning|afternoon|evening|night))?|week|month|morning|evening|night)|(daily|weekly|monthly))`))) {
      const w = (m[1] ?? m[2]).toLowerCase();
      repeat = w.startsWith('weekday') ? 'weekdays' : w.startsWith('week') ? 'weekly' : w.startsWith('month') ? 'monthly' : 'daily';
      parted(w.split(' ').at(-1));
      continue;
    }
    if (repeat === 'none' && day === null && (m = take(`every ${DAYS}s?(?: (morning|afternoon|evening|night))?`))) { repeat = 'weekly'; day = nth(DAY, m[1]); parted(m[2]); inDay = true; continue; }
    if (loose && (m = take(`(?:at )?(\\d{1,2})(?:[:.](\\d{2}))? ?(am|pm|a\\.m\\.?|p\\.m\\.?)`))) {
      const h = Number(m[1]), min = Number(m[2] ?? 0);
      if (h < 1 || h > 12 || min > 59) throw fail('That time does not exist. ' + WHEN_HELP);
      exact(h % 12 + (/^p/i.test(m[3]) ? 12 : 0), min); continue;
    }
    if (loose && !part && (m = take('(?:at )?(\\d{1,2})(?::(\\d{2}))? in the (morning|afternoon|evening)'))) { parted(m[3]); inPart(m[1], Number(m[2] ?? 0)); continue; }
    if (loose && (m = take('(?:at )?(\\d{1,2}):(\\d{2})'))) {
      if (Number(m[1]) > 23 || Number(m[2]) > 59) throw fail('That time does not exist. ' + WHEN_HELP);
      if (part) inPart(m[1], Number(m[2]));
      else if (/^[1-9]$|^1[0-2]$/.test(m[1])) throw fail(`I am not sure if that is morning or evening. Say ${m[1]}:${m[2]}am or ${m[1]}:${m[2]}pm.`);       // 07:15 and 19:15 are certain, 7:15 is not
      else exact(Number(m[1]), Number(m[2]));
      continue;
    }
    if (loose && (m = take('(?:at )?(noon|midday|midnight)'))) { midnight = /midnight/i.test(m[1]); exact(midnight ? 0 : 12, 0); continue; }
    if (!part && (m = take('in the (morning|afternoon|evening)'))) { parted(m[1]); continue; }
    if (loose && part && (m = take('at (\\d{1,2})'))) {
      inPart(m[1]); continue;
    }
    if (day === null && !date && !dom) {
      if ((m = take('(?:the )?day after tomorrow(?: (morning|afternoon|evening|night))?'))) { later = 2; day = -1; parted(m[1]); continue; }
      if ((m = take('(today|tonight|tomorrow|tmrw)(?: (morning|afternoon|evening|night))?'))) {
        const w = m[1].toLowerCase();
        later = /^tom|^tmr/.test(w) ? 1 : 0; date = null; day = -1;                       // -1: the day is said, as a number of days from now
        parted(m[2] ?? (w === 'tonight' ? 'night' : ''));
        continue;
      }
      if ((m = take('(\\d{4})-(\\d{2})-(\\d{2})'))) { date = { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) }; continue; }
      if ((m = take(`${MONTHS} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?`))) { date = { m: nth(MONTH, m[1]), d: Number(m[2]), ...(m[3] ? { y: Number(m[3]) } : {}) }; continue; }
      if ((m = take(`(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MONTHS}(?:,? (\\d{4}))?`))) { date = { m: nth(MONTH, m[2]), d: Number(m[1]), ...(m[3] ? { y: Number(m[3]) } : {}) }; continue; }
      // "watch the sun" is not Sunday: at the end of the words a day is written in full, or has "on" in front.
      if ((m = take(`(next )?${FULL_DAYS}(?: (morning|afternoon|evening|night))?`) ?? take(`(next )?${DAYS}`, true))) { day = nth(DAY, m[2]); nextWeek = !!m[1]; parted(m[3]); continue; }
      if ((m = take('the (\\d{1,2})(?:st|nd|rd|th)', true))) { dom = Number(m[1]); if (dom < 1 || dom > 31) throw fail('That date does not exist.'); continue; }
    }
    break;
  }
  const text = (quoted ?? rest).trim().replace(/^(?:to|that|about|,|:|-)\s+/i, '').replace(/[\s,]+$/, '').trim();
  const left = leftover(quoted ? rest.trim() : text, !!quoted, !loose || plus !== null);
  if (left) throw fail(left);
  if (!quoted && /^of (?:every|each) /i.test(text)) throw fail();
  if (!quoted && repeat === 'none' && day !== null && day >= 0 && new RegExp(`${ONE} ?(?:-|\u2013|to|through|thru) ?${ONE}(?: |$)`, 'i').test(input) && new RegExp(`^${ONE}(?: |$)`, 'i').test(text)) throw fail('For several days, start with "every", for example "every monday to friday 9am standup".');
  if (often && !quoted) {
    if (/ (?:\d+|once|twice|two|three|four|five) times? (?:a|per|each|every) (?:day|hour|week|month)$/i.test(' ' + text)) throw fail('Say one time for each, for example "every 8 hours starting at 8am pills", or set one reminder for every time of the day.');
    // "every day pills 5 times": five days, or five pills a day?
    if (bare && bare.endsWith(text)) throw fail(`Should I stop after ${times} times? Then put a comma in front of it: ", ${times} times".`);
    if (inDay && new RegExp(`^${ONE}(?= |,|$)`, 'i').test(text)) throw fail(`Put "and" or a comma between the days, for example "every mon, wed and fri 7am". ${WHEN_HELP}`);
    if (repeat !== 'none' && (/^(?:starting|beginning|until|till|ending|(?:\d+|twice|once|two|three|four|five) times?) /i.test(text) || /(?:^| )for (?:\d+|an?|the next|one|two|three|four|five|six) ?(?:\d+ )?(?:days?|weeks?|months?|years?)$/i.test(text) || /^for (?:\d+|an?|the next|one|two|three|four|five|six) ?(?:\d+ )?(?:days?|weeks?|months?|years?) /i.test(text + ' ') || new RegExp(` (?:until|till|starting|beginning) (?:the )?(?:${A_DAY}|${CLOCK}|\\d)`, 'i').test(' ' + text))) throw fail(`I am not sure when that should start or end. Say it like this: "every day 8am pills until dec 31", or "every day 8am pills, 5 times".`);
  }
  if ((until !== null || times || start !== null || starting) && repeat === 'none') throw fail();
  if (!text) throw fail(`What should I remind you about? ${WHEN_HELP}`);
  const finish = (dueAt: number): Asked => {
    let last: number | undefined;
    // "until 5pm" is on the day of the first time, or in the night after it.
    if (today && untilTime) { until = dayOf(dueAt, zone); if (onDay(until, untilTime.h * 60 + untilTime.m, zone) < dueAt && untilTime.h < 12) until++; }
    if (until !== null) { if (untilTime && !each) throw fail('Say the time of the reminder first, and only a day for its end, for example "every day 8am until dec 31".'); last = untilTime ? onDay(until, untilTime.h * 60 + untilTime.m, zone) : onDay(until + 1, 0, zone) - 1; if (last < dueAt) throw fail('That end is before the first time.'); }
    return { text, dueAt, repeat, ...(last === undefined ? {} : { until: last }), ...(times ? { times } : {}), ...(ahead ? { ahead } : {}) };
  };
  if (plus !== null) {
    if (time || date || dom || day !== null || repeat !== 'none') throw fail();
    return finish(now + Math.round(plus));
  }
  if (!time && !date && !dom && day === null && repeat === 'none') throw fail(`When should I remind you? ${WHEN_HELP}`);
  if (!time) { if (day === -1 && !later) throw fail(`At what time today? ${WHEN_HELP}`); time = { h: 9, m: 0 }; }        // a day alone means nine in the morning, as on the screens
  const n = wall(now, zone), here = dayNo(n.y, n.mo, n.d), minute = time.h * 60 + time.m, on = (d: number) => onDay(d, minute, zone), monthly = /^month/.test(repeat);
  let due: number;
  if (each) {
    // Every so many minutes or hours: from now on, or from the time that is said.
    if (day !== null || date || dom) throw fail();
    if (loose && !starting && !part && start === null) return finish(now + each);
    if (!starting && start === null) throw fail('Say when it starts, for example "every 2 hours starting at 9am".');
    due = on(start ?? here); return finish(due <= now && start === null ? on(here + 1) : due);
  }
  if (starting) throw fail();
  if (midnight && (date || dom || start !== null || (day !== null && (day >= 0 || later)))) throw fail('Midnight could be the start or the end of that day. Say 12:01am or 11:59pm instead.');
  if (midnight) { later = 1; day = null; }
  if (start !== null && (date || day === -1 || start < here)) throw fail();
  if (dom) {
    if (repeat !== 'none' && !monthly) throw fail(`A day of the month goes with "every month". ${WHEN_HELP}`);
    due = 0; const from = start === null ? { y: n.y, mo: n.mo } : fromDay(start);
    for (let k = 0; due <= now || (start !== null && due < on(start)); k++) { const mo = (from.mo + k) % 12, y = from.y + Math.floor((from.mo + k) / 12); if (monthDays(y, mo) >= dom) due = on(dayNo(y, mo, dom)); }
  } else if (date) {
    const make = (y: number) => { if (date!.m < 0 || date!.m > 11 || date!.d < 1 || date!.d > monthDays(y, date!.m)) throw fail('That date does not exist.'); return on(dayNo(y, date!.m, date!.d)); };
    due = date.y !== undefined ? make(date.y) : make(n.y);
    if (date.y === undefined && due <= now) due = make(n.y + 1);
  } else if (day !== null && day >= 0) {
    const from = start ?? here; let d = from + (day - fromDay(from).wd + 7) % 7;
    if (repeat !== 'none' && !/^week/.test(repeat) && !(repeat === 'daily' && !inDay)) throw fail(`I am not sure which days you mean. ${WHEN_HELP}`);
    if (on(d) <= now) d += 7;
    else if (nextWeek && d === here) d += 7;
    due = on(d);
  } else {
    let d = (start ?? here) + later;
    if (on(d) <= now && day === -1) throw fail('That time has already passed today.');
    if (on(d) <= now) d++;
    const days = repeat === 'weekdays' ? [1, 2, 3, 4, 5] : repeat.startsWith('on:') ? repeat.slice(3).split(',').map(Number) : null;
    if (days) while (!days.includes(fromDay(d).wd)) d++;
    due = on(d);
  }
  return finish(due);
}
