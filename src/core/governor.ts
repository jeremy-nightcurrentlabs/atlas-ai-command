// The Governor: the one place that decides what is loaded on the graphics card and which
// waiting job runs next. Rules: measure, never assume; fit or wait, never overcommit;
// higher priority first; equal priority served in turn.
import { EventEmitter } from 'node:events';
import type { Gpu, GpuReading } from './gpu.ts';
import type { Supervisor, EngineProc } from './engines/supervisor.ts';
import type { Brain, EngineEnv } from './brains/types.ts';
import { log } from './log.ts';
import os from 'node:os';
import { SPLITS } from './experts.ts';
import type { Borrowed } from './split.ts';

export type Ticket = {
  id: string; brainId: string; userId: string; priority: number;
  front?: boolean;                 // paused work that is being resumed goes first
  partOf?: boolean;                // part of work that is running already (a helper, or the job that waited for one): it still gets its turn while Atlas finishes its last work
  enqueuedAt: number;
  waitReason: string;
  stuck?: boolean;                 // other programs hold the room it needs: nothing Atlas unloads would help it
  tightSince?: number;             // since when a model that needs nearly the whole card finds no room beside other programs
  resolve: (g: Grant) => void;
  reject: (e: Error) => void;
};

export type Grant = { brain: Brain; engineUrl?: string; release(): void };

export type Lease = {
  brainId: string; name: string; state: 'loading' | 'idle' | 'busy';
  proc?: EngineProc; vramMb: number; peakMb: number; baselineFreeMb: number;
  reserveMb: number;       // what this model may take at its busiest; held back even when it is idle
  loadedAt: number; lastUsed: number; abort?: AbortController;
  step?: number;           // which way of sharing it was loaded with
  quiet?: boolean;         // it is being loaded only because the owner wants it to stay loaded: anybody's request goes first
  stale?: boolean;         // its settings changed while it was loaded: it is started anew before its next turn
  used?: boolean;          // it has had a turn since it was loaded
  apart?: boolean;         // it works on the processor and takes nothing of the card, so it counts for nothing there
  wide?: boolean;          // shared out over several PCs: what it takes here is only a part of what it needs
  shared?: boolean;        // a model of experts that is partly in ordinary memory: it fills the room it finds, so what it takes is no measure of what it needs
};

export type GovernorOpts = {
  marginMb: number;        // memory always left free on the card
  idleUnloadMs: number;    // unload a model nobody has used for this long (0 = never)
  settleMs: number;        // how long to wait for freed memory to show up in measurements
  externalConcurrency: number;
};

/** The owner chose models that stay loaded. After one could not be loaded, or stopped by itself, it is left alone this long. */
const KEPT_REST_MS = 10 * 60_000;
/** Where idle models are never unloaded, a model nobody chose makes way for a chosen one after this long. */
const KEPT_BACK_MS = 5 * 60_000;
/** Where memory is not measured exactly, models that stay loaded together may count on this share of it: less where the system lives in the same memory. */
export const togetherMb = (r: GpuReading, marginMb: number) => (r.exact ? r.totalMb - marginMb : r.totalMb * (r.kind === 'system' || r.kind === 'apple' || r.builtIn ? 0.6 : 0.8));
/** Left free on the card when a model shares it. */
const LOAD_FREE_MB = 1024;
export const DEFAULT_OPTS: GovernorOpts = { marginMb: 350, idleUnloadMs: 5 * 60_000, settleMs: 2500, externalConcurrency: 2 };

export type GovernorDeps = {
  gpu: Gpu; supervisor: Supervisor; env: EngineEnv;
  brain: (id: string) => Brain | undefined;
  remembered?: (brainId: string) => number | undefined;   // measured memory from an earlier load
  remember?: (brainId: string, mb: number) => void;
  /** Ask servers Atlas does not own to give memory back, where the owner allowed that. Returns how many were asked. */
  askOthersToUnload?: (busyBrainIds: string[]) => Promise<number>;
  /** The owner's choice: may a model use ordinary memory next to the graphics card? */
  mayShare?: () => boolean;
  /** What Windows can still promise to programs, in MB. Undefined where that does not matter. See commit.ts. */
  commitFreeMb?: () => Promise<number | undefined>;
  /** An engine stopped by itself. True when a safer setting was found for it, so the same way may be tried again. */
  crashed?: (brainId: string) => boolean;
  /** What the engine's own log says about why it stopped: the card gave up, or the card had no room. */
  whyStopped?: (brainId: string) => 'card' | 'memory' | null;
  /** True when a running engine has lost its card. Cards other than NVIDIA's do not end the engine then: it stays, and every answer after fails. */
  cardLost?: (brainId: string) => boolean;
  /** Shared Model Split: the model needs the cards of other PCs too. why: it does, and they cannot help now. */
  wide?: (brain: Brain) => Promise<{ needMb: number } | { why: string } | null>;
  borrow?: (brain: Brain, needMb: number, hereMb: number, signal: AbortSignal) => Promise<Borrowed>;
  opts?: Partial<GovernorOpts>;
  now?: () => number;
};

/** The least this PC's own card must have free for a model that is shared out over several PCs. */
const WIDE_LEAST_MB = 1500;
/** Ordinary memory that stays free for the system when a model works on the processor. */
const RAM_SPARE_MB = 1024;
/** Making room was in vain, because other programs hold the card: for this long nothing is unloaded for that model again, unless this much more is free. */
const VAIN_MS = 5 * 60_000, VAIN_MB = 512;
/** An engine that says it is ready and then stops before its first turn is started this often, and not again. */
const MOST_FALLS = 3;
/** The system and the screen always hold a part of the card. A model that needs more than this share of it and finds no room for this long is told to be too large. */
const TIGHT_SHARE = 0.9, TIGHT_MS = 10 * 60_000;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const mb = (n: number | undefined) => n === undefined ? '?' : n.toLocaleString('en-US');

export class Governor extends EventEmitter {
  private d: GovernorDeps;
  opts: GovernorOpts;
  private queue: Ticket[] = [];
  private leases = new Map<string, Lease>();
  private running = new Map<string, number>();        // brainId -> jobs running on it
  private lastServed = new Map<string, number>();     // userId -> when last given a turn
  private open = true;
  private finishing = false;   // not open, but running work may finish, and what belongs to it with it
  private closed = false;      // shutting down: nothing new is accepted
  private pumping = false;
  private again = false;
  private timer: NodeJS.Timeout | null = null;
  private served = 0;
  lastReading: GpuReading | null = null;
  private steps = new Map<string, { step: number; at: number }>();     // models that could not be shared the best way: which way worked, and when
  private vain = new Map<string, { at: number; couldMb: number }>();   // models that did not fit even after others were unloaded for them
  private falls = new Map<string, number>();                          // how often in a row a model's engine stopped between loading and its first turn
  /** How long each model took to load the last time, in ms. */
  loadTimes = new Map<string, number>();
  private kept = new Set<string>();                   // models the owner wants loaded all the time, side by side
  private leaving = 0;                                // engines being stopped: what they free must not be taken for room a new model left
  private keptWhy = new Map<string, { at: number; why: string; failed: boolean; ours?: boolean }>();   // why one of them is not loaded just now
  events: { at: number; what: string }[] = [];        // short history for the dashboard

  constructor(deps: GovernorDeps) {
    super();
    this.d = deps;
    this.opts = { ...DEFAULT_OPTS, ...(deps.opts ?? {}) };
  }

  private now() { return this.d.now ? this.d.now() : Date.now(); }
  private note(what: string) {
    this.events.push({ at: Date.now(), what });
    if (this.events.length > 100) this.events.shift();
    log('governor', what);
    this.emit('change');
  }

  /** A line for the recent decisions on the Dashboard, from another part that decides about the card. */
  tell(what: string) { this.note(what); }

  start() {
    if (!this.timer) { this.timer = setInterval(() => this.tick().catch(e => log('governor', 'could not check the card: ' + (e as Error).message)), 2000); this.timer.unref(); }
  }
  async shutdown() {
    this.closed = true;
    this.open = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const t of this.queue.splice(0)) t.reject(new Error('The core is shutting down'));
    await this.stopAllEngines('shutdown');
  }

  /** finishing: nothing new starts, but what is part of running work still gets its turn, or that work could never end. */
  setOpen(open: boolean, finishing = false) { if (this.closed) return; this.open = open; this.finishing = !open && finishing; this.emit('change'); if (open || finishing) this.pump(); }
  private mayStart(t: Ticket) { return this.open || (this.finishing && !!t.partOf); }
  isOpen() { return this.open; }

  /** Ask for a turn. Resolves when the job may run; the caller must call release() when done. */
  acquire(req: { id: string; brainId: string; userId: string; priority: number; front?: boolean; partOf?: boolean; since?: number }): Promise<Grant> {
    return new Promise((resolve, reject) => {
      if (this.closed) { reject(new Error('The core is shutting down')); return; }
      // since: a job that comes back into this line (from another PC in the pool) keeps the place its first asking gave it.
      const { since, ...ticket } = req;
      this.queue.push({ ...ticket, enqueuedAt: Math.min(since ?? Infinity, this.now()), waitReason: 'waiting for a turn', resolve, reject });
      this.emit('change');
      this.pump();
    });
  }

  /** Remove a waiting job from the queue. */
  cancel(ticketId: string, why = 'cancelled') {
    const i = this.queue.findIndex(t => t.id === ticketId);
    if (i < 0) return false;
    const [t] = this.queue.splice(i, 1);
    t.reject(Object.assign(new Error(why), { cancelled: true }));
    this.emit('change');
    return true;
  }

  snapshot() {
    return {
      open: this.open,
      queue: this.ordered().map(t => ({ id: t.id, brainId: t.brainId, userId: t.userId, priority: t.priority, waitingMs: this.now() - t.enqueuedAt, reason: t.waitReason })),
      loaded: [...this.leases.values()].map(l => ({ brainId: l.brainId, name: l.name, state: l.state, vramMb: Math.max(l.vramMb, l.peakMb), reserveMb: l.reserveMb, loadedAt: l.loadedAt, lastUsed: l.lastUsed, pid: l.proc?.pid, kept: this.kept.has(l.brainId), ...(l.quiet && l.state === 'loading' ? { quietFrom: l.baselineFreeMb } : {}) })),
      gpu: this.lastReading,
      events: this.events.slice(-30),
    };
  }

  /** The models that stay loaded. They are loaded when nothing else needs the card, and never push another model out for that. */
  keep(ids: string[]) {
    this.kept = new Set(ids); this.keptWhy.clear();
    this.emit('change'); this.pump();
  }
  /** Why a chosen model is not loaded just now, where that is known. */
  keptReason(brainId: string): string | null { return this.keptWhy.get(brainId)?.why ?? null; }
  /** Chosen models that are not loaded and may be tried now. */
  private missing(): Brain[] {
    if (!this.open || this.closed) return [];
    return [...this.kept].filter(id => { const w = this.keptWhy.get(id); return !this.leases.has(id) && !(w?.failed && this.now() - w.at < KEPT_REST_MS); })
      .map(id => this.d.brain(id)).filter((b): b is Brain => !!b?.managed && b.usesLocalGpu);
  }
  /** Loads the next chosen model, if there is room as things are. Requests of people go first. */
  private async keepUp() {
    // Changed while it was loading, or loaded in part because the card was full then: started anew, once nobody needs it.
    for (const l of [...this.leases.values()]) {
      if (l.state !== 'idle' || !this.kept.has(l.brainId) || this.queue.some(t => t.brainId === l.brainId)) continue;
      const b = this.d.brain(l.brainId), r = this.lastReading;
      const whole = !!b && !!r?.exact && l.shared && this.leases.size === 1 && this.now() - l.loadedAt > KEPT_REST_MS && this.now() - l.lastUsed > KEPT_BACK_MS && r.freeMb + l.vramMb - this.opts.marginMb >= this.needOf(b);
      if (l.stale) await this.unload(l.brainId, 'its settings were changed', false); else if (whole) await this.unload(l.brainId, 'to make room');
    }
    const free = () => this.open && !this.closed && !this.leaving && ![...this.leases.values()].some(l => l.state === 'loading') && this.queue.every(t => t.stuck || this.leases.has(t.brainId) || !this.d.brain(t.brainId)?.usesLocalGpu);
    for (const brain of this.missing()) {
      if (!free()) return;
      const id = brain.row.id, room = await this.ensureRoom(brain, true);
      if (!free() || !this.kept.has(id) || this.leases.has(id)) return;
      if (!room.ok) { this.keptWhy.set(id, { at: this.now(), why: room.reason, failed: !!room.never, ours: room.holdsLine }); continue; }
      this.keptWhy.delete(id);
      // Nobody waits for it: this turn is in no line, and only carries the model's name.
      this.beginLoad({ id: `keep-${id}`, brainId: id, userId: 'owner', priority: 0, enqueuedAt: this.now(), waitReason: '', resolve: () => {}, reject: () => {} }, brain, room.reading, room.shareMb, room.wideMb, room.apart, true);
      return;
    }
  }

  /** Is this model on the card (or on its way)? */
  snapshotLease(brainId: string): Lease['state'] | null { return this.leases.get(brainId)?.state ?? null; }
  isRunning(brainId: string): boolean { return this.running.has(brainId); }
  loadedCount() { return this.leases.size; }
  async measure(): Promise<GpuReading | null> {
    try { return this.lastReading = await this.d.gpu.measure(true); } catch { return this.lastReading; }
  }

  private ordered(): Ticket[] {
    return [...this.queue].sort((a, b) =>
      (Number(!!b.front) - Number(!!a.front)) ||
      (b.priority - a.priority) ||
      ((this.lastServed.get(a.userId) ?? 0) - (this.lastServed.get(b.userId) ?? 0)) ||
      (a.enqueuedAt - b.enqueuedAt));
  }

  pump() {
    if (this.pumping) { this.again = true; return; }
    this.pumping = true;
    (async () => {
      do {
        this.again = false;
        try { await this.pumpOnce(); } catch (e) { log('governor', 'pump error: ' + (e as Error).message); }
      } while (this.again);
      this.pumping = false;
    })();
  }

  private setReason(t: Ticket, reason: string) { if (t.waitReason !== reason) { t.waitReason = reason; this.emit('change'); } }

  private async pumpOnce() {
    for (const t of this.queue) if (!this.mayStart(t)) this.setReason(t, 'waiting until the owner presses Open');
    if (!this.open && !this.finishing) return;
    let blocked = false;       // a job ahead in line is waiting for graphics memory
    const loading = () => [...this.leases.values()].some(l => l.state === 'loading');
    for (const t of this.ordered()) {
      if (!this.queue.includes(t) || !this.mayStart(t)) continue;
      const brain = this.d.brain(t.brainId);
      if (!brain) { this.take(t); t.reject(new Error('That brain no longer exists')); continue; }
      const busy = this.running.get(t.brainId) ?? 0;

      if (brain.managed) {
        let lease = this.leases.get(t.brainId);
        if (lease && lease.state !== 'loading' && lease.proc && !lease.proc.alive) { this.leases.delete(t.brainId); lease = undefined; }   // it died
        if (lease?.state === 'busy') { this.setReason(t, 'waiting: this brain is answering someone else'); continue; }
        if (lease?.state === 'loading') { lease.quiet = false; this.setReason(t, 'loading the model'); continue; }
        if (lease?.state === 'idle') {
          if (blocked && !lease.apart) { this.setReason(t, 'waiting for a turn'); continue; }
          if (lease.stale) { await this.unload(t.brainId, 'its settings were changed', false); this.again = true; continue; }
          this.grantManaged(t, brain, lease);
          continue;
        }
        // A model that is loaded only to be ready gives way at once, and comes back later.
        const quiet = !blocked && !t.stuck && brain.usesLocalGpu ? [...this.leases.values()].find(l => l.state === 'loading' && l.quiet) : undefined;
        if (quiet) { await this.unload(quiet.brainId, 'to make room'); this.again = true; }
        if (!this.queue.includes(t)) continue;
        if ((blocked && brain.usesLocalGpu) || loading()) { if (!t.stuck) this.setReason(t, 'waiting for a turn'); continue; }
        const room = await this.ensureRoom(brain);
        t.stuck = !room.ok && !room.holdsLine;
        if (!this.mayStart(t)) return;
        if (!this.queue.includes(t)) continue;
        if (room.ok) { this.beginLoad(t, brain, room.reading, room.shareMb, room.wideMb, room.apart); continue; }
        if (room.never) { this.take(t); t.reject(new Error(room.reason)); continue; }
        if (!room.tooLarge) t.tightSince = undefined;
        else if (this.now() - (t.tightSince ??= this.now()) >= TIGHT_MS) { this.take(t); this.note(`${brain.row.name} could not be loaded: ${room.tooLarge}`); t.reject(new Error(room.tooLarge)); continue; }
        if (room.holdsLine) blocked = true;
        this.setReason(t, room.reason);
        continue;
      }

      const limit = brain.usesLocalGpu ? 1 : this.opts.externalConcurrency;
      if (busy >= limit) { this.setReason(t, 'waiting: this brain is answering someone else'); continue; }
      if (brain.usesLocalGpu) {
        // A server on this machine that Atlas does not own. Make room for it if we can.
        if (blocked || loading()) { this.setReason(t, 'waiting for a turn'); continue; }
        const room = await this.ensureRoom(brain);
        if (!this.mayStart(t)) return;
        if (!this.queue.includes(t)) continue;
        const oursBusy = [...this.leases.values()].some(l => l.state !== 'idle');
        if (!room.ok && oursBusy) { blocked = true; this.setReason(t, room.reason); continue; }
      }
      this.grantExternal(t, brain);
    }
    if (this.kept.size) await this.keepUp();
  }

  private take(t: Ticket) { const i = this.queue.indexOf(t); if (i >= 0) this.queue.splice(i, 1); }

  private served_(t: Ticket) {
    // A strictly increasing stamp, so "whose turn" never depends on the clock's resolution.
    this.lastServed.set(t.userId, ++this.served);
  }

  private grantManaged(t: Ticket, brain: Brain, lease: Lease) {
    this.take(t);
    lease.state = 'busy';
    lease.lastUsed = this.now();
    lease.used = true;
    this.falls.delete(t.brainId);
    this.running.set(t.brainId, 1);
    this.served_(t);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.running.delete(t.brainId);
      const l = this.leases.get(t.brainId);
      if (l && l === lease) {
        l.state = 'idle'; l.lastUsed = this.now();
        // The engine still runs but its card is gone: it is stopped, so the next job gets a fresh one.
        if (l.stale) this.unload(t.brainId, 'its settings were changed', false).then(() => this.pump(), () => {});
        else if (l.proc?.alive && this.d.cardLost?.(t.brainId)) {
          const safer = this.d.crashed?.(t.brainId);
          if (!safer && l.shared) this.steps.set(t.brainId, { step: Math.min(SPLITS - 1, (l.step ?? 0) + 1), at: Date.now() });
          this.unload(t.brainId, 'the graphics card stopped answering it').then(() => this.pump(), () => {});
        }
      }
      this.emit('change');
      this.pump();
    };
    this.emit('change');
    t.resolve({ brain, engineUrl: lease.proc!.url, release });
  }

  private grantExternal(t: Ticket, brain: Brain) {
    this.take(t);
    this.running.set(t.brainId, (this.running.get(t.brainId) ?? 0) + 1);
    this.served_(t);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const n = (this.running.get(t.brainId) ?? 1) - 1;
      if (n <= 0) this.running.delete(t.brainId); else this.running.set(t.brainId, n);
      this.emit('change');
      this.pump();
    };
    this.emit('change');
    t.resolve({ brain, release });
  }

  /** A few plain words on why an engine stopped, from its own log. Empty when the log does not tell. */
  private why(brainId: string): string {
    const w = this.d.whyStopped?.(brainId);
    return w === 'memory' ? 'The graphics card ran out of memory. Close other programs that use it, or choose a smaller model' : w === 'card' ? 'The graphics card or its driver stopped answering' : '';
  }

  /** What a brain is expected to take: its estimate, or more if it was once seen to use more. Never less. */
  private needOf(brain: Brain): number { return Math.max(brain.needMb(), this.d.remembered?.(brain.row.id) ?? 0); }

  /** Without exact numbers: all that would be loaded was chosen to stay loaded together, and the sums leave enough for the rest. */
  private sideBySide(brain: Brain, r: GpuReading): boolean {
    const others = [...this.leases.values()].filter(l => l.brainId !== brain.row.id && !l.apart);
    return this.kept.has(brain.row.id) && others.every(l => this.kept.has(l.brainId)) && others.reduce((n, l) => n + l.reserveMb, this.needOf(brain)) <= togetherMb(r, this.opts.marginMb);
  }

  /** Is there measured room for this brain? Unloads idle models to make room: least recently used first, and those the owner wants to stay loaded last. gentle: nothing makes way for it. */
  private async ensureRoom(brain: Brain, gentle = false): Promise<{ ok: true; reading: GpuReading; shareMb?: number; wideMb?: number; apart?: boolean } | { ok: false; reason: string; reading: GpuReading; holdsLine: boolean; never?: boolean; tooLarge?: string }> {
    const need = this.needOf(brain);
    // It works on the processor, beside whatever is on the card. Where there is no card of its own, it is one of the models that share the memory.
    if (!brain.usesLocalGpu && brain.managed) {
      const r = this.lastReading = await this.d.gpu.measure(true), free = Math.floor(os.freemem() / 1048576);
      if (r.kind !== 'system' && r.kind !== 'apple' && !r.builtIn) return need + RAM_SPARE_MB <= free ? { ok: true, reading: r, apart: true }
        : { ok: false, never: true, holdsLine: false, reading: r, reason: `This model needs about ${mb(need)} MB of ordinary memory, and ${mb(free)} MB is free. Close other programs and try again` };
    }
    // A model of experts that does not fit on the card may take what room there is. First all idle models make way: more room is more speed.
    const far = this.d.wide ? await this.d.wide(brain) : null, wideMb = far && 'needMb' in far ? far.needMb : undefined;
    // The other PCs cannot help. A model that may use ordinary memory still runs that way.
    if (far && 'why' in far && !(this.d.mayShare?.() && this.lastReading && Math.min(need, brain.split?.()?.leastMb ?? need) + this.opts.marginMb <= this.lastReading.totalMb)) return { ok: false, never: true, holdsLine: false, reading: this.lastReading!, reason: far.why };
    const share = this.d.mayShare?.() && !wideMb ? brain.split?.() ?? null : null, least = wideMb ? WIDE_LEAST_MB : share?.leastMb ?? need;
    let asked = false, madeRoom = false;
    while (true) {
      const r = this.lastReading = await this.d.gpu.measure(true);
      // Some engines take their memory only while working. Whatever a loaded model has not yet taken
      // of its reserve is treated as already spoken for.
      let spokenFor = 0;
      for (const l of this.leases.values()) if (l.brainId !== brain.row.id) spokenFor += Math.max(0, l.reserveMb - Math.max(l.vramMb, 0));
      // A server Atlas does not own that is answering right now may still be loading its model:
      // count what it is expected to take, since the measurement may not show it yet.
      for (const id of this.running.keys()) {
        const other = this.d.brain(id);
        if (other && !other.managed && other.usesLocalGpu && id !== brain.row.id) spokenFor += other.needMb();
      }
      let outside = false;       // a server of somebody else is at work on the card
      for (const id of this.running.keys()) { const o = this.d.brain(id); if (o && !o.managed && o.usesLocalGpu && id !== brain.row.id) outside = true; }
      const others = [...this.leases.values()].some(l => l.brainId !== brain.row.id && !l.apart);
      // Where the numbers are only approximate (no card that tells them), they are not trusted to fit two
      // models together: one model of ours at a time, unless the owner chose them to stay loaded together.
      const fits = wideMb ? false : r.exact ? r.freeMb - spokenFor - this.opts.marginMb >= need : (!others && spokenFor === 0) || (!outside && this.sideBySide(brain, r));
      // On the processor all of the model is in ordinary memory. One that is bigger than that would bring the whole computer to a halt.
      if (r.kind === 'system' && Number.isFinite(need) && need > r.totalMb) return { ok: false, never: true, holdsLine: false, reading: r, reason: `This model needs about ${mb(need)} MB of memory. No graphics card was found, and this computer has ${mb(r.totalMb)} MB for everything` };
      // No exact numbers: the engine works out for itself how much fits.
      if (fits) { this.vain.delete(brain.row.id); return { ok: true, reading: r, shareMb: share && !r.exact ? 0 : undefined }; }
      if (!Number.isFinite(need) || !Number.isFinite(least)) return { ok: false, never: true, holdsLine: false, reading: r, reason: 'It cannot be told how much memory this model needs' };
      if (r.exact && least + this.opts.marginMb > r.totalMb) {
        return { ok: false, never: true, holdsLine: false, reading: r, reason: `This model needs ${share ? 'at least' : 'about'} ${mb(least)} MB of graphics memory and the card has ${mb(r.totalMb)} MB${!share && brain.split?.() ? '. It can also share ordinary memory, but your setting is "graphics card only". Change that on the Models screen' : ''}` };
      }
      const tooFull = (freeMb: number) => `waiting: does not fit right now, because another program is using the graphics card (this model needs ${share ? 'at least' : 'about'} ${(least / 1024).toFixed(1)} GB, ${(freeMb / 1024).toFixed(1)} GB is free). It starts by itself when there is room`;
      const tooLarge = r.exact && least + this.opts.marginMb > r.totalMb * TIGHT_SHARE ? `This model needs ${share ? 'at least' : 'about'} ${mb(least)} MB of graphics memory and the card has ${mb(r.totalMb)} MB. The system and other programs use a part of that, so there was no room for it. Choose a smaller model` : undefined;
      // What could be free if every other model of ours made way. When that is not enough, other programs hold the card, and unloading
      // helps nobody: a smaller model that waits behind this one would be loaded and thrown out again, over and over.
      const ownMb = [...this.leases.values()].filter(l => l.brainId !== brain.row.id && !l.apart).reduce((n, l) => n + Math.max(l.vramMb, l.peakMb), 0), couldMb = r.freeMb + ownMb;
      const tried = this.vain.get(brain.row.id), inVain = !!tried && this.now() - tried.at < VAIN_MS && couldMb < tried.couldMb + VAIN_MB;
      if (r.exact && others && (inVain || couldMb - this.opts.marginMb < least)) {
        if (!gentle && !asked && this.d.askOthersToUnload) {
          asked = true;
          const n = await this.d.askOthersToUnload([...this.running.keys()]);
          if (n > 0) { this.note(`Asked ${n} other model server${n > 1 ? 's' : ''} to give graphics memory back`); await this.settle(); continue; }
        }
        return { ok: false, reason: tooFull(couldMb), reading: r, holdsLine: false, tooLarge };
      }
      const idle = [...this.leases.values()].filter(l => !gentle && l.state === 'idle' && !l.apart).sort((a, b) => Number(this.kept.has(a.brainId)) - Number(this.kept.has(b.brainId)) || a.lastUsed - b.lastUsed);
      if (!idle.length) {
        const ours = [...this.leases.values()].some(l => !l.apart);
        // Nothing of ours is in the way. If another model server on this machine is holding the memory
        // and the owner allowed it, ask that server (once) to unload, then measure again.
        if (!gentle && !ours && !asked && this.d.askOthersToUnload) {
          asked = true;
          const n = await this.d.askOthersToUnload([...this.running.keys()]);
          if (n > 0) { this.note(`Asked ${n} other model server${n > 1 ? 's' : ''} to give graphics memory back`); await this.settle(); continue; }
        }
        if (!ours && wideMb && r.exact && r.freeMb - spokenFor - this.opts.marginMb >= least) return { ok: true, reading: r, shareMb: undefined, wideMb };
        if (!ours && share && !(gentle && this.kept.size > 1) && r.exact && r.freeMb - spokenFor - this.opts.marginMb >= least) return { ok: true, reading: r, shareMb: spokenFor };
        if (madeRoom && !ours) this.vain.set(brain.row.id, { at: this.now(), couldMb });
        const reason = !r.exact ? 'waiting: another model is using this machine' : ours ? 'waiting: the graphics card is busy with another model'
            : tooFull(r.freeMb);
        return { ok: false, reason, reading: r, holdsLine: ours, tooLarge: ours ? undefined : tooLarge };
      }
      await this.unload(idle[0].brainId, 'to make room');
      madeRoom = true;
    }
  }

  /** shareMb: set when the model is shared with ordinary memory. That much of the card is already promised to others. */
  private beginLoad(t: Ticket, brain: Brain, before: GpuReading, shareMb?: number, wideMb?: number, apart = false, quiet = false) {
    const shared = shareMb !== undefined;
    const lease: Lease = { brainId: brain.row.id, name: brain.row.name, state: 'loading', vramMb: 0, peakMb: 0,
      reserveMb: apart ? 0 : shared && before.exact ? brain.split!()!.leastMb : wideMb ? before.freeMb - this.opts.marginMb : this.needOf(brain), shared, wide: !!wideMb, apart, quiet,
      baselineFreeMb: before.freeMb, loadedAt: this.now(), lastUsed: this.now(), abort: new AbortController() };
    this.leases.set(brain.row.id, lease);
    this.setReason(t, 'loading the model');
    this.note(`Loading ${brain.row.name}. ${mb(before.freeMb)} MB free before.`);
    const began = Date.now();
    let proc: EngineProc | undefined, borrowed: Borrowed | undefined;
    (async () => {
      try {
        const id = brain.row.id, sp = shared ? brain.split!()! : null, ramFreeMb = Math.floor(os.freemem() / 1048576);
        const old = this.steps.get(id), kept = shared && old && Date.now() - old.at < 3_600_000 ? old.step : 0;
        // Where the card cannot be measured, or has little room, it starts with a more careful way.
        const from = !sp ? 0 : Math.max(kept, !before.exact ? 1 : before.freeMb - shareMb! - this.opts.marginMb < sp.goodMb ? 2 : 0);
        if (sp && sp.ramMb > ramFreeMb) this.note(`${brain.row.name} needs about ${mb(sp.ramMb)} MB of ordinary memory and ${mb(ramFreeMb)} MB is free. It will be slow until other programs are closed.`);
        let step = from, once = false;
        const commit = shared ? await this.d.commitFreeMb?.() : undefined;
        if (wideMb) borrowed = await this.d.borrow!(brain, wideMb, before.freeMb - this.opts.marginMb, lease.abort!.signal);
        for (;;) {
          const spec = await (this.d.brain(id) ?? brain).engineSpec!(this.d.env, shared ? { step, keepFreeMb: Math.max(LOAD_FREE_MB, this.opts.marginMb) + shareMb, ramFreeMb, ramTotalMb: Math.floor(os.totalmem() / 1048576), ...(commit === undefined ? {} : { commitFreeMb: commit - before.freeMb }) } : undefined, borrowed ? { step, ...borrowed.wide } : undefined);
          try { proc = await this.d.supervisor.start(spec, lease.abort!.signal); break; } catch (e) {
            if (borrowed && !borrowed.alive) throw new Error(borrowed.why || 'another PC left');
            if (!(shared || borrowed) || !(e as any).stoppedLoading || lease.abort!.signal.aborted) throw e;
            // It crashed and its log does not say why, so it need not be this way of loading: once more the same, before a slower one.
            if (!once && !borrowed && this.d.whyStopped && !this.d.whyStopped(id) && !this.d.crashed?.(id)) {
              once = true; this.note(`${brain.row.name} stopped while loading and did not say why. Trying the same once more.`);
              await this.settle().catch(() => { /* not measured just now: the engine measures for itself */ });
              if (lease.abort!.signal.aborted) throw new Error('start cancelled');
              continue;
            }
            if (!this.d.crashed?.(id) && ++step >= (borrowed ? 2 : SPLITS)) throw e;
            this.note(`${brain.row.name} could not be loaded that way. ${borrowed ? 'Trying again with another division between the PCs.' : 'Trying again with less of it on the graphics card.'}`);
            await this.settle().catch(() => { /* not measured just now: the engine measures for itself */ });
            if (lease.abort!.signal.aborted) throw new Error('start cancelled');
          }
        }
        lease.step = step;
        if (step > from && !borrowed) this.steps.set(id, { step, at: Date.now() });
        if (this.leases.get(brain.row.id) !== lease) { borrowed?.end(); await proc.stop(); return; }   // unloaded while starting
        lease.proc = proc;
        const lender = borrowed, used = () => lease.used === true;
        const gone = (expected: boolean) => {
          lender?.end();
          if (this.leases.get(brain.row.id) === lease) {
            // It ran out of room, or the card stopped it: less of it goes on the card for a while.
            if (!expected && !this.d.crashed?.(id) && lease.shared) this.steps.set(id, { step: Math.min(SPLITS - 1, (lease.step ?? 0) + 1), at: Date.now() });
            this.leases.delete(brain.row.id);
            this.running.delete(brain.row.id);
            if (!expected && this.kept.has(id)) this.keptWhy.set(id, { at: this.now(), why: this.why(id) || 'It stopped by itself', failed: true });
            if (!expected) { const why = lender?.why || this.why(id); this.note(`${brain.row.name} stopped unexpectedly; its memory is counted as free again${why ? '. ' + why : ''}`); }
            this.emit('engine-exit', brain.row.id, expected);
            // One that is only kept ready has its own rest: see keptWhy.
            if (!expected && !used() && (!this.kept.has(id) || this.queue.some(t => t.brainId === id))) this.fell(brain);
            this.pump();
          }
        };
        proc.onExit(gone);
        const after = this.lastReading = await this.d.gpu.measure(true);
        lease.vramMb = apart ? 0 : Math.max(0, before.freeMb - after.freeMb);
        // It stopped before anybody listened for that.
        if (!proc.alive && this.leases.get(id) === lease) gone(false);
        if (this.leases.get(id) !== lease) { this.pump(); return; }
        lease.state = 'idle';
        this.keptWhy.delete(brain.row.id);
        lease.loadedAt = lease.lastUsed = this.now();      // a slow load is not time in which nobody needed it
        this.loadTimes.set(brain.row.id, Date.now() - began);
        this.note(apart ? `${brain.row.name} is loaded and works on the processor.` : borrowed ? `${brain.row.name} is loaded on this PC (${mb(lease.vramMb)} MB) and on ${borrowed.names.join(' and ')} together. ${mb(after.freeMb)} MB free now.` : shared ? `${brain.row.name} is loaded, on the graphics card (${mb(lease.vramMb)} MB) and in ordinary memory together. ${mb(after.freeMb)} MB free now.` : lease.vramMb > 50 ? `${brain.row.name} is loaded and took ${mb(lease.vramMb)} MB. ${mb(after.freeMb)} MB free now.` : `${brain.row.name} is ready. It takes its memory (about ${mb(lease.reserveMb)} MB) only while working.`);
      } catch (e) {
        if (this.leases.get(brain.row.id) === lease) this.leases.delete(brain.row.id);
        borrowed?.end();
        await proc?.stop();                      // it had started, but something went wrong after that: nothing may stay behind unseen
        let msg = (e as Error).message;
        if (msg !== 'start cancelled' && !lease.abort!.signal.aborted) {
          if ((e as any).stoppedLoading) { const why = this.why(brain.row.id); if (why) msg += '. ' + why; }
          this.note(`${brain.row.name} could not be loaded: ${msg}`);
          if (this.kept.has(brain.row.id)) this.keptWhy.set(brain.row.id, { at: this.now(), why: msg, failed: true });
          // Fail the job that asked, so nothing waits for ever on a model that cannot start.
          if (this.queue.includes(t)) { this.take(t); t.reject(new Error(`Could not load ${brain.row.name}: ${msg}`)); }
        }
      }
      this.pump();
    })();
  }

  /** Its engine stopped before it had a turn. A few times it is started anew; then everything that waits for it hears why, or it would be loaded for ever. */
  private fell(brain: Brain) {
    const id = brain.row.id, n = (this.falls.get(id) ?? 0) + 1;
    this.falls.set(id, n);
    if (n < MOST_FALLS) return;
    this.falls.delete(id);
    const why = this.why(id), what = 'its engine stopped several times right after starting', all = why ? what + '. ' + why : what, msg = `Could not load ${brain.row.name}: ${all}`;
    this.note(msg);
    for (const t of this.queue.filter(q => q.brainId === id)) { this.take(t); t.reject(new Error(msg)); }
  }

  /** The settings of a model were changed. If it is loaded it is stopped, as soon as it has nothing to do, and the next turn starts it with the new ones. */
  async renew(brainId: string): Promise<void> {
    const l = this.leases.get(brainId);
    if (l?.state === 'idle') await this.unload(brainId, 'its settings were changed', false); else if (l) l.stale = true;
  }

  /** Stop one model's engine and wait for the memory to show as free. learn false: what it took says nothing about the next start, because its settings changed. */
  async unload(brainId: string, why = 'asked', learn = true): Promise<boolean> {
    const lease = this.leases.get(brainId);
    if (!lease) return false;
    this.leases.delete(brainId);
    this.running.delete(brainId);
    lease.abort?.abort();
    const peak = Math.max(lease.vramMb, lease.peakMb);
    this.leaving++;
    try {
      if (lease.proc) await lease.proc.stop();
      // Remembered use only ever goes up: a low reading (a model unloaded before it did any work) proves nothing.
      if (learn && !lease.shared && !lease.wide && !lease.apart && this.lastReading?.exact && peak > (this.d.remembered?.(brainId) ?? 0) && peak > 200) this.d.remember?.(brainId, peak);
      await this.settle();
    } finally { this.leaving--; }
    if (this.kept.size) this.pump();
    this.note(`Unloaded ${lease.name}: ${why}. ${mb(this.lastReading?.freeMb)} MB free now.`);
    return true;
  }

  /** Stop every engine Atlas started. Used by Pause, Stop and shutdown. */
  async stopAllEngines(why: string): Promise<GpuReading | null> {
    const ids = [...this.leases.keys()];
    await Promise.all(ids.map(id => this.unload(id, why)));
    await this.d.supervisor.stopAll();
    this.lastReading = await this.d.gpu.measure(true).catch(() => this.lastReading);
    this.emit('change');
    return this.lastReading;
  }

  /** After a stop, wait until measured free memory stops rising. */
  private async settle() {
    const end = Date.now() + this.opts.settleMs;
    let last = -1;
    while (Date.now() < end) {
      const r = this.lastReading = await this.d.gpu.measure(true);
      if (!r.exact || (last >= 0 && r.freeMb <= last + 16)) break;
      last = r.freeMb;
      await sleep(Math.min(250, this.opts.settleMs));
    }
  }

  private async tick() {
    const r = this.lastReading = await this.d.gpu.measure(true);
    // Track the most memory a busy model has used, to remember for next time.
    const busy = [...this.leases.values()].filter(l => l.state === 'busy');
    if (r.exact && busy.length === 1 && this.leases.size === 1 && !busy[0].apart) {
      const used = busy[0].baselineFreeMb - r.freeMb;
      if (used > busy[0].peakMb) busy[0].peakMb = used;
    }
    // While a model was loading, another program gave memory back: the model seems to have taken less than it did. A text model has all it needs
    // from the start, so once the card holds about as much as all of them need, what they have is not held back for them a second time.
    const here = [...this.leases.values()].filter(l => !l.apart);
    if (r.exact && !this.leaving && here.every(l => l.state !== 'loading') && r.usedMb >= here.reduce((n, l) => n + l.reserveMb, 0) * 0.7) {
      for (const l of here) if (!l.shared && !l.wide && l.vramMb < l.reserveMb * 0.7 && this.d.brain(l.brainId)?.row.kind === 'builtin-text') l.vramMb = l.reserveMb;
    }
    const gone = this.missing(), back = gone.some(b => this.keptWhy.get(b.row.id)?.ours), after = this.opts.idleUnloadMs || (back ? KEPT_BACK_MS : 0);
    if (after > 0) {
      for (const l of [...this.leases.values()]) {
        if (l.state === 'idle' && !this.kept.has(l.brainId) && this.now() - l.lastUsed > after) await this.unload(l.brainId, 'not used for a while');
      }
    }
    this.emit('change');
    if (this.queue.length || gone.length || [...this.leases.values()].some(l => l.state === 'idle' && this.kept.has(l.brainId) && (l.stale || l.shared))) this.pump();
  }
}
