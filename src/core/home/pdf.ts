// The words of a PDF, for a question about a document in the Home chat. Small on purpose: it reads text and nothing else.
//
//   - A PDF is a file of strangers. Nothing in it is run, no picture is unpacked, no address in it is opened, and nothing is written.
//   - Everything has a limit: size, pages, time, how much a packed part may grow, how deep things may be nested. What is over
//     a limit ends the reading, never Atlas. It works in small slices, so everything else goes on meanwhile.
//   - The usual kinds are read: plain and packed (Flate) parts, both kinds of list of contents, and one made anew when that list is
//     broken, simple fonts, and fonts that say which letters they mean. A PDF that is locked, or only holds pictures of pages, is said to be so.
import zlib from 'node:zlib';

export const MOST_PDF = 25_000_000, MOST_PAGES = 400;
const PIECE = 16_000_000, ALL = 160_000_000, TIME = 30_000, SLICE = 12, LETTERS = 2_000_000, DEEP = 40, TOKENS = 300_000, OBJECTS = 1_000_000;
export type PdfText = { pages: string[]; total: number; pictures: number[]; stopped: boolean };

const no = (m: string, status = 422) => Object.assign(new Error(m), { status });
export const LOCKED = 'This PDF is locked, so I cannot read it. Open it yourself, and send a photo or a screenshot of the page instead.';
export const SCANNED = 'This PDF has only pictures of pages. Send a photo or screenshot of the page instead.';
const BROKEN = 'This PDF could not be read. It may be damaged. Send a photo or screenshot of the page instead.', EMPTY = 'I found no words in this PDF. Send a photo or screenshot of the page instead.';
const ODD = 'The letters in this PDF are stored in a way I cannot read. Send a photo or screenshot of the page instead.';
/** Something went over a limit: what was read until then still counts. */
class Limit extends Error {}

class Name { v: string; constructor(v: string) { this.v = v; } }
class Str { v: string; constructor(v: string) { this.v = v; } }
class Ref { n: number; constructor(n: number) { this.n = n; } }
class Op { v: string; constructor(v: string) { this.v = v; } }
type Dict = Map<string, Val>;
class Stream { d: Dict; from: number; to: number; constructor(d: Dict, from: number, to: number) { this.d = d; this.from = from; this.to = to; } }
type Val = null | boolean | number | Name | Str | Ref | Op | Val[] | Dict | Stream | undefined;

const WHITE = new Set([0, 9, 10, 12, 13, 32]), WORD = /[^\0\t\n\f\r ()<>[\]{}/%]+/y;
const END = new Op(''), ESC: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };

/** Reads one thing after the other from a text. It only ever goes forward. */
class Lex {
  s: string; p: number; private left = TOKENS;
  constructor(s: string, p = 0) { this.s = s; this.p = p; }
  next(): Val {
    const { s } = this;
    for (;;) { const c = s.charCodeAt(this.p); if (WHITE.has(c)) this.p++; else if (c === 37) { while (this.p < s.length && s.charCodeAt(this.p) !== 10 && s.charCodeAt(this.p) !== 13) this.p++; } else break; }
    if (this.p >= s.length) return END;
    if (--this.left < 0) throw new Limit('too many parts');
    const c = s[this.p];
    if (c === '/') { this.p++; const w = this.word(); return new Name(w.includes('#') ? w.replace(/#([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))) : w); }
    if (c === '(') return this.string();
    if (c === '<') {
      if (s[this.p + 1] === '<') { this.p += 2; return new Op('<<'); }
      const e = s.indexOf('>', this.p), hex = s.slice(this.p + 1, Math.min(e < 0 ? s.length : e, this.p + 2_000_000)).replace(/[^0-9a-f]+/gi, ''); this.p = e < 0 ? s.length : e + 1;
      return new Str(Buffer.from(hex.length % 2 ? hex + '0' : hex, 'hex').toString('latin1'));
    }
    if (c === '>' && s[this.p + 1] === '>') { this.p += 2; return new Op('>>'); }
    if ('[]{})>'.includes(c)) { this.p++; return new Op(c); }
    const w = this.word(); if (/^[+\-.\d]/.test(w)) { const n = Number(w); return Number.isFinite(n) ? n : Number.parseFloat(w.replace(/^[+-]+(?=[+-])/, '')) || 0; }
    return new Op(w);
  }
  private word(): string { WORD.lastIndex = this.p; const w = WORD.exec(this.s)?.[0] ?? ''; this.p += w.length; return w; }
  private string(): Str {
    const { s } = this, out: string[] = [], most = Math.min(s.length, this.p + 1_000_000); let deep = 1, i = this.p + 1, from = i;
    for (; i < most; i++) {
      const c = s[i];
      if (c === '(') deep++;
      else if (c === ')') { if (!--deep) break; }
      else if (c === '\\') {
        out.push(s.slice(from, i)); const oct = /^[0-7]{1,3}/.exec(s.slice(i + 1, i + 4))?.[0], x = s[i + 1] ?? '';
        if (oct) { out.push(String.fromCharCode(parseInt(oct, 8) & 255)); i += oct.length; } else { if (x === '\r' && s[i + 2] === '\n') i++; else if (x !== '\n' && x !== '\r') out.push(ESC[x] ?? x); i++; }
        from = i + 1;
      }
    }
    out.push(s.slice(from, Math.min(i, s.length))); this.p = i + 1; return new Str(out.join(''));
  }
  /** A whole value: a list and a dictionary with everything in them. */
  value(t: Val = this.next(), deep = 0): Val {
    if (!deep) this.left = TOKENS;
    if (!(t instanceof Op)) return t;
    if (t.v === '[') return this.list(']', deep + 1);
    if (t.v === '<<') { const l = this.list('>>', deep + 1), d: Dict = new Map(); for (let i = 0; i < l.length;) { const k = l[i]; if (k instanceof Name) { d.set(k.v, l[i + 1]); i += 2; } else i++; } return d; }
    return t.v === 'true' ? true : t.v === 'false' ? false : t.v === 'null' ? null : t;
  }
  private list(end: string, deep: number): Val[] {
    if (deep > DEEP) throw new Limit('nested too deep');
    const l: Val[] = [];
    for (;;) {
      const at = this.p, t = this.next();
      if (t === END) return l;
      if (t instanceof Op) {
        if (t.v === end) return l;
        if (t.v === 'R' && typeof l.at(-1) === 'number' && typeof l.at(-2) === 'number') { l.pop(); l.push(new Ref(l.pop() as number)); continue; }
        if (/^(?:endobj|stream|endstream|obj)$/.test(t.v)) { this.p = at; return l; }
      }
      l.push(this.value(t, deep));
    }
  }
}

const num = (v: Val, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d), nameOf = (v: Val) => (v instanceof Name ? v.v : '');
type M = [number, number, number, number, number, number];
const times = (a: M, b: M): M => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
const matrix = (v: Val): M => (Array.isArray(v) && v.length >= 6 ? v.slice(0, 6).map(x => num(x)) as M : [1, 0, 0, 1, 0, 0]);

// ---------- which letters the bytes of a font mean

const table = (enc: string) => { const t = new TextDecoder(enc); return Array.from({ length: 256 }, (_, i) => (i < 32 ? '' : t.decode(Uint8Array.of(i)))); };
const WIN = table('windows-1252'), MAC = table('macintosh');
const NAMES: Record<string, string> = { space: ' ', nbspace: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'", parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-', sfthyphen: '-', minus: '-', period: '.', slash: '/',
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?', at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', asciicircum: '^', underscore: '_', grave: '`', braceleft: '{', bar: '|', braceright: '}', asciitilde: '~',
  quoteleft: '\u2018', quoteright: '\u2019', quotesinglbase: '\u201A', quotedblleft: '\u201C', quotedblright: '\u201D', quotedblbase: '\u201E', guillemotleft: '«', guillemotright: '»', guilsinglleft: '‹', guilsinglright: '›', endash: '–', emdash: '\u2014', bullet: '•', periodcentered: '·', ellipsis: '…', dagger: '†', daggerdbl: '‡', section: '§', paragraph: '¶',
  copyright: '©', registered: '®', trademark: '™', degree: '°', plusminus: '±', multiply: '×', divide: '÷', onehalf: '½', onequarter: '¼', threequarters: '¾', onesuperior: '¹', twosuperior: '²', threesuperior: '³', mu: 'µ', cent: '¢', sterling: '£', yen: '¥', Euro: '€', euro: '€', currency: '¤', exclamdown: '¡', questiondown: '¿', ordfeminine: 'ª', ordmasculine: 'º', logicalnot: '¬', fraction: '/', florin: 'ƒ', perthousand: '‰',
  germandbls: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', oslash: 'ø', Oslash: 'Ø', eth: 'ð', Eth: 'Ð', thorn: 'þ', Thorn: 'Þ', lslash: 'ł', Lslash: 'Ł', dotlessi: 'ı', dcroat: 'đ', Dcroat: 'Đ', fi: 'fi', fl: 'fl', ff: 'ff', ffi: 'ffi', ffl: 'ffl', f_i: 'fi', f_l: 'fl', f_f: 'ff', f_f_i: 'ffi', f_f_l: 'ffl', check: '✓', checkmark: '✓' };
const MARKS: Record<string, string> = { acute: '\u0301', grave: '\u0300', circumflex: '\u0302', dieresis: '\u0308', tilde: '\u0303', ring: '\u030A', cedilla: '\u0327', caron: '\u030C', macron: '\u0304', breve: '\u0306', ogonek: '\u0328', dotaccent: '\u0307', hungarumlaut: '\u030B', commaaccent: '\u0326' };
const fine = (n: number) => (n >= 32 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : '');
/** The letter a glyph's name stands for, or undefined. */
export function letter(name: string): string | undefined {
  const n = name.replace(/(?<=.)\..*$/, ''); if (Object.hasOwn(NAMES, n)) return NAMES[n]; if (/^[A-Za-z]$/.test(n)) return n;
  const u = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))$/i.exec(n); if (u) return fine(parseInt(u[1] ?? u[2], 16)) || undefined;
  const m = /^([A-Za-z])([a-z]{4,12})$/.exec(n); return m && Object.hasOwn(MARKS, m[2]) ? (m[1] + MARKS[m[2]]).normalize('NFC') : undefined;
}
const utf16 = (s: string) => { let out = ''; for (let i = 0; i + 1 < s.length && i < 16; i += 2) out += String.fromCharCode(s.charCodeAt(i) << 8 | s.charCodeAt(i + 1)); return out; };
const code = (s: string) => { let n = 0; for (let i = 0; i < s.length && i < 4; i++) n = n * 256 + s.charCodeAt(i); return n; };
/** The list in a font that says which letters its codes mean. Each is a few letters long at most. */
function letters(s: string): Map<number, string> {
  const out = new Map<number, string>(), l = new Lex(s); let had: Val[] = [], room = 200_000;      // counted by what is done, because the same codes can be named again and again
  for (let n = 0; n < 200_000 && room > 0; n++) {
    const t = l.value(); if (t === END) break;
    if (!(t instanceof Op)) { had.push(t); if (had.length > 100_000) break; continue; }
    if (t.v === 'endbfchar') for (let i = 0; i + 1 < had.length; i += 2) { const a = had[i], b = had[i + 1]; if (a instanceof Str && room-- > 0) out.set(code(a.v), b instanceof Str ? utf16(b.v) : letter(nameOf(b)) ?? ''); }
    if (t.v === 'endbfrange') for (let i = 0; i + 2 < had.length; i += 3) {
      const [a, b, c] = [had[i], had[i + 1], had[i + 2]]; if (!(a instanceof Str) || !(b instanceof Str)) continue;
      const from = code(a.v), to = Math.min(code(b.v), from + 65_535);
      if (Array.isArray(c)) c.slice(0, to - from + 1).forEach((x, k) => { if (x instanceof Str && room-- > 0) out.set(from + k, utf16(x.v)); });
      else if (c instanceof Str) { const first = utf16(c.v), head = first.slice(0, -1), last = first.charCodeAt(first.length - 1); if (first) for (let k = from; k <= to && room-- > 0; k++) out.set(k, head + String.fromCharCode(last + k - from & 0xffff)); }
    }
    had = [];
  }
  return out;
}
/** About how wide the letters of the usual fonts are, for a font that does not say. */
const usual = (c: string) => (/[iljtfrI.,:;'|!()[\] /-]/.test(c) ? 300 : /[mwMW@%]/.test(c) ? 850 : /[A-Z]/.test(c) ? 690 : 540);
type Font = { two: boolean; text: (c: number) => string | undefined; width: (c: number) => number; scale: number };
type Tick = () => Promise<void>;

class Pdf {
  private buf: Buffer; private s: string; private base: number; private where = new Map<number, { at: number } | { inside: number; i: number } | null>(); private had = new Map<number, Val>(); private busy = new Set<number>();
  private packs = new Map<number, { s: string; at: Map<number, number> } | null>(); private fonts = new WeakMap<Dict, Font>(); private grown = 0; private inner = 0; private tick: Tick; private anew = false;
  root: Val; locked = false; known = 0; odd = 0; letters = 0;
  constructor(buf: Buffer, tick: Tick) { this.buf = buf; this.s = buf.toString('latin1'); this.base = Math.max(0, this.s.slice(0, 1024).indexOf('%PDF-')); this.tick = tick; }

  // ---------- where things stand in the file

  private head(d: Dict) { if (this.root === undefined && d.get('Root') !== undefined) this.root = d.get('Root'); if (d.get('Encrypt') instanceof Ref || d.get('Encrypt') instanceof Map) this.locked = true; }
  async open() {
    const at = this.s.lastIndexOf('startxref'); let ok = false;
    try { if (at >= 0) ok = await this.lists(num(new Lex(this.s, at + 9).next(), -1)); } catch (e) { if (e instanceof Limit && /time|stop/.test(e.message)) throw e; }
    if (!ok || !(await this.dict(this.root))?.get('Pages')) await this.scan();
  }
  private async lists(first: number): Promise<boolean> {
    const todo = [first], seen = new Set<number>();
    while (todo.length && seen.size < 300) {
      const at = todo.shift()!; if (at < 0 || seen.has(at) || at + this.base >= this.s.length) continue; seen.add(at); await this.tick();
      const l = new Lex(this.s, at + this.base), t = l.next(); let d: Dict;
      if (t instanceof Op && t.v === 'xref') {
        for (;;) {
          const a = l.next(); if (a instanceof Op) { if (a.v !== 'trailer') return false; break; }
          const n = num(l.next(), -1); if (n < 0) return false;
          for (let i = 0; i < n; i++) { if (!(i & 1023)) await this.tick(); const off = l.next(); l.next(); const k = l.next(); if (typeof off !== 'number' || !(k instanceof Op)) return false; this.put(num(a) + i, k.v === 'n' ? { at: off + this.base } : null); if (i % 50_000 === 49_999) l.value(0); }
        }
        const v = l.value(); if (!(v instanceof Map)) return false; d = v;
        if (typeof d.get('XRefStm') === 'number') todo.unshift(d.get('XRefStm') as number);
      } else {
        const x = await this.thing(at + this.base); if (!(x instanceof Stream) || nameOf(x.d.get('Type')) !== 'XRef') return false; d = x.d;
        const b = await this.unpack(x), w = ((d.get('W') as Val[]) ?? []).map(v => Math.min(8, Math.max(0, num(v)))), row = w[0] + w[1] + w[2]; if (w.length < 3 || !row) return false;
        const idx = Array.isArray(d.get('Index')) ? d.get('Index') as Val[] : [0, num(d.get('Size'))]; let p = 0;
        const read = (n: number, or: number) => { if (!n) return or; let v = 0; while (n--) v = v * 256 + b[p++]; return v; };
        for (let i = 0; i + 1 < idx.length; i += 2) for (let k = 0; k < num(idx[i + 1]) && p + row <= b.length; k++) { if (!(k & 1023)) await this.tick(); const kind = read(w[0], 1), x1 = read(w[1], 0), x2 = read(w[2], 0); this.put(num(idx[i]) + k, kind === 1 ? { at: x1 + this.base } : kind === 2 ? { inside: x1, i: x2 } : null); }
      }
      this.head(d); if (typeof d.get('Prev') === 'number') todo.push(d.get('Prev') as number);
    }
    return this.root !== undefined;
  }
  private put(n: number, w: { at: number } | { inside: number; i: number } | null, last = false) { if (!last && this.where.has(n)) return; if (this.where.size >= OBJECTS) throw new Limit('too many parts'); this.where.set(n, w); }
  /** The list of contents is missing or wrong: every part is looked for in the file itself. */
  private async scan() {
    if (this.anew) return; this.anew = true; this.where.clear(); this.had.clear(); this.packs.clear(); this.root = undefined;
    const { s } = this, packs: number[] = []; let cat: Val, n = 0;
    for (let i = s.indexOf('obj'); i >= 0; i = s.indexOf('obj', i + 3)) {
      if (!(++n & 255)) await this.tick();
      const m = /(\d{1,10})[\s\0]{1,9}\d{1,5}[\s\0]{1,9}$/.exec(s.slice(Math.max(0, i - 40), i)); if (!m) continue;
      const id = Number(m[1]), start = Math.max(0, i - 40) + m.index, begin = s.slice(i, i + 400); this.put(id, { at: start }, true);
      if (/\/ObjStm\b/.test(begin)) packs.push(id); if (/\/Type\s*\/Catalog\b/.test(begin)) cat = new Ref(id);
      if (/\/Type\s*\/XRef\b/.test(begin)) { try { const v = new Lex(s, i + 3).value(); if (v instanceof Map) { this.root = undefined; this.head(v); } } catch { /* the next one */ } }
    }
    for (let i = s.indexOf('trailer'), k = 0; i >= 0 && k < 300; i = s.indexOf('trailer', i + 7), k++) { await this.tick(); try { const v = new Lex(s, i + 7).value(); if (v instanceof Map) { if (v.get('Root') !== undefined) this.root = undefined; this.head(v); } } catch { /* the next one */ } }
    if (!this.locked) for (const id of packs.reverse().slice(0, 5000)) for (const k of (await this.pack(id))?.at.keys() ?? []) { this.put(k, { inside: id, i: 0 }); if (!cat && !this.root) { const v = await this.get(new Ref(k)); if (v instanceof Map && nameOf(v.get('Type')) === 'Catalog') cat = new Ref(k); } }
    if (!(await this.dict(this.root))?.get('Pages')) this.root = cat;
  }

  // ---------- the things themselves

  private async thing(at: number, want?: number): Promise<Val> {
    const l = new Lex(this.s, at), id = l.next(); l.next(); const o = l.next();
    if (!(o instanceof Op) || o.v !== 'obj' || (want !== undefined && id !== want)) return undefined;
    const v = l.value(); if (!(v instanceof Map)) return v;
    const p = l.p, k = l.next(); if (!(k instanceof Op) || k.v !== 'stream') { l.p = p; return v; }
    let from = l.p; if (this.s[from] === '\r') from++; if (this.s[from] === '\n') from++;
    const n = num(await this.get(v.get('Length')), -1); let to = from + n;
    if (n < 0 || to > this.s.length || !/^\s{0,4}endstream/.test(this.s.slice(to, to + 14))) { to = this.s.indexOf('endstream', from); if (to < 0) to = this.s.length; }
    return new Stream(v, from, to);
  }
  async get(v: Val): Promise<Val> {
    for (let hop = 0; v instanceof Ref; hop++) {
      const { n } = v; if (hop > 12) return undefined;
      if (this.had.has(n)) { v = this.had.get(n); continue; }
      if (this.busy.has(n)) return undefined; this.busy.add(n);
      try {
        await this.tick(); const w = this.where.get(n); let x: Val;
        if (w && 'at' in w) { x = await this.thing(w.at, n); if (x === undefined && !this.anew) { await this.scan(); const w2 = this.where.get(n); if (w2 && 'at' in w2) x = await this.thing(w2.at, n); } }
        else if (w) { const p = await this.pack(w.inside), at = p?.at.get(n); if (p && at !== undefined) x = new Lex(p.s, at).value(); }
        if (this.had.size > 100_000) this.had.clear(); this.had.set(n, x); v = x;
      } finally { this.busy.delete(n); }
    }
    return v;
  }
  async dict(v: Val): Promise<Dict | undefined> { const x = await this.get(v); return x instanceof Map ? x : x instanceof Stream ? x.d : undefined; }
  /** Many small things packed into one. */
  private async pack(n: number) {
    if (this.packs.has(n)) return this.packs.get(n); this.packs.set(n, null);
    const w = this.where.get(n), x = w && 'at' in w ? await this.thing(w.at, n) : undefined; if (!(x instanceof Stream)) return null;
    const s = (await this.unpack(x)).toString('latin1'), l = new Lex(s), first = num(await this.get(x.d.get('First'))), at = new Map<number, number>();
    for (let i = 0; i < Math.min(100_000, num(await this.get(x.d.get('N')))); i++) { const id = l.next(), off = l.next(); if (typeof id !== 'number' || typeof off !== 'number') break; at.set(id, first + off); }
    const p = { s, at }; this.packs.set(n, p); return p;
  }
  /** The bytes of a stream, unpacked. Nothing of a kind that is not known, such as a picture. */
  async unpack(x: Stream): Promise<Buffer> {
    let b: Buffer = this.buf.subarray(x.from, x.to); const f = await this.get(x.d.get('Filter') ?? x.d.get('F')), p = await this.get(x.d.get('DecodeParms') ?? x.d.get('DP')), all = Array.isArray(f) ? f : f ? [f] : [];
    if (all.length > 4) return Buffer.alloc(0);
    for (const [i, one] of all.entries()) {
      await this.tick(); const kind = nameOf(await this.get(one)), parms = await this.dict(Array.isArray(p) ? p[i] : p);
      if (kind === 'FlateDecode' || kind === 'Fl') { b = await this.inflate(b); const pred = num(await this.get(parms?.get('Predictor')), 1); if (parms && pred > 1) b = this.undo(b, pred, num(await this.get(parms.get('Columns')), 1), num(await this.get(parms.get('Colors')), 1), num(await this.get(parms.get('BitsPerComponent')), 8)); }
      else if (kind === 'ASCIIHexDecode' || kind === 'AHx') b = Buffer.from(b.toString('latin1').replace(/>[^]*$/, '').replace(/[^0-9a-f]+/gi, ''), 'hex');
      else if (kind === 'ASCII85Decode' || kind === 'A85') b = eightyFive(b.toString('latin1'));
      else return Buffer.alloc(0);
    }
    return b;
  }
  private async inflate(b: Buffer): Promise<Buffer> {
    const most = Math.min(PIECE, ALL - this.grown); if (most <= 0) throw new Limit('unpacks to too much');
    const run = (f: typeof zlib.inflate, x: Buffer) => new Promise<Buffer | null>((ok, bad) => { f(x, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: most }, (e, out) => { if ((e as any)?.code === 'ERR_BUFFER_TOO_LARGE') bad(new Limit('unpacks to too much')); else ok(e ? null : out); }); });
    const out = await run(zlib.inflate, b) ?? await run(zlib.inflateRaw as typeof zlib.inflate, b.subarray(2)) ?? Buffer.alloc(0);
    this.grown += out.length; return out;
  }
  /** Rows that were stored as the difference from the row before. */
  private undo(b: Buffer, pred: number, cols: number, colors: number, bits: number): Buffer {
    const px = Math.max(1, Math.ceil(colors * bits / 8)), row = Math.ceil(cols * colors * bits / 8); if (!(row > 0) || row > PIECE || px > 64) return Buffer.alloc(0);
    if (pred === 2) { if (bits !== 8) return b; const o = Buffer.from(b); for (let i = 0; i < o.length; i++) if (i % row >= px) o[i] += o[i - px]; return o; }
    const rows = Math.ceil(b.length / (row + 1)), o = Buffer.alloc(Math.min(PIECE, rows * row));
    for (let r = 0; r < rows; r++) {
      const kind = b[r * (row + 1)], from = r * (row + 1) + 1, to = r * row;
      for (let i = 0; i < row && from + i < b.length; i++) {
        const l = i >= px ? o[to + i - px] : 0, u = r ? o[to + i - row] : 0, c = r && i >= px ? o[to + i - row - px] : 0, q = l + u - c, a = Math.abs(q - l), d = Math.abs(q - u), e = Math.abs(q - c);
        o[to + i] = b[from + i] + (kind === 1 ? l : kind === 2 ? u : kind === 3 ? l + u >> 1 : kind === 4 ? a <= d && a <= e ? l : d <= e ? u : c : 0);
      }
    }
    return o;
  }

  // ---------- pages

  /** Every page with what it takes from the parts above it. more: how many there are beyond the ones that are read. */
  async pages(): Promise<{ list: { d: Dict; res: Val }[]; total: number }> {
    const list: { d: Dict; res: Val }[] = [], seen = new Set<number>(), todo: { v: Val; res: Val }[] = [{ v: (await this.dict(this.root))?.get('Pages'), res: undefined }]; let total = 0;
    for (let n = 0; todo.length && n < 20_000; n++) {
      const { v, res } = todo.pop()!; if (v instanceof Ref) { if (seen.has(v.n)) continue; seen.add(v.n); }
      const d = await this.dict(v); if (!d) continue;
      const own = d.get('Resources') ?? res, kids = await this.get(d.get('Kids'));
      if (Array.isArray(kids)) { for (const k of kids.slice(0, 20_000).reverse()) if (k instanceof Ref) todo.push({ v: k, res: own }); }
      else if (nameOf(d.get('Type')) !== 'Pages') { total++; if (list.length < MOST_PAGES) list.push({ d, res: own }); }
    }
    return { list, total };
  }
  /** The words of one page, and whether a picture stands on it. They are put into `out` as they come, so what was read before a limit still counts. */
  async page(p: { d: Dict; res: Val }, out: Paper): Promise<void> {
    const c = await this.get(p.d.get('Contents')), bits: string[] = []; let size = 0;
    for (const x of Array.isArray(c) ? c.slice(0, 5000) : [c]) { const s = await this.get(x); if (s instanceof Stream) { const b = await this.unpack(s); if ((size += b.length) > PIECE) throw new Limit('unpacks to too much'); bits.push(b.toString('latin1')); } }
    await this.draw(bits.join('\n'), await this.dict(p.res), [1, 0, 0, 1, 0, 0], out, 0);
    // What somebody typed into the fields of a form stands beside the page, not on it.
    const notes = await this.get(p.d.get('Annots'));
    for (const a of Array.isArray(notes) ? notes.slice(0, 1000) : []) {
      const d = await this.dict(a); if (!d || !['Widget', 'FreeText'].includes(nameOf(d.get('Subtype'))) || (num(d.get('F')) & 2)) continue;
      const look = await this.get((await this.dict(d.get('AP')))?.get('N')), r = await this.get(d.get('Rect'));
      if (look instanceof Stream) await this.draw((await this.unpack(look)).toString('latin1'), await this.dict(look.d.get('Resources')) ?? await this.dict(p.res), [1, 0, 0, 1, Array.isArray(r) ? num(r[0]) : 0, Array.isArray(r) ? num(r[1]) : 0], out, 1);
    }
    this.letters += out.size;
  }
  private async font(v: Val): Promise<Font | null> {
    const d = await this.dict(v); if (!d) return null; const had = this.fonts.get(d); if (had) return had;
    const type = nameOf(d.get('Subtype')), two = type === 'Type0', uni = await this.get(d.get('ToUnicode')), map = uni instanceof Stream ? letters((await this.unpack(uni)).toString('latin1')) : null, wide = new Map<number, number>(); let f: Font;
    if (two) {
      const kid = await this.dict((await this.get(d.get('DescendantFonts')) as Val[])?.[0]), w = await this.get(kid?.get('W')), dw = num(await this.get(kid?.get('DW')), 1000), direct = /UCS2|UTF16/.test(nameOf(await this.get(d.get('Encoding'))));
      let room = 200_000; if (Array.isArray(w)) for (let i = 0; i < w.length && room > 0;) {
        const from = num(w[i]), x = await this.get(w[i + 1]);
        if (Array.isArray(x)) { for (const [k, n] of x.entries()) if (room-- > 0) wide.set(from + k, num(n)); i += 2; } else { for (let k = from; k <= num(x) && room-- > 0; k++) wide.set(k, num(w[i + 2])); i += 3; }
      }
      f = { two, scale: 0.001, text: c => map?.get(c) ?? (direct ? fine(c) : undefined), width: c => wide.get(c) ?? dw };
    } else {
      const enc = await this.get(d.get('Encoding')), ed = enc instanceof Map ? enc : undefined, own = [...(nameOf(ed ? await this.get(ed.get('BaseEncoding')) : enc) === 'MacRomanEncoding' ? MAC : WIN)] as (string | undefined)[];
      const diff = await this.get(ed?.get('Differences')); let at = 0; if (Array.isArray(diff)) for (const x of diff.slice(0, 2000)) { if (typeof x === 'number') at = x; else if (x instanceof Name) { if (at >= 0 && at < 256) own[at] = letter(x.v); at++; } }
      const w = await this.get(d.get('Widths')), first = num(await this.get(d.get('FirstChar'))); if (Array.isArray(w)) for (const [i, x] of w.slice(0, 256).entries()) wide.set(first + i, num(await this.get(x)));
      const mono = /Cour|Mono/i.test(nameOf(await this.get(d.get('BaseFont')))), text = (c: number) => map?.get(c) ?? own[c], scale = type === 'Type3' ? Math.abs(matrix(await this.get(d.get('FontMatrix')))[0]) || 0.001 : 0.001;
      f = { two, scale, text, width: c => wide.get(c) ?? (wide.size ? 0 : mono ? 600 : usual(text(c) ?? 'n')) };
    }
    this.fonts.set(d, f); return f;
  }
  /** Goes through what is drawn on a page and keeps the words. What is drawn inside something else is followed a few steps deep. */
  private async draw(s: string, res: Dict | undefined, start: M, out: Paper, deep: number): Promise<void> {
    type State = { ctm: M; font: Font | null; size: number; tc: number; tw: number; tz: number; tl: number; ts: number };
    let g: State = { ctm: start, font: null, size: 1, tc: 0, tw: 0, tz: 1, tl: 0, ts: 0 }, tm: M = [1, 0, 0, 1, 0, 0], line = tm, had: Val[] = []; const kept: State[] = [], l = new Lex(s);
    const fonts = await this.dict(res?.get('Font')), things = await this.dict(res?.get('XObject')), looks = await this.dict(res?.get('ExtGState'));
    const n = (i: number) => num(had.at(i)), down = (x: number, y: number) => { line = times([1, 0, 0, 1, x, y], line); tm = line; };
    const show = (v: Val) => {
      if (!(v instanceof Str) || !g.font) return; const { font: f, size, tz } = g; let text = '', x = 0;
      for (let i = 0; i < v.v.length; i += f.two ? 2 : 1) {
        const c = f.two ? v.v.charCodeAt(i) * 256 + (v.v.charCodeAt(i + 1) || 0) : v.v.charCodeAt(i), t = f.text(c); if (t === undefined) this.odd++; else { text += t; this.known++; }
        x += (f.width(c) * f.scale * size + g.tc + (!f.two && c === 32 ? g.tw : 0)) * tz;
      }
      const a = times([1, 0, 0, 1, 0, g.ts], times(tm, g.ctm)); tm = times([1, 0, 0, 1, x, 0], tm); const b = times([1, 0, 0, 1, 0, g.ts], times(tm, g.ctm));
      out.put(text, a, b[4], b[5], Math.hypot(a[2], a[3]) * Math.abs(size));
      if (this.letters + out.size > LETTERS) throw new Limit('too many letters');
    };
    for (let k = 0; ; k++) {
      if (!(k & 255)) await this.tick();
      const t = l.value(); if (t === END) return;
      if (!(t instanceof Op)) { had.push(t); if (had.length > 200) had = had.slice(-10); continue; }
      switch (t.v) {
        case 'q': if (kept.length < 200) kept.push({ ...g }); break;
        case 'Q': g = kept.pop() ?? g; break;
        case 'cm': g.ctm = times(matrix(had.slice(-6)), g.ctm); break;
        case 'BT': tm = line = [1, 0, 0, 1, 0, 0]; out.fresh = true; break;
        case 'Tf': g.font = await this.font(fonts?.get(nameOf(had.at(-2)))); g.size = n(-1); break;
        case 'gs': { const x = await this.get((await this.dict(looks?.get(nameOf(had.at(-1)))))?.get('Font')); if (Array.isArray(x)) { g.font = await this.font(x[0]); g.size = num(x[1]); } break; }
        case 'Tc': g.tc = n(-1); break;
        case 'Tw': g.tw = n(-1); break;
        case 'Tz': g.tz = n(-1) / 100; break;
        case 'TL': g.tl = n(-1); break;
        case 'Ts': g.ts = n(-1); break;
        case 'Td': down(n(-2), n(-1)); break;
        case 'TD': g.tl = -n(-1); down(n(-2), n(-1)); break;
        case 'Tm': tm = line = matrix(had.slice(-6)); break;
        case 'T*': down(0, -g.tl); break;
        case 'Tj': show(had.at(-1)); break;
        case "'": down(0, -g.tl); show(had.at(-1)); break;
        case '"': g.tw = n(-3); g.tc = n(-2); down(0, -g.tl); show(had.at(-1)); break;
        case 'TJ': { const a = had.at(-1); if (Array.isArray(a)) for (const x of a) { if (typeof x === 'number') tm = times([1, 0, 0, 1, -x / 1000 * g.size * g.tz, 0], tm); else show(x); } break; }
        case 'BI': { for (let x: Val = null, i = 0; x !== END && i < 200 && !(x instanceof Op && x.v === 'ID'); i++) x = l.value(); const e = /[\s\0]EI(?=[\s\0]|$)/g; e.lastIndex = l.p; const m = e.exec(s); l.p = m ? m.index + 3 : s.length; out.pictures++; break; }
        case 'Do': {
          const x = await this.get(things?.get(nameOf(had.at(-1)))); if (!(x instanceof Stream)) break;
          if (nameOf(x.d.get('Subtype')) === 'Image') { out.pictures++; break; }
          if (nameOf(x.d.get('Subtype')) !== 'Form' || deep >= 8) break; if (++this.inner > 5000) throw new Limit('drawn too often');
          await this.draw((await this.unpack(x)).toString('latin1'), await this.dict(x.d.get('Resources')) ?? res, times(matrix(await this.get(x.d.get('Matrix'))), g.ctm), out, deep + 1); break;
        }
        default: break;
      }
      had = [];
    }
  }
}

function eightyFive(s: string): Buffer {
  const out = Buffer.alloc(Math.min(PIECE, s.length * 4 + 8)); let at = 0, v = 0, n = 0;
  const give = (most: number) => { for (let k = 0; k < most && at < out.length; k++) out[at++] = Math.floor(v / 256 ** (3 - k)) & 255; v = n = 0; };
  for (let i = s.startsWith('<~') ? 2 : 0; i < s.length && at < out.length; i++) {
    const c = s.charCodeAt(i); if (c === 126) break; if (c === 122 && !n) { give(4); continue; } if (c < 33 || c > 117) continue;
    v = v * 85 + c - 33; if (++n === 5) give(4);
  }
  if (n > 1) { const have = n; for (let i = n; i < 5; i++) v = v * 85 + 84; give(have - 1); }
  return out.subarray(0, at);
}

/** Puts the pieces of a page together: a gap becomes a space, a jump becomes a new line. */
class Paper {
  private bits: string[] = []; private last: { x: number; y: number; from: number; text: string; ux: number; uy: number; size: number } | null = null; pictures = 0; size = 0; fresh = false;      // fresh: a new piece of text begins, such as the next cell of a table
  put(text: string, at: M, x1: number, y1: number, size: number) {
    if (!text) return; const long = Math.hypot(at[0], at[1]) || 1, ux = at[0] / long, uy = at[1] / long, l = this.last; let gap = '';
    if (l) {
      const dx = at[4] - l.x, dy = at[5] - l.y, along = dx * ux + dy * uy, off = Math.abs(dy * ux - dx * uy), big = Math.max(size, l.size) || 1, start = at[4] * ux + at[5] * uy;
      if (off < big * 0.1 && l.text === text && Math.abs(start - l.from) < big * 0.15) return;        // the same words once more in the same place: that is how some programs make bold letters
      gap = ux * l.ux + uy * l.uy < 0.9 || off > big * 0.6 || along < -big ? '\n' : along > big * 1.2 ? '   ' : along > big * (this.fresh ? 0.07 : 0.15) ? ' ' : '';
    }
    this.last = { x: x1, y: y1, from: at[4] * ux + at[5] * uy, text, ux, uy, size }; this.fresh = false; this.bits.push(gap, text); this.size += gap.length + text.length;
  }
  done() { return this.bits.join('').replace(/[\uFB00-\uFB06]/g, c => c.normalize('NFKC')).replace(/\u00A0/g, ' ').replace(/[^\P{C}\n]/gu, '').replace(/ {3,}/g, '   ').replace(/ *\n[ \n]*/g, '\n').trim(); }
}

/** The words of a PDF, page by page. Throws a plain sentence when there is nothing to read. */
export async function readPdf(buf: Buffer, signal?: AbortSignal, o: { ms?: number } = {}): Promise<PdfText> {
  if (buf.length > MOST_PDF) throw no('This PDF is too big. I read PDFs of up to 25 MB.', 413);
  if (!buf.subarray(0, 1024).includes('%PDF-')) throw no(BROKEN);
  const until = Date.now() + (o.ms ?? TIME); let slice = Date.now();
  const tick = async () => { const now = Date.now(); if (signal?.aborted) throw new Limit('stopped'); if (now > until) throw new Limit('out of time'); if (now - slice > SLICE) { await new Promise(r => { setImmediate(r); }); slice = Date.now(); } };
  const pdf = new Pdf(buf, tick), pages: string[] = [], pictures: number[] = []; let total = 0, stopped = false, now: Paper | null = null;
  try {
    await pdf.open(); if (pdf.locked) throw no(LOCKED);
    const all = await pdf.pages(); total = all.total;
    for (const [i, p] of all.list.entries()) { now = new Paper(); await pdf.page(p, now); const text = now.done(); pages.push(text); if (now.pictures && text.replace(/[^\p{L}\p{N}]+/gu, '').length < 4) pictures.push(i + 1); now = null; }
  } catch (e) {
    if ((e as any).status) throw e;
    if (signal?.aborted) throw no('Stopped.', 409);
    // Over a limit, or a kind of damage nobody thought of: the pages read until then still count.
    const half = now?.done(); if (half) pages.push(half);
    if (!pages.some(Boolean)) throw no(e instanceof Limit ? 'This PDF is too large or too tangled for me to read. Send a photo or screenshot of the page instead.' : BROKEN);
    stopped = true;
  }
  if (!pages.some(p => /[\p{L}\p{N}]/u.test(p))) throw no(!total ? BROKEN : pdf.odd > pdf.known ? ODD : pictures.length ? SCANNED : EMPTY);
  if (pdf.odd > pdf.known) throw no(ODD);
  return { pages, total, pictures, stopped };
}
