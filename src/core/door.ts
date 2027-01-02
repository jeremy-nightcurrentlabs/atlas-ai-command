// The door: how people the owner invited reach this rig from their own devices.
//
// Atlas's own screens answer only on this PC. The door is a second, much smaller address that
// answers on ONE private network address the owner chooses (Tailscale by default), and offers
// invited people only their own requests: ask, draw, watch, stop. Nothing about settings, other
// people, files or the owner's work is reachable through it.
//
//   - Off until the owner turns it on.
//   - Never listens on every address, and never on a public internet address.
//   - Next to that one address for people there may be others, which offer far less:
//       'pcs': where PCs the owner linked reach this one. Only their sealed lines are taken; a browser gets nothing.
//       'ear': where a PC that is not linked yet may ask to be (link.ts). It can do nothing else there.
//   - Everyone signs in with their own key, made when they accept a one-time invitation.
//   - The owner's own phone is let in another way, and may see and answer more (phones.ts). Nobody else reaches that.
//   - Another PC in a pool always speaks to the door over a sealed line that Atlas encrypts itself
//     (sealed.ts), on any network. A person's browser cannot do that. Tailscale (and most VPNs) encrypt
//     everything between devices, which is why it is the recommended way. On a plain home network the
//     owner can turn on https with a certificate Atlas makes itself (door-cert.ts): plain requests of a
//     browser are then led there and get nothing else. Otherwise what a browser sends there is not encrypted.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { Core } from './core.ts';
import type { Person } from './people.ts';
import type { Phone, Phones } from './phones.ts';
import { deskTakes, Plain, Saved, Sent } from './phone-desk/desk.ts';
import { GAME_SPACE, STEP_SPACE, type Job } from './jobs.ts';
import { specsFrom, turnsFrom } from './hands.ts';
import { APP_NAME } from './app.ts';
import { modelLabel, runsOnInternet } from './brains/types.ts';
import { log } from './log.ts';
import { wordsForGuest } from './parts/handed.ts';
import { isEncrypted, isSealed, takeSealed } from './sealed.ts';
import { canSee, takePictures } from './shown.ts';
import { workWords } from './told.ts';
import { doorCert, type DoorCert } from './door-cert.ts';

export type DoorMode = 'off' | 'tailscale' | 'address';
export type NetAddress = { address: string; name: string; kind: 'tailscale' | 'vpn' | 'home'; words: string;
  /** A network that exists only inside this PC (for virtual machines and the like): no other PC can reach it. */
  inside?: boolean };
class DoorError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const PAGES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'member');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), payment=()', 'Cache-Control': 'no-store' };
/** The page of the owner's phone may ask for the microphone (ui/member/voice.js). Nobody else's page may, nor one from before somebody signed in: it is loaded anew then. */
const PAGE_HEADERS = { ...HEADERS, 'Permissions-Policy': HEADERS['Permissions-Policy'].replace('microphone=()', 'microphone=(self)') };
/** Files of the PC's own screens that the page uses too. They hold nothing private. */
const SHARED = new Set(['words.js', 'home-voice-say.js', 'home-voice-mic.js']);
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const DEFAULT_PORT = 47800;
const REQUEST_MS = 60_000;      // how long a request may take to come in whole
const FILE_MS = 30 * 60_000, QUIET_MS = 60_000;      // the same for a file from the owner's phone, and how long it may stand still, in either direction
const REST_MS = 20_000;
const DESK = '/api/owner/pc';
const CHAIN_ROUNDS = 60, CHAIN_MS = 60 * 60_000;      // how much work in rounds counts as one request of another PC

const inRange = (ip: string, base: string, bits: number) => {
  const n = (s: string) => s.split('.').reduce((a, b) => (a << 8) + Number(b), 0) >>> 0;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (n(ip) & mask) === (n(base) & mask);
};
const isPrivate = (ip: string) => inRange(ip, '10.0.0.0', 8) || inRange(ip, '172.16.0.0', 12) || inRange(ip, '192.168.0.0', 16);
// Tailscale addresses are in 100.64.0.0/10, but so are some phone and satellite networks: the adapter's name must fit too
// (macOS names it utunN). An adapter merely called Tailscale with some other address does not count.
const isTailscale = (ip: string, name: string) => inRange(ip, '100.64.0.0', 10) && /tailscale|^utun\d+$|^ts\d*$/i.test(name);

const isInside = (name: string) => /vethernet|\bwsl\b|hyper-?v|docker|^br-|^virbr|^veth|^lxc|^lxd|^podman|^cni|virtualbox|vboxnet|vmware|^vmnet|loopback/i.test(name);

/** This PC's private network addresses that the door could answer on. Public addresses are never offered. */
export function privateAddresses(nets: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): NetAddress[] {
  const out: NetAddress[] = [];
  for (const [name, list] of Object.entries(nets)) for (const a of list ?? []) {
    if (a.family !== 'IPv4' || a.internal) continue;
    if (isTailscale(a.address, name)) out.push({ address: a.address, name, kind: 'tailscale', words: 'Tailscale: private and encrypted between your devices and the people you share with' });
    else if (isPrivate(a.address) && /wireguard|^wg\d|zerotier|^zt|^tun\d|^tap\d|^utun|vpn|hamachi|nebula|netbird/i.test(name)) out.push({ address: a.address, name, kind: 'vpn', words: 'A VPN connection on this PC' });
    else if (isPrivate(a.address) && isInside(name)) out.push({ address: a.address, name, kind: 'home', inside: true, words: 'A network inside this PC only, for virtual machines: other PCs cannot reach it' });
    else if (isPrivate(a.address)) out.push({ address: a.address, name, kind: 'home', words: 'Your home network. PCs you link are always encrypted by Atlas. When you invite a person, Atlas offers to encrypt their browser too' });
  }
  const rank = { tailscale: 0, vpn: 1, home: 2 };
  return out.sort((x, y) => Number(!!x.inside) - Number(!!y.inside) || rank[x.kind] - rank[y.kind]);
}

type Hit = { n: number; at: number };
/** What an address offers. full: people and PCs; pcs: linked PCs only; ear: only the question whether two PCs may be linked. */
export type Level = 'full' | 'pcs' | 'ear';
const WIDTH: Record<Level, number> = { ear: 0, pcs: 1, full: 2 };
/** One address the door answers on. Every request knows the one it came in through. */
export type Opening = { address: string; port: number; level: Level; server: http.Server; drop: () => void;
  /** The certificate for browsers, where the owner turned encryption on for them. */
  cert: DoorCert | null };
const SETTLE_MS = 10 * 60_000;      // how long an address stays open for a PC that has said yes but has not come yet

/** Lets everything through, and calls out when nothing came for a while. size: how much there must be. */
function watched(from: Readable, still: () => void, size?: number): Transform {
  let last = Date.now(), got = 0;
  const look = setInterval(() => { if (Date.now() - last > QUIET_MS) { clearInterval(look); still(); } }, QUIET_MS / 6); look.unref();
  const t = new Transform({
    transform(x, _e, next) { last = Date.now(); got += x.length; next(null, x); },
    flush(next) { next(size !== undefined && got !== size ? new Error('The file changed') : null); },
  });
  for (const s of [from, t]) s.once('close', () => { clearInterval(look); });
  return t;
}

export class Door extends EventEmitter {
  private core: Core; nets: () => NetAddress[];
  private openings = new Map<string, Opening>(); private problem = '';
  private admitted = new Map<string, number>();                       // addresses opened for a PC that is being linked, and when
  /** Set by link.ts: may PCs that are not linked yet ask this one? */
  ear: () => boolean = () => false;
  private streams = new Map<http.ServerResponse, { who: string; mark: string; at: Opening; phone: boolean; brief: boolean }>();   // open event streams, whose they are, and a fingerprint of the key each one used
  private hits = new Map<string, Hit>();                              // requests per person per minute
  private retry: NodeJS.Timeout | null = null;
  private onPool: () => void;
  private onJob: (...a: any[]) => void; private onDelta: (...a: any[]) => void; private onReset: (...a: any[]) => void; private onFinished: (...a: any[]) => void; private onGone: (id: string) => void; private onDropped: (mark: string) => void;
  /** Tells the owner's phones that something changed. They then ask what. */
  tellPhones: () => void;
  constructor(core: Core, nets?: () => NetAddress[]) {
    super(); this.core = core; this.nets = nets ?? (() => privateAddresses());
    const mine = (job: Job) => job.space === GAME_SPACE ? [] : [...this.streams].filter(([, s]) => s.who === job.userId && !s.brief).map(([res]) => res);
    const send = (res: http.ServerResponse, event: string, data: unknown) => { try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* the stream closed */ } };
    this.tellPhones = () => { for (const [r, s] of this.streams) if (s.phone) send(r, 'owner', {}); };
    this.onJob = (job: Job) => { for (const r of mine(job)) send(r, 'job', this.view(job)); };
    this.onReset = (job: Job) => { for (const r of mine(job)) send(r, 'reset', { id: job.id }); };
    this.onDelta = (job: Job, text: string) => { for (const r of mine(job)) send(r, 'delta', { id: job.id, text }); };
    this.onFinished = (job: Job) => { for (const r of mine(job)) send(r, 'finished', this.view(job, true)); };
    this.onGone = (id: string) => { for (const [res, s] of this.streams) if (s.who === id) res.end(); void this.apply(); };
    let shared: boolean | null = null; this.onPool = () => { const on = core.pool.on(); if (on !== shared) { shared = on; void this.apply(); } };
    // Signing out on one device also ends the lines that device still has open.
    this.onDropped = (mark: string) => { for (const [res, s] of this.streams) if (mark && s.mark === mark) res.end(); };
  }

  // ---------- the owner's choices

  mode(): DoorMode { const m = this.core.store.getSetting<DoorMode>('door.mode', 'off'); return m === 'tailscale' || m === 'address' ? m : 'off'; }
  port(): number { const p = this.core.store.getSetting('door.port', DEFAULT_PORT); return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : DEFAULT_PORT; }
  /** The address the door should answer on for the current choice, or why there is none. */
  private wanted(): { address?: string; why?: string } {
    const all = this.nets(); const m = this.mode();
    if (m === 'off') return {};
    if (m === 'tailscale') {
      const t = all.find(a => a.kind === 'tailscale');
      return t ? { address: t.address } : { why: 'Tailscale is not running on this PC. Start Tailscale, and people can connect.' };
    }
    const want = this.core.store.getSetting('door.address', '');
    return all.some(a => a.address === want) ? { address: want } : { why: 'The network address you chose is not there right now. It may have changed: choose again.' };
  }
  async set(b: { mode?: unknown; address?: unknown; port?: unknown; encrypt?: unknown }) {
    if (b.encrypt !== undefined && typeof b.encrypt !== 'boolean') throw new DoorError(400, 'Yes or no is needed');
    if (b.port !== undefined) { if (!Number.isInteger(b.port) || (b.port as number) < 1024 || (b.port as number) > 65535) throw new DoorError(400, 'The port is a whole number from 1024 to 65535'); this.core.store.setSetting('door.port', b.port); }
    if (b.mode !== undefined) {
      if (b.mode !== 'off' && b.mode !== 'tailscale' && b.mode !== 'address') throw new DoorError(400, 'Choose off, Tailscale, or another private network');
      if (b.mode === 'address') {
        // Only an address that is on this PC right now and is private may be chosen. Never "every address".
        if (typeof b.address !== 'string' || !this.nets().some(a => a.address === b.address)) throw new DoorError(400, 'Choose one of this PC\'s private network addresses from the list');
        this.core.store.setSetting('door.address', b.address);
      }
      this.core.store.setSetting('door.mode', b.mode);
    }
    if (b.encrypt !== undefined) this.core.store.setSetting('door.encrypt', b.encrypt);
    await this.apply();
    return this.status();
  }
  /** Only a plain home network needs it: Tailscale and VPNs encrypt by themselves. An address nothing is known about counts as plain. */
  private certFor(address: string, nets: NetAddress[]): DoorCert | null {
    if (this.core.store.getSetting('door.encrypt', false) !== true || (nets.find(a => a.address === address)?.kind ?? 'home') !== 'home') return null;
    return doorCert(path.join(this.core.paths.root, 'door-cert.json'), address);
  }
  /**
   * The door for people, as the owner chose it. link: how other PCs name this one, always http. webLink: what a person opens.
   * encrypt: https for browsers is turned on (it is used on a home network only). guests, invited: whether there are people, not PCs, who use it or may. pcs: where linked PCs may come in besides.
   * asking: whether PCs that are not linked may ask.
   */
  status() {
    const m = this.mode(), all = [...this.openings.values()], main = all.find(o => o.level === 'full'), nets = this.nets(), { people } = this.core;
    const kind = nets.find(a => a.address === main?.address)?.kind ?? 'home';
    return { mode: m, port: this.port(), open: !!main, address: main?.address ?? '', link: main ? this.linkAt(main.address) : '', webLink: main ? `${main.cert ? 'https' : 'http'}://${main.address}:${main.port}/` : '', problem: m === 'off' ? '' : this.problem,
      pcs: all.filter(o => o.level === 'pcs').map(o => o.address), asking: all.length > 0 && this.ear(),
      addresses: nets, tailscale: nets.some(a => a.kind === 'tailscale'),
      encrypted: !!main && (kind !== 'home' || !!main.cert), encrypt: this.core.store.getSetting('door.encrypt', false) === true, plainNetwork: !!main && kind === 'home', fingerprint: main?.cert?.fingerprint ?? '',
      guests: people.list().some(p => p.role !== 'owner' && !p.pc), invited: people.invites().some(i => !i.pc) };
  }
  linkAt(address: string) { return `http://${address}:${this.port()}/`; }
  /** Does this PC answer on that address, for at least this much? */
  answers(address: string, level: Level = 'ear'): boolean { const o = this.openings.get(address); return !!o && WIDTH[o.level] >= WIDTH[level]; }

  // ---------- linked PCs: the address they reach this PC at stays open for them, whatever is chosen for people

  private also(): string[] { const l = this.core.store.getSetting<unknown>('door.also', []); return Array.isArray(l) ? l.filter(a => typeof a === 'string') : []; }
  /** Opens one of this PC's own private addresses for PCs that are linked, and for nobody else. */
  async admit(address: string) {
    if (!this.nets().some(a => a.address === address)) throw new DoorError(409, 'That network is not there any more');
    this.admitted.set(address, Date.now());
    if (!this.also().includes(address)) this.core.store.setSetting('door.also', [...this.also(), address]);
    await this.apply();
    if (!this.answers(address, 'pcs')) throw new DoorError(409, `This PC could not be opened for other PCs: another program may be using port ${this.port()}. You can choose another port on the People tab.`);
  }
  /** With no linked PC left, and none on its way, nothing stays open for them. */
  private forPcs(): string[] {
    const now = Date.now(); for (const [a, t] of this.admitted) if (now - t > SETTLE_MS) this.admitted.delete(a);
    let also = this.also(); if (!also.length) return [];
    const { people } = this.core;
    if (!people.list().some(p => p.pc) && !people.invites().some(i => i.pc)) { const keep = also.filter(a => this.admitted.has(a)); if (keep.length !== also.length) this.core.store.setSetting('door.also', keep); also = keep; }
    return this.core.pool.on() ? also : [];
  }

  // ---------- opening and closing

  async start() {
    this.core.jobs.on('job', this.onJob); this.core.jobs.on('delta', this.onDelta); this.core.jobs.on('reset', this.onReset); this.core.jobs.on('finished', this.onFinished);
    this.core.people.on('removed', this.onGone); this.core.people.on('revoked', this.onGone); this.core.people.on('dropped', this.onDropped); this.core.pool.addListener('change', this.onPool);
    await this.apply();
    // Tailscale may start after Atlas, and addresses change: look again now and then.
    this.retry = setInterval(() => { void this.apply(); }, 30_000); this.retry.unref();
  }
  async stop() {
    if (this.retry) clearInterval(this.retry);
    this.core.jobs.off('job', this.onJob); this.core.jobs.off('delta', this.onDelta); this.core.jobs.off('reset', this.onReset); this.core.jobs.off('finished', this.onFinished);
    this.core.people.off('removed', this.onGone); this.core.people.off('revoked', this.onGone); this.core.people.off('dropped', this.onDropped); this.core.pool.off('change', this.onPool);
    await this.applying;
    for (const o of [...this.openings.values()]) await this.close(o);
  }
  /** Closes one address, and ends every line that came in through it. */
  private async close(o: Opening) {
    this.openings.delete(o.address);
    for (const [res, s] of this.streams) if (s.at === o) { res.end(); this.streams.delete(res); }
    for (const [l, at] of this.lines) if (at === o) { l.destroy(); this.lines.delete(l); }
    o.drop();
    (o.server as any).closeAllConnections?.();
    await new Promise<void>(r => o.server.close(() => r()));
  }
  /** Makes what is listening match what the owner chose. */
  private applying: Promise<void> = Promise.resolve();
  apply(): Promise<void> { return this.applying = this.applying.then(() => this.applyNow()).catch(() => {}); }
  private async applyNow() {
    const nets = this.nets(), port = this.port(), before = this.shape(), had = this.problem;
    const want = new Map<string, Level>();
    if (this.ear()) for (const a of nets) if (!a.inside) want.set(a.address, 'ear');
    for (const a of this.forPcs()) if (nets.some(n => n.address === a)) want.set(a, 'pcs');
    const { address, why } = this.wanted();
    this.problem = why ?? '';
    let cert: DoorCert | null = null;
    // Without the certificate the owner asked for, the door for people stays shut. It never falls back to plain by itself.
    if (address) try { cert = this.certFor(address, nets); want.set(address, 'full'); } catch (e) { this.problem = 'The key for encryption could not be saved on this PC, so people cannot connect yet. Is the disk full?'; log('door', 'no certificate: ' + (e as Error).message); }
    // An address that may offer more than before just does. One that must offer less is closed first, with every line it has.
    for (const o of [...this.openings.values()]) { const w = want.get(o.address); if (!w || o.port !== port || WIDTH[w] < WIDTH[o.level]) await this.close(o); else o.level = w; }
    for (const o of this.openings.values()) this.certify(o, o.level === 'full' ? cert : null);
    for (const [a, level] of want) {
      if (this.openings.has(a)) continue;
      const words = await this.listen(a, port, level, level === 'full' ? cert : null);
      if (words && level === 'full') this.problem = words;
    }
    if (this.shape() !== before) log('door', 'changed', { open: [...this.openings.values()].map(o => `${o.address} ${o.level}`).join(', ') || 'nothing', port });
    if (this.shape() !== before || this.problem !== had) this.emit('change');
  }
  /** Between plain and encrypted, pages that are open begin anew. Lines of linked PCs are left alone. */
  private certify(o: Opening, cert: DoorCert | null) {
    if ((o.cert === null) !== (cert === null)) for (const [res, s] of this.streams) if (s.at === o) { res.end(); this.streams.delete(res); }
    o.cert = cert;
  }
  private shape() { return [...this.openings.values()].map(o => `${o.address}:${o.port} ${o.level}${o.cert ? ' https' : ''}`).sort().join(); }
  /** Starts answering on one address. Says what went wrong, if anything did. */
  private async listen(address: string, port: number, level: Level, cert: DoorCert | null): Promise<string> {
    const server = http.createServer((req, res) => { void this.handle(req, res, at); });
    server.headersTimeout = 15_000; server.requestTimeout = FILE_MS;      // most must be much faster (hurry)
    server.maxHeadersCount = 60;
    // The one request that becomes an open line: a PC that borrows this card (split.ts).
    server.on('upgrade', (req, sock, head) => { sock.on('error', () => sock.destroy()); if (!this.splitLine(req, sock, head, at)) sock.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); });
    // Other PCs in a pool come over a sealed line, on the same port. Its secret is one only they and this PC hold.
    const drop = takeSealed(server, id => (at.level === 'ear' ? null : this.core.people.lineSecret(id)), () => at.cert);
    const at: Opening = { address, port, level, server, drop, cert };
    try { await new Promise<void>((ok, no) => { server.once('error', no); server.listen(port, address, () => ok()); }); }
    catch (e) { return (e as any).code === 'EADDRINUSE' ? `Another program is already using port ${port}. Choose a different port.` : `Nobody can connect at ${address}.`; }
    server.on('error', () => { /* one connection that failed is not the end of the door */ });
    this.openings.set(address, at);
    return '';
  }

  // ---------- answering

  private view(job: Job, withText = false) {
    return { id: job.id, kind: job.kind, state: job.state, brainName: this.core.brains.get(job.awayId ?? '')?.pool?.name ?? job.brainName, createdAt: job.createdAt, result: job.result, detail: job.detail, refused: job.refused, thinking: job.thinking,
      tool: job.tool ? { title: job.tool.title } : undefined, progress: job.progress, wrote: job.wrote, picture: job.kind === 'image' && job.result === 'ok' ? `/api/pictures/${job.id}.png` : undefined,
      files: this.core.handed.list(job.id, job.userId), ...(job.userId === 'owner' && job.workspaceId ? { workspaceId: job.workspaceId } : {}),      // only the owner's phone gets to see work of the owner
      ...(withText ? { text: job.partial, tokensIn: job.tokensIn, tokensOut: job.tokensOut, ...(job.theirTools ? { toolCalls: job.handBack, handWhy: job.handWhy } : {}), vote: job.vote ?? null } : {}) };
  }
  private keyOf(req: http.IncomingMessage): string | undefined {
    const cookie = req.headers.cookie ?? '';
    return /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? /(?:^|;\s*)__Host-atlas_member=([\w-]+)/.exec(cookie)?.[1] ?? /(?:^|;\s*)atlas_member=([\w-]+)/.exec(cookie)?.[1];
  }
  private who(req: http.IncomingMessage): Person | null {
    const p = this.core.people.byKey(this.keyOf(req));
    return p && p.role !== 'owner' ? p : null;          // a person's key is never the owner's. The owner's phone has a key of another kind.
  }
  private get phones(): Phones | undefined { return this.core.parts.phones; }
  /** Can nobody on the way read this? An address nothing is known about counts as a plain home network. */
  private encrypted(req: http.IncomingMessage, at: Opening): boolean { return isEncrypted(req) || (this.nets().find(a => a.address === at.address)?.kind ?? 'home') !== 'home'; }
  /** The owner's own phone: only at the door for people, only encrypted, and never over the line of a linked PC. */
  private phone(req: http.IncomingMessage, at: Opening): Phone | null {
    return at.level === 'full' && !isSealed(req) && this.encrypted(req, at) ? this.phones?.byKey(this.keyOf(req)) ?? null : null;
  }
  /** Work in rounds that another PC does with this PC's model: one counted request, a limited number of rounds, a limited time. */
  private chains = new Map<string, { who: string; left: number; until: number }>();
  private chain(who: string, id: unknown): string | null {
    const now = Date.now();
    for (const [k, c] of this.chains) if (c.until < now || c.left < 1) this.chains.delete(k);
    return typeof id === 'string' && this.chains.get(id)?.who === who ? id : null;
  }
  /** Only once the request was really taken. A guest that begins very many loses its own oldest, never another guest's. */
  private linked(who: string, id: string | null): string {
    if (id) { this.chains.get(id)!.left--; return id; }
    const own = [...this.chains].filter(([, c]) => c.who === who); if (own.length >= 20) this.chains.delete(own[0][0]);
    const made = crypto.randomUUID(); this.chains.set(made, { who, left: CHAIN_ROUNDS, until: Date.now() + CHAIN_MS });
    return made;
  }
  private async body(req: http.IncomingMessage, most = 1_000_000): Promise<any> {
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new DoorError(415, 'Send JSON');
    const chunks: Buffer[] = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > most) throw new DoorError(413, 'That is too long'); chunks.push(c as Buffer); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new DoorError(400, 'Not valid JSON'); }
  }
  /** Every request but a file must be here within a minute. */
  private slow = new WeakMap<http.IncomingMessage, NodeJS.Timeout>();
  private hurry(req: http.IncomingMessage, res: http.ServerResponse) {
    const t = setTimeout(() => { if (!req.complete) req.destroy(); }, REQUEST_MS), done = () => { if (req.complete || req.destroyed) clearTimeout(t); };
    t.unref(); this.slow.set(req, t); req.once('close', done); res.once('close', done);
  }
  /**
   * The file that the owner's phone sends, as it comes in: nothing of it is kept here. Whoever reads it says when it is too much.
   * It is not the line itself, so that the phone can still be told what was wrong with it.
   */
  private file(req: http.IncomingMessage): Sent {
    if (req.headers['content-type'] !== 'application/octet-stream') throw new DoorError(415, 'Send the file itself');
    clearTimeout(this.slow.get(req)); this.slow.delete(req);
    const from = watched(req, () => req.destroy());
    req.once('close', () => { if (!req.complete) from.destroy(new Error('The connection broke off')); });
    from.on('error', () => { /* whoever reads it is told */ });
    req.pipe(from); return new Sent(from);
  }
  /** A file goes out as a download, whatever it is: a page in it must never open at the address of the door. */
  private async give(res: http.ServerResponse, f: Saved) {
    try {
      const name = encodeURIComponent(f.name.toWellFormed()).replaceAll(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/octet-stream', 'Content-Length': f.size, 'Content-Disposition': `attachment; filename*=UTF-8''${name}`, 'Content-Security-Policy': "sandbox; default-src 'none'", Connection: 'close' });
      // A file that became shorter meanwhile ends the line, so that nobody takes the part for the whole.
      await pipeline(f.from, watched(f.from, () => res.destroy(), f.size), res);
    } catch { f.from.destroy(); res.destroy(); }
  }
  private mine(p: Person, id: string): Job {
    const j = this.core.jobs.get(id);
    if (!j || j.userId !== p.id || j.space === GAME_SPACE) throw new DoorError(404, 'That request was not found');   // someone else's request looks the same as none
    return j;
  }

  /** Only over a sealed line, only a PC, and only for a loan that it was given. */
  private splitLine(req: http.IncomingMessage, sock: import('node:stream').Duplex, head: Buffer, at: Opening): boolean {
    if (at.level === 'ear' || req.method !== 'GET' || req.url !== '/api/split/line' || req.headers.upgrade !== 'atlas-split' || req.headers.host !== `${at.address}:${at.port}` || !isSealed(req)) return false;
    const me = this.who(req); if (!me?.pc || !this.core.split.line(me.id, req.headers['x-atlas-loan'], sock, head)) return false;
    this.lines.set(sock, at); sock.once('close', () => this.lines.delete(sock));
    return true;
  }
  private lines = new Map<import('node:stream').Duplex, Opening>();   // lines to a lent card, and the address each came in through

  private vouch(name: string, nonce: string, at: Opening) {
    const secret = /^[0-9a-f]{32}$/.test(name) && /^[0-9a-f]{64}$/.test(nonce) ? this.phones?.secret(name) ?? this.core.people.lineSecret(name) : null;
    if (!secret) throw new DoorError(404, 'No code like that is waiting');
    const certificate = at.cert ? new crypto.X509Certificate(at.cert.cert).raw.toString('hex') : '';      // empty: this PC says that it uses none here
    return { certificate, proof: crypto.createHmac('sha256', secret).update(`atlas door certificate\n${nonce}\n${at.address}:${at.port}\n${certificate}`).digest('hex') };
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse, at: Opening) {
    const json = (status: number, data: unknown, more: Record<string, string | string[]> = {}) => { if (!res.headersSent) res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json', ...more }); res.end(JSON.stringify(data)); };
    this.hurry(req, res);
    try {
      const own = `${at.address}:${at.port}`;
      // The address in the request must be the door's own: a web page elsewhere cannot aim a browser at it under another name.
      if (req.headers.host !== own) throw new DoorError(403, 'This address is not right');
      const web = isEncrypted(req) && !isSealed(req), here = `${web ? 'https' : 'http'}://${own}`;      // a browser on https
      const origin = req.headers.origin;
      if (origin && origin !== here) throw new DoorError(403, 'Not allowed from another site');
      // On https the sign-in is kept under a name that browsers never send in plain, and that a plain page cannot set.
      const cookie = (name: string, key: string) => `${name}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${key ? 180 * 86_400 : 0}`;
      const cookies = (key: string) => (web ? [cookie('__Host-atlas_member', key) + '; Secure', cookie('atlas_member', '')] : [cookie('atlas_member', key)]);
      const url = new URL(req.url ?? '/', `http://${own}`);
      const p = url.pathname; const method = req.method ?? 'GET';
      // A link in an email or a chat may open the pages (they hold nothing private). Everything else must come from the door's own pages.
      const followedLink = method === 'GET' && !p.startsWith('/api/') && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
      const site = req.headers['sec-fetch-site'];
      if (typeof site === 'string' && !['same-origin', 'none'].includes(site) && !followedLink) throw new DoorError(403, 'Not allowed from another site');
      if (!['GET', 'POST'].includes(method)) throw new DoorError(405, 'Not allowed');

      // ----- linking: another PC may see whether it can ask, ask, and wait for the owner's answer (see link.ts).
      if (p === '/api/link' && method === 'GET') return json(200, this.core.linking.hello());
      const ask = /^\/api\/link\/(ask|show|wait|cancel|undo)$/.exec(p);
      if (ask && method === 'POST') return json(200, this.core.linking.answer(ask[1], await this.body(req, 4000), req.socket.remoteAddress ?? '', `http://${own}/`));
      // Nothing else is offered on an address that is not the one for people, except to linked PCs over their sealed line.
      if (at.level !== 'full' && (at.level === 'ear' || !isSealed(req))) throw new DoorError(403, 'This address is only for PCs that are linked');

      // Which certificate is this PC's own? Asked in plain, before the phone app opens the page, and proven with the code that the
      // app was given. Whoever sits in between does not know the code, so they cannot make the app take another certificate.
      if (p === '/api/vouch' && method === 'GET') return json(200, this.vouch(url.searchParams.get('name') ?? '', url.searchParams.get('nonce') ?? '', at));
      // Where browsers are encrypted, a plain request is only led to the encrypted page. Not for good: the owner may turn it off again.
      if (at.cert && !isEncrypted(req)) {
        if (p === '/api/hello' && method === 'GET') return json(200, { app: APP_NAME, signedIn: false, encrypted: true, certificate: at.cert.fingerprint });
        if (method !== 'GET' || p.startsWith('/api/')) throw new DoorError(403, `This page is encrypted now. Open https://${own}/ instead.`);
        res.writeHead(302, { ...HEADERS, Location: `https://${own}/` });
        return void res.end();
      }

      // ----- pages (the same for everyone; they hold nothing private)
      if (!p.startsWith('/api/')) {
        if (method !== 'GET') throw new DoorError(405, 'Not allowed');
        const name = p === '/' ? 'index.html' : p.slice(1);
        // The page speaks the visitor's language with the same few lines of code as the owner's screens.
        const file = SHARED.has(name) ? path.join(PAGES, '..', name) : path.join(PAGES, name);
        if (!/^[\w.-]+$/.test(name) || (!SHARED.has(name) && !file.startsWith(PAGES + path.sep)) || !TYPES[path.extname(file)] || !fs.existsSync(file)) throw new DoorError(404, 'Not found');
        res.writeHead(200, { ...(name === 'index.html' && this.phone(req, at) ? PAGE_HEADERS : HEADERS), 'Content-Type': TYPES[path.extname(file)], 'Content-Security-Policy': CSP });
        return void res.end(fs.readFileSync(file));
      }

      // ----- joining with an invitation
      if (p === '/api/hello' && method === 'GET') { const phone = !!this.phone(req, at), known = phone || !!this.who(req);
        // Someone who joined before encryption was on brings the old cookie once. It is swapped for one that is never sent in plain.
        const old = web && known && !/(?:^|;\s*)__Host-atlas_member=/.test(req.headers.cookie ?? '') && !req.headers.authorization ? cookies(this.keyOf(req)!) : null;
        return json(200, { app: APP_NAME, ...(known ? { rig: this.core.rigName } : {}), signedIn: known, ...(phone ? { owner: true } : {}) }, old ? { 'Set-Cookie': old } : {}); }   // the PC's name is for people who were let in
      if (p === '/api/join' && method === 'POST') {
        const b = await this.body(req);
        if (at.level !== 'full' && b.pool !== true) throw new DoorError(403, 'This address is only for PCs that are linked');
        // Another PC joining for a pool says so. Only an invitation the owner made for a PC lets it in as one.
        const from = req.socket.remoteAddress ?? '';
        // The code the owner made for their own phone is typed in the same place.
        const phone = at.level === 'full' && !isSealed(req) && b.pool === undefined ? this.phones?.join(b.code, this.encrypted(req, at)) : null;
        if (phone) return json(200, { name: phone.name, owner: true }, { 'Set-Cookie': cookies(phone.key) });
        const { person, key, both } = await this.core.people.accept(b.code, typeof b.device === 'string' ? b.device.slice(0, 40) : 'a device', b.pool === true, from);
        log('door', 'someone joined', { group: person.groupId });
        // Both owners asked for both ways: this PC joins the other one in return, once it has its own key in hand.
        const mutual = both && person.pc && this.core.pool.canAddBack(b.back, from);
        // This PC may be let in there already, from an earlier link: then there is nothing to join.
        const already = mutual && await this.core.pool.standing(b.back.link) === 'good';
        if (mutual && !already) void this.core.pool.addBack(person.name, b.back, from);
        return json(200, { name: person.name, key, ...(b.back ? { both: mutual, ...(already ? { already } : {}) } : {}) }, { 'Set-Cookie': cookies(key) });
      }

      // ----- everything else needs the person's own key
      const phone = this.phone(req, at), me = phone ? this.core.people.get('owner') : this.who(req);
      if (!me) throw new DoorError(401, 'Sign in with your invitation first');
      if (at.level !== 'full' && !me.pc) throw new DoorError(403, 'This address is only for PCs that are linked');
      const hit = this.hits.get(phone?.id ?? me.id); const now = Date.now();
      if (!hit || now - hit.at > 60_000) this.hits.set(phone?.id ?? me.id, { n: 1, at: now });
      else if (++hit.n > 240) throw new DoorError(429, 'That is a lot of requests. Wait a minute.');
      const { jobs, brains, people } = this.core;
      if (/^\/api\/owner(\/|$)/.test(p)) {
        if (!phone) throw new DoorError(404, 'No such address');      // for everybody else this is not here at all
        const ticket = req.headers['x-atlas-unlock'], takes = method === 'POST' && p.startsWith(DESK + '/') ? deskTakes(p.slice(DESK.length)) : undefined;
        const out = await this.phones!.answer(method, p.slice('/api/owner'.length), async () => (takes === 'file' ? this.file(req) : this.body(req, takes)), phone, typeof ticket === 'string' ? ticket : undefined, url.searchParams);
        if (out instanceof Saved) return void await this.give(res, out);
        if (!(out instanceof Plain)) return json(200, out);
        res.writeHead(200, { ...HEADERS, 'Content-Type': out.type, 'Content-Length': out.bytes.length, 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'" });
        return void res.end(out.bytes);
      }
      // Besides that, the owner's phone can do what an invited person can: ask, draw, watch and stop.
      if (phone && !/^\/api\/(me|queue|chat|picture|events|sign-out|(jobs|pictures)\/.+)$/.test(p)) throw new DoorError(404, 'No such address');
      const space = phone ? 'phone' : 'door';
      // Only brains this person could really use: their group's choice, and never one that reaches the internet unless the owner shares it.
      const allowed = async () => { const out = []; for (const b of brains.list()) { if (!people.mayUse(me.id, b) || (phone && b.caps.video)) continue; try { await this.core.safety.allowPerson(me.id, b); out.push(b); } catch { /* not for them */ } } return out; };

      if (p === '/api/me' && method === 'GET') {
        const g = people.group(me.groupId); const full = people.list().find(x => x.id === me.id)!;
        return json(200, { name: me.name, rig: this.core.rigName, group: g?.name ?? '', dailyLimit: g?.dailyJobs ?? 0, today: full.today, pictures: g?.pictures ?? false,
          ...(phone ? { owner: true } : {}), taking: !!phone || this.core.store.getSetting('others.allowed', true) === true, rigState: this.core.ownerSwitch.state,
          sealed: isSealed(req),          // this request came over a line that Atlas encrypts itself
          // model: a short label for matching the same model on two PCs. here: it runs on this PC itself, not at another address.
          ...(me.pc && isSealed(req) ? { split: this.core.split.offerFor(me.id) } : {}),       // what this card could lend, where the owner allows it
          auto: !me.pc && this.core.mesh.can(me.id),
          brains: (await allowed()).map(b => ({ id: b.row.id, name: b.row.name, makes: b.caps.image ? 'pictures' : 'answers', ...(phone && canSee(b) ? { sees: true } : {}),
            // hands: a PC in a pool may have this brain ask for that PC's own tools. ctx: how much it can keep in mind.
            ...(me.pc && b.caps.text ? { hands: b.row.config.tools !== false, ctx: typeof b.row.config.ctx === 'number' ? b.row.config.ctx : b.managed ? 8192 : undefined } : {}), model: modelLabel(b.row), here: (b.managed || b.usesLocalGpu) && !runsOnInternet(b) })) });
      }
      if (p === '/api/queue' && method === 'GET') {
        const q = this.core.governor.snapshot().queue;
        // How much is running is told only to a guest that is a PC in a pool, which needs it to judge how busy this PC is.
        return json(200, { waiting: q.length, ...(me.pc ? { running: jobs.runningJobs().length } : {}), mine: [...jobs.live.values()].filter(j => j.userId === me.id && j.space !== GAME_SPACE).map(j => ({ ...this.view(j), place: q.findIndex((x: any) => x.id === j.id) + 1 })) });
      }
      // The mesh: another PC keeps a line open for news, and asks before it sends work.
      if (p === '/api/mesh' && method === 'GET') {
        if (!me.pc) throw new DoorError(403, 'This is for linked PCs');
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        if (!this.core.mesh.listen(res, me.id, people.mark(this.keyOf(req)), req.headers['x-atlas-node'])) res.end();
        return;
      }
      // Shared Model Split: this PC lends its card for a part of a model of theirs.
      const loan = /^\/api\/split\/(borrow|beat|return)$/.exec(p);
      if (loan && method === 'POST') {
        if (!me.pc || !isSealed(req)) throw new DoorError(403, 'This is for linked PCs');
        const b = await this.body(req), { split } = this.core;
        return json(200, loan[1] === 'borrow' ? await split.lend(me.id, b) : loan[1] === 'beat' ? split.beat(me.id, b.id) : await split.giveBack(me.id, b.id));
      }
      // A linked PC asks this one to share: the owner here answers on the screen (asks.ts).
      const share = /^\/api\/share\/(ask|see|end)$/.exec(p);
      if (share && method === 'POST') {
        if (!me.pc || !isSealed(req)) throw new DoorError(403, 'This is for linked PCs');
        return json(200, this.core.asks.answer(me.id, share[1], await this.body(req, 4000)));
      }
      if (p === '/api/mesh/offer' && method === 'POST') return json(200, this.core.mesh.offer(me.id, await this.body(req)));
      if (p === '/api/chat' && method === 'POST') {
        const b = await this.body(req, me.pc || phone ? 12_000_000 : undefined);      // pictures come along from the owner's phone only
        // The model thinks here, the work is done there: a PC in a pool sends along what its own Atlas can do for it.
        if (me.pc && Array.isArray(b.tools)) {
          const messages = turnsFrom(b.messages), brain = brains.get(String(b.brainId));
          if (!messages.some(m => m.role === 'user')) throw new DoorError(400, 'Nothing to answer');
          if (!brain) throw new DoorError(404, 'That brain does not exist');
          await this.core.safety.allowPerson(me.id, brain);
          const chain = this.chain(me.id, b.chain);
          const job = jobs.submitText({ userId: me.id, space: chain ? STEP_SPACE : 'door', step: !!chain, brainId: brain.row.id, messages, theirTools: specsFrom(b.tools) });
          const thread = this.linked(me.id, chain);
          this.core.mesh.arrived(me.id, b.hold);
          return json(200, { ...this.view(job), chain: thread });
        }
        if (!Array.isArray(b.messages) || !b.messages.length || b.messages.length > 100) throw new DoorError(400, 'Nothing to answer');
        const all = b.messages.map((m: any) => ({ role: m?.role === 'assistant' ? 'assistant' as const : 'user' as const, content: String(m?.content ?? '').slice(0, 100_000),
          ...(phone && m?.role !== 'assistant' && m?.images !== undefined ? { images: takePictures(m.images) } : {}),
          // What the answer read goes along with the owner's next question. An invited person gets no such thing: only the owner can say yes to what comes after words of strangers, so their lists and reminders would stop working.
          ...(phone && m?.role === 'assistant' && typeof m.job === 'string' && /^[\w-]{1,64}$/.test(m.job) ? { read: m.job } : {}) }));
        // A question with no words in it is refused. Earlier turns that are empty (an answer that was stopped before its first word) are left out.
        if (!all[all.length - 1].content.trim()) throw new DoorError(400, 'There is nothing to answer. Write something first.');
        const messages = all.filter((m: { content: string }) => m.content.trim());
        const folder = phone ? this.phones!.folder(b.workspaceId) : undefined;
        const words = folder ? workWords(this.core, { workspaceId: folder.id, space, messages }) : phone ? null : wordsForGuest(this.core, me.id); if (words) messages.unshift(words);
        const auto = b.brainId === 'auto' && !me.pc, brain = brains.get(String(b.brainId));
        if (!brain && !auto) throw new DoorError(404, 'That brain does not exist');
        if (brain) await this.core.safety.allowPerson(me.id, brain);
        const job = jobs.submitText({ userId: me.id, space, brainId: brain?.row.id ?? 'auto', messages, tools: true, ...(folder ? { workspaceId: folder.id, after: b.after } : {}), ...(phone && b.heard === true ? { heard: 'earlier' as const } : {}) });
        this.core.mesh.arrived(me.id, b.hold);
        return json(200, this.view(job));
      }
      if (p === '/api/picture' && method === 'POST') {
        const b = await this.body(req);
        if (typeof b.prompt !== 'string' || !b.prompt.trim()) throw new DoorError(400, 'Describe the picture');
        const brain = brains.get(String(b.brainId));
        if (!brain) throw new DoorError(404, 'That brain does not exist');
        const job = jobs.submitImage({ userId: me.id, space, brainId: brain.row.id, prompt: b.prompt, width: b.width, height: b.height });
        this.core.mesh.arrived(me.id, b.hold);
        return json(200, this.view(job));
      }
      let m = /^\/api\/jobs\/([\w-]{36})$/.exec(p);
      if (m && method === 'GET') return json(200, this.view(this.mine(me, m[1]), true));
      // Files a brain made for this person: always a download, also when the answer itself has left memory.
      m = /^\/api\/jobs\/([\w-]{36})\/files(?:\.zip|\/([0-9a-f]{16}))$/.exec(p);
      if (m && method === 'GET') return this.core.handed.send(res, HEADERS, me.id, m[1], m[2]);
      m = /^\/api\/jobs\/([\w-]{36})\/stop$/.exec(p);
      if (m && method === 'POST') { this.mine(me, m[1]); return json(200, { stopped: await jobs.stopJob(m[1]) }); }
      m = /^\/api\/jobs\/([\w-]{36})\/vote$/.exec(p);
      // People vote. What another PC counted arrives with its news instead.
      if (m && method === 'POST') { if (me.pc) throw new DoorError(403, 'Only people can vote'); const j = this.mine(me, m[1]); return json(200, { vote: j.vote = this.core.mesh.scores.vote(j.id, me.id, (await this.body(req)).up) }); }
      m = /^\/api\/pictures\/([\w-]{36})\.png$/.exec(p);
      if (m && method === 'GET') {
        const j = this.mine(me, m[1]);
        if (!j.pictureFile || !fs.existsSync(j.pictureFile)) throw new DoorError(404, 'That picture is not there any more');
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'image/png' });
        return void fs.createReadStream(j.pictureFile).pipe(res);
      }
      if (p === '/api/events' && method === 'GET') {
        if ([...this.streams.values()].filter(s => s.who === me.id && s.phone === !!phone).length >= 5) throw new DoorError(429, 'Too many open pages');
        res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        res.write(': connected\n\n');
        this.streams.set(res, { who: me.id, mark: people.mark(this.keyOf(req)), at, phone: !!phone, brief: !!phone && url.searchParams.get('only') === 'owner' });   // brief: for notifications, only that something changed
        const beat = setInterval(() => { try { res.write(': still here\n\n'); } catch { /* closed */ } }, 25_000);
        res.on('close', () => { clearInterval(beat); this.streams.delete(res); });
        return;
      }
      if (p === '/api/sign-out' && method === 'POST') {
        // Signing out really ends it: the key this device used is thrown away here, not only forgotten by the browser.
        if (phone) this.phones!.signOut(this.keyOf(req)); else people.dropKey(this.keyOf(req));
        return json(200, { ok: true }, { 'Set-Cookie': cookies('') });
      }
      throw new DoorError(404, 'No such address');
    } catch (e) {
      // The rest of a file that is not wanted runs out for a moment, because a phone hears the answer only when it has sent what it was sending.
      if (!req.complete && !req.destroyed && !this.slow.has(req)) {
        req.unpipe(); req.resume(); setTimeout(() => { if (!req.complete) req.destroy(); }, REST_MS).unref();
        // Windows throws the answer away when the line is closed on something unread. What is short has its moment to come in first.
        await new Promise<void>(r => { const t = setTimeout(r, 1000); req.once('close', () => { clearTimeout(t); r(); }); req.once('end', () => { clearTimeout(t); r(); }); });
      }
      const status = (e as any).status >= 400 && (e as any).status < 600 ? (e as any).status : 400;
      json(status, { error: status === 400 || (e as any).status ? String((e as Error).message).slice(0, 300) : 'Something went wrong', ...((e as any).refused ? { refused: (e as any).refused } : {}), ...((e as any).why === 'path' ? { why: 'path' } : {}) });
    }
  }
}

export const DOOR_HELP = {
  tailscale: [
    'Install Tailscale (tailscale.com) on this PC and sign in. It is free for personal use.',
    'In Tailscale, share this PC with each person: open the Tailscale admin page, choose this machine, press Share, and send them the link. They install Tailscale and accept.',
    'Here in Atlas, choose "From anywhere, with the free app Tailscale".',
    'Make an invitation for each person above and send them the link and the code. They open the link in a browser while Tailscale is on.',
  ],
  other: [
    'If you and the people you are sharing with are already on the same VPN or the same home network, choose "Only at home, or through your own VPN" and pick the address they can reach.',
    'Your linked PCs are always encrypted by Atlas itself, on any network. For a person who opens the link in a browser, a VPN does that. On a home network Atlas can do it: when you invite someone, press "Encrypt the link".',
    'Never forward this port on your router to the internet. Atlas will not listen on a public address.',
  ],
};
