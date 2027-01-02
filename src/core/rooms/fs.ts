// The file work of the core. Every file of the core uses this in place of node:fs, and it has the same words.
//
// The core runs locked: Node lets it open its own folders and nothing else of the owner (lock.cjs). Node can add no folder to a program that
// runs. So each folder the owner gives to Atlas has a small helper program of its own that can open this one folder (helper.ts). A call for
// a file in such a folder goes to its helper; every other call is made here, where Node refuses what is not Atlas's own.
// Given: the helper may start. Look only: it cannot write. Taken back: it is ended, and nothing can open the folder any more.
//
// It is a seat belt against mistakes in Atlas and against a model that talks Atlas into a wrong path. Node's documentation is plain that
// it does not hold malicious code. Programs Atlas starts (commands, git, engines) have limits of their own, see confine.ts.
//
// A core that was not started locked, as in most tests, does everything here, as before.
import { execFileSync } from '../programs.ts';
import real from 'node:fs';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { MessageChannel, receiveMessageOnPort, Worker, type MessagePort } from 'node:worker_threads';
import type { Answer, Order } from './said.ts';

/** file: one file alone, such as a model the owner keeps somewhere else. */
export type Given = { path: string; write: boolean; file?: boolean };
/** Is this core held to its own folders by Node? */
export const locked = () => !!(process as any).permission;
/** Tests of the helpers themselves, in a core that is not locked. */
const asked = () => locked() || process.env.ATLAS_ROOMS === '1';

const WIN = process.platform === 'win32', MAC = process.platform === 'darwin', LOOK = 'look', MOST_WAIT = 10 * 60_000, FIRST_WAIT = 30_000, PIECE = 1 << 20;
const fold = (p: string) => (WIN || MAC ? p.toLowerCase() : p);
type Room = { key: string; root: string; write: boolean };
let rooms: Room[] = [], count = 0, next = 1, heard = false;

// ---------- the line to the helpers

let line: { port: MessagePort; bell: Int32Array; waiting: Map<number, (a: Answer) => void>; done: Map<number, Answer> } | null = null;
function connect() {
  if (line) return line;
  const bell = new Int32Array(new SharedArrayBuffer(4)), { port1, port2 } = new MessageChannel();
  // eslint-disable-next-line unicorn/relative-url-style -- the npm package finds files of the core by the ./ (tools/installer/npm-pack.ts)
  const w = new Worker(new URL('./line.ts', import.meta.url), { workerData: { port: port2, bell }, transferList: [port2], execArgv: process.execArgv.filter(a => /^--(?:permission$|allow-)/.test(a)) });
  const l = { port: port1, bell, waiting: new Map<number, (a: Answer) => void>(), done: new Map<number, Answer>() };
  w.on('error', e => { console.error('the line to the folders broke:', e.message); if (line === l) line = null; for (const [id, f] of l.waiting) f({ id, ok: false, error: { message: 'EACCES: the line to the folders broke', code: 'EACCES' } }); });
  port1.on('message', m => { take(l, m); });
  w.unref(); port1.unref();
  return (line = l);
}
function take(l: NonNullable<typeof line>, { a, wait }: { a: Answer; wait: boolean }) {
  heard = true;
  if (wait) { l.done.set(a.id, a); return; }
  const f = l.waiting.get(a.id); l.waiting.delete(a.id); if (!l.waiting.size) l.port.unref(); f?.(a);
}
const send = (o: Order) => { connect().port.postMessage(o); };
function result(a: Answer): any {
  if (!a.ok) throw Object.assign(new Error(a.error.message), Object.fromEntries(Object.entries(a.error).filter(([k, v]) => k !== 'message' && v !== undefined)));
  const v = a.value as any, dirent = ([name, parent, kind]: [string, string, number]) => (KIND_LAST ? new (real.Dirent as any)(name, parent, kind) : new (real.Dirent as any)(name, kind, parent));
  if (v.dirents) return v.dirents.map(dirent);
  if (v.stats) return Object.assign(Object.create(v.big ? bigStats() : real.Stats.prototype), v.stats);
  return v.plain instanceof Uint8Array ? Buffer.from(v.plain.buffer, v.plain.byteOffset, v.plain.byteLength) : v.plain;
}
/** The order of its words changed between versions of Node. */
const KIND_LAST = new (real.Dirent as any)('a', 'b', real.constants.UV_DIRENT_DIR).isDirectory() === true;
let big: object | undefined; const bigStats = () => (big ??= Object.getPrototypeOf(real.statSync(path.dirname(process.execPath), { bigint: true })));
/** Asks a helper and waits for it on the spot. */
function ask(room: string, op: string, args: unknown[]): any {
  const l = connect(), id = next++, until = Date.now() + (heard ? MOST_WAIT : FIRST_WAIT);      // a thread that could not start says nothing
  Atomics.store(l.bell, 0, 0); l.port.postMessage({ room, ask: { id, op, args }, wait: true } satisfies Order);
  for (;;) {
    for (let m; (m = receiveMessageOnPort(l.port));) { const x = m.message; if (x.wait) take(l, x); else setImmediate(() => { take(l, x); }); }
    const a = l.done.get(id); if (a) { l.done.delete(id); return result(a); }
    if (Date.now() > until) throw Object.assign(new Error('EACCES: the helper of this folder does not answer'), { code: 'EACCES' });
    Atomics.wait(l.bell, 0, 0, 1000); Atomics.store(l.bell, 0, 0);
  }
}
/** The same without standing still. */
const later = (room: string, op: string, args: unknown[]): Promise<any> => new Promise((ok, no) => {
  const l = connect(), id = next++; l.port.ref();
  l.waiting.set(id, a => { try { ok(result(a)); } catch (e) { no(e as Error); } });
  l.port.postMessage({ room, ask: { id, op, args }, wait: false } satisfies Order);
});

// ---------- which folders are open

const flags = (root: string, write: boolean) => { const both = [root, path.join(root, '*')]; return [...both.map(p => `--allow-fs-read=${p}`), ...(write ? both.map(p => `--allow-fs-write=${p}`) : [])]; };
function open(root: string, write: boolean): Room { const r = { key: `room-${++count}`, root, write }; send({ open: r.key, kind: 'room', root, flags: flags(root, write) }); return r; }
/** Can the core open this itself? */
const mayRead = (p: string) => locked() && (process as any).permission.has('fs.read', path.resolve(p));
const lists = new Map<object, Given[]>();
/** The folders the owner gives to Atlas, all of them each time: what is not in the list any more is closed. by: who keeps the list (tests run several cores in one program). */
export function give(by: object, mine: Given[]): void {
  if (!asked()) return;
  if (mine.length) lists.set(by, mine); else lists.delete(by);
  const list: Given[] = []; for (const g of [...lists.values()].flat()) { const had = list.find(x => x.path === path.resolve(g.path)); if (had) had.write ||= g.write; else list.push({ ...g, path: path.isAbsolute(g.path) ? path.resolve(g.path) : g.path }); }
  // To Node a star at the end of a path means "and everything that starts like this".
  const within = (a: string, b: string) => fold(a).startsWith(fold(b.endsWith(path.sep) ? b : b + path.sep));
  const want = list.filter(g => path.isAbsolute(g.path) && !g.path.includes('*') && !(g.file && (mayRead(g.path) || list.some(x => !x.file && within(g.path, x.path))))), keep: Room[] = [];
  for (const r of rooms) if (want.some(g => g.path === r.root && g.write === r.write)) keep.push(r); else send({ close: r.key });
  for (const g of want) if (!keep.some(r => r.root === g.path && r.write === g.write)) keep.push(open(g.path, g.write));
  rooms = keep.sort((a, b) => b.root.length - a.root.length);               // the innermost first
}
export const given = (): Given[] => rooms.map(r => ({ path: r.root, write: r.write }));
/** The room a path belongs to, and the path as that room spells its own folder. */
function roomOf(p: unknown): { room: Room; p: string } | null {
  if (!rooms.length || (typeof p !== 'string' && !(p instanceof URL))) return null;
  const full = path.resolve(typeof p === 'string' ? p : fileURLToPath(p as URL)), f = fold(full);
  for (const r of rooms) {
    const root = fold(r.root); if (f === root) return { room: r, p: r.root };
    const from = root.endsWith(path.sep) ? root : root + path.sep; if (f.startsWith(from)) return { room: r, p: r.root + full.slice(r.root.length) };
  }
  return null;
}

/** For choosing a folder that Atlas does not have yet: the names of folders and files everywhere, and no way to open one. Ended when nobody chooses any more. */
let looking: NodeJS.Timeout | null = null;
const look = (op: string) => (...args: unknown[]) => {
  if (!locked()) return op === 'realpathSync.native' ? real.realpathSync.native(args[0] as string) : (real as any)[op](...args);
  if (looking) clearTimeout(looking); else send({ open: LOOK, kind: 'look', root: path.parse(process.execPath).root, flags: ['--allow-fs-read=*'] });
  looking = setTimeout(() => { looking = null; send({ close: LOOK }); }, 60_000); looking.unref();
  return ask(LOOK, op, args);
};
export const chooser = {
  existsSync: look('existsSync') as typeof real.existsSync, statSync: look('statSync') as typeof real.statSync,
  readdirSync: look('readdirSync') as typeof real.readdirSync, realpath: look('realpathSync.native') as (p: string) => string,
};
/** A moment of work in a folder that is not given for longer, such as making the new folder the owner named. */
export function forMoment<T>(where: string, work: () => T, write = true): T {
  const folder = path.resolve(where);       // as Node spells it: on Windows C:/models is C:\models
  if (!locked() || roomOf(folder) || folder.includes('*') || (!write && mayRead(folder))) return work();
  const r = open(folder, write), before = rooms; rooms = [r, ...rooms];
  try { return work(); } finally { rooms = before; send({ close: r.key }); }
}

// ---------- the words of node:fs

const DENIED = (e: any) => (e?.code === 'ERR_ACCESS_DENIED' ? Object.assign(new Error(`EACCES: permission denied, '${e.resource ?? ''}' is not open to Atlas`), { code: 'EACCES', errno: -13, path: e.resource }) : e);
/** Linux shows every folder once more under the number of a program. Nothing of Atlas goes that way. */
const BACK = /^\/proc\/[^/]+\/(?:task\/[^/]+\/)?(?:root|cwd)(?:\/|$)/;
/** Where a name of Atlas's own really is, also when it is not there yet. */
function place(p: string, deep = 0): string {
  try { return real.realpathSync.native(p); } catch { /* not there, or a link that leads nowhere */ }
  let to: string | null = null; try { to = real.readlinkSync(p); } catch { /* no link */ }
  const up = path.dirname(p); if (deep > 40 || up === p) return p;
  return to === null ? path.join(place(up, deep + 1), path.basename(p)) : place(path.resolve(up, to), deep + 1);
}
/** Node looks only at the name. A link in a folder of Atlas may lead out of it, when a command left it there: what it leads to must be open to Atlas too. */
function notOut(p: unknown, scope: 'fs.read' | 'fs.write') {
  if (!locked() || (typeof p !== 'string' && !(p instanceof URL))) return;
  const full = path.resolve(typeof p === 'string' ? p : fileURLToPath(p)), at = place(full);
  if (at === full || (process as any).permission.has(scope, at)) return;
  const r = roomOf(at); if (r && (scope === 'fs.read' || r.room.write)) return;
  throw Object.assign(new Error(`EACCES: permission denied, '${full}' is a link that leads outside of Atlas`), { code: 'EACCES', errno: -13, path: full });
}
const READS = new Set(['readFileSync', 'readdirSync']), WRITES = new Set(['writeFileSync', 'appendFileSync', 'truncateSync', 'chmodSync', 'mkdirSync', 'mkdtempSync', 'utimesSync']);
const scopeOf = (how: unknown) => (how === undefined || how === 'r' || (typeof how === 'number' && !(how & (real.constants.O_WRONLY | real.constants.O_RDWR | real.constants.O_CREAT))) ? 'fs.read' : 'fs.write');
const own = <T>(f: () => T): T => { try { return f(); } catch (e) { throw DENIED(e); } };
const plain = (a: unknown) => (a && typeof a === 'object' && !ArrayBuffer.isView(a) ? Object.fromEntries(Object.entries(a).filter(([k, v]) => k !== 'signal' && typeof v !== 'function')) : a);
/** A call with one path. */
const one = (op: string) => (p: any, ...more: any[]): any => { const r = roomOf(p); if (!r && locked() && typeof p === 'string' && p.includes('/proc/') && BACK.test(path.resolve(p))) throw Object.assign(new Error(`EACCES: permission denied, '${p}'`), { code: 'EACCES', path: p }); return r ? ask(r.room.key, op, [r.p, ...more.map(plain)]) : own(() => { if (READS.has(op)) notOut(p, 'fs.read'); else if (WRITES.has(op)) notOut(p, 'fs.write'); return (real as any)[op](p, ...more); }); };

// A file that a helper has open has a number the system never gives.
const FAR = 1_000_000_000, far = new Map<number, { key: string; fd: number }>();
const openSync = (p: any, ...more: any[]): number => { const r = roomOf(p); if (!r) return own(() => { notOut(p, scopeOf(more[0])); return (real as any).openSync(p, ...more); }); const n = FAR + next++; far.set(n, { key: r.room.key, fd: ask(r.room.key, 'openSync', [r.p, ...more]) }); return n; };
const closeSync = (fd: number) => { const f = far.get(fd); if (!f) { real.closeSync(fd); return; } far.delete(fd); ask(f.key, 'closeSync', [f.fd]); };
const readSync = (fd: number, b: any, ...more: any[]): number => {
  const f = far.get(fd); if (!f) return (real as any).readSync(fd, b, ...more);
  const o = typeof more[0] === 'object' && more[0] ? more[0] : { offset: more[0], length: more[1], position: more[2] }, at = o.offset ?? 0, n = o.length ?? b.byteLength - at;
  let got = 0; while (got < n) { const x: Buffer = ask(f.key, 'readSync', [f.fd, Math.min(PIECE, n - got), typeof o.position === 'number' ? o.position + got : null]); if (!x.length) break; Buffer.from(b.buffer, b.byteOffset, b.byteLength).set(x, at + got); got += x.length; }
  return got;
};
const writeSync = (fd: number, d: any, ...more: any[]): number => { const f = far.get(fd); if (!f) return (real as any).writeSync(fd, d, ...more); return typeof d === 'string' ? ask(f.key, 'writeSync', [f.fd, d, ...more]) : ask(f.key, 'writeSync', [f.fd, Buffer.from(d.buffer, d.byteOffset + (more[0] ?? 0), more[1] ?? d.byteLength - (more[0] ?? 0)), 0, undefined, more[2] ?? null]); };
const fstatSync = (fd: number, ...more: any[]): any => { const f = far.get(fd); return f ? ask(f.key, 'fstatSync', [f.fd, ...more]) : (real as any).fstatSync(fd, ...more); };

/** A whole file, by its path or by the number of one that is open. */
const whole = one('readFileSync'), readFileSync = (p: any, ...more: any[]): any => {
  if (typeof p !== 'number' || !far.has(p)) return whole(p, ...more);
  const all: Buffer[] = []; for (;;) { const b = Buffer.allocUnsafe(PIECE), n = readSync(p, b, 0, PIECE, null); if (!n) break; all.push(b.subarray(0, n)); }
  const b = Buffer.concat(all), as = typeof more[0] === 'string' ? more[0] : more[0]?.encoding; return as ? b.toString(as) : b;
};
const together = (a: any, b: any) => { const x = roomOf(a), y = roomOf(b); return { x, y, same: x?.room === y?.room }; };
function copyFileSync(a: any, b: any, mode = 0) {
  const { x, y, same } = together(a, b);
  if (same) return x ? ask(x.room.key, 'copyFileSync', [x.p, y!.p, mode]) : own(() => { notOut(a, 'fs.read'); notOut(b, 'fs.write'); real.copyFileSync(a, b, mode); });
  // From one helper to another, or to Atlas's own folder: no program can open both, so it goes through here in pieces.
  const from = openSync(a, 'r'); try {
    const st = fstatSync(from), to = openSync(b, mode & real.constants.COPYFILE_EXCL ? 'wx' : 'w', st.mode & 0o777);
    try { const piece = Buffer.allocUnsafe(PIECE); for (let n; (n = readSync(from, piece, 0, PIECE, null)) > 0;) for (let at = 0; at < n;) at += writeSync(to, piece, at, n - at); } finally { closeSync(to); }
  } finally { closeSync(from); }
}
function cpSync(a: string, b: string, o: real.CopySyncOptions = {}) {
  if (!roomOf(a) && !roomOf(b) && !locked()) { real.cpSync(a, b, o); return; }
  const st = fs.lstatSync(a);
  if (st.isSymbolicLink()) { const to = fs.readlinkSync(a), full = path.resolve(path.dirname(a), to); let dir = false; try { dir = fs.statSync(full).isDirectory(); } catch { /* it leads nowhere, or out of the folder */ } fs.rmSync(b, { force: true }); fs.symlinkSync(o.verbatimSymlinks ? to : full, b, dir ? 'dir' : 'file'); return; }
  if (st.isDirectory()) { if (!o.recursive) throw Object.assign(new Error(`EISDIR: ${a} is a folder`), { code: 'ERR_FS_EISDIR' }); fs.mkdirSync(b, { recursive: true }); for (const n of fs.readdirSync(a)) cpSync(path.join(a, n), path.join(b, n), o); return; }
  if (st.isFile()) copyFileSync(a, b);
}
function renameSync(a: any, b: any) {
  const { x, y, same } = together(a, b);
  if (same) { if (x) ask(x.room.key, 'renameSync', [x.p, y!.p]); else own(() => { real.renameSync(a, b); }); return; }
  throw Object.assign(new Error(`EXDEV: cross-device link not permitted, rename '${a}' -> '${b}'`), { code: 'EXDEV', errno: -18, syscall: 'rename', path: a, dest: b });
}
/** Node makes no links at all in a locked program. The system's own small program makes the one that is wanted. */
function symlinkSync(to: any, at: any, type?: any) {
  if (!locked()) { real.symlinkSync(to, at, type); return; }
  const r = roomOf(at); if (r && !r.room.write) throw Object.assign(new Error(`EACCES: permission denied, symlink '${at}'`), { code: 'EACCES', path: at });
  if (!r && !(process as any).permission.has('fs.write', at)) throw Object.assign(new Error(`EACCES: permission denied, symlink '${at}'`), { code: 'EACCES', path: at });
  if (r) ask(r.room.key, 'statSync', [path.dirname(r.p)]);                   // never through a link that leads out
  if (!WIN) { execFileSync('/bin/ln', ['-s', '--', String(to), String(at)].filter(a => !(MAC && a === '--')), { stdio: 'ignore' }); return; }
  if (/["%\r\n]/.test(`${to}${at}`)) throw Object.assign(new Error('EINVAL: this link cannot be made'), { code: 'EINVAL' });
  execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/s', '/c', `"mklink ${type === 'junction' ? '/J ' : type === 'dir' ? '/D ' : ''}"${at}" "${to}""`], { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true } as any);
}

/** A call that does not stand still, for the calls with a promise. */
const soon = (op: string, usual: (...a: any[]) => Promise<any>) => async (p: any, ...more: any[]) => { const r = roomOf(p); try { if (!r && READS.has(op)) notOut(p, 'fs.read'); else if (!r && WRITES.has(op)) notOut(p, 'fs.write'); return await (r ? later(r.room.key, op, [r.p, ...more.map(plain)]) : usual(p, ...more)); } catch (e) { throw DENIED(e); } };
const promises = { ...real.promises,
  readFile: soon('readFileSync', real.promises.readFile), writeFile: soon('writeFileSync', real.promises.writeFile), readdir: soon('readdirSync', real.promises.readdir as any), stat: soon('statSync', real.promises.stat), lstat: soon('lstatSync', real.promises.lstat),
  open: held, rm: soon('rmSync', real.promises.rm), mkdir: soon('mkdirSync', real.promises.mkdir),
  copyFile: async (a: any, b: any, mode = 0) => { const { x, y, same } = together(a, b); if (same && x) await later(x.room.key, 'copyFileSync', [x.p, y!.p, mode]); else if (same) { notOut(a, 'fs.read'); notOut(b, 'fs.write'); await real.promises.copyFile(a, b, mode).catch(e => { throw DENIED(e); }); } else copyFileSync(a, b, mode); },
};
/** A file in a folder of the owner that is held open: as much of Node's own handle as Atlas uses. Anything else it is asked for is missing and fails at once. */
async function held(p: any, flags: any = 'r', mode?: any): Promise<any> {
  const r = roomOf(p); if (!r) { notOut(p, scopeOf(flags)); return real.promises.open(p, flags, mode).catch(e => { throw DENIED(e); }); }
  const fd: number = await later(r.room.key, 'openSync', [r.p, flags, mode]); let mine = true;
  return { stat: () => later(r.room.key, 'fstatSync', [fd]), createReadStream: (o: any = {}) => { mine = false; return pieces(r, o, async () => fd); },      // the stream closes it
    close: async () => { if (mine) { mine = false; await later(r.room.key, 'closeSync', [fd]); } } };
}
const rm = (p: any, o: any, done?: any) => { const cb = done ?? o; promises.rm(p, done ? o : undefined).then(() => cb(null), cb); };

// Files read and written piece by piece.
function createReadStream(p: any, o?: any): any {
  const r = roomOf(p); if (!r) { notOut(p, 'fs.read'); return real.createReadStream(p, o); }
  const a = typeof o === 'string' ? { encoding: o } : o ?? {}; return pieces(r, a, () => later(r.room.key, 'openSync', [r.p, a.flags ?? 'r']));
}
function pieces(r: { room: { key: string } }, a: any, open: () => Promise<number>): Readable {
  let fd = -1, at = a.start ?? 0; const end = a.end ?? Infinity;
  return new Readable({ highWaterMark: 1 << 16, encoding: a.encoding, signal: a.signal,
    construct(cb) { open().then(n => { fd = n; cb(); }, cb); },
    read(n) { const want = Math.min(Math.max(n, 1 << 18), end - at + 1); if (want <= 0) { this.push(null); return; } later(r.room.key, 'readSync', [fd, want, at]).then((b: Buffer) => { at += b.length; this.push(b.length ? b : null); }, e => { this.destroy(e); }); },
    destroy(e, cb) { if (fd < 0) { cb(e); return; } later(r.room.key, 'closeSync', [fd]).then(() => { cb(e); }, () => { cb(e); }); } });
}
function createWriteStream(p: any, o?: any): any {
  const r = roomOf(p); if (!r) { notOut(p, 'fs.write'); return real.createWriteStream(p, o); }
  const a = typeof o === 'string' ? { encoding: o } : o ?? {}; let fd = -1;
  return new Writable({ signal: a.signal,
    construct(cb) { later(r.room.key, 'openSync', [r.p, a.flags ?? 'w', a.mode]).then(n => { fd = n; cb(); }, cb); },
    write(b: Buffer, _e, cb) { const go = async () => { for (let at = 0; at < b.length;) at += await later(r.room.key, 'writeSync', [fd, b.subarray(at), 0, undefined, null]); }; go().then(() => { cb(); }, cb); },
    destroy(e, cb) { if (fd < 0) { cb(e); return; } later(r.room.key, 'closeSync', [fd]).then(() => { cb(e); }, () => { cb(e); }); } });
}

const realpathSync: any = one('realpathSync');
realpathSync.native = (p: any, ...more: any[]) => { const r = roomOf(p); return r ? ask(r.room.key, 'realpathSync.native', [r.p, ...more]) : own(() => real.realpathSync.native(p, ...more)); };
const ONE = ['statSync', 'lstatSync', 'accessSync', 'readdirSync', 'writeFileSync', 'appendFileSync', 'truncateSync', 'mkdirSync', 'mkdtempSync', 'chmodSync', 'utimesSync', 'statfsSync', 'readlinkSync', 'rmSync', 'rmdirSync', 'unlinkSync'];

const fs = { ...real, ...Object.fromEntries(ONE.map(n => [n, one(n)])),
  existsSync: (p: any) => { const r = roomOf(p); try { return r ? ask(r.room.key, 'existsSync', [r.p]) : real.existsSync(p); } catch { return false; } },
  readFileSync, realpathSync, openSync, closeSync, readSync, writeSync, fstatSync, copyFileSync, cpSync, renameSync, symlinkSync, promises, rm, createReadStream, createWriteStream,
} as unknown as typeof real;
export default fs;

/** For the few files that check places of the system and of the owner and never open a file there (startup.ts, confine.ts): names are seen everywhere. */
const first = (op: string) => { const usual: any = op === 'realpathSync.native' ? realpathSync.native : (fs as any)[op], wide = look(op); return (...a: any[]) => { try { return usual(...a); } catch (e: any) { if (!locked() || e?.code !== 'EACCES') throw e; return wide(...a); } }; };
export const names = { ...fs, existsSync: (p: any) => fs.existsSync(p) || (locked() && !roomOf(p) && !(process as any).permission.has('fs.read', p) && chooser.existsSync(p)),
  ...Object.fromEntries(['statSync', 'lstatSync', 'accessSync', 'readdirSync'].map(n => [n, first(n)])), realpathSync: Object.assign(first('realpathSync'), { native: first('realpathSync.native') }),
} as unknown as typeof real;
