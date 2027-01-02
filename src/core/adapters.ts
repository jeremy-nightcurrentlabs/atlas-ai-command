// Adapters: small add-ons (LoRA) for a model on this PC. This file knows the files: what an adapter is, which model it fits, and where
// it is kept. When one may be turned on is decided in parts/adapters.ts. Nothing here makes or trains an adapter.
//
//   - The model's own file is only ever read. The engine lays the adapter over it while it runs.
//   - A file is taken in only when it is an adapter and nothing else, and complete. Its own words about itself are shown, never believed.
//   - Every version is a file of its own and is never changed. Its fingerprint (SHA-256) is what a test result belongs to.
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import path from 'node:path';
import { readParts, type GgufPart } from './engines/gguf.ts';
import { writeFileAtomic } from './paths.ts';

/** What the file says about itself. */
export type Info = { architecture: string; name?: string; base?: string; author?: string; licence?: string; about?: string; rank: number; places: string[]; parts: number };
export type Version = { version: number; sha256: string; file: string; bytes: number; addedAt: number; info: Info };
export type Event = { at: number; what: 'added' | 'on' | 'off' | 'back' | 'deleted' | 'stopped'; version: number; brain?: string; strength?: number };
export type Adapter = { id: string; name: string; next: number; versions: Version[]; log: Event[] };
/** What the owner turned on for a brain. mark and model: the model it was turned on for. */
export type Active = { id: string; version: number; sha256: string; strength: number; mark: string; model: string; approvedAt: number };
type Kept = { v: 1; adapters: Adapter[]; on: Record<string, Active>; problems: Record<string, string> };

export const STRENGTHS = [0.25, 0.5, 0.75, 1, 1.25, 1.5];
export const MOST_BYTES = 8 * 1024 ** 3;
const MOST_LOG = 200, WIDTH: Record<string, number> = { F32: 4, F16: 2, BF16: 2 };
export const refOf = (id: string, version: number) => `${id}@${version}`;

const NOT_ONE = 'This is not an adapter that Atlas can use. It takes adapters of the kind LoRA, as a .gguf file.';

type Pair = { a?: GgufPart; b?: GgufPart };
/** The parts of an adapter come in pairs, one pair for each part of the model it adds to. Mirrors what the engine does when it loads one. */
function pairs(parts: GgufPart[]): Map<string, Pair> {
  const all = new Map<string, Pair>();
  for (const p of parts) {
    const m = /^(.+)\.lora_([ab])$/.exec(p.name); if (!m) throw new Error(NOT_ONE);
    all.set(m[1], { ...all.get(m[1]), [m[2]]: p });
  }
  return all;
}

/** Reads a file and refuses everything that is not a whole adapter. */
export function readAdapter(file: string): Info {
  const { meta, parts, fileBytes } = readParts(file), text = (k: string, most = 200) => { const v = meta.get(k); return typeof v === 'string' && v.trim() ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, most) : undefined; };
  if (meta.get('general.type') !== 'adapter' || meta.get('adapter.type') !== 'lora') throw new Error(NOT_ONE);
  // One that only wakes up after certain words: its strength and its tests would mean something else.
  if (meta.has('adapter.alora.invocation_tokens')) throw new Error(NOT_ONE);
  const all = pairs(parts); if (!all.size) throw new Error(NOT_ONE);
  for (const { a, b } of all.values()) if (!a || !b) throw new Error('This adapter is not complete. Get the file again.');
  for (const p of parts) {
    const wide = WIDTH[p.kind]; if (!wide) throw new Error(NOT_ONE);
    const bytes = p.dims.reduce((n, d) => n * d, wide); if (!(bytes > 0) || p.at + bytes > fileBytes) throw new Error('This adapter is not complete. Get the file again.');
  }
  const architecture = text('general.architecture'); if (!architecture) throw new Error(NOT_ONE);
  return { architecture, name: text('general.name'), base: text('general.base_model.0.name') ?? text('general.basename'), author: text('general.author') ?? text('general.organization'), licence: text('general.license'), about: text('general.description', 600),
    rank: Math.max(...[...all].map(([n, { a, b }]) => (n.endsWith('token_embd.weight') ? a!.dims[0] : b!.dims[0]) ?? 0)), places: [...new Set([...all.keys()].map(n => n.replace(/^blk\.\d+\./, '').replace(/\.weight$/, '')))].sort(), parts: all.size };
}

/** Every file of a model: some come in several ("name-00001-of-00002.gguf"). */
function filesOf(model: string): string[] {
  const m = /^(.*-)00001(-of-(\d{5})\.gguf)$/i.exec(model), n = m ? Number(m[3]) : 1;
  return m && n <= 200 ? Array.from({ length: n }, (_, i) => m[1] + String(i + 1).padStart(5, '0') + m[2]) : [model];
}
/** Worked out once for each file as it is now. */
function once<T>(of: (file: string) => T): (file: string) => T {
  const known = new Map<string, { stamp: string; v: T }>();
  return file => {
    const stamp = filesOf(file).map(f => { const s = fs.statSync(f); return `${s.size} ${s.mtimeMs}`; }).join(), have = known.get(file); if (have?.stamp === stamp) return have.v;
    const v = of(file); known.set(file, { stamp, v }); return v;
  };
}
const modelParts = once(file => {
  const all = filesOf(file).map(readParts); if (all[0].meta.get('general.type') === 'adapter') throw new TypeError('adapter');
  return { architecture: all[0].meta.get('general.architecture'), parts: new Map(all.flatMap(f => f.parts).map(p => [p.name, p.dims])) };
});
const adapterParts = once(file => { const f = readParts(file); return { architecture: f.meta.get('general.architecture'), pairs: pairs(f.parts) }; });

/** Can the engine lay this adapter over this model? The same questions the engine asks when it loads one, so that a wrong one never stops a model from starting. */
export function fits(adapter: string, model: string): boolean {
  try {
    const m = modelParts(model), a = adapterParts(adapter); if (m.architecture !== a.architecture) return false;
    return [...a.pairs].every(([name, p]) => {
      const d = m.parts.get(name), x = p.a!.dims, y = p.b!.dims, at = (l: number[], i: number) => l[i] ?? 1; if (!d) return false;
      if (name.endsWith('token_embd.weight')) return at(d, 0) === at(y, 1) && at(d, 1) === at(x, 1) && at(x, 0) === at(y, 0);
      return at(d, 0) === at(x, 0) && at(d, 1) === at(y, 1) && at(x, 1) === at(y, 0) && at(d, 2) === at(x, 2) && at(d, 2) === at(y, 2);
    });
  } catch { return false; }
}

/** A fingerprint of a model: its size, its whole description and 64 samples of its numbers from each file. Reading all of a 20 GB file would take a minute. */
export const modelMark = once(file => {
  const sum = crypto.createHash('sha256');
  for (const f of filesOf(file)) {
    const { headerBytes, fileBytes } = readParts(f), fd = fs.openSync(f, 'r');
    try {
      const take = (at: number, n: number) => { const b = Buffer.alloc(Math.min(n, fileBytes - at)); sum.update(b.subarray(0, fs.readSync(fd, b, 0, b.length, at))); };
      sum.update(`${fileBytes};`); take(0, headerBytes);
      for (let i = 0; i < 64; i++) take(headerBytes + Math.floor((fileBytes - headerBytes) * i / 64), 65_536);
    } finally { fs.closeSync(fd); }
  }
  return sum.digest('hex');
});
const hashOf = once(file => {
  const sum = crypto.createHash('sha256'), fd = fs.openSync(file, 'r'), b = Buffer.alloc(1 << 20);
  try { for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0;) sum.update(b.subarray(0, n)); } finally { fs.closeSync(fd); }
  return sum.digest('hex');
});

/** The folder with the adapters, and the list of them. */
export class AdapterStore {
  readonly dir: string; private list: string; kept: Kept;
  constructor(root: string) {
    this.dir = path.join(root, 'adapters'); this.list = path.join(this.dir, 'list.json'); fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.kept = { v: 1, adapters: [], on: {}, problems: {} };
    if (fs.existsSync(this.list)) {
      // A list that cannot be read is put aside, never written over: the files are still there, and nothing is turned on.
      try { const k = JSON.parse(fs.readFileSync(this.list, 'utf8')); if (k?.v !== 1 || !Array.isArray(k.adapters)) throw new Error('not known'); this.kept = { v: 1, adapters: k.adapters, on: k.on ?? {}, problems: k.problems ?? {} }; } catch { fs.renameSync(this.list, `${this.list}.${Date.now()}.unreadable`); }
    }
    for (const f of fs.readdirSync(this.dir)) if (f.endsWith('.part')) fs.rmSync(path.join(this.dir, f), { force: true });       // cut off while it came in
  }
  save() { writeFileAtomic(this.list, JSON.stringify(this.kept, null, 1)); }
  get(id: string) { return this.kept.adapters.find(a => a.id === id); }
  version(id: string, version: number) { return this.get(id)?.versions.find(v => v.version === version); }
  file(v: Version) { return path.join(this.dir, path.basename(v.file)); }
  /** Is the file still exactly the one that was taken in? */
  whole(v: Version) { try { return hashOf(this.file(v)) === v.sha256; } catch { return false; } }
  note(a: Adapter, e: Omit<Event, 'at'>) { a.log.push({ at: Date.now(), ...e }); a.log.splice(0, a.log.length - MOST_LOG); }

  /** Takes in a file that has arrived in this folder. to: the adapter it is a new version of. */
  add(part: string, name: string, to?: string): { adapter: Adapter; version: Version } {
    const info = readAdapter(part), sha256 = hashOf(part), bytes = fs.statSync(part).size;
    for (const a of this.kept.adapters) for (const v of a.versions) if (v.sha256 === sha256) throw new Error(`Atlas has this file already: ${a.name}, version ${v.version}.`);
    const old = to ? this.get(to) : undefined; if (to && !old) throw new Error('That adapter does not exist');
    const adapter: Adapter = old ?? { id: crypto.randomUUID().slice(0, 8), name: name.trim().slice(0, 80) || info.name?.slice(0, 80) || 'Adapter', next: 1, versions: [], log: [] };
    const version: Version = { version: adapter.next, sha256, file: `${adapter.id}-${adapter.next}.gguf`, bytes, addedAt: Date.now(), info };
    fs.renameSync(part, this.file(version));
    adapter.next++; adapter.versions.push(version); this.note(adapter, { what: 'added', version: version.version });      // a number is never used twice, also after a version was deleted
    if (!old) this.kept.adapters.push(adapter);
    this.save(); return { adapter, version };
  }
  remove(a: Adapter, v: Version) {
    fs.rmSync(this.file(v), { force: true, maxRetries: 5, retryDelay: 100 });
    a.versions = a.versions.filter(x => x !== v); this.note(a, { what: 'deleted', version: v.version });
    if (!a.versions.length) this.kept.adapters = this.kept.adapters.filter(x => x !== a);
    this.save();
  }
}
