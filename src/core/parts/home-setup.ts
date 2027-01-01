// The home assistant wizard: keeps the answers, and sets the plan up with what Home can do already. The questions and the plan are in
// home/setup.ts.
//
//   - The answers are private. They are in a table of their own and not in the settings, because those are written to the list of changes.
//     A model on this PC may see one answer that was given in own words and that code could not read (parts/home-setup-say.ts), and no
//     other model ever does. The state for the screens only says whether the wizard was done, and deleting them wipes them from the file.
//   - Everything that was made is known again by its id and a mark of how it was made. So a second time changes instead of doubling, and
//     what the person changed or took away by hand stays that way until the line of the plan itself changes.
import crypto from 'node:crypto';
import type { Part, PartDeps } from '../parts.ts';
import type { Checkins } from './checkins.ts';
import { ownSignIn, runsOnInternet } from '../brains/types.ts';
import { log } from '../log.ts';
import { plainWhen, type Reminder } from '../reminders.ts';
import { SECTIONS, type Section } from '../home/checkins.ts';
import { Memories } from '../home/memory.ts';
import { asRun } from '../home/routines.ts';
import { HomeError, readSearch, sayWords, type Kind, type Spec as Search } from '../home/search.ts';
import { checked, dayOf, MANY, NEEDS, nextOf, plan, QUESTIONS, questionsFor, starting, type Answers, type Item, type Ready, type Tweaks, type Value } from '../home/setup.ts';
import { settingsFrom } from '../home/voice.ts';
import { readReminder } from '../home/when.ts';
import { dayNo, fromDay, monthDays, onDay, sayRepeat, today, wall } from '../home/zone.ts';
import { installSay } from './home-setup-say.ts';

/** Something that was made. mark: how it looked then. once: it ends by itself, so that it is gone means nothing. */
type Thing = { id: string; mark: string; once?: true };
type Many = 'reminder' | 'eye' | 'memory' | 'search' | 'routine';
/** Settings that belong to other panels. Of these, `before` is remembered, so that they can be put back. */
type One = 'summary' | 'voice' | 'place' | 'watching';
/**
 * fp: the line of the plan it was made from. theirs: the person had just this already, so it is not Atlas's to take away.
 * left: taken back, but the person had changed it, so it stayed. kept: the answers were deleted since; no plan speaks about it any more.
 */
type Ref = { fp: string; left?: true; kept?: true } & ({ is: Many; things: Thing[]; theirs?: true } | { is: One; mark: string; before: Record<string, unknown> });
type State = { answers: Answers; tweaks: Tweaks; at: string; doneAt: number; made: Record<string, Ref> };
type Spec = { text: string; kind: 'remind' | 'ask'; dueAt: number; repeat: string; until?: number; times?: number; ahead?: string; once?: true };
export type Result = { id: string; ok: boolean; words: string };
export type Done = { results: Result[]; summary: string; view: View };
export type View = ReturnType<HomeSetup['view']>;
/** What the conversation may use (home-setup-say.ts). Like the routes, but without the PIN: whoever changes something asks for it first. */
export type SetupApi = { view(): View; answer(id: string, value: unknown): View; setAt(at: unknown): View; answers(): Answers; go(): Promise<Done> };

/** The ready-made routine that plans the dinners, and under which name it is noted here. */
const DINNERS = 'weekly meal plan', ROUTINE = 'meals-routine', INSIDE = new Set(['place', 'watching', ROUTINE]);
const PLACE = 'home:pc', WAIT = 25_000, STEP = 120;
const hash = (v: unknown) => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 24);
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const said = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'AM' : 'PM'}`;
const big = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (l: string[]) => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
const isTime = (v: unknown): v is string => typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
const repeatOn = (days: number[]) => (days.length === 7 ? 'daily' : days.join(',') === '1,2,3,4,5' ? 'weekdays' : days.length === 1 ? 'weekly' : `on:${days.join(',')}`);
const sayDays = (days: number[]) => big(sayRepeat(days.length === 1 ? `on:${days[0]}` : repeatOn(days)));
/** The person's own lines are known by their words, because their numbers move when one is taken out. */
const keyOf = (i: Item) => (/^(?:own|note|topic|buy|date)-\d+$/.test(i.id) ? `${i.id.split('-')[0]}:${hash(i.from === 'dates' ? [i.title, i.deed] : i.title)}` : i.id);
/** What of a reminder only changes when somebody changes it. In a short month the 31st is the 28th, so the last days are one. */
const markOf = (r: Pick<Reminder, 'text' | 'kind' | 'repeat' | 'dueAt'> & { paused?: boolean; until?: number | null; ahead?: string | null; forId?: string | null }, zone: string): string => {
  const w = wall(r.dueAt, zone), at = r.repeat === 'none' ? r.dueAt : /^(?:hours|minutes)/.test(r.repeat) ? 0 : [w.h, w.mi, /^week(?:ly|s:)/.test(r.repeat) ? w.wd : 0, /^month/.test(r.repeat) ? Math.min(w.d, 28) : 0, ...(r.repeat === 'months:12' ? [w.mo] : [])];
  return hash([r.text, r.kind, r.repeat, at, r.paused ?? false, r.until ?? null, r.ahead ?? null, r.forId ?? null]);
};
/** What other lines rest on goes after them. */
const last = (a: string, b: string) => Number(a === 'watching' || a === ROUTINE) - Number(b === 'watching' || b === ROUTINE);
const YOURS = 'You changed this yourself, so it stays as you have it.', GONE = 'You took this away, or its time has passed, so it was not made again.', LEFT = 'You changed this yourself, so it was not taken away.';

export class HomeSetup {
  private d: PartDeps; private memories: Memories; private going: Promise<Done> | null = null;
  constructor(d: PartDeps) {
    this.d = d; this.memories = new Memories({ store: d.core.store, now: () => this.now(), changed: d.changed });
    d.core.store.db.exec('CREATE TABLE IF NOT EXISTS home_setup (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT NOT NULL)');
  }

  // ---------- what is kept

  get state(): State {
    let s: any = null; try { s = JSON.parse(this.d.core.store.get<{ state: string }>('SELECT state FROM home_setup WHERE id = 1')?.state ?? 'null'); } catch { /* as if it was never begun */ }
    const out: State = { answers: {}, tweaks: {}, at: '', doneAt: 0, made: {}, ...s };
    // The first version had other questions, and a resting page after three of them.
    if (out.at && out.at !== 'plan' && !questionsFor(out.answers).some(q => q.id === out.at)) out.at = nextOf(out.answers) ?? 'plan';
    return out;
  }
  private save(change: (s: State) => void): void { const s = this.state; change(s); this.d.core.store.run('INSERT INTO home_setup (id, state) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state', JSON.stringify(s)); }
  private ref(key: string, r: Ref | null): void { this.save(s => { if (r) s.made[key] = r; else delete s.made[key]; }); }
  private get rem() { return this.d.core.parts.reminders; }
  private get checkins(): Checkins { return this.d.core.parts.checkins; }
  private now(): number { return this.rem.now(); }
  private zone(): string { return this.rem.zoneOf('owner'); }

  ready(): Ready {
    const { core } = this.d, { home, email, devices } = core.parts, runs = (b: any) => { try { core.catalog.allowBrain(b); return true; } catch { return false; } };
    return { internet: core.safety.reach() === 'internet', calendar: home.calendars.ready(), email: email?.ready() === true, search: home.search.ready('item'), devices: devices?.ready() === true,
      model: core.brains.list().some(b => b.caps.text && !b.pool && !ownSignIn(b) && b.place === 'this-pc' && !runsOnInternet(b) && !core.people.far?.(b) && runs(b)) };
  }
  view() {
    const s = this.state, ready = this.ready(), lines = plan(s.answers, s.tweaks, ready), asks = questionsFor(s.answers).map(q => q.id), works = (r?: Ref) => !!r && !r.left && !this.gone(r);
    return { questions: QUESTIONS, needs: NEEDS, answers: s.answers, starting: Object.fromEntries(QUESTIONS.map(q => [q.id, starting(q.id, s.answers)])) as Record<string, Value>, asks, at: s.at, day: { week: dayOf(lines, this.workday(s.answers)), free: dayOf(lines, 6) }, many: MANY, plan: lines.map(i => this.read1(i)), ready, doneAt: s.doneAt,
      made: Object.entries(s.made).filter(([k, r]) => !INSIDE.has(k) && !r.left && !this.gone(r)).length, running: lines.filter(i => works(s.made[keyOf(i)])).map(i => i.id), internet: ready.internet, counts: { done: asks.filter(id => id in s.answers).length, all: asks.length }, now: this.now() };
  }

  /** The day that stands for a normal weekday: Wednesday, when that is one of the working days. */
  private workday(a: Answers): number { const d = a.work?.days as number[] | undefined; return !d?.length || d.includes(3) ? 3 : d.find(n => n > 0 && n < 6) ?? d[0]; }

  /** A reminder in the person's own words, as Atlas reads it: seen in the plan, before anything is set up. */
  private read1(i: Item): Item {
    if (i.deed.do !== 'own') return i;
    try { const w = this.wanted(i.deed.text); return { ...i, title: big(w.text), said: w.words }; } catch (e) { return { ...i, trouble: (e as Error).message }; }
  }
  private wanted(text: string) {
    const zone = this.zone(), r = readReminder(text.replace(/^(?:please )?remind (?=(?:me|us)\b)/i, ''), this.now(), zone);
    const clock = (t: string) => t.replace(/\b\d\d:\d\d\b/g, x => said(minutes(x)));
    return { ...r, words: clock(r.repeat === 'none' ? `${plainWhen(r.dueAt, zone)}.` : `${big(sayRepeat(r.repeat))}, next on ${plainWhen(r.dueAt, zone)}.`) };
  }

  // ---------- answers

  answer(id: string, value: unknown): View {
    if (!QUESTIONS.some(q => q.id === id)) throw new HomeError(404, 'That question does not exist.');
    const v = value === null ? null : checked(id, value, this.state.answers);
    this.save(s => {
      const before = s.answers, ready = this.ready(); s.answers = { ...before, [id]: v };
      // A time that was moved in the plan gives way when the answer it comes from is a new one. What is not in the plan any more starts afresh.
      const old = new Map(plan(before, {}, ready).map(i => [keyOf(i), i])), tweaks: Tweaks = {};
      for (const i of plan(s.answers, {}, ready)) {
        const o = old.get(keyOf(i)), t = o && s.tweaks[o.id]; if (!o || !t) continue;
        const { at, days, ...rest } = t; tweaks[i.id] = { ...rest, ...(at && o.at === i.at ? { at } : {}), ...(days && hash(o.days) === hash(i.days) ? { days } : {}) };
      }
      s.tweaks = tweaks;
      s.at = nextOf(s.answers) ?? 'plan';
    });
    this.d.changed(); return this.view();
  }
  setAt(at: unknown): View {
    if (typeof at !== 'string' || !(at === '' || at === 'plan' || questionsFor(this.state.answers).some(q => q.id === at))) throw new HomeError(400, 'That question does not exist.');
    this.save(s => { s.at = at; }); this.d.changed(); return this.view();
  }
  /** Changes one line of the plan. */
  item(b: any): View {
    const i = this.view().plan.find(x => x.id === b.id); if (!i) throw new HomeError(404, 'That is not in the plan any more.');
    if (b.on === undefined && b.at === undefined && b.days === undefined) throw new HomeError(400, 'Nothing to change.');
    if (b.on !== undefined && typeof b.on !== 'boolean') throw new HomeError(400, 'Yes or no is needed.');
    if (b.at !== undefined && (!i.at || !isTime(b.at))) throw new HomeError(400, i.at ? 'Choose a time.' : 'This has no time to change.');
    if (b.days !== undefined && (!i.days || !Array.isArray(b.days) || !b.days.length || b.days.length > 7 || !b.days.every((n: unknown) => Number.isInteger(n) && (n as number) >= 0 && (n as number) <= 6))) throw new HomeError(400, i.days ? 'Choose at least one day.' : 'This has no days to change.');
    this.save(s => {
      s.tweaks[i.id] = { ...s.tweaks[i.id], ...(b.on === undefined ? {} : { on: b.on }), ...(b.at === undefined ? {} : { at: b.at }), ...(b.days === undefined ? {} : { days: [0, 1, 2, 3, 4, 5, 6].filter(n => b.days.includes(n)) }) };
      // Turned on here once more: then it is made again, also when it had been taken away by hand.
      const r = s.made[keyOf(i)]; if (b.on === true && !i.on && r) r.fp = '';
    });
    this.d.changed(); return this.view();
  }
  /** The answers are gone, from the file as well. Of what was set up only its ids stay, so that it can still be taken back and is never made twice. */
  async forget(): Promise<View> {
    await this.settled();
    this.save(s => { Object.assign(s, { answers: {}, tweaks: {}, at: '' }); for (const r of Object.values(s.made)) Object.assign(r, { fp: '', kept: true }); });
    this.tidy(); this.save(s => { if (!Object.keys(s.made).length) s.doneAt = 0; }); this.d.core.store.scrub(); this.d.changed(); return this.view();
  }
  /** Without the answers, nothing is remembered about things that are not there any more, or not as they were made. */
  tidy(): void {
    let some = false;
    for (const [k, r] of Object.entries(this.state.made)) {
      if (!r.kept || !(this.gone(r) || this.byHand(r))) continue;
      const l = 'things' in r ? this.there(r.is) : null, left = 'things' in r ? r.things.filter(t => l!.get(t.id) === t.mark) : []; this.ref(k, left.length ? { ...r, things: left } as Ref : null); some = true;
    }
    if (some) this.d.core.store.scrub();
  }

  /** What the weather is in a town, before it is saved. */
  async town(v: unknown): Promise<{ name: string; now: string }> {
    const town = String(checked('place', { town: v }).town); if (!town) throw new HomeError(400, 'Type the name of a town.');
    let text: string; try { text = await this.d.core.parts.home.weather.say({ place: town, when: 'today' }); }
    catch (e) { throw (e as any)?.status === 404 ? new HomeError(404, `I know no place called "${town}". Add the state or the country, for example: Austin, Texas`) : e; }
    const now = /^Now: (.+)$/m.exec(text)?.[1]; return { name: /^Weather for (.+)$/m.exec(text)?.[1] ?? town, now: now ? `${big(now)} now` : /^(Today, .+)$/m.exec(text)?.[1] ?? '' };
  }

  // ---------- things there can be many of: reminders, lines of the list, and what is remembered

  private there(is: Many): Map<string, string> {
    if (is === 'reminder') return new Map(this.rem.open('owner').map((r: Reminder) => [r.id, markOf(r, r.zone)]));
    if (is === 'eye') return new Map(this.checkins.state.eye.list.map(i => [i.id, hash(i.text)]));
    if (is === 'search') return new Map(this.d.core.parts.home.finds.list('owner').map((s: any) => [s.id, hash([s.kind, sayWords(s.kind, s.spec), s.everyHours, s.paused])]));
    if (is === 'routine') {
      // A time for it that the person set, or changed, is a reason to leave it there.
      const meals = this.state.made.meals, now = this.there('reminder'), ours = new Set(meals && 'things' in meals ? meals.things.filter(t => now.get(t.id) === t.mark).map(t => t.id) : []);
      return new Map(this.routines().map(r => [r.id, hash([r.name, r.steps, r.who, r.on, r.times.filter((t: { id: string }) => !ours.has(t.id)).length])])); }
    return new Map(this.memories.of('owner').map(m => [m.id, hash(m.text)]));
  }
  private routines(): any[] { return (this.d.routes['GET /api/home-routines'] as unknown as (() => { routines: any[] }) | undefined)?.().routines ?? []; }
  private mine(key: string): Set<string> { const r = this.state.made[key]; return new Set(r && 'things' in r ? r.things.map(t => t.id) : []); }
  /** What the owner could type as well: routines are only made and deleted that way. */
  private async routine(rest: string): Promise<string> { const { core } = this.d; return core.parts.home.command('routine', rest, { person: core.people.get('owner')!, space: PLACE, solo: true, encrypted: true, wait: true, say: async () => {} }); }
  private async drop(is: Many, id: string): Promise<void> {
    if (is === 'reminder') this.rem.remove(id); else if (is === 'eye') this.checkins.remove(id); else if (is === 'search') this.d.core.parts.home.finds.remove(id);
    else if (is === 'routine') { const r = this.routines().find(x => x.id === id); if (r) await this.routine(`delete ${r.name}`); } else this.memories.remove('owner', id);
  }
  private gone(r: Ref): boolean { if (!('things' in r) || r.theirs) return false; const l = this.there(r.is); return !r.things.some(t => l.has(t.id)); }
  private byHand(r: Ref): boolean {
    if (!('things' in r)) return hash(this.read(r.is)) !== r.mark;
    const l = this.there(r.is); return r.things.some(t => (l.has(t.id) ? l.get(t.id) !== t.mark : !t.once));
  }
  /** Makes what a line of the plan stands for, or changes what was made before. made: whether anything was done. */
  private async make(key: string, is: Many, fp: string, wanted: () => { mark: string; once?: true; create: () => string | Promise<string> }[]): Promise<{ made: boolean; words?: string }> {
    const old = this.state.made[key], had = old && 'things' in old ? old : null;
    if (had && had.fp === fp) { if (this.gone(had)) return { made: false, words: GONE }; if (this.byHand(had)) return { made: false, words: YOURS }; if (!had.left) return { made: false }; }
    const now = this.there(is), mine = new Set(had?.things.map(t => t.id)), things: Thing[] = []; let theirs = false;
    try {
      for (const w of wanted()) {
        const same = [...now].filter(([id, mark]) => mark === w.mark && !things.some(t => t.id === id)), own = same.find(([id]) => mine.has(id));
        if (own) things.push({ id: own[0], mark: w.mark, ...(w.once ? { once: w.once } : {}) }); else if (same.length) theirs = true; else things.push({ id: await w.create(), mark: w.mark, ...(w.once ? { once: w.once } : {}) });
      }
    } catch (e) { for (const t of things) if (!mine.has(t.id)) await this.drop(is, t.id); throw e; }          // all of a line, or nothing of it
    this.ref(key, { is, fp, things, ...(theirs && !things.length ? { theirs: true } : {}) });
    // The old ones go last, so that nothing is lost when the new ones cannot be made.
    for (const t of had?.things ?? []) if (now.has(t.id) && !things.some(x => x.id === t.id)) await this.drop(is, t.id);
    return { made: true, ...(theirs && !things.length ? { words: 'You had this already, so nothing was added.' } : {}) };
  }

  // ---------- settings of other panels

  private read(is: One): Record<string, unknown> {
    const { store } = this.d.core;
    if (is === 'summary') { const b = this.checkins.state.brief; return { on: b.on, at: clock(b.minute), days: b.days, off: b.off, name: b.name, also: b.also && { at: clock(b.also.minute), days: b.also.days } }; }
    if (is === 'watching') { const e = this.checkins.state.eye; return { on: e.on, from: e.from, to: e.to }; }
    if (is === 'voice') { const v = settingsFrom(store.getSetting<unknown>('home.voice', null)); return { aloud: v.aloud, reminders: v.reminders }; }
    return { town: store.getSetting<{ town?: string }>('home.place', {})?.town ?? '' };
  }
  private write(is: One, v: Record<string, unknown>): void {
    if (is === 'summary') this.checkins.setBrief(v); else if (is === 'watching') this.checkins.setEye(v);
    else if (is === 'voice') this.quietly('home.voice', { ...settingsFrom(this.d.core.store.getSetting<unknown>('home.voice', null)), ...v });
    else this.quietly('home.place', { ...this.d.core.store.getSetting<object>('home.place', {}), town: v.town || undefined });
  }
  /** The list of changes says that this was changed, but not what somebody answered. */
  private quietly(key: string, value: unknown): void {
    const { store } = this.d.core, last = () => store.get<{ id: number }>('SELECT MAX(id) AS id FROM change_log')?.id ?? 0, from = last();
    store.setSetting(key, value); store.run('UPDATE change_log SET before = NULL, after = NULL WHERE id > ? AND what = ?', from, `setting ${key}`);
  }
  private put(key: string, is: One, fp: string, v: Record<string, unknown>): { made: boolean; words?: string } {
    const old = this.state.made[key], had = old && !('things' in old) ? old : null, now = this.read(is);
    if (had && had.fp === fp) { if (this.byHand(had)) return { made: false, words: YOURS }; if (!had.left) return { made: false }; }
    this.write(is, v); this.ref(key, { is, fp, mark: hash(this.read(is)), before: had?.before ?? now }); return { made: true };
  }

  /** Takes back what one line made. What the person changed by hand stays. Gives back what there is to say. */
  private async takeBack(key: string): Promise<string> {
    const r = this.state.made[key]; if (!r) return '';
    if (!('things' in r)) {
      // Somebody who has lines of their own on the list by now still wants them looked after.
      if (key === 'watching' && this.checkins.state.eye.list.some(i => !(r.before.list as string[]).includes(i.id))) { this.ref(key, null); return ''; }
      if (this.byHand(r)) { this.ref(key, { ...r, left: true }); return LEFT; }
      this.write(r.is, { ...(r.is === 'summary' ? { name: '', also: null } : {}), ...r.before }); this.ref(key, null); return 'Put back as it was before.';
    }
    const l = this.there(r.is), stay = r.things.filter(t => l.has(t.id) && l.get(t.id) !== t.mark), go = r.things.filter(t => l.get(t.id) === t.mark);
    for (const t of go) await this.drop(r.is, t.id);
    this.ref(key, stay.length ? { ...r, things: stay, left: true } : null); return stay.length ? LEFT : go.length ? 'Taken away.' : '';
  }

  // ---------- setting the plan up

  /** The next moment, in the time of the owner, that it is this late on one of these days. */
  private next(minute: number, days: number[]): number {
    const zone = this.zone(), now = this.now(), t = today(now, zone);
    for (let n = t; ; n++) { const at = onDay(n, minute, zone); if (at > now && days.includes(fromDay(n).wd)) return at; }
  }
  /** Each month on a day. Reminders count from the day of the first one, so that is a month that has the day; a shorter month before it gets one of its own. */
  private monthly(day: number, minute: number): { dueAt: number; repeat: string; once?: true }[] {
    const zone = this.zone(), now = this.now(), w = wall(now, zone), out: { dueAt: number; repeat: string; once?: true }[] = [];
    for (let k = 0; ; k++) {
      const y = w.y + Math.floor((w.mo + k) / 12), mo = (w.mo + k) % 12, has = monthDays(y, mo), dueAt = onDay(dayNo(y, mo, Math.min(day, has)), minute, zone); if (dueAt <= now) continue;
      if (has >= day) return [...out, { dueAt, repeat: 'monthly' }]; out.push({ dueAt, repeat: 'none', once: true });
    }
  }
  /** Every year on a day, with a word three days ahead. A year without it (February 29), or one in which those three days have begun, gets one of its own. */
  private yearly(month: number, day: number, minute: number): Pick<Spec, 'dueAt' | 'repeat' | 'ahead' | 'once'>[] {
    const zone = this.zone(), now = this.now(), out: Pick<Spec, 'dueAt' | 'repeat' | 'ahead' | 'once'>[] = [];
    for (let { y } = wall(now, zone); ; y++) {
      const has = monthDays(y, month - 1), n = dayNo(y, month - 1, Math.min(day, has)), dueAt = onDay(n, minute, zone), early = onDay(n - 3, minute, zone) > now; if (dueAt <= now) continue;
      if (has >= day && early) return [...out, { dueAt, repeat: 'months:12', ahead: 'days:3' }]; out.push({ dueAt, repeat: 'none', ...(early ? { ahead: 'days:3' } : {}), once: true });
    }
  }
  /** When it comes, in words: with the other time on other days, when there is one. */
  private sayWhen(i: Item, times = [minutes(i.at!)]): string { const also = this.also(i); return `${sayDays(i.days ?? [0, 1, 2, 3, 4, 5, 6])} at ${list(times.map(said))}${also ? `, and ${sayDays(also.days).replace(/^E/, 'e')} at ${said(minutes(also.at))}` : ''}.`; }
  /** The other time, without the days that have the first one by now. */
  private also(i: Item): { at: string; days: number[] } | null { const days = i.also?.days.filter(n => !i.days?.includes(n)) ?? []; return days.length ? { at: i.also!.at, days } : null; }
  private specs(i: Item): { l: Spec[]; words: string } {
    const { deed } = i;
    if (deed.do === 'own') { const { words, ...r } = this.wanted(deed.text); return { l: [{ ...r, kind: 'remind' }], words }; }
    if (deed.do === 'birthday') return { l: this.yearly(deed.month, deed.day, 540).map(x => ({ ...x, text: i.title, kind: 'remind' })), words: 'Every year on that day at 9:00 AM, and three days before.' };
    if (deed.do === 'meals') return this.dinners(i, deed.people);
    if (deed.do !== 'timed') throw new Error('not a reminder');
    const kind = deed.text.startsWith('.') ? 'ask' as const : 'remind' as const, at = minutes(i.at!), base = { text: deed.text, kind };
    if (deed.monthday) return { l: this.monthly(deed.monthday, at).map(x => ({ ...base, ...x })), words: `Every month on day ${deed.monthday} at ${said(at)}.${deed.monthday > 28 ? ' In a shorter month on its last day.' : ''}` };
    // Reminders cannot rest at night, so this is one for each time of the day.
    const days = i.days ?? [0, 1, 2, 3, 4, 5, 6], times = [at]; if (deed.hours) for (let m = at + STEP; m <= deed.hours[1] * 60; m += STEP) times.push(m);
    if (deed.weeks) { const repeat = `weeks:${deed.weeks}`, dueAt = this.next(at, days.slice(0, 1)); return { l: [{ ...base, dueAt, repeat }], words: `${big(sayRepeat(repeat))} at ${said(at)}, next on ${plainWhen(dueAt, this.zone()).replace(/ at .*$/, '')}.` }; }
    return { l: [...times.map(m => ({ ...base, dueAt: this.next(m, days), repeat: repeatOn(days) })), ...this.other(i, base)], words: this.sayWhen(i, times) };
  }
  private other(i: Item, base: { text: string; kind: 'remind' | 'ask' }): Spec[] { const a = this.also(i); return a ? [{ ...base, dueAt: this.next(minutes(a.at), a.days), repeat: repeatOn(a.days) }] : []; }
  /** Runs the routine for the dinners, which stands there by now. */
  private dinners(i: Item, people: number): { l: Spec[]; words: string } {
    const r = this.routines().find(x => x.name.toLowerCase() === DINNERS), days = i.days ?? [0]; if (!r) throw new HomeError(409, 'The routine for the dinners could not be saved. Add "weekly meal plan" on the Home screen, under Abilities.');
    if (!r.on) throw new HomeError(409, `Your routine "${r.name}" is switched off. Turn it on on the Home screen, under Abilities.`);
    if (r.blanks.some((b: string) => b !== 'people')) throw new HomeError(409, `Your routine "${r.name}" asks for other words, so give it a time yourself on the Home screen, under Abilities.`);
    const base = { text: asRun(r.name, r.blanks.length ? { people: String(people) } : {}), kind: 'ask' as const }; return { l: [{ ...base, dueAt: this.next(minutes(i.at!), days), repeat: repeatOn(days) }, ...this.other(i, base)], words: this.sayWhen(i) };
  }
  /** The ready-made routine, unless the person has one of this name. */
  private async cook(): Promise<void> {
    const x = (this.d.routes['GET /api/home-routines'] as unknown as () => { examples: { id: string; steps: string }[] })().examples.find(e => e.id === 'meals')!, mine = this.mine(ROUTINE), had = this.routines().find(r => r.name.toLowerCase() === DINNERS); if (had && !mine.has(had.id)) return;
    // It was deleted by hand, and now the line of the plan is another one.
    if (!had) this.ref(ROUTINE, null);
    await this.make(ROUTINE, 'routine', hash(x.steps), () => [{ mark: hash([DINNERS, x.steps, 'me', true, 0]), create: async () => { const words = await this.routine(`new ${DINNERS}: ${x.steps}`), made = this.routines().find(r => r.name.toLowerCase() === DINNERS); if (!made) throw new HomeError(409, words); return made.id; } }]);
  }
  /** A search that is kept, as with .watch: the same words are never looked for twice. */
  private async buy(key: string, fp: string, text: string): Promise<{ made: boolean; words?: string }> {
    const { home } = this.d.core.parts, { finds } = home; if (/https?:\/\//i.test(text)) throw new HomeError(400, 'This is the address of a page. Send Atlas .watch and the address on the Home screen, and it watches the price there.');
    const car = /^cars?\s+/i.exec(text), kind: Kind = car ? 'car' : 'item', spec: Search = readSearch(kind, car ? text.slice(car[0].length) : text.replace(/^(?:for|add)\s+/i, ''), this.d.core.store.getSetting('home.place', {}));
    if (!home.search.can(kind)) throw new HomeError(409, 'There is no key yet for a service that looks for cars. You add one on the Home screen, under Searches.');
    return this.make(key, 'search', fp, () => { const words = sayWords(kind, spec), had = finds.list('owner').find((s: any) => s.kind === kind && sayWords(kind, s.spec) === words); return [{ mark: had ? this.there('search').get(had.id)! : hash([kind, words, kind === 'car' ? finds.carEvery() : 12, false]), create: () => { const { id } = finds.add('owner', kind, spec, { space: PLACE }); finds.run(id).catch(() => { /* kept with the search, and shown */ }); return id; } }]; });
  }
  private summaryWords(i: Item, off: Section[]): string {
    const C = this.checkins, later = SECTIONS.filter(s => s.id !== 'self' && !off.includes(s.id) && (!C.ready(s.id) || (s.id === 'weather' && !this.ready().internet))).map(s => s.name.toLowerCase());
    return `${this.sayWhen(i)}${later.length ? ` ${later.length === 1 ? 'This comes with it once it is set up' : 'These come with it once they are set up'}: ${list(later)}.` : ''}`;
  }
  private async apply(i: Item): Promise<{ made: boolean; words: string }> {
    const { deed } = i, key = keyOf(i), fp = hash([i.at ?? '', i.days ?? [], deed, ...(i.also ? [i.also] : [])]), say = (r: { made: boolean; words?: string }, words: string) => ({ made: r.made, words: r.words ?? words });
    switch (deed.do) {
      case 'summary': {
        const also = this.also(i), was = this.read('summary').off as Section[], off: Section[] = [...deed.off, ...(was.includes('self') ? ['self' as const] : [])];
        return say(this.put(key, 'summary', fp, { on: true, at: i.at, days: [...i.days!, ...(also?.days ?? [])], off, name: deed.name.slice(0, 60), also }), this.summaryWords(i, deed.off));
      }
      case 'timed': case 'own': case 'birthday': case 'meals': {
        if (deed.do === 'meals' && this.state.made[key]?.fp !== fp) await this.cook();
        let words = deed.do === 'own' || deed.do === 'meals' ? 'It is set up already.' : this.specs(i).words;
        const zone = this.zone(), r = await this.make(key, 'reminder', fp, () => { const s = this.specs(i); words = s.words; return s.l.map(({ once, ...x }) => ({ mark: markOf(x, zone), ...(once ? { once } : {}), create: () => this.rem.create('owner', { ...x, zone, space: PLACE }).id })); });
        return say(r, words);
      }
      case 'buy': return say(await this.buy(key, fp, deed.text), 'Atlas keeps looking, and tells you when it turns up or gets cheaper.');
      case 'eye': return say(await this.make(key, 'eye', fp, () => [{ mark: hash(deed.text), create: () => this.checkins.add(deed.text).id }]), 'Atlas looks now and then during the day, and tells you.');
      case 'memory': return say(await this.make(key, 'memory', fp, () => [{ mark: hash(deed.text), create: () => this.memories.add('owner', deed.text, { space: 'dashboard', how: 'typed' }).made.id }]), 'Atlas remembers this until you delete it.');
      case 'voice': return say(this.put(key, 'voice', fp, { aloud: deed.aloud, reminders: deed.reminders }), deed.aloud ? 'Atlas says its answers and reminders aloud.' : deed.reminders ? 'Atlas says your reminders aloud.' : 'Atlas only writes.');
      case 'link': return { made: false, words: 'Your Home Assistant is connected. Ask Atlas to turn a light on.' };
    }
  }
  /** Looks by itself from when the day begins. One that was on already keeps its hours. */
  private watch(answers: Answers, anew: boolean): void {
    const old = this.state.made.watching, had = old && !('things' in old) ? old : null, now = this.read('watching'); if (now.on && !had) return;
    const from = Number(String(answers.morning?.at ?? '08:00').slice(0, 2)), bed = answers.night?.at ? Number(String(answers.night.at).slice(0, 2)) : -1, usual = from < 19 ? 21 : (from + 13) % 24 + 1;
    // Quiet from the hour the person goes to bed. After midnight that is midnight.
    const to = bed < 0 || bed === from ? usual : bed < 5 && from < 19 ? 24 : bed || 24, hours = { from, to }, fp = hash(hours), moved = !!had && !had.kept && this.byHand(had);
    // Turned off by hand, it stays off until there is something new to look for.
    if (had && !anew && (moved || had.fp === fp)) return;
    const mine = new Set(Object.values(this.state.made).flatMap(r => ('things' in r ? r.things.map(t => t.id) : []))), list = this.checkins.state.eye.list.map(i => i.id).filter(id => !mine.has(id));
    this.write('watching', moved ? { on: true } : { on: true, ...hours }); this.ref('watching', { is: 'watching', fp, mark: hash(this.read('watching')), before: had?.before ?? { ...now, list } });
  }

  /** Sets the plan up. Pressed twice at once it is done once. */
  go(): Promise<Done> { return (this.going ??= this.goNow().finally(() => { this.going = null; })); }
  /** What takes things back waits until they were all made. */
  private async settled(): Promise<void> { try { await this.going; } catch { /* said to the one who pressed it */ } }
  private async goNow(): Promise<Done> {
    const s = this.state, items = plan(s.answers, s.tweaks, this.ready()), town = String(s.answers.place?.town ?? ''), results: Result[] = [], wanted = new Set<string>(); let brief = false, moved = false, looks = false, anew = false;
    if (!items.some(i => i.on) && !Object.keys(s.made).length) throw new HomeError(400, 'There is nothing in the plan yet. Answer a question first.');
    const well = async <T>(id: string, work: () => T | Promise<T>): Promise<T | null> => {
      try { return await work(); } catch (e) {
        // What went wrong may hold the person's own words, so only its kind is written down.
        const known = Number((e as any)?.status) > 0; if (!known) log('home-setup', `a line could not be set up (${(e as Error)?.name ?? 'unknown'})`);
        if (id) results.push({ id, ok: false, words: known ? (e as Error).message : 'Something went wrong on my side. Try it once more.' }); return null;
      }
    };
    // First of all, because the summary and keeping an eye read the weather of the saved town.
    if (town) { wanted.add('place'); moved = (await well('', () => this.put('place', 'place', hash(town), { town })))?.made === true; }
    for (const i of items) {
      const key = keyOf(i); if (!i.on) { if (i.id !== key && wanted.has(key)) continue; const words = await well(i.id, () => this.takeBack(key)); if (words) results.push({ id: i.id, ok: words !== LEFT, words }); continue; }
      wanted.add(key); if (i.deed.do === 'meals') wanted.add(ROUTINE);
      if (i.trouble) { results.push({ id: i.id, ok: false, words: `${i.trouble.replace(/[.]$/, '')}.` }); continue; }
      if (i.needs) { results.push({ id: i.id, ok: false, words: `${NEEDS[i.needs].words}. It was not set up yet.` }); continue; }
      const r = await well(i.id, () => this.apply(i)); if (!r) continue;
      results.push({ id: i.id, ok: true, words: r.words }); if (i.deed.do === 'summary') brief = r.made || (r.words !== YOURS && (moved || !!this.checkins.state.brief.came));
      if (i.deed.do === 'eye') { looks = true; anew ||= r.made; }
    }
    if (looks) { wanted.add('watching'); await well('', () => this.watch(s.answers, anew)); }
    // What no answer speaks about any more. After the answers were deleted, that is no reason to take something away.
    const over = Object.entries(this.state.made).filter(([k, r]) => !wanted.has(k) && !r.kept && !r.left && !(k === 'watching' && items.some(i => i.on && i.deed.do === 'eye'))).map(([k]) => k);
    for (const k of over.sort(last)) await well('', () => this.takeBack(k));
    this.save(x => { x.doneAt = this.now(); x.at = ''; }); this.d.changed();
    return { results, summary: brief ? await this.first() : '', view: this.view() };
  }
  /** The first summary, right away. It is an extra one: the one of the day still comes at its time. A slow mailbox is not waited for; then it comes in the chat. */
  private async first(): Promise<string> {
    let t: NodeJS.Timeout | undefined;
    const it = this.checkins.briefNow().catch((e: unknown) => { log('home-setup', `the first summary could not be made (${(e as Error)?.name ?? 'unknown'})`); return ''; });
    try { return await Promise.race([it, new Promise<string>(r => { t = setTimeout(() => r(''), WAIT); t.unref(); })]); } finally { clearTimeout(t); }
  }
  /** Takes everything back that the wizard made. The answers stay. */
  async undo(): Promise<View> {
    await this.settled(); for (const k of Object.keys(this.state.made).sort(last)) await this.takeBack(k);
    this.save(s => { s.doneAt = 0; s.at = Object.keys(s.answers).length ? 'plan' : ''; }); this.d.core.store.scrub(); this.d.changed(); return this.view();
  }
}

const live = new Map<PartDeps['core'], HomeSetup>();
export const part: Part = {
  name: 'homeSetup',
  install(d) {
    const s = new HomeSetup(d); d.core.parts.homeSetup = s; live.set(d.core, s); s.tidy();
    const read = async (req: any) => { const b = await d.readJson(req); if (!b || typeof b !== 'object' || Array.isArray(b)) throw d.fail(400, 'That could not be read.'); return b; };
    const change = async (req: any) => { d.pin(req); return read(req); };
    Object.assign(d.routes, {
      'GET /api/home-setup': () => { s.tidy(); return s.view(); },
      'POST /api/home-setup/answer': async (req: any) => { const b = await change(req); return s.answer(b.id, b.value); },
      'POST /api/home-setup/at': async (req: any) => s.setAt((await change(req)).at),
      'POST /api/home-setup/item': async (req: any) => s.item(await change(req)),
      'POST /api/home-setup/town': async (req: any, res: any) => {
        const { town } = await read(req); if (d.core.safety.reach() === 'internet') return s.town(town);
        // need: the screen offers to allow it right there.
        res.writeHead(409, { 'Content-Type': 'application/json', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error: `${NEEDS.internet.words}.`, need: 'internet' })); return undefined;
      },
      'POST /api/home-setup/internet': (req: any) => { d.pin(req); d.core.safety.set({ reach: 'internet' }); d.changed(); return s.view(); },
      'POST /api/home-setup/go': (req: any) => { d.pin(req); return s.go(); },
      'POST /api/home-setup/undo': (req: any) => { d.pin(req); return s.undo(); },
      'DELETE /api/home-setup': (req: any) => { d.pin(req); return s.forget(); },
    });
    const api: SetupApi = { view: () => s.view(), answer: (id, value) => s.answer(id, value), setAt: at => s.setAt(at), answers: () => s.state.answers, go: () => s.go() };
    installSay(d, api);
  },
  /** Only whether it was done. Not one answer goes to the screens this way. */
  state() { const s = [...live.values()].pop()?.state; return s ? { done: s.doneAt > 0, at: s.at } : null; },
  stop() { for (const core of [...live.keys()]) if (core.jobs.closing) live.delete(core); },
};
