// What is on the owner's calendars, read only, from the private address (.ics) that calendar services offer.
//
//   - Such an address opens the whole calendar to whoever knows it, so it is kept like a key: in a file only this user can
//     read, never sent to a screen again, never logged, and never part of an error.
//   - No model takes part. What is said comes from the calendar as it is, and a calendar that could not be read is named:
//     "nothing today" is only said when every calendar was really looked at.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Store } from '../store.ts';
import { writeFileAtomic } from '../paths.ts';
import { between, readCalendar, type Calendar, type Entry } from './ics.ts';
import { HomeError } from './search.ts';
import { readEvents } from './events.ts';

type Saved = { id: string; label: string; url: string };
type Copy = { calendar: Calendar; at: number };
export type Shown = Entry & { labels: string[] };
export type Look = { entries: Shown[]; notes: string[] };
type Deps = { store: Store; root: string; now: () => number; allowUrl: (url: string) => Promise<unknown>; feed: (url: string, signal: AbortSignal) => Promise<string> };
const DAY = 86_400_000, FRESH = 5 * 60_000, AGAIN = 60_000, WAIT = 20_000, MOST = 10, SHOW = 60, FIND = 10;
export const NO_CALENDAR = 'No calendar has been added yet. You add one on the Home screen, under Reminders.';
const NOT_ONE = 'There is no calendar at that address. Copy the private address in iCal format once more. It usually ends in .ics.';

const dayStart = (ms: number, plus = 0) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus).getTime(); };
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ');
const dayName = (ms: number, now: number) => { const d = new Date(ms), words = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }) }), n = Math.round((dayStart(ms) - dayStart(now)) / DAY); return n === 0 ? `Today, ${words}` : n === 1 ? `Tomorrow, ${words}` : words; };
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

export class Calendars {
  private d: Deps; private copies = new Map<string, Copy>(); private failed = new Map<string, { at: number; why: HomeError }>(); private going = new Map<string, Promise<Copy>>(); private halt = new AbortController();
  constructor(d: Deps) { this.d = d; }
  private file() { return path.join(this.d.root, 'home-calendars.json'); }
  private saved(): Saved[] { try { const v = JSON.parse(fs.readFileSync(this.file(), 'utf8')); return Array.isArray(v) ? v.filter(x => x && typeof x.id === 'string' && typeof x.label === 'string' && typeof x.url === 'string') : []; } catch { return []; } }
  list() { return this.saved().map(({ id, label }) => ({ id, label })); }
  ready() { return this.saved().length > 0; }
  stop() { this.halt.abort(); }

  /** Adds one, after it has been read once. */
  async add(label: unknown, address: unknown) {
    const name = typeof label === 'string' ? label.replace(/[\p{Cc}\p{Cf}[\]]/gu, ' ').replace(/\s+/g, ' ').trim() : '';
    if (!name || name.length > 40) throw new HomeError(400, 'Give the calendar a short name, such as Family. Up to 40 letters.');
    let u: URL; try { if (typeof address !== 'string' || address.length > 2000) throw 0; u = new URL(address.trim().replace(/^webcals?:/i, 'https:')); } catch { throw new HomeError(400, 'That is not a web address. Copy the private address in iCal format. It starts with https and usually ends in .ics.'); }
    if (u.protocol !== 'https:' || u.username || u.password || u.port) throw new HomeError(400, 'Only an ordinary https address can be used.');
    u.hash = '';
    const all = this.saved();
    if (all.length >= MOST) throw new HomeError(409, `${MOST} calendars are the most. Remove one first.`);
    if (all.some(c => c.url === u.href)) throw new HomeError(409, 'That calendar is here already.');
    if (all.some(c => plain(c.label) === plain(name))) throw new HomeError(409, 'There is a calendar with this name already. Choose another name.');
    const c: Saved = { id: crypto.randomBytes(6).toString('hex'), label: name, url: u.href }, copy = await this.fetch(c), now = this.saved();
    if (now.length >= MOST || now.some(x => x.url === c.url || plain(x.label) === plain(name))) throw new HomeError(409, 'That calendar is here already.');
    writeFileAtomic(this.file(), JSON.stringify([...now, c])); this.copies.set(c.id, copy);
    this.d.store.logChange('owner', `Calendar added: ${name}`, null, null);
    return this.list();
  }
  remove(id: string): boolean {
    const all = this.saved(), c = all.find(x => x.id === id); if (!c) return false;
    writeFileAtomic(this.file(), JSON.stringify(all.filter(x => x !== c))); this.copies.delete(id); this.failed.delete(id);
    this.d.store.logChange('owner', `Calendar removed: ${c.label}`, null, null);
    return true;
  }

  /** What goes wrong is told in words of our own: an error of the network could hold the address. */
  private async fetch(c: Saved): Promise<Copy> {
    try { await this.d.allowUrl(c.url); } catch (e) { throw (e as any)?.status === 403 ? new HomeError(403, (e as Error).message) : new HomeError(502, 'Its address could not be reached.'); }
    let text: string;
    try { text = await this.d.feed(c.url, AbortSignal.any([this.halt.signal, AbortSignal.timeout(WAIT)])); }
    catch (e) { const m = String((e as Error)?.message ?? ''), code = /answered with code (\d{3})\./.exec(m)?.[1]; throw (e as any)?.status === 403 ? new HomeError(403, m) : new HomeError(502, /^That is too large/.test(m) ? 'It is too large to read.' : code && /^4/.test(code) ? `Its service refused the address (code ${code}). The address may have been changed there.` : code ? `Its service had a problem (code ${code}).` : 'Its address could not be reached.'); }
    const calendar = readCalendar(text); if (!calendar) throw new HomeError(422, NOT_ONE);
    return { calendar, at: this.d.now() };
  }
  private async copy(c: Saved): Promise<{ copy: Copy | null; why: string }> {
    const had = this.copies.get(c.id) ?? null, now = this.d.now(), bad = this.failed.get(c.id);
    if (had && now - had.at < FRESH && now >= had.at) return { copy: had, why: '' };
    if (bad && now - bad.at < AGAIN && now >= bad.at) return { copy: had, why: bad.why.message };
    let run = this.going.get(c.id);
    if (!run) { run = this.fetch(c).finally(() => this.going.delete(c.id)); this.going.set(c.id, run); }
    try { const copy = await run; if (this.saved().some(x => x.id === c.id)) this.copies.set(c.id, copy); this.failed.delete(c.id); return { copy, why: '' }; }
    catch (e) { const why = e instanceof HomeError ? e : new HomeError(502, 'It could not be read.'); this.failed.set(c.id, { at: now, why }); return { copy: had, why: why.message }; }
  }

  /** Everything between two moments, from all calendars. The same entry in two of them is there once, with both names. */
  async look(from: number, to: number): Promise<Look> {
    const all = this.saved(); if (!all.length) throw new HomeError(404, NO_CALENDAR);
    const got = await Promise.all(all.map(async c => ({ c, ...(await this.copy(c)) }))), notes: string[] = [], out: Shown[] = [], by = new Map<string, Shown>();
    if (got.every(g => !g.copy)) throw new HomeError(502, `I could not read ${all.length === 1 ? 'your calendar' : 'any of your calendars'}, so I cannot say what is on. ${got.map(g => `${g.c.label}: ${g.why}`).join(' ')}`);
    for (const { c, copy, why } of got) {
      if (!copy) { notes.push(`Not included: ${c.label}. ${why}`); continue; }
      if (why) notes.push(`${c.label} is as it was ${dayStart(copy.at) === dayStart(this.d.now()) ? '' : `${dayName(copy.at, this.d.now())} `}at ${clock(copy.at)}. ${why}`);
      const { entries, odd } = between(copy.calendar, from, to);
      if (odd) notes.push(`${odd === 1 ? 'One entry' : `${odd} entries`} in ${c.label} could not be read in full, so something may be missing or at another time.`);
      for (const e of entries) {
        const when = `${e.start} ${e.end}`, keys = [`${when} t ${plain(e.title)}`, ...(e.uid ? [`${when} u ${e.uid}`] : [])], same = keys.map(k => by.get(k)).find(x => x && !x.labels.includes(c.label));
        if (same) { same.labels.push(c.label); for (const k of keys) if (!by.has(k)) by.set(k, same); continue; }
        const s: Shown = { ...e, labels: [c.label] }; out.push(s); for (const k of keys) if (!by.has(k)) by.set(k, s);
      }
    }
    return { entries: out.sort((a, b) => a.start - b.start || Number(b.day) - Number(a.day) || a.end - b.end), notes };
  }

  private line(e: Shown, day: number): string {
    const next = dayStart(day, 1), starts = e.start >= day, ends = e.end <= next;
    const when = e.day || (!starts && !ends) || (e.start === day && e.end === next) ? 'All day' : !starts ? `Until ${clock(e.end)}` : e.end === e.start ? clock(e.start) : `${clock(e.start)} to ${ends && e.end < next ? clock(e.end) : ends ? 'midnight' : `${new Date(e.end).toLocaleDateString('en-US', { weekday: 'short' })} ${clock(e.end)}`}`;
    return `${when}: ${e.title}${e.place ? `, ${e.place}` : ''} [${e.labels.join(', ')}]`;
  }
  /** ".calendar", ".calendar tomorrow", ".calendar week", ".calendar friday", ".calendar dentist". */
  async say(rest: string): Promise<string> {
    if (!this.ready()) throw new HomeError(404, NO_CALENDAR);
    const now = this.d.now(), ask = readDays(rest, now);
    if (ask.words) return this.search(ask, now);
    const { entries, notes } = await this.look(ask.from, ask.to), out: string[] = [], one = ask.to <= dayStart(ask.from, 1); let shown = 0, more = 0;
    for (let day = ask.from; day < ask.to; day = dayStart(day, 1)) {
      const mine = entries.filter(e => e.start < dayStart(day, 1) && (e.end > day || (e.end === e.start && e.start >= day))); if (!mine.length) continue;
      const some = mine.slice(0, Math.max(0, SHOW - shown)); shown += some.length; more += mine.length - some.length;
      if (some.length) out.push([`${dayName(day, now)}:`, ...some.map(e => this.line(e, day))].join('\n'));
    }
    if (!out.length) out.push(one ? `${dayName(ask.from, now)}: nothing on ${notes.some(n => n.startsWith('Not included')) ? 'the calendars I could read' : 'your calendar'}.` : `Nothing on ${notes.some(n => n.startsWith('Not included')) ? 'the calendars I could read' : 'your calendar'} from ${dayName(ask.from, now)} to ${dayName(dayStart(ask.to, -1), now)}.`);
    if (more) out.push(`And ${more} more. Ask for a single day to see them all.`);
    return [...out, ...notes].join('\n\n');
  }
  private async search(ask: Days, now: number): Promise<string> {
    const { entries, notes } = await this.look(Math.max(now, ask.from), ask.to), want = plain(ask.words).split(/\s+/).filter(Boolean), hits = entries.filter(e => { const t = plain(`${e.title} ${e.place}`); return want.every(w => t.includes(w)); });
    const span = ask.said ? `from ${dayName(ask.from, now)} to ${dayName(dayStart(ask.to, -1), now)}` : 'in the coming year';
    const said = hits.length ? [`"${ask.words}" on your calendar:`, ...hits.slice(0, FIND).map(e => `${dayName(e.start, now)}, ${this.line(e, dayStart(e.start))}`), ...(hits.length > FIND ? [`And ${hits.length - FIND} more later.`] : [])].join('\n') : `I found nothing with "${ask.words}" ${span}.`;
    return [said, ...notes].join('\n\n');
  }
}

export type Days = { from: number; to: number; words: string; said: boolean };
/** Which days are meant, and which words to look for. Without either it is today. */
export function readDays(rest: string, now: number): Days {
  const s = rest.slice(0, 200).replace(/[\p{Cc}"<>]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[?.!]+$/, '').replace(/^(?:for|on|about|find|search) (?=\S)/i, '');
  const days = (a: number, b: number, words = '', said = true): Days => ({ from: dayStart(now, a), to: dayStart(now, b), words, said });
  if (!s || /^(?:today|now)$/i.test(s)) return days(0, 1);
  if (/^(?:the |this )?(?:week|next (?:7|seven) days)$/i.test(s)) return days(0, 7);
  const e = readEvents(`${s} in here`, now, 'home'), start = (d: string, plus = 0) => { const [y, m, n] = d.split('-').map(Number); return new Date(y, m - 1, n + plus).getTime(); };
  // These are the words readEvents uses when no day was named.
  return e.when === 'in the next seven days' ? days(0, 366, s, false) : { from: start(e.from), to: start(e.to, 1), words: e.what.trim(), said: true };
}
