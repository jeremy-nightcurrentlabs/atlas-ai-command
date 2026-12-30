// The Discord channel: Discord's own bot API (https://docs.discord.com/developers). What is written arrives over one open
// line, the "Gateway"; answers go out as ordinary https requests. Atlas calls Discord, never the other way round, so
// nothing on this PC is opened to the outside.
// What it shares with Telegram, and the rules about safety, are in apps.ts. What to do with a message is decided in conversations.ts.
import crypto from 'node:crypto';
import { APP_VERSION } from '../app.ts';
import { AppProblem, CALLED, ChatApp, NetProblem, NO_NET, oneName, pieces, type AppRoom, type Called } from './apps.ts';

export const DISCORD = 'https://discord.com/api/v10';
export const DISCORD_KEY = /^[A-Za-z0-9_-]{15,60}\.[A-Za-z0-9_-]{4,20}\.[A-Za-z0-9_-]{20,80}$/;
const REFUSED = 'Discord did not accept the token of the bot. In the Discord Developer Portal, open your app, then Bot, press "Reset Token", and paste the new token here.';
const LIMITED = 'It reads only messages that call it by name or answer it. To let it hear commands too, turn on Message Content in the Developer Portal under Bot, Privileged Gateway Intents, and turn Discord off and on here.';
/** What Atlas asks to hear: the names of servers and channels, messages in servers, messages to the bot alone, and what they say. */
const GUILDS = 1, GUILD_MESSAGES = 1 << 9, DIRECT_MESSAGES = 1 << 12, MESSAGE_CONTENT = 1 << 15;
/** View Channels, Send Messages, Attach Files, Read Message History, Send Messages in Threads. Nothing else is asked for. */
const MAY = (1n << 10n) | (1n << 11n) | (1n << 15n) | (1n << 16n) | (1n << 38n);
const NO_LINKS = 1 << 2, QUIET = 1 << 12, MOST = 2000, EPOCH = 1_420_070_400_000;
/** Closed for good: a wrong key, or something about this program that waiting does not mend. */
const FATAL = new Set([4004, 4010, 4011, 4012, 4013]), ANEW = new Set([4003, 4007, 4009]);
const ID = /^\d{5,20}$/, isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
/** When a message was made: it stands in its number. */
export const whenMade = (id: string) => Number(BigInt(id) >> 22n) + EPOCH;

/** Discord reads the same few signs that answers use. A link that hides where it goes is taken apart, so that its address can be seen. */
export const toDiscord = (text: string) => text.split(/(```[\s\S]*?```|`[^`\n]+`)/g).map((b, i) => (i % 2 ? b : b.replace(/\]\((?=\s*<?[a-z][a-z0-9+.-]*:)/gi, '] ('))).join('');
export const inviteLink = (app: string) => (isId(app) ? `https://discord.com/oauth2/authorize?client_id=${app}&scope=bot&permissions=${MAY}` : '');

type Ended = { code: number; ready: boolean };

export class DiscordChannel extends ChatApp {
  readonly id = 'discord'; readonly kind = 'discord'; readonly name = 'Discord';
  protected readonly typingMs = 8000;             // "typing" is shown for ten seconds
  /** The number of the app, for the link that brings the bot into a server. */
  app = '';
  /** Does the bot hear all that is written in servers, or only what is said to it? */
  seesAll = true;
  private me = ''; private cut: (() => void) | null = null;       // ends the open line
  private session: { id: string; url: string; seq: number | null } | null = null;
  private names = new Map<string, string>(); private servers = new Map<string, string>();      // channel -> name; channel -> server

  // ---------- talking to Discord

  private async call(method: string, path: string, body?: Record<string, unknown> | FormData, x: { timeoutMs?: number; once?: boolean; token?: string; signal?: AbortSignal } = {}): Promise<any> {
    const token = x.token ?? this.o.token(), signal = x.signal ?? this.ac?.signal; if (!DISCORD_KEY.test(token)) throw new AppProblem(REFUSED);
    const headers: Record<string, string> = { Authorization: 'Bot ' + token, 'User-Agent': `DiscordBot (https://atlasaicommand.com, ${APP_VERSION})`, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) };
    for (let attempt = 0; ; attempt++) {
      if (signal ? signal.aborted : !x.token) throw new Error('The channel is off');
      let r;
      try { r = await this.fetch((this.o.base ?? DISCORD) + path, { method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) }, x.timeoutMs ?? 30_000, signal); }
      catch (e) { if (x.once || attempt >= 2 || !(e instanceof NetProblem)) throw e; await this.wait(500 * (attempt + 1)); continue; }      // each message has a number of its own, so sent twice it still arrives once
      if (r.ok) return r.body;
      const after = Number(r.body?.retry_after) || Number(r.headers.get('retry-after'));
      if (r.status === 429 && attempt < 6 && !x.once && !(after > 300)) { await this.wait(Math.max(0.2, after || 2) * 1000); continue; }
      if (r.status >= 500 && attempt < 2 && !x.once) { await this.wait(1000 * (attempt + 1)); continue; }
      if (r.status === 401) throw new AppProblem(REFUSED);
      throw Object.assign(new NetProblem(this.name, r.status, Number(r.body?.code) || 0), after > 0 ? { after } : {});
    }
  }
  async test(): Promise<string> {
    const token = this.o.token(); if (!token) throw new AppProblem('Paste the token of your bot first.');
    const me = await this.call('GET', '/users/@me', undefined, { token, once: true, timeoutMs: 15_000, signal: AbortSignal.timeout(16_000) }); this.meet(me); this.app ||= this.me; return this.bot;
  }
  private meet(me: any) { if (!isId(me?.id) || typeof me.username !== 'string') throw new NetProblem(this.name, 0); this.me = me.id; this.bot = oneName(me.username, 'the bot'); }

  // ---------- the open line

  /** The key is sent over this line too, so only Discord's own addresses are taken. */
  private lineTo(v: unknown): string {
    let u: URL | null = null; try { u = new URL(String(v)); } catch { /* handled below */ }
    const local = !!this.o.base && /^http:\/\/127\.0\.0\.1:\d+(?:\/|$)/.test(this.o.base) && u?.protocol === 'ws:' && u.hostname === '127.0.0.1';
    if (!u || u.username || u.password || !(local || (u.protocol === 'wss:' && !u.port && /(?:^|\.)discord\.gg$/.test(u.hostname)))) throw new Error('Discord named an address that is not its own');
    return `${u.origin}${u.pathname}?v=10&encoding=json`;
  }
  protected hangUp() { this.cut?.(); }

  protected async run(ac: AbortController): Promise<void> {
    let failures = 0, gateway = '';
    this.session = null; this.seesAll = true; this.names.clear(); this.servers.clear();
    while (!ac.signal.aborted) {
      if (!this.o.allowed()) { this.say('problem', NO_NET); await this.wait(this.o.checkMs ?? 3000); continue; }
      let after = 0; const began = Date.now();
      try {
        if (!this.session) {
          const g = await this.call('GET', '/gateway/bot', undefined, { once: true }); gateway = this.lineTo(g?.url);
          if (g.session_start_limit?.remaining === 0) { after = Math.max(1000, Number(g.session_start_limit.reset_after) || 0); this.say('problem', `Discord lets a bot sign in only so often in a day. Atlas tries again in ${Math.ceil(after / 60_000)} minutes.`); throw new Error('Discord lets this bot sign in again later'); }
        }
        const end = await this.listen(this.session ? this.lineTo(this.session.url) : gateway, ac);
        if (ac.signal.aborted) break;
        if (end.ready && Date.now() - began > 60_000) failures = 0;
        if (end.code === 4014 && this.seesAll) { this.seesAll = false; this.session = null; continue; }      // not turned on for this bot: it works without, and the screen says what is missing
        if (FATAL.has(end.code) || end.code === 4014) throw new AppProblem(end.code === 4004 ? REFUSED : `Discord ended the connection for good (${end.code}). Turn it off and on again, or look for a new version of Atlas.`);
        if (ANEW.has(end.code)) this.session = null;
        // Lost while it worked: carry on where it stopped. One that is lost again and again waits longer each time, because signing in is counted.
        if (end.ready) { if (++failures === 1) await this.wait(200 + Math.random() * 300); else await this.backOff(failures); continue; }
        throw new Error(`the line was closed (${end.code || 'no reason given'})`);
      } catch (e) {
        if (ac.signal.aborted) break;
        if (!this.o.allowed()) continue;
        if (e instanceof AppProblem) throw e;
        if (++failures >= 2 && !after) this.say('problem', 'Discord cannot be reached right now. Atlas keeps trying.');
        if (failures >= 4) this.session = null;                              // perhaps it is the old place itself that does not answer
        this.note('listening failed, trying again: ' + String((e as Error).message ?? e));
        after ||= ((e as { after?: number }).after ?? 0) * 1000;
        if (after) await this.wait(Math.min(after, 86_400_000)); else await this.backOff(failures);
      }
    }
  }

  /** One line, from the first word to the last. Resolves when it has ended, whoever ended it. */
  private listen(url: string, ac: AbortController): Promise<Ended> {
    return new Promise(resolve => {
      const ws = new WebSocket(url); let ready = false, over = false, heard = true, beat: NodeJS.Timeout | null = null;
      const end = (code: number, close = false) => {
        if (over) return; over = true; clearTimeout(greet); if (beat) clearTimeout(beat); ac.signal.removeEventListener('abort', off); this.cut = null;
        if (close) try { ws.close(code); } catch { /* it was never open */ }
        resolve({ code, ready });
      };
      this.cut = () => end(4000, true);
      const off = () => end(1000, true), greet = setTimeout(() => end(4000, true), 20_000);        // it opened, and nobody said hello
      ac.signal.addEventListener('abort', off, { once: true });
      const send = (op: number, d: unknown) => { if (ws.readyState === 1) ws.send(JSON.stringify({ op, d })); };
      const pulse = () => { heard = false; send(1, this.session?.seq ?? null); };
      const every = (ms: number, first: number) => { const next = () => { if (!heard) return end(4000, true); pulse(); beat = setTimeout(next, ms); }; beat = setTimeout(next, first); };      // no answer to the last beat: the line is dead, though nobody said so
      ws.addEventListener('close', e => end(e.code)); ws.addEventListener('error', () => end(0, true));
      ws.addEventListener('message', e => {
        if (over) return;
        if (!this.o.allowed()) return end(4000, true);
        let p: any; try { p = JSON.parse(String(e.data)); } catch { return; }
        if (!p || typeof p !== 'object') return;
        switch (p.op) {
          case 10: {
            clearTimeout(greet); if (beat) return; const ms = Math.max(100, Math.min(300_000, Number(p.d?.heartbeat_interval) || 41_250)); every(ms, ms * Math.random());
            const token = this.o.token(), s = this.session;
            if (s) send(6, { token, session_id: s.id, seq: s.seq });
            else send(2, { token, intents: GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | (this.seesAll ? MESSAGE_CONTENT : 0), properties: { os: process.platform, browser: 'atlas-ai-command', device: 'atlas-ai-command' } });
            return;
          }
          case 11: heard = true; return;
          case 1: return pulse();
          case 7: return end(4000, true);
          case 9: if (p.d !== true) this.session = null; setTimeout(() => end(4000, true), this.o.backoffMs ?? 1000 + Math.random() * 4000).unref(); return;
          case 0: break;
          default: return;
        }
        if (p.t === 'READY') {
          try { this.meet(p.d?.user); this.session = { id: String(p.d.session_id), url: this.lineTo(p.d.resume_gateway_url), seq: null }; } catch { return end(4000, true); }
          this.app = isId(p.d.application?.id) ? p.d.application.id : this.me; this.iAm(this.me, this.bot);
        }
        if (this.session && Number.isSafeInteger(p.s)) this.session.seq = p.s;
        if (p.t === 'READY' || p.t === 'RESUMED') { ready = true; this.say('on', this.sum(this.seesAll ? '' : LIMITED)); return; }
        try { this.take(p.t, p.d); } catch (x) { this.note('a message could not be taken in: ' + String((x as Error).message ?? x)); }
      });
    });
  }

  // ---------- hearing

  private take(type: unknown, d: any) {
    if (!d || typeof d !== 'object') return;
    const learn = (c: any, server: unknown, place: string) => { if (!isId(c?.id)) return; if (this.names.size > 5000) { this.names.clear(); this.servers.clear(); } this.names.set(c.id, `#${oneName(c.name, 'channel')}${place ? `, ${place}` : ''}`); if (isId(server)) this.servers.set(c.id, server); };
    switch (type) {
      case 'GUILD_CREATE': { const place = oneName(d.name); this.names.set(`server ${d.id}`, place); for (const c of [...(Array.isArray(d.channels) ? d.channels : []), ...(Array.isArray(d.threads) ? d.threads : [])]) learn(c, d.id, place); return; }
      case 'CHANNEL_CREATE': case 'CHANNEL_UPDATE': case 'THREAD_CREATE': case 'THREAD_UPDATE': return learn(d, d.guild_id, this.names.get(`server ${d.guild_id}`) ?? '');
      case 'CHANNEL_DELETE': case 'THREAD_DELETE': return this.forget(r => r.id === d.id);
      // unavailable: the server has a problem and comes back. Without it, the bot was taken out.
      case 'GUILD_DELETE': if (!d.unavailable) this.forget(r => r.home === d.id); return;
      case 'MESSAGE_CREATE': return this.message(d);
      default: return;           // edits, deletions and everything else mean nothing to Atlas
    }
  }
  private message(m: any) {
    const from = m.author; if (!isId(m.id) || !isId(m.channel_id) || !isId(from?.id) || from.id === this.me) return;
    // Only people: no bots, no programs that write into a channel, and no lines of Discord's own ("Sam joined").
    if (from.bot || from.system || m.webhook_id || (m.type !== 0 && m.type !== 19)) return;
    const alone = m.guild_id === undefined || m.guild_id === null; if (!alone && !isId(m.guild_id)) return;
    const room: AppRoom = { id: m.channel_id, name: alone ? oneName(from.global_name) || oneName(from.username, 'A chat') : this.names.get(m.channel_id) ?? 'A channel', shared: !alone, ...(alone ? { who: from.id } : { home: m.guild_id }) };
    const people: any[] = Array.isArray(m.mentions) ? m.mentions : [], raw: string = typeof m.content === 'string' ? m.content : '';
    const mentioned = people.some(u => u?.id === this.me) || m.referenced_message?.author?.id === this.me;
    const text = raw.replace(new RegExp(`^\\s*<@!?${this.me}>(?:[\\s,:;!]|[.-]\\s)*`), '').replace(/<@!?(\d{5,20})>/g, (_a, id) => (id === this.me ? 'Atlas' : oneName(people.find(u => u?.id === id)?.username, 'somebody')));
    const has = (v: unknown) => Array.isArray(v) && v.length > 0;
    this.heard(room, { id: m.id, from: from.id, text, at: whenMade(m.id) + this.skewMs, mentioned, left: has(m.attachments) || has(m.sticker_items), passedOn: m.message_reference?.type === 1 || has(m.message_snapshots) });
  }

  // ---------- speaking

  /** Nobody is called except the one person Atlas names: not everyone, not a role, not whoever a text happens to name. */
  private body(text: string, x: { quiet?: boolean; who?: Called }) {
    return { content: text, nonce: crypto.randomBytes(12).toString('hex'), enforce_nonce: true, flags: NO_LINKS | (x.quiet ? QUIET : 0), allowed_mentions: { parse: [], ...(x.who ? { users: [x.who.id] } : {}) } };
  }
  private async post(room: AppRoom, body: Record<string, unknown> | FormData, x: { timeoutMs?: number } = {}) {
    try { await this.call('POST', `/channels/${room.id}/messages`, body, x); }
    catch (e) { if (e instanceof NetProblem && e.code === 10_003) this.forget(r => r.id === room.id); throw e; }      // the channel is gone
  }
  protected async sendText(room: AppRoom, text: string, x: { quiet?: boolean; who?: Called }) {
    for (const part of pieces(toDiscord(text), MOST - 60)) await this.post(room, this.body(part.replaceAll(CALLED, () => `<@${x.who?.id}>`), { quiet: x.quiet, who: part.includes(CALLED) ? x.who : undefined }));
  }
  protected async sendFile(room: AppRoom, f: { name: string; type: string; data: Buffer }, caption: string) {
    const form = new FormData(); form.set('payload_json', JSON.stringify({ ...this.body(caption.slice(0, MOST), {}), attachments: [{ id: 0, filename: f.name }] }));
    form.set('files[0]', new Blob([new Uint8Array(f.data)], { type: f.type }), f.name); await this.post(room, form, { timeoutMs: 120_000 });
  }
  protected async sendTyping(room: AppRoom) { await this.call('POST', `/channels/${room.id}/typing`, undefined, { once: true, timeoutMs: 8000 }); }
}
