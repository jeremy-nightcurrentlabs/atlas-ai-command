// How much a built-in text model can keep in mind at once (its "memory"), chosen for this computer.
//
// Every model used to get 8,192 tokens. That is enough to talk, but not to work on files: a small web page takes 5,000 of
// them, so a model that wrote one had nothing left to read it back or to put it right. More of it costs graphics memory,
// and how much differs from model to model, so it is worked out from the model's own file.
import { readGguf } from './engines/gguf.ts';
import type { Brain } from './brains/types.ts';
import type { GpuReading } from './gpu.ts';

export const BASIC = 8192;
/** Tried from the top. More than this is slow to read on a home computer, and seldom needed. */
const STEPS = [32_768, 24_576, 16_384, 12_288];
const BASIC_COST = 45;                 // MB for 1,024 tokens: what the older sums count for the first 8,192
const SPARE_MB = 950;                  // stays free on the card
const OTHERS_MB = [1000, 2000];        // for other programs: at least, and at most. A game that happens to run now says nothing about tomorrow.

/** Graphics memory for a memory of this size. kvMb: for 1,024 tokens, from the model's file. */
export const ctxMb = (ctx: number, kvMb = BASIC_COST) => Math.min(ctx, BASIC) / 1024 * BASIC_COST + Math.max(0, ctx - BASIC) / 1024 * Math.max(BASIC_COST, kvMb);

/** The size that fits this card, or null to leave the model as it is: set by hand, not a model on the card, or nothing known about the card. */
export function planCtx(b: Brain, card: GpuReading | null | undefined, mayShare: boolean): { ctx: number; kvMb: number } | null {
  const c = b.row.config;
  if (b.row.kind !== 'builtin-text' || Array.isArray(c.engineCmd) || typeof c.modelPath !== 'string') return null;
  if (c.ctxAuto !== true && (c.ctxAuto === false || (c.ctx ?? BASIC) !== BASIC)) return null;      // the owner's own choice
  if (typeof c.gpuLayers === 'number' || c.vramEstimateMb) return null;                            // does not fit the card as it is
  if (!card?.exact || !card.totalMb || card.builtIn) return null;      // graphics in the processor use ordinary memory, which other programs need too
  let info; try { info = readGguf(c.modelPath); } catch { return null; }
  if (!info.kvMb) return null;
  const now = c.ctx ?? BASIC, e = b.split?.(), kvMb = Math.ceil(info.kvMb);
  // needMb() and split() count the present size: taken out again, so that every size is compared from the same start.
  const bare = (n: number) => n - ctxMb(now, c.kvMb);
  const room = card.totalMb - Math.min(OTHERS_MB[1], Math.max(OTHERS_MB[0], card.usedMb)) - SPARE_MB;
  const whole = bare(b.needMb()), least = e ? bare(e.leastMb) : Infinity;
  // A model of experts that does not fit whole shares the card with ordinary memory, where the owner allows that.
  const start = whole + ctxMb(BASIC) <= room || !mayShare ? whole : least;
  const early = Math.max(0, kvMb - BASIC_COST) * BASIC / 1024;     // what the older sums leave out for the first part
  const ctx = STEPS.find(n => n <= (info.contextLength ?? 0) && start + early + ctxMb(n, kvMb) <= room) ?? BASIC;
  return { ctx, kvMb };
}
