// What the owner's phone may use of the screens on this PC.
//
// The phone comes in through the door (../door.ts) and ../phones.ts has checked whose it is. This file hands a request on to the same
// code that answers the PC's own screens, so both always show the same and the rules are in one place. It is a list of what is
// allowed, never of what is not: an address that no list names is not there for a phone.
//   - GET  /api/owner/pc/<address>             the PC's GET /api/<address>
//   - POST /api/owner/pc/<address>             the PC's POST. With ?as=patch, ?as=put or ?as=delete: that one instead
//   - The PIN is asked for wherever the PC asks for it, and also where the list says "pin".
//   - <ws> stands for a workspace the phone may see (phones.ts). One it may not see is the same as none.
//   - Where a folder lies on this PC is not told: its place is taken out of every answer, and any place at all out of what went wrong.
//     Only a file's own text stays as it is ("exact").
//   - A request is JSON of 1 MB at most. An address may take a longer one, or a file as it is ("takes"): then the door (../door.ts) hands on the
//     line itself, so that no file is ever held in memory.
//   - Work that is started here as if it was asked for at the PC would not ask where "Work freely" is on or a safeguard is lifted.
//     Neither counts for a phone, so there such work is refused (asksHere). In the chat the phone can ask for it, and is asked.
// Never on a list: adding a workspace or changing what it may do, safeguards, people, phones, the door, the PIN, keys, connectors,
// and a terminal for any command.
import os from 'node:os';
import { Readable, Writable } from 'node:stream';
import type http from 'node:http';
import type { Core } from '../core.ts';
import type { Phones } from '../phones.ts';
import { workspaceDesk } from './workspace.ts';
import { homeDesk } from './home.ts';
import { controlDesk } from './control.ts';

export class DeskError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }
export type Asked = { core: Core; phones: Phones; query: URLSearchParams; body: any; ids: string[]; ticket?: string };
export type Allowed = {
  /** 'GET /workspaces/<ws>/tree'. <ws>: a workspace, <id>: any short name without a slash, <n>: a number. */
  ask: string;
  /** Needs the PIN from a phone, where the PC's own screen does not ask for it. */
  pin?: true;
  /** How many bytes of JSON it may be sent, where 1 MB is too little. 'file': no JSON, but the bytes of one file, which come as a Sent. */
  takes?: number | 'file';
  /** Its answer is a text that is read, changed and sent back, so not a letter of it may differ. */
  exact?: true;
  /** Its answer is speech that the PC made, as a WAV file. Everywhere else a phone gets no file but a picture. */
  sound?: true;
  /** May say no before anything happens: throw a DeskError. */
  check?: (a: Asked) => void | Promise<void>;
  /** The answer as the phone may see it. Without it the phone sees what the PC sees. */
  seen?: (out: any, a: Asked) => unknown;
  /** Answered here. No screen of the PC is asked. */
  own?: (a: Asked) => unknown;
};
/** Something that is not JSON: a picture, or speech. */
export class Plain { type: string; bytes: Buffer; constructor(type: string, bytes: Buffer) { this.type = type; this.bytes = bytes; } }
/** The bytes of a file that a phone sends, as they come in. */
export class Sent { from: Readable; constructor(from: Readable) { this.from = from; } }
/** A file for the phone to keep. It goes out as it is read, and only ever as a download. Whoever gets one must read it or end it. */
export class Saved { name: string; size: number; from: Readable; constructor(name: string, size: number, from: Readable) { this.name = name; this.size = size; this.from = from; } }
/** The PC's own answers, without the line: api.ts gives this. */
export type Local = (method: string, url: URL, req: http.IncomingMessage, res: http.ServerResponse) => Promise<{ found: boolean; out?: unknown }>;

const MOST = 30_000_000, AS = new Set(['PATCH', 'PUT', 'DELETE']);
/** The kinds of pictures a phone is shown. Never a page, and never a drawing that could hold a script. */
const PICTURES = /^image\/(?:png|jpeg|gif|webp|avif|bmp)$/;
const HOLES: Record<string, string> = { '<ws>': '([0-9a-f]{12})', '<id>': '([\\w-]{1,64})', '<n>': '(\\d{1,9})' };
const list = [...workspaceDesk, ...homeDesk, ...controlDesk].map(a => {
  const [method, path] = a.ask.split(' ');
  return { ...a, method, ws: path.split('/').filter(x => /^<.+>$/.test(x)).indexOf('<ws>'), re: new RegExp('^' + path.replaceAll(/<\w+>/g, h => HOLES[h]) + '$') };
});
/** What is on the lists, for the tests and for SECURITY.md. */
export const deskList = (): string[] => list.map(a => a.ask);

/** What a POST to this address may bring along (see "takes"). */
export const deskTakes = (path: string): Allowed['takes'] => list.find(a => a.method === 'POST' && a.takes !== undefined && a.re.test(path))?.takes;

/** Safeguards that matter for what the owner's own models do in a workspace. The others are about other people, whole drives, and how long a model works. */
const OTHER = new Set(['content', 'folders', 'rounds']);
/** Would work that counts as asked for at the PC be asked about in this workspace, as it must be for a phone? */
export const asksHere = (core: Core, ws: unknown): boolean => !core.workspaces.list().find(w => w.id === ws)?.free && core.guards.now().every(g => OTHER.has(g.id));
export const NOT_FREE = 'Atlas may work freely here, or a safeguard is lifted. That does not count for a phone, so do this on the PC, or ask for it in the chat.';

/** Takes the places of folders on this PC out of an answer: however the slashes and capitals are written, and the owner's own folder too, which has their name in it. */
function without(core: Core): (text: string) => string {
  const places = [...core.workspaces.list().map(w => [w.path, w.name] as const), [core.paths.root, 'Atlas'] as const, [os.homedir(), '~'] as const].filter(([p]) => p.length > 3).sort((a, b) => b[0].length - a[0].length)
    .map(([p, name]) => [new RegExp(p.split(/[\\/]+/).map(x => x.replaceAll(/[$()*+.?[\]^{|}]/g, String.raw`\$&`)).join(String.raw`[\\/]+`) + String.raw`(?![\p{L}\p{N}_-])`, 'giu'), name] as const);
  return text => { if (/[\\/]/.test(text)) for (const [place, name] of places) text = text.replace(place, () => name); return text; };
}
/** The same for everything in an answer. */
function told(x: any, tidy: (text: string) => string): any {
  if (typeof x === 'string') return tidy(x);
  if (Array.isArray(x)) return x.map(y => told(y, tidy));
  return x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [tidy(k), told(v, tidy)])) : x;
}
/** What went wrong may name any place on this PC (the system and git do), so there every whole path goes. An address on the internet stays. */
const ANY = /(["'`])(?:[a-z]:[\\/]|\\\\|\/(?!\/))[^"'`\n]*\1|file:\/\/\S+|(?<![\p{L}\p{N}:/.~_-])(?:[a-z]:[\\/]|\\\\|\/[\p{L}\p{N}_.-]+\/)[^\s"'`<>|)]*/giu;
const problem = (core: Core, text: unknown): string => without(core)(String(text)).replace(ANY, '...');

/** One request of the PC's own screens, made here without a line. */
async function local(core: Core, method: string, path: string, a: Asked, sound = false): Promise<unknown> {
  const url = new URL('http://127.0.0.1/api' + path); url.search = a.query.toString();
  const sent = method === 'GET' || a.body === undefined ? [] : [Buffer.from(JSON.stringify(a.body))];
  const req = Object.assign(Readable.from(sent), { method, url: url.pathname + url.search, socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1', 'content-type': 'application/json', ...(a.ticket ? { 'x-atlas-unlock': a.ticket } : {}) } });
  const chunks: Buffer[] = []; let size = 0, status = 200, type = '', over = false, broke = false;
  const res = new Writable({ write(chunk, _e, done) { size += chunk.length; if (size > MOST) { over = true; done(new Error('That is too large for a phone')); } else { chunks.push(Buffer.from(chunk)); done(); } } });
  const ended = new Promise<void>(done => { res.once('finish', done); res.on('error', () => { broke = true; done(); }); res.once('close', done); });
  // A file that is sent and cannot be read any more: a real line would just end. Here it must end too, and a file is not left open.
  res.on('pipe', (from: Readable) => { from.on('error', e => res.destroy(e)); res.once('close', () => from.destroy()); });
  const head = (name: string, value: unknown) => { if (name.toLowerCase() === 'content-type') type = String(value); };
  Object.assign(res, { headersSent: false, statusCode: 200, setHeader: head, writeHead(s: number, h: Record<string, unknown> = {}) { status = s; for (const [k, v] of Object.entries(h)) head(k, v); (res as any).headersSent = true; return res; } });
  const got = await core.local!(method, url, req as unknown as http.IncomingMessage, res as unknown as http.ServerResponse);
  if (!got.found) throw new DeskError(404, 'No such address');
  if (!(res as any).headersSent && !res.writableEnded) return got.out;
  await ended;
  if (over) throw new DeskError(413, 'That is too large for a phone');
  if (broke) throw new DeskError(500, 'That did not work. Try again.');
  const bytes = Buffer.concat(chunks);
  if (type.startsWith('application/json')) {
    const out = JSON.parse(bytes.toString('utf8') || 'null');
    if (status >= 400) throw new DeskError(status, String(out?.error ?? 'That did not work. Try again.'));
    return out;
  }
  if (status >= 400) throw new DeskError(status, 'That did not work. Try again.');
  if (!PICTURES.test(type) && !(sound && type === 'audio/wav')) throw new DeskError(415, 'This file cannot be shown on a phone');
  return new Plain(type, bytes);
}

/** Answers a request of the owner's phone below /api/owner/pc. */
export async function desk(core: Core, phones: Phones, methodIn: string, path: string, body: () => Promise<any>, ticket: string | undefined, query: URLSearchParams): Promise<unknown> {
  let method = methodIn; const as = query.get('as');
  if (as !== null) { method = as.toUpperCase(); if (methodIn !== 'POST' || !AS.has(method)) throw new DeskError(400, 'No such address'); query = new URLSearchParams(query); query.delete('as'); }
  for (const a of list) {
    const m = a.method === method ? a.re.exec(path) : null; if (!m) continue;
    const ids = m.slice(1); if (a.ws >= 0) phones.folder(ids[a.ws]);
    const asked: Asked = { core, phones, query, ids, ticket, body: methodIn === 'POST' ? await body() : undefined };
    if (a.takes === 'file' !== asked.body instanceof Sent) throw new DeskError(415, 'This address takes one file');
    try {
      if (a.pin) core.safety.needUnlocked(ticket);
      await a.check?.(asked);
      let out = a.own ? await a.own(asked) : await local(core, method, path, asked, a.sound);
      if (out instanceof Plain || out instanceof Saved) return out;
      if (a.seen) out = await a.seen(out, asked);
      return a.exact ? out : told(JSON.parse(JSON.stringify(out ?? { ok: true })), without(core));
    } catch (e) { (e as Error).message = problem(core, (e as Error).message); throw e; }
  }
  throw new DeskError(404, 'No such address');
}
