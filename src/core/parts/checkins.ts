// The assistant looks after things by itself, for the owner alone: a summary in the morning, and "keep an eye on".
// The thinking is in home/checkins.ts. Here things are fetched, a model is asked, and what came of it is said.
//
//   - What is said here is private. It goes to the Home screen, and to one chat room only while nobody but the owner reads
//     along there, looked at anew each time.
//   - A model is asked quietly: at the lowest priority, never while Atlas or the graphics card is busy, and it makes way at
//     once when somebody asks something. By itself Atlas only takes a model that runs on this PC. One elsewhere is used
//     when the owner chose it here, after reading that the snapshot is sent there. A plan the owner signed in to never is.
import type { Core } from '../core.ts';
import type { Part, PartDeps } from '../parts.ts';
import { GAME_SPACE } from '../jobs.ts';
import { leaves, ownSignIn, runsOnInternet, type Brain } from '../brains/types.ts';
import { log } from '../log.ts';
import { plainWhen, type Reminder } from '../reminders.ts';
import { HomeError } from '../home/search.ts';
import { CREDIT } from '../home/weather.ts';
import { readParcels, SEARCHES, DAYS as PARCEL_DAYS, MOST as PARCEL_MAILS, type Letter } from '../home/packages.ts';
import type { Shown } from '../home/calendar.ts';
import { onDay, today, wall } from '../home/zone.ts';
import { addItem, dueBrief, EVERY, fresh, line, mark, MOST_ITEMS, near, noLinks, print, question, readClock, readNews, sayBrief, sayByItself, sayClock, sayHello, sayNews, SECTIONS, setBrief, setEye, settled, skyFacts, snapshot, within,
  type Fact, type Gathered, type Said, type Section, type State } from '../home/checkins.ts';
import { quietHours, setQuiet } from '../quiet.ts';
import type { Asker } from './home.ts';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, AGAIN = 5 * MIN, TOLD_DAYS = 7, PARCELS_FRESH = 2 * HOUR, MAIL_DAYS = 7, SLOW = 90_000, ANSWER = 5 * MIN;
const clock = (ms: number, zone: string) => { const w = wall(ms, zone); return `${w.h % 12 || 12}:${String(w.mi).padStart(2, '0')} ${w.h < 12 ? 'AM' : 'PM'}`; };
const reason = (e: unknown) => (Number((e as any)?.status) ? line((e as Error).message, 200) : 'Something went wrong on my side.');
const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`;
/** Where a brain is, as the owner agreed to it. Another address is another question. */
const site = (b: Brain): string => { let host = ''; try { host = new URL(b.row.config.url).host; } catch { /* one without an address */ } return `${leaves(b) ? 'internet' : 'network'} ${host}`; };
/** Not now, and nobody's fault: tried again in a few minutes, and said only to somebody who asked. */
class NotNow extends Error {}

type Box = { id: string; address: string };
type Letters = { list: Letter[]; at: number; trouble: string };

export class Checkins {
  private d: PartDeps; private core: Core; private timer: NodeJS.Timeout | null = null; private halt = new AbortController();
  private briefing: Promise<string> | null = null; private looking: Promise<string> | null = null; private retry = 0; private waits = '';
  private letters: Letters | null = null; private last = '';
  /** Tests put a stand-in for a slow source here. */
  hooks: { gather?: (id: Section) => Promise<Fact[]> } = {};
  constructor(d: PartDeps) {
    this.d = d; this.core = d.core;
    this.core.store.db.exec('CREATE TABLE IF NOT EXISTS checkin_state (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT NOT NULL); CREATE TABLE IF NOT EXISTS checkin_told (mark TEXT PRIMARY KEY, at INTEGER NOT NULL);');
  }
  // In a table of its own, and not in the settings: those are written to the list of changes, and this list is private.
  get state(): State {
    const f = fresh(); let s: any = null; try { s = JSON.parse(this.core.store.get<{ state: string }>('SELECT state FROM checkin_state WHERE id = 1')?.state ?? 'null'); } catch { /* as if it was never set up */ }
    return { ...f, ...s, brief: { ...f.brief, ...s?.brief }, eye: { ...f.eye, ...s?.eye } };
  }
  private save(change: (s: State) => void) { const s = this.state; change(s); this.core.store.run('INSERT INTO checkin_state (id, state) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state', JSON.stringify(s)); }
  private get home() { return this.core.parts.home; }
  private get rem() { return this.core.parts.reminders; }
  private now(): number { return this.rem.now(); }
  private zone(): string { return this.rem.zoneOf('owner'); }
  private town(): string { return line(this.core.store.getSetting<{ town?: string }>('home.place', {})?.town, 60); }

  // ---------- where things are read

  ready(id: Section): boolean {
    switch (id) {
      case 'weather': return !!this.town();
      case 'calendar': return this.home.calendars.ready();
      case 'reminders': return true;
      case 'parcels': case 'mail': return this.core.parts.email?.ready() === true;
      case 'finds': return this.home.finds.list('owner').length > 0;
      case 'self': return this.core.parts.selfCheck?.view().on === true;
    }
  }
  private boxes(): Box[] { if (this.core.safety.reach() === 'pc') throw new HomeError(403, 'Your safety setting allows this PC only.'); return this.core.parts.email.list(); }
  private reminders(from: number, to: number): Reminder[] { return [...this.rem.open('owner').filter((r: Reminder) => !r.forId || r.forId === 'owner'), ...this.rem.forOthers().filter((r: Reminder) => r.forId === 'owner' && r.userId !== 'owner')].filter((r: Reminder) => !r.paused && r.dueAt >= from && r.dueAt < to).sort((a, b) => a.dueAt - b.dueAt); }
  /** The emails of shops and carriers. Looking through three weeks of them is work, so for keeping an eye they are kept a while. In memory only. */
  private async parcels(old: number) {
    if (!this.letters || this.now() - this.letters.at >= old || this.now() < this.letters.at) {
      const boxes = this.boxes(), list: Letter[] = [], bad: string[] = [];
      for (const b of boxes) try { list.push(...(await this.core.parts.email.sweep(b.id, SEARCHES, PARCEL_DAYS, PARCEL_MAILS)).list.filter((l: Letter) => !boxes.some(x => x.address === l.email.from.address))); } catch (e) { bad.push(`${b.address}: ${reason(e)}`); }
      if (bad.length === boxes.length) throw new HomeError(502, bad.join(' '));
      this.letters = { list, at: this.now(), trouble: bad.join(' ') };
    }
    const r = readParcels(this.letters.list), SAYS = { out: 'out for delivery', moving: 'on its way', soon: 'not sent yet', trouble: 'there is a problem with the delivery', '': 'no news yet', delivered: 'delivered' };
    return { trouble: this.letters.trouble, list: [...r.parcels.filter(p => p.state !== 'delivered').map(p => ({ key: `${p.number} ${p.state} ${p.due}`, text: `${p.carrier}${p.shop ? `, from ${p.shop}` : ''}: ${SAYS[p.state]}${p.due ? `. The email of ${plainWhen(p.dueAt, this.zone()).replace(/ \d{4} at .*$/, '')} said it comes: ${p.due}` : ''}` })),
      ...r.loose.filter(l => l.state !== 'delivered').map(l => ({ key: `${l.at} ${l.subject}`, text: `${l.shop || 'A carrier'}: "${l.subject}"` }))].slice(0, 12) };
  }
  private async unread(most: number) {
    const trusted = new Set<string>(this.core.parts.email.trusted()), list: { key: string; text: string; counts: boolean; at: number }[] = [], bad: string[] = [], boxes = this.boxes(); let total = 0;
    for (const b of boxes) try {
      const got = await this.core.parts.email.unread(b.id, MAIL_DAYS, most); total += got.total;
      // Important is what can be told without reading it: a star, or somebody on the owner's own list of addresses.
      for (const m of got.list) list.push({ key: m.id, at: m.at, counts: m.star || trusted.has(m.from.address), text: `${noLinks(line(m.from.name, 60)) || line(m.from.address, 80) || 'Somebody'}: ${noLinks(line(m.subject, 160)) || '(no subject)'}` });
    } catch (e) { bad.push(`${b.address}: ${reason(e)}`); }
    if (bad.length === boxes.length) throw new HomeError(502, bad.join(' '));
    return { total, list: list.sort((a, b) => b.at - a.at), trouble: bad.join(' ') };
  }

  // ---------- the summary

  private async part(id: Section, now: number, since: number): Promise<Said> {
    const zone = this.zone(), out: Said = { id, lines: [] };
    switch (id) {
      case 'weather': { const [head, ...l] = (await this.home.weather.say({ place: this.town(), when: 'today' })).replace(CREDIT, '').split('\n').filter(Boolean); out.head = head; out.lines = l; return out; }
      case 'calendar': {
        // The same day the calendar shows for .calendar: the one of this PC.
        const d = new Date(now), from = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), l: { entries: Shown[]; notes: string[] } = await this.home.calendars.look(from, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
        out.lines = [...l.entries.slice(0, 20).map(e => this.home.calendars.line(e, from)), ...(l.entries.length > 20 ? [`And ${l.entries.length - 20} more.`] : []), ...l.notes]; if (!out.lines.length) out.quiet = 'nothing on your calendar'; return out;
      }
      case 'reminders': {
        const t = today(now, zone), l = this.reminders(onDay(t, 0, zone), onDay(t + 1, 0, zone));
        out.lines = [...l.slice(0, 15).map(r => `${clock(r.dueAt, zone)}: ${r.kind === 'ask' ? `I will do this by myself: ${sayByItself(r.text)}` : line(r.text)}`), ...(l.length > 15 ? [`And ${l.length - 15} more.`] : [])]; if (!l.length) out.quiet = 'no reminders for the rest of today'; return out;
      }
      case 'parcels': { const p = await this.parcels(0); out.lines = p.list.map(x => x.text); if (p.trouble) out.lines.push(`Not every mailbox could be read. ${p.trouble}`); else if (!p.list.length) out.quiet = 'no parcels on their way'; return out; }
      case 'mail': {
        const m = await this.unread(100), some = m.list.filter(x => x.counts).slice(0, 5);
        if (!m.total && !m.trouble) { out.quiet = 'no unread email of the last seven days'; return out; }
        out.lines = [`${m.total} of the last seven days.${some.length ? ' Starred, or from people you trust:' : ''}`, ...some.map(x => x.text), ...(m.trouble ? [`Not every mailbox could be read. ${m.trouble}`] : [])]; return out;
      }
      case 'finds': { const l = this.home.finds.changes('owner', 60).filter((c: any) => c.at > since); out.lines = [...l.slice(0, 6).map((c: any) => `${line(c.title, 120)}: ${c.said}\n${c.url}`), ...(l.length > 6 ? [`And ${l.length - 6} more. .watchlist changes shows them.`] : [])]; if (!l.length) out.quiet = 'nothing new in your searches'; return out; }
      case 'self': {
        const r = this.core.parts.selfCheck.view().report; if (!r) return out;      // nothing to say before the first night
        if (!r.changed.length && !r.trouble.length) { out.quiet = 'nothing wrong with Atlas itself'; return out; }
        out.lines = [...(r.changed.length ? [`${many(r.changed.length, 'thing has', 'things have')} changed since you last said it was fine. .check shows ${r.changed.length === 1 ? 'it' : 'them'}.`] : []), ...r.trouble.slice(0, 3).map((t: string) => line(t, 300)), ...(r.trouble.length > 3 ? [`And ${r.trouble.length - 3} more.`] : [])]; return out;
      }
    }
  }
  /** Puts the summary together. Two at once are one. */
  brief(late = 0): Promise<string> {
    return (this.briefing ??= (async () => {
      const now = this.now(), b = this.state.brief, since = b.at ? Math.max(b.at, now - 7 * DAY) : now - DAY, zone = this.zone(), wanted = SECTIONS.filter(s => !b.off.includes(s.id) && this.ready(s.id)), said = (ms: number) => { const t = wall(ms, zone); return sayClock(t.h * 60 + t.mi); };
      this.d.changed();
      const parts = await Promise.all(wanted.map(async s => { try { return await this.slow(this.part(s.id, now, since)); } catch (e) { return { id: s.id, lines: [], trouble: reason(e) }; } }));
      if (this.halt.signal.aborted) throw new NotNow('Atlas is closing.');
      const day = plainWhen(now, zone).replace(/ \d{4} at .*$/, ''), text = sayBrief(parts, day, late > 5 * MIN ? ` It is late, because I was not awake at ${said(now - late)}.` : '', CREDIT, sayHello(b.name, wall(now, zone).h)), bad = parts.filter(p => p.trouble).length;
      this.last = text; this.save(s => { s.brief.at = now; s.brief.came = bad ? `${bad} of ${parts.length} parts could not be read` : ''; });
      return text;
    })().finally(() => { this.briefing = null; this.d.changed(); }));
  }
  private slow<T>(p: Promise<T>): Promise<T> {
    return new Promise((ok, no) => { const t = setTimeout(() => no(new HomeError(504, 'It took too long.')), SLOW), halted = () => no(new NotNow('Atlas is closing.')), { signal } = this.halt; t.unref();
      // Atlas does not wait for a slow mailbox when it is closed.
      if (signal.aborted) halted(); else signal.addEventListener('abort', halted); p.then(ok, no).finally(() => { clearTimeout(t); signal.removeEventListener('abort', halted); }); });
  }

  // ---------- keeping an eye

  /** The same things as facts, each with a key by which it is known again. */
  private async facts(id: Section): Promise<Gathered> {
    const now = this.now(), zone = this.zone(), g = (title: string, facts: Fact[], trouble = ''): Gathered => ({ id, title, facts, ...(trouble ? { trouble } : {}) });
    const TITLE: Record<Section, string> = { weather: 'Weather', calendar: 'Calendar, the next 24 hours', reminders: 'Reminders, the next 24 hours', parcels: 'Parcels', mail: 'Unread email', finds: 'New in the searches', self: '' }, title = TITLE[id];
    try {
      if (this.hooks.gather) return g(title, await this.hooks.gather(id));
      switch (id) {
        case 'weather': { const s = await this.slow(this.home.weather.soon(this.town())) as any; return g(`Weather in ${s.name}, the next ${s.hours.length} hours`, skyFacts(s)); }
        case 'calendar': { const l: { entries: Shown[]; notes: string[] } = await this.slow(this.home.calendars.look(now, now + DAY)); return g(title, l.entries.slice(0, 20).map(e => ({ key: `${e.start} ${e.end} ${e.title}`, state: near(e.start, now), text: `${e.day ? 'All day' : e.start < now ? `Until ${clock(e.end, zone)}` : `${today(e.start, zone) === today(now, zone) ? 'Today' : 'Tomorrow'} ${clock(e.start, zone)}`}: ${noLinks(line(e.title, 160))}${e.place ? `, ${noLinks(line(e.place, 80))}` : ''}` })), l.notes.some(x => x.startsWith('Not included')) ? 'part' : ''); }
        case 'reminders': return g(title, this.reminders(now, now + DAY).slice(0, 20).map(r => ({ key: `${r.id} ${r.dueAt}`, state: near(r.dueAt, now), text: `${plainWhen(r.dueAt, zone)}: ${line(r.text)}` })));
        case 'parcels': { const p = await this.slow(this.parcels(PARCELS_FRESH)); return g(title, p.list, p.trouble); }
        case 'mail': { const m = await this.slow(this.unread(25)); return g(title, m.list.slice(0, 25), m.trouble); }
        // The rules of eBay and Facebook do not want their listings in a model.
        case 'finds': return g(title, this.home.finds.changes('owner', 60).filter((c: any) => c.at > now - DAY && !/^https:\/\/(?:[\w-]+\.)*(?:ebay|facebook)\./i.test(c.url)).slice(0, 10).map((c: any) => ({ key: `${c.at} ${c.url}`, text: `${noLinks(line(c.title, 120))}: ${c.said} ${c.url.length < 160 ? c.url : ''}` })));
        default: return g(title, []);
      }
    } catch (e) { return g(title, [], reason(e)); }
  }
  /** Those a person may choose here. A plan the owner signed in to is for the owner's own questions, and is not among them. */
  private brains(): Brain[] { return this.core.brains.list().filter(b => b.caps.text && !b.pool && !ownSignIn(b)); }
  private here = (b: Brain) => b.place === 'this-pc' && !runsOnInternet(b) && !this.core.people.far?.(b);
  private brain(): Brain {
    const { brainId, away } = this.state.eye, all = this.brains(), runs = (b: Brain) => { try { this.core.catalog.allowBrain(b); return true; } catch { return false; } };
    if (brainId) {
      const b = all.find(x => x.row.id === brainId); if (!b) throw new NotNow('The model you chose for this is not there any more. Choose another one on the Home screen, under Abilities.');
      if (!this.here(b) && away !== site(b)) throw new NotNow(`"${b.row.name}" ${away ? 'is at another address now' : 'does not run on this PC any more'}. Choose it once more on the Home screen, under Abilities, if what I see may be sent there.`);
      return b;
    }
    const mine = all.filter(b => this.here(b) && runs(b)), usual = this.core.store.getSetting('channels.defaultBrain', '');
    const b = mine.find(x => this.core.governor.snapshotLease(x.row.id) !== null) ?? mine.find(x => x.row.id === usual) ?? mine[0];
    if (!b) throw new NotNow('There is no text model on this PC that I may use for this. Add one under Models, or choose another on the Home screen, under Abilities.');
    return b;
  }
  /** Throws when this is a bad moment. Nothing is loaded in the way of a game, and no model of somebody's running talk is thrown out for this. */
  private async free(b: Brain) {
    if (this.core.ownerSwitch.state !== 'open') throw new NotNow('Atlas is on hold right now.');
    try { await this.core.safety.allowBrain(b); } catch (e) { throw new NotNow(reason(e)); }
    if (!this.here(b)) return;
    const g = this.core.governor, s = g.snapshot(), BUSY = 'Atlas is busy with something else right now.';
    if (this.core.jobs.runningJobs().length || s.queue.length || s.loaded.some(l => l.state !== 'idle')) throw new NotNow(BUSY);
    if (!b.managed && !b.usesLocalGpu) return;
    const r = await g.measure(); if (!r?.exact) return;
    const loaded = s.loaded.some(l => l.brainId === b.row.id), need = Math.min(b.needMb(), b.split?.()?.leastMb ?? Infinity), others = r.usedMb - s.loaded.reduce((n, l) => n + l.vramMb, 0) - (b.managed ? 0 : need);
    if (others > Math.max(2500, r.totalMb * 0.3) || (b.managed && !loaded && r.freeMb < need)) throw new NotNow('The graphics card is busy with another program right now.');
  }
  private ask(b: Brain, q: { system: string; user: string }): Promise<string> {
    const { jobs, governor } = this.core;
    return new Promise((resolve, reject) => {
      let why = '';
      const job = jobs.submitText({ userId: 'owner', space: GAME_SPACE, brainId: b.row.id, messages: [{ role: 'system', content: q.system }, { role: 'user', content: q.user }], maxTokens: 3000, temperature: 0.2, tools: false, priority: 0, here: true });
      // Known after a restart, so that what a stop left behind is not worked on again.
      this.save(s => { s.eye.job = job.id; });
      const end = (w: string) => { if (why) return; why = w; jobs.stopJob(job.id).catch(() => {}); };
      // Somebody asks something: this one makes way at once.
      const line1 = () => { if (governor.snapshot().queue.some(t => t.id !== job.id && t.priority >= job.priority)) end('way'); };
      const slow = setTimeout(() => end('slow'), ANSWER), halted = () => end('halt'); slow.unref();
      const done = (j: any) => {
        if (j.id !== job.id) return;
        jobs.off('finished', done); governor.off('change', line1); clearTimeout(slow); this.halt.signal.removeEventListener('abort', halted);
        if (!this.halt.signal.aborted) this.save(s => { s.eye.job = ''; });
        if (j.result === 'ok') resolve(String(j.partial ?? ''));
        else if (why === 'slow') reject(new HomeError(504, 'The model took too long.'));
        else if (j.result === 'stopped') reject(new NotNow(why === 'way' ? 'Another question came first.' : 'It was stopped.'));
        else reject(new HomeError(502, `The model had a problem${j.detail ? `: ${line(j.detail, 160)}` : ''}.`));
      };
      jobs.on('finished', done); governor.on('change', line1); this.halt.signal.addEventListener('abort', halted);
      if (job.result) done(job); else if (b.managed || b.usesLocalGpu) line1();
    });
  }
  /** One look. Gives back what is to be said, or '' for nothing. hand: the owner asked for it just now. */
  look(hand = false): Promise<string> { return (this.looking ??= this.lookNow(hand).catch(e => {
    // The panel says how the last look went, whoever asked for it. Only those Atlas made by itself count as failing in a row.
    if (hand && !(e instanceof NotNow) && !this.halt.signal.aborted) this.save(s => { Object.assign(s.eye, { at: this.now(), came: `it did not work. ${reason(e)}` }); });
    throw e;
  }).finally(() => { this.looking = null; this.d.changed(); })); }
  private async lookNow(hand: boolean): Promise<string> {
    const { store } = this.core, list = this.state.eye.list; if (!list.length) return '';
    this.d.changed();
    const b = this.brain(); await this.free(b);
    const parts = await Promise.all(SECTIONS.filter(s => s.id !== 'self' && this.ready(s.id)).map(s => this.facts(s.id)));
    if (this.halt.signal.aborted) throw new NotNow('Atlas is closing.');
    if (parts.every(p => p.trouble && !p.facts.length)) throw new HomeError(502, `I could not read anything. ${parts[0]?.trouble ?? ''}`.trim());
    const now = this.now(), seen = print(list, parts), done = (came: string) => { this.waits = ''; this.save(s => { Object.assign(s.eye, { at: now, came, seen, fails: 0, wait: 0 }); }); };
    // What is still there stays told. What is long gone is forgotten.
    const all = parts.flatMap(p => p.facts), had = new Map(store.all<{ mark: string; at: number }>('SELECT mark, at FROM checkin_told').map(r => [r.mark, r.at]));
    for (const i of list) for (const f of all) if (had.has(mark(i, f.key))) store.run('UPDATE checkin_told SET at = ? WHERE mark = ?', now, mark(i, f.key));
    store.run('DELETE FROM checkin_told WHERE at < ?', now - TOLD_DAYS * DAY);
    if (!hand && seen === this.state.eye.seen) { done('nothing had changed'); return ''; }
    const snap = snapshot(parts), told = list.map((i, n) => { const l = [...snap.facts].filter(([, f]) => had.has(mark(i, f.key))).map(([ref]) => ref); return l.length ? `${n + 1} [${l.join(', ')}]` : ''; }).filter(Boolean);
    await this.free(b); const answer = await this.ask(b, question(list, snap.text, plainWhen(now, this.zone()), told));
    const news = readNews(answer, list, snap.facts, snap.text); if (!news) throw new HomeError(502, 'The model did not answer in the way I need. Another model may do better.');
    // A line that was taken off the list in the meantime is not told any more. What rests on nothing new is not told again.
    const still = new Set(this.state.eye.list.map(i => i.id)), say = news.filter(n => still.has(n.item.id) && n.keys.some(k => !had.has(mark(n.item, k))));
    // Noted before it is said: whatever happens then, nothing is told twice.
    for (const n of say) for (const k of n.keys) store.run('INSERT INTO checkin_told (mark, at) VALUES (?, ?) ON CONFLICT(mark) DO UPDATE SET at = excluded.at', mark(n.item, k), now);
    done(say.length ? `told you ${many(say.length, 'thing')}` : 'nothing to tell');
    return say.length ? `${sayNews(say)}${say.some(n => n.shown.startsWith('Weather in ')) ? `\n\n${CREDIT}` : ''}` : '';
  }
  /** Looks by itself, and keeps what went wrong to itself until it did so three times in a row. */
  private async lookQuietly() {
    try { const t = await this.look(); if (t && this.state.eye.on) await this.tell('Something you wanted to know', t.split('\n').filter(l => l.startsWith('- ')).map(l => l.slice(2)), t, 'eye'); }
    catch (e) {
      if (this.halt.signal.aborted) return;
      if (e instanceof NotNow) { this.waits = e.message; this.retry = this.now() + AGAIN; this.d.changed(); return; }
      const now = this.now(), fails = this.state.eye.fails + 1; if (!Number((e as any)?.status)) log('checkins', 'keeping an eye did not work: ' + String((e as Error).message).slice(0, 160));
      this.save(s => { Object.assign(s.eye, { at: now, came: `it did not work. ${reason(e)}`, fails, wait: fails >= 3 ? now + Math.max(6 * HOUR, s.eye.every * MIN) : 0 }); }); this.d.changed();
      if (fails === 3) { const t = `I could not keep an eye on your things three times in a row. ${reason(e)} I try again less often until it works.`; await this.tell('Keeping an eye does not work', [reason(e)], t, 'eye'); }
    }
  }

  // ---------- saying it

  /** phone: it came by itself, so the phones of the owner are told too. On the Home screen always. In the chosen chat only while the owner is alone there. */
  private async tell(title: string, lines: string[], text: string, phone?: 'summary' | 'eye') {
    await this.core.parts.channels?.speak('home:pc', text);
    this.d.send('checkins', { title, lines: lines.slice(0, 4).map(l => line(l, 300)), more: Math.max(0, lines.length - 4) });
    if (phone) try { this.core.parts.phones?.say(phone, title, lines); } catch (e) { log('checkins', 'the phones were not told: ' + String((e as Error).message).slice(0, 160)); }
    const { space } = this.state; if (!space) return;
    const said = (await this.core.parts.channels?.private?.(space)) === true && (await this.core.parts.channels.speak(space, text)) === true;
    this.save(s => { s.held = said ? 0 : this.now(); }); this.d.changed();
  }
  async briefNow(late = 0, phone?: 'summary'): Promise<string> { const t = await this.brief(late); await this.tell('Your summary is here', t.split('\n\n').slice(1).filter(p => p !== CREDIT).map(p => p.split('\n').slice(0, 2).join(' ')), t, phone); return t; }

  async tick() {
    const now = this.now(), { brief: b, eye: e } = this.state, jobs: Promise<unknown>[] = [];
    if (b.on) {
      const due = dueBrief(b, now, this.zone());
      // Marked before it is said, so that a restart in between does not say it twice.
      if (due) { this.save(s => { s.brief.day = due.day; if (due.skip) s.brief.came = 'the last one was left out, because Atlas was not running'; }); this.d.changed(); if (!due.skip) jobs.push(this.briefNow(due.late, 'summary')); }
    }
    if (e.on && e.list.length && !this.looking && within(e.from, e.to, now, this.zone()) && (now - e.at >= e.every * MIN || now < e.at) && now >= e.wait && (now >= this.retry || this.retry - now > AGAIN)) jobs.push(this.lookQuietly());
    for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected' && !this.halt.signal.aborted) log('checkins', 'something did not work: ' + String((r.reason as Error)?.message).slice(0, 160));
  }
  start() {
    const old = this.state.eye.job; if (old) { this.save(s => { s.eye.job = ''; }); this.core.jobs.stopJob(old).catch(() => {}); }
    this.timer = setInterval(() => { this.tick().catch(e => log('checkins', 'a look at the clock did not work: ' + String((e as Error).message).slice(0, 160))); }, 30_000); this.timer.unref();
  }
  /** The question to the model holds private things, so it does not stay behind in the database. */
  async stop() { if (this.timer) clearInterval(this.timer); this.halt.abort(); const id = this.state.eye.job; if (id) await this.core.jobs.stopJob(id).catch(() => {}); await Promise.allSettled([this.briefing, this.looking]); }

  // ---------- what the owner sets

  busy() { return !!this.briefing || !!this.looking; }
  view() {
    const s = this.state, { brief: b, eye: e } = s, g = this.core.parts.channels?.rooms?.() ?? [], cards = this.brains();
    return { now: this.now(), quiet: quietHours(this.core.store), space: s.space, held: s.held, rooms: g.filter((r: any) => !r.shared && !r.open).map((r: any) => ({ space: r.space.slice(0, 80), name: r.name })),
      brief: { on: b.on, at: sayClock(b.minute).padStart(5, '0'), days: b.days, also: b.also && { at: sayClock(b.also.minute).padStart(5, '0'), days: b.also.days }, name: b.name, last: b.at, came: b.came, busy: !!this.briefing, text: this.last, parts: SECTIONS.map(x => ({ id: x.id, name: x.name, on: !b.off.includes(x.id), ready: this.ready(x.id), missing: x.missing, link: x.link })) },
      eye: { on: e.on, every: e.every, from: e.from, to: e.to, list: e.list, last: e.at, came: e.came, wait: e.wait > this.now() ? e.wait : 0, waits: e.on ? this.waits : '', busy: !!this.looking, most: MOST_ITEMS, choices: EVERY, brainId: e.brainId, brains: cards.map(x => ({ id: x.row.id, name: x.row.name, here: this.here(x), online: !this.here(x) && leaves(x) })) } };
  }
  setBrief(v: any) { const now = this.now(), zone = this.zone(), n = setBrief(this.state.brief, v, now, zone); this.save(s => { s.brief = n; }); this.d.changed(); }
  setEye(v: any) {
    const e = setEye(this.state.eye, v);
    if (v?.brainId !== undefined) {
      const b = v.brainId === '' ? null : this.brains().find(x => x.row.id === v.brainId); if (b === undefined) throw new HomeError(400, 'Choose a model from the list.');
      if (b && !this.here(b) && v.sent !== true) throw new HomeError(400, 'That model does not run on this PC. Say first that what Atlas sees may be sent there.');
      e.brainId = b?.row.id ?? ''; e.away = b && !this.here(b) ? site(b) : ''; e.seen = '';
    }
    this.save(s => { s.eye = { ...e, list: s.eye.list, job: s.eye.job }; }); this.retry = 0; this.waits = ''; this.d.changed();
  }
  /** The quiet hours of all of Atlas (quiet.ts). They are set beside what comes by itself. */
  setQuiet(v: unknown) { setQuiet(this.core.store, v); this.core.parts.phones?.wake(); this.d.changed(); }
  add(text: unknown) { const l = addItem(this.state.eye.list, text); this.save(s => { s.eye.list = l; }); this.d.changed(); return l.at(-1)!; }
  remove(id: string): boolean {
    const l = this.state.eye.list, left = l.filter(i => i.id !== id); if (left.length === l.length) return false;
    this.save(s => { s.eye.list = left; }); this.core.store.scrub(); this.d.changed(); return true;
  }
  async setSpace(v: unknown) {
    if (typeof v !== 'string' || v.length > 300) throw new HomeError(400, 'Choose a chat.');
    if (v && (await this.core.parts.channels?.private?.(v.slice(0, 80))) !== true) throw new HomeError(400, 'That chat is not private. It has to be encrypted, with nobody in it but you and Atlas.');
    this.save(s => { s.space = v.slice(0, 80); s.held = 0; }); this.d.changed();
  }

  // ---------- .brief and .eye

  async command(name: string, rest: string, a: Asker): Promise<string> {
    const H = this.home; await H.mineOnly(a);
    // Somebody may have joined the room while this was put together.
    const later = (note: string, work: () => Promise<string>): Promise<string> => H.later(a, note, async () => { const t = await work(); await H.mineOnly(a); return t; });
    const spot = async () => { await this.setSpace(a.space.startsWith('home:') ? '' : a.space); return a.space.startsWith('home:') ? 'I say it on the Home screen only.' : 'I say it here too from now on, as long as only you and I are in this chat.'; }, s = this.state, r = rest.trim();
    if (name === 'brief') {
      const m = /^(?:on )?(?:at )?(\d[\d:. apm]*?)(?: (?:every|each|on) ?(day|weekdays?|weekends?)| (weekdays|weekends|daily))?$/i.exec(r);
      if (!r || /^now$/i.test(r)) return later('Putting it together...', () => this.brief());
      if (/^off$/i.test(r)) { this.setBrief({ on: false }); return 'No more summaries by themselves. .brief still gives you one.'; }
      if (/^here$/i.test(r)) return spot();
      if (!m && !/^on$/i.test(r)) return BRIEF_HELP;
      const minute = m ? readClock(m[1]) : s.brief.minute, d = (m?.[2] ?? m?.[3] ?? '').toLowerCase(), days = /^weekd/.test(d) ? [1, 2, 3, 4, 5] : /^weeke/.test(d) ? [0, 6] : d ? [0, 1, 2, 3, 4, 5, 6] : s.brief.days;
      this.setBrief({ on: true, at: sayClock(minute).padStart(5, '0'), days, ...(m ? { also: null } : {}) });
      const missing = SECTIONS.filter(x => !this.ready(x.id)).length;
      const also = this.state.brief.also, other = also && days.some(x => also.days.includes(x)) ? `, and at ${sayClock(also.minute)}${also.days.join() === '0,6' ? ' at the weekend' : ' on some of them'}` : '';
      return `Your summary comes at ${sayClock(minute)}${days.length === 7 ? ' every day' : days.join() === '1,2,3,4,5' ? ' on weekdays' : days.join() === '0,6' ? ' on weekends' : ' on the days you chose'}${other}. ${settled(minute, this.now(), this.zone()) === today(this.now(), this.zone()) ? 'The first one comes tomorrow or later, and .brief gives you one now.' : '.brief gives you one now.'}${missing ? ' What belongs in it, and what is not set up yet, stands on the Home screen, under Abilities.' : ''}`;
    }
    const list = () => (this.state.eye.list.length ? ['I keep an eye on:', ...this.state.eye.list.map((i, n) => `${n + 1}. ${i.text}`)].join('\n') : 'I keep an eye on nothing yet. For example: .eye add tell me if rain is coming while the washing is out'), often = (n: number) => (n < 60 ? `${n} minutes` : n === 60 ? 'hour' : `${n / 60} hours`);
    const add = /^add ([\s\S]+)$/i.exec(r), gone = /^(?:remove|delete|done) #?(\d{1,2})$/i.exec(r);
    if (!r || /^list$/i.test(r)) return `${list()}\n\n${s.eye.on ? `I look every ${often(s.eye.every)}, from ${s.eye.from}:00 to ${s.eye.to}:00.` : 'It is off. .eye on starts it.'}`;
    if (add) { this.add(add[1]); return `${list()}${s.eye.on ? '' : '\n\nIt is off. .eye on starts it.'}`; }
    if (gone) { const i = s.eye.list[Number(gone[1]) - 1]; if (!i) throw new HomeError(404, `There is no number ${gone[1]}. Send .eye for the list.`); this.remove(i.id); return `Taken off the list: ${i.text}`; }
    if (/^on$/i.test(r)) { this.setEye({ on: true }); let why = ''; try { this.brain(); } catch (e) { why = ` But: ${(e as Error).message}`; } return s.eye.list.length ? `I look every ${often(s.eye.every)}, from ${s.eye.from}:00 to ${s.eye.to}:00, and only speak up when there is something.${why}` : `It is on, and the list is still empty. For example: .eye add tell me if anyone writes about the boiler${why}`; }
    if (/^off$/i.test(r)) { this.setEye({ on: false }); return 'I do not look by myself any more. Your list stays.'; }
    if (/^here$/i.test(r)) return spot();
    if (/^now$/i.test(r)) { if (!s.eye.list.length) return list(); return later('Having a look...', async () => { try { return (await this.look(true)) || 'I looked, and there is nothing new to tell.'; } catch (e) { if (e instanceof NotNow) return e.message; throw e; } }); }
    return EYE_HELP;
  }
}
export const BRIEF_HELP = ['Your summary of the day', '.brief - one now', '.brief at 7:30 - every day at that time, by itself. .brief at 7:30 weekdays works too', '.brief off and .brief on', '.brief here - say it in this chat too', 'The weather, your calendar, reminders, parcels, unread email, news of your searches, and what I found when I checked myself. You choose on the Home screen, under Abilities.', 'No model takes part. For the owner alone: on the Home screen, or in an encrypted chat with just the two of us.'].join('\n');
export const EYE_HELP = ['Keeping an eye on things', '.eye - the list', '.eye add tell me if rain is coming while the washing is out', '.eye add tell me if anyone writes about the boiler', '.eye remove 2', '.eye on and .eye off', '.eye now - look now', '.eye here - tell me in this chat too', 'Now and then a model compares your list with the weather, your calendar, reminders, parcels, the senders and subjects of unread email, and your searches. It can only tell you something, and never do anything.', 'For the owner alone: on the Home screen, or in an encrypted chat with just the two of us.'].join('\n');

const live = new Map<Core, Checkins>();
export const part: Part = {
  name: 'checkins',
  install(d) {
    const c = new Checkins(d), S = '([0-9a-f]{12})'; d.core.parts.checkins = c; live.set(d.core, c);
    const read = async (req: any) => { d.pin(req); const b = await d.readJson(req); if (!b || typeof b !== 'object' || Array.isArray(b)) throw d.fail(400, 'That could not be read.'); return b; };
    /** "Do it now" on the screen: the answer comes on the Home screen, and what went wrong is kept with it. */
    const quietly = (p: Promise<unknown>) => { p.catch(e => log('checkins', 'it did not work: ' + String((e as Error).message).slice(0, 160))); return c.view(); };
    Object.assign(d.routes, {
      'GET /api/home-checkins': () => c.view(),
      'POST /api/home-checkins/brief': async (req: any) => { c.setBrief(await read(req)); return c.view(); },
      'POST /api/home-checkins/eye': async (req: any) => { c.setEye(await read(req)); return c.view(); },
      'POST /api/home-checkins/chat': async (req: any) => { await c.setSpace((await read(req)).space); return c.view(); },
      'POST /api/home-checkins/quiet': async (req: any) => { c.setQuiet(await read(req)); return c.view(); },
      'POST /api/home-checkins/list': async (req: any) => { c.add((await read(req)).text); return c.view(); },
      [`DELETE /api/home-checkins/list/${S}`]: (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => { d.pin(req); if (!c.remove(m[1])) throw d.fail(404, 'That is not on the list any more.'); return c.view(); },
      'POST /api/home-checkins/brief/now': () => quietly(c.briefNow()),
      'POST /api/home-checkins/eye/now': async () => { try { return { said: await c.look(true), ...c.view() }; } catch (e) { if (e instanceof NotNow) throw d.fail(409, e.message); throw e; } },
    });
    d.core.parts.home.extend({
      commands: ['brief', 'eye'], run: (name, rest, a) => c.command(name, rest, a),
      // Everything that changes nothing: a summary, a look, and the list.
      safe: (name, rest) => (name === 'brief' ? /^(?:now)?$/i : /^(?:now|list)?$/i).test(rest.trim()),
      topics: { brief: BRIEF_HELP, eye: EYE_HELP },
      help: ['.brief - your summary of the day, and .brief at 7:30 for every morning, for the owner', '.eye - what I keep an eye on by myself, for the owner'],
      works: (_n, p, alone) => p.role === 'owner' && alone,
    });
    c.start();
  },
  state() { const c = [...live.values()].pop(); if (!c) return null; const v = c.state; return { brief: v.brief.on, briefAt: v.brief.at, eye: v.eye.on, eyeAt: v.eye.at, things: v.eye.list.length, busy: c.busy() }; },
  async stop() { for (const [core, c] of [...live]) if (core.jobs.closing) { live.delete(core); await c.stop(); } },
};
