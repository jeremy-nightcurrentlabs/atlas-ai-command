// How much a built-in text model can keep in mind at once (its "memory"), chosen for this computer.
//
// Every model used to get 8,192 tokens. That is enough to talk, but not to work on files: a small web page takes 5,000 of
// them, so a model that wrote one had nothing left to read it back or to put it right. More of it costs graphics memory,
// and how much differs from model to model, so it is worked out from the model's own file.
import fs from './rooms/fs.ts';
import os from 'node:os';
import { readGguf } from './engines/gguf.ts';
import type { Brain } from './brains/types.ts';
import type { GpuReading } from './gpu.ts';

export const BASIC = 8192;
/** Tried from the top. The first two only where they cost little: see LARGE. */
const STEPS = [262_144, 131_072, 98_304, 65_536, 32_768, 24_576, 16_384, 12_288];
/** Measured with a 35B model of experts on a 16 GB card and 32 GB of ordinary memory. 65,536 wrote as fast as 32,768, and 98,304 about a tenth slower. Both
 *  found as much in a long text. 98,304 left over 1 GB of ordinary memory with fewer earlier states kept (KEPT_STATES), and half of that without. With 131,072
 *  the engine crashed in 9 of 10 starts. Only a model that shares the card goes so high: one that has it to itself would push others out for it. */
const LARGE = { shared: 98_304, alone: 65_536, else: 32_768, ramMb: 30_000 };
/** The engine keeps earlier states of the conversation in ordinary memory, 32 of them unless told otherwise. */
export const KEPT_STATES = ['--ctx-checkpoints', '4'], MANY = 32_768;
const BASIC_COST = 45;                 // MB for 1,024 tokens: what the older sums count for the first 8,192
const SPARE_MB = 950;                  // stays free on the card
/** Work on files needs this much: a helper starts with about 12,000 tokens, and a PC whose model holds less is not given any. */
const WORK = 16_384;
const TIGHT = { others: 700, spare: 350 };   // what is kept free, in MB, when a small card would otherwise miss WORK. The Governor keeps the same 350.
const OTHERS_MB = [1000, 2000];        // for other programs: at least, and at most. A game that happens to run now says nothing about tomorrow.

export const fileMb = (p?: string) => { try { return p ? Math.ceil(fs.statSync(p).size / 1048576) : 0; } catch { return 0; } };
/** Graphics memory for a memory of this size. kvMb: for 1,024 tokens, from the model's file. */
export const ctxMb = (ctx: number, kvMb = BASIC_COST) => Math.min(ctx, BASIC) / 1024 * Math.min(BASIC_COST, kvMb) + Math.max(0, ctx - BASIC) / 1024 * kvMb;

/** Without a card of its own a model works in ordinary memory: this much of it at most, the rest is for the system and other programs. */
const RAM_SHARE = 0.6;
/** The most it gets there. A processor reads slowly: 16,384 tokens can already take minutes. An Apple chip is as quick as a card. */
const RAM_MOST = { apple: 65_536, else: WORK };

export type Plan = { ctx: number; kvMb: number; eyesInRam: boolean; gpuLayers?: number; vramEstimateMb?: number };
/** The next smaller and the next bigger size. null: there is none. */
export const smaller = (ctx: number): number | null => [...STEPS, BASIC].find(n => n < ctx) ?? null;
export const bigger = (ctx: number): number | null => STEPS.findLast(n => n > ctx) ?? null;
/** The sizes that can be chosen, from small to big. */
export const sizes = (most: number): number[] => [4096, BASIC, ...STEPS.toReversed()].filter(n => n <= most);

/**
 * The size that fits this computer, or null to leave the model as it is: set by hand, or nothing known about the card.
 * tested: what the quick tests on this very computer found (see tuning.ts). It takes the place of the general limits, but the sums still have to fit.
 */
export function planCtx(b: Brain, card: GpuReading | null | undefined, mayShare: boolean, ramMb = os.totalmem() / 1048576, tested?: number): Plan | null {
  const c = b.row.config;
  if (b.row.kind !== 'builtin-text' || Array.isArray(c.engineCmd) || typeof c.modelPath !== 'string') return null;
  if (c.ctxAuto !== true && (c.ctxAuto === false || (c.ctx ?? BASIC) !== BASIC)) return null;      // the owner's own choice
  if (!card?.totalMb || !b.usesLocalGpu) return null;
  let info; try { info = readGguf(c.modelPath); } catch { return null; }
  if (!info.kvMb) return null;
  if (typeof c.gpuLayers === 'number' || c.vramEstimateMb) return halved(b, card, info, ramMb, tested);
  // No card, graphics inside the processor, or an Apple chip: all of it is in ordinary memory.
  if (card.kind === 'system' || card.kind === 'apple' || card.builtIn) return inRam(b, card, info, ramMb, tested);
  const now = c.ctx ?? BASIC, e = b.split?.(), kvMb = Math.ceil(info.kvMb);
  // needMb() and split() count the present size: taken out again, so that every size is compared from the same start.
  const eyes = c.eyesInRam === true ? fileMb(c.mmprojPath) : 0;    // counted here as if they were on the card, so that the answer is the same at every start
  const bare = (n: number) => n - ctxMb(now, c.kvMb) + eyes;
  const room = card.totalMb - Math.min(OTHERS_MB[1], Math.max(OTHERS_MB[0], card.usedMb)) - SPARE_MB;
  const whole = bare(b.needMb()), least = e ? bare(e.leastMb) : Infinity;
  // A model of experts that does not fit whole shares the card with ordinary memory, where the owner allows that.
  const start = whole + ctxMb(BASIC) <= room || !mayShare ? whole : least;
  const early = Math.max(0, kvMb - BASIC_COST) * BASIC / 1024;     // what the older sums leave out for the first part
  const most = tested ?? (kvMb > BASIC_COST || ramMb < LARGE.ramMb ? LARGE.else : start === least ? LARGE.shared : LARGE.alone);
  const ctx = STEPS.find(n => n <= most && n <= (info.contextLength ?? 0) && start + early + ctxMb(n, kvMb) <= room) ?? BASIC;
  // A small card: the part of the model that reads pictures can wait in ordinary memory. Pictures then take longer to read, everything else is as fast.
  if (!e && ctx < WORK && (tested ?? WORK) >= WORK && WORK <= (info.contextLength ?? 0)) {
    const tight = card.totalMb - Math.max(TIGHT.others, card.usedMb) - TIGHT.spare, need = whole - fileMb(c.mmprojPath) + early;
    if (need + ctxMb(WORK, kvMb) <= tight) return { ctx: WORK, kvMb, eyesInRam: !!c.mmprojPath };
    // It was put on the card that way when it was downloaded, because the whole of it does not fit.
    if (eyes && whole + ctxMb(BASIC) > tight) return { ctx: BASIC, kvMb, eyesInRam: true };
  }
  return { ctx, kvMb, eyesInRam: false };
}

type Info = ReturnType<typeof readGguf>;
/** Everything in ordinary memory. */
function inRam(b: Brain, card: GpuReading, info: Info, ramMb: number, tested?: number): Plan {
  const c = b.row.config, kvMb = Math.ceil(info.kvMb!), bare = b.needMb() - ctxMb(c.ctx ?? BASIC, c.kvMb) + Math.max(0, kvMb - BASIC_COST) * BASIC / 1024;
  const most = tested ?? (card.kind === 'apple' ? RAM_MOST.apple : RAM_MOST.else), room = Math.min(ramMb, card.kind === 'apple' ? card.totalMb : ramMb) * RAM_SHARE;
  return { ctx: STEPS.find(n => n <= most && n <= (info.contextLength ?? 0) && bare + ctxMb(n, kvMb) <= room) ?? BASIC, kvMb, eyesInRam: c.eyesInRam === true };
}
/** An ordinary model that is too big for the card: Atlas put some of its layers there when it was downloaded, for the basic size. What it keeps in mind
 *  lies beside its layers, so for work on files fewer layers go on the card. Where the owner said how many, nothing is changed. */
function halved(b: Brain, card: GpuReading, info: Info, ramMb: number, tested?: number): Plan | null {
  const c = b.row.config; if (typeof c.gpuLayers !== 'number' || !String(c.source ?? '').startsWith('hf:') || b.split?.() || card.builtIn || !info.layers) return null;
  const kvMb = Math.ceil(info.kvMb!), ctx = tested ?? WORK, layers = info.layers + 1, eyes = fileMb(c.mmprojPath), file = fileMb(c.modelPath) * 1.08;
  if (ctx > (info.contextLength ?? 0) || ctx < BASIC) return null;
  const mind = ctx / 1024 * kvMb, room = card.totalMb - Math.min(OTHERS_MB[1], Math.max(OTHERS_MB[0], card.usedMb)) - SPARE_MB - eyes - 350;
  const gpuLayers = Math.max(0, Math.min(layers, Math.floor(layers * room / (file + mind))));
  if ((file + mind) * (1 - gpuLayers / layers) > ramMb * RAM_SHARE) return null;
  return { ctx, kvMb, eyesInRam: c.eyesInRam === true, gpuLayers, vramEstimateMb: Math.ceil((file + mind) * gpuLayers / layers + eyes + 350) };
}
