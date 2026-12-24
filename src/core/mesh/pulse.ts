// Atlas Pulse, version 1: how the PCs of a mesh keep each other up to date.
//
// A PC that is a guest at another PC's door holds one line open there. The other PC writes on it:
//   card   everything about itself, once, when the line opens
//   part   only the sections that changed, the moment they change
//   beat   a sign of life every few seconds, with a counter
// So news arrives at once, a quiet mesh costs almost nothing, and silence means something is wrong.
//
// What is told: the switch, how long the line is, the card's memory, the models this guest may use, and what
// KIND of work is under way. Never: words of a request, names of people, files, tools, or models the guest may not use.
// Everything that arrives is treated as a claim by a stranger: checked for kind, length and range, and used only as data.
import type http from 'node:http';
import type { GpuReading } from '../gpu.ts';
import { familyOf, type Tally } from './scores.ts';
import { isTask, type Task } from './tasks.ts';

export const PULSE_VERSION = 1;
export type Timing = { beatMs: number; lateMs: number; lostMs: number; gatherMs: number; retryMs: number; retryMaxMs: number; olderMs: number };
export const TIMING: Timing = { beatMs: 3000, lateMs: 7000, lostMs: 12_000, gatherMs: 200, retryMs: 1000, retryMaxMs: 30_000, olderMs: 60_000 };

export type CardModel = { id: string; name: string; family: string; label: string; kind: 'text' | 'picture'; ctx: number; sizeMb: number; loaded: boolean; tps: number | null; loadMs: number | null; pictureMs: number | null };
/** builtIn: graphics inside the processor. They borrow ordinary memory, and are not as quick as a card. */
export type MeshCard = { name: string; totalMb: number; freeMb: number; builtIn?: boolean };
export type CardWork = { kind: 'text' | 'picture'; task: Task; model: string; state: 'running' | 'queued'; forMs: number; leftMs: number; mine: boolean };
export type Sections = {
  hello: { v: number; node: string };
  state: { switch: 'open' | 'paused' | 'draining' | 'held'; taking: boolean };
  load: { waitMs: number; waiting: number; running: number; busy: number; gpu: MeshCard | null };
  models: CardModel[];
  work: CardWork[];
  hidden: boolean;                          // the owner chose not to show the queue
  links: string[];
  votes: Tally[];
};
export type Card = Sections & { at: number };          // at: when it was last changed, on this PC's clock
export const NODE_ID = /^[0-9a-f]{16}$/;

/** The card as other PCs are told of it. They keep 60 letters of a name, so a long one ends at a word. */
export function meshCard(g: GpuReading | null | undefined, freeInMb = 1): MeshCard | null {
  if (!g || g.kind === 'system') return null;
  let name = g.name.replace(/\s*\(built in\b.*$/i, '').trim();
  const room = g.builtIn ? 60 - ' (built in)'.length : 60;
  if (name.length > room) name = name.slice(0, room + 1).replace(/\s+\S*$/, '').slice(0, room).trim();
  return { name: g.builtIn ? `${name} (built in)` : name, ...(g.builtIn ? { builtIn: true } : {}), totalMb: g.totalMb, freeMb: Math.round(g.freeMb / freeInMb) * freeInMb };
}

// ---------- reading what another PC says

const word = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\0-\x1f\x7f<>\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max) : '');
const num = (v: unknown, hi: number, lo = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo);
const maybe = (v: unknown, hi: number, lo: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo ? Math.min(hi, v) : null);
const list = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max).filter(x => x && typeof x === 'object') : []);
const HOUR = 3_600_000;

const READ: { [K in keyof Sections]: (v: any) => Sections[K] | undefined } = {
  hello: v => (v && Number.isInteger(v.v) && v.v >= 1 && typeof v.node === 'string' && NODE_ID.test(v.node) ? { v: Math.min(v.v, 1000), node: v.node } : undefined),
  state: v => (v && ['open', 'paused', 'draining', 'held'].includes(v.switch) ? { switch: v.switch, taking: v.taking === true } : undefined),
  load: v => (v && typeof v === 'object' ? { waitMs: num(v.waitMs, 24 * HOUR), waiting: Math.round(num(v.waiting, 100_000)), running: Math.round(num(v.running, 1000)), busy: num(v.busy, 1),
    gpu: v.gpu && typeof v.gpu === 'object' && word(v.gpu.name, 60) ? { name: word(v.gpu.name, 60), ...(v.gpu.builtIn === true ? { builtIn: true } : {}), totalMb: Math.round(num(v.gpu.totalMb, 10_000_000)), freeMb: Math.round(num(v.gpu.freeMb, 10_000_000)) } : null } : undefined),
  models: v => list(v, 50).filter(m => typeof m.id === 'string' && /^[\w-]{1,40}$/.test(m.id) && word(m.name, 60)).map(m => {
    const label = word(m.label, 80).replace(/[\\/]/g, '').toLowerCase();
    return { id: m.id, name: word(m.name, 60), label, family: familyOf(label, word(m.name, 60)), kind: m.kind === 'picture' ? 'picture' as const : 'text' as const,
      ctx: Math.round(num(m.ctx, 10_000_000, 256)), sizeMb: Math.round(num(m.sizeMb, 10_000_000)), loaded: m.loaded === true, tps: maybe(m.tps, 2000, 0.05), loadMs: maybe(m.loadMs, HOUR, 1), pictureMs: maybe(m.pictureMs, HOUR, 1) };
  }),
  work: v => list(v, 60).filter(w => isTask(w.task)).map(w => ({ kind: w.kind === 'picture' ? 'picture' as const : 'text' as const, task: w.task, model: word(w.model, 60) || 'another model',
    state: w.state === 'running' ? 'running' as const : 'queued' as const, forMs: Math.round(num(w.forMs, 24 * HOUR)), leftMs: Math.round(num(w.leftMs, 24 * HOUR)), mine: w.mine === true })),
  hidden: v => v === true,
  links: v => (Array.isArray(v) ? v.slice(0, 40).filter((x): x is string => typeof x === 'string' && NODE_ID.test(x)) : []),
  votes: v => list(v, 200).filter(t => typeof t.family === 'string' && /^[\w.+-]{1,80}$/.test(t.family) && isTask(t.task)).map(t => ({ family: t.family, task: t.task, up: Math.round(num(t.up, 100_000)), down: Math.round(num(t.down, 100_000)) })),
};

/** Puts the sections that arrived into the card. Null when a first card is not one this version can use. */
export function readCard(old: Card | null, raw: any): Card | null {
  if (!raw || typeof raw !== 'object') return old;
  const next: any = old ? { ...old } : { hidden: false, links: [], votes: [], work: [], models: [] };
  for (const k of Object.keys(READ) as (keyof Sections)[]) {
    if (!Object.hasOwn(raw, k)) continue;
    // Who a PC is does not change while the line is open.
    if (k === 'hello' && old) continue;
    const v = READ[k](raw[k]);
    if (v !== undefined) next[k] = v;
  }
  if (!next.hello || !next.state || !next.load) return old;
  next.at = Date.now();
  return next;
}

/** Splits a line of events into (event, data) as they arrive. Gives up on anything longer than the limit. */
export class Frames {
  private buf = ''; private event = ''; private dec = new TextDecoder(); private max: number;
  constructor(max = 300_000) { this.max = max; }
  push(chunk: Uint8Array): { event: string; data: any }[] {
    this.buf += this.dec.decode(chunk, { stream: true });
    const out: { event: string; data: any }[] = [];
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const l = this.buf.slice(0, i).replace(/\r$/, ''); this.buf = this.buf.slice(i + 1);
      if (l.length > this.max) throw new Error('too much');
      if (l.startsWith('event:')) this.event = l.slice(6).trim();
      else if (l.startsWith('data:')) { try { out.push({ event: this.event, data: JSON.parse(l.slice(5)) }); } catch { /* not ours */ } }
    }
    if (this.buf.length > this.max) throw new Error('too much');
    return out;
  }
}

// ---------- telling other PCs

type Line = { res: http.ServerResponse; who: string; mark: string; node: string | null; told: Map<string, string>; seq: number };

/** What makes a section "changed". Times that only tick on are left out, or every look would be news. */
const print = (k: string, v: any) => JSON.stringify(k === 'work' ? v.map((w: CardWork) => ({ ...w, forMs: 0, leftMs: Math.round(w.leftMs / 5000) })) : v);

/** The lines other PCs hold open here. */
export class Beacon {
  private lines = new Map<http.ServerResponse, Line>();
  private make: (who: string) => Sections | null;      // null: this guest is no longer let in
  private t: Timing; private timer: NodeJS.Timeout | null = null; private soon: NodeJS.Timeout | null = null;
  constructor(make: (who: string) => Sections | null, t: Timing) { this.make = make; this.t = t; }
  start() { this.timer = setInterval(() => { this.tell(); for (const l of this.lines.values()) this.write(l, 'beat', { seq: ++l.seq }); }, this.t.beatMs); this.timer.unref(); }
  stop() { if (this.timer) clearInterval(this.timer); if (this.soon) clearTimeout(this.soon); this.timer = this.soon = null; for (const r of [...this.lines.keys()]) r.end(); this.lines.clear(); }

  open(res: http.ServerResponse, who: string, mark: string, node: string | null): boolean {
    const first = this.make(who); if (!first) return false;
    // One line for each PC: a new one replaces the old, which may be a leftover of a broken connection.
    for (const l of [...this.lines.values()]) if (l.who === who) this.close(l);
    const line: Line = { res, who, mark, node, told: new Map(), seq: 0 };
    this.lines.set(res, line);
    res.on('close', () => { this.lines.delete(res); });
    for (const [k, v] of Object.entries(first)) line.told.set(k, print(k, v));
    this.write(line, 'card', { seq: 0, ...first });
    return true;
  }
  private close(l: Line) { this.lines.delete(l.res); try { l.res.end(); } catch { /* already gone */ } }
  drop(test: (l: { who: string; mark: string }) => boolean) { for (const l of [...this.lines.values()]) if (test(l)) this.close(l); }
  guests() { return [...this.lines.values()].map(l => ({ who: l.who, node: l.node })); }

  /** Something changed: what is new goes out in a moment, together with whatever else changes until then. */
  changed() { if (this.soon || !this.lines.size) return; this.soon = setTimeout(() => { this.soon = null; this.tell(); }, this.t.gatherMs); this.soon.unref(); }
  private tell() {
    for (const l of [...this.lines.values()]) {
      const now = this.make(l.who);
      if (!now) { this.close(l); continue; }
      const part: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(now)) { const p = print(k, v); if (l.told.get(k) !== p) { l.told.set(k, p); part[k] = v; } }
      if (Object.keys(part).length) this.write(l, 'part', { seq: ++l.seq, ...part });
    }
  }
  private write(l: Line, event: string, data: unknown) {
    // A guest that does not read what it asked for is let go, so nothing piles up here.
    if (l.res.writableLength > 1_000_000) { this.lines.delete(l.res); l.res.destroy(); return; }
    try { l.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { this.close(l); }
  }
}

// ---------- hearing from another PC

export type Hearing = { state: 'checking' | 'live' | 'older' | 'lost'; card: Card | null; lastAt: number; since: number };

/** Holds the line to one other PC open for as long as it is in the mesh, and opens it again when it breaks. */
export class Listener {
  now: Hearing = { state: 'checking', card: null, lastAt: 0, since: Date.now() };
  private stopAll = new AbortController(); private cut: AbortController | null = null; private wake: (() => void) | null = null;
  private dial: (signal: AbortSignal) => Promise<Response>; private news: (h: Hearing, what: 'card' | 'beat' | 'state') => void; private t: Timing;
  constructor(dial: (signal: AbortSignal) => Promise<Response>, news: (h: Hearing, what: 'card' | 'beat' | 'state') => void, t: Timing) {
    this.dial = dial; this.news = news; this.t = t;
    void this.loop();
  }
  stop() { this.stopAll.abort(); this.cut?.abort(); this.wake?.(); }
  /** Try again now instead of waiting (the other PC has just answered in another way). */
  hurry() { if (this.now.state !== 'lost' || Date.now() - this.hurried < this.t.lateMs) return; this.hurried = Date.now(); this.wake?.(); }
  private hurried = 0;
  /** Called now and then: a line that has gone silent for too long is broken, whatever the network says. */
  watch() { if (this.now.state === 'live' && Date.now() - this.now.lastAt > this.t.lostMs) this.cut?.abort(); }
  late() { return this.now.state === 'live' && Date.now() - this.now.lastAt > this.t.lateMs; }

  private set(state: Hearing['state']) { if (this.now.state === state) return; this.now = { ...this.now, state, since: Date.now(), card: state === 'live' ? this.now.card : null }; if (!this.stopAll.signal.aborted) this.news(this.now, 'state'); }
  private nap(ms: number) { return new Promise<void>(r => { const t = setTimeout(done, ms); t.unref(); const self = this; function done() { clearTimeout(t); self.wake = null; r(); } this.wake = done; }); }
  private async loop() {
    let tries = 0;
    while (!this.stopAll.signal.aborted) {
      let older = false, opened = 0, flooded = false, budget = 60, mark = Date.now();
      const cut = this.cut = new AbortController();
      try {
        const res = await this.dial(AbortSignal.any([cut.signal, this.stopAll.signal]));
        if (res.status === 404) older = true;           // an Atlas from before the mesh: it is asked now and then instead
        if (!res.ok || !res.body) { await res.body?.cancel().catch(() => {}); throw new Error('no line'); }
        const frames = new Frames(); const reader = res.body.getReader();
        // A line that opens and then says nothing is no line.
        const first = setTimeout(() => cut.abort(), this.t.lateMs); first.unref();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            // News costs work here. A PC that sends far more than any mesh needs is hung up on.
            const t = Date.now(); budget = Math.min(60, budget + (t - mark) * 0.02) - value.length / 50_000; mark = t;
            if (budget < 0) throw new Error('too much');
            for (const f of frames.push(value)) {
              if (this.stopAll.signal.aborted) return;
              if (--budget < 0) throw new Error('too much');
              if (f.event === 'card' || (f.event === 'part' && this.now.card)) {
                const card = readCard(f.event === 'card' ? null : this.now.card, f.data);
                if (!card) throw new Error('not a card');
                clearTimeout(first); opened ||= Date.now();
                this.now = { ...this.now, card, lastAt: Date.now() };
                this.set('live'); this.news(this.now, 'card');
              } else if (f.event === 'beat' && this.now.card) { this.now.lastAt = Date.now(); this.news(this.now, 'beat'); }
            }
          }
        } finally { clearTimeout(first); reader.cancel().catch(() => {}); }
      } catch (e) { flooded = (e as Error).message === 'too much'; /* refused, broken or silent: all the same from here */ }
      if (this.stopAll.signal.aborted) return;
      cut.abort();
      // Only a line that held for a while counts as good. One that opens and breaks at once is tried less and less often.
      if (opened && !flooded && Date.now() - opened > this.t.lateMs) tries = 0;
      this.set(older ? 'older' : 'lost');
      // Uneven waits, so that PCs which lost the same friend do not all come back at the same instant.
      const wait = older ? this.t.olderMs : Math.min(this.t.retryMaxMs, this.t.retryMs * 1.7 ** tries++);
      await this.nap(wait * (0.7 + Math.random() * 0.6));
    }
  }
}
