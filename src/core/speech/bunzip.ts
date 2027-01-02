// Opens a .tar.bz2: Node.js has no bzip2, and not every computer has a program for it. Written after the public description of the format.
// The archive was checked against its fingerprint before, and what comes out is checked again (see model.ts), so damage is only noticed here, not looked for.
import fs from '../rooms/fs.ts';
import path from 'node:path';

const BAD = 'The archive is damaged.';
const FAST = 10, READ = 1 << 20;

/** Bits, first the highest of every byte, from a file that is read piece by piece. */
class Bits {
  private fd: number; private buf = Buffer.allocUnsafe(READ); private at = 0; private end = 0; private acc = 0; private n = 0; private past = 0;
  constructor(fd: number) { this.fd = fd; }
  private fill() {
    while (this.n <= 24) {
      if (this.at === this.end) { this.at = 0; this.end = fs.readSync(this.fd, this.buf, 0, READ, null); }
      // A little beyond the end is read as nothing, because looking ahead goes there. More than that is a broken file.
      let b = 0; if (this.end) b = this.buf[this.at++]; else if (++this.past > 8) throw new Error(BAD);
      this.acc = (this.acc << 8) | b; this.n += 8;
    }
  }
  /** The next bits (up to 24) without taking them. */
  peek(k: number): number { if (this.n < k) this.fill(); return (this.acc >>> (this.n - k)) & ((1 << k) - 1); }
  skip(k: number) { this.n -= k; }
  take(k: number): number { const v = this.peek(k); this.n -= k; return v; }
  toByte() { this.n -= this.n % 8; }
}

type Table = { fast: Uint16Array; limit: Int32Array; base: Int32Array; perm: Uint16Array; most: number };
function table(lens: Uint8Array): Table {
  let most = 0; const count = new Int32Array(22); for (const l of lens) { count[l]++; if (l > most) most = l; }
  const perm = new Uint16Array(lens.length), limit = new Int32Array(22).fill(-1), base = new Int32Array(22), fast = new Uint16Array(1 << FAST);
  let code = 0, k = 0;
  for (let l = 1; l <= most; l++) {
    base[l] = k - code;
    for (let s = 0; s < lens.length; s++) if (lens[s] === l) {
      if (code >= 1 << l) throw new Error(BAD);
      if (l <= FAST) fast.fill((s << 5) | l, code << (FAST - l), (code + 1) << (FAST - l));
      perm[k++] = s; code++;
    }
    limit[l] = count[l] ? code - 1 : -1; code <<= 1;
  }
  return { fast, limit, base, perm, most };
}
function symbol(b: Bits, t: Table): number {
  const f = t.fast[b.peek(FAST)]; if (f) { b.skip(f & 31); return f >> 5; }
  for (let l = FAST + 1; l <= t.most; l++) { const c = b.peek(l); if (t.limit[l] >= 0 && c <= t.limit[l]) { b.skip(l); const s = t.base[l] + c; if (s < 0 || s >= t.perm.length) break; return t.perm[s]; } }
  throw new Error(BAD);
}

/** Every piece that comes out, in order. A piece is only good until the next one is asked for. */
export function* bunzip(fd: number): Generator<Buffer> {
  const b = new Bits(fd), out = Buffer.allocUnsafe(READ), tt = new Uint32Array(900_000), sel = new Uint8Array(18_002), mtf = new Uint8Array(256); let o = 0;
  if (b.take(24) !== 0x425A68) throw new Error(BAD);
  const size = b.take(8) - 48; if (size < 1 || size > 9) throw new Error(BAD); const most = size * 100_000;
  for (;;) {
    const a = b.take(24), z = b.take(24); b.take(16); b.take(16);
    if (a === 0x177245 && z === 0x385090) break;
    if (a !== 0x314159 || z !== 0x265359 || b.take(1)) throw new Error(BAD);
    const origin = b.take(24), used = b.take(16); let n = 0;
    for (let i = 0; i < 16; i++) if (used & (0x8000 >> i)) { const some = b.take(16); for (let j = 0; j < 16; j++) if (some & (0x8000 >> j)) mtf[n++] = i * 16 + j; }
    const tables = b.take(3), sels = b.take(15), alpha = n + 2; if (!n || tables < 2 || tables > 6 || !sels || sels > 18_002) throw new Error(BAD);
    const order = [0, 1, 2, 3, 4, 5];
    for (let i = 0; i < sels; i++) { let j = 0; while (b.take(1)) if (++j >= tables) throw new Error(BAD); const [v] = order.splice(j, 1); order.unshift(v); sel[i] = v; }
    const T: Table[] = [];
    for (let t = 0; t < tables; t++) {
      const lens = new Uint8Array(alpha); let l = b.take(5);
      for (let i = 0; i < alpha; i++) { for (;;) { if (l < 1 || l > 20) throw new Error(BAD); if (!b.take(1)) break; l += b.take(1) ? -1 : 1; } lens[i] = l; }
      T.push(table(lens));
    }
    // The bytes of the block, still in their sorted order.
    const count = new Uint32Array(257), eob = n + 1; let len = 0, run = 0, bit = 1, group = 0, left = 0, t = T[0];
    for (;;) {
      if (!left) { if (group >= sels) throw new Error(BAD); t = T[sel[group++]]; left = 50; } left--;
      const s = symbol(b, t);
      if (s < 2) { if (bit > 1 << 20) throw new Error(BAD); run += bit << s; bit <<= 1; continue; }
      if (run) { const v = mtf[0]; if (len + run > most) throw new Error(BAD); tt.fill(v, len, len + run); count[v + 1] += run; len += run; run = 0; } bit = 1;
      if (s === eob) break;
      const v = mtf[s - 1]; if (len >= most) throw new Error(BAD); mtf.copyWithin(1, 0, s - 1); mtf[0] = v; tt[len++] = v; count[v + 1]++;
    }
    if (origin >= len) throw new Error(BAD);
    for (let i = 1; i < 257; i++) count[i] += count[i - 1];
    for (let i = 0; i < len; i++) tt[count[tt[i] & 255]++] |= i << 8;
    // Back in their order. Four the same in a row are followed by how many more of them there are.
    let p = tt[origin] >>> 8, same = 0, last = -1;
    for (let i = 0; i < len; i++) {
      const e = tt[p], v = e & 255; p = e >>> 8;
      if (same === 4) { for (let left2 = v; left2 > 0;) { const k = Math.min(left2, READ - o); out.fill(last, o, o + k); o += k; left2 -= k; if (o === READ) { yield out; o = 0; } } same = 0; last = -1; continue; }
      if (v === last) same++; else { same = 1; last = v; }
      out[o++] = v; if (o === READ) { yield out; o = 0; }
    }
  }
  if (o) yield out.subarray(0, o);
}

/** Takes the wanted files out of a .tar.bz2 and puts them straight into the folder, whatever folder they are in there. Nothing else is written. */
export function takeOut(archive: string, dest: string, want: Record<string, number>, tell: (percent: number) => void = () => {}): void {
  const fd = fs.openSync(archive, 'r'), got = new Set<string>(), all = Object.values(want).reduce((a, b) => a + b, 0); let out = -1, done = 0, told = -1;
  try {
    let head = Buffer.alloc(0), body = 0, pad = 0;
    for (let c of bunzip(fd)) while (c.length) {
      if (body) { const k = Math.min(body, c.length); if (out >= 0) { fs.writeSync(out, c, 0, k); done += k; const p = Math.floor(done / all * 100); if (p !== told) tell(told = p); } body -= k; c = c.subarray(k); if (!body && out >= 0) { fs.closeSync(out); out = -1; } continue; }
      if (pad) { const k = Math.min(pad, c.length); pad -= k; c = c.subarray(k); continue; }
      const k = Math.min(512 - head.length, c.length); head = Buffer.concat([head, c.subarray(0, k)]); c = c.subarray(k); if (head.length < 512) continue;
      const h = head; head = Buffer.alloc(0); if (!h[0]) continue;                     // the empty end
      const text = (from: number, n: number) => h.toString('latin1', from, from + n).split('\0')[0].trim(), size = Number.parseInt(text(124, 12) || '0', 8), name = path.posix.basename(text(0, 100));
      if (!Number.isSafeInteger(size) || size < 0) throw new Error(BAD);
      body = size; pad = (512 - size % 512) % 512;
      if ((h[156] === 48 || h[156] === 0) && Object.hasOwn(want, name) && want[name] === size && !got.has(name)) { got.add(name); out = fs.openSync(path.join(dest, name), 'wx'); }
    }
    if (body || got.size !== Object.keys(want).length) throw new Error(BAD);
  } finally { if (out >= 0) fs.closeSync(out); fs.closeSync(fd); }
}
