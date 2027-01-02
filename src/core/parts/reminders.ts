// Reminders and scheduled requests: the clock that watches them, the owner's screen routes,
// and the tools that let a brain set, list and cancel a person's own reminders.
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import { mayPick } from '../brains/types.ts';
import type { ToolCtx } from '../tools/types.ts';
import { Reminders, MOST_TOLD, plainWhen, type Due, type Reminder, type Told } from '../reminders.ts';
import { turns, type Errand } from '../home/routines.ts';
import { goodZone, sayRepeat } from '../home/zone.ts';

export type DueNotice = { reminder: Reminder; late: boolean; dueAt: number; early?: boolean; answer?: string; /** what was private when it was asked is not private any more: nothing of it is said in the room */ held?: boolean };
type Delivered = Told & { answer?: string };
type Live = { core: Core; reminders: Reminders; stop(): void };

// One entry per running core (tests may run more than one in a process).
const live: Live[] = [];
const ID = '([0-9a-f]{12})';

function install(d: PartDeps) {
  const { core } = d;
  const reminders = new Reminders({ store: core.store });
  const listeners = new Set<(n: DueNotice) => void>();
  const delivered: Delivered[] = reminders.told();   // the last 50. They are kept when Atlas closes, without what a brain answered
  const forget = (gone: (x: Delivered) => boolean) => { for (let i = delivered.length - 1; i >= 0; i--) if (gone(delivered[i])) core.parts.phones?.unsaid(delivered.splice(i, 1)[0].id); };
  const asking = new Map<string, Due & { before?: string; alone?: Promise<boolean> }>();             // scheduled requests a brain is working on, by job

  const deliver = (due: Due, answer?: string, held = false) => {
    const r = due.reminder, more = { ...(due.early ? { early: true } : {}), ...(r.forId ? { forId: r.forId } : {}) };
    delivered.push({ id: r.id, userId: r.userId, kind: r.kind, text: r.text, space: r.space, late: due.late, dueAt: due.dueAt, at: reminders.now(), ...more, ...(answer === undefined ? {} : { answer }) });
    while (delivered.length > MOST_TOLD) delivered.shift();
    try { reminders.noteTold(delivered.at(-1)!); } catch { /* it is told all the same */ }
    for (const fn of listeners) { try { fn({ reminder: r, late: due.late, dueAt: due.dueAt, ...(due.early ? { early: true } : {}), ...(held ? { held } : {}), ...(answer === undefined ? {} : { answer }) }); } catch { /* one listener's trouble is not the others' */ } }
    try { core.parts.phones?.reminded({ reminder: r, late: due.late, dueAt: due.dueAt, early: due.early, answer }); } catch { /* the screens tell it */ }
    d.send('reminder', { id: r.id, userId: r.userId, text: r.text, late: due.late, dueAt: due.dueAt, kind: r.kind, space: r.space, done: r.done, ...more, ...(answer === undefined ? {} : { answer }) });
    d.changed();
  };

  /** The brain for a scheduled request: the one chosen when it was made, or else the first one this person may use. */
  const brainFor = (r: Reminder) => {
    const usable = core.brains.list().filter(b => b.caps.text && !b.pool && core.people.mayUse(r.userId, b));
    return usable.find(b => b.row.id === r.brainId) ?? usable.find(mayPick);      // one on the internet, or the owner's own plan, is only ever used when somebody chose it
  };
  /** For the owner, told in an app whose company can read along: the owner's own tools and what they find stay out of it. */
  const ownOpen = (r: Reminder) => core.people.isOwner(r.userId) && core.parts.channels?.open?.(r.space) === true;
  /** Is this a room with nobody but the owner in it? What a request of the owner's finds there may be private. */
  const alone = async (r: Reminder): Promise<boolean> => { try { return core.people.isOwner(r.userId) && await core.parts.channels?.private?.(r.space) === true; } catch { return false; } };
  const onDue = (due: Due) => {
    const r = due.reminder;
    if (r.kind !== 'ask') return deliver(due);
    // The owner turned scheduled work off in that room: it is said, and nothing runs.
    if (r.space && core.parts.rooms?.isOff('reminders', r.space)) return deliver(due, `This was not done. ${core.parts.rooms.offWords('reminders')}`);
    // A command such as ".events in Raleigh this weekend" is run by code. Everything else is for a brain.
    const home = core.parts.home?.scheduled?.(r);
    if (home) { home.then((t: string | Errand) => { if (typeof t !== 'string') toBrain(due, t); else if (t) deliver(due, t); }, () => deliver(due, 'This scheduled command did not work this time.')); return; }
    toBrain(due);
  };
  /** errand: a command that hands its work to a brain, such as a routine. It keeps every limit of a scheduled request. */
  const toBrain = (due: Due, errand?: Errand) => {
    const r = due.reminder, brain = brainFor(r);
    const first = errand?.before ? `${errand.before}\n\n` : '';
    if (!brain) return deliver(due, first + 'This scheduled request could not be answered, because there is no brain you may use right now that Atlas may choose by itself.');
    try {
      const job = core.jobs.submitText({ userId: r.userId, space: r.space, brainId: brain.row.id, messages: turns(errand ?? { words: r.text }), tools: ownOpen(r) ? ['look_up'] : true, later: true, heard: errand?.outside } as any);
      asking.set(job.id, { ...due, ...(errand?.before ? { before: errand.before } : {}), alone: alone(r) });
    } catch (e) { deliver(due, `${first}This scheduled request could not be answered: ${String((e as Error).message).slice(0, 300)}`); }
  };
  const onFinished = async (job: any) => {
    const due = asking.get(job.id); if (!due) return;
    asking.delete(job.id);
    const wrote = typeof job.partial === 'string' ? job.partial.trim() : '', said = wrote && job.result === 'ok' ? core.parts.home?.signed?.(job, wrote) ?? wrote : wrote;
    // Somebody came into the room while the answer was made: it stays on the Atlas screens.
    const held = await due.alone === true && !(await alone(due.reminder)); if (core.jobs.closing) return;
    deliver(due, (due.before ? `${due.before}\n\n` : '') + (job.result === 'ok' ? (said || 'The brain finished but wrote no answer.')
      : job.result === 'stopped' ? 'This scheduled request was stopped before it was answered.'
      : `This scheduled request could not be answered: ${String(job.detail || 'the brain had a problem').slice(0, 300)}`), held);
  };
  const ended = (job: any) => { onFinished(job).catch(() => {}); };
  core.jobs.on('finished', ended);
  // The time zone of each person who said one. Without it, times are the PC's own.
  const zones = (): Record<string, string> => { const z = core.store.getSetting<Record<string, string>>('reminders.zones', {}); return z && typeof z === 'object' && !Array.isArray(z) ? z : {}; };
  const zoneOf = (id: string): string => { const z = Object.hasOwn(zones(), id) ? zones()[id] : ''; return goodZone(z) ? z : ''; };
  const setZone = (id: string, zone: string) => { const { [id]: _, ...rest } = zones(); core.store.setSetting('reminders.zones', zone ? { ...rest, [id]: zone } : rest); };
  const onRemoved = (id: string) => { try { if (Object.hasOwn(zones(), id)) setZone(id, ''); reminders.removeFor(id); forget(x => x.userId === id || x.forId === id); } catch { /* nothing to remove */ } };
  core.people.on('removed', onRemoved);

  core.parts.reminders = {
    /** Hear about every reminder that comes due: fn({ reminder, late, dueAt, answer? }). Returns a function that stops listening. */
    onDue(fn: (n: DueNotice) => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    create: (userId: string, b: unknown) => { const r = reminders.create(userId, b); d.changed(); return r; },
    open: (userId?: string) => reminders.open(userId), forOthers: () => reminders.forOthers(), zoneOf, setZone,
    update: (id: string, b: unknown) => { const r = reminders.update(id, b); d.changed(); return r; },
    /** "Done", as on the screens below. */
    finish: (id: string) => { const r = reminders.finish(id); core.parts.phones?.unsaid(id); d.changed(); return r; },
    remove: (id: string) => { const ok = reminders.remove(id); forget(x => x.id === id); d.changed(); return ok; },
    delivered: () => [...delivered],
    /** The scheduled request a job is working on, or null: for what may be used only then (parts/browser-control.ts). */
    askedBy: (jobId: string): Reminder | null => asking.get(jobId)?.reminder ?? null,
    /** The time, as reminders see it. */
    now: () => reminders.now(),
    /** Tests: replace the clock, and look for due reminders at once. */
    setClock(fn: () => number) { reminders.now = fn; },
    tick: () => reminders.tick(),
  };

  // ---------- the owner's screens

  Object.assign(d.routes, {
    'GET /api/reminders': () => ({ reminders: reminders.all(), delivered: [...delivered].reverse(), now: reminders.now() }),
    'POST /api/reminders': async (req: any) => {
      d.pin(req);
      const b = await d.readJson(req);
      if (b?.userId !== undefined && typeof b.userId !== 'string') throw d.fail(400, 'That person does not exist.');
      const r = reminders.create(b?.userId ?? 'owner', b);
      d.changed();
      return r;
    },
    [`PATCH /api/reminders/${ID}`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => { d.pin(req); const r = reminders.update(m[1], await d.readJson(req)); d.changed(); return r; },
    // "Done" and its way back. all: a reminder that repeats is ended, not only this one time.
    [`POST /api/reminders/${ID}/done`]: async (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      d.pin(req); const b = await d.readJson(req); if (b?.all !== undefined && typeof b.all !== 'boolean') throw d.fail(400, 'Yes or no is needed.');
      const r = reminders.finish(m[1], b?.all === true); core.parts.phones?.unsaid(m[1]); d.changed(); return r;
    },
    [`POST /api/reminders/${ID}/undo`]: (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => { d.pin(req); const r = reminders.unfinish(m[1]); d.changed(); return r; },
    [`DELETE /api/reminders/${ID}`]: (req: any, _r: unknown, _u: URL, m: RegExpMatchArray) => {
      d.pin(req);
      if (!reminders.remove(m[1])) throw d.fail(404, 'That reminder does not exist.');
      forget(x => x.id === m[1]);
      d.changed();
      return { ok: true };
    },
  });

  // ---------- tools for brains. A person's brain only ever sees and changes that person's own reminders.

  /** In a chat where somebody else may read along or write, only what was set there counts, as with .reminders. */
  const near = (ctx: ToolCtx): { mine: Reminder[]; more: number } => { const all = reminders.open(ctx.userId), mine = core.parts.channels?.shared?.(ctx.space, ctx.later) === true ? all.filter(r => r.space === ctx.space.slice(0, 80)) : all; return { mine, more: all.length - mine.length }; };
  const often = (r: Reminder) => (r.repeat === 'weekdays' ? 'on weekdays' : ['daily', 'weekly', 'monthly'].includes(r.repeat) ? r.repeat : sayRepeat(r.repeat));
  const line = (r: Reminder, zone = '') => `${r.id}: ${plainWhen(r.dueAt, zone)}${r.repeat === 'none' ? '' : `, repeats ${often(r)}`}${r.kind === 'ask' ? ', scheduled request' : ''}${r.paused ? ', paused' : ''}: ${r.text}`;
  core.tools.register({
    name: 'set_reminder', title: 'Set a reminder', group: 'Reminders', risk: 'change', usual: 'allow', lasts: true, everyone: true,
    description: 'Sets a reminder for the person you are working for: at that time they are sent the text. '
      + 'Give "when" as a local date and time like 2026-12-24T09:00 (the time that current_time gives, no time zone), or "inMinutes" for things like "in 20 minutes". Give one of the two, not both. '
      + 'If you do not know today\'s date, call current_time first. "repeat" may be none, daily, weekdays, weekly or monthly. '
      + 'The text is only shown to the person; it is not acted on. For a request that should be answered later, use schedule_request.',
    parameters: { type: 'object', required: ['text'], properties: {
      text: { type: 'string', description: 'What to remind about, or for a scheduled request, the request itself. Up to 2,000 letters.' },
      when: { type: 'string', description: 'Local date and time, like 2026-12-24T09:00.' },
      inMinutes: { type: 'number', description: 'Minutes from now, instead of "when".' },
      repeat: { type: 'string', enum: ['none', 'daily', 'weekdays', 'weekly', 'monthly'] },
    } },
    summary: a => `Set a reminder: "${String(a.text).slice(0, 200)}"`,
    async run(a, ctx) {
      const r = reminders.create(ctx.userId, { text: a.text, when: a.when, inMinutes: a.inMinutes, repeat: a.repeat, ask: false, space: ctx.space, zone: zoneOf(ctx.userId) });
      d.changed();
      return `${r.kind === 'ask' ? 'Scheduled request' : 'Reminder'} set for ${plainWhen(r.dueAt, r.zone)}${r.repeat === 'none' ? '' : `, repeating ${r.repeat === 'weekdays' ? 'on weekdays' : r.repeat}`}. Its id is ${r.id}.`;
    },
  });
  // A scheduled request is acted on later, with nobody watching. So a brain can never set one by itself:
  // the owner sees the whole text and the times first, every time, and only the owner's brain is offered this.
  const repeatWords = (r: unknown) => (r === undefined || r === 'none' ? 'once' : r === 'weekdays' ? 'every weekday' : `repeating ${String(r)}`);
  core.tools.register({
    name: 'schedule_request', title: 'Schedule a request', group: 'Reminders', risk: 'change', alwaysAsk: true, lasts: true,
    description: 'Schedules a request: at that time the text is given to a brain as a request from the owner and the owner is sent the answer. The owner is shown the text and the times and must agree. '
      + 'Give "when" as a local date and time like 2026-12-24T09:00, or "inMinutes". "repeat" may be none, daily, weekdays, weekly or monthly. The text can be up to 250 letters.',
    parameters: { type: 'object', required: ['text'], properties: {
      text: { type: 'string', description: 'The request to answer at that time. Up to 250 letters.' },
      when: { type: 'string', description: 'Local date and time, like 2026-12-24T09:00.' },
      inMinutes: { type: 'number', description: 'Minutes from now, instead of "when".' },
      repeat: { type: 'string', enum: ['none', 'daily', 'weekdays', 'weekly', 'monthly'] },
    } },
    summary: a => `Schedule a request (${a.when !== undefined ? `at ${String(a.when).slice(0, 20)}` : `in ${Number(a.inMinutes)} minutes`}, ${repeatWords(a.repeat)}). At that time Atlas will be asked: "${String(a.text).slice(0, 250)}"`,
    async run(a, ctx) {
      if (typeof a.text !== 'string' || a.text.length > 250) throw new Error('A scheduled request set this way can be up to 250 letters, so the owner can read all of it before agreeing.');
      const r = reminders.create(ctx.userId, { text: a.text, when: a.when, inMinutes: a.inMinutes, repeat: a.repeat, ask: true, space: ctx.space, zone: zoneOf(ctx.userId) });
      d.changed();
      return `Scheduled request set for ${plainWhen(r.dueAt, r.zone)}${r.repeat === 'none' ? '' : `, repeating ${r.repeat === 'weekdays' ? 'on weekdays' : r.repeat}`}. Its id is ${r.id}.`;
    },
  });
  core.tools.register({
    name: 'list_reminders', title: 'List reminders', group: 'Reminders', risk: 'look', everyone: true,
    description: 'Lists the reminders and scheduled requests still waiting for the person you are working for, soonest first, each with its id.',
    parameters: { type: 'object', properties: {} },
    async run(_a, ctx) {
      const { mine, more } = near(ctx), zone = zoneOf(ctx.userId), rest = more ? ` ${more} more ${more === 1 ? 'was' : 'were'} set somewhere else and ${more === 1 ? 'is' : 'are'} not told in this room.` : '';
      return (mine.length ? `It is now ${plainWhen(reminders.now(), zone)}. Waiting:\n${mine.slice(0, 100).map(r => line(r, zone)).join('\n')}${mine.length > 100 ? `\nand ${mine.length - 100} more.` : ''}` : 'There are no reminders waiting.') + rest;
    },
  });
  core.tools.register({
    name: 'cancel_reminder', title: 'Cancel a reminder', group: 'Reminders', risk: 'change', usual: 'allow', lasts: true, everyone: true,
    description: 'Cancels one waiting reminder of the person you are working for. Give its "id" (from list_reminders), or some of its "text" if that matches exactly one.',
    parameters: { type: 'object', properties: { id: { type: 'string', description: 'The id of the reminder.' }, text: { type: 'string', description: 'Words from the reminder, when the id is not known.' } } },
    summary: a => `Cancel the reminder ${a.id ? String(a.id).slice(0, 20) : `about "${String(a.text).slice(0, 100)}"`}`,
    async run(a, ctx) {
      const { mine } = near(ctx);
      let hit: Reminder[];
      if (typeof a.id === 'string' && a.id.trim()) hit = mine.filter(r => r.id === a.id.trim().toLowerCase());
      else if (typeof a.text === 'string' && a.text.trim()) { const want = a.text.trim().toLowerCase(); hit = mine.filter(r => r.text.toLowerCase().includes(want)); }
      else throw new Error('Say which reminder: give its id, or some of its words.');
      if (!hit.length) throw new Error('No waiting reminder matches that.');
      if (hit.length > 1) throw new Error(`${hit.length} reminders match that. Say which one by its id:\n${hit.slice(0, 20).map(r => line(r, zoneOf(ctx.userId))).join('\n')}`);
      reminders.remove(hit[0].id); forget(x => x.id === hit[0].id);
      d.changed();
      return `Cancelled the reminder "${hit[0].text.slice(0, 200)}" that was set for ${plainWhen(hit[0].dueAt, zoneOf(ctx.userId))}.`;
    },
  });

  reminders.start(onDue);
  live.push({ core, reminders, stop() { reminders.stop(); core.jobs.off('finished', ended); core.people.off('removed', onRemoved); listeners.clear(); asking.clear(); delivered.length = 0; } });
}

export const part: Part = {
  name: 'reminders',
  install,
  /** Counts only, for the owner: how many of the owner's reminders are waiting, and when the next one is. */
  state() {
    const l = live[live.length - 1];
    return l ? { open: l.reminders.open('owner').length, nextAt: l.reminders.nextAt('owner') } : { open: 0, nextAt: null };
  },
  stop() {
    // The core that is closing has already said so: stop that one's clock and leave any other alone.
    for (let i = live.length - 1; i >= 0; i--) if (live[i].core.jobs.closing) { live[i].stop(); live.splice(i, 1); }
  },
};
