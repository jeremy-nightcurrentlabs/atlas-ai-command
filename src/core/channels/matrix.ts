// The Matrix channel: carries messages between Matrix rooms and Atlas. It speaks the Matrix
// client-server API directly; the encryption is done by the Matrix project's own library
// (see matrix-crypto.ts). What to do with a message is decided elsewhere (conversations.ts).
//
// Rules this file keeps:
//   - Atlas only ever uses a device it created itself. It never signs in as a device another
//     program uses: two programs on one encrypted device ruin that device's encryption.
//   - The password is used once, to create Atlas's own device, and is then removed from the file.
//     The password and the access token are never logged and never returned to anyone.
//   - Nothing is sent unencrypted into an encrypted room, and in an encrypted room only encrypted
//     messages are listened to.
//   - No message text is logged or stored.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Channel, ChannelStatus, Incoming, Mention, Reply } from './types.ts';
import { MatrixCrypto } from './matrix-crypto.ts';
import { escapeHtml, toHtml } from './html.ts';
import { writeFileAtomic } from '../paths.ts';
import { log } from '../log.ts';

export { toHtml };
export type MatrixReply = Reply & { notice(text: string): Promise<void> };

export type MatrixOpts = {
  dataDir: string;
  /** Is this Matrix name a person Atlas knows? Invitations from anyone else are declined. */
  knows(userId: string): boolean;
  /** When this gives a list with entries, Atlas uses only those rooms. */
  rooms?(): string[] | null | undefined;
  pollMs?: number;             // how long one wait for news lasts
  backoffMs?: number;          // the first wait after a failure (doubles each time, up to a minute)
  unreadableAfterMs?: number;  // how long to wait for a missing key before saying the message could not be read
};

/** A problem the owner has to do something about: waiting and trying again will not help. */
export class MatrixProblem extends Error {}
class HttpProblem extends Error { status: number; code: string; constructor(status: number, code: string) { super(`the chat server answered ${status}${code ? ' ' + code : ''}`); this.status = status; this.code = code; } }

type Details = { homeserver: string; userId: string; password?: string; deviceId?: string; accessToken?: string };
type Room = { id: string; loaded: boolean; encrypted: boolean; name?: string; members: Map<string, string>; sending: Promise<unknown> };

const C = '/_matrix/client/v3';
const enc = encodeURIComponent;
const DEVICE_NAME = 'Atlas AI Command';

export const matrixFile = (dataDir: string) => path.join(dataDir, 'matrix.json');

function textContent(text: string, msgtype: string): Record<string, unknown> {
  const html = toHtml(text);
  // The HTML form is added only when it says more than the plain words do.
  return html && html !== `<p>${escapeHtml(text)}</p>` ? { msgtype, body: text, format: 'org.matrix.custom.html', formatted_body: html } : { msgtype, body: text };
}

/** Calls people by name, so that their own program can tell them. Both the list and the link are part of the message, and so encrypted with it. */
export function withMention(text: string, m: Mention): Record<string, unknown> {
  const c = textContent(text, 'm.text'), ids = m.ids.filter(id => /^@[^\s:"<>]+:[^\s"<>]+$/.test(id)).slice(0, 5);
  if (ids[0] && m.name) { const html = String(c.formatted_body ?? toHtml(text)), name = escapeHtml(m.name), at = html.indexOf(name); if (at >= 0) Object.assign(c, { format: 'org.matrix.custom.html', formatted_body: `${html.slice(0, at)}<a href="https://matrix.to/#/${enc(ids[0])}">${name}</a>${html.slice(at + name.length)}` }); }
  return { ...c, 'm.mentions': { ...(ids.length ? { user_ids: ids } : {}), ...(m.room ? { room: true } : {}) } };
}

function pngSize(png: Buffer): { w?: number; h?: number } {
  return png.length > 24 && png.readUInt32BE(0) === 0x89504e47 ? { w: png.readUInt32BE(16), h: png.readUInt32BE(20) } : {};
}

export class MatrixChannel implements Channel {
  readonly id = 'matrix';
  readonly kind = 'matrix';
  private o: MatrixOpts;
  private state: ChannelStatus['state'] = 'off';
  private detail = 'Off';
  private d: Details | null = null;
  private e2e: MatrixCrypto | null = null;
  private e2eProblem = '';
  private ac: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private ready = false;
  private onMessage: ((msg: Incoming, reply: Reply) => void) | null = null;
  private rooms = new Map<string, Room>();
  private joined = new Set<string>();
  private everEncrypted = new Set<string>();     // once a room is encrypted it stays so, whatever the server says later
  private since = '';
  private savedSince = '';
  private displayName = '';
  private startedAt = 0;
  private skewMs = 0;                            // how far the server's clock is from this PC's
  private unreadable: { roomId: string; ev: any; at: number }[] = [];
  private unreadableTimer: NodeJS.Timeout | null = null;
  private toldUnreadable = new Map<string, number>();

  constructor(o: MatrixOpts) { this.o = o; }

  private get file() { return matrixFile(this.o.dataDir); }
  private get posFile() { return path.join(this.o.dataDir, 'matrix-sync.json'); }
  private storeDir(deviceId: string) { return path.join(this.o.dataDir, 'matrix-crypto', deviceId.replace(/[^A-Za-z0-9_-]/g, '_')); }

  status(): ChannelStatus {
    return { id: this.id, kind: this.kind, name: 'Matrix', state: this.state, detail: this.detail, rooms: this.joined.size, encrypted: !!this.e2e };
  }

  // ---------- starting and stopping

  async start(onMessage: (msg: Incoming, reply: Reply) => void): Promise<void> {
    if (this.ac) return;
    this.onMessage = onMessage;
    this.ac = new AbortController();
    this.startedAt = Date.now();
    this.ready = false;
    this.state = 'starting'; this.detail = 'Signing in';
    try { await this.prepare(); }
    catch (e) {
      if (e instanceof MatrixProblem) { await this.shut('problem', e.message); throw e; }
      // The server could not be reached: keep trying quietly.
      this.detail = 'The chat server cannot be reached right now. Atlas keeps trying.';
      log('matrix', 'could not start yet: ' + (e as Error).message.slice(0, 120));
    }
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    if (!this.ac) { this.state = 'off'; this.detail = 'Off'; return; }
    this.ac.abort();
    await this.loop?.catch(() => {});
    await this.shut('off', 'Off');
  }

  private async shut(state: ChannelStatus['state'], detail: string) {
    this.ac?.abort(); this.ac = null; this.loop = null; this.ready = false;
    if (this.unreadableTimer) { clearTimeout(this.unreadableTimer); this.unreadableTimer = null; }
    this.unreadable = [];
    const e2e = this.e2e; this.e2e = null;
    await e2e?.close().catch(() => {});
    this.rooms.clear();
    this.state = state; this.detail = detail;
  }

  /** Reads the owner's file, signs in if needed, and opens Atlas's own encryption store. */
  private async prepare() {
    const d = this.readDetails();
    this.d = d;
    if (this.e2e) { const old = this.e2e; this.e2e = null; await old.close(); }   // a second try: never two stores open at once
    let fresh = false;
    if (!d.accessToken) {
      if (!d.password) throw new MatrixProblem('The file matrix.json needs the password of the account you made for Atlas, so that Atlas can sign in once.');
      await this.findServer(d);
      let r: any;
      try {
        r = await this.http('POST', C + '/login', { type: 'm.login.password', identifier: { type: 'm.id.user', user: d.userId }, password: d.password, initial_device_display_name: DEVICE_NAME }, { noAuth: true });
      } catch (e) {
        if (e instanceof HttpProblem && (e.status === 403 || e.status === 401 || e.status === 400)) throw new MatrixProblem('The chat server did not accept that name and password. Check them in matrix.json and turn the channel on again.');
        throw e;
      }
      if (typeof r?.access_token !== 'string' || typeof r?.device_id !== 'string') throw new MatrixProblem('The chat server did not complete the sign-in. Check the homeserver address in matrix.json.');
      d.accessToken = r.access_token; d.deviceId = r.device_id;
      if (typeof r.user_id === 'string' && /^@[^\s:]+:\S+$/.test(r.user_id)) d.userId = r.user_id;
      fresh = true;
      // This device was made by Atlas, here, now: mark its store as Atlas's own before anything else.
      this.markOwn(d.deviceId!);
    }
    if (d.password !== undefined || fresh) {
      // The password has done its work. The file is rewritten without it.
      delete d.password;
      writeFileAtomic(this.file, JSON.stringify({ homeserver: d.homeserver, userId: d.userId, deviceId: d.deviceId, accessToken: d.accessToken }, null, 2) + '\n');
    }
    if (!d.deviceId) {
      const who = await this.http('GET', C + '/account/whoami');
      if (typeof who?.device_id !== 'string') throw new MatrixProblem('That sign-in has no device, so it cannot be used for encrypted rooms. Put the account\'s password in matrix.json instead and Atlas will make its own sign-in.');
      d.deviceId = who.device_id;
    }
    if (!this.isOwn(d.deviceId!)) {
      // A sign-in Atlas did not make. If that device already has encryption keys, another program
      // owns it, and using it here would break that program's encryption. Refuse.
      const q = await this.http('POST', C + '/keys/query', { device_keys: { [d.userId]: [] }, timeout: 10_000 });
      if (q?.device_keys?.[d.userId]?.[d.deviceId!]) {
        throw new MatrixProblem('This sign-in belongs to a device that already does encryption for another program, and two programs must never share one. Make a new sign-in for Atlas: in matrix.json, remove the accessToken and deviceId lines and put the password of Atlas\'s own account instead.');
      }
      this.markOwn(d.deviceId!);
    }
    try {
      this.e2e = await MatrixCrypto.open({ userId: d.userId, deviceId: d.deviceId!, dir: this.storeDir(d.deviceId!), http: (m, p, b) => this.http(m, C + p, b) });
      this.e2eProblem = '';
      await this.e2e.flush();                    // uploads this device's keys the first time
    } catch (e) {
      if (this.e2e) throw e;                      // the store opened but the server could not be reached: try again later
      this.e2eProblem = (e as Error).message;
      log('matrix', 'encryption is not available: ' + this.e2eProblem.slice(0, 160));
    }
    try { const p = await this.http('GET', `${C}/profile/${enc(d.userId)}/displayname`); if (typeof p?.displayname === 'string') this.displayName = p.displayname.trim(); } catch { /* the user id will do */ }
    const j = await this.http('GET', C + '/joined_rooms');
    this.joined = new Set(Array.isArray(j?.joined_rooms) ? j.joined_rooms.filter((x: unknown) => typeof x === 'string') : []);
    // Where the last run stopped listening, so nothing is missed and nothing is heard twice.
    this.since = ''; this.everEncrypted = new Set();
    try {
      const pos = JSON.parse(fs.readFileSync(this.posFile, 'utf8'));
      if (pos?.deviceId === d.deviceId && typeof pos.since === 'string') { this.since = pos.since; this.everEncrypted = new Set(Array.isArray(pos.encrypted) ? pos.encrypted : []); }
    } catch { /* first run */ }
    this.savedSince = this.since + '|' + this.everEncrypted.size;
    this.ready = true;
  }

  private readDetails(): Details {
    let j: any;
    try { j = JSON.parse(fs.readFileSync(this.file, 'utf8').replace(/^\uFEFF/, '')); }
    catch (e) {
      throw new MatrixProblem((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'The file matrix.json is not in the data folder yet.' : 'The file matrix.json could not be read. Check that it is written exactly as the instructions show, with all the quote marks and commas.');
    }
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined);
    const homeserver = str(j?.homeserver, 300), userId = str(j?.userId, 255);
    let url: URL | null = null;
    try { url = new URL(homeserver ?? ''); } catch { /* handled below */ }
    const local = !!url && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) || url.username || url.password) throw new MatrixProblem('In matrix.json, "homeserver" must be the address of the chat server, starting with https://');
    if (!userId || !/^@[^\s:]+:\S+$/.test(userId)) throw new MatrixProblem('In matrix.json, "userId" must be the full name of Atlas\'s account, like @atlas:example.org');
    return { homeserver: url.origin + url.pathname.replace(/\/+$/, ''), userId, password: typeof j.password === 'string' && j.password ? j.password : undefined,
      deviceId: str(j.deviceId, 255), accessToken: str(j.accessToken, 4096) };
  }

  /** Many servers publish the real address of their chat service under a well-known name. Looked up once, before the first sign-in. */
  private async findServer(d: Details) {
    try {
      const res = await fetch(d.homeserver + '/.well-known/matrix/client', { redirect: 'error', signal: AbortSignal.any([this.ac!.signal, AbortSignal.timeout(8000)]) });
      if (!res.ok) return;
      const base = (await res.json() as any)?.['m.homeserver']?.base_url;
      const u = typeof base === 'string' ? new URL(base) : null;
      if (u && u.protocol === 'https:' && !u.username && !u.password) d.homeserver = u.origin + u.pathname.replace(/\/+$/, '');
    } catch { /* no such page: the address is used as written */ }
  }

  private markerFile(deviceId: string) { return path.join(this.storeDir(deviceId), 'made-by-atlas.json'); }
  private isOwn(deviceId: string) { return fs.existsSync(this.markerFile(deviceId)); }
  private markOwn(deviceId: string) {
    fs.mkdirSync(this.storeDir(deviceId), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.markerFile(deviceId), JSON.stringify({ deviceId, at: new Date().toISOString() }));
  }

  // ---------- talking to the server

  private wait(ms: number): Promise<void> {
    const signal = this.ac?.signal;
    return new Promise(res => {
      if (!signal || signal.aborted) return res();
      const t = setTimeout(() => { signal.removeEventListener('abort', done); res(); }, ms);
      const done = () => { clearTimeout(t); res(); };
      signal.addEventListener('abort', done, { once: true });
    });
  }

  private async http(method: string, p: string, body?: unknown, x: { noAuth?: boolean; timeoutMs?: number; once?: boolean; raw?: { data: Buffer; type: string } } = {}): Promise<any> {
    const d = this.d, ac = this.ac;
    if (!d || !ac) throw new Error('The channel is off');
    for (let attempt = 0; ; attempt++) {
      if (ac.signal.aborted) throw new Error('The channel is off');
      const headers: Record<string, string> = {};
      if (!x.noAuth) headers.Authorization = 'Bearer ' + d.accessToken;
      if (x.raw) headers['Content-Type'] = x.raw.type; else if (body !== undefined) headers['Content-Type'] = 'application/json';
      // A redirect is never followed: the sign-in must not be handed to another address.
      let res: Response;
      try {
        res = await fetch(d.homeserver + p, { method, headers, body: x.raw ? x.raw.data : body === undefined ? undefined : JSON.stringify(body), redirect: 'error',
          signal: AbortSignal.any([ac.signal, AbortSignal.timeout(x.timeoutMs ?? 30_000)]) });
      } catch (e) {
        // The line dropped: try twice more before giving up. (A message sent twice with the same number arrives once.)
        if (x.once || attempt >= 2 || ac.signal.aborted) throw e;
        await this.wait(500 * (attempt + 1));
        continue;
      }
      const date = Date.parse(res.headers.get('date') ?? '');
      if (Number.isFinite(date)) { const skew = Date.now() - date; this.skewMs = Math.abs(skew) > 5000 ? skew : 0; }
      let j: any = null;
      try { j = await res.json(); } catch { /* not JSON */ }
      if (res.status === 429 && attempt < 6) {
        // "Slow down": wait as long as the server asks, within reason.
        const asked = Number(j?.retry_after_ms) || Number(res.headers.get('retry-after')) * 1000 || 2000;
        await this.wait(Math.max(100, Math.min(60_000, asked)));
        continue;
      }
      if (!res.ok) throw new HttpProblem(res.status, typeof j?.errcode === 'string' ? j.errcode.slice(0, 40) : '');
      return j;
    }
  }

  // ---------- listening

  private async run() {
    const ac = this.ac!;
    let failures = 0;
    const first = this.o.backoffMs ?? 1000;
    while (!ac.signal.aborted) {
      try {
        if (!this.ready) await this.prepare();
        const initial = !this.since;
        const filter = enc(JSON.stringify({ presence: { not_types: ['*'] }, account_data: { not_types: ['*'] } }));
        const poll = this.o.pollMs ?? 30_000;
        const r = await this.http('GET', `${C}/sync?filter=${filter}&timeout=${initial ? 0 : poll}${initial ? '' : '&since=' + enc(this.since)}`, undefined, { timeoutMs: poll + 30_000, once: true });
        if (ac.signal.aborted) break;
        if (typeof r?.next_batch !== 'string') throw new Error('the chat server sent an answer that could not be understood');
        await this.take(r, initial);
        this.since = r.next_batch;
        this.savePosition();
        failures = 0;
        this.state = 'on';
        const n = this.joined.size;
        this.detail = `Signed in as ${this.d!.userId}, ${n} ${n === 1 ? 'room' : 'rooms'}.` + (this.e2e ? '' : ` Encrypted rooms cannot be used: ${this.e2eProblem || 'the encryption add-on is missing.'}`);
      } catch (e) {
        if (ac.signal.aborted) break;
        if (e instanceof MatrixProblem || (e instanceof HttpProblem && e.status === 401)) {
          const why = e instanceof MatrixProblem ? e.message : 'The chat server no longer accepts Atlas\'s sign-in. In matrix.json, remove the accessToken and deviceId lines, put the password of Atlas\'s account instead, and turn the channel on again.';
          log('matrix', 'stopped: ' + why.slice(0, 160));
          this.loop = null;
          await this.shut('problem', why);
          return;
        }
        failures++;
        if (failures >= 2) { this.state = 'problem'; this.detail = 'The chat server cannot be reached right now. Atlas keeps trying.'; }
        log('matrix', 'listening failed, trying again: ' + String((e as Error).message ?? e).slice(0, 120));
        await this.wait(Math.min(60_000, first * 2 ** Math.min(failures - 1, 8)));
      }
    }
  }

  private savePosition() {
    const key = this.since + '|' + this.everEncrypted.size;
    if (key === this.savedSince) return;
    this.savedSince = key;
    try { writeFileAtomic(this.posFile, JSON.stringify({ deviceId: this.d!.deviceId, since: this.since, encrypted: [...this.everEncrypted] })); }
    catch (e) { log('matrix', 'the listening position could not be saved: ' + (e as Error).message.slice(0, 120)); }
  }

  private allowed(roomId: string): boolean {
    const only = this.o.rooms?.();
    return !Array.isArray(only) || !only.length || only.includes(roomId);
  }

  private room(roomId: string): Room {
    let r = this.rooms.get(roomId);
    if (!r) { r = { id: roomId, loaded: false, encrypted: this.everEncrypted.has(roomId), members: new Map(), sending: Promise.resolve() }; this.rooms.set(roomId, r); }
    return r;
  }
  private applyState(r: Room, ev: any) {
    if (!ev || typeof ev.type !== 'string' || typeof ev.state_key !== 'string') return;
    if (ev.type === 'm.room.create') r.loaded = true;
    else if (ev.type === 'm.room.encryption') { r.encrypted = true; this.everEncrypted.add(r.id); }
    else if (ev.type === 'm.room.name') r.name = typeof ev.content?.name === 'string' ? ev.content.name.slice(0, 200) : undefined;
    else if (ev.type === 'm.room.member') { const m = ev.content?.membership; if (m === 'join' || m === 'invite') r.members.set(ev.state_key, m); else r.members.delete(ev.state_key); }
  }
  /** Makes sure the room's members and whether it is encrypted are known (after a restart the server does not repeat them). */
  private async ensureRoom(roomId: string): Promise<Room> {
    const r = this.room(roomId);
    if (r.loaded) return r;
    const state = await this.http('GET', `${C}/rooms/${enc(roomId)}/state`);
    if (!Array.isArray(state)) throw new Error('the room could not be looked up');
    r.members.clear();
    for (const ev of state) this.applyState(r, ev);
    r.loaded = true;
    return r;
  }

  /** One answer from the server: keys first, then invitations, then what was said. */
  private async take(r: any, initial: boolean) {
    const me = this.d!.userId;
    const toDevice = Array.isArray(r.to_device?.events) ? r.to_device.events : [];
    if (this.e2e) {
      await this.e2e.afterSync({ toDevice, changed: r.device_lists?.changed ?? [], left: r.device_lists?.left ?? [], oneTimeKeyCounts: r.device_one_time_keys_count ?? {}, fallbackKeyTypes: r.device_unused_fallback_key_types });
    }

    for (const [roomId, inv] of Object.entries<any>(r.rooms?.invite ?? {})) {
      const mine = (inv?.invite_state?.events ?? []).find((e: any) => e?.type === 'm.room.member' && e.state_key === me && e.content?.membership === 'invite');
      const from = typeof mine?.sender === 'string' ? mine.sender : '';
      // Atlas joins only when a person it knows invites it (and, if the owner listed rooms, only those).
      const ok = !!from && this.o.knows(from) && this.allowed(roomId);
      try {
        if (ok) { await this.http('POST', `${C}/join/${enc(roomId)}`, {}); this.joined.add(roomId); log('matrix', 'joined a room at the invitation of a known person'); }
        else { await this.http('POST', `${C}/rooms/${enc(roomId)}/leave`, {}); log('matrix', 'declined an invitation from someone Atlas does not know'); }
      } catch (e) { log('matrix', 'an invitation could not be answered: ' + (e as Error).message.slice(0, 120)); }
    }
    for (const roomId of Object.keys(r.rooms?.leave ?? {})) { this.rooms.delete(roomId); this.joined.delete(roomId); }

    const heard: { roomId: string; ev: any }[] = [];
    for (const [roomId, j] of Object.entries<any>(r.rooms?.join ?? {})) {
      this.joined.add(roomId);
      const room = this.room(roomId);
      const state = Array.isArray(j?.state?.events) ? j.state.events : [];
      if (state.some((e: any) => e?.type === 'm.room.create')) room.members.clear();     // the whole state follows
      for (const ev of state) this.applyState(room, ev);
      for (const ev of Array.isArray(j?.timeline?.events) ? j.timeline.events : []) {
        if (typeof ev?.state_key === 'string') this.applyState(room, ev);
        else if (!initial) heard.push({ roomId, ev });   // the very first listen only learns the rooms: old messages are not answered
      }
    }

    // A key that arrived just now may open a message that could not be read a moment ago.
    if (this.e2e && toDevice.length && this.unreadable.length) {
      const again = this.unreadable; this.unreadable = [];
      for (const u of again) await this.hear(u.roomId, u.ev, u.at);
    }
    for (const h of heard) {
      try { await this.hear(h.roomId, h.ev); }
      catch (e) { log('matrix', 'a message could not be taken in: ' + String((e as Error).message ?? e).slice(0, 120)); }
    }
    // Send what the encryption needs sent: fresh one-time keys, questions about new devices, answers to key requests.
    if (this.e2e) await this.e2e.flush().catch(e => log('matrix', 'encryption upkeep failed: ' + (e as Error).message.slice(0, 120)));
  }

  /** One event from a room's timeline. */
  private async hear(roomId: string, ev: any, firstSeen?: number) {
    const me = this.d!.userId;
    if (!ev || typeof ev.sender !== 'string' || typeof ev.event_id !== 'string' || ev.sender === me || !this.allowed(roomId)) return;
    let type: unknown = ev.type, content: any = ev.content;
    if (type !== 'm.room.message' && type !== 'm.room.encrypted') return;
    // Anything sent before this run began listening is old: it is never answered, also not after being off for a while.
    const at = (typeof ev.origin_server_ts === 'number' ? ev.origin_server_ts : Date.now()) + this.skewMs;
    if (at < this.startedAt) return;
    const room = await this.ensureRoom(roomId);
    if (type === 'm.room.encrypted') {
      if (!room.encrypted) { room.encrypted = true; this.everEncrypted.add(roomId); }
      if (!this.e2e) return;
      const d = await this.e2e.decrypt(ev, roomId);
      if (!d) {
        // The key may still be on its way. Keep the event a short while and try again when keys arrive.
        if (this.unreadable.length < 50) this.unreadable.push({ roomId, ev, at: firstSeen ?? Date.now() });
        this.watchUnreadable();
        return;
      }
      type = d.type; content = d.content;
    } else if (room.encrypted) {
      return;                                    // an unencrypted message in an encrypted room is not trusted
    }
    if (type !== 'm.room.message' || !content || content.msgtype !== 'm.text' || typeof content.body !== 'string') return;   // also skips other programs' notices
    if (content['m.relates_to']?.rel_type === 'm.replace') return;                       // an edit of an earlier message is not a new request
    let text: string = content.body;
    if (content['m.relates_to']?.['m.in_reply_to']) text = text.replace(/^(?:> ?.*\n)+\n?/, '');   // the quoted message a reply carries
    text = text.slice(0, 20_000);
    const names = Array.isArray(content['m.mentions']?.user_ids) ? content['m.mentions'].user_ids : [];
    const lower = text.toLowerCase(), dn = this.displayName.toLowerCase();
    const named = dn.length >= 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${dn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(lower);
    const mentioned = names.includes(me) || lower.includes(me.toLowerCase()) || named || (typeof content.formatted_body === 'string' && content.formatted_body.includes(me));
    const joined = [...room.members.values()].filter(m => m === 'join').length;
    const msg: Incoming = { channel: 'matrix', room: roomId, roomName: room.name, from: ev.sender, text, direct: joined === 2, mentioned, id: ev.event_id, at, encrypted: room.encrypted === true };
    this.http('POST', `${C}/rooms/${enc(roomId)}/receipt/m.read/${enc(ev.event_id)}`, {}).catch(() => {});
    try { this.onMessage?.(msg, this.replyIn(roomId)); } catch (e) { log('matrix', 'a message could not be handed on: ' + String((e as Error).message ?? e).slice(0, 120)); }
  }

  private watchUnreadable() {
    if (this.unreadableTimer || !this.ac) return;
    const after = this.o.unreadableAfterMs ?? 10_000;
    this.unreadableTimer = setTimeout(() => {
      this.unreadableTimer = null;
      const now = Date.now();
      const late = this.unreadable.filter(u => now - u.at >= after);
      this.unreadable = this.unreadable.filter(u => now - u.at < after);
      for (const u of late) {
        // Say so once in a while, only to people Atlas knows, and never about messages from before this run.
        if (!this.o.knows(u.ev.sender)) continue;
        if (now - (this.toldUnreadable.get(u.roomId) ?? 0) < 10 * 60_000) continue;
        this.toldUnreadable.set(u.roomId, now);
        this.sendText(u.roomId, 'I could not read a message here: its encryption key did not reach me. Please send it again.', 'm.notice').catch(() => {});
      }
      if (this.unreadable.length) this.watchUnreadable();
    }, after + 50);
    this.unreadableTimer.unref();
  }

  // ---------- speaking

  private send(roomId: string, type: string, content: Record<string, unknown>): Promise<string> {
    const room = this.room(roomId);
    // One message at a time per room, so parts of a long answer arrive in order.
    const p = room.sending.then(async () => {
      const r = await this.ensureRoom(roomId);
      let t = type, body = content;
      if (r.encrypted) {
        if (!this.e2e) throw new Error('This room is encrypted and encryption is not available, so nothing was sent.');
        body = await this.e2e.encrypt(roomId, type, content, [...r.members.keys()]);
        t = 'm.room.encrypted';
      }
      const res = await this.http('PUT', `${C}/rooms/${enc(roomId)}/send/${enc(t)}/${enc('atlas' + crypto.randomBytes(12).toString('hex'))}`, body);
      return typeof res?.event_id === 'string' ? res.event_id : '';
    });
    room.sending = p.catch(() => {});
    return p;
  }
  private sendText(roomId: string, text: string, msgtype = 'm.text') { return this.send(roomId, 'm.room.message', textContent(text, msgtype)); }

  private async sendPicture(roomId: string, png: Buffer, caption: string) {
    const room = await this.ensureRoom(roomId);
    const { w, h } = pngSize(png);
    const info = { mimetype: 'image/png', size: png.length, ...(w && h ? { w, h } : {}) };
    const content: Record<string, unknown> = { msgtype: 'm.image', body: caption || 'picture.png', filename: 'picture.png', info };
    const upload = (data: Buffer, type: string) => this.http('POST', '/_matrix/media/v3/upload?filename=picture.png', undefined, { raw: { data, type }, timeoutMs: 120_000 });
    if (room.encrypted) {
      // In an encrypted room the picture itself is encrypted before it is uploaded.
      if (!this.e2e) throw new Error('This room is encrypted and encryption is not available, so nothing was sent.');
      const sealed = this.e2e.encryptFile(png);
      const up = await upload(sealed.data, 'application/octet-stream');
      if (typeof up?.content_uri !== 'string') throw new Error('the picture could not be uploaded');
      content.file = { ...sealed.file, url: up.content_uri };
    } else {
      const up = await upload(png, 'image/png');
      if (typeof up?.content_uri !== 'string') throw new Error('the picture could not be uploaded');
      content.url = up.content_uri;
    }
    await this.send(roomId, 'm.room.message', content);
  }

  /** Any other file. In an encrypted room it is encrypted before it is uploaded, and the server does not learn its name either. */
  private async sendFile(roomId: string, f: { name: string; type: string; data: Buffer }) {
    const room = await this.ensureRoom(roomId);
    if (room.encrypted && !this.e2e) throw new Error('This room is encrypted and encryption is not available, so nothing was sent.');
    const content: Record<string, unknown> = { msgtype: 'm.file', body: f.name, filename: f.name, info: { mimetype: f.type, size: f.data.length } }, sealed = room.encrypted ? this.e2e!.encryptFile(f.data) : null;
    const up = await this.http('POST', `/_matrix/media/v3/upload${sealed ? '' : `?filename=${enc(f.name)}`}`, undefined, { raw: sealed ? { data: sealed.data, type: 'application/octet-stream' } : { data: f.data, type: f.type }, timeoutMs: 120_000 });
    if (typeof up?.content_uri !== 'string') throw new Error('the file could not be uploaded');
    if (sealed) content.file = { ...sealed.file, url: up.content_uri }; else content.url = up.content_uri;
    await this.send(roomId, 'm.room.message', content);
  }

  private replyIn(roomId: string): MatrixReply {
    let last = '';
    return {
      say: async (text, mention) => { last = mention ? await this.send(roomId, 'm.room.message', withMention(text, mention)) : await this.sendText(roomId, text); },
      members: () => { const r = this.rooms.get(roomId); return r?.loaded ? [...r.members].filter(([who, m]) => m === 'join' && who !== this.d?.userId).map(([who]) => who) : null; },
      notice: async text => { await this.sendText(roomId, text, 'm.notice'); },
      update: async text => {
        if (!last) { last = await this.sendText(roomId, text); return; }
        const fresh = textContent(text, 'm.text');
        await this.send(roomId, 'm.room.message', { ...fresh, body: '* ' + text, 'm.new_content': fresh, 'm.relates_to': { rel_type: 'm.replace', event_id: last } });
      },
      typing: async on => { await this.http('PUT', `${C}/rooms/${enc(roomId)}/typing/${enc(this.d!.userId)}`, on ? { typing: true, timeout: 30_000 } : { typing: false }, { timeoutMs: 10_000 }); },
      picture: (png, caption) => this.sendPicture(roomId, png, caption),
      file: f => this.sendFile(roomId, f),
    };
  }

  /** Is this an encrypted room with nobody in it, or invited to it, but Atlas and one person who fits? Asked anew each time: people come and go. */
  async private(roomId: string, fits: (user: string) => boolean): Promise<boolean> {
    if (!this.ac || !this.ready || !this.joined.has(roomId) || !this.allowed(roomId)) return false;
    try { const r = await this.ensureRoom(roomId), others = [...r.members].filter(([who]) => who !== this.d?.userId); return r.encrypted && others.length === 1 && others[0][1] === 'join' && fits(others[0][0]); } catch { return false; }
  }

  /** The rooms Atlas is in and may use, for a list to choose from. Names that are not known yet are looked up. */
  known(): { room: string; name: string; shared: boolean }[] {
    if (!this.ac || !this.ready) return [];
    return [...this.joined].filter(id => this.allowed(id)).map(id => {
      const r = this.room(id), people = [...r.members].filter(([who, m]) => m === 'join' && who !== this.d?.userId).map(([who]) => who);
      if (!r.loaded) this.ensureRoom(id).catch(() => { /* the next look tries again */ });
      return { room: id, name: r.name || people.slice(0, 3).join(', ') || 'A chat room', shared: people.length > 1 };
    });
  }

  /** A way to speak into a room without an incoming message (reminders, pictures). null when Atlas is not in that room. */
  replyFor(room: string): MatrixReply | null {
    if (!this.ac || !this.ready || typeof room !== 'string' || room.length < 4) return null;
    // A room name may arrive cut short (jobs keep 80 characters): it still counts when it fits exactly one room.
    const fits = this.joined.has(room) ? [room] : [...this.joined].filter(id => id.startsWith(room));
    return fits.length === 1 && this.allowed(fits[0]) ? this.replyIn(fits[0]) : null;
  }
}
