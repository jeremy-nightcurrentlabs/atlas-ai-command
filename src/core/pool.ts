// The pool: several PCs whose owners trust each other share work, with no server in the middle.
//
//   - A PC in the pool is a guest at another PC's door, exactly like an invited person: the other
//     owner makes an invitation, this PC joins with the code and keeps the key. That gives this PC
//     the right to send requests there. For work to flow both ways, each owner invites the other.
//   - Off until the owner turns it on. While it is off, nothing is contacted at all.
//   - Each PC stays the only authority over its own queue and graphics card. This PC only asks.
//   - One hop only: what arrived here from another PC is never passed on to a third.
//   - Brains that are not on the other PC itself never go through the pool.
//   - What another PC answers is text to show. Only when the owner said that models on that PC may work here can it
//     also ask to use a tool. The tools are this PC's own, used by this PC's Atlas under its own safeguards (hands.ts).
//   - The owner's safety setting for where work may be sent is checked before every request.
//   - Another PC reports its own load and its own models. Sending work there by itself trusts those reports, so the
//     owner can switch that off for any one PC, and a request on another PC has limits on how long it may take.
import { pieces } from './pace.ts';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Store } from './store.ts';
import { writeFileAtomic, type Paths } from './paths.ts';
import { REACH_WORDS, type Safety } from './safety.ts';
import type { BrainRegistry } from './brains/registry.ts';
import { MOST_TURNS, callsFrom } from './hands.ts';
import { isRefusal, refusalWords } from './content.ts';
import type { Brain, BrainRow, ChatMessage, ChatRequest, ImageRequest, Place, RunCtx, ToolSpec } from './brains/types.ts';
import { cloudName, modelLabel } from './brains/types.ts';
import type { Jobs, Job } from './jobs.ts';
import type { Governor } from './governor.ts';
import type { People } from './people.ts';
import { log } from './log.ts';
import { sealFromCode, sealFromKey, sealedFetch, sealedLine } from './sealed.ts';
import type { Offer } from './split.ts';
import type { TLSSocket } from 'node:tls';

/** A brain another PC lends. model: the short label that says whether two PCs have the same model. hands: it can ask for tools. ctx: the size of its memory. */
export type Lent = { id: string; name: string; kind: 'text' | 'picture'; model: string; hands?: boolean; ctx?: number };
/** auto: may the shared queue send work to this PC by itself. hands: may models there work with this PC's tools: 0 no, 1 yes, otherwise until that moment. The owner's choices for this one PC. */
type Peer = { id: string; name: string; link: string; addedAt: number; brains: Lent[]; auto: boolean; hands: number };
/** One request under way on another PC. id: its request there. why: the reason this PC let it go. done: when run() has finished with it. */
type Line = { peer: Peer; stop: AbortController; id: string; why?: PoolError; done: Promise<void> };
/** What the last look at another PC found. sent: requests sent there since, which its own count does not show yet. */
type Seen = { reachable: boolean; usable: boolean; words: string; checkedAt: number; waiting: number; running: number; left: number; sent: number; rttMs: number | null; status?: number; split?: Offer | null };
type Deps = { store: Store; paths: Paths; safety: Safety; brains: BrainRegistry; jobs: Jobs; governor: Governor; people: People };

/** A plain sentence for the owner. final: asking again would get the same answer, so the job is not tried a second time. */
class PoolError extends Error { status: number; final = true; home = false; constructor(status: number, msg: string) { super(msg); this.status = status; } }
/** The owner ended it (the pool turned off, that PC removed): a job the pool sent away then starts again here, whatever had arrived. */
const ownerEnded = (msg: string) => Object.assign(new PoolError(409, msg), { home: true });
const KEYS_BROKEN = 'The private file that holds the keys of your pool cannot be read, so nothing was changed. Put it back from a backup, or delete it and join the other PCs again.';

const SCHEMA = `CREATE TABLE IF NOT EXISTS pool_peers (id TEXT PRIMARY KEY, name TEXT NOT NULL, link TEXT NOT NULL UNIQUE, added_at INTEGER NOT NULL, brains TEXT NOT NULL DEFAULT '[]');`;
const MAX_PEERS = 20;
const EVERY_MS = 15_000;         // how often each PC in the pool is asked how it is
const TIMEOUT_MS = 4000;
const SMALL = 64_000;            // the most a short answer from another PC may be
const BIG = 2_000_000;           // the most a whole answer may be
const PICTURE = 20_000_000;

/** Waits, or stops waiting at once when the signal fires. */
const nap = (ms: number, signal: AbortSignal) => new Promise<void>(r => { const t = setTimeout(done, ms); function done() { clearTimeout(t); signal.removeEventListener('abort', done); r(); } signal.addEventListener('abort', done, { once: true }); });
/** Text from another PC, made safe to show: no control characters, no markup, not too long. */
export const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\0-\x1f<>]/g, ' ').trim().slice(0, max) : '');
const offerOf = (v: any): Offer | null => (v && typeof v === 'object' ? { freeMb: mbOf(v.freeMb), totalMb: mbOf(v.totalMb), build: clean(v.build, 40) } : null);
const mbOf = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, 10_000_000) : 0);
const count = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? Math.min(v as number, 100_000) : 0);
const brainId = (peer: Peer, b: Lent) => `pool-${peer.id}-${b.id}`;

/**
 * The link of another PC's door, as that PC shows it. It is written as http, and people open it in a browser that way;
 * this PC speaks to it over a sealed line that Atlas encrypts itself (sealed.ts), never in plain. Only a numeric private address with a port is taken:
 * this PC itself, 10.x, 172.16 to 172.31, 192.168.x, and 100.64 to 100.127 (Tailscale). No names, so
 * nothing is ever looked up, no sign-in details in the link, and never a public address.
 */
export function peerLink(v: unknown): string {
  const no = new PoolError(400, 'Type the link exactly as the other PC shows it, for example http://100.64.0.2:47800/. It starts with http:// and has numbers and a port, not a name.');
  const m = typeof v === 'string' ? /^http:\/\/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})\/?$/.exec(v.trim()) : null;
  if (!m) throw no;
  const parts = m.slice(1, 5), port = Number(m[5]);
  if (parts.some(p => Number(p) > 255 || (p.length > 1 && p[0] === '0')) || m[5][0] === '0' || port > 65535) throw no;
  const [a, b] = parts.map(Number);
  const isPrivate = a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  if (!isPrivate) throw new PoolError(400, 'That address is not on a private network. A pool works over Tailscale, a VPN or your home network, never over the open internet.');
  return `http://${parts.join('.')}:${port}/`;
}

/** What another PC's refusal means, in this PC's own words. The other PC's words are only looked at, never shown. */
function refusal(name: string, status: number, words: string): PoolError {
  return new PoolError(status,
    status === 401 ? `${name} is not letting this PC in. Its owner may have paused or removed this PC`
    : status === 429 ? (/limit/i.test(words) ? `${name} has reached today's limit for you` : `${name} is busy with your earlier requests. Try again in a moment`)
    : status === 403 ? (/not taking requests/i.test(words) ? `${name} is not taking requests from other PCs right now` : `${name} does not lend that brain to this PC`)
    : status === 404 ? `${name} no longer has that brain or that request`
    : status === 400 && /for a person, not for a PC/i.test(words) ? `That invitation was made for a person, not for a PC. Ask the owner of ${name} for an invitation for a PC`
    : `${name} could not take the request`);
}

/** The other PC does not permit what was asked. Said in this PC's own words; only the kind comes from there. */
const notPermitted = (name: string, id: unknown) => (isRefusal(id) ? Object.assign(new PoolError(403, refusalWords(id, name)), { refused: id }) : null);

async function readCapped(res: Response, max: number): Promise<Buffer> {
  const reader = res.body?.getReader(); if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); throw new Error('too much'); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** A brain that runs on another PC in the pool. It takes no room on this PC's graphics card. */
class PoolBrain implements Brain {
  row: BrainRow; managed = false; place: Place = 'pool'; usesLocalGpu = false;
  caps: { text: boolean; image: boolean; canContinue: boolean };
  pool: { peerId: string; peerName: string; brainId: string; name: string };
  private p: Pool;
  constructor(p: Pool, peer: Peer, b: Lent) {
    this.p = p;
    this.pool = { peerId: peer.id, peerName: peer.name, brainId: b.id, name: b.name };
    // Tools only while the owner lets models on that PC work here: looked at anew each time.
    this.row = { id: brainId(peer, b), name: `${b.name} on ${peer.name}`, kind: 'pool', config: { url: peer.link, model: b.model, ctx: b.ctx ?? 8192, get tools() { return b.hands === true && p.handsOn(peer.id); } } };
    // A paused request cannot be carried on over there: it is asked again from the start.
    this.caps = { text: b.kind === 'text', image: b.kind === 'picture', canContinue: false };
  }
  needMb() { return 0; }
  async chat(req: ChatRequest, ctx: RunCtx) { await this.p.run(this.pool, { messages: req.messages, tools: req.tools }, ctx); }
  async image(req: ImageRequest, ctx: RunCtx) { return await this.p.run(this.pool, { image: req }, ctx) as Buffer; }
}

export class Pool extends EventEmitter {
  /** Set by the core: the link of this PC's own door, so that a PC is never added to its own pool. */
  ownLink: (() => string) | null = null;
  /** Set by the core: is that link one of this PC's own addresses? */
  isOwn: ((link: string) => boolean) | null = null;
  /** Set by the core: does that PC speak the mesh's language, so that it can be asked before work is sent? */
  speaks: ((peerId: string) => boolean) | null = null;
  /** Set by the core: looks for the reason why nothing answers at a link, in plain words. */
  why: ((link: string) => Promise<string>) | null = null;
  private d: Deps;
  private list: Peer[];
  private seen = new Map<string, Seen>();
  private made: Map<string, PoolBrain> | null = null;   // the brains on offer, made again when what a PC lends changes
  private lines = new Set<Line>();                      // requests under way on other PCs
  /**
   * How long a request on another PC may take, so that no PC can hold a job for ever: without real progress before
   * the first word, without real progress after it, and in all for an answer and for a picture.
   */
  limits = { firstMs: 90_000, quietMs: 120_000, textMs: 30 * 60_000, pictureMs: 15 * 60_000 };
  private timer: NodeJS.Timeout | null = null;
  private closing = new AbortController();
  private looking: Promise<void> | null = null;

  constructor(d: Deps) {
    super(); this.d = d;
    d.store.db.exec(SCHEMA);
    if (!d.store.all<{ name: string }>('PRAGMA table_info(pool_peers)').some(c => c.name === 'auto')) d.store.db.exec('ALTER TABLE pool_peers ADD COLUMN auto INTEGER NOT NULL DEFAULT 1');
    if (!d.store.all<{ name: string }>('PRAGMA table_info(pool_peers)').some(c => c.name === 'hands')) d.store.db.exec('ALTER TABLE pool_peers ADD COLUMN hands INTEGER NOT NULL DEFAULT 0');
    this.list = d.store.all<any>('SELECT * FROM pool_peers ORDER BY added_at').map(r => {
      let brains: Lent[] = []; try { brains = JSON.parse(r.brains); } catch { /* learnt again at the next look */ }
      return { id: r.id, name: r.name, link: r.link, addedAt: r.added_at, brains: Array.isArray(brains) ? brains : [], auto: r.auto !== 0, hands: Number(r.hands) || 0 };
    });
    // Brains lent by a PC that answers are offered next to the owner's own. One that does not answer just now is
    // still known by its id, so a request that was meant for it fails with plain words instead of vanishing.
    d.brains.extra = {
      get: id => (id.startsWith('pool-') && this.on() ? this.offered().get(id) : undefined),
      list: () => (this.on() ? [...this.offered().values()].filter(b => this.seen.get(b.pool.peerId)?.reachable) : []),
    };
  }

  // ---------- the owner's choices

  on(): boolean { return this.d.store.getSetting('pool.on', false) === true; }
  /** Send the owner's own requests to a free PC in the pool by themselves. */
  auto(): boolean { return this.d.store.getSetting('pool.auto', false) === true; }
  /** Requests from people the owner invited may be passed on as well. */
  members(): boolean { return this.d.store.getSetting('pool.members', false) === true; }
  names(): string[] { return this.list.map(p => p.name); }
  private at(link: string) { return this.list.find(p => p.link === link); }
  named(link: string): string | null { return this.at(link)?.name ?? null; }
  nameOf(id: string): string | null { return this.list.find(p => p.id === id)?.name ?? null; }
  idOf(link: string): string | null { return this.at(link)?.id ?? null; }
  /** How the PC at that link stands, asked anew. dead: it no longer takes the key this PC holds (its owner removed this PC, say). */
  async standing(link: unknown): Promise<'none' | 'good' | 'dead' | 'away'> {
    const p = typeof link === 'string' ? this.at(link) : undefined; if (!p) return 'none';
    await this.look(p);
    const s = this.seen.get(p.id)!;
    return s.reachable ? 'good' : s.status === 401 ? 'dead' : 'away';
  }

  async set(b: { on?: unknown; auto?: unknown; members?: unknown }) {
    for (const k of ['on', 'auto', 'members'] as const) if (b?.[k] !== undefined && typeof b[k] !== 'boolean') throw new PoolError(400, 'Yes or no is needed');
    // Turning off: the other PCs are told to stop first, while this PC may still speak to them.
    if (b?.on === false && this.on()) await this.letGo([...this.lines], ownerEnded('Sharing work with other PCs was turned off'));
    for (const k of ['on', 'auto', 'members'] as const) if (b?.[k] !== undefined) this.d.store.setSetting(`pool.${k}`, b[k]);
    if (!this.on()) {
      // Off means off: nothing more is asked, and jobs that were waiting for a brain on another PC are settled.
      this.seen.clear();
      for (const l of this.lines) this.cut(l, ownerEnded('Sharing work with other PCs was turned off'));
      this.d.governor.pump();
    } else await this.checkAll();
    this.emit('change');
    return this.view();
  }

  private peerView(p: Peer) {
    const s = this.seen.get(p.id);
    return { id: p.id, name: p.name, link: p.link, addedAt: p.addedAt, reachable: !!s?.reachable, words: s?.words ?? (this.on() ? 'Not checked yet' : 'The pool is turned off'), checkedAt: s?.checkedAt ?? 0, auto: p.auto, handsAble: p.brains.some(b => b.hands), hands: this.handsView(p),
      waiting: s?.waiting ?? 0, running: s?.running ?? 0, rttMs: s?.rttMs ?? null, brains: p.brains.map(b => ({ ...b, brainId: brainId(p, b) })) };
  }
  /** Everything the screens show about the pool. Keys are never part of it. */
  view() { return { on: this.on(), auto: this.auto(), members: this.members(), most: MAX_PEERS, peers: this.list.map(p => this.peerView(p)) }; }
  /** The few facts every screen gets. */
  brief() { return { on: this.on(), auto: this.auto(), members: this.members(), peers: this.list.length, reachable: this.list.filter(p => this.seen.get(p.id)?.reachable).length }; }

  /** May models on that PC work with this PC's tools, in the workspace the owner has open? */
  handsOn(id: string): boolean { const p = this.list.find(x => x.id === id); return !!p && (p.hands === 1 || p.hands > Date.now()); }
  private handsView(p: Peer) { const on = this.handsOn(p.id); return { on, until: on && p.hands !== 1 ? p.hands : null }; }
  /** For a brain on another PC: can it work here, and has the owner said yes? */
  handsOf(brain: Brain) { const p = brain.pool && this.list.find(x => x.id === brain.pool!.peerId); return p ? { able: !!p.brains.find(b => b.id === brain.pool!.brainId)?.hands, ...this.handsView(p) } : undefined; }

  // ---------- for the mesh

  ids(): string[] { return this.list.map(p => p.id); }
  brainId(peerId: string, id: string): string { return `pool-${peerId}-${id}`; }
  lent(id: string): Lent[] | null { return this.list.find(p => p.id === id)?.brains ?? null; }
  /** The PCs that work may go to by itself right now, with what they lend. */
  choices(): { id: string; name: string; brains: Lent[]; waiting: number; running: number }[] {
    return this.list.filter(p => { const s = this.seen.get(p.id); return p.auto && !!s?.reachable && s.usable; }).map(p => { const s = this.seen.get(p.id)!; return { id: p.id, name: p.name, brains: p.brains, waiting: s.waiting, running: s.running }; });
  }
  /** News that a PC sent by itself: how busy it is, and whether it takes work. */
  heard(id: string, n: { waiting: number; running: number; state: string; taking: boolean }) {
    const p = this.list.find(x => x.id === id), s = this.seen.get(id); if (!p || !s?.reachable) return;
    const words = !n.taking ? `${p.name} is not taking requests from other PCs right now` : n.state !== 'open' ? `${p.name} is paused by its owner right now` : s.left < 1 ? `${p.name} has reached today's limit for you` : 'Reachable';
    // What this PC sent is in the new count once that count has grown.
    const sent = Math.max(0, s.sent - Math.max(0, n.waiting + n.running - s.waiting - s.running));
    Object.assign(s, { waiting: n.waiting, running: n.running, sent, words, usable: words === 'Reachable' });
  }
  /** One fresh look at one PC. */
  async refresh(id: string) { const p = this.list.find(x => x.id === id); if (!p || !this.on()) return; await this.look(p); if (this.auto()) this.d.jobs.reconsider(); this.emit('change'); }
  /** Opens a line to another PC that stays open. The caller reads it and ends it with the signal. */
  async line(id: string, p: string, signal: AbortSignal, headers: Record<string, string>): Promise<Response> {
    const peer = this.need(id); const o = await this.open(peer, 'GET', p, undefined, { signal, headers });
    clearTimeout(o.timer); return o.res;
  }

  // ---------- Shared Model Split (split.ts): the cards of other PCs

  /** What each PC says it could lend of its card. A claim, like everything it says. */
  splits(): { id: string; name: string; reachable: boolean; offer: Offer | null }[] {
    return !this.on() ? [] : this.list.map(p => { const s = this.seen.get(p.id); return { id: p.id, name: p.name, reachable: !!s?.reachable, offer: s?.split ?? null }; });
  }
  /** A fresh look at every PC, without setting anything else in motion: the Governor asks this while it decides. */
  async splitLook() { if (this.on()) await Promise.all(this.list.map(p => this.look(p))); }
  async splitAsk(id: string, what: 'borrow' | 'beat' | 'return', body: Record<string, unknown>, ms?: number, signal?: AbortSignal): Promise<any> { return this.ask(this.need(id), 'POST', 'api/split/' + what, body, { ms, signal }); }
  /** Asks another PC to share something, or for its owner's answer (asks.ts). */
  async shareAsk(id: string, what: 'ask' | 'see' | 'end', body: Record<string, unknown>): Promise<any> {
    const peer = this.need(id);
    try { return await this.ask(peer, 'POST', 'api/share/' + what, body); }
    catch (e) {
      // Every other reason has words already. These two would speak of a brain.
      if ((e as PoolError).status === 404) throw new PoolError(409, `Atlas on ${peer.name} is too old to be asked. Update it there first`);
      if ((e as PoolError).status === 403 && !/safety setting/.test((e as Error).message)) throw new PoolError(403, `${peer.name} did not take the question`);
      throw e;
    }
  }
  /** A line to the program that lends the card there. Every rule for speaking to another PC holds for it too. */
  async splitLine(id: string, loan: string, signal: AbortSignal): Promise<TLSSocket> {
    const peer = this.need(id); await this.mayReach(peer);
    const key = this.keys()[peer.id]; if (!key) throw new PoolError(409, `${peer.name} is no longer in your pool`);
    return sealedLine(peer.link + 'api/split/line', { kind: 'atlas-split', seal: sealFromKey(key), headers: { Authorization: `Bearer ${key}`, 'X-Atlas-Loan': loan }, signal: AbortSignal.any([signal, this.closing.signal]) });
  }
  /** Nothing goes to another PC while the pool is off, or further than the owner's safety setting allows. */
  private async mayReach(peer: Peer) {
    if (!this.on()) throw new PoolError(409, 'Sharing work with other PCs is turned off');
    try { await this.d.safety.allowUrl(peer.link); }
    catch { throw new PoolError(403, `${peer.name} is another computer, and your safety setting allows ${REACH_WORDS[this.d.safety.reach()]}. Nothing was sent. You can change this in Settings`); }
  }

  // ---------- keys: one private file in the data folder, like the keys of connectors

  private keyFile() { return path.join(this.d.paths.root, 'pool-keys.json'); }
  /** No file yet means no keys. A file that is there but cannot be read is never taken for empty: writing would lose every key in it. */
  private keys(): Record<string, string> {
    let text: string;
    try { text = fs.readFileSync(this.keyFile(), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw new PoolError(500, KEYS_BROKEN); }
    try { const k = JSON.parse(text); if (!k || typeof k !== 'object' || Array.isArray(k)) throw 0; return k; } catch { throw new PoolError(500, KEYS_BROKEN); }
  }
  private setKey(id: string, key: string | null) { const k = this.keys(); if (key === null) delete k[id]; else k[id] = key; writeFileAtomic(this.keyFile(), JSON.stringify(k)); }

  // ---------- talking to another PC

  /**
   * One request to another PC, as far as the first part of its answer. Nothing is sent while the pool is off, or
   * further than the owner's safety setting allows. Redirects are never followed. key '': a request without a key (joining).
   * Always over a sealed line: its secret is the key, or the invitation code while joining (code). A door that does not hold
   * the same secret cannot answer, and nothing is ever sent to it in plain instead.
   */
  private async open(peer: Peer, method: 'GET' | 'POST', p: string, body?: unknown, o: { ms?: number; key?: string; code?: string; signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<{ res: Response; cut: AbortController; timer: NodeJS.Timeout }> {
    await this.mayReach(peer);
    const key = o.key ?? this.keys()[peer.id];
    if (key === undefined) throw new PoolError(409, `${peer.name} is no longer in your pool`);
    const cut = new AbortController();
    const timer = setTimeout(() => cut.abort(), o.ms ?? TIMEOUT_MS);
    try {
      if (!key && !o.code) throw new Error('no secret for the line');
      const res = await sealedFetch(peer.link + p, { method, seal: key ? sealFromKey(key) : sealFromCode(o.code!), signal: AbortSignal.any([cut.signal, this.closing.signal, ...(o.signal ? [o.signal] : [])]),
        headers: { ...(o.headers ?? {}), ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { res, cut, timer };
    } catch (e) {
      clearTimeout(timer);
      // The other PC answered, but does not hold this PC's key (or, while joining, this code): the same as being told no.
      if ((e as any)?.refused === true && !cut.signal.aborted) throw refusal(peer.name, 401, '');
      throw new PoolError(502, `${peer.name} is not answering`);
    }
  }
  /** A request and its whole answer, which may not be longer than the cap. */
  private async ask(peer: Peer, method: 'GET' | 'POST', p: string, body?: unknown, o: { ms?: number; cap?: number; key?: string; code?: string; signal?: AbortSignal; raw?: boolean } = {}): Promise<any> {
    const { res, timer } = await this.open(peer, method, p, body, o);
    try {
      if (!res.ok) {
        const said = await readCapped(res, 4000).then(b => { try { return JSON.parse(b.toString('utf8')); } catch { return null; } }, () => null);
        throw notPermitted(peer.name, said?.refused) ?? refusal(peer.name, res.status, String(said?.error ?? ''));
      }
      try { const buf = await readCapped(res, o.cap ?? SMALL); return o.raw ? buf : JSON.parse(buf.toString('utf8')); }
      catch { throw new PoolError(502, `${peer.name} did not answer in the expected way`); }
    } finally { clearTimeout(timer); }
  }

  // ---------- knowing the other PCs

  start() {
    this.timer = setInterval(() => { void this.checkAll(); }, EVERY_MS); this.timer.unref();
    void this.checkAll();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.closing.abort();
    for (const l of this.lines) l.stop.abort();
  }

  /** Lets go of one request on another PC. From this moment nothing more from it is accepted. */
  private cut(l: Line, why: PoolError) { l.why ??= why; l.stop.abort(); }
  /** Lets go of requests and waits a moment for the other PCs to be told to stop (run() tells them as it ends). */
  private async letGo(lines: Line[], why: PoolError) {
    for (const l of lines) this.cut(l, why);
    if (lines.length) await Promise.race([Promise.all(lines.map(l => l.done)), new Promise(r => setTimeout(r, 2500))]);
  }

  /** Asks one PC what it lends and how busy it is. */
  private async look(p: Peer) {
    const at = { checkedAt: Date.now(), sent: 0 };
    try {
      const t0 = performance.now(); const me = await this.ask(p, 'GET', 'api/me'); const rttMs = Math.round((performance.now() - t0) * 10) / 10; const q = await this.ask(p, 'GET', 'api/queue');
      // Only brains that run on that PC itself are taken. One that reaches the internet from there is never pooled.
      const lent: Lent[] = [];
      for (const b of Array.isArray(me?.brains) ? me.brains.slice(0, 50) : []) {
        if (typeof b?.id !== 'string' || !/^[\w-]{1,40}$/.test(b.id) || b.here !== true || !clean(b.name, 60) || cloudName(clean(b.model, 80))) continue;
        lent.push({ id: b.id, name: clean(b.name, 60), kind: b.makes === 'pictures' ? 'picture' : 'text', model: clean(b.model, 80).replace(/[\\/]/g, '').toLowerCase(),
          ...(b.hands === true && b.makes !== 'pictures' ? { hands: true } : {}), ...(Number.isInteger(b.ctx) && b.ctx >= 1024 && b.ctx <= 4_000_000 ? { ctx: b.ctx } : {}) });
      }
      if (JSON.stringify(lent) !== JSON.stringify(p.brains)) {
        p.brains = lent; this.made = null; this.d.store.run('UPDATE pool_peers SET brains = ? WHERE id = ?', JSON.stringify(lent), p.id);
        this.d.governor.pump();       // a job waiting for a brain that is no longer lent is settled now
      }
      const left = Math.max(0, count(me?.dailyLimit) - count(me?.today));
      const words = me?.taking !== true ? `${p.name} is not taking requests from other PCs right now` : me?.rigState !== 'open' ? `${p.name} is paused by its owner right now` : left < 1 ? `${p.name} has reached today's limit for you` : 'Reachable';
      this.seen.set(p.id, { reachable: true, usable: words === 'Reachable', words, waiting: count(q?.waiting), running: count(q?.running), left, rttMs, split: offerOf(me?.split), ...at });
      this.emit('answered', p.id);
    } catch (e) {
      this.seen.set(p.id, { reachable: false, usable: false, words: (e as Error).message, waiting: 0, running: 0, left: 0, rttMs: null, status: (e as PoolError).status, ...at });
    }
  }
  /** Looks at every PC in the pool. Does nothing, and contacts nothing, while the pool is off. */
  checkAll(): Promise<void> {
    if (!this.on() || !this.list.length) return Promise.resolve();
    return this.looking ??= (async () => {
      try {
        await Promise.all(this.list.map(p => this.look(p)));
        // The shared queue: with fresh news, a job waiting here may now have a free PC to go to.
        if (this.auto()) this.d.jobs.reconsider();
        this.emit('change');
      } finally { this.looking = null; }
    })();
  }
  private need(id: string): Peer { const p = this.list.find(x => x.id === id); if (!p) throw new PoolError(404, 'That PC is not in your pool'); return p; }
  async check(id: string) { const p = this.need(id); await this.look(p); this.emit('change'); return this.peerView(p); }

  // ---------- adding and removing a PC

  /**
   * Joins another PC with its link and a one-time invitation code from its owner, and keeps the key it gives.
   * groupId: the group that PC gets here when the link goes both ways. own: the link it can reach this PC at, when that is not the door for people.
   */
  async add(b: { name?: unknown; link?: unknown; code?: unknown; both?: unknown }, o: { groupId?: string; own?: string } = {}) {
    if (!this.on()) throw new PoolError(409, 'Turn on sharing work with other PCs first');
    if (typeof b?.name !== 'string' || !b.name.trim() || b.name.trim().length > 40 || /[\0-\x1f<>]/.test(b.name)) throw new PoolError(400, 'Give the other PC a name of up to 40 letters');
    const held = this.keys();      // a key file that cannot be read is found out now, before an invitation is used up
    let id = crypto.randomBytes(4).toString('hex');
    while (this.list.some(p => p.id === id) || held[id] !== undefined) id = crypto.randomBytes(4).toString('hex');
    const peer: Peer = { id, name: b.name.trim(), link: peerLink(b.link), addedAt: Date.now(), brains: [], auto: true, hands: 0 };
    if (typeof b.code !== 'string' || !b.code.trim() || b.code.length > 40) throw new PoolError(400, 'Type the invitation code the owner of the other PC gave you');
    if (this.list.length >= MAX_PEERS) throw new PoolError(409, 'That is a lot of PCs. Remove one first.');
    if (this.list.some(p => p.link === peer.link)) throw new PoolError(409, 'That PC is already in your pool. Remove it first to join it again.');
    if (peer.link === this.ownLink?.() || this.isOwn?.(peer.link)) throw new PoolError(400, 'That is the link of this PC itself');
    // Both ways: a code for that PC goes along. It opens nothing yet: it becomes an invitation only after that PC
    // has let this one in and said that its owner asked for both ways too.
    if (b.both !== undefined && typeof b.both !== 'boolean') throw new PoolError(400, 'Yes or no is needed');
    const own = b.both === true ? o.own ?? this.ownLink?.() : '';
    if (b.both === true && !own) throw new PoolError(409, 'To link both ways, open the door of this PC first (People screen, "How do people reach this computer?").');
    const back = own ? this.d.people.newCode() : '';
    let key: unknown, joined: any;
    try { joined = await this.ask(peer, 'POST', 'api/join', { code: b.code.trim(), device: 'A PC in a pool', pool: true, ...(back ? { back: { link: own, code: back } } : {}) }, { key: '', code: b.code, ms: 8000 }); key = joined?.key; }
    catch (e) {
      const s = (e as PoolError).status;
      if (s === 409 || (s === 403 && /safety setting/.test((e as Error).message)) || (s === 400 && /for a person, not for a PC/.test((e as Error).message))) throw e;
      throw new PoolError(s === 502 ? 502 : 400, s === 502 ? `Nothing answered at that link. ${await this.why?.(peer.link).catch(() => '') || 'Check it, and that the door of the other PC is open.'}`
        : s === 429 ? 'Too many wrong codes were tried at that PC. Wait a minute and try again.'
        : 'That invitation code is not right, or it has run out. Ask the owner of the other PC for a new one.');
    }
    if (typeof key !== 'string' || !/^atlas_[\w-]{40,50}$/.test(key)) throw new PoolError(502, 'That link did not answer like the door of another PC.');
    // The row and the key belong together: if the key cannot be written, the row goes again.
    this.d.store.run('INSERT INTO pool_peers (id, name, link, added_at, brains) VALUES (?,?,?,?,?)', peer.id, peer.name, peer.link, peer.addedAt, '[]');
    try { this.setKey(peer.id, key); } catch (e) { this.d.store.run('DELETE FROM pool_peers WHERE id = ?', peer.id); throw e; }
    this.list.push(peer); this.made = null;
    this.d.store.logChange('owner', `A PC was added to your pool: ${peer.name}`, null, null);
    log('pool', 'a PC was added');
    const agreed = !!back && joined?.both === true && joined.already !== true;
    let why = 'it could not reach this PC back';
    if (agreed) try { this.d.people.invite({ name: peer.name, pc: true, days: 1, groupId: o.groupId ? o.groupId : this.d.people.group('friends') ? 'friends' : this.d.people.groups()[0]?.id }, back); } catch (e) { why = (e as Error).message.replace(/\.$/, ''); }
    await this.look(peer);
    this.emit('change');
    // That PC says it can use this one already. Only what is known here counts: it must be a guest that is a PC.
    if (!agreed) return { ...this.peerView(peer), bothWays: !!back && joined?.already === true && this.d.people.list().some(p => p.pc && !p.paused && p.keys > 0) };
    // That PC comes back within seconds, or not at all. A code that was not used is taken back.
    for (let i = 0; i < 60 && this.d.people.codeWaits(back); i++) await new Promise(r => setTimeout(r, 100));
    const used = !this.d.people.codeWaits(back);
    if (!used) this.d.people.dropCode(back);
    return { ...this.peerView(peer), bothWays: used, ...(used ? {} : { bothWords: `${peer.name} was added, one way only: ${why}. Its owner can invite this PC in the usual way.` }) };
  }
  /**
   * A PC that joined with an invitation for both ways sent an invitation of its own along. from: the address it really
   * called from. Only that same address is ever called back, so nobody can use this to point this PC at another.
   */
  canAddBack(back: any, from: string): boolean { try { return this.on() && typeof back?.code === 'string' && new URL(peerLink(back.link)).hostname === from.replace(/^::ffff:/, ''); } catch { return false; } }
  async addBack(name: string, back: any, from: string) {
    if (!this.canAddBack(back, from)) return;
    const old = this.idOf(back.link);
    if (old) { if (await this.standing(back.link) !== 'dead') return; await this.remove(old).catch(() => {}); }
    // The other PC opens its code once it has the answer, which may take it a moment.
    for (const wait of [300, 1200]) {
      await new Promise(r => { setTimeout(r, wait).unref(); });
      if (this.closing.signal.aborted) return;
      try { await this.add({ name: name.slice(0, 40), link: back.link, code: back.code }); return; }
      catch (e) { log('pool', 'a PC could not be linked back yet: ' + (e as Error).message.slice(0, 160)); }
    }
  }
  /** The owner's choices for one PC: its name here, and whether the shared queue may send work to it by itself. */
  update(id: string, b: { name?: unknown; auto?: unknown; hands?: unknown; minutes?: unknown }) {
    const p = this.need(id);
    if (b?.auto !== undefined && typeof b.auto !== 'boolean') throw new PoolError(400, 'Yes or no is needed');
    if (b?.name !== undefined && (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 40 || /[\0-\x1f<>]/.test(b.name))) throw new PoolError(400, 'Give the other PC a name of up to 40 letters');
    if (b?.hands !== undefined && typeof b.hands !== 'boolean') throw new PoolError(400, 'Yes or no is needed');
    if (b?.hands === true && b.minutes !== null && ![15, 60, 480].includes(b.minutes as number)) throw new PoolError(400, 'Choose 15 minutes, 1 hour, 8 hours, or always');
    if (b?.hands !== undefined) {
      p.hands = !b.hands ? 0 : b.minutes === null ? 1 : Date.now() + (b.minutes as number) * 60_000;
      this.d.store.run('UPDATE pool_peers SET hands = ? WHERE id = ?', p.hands, id);
      this.d.store.logChange('owner', b.hands ? `Models on a PC in your pool may work in your workspaces${b.minutes === null ? '' : b.minutes === 15 ? ' for 15 minutes' : b.minutes === 60 ? ' for 1 hour' : ' for 8 hours'}: ${p.name}` : `Models on a PC in your pool may no longer work in your workspaces: ${p.name}`, null, null);
      if (b.hands && this.auto()) this.d.jobs.reconsider();
    }
    if (b?.auto !== undefined && b.auto !== p.auto) {
      p.auto = b.auto as boolean;
      this.d.store.logChange('owner', `Sending work by itself to a PC in your pool was turned ${p.auto ? 'on' : 'off'}: ${p.name}`, null, null);
    }
    if (typeof b?.name === 'string' && b.name.trim() !== p.name) {
      this.d.store.logChange('owner', `A PC in your pool was renamed: ${p.name}`, null, null);
      p.name = b.name.trim(); this.made = null;
    }
    this.d.store.run('UPDATE pool_peers SET name = ?, auto = ? WHERE id = ?', p.name, p.auto ? 1 : 0, id);
    this.emit('change');
    return this.peerView(p);
  }
  /** Takes a PC out of the pool: what it was doing for this PC is let go, its key is thrown away here, and it is told this PC has signed out. */
  async remove(id: string) {
    const p = this.need(id);
    this.keys();                   // a key file that cannot be read: nothing is changed
    // Off the list first, so that none of its brains is on offer from this moment and nothing new starts there.
    this.list = this.list.filter(x => x !== p); this.seen.delete(id); this.made = null;
    await this.letGo([...this.lines].filter(l => l.peer === p), ownerEnded(`${p.name} is no longer in your pool`));
    await this.ask(p, 'POST', 'api/sign-out', {}).catch(() => { /* off, or not answering: the key is thrown away all the same */ });
    this.setKey(id, null);
    this.d.store.run('DELETE FROM pool_peers WHERE id = ?', id);
    this.d.store.logChange('owner', `A PC was removed from your pool: ${p.name}`, null, null);
    this.d.governor.pump();        // jobs that were waiting for one of its brains are settled now
    this.emit('change');
  }

  // ---------- brains on other PCs

  private offered(): Map<string, PoolBrain> {
    if (this.made) return this.made;
    const m = new Map<string, PoolBrain>();
    for (const p of this.list) for (const b of p.brains) m.set(brainId(p, b), new PoolBrain(this, p, b));
    return this.made = m;
  }

  /**
   * Runs one request on another PC and follows it to the end. Words are handed on as they arrive; a picture is
   * fetched when it is done. Stop and Pause here end the work there. The other PC cannot hold the job for ever:
   * only real progress (words, a change of state, the end) counts against the limits.
   */
  async run(at: { peerId: string; brainId: string }, what: { messages?: ChatMessage[]; tools?: ToolSpec[]; image?: ImageRequest }, ctx: RunCtx): Promise<Buffer | void> {
    const peer = this.list.find(p => p.id === at.peerId);
    if (!peer) throw new PoolError(409, 'That PC is no longer in your pool');
    const name = peer.name;
    const stop = new AbortController();
    let finished = () => {};
    const line: Line = { peer, stop, id: '', done: new Promise<void>(r => { finished = r; }) };
    this.lines.add(line);
    const onAbort = () => stop.abort();
    ctx.signal.addEventListener('abort', onAbort, { once: true });
    /** Nothing more is accepted once this PC has let the request go. */
    const live = () => { if (stop.signal.aborted) throw line.why ?? new PoolError(409, `The request on ${name} was let go`); };
    const began = Date.now(); let moved = began, words = false, state = '', step = -1, wrote = 0;
    const watch = setInterval(() => {
      const now = Date.now(), L = this.limits;
      if (now - began > (what.image ? L.pictureMs : L.textMs)) this.cut(line, new PoolError(504, `${name} took too long, so the request was stopped there`));
      else if (now - moved > (words ? L.quietMs : L.firstMs)) this.cut(line, new PoolError(504, `${name} went quiet, so the request was stopped there`));
    }, 250);
    watch.unref();
    let events: { res: Response; cut: AbortController } | null = null;
    try {
      // A fresh look first: a PC that is paused or away is not sent anything.
      if (Date.now() - (this.seen.get(peer.id)?.checkedAt ?? 0) > 5000) await this.look(peer);
      const s = this.seen.get(peer.id);
      // A later round of work that was counted there when it began is not held up by that PC's limit for the day.
      const inChain = !!ctx.chain && !!s?.reachable && /today's limit/.test(s.words);
      if (!s?.usable && !inChain) throw new PoolError(503, s?.words ?? `${name} is not answering`);
      // Only what the door takes is sent: the turns of the conversation that have words, or the picture's description and size.
      // With tools (or answers of tools) the whole conversation goes, as it is: the model there needs every step.
      const working = !!what.tools?.length || !!what.messages?.some(m => m.role === 'tool' || m.toolCalls?.length);
      if (working && !this.handsOn(peer.id)) throw new PoolError(403, `Models on ${name} may no longer work in your workspaces, so this stopped here`);
      const said = working ? what.messages!.filter(m => m.content.trim() || m.toolCalls?.length || m.role === 'tool') : [];
      const turns = working ? (said.length > MOST_TURNS ? [...said.slice(0, 2), ...said.slice(2 - MOST_TURNS)] : said) : (what.messages ?? []).filter(m => m.role !== 'tool' && !m.own && m.content.trim()).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
      if (!what.image && !turns.length) throw new PoolError(400, 'There are no words in this request to send to another PC');
      // Atlas chose this place by itself: the other PC is asked first, with only the size and kind of the work. A yes keeps the place.
      let hold: string | undefined;
      if (ctx.ask && this.speaks?.(peer.id)) {
        const o = await this.ask(peer, 'POST', 'api/mesh/offer', { brainId: at.brainId, task: ctx.ask.task, tokensIn: ctx.ask.tokensIn, tokensOut: ctx.ask.tokensOut, maxWaitMs: ctx.ask.maxWaitMs }, { signal: stop.signal });
        live();
        if (o?.ok !== true) throw Object.assign(new PoolError(503, `${name} was busier than it looked`), { busy: true });
        if (typeof o.hold === 'string' && o.hold.length <= 40) hold = o.hold;
      }
      // Listen first, then ask, so that nothing the other PC says is missed.
      const o = await this.open(peer, 'GET', 'api/events', undefined, { signal: stop.signal });
      clearTimeout(o.timer);
      if (o.res.status === 401) throw refusal(name, 401, '');
      if (o.res.ok && o.res.body) events = o; else await o.res.body?.cancel().catch(() => {});   // too many lines open there: ask now and then instead
      const first = what.image
        ? await this.ask(peer, 'POST', 'api/picture', { brainId: at.brainId, prompt: what.image.prompt, width: what.image.width, height: what.image.height, hold }, { ms: 15_000 })
        : await this.ask(peer, 'POST', 'api/chat', { brainId: at.brainId, messages: turns, hold, ...(working ? { tools: what.tools ?? [], chain: ctx.chain } : {}) }, { ms: working ? 60_000 : 15_000 });
      if (working && typeof first?.chain === 'string' && /^[\w-]{8,40}$/.test(first.chain)) ctx.onChain?.(first.chain);
      if (typeof first?.id !== 'string' || !/^[\w-]{36}$/.test(first.id)) throw new PoolError(502, `${name} did not answer in the expected way`);
      const id = line.id = first.id;
      live();

      let text = '', arrived = 0;     // the words handed on so far, and about how many tokens they were
      const more = (t: string) => {
        live();
        if (!t) return;
        if (text.length + t.length > BIG) throw new PoolError(502, `${name} sent more than an answer may hold`);
        text += t; words = true; moved = Date.now(); ctx.onDelta?.(t); arrived += pieces(t); ctx.onPace?.(arrived, true);
      };
      const whole = (t: unknown) => {
        live();
        if (typeof t !== 'string' || t === text) return;
        if (t.length > BIG) throw new PoolError(502, `${name} sent more than an answer may hold`);
        // The other PC began its answer again (it used a tool of its own, perhaps): what was shown is replaced.
        if (t.startsWith(text)) ctx.onDelta?.(t.slice(text.length)); else { ctx.onReset?.(); if (t) ctx.onDelta?.(t); }
        text = t; words = true; moved = Date.now();
      };
      const show = (v: any) => {
        live();
        if (v?.state === 'paused') throw new PoolError(503, `${name} was paused by its owner before the answer was finished`);
        // Real progress: the request changed state there, or a picture got a step further. A repeat of the same news is not.
        const done = v?.progress && typeof v.progress === 'object' ? count(v.progress.done) : -1;
        if ((typeof v?.state === 'string' && v.state !== state) || done > step || count(v?.wrote) > wrote) moved = Date.now();
        wrote = Math.max(wrote, count(v?.wrote));
        if (typeof v?.state === 'string') state = v.state;
        if (state === 'queued' || state === 'running') ctx.onAway?.(state);
        step = Math.max(step, done);
        if (v?.thinking === true) ctx.onThinking?.();
        if (done >= 0) ctx.onProgress?.(done, count(v.progress.total), clean(v.progress.stage, 40));
      };
      let end: any = first.result ? first : null;
      if (!end) show(first);
      if (events && !end) end = await this.hear(events.res, id, stop.signal, more, show);
      live();
      // The line broke, or could not be opened: ask how the request is doing, once a second.
      for (let misses = 0; !end;) {
        await nap(1000, stop.signal);
        live();
        try { const v = await this.ask(peer, 'GET', `api/jobs/${id}`, undefined, { cap: BIG + SMALL, signal: stop.signal }); misses = 0; show(v); whole(v?.text); if (v?.result) end = v; }
        catch (e) { live(); if ((e as PoolError).status !== 502 || ++misses >= 3) throw e; }
      }
      if (end.result !== 'ok' && working && end.handWhy === 'tooLong') { line.id = ''; throw Object.assign(new PoolError(413, `This is too long for the model on ${name}`), { tooLong: true }); }
      if (end.result !== 'ok' && working && end.handWhy === 'noTools') { line.id = ''; throw new PoolError(400, `The model on ${name} cannot use tools (code 400)`); }
      if (end.result !== 'ok') { line.id = ''; const no = notPermitted(name, end.refused); if (no) throw no; throw new PoolError(502, end.result === 'stopped' ? `The request was stopped on ${name}` : `${name} could not finish the request`); }
      if (!what.image) { ctx.onUsage?.(count(end.tokensIn), count(end.tokensOut)); whole(end.text);
        // Only what was offered can be asked for, and this PC looks at each request again before anything happens.
        if (what.tools?.length && end.toolCalls) { const calls = callsFrom(end.toolCalls, new Set(what.tools.map(t => t.name))); if (calls.length) ctx.onToolCalls?.(calls); }
        return; }
      const png = await this.ask(peer, 'GET', `api/pictures/${id}.png`, undefined, { raw: true, cap: PICTURE, ms: 30_000, signal: stop.signal }) as Buffer;
      live();
      // A real PNG of a sensible size: the eight bytes every PNG starts with, then its first part saying how wide and high it is.
      const isPng = png.length >= 33 && png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && png.readUInt32BE(8) === 13 && png.toString('latin1', 12, 16) === 'IHDR'
        && png.readUInt32BE(16) >= 1 && png.readUInt32BE(16) <= 8192 && png.readUInt32BE(20) >= 1 && png.readUInt32BE(20) <= 8192;
      if (!isPng) throw new PoolError(502, `${name} did not send a proper picture`);
      line.id = '';
      return png;
    } catch (e) {
      // Whatever went wrong here, the other PC is told to stop, so it does not go on working for nobody.
      if (line.id) await this.ask(peer, 'POST', `api/jobs/${line.id}/stop`, {}, { ms: 1500 }).catch(() => {});
      if (ctx.signal.aborted) throw ctx.signal.reason ?? e;
      if (line.why) throw line.why;
      // A refusal is news about that PC: look again, so the screens say what is the matter.
      if (e instanceof PoolError && this.on() && this.list.includes(peer)) void this.look(peer).then(() => this.emit('change'));
      throw e;
    } finally {
      clearInterval(watch);
      ctx.signal.removeEventListener('abort', onAbort);
      stop.abort(); events?.cut.abort(); this.lines.delete(line);
      finished();
    }
  }

  /** Reads the line of events until the request is finished. null when the line broke first, or was let go. */
  private async hear(res: Response, id: string, gone: AbortSignal, onText: (t: string) => void, onJob: (v: any) => void): Promise<any | null> {
    const reader = res.body!.getReader(); const dec = new TextDecoder();
    let buf = '', event = '';
    try {
      while (true) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try { chunk = await reader.read(); } catch { return null; }
        if (chunk.done || gone.aborted) return null;
        buf += dec.decode(chunk.value, { stream: true });
        if (buf.length > BIG * 2) return null;
        let i: number;
        while ((i = buf.indexOf('\n')) >= 0) {
          const l = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
          if (l.startsWith('event:')) { event = l.slice(6).trim(); continue; }
          if (!l.startsWith('data:')) continue;      // a line that only says "still here" is not progress
          let d: any; try { d = JSON.parse(l.slice(5)); } catch { continue; }
          if (d?.id !== id) continue;
          if (event === 'delta' && typeof d.text === 'string') onText(d.text);
          else if (event === 'finished') return d;
          else if (event === 'job') onJob(d);
        }
      }
    } finally { reader.cancel().catch(() => {}); }
  }


  // ---------- the shared queue

  /** How many requests are ahead of this one on this PC's own card: those running, and those waiting before it. */
  private ahead(job: Job): number {
    const { brains, governor, jobs } = this.d;
    const here = (id: string) => { const b = brains.get(id); return !!b && (b.managed || b.usesLocalGpu); };
    const q = governor.snapshot().queue; const at = q.findIndex(t => t.id === job.id);
    return (at < 0 ? q : q.slice(0, at)).filter(t => here(t.brainId)).length + jobs.runningJobs().filter(j => j.id !== job.id && !j.awayId && here(j.brainId)).length;
  }

  /**
   * Should this job run on another PC instead of waiting here? Gives the brain there, or null to stay.
   * Decided only by what this PC itself knows about the job: whose it is and how it came in.
   */
  route(job: Job): string | null {
    const { brains, governor, jobs, people } = this.d;
    // The owner's own switch is never routed around: while this PC is paused or held, its work waits here.
    if (!this.on() || !this.auto() || !governor.isOpen()) return null;
    if (job.userId !== 'owner') {
      if (!this.members()) return null;
      const who = people.get(job.userId);
      if (!who || who.pc) return null;              // one hop only: what another PC sent here goes no further
    }
    const brain = brains.get(job.brainId);
    // Only work that waits for this PC's own card. A brain at another address, or on the internet, is never passed on.
    if (!brain || brain.pool || !(brain.managed || brain.usesLocalGpu)) return null;
    // An invited person is only ever offered the few harmless tools everyone gets, and the other PC offers its own of those,
    // so their request may go as long as no tool has been used in it yet. The owner's requests with tools go only to a PC
    // whose models may work here, and never once a tool has been used.
    if (job.toolSteps || job.messages?.some(m => m.role === 'tool' || m.toolCalls?.length)) return null;
    if (job.workspaceId && job.userId !== 'owner') return null;
    const hands = job.userId === 'owner' && (!!job.workspaceId || jobs.usesTools(job));
    if (job.kind === 'image' && job.image?.negative) return null;       // the door of another PC takes no "leave out" words
    const model = modelLabel(brain.row);
    const ahead = this.ahead(job);
    if (!model || ahead < 1) return null;
    let best: { id: string; load: number; s: Seen } | null = null;
    for (const p of this.list) {
      const s = this.seen.get(p.id);
      if (!p.auto || !s?.reachable || !s.usable) continue;      // the owner may have said: never by itself to this PC
      const load = s.waiting + s.running + s.sent;
      if (hands && !this.handsOn(p.id)) continue;
      const b = p.brains.find(x => x.model === model && (!hands || x.hands) && (x.kind === 'picture') === (job.kind === 'image'));
      if (b && load < ahead && (!best || load < best.load)) best = { id: brainId(p, b), load, s };
    }
    if (!best) return null;
    best.s.sent++;
    return best.id;
  }
  /** A job that route() gave a brain for stayed on this PC after all: it is not counted as sent. */
  unsend(id: string) {
    const s = this.seen.get(this.offered().get(id)?.pool.peerId ?? '');
    if (s && s.sent > 0) s.sent--;
  }
}
