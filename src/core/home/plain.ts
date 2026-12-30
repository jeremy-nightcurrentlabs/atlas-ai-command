// Everyday requests in plain words that a command answers: "what is on my calendar tomorrow", and with a time in front or
// behind, "every weekday at 6:30am give me the weather for Austin". Read by code. Only a sentence that is a request from
// its first word to its last is taken; everything else stays a question for a brain.
import { readReminder } from './when.ts';
import { readWeather } from './weather.ts';
import { readEvents } from './events.ts';

export type Timed = { when: string; what: string; command: boolean };
const NAME = /^(?:(?:hey |hi |ok )?@?atlas[,:!]? +)?/i, POLITE = /^(?:please |(?:can|could|would|will) you (?:please )?)/i;
const GIVE = '(?:(?:give|show|send|tell|read|get|post|bring|check)(?: me| us)? )?', DAYS = '(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)';
const WHEN = `(?: (?:for |on )?((?:today|tonight|tomorrow|(?:this |next |the )*(?:week|weekend)|(?:this |next )?${DAYS})))?`;
const CALENDAR = [new RegExp(`^${GIVE}(?:what(?:'s| is|s) on )?(?:my|the|our) (?:calendar|agenda|appointments)${WHEN}$`, 'i'), new RegExp(`^(?:what do (?:i|we) have|do (?:i|we) have (?:anything|something)|is there anything|what(?:'s| is|s)(?: coming up)?) on (?:my|the|our) (?:calendar|agenda)${WHEN}$`, 'i'), new RegExp(`^${GIVE}(?:today|tomorrow)['’]s (?:calendar|agenda|appointments)$`, 'i')];
const PACKAGES = [/^(?:what|which)(?: of my)? (?:packages|parcels|deliveries) (?:are|do i have) (?:coming|arriving|on (?:the|their) way)(?: today)?$/i, /^(?:(?:give|show|tell|send)(?: me)? |track |check |where are |what about )(?:my|our) (?:packages|parcels|deliveries)$/i, /^(?:are|do i have) (?:there )?any (?:packages|parcels|deliveries) (?:coming|arriving|on (?:the|their) way)(?: today)?$/i];
const WEATHER = new RegExp(`^(?:${GIVE}|(?:what(?:'s| is|s| will)|how(?:'s| is)) )(?:the |a |my |today['’]s )?(?:weather(?: forecast| report)?|forecast)(?: be)?(?: like)?((?: |$).*)$`, 'i');
const EVENTS = new RegExp(`^${GIVE}(?:what(?:'s| is|s) (?:on|happening|going on)|(?:the )?events|things to do) ((?:in|near|around) .*)$`, 'i');
const NOT_A_PLACE = /\b(?:my|your|his|her|their|our|the|this|that|these|and|or|but|is|was|are|be|do|does|if|when|why|how|what|which|so|because|like|about|usually|always|good|bad|it|trip|house|home|here|there|every|each)\b/i;

/** The command that does what these words ask for, without its dot, or null. */
export function asCommand(said: string, now: number): string | null {
  if (said.length > 300) return null;
  let s = said.trim().replace(/\s+/g, ' ').replace(/[ ?.!]+$/, ''); if (!s || s.length > 200) return null;
  s = s.replace(NAME, '').replace(POLITE, '').replace(/ please$/i, '').replace(/’/g, "'"); let m: RegExpExecArray | null;
  for (const [i, re] of CALENDAR.entries()) if ((m = re.exec(s))) return `calendar ${i === 2 ? (/tomorrow's/i.test(s) ? 'tomorrow' : '') : (m[1] ?? '').replace(/^the /i, '')}`.trim();
  if (PACKAGES.some(re => re.test(s))) return 'packages';
  if ((m = WEATHER.exec(s))) {
    const rest = m[1].trim(); if (/^(?:service|app|station|channel|map)\b/i.test(rest)) return null;
    try { const w = readWeather(rest); if (w.place ? NOT_A_PLACE.test(w.place) || w.place.split(' ').length > 4 || !/^(?:(?:for|in|at|near) |today|tomorrow|tonight|this|next|on )/i.test(rest) : rest && !w.when) return null; } catch { return null; }
    return `weather ${rest}`.trim();
  }
  if ((m = EVENTS.exec(s))) { try { const e = readEvents(m[1], now); if (/\b(?:happening|going on)\b/i.test(s) && e.when === 'in the next seven days') return null; return NOT_A_PLACE.test(e.place) || e.place.split(' ').length > 4 ? null : `events ${m[1]}`; } catch { return null; } }
  return null;
}

const CLOCK = /\b(?:\d{1,2}(?:[:.]\d{2})? ?(?:am|pm|a\.m\.?|p\.m\.?)|\d{1,2}:\d{2}|noon|midday)(?=[ ,.]|$)/i, OFTEN = /\b(?:every|each|daily|weekdays?|weekly|monthly)\b/i, NEARLY = /\bat \d{1,2}(?:[:.]\d{2})?[,:]?$/i;
/** Something to be written or looked up at that time. Not a question: "every day at 8 I feel tired, why?" is one for now. */
const DO = /^(?:(?:give|tell|send|show|write|read|find|get|post)(?: me| us) |(?:summarize|summarise|look up|suggest|recommend) )\S/i;

/** With the time at the end it may belong to the words: "find me a gym that opens every day at 5am". */
const DO_LAST = /^(?:give|tell|send|write|read|post|suggest|recommend|summari[sz]e)\b/i, PART_OF_IT = /\b(?:that|which|who|whose|what|why|whether|where|when|how|if|about|open|opens|starts?|with)\b/i;
/** "every weekday at 6:30am give me the weather for Austin": the time, and what to do then. null: not such a request.
 *  When only am or pm is missing, that is said by an error. order: more words that a command does, such as those about the lights. */
export function readTimed(input: string, now: number, order?: (text: string) => string | null): Timed | null {
  if (input.length > 2300 || !OFTEN.test(input)) return null;
  const s = input.trim().replace(/\s+/g, ' ').replace(NAME, '').replace(POLITE, '').replace(/ please([.!?]*)$/i, '$1'), w = s.split(' '); let unsure: unknown = null;
  if (/["“”]/.test(s)) return null;
  const asks = /\?$/.test(s);
  const both = (time: string, rest: string, last = false): Timed | null => {
    const when = time.replace(/[,:;]+$/, ''), sure = CLOCK.test(when); if (!OFTEN.test(when) || (!sure && !NEARLY.test(when))) return null;
    const dot = /^\.([a-z]+)(?: [\s\S]*)?$/i.exec(rest), cmd = dot ? rest.slice(1) : asCommand(rest, now) ?? order?.(rest) ?? null;
    const text = rest.replace(POLITE, '').trim(); if (cmd === null && (!DO.test(text) || text.includes('?') || (last && (asks || !DO_LAST.test(text) || PART_OF_IT.test(text))))) return null;
    if (NEARLY.test(when) && !/\b(?:0\d|1[3-9]|2[0-3])[:.]\d{2}$/.test(when)) {
      if (cmd === null) return null;
      try { if (readReminder(`"x" ${when}am`, now).repeat !== 'none') unsure ??= Object.assign(new Error(`I am not sure if that is morning or evening. Add am or pm, for example "${when}am".`), { status: 400 }); } catch { /* no time at all */ }
      return null;
    }
    try { const r = readReminder(`"x" ${when}`, now); if (r.repeat === 'none') return null; } catch { return null; }
    return { when, what: cmd ?? text, command: cmd !== null };
  };
  // The shortest piece with a whole time in it, at the start or at the end. The words between are never cut into.
  for (let k = 2; k <= Math.min(12, w.length - 1); k++) {
    const time = w.slice(0, k).join(' '); if (!/^(?:every|each|daily|weekdays?|on|at)\b/i.test(time)) break;
    const t = both(time, w.slice(k).join(' ')); if (t) return t;
  }
  for (let k = 2; k <= Math.min(12, w.length - 1); k++) {
    const time = w.slice(-k).join(' ').replace(/[?.!]+$/, ''); if (!/^(?:every|each|daily|weekdays?|on|at)\b/i.test(time)) continue;
    const t = both(time, w.slice(0, -k).join(' '), true); if (t) return t;
  }
  if (unsure) throw unsure;
  return null;
}
