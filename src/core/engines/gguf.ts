// Reads the description at the start of a GGUF model file: what kind of model it is, how big,
// how it was compressed, and the list of its parts. Atlas's own code, no engine involved.
//
// This is the first brick of an engine of our own (see docs/OWN-ENGINE.md): an engine must be
// able to open a model before it can run one. Today Atlas uses it to describe a model file and
// to refuse a file that is not a model.
import { levelsIn } from '../effort.ts';
import fs from '../rooms/fs.ts';
import type { Experts } from '../experts.ts';

export type GgufInfo = {
  version: number;
  architecture?: string; name?: string; sizeLabel?: string; licence?: string;
  compression?: string;                 // how the numbers are stored, e.g. "Q4_K_M"
  contextLength?: number; layers?: number; width?: number; vocabulary?: number;
  hasChatTemplate: boolean;
  thinkSwitch?: true;              // its template can leave thinking out (enable_thinking)
  thinkLevels?: string[];          // how much it can be told to think, when its template knows levels (see ../effort.ts)
  parts: number;                        // number of tensors
  parameters: number;                   // how many numbers the model is made of
  fileBytes: number;
  partKinds: Record<string, number>;    // how many parts are stored in each number format
  partsStart: number; headerBytes: number;   // where the list of parts starts, and where it ends
  kvMb?: number;                        // memory for every 1,024 tokens the model keeps in mind, in MB (at most: some kinds of model need less)
  experts?: Experts;                    // set for a model made of experts: how much of it they are
};

// File types named in the format's specification (general.file_type).
const FILE_TYPES: Record<number, string> = { 0: 'F32', 1: 'F16', 2: 'Q4_0', 3: 'Q4_1', 7: 'Q8_0', 8: 'Q5_0', 9: 'Q5_1', 10: 'Q2_K', 11: 'Q3_K_S', 12: 'Q3_K_M', 13: 'Q3_K_L',
  14: 'Q4_K_S', 15: 'Q4_K_M', 16: 'Q5_K_S', 17: 'Q5_K_M', 18: 'Q6_K', 19: 'IQ2_XXS', 20: 'IQ2_XS', 21: 'Q2_K_S', 22: 'IQ3_XS', 23: 'IQ3_XXS', 24: 'IQ1_S', 25: 'IQ4_NL',
  26: 'IQ3_S', 27: 'IQ3_M', 28: 'IQ2_S', 29: 'IQ2_M', 30: 'IQ4_XS', 31: 'IQ1_M', 32: 'BF16' };
// Number formats a part can be stored in (tensor type ids).
const TENSOR_TYPES: Record<number, string> = { 0: 'F32', 1: 'F16', 2: 'Q4_0', 3: 'Q4_1', 6: 'Q5_0', 7: 'Q5_1', 8: 'Q8_0', 9: 'Q8_1', 10: 'Q2_K', 11: 'Q3_K', 12: 'Q4_K', 13: 'Q5_K',
  14: 'Q6_K', 15: 'Q8_K', 16: 'IQ2_XXS', 17: 'IQ2_XS', 18: 'IQ3_XXS', 19: 'IQ1_S', 20: 'IQ4_NL', 21: 'IQ3_S', 22: 'IQ2_S', 23: 'IQ4_XS', 24: 'I8', 25: 'I16', 26: 'I32', 27: 'I64',
  28: 'F64', 29: 'IQ1_M', 30: 'BF16' };
// Bytes taken by one value of each fixed-size kind: u8 i8 u16 i16 u32 i32 f32 bool, then (10) u64 i64 f64.
const SIZE: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
const LIMIT = { entries: 100_000, parts: 200_000, text: 32_000_000, list: 50_000_000, dims: 8 };

class NotAModel extends Error {}

/** Reads through the file a block at a time, so a multi-gigabyte model costs a few megabytes. */
class Reader {
  fd: number; pos = 0; private buf = Buffer.alloc(1 << 20); private start = 0; private len = 0; size: number;
  constructor(file: string) { this.fd = fs.openSync(file, 'r'); this.size = fs.fstatSync(this.fd).size; }
  close() { fs.closeSync(this.fd); }
  private at(n: number): number {
    if (this.pos + n > this.size) throw new NotAModel('the file ends too early');
    if (this.pos < this.start || this.pos + n > this.start + this.len) {
      if (n > this.buf.length) this.buf = Buffer.alloc(n);
      this.start = this.pos;
      this.len = fs.readSync(this.fd, this.buf, 0, this.buf.length, this.pos);
      if (this.len < n) throw new NotAModel('the file ends too early');
    }
    const o = this.pos - this.start; this.pos += n; return o;
  }
  skip(n: number) { if (n < 0 || this.pos + n > this.size) throw new NotAModel('the file ends too early'); this.pos += n; }
  u32() { return this.buf.readUInt32LE(this.at(4)); }
  u64() { const v = this.buf.readBigUInt64LE(this.at(8)); if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new NotAModel('a size in the file is impossibly large'); return Number(v); }
  text(max = LIMIT.text) { const n = this.u64(); if (n > max) throw new NotAModel('a piece of text in the file is impossibly long'); return this.buf.toString('utf8', this.at(n), this.pos - this.start); }
  value(type: number): unknown {
    switch (type) {
      case 0: return this.buf.readUInt8(this.at(1));
      case 1: return this.buf.readInt8(this.at(1));
      case 2: return this.buf.readUInt16LE(this.at(2));
      case 3: return this.buf.readInt16LE(this.at(2));
      case 4: return this.u32();
      case 5: return this.buf.readInt32LE(this.at(4));
      case 6: return this.buf.readFloatLE(this.at(4));
      case 7: return this.buf.readUInt8(this.at(1)) !== 0;
      case 8: return this.text();
      case 9: {                                              // a list: small ones are kept, long ones are only counted
        const of = this.u32(), count = this.u64();
        if (count > LIMIT.list) throw new NotAModel('a list in the file is impossibly long');
        if (count <= 64 && of !== 9) { const out = []; for (let i = 0; i < count; i++) out.push(this.value(of)); return out; }
        if (SIZE[of]) this.skip(SIZE[of] * count);
        else if (of === 8) for (let i = 0; i < count; i++) this.skip(this.u64());
        else throw new NotAModel('the file uses a kind of list this reader does not know');
        return { count };
      }
      case 10: return this.u64();
      case 11: { const v = this.buf.readBigInt64LE(this.at(8)); return Number(v); }
      case 12: return this.buf.readDoubleLE(this.at(8));
      default: throw new NotAModel('the file uses a kind of value this reader does not know');
    }
  }
}

// Parts of a model made of experts. Shared experts ("shexp") are used for every word, so they are not counted as experts.
const EXPERT = /\.ffn_(up|down|gate|gate_up)_(ch|)exps\./;
const TABLE_FROM = 4 * 1024 ** 3;       // the engine leaves a lookup table of this size or more on the disk

/** The start of a file: its entries, and the list of its parts. */
function front(r: Reader) {
  if (r.size < 24) throw new NotAModel('the file is too small');
  if (r.u32() !== 0x46554747) throw new NotAModel('the file does not start the way a model file does');   // the letters G G U F
  const version = r.u32();
  if (version < 2 || version > 3) throw new NotAModel(`this is version ${version} of the format, which this reader does not know`);
  const parts = r.u64(), entries = r.u64();
  if (parts > LIMIT.parts || entries > LIMIT.entries) throw new NotAModel('the file claims an impossible number of parts');
  const meta = new Map<string, unknown>();
  for (let i = 0; i < entries; i++) { const key = r.text(65_536); meta.set(key, r.value(r.u32())); }
  const partsStart = r.pos, spots: { name: string; at: number; dims: number[]; kind: string }[] = [];
  let parameters = 0; const partKinds: Record<string, number> = {};
  for (let i = 0; i < parts; i++) {
    const name = r.text(65_536);
    const dims = r.u32();
    if (dims > LIMIT.dims) throw new NotAModel('a part has an impossible shape');
    const shape: number[] = []; for (let d = 0; d < dims; d++) shape.push(r.u64()); const n = shape.reduce((a, b) => a * b, 1);
    const kind = TENSOR_TYPES[r.u32()] ?? 'other';
    spots.push({ name, dims: shape, kind, at: r.u64() });                    // where the part's numbers start
    parameters += n; partKinds[kind] = (partKinds[kind] ?? 0) + 1;
  }
  return { version, parts, meta, partsStart, spots, parameters, partKinds, headerBytes: r.pos };
}

/** The parts of one file with their size in bytes: a part ends where the next one starts. */
function sizes(f: ReturnType<typeof front>, fileBytes: number): { name: string; bytes: number }[] {
  const given = f.meta.get('general.alignment'), align = Number.isSafeInteger(given) && (given as number) > 0 ? given as number : 32, data = Math.ceil(f.headerBytes / align) * align;
  const spots = [...f.spots].sort((a, b) => a.at - b.at);
  return spots.map((s, i) => ({ name: s.name, bytes: Math.max(0, (i + 1 < spots.length ? spots[i + 1].at : fileBytes - data) - s.at) }));
}
/** The parts in the other files of a model that comes in several ("name-00001-of-00002.gguf"). Null when one is not there, or this is not the first. */
function others(file: string, count: number): { name: string; bytes: number }[] | null {
  const m = /^(.*-)00001(-of-(\d{5})\.gguf)$/i.exec(file); if (!m || Number(m[3]) !== count || count > 200) return null;
  const all: { name: string; bytes: number }[] = [];
  for (let i = 2; i <= count; i++) {
    let r: Reader; try { r = new Reader(m[1] + String(i).padStart(5, '0') + m[2]); } catch { return null; }
    try { all.push(...sizes(front(r), r.size)); } finally { r.close(); }
  }
  return all;
}

/** One part: its name, its shape, how its numbers are stored, and where they start in the file. */
export type GgufPart = { name: string; dims: number[]; kind: string; at: number };
/** The entries and the parts of one file, for work that needs more than a description (see ../adapters.ts). Throws like readGguf. */
export function readParts(file: string): { meta: Map<string, unknown>; parts: GgufPart[]; headerBytes: number; fileBytes: number } {
  const r = new Reader(file);
  try {
    const f = front(r), given = f.meta.get('general.alignment'), align = Number.isSafeInteger(given) && (given as number) > 0 ? given as number : 32, data = Math.ceil(f.headerBytes / align) * align;
    return { meta: f.meta, parts: f.spots.map(s => ({ ...s, at: data + s.at })), headerBytes: f.headerBytes, fileBytes: r.size };
  } catch (e) {
    if (e instanceof NotAModel) throw new Error(`That is not a file Atlas can read: ${e.message}.`);
    if (e instanceof RangeError) throw new Error('That is not a file Atlas can read: the file is damaged.');
    throw e;
  } finally { r.close(); }
}

/** Describes a GGUF model file. Throws a plain-worded error if the file is not one. wholeBytes: the size of the whole file, when only its start is here. */
export function readGguf(file: string, wholeBytes?: number): GgufInfo {
  const r = new Reader(file);
  try {
    const f = front(r), { version, parts, meta, partsStart, parameters, partKinds, headerBytes } = f;
    const arch = typeof meta.get('general.architecture') === 'string' ? meta.get('general.architecture') as string : undefined;
    const num = (k: string) => (typeof meta.get(k) === 'number' ? meta.get(k) as number : undefined);
    const str = (k: string) => (typeof meta.get(k) === 'string' ? (meta.get(k) as string).slice(0, 200) : undefined);
    const fileBytes = wholeBytes ?? r.size;
    let experts: Experts | undefined;
    const count = arch ? num(`${arch}.expert_count`) : undefined;
    const whole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) > 0;
    // A model in several files says so. Without all of them nothing can be said about the whole.
    const files = num('split.count') ?? 1, more = files > 1 ? wholeBytes === undefined ? others(file, files) : null : [];
    if (arch && whole(count) && more) {
      const sum = { experts: 0, table: 0, input: 0, rest: 0 };
      for (const { name, bytes } of [...sizes(f, fileBytes), ...more]) sum[EXPERT.test(name) ? 'experts' : name === 'per_layer_token_embd.weight' && bytes > TABLE_FROM ? 'table' : /^(per_layer_)?token_embd\.weight$/.test(name) ? 'input' : 'rest'] += bytes;
      const u = meta.get(`${arch}.expert_used_count`), used = Array.isArray(u) ? Math.max(0, ...u.filter(whole)) : whole(u) ? u : 0;
      const mb = (n: number) => Math.round(n / 1048576);
      if (sum.experts > 0) experts = { expertsMb: mb(sum.experts), tableMb: mb(sum.table), inputMb: mb(sum.input), restMb: mb(sum.rest), share: Math.min(1, used > 0 ? used / count : 0.1) };
    }
    // For every token the engine keeps two rows of numbers in every layer, two bytes each.
    let kvMb: number | undefined;
    if (arch) {
      const layers = num(`${arch}.block_count`), heads = num(`${arch}.attention.head_count`), width = num(`${arch}.embedding_length`), kv = meta.get(`${arch}.attention.head_count_kv`) ?? heads;
      const each = heads && width ? width / heads : 0, row = (num(`${arch}.attention.key_length`) ?? each) + (num(`${arch}.attention.value_length`) ?? each);
      // Some kinds keep these rows only in every so many layers (Qwen3.5: every fourth, which its files need not say).
      const every = num(`${arch}.full_attention_interval`) ?? (/^qwen35/.test(String(arch)) ? 4 : 1);
      const all = Array.isArray(kv) ? kv.reduce((n: number, x) => n + (typeof x === 'number' ? x : 0), 0) : typeof kv === 'number' && layers ? kv * (every > 1 ? Math.ceil(layers / every) + 1 : layers) : 0;
      const mb = all * row * 2 * 1024 / 1048576;
      if (Number.isFinite(mb) && mb > 0) kvMb = Math.round(mb * 10) / 10;
    }
    const levels = levelsIn(meta.get('tokenizer.chat_template')), tokens = meta.get('tokenizer.ggml.tokens') as { count?: number } | unknown[] | undefined;
    return {
      version, architecture: arch, name: str('general.name'), sizeLabel: str('general.size_label'), licence: str('general.license'),
      compression: FILE_TYPES[num('general.file_type') ?? -1],
      contextLength: arch ? num(`${arch}.context_length`) : undefined, layers: arch ? num(`${arch}.block_count`) : undefined, width: arch ? num(`${arch}.embedding_length`) : undefined,
      vocabulary: Array.isArray(tokens) ? tokens.length : tokens?.count,
      hasChatTemplate: typeof meta.get('tokenizer.chat_template') === 'string', ...(levels.length ? { thinkLevels: levels } : {}), ...(/\benable_thinking\b/.test(String(meta.get('tokenizer.chat_template') ?? '')) ? { thinkSwitch: true as const } : {}),
      parts, parameters, fileBytes, partKinds, partsStart, headerBytes, kvMb, experts,
    };
  } catch (e) {
    if (e instanceof NotAModel) throw new Error(`That is not a model file Atlas can read: ${e.message}.`);
    if (e instanceof RangeError) throw new Error('That is not a model file Atlas can read: the file is damaged.');
    throw e;
  } finally { r.close(); }
}
