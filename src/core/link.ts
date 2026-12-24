// Linking two PCs without typing anything: one PC finds the other, asks, and the other one's owner says yes.
//
//   - Nothing is linked without a yes on the other PC, and nothing is searched for until the owner presses a button.
//   - Another PC may only ask while the owner lets PCs ask ("link.asks"), and it learns nothing but this PC's name.
//   - Before there is a link there is no shared secret, so the two PCs agree one first (X25519). Somebody between
//     them could play each of them to the other. Against that, both screens show the same six digits, made from
//     everything the two said. The asking PC first sends only a fingerprint of its part and shows the part itself
//     after the other PC has answered, so nobody can try numbers until they fit: one guess in a million.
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
type In = { id: string; from: string; name: string; link: string; commit: string; own: crypto.KeyObject; pub: string; nonce: string; at: number; secret?: Secret;
  state: 'new' | 'waiting' | 'yes' | 'no' | 'linked' | 'over'; back: Back; code?: string };
/** What this PC asked another one. */
type Out = { id: string; name: string; link: string; at: number; secret: Secret; state: 'waiting' | 'yes' | 'linking' | 'linked' | 'no' | 'over' | 'failed'; back: Back; checked: boolean; mine: boolean; code?: string; words?: string; stop: AbortController };
/** One PC that was found. state: ready = it can be asked; closed = Atlas is there, but it takes no questions; old = its Atlas is too old. */
export type Found = { address: string; link: string; name: string; state: 'ready' | 'closed' | 'old' | 'linked' | 'silent' };
type Knock = 'open' | 'refused' | 'silent' | 'nowhere';

/** Tries to open a connection, and says how that went. Nothing is sent. */
export function knock(address: string, port: number, ms = KNOCK_MS): Promise<Knock> {
  return new Promise(ok => {
    const s = net.connect({ host: address, port });
    const end = (k: Knock) => { clearTimeout(t); s.destroy(); ok(k); };
    const t = setTimeout(() => end('silent'), ms);
    s.once('connect', () => end('open'));
    s.once('error', (e: NodeJS.ErrnoException) => end(e.code === 'ECONNREFUSED' ? 'refused' : e.code === 'ENETUNREACH' ? 'nowhere' : 'silent'));
  });
}

export class Linking extends EventEmitter {
  private core: Core;
  private ins = new Map<string, In>();
  private out: Out | null = null;
  private asked = new Map<string, number[]>();                 // when each address asked
  private noes = new Map<string, { n: number; at: number }>();
  private found: Found[] = []; private foundWords = ''; private looking: Promise<void> | null = null; private lookedAt = 0;
  private wall: firewall.Wall | null = null;
  private timer: NodeJS.Timeout;
  /** For tests: other places to look than the network this PC is on, and stand-ins for the programs that are asked. */
  near: (() => { address: string; port: number }[]) | null = null;
  tail: () => Promise<TailPeer[] | null> = tailscalePeers;
  walls: typeof firewall.look = firewall.look;
  constructor(core: Core) {
    super(); this.core = core;
    core.people.on('change', () => { if ([...this.ins.values()].some(q => q.state === 'yes')) this.tidy(); });
    this.timer = setInterval(() => this.tidy(), 5000); this.timer.unref();
  }
  stop() { clearInterval(this.timer); this.out?.stop.abort(); }

  // ---------- getting this PC ready

  /** May other PCs find this one by its name, and ask? */
  asks(): boolean { return this.core.store.getSetting('link.asks', false) === true; }
  private nets() { return this.core.door.nets().filter(a => !a.inside); }
  private ready() { const d = this.core.door.status(); return this.asks() && this.core.pool.on() && d.open; }

  /**
   * One press for everything a link needs: the door on the network the owner chose, the pool, work allowed as far as
   * the home network, and other PCs may ask. The screen says all four before the owner presses.
   */
  async prepare(b: { address?: unknown }) {
    const { door, safety, pool, store } = this.core;
    const all = this.nets(), now = door.status();
    const want = b?.address === undefined ? (now.open && all.find(a => a.address === now.address)) || all.find(a => a.kind === 'home') || all[0] : all.find(a => a.address === b.address);
    if (!want) throw new LinkError(409, all.length ? 'Choose one of the networks in the list' : 'This PC is not on a home network, a VPN or Tailscale right now. Connect it to the same network as the other PC first.');
    if (!now.open || now.address !== want.address) await door.set(want.kind === 'tailscale' ? { mode: 'tailscale' } : { mode: 'address', address: want.address });
    const open = door.status();
    if (!open.open) throw new LinkError(409, open.problem || 'This PC could not be opened for other PCs on that network');
    if (safety.reach() === 'pc') safety.set({ reach: 'home' });
    if (!pool.on()) await pool.set({ on: true });
    store.setSetting('link.asks', true);
    this.found = []; this.foundWords = '';
    this.emit('change');
    void this.checkWall();
    return this.view();
  }
  setAsks(on: unknown) {
    if (typeof on !== 'boolean') throw new LinkError(400, 'Yes or no is needed');
    this.core.store.setSetting('link.asks', on);
    if (!on) for (const q of this.ins.values()) if (q.state === 'new' || q.state === 'waiting') q.state = 'over';
    this.emit('change');
    return this.view();
  }
  async checkWall() {
    const d = this.core.door.status(); if (!d.open) return;
    this.wall = await this.walls(d.address, d.port).catch(() => null);
    this.emit('change');
  }
  /** Windows asks the owner itself before anything changes. */
  async openWall() {
    const d = this.core.door.status(); if (!d.open) throw new LinkError(409, 'Get this PC ready first');
    await firewall.open(d.port);
    this.core.store.logChange('owner', 'Atlas was let through the firewall of this PC, for your own networks', null, null);
    await this.checkWall();
    return this.view();
  }

  // ---------- looking around

  private async meet(address: string, port: number): Promise<Found> {
    const link = `http://${address}:${port}/`, at = { address, link };
    const known = this.core.pool.named(link);
    try {
      const r = await fetch(link + 'api/link', { redirect: 'manual', signal: AbortSignal.timeout(HELLO_MS) });
      const b = await r.text().then(t => JSON.parse(t.slice(0, 2000)));
      if (r.status === 401) return { ...at, name: known ?? '', state: known ? 'linked' : 'old' };
      if (!r.ok || b?.app !== APP_NAME) return { ...at, name: '', state: 'silent' };
      const name = known ?? clean(b.name, 40);
      return { ...at, name, state: known ? 'linked' : b.asks === true && b.v === VERSION ? 'ready' : 'closed' };
    } catch { return { ...at, name: known ?? '', state: 'silent' }; }
  }
  /** Looks at each address of the network this PC's door is on, once, when the owner asks for it. */
  look(): Promise<void> {
    if (!this.ready()) return Promise.reject(new LinkError(409, 'Get this PC ready first'));
    return this.looking ??= (async () => {
      const d = this.core.door.status(), ports = [...new Set([47800, d.port])];
      this.emit('change');
      try {
        let places: { address: string; port: number }[], words = '';
        const kind = this.core.door.nets().find(a => a.address === d.address)?.kind;
        if (this.near) places = this.near();
        else if (kind === 'tailscale') {
          const peers = await this.tail();
          const on = (peers ?? []).filter(p => p.online);
          places = on.flatMap(p => ports.map(port => ({ address: p.address, port })));
          words = peers === null ? 'Atlas could not ask Tailscale which PCs are there. Type the address of the other PC below.'
            : !peers.length ? 'Tailscale on this PC knows no other PC. On the other PC, sign in to Tailscale with the same account, or use your home network on both PCs instead.'
            : !on.length ? 'Your other PCs on Tailscale are all off, or Tailscale is not running there.' : '';
        } else {
          const base = d.address.split('.').slice(0, 3).join('.');
          places = Array.from({ length: 254 }, (_, i) => `${base}.${i + 1}`).filter(a => a !== d.address).flatMap(address => ports.map(port => ({ address, port })));
        }
        await this.core.safety.allowUrl(d.link);
        const got: Found[] = []; let next = 0;
        await Promise.all(Array.from({ length: 64 }, async () => {
          while (next < places.length) {
            const p = places[next++];
            if (await knock(p.address, p.port) !== 'open') continue;
            const f = await this.meet(p.address, p.port);
            if (f.state !== 'silent') got.push(f);
          }
        }));
        this.found = got.sort((a, b) => a.address.localeCompare(b.address, 'en', { numeric: true }));
        this.foundWords = got.length ? '' : words || 'No other PC with Atlas answered on this network.';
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
    if (k === 'refused') return `A PC is there (${ip}), but Atlas is not open for other PCs on it. On that PC, open Atlas, go to People, then Pool, and press "Get this PC ready". If it is ready there, compare the address it shows with this one.`;
    if (k === 'open') return `Something answers at ${ip}, but it is not Atlas, or not at that number after the colon. Compare the address with the one the other PC shows.`;
    if (!isTail(ip) && ip !== '127.0.0.1' && !nets.some(a => !a.inside && a.address.split('.').slice(0, 3).join('.') === ip.split('.').slice(0, 3).join('.'))) {
      const own = nets.filter(a => !a.inside).map(a => a.address).join(' and ');
      return `This PC is on another network${own ? ` (${own})` : ''} than ${ip}. Connect both PCs to the same home network, and not to its guest Wi-Fi, or use Tailscale on both.`;
    }
    return `Nothing came back from ${ip}. Check that the other PC is on and awake, and that its address is still the one it shows. If it is, its firewall is probably keeping this PC out: on that PC, the Pool tab says how to let Atlas through.`;
  }

  // ---------- this PC asks

  async ask(b: { address?: unknown }) {
    if (!this.ready()) throw new LinkError(409, 'Get this PC ready first');
    if (this.out && ['waiting', 'yes', 'linking'].includes(this.out.state)) throw new LinkError(409, `This PC is already asking ${this.out.name}. Stop that first.`);
    const text = typeof b?.address === 'string' ? b.address.trim() : '';
    const link = peerLink(/^[\d.]+$/.test(text) ? `http://${text}:47800/` : /^[\d.]+:\d+$/.test(text) ? `http://${text}/` : text);
    const own = this.core.door.status();
    if (link === own.link) throw new LinkError(400, 'That is the address of this PC itself');
    await this.core.safety.allowUrl(link);
    if (await this.core.pool.standing(link) === 'good') throw new LinkError(409, `${this.core.pool.named(link)} is already in your pool`);
    const there = await this.meet(host(link), Number(new URL(link).port));
    if (there.state === 'silent') throw new LinkError(502, await this.why(link));
    if (there.state === 'old') throw new LinkError(409, 'Atlas on that PC is too old to be asked. Update Atlas there, or link with a code (below).');
    if (there.state === 'closed') throw new LinkError(409, 'Atlas is on that PC, but it is not taking requests to link. On that PC, go to People, then Pool, and press "Get this PC ready".');
    const { own: priv, pub } = newPair(), nonce = crypto.randomBytes(16).toString('hex'), id = crypto.randomBytes(16).toString('hex'), name = clean(this.core.rigName, 40) || 'Another PC';
    const one = await this.post(link, 'ask', { v: VERSION, id, name, link: own.link, commit: sha(pub, nonce) });
    if (!HEX(88).test(one?.pub) || !HEX(32).test(one?.nonce)) throw new LinkError(502, 'That PC did not answer like Atlas');
    const theirs = clean(one.name, 40) || 'The other PC';
    const secret = agree(priv, one.pub, [id, name, own.link, theirs, link, pub, nonce, one.pub, one.nonce]);
    await this.post(link, 'show', { id, pub, nonce });
    const out: Out = this.out = { id, name: theirs, link, at: Date.now(), secret, state: 'waiting', back: 'waiting', checked: false, mine: false, stop: new AbortController() };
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
      : b?.why === 'path' ? 'The other PC sees this PC at a different address than the one it is open on. Choose the same network on both PCs (home network on both, or Tailscale on both).'
      : 'That PC did not take the question. Try again.');
  }
  private async follow(o: Out) {
    let misses = 0;
    while (this.out === o && (o.state === 'waiting' || o.state === 'yes')) {
      await new Promise(r => setTimeout(r, 700));
      if (this.out !== o || o.stop.signal.aborted || o.state === 'linking') return;
      if (Date.now() - o.at > ASK_MS + 15_000) { o.state = 'over'; this.emit('change'); return; }
      if (o.state === 'yes') continue;            // the last word is with the owner here
      try {
        const v = await this.post(o.link, 'wait', { id: o.id, proof: proof(o.secret.key, o.id, 'wait') });
        misses = 0;
        if (o.state !== 'waiting' || o.stop.signal.aborted) return;
        const was = o.state + o.back;
        if (['ok', 'refused', 'silent'].includes(v?.back)) o.back = v.back;
        if (v?.state === 'yes' && typeof v.box === 'string') { o.code = unlock(o.secret.key, v.box); o.state = 'yes'; if (o.checked) return void this.finish(o); }
        else if (v?.state === 'no') o.state = 'no';
        else if (v?.state !== 'waiting') o.state = 'over';
        if (o.state + o.back !== was) this.emit('change');
      } catch { if (++misses >= 5) { o.state = 'failed'; o.words = await this.why(o.link); this.emit('change'); } }
    }
  }
  /** The owner here has seen the same number on the other PC. With the yes from there, the PCs are linked now. */
  async confirm(b: { mine?: unknown }) {
    const o = this.out; if (!o || (o.state !== 'waiting' && o.state !== 'yes')) throw new LinkError(409, 'That question is no longer open. Ask again.');
    if (b?.mine !== undefined && typeof b.mine !== 'boolean') throw new LinkError(400, 'Yes or no is needed');
    o.checked = true; o.mine = b?.mine === true;
    if (o.state === 'yes') await this.finish(o); else this.emit('change');
    return this.view();
  }
  private async finish(o: Out) {
    o.state = 'linking'; this.emit('change');
    const { pool } = this.core;
    try {
      if (await pool.standing(o.link) === 'dead') await pool.remove(pool.idOf(o.link)!);
      const made = await pool.add({ name: this.freeName(o.name), link: o.link, code: o.code, both: true }, o.mine ? this.ownGroup() : undefined) as any;
      o.state = 'linked';
      o.words = made.bothWays ? `${made.name} and this PC are linked. Each can now use the other's models.`
        : `This PC can use ${made.name}, but ${made.name} cannot reach this PC. The firewall of this PC is probably keeping it out: let Atlas through, then ask again from ${made.name}.`;
      log('link', 'linked', { both: made.bothWays === true });
    } catch (e) { o.state = 'failed'; o.words = (e as Error).message; }
    o.code = undefined; this.found = this.found.map(f => (f.link === o.link && o.state === 'linked' ? { ...f, state: 'linked' } : f));
    this.emit('change');
  }
  private freeName(name: string) { const has = this.core.pool.names(); let n = name; for (let i = 2; has.includes(n); i++) n = `${name.slice(0, 36)} ${i}`; return n; }
  /** Stops asking, or puts the last result away. */
  async cancel() {
    const o = this.out; this.out = null;
    if (o) { o.stop.abort(); if (o.state === 'waiting' || o.state === 'yes') await this.post(o.link, 'cancel', { id: o.id, proof: proof(o.secret.key, o.id, 'cancel') }).catch(() => { /* it runs out there by itself */ }); }
    this.emit('change');
    return this.view();
  }

  // ---------- another PC asks: what the door hands on. Whoever sends this is a stranger until the owner says yes.

  hello() { const asks = this.asks() && this.core.pool.on(); return { app: APP_NAME, v: VERSION, asks, ...(asks ? { name: clean(this.core.rigName, 40) } : {}) }; }
  answer(what: string, b: any, address: string): unknown {
    const from = plainIp(address), now = Date.now();
    this.tidy();
    if (what === 'ask') {
      if (!this.asks() || !this.core.pool.on()) throw new LinkError(403, 'This PC takes no requests to link');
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
      this.ins.set(b.id, { id: b.id, from, name: clean(b.name, 40) || 'Another PC', link, commit: b.commit, own, pub, nonce, at: now, state: 'new', back: 'waiting' });
      return { v: VERSION, name: clean(this.core.rigName, 40) || 'The other PC', pub, nonce };
    }
    const q = this.ins.get(String(b?.id));
    if (!q || q.from !== from) throw new LinkError(404, 'That question is not known here');
    if (what === 'show') {
      if (q.state !== 'new' || !HEX(88).test(b.pub) || !HEX(32).test(b.nonce) || sha(b.pub, b.nonce) !== q.commit) { this.ins.delete(q.id); throw new LinkError(400, 'That is not a request to link'); }
      q.secret = agree(q.own, b.pub, [q.id, q.name, q.link, clean(this.core.rigName, 40) || 'The other PC', this.core.door.status().link, b.pub, b.nonce, q.pub, q.nonce]);
      q.state = 'waiting';
      void knock(from, Number(new URL(q.link).port), 2500).then(k => { q.back = k === 'open' ? 'ok' : k === 'refused' ? 'refused' : 'silent'; this.emit('change'); });
      log('link', 'another PC asks to be linked');
      this.emit('change');
      return { ok: true };
    }
    if (!q.secret || !same(b.proof, proof(q.secret.key, q.id, what))) throw new LinkError(403, 'Not allowed');
    if (what === 'wait') return { state: q.state, back: q.back, ...(q.state === 'yes' ? { box: lock(q.secret.key, q.code!) } : {}) };
    if (what === 'cancel') { this.over(q); return { ok: true }; }
    throw new LinkError(404, 'No such address');
  }
  /** The owner here says yes or no to a PC that asked. */
  decide(id: string, yes: unknown, mine: unknown) {
    if (typeof yes !== 'boolean' || (mine !== undefined && typeof mine !== 'boolean')) throw new LinkError(400, 'Yes or no is needed');
    const q = this.ins.get(id);
    this.tidy();
    if (!q || q.state !== 'waiting') throw new LinkError(404, 'That PC is no longer asking');
    if (!yes) { q.state = 'no'; this.noes.set(q.from, { n: (this.noes.get(q.from)?.n ?? 0) + 1, at: Date.now() }); }
    else {
      const { people } = this.core, code = people.newCode();
      people.invite({ name: q.name, pc: true, both: true, days: 1, groupId: mine === true ? this.ownGroup() : people.group('friends') ? 'friends' : people.groups()[0]?.id }, code);
      q.code = code; q.state = 'yes'; q.at = Date.now(); this.noes.delete(q.from);
      this.core.store.logChange('owner', `You accepted a link with another PC: ${q.name}`, null, null);
    }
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
  private over(q: In) { if (q.code && this.core.people.codeWaits(q.code)) this.core.people.dropCode(q.code); if (q.state !== 'linked' && q.state !== 'no') q.state = 'over'; q.code = undefined; this.emit('change'); }
  private tidy() {
    const now = Date.now();
    for (const q of this.ins.values()) {
      if (q.state === 'yes' && q.code && !this.core.people.codeWaits(q.code)) { q.state = 'linked'; q.code = undefined; q.at = now; this.emit('change'); }
      else if (now - q.at > (q.state === 'new' ? 20_000 : ASK_MS) && ['new', 'waiting', 'yes'].includes(q.state)) this.over(q);
      else if (now - q.at > 2 * ASK_MS) this.ins.delete(q.id);
    }
    for (const [k, v] of this.noes) if (now - v.at > QUIET_MS) this.noes.delete(k);
    for (const [k, v] of this.asked) if (v.every(t => now - t > 60_000)) this.asked.delete(k);
  }

  // ---------- for the screens

  /** The few facts every screen gets, so the question appears wherever the owner is. Never a secret. */
  brief() {
    const o = this.out;
    return { asks: [...this.ins.values()].filter(q => q.state === 'waiting').map(q => ({ id: q.id, name: q.name, address: q.from, number: q.secret!.number, back: q.back, until: q.at + ASK_MS })),
      out: o && { name: o.name, number: o.secret.number, state: o.state, back: o.back, checked: o.checked, words: o.words ?? '' }, looking: !!this.looking };
  }
  view() {
    const d = this.core.door.status();
    return { ...this.brief(), ready: this.ready(), mayAsk: this.asks(), name: clean(this.core.rigName, 40), address: d.open ? d.address : '', port: d.port, door: d.mode, problem: d.problem, reach: this.core.safety.reach(),
      nets: this.nets().map(a => ({ address: a.address, kind: a.kind, name: a.name, now: d.open && a.address === d.address })),
      found: this.found, foundWords: this.foundWords, lookedAt: this.lookedAt, wall: this.wall };
  }
}
