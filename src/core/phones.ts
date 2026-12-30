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
//   - It can stop work, pause Atlas, and start, pause or end a training. It cannot add or change workspaces, lift safeguards,
//     let anybody in, or change any other setting.
//   - A yes to anything that changes something, every yes that lasts, undoing, and training need the PIN where one is set,
//     the same as on this PC.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import type http from 'node:http';
import type { Core } from './core.ts';
import type { RouteFn } from './parts.ts';
import { BENCH_SPACE, GAME_SPACE, type Job } from './jobs.ts';
import { APP_VERSION } from './app.ts';
import { aiLog, log } from './log.ts';
import { sealOf, tidyCode } from './sealed.ts';
import { lineDiff } from './linediff.ts';
import { visible } from './tools/registry.ts';

export class PhoneError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }
export type Phone = { id: string; name: string; addedAt: number; lastUsed: number };

/** Every code for a phone begins like this. The app then never opens a page that has not proven to be this PC (door.ts, vouch). */
const OWN = 'MINE-';
/** Before the name of a tool that is always allowed, where such things are listed. */
const TOOL = 'tool-';
const CODE_MS = 10 * 60_000, MOST_PHONES = 5, WORDS = 160;
/** News for the phone: only work that took so long that nobody waited for it, the newest few. */
const LONG_MS = 15_000, MOST_NEWS = 30, SHORT = 80, HOURS = [2, 4, 8, 12];
const shorter = (s: string, most: number) => (s.length > most ? s.slice(0, most - 3).trimEnd() + '...' : s);
/** Letters of changes one answer to the phone holds. */
const MOST_CHANGES = 400_000, MOST_FILES = 200;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
/** How many steps the parts of an overnight training have. The others have no end that is known beforehand. */
const nightSteps = (n: any): number => ({ validation: 32, training: 64, probing: n.probeReplies, tuning: n.layerReplies, grading: n.gradingAnswers } as Record<string, number>)[n.run?.phase] ?? 0;
const quietly = <T>(fn: () => T): T | undefined => { try { return fn(); } catch { return undefined; } };

export class Phones extends EventEmitter {
  private core: Core; private routes: Record<string, RouteFn>;
  private code: { hash: string; name: string; until: number } | null = null;
  constructor(core: Core, routes: Record<string, RouteFn>) {
    super(); this.core = core; this.routes = routes;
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
    if (!d.open) throw new PhoneError(409, 'The door is closed, so a phone cannot reach this PC. Open it first, under "How do people reach this computer?".');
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
  /** What another part tells the owner's screens. A part that is not in this Atlas is simply left out. */
  private ask(route: string): any { return quietly(() => (this.routes[route] as (() => any) | undefined)?.()); }
  private training() {
    const v = this.ask('GET /api/academy'); if (!v || typeof v.stage !== 'string') return null;
    const run = v.night?.run, n = v.night;
    return {
      start: this.canTrain(v),
      lessons: { state: v.stage, about: v.phase, step: v.step, of: v.passes },
      night: run ? { busy: n.busy === true, stopping: n.stopping === true, phase: run.phase, step: nightSteps(n) ? run.progress : 0, of: nightSteps(n), startedAt: run.started, until: run.end, endedAt: run.ended ?? null, model: run.name, card: run.card,
        goal: Array.isArray(run.goal) ? run.goal.map((g: string) => n.topics?.[g] ?? g).join(', ') : n.goals?.find((g: any) => g.id === run.goal)?.name ?? '',
        rounds: run.rounds, kept: run.kept, rejected: run.rejected, examples: run.examples, message: run.message ?? '', canResume: ['paused', 'failed'].includes(run.phase) && Date.now() < run.end,
        grade: run.grade ? { before: run.grade.stock, after: run.grade.adapter, of: run.grade.tasks, verdict: run.grade.verdict } : null } : null,
    };
  }
  /** Can a training for the night be started now, by the rules of the Academy (parts/academy.ts, academy/night.ts)? */
  private canTrain(v: any): { can: boolean; why: string; hours: number[]; goals: { id: string; name: string }[] } {
    const { parts, ownerSwitch } = this.core, n = v.night ?? {};
    const why = n.busy ? 'A training is running already.' : ownerSwitch.state !== 'open' ? 'Atlas is paused. Let it go on first.'
      : ['training', 'paused'].includes(v.stage) ? 'Lessons are under way. End them first.'
      : quietly(() => parts.benchmarks?.busy?.()) || quietly(() => parts.realTasks?.busy?.()) ? 'A test is running. Wait until it has ended.'
      : !n.model ? 'The model that can be trained is not on this PC yet: Qwen4 35B A3B Q4_K_M.'
      : !v.devices?.cuda ? 'The PC still needs something for training. Its Training Academy screen says what.' : '';
    return { can: !why, why, hours: [...HOURS], goals: (n.goals ?? []).map((g: any) => ({ id: String(g.id), name: String(g.name) })) };
  }

  // ---------- what happened since the phone last looked. In memory only.

  private done: { id: string; title: string; ok: boolean; at: number }[] = [];
  private told = 0;                       // when the phone was last told: what comes after it gets a later time, so nothing is missed
  private happened(id: string, title: string, ok: boolean) {
    this.done = [...this.done.filter(d => d.id !== id), { id, title, ok, at: Math.max(Date.now(), this.told + 1) }].slice(-MOST_NEWS);
    this.emit('news');
  }
  /** Work has ended. Only the owner's own, asked on the phone or in a workspace, and only what took a while. What the owner stopped is no news. */
  worked(j: Job) {
    if (j.userId !== 'owner' || j.helperOf || !j.result || j.result === 'stopped' || j.space === BENCH_SPACE || j.space === GAME_SPACE) return;
    if (!(j.space === 'phone' || j.workspaceId) || (j.finishedAt ?? Date.now()) - j.createdAt <= LONG_MS) return;
    this.happened(j.id, shorter(this.about(j), SHORT) || (j.kind === 'image' ? 'A picture' : 'An answer'), j.result === 'ok');
  }
  /** A training for the night has ended by itself. */
  trained(id: string, phase: string) { if (phase === 'done' || phase === 'failed') this.happened(String(id), 'The training', phase === 'done'); }
  private news(since: number) {
    return { at: this.told = Math.max(this.told, Date.now()), asks: this.core.tools.approvals().map(a => ({ id: a.id, title: shorter(visible(a.title), SHORT) })), done: this.done.filter(d => d.at > since) };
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
    if (!j || j.userId !== 'owner' || j.helperOf || !j.workspaceId || j.space === BENCH_SPACE) throw new PhoneError(404, 'Atlas does not know that answer any more');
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

  /** What is being measured right now: a trained model, or real coding tasks. Never both at once. */
  private test(): { name: string; done: number; of: number } | null {
    const t = quietly(() => this.core.parts.benchmarks?.progress?.()); if (t) return { name: t.brainName ?? t.name ?? '', done: t.done, of: t.total };
    if (!quietly(() => this.core.parts.realTasks?.busy())) return null;
    const v = this.ask('GET /api/real-tasks'), r = v?.now && v.runs?.find((x: any) => x.id === v.now.id);
    return r ? { name: r.brainName, done: r.done, of: r.of } : null;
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
      training: this.training(),
      test: this.test(),
      downloads: core.catalog.downloads().filter(d => ['waiting', 'downloading', 'checking'].includes(d.state)).map(d => ({ name: d.name, state: d.state, doneBytes: d.doneBytes, totalBytes: d.totalBytes })),
      more: { proof: proof?.running ?? 0, proofWaiting: proof?.waiting ?? 0, commands: terminal?.running ?? 0, reminders: reminders?.open ?? 0, nextReminder: reminders?.nextAt ?? null, drafts: email?.drafts ?? 0, searches: home?.busy ?? 0 },
    };
  }

  // ---------- what the phone may do

  /** The same request the owner's own screen would make, so that the same rules and the same PIN hold for it. */
  private async press(route: string, body: unknown, ticket?: string) {
    const fn = this.routes[route]; if (!fn) throw new PhoneError(404, 'This Atlas does not have that');
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST', headers: { 'content-type': 'application/json', ...(ticket ? { 'x-atlas-unlock': ticket } : {}) } });
    await fn(req as unknown as http.IncomingMessage, undefined as never, new URL('http://127.0.0.1/'), [] as unknown as RegExpMatchArray);
  }
  /** Everything a phone can ask for, below /api/owner. ticket: the proof that the PIN was entered on this phone. */
  async answer(method: string, path: string, body: () => Promise<any>, phone: Phone, ticket?: string, query = new URLSearchParams()): Promise<unknown> {
    const { core } = this;
    if (method === 'GET' && path === '') return this.status(ticket);
    if (method === 'GET' && path === '/workspaces') return { workspaces: this.folders() };
    if (method === 'GET' && path === '/allowed') return { allowed: this.allowed() };
    if (method === 'GET' && path === '/news') {
      const said = query.get('since') ?? '0';
      if (!/^\d{1,16}$/.test(said)) throw new PhoneError(400, 'Since when? That must be a whole number');
      return this.news(Number(said));
    }
    const answer = /^\/answers\/([\w-]{36})\/(changes|undo)$/.exec(path);
    if (answer && method === 'GET' && answer[2] === 'changes') return this.changes(this.work(answer[1]));
    if (method !== 'POST') throw new PhoneError(404, 'No such address');
    if (answer && answer[2] === 'undo') {
      core.safety.needUnlocked(ticket);
      await body();
      const a = this.work(answer[1]);
      if (a.live) throw new PhoneError(409, 'This answer is still being worked on. Stop it first, or wait until it has ended.');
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
      if (b.allow && (q.risk !== 'look' || b.scope !== undefined)) core.safety.needUnlocked(ticket);
      if (!core.tools.answer(id, b.allow, false, false, b.job === true, { scope: b.scope, by: { id: phone.id, name: phone.name } })) throw new PhoneError(404, 'That question is no longer waiting');
      aiLog(q.jobId ?? '--------', 'answered from the owner\'s phone', { tool: q.tool, answer: b.allow ? 'yes' : 'no', ...(b.allow && b.scope ? { scope: b.scope } : {}), phone: phone.id });
      return { ok: true };
    }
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
    if (path === '/training') {
      const night = ['pause', 'resume', 'finish', 'stop'].includes(act), lessons = /^lessons-(pause|resume|stop)$/.exec(String(act));
      if (act === 'start') {
        await this.press('POST /api/academy/night', { action: act, hours: said.hours, goal: said.goal }, ticket);
        core.store.logChange('owner', `A training was started on the phone "${phone.name}"`, null, null);
      } else if (night) await this.press('POST /api/academy/night', { action: act }, ticket);
      else if (lessons) await this.press('POST /api/academy', { action: lessons[1] }, ticket);
      else throw new PhoneError(400, 'Unknown training action');
      return { ok: true };
    }
    throw new PhoneError(404, 'No such address');
  }
}
