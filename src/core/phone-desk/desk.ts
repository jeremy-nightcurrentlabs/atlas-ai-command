// What the owner's phone may use of the screens on this PC.
//
// The phone comes in through the door (../door.ts) and ../phones.ts has checked whose it is. This file hands a request on to the same
// code that answers the PC's own screens, so both always show the same and the rules are in one place. It is a list of what is
// allowed, never of what is not: an address that no list names is not there for a phone.
//   - GET  /api/owner/pc/<address>             the PC's GET /api/<address>
//   - POST /api/owner/pc/<address>             the PC's POST. With ?as=patch, ?as=put or ?as=delete: that one instead
//   - The PIN is asked for wherever the PC asks for it, and also where the list says "pin".
//   - <ws> stands for a workspace the phone may see (phones.ts). One it may not see is the same as none.
//   - Where a folder lies on this PC is not told: its place is taken out of every answer. Only a file's own text stays as it is ("exact").
// Never on a list: adding a workspace or changing what it may do, safeguards, people, phones, the door, the PIN, keys, connectors,
// and a terminal for any command.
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
  /** Its answer is a text that is read, changed and sent back, so not a letter of it may differ. */
  exact?: true;
  /** May say no before anything happens: throw a DeskError. */
  check?: (a: Asked) => void | Promise<void>;
  /** The answer as the phone may see it. Without it the phone sees what the PC sees. */
  seen?: (out: any, a: Asked) => unknown;
  /** Answered here. No screen of the PC is asked. */
  own?: (a: Asked) => unknown;
};
/** Something that is not JSON: a picture. */
export class Plain { type: string; bytes: Buffer; constructor(type: string, bytes: Buffer) { this.type = type; this.bytes = bytes; } }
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

/** Takes the places of folders on this PC out of an answer. */
function without(core: Core, text: string): string {
  const places = [...core.workspaces.list().map(w => [w.path, w.name] as const), [core.paths.root, 'Atlas'] as const].filter(([p]) => p.length > 3).sort((a, b) => b[0].length - a[0].length);
  for (const [place, name] of places) for (const p of new Set([place, place.replaceAll('\\', '/')])) text = text.replaceAll(JSON.stringify(p).slice(1, -1), JSON.stringify(name).slice(1, -1));
  return text;
}

/** One request of the PC's own screens, made here without a line. */
async function local(core: Core, method: string, path: string, a: Asked): Promise<unknown> {
  const url = new URL('http://127.0.0.1/api' + path); url.search = a.query.toString();
  const sent = method === 'GET' || a.body === undefined ? [] : [Buffer.from(JSON.stringify(a.body))];
  const req = Object.assign(Readable.from(sent), { method, url: url.pathname + url.search, socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1', 'content-type': 'application/json', ...(a.ticket ? { 'x-atlas-unlock': a.ticket } : {}) } });
  const chunks: Buffer[] = []; let size = 0, status = 200, type = '', over = false;
  const res = new Writable({ write(chunk, _e, done) { size += chunk.length; if (size > MOST) { over = true; done(new Error('That is too large for a phone')); } else { chunks.push(Buffer.from(chunk)); done(); } } });
  const ended = new Promise<void>(done => { res.once('finish', done); res.once('error', () => done()); res.once('close', done); });
  const head = (name: string, value: unknown) => { if (name.toLowerCase() === 'content-type') type = String(value); };
  Object.assign(res, { headersSent: false, statusCode: 200, setHeader: head, writeHead(s: number, h: Record<string, unknown> = {}) { status = s; for (const [k, v] of Object.entries(h)) head(k, v); (res as any).headersSent = true; return res; } });
  const got = await core.local!(method, url, req as unknown as http.IncomingMessage, res as unknown as http.ServerResponse);
  if (!got.found) throw new DeskError(404, 'No such address');
  if (got.out !== undefined && !(res as any).headersSent) return got.out;
  await ended;
  if (over) throw new DeskError(413, 'That is too large for a phone');
  const bytes = Buffer.concat(chunks);
  if (type.startsWith('application/json')) {
    const out = JSON.parse(bytes.toString('utf8') || 'null');
    if (status >= 400) throw new DeskError(status, String(out?.error ?? 'That did not work. Try again.'));
    return out;
  }
  if (status >= 400) throw new DeskError(status, 'That did not work. Try again.');
  if (!PICTURES.test(type)) throw new DeskError(415, 'This file cannot be shown on a phone');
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
    try {
      if (a.pin) core.safety.needUnlocked(ticket);
      await a.check?.(asked);
      let out = a.own ? await a.own(asked) : await local(core, method, path, asked);
      if (out instanceof Plain) return out;
      if (a.seen) out = await a.seen(out, asked);
      return a.exact ? out : JSON.parse(without(core, JSON.stringify(out ?? { ok: true })));
    } catch (e) { (e as Error).message = without(core, (e as Error).message); throw e; }
  }
  throw new DeskError(404, 'No such address');
}
