// What Telegram and Discord have in common: a bot the owner made, rooms that are remembered so that a reminder finds its
// way back after a restart, one message at a time for each room, and words cut to the length the service takes.
//
// Rules this file keeps:
//   - What is said there is NOT encrypted from end to end: the company behind it can read it, and could write in anybody's
//     name. Every message from here is marked `encrypted: false`, and there is no way to say otherwise. All that Atlas
//     refuses in an unencrypted room it refuses here too.
//   - The bot's key goes to the official address and nowhere else. A redirect is never followed. No error and no line in the
//     log carries it, also not inside an address.
//   - No words of a message are logged or stored. On the disk are only the rooms (number and name) and the place in the line of news.
//   - Nothing is sent while the owner's safety setting does not allow the internet.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Channel, ChannelStatus, Incoming, Reply } from './types.ts';
import { splitForChat, type RoomReply } from './conversations.ts';
import { writeFileAtomic } from '../paths.ts';
import { log } from '../log.ts';

export type AppOpts = {
  dataDir: string;
  /** The bot's key, read anew each time. '' when there is none. */
  token(): string;
  /** Does the owner's safety setting allow the internet right now? */
  allowed(): boolean;
  /** Is this number on that service a person Atlas knows? */
  knows(id: string): boolean;
  /** Somebody Atlas does not know wrote to the bot alone. The words back when they were a code of the owner's, else null. */
  code?(from: string, text: string): string | null;
  changed?(): void;
  /** A group got a new number from the service. */
  moved?(from: string, to: string): void;
  /** Tests put a stand-in on this PC here. */
  base?: string;
  backoffMs?: number; checkMs?: number; gapMs?: number; pollS?: number;
};
/** who: the person in a room with only one. home: the server or group it belongs to. */
export type AppRoom = { id: string; name: string; shared: boolean; who?: string; home?: string };
/** Somebody who is called by name: the number, and the name as it stands in the text. */
export type Called = { id: string; name: string };
type Saved = { bot?: string; offset?: number; at?: number; rooms?: AppRoom[]; moved?: Record<string, string> };

/** Something the owner has to do: trying again by itself will not help. */
export class AppProblem extends Error {}
/** The service said no, or could not be reached. never: the message surely did not arrive, so it may be sent again. */
export class NetProblem extends Error { status: number; code: number; words: string; never: boolean; constructor(name: string, status: number, code = 0, words = '', never = false) { super(status ? `${name} answered ${status}${code && code !== status ? ` (${code})` : ''}` : `${name} cannot be reached`); this.status = status; this.code = code; this.words = words; this.never = never; } }

export const NO_NET = 'Your safety setting does not allow the internet, so nothing goes there. You can change that on the Safety screen.';
export const LEFT_OUT = 'I do not open pictures, files or recordings that are sent here, so I left that out.';
const FORWARDED = 'That was passed on from somebody else, so I left it out. Tell me in your own words what I should do.';
const MOST_ROOMS = 300, MOST_WAITING = 40, KEYS = 'chat-keys.json', STATE = 'chat-apps.json';
/** Errors that come before anything was sent. */
const NEVER = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

const readJson = (file: string): Record<string, any> => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
/** The keys lie in a file of their own that only this user can read. They are never sent to a screen again. */
export const readKey = (dataDir: string, kind: string): string => { const k = readJson(path.join(dataDir, KEYS))[kind]; return typeof k === 'string' ? k : ''; };
export function writeKey(dataDir: string, kind: string, key: string) {
  const file = path.join(dataDir, KEYS), all = readJson(file); if (key) all[kind] = key; else delete all[kind];
  writeFileAtomic(file, JSON.stringify(all));
}

/** A name from the service, on one line and short. */
export const oneName = (v: unknown, or = ''): string => (typeof v === 'string' ? v.slice(0, 400).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '') || or;

/** Stands where a person is called by name until the text is ready to be sent. */
export const CALLED = '\ue000';
export const callOut = (text: string, name?: string): string => { const t = text.replaceAll(CALLED, ''), at = name ? t.indexOf(name) : -1; return at < 0 ? t : t.slice(0, at) + CALLED + t.slice(at + name!.length); };

/** Cuts a text for a service that takes only so much at once. A block of code that is cut in two is closed and opened again. */
export function pieces(text: string, max: number): string[] {
  const out: string[] = []; let open = '';
  for (const part of splitForChat(text, max - 40)) {
    let body = open ? `${open}\n${part}` : part;
    for (const m of part.matchAll(/^```([\w+#.-]{0,20})/gm)) open = open ? '' : '```' + m[1];
    if (open) body += '\n```';
    out.push(body);
  }
  return out;
}

export abstract class ChatApp implements Channel {
  abstract readonly id: string;
  abstract readonly kind: string;
  abstract readonly name: string;
  /** What the bot is called there, for the screen. '' until it is known. */
  bot = '';
  protected o: AppOpts;
  protected ac: AbortController | null = null;
  protected startedAt = 0;
  protected skewMs = 0;                       // how far the service's clock is from this PC's
  protected onMessage: ((msg: Incoming, reply: Reply) => void) | null = null;
  protected saved: Saved = {};
  private state: ChannelStatus['state'] = 'off';
  private detail = 'Off';
  private loop: Promise<void> | null = null;
  private rooms = new Map<string, AppRoom>();
  private lines = new Map<string, { last: Promise<unknown>; n: number }>();
  private typers = new Map<string, NodeJS.Timeout>();
  private toldLeft = new Map<string, number>();
  private watch: NodeJS.Timeout | null = null;

  constructor(o: AppOpts) { this.o = o; }

  /** Listens until it is told to stop. Throws AppProblem when only the owner can help. */
  protected abstract run(ac: AbortController): Promise<void>;
  /** The safety setting changed while a line to the service was open. */
  protected abstract hangUp(): void;
  protected abstract sendText(room: AppRoom, text: string, x: { quiet?: boolean; who?: Called }): Promise<void>;
  protected abstract sendFile(room: AppRoom, f: { name: string; type: string; data: Buffer }, caption: string, picture: boolean): Promise<void>;
  protected abstract sendTyping(room: AppRoom): Promise<void>;
  protected abstract readonly typingMs: number;
  /** Asks the service who this bot is. The name, for the screen. */
  abstract test(): Promise<string>;

  status(): ChannelStatus { return { id: this.id, kind: this.kind, name: this.name, state: this.state, detail: this.detail, rooms: this.rooms.size, encrypted: false }; }
  protected say(state: ChannelStatus['state'], detail: string) { if (state === this.state && detail === this.detail) return; this.state = state; this.detail = detail; this.o.changed?.(); }

  // ---------- starting and stopping

  /** Returns at once. Signing in goes on by itself, and a room can already be spoken to. */
  async start(onMessage: (msg: Incoming, reply: Reply) => void): Promise<void> {
    if (this.ac) return;
    if (!this.o.token()) { this.say('problem', `Atlas has no token for a ${this.name} bot yet.`); return; }
    const ac = this.ac = new AbortController();
    this.onMessage = onMessage; this.startedAt = Date.now(); this.skewMs = 0;
    this.saved = readJson(path.join(this.o.dataDir, STATE))[this.kind] ?? {};
    this.rooms = new Map((Array.isArray(this.saved.rooms) ? this.saved.rooms : []).filter(r => r && typeof r.id === 'string' && typeof r.name === 'string').map(r => [r.id, r]));
    this.say('starting', 'Signing in');
    this.watch = setInterval(() => { if (!this.o.allowed()) this.hangUp(); }, this.o.checkMs ?? 3000); this.watch.unref();
    this.loop = this.run(ac).catch(e => {
      if (ac.signal.aborted) return;
      const why = e instanceof AppProblem ? e.message : `${this.name} stopped for a reason Atlas does not know. Turn it off and on again.`;
      this.note('stopped: ' + (e instanceof AppProblem ? why : String((e as Error)?.message ?? e)));
      this.end(); this.say('problem', why);
    });
  }
  async stop(): Promise<void> {
    const loop = this.loop; this.end();
    await loop?.catch(() => {});
    this.say('off', 'Off');
  }
  protected end() {
    this.ac?.abort(); this.ac = null; this.loop = null;
    if (this.watch) clearInterval(this.watch);
    this.watch = null; for (const t of this.typers.values()) clearInterval(t);
    this.typers.clear(); this.lines.clear(); this.toldLeft.clear();
  }

  protected wait(ms: number): Promise<void> {
    const signal = this.ac?.signal;
    return new Promise(res => {
      if (!signal || signal.aborted) return res();
      const done = () => { clearTimeout(t); signal.removeEventListener('abort', done); res(); }, t = setTimeout(done, ms);
      signal.addEventListener('abort', done, { once: true });
    });
  }
  /** Each wait is twice as long as the one before, up to a minute, and never quite the same. */
  protected backOff(failures: number): Promise<void> { return this.wait(Math.min(60_000, (this.o.backoffMs ?? 1000) * 2 ** Math.min(failures - 1, 8)) * (0.75 + Math.random() / 2)); }
  /** One line in the log. The key is taken out, should it ever be in there. */
  protected note(words: string) { const t = this.o.token(); log(this.kind, (t ? words.replaceAll(t, '[hidden]') : words).replace(/\s+/g, ' ').slice(0, 200)); }
  protected sum(more = '') { const n = this.rooms.size; return `Signed in as ${this.bot}, ${n} ${n === 1 ? 'chat' : 'chats'}.${more ? ' ' + more : ''}`; }

  /** One request. Nothing of the address is in what this throws, because the key may be part of it. */
  protected async fetch(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal | null): Promise<{ status: number; ok: boolean; headers: Headers; body: any }> {
    if (!this.o.allowed()) throw new AppProblem(NO_NET);
    try {
      const res = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]) });
      const date = Date.parse(res.headers.get('date') ?? ''); if (Number.isFinite(date)) { const skew = Date.now() - date; this.skewMs = Math.abs(skew) > 5000 ? skew : 0; }
      let body: any = null; try { body = await res.json(); } catch { /* not JSON */ }
      return { status: res.status, ok: res.ok, headers: res.headers, body };
    } catch (e) {
      if (signal?.aborted) throw new Error('The channel is off');
      throw new NetProblem(this.name, 0, 0, '', NEVER.has((e as any)?.cause?.code));
    }
  }

  // ---------- rooms

  protected keep(more: Partial<Saved> = {}) {
    Object.assign(this.saved, more, { rooms: [...this.rooms.values()] });
    try { const file = path.join(this.o.dataDir, STATE); writeFileAtomic(file, JSON.stringify({ ...readJson(file), [this.kind]: this.saved })); }
    catch (e) { this.note('the rooms could not be saved: ' + (e as NodeJS.ErrnoException).code); }
  }
  /** Another bot than last time knows none of the rooms of the one before. */
  protected iAm(id: string, name: string) { this.bot = name; if (this.saved.bot !== id) { this.rooms.clear(); this.saved = { bot: id }; this.keep(); } }
  protected remember(r: AppRoom): AppRoom {
    const had = this.rooms.get(r.id);
    if (had && had.name === r.name && had.shared === r.shared && had.who === r.who) return had;
    this.rooms.delete(r.id); this.rooms.set(r.id, r); if (this.rooms.size > MOST_ROOMS) this.rooms.delete(this.rooms.keys().next().value!);
    this.keep(); this.o.changed?.(); return r;
  }
  protected forget(fits: (r: AppRoom) => boolean) { const gone = [...this.rooms.values()].filter(fits); if (!gone.length) return; for (const r of gone) this.rooms.delete(r.id); this.keep(); this.o.changed?.(); }
  protected all() { return [...this.rooms.values()]; }
  private find(id: string): AppRoom | undefined {
    const now = this.saved.moved && Object.hasOwn(this.saved.moved, id) ? this.saved.moved[id] : id, r = this.rooms.get(now);
    return r && (r.shared || (!!r.who && this.o.knows(r.who))) ? r : undefined;       // a person who is not linked any more is not spoken to either
  }
  known(): { room: string; name: string; shared: boolean }[] { return this.ac ? this.all().filter(r => this.find(r.id)).map(r => ({ room: r.id, name: `${r.name} (${this.name})`, shared: r.shared })) : []; }
  /** A way to speak into a room without an incoming message (reminders, pictures). null when Atlas does not know that room. */
  replyFor(id: string): RoomReply | null { const r = this.ac && typeof id === 'string' ? this.find(id) : undefined; return r ? this.replyIn(r) : null; }

  /** Sends one after the other in each room, so that the parts of a long answer arrive in order. */
  protected inLine<T>(room: AppRoom, work: () => Promise<T>): Promise<T> {
    if (!this.ac) return Promise.reject(new Error('The channel is off'));
    const l = this.lines.get(room.id) ?? { last: Promise.resolve(), n: 0 }; this.lines.set(room.id, l);
    if (l.n >= MOST_WAITING) return Promise.reject(new Error('too much is waiting to be sent to one chat'));
    l.n++; const p = l.last.then(work).finally(() => { l.n--; }); l.last = p.catch(() => {}); return p;
  }
  protected replyIn(r: AppRoom): RoomReply {
    const stop = () => { clearInterval(this.typers.get(r.id)); this.typers.delete(r.id); };
    return {
      // Only a person is ever called by name so that their phone rings, never a whole room.
      say: (text, m) => { const who = m?.name && /^\d{2,20}$/.test(m.ids[0] ?? '') ? { id: m.ids[0], name: m.name } : undefined; return this.inLine(r, () => this.sendText(r, callOut(text, who?.name), { who })); },
      notice: text => this.inLine(r, () => this.sendText(r, callOut(text), { quiet: true })),
      members: () => (r.shared || !r.who ? null : [r.who]),
      // The sign is gone after some seconds, so it is shown again until the answer is there.
      typing: async on => {
        stop(); if (!on || !this.ac) return;
        const until = Date.now() + 30_000, show = () => { if (Date.now() > until) stop(); else this.sendTyping(r).catch(() => {}); };
        const t = setInterval(show, this.typingMs); t.unref(); this.typers.set(r.id, t); show();
      },
      picture: (png, caption) => this.inLine(r, () => this.sendFile(r, { name: 'picture.png', type: 'image/png', data: png }, caption, true)),
      file: f => this.inLine(r, () => this.sendFile(r, f, '', false)),
    };
  }

  // ---------- hearing

  /** A message whose sender and room are known to be well formed. The one way in for both services. */
  protected heard(room: AppRoom, m: { id: string; from: string; text: string; at: number; mentioned: boolean; left?: boolean; passedOn?: boolean }) {
    if (!this.ac || m.at < this.startedAt) return;                        // said before Atlas began to listen: never answered
    const direct = !room.shared; let known = this.o.knows(m.from), text = m.text.slice(0, 20_000).trim();
    if (!known && direct && !m.passedOn && text) {
      const said = this.o.code?.(m.from, text) ?? null;
      if (said) { this.remember(room); this.replyIn(room).say(said).catch(e => this.note('a message could not be sent: ' + (e as Error).message)); return; }
    }
    known = this.o.knows(m.from); if (known) this.remember(room);
    const tell = (words: string) => { const now = Date.now(); if (now - (this.toldLeft.get(room.id) ?? 0) < 60_000) return; if (this.toldLeft.size > 500) this.toldLeft.clear(); this.toldLeft.set(room.id, now); this.replyIn(room).say(words).catch(() => {}); };
    if (known && (direct || m.mentioned) && (m.left || m.passedOn)) tell(m.passedOn ? FORWARDED : text ? LEFT_OUT : `${LEFT_OUT} Tell me in words what you need.`);
    // Words that were passed on are somebody else's: they never count as this person's request.
    if (m.passedOn) text = '';
    if (!text && known) return;
    const msg: Incoming = { channel: this.kind, room: room.id, roomName: room.name, from: m.from, text, direct, mentioned: m.mentioned, id: m.id, at: m.at, encrypted: false };
    try { this.onMessage?.(msg, this.replyIn(room)); } catch (e) { this.note('a message could not be handed on: ' + String((e as Error).message ?? e)); }
  }
}

// ---------- linking a person with a code

const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', LASTS = 10 * 60_000, TRIES = 5, WRONG = 10;
const digest = (s: string) => crypto.createHash('sha256').update(s).digest();
/** Short codes the owner makes for one person each. They are only in memory, and only as a fingerprint. */
export class LinkCodes {
  private list: { kind: string; person: string; mark: Buffer; until: number; left: number }[] = [];
  private tried = new Map<string, { n: number; until: number }>();
  private now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; }
  private tidy() { const n = this.now(); this.list = this.list.filter(c => c.until > n && c.left > 0); for (const [k, t] of this.tried) if (t.until <= n) this.tried.delete(k); }
  /** A new code ends the one before it for the same person. */
  make(kind: string, person: string): { code: string; until: number } {
    this.tidy(); this.list = this.list.filter(c => !(c.kind === kind && c.person === person)).slice(-19);
    const code = Array.from(crypto.randomBytes(8), x => ABC[x % 32]).join(''), until = this.now() + LASTS;
    this.list.push({ kind, person, mark: digest(code), until, left: WRONG }); return { code: `${code.slice(0, 4)}-${code.slice(4)}`, until };
  }
  waiting(kind: string): { person: string; until: number }[] { this.tidy(); return this.list.filter(c => c.kind === kind).map(c => ({ person: c.person, until: c.until })); }
  drop(kind: string, person?: string) { this.list = this.list.filter(c => c.kind !== kind || (person !== undefined && c.person !== person)); }
  /**
   * The person this code was made for, or null. A code works once. Five wrong tries of one sender, and nothing of theirs is
   * looked at for ten minutes, also not a right code. Ten wrong tries of anybody end a code.
   */
  take(kind: string, from: string, text: string): string | null {
    const s = text.trim().replace(/^\/start\s+/i, '').toUpperCase().replace(/^([A-Z0-9]{4})[ -]?([A-Z0-9]{4})$/, '$1$2'); if (!/^[A-HJ-NP-Z2-9]{8}$/.test(s)) return null;
    this.tidy(); const key = `${kind}|${from}`, t = this.tried.get(key) ?? { n: 0, until: this.now() + LASTS }; if (t.n >= TRIES) return null;
    const mark = digest(s); let hit: (typeof this.list)[number] | null = null;
    // All of them are looked at, each in the same time, so that the time tells nothing.
    for (const c of this.list) if (crypto.timingSafeEqual(c.mark, mark) && c.kind === kind) hit = c;
    if (hit) { this.list = this.list.filter(c => c !== hit); this.tried.delete(key); return hit.person; }
    t.n++; if (this.tried.size > 5000) this.tried.clear(); this.tried.set(key, t);
    for (const c of this.list) if (c.kind === kind) c.left--;
    return null;
  }
}
