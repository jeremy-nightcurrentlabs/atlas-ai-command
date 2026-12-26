// Whom a reminder is for: "me", "us", or a person Atlas knows. Read by code, before the time and the words are read.
import { HomeError } from './search.ts';
import { readReminder } from './when.ts';

export type Known = { id: string; name: string };
/** forId: null for the one who asks, 'room' for everyone here, or a person. rest: the words after that. */
export type Whom = { forId: string | null; rest: string };
const NEVER = new Set('me us every each daily weekly monthly hourly in on at by to the a an today tonight tomorrow noon midnight next this sun mon tue tues wed thu thur thurs fri sat sunday monday tuesday wednesday thursday friday saturday jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december'.split(' '));
const low = (s: string) => s.toLowerCase();
/** The name a sentence starts with. A full name wins over a first name, and a name that is also a word about time has to be written with an @. */
function named(rest: string, people: Known[]): Whom | null {
  const at = rest.startsWith('@'), t = at ? rest.slice(1) : rest, first = low(/^[^\s,:]+/.exec(t)?.[0] ?? ''), after = (n: string) => t.slice(n.length).replace(/^[\s,:]+/, '');
  if (!first || (!at && NEVER.has(first))) return null;
  const starts = (n: string) => low(t).startsWith(low(n)) && /^(?:[\s,:]|$)/.test(t.slice(n.length)), full = people.filter(p => starts(p.name)).sort((a, b) => b.name.length - a.name.length);
  if (full.length) { if (full[1]?.name.length === full[0].name.length) throw new HomeError(409, `I know more than one ${full[0].name}. The owner can give them different names on the People screen.`); return { forId: full[0].id, rest: after(full[0].name) }; }
  const some = people.filter(p => low(p.name.split(/\s+/)[0]) === first);
  if (some.length > 1) throw new HomeError(404, `I know more than one person called ${t.slice(0, first.length)}. Write the whole name.`);
  return some.length ? { forId: some[0].id, rest: after(first) } : null;
}
export function readWhom(said: string, self: string, people: Known[], now: number): Whom {
  const rest = said.trim(), everyone = /^(?:us|everyone|everybody|(?:the )?(?:whole )?(?:room|family|group)|all of us|we all)(?=[\s,:]|$)[\s,:]*/i.exec(rest);
  if (everyone) return { forId: 'room', rest: rest.slice(everyone[0].length) };
  if (/^me\b/i.test(rest)) return { forId: null, rest };
  const hit = named(rest, people); if (hit) return { ...hit, forId: hit.forId === self ? null : hit.forId };
  // "Zed in 1 hour to push": not a reminder for the one who asks, with Zed as its first word.
  const m = /^@?(\p{L}[\p{L}'’-]{1,40})[,:]? (.+)$/su.exec(rest);
  if (m && !NEVER.has(low(m[1]))) {
    const no = () => new HomeError(404, `I do not know anyone called "${m[1]}". I can remind the people the owner has added. For yourself, start with "me".`);
    if (rest.startsWith('@') || (/^\p{Lu}/u.test(m[1]) && /^to /i.test(m[2]))) throw no();
    let own = true; try { readReminder(rest, now); } catch { own = false; }
    if (!own) { let other = false; try { readReminder(m[2], now); other = true; } catch { /* not a time in either */ } if (other) throw no(); }
  }
  return { forId: null, rest };
}
/** How many a person may set for one other person, or for one room. Nobody is to be buried in reminders by somebody else. */
export const OTHERS = { open: 5, ofOwner: 20, day: 10, all: 30 };
