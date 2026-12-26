// Reads a reminder written the way people write one: "me friday 3pm call the vet", "to stretch in 20 minutes",
// "every monday 9am bins". It is read by code, not by a model, so the time is never a guess: what cannot be
// read for certain is refused with an example.
import type { Repeat } from '../reminders.ts';

export type Asked = { text: string; dueAt: number; repeat: Repeat };

const DAY = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTH = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)';
const FULL_DAYS = '(sunday|monday|tuesday|wednesday|thursday|friday|saturday)';
const MONTHS = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUMBER: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fifteen: 15, twenty: 20, thirty: 30, 'half an': 0.5 };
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

/** Reads the request. now is a moment in milliseconds; all times are this PC's own. */
export function readReminder(input: string, now: number): Asked {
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

  let repeat: Repeat = 'none', day: number | null = null, date: { y?: number; m: number; d: number } | null = null, plus: number | null = null, ahead = 0;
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
  // Each kind of piece at most once, in any order.
  for (let round = 0; round < 8; round++) {
    let m: RegExpExecArray | null;
    if (plus === null && !time && (m = take(`in (half an|\\d+(?:\\.\\d+)?|${Object.keys(NUMBER).filter(k => k !== 'half an').join('|')}) ?(m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)( and a half|(?: and)? \\d{1,2} ?(?:m|mins?|minutes?))?`))) {
      const unit = UNIT[m[2][0].toLowerCase() as 'm'], more = m[3] ?? '';
      plus = (NUMBER[m[1].toLowerCase()] ?? Number(m[1])) * unit + (/half/i.test(more) ? unit / 2 : Number(/\d+/.exec(more)?.[0] ?? 0) * UNIT.m); continue;
    }
    if (repeat === 'none' && (m = take(`(?:every ?(day|weekday(?: (?:morning|afternoon|evening|night))?|week|month|morning|evening|night)|(daily|weekly|monthly))`))) {
      const w = (m[1] ?? m[2]).toLowerCase();
      repeat = w.startsWith('weekday') ? 'weekdays' : w.startsWith('week') ? 'weekly' : w.startsWith('month') ? 'monthly' : 'daily';
      parted(w.split(' ').at(-1));
      continue;
    }
    if (repeat === 'none' && day === null && (m = take(`every ${DAYS}s?(?: (morning|afternoon|evening|night))?`))) { repeat = 'weekly'; day = nth(DAY, m[1]); parted(m[2]); continue; }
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
      if ((m = take('(?:the )?day after tomorrow(?: (morning|afternoon|evening|night))?'))) { ahead = 2; day = -1; parted(m[1]); continue; }
      if ((m = take('(today|tonight|tomorrow|tmrw)(?: (morning|afternoon|evening|night))?'))) {
        const w = m[1].toLowerCase();
        ahead = /^tom|^tmr/.test(w) ? 1 : 0; date = null; day = -1;                       // -1: the day is said, as a number of days from now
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
  if (!text) throw fail(`What should I remind you about? ${WHEN_HELP}`);
  if (plus !== null) {
    if (time || date || dom || day !== null || repeat !== 'none') throw fail();
    return { text, dueAt: now + Math.round(plus), repeat };
  }
  if (!time && !date && !dom && day === null && repeat === 'none') throw fail(`When should I remind you? ${WHEN_HELP}`);
  if (!time) { if (day === -1 && !ahead) throw fail(`At what time today? ${WHEN_HELP}`); time = { h: 9, m: 0 }; }        // a day alone means nine in the morning, as on the screens
  const n = new Date(now), at = (y: number, mo: number, d: number) => new Date(y, mo, d, time!.h, time!.m).getTime();
  let due: number;
  if (midnight && (date || dom || (day !== null && (day >= 0 || ahead)))) throw fail('Midnight could be the start or the end of that day. Say 12:01am or 11:59pm instead.');
  if (midnight) { ahead = 1; day = null; }
  if (dom) {
    due = 0;
    for (let mo = n.getMonth(); due <= now; mo++) if (new Date(n.getFullYear(), mo, dom).getDate() === dom) due = at(n.getFullYear(), mo, dom);
  } else if (date) {
    const make = (y: number) => { const t = new Date(y, date!.m, date!.d); if (t.getMonth() !== date!.m || t.getDate() !== date!.d) throw fail('That date does not exist.'); return at(y, date!.m, date!.d); };
    due = date.y !== undefined ? make(date.y) : make(n.getFullYear());
    if (date.y === undefined && due <= now) due = make(n.getFullYear() + 1);
  } else if (day !== null && day >= 0) {
    let add = (day - n.getDay() + 7) % 7;
    if (at(n.getFullYear(), n.getMonth(), n.getDate() + add) <= now) add += 7;
    else if (nextWeek && add === 0) add += 7;
    due = at(n.getFullYear(), n.getMonth(), n.getDate() + add);
  } else {
    due = at(n.getFullYear(), n.getMonth(), n.getDate() + ahead);
    if (due <= now && day === -1) throw fail('That time has already passed today.');
    if (due <= now) due = at(n.getFullYear(), n.getMonth(), n.getDate() + ahead + 1);
    if (repeat === 'weekdays') while ([0, 6].includes(new Date(due).getDay())) due = at(new Date(due).getFullYear(), new Date(due).getMonth(), new Date(due).getDate() + 1);
  }
  return { text, dueAt: due, repeat };
}
