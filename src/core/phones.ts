// The owner's own phones: how the owner looks after Atlas from the phone in their pocket.
//
// This is not an invitation. A guest gets a page for questions and nothing else, whatever they do. A phone gets the
// owner's say, so it is let in another way:
//   - Only by a code that is made on this PC, on the People screen, with the PIN where one is set. It works once, for ten
//     minutes, and lives in memory only.
//   - Only over a connection that is encrypted: Tailscale, a VPN, or a home network where the door uses https.
//   - The key a phone gets is kept apart from the keys of people. It opens nothing else, and no person's key opens this.
//   - Every phone is on a list on this PC. Taking one off ends it at once, with every line it has open.
//   - The phone sees what is running and what waits for an answer. It can say yes or no, also for this session or always,
//     where the PC's own screens could say the same, and it can take such a yes back.
//   - It can ask for work in the workspaces that are on the list, with pictures, see what an answer changed there, and undo it.
//     Where a folder lies is not told. "Work freely" and lifted safeguards do not count for what the phone asks: it is asked.
//     Plans, work that was cut off and tests go on as asked for at the PC, so where one of the two counts, a phone cannot start them.
//   - It can stop work and pause Atlas.
//   - It is told of the owner's own reminders, the summary of the day and what Atlas keeps an eye on. A reminder that was told can be
//     put off for ten minutes, or ticked off. In the quiet hours (quiet.ts) everything but reminders and questions waits.
//   - It can use the parts of this PC's own screens that are on the lists in phone-desk/, and nothing else: the files and versions of
//     those workspaces; models, heat, downloads, records, the owner's conversations, pictures and drafts; the talk, lists, reminders,
//     devices, routines and what Atlas remembers at home; new versions of Atlas, and whether it starts by itself.
//   - It cannot add a workspace or change its rights, lift safeguards, let anybody in, change the door, the PIN, keys or connectors,
//     give other people rights, see what other people asked, or open a terminal.
//   - A yes to anything that changes something, every yes that lasts, undoing, and whatever needs the PIN on this PC need it here
//     too, where one is set. So do reading a file that usually holds passwords, and choosing the usual model.
//     Sending an email Atlas wrote from the Control page, and switching the internet on, cannot be done from a phone before a PIN is set.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Core } from './core.ts';
import { GAME_SPACE, UNDO_LATER, type Job } from './jobs.ts';
import { APP_VERSION } from './app.ts';
import { aiLog, log } from './log.ts';
import { sealOf, tidyCode } from './sealed.ts';
import { lineDiff } from './linediff.ts';
import { visible } from './tools/registry.ts';
import { desk } from './phone-desk/desk.ts';
import { OPENING } from './phone-desk/home.ts';
import { quietEnd, quietHours } from './quiet.ts';
import { plainWhen } from './reminders.ts';
import type { DueNotice } from './parts/reminders.ts';

export class PhoneError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }
/** Something Atlas says by itself: a reminder that is due, the summary of the day, or what it keeps an eye on. */
export type Said = { id: string; kind: 'reminder' | 'request' | 'summary' | 'eye'; title: string; text: string };
type Done = { id: string; title: string; ok: boolean };
type At = { at: number };
export type Phone = { id: string; name: string; addedAt: number; lastUsed: number };

/** Every code for a phone begins like this. The app then never opens a page that has not proven to be this PC (door.ts, vouch). */
const OWN = 'MINE-';
/** Before the name of a tool that is always allowed, where such things are listed. */
const TOOL = 'tool-';
const CODE_MS = 10 * 60_000, MOST_PHONES = 5, WORDS = 160;
/** News for the phone: only work that took so long that nobody waited for it, the newest few. */
const LONG_MS = 15_000, MOST_NEWS = 30, SHORT = 80;
const shorter = (s: string, most: number) => (s.length > most ? s.slice(0, most - 3).trimEnd() + '...' : s);
/** Letters of changes one answer to the phone holds. */
const MOST_CHANGES = 400_000, MOST_FILES = 200;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const quietly = <T>(fn: () => T): T | undefined => { try { return fn(); } catch { return undefined; } };

export class Phones extends EventEmitter {
  private core: Core;
  private code: { hash: string; name: string; until: number } | null = null;
  constructor(core: Core) {
    super(); this.core = core;
    core.store.db.exec('CREATE TABLE IF NOT EXISTS owner_phones (hash TEXT PRIMARY KEY, name TEXT NOT NULL, added_at INTEGER NOT NULL, last_used INTEGER NOT NULL)');
  }

  // ---------- on this PC: making a code, and the list

  list(): Phone[] { return this.core.store.all<Phone>('SELECT substr(hash, 1, 12) AS id, name, added_at AS addedAt, last_used AS lastUsed FROM owner_phones ORDER BY added_at'); }
  view() {
    const d = this.core.door.status();
    return { phones: this.list(), nets: d.addresses.filter(a => a.kind === 'home' && !a.inside).map(({ address, name }) => ({ address, name })), home: d.plainNetwork && d.encrypted, waiting: this.waits() ? { name: this.code!.name, until: this.code!.until } : null, open: d.open, encrypted: d.open && d.encrypted, link: d.webLink };
  }
  private waits() { return !!this.code && this.code.until > Date.now(); }
  /** Makes the one code that lets one phone in. It is shown once. Making another takes the first one back. */
  newCode(nameIn: unknown) {
    const name = typeof nameIn === 'string' ? nameIn.trim() : '';
    if (!name || name.length > 40 || /[\0-\x1f<>]/.test(name)) throw new PhoneError(400, 'Give the phone a name of up to 40 letters');
    const d = this.core.door.status();
    if (!d.open) throw new PhoneError(409, 'Nobody can connect to this PC yet, also no phone. Allow it first, under "How do people reach this computer?".');
    if (!d.encrypted) throw new PhoneError(409, 'The connection to phones is not encrypted yet. Choose Tailscale, or press "Encrypt the link", and try again.');
    if (this.list().length >= MOST_PHONES) throw new PhoneError(409, `There are ${MOST_PHONES} phones already. Take one off the list first.`);
    const code = OWN + this.core.people.newCode();
    this.code = { hash: sha(code), name, until: Date.now() + CODE_MS };
    this.emit('change');
    return { code, name, until: this.code.until, link: d.webLink };
  }
  /** The secret of the code that waits, for a phone that names it (sealed.ts). */
  secret(name: string): Buffer | null { if (!this.waits()) return null; const s = sealOf(this.code!.hash); return s.identity === name ? s.psk : null; }
  dropCode() { this.code = null; this.emit('change'); }
  remove(id: string) {
    const row = this.core.store.get<{ hash: string; name: string }>('SELECT hash, name FROM owner_phones WHERE substr(hash, 1, 12) = ?', id);
    if (!row) throw new PhoneError(404, 'That phone is not on the list');
    this.end(row.hash, row.name);
  }
  private end(hash: string, name: string) {
    this.core.store.run('DELETE FROM owner_phones WHERE hash = ?', hash);
    this.core.store.logChange('owner', `The phone "${name}" can no longer manage Atlas`, null, null);
    // What was allowed for this session with that phone ends with it.
    this.core.tools.endSession(g => g.by === hash.slice(0, 12), 'the phone it was said on was taken off');
    this.core.people.emit('dropped', hash);          // ends every line it has open
    this.emit('change');
  }

  // ---------- at the door

  /**
   * Is this the code for a phone? null when it is not, and then it may be an invitation. A code that came over a
   * connection others can read is worth nothing any more, so it is thrown away.
   */
  join(codeIn: unknown, encrypted: boolean): { key: string; name: string } | null {
    if (!this.waits()) return null;
    const got = Buffer.from(sha(tidyCode(codeIn))), want = Buffer.from(this.code!.hash);
    if (!crypto.timingSafeEqual(got, want)) return null;
    const { name } = this.code!; this.code = null;
    if (!encrypted) { this.emit('change'); throw new PhoneError(403, 'This connection is not encrypted, so a phone cannot manage Atlas over it. Encrypt the link on the PC, then make a new code there.'); }
    const key = 'atlas_' + crypto.randomBytes(32).toString('base64url');
    this.core.store.run('INSERT INTO owner_phones (hash, name, added_at, last_used) VALUES (?,?,?,?)', sha(key), name, Date.now(), Date.now());
    this.core.store.logChange('owner', `The phone "${name}" can now manage Atlas`, null, null);
    log('phones', 'a phone was let in');
    this.emit('change');
    return { key, name };
  }
  byKey(key: string | undefined): Phone | null {
    if (!key || !/^atlas_[\w-]{40,50}$/.test(key)) return null;
    const hash = sha(key), row = this.core.store.get<{ name: string; added_at: number; last_used: number }>('SELECT * FROM owner_phones WHERE hash = ?', hash);
    if (!row) return null;
    if (Date.now() - row.last_used > 60_000) this.core.store.run('UPDATE owner_phones SET last_used = ? WHERE hash = ?', Date.now(), hash);
    return { id: hash.slice(0, 12), name: row.name, addedAt: row.added_at, lastUsed: row.last_used };
  }
  /** Signing out on the phone itself. */
  signOut(key: string | undefined) { const p = this.byKey(key); if (p) this.end(sha(key!), p.name); }

  // ---------- what the phone sees

  /** What one piece of work is about. Only the owner's own words are shown, never those of somebody who was invited. */
  private about(j: Job): string {
    if (j.userId !== 'owner' || j.helperOf) return '';
    const said = j.messages?.findLast(m => m.role === 'user' && !m.own)?.content ?? j.image?.prompt ?? j.video?.prompt;
    const s = typeof said === 'string' ? said.replace(/\s+/g, ' ').trim() : '';
    return shorter(s, WORDS);
  }
  // ---------- what happened since the phone last looked. In memory only.

  private done: (Done & At)[] = [];
  private told: (Said & At)[] = [];
  /** What waits for the end of the quiet hours, in its order. */
  private resting: ({ done: Done } | { said: Said })[] = [];
  private timer: NodeJS.Timeout | null = null;
  private seen = 0;                       // when the phone was last told: what comes after it gets a later time, so nothing is missed
  /** The clock. Tests replace it. */
  now = (): number => Date.now();
  private quiet() { return quietEnd(quietHours(this.core.store), this.now()); }
  private happened(id: string, title: string, ok: boolean) { this.bring({ done: { id, title, ok } }); }
  /** Newer words about the same thing take the place of older ones. */
  private bring(x: { done: Done } | { said: Said }, now = false) {
    const same = (y: { done: Done } | { said: Said }) => ('done' in x ? 'done' in y && y.done.id === x.done.id : 'said' in y && y.said.id === x.said.id);
    this.resting = this.resting.filter(y => !same(y));
    if (!now && this.quiet()) { this.resting = [...this.resting, x].slice(-2 * MOST_NEWS); this.wait(); return; }
    const at = Math.max(this.now(), this.seen + 1);
    if ('done' in x) this.done = [...this.done.filter(d => d.id !== x.done.id), { ...x.done, at }].slice(-MOST_NEWS);
    else this.told = [...this.told.filter(t => t.id !== x.said.id), { ...x.said, at }].slice(-MOST_NEWS);
    this.emit('news');
  }
  /** Looks once a minute at most, and only while something waits: this PC may sleep meanwhile, or its clock may be set. */
  private wait() {
    if (this.timer || !this.resting.length) return;
    this.timer = setTimeout(() => { this.timer = null; if (!this.core.jobs.closing) quietly(() => this.wake()); }, Math.min(Math.max(this.quiet() - this.now(), 0) + 50, 60_000)); this.timer.unref();
  }
  /** Is the quiet over? Then what waited is told now. Called too when the quiet hours were changed. */
  wake() {
    if (!this.resting.length) return;
    if (this.quiet()) { this.wait(); return; }
    const all = this.resting; this.resting = [];
    for (const x of all) this.bring(x, true);
  }
  /** What Atlas says by itself to the owner. */
  say(kind: 'summary' | 'eye', title: string, lines: string[]) {
    const text = lines.slice(0, 6).map(l => shorter(l.replace(/\s+/g, ' ').trim(), WORDS)).filter(Boolean).join('\n');
    // Yesterday's summary makes room for today's. What was seen on the list is told each time.
    this.bring({ said: { id: kind === 'summary' ? kind : crypto.randomBytes(6).toString('hex'), kind, title, text } });
  }
  /** What "In 10 minutes" and "Done" need to know of a reminder that was told. */
  private due = new Map<string, { text: string; early: boolean; over: boolean }>();
  /** A reminder has come due. Only one that is for the owner, and at its minute, quiet or not. */
  reminded({ reminder: r, late, dueAt, early, answer }: DueNotice) {
    if (r.forId ? !(r.forId === 'owner' || (r.forId === 'room' && r.userId === 'owner')) : r.userId !== 'owner') return;
    const said = (s: string, most: number) => shorter(visible(s, false).replace(/\s+/g, ' ').trim(), most);
    const more = early ? `Ahead of time: this is for ${plainWhen(dueAt)}.` : late ? `This was meant for ${plainWhen(dueAt)}.` : '';
    this.due.delete(r.id); this.due.set(r.id, { text: r.text, early: early === true, over: r.done }); while (this.due.size > MOST_NEWS) this.due.delete(this.due.keys().next().value!);
    this.bring({ said: { id: r.id, kind: r.kind === 'ask' ? 'request' : 'reminder', title: r.kind === 'ask' ? 'Your scheduled request has been answered' : 'Reminder', text: [said(r.text, WORDS), more, answer ? said(answer, 2 * WORDS) : ''].filter(Boolean).join('\n') } }, true);
  }
  /** It was deleted, or is done: nobody is told of it any more. */
  unsaid(id: string) { this.told = this.told.filter(t => t.id !== id); this.due.delete(id); }
  /** The buttons below a reminder on the phone. They do the same as those on the card at the PC (ui/reminders.js). */
  private tend(id: string, later: unknown, ticket?: string) {
    if (typeof later !== 'boolean') throw new PhoneError(400, 'Yes or no is needed');
    this.core.safety.needUnlocked(ticket);
    const r = this.due.get(id), all = this.core.parts.reminders;
    if (!r || !this.told.some(t => t.id === id && t.kind === 'reminder')) throw new PhoneError(404, 'That reminder does not exist.');
    // The same one waits again. One that repeats goes on as it is, and gets a single one beside it.
    if (later) { if (r.over && !r.early) all.update(id, { inMinutes: 10 }); else all.create('owner', { text: r.text, inMinutes: 10 }); }
    // At its time it was finished, or moved to its next time, already. Ahead of time there is still something to call off.
    else if (r.early) all.finish(id);
    this.unsaid(id);
    return { ok: true };
  }
  /** Work has ended. Only the owner's own, asked on the phone or in a workspace, and only what took a while. What the owner stopped is no news. */
  worked(j: Job) {
    if (j.userId !== 'owner' || j.helperOf || !j.result || j.result === 'stopped' || j.space === GAME_SPACE) return;
    if (!(j.space === 'phone' || j.workspaceId) || (j.finishedAt ?? Date.now()) - j.createdAt <= LONG_MS) return;
    this.happened(j.id, shorter(this.about(j), SHORT) || (j.kind === 'image' ? 'A picture' : 'An answer'), j.result === 'ok');
  }
  /** buttons: a reminder can be put off or ticked off from its notification, which cannot ask for a PIN. quiet: what is shown now makes no sound, unless it is a reminder. */
  private news(since: number, ticket?: string) {
    this.wake();
    // Also past the newest thing itself, or that would be told again the next time.
    const at = this.seen = Math.max(this.seen, this.now(), this.done.at(-1)?.at ?? 0, this.told.at(-1)?.at ?? 0), locked = this.core.safety.locked(ticket), after = (d: At) => d.at > since;
    return { at, quiet: this.quiet() > 0, asks: this.core.tools.approvals().map(a => ({ id: a.id, title: shorter(visible(a.title), SHORT) })), done: this.done.filter(after),
      told: this.told.filter(after).map(t => (t.kind === 'reminder' && !locked ? { ...t, buttons: true } : t)) };
  }

  // ---------- workspaces, and what an answer did there

  /** The workspaces a request of the phone may be about, by name. Where they lie is not told. free: nothing would be asked, which never holds for the phone (guards.ts). */
  private folders() {
    const ctx = { isOwner: true, space: 'phone' };
    return this.core.workspaces.list().filter(w => w.exists && (!w.wide || this.core.guards.lifted('folders', ctx)))
      .map(w => ({ id: w.id, name: w.name, write: w.write, free: !!w.free && this.core.guards.mayBeFree({ ...ctx, workspaceId: w.id }), run: w.write && this.core.parts.terminal?.allowed(w.id) === true }));
  }
  /** The workspace a question of the phone names. undefined: none was named. */
  folder(id: unknown) {
    if (id === undefined || id === null || id === '') return undefined;
    const w = this.folders().find(f => f.id === id);
    if (!w) throw new PhoneError(404, 'That workspace is not there any more');
    return w;
  }
  /** One of the owner's own answers in a workspace. Anybody else's looks the same as none. */
  private work(id: string): { id: string; ws: string; live: boolean } {
    const j = this.core.jobs.get(id);
    if (!j || j.userId !== 'owner' || j.helperOf || !j.workspaceId) throw new PhoneError(404, 'Atlas does not know that answer any more');
    return { id, ws: j.workspaceId, live: !j.result };
  }
  private changes(a: { id: string; ws: string; live: boolean }) {
    const { answers, workspaces } = this.core, all = answers.changes(a.id, a.ws), texts = new Map((quietly(() => answers.texts(a.id, a.ws)) ?? []).map(t => [t.path, t]));
    let room = MOST_CHANGES;
    const files = all.slice(0, MOST_FILES).map(c => {
      const t = texts.get(c.path), diff = t && room > 0 ? lineDiff(t.before, t.after, Math.min(room, 40_000)) : ''; room -= diff.length;
      return { path: c.path, what: c.change === 'made' ? 'new' as const : c.change, diff };
    });
    const { steps, undone } = answers.stands(a.id, a.ws);
    return { files, undone: undone && !steps, canUndo: steps && !a.live && quietly(() => workspaces.get(a.ws).write) === true };
  }

  // ---------- what the owner allowed without being asked

  private allowed() {
    const { tools } = this.core;
    return [...tools.allowedNow().map(s => ({ id: s.id, kind: 'session' as const, title: s.title, what: s.what, at: s.at, until: s.until })),
      ...tools.trusted().map(t => ({ id: t.id, kind: 'always' as const, title: visible(t.title), what: t.words, at: t.at })),
      ...tools.allowedTools().map(t => ({ id: TOOL + t.name, kind: 'always' as const, title: visible(t.title), what: t.what }))];
  }
  private takeBack(id: string) {
    const { tools } = this.core;
    if (tools.allowedNow().some(s => s.id === id)) tools.takeBack(id);
    else if (tools.trusted().some(t => t.id === id)) tools.untrust(id);
    else if (id.startsWith(TOOL) && tools.allowedTools().some(t => TOOL + t.name === id)) tools.setPolicy(id.slice(TOOL.length), 'ask');
    else throw new PhoneError(404, 'That is not on the list any more');
  }

  status(ticket?: string) {
    const { core } = this, g = core.governor.snapshot();
    const users = new Map(core.people.list().map(p => [p.id, p.name])), part = (name: string): any => quietly(() => core.installed.find(p => p.name === name)?.state?.());
    const all = [...core.jobs.live.values()], waits = new Map(g.queue.map((q, i) => [q.id, { place: i + 1, why: q.reason }]));
    const helpers = new Set(all.filter(j => j.helperOf && core.jobs.live.has(j.helperOf)).map(j => j.id));
    const proof = part('proof'), reminders = part('reminders'), terminal = part('terminal'), email = part('email'), home = part('home');
    return {
      at: Date.now(), rig: core.rigName, version: APP_VERSION, switch: core.ownerSwitch.state,
      pin: core.safety.pinSet(), locked: core.safety.locked(ticket), tools: core.tools.enabled(),
      card: g.gpu ? { name: g.gpu.name, usedMb: g.gpu.usedMb, totalMb: g.gpu.totalMb, tempC: g.gpu.tempC ?? null } : null,
      loaded: g.loaded.map(l => ({ name: l.name, state: l.state })),
      approvals: core.tools.approvals().map(({ tool, userId, root, ...a }) => ({ ...a, by: userId === 'owner' ? '' : users.get(userId) ?? '' })),
      links: core.linking.brief().asks.map(q => ({ name: q.name, number: q.number })),
      // A helper stands under the work it helps with.
      jobs: all.filter(j => !helpers.has(j.id)).map(j => ({
        id: j.id, kind: j.kind, state: j.state, space: j.space, brain: j.brainName, about: this.about(j), by: j.userId === 'owner' ? '' : users.get(j.userId) ?? '',
        folder: j.workspaceId ? quietly(() => core.workspaces.get(j.workspaceId!).name) ?? '' : '', createdAt: j.createdAt, thinking: j.thinking === true, role: j.role ?? '',
        tool: j.tool ? { title: j.tool.title, asking: j.tool.state === 'asking' } : null, progress: j.progress ? { step: j.progress.done, of: j.progress.total } : null,
        helpers: (j.helpers ?? []).map(h => ({ role: h.role, state: h.state, where: h.where ?? '', doing: h.doing ?? '', found: h.found ?? '' })), ...waits.get(j.id),
      })),
      downloads: core.catalog.downloads().filter(d => ['waiting', 'downloading', 'checking'].includes(d.state)).map(d => ({ name: d.name, state: d.state, doneBytes: d.doneBytes, totalBytes: d.totalBytes })),
      more: { proof: proof?.running ?? 0, proofWaiting: proof?.waiting ?? 0, commands: terminal?.running ?? 0, reminders: reminders?.open ?? 0, nextReminder: reminders?.nextAt ?? null, drafts: email?.drafts ?? 0, searches: home?.busy ?? 0 },
    };
  }

  // ---------- what the phone may do

  /** Everything a phone can ask for, below /api/owner. ticket: the proof that the PIN was entered on this phone. */
  async answer(method: string, path: string, body: () => Promise<any>, phone: Phone, ticket?: string, query = new URLSearchParams()): Promise<unknown> {
    const { core } = this;
    if (method === 'GET' && path === '') return this.status(ticket);
    if (path.startsWith('/pc/')) return desk(core, this, method, path.slice(3), body, ticket, query);
    if (method === 'GET' && path === '/workspaces') return { workspaces: this.folders() };
    if (method === 'GET' && path === '/allowed') return { allowed: this.allowed() };
    if (method === 'GET' && path === '/news') {
      const said = query.get('since') ?? '0';
      if (!/^\d{1,16}$/.test(said)) throw new PhoneError(400, 'Since when? That must be a whole number');
      return this.news(Number(said), ticket);
    }
    const answer = /^\/answers\/([\w-]{36})\/(changes|undo)$/.exec(path);
    if (answer && method === 'GET' && answer[2] === 'changes') return this.changes(this.work(answer[1]));
    if (method !== 'POST') throw new PhoneError(404, 'No such address');
    if (answer && answer[2] === 'undo') {
      core.safety.needUnlocked(ticket);
      await body();
      const a = this.work(answer[1]);
      if (a.live) throw new PhoneError(409, 'This answer is still being worked on. Stop it first, or wait until it has ended.');
      if (core.jobs.worksIn(a.ws)) throw new PhoneError(409, UNDO_LATER);
      const { left } = core.answers.undo(a.id, a.ws); core.parts.solutions?.forget(a.id);
      aiLog(a.id, 'undone from the owner\'s phone', { phone: phone.id, left: left.length });
      return { ...this.changes(a), left };
    }
    if (path === '/unlock') return core.safety.unlock((await body()).pin);
    let m = /^\/approvals\/([0-9a-f]{16})$/.exec(path);
    if (m) {
      const b = await body(), id = m[1], q = core.tools.approvals().find(a => a.id === id);
      if (typeof b.allow !== 'boolean') throw new PhoneError(400, 'Yes or no is needed');
      if (!q) throw new PhoneError(404, 'That question is no longer waiting');
      if (b.allow && !core.safety.pinSet() && q.warn?.startsWith('This opens or guards your home')) throw new PhoneError(403, OPENING);
      if (b.allow && (q.risk !== 'look' || b.scope !== undefined)) core.safety.needUnlocked(ticket);
      if (!core.tools.answer(id, b.allow, false, false, b.job === true, { scope: b.scope, by: { id: phone.id, name: phone.name } })) throw new PhoneError(404, 'That question is no longer waiting');
      aiLog(q.jobId ?? '--------', 'answered from the owner\'s phone', { tool: q.tool, answer: b.allow ? 'yes' : 'no', ...(b.allow && b.scope ? { scope: b.scope } : {}), phone: phone.id });
      return { ok: true };
    }
    m = /^\/told\/([0-9a-f]{12})$/.exec(path);
    if (m) return this.tend(m[1], (await body())?.later, ticket);
    m = /^\/jobs\/([\w-]{36})\/stop$/.exec(path);
    if (m) { if (!core.jobs.get(m[1])) throw new PhoneError(404, 'That work has already ended'); return { stopped: await core.jobs.stopJob(m[1]) }; }
    m = /^\/allowed\/([\w-]{1,60})$/.exec(path);
    if (m) { if ((await body())?.end !== true) throw new PhoneError(400, 'Yes or no is needed'); this.takeBack(m[1]); return { allowed: this.allowed() }; }
    const said = await body(), act = said?.action;
    if (path === '/switch') {
      const s = core.ownerSwitch;
      if (act === 'pause') await s.pause(); else if (act === 'drain') await s.drain(); else if (act === 'resume') await s.resume(); else throw new PhoneError(400, 'Unknown switch action');
      return { switch: s.state };
    }
    throw new PhoneError(404, 'No such address');
  }
}
