// Stand-ins for Telegram's Bot API and for Discord (its https API and its Gateway), for tests. They listen on 127.0.0.1
// only, keep everything in memory and behave as the official documentation says: https://core.telegram.org/bots/api and
// https://docs.discord.com/developers. They know nobody real, and nothing leaves this PC.
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo, Socket } from 'node:net';

type Sent = { method: string; body: any; at: number };
const listen = async (server: http.Server) => { await new Promise<void>(r => { server.listen(0, '127.0.0.1', r); }); return `http://127.0.0.1:${(server.address() as AddressInfo).port}`; };
const shut = (server: http.Server) => new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); });
async function bodyOf(req: http.IncomingMessage): Promise<any> {
  const l: Buffer[] = []; for await (const c of req) l.push(c as Buffer);
  const type = String(req.headers['content-type'] ?? ''), data = Buffer.concat(l); if (!data.length) return {};
  if (!type.startsWith('multipart/')) return JSON.parse(data.toString('utf8'));
  const form = await new Response(data, { headers: { 'content-type': type } }).formData(), out: any = {};
  for (const [k, v] of form) out[k] = typeof v === 'string' ? (k === 'payload_json' ? JSON.parse(v) : v) : { file: v.name, type: v.type, data: Buffer.from(await v.arrayBuffer()) };
  return out;
}

export const BOT = { id: 700100200, username: 'atlas_test_home_bot' };
export async function startFakeTelegram(key: string) {
  let updates: any[] = [], n = 5000, m = 10, waiter: (() => void) | null = null, polling: (() => void) | null = null;
  const t = { sent: [] as Sent[], polls: [] as any[], paths: [] as string[], key, hook: '', seesAll: false, base: '',
    /** Answers that are given instead of the real one, once each: by method. */
    once: [] as { method: string; status: number; body?: any; drop?: boolean }[],
    said: () => t.sent.filter(s => s.method === 'sendMessage').map(s => String(s.body.text)),
    /** Something new for the bot. id: its place in the line, when it should not simply be the next one. */
    push: (u: any, id = ++n) => { updates.push({ update_id: id, ...u }); n = Math.max(n, id); waiter?.(); return id; },
    message: (from: number, text: string | undefined, o: any = {}) => { const { chat, ...rest } = o; const msg = { message_id: ++m, date: Math.floor(Date.now() / 1000), from: { id: from, is_bot: false, first_name: 'Name' + from }, chat: chat ?? { id: from, type: 'private', first_name: 'Name' + from }, ...(text === undefined ? {} : { text }), ...rest }; t.push({ message: msg }); return msg; },
    waiting: () => updates.length, close: () => { waiter?.(); return shut(server); } };
  const server = http.createServer((req, res) => { (async () => {
    t.paths.push(req.url!); const p = /^\/bot([^/]+)\/(\w+)$/.exec(req.url!), body = await bodyOf(req);
    const say = (status: number, j: any) => { if (res.destroyed) return; res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(j)); }, no = (code: number, description: string, parameters?: any) => say(code, { ok: false, error_code: code, description, ...(parameters ? { parameters } : {}) }), ok = (result: any) => say(200, { ok: true, result });
    if (!p) return no(404, 'Not Found');
    if (p[1] !== t.key) return no(401, 'Unauthorized');
    const method = p[2], i = t.once.findIndex(x => x.method === method);
    if (i >= 0) { const [x] = t.once.splice(i, 1); if (x.drop) { req.socket.destroy(); return; } if (x.status === 302) { res.writeHead(302, { Location: x.body }); res.end(); return; } return say(x.status, x.body ?? { ok: false, error_code: x.status, description: 'Error' }); }
    switch (method) {
      case 'getMe': return ok({ id: BOT.id, is_bot: true, first_name: 'Atlas', username: BOT.username, can_join_groups: true, can_read_all_group_messages: t.seesAll });
      case 'getWebhookInfo': return ok({ url: t.hook, has_custom_certificate: false, pending_update_count: updates.length });
      case 'getUpdates': {
        t.polls.push(body); polling?.();                              // one at a time: the line before this one is ended with 409
        if (body.offset) updates = updates.filter(u => u.update_id >= body.offset);
        const mine = () => updates.slice(0, body.limit ?? 100);
        if (!mine().length && body.timeout) await new Promise<void>(r => { const done = () => { clearTimeout(timer); waiter = null; polling = null; r(); }, timer = setTimeout(done, body.timeout * 1000); waiter = done; polling = () => { no(409, 'Conflict: terminated by other getUpdates request; make sure that only one bot instance is running'); done(); }; res.on('close', done); });
        return res.writableEnded ? undefined : ok(mine());
      }
      case 'sendMessage': if (typeof body.text !== 'string' || !body.text.length) return no(400, 'Bad Request: message text is empty'); if (body.text.replace(/<[^>]*>/g, '').replace(/&\w+;/g, '&').length > 4096) return no(400, 'Bad Request: message is too long');
      // falls through
      case 'sendPhoto': case 'sendDocument': case 'sendChatAction': case 'leaveChat': t.sent.push({ method, body, at: Date.now() }); return ok(method === 'sendChatAction' || method === 'leaveChat' ? true : { message_id: ++m });
      default: return no(404, 'Not Found: method not found');
    }
  })().catch(() => { res.destroy(); }); });
  t.base = await listen(server); return t;
}

/** The few lines of the WebSocket protocol that the stand-in needs: short text frames, a close with its number. */
class Line {
  open = true; heard: any[] = []; beats = 0; identified: any = null; resumed: any = null; mute = false;
  private had = Buffer.alloc(0); private s: Socket; private on: (l: Line, p: any) => void;
  constructor(s: Socket, on: (l: Line, p: any) => void) { this.s = s; this.on = on; s.on('data', d => { this.read(d as Buffer); }); s.on('close', () => { this.open = false; }); s.on('error', () => {}); }
  private frame(op: number, data: Buffer) { const n = data.length, head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65_536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127, 0, 0, 0, 0]), Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])]); if (!this.s.destroyed) this.s.write(Buffer.concat([head, data])); }
  say(p: any) { this.frame(1, Buffer.from(typeof p === 'string' ? p : JSON.stringify(p))); }
  end(code: number) { this.frame(8, Buffer.from([code >> 8, code & 255])); this.open = false; setTimeout(() => this.s.destroy(), 20); }
  cut() { this.open = false; this.s.destroy(); }
  private read(d: Buffer) {
    this.had = Buffer.concat([this.had, d]);
    for (;;) {
      if (this.had.length < 6) return; let n = this.had[1] & 127, at = 2; if (n === 126) { n = this.had.readUInt16BE(2); at = 4; }
      if (this.had.length < at + 4 + n) return;
      const mask = this.had.subarray(at, at + 4), body = Buffer.from(this.had.subarray(at + 4, at + 4 + n)).map((b, i) => b ^ mask[i % 4]), op = this.had[0] & 15; this.had = this.had.subarray(at + 4 + n);
      if (op === 8) { this.frame(8, Buffer.from(body)); this.open = false; this.s.end(); return; }
      if (op === 1) { const p = JSON.parse(Buffer.from(body).toString('utf8')); this.heard.push(p); this.on(this, p); }
    }
  }
}

export const ME = '900100200300400500', SERVER = '800100200300400500', GENERAL = '810100200300400500';
export async function startFakeDiscord(key: string, o: { beatMs?: number } = {}) {
  let seq = 0, count = 0n; const past: { s: number; p: any }[] = [];
  /** A number as Discord makes them: when it was made stands in it. */
  const flake = (at = Date.now()) => String((BigInt(at - 1_420_070_400_000) << 22n) + (count++ % 4096n));
  const t = { sent: [] as Sent[], lines: [] as Line[], key, content: true, base: '', url: '', resume: '', left: 1000, refuseResume: false, flake,
    once: [] as { path: RegExp; status: number; body?: any; drop?: boolean }[], heads: [] as http.IncomingHttpHeaders[],
    said: () => t.sent.filter(s => /\/messages$/.test(s.method)).map(s => String((s.body.payload_json ?? s.body).content)),
    line: () => t.lines.findLast(l => l.open),
    /** Something happened. It is kept, so that a line that comes back can hear what it missed. */
    event: (type: string, d: any) => { const p = { op: 0, t: type, s: ++seq, d }; past.push({ s: seq, p }); t.line()?.say(p); return p; },
    message: (from: string, content: string, more: any = {}) => { const { author, ...rest } = more, d = { id: flake(), channel_id: '7' + from.slice(1), type: 0, content, author: { id: from, username: 'name' + from.slice(-3), global_name: null, ...author }, mentions: [], mention_roles: [], mention_everyone: false, attachments: [], embeds: [], flags: 0, ...rest }; t.event('MESSAGE_CREATE', d); return d; },
    close: async () => { for (const l of t.lines) l.cut(); await shut(server); } };
  const nonces = new Map<string, any>();
  const server = http.createServer((req, res) => { (async () => {
    const path = req.url!.replace(/^\/api\/v10/, ''), body = await bodyOf(req), say = (status: number, j?: any) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(j === undefined ? '' : JSON.stringify(j)); };
    t.heads.push(req.headers); const i = t.once.findIndex(x => x.path.test(path)), x = i >= 0 ? t.once.splice(i, 1)[0] : null;
    const send = () => { const b = body.payload_json ?? body, had = b.enforce_nonce && nonces.get(b.nonce); if (had) return had; const made = { id: flake() }; if (b.nonce) nonces.set(b.nonce, made); t.sent.push({ method: path, body, at: Date.now() }); return made; };
    if (x?.drop) { if (/messages/.test(path)) send(); req.socket.destroy(); return; }          // it arrived, and the answer was lost
    if (x) return say(x.status, x.body ?? { message: 'Error', code: 0 });
    if (req.headers.authorization !== 'Bot ' + t.key) return say(401, { message: '401: Unauthorized', code: 0 });
    if (path === '/gateway/bot') return say(200, { url: t.url, shards: 1, session_start_limit: { total: 1000, remaining: t.left, reset_after: 60_000, max_concurrency: 1 } });
    if (path === '/users/@me') return say(200, { id: ME, username: 'Atlas Test', bot: true });
    if (/^\/channels\/\d+\/typing$/.test(path)) { t.sent.push({ method: path, body, at: Date.now() }); return say(204); }
    if (/^\/channels\/\d+\/messages$/.test(path)) { const b = body.payload_json ?? body; if (String(b.content ?? '').length > 2000) return say(400, { message: 'Invalid Form Body', code: 50_035 }); return say(200, send()); }
    return say(404, { message: '404: Not Found', code: 0 });
  })().catch(() => { res.destroy(); }); });
  server.on('upgrade', (req, socket) => {
    if (!/[?&]v=10&encoding=json/.test(req.url!)) { socket.destroy(); return; }
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')}\r\n\r\n`);
    const line = new Line(socket as Socket, (l, p) => {
      if (p.op === 1) { l.beats++; if (!l.mute) l.say({ op: 11 }); return; }
      if (p.op === 2) {
        l.identified = p.d; if (p.d.token !== t.key) return l.end(4004); if (p.d.intents & (1 << 15) && !t.content) return l.end(4014);
        l.say({ op: 0, t: 'READY', s: ++seq, d: { v: 10, user: { id: ME, username: 'Atlas Test', bot: true }, guilds: [{ id: SERVER, unavailable: true }], session_id: 'sess' + seq, resume_gateway_url: t.resume, application: { id: ME, flags: 0 } } });
        l.say({ op: 0, t: 'GUILD_CREATE', s: ++seq, d: { id: SERVER, name: 'Family', channels: [{ id: GENERAL, name: 'general', type: 0 }], threads: [] } }); return;
      }
      if (p.op === 6) {
        l.resumed = p.d; if (p.d.token !== t.key) return l.end(4004); if (t.refuseResume) { l.say({ op: 9, d: false }); return; }
        for (const x of past) if (x.s > (p.d.seq ?? 0)) l.say(x.p);
        l.say({ op: 0, t: 'RESUMED', s: ++seq, d: {} });
      }
    });
    t.lines.push(line); line.say({ op: 10, d: { heartbeat_interval: o.beatMs ?? 40_000 } });
  });
  const at = await listen(server); t.base = at + '/api/v10'; t.url = at.replace('http', 'ws') + '/'; t.resume = at.replace('http', 'ws') + '/again'; return t;
}
