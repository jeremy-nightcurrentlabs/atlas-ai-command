// The choice: which model, on which PC. A pure function, so that every decision can be tested and explained.
import { TASK_WORDS, type Sized } from './tasks.ts';

export type Mode = 'balanced' | 'best' | 'fastest';
export const MODES: Mode[] = ['balanced', 'best', 'fastest'];

/** One way to get the work done: one brain on one PC. */
export type Option = {
  brainId: string; node: string;            // node: 'me' or the id of a PC in the pool
  where: string; model: string; family: string;
  quality: number;                          // 0 to 1, for this kind of task
  waitMs: number; loadMs: number; runMs: number;
  busy: number;                             // 0 to 1: how much of the last ten minutes that PC worked
  slow: number;                             // 1 or more: how much longer that PC really takes than it says
  trust: number;                            // 0 to 1: how reliably it finished what it was given
  ctx?: number;                             // how much conversation the model can hold
  sticky: boolean;                          // it answered earlier in this conversation
};
export type Ranked = Option & { totalMs: number; value: number };
export type Choice = { best: Ranked; ranked: Ranked[]; why: string };

// How much a longer wait counts against a better answer.
const TIME: Record<Mode, number> = { balanced: 0.12, best: 0.04, fastest: 0.35 };

export function rank(options: Option[], sized: Sized, mode: Mode): Ranked[] {
  // An easy request is answered well by many models; a hard one is worth waiting for.
  const matters = 0.55 + 0.9 * sized.hard;
  return options.map(o => {
    const totalMs = (o.waitMs + o.loadMs + o.runMs) * Math.max(1, o.slow);
    const value = o.quality * matters - TIME[mode] * Math.log(1 + totalMs / 10_000) - 0.08 * o.busy - 0.3 * (1 - o.trust) + (o.node === 'me' ? 0.015 : 0) + (o.sticky ? 0.03 : 0);
    return { ...o, totalMs, value };
  }).sort((a, b) => b.value - a.value || a.totalMs - b.totalMs || a.brainId.localeCompare(b.brainId));
}

export const about = (ms: number) => { const s = Math.max(1, Math.round(ms / 1000)); return s < 90 ? `${s} second${s === 1 ? '' : 's'}` : `${Math.round(s / 60)} minutes`; };

export function choose(options: Option[], sized: Sized, mode: Mode): Choice | null {
  const ranked = rank(options, sized, mode);
  if (!ranked.length) return null;
  return { best: ranked[0], ranked, why: explain(ranked, sized) };
}

export function explain(ranked: Ranked[], sized: Sized, best = ranked[0]): string {
  const others = ranked.filter(r => r !== best);
  const top = Math.max(...ranked.map(r => r.quality)), soonest = Math.min(...ranked.map(r => r.totalMs));
  const start = `${TASK_WORDS[sized.task]}: ${best.model} on ${best.where}`;
  if (!others.length) return `${start}, the only one that can take this right now.`;
  const twin = others.find(o => o.family === best.family && o.totalMs > best.totalMs * 1.2 && o.waitMs > best.waitMs);
  const better = others.filter(o => o.quality > best.quality + 0.03).sort((a, b) => b.quality - a.quality)[0];
  const isBest = best.quality >= top - 0.005, isSoonest = best.totalMs <= soonest * 1.05;
  const reason = twin ? `free sooner than the same model on ${twin.where}` : isBest && isSoonest ? 'rated best for this and ready soonest' : isBest ? 'rated best for this' : isSoonest ? 'ready soonest and good enough for this' : 'the best balance of quality and time';
  return `${start}, ${reason} (about ${about(best.totalMs)}).${!twin && better ? ` ${better.model} on ${better.where} is rated higher but would take about ${about(better.totalMs)}.` : ''}`;
}
