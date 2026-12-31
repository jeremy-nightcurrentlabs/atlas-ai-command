// The mesh: every PC in the pool knows, as it happens, what the others have and what they are doing, and a request
// that is left to Atlas ("automatic") goes to the model and the PC that will serve it best.
//
//   - No PC is in charge of another. Each one chooses for its own people, and rules its own queue and card.
//   - What another PC says is a claim. Its real times and failures here count for more than its promises.
//   - The pool's rules hold for every choice made here: off means off, the owner's safety setting, one hop,
//     tools and workspaces stay, the switch is never routed around. A brain on the internet is never chosen by itself.
import crypto from 'node:crypto';
import net from 'node:net';
import type http from 'node:http';
import { EventEmitter } from 'node:events';
import type { Store } from '../store.ts';
import type { Jobs, Job } from '../jobs.ts';
import type { Governor } from '../governor.ts';
import type { BrainRegistry } from '../brains/registry.ts';
import type { Brain, ChatMessage } from '../brains/types.ts';
import { modelLabel, runsOnInternet } from '../brains/types.ts';
import type { People } from '../people.ts';
import { reachOfAddress, type Safety } from '../safety.ts';
import type { Pool } from '../pool.ts';
import { brainFamily, familyOf, guessSpeed, Scores } from './scores.ts';
import { pictureSize, sizeUp, TASK_WORDS, isTask, type Sized } from './tasks.ts';
import { choose, explain, MODES, type Choice, type Mode, type Option, type Ranked } from './router.ts';
import { meshCard, Beacon, Listener, NODE_ID, PULSE_VERSION, TIMING, type Card, type CardModel, type CardWork, type Sections, type Timing } from './pulse.ts';
import { log } from '../log.ts';

class MeshError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

export type RouteView = { task: string; taskWords: string; why: string; options: { where: string; node: string; model: string; score: number; seconds: number; chosen: boolean }[] };
/** What the other PC is asked before work is sent there. ms: how long the work itself should take. */
export type Ask = { task: string; tokensIn: number; tokensOut: number; maxWaitMs: number; ms: number; totalMs: number };
export type Placed = { brain: Brain; route: RouteView; ask?: Ask };
type Wish = { kind: 'text' | 'image'; userId: string; sized: Sized; convo?: string; tried?: string[]; negative?: boolean; stay?: boolean; hands?: boolean };
type Record_ = { trust: number; slow: number; fails: number; restUntil: number };
type Hold = { id: string; who: string; priority: number; ms: number; until: number };

type Deps = { store: Store; jobs: Jobs; governor: Governor; brains: BrainRegistry; people: People; safety: Safety; pool: Pool; rigName: string;
  switchState: () => 'open' | 'paused' | 'draining' | 'held';
  /** Throws when a brain may not run on this PC with the owner's present settings. */
  mayRun: (b: Brain) => void; timing?: Partial<Timing> };

const TEN_MIN = 600_000;
const HOLD_MS = 8000;
const REST_MS = 30_000;
const DEFAULT_CTX = 8192;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export class Mesh extends EventEmitter {
  readonly node: string;
  readonly scores: Scores;
  private d: Deps; private t: Timing;
  private beacon: Beacon;
  private ears = new Map<string, Listener>();
  private records = new Map<string, Record_>();
  private holds = new Map<string, Hold>();
  private worked: { at: number; ms: number }[] = [];
  private talks = new Map<string, { brainId: string; at: number }>();
  private salt = crypto.randomBytes(16);
  private decisions: { at: number; jobId: string; task: string; taskWords: string; why: string; where: string; model: string; ms: number }[] = [];
  private allowed = new Map<string, { at: number; ids: Set<string> }>();
  private timer: NodeJS.Timeout | null = null; private again: NodeJS.Timeout | null = null; private told: NodeJS.Timeout | null = null;
  private looked = new Map<string, number>();
  private undo: (() => void)[] = [];

  /** Set by the core: is this PC's card lent to another PC? Then work that comes here waits a while. */
  lent: (() => boolean) | null = null;
  constructor(d: Deps) {
    super(); this.d = d; this.t = { ...TIMING, ...(d.timing ?? {}) };
    this.scores = new Scores(d.store);
    let id = d.store.getSetting<string>('mesh.node', '');
    // A random number and nothing else: it lets two PCs see that they both know a third.
    if (!NODE_ID.test(id)) { id = crypto.randomBytes(8).toString('hex'); d.store.setSetting('mesh.node', id); }
    this.node = id;
    this.beacon = new Beacon(who => this.sections(who), this.t);
  }

  start() {
    // addListener, because the pool has an on() of its own that says whether it is turned on.
    const on = (e: EventEmitter, name: string, fn: (...a: any[]) => void) => { e.addListener(name, fn); this.undo.push(() => e.off(name, fn)); };
    const changed = () => { this.beacon.changed(); this.tellScreens(); };
    on(this.d.jobs, 'job', changed); on(this.d.governor, 'change', changed);
    on(this.d.jobs, 'finished', (j: Job) => this.finished(j));
    on(this.d.jobs, 'away-failed', (j: Job, e: any, b: Brain) => this.failed(j, e, b));
    on(this.d.people, 'change', () => { this.allowed.clear(); this.beacon.changed(); });
    on(this.d.people, 'removed', (id: string) => this.beacon.drop(l => l.who === id));
    on(this.d.people, 'revoked', (id: string) => this.beacon.drop(l => l.who === id));
    on(this.d.people, 'dropped', (mark: string) => this.beacon.drop(l => !!mark && l.mark === mark));
    on(this.d.pool, 'change', () => { this.sync(); changed(); });
    on(this.d.pool, 'answered', (id: string) => this.ears.get(id)?.hurry());
    this.beacon.start();
    this.timer = setInterval(() => this.tick(), Math.min(1000, this.t.beatMs)); this.timer.unref();
    this.sync();
  }
  stop() {
    for (const u of this.undo.splice(0)) u();
    for (const t of [this.timer, this.again, this.told]) if (t) clearTimeout(t);
    this.timer = this.again = this.told = null;
    for (const e of this.ears.values()) e.stop();
    this.ears.clear(); this.beacon.stop();
  }
  /** Every open line ends (the door closed). Other PCs come back when it opens. */
  hangUp() { this.beacon.drop(() => true); }

  // ---------- the owner's choices

  mode(): Mode { const m = this.d.store.getSetting<Mode>('mesh.mode', 'balanced'); return MODES.includes(m) ? m : 'balanced'; }
  shareWork(): boolean { return this.d.store.getSetting('mesh.shareWork', true) !== false; }
  shareVotes(): boolean { return this.d.store.getSetting('mesh.shareVotes', true) !== false; }
  set(b: any) {
    if (b?.mode !== undefined && !MODES.includes(b.mode)) throw new MeshError(400, 'Choose balanced, best answers or fastest');
    for (const k of ['shareWork', 'shareVotes']) if (b?.[k] !== undefined && typeof b[k] !== 'boolean') throw new MeshError(400, 'Yes or no is needed');
    for (const k of ['mode', 'shareWork', 'shareVotes']) if (b?.[k] !== undefined) this.d.store.setSetting('mesh.' + k, b[k]);
    this.beacon.changed(); this.tellScreens();
    return this.view();
  }

  // ---------- what this PC is doing

  private here(b: Brain | undefined): b is Brain { return !!b && !b.pool && (b.managed || b.usesLocalGpu) && !runsOnInternet(b); }
  /** The table of a model of experts stays on the disk: it makes the model neither slower nor better. */
  private sizeMb(b: Brain): number { const e = b.experts?.(); if (e) return e.expertsMb + e.inputMb + e.restMb; const c = b.row.config; return typeof c.sizeBytes === 'number' && c.sizeBytes > 0 ? c.sizeBytes / 1048576 : b.needMb(); }
  private ctx(b: Brain): number { const c = b.row.config; return typeof c.ctx === 'number' ? c.ctx : typeof c.numCtx === 'number' ? c.numCtx : b.managed ? DEFAULT_CTX : 32_000; }
  private loaded(b: Brain): boolean {
    if (b.managed) return this.d.governor.snapshotLease(b.row.id) !== null;
    return this.d.governor.isRunning(b.row.id) || this.scores.speed(b.row.id) !== null;       // a server of its own: Atlas cannot see inside, so what worked before is taken as ready
  }
  private loadMs(b: Brain): number { return this.loaded(b) ? 0 : this.d.governor.loadTimes.get(b.row.id) ?? (b.managed ? 2000 + this.sizeMb(b) * 2.5 : 3000); }
  private runMs(b: Brain, z: Sized): number {
    if (b.caps.video) return this.scores.videoMs(b.row.id) ?? 10 * 60_000;
    if (z.task === 'picture') return this.scores.pictureMs(b.row.id) ?? 40_000;
    return this.textMs(this.scores.speed(b.row.id) ?? this.guess(b), z);
  }
  /** Until it is measured. A model of experts uses a small part of itself for each word, so it is faster than its size says: carefully put, four times on the card alone, twice when shared. */
  private guess(b: Brain): number {
    const r = this.d.governor.lastReading, quick = !b.experts?.() ? 1 : r?.exact && b.needMb() > r.totalMb ? 2 : 4;
    return guessSpeed(this.sizeMb(b) / quick, r?.kind !== 'system' && !r?.builtIn);
  }
  /** Reading goes about fifteen times as fast as writing. */
  private textMs(tps: number, z: Sized): number { return (z.tokensIn / (tps * 15) + this.scores.usualLength(z.task, z.tokensOut) / tps) * 1000; }

  /** Work on this PC's own card, in the order it will be done. */
  private work(): { job: Job; leftMs: number }[] {
    const { jobs, governor, brains } = this.d;
    const place = new Map(governor.snapshot().queue.map((t, i) => [t.id, i]));
    return [...jobs.live.values()].filter(j => !j.awayId && !j.aside && (j.state === 'running' || j.state === 'queued') && this.here(brains.get(j.brainId)))
      .sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || (place.get(a.id) ?? 1e9) - (place.get(b.id) ?? 1e9))
      .map(job => { const all = this.runMs(brains.get(job.brainId)!, job.sized ?? pictureSize()); return { job, leftMs: Math.round(job.state === 'running' ? Math.max(1000, all - (Date.now() - (job.runningSince ?? Date.now()))) : all) }; });
  }
  /** How long someone of this priority would wait here. before: a job that already has its place in line. */
  waitMs(priority = 9, before?: Job): number {
    let ms = this.lent?.() ? 120_000 : 0;
    for (const { job, leftMs } of this.work()) {
      if (job === before) break;
      if (job.state === 'running' || job.priority >= priority) ms += leftMs;
    }
    const now = Date.now();
    for (const h of this.holds.values()) if (h.until < now) this.holds.delete(h.id); else if (h.priority >= priority) ms += h.ms;
    return Math.round(ms);
  }
  /** How much of the last ten minutes this PC worked, 0 to 1. */
  busy(): number {
    const now = Date.now(); this.worked = this.worked.filter(w => w.at > now - TEN_MIN);
    let ms = this.worked.reduce((n, w) => n + Math.min(w.ms, w.at - (now - TEN_MIN)), 0);
    for (const j of this.d.jobs.runningJobs()) if (!j.awayId && this.here(this.d.brains.get(j.brainId))) ms += Math.min(TEN_MIN, now - (j.runningSince ?? now));
    return clamp(ms / TEN_MIN, 0, 1);
  }

  // ---------- telling other PCs (they are guests here)

  private mayUse(who: string): Set<string> {
    const c = this.allowed.get(who); if (c && Date.now() - c.at < 5000) return c.ids;
    const ids = new Set(this.d.brains.list().filter(b => this.here(b) && this.d.people.mayUse(who, b)).map(b => b.row.id));
    this.allowed.set(who, { at: Date.now(), ids }); return ids;
  }
  private model(b: Brain): CardModel {
    const picture = b.caps.image, id = b.row.id;
    return { id, name: b.row.name, label: modelLabel(b.row), family: brainFamily(b), kind: picture ? 'picture' : 'text', ctx: this.ctx(b), sizeMb: Math.round(this.sizeMb(b)), loaded: this.loaded(b),
      tps: picture ? null : this.scores.speed(id), loadMs: this.d.governor.loadTimes.get(id) ?? null, pictureMs: picture ? this.scores.pictureMs(id) : null };
  }
  private sections(who: string): Sections | null {
    const p = this.d.people.get(who); if (!p || !p.pc || p.paused) return null;
    const may = this.mayUse(who), g = this.d.governor.lastReading, share = this.shareWork();
    const families = new Set(this.d.brains.list().filter(b => may.has(b.row.id)).map(b => brainFamily(b)));
    const now = Date.now(), work = this.work();
    const line: CardWork[] = !share ? [] : work.slice(0, 60).map(({ job, leftMs }) => ({ kind: job.kind === 'text' ? 'text' : 'picture', task: job.sized?.task ?? (job.kind === 'video' ? 'picture' : 'chat'), mine: job.userId === who,
      model: may.has(job.brainId) ? job.brainName : '', state: job.state === 'running' ? 'running' : 'queued', forMs: now - (job.state === 'running' ? job.runningSince ?? now : job.createdAt), leftMs }));
    return {
      hello: { v: PULSE_VERSION, node: this.node },
      state: { switch: this.d.switchState(), taking: this.d.store.getSetting('others.allowed', true) === true },
      load: { waitMs: Math.round(this.waitMs(p.priority) / 500) * 500, waiting: work.filter(w => w.job.state === 'queued').length, running: work.filter(w => w.job.state === 'running').length, busy: Math.round(this.busy() * 20) / 20,
        gpu: meshCard(g, 512) },
      models: this.d.brains.list().filter(b => may.has(b.row.id)).slice(0, 50).map(b => this.model(b)),
      work: line, hidden: !share,
      links: [...new Set([...this.ears.values()].map(e => (e.now.state === 'live' ? e.now.card?.hello.node : undefined)).filter((x): x is string => !!x))].slice(0, 40),
      // Only for models this guest may use: the others are not named to it, here or anywhere.
      votes: this.shareVotes() ? this.scores.tallies().filter(t => families.has(t.family)) : [],
    };
  }
  /** A PC that is a guest here opens its line. */
  listen(res: http.ServerResponse, who: string, mark: string, node: unknown): boolean {
    return this.beacon.open(res, who, mark, typeof node === 'string' && NODE_ID.test(node) ? node : null);
  }
  /**
   * A PC asks whether work it has in mind would be taken, before sending it. The answer is this PC's own view at this
   * moment, and a yes keeps the place for a few seconds, so two PCs never both count on the same gap.
   */
  offer(who: string, b: any): { ok: boolean; hold?: string; waitMs: number; totalMs: number } {
    const p = this.d.people.get(who); const brain = this.d.brains.get(String(b?.brainId));
    if (!p || !p.pc) throw new MeshError(403, 'Only a PC in a pool may ask this');
    if (!brain || !this.here(brain) || !this.d.people.mayUse(who, brain)) throw new MeshError(404, 'That brain does not exist');
    this.d.people.check(who, brain);
    const n = (v: unknown, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, 0, hi) : 0);
    const task = brain.caps.image ? 'picture' : isTask(b.task) && b.task !== 'picture' ? b.task : 'chat';
    const own = this.runMs(brain, { task, hard: 0, tokensIn: n(b.tokensIn, 1_000_000), tokensOut: n(b.tokensOut, 32_768) }) + this.loadMs(brain);
    const waitMs = this.waitMs(p.priority), totalMs = Math.round(waitMs + own);
    const taking = this.d.governor.isOpen() && this.d.store.getSetting('others.allowed', true) === true;
    if (!taking || waitMs > n(b.maxWaitMs, 86_400_000)) return { ok: false, waitMs, totalMs };
    // A guest can only keep a little of this PC's time by asking.
    if ([...this.holds.values()].filter(h => h.who === who).length >= 3) return { ok: false, waitMs, totalMs };
    const hold: Hold = { id: crypto.randomBytes(9).toString('base64url'), who, priority: p.priority, ms: Math.min(own, 60_000), until: Date.now() + HOLD_MS };
    this.holds.set(hold.id, hold); this.beacon.changed();
    return { ok: true, hold: hold.id, waitMs, totalMs };
  }
  /** The work arrived: it takes the place that was kept for it. */
  arrived(who: string, hold: unknown) { const h = typeof hold === 'string' ? this.holds.get(hold) : undefined; if (h && h.who === who) this.holds.delete(h.id); }

  // ---------- hearing from other PCs (this PC is a guest there)

  private sync() {
    const { pool } = this.d; const want = new Set(pool.on() ? pool.ids() : []);
    for (const [id, e] of this.ears) if (!want.has(id)) { e.stop(); this.ears.delete(id); this.scores.heard(id, null); this.records.delete(id); }
    for (const id of want) {
      if (this.ears.has(id)) continue;
      const ear: Listener = new Listener(signal => pool.line(id, 'api/mesh', signal, { 'X-Atlas-Node': this.node }), (h, what) => {
        if (this.ears.get(id) !== ear) return;
        if (what === 'card') this.heard(id, h.card!);
        // The line broke: find out at once, in the other way, whether that PC is still there.
        else if (what === 'state' && h.state === 'lost') this.lookSoon(id, 2000);
        if (what !== 'beat') this.tellScreens();
      }, this.t);
      this.ears.set(id, ear);
    }
  }
  private card(id: string): Card | null { const e = this.ears.get(id); return e?.now.state === 'live' ? e.now.card : null; }
  /** Does this PC speak the mesh's language? Then it can be asked first. */
  speaks = (id: string) => !!this.card(id);
  private heard(id: string, c: Card) {
    this.scores.heard(id, c.votes);
    this.d.pool.heard(id, { waiting: c.load.waiting, running: c.load.running, state: c.state.switch, taking: c.state.taking });
    const known = this.d.pool.lent(id);
    if (known && (c.models.some(m => !known.some(b => b.id === m.id)) || known.some(b => !c.models.some(m => m.id === b.id)))) this.lookSoon(id, 3000);
    this.lookAgain();
  }
  private lookSoon(id: string, gap: number) {
    const now = Date.now(); if (now - (this.looked.get(id) ?? 0) < gap) return;
    this.looked.set(id, now); void this.d.pool.refresh(id);
  }
  /** News came in: waiting work may have somewhere better to go. */
  private lookAgain() {
    if (this.again || !this.d.pool.auto()) return;
    this.again = setTimeout(() => { this.again = null; this.d.jobs.reconsider(); }, this.t.gatherMs); this.again.unref();
  }
  private tellScreens() { if (this.told) return; this.told = setTimeout(() => { this.told = null; this.emit('change'); }, 250); this.told.unref(); }

  private tick() {
    for (const e of this.ears.values()) { const was = e.late(); e.watch(); if (was) this.tellScreens(); }
    if (!this.d.governor.isOpen() || !this.d.pool.on()) return;
    // Work that waits in another PC's line, when it could be done much sooner elsewhere by now, is called back and placed again.
    for (const j of [...this.d.jobs.live.values()]) {
      if (!j.auto || !j.awayId || j.result || (j.hops ?? 0) >= 4 || j.partial) continue;
      if (!(j.state === 'queued' || (j.state === 'running' && j.awayState === 'queued'))) continue;
      const peer = this.d.brains.get(j.awayId)?.pool?.peerId; const c = peer ? this.card(peer) : null;
      if (!peer || !c || Date.now() - j.createdAt < 2000) continue;
      const mine = j.state === 'running' ? c.work.find(w => w.mine && w.state === 'queued') : undefined;
      const stillThere = (mine ? c.work.slice(0, c.work.indexOf(mine)).reduce((n, w) => n + w.leftMs, 0) : c.load.waitMs) + (j.ask?.ms ?? 0);
      const other = this.options(this.wish(j), j).filter(o => o.node !== peer);
      const best = choose(other, j.sized!, this.mode())?.best;
      if (best && best.totalMs < stillThere * 0.6 && stillThere - best.totalMs > 5000) void this.d.jobs.callHome(j.id);
    }
  }

  // ---------- choosing

  /** A fingerprint of a conversation, for this run only: it cannot be turned back into words. */
  private convoKey(userId: string, messages: ChatMessage[]): string | undefined {
    const first = messages.find(m => m.role === 'user'); if (!first) return undefined;
    return crypto.createHmac('sha256', this.salt).update(userId + '\0' + first.content).digest('base64url');
  }
  private wish(j: Job): Wish { return { kind: j.kind, userId: j.userId, sized: j.sized ?? pictureSize(), convo: j.convo, tried: j.tried, negative: !!j.image?.negative, hands: j.userId === 'owner' && (!!j.workspaceId || this.d.jobs.usesTools(j)), stay: !!j.toolSteps || (j.userId !== 'owner' && !!j.workspaceId) || (!!j.messages?.some(m => m.role === 'tool' || m.toolCalls?.length)) }; }

  /** The brains on this PC, or on a server of the owner's own at home, that could do it. */
  private atHome(w: Wish, inLine?: Job): Option[] {
    const { brains, people, safety } = this.d; const out: Option[] = [];
    const priority = people.isOwner(w.userId) ? 9 : people.get(w.userId)?.priority ?? 5;
    const wait = this.waitMs(priority, inLine), busy = this.busy(), last = w.convo ? this.talks.get(w.convo) : undefined;
    for (const b of brains.list()) {
      if (b.pool || runsOnInternet(b) || !b.caps[w.kind] || !people.mayUse(w.userId, b)) continue;
      if (!this.here(b)) {
        // A server at another address: only one with a private number for an address. The internet costs money and
        // privacy, and where a name leads is not known for certain, so those are the owner's to pick by hand.
        let host = ''; try { host = new URL(b.row.config.url).hostname.replace(/^\[|\]$/g, ''); } catch { continue; }
        if (!net.isIP(host) || reachOfAddress(host) === 'internet' || safety.reach() === 'pc') continue;
      }
      try { this.d.mayRun(b); } catch { continue; }
      const family = brainFamily(b), label = modelLabel(b.row);
      out.push({ brainId: b.row.id, node: 'me', where: 'this PC', model: b.row.name, family, quality: this.scores.mark(family, w.sized.task, label, this.sizeMb(b)),
        waitMs: this.here(b) ? wait : 0, loadMs: this.loadMs(b), runMs: this.runMs(b, w.sized), busy: this.here(b) ? busy : 0, slow: 1, trust: 1, ctx: this.ctx(b), sticky: last?.brainId === b.row.id });
    }
    return out;
  }
  /** Leaves out models with too little memory for a long conversation, unless none has enough. */
  private fitting(o: Option[], w: Wish): Option[] { const big = o.filter(x => x.ctx! >= w.sized.tokensIn + 400); return w.kind === 'image' || !big.length ? o : big; }

  /** The brains on other PCs that this request may go to by itself. */
  private elsewhere(w: Wish, home: Option[]): Option[] {
    const { pool, people, governor } = this.d;
    if (w.stay || w.negative || !pool.on() || !pool.auto() || !governor.isOpen()) return [];
    let only: Set<string> | null = null;
    if (!people.isOwner(w.userId)) {
      if (!pool.members()) return [];
      const who = people.get(w.userId);
      if (!who || who.pc || who.paused) return [];                      // one hop only: what another PC sent goes no further
      const g = people.group(who.groupId);
      if (!g || (w.kind === 'image' && !g.pictures)) return [];
      // A group that may use only certain brains is held to those same models on other PCs.
      if (g.brains !== 'local') only = new Set(home.map(o => o.family));
    }
    const out: Option[] = [], now = Date.now(), last = w.convo ? this.talks.get(w.convo) : undefined; 
    for (const p of pool.choices()) {
      const r = this.records.get(p.id);
      if (w.tried?.includes(p.id) || (r && r.restUntil > now)) continue;
      const c = this.card(p.id);
      if (c && (c.state.switch !== 'open' || !c.state.taking)) continue;
      // Work already on its way there that its own count cannot show yet.
      let coming = 0;
      for (const j of this.d.jobs.live.values()) { const b = this.d.brains.get(j.awayId ?? j.brainId); if (b?.pool?.peerId === p.id && (j.state === 'queued' || (j.state === 'running' && !j.awayState))) coming += j.ask?.ms ?? 20_000; }
      for (const b of p.brains) {
        // Work with tools or in a workspace goes only to a PC whose models the owner lets work here.
        if (w.hands && !(b.hands && pool.handsOn(p.id))) continue;
        if ((b.kind === 'picture') !== (w.kind === 'image')) continue;
        const m = c?.models.find(x => x.id === b.id), family = familyOf(b.model, b.name);
        if (only && !only.has(family)) continue;
        const sizeMb = m?.sizeMb ?? 0, id = pool.brainId(p.id, b.id);
        out.push({ brainId: id, node: p.id, where: p.name, model: b.name, family, quality: this.scores.mark(family, w.sized.task, b.model, sizeMb),
          waitMs: (c ? Math.max(0, c.load.waitMs - (now - c.at)) : (p.waiting + p.running) * 20_000) + coming,
          loadMs: m ? (m.loaded ? 0 : m.loadMs ?? 2000 + sizeMb * 2.5) : 5000,
          runMs: w.kind === 'image' ? m?.pictureMs ?? 40_000 : this.textMs(m?.tps ?? guessSpeed(sizeMb || 5000, !c || (!!c.load.gpu && !c.load.gpu.builtIn)), w.sized),
          busy: c?.load.busy ?? 0, slow: r?.slow ?? 1, trust: r?.trust ?? 1, ctx: m?.ctx ?? DEFAULT_CTX, sticky: last?.brainId === id });
      }
    }
    return out;
  }
  private options(w: Wish, inLine?: Job): Option[] { const home = this.atHome(w, inLine); return this.fitting([...home, ...this.elsewhere(w, home)], w); }
  /** Could a request from this person be left to Atlas at all? The screens and chat rooms only offer it when it can. */
  can(userId: string, kind: 'text' | 'image' = 'text', stay = false): boolean { return this.options({ kind, userId, stay, sized: kind === 'image' ? pictureSize() : sizeUp([]) }).some(o => o.node === 'me' || userId === 'owner'); }

  private routeView(c: Choice, z: Sized, best: Ranked = c.best): RouteView {
    const shown = c.ranked.slice(0, 6); if (!shown.includes(best)) shown[shown.length - 1] = best;
    return { task: z.task, taskWords: TASK_WORDS[z.task], why: explain(c.ranked, z, best),
      options: shown.map(o => ({ where: o.where, node: o.node, model: o.model, score: Math.round(o.quality * 100), seconds: Math.round(o.totalMs / 1000), chosen: o === best })) };
  }
  private askFor(c: Choice, z: Sized): Ask {
    // Up to which wait this is still the best place: the gain over the next best one. Then it is better to look again.
    const next = c.ranked.find(o => o.node !== c.best.node), gain = next ? next.totalMs - c.best.totalMs : Infinity;
    const room = next ? (gain > 0 ? Math.max(1500, gain) : 15_000) : 86_400_000;
    return { task: z.task, tokensIn: z.tokensIn, tokensOut: this.scores.usualLength(z.task, z.tokensOut), maxWaitMs: Math.round(Math.min(86_400_000, c.best.waitMs + room)), ms: Math.round(c.best.loadMs + c.best.runMs), totalMs: Math.round(c.best.totalMs) };
  }
  private decided(jobId: string, r: RouteView) {
    const o = r.options.find(x => x.chosen)!;
    this.decisions = [{ at: Date.now(), jobId, task: r.task, taskWords: r.taskWords, why: r.why, where: o.where, model: o.model, ms: o.seconds * 1000 }, ...this.decisions.filter(d => d.jobId !== jobId)].slice(0, 20);
    this.tellScreens();
  }

  size(messages: ChatMessage[], maxTokens?: number): Sized { return sizeUp(messages, maxTokens); }
  key(userId: string, messages: ChatMessage[]) { return this.convoKey(userId, messages); }

  /**
   * A request that leaves the choice to Atlas gets its home: the best brain on this PC. Whether it goes to another PC
   * instead is decided when it gets in line (away). Only an owner without any brain here starts out on another PC.
   */
  place(w: { kind: 'text' | 'image'; userId: string; sized: Sized; convo?: string; tried?: string[]; negative?: boolean; stay?: boolean; hands?: boolean }): Placed {
    const home = this.fitting(this.atHome(w), w), c = choose(home, w.sized, this.mode());
    if (c) return { brain: this.d.brains.get(c.best.brainId)!, route: this.routeView(c, w.sized) };
    const far = this.d.people.isOwner(w.userId) ? choose(this.fitting(this.elsewhere(w, []), w), w.sized, this.mode()) : null;
    if (far) return { brain: this.d.brains.get(far.best.brainId)!, route: this.routeView(far, w.sized), ask: this.askFor(far, w.sized) };
    if ((w.stay || w.hands) && this.d.people.isOwner(w.userId)) throw new MeshError(409, 'There is no brain on this PC that Atlas may choose for work with tools or in a workspace, and you have not let models on other PCs do such work here. Add a brain on the Models screen, pick one by name, or allow it for a PC you trust on the People screen.');
    throw new MeshError(409, w.kind === 'image' ? 'There is no brain here that can make pictures and that Atlas may choose by itself.' : 'There is no brain here that Atlas may choose by itself. Add one on the Models screen, or pick a brain by name.');
  }
  /** The best of the models that are on this PC's graphics card at this moment. null: none that Atlas may choose and that can hold this conversation. */
  placeLoaded(w: { kind: 'text'; userId: string; sized: Sized; convo?: string }): Placed | null {
    const c = choose(this.atHome(w).filter(o => { const b = this.d.brains.get(o.brainId); return !o.loadMs && this.here(b) && b.usesLocalGpu && o.ctx! >= w.sized.tokensIn + 400; }), w.sized, this.mode());
    return c && { brain: this.d.brains.get(c.best.brainId)!, route: this.routeView(c, w.sized) };
  }
  /**
   * Where should this job run, now that it waits for its turn? Gives the brain on another PC, or null for here.
   * inLine: it already has a place in line here, which is only given up for a clear gain.
   */
  away(job: Job, inLine = false): string | null {
    if (!job.auto || !job.sized || this.d.brains.get(job.brainId)?.pool) return null;
    const w = this.wish(job), home = this.atHome(w, inLine || job.helperOf ? job : undefined).filter(o => !(inLine || job.helperOf) || o.brainId === job.brainId);   // a helper stays with the model that is loaded, or goes to another PC
    const far = this.elsewhere(w, home);
    const c = choose(this.fitting([...home, ...far], w), job.sized, this.mode()); if (!c) return null;
    let best = c.best;
    const stay = c.ranked.find(o => o.node === 'me');
    if (inLine && stay && best !== stay && (best.value < stay.value + 0.03 || stay.totalMs - best.totalMs < 1500)) best = stay;
    if (best.node === 'me') {
      // Not in line yet: another brain on this PC may suit it better by now than when it was asked.
      if (!inLine && !job.toolSteps && best.brainId !== job.brainId) { job.brainId = best.brainId; job.brainName = best.model; }
      if (!inLine) { job.route = this.routeView(c, job.sized, best); this.decided(job.id, job.route); }
      job.ask = undefined;
      return null;
    }
    job.ask = this.askFor(c, job.sized); job.route = this.routeView(c, job.sized); this.decided(job.id, job.route);
    return best.brainId;
  }
  /** Tries the choice on some words without running anything. */
  explain(text: unknown) {
    if (typeof text !== 'string' || !text.trim() || text.length > 20_000) throw new MeshError(400, 'Type a request to try');
    const sized = sizeUp([{ role: 'user', content: text }]);
    const c = choose(this.options({ kind: 'text', userId: 'owner', sized }), sized, this.mode());
    if (!c) throw new MeshError(409, 'There is no brain here that Atlas may choose by itself.');
    return this.routeView(c, sized);
  }

  // ---------- learning from what happened

  private finished(j: Job) {
    const id = j.awayId ?? j.brainId, b = this.d.brains.get(id), node = b?.pool?.peerId ?? '';
    if (!node && this.here(b) && j.runMs > 0) this.worked.push({ at: Date.now(), ms: j.runMs });
    if (!b || !j.sized || j.result === 'stopped' || j.refused) return;
    const family = b.pool ? familyOf(b.row.config.model ?? '', b.pool.name) : brainFamily(b);
    // A refusal says nothing about the model. Time spent on tools (and on asking the owner) says nothing about its speed.
    const plainRefusal = j.result === 'failed' && !/problem|engine|crash|could not load|reported an error|without a picture/i.test(j.detail);
    if (!plainRefusal) this.scores.record({ jobId: j.id, userId: j.userId, task: j.sized.task, family, brainId: id, node, tokensIn: j.toolSteps ? 0 : j.tokensIn, tokensOut: j.toolSteps ? 0 : j.tokensOut, runMs: j.toolSteps ? 0 : j.runMs, ok: j.result === 'ok' });
    if (j.result !== 'ok') return;
    if (j.convo) { this.talks.delete(j.convo); this.talks.set(j.convo, { brainId: id, at: Date.now() }); if (this.talks.size > 500) this.talks.delete(this.talks.keys().next().value!); }
    if (node && this.ears.has(node)) {
      const r = this.record(node); r.fails = 0; r.restUntil = 0; r.trust = Math.min(1, r.trust + (1 - r.trust) * 0.3 + 0.02);
      // What it promised against what it took, from here. Small differences are noise.
      if (j.ask && j.ask.totalMs > 0) { const extra = j.runMs - j.ask.totalMs; r.slow = clamp(r.slow * 0.7 + (extra > 3000 ? clamp(j.runMs / j.ask.totalMs, 1, 6) : 1) * 0.3, 1, 6); }
    }
  }
  private record(id: string): Record_ { return this.records.get(id) ?? this.records.set(id, { trust: 1, slow: 1, fails: 0, restUntil: 0 }).get(id)!; }
  private failed(_j: Job, e: any, b: Brain) {
    const id = b.pool?.peerId;
    // Being busy, paused or at its limit is honest news, not a failure. Not answering, or breaking off, is one.
    if (!id || !this.ears.has(id) || e?.busy || ![502, 504].includes(e?.status)) return;
    const r = this.record(id); r.fails++; r.trust *= 0.6;
    r.restUntil = Date.now() + Math.min(TEN_MIN, REST_MS * 2 ** (r.fails - 1));
    log('mesh', `a PC in the pool failed and is left alone for ${Math.round((r.restUntil - Date.now()) / 1000)} seconds`);
    this.tellScreens();
  }

  // ---------- for the screens

  private viewModel(m: CardModel) { return { id: m.id, name: m.name, family: m.family, kind: m.kind, loaded: m.loaded, tps: m.tps, loadMs: m.loadMs }; }
  view() {
    const { pool, people, jobs, brains, governor } = this.d; const now = Date.now();
    const names = new Map(people.list().map(p => [p.id, p.name]));
    const g = governor.lastReading;
    const me = { key: 'me', name: this.d.rigName, link: 'live', words: 'This PC', rttMs: null, lastNewsAt: now, state: this.d.switchState(), waitMs: this.waitMs(0), busyPct: Math.round(this.busy() * 100),
      gpu: meshCard(g), auto: true,
      models: brains.list().filter(b => !b.pool).map(b => ({ ...this.viewModel(this.model(b)), ...(b.caps.video ? { kind: 'video' } : {}) })),
      work: this.work().map(({ job, leftMs }) => ({ id: job.id, kind: job.kind === 'image' ? 'picture' : job.kind, task: job.sized?.task ?? 'chat', taskWords: job.kind === 'video' ? 'Making a video' : TASK_WORDS[job.sized?.task ?? 'chat'], model: job.brainName, state: job.state,
        forMs: now - (job.state === 'running' ? job.runningSince ?? now : job.createdAt), leftMs, mine: job.userId === 'owner', who: job.userId === 'owner' ? 'You' : names.get(job.userId) ?? 'Someone' })),
      hidden: false, sentHere: 0, trust: 1, restUntil: 0 };
    const toNode = (j: Job) => brains.get(j.awayId ?? j.brainId)?.pool?.peerId;
    const sent = [...jobs.live.values()].filter(j => toNode(j) && (j.state === 'running' || j.state === 'queued'));
    const nodes = pool.view().peers.map(p => {
      const e = this.ears.get(p.id), c = this.card(p.id), r = this.records.get(p.id);
      const link = !pool.on() ? 'off' : c && (c.state.switch !== 'open' || !c.state.taking) ? 'paused' : c ? (e!.late() ? 'late' : 'live') : p.reachable && e?.now.state === 'older' ? 'older' : p.reachable || !p.checkedAt ? 'checking' : 'lost';
      return { key: p.id, name: p.name, link, words: link === 'live' ? 'Connected' : link === 'late' ? 'Slow to answer' : link === 'older' ? 'Connected (an older Atlas, asked every 15 seconds)' : p.words, rttMs: p.rttMs, lastNewsAt: Math.max(e?.now.lastAt ?? 0, p.reachable ? p.checkedAt : 0),
        state: c?.state.switch ?? 'open', waitMs: c ? Math.max(0, c.load.waitMs - (now - c.at)) : 0, busyPct: Math.round((c?.load.busy ?? 0) * 100), gpu: c?.load.gpu ?? null, auto: p.auto,
        models: c ? c.models.map(m => this.viewModel(m)) : p.brains.map(b => ({ id: b.id, name: b.name, family: familyOf(b.model, b.name), kind: b.kind, loaded: false, tps: null, loadMs: null })),
        work: (c?.work ?? []).map(w => ({ id: null, ...w, taskWords: TASK_WORDS[w.task], forMs: w.forMs + (now - c!.at), leftMs: w.state === 'running' ? Math.max(0, w.leftMs - (now - c!.at)) : w.leftMs })),
        waiting: p.waiting, running: p.running, hidden: c?.hidden ?? true, sentHere: sent.filter(j => toNode(j) === p.id).length, trust: r?.trust ?? 1, restUntil: r && r.restUntil > now ? r.restUntil : 0 };
    });
    const byNode = new Map(nodes.map(n => [this.card(n.key)?.hello.node, n.key] as const).filter(([k]) => k));
    const guests = people.list().filter(p => p.pc).map(p => { const l = this.beacon.guests().find(x => x.who === p.id); return { id: p.id, name: p.name, nodeId: (l?.node && byNode.get(l.node)) || null, live: !!l }; });
    const from = new Map(guests.map(x => [x.id, x.nodeId]));
    const flow = (j: Job, a: string, b: string) => ({ jobId: j.id, from: a, to: b, kind: j.kind === 'image' ? 'picture' : 'text', task: j.sized?.task ?? 'chat', state: j.awayState ?? j.state });
    const flows = [...sent.map(j => flow(j, 'me', toNode(j)!)), ...[...jobs.live.values()].filter(j => from.get(j.userId) && !toNode(j)).map(j => flow(j, from.get(j.userId)!, 'me'))];
    const links: [string, string][] = nodes.filter(n => n.link !== 'off').map(n => ['me', n.key]);
    const seen = new Set<string>();
    for (const n of nodes) for (const other of this.card(n.key)?.links ?? []) { const o = byNode.get(other); if (!o || o === n.key) continue; const k = [n.key, o].sort().join('|'); if (!seen.has(k)) { seen.add(k); links.push([n.key, o]); } }
    return { on: pool.on(), auto: pool.auto(), members: pool.members(), mode: this.mode(), shareWork: this.shareWork(), shareVotes: this.shareVotes(), me, nodes, guests: guests.map(({ id, ...x }) => x), flows, decisions: this.decisions, links };
  }
  scoreView() {
    const all = new Map<string, { family: string; name: string; where: string[]; label: string; sizeMb: number; picture: boolean }>();
    const add = (family: string, name: string, where: string, label: string, sizeMb: number, picture: boolean) => { if (!family) return; const m = all.get(family); if (!m) all.set(family, { family, name, where: [where], label, sizeMb, picture }); else if (!m.where.includes(where)) m.where.push(where); };
    for (const b of this.d.brains.list()) if (!b.pool && !b.caps.video) add(brainFamily(b), b.row.name, 'This PC', modelLabel(b.row), this.sizeMb(b), b.caps.image);
    if (this.d.pool.on()) for (const p of this.d.pool.view().peers) for (const b of p.brains) add(familyOf(b.model, b.name), b.name, p.name, b.model, this.card(p.id)?.models.find(m => m.id === b.id)?.sizeMb ?? 0, b.kind === 'picture');
    return { tasks: Object.entries(TASK_WORDS).map(([id, words]) => ({ id, words })), models: this.scores.table([...all.values()]) };
  }
}
