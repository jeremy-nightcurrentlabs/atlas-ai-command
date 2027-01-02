// The guard on a lent graphics card (see split.ts).
//
// The program that lends a card trusts much of what it is sent, and its makers call it fragile. Everything that reaches it comes
// through Atlas, so every message is read here first, and one that does not add up never arrives: the line is cut instead.
//
//   - Only commands that running a model needs. Never the ones that make the program listen on the network or call another computer.
//   - Every message has exactly the length its kind has, and none is larger than it can be.
//   - Every piece of a model lies whole in memory that this same line was given, counted in the strictest way: as its steps say,
//     and as if it were packed. So "small steps, big piece" does not pass.
//   - An operation has what it needs, and the numbers it looks things up with are in range.
//   - The offer to go on over special network cards, past this guard, is blanked on both sides.
//
// What it cannot see is what the card itself makes of a well-formed job. That is why the program also runs in a box (split-box.ts).
//
// Written for the one build Atlas uses (ggml-rpc.cpp and ggml.h of llama.cpp b13528, protocol 12.0). test/split-guard.test.ts fails
// when the build changes, so that this is looked at again.

/** The build these rules were read from. */
export const GUARDS_BUILD = 'b13528';
const PROTOCOL = [12, 0];

/** Why a message was refused. Atlas's own words and numbers only: it may stand in the log. */
export class Refused extends Error {}
const no = (why: string): never => { throw new Refused(why); };

const T = 296;                                     // one described piece (rpc_tensor)
const AT = { type: 8, buffer: 12, ne: 20, nb: 36, op: 52, params: 56, src: 124, viewSrc: 204, viewOffs: 212, data: 220, nameEnd: 291 };
const SRC = 10;
/** How large a list of work may be. The largest models have some ten thousand steps. Reading the largest list takes about half a second, and nothing else in Atlas moves meanwhile. */
const MOST_PIECES = 65_536, MOST_GRAPH = MOST_PIECES * 304 + 20, MOST_BUFFERS = 4096, MOST_WAITING = 100_000;
/** So many functions of one piece, and of two, ggml.h has. */
const UNARY = 22, GLU = 7;
const SAFE = Number.MAX_SAFE_INTEGER;

/** How many numbers a block of each kind holds, and its bytes. A kind that is not here does not exist. */
const KINDS: Record<number, readonly [number, number]> = {
  0: [1, 4], 1: [1, 2], 2: [32, 18], 3: [32, 20], 6: [32, 22], 7: [32, 24], 8: [32, 34], 9: [32, 36], 10: [256, 84], 11: [256, 110], 12: [256, 144], 13: [256, 176], 14: [256, 210], 15: [256, 292],
  16: [256, 66], 17: [256, 74], 18: [256, 98], 19: [256, 50], 20: [32, 18], 21: [256, 110], 22: [256, 82], 23: [256, 136], 24: [1, 1], 25: [1, 2], 26: [1, 4], 27: [1, 8], 28: [1, 8], 29: [256, 56], 30: [1, 2],
  34: [256, 54], 35: [256, 66], 39: [32, 17], 40: [64, 36], 41: [128, 18], 42: [64, 18], 43: [1, 1], 143: [128, 28],
};
export const kindOf = (type: number) => KINDS[type];

/** The operations by number, in the order of ggml.h. */
export const OPS = ('NONE DUP ADD ADD_ID ACC SUB MUL DIV SQR SQRT LOG SIN COS SUM SUM_ROWS CUMSUM MEAN ARGMAX COUNT_EQUAL REPEAT REPEAT_BACK CONCAT SILU_BACK NORM RMS_NORM RMS_NORM_BACK GROUP_NORM L2_NORM '
  + 'MUL_MAT MUL_MAT_ID OUT_PROD SCALE SET CPY CONT RESHAPE VIEW PERMUTE TRANSPOSE GET_ROWS GET_ROWS_BACK SET_ROWS DIAG SOFT_MAX SOFT_MAX_BACK ROPE ROPE_BACK CLAMP CONV_TRANSPOSE_1D IM2COL IM2COL_BACK IM2COL_3D COL2IM_1D '
  + 'CONV_2D CONV_3D CONV_2D_DW CONV_TRANSPOSE_2D POOL_1D POOL_2D POOL_2D_BACK UPSCALE PAD PAD_REFLECT_1D ROLL ARANGE TIMESTEP_EMBEDDING ARGSORT TOP_K LEAKY_RELU TRI FILL '
  + 'FLASH_ATTN_EXT FLASH_ATTN_BACK SSM_CONV SSM_SCAN WIN_PART WIN_UNPART GET_REL_POS ADD_REL_POS RWKV_WKV6 GATED_LINEAR_ATTN RWKV_WKV7 SOLVE_TRI GATED_DELTA_NET LIGHTNING_INDEXER DSV4_HC_COMB DSV4_HC_PRE DSV4_HC_POST TOP_K_MASK '
  + 'UNARY MAP_CUSTOM1 MAP_CUSTOM2 MAP_CUSTOM3 CUSTOM CROSS_ENTROPY_LOSS CROSS_ENTROPY_LOSS_BACK OPT_STEP_ADAMW OPT_STEP_SGD GLU SLEEP SIGMOID_BACK').split(' ');
const op = Object.fromEntries(OPS.map((n, i) => [n, i])), some = (names: string) => new Set(names.split(' ').map(n => op[n]));
/** These only give a piece another shape. Nothing is worked out. */
const SHAPES = some('NONE RESHAPE VIEW PERMUTE TRANSPOSE');
/** Programs of the other side, training, and doing nothing for a while: no answer needs them. */
const NEVER = some('CROSS_ENTROPY_LOSS CROSS_ENTROPY_LOSS_BACK OPT_STEP_ADAMW OPT_STEP_SGD SLEEP');
/** These carry places in the memory of the PC that asks. The program would look there on this one, already when it is only asked whether it can do them. They are blanked, and never run. */
const PLACES = some('MAP_CUSTOM1 MAP_CUSTOM2 MAP_CUSTOM3 CUSTOM');
/** They make something from nothing. Every other operation works on at least one piece. */
const FROM_NOTHING = some('ARANGE FILL');
const TWO = some('ADD ACC SUB MUL DIV COUNT_EQUAL CONCAT MUL_MAT OUT_PROD SET CPY GET_ROWS SET_ROWS ROPE CONV_TRANSPOSE_1D CONV_2D CONV_3D CONV_2D_DW CONV_TRANSPOSE_2D SSM_CONV SOLVE_TRI');
const THREE = some('ADD_ID MUL_MAT_ID FLASH_ATTN_EXT SSM_SCAN');
/** What comes out has the shape of what went in. */
const SAME = some('DUP ADD ADD_ID ACC SUB MUL DIV SQR SQRT LOG SIN COS CUMSUM NORM RMS_NORM GROUP_NORM L2_NORM SCALE SET SOFT_MAX ROPE CLAMP LEAKY_RELU TRI ROLL ARGSORT');
/** The second one is laid over the first again and again. */
const OVER = some('ADD SUB MUL DIV');

const CMD = { alloc: 0, alignment: 1, maxSize: 2, base: 3, free: 4, clear: 5, set: 6, setHash: 7, get: 8, copy: 9, graph: 10, memory: 11, init: 12, allocSize: 13, hello: 14, devices: 15, again: 16, fill: 17, set2d: 18, get2d: 19, supportsBatch: 23, supports: 24 } as const;
/** The commands with one fixed length: bytes of the message, and of the answer (0: there is none). */
const FIXED: Record<number, readonly [number, number]> = {
  [CMD.hello]: [24, 28], [CMD.devices]: [0, 4], [CMD.alloc]: [12, 16], [CMD.alignment]: [4, 8], [CMD.maxSize]: [4, 8], [CMD.base]: [8, 8], [CMD.free]: [8, 0], [CMD.clear]: [9, 0], [CMD.memory]: [4, 16], [CMD.again]: [12, 0],
  [CMD.init]: [T, 0], [CMD.fill]: [T + 17, 0], [CMD.setHash]: [T + 16, 1], [CMD.get]: [T + 16, -1], [CMD.get2d]: [T + 32, -1], [CMD.copy]: [2 * T, 1], [CMD.allocSize]: [4 + 11 * T, 8], [CMD.supports]: [4 + 22 * T, 1],
};
const ON_CARD = new Set<number>([CMD.alloc, CMD.alignment, CMD.maxSize, CMD.memory, CMD.again, CMD.allocSize, CMD.supports]);

type Held = { size: number; base: bigint | null };
type Waits = { cmd: number; size: number; ptr?: bigint };
type Piece = { at: number; type: number; op: number; ne: number[]; count: number; bytes: number; held: Held | null };

const u64 = (b: Buffer, at: number): number => { const v = b.readBigUInt64LE(at); return v > BigInt(SAFE) ? no('a number that is too large') : Number(v); };

export type GuardOptions = {
  /** Only the frames and the answers are looked at: for the PC that borrows, whose own engine writes the messages. */
  onlyAnswers?: boolean;
  /** May the lending program keep this many bytes of a model for the next time? */
  mayKeep?: (bytes: number) => boolean;
};

/** One line between an engine and a lending program. `ask` takes what the engine sends, `answer` what comes back. Both give what may go on, and throw Refused. */
export class SplitGuard {
  private o: GuardOptions;
  private held = new Map<bigint, Held>();
  private waiting: Waits[] = [];
  private greeted = false;
  private asks: Frames; private answers: Frames;

  constructor(o: GuardOptions = {}) {
    this.o = o;
    this.asks = new Frames(1, h => this.begin(h[0], h.readBigUInt64LE(1)));
    this.answers = new Frames(0, h => this.beginAnswer(h.readBigUInt64LE(0)));
  }
  ask(chunk: Buffer): Buffer[] { return this.asks.take(chunk); }
  answer(chunk: Buffer): Buffer[] { return this.answers.take(chunk); }

  // ---------- what the engine asks

  private begin(cmd: number, long: bigint): Body {
    const size = long > BigInt(SAFE) ? no(`command ${cmd} with an impossible length`) : Number(long);
    if (this.greeted === (cmd === CMD.hello)) no('the line did not begin the way it must');
    this.greeted = true;
    if (this.waiting.length >= MOST_WAITING) no('too many questions at once');
    const fixed = FIXED[cmd];
    if (fixed) {
      if (size !== fixed[0]) no(`command ${cmd} with ${size} bytes`);
      return { whole: size, then: b => this.fixed(cmd, b) };
    }
    if (cmd === CMD.set) { if (size < T + 9) no('a piece without its description'); return { whole: T + 9, then: b => this.set(b, size - T - 9), rest: size - T - 9 }; }
    if (cmd === CMD.set2d) { if (size < T + 32) no('a piece without its description'); return { whole: T + 32, then: b => this.rows(b, size - T - 32), rest: size - T - 32 }; }
    if (cmd === CMD.graph || cmd === CMD.supportsBatch) {
      if (size < 20 || size > MOST_GRAPH) no(`a list of work with ${size} bytes`);
      return { whole: size, then: b => this.graph(cmd, b) };
    }
    return no(`command ${cmd}, which running a model does not need`);
  }
  private wait(cmd: number, size: number, ptr?: bigint) { this.waiting.push({ cmd, size, ptr }); }

  private fixed(cmd: number, b: Buffer): Buffer {
    const back = FIXED[cmd][1], strict = !this.o.onlyAnswers;
    // One card is lent, so there is only the first one.
    if (strict && ON_CARD.has(cmd) && b.readUInt32LE(0) !== 0) no('a card that is not lent');
    if (cmd === CMD.hello) b.fill(0);
    else if (cmd === CMD.base) { const ptr = b.readBigUInt64LE(0); if (strict && !this.held.has(ptr)) no('memory that was not given'); this.wait(cmd, back, ptr); return b; }
    else if (cmd === CMD.free) { if (!this.held.delete(b.readBigUInt64LE(0)) && strict) no('memory that was not given'); }
    else if (cmd === CMD.clear && strict && !this.held.has(b.readBigUInt64LE(0))) no('memory that was not given');
    else if (cmd === CMD.alloc && strict && (this.held.size >= MOST_BUFFERS || u64(b, 4) > 2 ** 46)) no('more memory than any card has');
    else if (strict) this.pieces(cmd, b);
    if (cmd === CMD.get) this.wait(cmd, u64(b, T + 8));
    else if (cmd === CMD.get2d) { const n = u64(b, T + 8) * u64(b, T + 16); if (n > SAFE) no('a piece that is too large'); this.wait(cmd, n); }
    else if (back) this.wait(cmd, back);
    return b;
  }
  /** The commands that are about one piece, or about one operation. */
  private pieces(cmd: number, b: Buffer) {
    if (cmd === CMD.init) this.piece(b, 0, true);
    else if (cmd === CMD.fill || cmd === CMD.get) this.within(this.piece(b, 0, true), u64(b, T), u64(b, T + 8));
    else if (cmd === CMD.setHash) this.within(this.piece(b, 0, true), u64(b, T), 0);
    else if (cmd === CMD.get2d) this.block(b);
    else if (cmd === CMD.copy) { const from = this.piece(b, 0, true), to = this.piece(b, T, true); this.within(to, 0, from.bytes); }
    else if (cmd === CMD.allocSize || cmd === CMD.supports) {
      const one = (i: number) => this.piece(b, 4 + i * T, false), whole = one(0), from = Array.from({ length: SRC }, (_, i) => (b.readBigUInt64LE(4 + (i + 1) * T) === 0n ? null : one(i + 1)));
      if (cmd === CMD.supports) for (let i = 0; i <= SRC; i++) if (b.readBigUInt64LE(4 + (11 + i) * T) !== 0n) one(11 + i);
      // Here the other side asks whether the card can do it. An operation that is never run is answered, not refused.
      if (!NEVER.has(whole.op) && !PLACES.has(whole.op)) this.work(b, whole, from, false);
    }
  }
  private set(b: Buffer, size: number): Buffer {
    if (this.o.onlyAnswers) return b;
    this.within(this.piece(b, 0, true), u64(b, T + 1), size);
    const keep = b[T];
    if (keep > 1) no('a mark that does not exist');
    if (keep && !(this.o.mayKeep?.(size) ?? true)) b[T] = 0;
    return b;
  }
  private rows(b: Buffer, size: number): Buffer { if (!this.o.onlyAnswers && this.block(b) !== size) no('rows that are not as long as they say'); return b; }
  /** Several rows with a step between them. Answers how many bytes they have. */
  private block(b: Buffer): number {
    const p = this.piece(b, 0, true), offset = u64(b, T), size = u64(b, T + 8), n = u64(b, T + 16), step = u64(b, T + 24);
    if (n < 1 || n > p.bytes + 1 || (n > 1 && (step < size || step > p.bytes))) no('rows that lie over each other');
    this.within(p, offset, (n - 1) * step + size);
    return n * size;
  }
  private within(p: Piece, offset: number, size: number) { if (!p.held) no('a piece without memory'); if (offset > p.bytes || size > p.bytes - offset) no(`${size} bytes at ${offset} of a piece with ${p.bytes}`); }

  /** Reads one described piece. placed: it must lie in memory that was given on this line. */
  private piece(b: Buffer, at: number, placed: boolean): Piece {
    const type = b.readUInt32LE(at + AT.type), kind = KINDS[type], what = b.readUInt32LE(at + AT.op);
    if (!kind) return no(`kind ${type}, which does not exist`);
    if (what >= OPS.length) no(`operation ${what}, which does not exist`);
    if (PLACES.has(what)) b.fill(0, at + AT.params, at + AT.params + 64);
    if (b[at + AT.nameEnd] !== 0) no('a name without an end');
    const ne = [0, 1, 2, 3].map(i => b.readUInt32LE(at + AT.ne + i * 4)), nb = [0, 1, 2, 3].map(i => b.readUInt32LE(at + AT.nb + i * 4));
    const [per, each] = kind, count = ne.reduce((n, x) => n * x, 1);
    if (ne[0] % per) no('a row that ends in the middle of a block');
    let bytes = 0, most = 0;
    if (count) {
      // For each of them: so many sides packed tightly, and the steps as they are told for the rest. The first one is what ggml counts.
      const rows = ne[0] / per, told = ne.map((n, i) => (n - 1) * nb[i]);
      bytes = (per === 1 ? each + told[0] : Math.floor(ne[0] * nb[0] / per)) + told[1] + told[2] + told[3];
      let tight = rows * each; most = Math.max(bytes, tight + told[1] + told[2] + told[3]);
      for (let k = 1; k < 4; k++) { tight *= ne[k]; most = Math.max(most, tight + told.slice(k + 1).reduce((n, x) => n + x, 0)); }
      if (!(most <= SAFE && count <= SAFE)) no('a piece that is too large');
    }
    const ptr = b.readBigUInt64LE(at + AT.buffer), held = ptr ? this.held.get(ptr) ?? null : null;
    if (placed && !held) no('a piece in memory that was not given');
    if (held && count) {
      if (held.base === null) return no('a piece in memory whose place was never asked for');
      const off = b.readBigUInt64LE(at + AT.data) - held.base;
      if (off < 0n || off > BigInt(held.size) || most > held.size - Number(off)) no(`a piece that reaches past its memory (${most} bytes at ${off} of ${held.size})`);
    }
    return { at, type, op: what, ne, count, bytes, held };
  }

  /** A list of work: every piece comes after those it is made from, and everything that is worked on lies in memory of this line. */
  private graph(cmd: number, b: Buffer): Buffer {
    const n = b.readUInt32LE(12), start = 16 + n * 8;
    if (n < 1 || start + 4 > b.length) no('a list of work that is cut off');
    const many = b.readUInt32LE(start), first = start + 4;
    if (many < 1 || many > MOST_PIECES || n > many || first + many * T !== b.length) no('a list of work that is not as long as it says');
    if (this.o.onlyAnswers) { if (cmd === CMD.supportsBatch) this.wait(cmd, n); return b; }
    if (b.readUInt32LE(0) !== 0) no('a card that is not lent');
    const all = new Map<bigint, Piece>(), run = cmd === CMD.graph;
    for (let i = 0; i < many; i++) {
      const at = first + i * T, id = b.readBigUInt64LE(at);
      if (id === 0n || all.has(id)) no('two pieces with one name');
      const p = this.piece(b, at, false); all.set(id, p);
      if (run && !p.held && b.readBigUInt64LE(at + AT.data) !== 0n) no('a piece in memory that was not given');
      const ptr = b.readBigUInt64LE(at + AT.viewSrc);
      if (ptr) {
        const whole = all.get(ptr); if (!whole || whole === p) return no('a part of something that was not sent');
        if (p.held && p.count) {
          if (!whole.held || whole.held.base === null) return no('a part of something without memory');
          const from = b.readBigUInt64LE(whole.at + AT.data) - whole.held.base + b.readBigUInt64LE(at + AT.viewOffs);
          if (from < 0n || from > BigInt(whole.held.size) || p.bytes > whole.held.size - Number(from)) no('a part that reaches past its memory');
        }
      }
// Only the changing of a kind names itself, as the place it writes to (ggml_cast).
      for (let s = 0; s < SRC; s++) { const x = b.readBigUInt64LE(at + AT.src + s * 8); if (x && (x === id ? p.op !== op.CPY || s !== 1 : !all.has(x))) no('work on something that was not sent'); }
    }
    const done = new Set<bigint>();
    for (let i = 0; i < n; i++) {
      const id = b.readBigUInt64LE(16 + i * 8), p = all.get(id);
      if (!p) return no('work that was not described');
      if (done.has(id)) no('the same work twice'); done.add(id);
      if (NEVER.has(p.op) || PLACES.has(p.op)) { if (run) no(`operation ${OPS[p.op]}, which is never run for others`); continue; }
      this.work(b, p, Array.from({ length: SRC }, (_, s) => all.get(b.readBigUInt64LE(p.at + AT.src + s * 8)) ?? null), run);
    }
    if (cmd === CMD.supportsBatch) this.wait(cmd, n);
    return b;
  }

  /** One operation: does it have what it needs, and do the shapes belong together? run: it is carried out, so all of it must lie in memory. */
  private work(b: Buffer, p: Piece, from: (Piece | null)[], run: boolean) {
    if (SHAPES.has(p.op)) return;
    const bad = (why: string) => no(`operation ${OPS[p.op]} ${why}`), [x, y, z] = from, has = (i: number) => b.readInt32LE(p.at + AT.params + i * 4);
    if ((!x && !FROM_NOTHING.has(p.op)) || (!y && (TWO.has(p.op) || THREE.has(p.op))) || (!z && THREE.has(p.op))) bad('without what it needs');
    if (run && (p.count && !p.held || from.some(s => s && s.count && !s.held))) bad('on something without memory');
    if (p.op === op.CONCAT && (has(0) < 0 || has(0) > 3)) bad('along a side that does not exist');
    if (((p.op === op.UNARY && has(0) >= UNARY) || (p.op === op.GLU && has(0) >= GLU) || ((p.op === op.UNARY || p.op === op.GLU) && has(0) < 0))) bad('of a kind that does not exist');
    if (p.op === op.CONV_3D && (has(0) < 1 || has(1) < 1 || has(2) < 1)) bad('in steps of nothing');
    if (!x || !p.count) return;
    const same = (q: Piece) => q.ne.every((n, i) => n === p.ne[i]);
    if (SAME.has(p.op) && !same(x)) bad('with another shape than it had');
    if (y && OVER.has(p.op) && !y.ne.every((n, i) => n > 0 && p.ne[i] % n === 0)) bad('with shapes that do not fit');
    if ((p.op === op.CPY || p.op === op.CONT) && x.count !== p.count) bad('into another size');
    if (p.op === op.MUL_MAT && y && (x.ne[0] !== y.ne[0] || p.ne[0] !== x.ne[1] || p.ne[1] !== y.ne[1] || p.ne[2] !== y.ne[2] || p.ne[3] !== y.ne[3] || !x.ne[2] || !x.ne[3] || y.ne[2] % x.ne[2] || y.ne[3] % x.ne[3])) bad('with shapes that do not fit');
    if (p.op === op.GET_ROWS && y && (p.ne[0] !== x.ne[0] || p.ne[1] !== y.ne[0] || p.ne[2] !== y.ne[1] || p.ne[3] !== y.ne[2])) bad('with shapes that do not fit');
    if (p.op === op.CONCAT && y && !p.ne.every((n, i) => (i === has(0) ? n === x.ne[i] + y.ne[i] : n === x.ne[i] && n === y.ne[i]))) bad('with shapes that do not fit');
  }

  // ---------- what the lending program answers

  private beginAnswer(long: bigint): Body {
    const w = this.waiting.shift(); if (!w) return no('an answer nobody asked for');
    if (long !== BigInt(w.size)) no(`an answer with ${long} bytes instead of ${w.size}`);
    if (w.cmd === CMD.get || w.cmd === CMD.get2d || w.cmd === CMD.supportsBatch) return { whole: 0, then: b => b, rest: w.size };
    return { whole: w.size, then: b => {
      if (w.cmd === CMD.hello) { if (b[0] !== PROTOCOL[0] || b[1] !== PROTOCOL[1]) no(`protocol ${b[0]}.${b[1]}, which this guard does not know`); b.fill(0, 4); }
      else if (w.cmd === CMD.alloc) { const ptr = b.readBigUInt64LE(0); if (ptr) this.held.set(ptr, { size: u64(b, 8), base: null }); }
      else if (w.cmd === CMD.base) { const h = this.held.get(w.ptr!); if (h) h.base = b.readBigUInt64LE(0); }
      return b;
    } };
  }
}

/** What follows the head of a message: so many bytes that are looked at as a whole, and then the rest, which only passes through. */
type Body = { whole: number; then: (b: Buffer) => Buffer; rest?: number };
/** Cuts a stream into its messages: `lead` bytes, 8 bytes for the length, and the message. Nothing of a message goes on before it was looked at. */
class Frames {
  private head: number; private begin: (head: Buffer) => Body;
  private got: Buffer[] = []; private have = 0; private need: number;
  private opened: Buffer | null = null; private body: Body | null = null; private rest = 0;
  constructor(lead: number, begin: (head: Buffer) => Body) { this.head = this.need = lead + 8; this.begin = begin; }
  take(chunk: Buffer): Buffer[] {
    const out: Buffer[] = []; let at = 0;
    for (;;) {
      if (this.rest) { if (at === chunk.length) return out; const n = Math.min(this.rest, chunk.length - at); out.push(chunk.subarray(at, at += n)); this.rest -= n; continue; }
      const n = Math.min(this.need - this.have, chunk.length - at);
      if (n) { this.got.push(chunk.subarray(at, at += n)); this.have += n; }
      if (this.have < this.need) return out;
      // A copy of its own, so that what was looked at is what goes on.
      const all = Buffer.concat(this.got, this.need); this.got = []; this.have = 0;
      if (!this.body) { this.opened = all; this.body = this.begin(all); this.need = this.body.whole; }
      else { const b = this.body, whole = b.then(all); out.push(this.opened!, ...(whole.length ? [whole] : [])); this.rest = b.rest ?? 0; this.body = this.opened = null; this.need = this.head; }
      // The loop goes on also when the chunk is used up: a message may have no more bytes at all.
    }
  }
}
