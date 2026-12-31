// Asking another PC to share: "Study PC asks to use this graphics card", with Allow and Decline on the PC that is asked.
//
//   - Only PCs that are linked already can ask (pool.ts), over their sealed line. A stranger cannot make anything appear here.
//   - A question changes nothing. Only the owner of the PC that is asked can say yes, with the PIN if there is one, and a yes
//     does exactly what the switch for it does: split.ts for the graphics card, the owner's switches for taking requests.
//   - One question of each kind waits at a time for each PC. After a No that PC cannot ask the same again for an hour, and
//     after three for a day.
//   - What the other PC writes with its question is text to show, never instructions. It is short and has no odd characters.
//   - The PC that asked comes back for the answer. Questions wait a day and survive a restart on both sides.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Core } from './core.ts';
import { clean } from './pool.ts';
import { log } from './log.ts';

class AskError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

/** card: the graphics card, for a part of a model too big for one PC. work: requests, answered there. */
export type What = 'card' | 'work';
type State = 'waiting' | 'yes' | 'no' | 'over';
/** A question of another PC. who: that PC, as a guest of this one. */
type In = { id: string; who: string; what: What; note: string; at: number; state: State; until: number | null };
/** A question of this PC. peer: the PC that was asked. */
type Out = { id: string; peer: string; what: What; at: number; state: State; until: number | null };
export type AskTiming = { soonMs: number; laterMs: number; waitMs: number };

const HOUR = 3_600_000, DAY = 24 * HOUR;
const TIMING: AskTiming = { soonMs: 3000, laterMs: 15_000, waitMs: DAY };
const KEEP_MS = 7 * DAY;           // how long an answer is kept for a PC that is off
const NOTE = 140;
export const CARD_TIMES = [60, 480];
const isWhat = (v: unknown): v is What => v === 'card' || v === 'work';
/** Also without the signs that turn the direction of a line around or cannot be seen: they could make a question read as another one. */
const plain = (v: unknown) => clean(typeof v === 'string' ? v.replace(/[\p{Cf}\p{Zl}\p{Zp}\x7f-\x9f]/gu, '') : '', NOTE).replace(/\s+/g, ' ');

export class Asks extends EventEmitter {
  private core: Core; private t: AskTiming;
  private ins: In[]; private outs: Out[];
  private noes = new Map<string, number[]>();         // when the owner said No, for each PC and kind
  private timer: NodeJS.Timeout; private asking = false; private askedAt = 0;

  constructor(core: Core, timing: Partial<AskTiming> = {}) {
    super(); this.core = core; this.t = { ...TIMING, ...timing };
    // A table of its own: a question is not a setting, and the record of changed settings must not hold what another PC wrote.
    core.store.db.exec('CREATE TABLE IF NOT EXISTS asks (side TEXT PRIMARY KEY, list TEXT NOT NULL)');
    const list = (side: string) => { try { const v = JSON.parse(core.store.get<{ list: string }>('SELECT list FROM asks WHERE side = ?', side)?.list ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
    this.ins = list('in'); this.outs = list('out');
    core.people.on('removed', this.gone); core.pool.addListener('change', this.tidy);
    this.timer = setInterval(() => { this.tidy(); void this.follow(); }, Math.min(1000, this.t.soonMs)); this.timer.unref();
  }
  stop() { clearInterval(this.timer); this.core.people.off('removed', this.gone); this.core.pool.off('change', this.tidy); }

  private save() {
    for (const [side, list] of [['in', this.ins], ['out', this.outs]] as const) this.core.store.run('INSERT INTO asks (side, list) VALUES (?, ?) ON CONFLICT(side) DO UPDATE SET list = excluded.list', side, JSON.stringify(list));
    this.emit('change');
  }
  private gone = (id: string) => { if (this.ins.some(q => q.who === id)) { this.ins = this.ins.filter(q => q.who !== id); this.save(); } };
  private tidy = () => {
    const now = Date.now(), { pool, people } = this.core, before = JSON.stringify([this.ins, this.outs]);
    for (const q of this.ins) if (q.state === 'waiting') {
      if (now - q.at > this.t.waitMs) q.state = 'over';
      // The owner may have turned it on by hand meanwhile: that is a yes too.
      else if (this.has(q.who, q.what)) { q.state = 'yes'; q.until = this.untilOf(q); }
    }
    this.ins = this.ins.filter(q => now - q.at < KEEP_MS && people.get(q.who)?.pc);
    for (const q of this.outs) if (q.state === 'waiting' && now - q.at > this.t.waitMs + HOUR) q.state = 'over';
    const ids = new Set(pool.ids()); this.outs = this.outs.filter(q => ids.has(q.peer) && now - q.at < KEEP_MS);
    if (JSON.stringify([this.ins, this.outs]) !== before) this.save();
  };

  // ---------- this PC is asked

  /** Does that PC have it already? */
  private has(who: string, what: What): boolean {
    return what === 'card' ? this.core.split.lends(who) : this.core.store.getSetting('others.allowed', true) === true && this.core.ownerSwitch.state === 'open';
  }
  private untilOf(q: In) { return q.what === 'card' ? this.core.split.lendsUntil(q.who) : null; }
  private quiet(who: string, what: What): boolean {
    const list = (this.noes.get(`${who} ${what}`) ?? []).filter(at => Date.now() - at < DAY);
    return list.length >= 3 || list.some(at => Date.now() - at < HOUR);
  }
  /** For the door. who: a linked PC, which came over its sealed line. */
  answer(who: string, what: string, b: any): { id?: string; state: State | 'already' | 'cannot' | 'quiet'; until?: number | null } {
    this.tidy();
    if (what === 'ask') {
      if (!isWhat(b?.what)) throw new AskError(400, 'That is not something to ask for');
      if (this.has(who, b.what)) return { state: 'already' };
      if (b.what === 'card' && !this.core.split.canLend()) return { state: 'cannot' };
      if (this.quiet(who, b.what)) return { state: 'quiet' };
      // Asked twice is still one question, and it keeps its place.
      let q = this.ins.find(x => x.who === who && x.what === b.what && x.state === 'waiting');
      if (q) q.note = plain(b.note);
      else {
        q = { id: crypto.randomBytes(8).toString('hex'), who, what: b.what, note: plain(b.note), at: Date.now(), state: 'waiting', until: null };
        this.ins = [...this.ins.filter(x => x.who !== who || x.what !== b.what), q];
        log('asks', 'a linked PC asks to share', { what: q.what });
      }
      this.save();
      return { id: q.id, state: q.state };
    }
    const q = this.ins.find(x => x.id === b?.id && x.who === who);
    if (!q) return { state: 'over' };
    if (what === 'end' && q.state === 'waiting') { this.ins = this.ins.filter(x => x !== q); this.save(); return { state: 'over' }; }
    return { state: q.state, until: q.until };
  }
  /** The owner here answers. minutes: how long the card is lent; null: until the owner turns it off. */
  async decide(id: string, b: any) {
    if (typeof b?.yes !== 'boolean') throw new AskError(400, 'Yes or no is needed');
    this.tidy();
    const q = this.ins.find(x => x.id === id && x.state === 'waiting'), { split, store, ownerSwitch, people } = this.core;
    if (!q) throw new AskError(404, 'That PC is no longer asking');
    if (!b.yes) { q.state = 'no'; const k = `${q.who} ${q.what}`; this.noes.set(k, [...(this.noes.get(k) ?? []).slice(-2), Date.now()]); this.save(); return this.view(); }
    if (q.what === 'card') {
      if (b.minutes !== null && !CARD_TIMES.includes(b.minutes)) throw new AskError(400, 'Choose 1 hour, 8 hours, or always');
      await split.setLend({ id: q.who, on: true, minutes: b.minutes });
    } else {
      store.setSetting('others.allowed', true);
      if (ownerSwitch.state !== 'open') await ownerSwitch.resume();
      store.logChange('owner', `This PC takes requests again, because a linked PC asked: ${people.get(q.who)?.name ?? ''}`, null, null);
    }
    q.state = 'yes'; q.until = this.untilOf(q); this.noes.delete(`${q.who} ${q.what}`);
    this.save();
    return this.view();
  }

  // ---------- this PC asks

  async ask(b: any) {
    const { pool } = this.core;
    if (!isWhat(b?.what)) throw new AskError(400, 'Choose what to ask for');
    if (b.note !== undefined && (typeof b.note !== 'string' || b.note.length > NOTE)) throw new AskError(400, `The note can have up to ${NOTE} letters`);
    const name = typeof b.peer === 'string' ? pool.nameOf(b.peer) : null; if (!name) throw new AskError(404, 'That PC is not in your pool');
    const r = await pool.shareAsk(b.peer, 'ask', { what: b.what, note: plain(b.note) });
    if (r?.state === 'quiet') throw new AskError(429, `${name} said no to this a short while ago, so it cannot be asked again yet. Talk to its owner.`);
    if (r?.state === 'cannot') throw new AskError(409, `${name} has no graphics card that Atlas can lend. Macs, and graphics built into a processor, cannot lend yet.`);
    if (r?.state === 'already') { await this.granted(b.peer, b.what); return { state: 'already', ...this.view() }; }
    if (r?.state !== 'waiting' || !/^[0-9a-f]{16}$/.test(r.id)) throw new AskError(502, `${name} did not answer in the expected way`);
    this.outs = [...this.outs.filter(q => q.peer !== b.peer || q.what !== b.what), { id: r.id, peer: b.peer, what: b.what, at: Date.now(), state: 'waiting', until: null }];
    this.save();
    return { state: 'waiting', ...this.view() };
  }
  /** Puts an answer away. A question that still waits is taken back. */
  async drop(id: string) {
    const q = this.outs.find(x => x.id === id);
    if (q) { this.outs = this.outs.filter(x => x !== q); this.save(); if (q.state === 'waiting') await this.core.pool.shareAsk(q.peer, 'end', { id }).catch(() => { /* it runs out there by itself */ }); }
    return this.view();
  }
  /** The other owner said yes. Asking for a card means wanting to use it, so that PC takes part in big models from now on. */
  private async granted(peer: string, what: What) { if (what === 'card') this.core.split.include(peer); await this.core.pool.refresh(peer); }
  /** Goes and sees whether there is an answer: often at first, then now and then. */
  private async follow() {
    const now = Date.now(), open = this.outs.filter(q => q.state === 'waiting'); if (!open.length || this.asking || !this.core.pool.on()) return;
    if (now - this.askedAt < (open.some(q => now - q.at < 10 * 60_000) ? this.t.soonMs : this.t.laterMs)) return;
    this.asking = true; this.askedAt = now;
    try {
      await Promise.all(open.map(async q => {
        let r: any;
        // Not answering now means nothing yet. A PC that no longer lets this one in will not answer the question either.
        try { r = await this.core.pool.shareAsk(q.peer, 'see', { id: q.id }); } catch (e) { if ((e as any).status !== 401) return; r = { state: 'over' }; }
        if (!this.outs.includes(q) || !['yes', 'no', 'over'].includes(r?.state)) return;
        if (r.state === 'yes') await this.granted(q.peer, q.what);
        q.state = r.state; q.until = Number.isSafeInteger(r.until) && r.until > 0 ? r.until : null;
        this.save();
      }));
    } catch (e) { log('asks', 'an answer could not be used yet: ' + (e as Error).message); } finally { this.asking = false; }
  }

  // ---------- for the screens

  brief() {
    const { people, pool } = this.core;
    return { asks: this.ins.filter(q => q.state === 'waiting').map(q => ({ id: q.id, name: people.get(q.who)?.name ?? '', what: q.what, note: q.note, at: q.at })),
      sent: this.outs.map(q => ({ id: q.id, peer: q.peer, name: pool.nameOf(q.peer) ?? '', what: q.what, at: q.at, state: q.state, until: q.until })) };
  }
  /** has: what each PC shares already, as far as is known here. */
  view() {
    const { pool } = this.core, cards = new Map(pool.splits().map(p => [p.id, !!p.offer]));
    return { ...this.brief(), on: pool.on(), peers: pool.view().peers.map(p => ({ id: p.id, name: p.name, reachable: p.reachable, words: p.words, has: { card: cards.get(p.id) === true, work: p.reachable && p.words === 'Reachable' } })) };
  }
}
