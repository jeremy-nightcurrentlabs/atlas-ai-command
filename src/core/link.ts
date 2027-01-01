// Linking two PCs without typing anything: one PC finds the other, asks, and the other one's owner says yes.
//
//   - The owner presses the same button on both PCs, and Accept on one. Everything a link needs is set up by that yes:
//     the pool, an address for linked PCs alone (door.ts), the keys on both sides. The door for people is not touched.
//   - Nothing is linked without a yes on the other PC, and nothing is searched for until the owner presses a button.
//   - Another PC may only ask for ten minutes after the owner here wanted to link a PC too. It learns nothing but this
//     PC's name. Before that press nothing here answers on any network.
//   - Before there is a link there is no shared secret, so the two PCs agree one first (X25519). Somebody between
//     them could play each of them to the other. Against that, both screens show the same six digits, made from
//     everything the two said. The asking PC first sends only a fingerprint of its part and shows the part itself
//     after the other PC has answered, so nobody can try numbers until they fit: one guess in a million.
//     The owner compares before pressing Accept. The asking PC does not wait for a second yes; it keeps showing the
//     number, with Undo beside it.
//   - A yes makes an ordinary invitation for a PC, for both ways, and sends its code over that agreed secret. From
//     there on everything is as if the code had been typed: see pool.ts and sealed.ts.
//   - When a PC cannot be reached, the reason is looked for and said, with what to do about it.
import crypto from 'node:crypto';
import net from 'node:net';
import { EventEmitter } from 'node:events';
import type { Core } from './core.ts';
import { clean, peerLink } from './pool.ts';
import { APP_NAME } from './app.ts';
import { log } from './log.ts';
import * as firewall from './firewall.ts';
import { tailscalePeers, type TailPeer } from './tailscale.ts';

class LinkError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const VERSION = 1;
const ASK_MS = 5 * 60_000;       // how long a question waits for a yes
const MOST_WAITING = 3;          // questions waiting here at once
const MOST_A_MINUTE = 6;         // questions from one address
const KNOCK_MS = 900;            // how long a PC may take to open a connection while looking around
const HELLO_MS = 2500;
const NOT_TWICE = 3;             // after this many times No, that address may not ask for a while
const QUIET_MS = 30 * 60_000;
const OPEN_MS = 10 * 60_000;     // how long this PC can be asked after its owner wanted to link a PC
const HEX = (n: number) => new RegExp(`^[0-9a-f]{${n}}$`);

const sha = (...parts: string[]) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const host = (link: string) => new URL(link).hostname;
const plainIp = (a: string) => a.replace(/^::ffff:/, '');
const isTail = (ip: string) => { const [a, b] = ip.split('.').map(Number); return a === 100 && b >= 64 && b <= 127; };

type Secret = { key: Buffer; number: string };
/** What both PCs work out from everything that was said: the secret, and the six digits both screens show. */
function agree(own: crypto.KeyObject, theirPub: string, said: string[]): Secret {
  const pub = crypto.createPublicKey({ key: Buffer.from(theirPub, 'hex'), format: 'der', type: 'spki' });
  if (pub.asymmetricKeyType !== 'x25519') throw new LinkError(400, 'That is not a request to link');
  const all = Buffer.from(sha('atlas link', ...said), 'hex');
  const key = Buffer.from(crypto.hkdfSync('sha256', crypto.diffieHellman({ privateKey: own, publicKey: pub }), all, 'atlas link: secret', 32));
  const number = String(all.readUIntBE(0, 6) % 1_000_000).padStart(6, '0');
  return { key, number: number.slice(0, 3) + ' ' + number.slice(3) };
}
const newPair = () => { const p = crypto.generateKeyPairSync('x25519'); return { own: p.privateKey, pub: p.publicKey.export({ format: 'der', type: 'spki' }).toString('hex') }; };
const proof = (key: Buffer, id: string, what: string) => crypto.createHmac('sha256', key).update(`${what} ${id}`).digest('hex');
const same = (a: unknown, b: string) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function lock(key: Buffer, text: string): string {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
function unlock(key: Buffer, box: string): string {
  const b = Buffer.from(box, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(-16));
  return d.update(b.subarray(12, -16), undefined, 'utf8') + d.final('utf8');
}

/** Can the asking PC be reached from here? 'waiting' until that is known. */
type Back = 'waiting' | 'ok' | 'refused' | 'silent';
/** A PC that asks to be linked with this one. */
type In = { id: string; from: string; name: string; link: string; here: string; commit: string; own: crypto.KeyObject; pub: string; nonce: string; at: number; secret?: Secret;
  state: 'new' | 'waiting' | 'setting' | 'yes' | 'no' | 'linked' | 'over'; back: Back; code?: string;
  /** What was here before the yes, so that only what this link made is ever taken away again. */
  had?: { guests: string[]; peer: boolean } };
/** What this PC asked another one. */
type Out = { id: string; name: string; link: string; here: string; at: number; secret: Secret; state: 'waiting' | 'linking' | 'linked' | 'no' | 'over' | 'failed'; back: Back; words?: string; stop: AbortController;
  /** What this link made here: for Undo. */
  peer?: string; guests?: string[] };
/** One PC that was found. state: ready = it can be asked; closed = Atlas is there, but it takes no questions; old = its Atlas is too old. */
export type Found = { id?: string; address: string; link: string; name: string; state: 'ready' | 'closed' | 'old' | 'linked' | 'silent' };
type Knock = 'open' | 'refused' | 'silent' | 'nowhere';

/** Tries to open a connection, and says how that went. Nothing is sent. */
export const knock = async (address: string, port: number, ms = KNOCK_MS): Promise<Knock> => (await reach(address, port, ms)).how;
/** The same, with this PC's own address on that way: the one the other PC can reach it at. */
function reach(address: string, port: number, ms: number): Promise<{ how: Knock; own: string }> {
  return new Promise(ok => {
    const s = net.connect({ host: address, port });
    const end = (how: Knock) => { const own = plainIp(s.localAddress ?? ''); clearTimeout(t); s.destroy(); ok({ how, own }); };
    const t = setTimeout(() => end('silent'), ms);
    s.once('connect', () => end('open'));
    s.once('error', (e: NodeJS.ErrnoException) => end(e.code === 'ECONNREFUSED' ? 'refused' : e.code === 'ENETUNREACH' ? 'nowhere' : 'silent'));
  });
}

/** A PC that answers on two networks is shown once: as linked if it is, and otherwise at its Tailscale address, which does not change. */
function onePerPc(got: Found[]): Found[] {
  const rank = (f: Found) => (f.state === 'linked' ? 0 : f.state !== 'ready' ? 3 : isTail(f.address) ? 1 : 2), out = new Map<string, Found>();
  for (const f of got) { const k = f.id ?? f.link, had = out.get(k); if (!had || rank(f) < rank(had)) out.set(k, f); }
  return [...out.values()].sort((a, b) => a.address.localeCompare(b.address, 'en', { numeric: true }));
}

export class Linking extends EventEmitter {
  private core: Core;
  private ins = new Map<string, In>();
  private out: Out | null = null;
  private asked = new Map<string, number[]>();                 // when each address asked
  private noes = new Map<string, { n: number; at: number }>();
  private found: Found[] = []; private foundWords = ''; private looking: Promise<void> | null = null; private lookedAt = 0;
  private wall: firewall.Wall | null = null;
  private timer: NodeJS.Timeout; private until = 0;
  private me = crypto.randomBytes(8).toString('hex');          // new at each start: tells that two addresses are one PC
  /** For tests: other places to look than the network this PC is on, and stand-ins for the programs that are asked. */
  near: (() => { address: string; port: number }[]) | null = null;
  tail: () => Promise<TailPeer[] | null> = tailscalePeers;
  walls: typeof firewall.look = firewall.look;
  constructor(core: Core) {
    super(); this.core = core;
    core.door.ear = () => this.hears();
    core.people.on('change', () => { if ([...this.ins.values()].some(q => q.state === 'yes')) this.tidy(); });
    this.timer = setInterval(() => this.tidy(), 5000); this.timer.unref();
  }
  stop() { clearInterval(this.timer); this.out?.stop.abort(); }

  // ---------- may this PC be asked?

  /** Only for a while after the owner wanted to link a PC, and while a link is being made. At any other time nothing answers here. */
  private hears() { return this.askable() || [...this.ins.values()].some(q => ['waiting', 'setting', 'yes'].includes(q.state)); }
  private askable() { return Date.now() < this.until || ['waiting', 'linking'].includes(this.out?.state ?? ''); }
  private nets() { return this.core.door.nets().filter(a => !a.inside); }
  /** Not to be found any more. Questions that wait are dropped. */
  async shut() {
    this.until = 0;
    for (const q of this.ins.values()) if (q.state === 'new' || q.state === 'waiting') this.over(q);
    await this.core.door.apply();
    this.emit('change');
    return this.view();
  }
  /** The owner wants to link a PC: from now on this one can be asked too, for a while. */
  private async open() {
    this.until = Date.now() + OPEN_MS;
    await this.core.door.apply();
    const all = this.nets();
    if (!all.length) throw new LinkError(409, 'This PC is not on a home network, a VPN or Tailscale right now. Connect it to the same network as the other PC first.');
    if (!all.some(a => this.core.door.answers(a.address))) throw new LinkError(409, `Another program on this PC is using port ${this.core.door.port()}, which linking needs. Close it, or choose another port on the People tab.`);
  }
  /** What every link needs, once the owner has said yes: work may go as far as the owner's own networks, and the pool is on. */
  private share() {
    const { safety, pool } = this.core;
    if (safety.reach() === 'pc') safety.set({ reach: 'home' });
    if (!pool.on()) void pool.set({ on: true }).catch(() => { /* the other PCs are looked at again soon */ });
  }
  async checkWall() {
    const a = this.nets()[0]; if (!a) return;
    this.wall = await this.walls(a.address, this.core.door.port()).catch(() => null);
    this.emit('change');
  }
  /** Windows asks the owner itself before anything changes. */
  async openWall() {
    await firewall.open(this.core.door.port());
    this.core.store.logChange('owner', 'Atlas was let through the firewall of this PC, for your own networks', null, null);
    await this.checkWall();
    return this.view();
  }

  // ---------- looking around

  private async meet(address: string, port: number): Promise<Found> {
    const link = `http://${address}:${port}/`, at = { address, link };
    const known = this.core.pool.named(link), there = !!known && this.core.pool.view().peers.some(p => p.link === link && p.reachable);
    try {
      const r = await fetch(link + 'api/link', { redirect: 'manual', signal: AbortSignal.timeout(HELLO_MS) });
      const b = await r.text().then(t => JSON.parse(t.slice(0, 2000)));
      if (r.status === 401) return { ...at, name: known ?? '', state: known ? 'linked' : 'old' };
      if (!r.ok || b?.app !== APP_NAME) return { ...at, name: '', state: 'silent' };
      const name = known ?? clean(b.name, 40);
      // A PC that is on the list but does not answer as a linked one can be asked again.
      return { ...at, ...(HEX(16).test(b.id) ? { id: b.id } : {}), name, state: there ? 'linked' : b.asks === true && b.v === VERSION ? 'ready' : 'closed' };
    } catch { return { ...at, name: known ?? '', state: 'silent' }; }
  }
  /** Looks once at each address of this PC's own networks, and at the PCs Tailscale knows, when the owner asks for it. */
  look(): Promise<void> {
    return this.looking ??= (async () => {
      this.emit('change');
      try {
        await this.open();
        void this.checkWall();
        const nets = this.nets(), port = this.core.door.port(), ports = [...new Set([47800, port])], own = new Set(nets.map(a => a.address));
        const places = new Map<string, { address: string; port: number }>(), add = (address: string) => { if (!own.has(address)) for (const p of ports) places.set(`${address}:${p}`, { address, port: p }); };
        if (this.near) for (const p of this.near()) places.set(`${p.address}:${p.port}`, p);
        else {
          if (nets.some(a => a.kind === 'tailscale')) for (const p of await this.tail() ?? []) if (p.online) add(p.address);
          for (const n of nets) if (n.kind !== 'tailscale') { const base = n.address.split('.').slice(0, 3).join('.'); for (let i = 1; i < 255; i++) add(`${base}.${i}`); }
        }
        const got: Found[] = [], all = [...places.values()]; let next = 0;
        await Promise.all(Array.from({ length: 96 }, async () => {
          while (next < all.length) {
            const p = all[next++];
            if (await knock(p.address, p.port) !== 'open') continue;
            const f = await this.meet(p.address, p.port);
            if (f.state !== 'silent' && f.id !== this.me) got.push(f);
          }
        }));
        this.found = onePerPc(got);
        this.foundWords = got.length ? '' : 'No other PC is ready yet. Press "Link another PC" on the other PC as well.';
        this.lookedAt = Date.now();
      } finally { this.looking = null; this.emit('change'); }
    })();
  }

  /** Why nothing answered at a link, and what to do about it. Called only after an attempt has failed. */
  async why(link: string): Promise<string> {
    const ip = host(link), port = Number(new URL(link).port), nets = this.core.door.nets();
    if (isTail(ip)) {
      if (!nets.some(a => a.kind === 'tailscale')) return `${ip} is a Tailscale address, and Tailscale is not running on this PC. Start Tailscale here, or use your home network on both PCs.`;
      const p = await this.tail().catch(() => null), it = p?.find(x => x.address === ip);
      if (p && !it) return `${ip} is a Tailscale address, but Tailscale on this PC does not know that PC. Sign in to Tailscale with the same account on both, or use your home network on both PCs.`;
      if (it && !it.online) return 'Tailscale says that PC is not online. Check that it is on and awake, and that Tailscale runs there.';
    }
    const k = await knock(ip, port, 2500);
    if (k === 'refused') return `A PC is there (${ip}), but Atlas does not answer on it. Open Atlas on that PC, update it if it is older than this one, and press "Link another PC" there.`;
    if (k === 'open') return `Something answers at ${ip}, but it is not Atlas, or not at that number after the colon. Compare the address with the one the other PC shows.`;
    if (!isTail(ip) && ip !== '127.0.0.1' && !nets.some(a => !a.inside && a.address.split('.').slice(0, 3).join('.') === ip.split('.').slice(0, 3).join('.'))) {
      const own = nets.filter(a => !a.inside).map(a => a.address).join(' and ');
      return `This PC is on another network${own ? ` (${own})` : ''} than ${ip}. Connect both PCs to the same home network, and not to its guest Wi-Fi, or use Tailscale on both.`;
    }
    return `Nothing came back from ${ip}. Check that the other PC is on and awake, and that its address is still the one it shows. If it is, its firewall is probably keeping this PC out: press "Link another PC" there, and it says how to let Atlas through.`;
  }

  // ---------- this PC asks

  async ask(b: { address?: unknown }) {
    if (this.out && ['waiting', 'linking'].includes(this.out.state)) throw new LinkError(409, `This PC is already asking ${this.out.name}. Stop that first.`);
    const text = typeof b?.address === 'string' ? b.address.trim() : '';
    const link = peerLink(/^[\d.]+$/.test(text) ? `http://${text}:47800/` : /^[\d.]+:\d+$/.test(text) ? `http://${text}/` : text), { door, pool } = this.core;
    if (pool.isOwn?.(link)) throw new LinkError(400, 'That is the address of this PC itself');
    if ([...this.ins.values()].some(q => q.link === link && q.state === 'waiting')) throw new LinkError(409, 'That PC is asking this one already. Answer its question instead.');
    await this.open();
    if (pool.on() && await pool.standing(link) === 'good') throw new LinkError(409, `${pool.named(link)} is already linked`);
    const way = await reach(host(link), Number(new URL(link).port), HELLO_MS);
    const there = way.how === 'open' ? await this.meet(host(link), Number(new URL(link).port)) : null;
    if (!there || there.state === 'silent') throw new LinkError(502, await this.why(link));
    if (there.state === 'old') throw new LinkError(409, 'Atlas on that PC is too old to be asked. Update Atlas there, or link with a code.');
    if (there.state === 'closed') throw new LinkError(409, 'Atlas is on that PC, but it takes no questions from other PCs right now. Press "Link another PC" there too.');
    // The other PC reaches this one at the address this PC speaks from, and at no other.
    if (!door.answers(way.own)) throw new LinkError(409, `This PC speaks to that one from ${way.own}, where Atlas cannot be reached. Put both PCs on the same home network, or use Tailscale on both.`);
    const here = door.linkAt(way.own);
    const { own: priv, pub } = newPair(), nonce = crypto.randomBytes(16).toString('hex'), id = crypto.randomBytes(16).toString('hex'), name = clean(this.core.rigName, 40) || 'Another PC';
    const one = await this.post(link, 'ask', { v: VERSION, id, name, link: here, commit: sha(pub, nonce) });
    if (!HEX(88).test(one?.pub) || !HEX(32).test(one?.nonce)) throw new LinkError(502, 'That PC did not answer like Atlas');
    const theirs = clean(one.name, 40) || 'The other PC';
    const secret = agree(priv, one.pub, [id, name, here, theirs, link, pub, nonce, one.pub, one.nonce]);
    await this.post(link, 'show', { id, pub, nonce });
    const out: Out = this.out = { id, name: theirs, link, here, at: Date.now(), secret, state: 'waiting', back: 'waiting', stop: new AbortController() };
    log('link', 'asked another PC');
    void this.follow(out);
    this.emit('change');
    return this.view();
  }
  private async post(link: string, what: string, body: unknown): Promise<any> {
    let r: Response;
    try { r = await fetch(`${link}api/link/${what}`, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch { throw new LinkError(502, await this.why(link)); }
    const b = await r.text().then(t => JSON.parse(t.slice(0, 4000))).catch(() => null);
    if (r.ok) return b;
    // What the other PC says is only looked at, never shown.
    throw new LinkError(r.status === 429 ? 429 : 409, r.status === 429 ? 'That PC is not taking another question right now. Wait a minute and try again.'
      : b?.why === 'path' ? 'The other PC sees this PC at a different address than its own. Put both PCs on the same home network, or use Tailscale on both.'
      : 'That PC did not take the question. Try again.');
  }
  private async follow(o: Out) {
    let misses = 0;
    while (this.out === o && o.state === 'waiting') {
      await new Promise(r => setTimeout(r, 700));
      if (this.out !== o || o.stop.signal.aborted) return;
      if (Date.now() - o.at > ASK_MS + 15_000) { o.state = 'over'; this.emit('change'); return; }
      try {
        const v = await this.post(o.link, 'wait', { id: o.id, proof: proof(o.secret.key, o.id, 'wait') });
        misses = 0;
        if (this.out !== o || o.stop.signal.aborted) return;
        const was = o.state + o.back;
        if (['ok', 'refused', 'silent'].includes(v?.back)) o.back = v.back;
        if (v?.state === 'yes' && typeof v.box === 'string') return void await this.finish(o, unlock(o.secret.key, v.box));
        else if (v?.state === 'no') o.state = 'no';
        else if (v?.state !== 'waiting') o.state = 'over';
        if (o.back !== 'waiting' && o.back !== 'ok' && was !== o.state + o.back) void this.checkWall();
        if (o.state + o.back !== was) this.emit('change');
      } catch { if (++misses >= 5) { o.state = 'failed'; o.words = await this.why(o.link); this.emit('change'); } }
    }
  }
  private guests() { return this.core.people.list().filter(p => p.pc).map(p => p.id); }
  /** The other owner said yes: the rest needs nobody. */
  private async finish(o: Out, code: string) {
    o.state = 'linking'; this.emit('change');
    const { pool, door } = this.core, had = this.guests();
    try {
      this.share();
      await door.admit(host(o.here));
      const old = pool.idOf(o.link); if (old) await pool.remove(old);           // it was dead, or this question would not have been asked
      const made = await pool.add({ name: this.freeName(o.name), link: o.link, code, both: true }, { groupId: this.ownGroup(), own: o.here }) as any;
      o.peer = made.id; o.guests = this.guests().filter(id => !had.includes(id));
      o.state = 'linked'; this.until = 0;
      o.words = made.bothWays ? `${made.name} and this PC are linked. Each can now use the other's models.`
        : `This PC can use ${made.name}, but ${made.name} cannot reach this PC. The firewall of this PC is probably keeping it out: let Atlas through, then link again from ${made.name}.`;
      if (!made.bothWays) void this.checkWall();
      log('link', 'linked', { both: made.bothWays === true });
    } catch (e) { o.state = 'failed'; o.words = (e as Error).message; }
    this.found = this.found.map(f => (f.link === o.link && o.state === 'linked' ? { ...f, state: 'linked' } : f));
    void door.apply();
    this.emit('change');
  }
  /** Takes the link that was just made away again, on both PCs. */
  async undo() {
    const o = this.out, { pool, people } = this.core;
    if (o?.state !== 'linked') throw new LinkError(409, 'There is no new link to undo. You can remove a PC from the list under "Share with other PCs".');
    await this.post(o.link, 'undo', { id: o.id, proof: proof(o.secret.key, o.id, 'undo') }).catch(() => { /* it can be removed there by hand */ });
    if (o.peer && pool.ids().includes(o.peer)) await pool.remove(o.peer);
    for (const id of o.guests ?? []) if (people.list().some(p => p.id === id)) people.remove(id);
    this.found = this.found.map(f => (f.link === o.link ? { ...f, state: 'ready' } : f));
    if (this.out === o) this.out = null;
    this.emit('change');
    return this.view();
  }
  private freeName(name: string) { const has = this.core.pool.names(); let n = name; for (let i = 2; has.includes(n); i++) n = `${name.slice(0, 36)} ${i}`; return n; }
  /** Stops asking, or puts the last result away. */
  async cancel() {
    const o = this.out; this.out = null;
    if (o) { o.stop.abort(); if (o.state === 'waiting') await this.post(o.link, 'cancel', { id: o.id, proof: proof(o.secret.key, o.id, 'cancel') }).catch(() => { /* it runs out there by itself */ }); }
    void this.core.door.apply();
    this.emit('change');
    return this.view();
  }

  // ---------- another PC asks: what the door hands on. Whoever sends this is a stranger until the owner says yes.

  hello() { const asks = this.askable(); return { app: APP_NAME, v: VERSION, asks, ...(asks ? { id: this.me, name: clean(this.core.rigName, 40) } : {}) }; }
  /** here: this PC's own address that the question came in at. */
  answer(what: string, b: any, address: string, here: string): unknown {
    const from = plainIp(address), now = Date.now();
    this.tidy();
    if (what === 'ask') {
      if (!this.askable()) throw new LinkError(403, 'This PC takes no requests to link');
      const times = (this.asked.get(from) ?? []).filter(t => now - t < 60_000);
      const no = this.noes.get(from);
      const open = [...this.ins.values()].filter(q => q.state === 'new' || q.state === 'waiting');
      if (times.length >= MOST_A_MINUTE || (no && no.n >= NOT_TWICE) || open.length >= MOST_WAITING || open.some(q => q.from === from && q.state === 'waiting')) throw new LinkError(429, 'Not now');
      this.asked.set(from, [...times, now]);
      if (b?.v !== VERSION || !HEX(32).test(b.id) || !HEX(64).test(b.commit) || typeof b.name !== 'string' || this.ins.has(b.id)) throw new LinkError(400, 'That is not a request to link');
      let link = ''; try { link = peerLink(b.link); } catch { /* said below */ }
      // Only the address it really came from is ever called back.
      if (!link || host(link) !== from) throw Object.assign(new LinkError(409, 'The address does not fit'), { why: 'path' });
      const { own, pub } = newPair(), nonce = crypto.randomBytes(16).toString('hex');
      this.ins.set(b.id, { id: b.id, from, name: clean(b.name, 40) || 'Another PC', link, here, commit: b.commit, own, pub, nonce, at: now, state: 'new', back: 'waiting' });
      return { v: VERSION, name: clean(this.core.rigName, 40) || 'The other PC', pub, nonce };
    }
    const q = this.ins.get(String(b?.id));
    if (!q || q.from !== from || q.here !== here) throw new LinkError(404, 'That question is not known here');
    if (what === 'show') {
      if (q.state !== 'new' || !HEX(88).test(b.pub) || !HEX(32).test(b.nonce) || sha(b.pub, b.nonce) !== q.commit) { this.ins.delete(q.id); throw new LinkError(400, 'That is not a request to link'); }
      q.secret = agree(q.own, b.pub, [q.id, q.name, q.link, clean(this.core.rigName, 40) || 'The other PC', q.here, b.pub, b.nonce, q.pub, q.nonce]);
      q.state = 'waiting';
      void knock(from, Number(new URL(q.link).port), 2500).then(k => { q.back = k === 'open' ? 'ok' : k === 'refused' ? 'refused' : 'silent'; this.emit('change'); });
      log('link', 'another PC asks to be linked');
      this.emit('change');
      return { ok: true };
    }
    if (!q.secret || !same(b.proof, proof(q.secret.key, q.id, what))) throw new LinkError(403, 'Not allowed');
    if (what === 'wait') return { state: q.state === 'setting' ? 'waiting' : q.state, back: q.back, ...(q.state === 'yes' ? { box: lock(q.secret.key, q.code!) } : {}) };
    if (what === 'cancel') { this.over(q); return { ok: true }; }
    if (what === 'undo') { void this.takeBack(q); return { ok: true }; }
    throw new LinkError(404, 'No such address');
  }
  /** The PC that asked was linked and does not want it after all. Only what this one link made here goes. */
  private async takeBack(q: In) {
    if (q.state !== 'linked' || !q.had) return;
    const { pool, people } = this.core, peer = pool.idOf(q.link), had = q.had; q.had = undefined;
    for (const p of people.list()) if (p.pc && p.name === q.name && !had.guests.includes(p.id)) people.remove(p.id);
    if (peer && !had.peer) await pool.remove(peer).catch(() => { /* still on the list, where the owner can remove it */ });
    log('link', 'a new link was undone by the other PC');
    this.emit('change');
  }
  /** The owner here says yes or no to a PC that asked. A yes sets up everything the link needs on this PC. */
  async decide(id: string, yes: unknown) {
    if (typeof yes !== 'boolean') throw new LinkError(400, 'Yes or no is needed');
    const q = this.ins.get(id);
    this.tidy();
    if (!q || q.state !== 'waiting') throw new LinkError(404, 'That PC is no longer asking');
    if (!yes) { q.state = 'no'; this.noes.set(q.from, { n: (this.noes.get(q.from)?.n ?? 0) + 1, at: Date.now() }); this.emit('change'); return this.view(); }
    q.state = 'setting';
    const { people, door, pool, store } = this.core;
    try {
      // Both PCs may be asking each other. This yes settles it, so the question from here is taken back.
      if (this.out?.state === 'waiting' && host(this.out.link) === q.from) await this.cancel();
      this.share();
      await door.admit(host(q.here));
      if ((q.state as string) !== 'setting') throw new LinkError(404, 'That PC is no longer asking');
      const code = people.newCode(); q.had = { guests: this.guests(), peer: !!pool.idOf(q.link) };
      people.invite({ name: q.name, pc: true, both: true, days: 1, groupId: this.ownGroup() }, code);
      q.code = code; q.state = 'yes'; q.at = Date.now(); this.noes.delete(q.from);
    } catch (e) { if (q.state === 'setting') q.state = 'waiting'; this.emit('change'); throw e; }
    store.logChange('owner', `You accepted a link with another PC: ${q.name}`, null, null);
    this.emit('change');
    return this.view();
  }
  /** The group for the owner's own PCs: no real limit on requests a day. */
  private ownGroup(): string {
    const { store, people } = this.core, id = store.getSetting<string>('link.group', '');
    if (id && people.group(id)) return id;
    const g = people.addGroup({ name: 'My own PCs', brains: 'local', dailyJobs: 100_000, priority: 5, pictures: true });
    store.setSetting('link.group', g.id);
    return g.id;
  }
  private over(q: In) {
    // First the state: taking the code back is told to everyone, and a code that is gone would look like one that was used.
    const code = q.code; q.code = undefined;
    if (q.state !== 'linked' && q.state !== 'no') q.state = 'over';
    if (code && this.core.people.codeWaits(code)) this.core.people.dropCode(code);
    this.emit('change');
  }
  private tidy() {
    const now = Date.now();
    for (const q of this.ins.values()) {
      if (q.state === 'yes' && q.code && !this.core.people.codeWaits(q.code)) { q.state = 'linked'; q.code = undefined; q.at = now; this.until = 0; void this.core.door.apply(); this.emit('change'); }
      else if (now - q.at > (q.state === 'new' ? 20_000 : ASK_MS) && ['new', 'waiting', 'yes'].includes(q.state)) this.over(q);
      else if (now - q.at > 2 * ASK_MS) this.ins.delete(q.id);
    }
    for (const [k, v] of this.noes) if (now - v.at > QUIET_MS) this.noes.delete(k);
    for (const [k, v] of this.asked) if (v.every(t => now - t > 60_000)) this.asked.delete(k);
  }

  // ---------- for the screens

  /** The few facts every screen gets, so the question appears wherever the owner is. Never a secret. */
  brief() {
    const o = this.out, now = Date.now(), all = [...this.ins.values()];
    return { asks: all.filter(q => q.state === 'waiting').map(q => ({ id: q.id, name: q.name, address: q.from, number: q.secret!.number, back: q.back, until: q.at + ASK_MS })),
      // What became of a yes given here.
      accepted: all.filter(q => q.had && now - q.at < 2 * 60_000).map(q => ({ id: q.id, name: q.name, state: q.state === 'yes' ? 'waiting' : q.state, peer: this.core.pool.idOf(q.link) ?? '' })),
      out: o && { name: o.name, number: o.secret.number, state: o.state, back: o.back, words: o.words ?? '', peer: o.peer ?? '' }, looking: !!this.looking, open: this.core.door.status().asking };
  }
  view() {
    const { door, safety, pool, store } = this.core;
    return { ...this.brief(), until: this.until, name: clean(this.core.rigName, 40), port: door.port(), reach: safety.reach(), pool: pool.on(),
      nets: this.nets().map(a => ({ address: a.address, kind: a.kind, name: a.name, open: door.answers(a.address) })),
      found: this.found, foundWords: this.foundWords, lookedAt: this.lookedAt, wall: this.wall,
      // What the owner may still want after a link: read here so that one screen can show it all.
      peers: pool.view().peers.map(p => ({ id: p.id, name: p.name, reachable: p.reachable, words: p.words, models: p.brains.length, hands: p.hands.on, handsAble: p.handsAble })), auto: store.getSetting('pool.auto', false) === true };
  }
}
