// Shared Model Split: a model that is too big for the card of one PC runs on the cards of several PCs together.
//
// The engine can already place parts of a model on another computer (llama.cpp's RPC backend), but its own line between
// computers has no sign-in and no encryption. So it never touches the network here:
//
//   engine on this PC <-> a port on 127.0.0.1 <-> the sealed line to the other PC's door <-> 127.0.0.1 there <-> the program that lends its card
//
//   - Lending is off until the owner of a card says yes, for each PC by itself. Using other PCs' cards is off until the owner says so.
//   - The card is lent through the Governor like any other work: it waits its turn, is measured, and Pause, Stop and heat end it.
//   - The owner of a card comes first: when their own work waits for it, the loan ends at the next quiet moment.
//   - Both sides give a sign of life every few seconds. Silence ends the loan on both.
//   - One card is lent to one PC at a time, and never on to a third (see People.mayUse).
//
// It gives room, not speed: the PCs take turns on every word. A model that fits on one card stays on one card.
import { idleUseMb } from './gpu.ts';
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Transform, type Duplex } from 'node:stream';
import { EventEmitter } from 'node:events';
import type { Store } from './store.ts';
import type { Governor, Grant } from './governor.ts';
import type { People } from './people.ts';
import type { Pool } from './pool.ts';
import type { Brain, BrainRow, EngineEnv } from './brains/types.ts';
import type { EngineSpec } from './engines/supervisor.ts';
import { LLAMA_BUILD, type Backend } from './engines/manifest.ts';
import { Refused, SplitGuard } from './split-guard.ts';
import { log } from './log.ts';

class SplitError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

/** The place of a loan in the Governor's line. No brain can have this name: theirs are made of other letters. */
export const LOAN = '=loan';
/** Each PC that joins in needs room to work in, next to its part of the model. */
const WORK_MB = 400;
/** The least a PC must have to offer. Less is not worth a stop on the way. */
const LEAST_MB = 1500;
/** The desktop takes a little more or less from one moment to the next. */
const SWAY_MB = 256;
const MOST_LINES = 8;
const CACHE_MB = 40_000, DISK_SPARE_MB = 20_000;
export type SplitTiming = { beatMs: number; silentMs: number; quietMs: number; waitMs: number };
const TIMING: SplitTiming = { beatMs: 5000, silentMs: 20_000, quietMs: 3000, waitMs: 20_000 };

/** What another PC says it could lend, as its door tells it. */
export type Offer = { freeMb: number; totalMb: number; build: string };
/** How the engine is told to share a model out. take: MB for each other PC, in the order of `at`, and for this one last. */
export type Wide = { step: number; at: string[]; take: number[]; device?: string };
/** Cards of other PCs, held for one model of this PC. */
export type Borrowed = { wide: Omit<Wide, 'step'>; names: string[]; ids: string[]; why: string; alive: boolean; end(): void };
/** The program that lends the card, and how it is started. Tests put a stand-in here. */
export type LendProgram = { cmd: string; args: string[]; env?: Record<string, string>; box?: EngineSpec['box'] };

export type SplitDeps = {
  store: Store; governor: Governor; people: People; pool: Pool; logDir: string; cacheDir: string;
  switchOpen: () => boolean; mayShare: () => boolean;
  /** The lending program for this PC's card. Null: this computer has no card that can be lent. */
  program: () => Promise<LendProgram | null>;
  /** Can the lending program be locked in on this PC? */
  boxed?: () => boolean;
  /** The models of this PC, to say which of them run on several PCs. */
  brains?: () => Brain[];
  /** How the engine calls this PC's own card. */
  device: () => Promise<string | undefined>;
  timing?: Partial<SplitTiming>;
};

type Loan = { id: string; who: string; name: string; mb: number; since: number; grant: Grant; at: { host: string; port: number }; lines: Set<Duplex>; kept: number; beat: number; moved: number; ended: boolean };

/** What the engine is told, for a model shared out over PCs. First Atlas's own division; if that cannot be loaded, the engine measures and divides. */
export function wideArgs(w: Wide): string[] {
  const names = w.at.map((_, i) => 'RPC' + i);
  return ['--rpc', w.at.join(','), ...(w.device ? ['--device', [...names, w.device].join(',')] : []),
    ...(w.step === 0 ? ['-ngl', '999', '--fit', 'off', '--tensor-split', w.take.join(',')] : ['--fit', 'on', '--fit-target', '1024'])];
}

/**
 * Who holds how much. This PC takes as much as it can, because what is here needs no trip over the network, and as few
 * other PCs as possible join in. Null when it does not fit. Every card keeps some room, because a model is cut between whole layers.
 */
export function shareOut(needMb: number, hereMb: number, offers: { id: string; freeMb: number }[]): { here: number; from: { id: string; takeMb: number; askMb: number }[] } | null {
  const here = Math.max(0, Math.floor(hereMb * 0.92)); let left = Math.ceil(needMb * 1.03) - here;
  const from: { id: string; takeMb: number; askMb: number }[] = [];
  for (const o of [...offers].filter(x => x.freeMb >= LEAST_MB).sort((a, b) => b.freeMb - a.freeMb)) {
    if (left <= 0) break;
    const take = Math.min(left, Math.floor((o.freeMb - WORK_MB) * 0.92));
    left -= take;
    from.push({ id: o.id, takeMb: take, askMb: Math.min(o.freeMb, Math.ceil(take / 0.92) + WORK_MB) });
  }
  return left > 0 || !from.length ? null : { here, from };
}

const gb = (mb: number) => (mb / 1024).toFixed(1);
/** After a message that took long to read, all lines wait as long again. So nobody who borrows can keep Atlas from its other work. */
let restUntil = 0;
/** Joins two lines: what comes in on one goes out on the other, and when one ends, so does the other. Nothing passes that the guard did not read. a: the side of the engine. refused: told once, when something did not add up. */
function join(a: Duplex, b: Duplex, guard: SplitGuard, moved?: () => void, refused?: (why: string) => void) {
  let cut = false;
  for (const [x, y, read] of [[a, b, (c: Buffer) => guard.ask(c)], [b, a, (c: Buffer) => guard.answer(c)]] as const) {
    (x as net.Socket).setNoDelay?.(true); (x as net.Socket).setTimeout?.(0);
    x.on('error', () => { x.destroy(); y.destroy(); }); x.on('close', () => y.destroy());
    if (moved) x.on('data', moved);
    const gate = new Transform({ transform(c: Buffer, e, next) {
      if (cut) { next(); return; }
      const began = performance.now(); if (began < restUntil) { setTimeout(() => this._transform(c, e, next), restUntil - began); return; }
      try { for (const part of read(c)) this.push(part); const took = performance.now() - began; if (took > 50) restUntil = began + 2 * took; next(); }
      catch (e) { cut = true; a.destroy(); b.destroy(); next(); refused?.(e instanceof Refused ? e.message : String((e as Error).name)); }
    } });
    x.pipe(gate).pipe(y);
  }
}

export class Split extends EventEmitter {
  private d: SplitDeps; private t: SplitTiming;
  private loan: Loan | null = null; private opening = false;
  private out = new Set<Borrowed>();
  private timer: NodeJS.Timeout | null = null;
  private said: string[] = [];               // the last things that happened, for the screen
  private started: LendProgram | null = null;
  /** The loan, dressed as a brain: that is how the Governor makes room for it, measures it and ends it. */
  readonly brain: Brain;

  constructor(d: SplitDeps) {
    super(); this.d = d; this.t = { ...TIMING, ...(d.timing ?? {}) };
    const self = this;
    this.brain = {
      get row(): BrainRow { return { id: LOAN, name: self.wants ? `This card, lent to ${self.wants.name}` : 'This card, lent', kind: 'builtin-text', config: {} }; },
      managed: true, place: 'this-pc', usesLocalGpu: true, caps: { text: false, image: false, canContinue: false },
      needMb: () => self.wants?.mb ?? Infinity,
      async engineSpec(_env: EngineEnv): Promise<EngineSpec> {
        const p = self.started; if (!p) throw new Error('nothing to lend');
        return { label: 'Lending this card', cmd: p.cmd, args: p.args, env: p.env, box: p.box, healthPath: '', healthPort: true, logFile: path.join(d.logDir, 'engine-loan.log'), readyTimeoutMs: 60_000 };
      },
    };
  }
  private wants: { name: string; mb: number } | null = null;

  start() { this.timer = setInterval(() => this.tick(), Math.min(1000, this.t.beatMs)); this.timer.unref(); this.d.people.on('removed', this.gone); this.d.people.on('revoked', this.gone); this.d.pool.addListener('change', this.poolChanged); }
  stop() {
    if (this.timer) clearInterval(this.timer); this.timer = null;
    this.d.people.off('removed', this.gone); this.d.people.off('revoked', this.gone); this.d.pool.off('change', this.poolChanged);
    for (const b of [...this.out]) b.end();
    void this.endLoan('Atlas is closing');
  }
  private gone = (id: string) => { if (this.loan?.who === id) void this.endLoan('that PC may no longer come in'); };
  /** The pool was turned off, or a PC left it: what it lent is let go at once. */
  private poolChanged = () => { const ids = new Set(this.d.pool.on() ? this.d.pool.ids() : []); for (const b of [...this.out]) if (b.ids.some(id => !ids.has(id))) { b.why = 'that PC is no longer linked'; b.end(); } };
  private tell(what: string) { this.said = [what, ...this.said].slice(0, 5); this.d.governor.tell(what); log('split', what); this.emit('change'); }

  // ---------- the owner's choices

  /** May models of this PC use the cards of other PCs? */
  uses(): boolean { return this.d.store.getSetting<boolean>('split.use', false) === true; }
  /** The PCs the owner picked to run big models with. Null: every linked PC that lends its card, also one that is linked later. */
  private picks(): string[] | null { const v = this.d.store.getSetting<any>('split.pcs', null); return Array.isArray(v) ? v.filter(x => typeof x === 'string') : null; }
  private picked(id: string): boolean { return this.uses() && (this.picks()?.includes(id) ?? true); }
  /** For each PC: true, or until when. */
  private lendTo(): Record<string, true | number> { const v = this.d.store.getSetting<any>('split.lend', {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  lends(who: string): boolean { const to = this.lendTo(), v = Object.hasOwn(to, who) ? to[who] : 0; return this.d.people.get(who)?.pc === true && (v === true || v > Date.now()); }
  /** Until when, if it is not for always. */
  lendsUntil(who: string): number | null { const v = this.lends(who) ? this.lendTo()[who] : true; return v === true ? null : v; }
  set(b: any) {
    if (typeof b?.use !== 'boolean') throw new SplitError(400, 'Yes or no is needed');
    if (b.pcs !== undefined) this.pick(b.pcs);
    if (b.use !== this.uses()) {
      this.d.store.setSetting('split.use', b.use);
      this.d.store.logChange('owner', `Running one model on several PCs was turned ${b.use ? 'on' : 'off'}: big models ${b.use ? 'may use' : 'no longer use'} the cards of other PCs`, null, null);
      if (!b.use) for (const x of [...this.out]) { x.why = 'Running one model on several PCs was turned off'; x.end(); }
      this.emit('change'); void this.d.pool.checkAll();
    }
    return this.view();
  }
  /** Its owner said yes to this PC asking for its card (asks.ts): it takes part from now on, and no other PC
   *  that was not chosen. With every PC of the pool ticked, PCs that are linked later take part too, as on the screen. */
  include(id: string) {
    const all = this.d.pool.ids(), now = !this.uses() ? [id] : this.picks()?.filter(x => all.includes(x)).concat(id) ?? null;
    this.set({ use: true, pcs: now && all.every(x => now.includes(x)) ? null : now });
  }
  private pick(pcs: unknown) {
    const { store, pool } = this.d, names = new Map(pool.view().peers.map(p => [p.id, p.name]));
    if (pcs !== null && !(Array.isArray(pcs) && pcs.length > 0 && pcs.every(id => typeof id === 'string' && names.has(id)))) throw new SplitError(400, 'Pick at least one linked PC');
    const now = pcs === null ? null : [...new Set(pcs as string[])];
    if (JSON.stringify(now) === JSON.stringify(this.picks())) return;
    store.setSetting('split.pcs', now);
    store.logChange('owner', now ? `Big models may run together with these PCs: ${now.map(id => names.get(id)).join(', ')}` : 'Big models may run together with every linked PC that lends its card', null, null);
    for (const x of [...this.out]) if (now && x.ids.some(id => !now.includes(id))) { x.why = 'that PC was taken off the list for big models'; x.end(); }
    this.emit('change');
  }
  async setLend(b: any) {
    if (typeof b?.on !== 'boolean') throw new SplitError(400, 'Yes or no is needed');
    if (b.minutes !== undefined && b.minutes !== null && ![60, 480].includes(b.minutes)) throw new SplitError(400, 'Choose 1 hour, 8 hours, or always');
    const p = typeof b.id === 'string' ? this.d.people.get(b.id) : null;
    if (!p?.pc) throw new SplitError(404, 'That PC is not a guest of this one');
    const now = { ...this.lendTo() };
    if (b.on) now[p.id] = b.minutes ? Date.now() + b.minutes * 60_000 : true; else delete now[p.id];
    for (const id of Object.keys(now)) if (!this.d.people.get(id)) delete now[id];
    this.d.store.setSetting('split.lend', now);
    this.d.store.logChange('owner', `Lending this graphics card was turned ${b.on ? 'on' : 'off'} for a PC: ${p.name}${b.on && b.minutes ? ` (${b.minutes / 60} h)` : ''}`, null, null);
    if (!b.on && this.loan?.who === p.id) await this.endLoan('the owner stopped lending');
    if (!Object.keys(now).length) this.tidyCache(0);
    this.emit('change'); return this.view();
  }
  /** The owner wants the card back now. */
  async takeBack() { if (this.loan) await this.endLoan('the owner took the card back'); return this.view(); }

  view() {
    const { pool, people, governor } = this.d, r = governor.lastReading, l = this.loan;
    const others = pool.splits().map(p => ({ id: p.id, name: p.name, offer: p.offer ? { freeMb: p.offer.freeMb, totalMb: p.offer.totalMb, idleMb: this.idleOf(p.offer) } : null, words: this.offerWords(p), on: this.picked(p.id), state: this.offerState(p) }));
    const here = this.canLend() && r ? { totalMb: r.totalMb, freeMb: this.roomHere(), idleMb: Math.max(this.roomHere(), r.totalMb - idleUseMb(r.totalMb) - governor.opts.marginMb) } : null;
    return { use: this.uses(), poolOn: pool.on(), here, others, /** With nothing loaded on any of them: what suits these PCs goes by this. */ togetherMb: (here?.idleMb ?? 0) + others.reduce((n, o) => n + (o.on && (o.state === 'ready' || o.state === 'busy') ? o.offer!.idleMb : 0), 0),
      models: (this.d.brains?.() ?? []).flatMap(b => { const w = this.wideNeed(b); return w ? [{ id: b.row.id, name: b.row.name, needMb: w }] : []; }),
      guests: people.list().filter(p => p.pc).map(p => ({ id: p.id, name: p.name, on: this.lends(p.id), until: this.lendsUntil(p.id) })),
      lent: l && !l.ended ? { name: l.name, mb: l.mb, since: l.since } : null,
      using: [...this.out].flatMap(b => b.names), said: this.said, boxed: this.d.boxed?.() ?? true };
  }
  private offerState(p: { reachable: boolean; offer: Offer | null }): 'away' | 'asks' | 'older' | 'busy' | 'ready' {
    return !p.reachable ? 'away' : !p.offer ? 'asks' : p.offer.build !== LLAMA_BUILD ? 'older' : p.offer.freeMb < LEAST_MB ? 'busy' : 'ready';
  }
  private offerWords(p: { name: string; reachable: boolean; offer: Offer | null }): string {
    const s = this.offerState(p);
    return s === 'away' ? `${p.name} is not answering` : !p.offer ? `${p.name} does not lend its graphics card to this PC. Its owner can turn that on there`
      : s === 'older' ? `${p.name} has another version of Atlas. Both PCs need the same one for this`
      : s === 'busy' ? `The graphics card of ${p.name} is in use just now` : `${p.name} has ${gb(p.offer.freeMb)} GB to lend`;
  }

  // ---------- lending this PC's card

  canLend(): boolean { const r = this.d.governor.lastReading; return !!r?.exact && !r.builtIn && r.kind !== 'system' && r.kind !== 'apple'; }
  /** What the card would hold if Atlas's own models made way. */
  private roomHere(): number {
    const g = this.d.governor, r = g.lastReading; if (!r) return 0;
    const own = g.snapshot().loaded.reduce((n, l) => n + l.vramMb, 0);
    // A model that is only being made ready gives way: counted is what was free before it began.
    const quiet = g.snapshot().loaded.find(l => l.quietFrom !== undefined)?.quietFrom ?? 0;
    return Math.max(0, Math.min(r.totalMb, Math.max(r.freeMb, quiet) + own) - g.opts.marginMb);
  }
  /** For the door: what this guest could borrow. Undefined when the owner did not say yes: the guest learns nothing more. */
  offerFor(who: string): Offer | undefined {
    if (!this.lends(who) || !this.canLend()) return undefined;
    const s = this.d.governor.snapshot(), mine = this.loan?.who === who;
    const busy = !this.d.switchOpen() || this.d.store.getSetting('others.allowed', true) !== true || this.opening || (!!this.loan && !mine) || (!mine && (s.loaded.some(l => l.state !== 'idle' && l.quietFrom === undefined) || s.queue.length > 0));
    return { freeMb: busy ? 0 : Math.max(0, this.roomHere() - SWAY_MB), totalMb: this.d.governor.lastReading!.totalMb, build: LLAMA_BUILD };
  }
  lent(): boolean { return !!this.loan && !this.loan.ended; }

  async lend(who: string, b: any): Promise<{ id: string }> {
    const p = this.d.people.get(who);
    if (!p || p.paused || !this.lends(who)) throw new SplitError(403, 'This PC does not lend its graphics card to you');
    if (b?.build !== LLAMA_BUILD) throw new SplitError(409, 'another version');
    if (!Number.isInteger(b.mb) || b.mb < LEAST_MB || b.mb > 10_000_000) throw new SplitError(400, 'How much memory?');
    if (this.loan?.who === who) await this.endLoan('that PC began again');       // it lost its end of the loan
    await this.ending;             // the last loan may still be giving its memory back
    await this.d.governor.measure();
    const offer = this.offerFor(who);
    if (!offer?.freeMb || this.opening || this.loan || offer.freeMb + SWAY_MB < b.mb) throw new SplitError(409, 'busy');
    this.opening = true;
    const id = crypto.randomBytes(12).toString('hex');
    let slow: NodeJS.Timeout | undefined;
    try {
      try { this.started = await this.d.program(); }
      catch (e) { log('split', 'the program that lends the card could not be made ready', { error: (e as Error).message }); this.tell('This graphics card could not be lent, because Atlas could not start the lending program with reduced rights.'); throw e; }
      if (!this.started) throw new SplitError(409, 'busy');
      this.wants = { name: p.name, mb: b.mb };
      this.tidyCache(CACHE_MB);
      // Only for the wait until the card is free. The program's first start ever can take most of a minute, and has a limit of its own.
      slow = setTimeout(() => { if (!this.d.governor.snapshot().loaded.some(x => x.brainId === LOAN)) this.d.governor.cancel(id, 'busy'); }, this.t.waitMs);
      const grant = await this.d.governor.acquire({ id, brainId: LOAN, userId: who, priority: p.priority });
      const u = new URL(grant.engineUrl!);
      const now = Date.now();
      this.loan = { id, who, name: p.name, mb: b.mb, since: now, grant, at: { host: u.hostname, port: Number(u.port) }, lines: new Set(), kept: 0, beat: now, moved: now, ended: false };
      // The choice may have changed while the card was being made free.
      if (!this.lends(who) || !this.d.switchOpen()) { await this.endLoan('the owner stopped lending'); throw new SplitError(409, 'busy'); }
      this.tell(`This graphics card is lent to ${p.name} for part of a big model (${gb(b.mb)} GB).`);
      return { id };
    } catch (e) { if (!this.loan) { await this.d.governor.unload(LOAN, 'it was not lent after all').catch(() => false); this.wants = null; } throw e instanceof SplitError ? e : new SplitError(409, 'busy'); }
    finally { if (slow) clearTimeout(slow); this.opening = false; }
  }
  private mine(who: string, id: unknown): Loan | null { const l = this.loan; return l && l.who === who && l.id === id && !l.ended ? l : null; }
  beat(who: string, id: unknown): { ok: boolean } { const l = this.mine(who, id); if (l) l.beat = Date.now(); return { ok: !!l }; }
  async giveBack(who: string, id: unknown): Promise<{ ok: true }> { if (this.mine(who, id)) await this.endLoan('it is no longer needed'); return { ok: true }; }

  /** The door hands over a line that a guest opened for its loan. False: it is not let in. */
  line(who: string, id: unknown, sock: Duplex, head: Buffer): boolean {
    const l = this.mine(who, id);
    if (!l || !this.lends(who) || l.lines.size >= MOST_LINES) return false;
    const to = net.connect(l.at.port, l.at.host);
    l.lines.add(sock); sock.once('close', () => l.lines.delete(sock));
    sock.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: atlas-split\r\n\r\n');
    if (head.length) sock.unshift(head);
    join(sock, to, new SplitGuard({ mayKeep: bytes => this.mayKeep(l, bytes) }), () => { l.moved = Date.now(); }, why => {
      log('split', `a line to this graphics card was cut, because of a message that does not add up: ${why}`);
      void this.endLoan('it sent something that does not add up, so Atlas cut the line');
    });
    return true;
  }

  /** May the lending program keep these bytes of a model? Not without end: whoever borrows could fill the disk with them. */
  private mayKeep(l: Loan, bytes: number): boolean {
    try {
      const mb = bytes / 1048576, disk = fs.statfsSync(this.d.cacheDir);
      if (l.kept + mb > CACHE_MB || Number(disk.bavail) * Number(disk.bsize) / 1048576 - mb < DISK_SPARE_MB) return false;
      l.kept += mb; return true;
    } catch { return false; }
  }

  private ending: Promise<void> = Promise.resolve();
  private endLoan(why: string): Promise<void> { if (this.loan && !this.loan.ended) this.ending = this.endNow(this.loan, why); return this.ending; }
  private async endNow(l: Loan, why: string) {
    l.ended = true;
    for (const s of l.lines) s.destroy();
    l.grant.release();
    // Not kept for later like a model: the memory goes back at once.
    await this.d.governor.unload(LOAN, `the loan to ${l.name} ended`).catch(() => false);
    if (this.loan === l) { this.loan = null; this.wants = null; }
    this.tell(`This graphics card is no longer lent to ${l.name}: ${why}.`);
  }

  /** The lending program keeps the parts it was sent, so a model loads quickly the next time. Oldest first, they make way. */
  private tidyCache(mostMb: number) {
    try {
      const MB = 1048576, files: { f: string; mb: number; at: number }[] = [];
      // The lending program writes here. Whatever it left, and however it closed it off, the rest is tidied all the same.
      const walk = (dir: string) => {
        let in_: fs.Dirent[]; try { in_ = fs.readdirSync(dir, { withFileTypes: true }); } catch { try { fs.chmodSync(dir, 0o700); in_ = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } }
        for (const e of in_) { const f = path.join(dir, e.name); if (e.isDirectory()) { walk(f); continue; } try { const s = fs.lstatSync(f); files.push({ f, mb: s.size / MB, at: s.mtimeMs }); } catch { /* gone meanwhile */ } }
      };
      if (!fs.existsSync(this.d.cacheDir)) return;
      walk(this.d.cacheDir);
      const disk = fs.statfsSync(this.d.cacheDir); let free = Number(disk.bavail) * Number(disk.bsize) / MB, sum = files.reduce((n, x) => n + x.mb, 0);
      for (const x of files.sort((a, b) => a.at - b.at)) { if (sum <= mostMb && free >= DISK_SPARE_MB) break; try { fs.rmSync(x.f, { force: true }); sum -= x.mb; free += x.mb; } catch { /* in use, or closed off: the next one */ } }
    } catch (e) { log('split', 'the kept parts could not be tidied: ' + (e as Error).message); }
  }

  /** What was lent for a while is over: the switch goes back by itself, and the kept parts go when nobody may borrow any more. */
  private expire() {
    const to = this.lendTo(), now = Date.now(), over = Object.keys(to).filter(id => to[id] !== true && (to[id] as number) <= now); if (!over.length) return;
    for (const id of over) delete to[id];
    this.d.store.setSetting('split.lend', to);
    for (const id of over) this.d.store.logChange('Atlas', `Lending this graphics card ended for a PC, because the time was up: ${this.d.people.get(id)?.name ?? ''}`, null, null);
    const last = !Object.keys(to).length, tidy = () => { if (last) this.tidyCache(0); };
    if (this.loan && over.includes(this.loan.who)) void this.endLoan('the time was up').then(tidy); else tidy();
    this.emit('change');
  }

  private tick() {
    this.expire();
    const l = this.loan; if (!l || l.ended) return;
    const now = Date.now(), g = this.d.governor;
    if (!g.isRunning(LOAN)) return void this.endLoan('the program that lends it stopped');           // Pause, Stop, heat, or it failed
    if (now - l.beat > this.t.silentMs) return void this.endLoan('that PC went silent');
    if (!this.lends(l.who) || this.d.people.get(l.who)?.paused) return void this.endLoan('the owner stopped lending');
    // Whoever works at this PC comes first. An answer that is being written is not cut off: it waits for the first quiet moment.
    const waits = g.snapshot().queue.some(t => t.brainId !== LOAN && !this.d.people.get(t.userId)?.pc && /graphics card/.test(t.reason));
    if (waits && now - l.moved > this.t.quietMs) void this.endLoan('this PC needs it for its own work');
  }

  // ---------- borrowing the cards of other PCs

  /** Does this model need more than this PC's card, and could other PCs help? null: this has nothing to do with it. */
  bigger(b: Brain): { needMb: number } | null {
    const need = this.uses() && this.d.pool.on() ? this.wideNeed(b) : null;
    return need ? { needMb: need } : null;
  }
  /** What a model of this PC needs when it is too big for this PC alone. Null: it is not. */
  private wideNeed(b: Brain): number | null {
    const r = this.d.governor.lastReading, need = b.wideMb?.() ?? null;
    if (!need || !r?.exact || r.builtIn || r.kind === 'system') return null;
    if (need + this.d.governor.opts.marginMb <= r.totalMb) return null;
    // A model of experts shares well with ordinary memory, which is much nearer than another PC.
    const s = this.d.mayShare() ? b.split?.() : null;
    if (s && s.leastMb + this.d.governor.opts.marginMb <= r.totalMb && s.ramMb <= os.totalmem() / 1048576 * 0.75) return null;
    return need;
  }
  /** What another PC can lend while its card is idle. */
  private idleOf(o: Offer): number { return Math.max(o.freeMb, o.totalMb - idleUseMb(o.totalMb) - this.d.governor.opts.marginMb - SWAY_MB); }
  /** What the other PCs could add with their cards idle, in MB, for the advice on the Models screen. now: what they could add at this moment. */
  extraMb(now = false): number {
    if (!this.uses() || !this.d.pool.on()) return 0;
    const free = now ? this.usable().map(o => o.freeMb) : this.d.pool.splits().filter(p => this.picked(p.id) && ['ready', 'busy'].includes(this.offerState(p))).map(p => this.idleOf(p.offer!));
    return free.reduce((n, mb) => n + Math.max(0, Math.floor((mb - WORK_MB) * 0.92)), 0);
  }
  private usable() { return this.d.pool.splits().filter(p => this.picked(p.id) && this.offerState(p) === 'ready').map(p => ({ id: p.id, name: p.name, freeMb: p.offer!.freeMb })); }

  private cardFuller(here: number): boolean { const g = this.d.governor, r = g.lastReading; return !!r && here < r.totalMb - idleUseMb(r.totalMb) - g.opts.marginMb; }
  /** Asked by the Governor before it makes room. why: it needs other PCs and they cannot help now. */
  async plan(b: Brain): Promise<{ needMb: number } | { why: string } | null> {
    const w = this.bigger(b); if (!w) return null;
    await Promise.all([this.d.pool.splitLook(), this.d.governor.measure()]);
    let here = this.roomHere();
    // A model that just stopped may still be giving its memory back: a card that is fuller than at idle is looked at again before Atlas says no.
    for (let i = 0; i < 4 && !shareOut(w.needMb, here, this.usable()) && this.cardFuller(here); i++) {
      await new Promise(ok => { setTimeout(ok, 300); });
      await Promise.all([this.d.pool.splitLook(), this.d.governor.measure()]); here = this.roomHere();
    }
    if (shareOut(w.needMb, here, this.usable())) return w;
    const words = this.d.pool.splits().map(p => (this.picked(p.id) ? this.offerWords(p) : `${p.name} is not picked for big models`));
    return { why: `This model needs about ${gb(w.needMb)} GB of graphics memory, more than this PC and the PCs that lend it their cards have free now (${gb(here)} GB here). ${words.length ? words.join('. ') : 'No other PC is linked'}` };
  }

  /** Borrows what is missing. hereMb: what this PC's card has free for the model at this moment. */
  async borrow(b: Brain, needMb: number, hereMb: number, signal: AbortSignal): Promise<Borrowed> {
    const { pool } = this.d, offers = this.usable(), plan = shareOut(needMb, hereMb, offers);
    if (!plan) throw new Error('the PCs together do not have enough graphics memory free just now');
    const parts: { id: string; name: string; loan: string; server: net.Server; port: number; socks: Set<Duplex> }[] = [];
    let timer: NodeJS.Timeout | null = null;
    const self = this, cut = new AbortController();
    const done: Borrowed = { wide: { at: [], take: [], device: undefined }, names: [], ids: [], why: '', alive: true, end() {
      if (!done.alive) return;
      done.alive = false; cut.abort(); if (timer) clearInterval(timer);
      for (const p of parts) { for (const s of p.socks) s.destroy(); p.server.close(); void pool.splitAsk(p.id, 'return', { id: p.loan }).catch(() => { /* it notices the silence */ }); }
      self.out.delete(done); self.emit('change');
    } };
    try {
      for (const f of plan.from) {
        if (signal.aborted) throw new Error('start cancelled');
        const name = offers.find(o => o.id === f.id)!.name;
        let r: any;
        try { r = await pool.splitAsk(f.id, 'borrow', { mb: f.askMb, build: LLAMA_BUILD }, this.t.waitMs + 70_000, signal); }
        catch (e) { if (signal.aborted) throw new Error('start cancelled'); throw (e as any).status === 409 || (e as any).status === 400 ? new Error(`${name} could not lend its graphics card just now`) : e; }
        if (typeof r?.id !== 'string' || !/^[0-9a-f]{24}$/.test(r.id)) throw new Error(`${name} did not answer in the expected way`);
        const socks = new Set<Duplex>();
        const server = net.createServer(s => {
          socks.add(s); s.once('close', () => socks.delete(s)); s.on('error', () => s.destroy());
          if (socks.size > MOST_LINES * 2) return void s.destroy();
          s.pause();
          pool.splitLine(f.id, r.id, cut.signal).then(far => { if (s.destroyed || !done.alive) { far.destroy(); return; } socks.add(far); far.once('close', () => { socks.delete(far); if (!s.destroyed && done.alive) done.why ||= `${name} took its graphics card back, or left`; }); join(s, far, new SplitGuard({ onlyAnswers: true }), undefined, why => { log('split', `the line to another PC was cut, because of an answer that does not add up: ${why}`); if (done.alive) done.why ||= `${name} sent something that does not add up, so Atlas cut the line`; }); }, () => s.destroy());
        });
        const part = { id: f.id, name, loan: r.id as string, server, port: 0, socks };
        parts.push(part);
        await new Promise<void>((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', () => ok()); });
        part.port = (server.address() as net.AddressInfo).port;
      }
      if (signal.aborted) throw new Error('start cancelled');
    } catch (e) { done.end(); throw e; }
    done.wide = { at: parts.map(p => `127.0.0.1:${p.port}`), take: [...plan.from.map(f => f.takeMb), plan.here], device: await this.d.device() };
    done.names = parts.map(p => p.name); done.ids = parts.map(p => p.id);
    this.out.add(done);
    // A sign of life to each, and from each. Without it a PC that lost its power would leave the engine waiting for a long time.
    const heard = new Map(parts.map(p => [p.id, Date.now()]));
    timer = setInterval(() => {
      for (const p of parts) {
        const lost = (why: string) => { if (!done.alive) return; done.why = why; this.tell(`${b.row.name} lost a part of itself: ${why}.`); done.end(); };
        pool.splitAsk(p.id, 'beat', { id: p.loan }).then(x => { if (x?.ok === true) heard.set(p.id, Date.now()); else lost(`${p.name} took its graphics card back`); }, e => { if ([401, 403, 409].includes(e?.status)) lost(e.message); });
        if (Date.now() - heard.get(p.id)! > this.t.silentMs) lost(`${p.name} is not answering`);
      }
    }, this.t.beatMs);
    timer.unref();
    this.emit('change');
    return done;
  }
}

/** The program beside the text engine that lends a card, for the kinds of engine that can. It is tied to the one card Atlas measures. */
export function lendProgram(have: { backend: Backend; exe: string } | null, cacheDir: string, card?: Record<string, string>): LendProgram | null {
  const device = have && deviceName(have.backend); if (!have || !device || have.backend === 'metal') return null;
  const cmd = path.join(path.dirname(have.exe), process.platform === 'win32' ? 'ggml-rpc-server.exe' : 'ggml-rpc-server');
  if (!fs.existsSync(cmd)) return null;
  fs.mkdirSync(cacheDir, { recursive: true });
  // Named by hand: a program that does not find the card then stops, and never lends the processor instead.
  return { cmd, args: ['-H', '127.0.0.1', '-p', '{port}', '-d', device, '-c'], env: { LLAMA_CACHE: cacheDir + path.sep, ...oneCard(have.backend), ...(card ?? {}) } };
}
export const deviceName = (b: Backend): string | undefined => (b === 'cuda' ? 'CUDA0' : b === 'vulkan' ? 'Vulkan0' : undefined);
/** Only the first NVIDIA card is measured, so only that one is used. */
export const oneCard = (b: Backend): Record<string, string> => (b === 'cuda' && !process.env.CUDA_VISIBLE_DEVICES ? { CUDA_DEVICE_ORDER: 'PCI_BUS_ID', CUDA_VISIBLE_DEVICES: '0' } : {});
