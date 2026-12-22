// Files a brain made for the person it answered: a small website, a script, a letter.
//
// Nothing here touches the disk. The files are held in memory for one hour, only the person who asked can
// fetch them, and always as a download: a page a brain wrote is never opened under Atlas's own address.
// A name comes from a brain, so it is cleaned here once, and both the download and the zip use the clean one.
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type http from 'node:http';

export type FileCard = { id: string; name: string; size: number };
type Held = FileCard & { jobId: string; userId: string; at: number; bytes: Buffer };

const MB = 1024 * 1024;
export const LIMITS = { files: 20, job: 5 * MB, person: 20 * MB, all: 100 * MB, keepMs: 60 * 60_000 };
const mb = (n: number) => `${Math.round(n / MB)} MB`;

// ---------- names

// Control characters, the ones that turn text around or cannot be seen, and what Windows does not allow in a name.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const MAX_PIECE = 120, MAX_DEPTH = 8;   // bytes in one folder or file name; folders inside each other

/** Shortens to so many bytes without cutting a letter in half. A short ending such as ".html" is kept. */
function shorten(s: string, max: number): string {
  if (Buffer.byteLength(s) <= max) return s;
  const dot = s.lastIndexOf('.'), end = dot > 0 && Buffer.byteLength(s.slice(dot)) <= 16 ? s.slice(dot) : '';
  let head = '';
  for (const c of end ? s.slice(0, dot) : s) { if (Buffer.byteLength(head + c + end) > max) break; head += c; }
  return head.replace(/[. ]+$/, '') + end;
}
/** A safe name, with folders if it has any ("site/index.html"). Throws when nothing usable is left. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('The file needs a name, for example index.html.');
  const pieces = raw.slice(0, 2000).toWellFormed().normalize('NFC').replace(UNSEEN, '').replace(/\\/g, '/').replace(/^\s*[a-z]:/i, '').split('/')
    .map(p => p.replace(/[<>:"|?*\ufffd]/g, '-').trim().replace(/[. ]+$/, '').replace(/^\.{2,}/, '.'))   // ".." and "." become nothing; ".gitignore" stays
    .filter(p => p)
    .map(p => shorten(RESERVED.test(p.split('.')[0].trim()) ? '_' + p : p, MAX_PIECE));
  if (!pieces.length) throw new Error('The file needs a name, for example index.html.');
  if (pieces.length > MAX_DEPTH) throw new Error('That is too many folders inside each other. Use a shorter name.');
  return pieces.join('/');
}
const baseName = (name: string) => name.slice(name.lastIndexOf('/') + 1);
const keyOf = (name: string) => name.toLowerCase();       // Windows and macOS see "Index.html" and "index.html" as one file

// ---------- a zip, stored without packing

export function makeZip(files: { name: string; bytes: Buffer; at: number }[]): Buffer {
  const parts: Buffer[] = [], list: Buffer[] = []; let at = 0;
  for (const f of files) {
    const name = Buffer.from(cleanName(f.name)), crc = zlib.crc32(f.bytes), d = new Date(f.at);
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), day = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    // What the entry in front of the file and its line in the list at the end have in common.
    const same = Buffer.alloc(26);
    same.writeUInt16LE(20, 0); same.writeUInt16LE(0x0800, 2);     // version 2.0; the name is UTF-8
    same.writeUInt16LE(time, 6); same.writeUInt16LE(day, 8); same.writeUInt32LE(crc, 10);
    same.writeUInt32LE(f.bytes.length, 14); same.writeUInt32LE(f.bytes.length, 18); same.writeUInt16LE(name.length, 22);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE((0o100644 << 16) >>> 0, 6); rest.writeUInt32LE(at, 10);      // an ordinary file, readable, not a program
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), same, name, f.bytes);
    list.push(Buffer.from('PK\x01\x02\x14\x03', 'latin1'), same, rest, name);
    at += 30 + name.length + f.bytes.length;
  }
  const index = Buffer.concat(list), end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(index.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, index, end]);
}

// ---------- the files

export class Handed {
  private held = new Map<string, Held>(); private now: () => number; private timer: NodeJS.Timeout;
  constructor(now: () => number = Date.now) {
    this.now = now;
    this.timer = setInterval(() => this.sweep(), 60_000); this.timer.unref();
  }
  private sweep() { const old = this.now() - LIMITS.keepMs; for (const f of this.held.values()) if (f.at <= old) this.held.delete(f.id); }
  private of(jobId: string, userId: string): Held[] { this.sweep(); return [...this.held.values()].filter(f => f.jobId === jobId && f.userId === userId); }

  /** Keeps one file for the person who asked. The same name again in the same answer replaces the earlier one. */
  give(jobId: string, userId: string, rawName: unknown, content: unknown): FileCard & { replaced: boolean } {
    if (typeof content !== 'string') throw new Error('The content of the file must be text.');
    const name = cleanName(rawName), bytes = Buffer.from(content), key = keyOf(name);
    const job = this.of(jobId, userId), before = job.find(f => keyOf(f.name) === key);
    const sum = (list: Held[]) => list.reduce((n, f) => n + (f === before ? 0 : f.bytes.length), bytes.length);
    if (!before && job.length >= LIMITS.files) throw new Error(`One answer can hand over ${LIMITS.files} files at most. Put more into each file.`);
    if (sum(job) > LIMITS.job) throw new Error(`The files of one answer can be ${mb(LIMITS.job)} together at most.`);
    // A file and a folder of one name cannot both be unpacked.
    if (job.some(f => f !== before && (keyOf(f.name).startsWith(key + '/') || key.startsWith(keyOf(f.name) + '/')))) throw new Error('There is already a file or a folder with that name. Choose another name.');
    // Room is made before anything is kept. A person over their own share loses their own oldest. When everyone's
    // together are too many, the same: nobody pushes out somebody else's, except the owner, whose PC this is.
    const all = [...this.held.values()], go = new Set<Held>();
    const free = (list: Held[], max: number) => {
      const old = list.filter(f => f.jobId !== jobId).sort((a, b) => a.at - b.at);
      while (sum(list.filter(f => !go.has(f))) > max) { const f = old.find(x => !go.has(x)); if (!f) return false; go.add(f); }
      return true;
    };
    free(all.filter(f => f.userId === userId), LIMITS.person);
    const spare = sum(all.filter(f => !go.has(f))) - LIMITS.all;
    if (spare > 0) {
      const mine = all.filter(f => f.userId === userId), others = sum(all) - sum(mine);
      if (!free(mine, LIMITS.all - others) && !(userId === 'owner' && free(all, LIMITS.all))) throw new Error('There is no room for more files right now. Try again in an hour, or give the content in the answer.');
    }
    for (const f of go) this.held.delete(f.id);
    const file: Held = { id: before?.id ?? crypto.randomBytes(8).toString('hex'), name, size: bytes.length, jobId, userId, at: this.now(), bytes };
    this.held.set(file.id, file);
    return { id: file.id, name, size: file.size, replaced: !!before };
  }
  /** What a screen shows under an answer: only the files made for this person. */
  list(jobId: string, userId: string): FileCard[] { return this.of(jobId, userId).map(({ id, name, size }) => ({ id, name, size })); }
  /** The hour starts when the answer is finished, however long it took to write. */
  finished(jobId: string) { this.sweep(); for (const f of this.held.values()) if (f.jobId === jobId) f.at = this.now(); }
  forget(userId: string) { for (const f of this.held.values()) if (f.userId === userId) this.held.delete(f.id); }
  close() { clearInterval(this.timer); this.held.clear(); }

  /** Answers a request for one file, or for all of an answer as a zip. Somebody else's file looks the same as none. */
  send(res: http.ServerResponse, headers: Record<string, string>, userId: string, jobId: string, fileId?: string) {
    const files = this.of(jobId, userId).filter(f => fileId === undefined || f.id === fileId);
    if (!files.length) throw Object.assign(new Error('That file is not there any more. Files are kept for one hour. Ask for it again.'), { status: 404 });
    const one = fileId !== undefined, top = files[0].name.split('/')[0];
    const name = one ? baseName(files[0].name) : (files[0].name !== top && files.every(f => f.name.startsWith(top + '/')) ? top : 'Atlas files') + '.zip';
    const body = one ? files[0].bytes : makeZip(files);
    res.writeHead(200, { ...headers, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'",
      'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length), 'Content-Disposition': attachment(name) });
    res.end(body);
  }
}

/** A plain name for old browsers and the full one for the rest (RFC 6266, RFC 5987). */
export function attachment(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\%]/g, '_');
  const full = encodeURIComponent(name).replace(/['()*!]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${plain}"; filename*=UTF-8''${full}`;
}
