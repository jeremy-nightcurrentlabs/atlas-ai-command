// Models made of "experts" (mixture of experts). Such a model holds many parts and uses only a few of them for each
// word, so it can be much bigger than the graphics card and still answer quickly: everything that is needed for every
// word goes on the card together with the experts that are used most, and the rest waits in ordinary memory.
//
// This file does the sums. The engine makes the exact choice at every load, from the memory that is free at that moment.
import fs from './rooms/fs.ts';
import { ctxMb } from './context.ts';
import { readGguf } from './engines/gguf.ts';

const MB = 1024 * 1024;

/** How a model of this kind is made up, in MB. */
export type Experts = {
  expertsMb: number;     // the experts, all together
  tableMb: number;       // a very large lookup table: the engine reads the few rows it needs from the disk, so it takes no memory
  inputMb: number;       // the word list at the start of the model: always in ordinary memory
  restMb: number;        // everything that is used for every word
  share: number;         // the part of the experts one word uses, 0 to 1
  guess?: boolean;       // worked out from the model's name, not read from its file
};

/** Graphics memory when all of it is on the card: the same sum as for any other model, without the table. */
export const fullMb = (e: Experts, mmprojMb = 0, ctx = 8192, kvMb?: number) => Math.ceil((e.expertsMb + e.inputMb + e.restMb) * 1.08 + mmprojMb + ctxMb(ctx, kvMb) + 350);
/** The least graphics memory it can work with: what every word needs, room to work in, and a small choice of experts. */
export const leastMb = (e: Experts, mmprojMb = 0, ctx = 8192, kvMb?: number) => Math.ceil(e.restMb * 1.05 + mmprojMb + ctxMb(ctx, kvMb) + 1600 + e.expertsMb * Math.max(0.05, e.share));
/** With all of the experts in ordinary memory: slower, but it runs. */
export const bareMb = (e: Experts, mmprojMb = 0, ctx = 8192, kvMb?: number) => Math.ceil(e.restMb * 1.05 + mmprojMb + ctxMb(ctx, kvMb) + 1200);
/** Ordinary memory it takes when shared. The engine keeps a whole copy of the experts there, also of those on the card. */
export const ramMb = (e: Experts) => Math.ceil(e.expertsMb + e.inputMb + 1024);

/** How the engine is asked to share a model, best first. When one of these cannot be loaded, the next is tried. */
export const SPLITS = 3;
/** fastest: the owner chose to lock all of it, whatever that leaves for other programs.
 *  commitFreeMb: what Windows can still promise to programs, less what the model takes on the card, which Windows counts too. Left out where that does not matter. */
export type Room = { step: number; keepFreeMb: number; ramFreeMb: number; ramTotalMb?: number; commitFreeMb?: number; fastest?: boolean };
/** Kept free on the card besides, for a model that also reads pictures or is loaded the fastest way. Measured with Mistral 5 Nano: asked to leave
 *  1,024 MB, the engine left 340 while it worked, and 240 with the part that reads pictures in ordinary memory. */
export const SPARE_MB = 1024;
export function splitArgs(e: Experts, r: Room): string[] {
  const need = ramMb(e);
  // The engine also keeps earlier conversations in ordinary memory, 8 GB of them unless told otherwise. Not at the cost of the model.
  const earlier = Math.max(0, Math.min(8192, Math.floor(r.ramFreeMb - need - 6144)));
  const args = ['--cache-ram', String(earlier)];
  if (r.step >= 2) return [...args, '-ngl', '999', '--cpu-moe', '--fit', 'off'];                                       // all experts in ordinary memory: slowest, needs the least
  if (r.step === 1) return [...args, '--fit', 'on', '--fit-target', String(r.keepFreeMb + 1024)];                       // whole layers on the card while they fit
  // The engine measures, and fills the room that is left on the card with the experts in use. How it holds all of them in ordinary memory makes
  // the most difference. Left to itself it locks them, a whole copy: the fastest, where that leaves plenty for other programs. "auto" locks them where
  // the file lies in memory, without a copy and only up to half of the memory less 4 GB. "mmap" locks nothing. Measured once each with Mistral 5 Nano on a
  // 16 GB card and 64 GB: 38, 32 and 26 tokens a second, and Windows could then still promise 1.4, 18 and 48 GB to other programs.
  const promise = (r.commitFreeMb ?? Infinity) - 8192, half = Math.min(e.expertsMb, Math.max(0, (r.ramTotalMb ?? 0) / 2 - 4096)), few = Math.min(earlier, 1024);
  // The owner's choice counts as far as it can work. Locked that way, the engine took nearly 4 GB more than the model on that PC, and Windows gave out 3 GB
  // more: at least 2 GB of free memory and 1 GB to promise are left.
  const own = r.fastest === true && r.ramFreeMb >= need + 6144 && (r.commitFreeMb ?? Infinity) >= need + 4096;
  const roomy = r.ramFreeMb >= need + 8192 && promise >= need;
  const mode = own || roomy ? [] : ['--load-mode', half > 0 && r.ramFreeMb >= half + few + 12_288 && promise >= half + few ? 'auto' : 'mmap'];
  // Earlier conversations get what the model leaves, never the other way round. One of 98,304 tokens takes about 1,000 MB. Where half of the memory
  // is locked, or all of it by the owner's choice, little is left: with 3,200 MB for them free memory went down to 2.7 GB on that PC.
  if (roomy) args[1] = String(Math.floor(Math.min(earlier, promise - need))); else if (own || mode[1] === 'auto') args[1] = String(few);
  return [...args, '--moe-cache-fit', '--fit', 'on', '--fit-target', String(r.keepFreeMb), ...mode];
}

type Told = { e: Experts | null; kvMb?: number };
const known = new Map<string, Told & { stamp: string }>();
/** What a model file says about itself, read once. Null when it cannot be read. */
function told(file: unknown): Told | null {
  if (typeof file !== 'string') return null;
  let stamp = '';
  try { const s = fs.statSync(file); stamp = `${s.size} ${s.mtimeMs}`; } catch { return null; }
  const have = known.get(file);
  if (have?.stamp === stamp) return have;
  let t: Told = { e: null };
  try { const g = readGguf(file); t = { e: g.experts ?? null, kvMb: g.kvMb }; } catch (x) { if ((x as NodeJS.ErrnoException).code) return null; /* could not be opened just now: look again next time. Anything else is not a model: said elsewhere */ }
  known.set(file, { stamp, ...t });
  return t;
}
/** Reads how a model file is made up. Null for an ordinary model, or a file that cannot be read. */
export const expertsOf = (file: unknown): Experts | null => told(file)?.e ?? null;
/** Graphics memory for 1,024 tokens, from the model's own file. Half as much again, because the engine can take more than the file tells: Mistral 5 Nano
 *  took 10.6 MB where its file says 8. Undefined when the file says nothing. */
export const kvOf = (file: unknown): number | undefined => { const kv = told(file)?.kvMb; return kv && kv * 1.5; };

/** For a model that is not on this computer and not in the shipped list: told from its name ("35B-A3B" uses 3 of its 35 billion numbers for a word). */
export function guessExperts(name: string, sizeBytes: number): Experts | null {
  const m = /(?:^|[-_ ])(\d+(?:\.\d+)?)B[-_ ]A(\d+(?:\.\d+)?)B(?:[-_ .]|$)/i.exec(name);
  if (!m || !(Number(m[2]) < Number(m[1]))) return null;
  const mb = sizeBytes / MB;
  return { expertsMb: Math.round(mb * 0.87), tableMb: 0, inputMb: Math.round(mb * 0.02), restMb: Math.round(mb * 0.11), share: Math.min(1, Number(m[2]) / Number(m[1])), guess: true };
}
