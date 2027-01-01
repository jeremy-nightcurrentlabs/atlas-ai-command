// How busy this PC is: the processor and the memory, everything that runs on it counted. Node reads both by itself, so it costs nothing.
import os from 'node:os';

export type Busy = { cpuPct: number | null; memUsedMb: number; memTotalMb: number };
type Times = { busy: number; all: number };
const MB = 1024 * 1024, LEAST = 1500, LONG = 30_000;

export class BusyMeter {
  private was: { at: number; t: Times } | null = null; private pct: number | null = null;
  private d: { cpus: () => { times: Record<string, number> }[]; free: () => number; total: () => number; now: () => number };
  constructor(d: Partial<BusyMeter['d']> = {}) { this.d = { cpus: () => os.cpus() as any, free: os.freemem, total: os.totalmem, now: Date.now, ...d }; }
  /** The processor is measured between two looks, at least a moment apart. null: not known yet. */
  look(): Busy {
    const now = this.d.now();
    if (!this.was || now - this.was.at >= LEAST) {
      const t = this.times(), all = this.was ? t.all - this.was.t.all : 0;
      // After a long time without a look, the average since then says little about now.
      this.pct = this.was && all > 0 && now - this.was.at < LONG ? Math.max(0, Math.min(100, Math.round((t.busy - this.was.t.busy) / all * 100))) : null;
      this.was = { at: now, t };
    }
    const total = this.d.total(), free = this.d.free();
    return { cpuPct: this.pct, memUsedMb: Math.max(0, Math.round((total - free) / MB)), memTotalMb: Math.round(total / MB) };
  }
  private times(): Times {
    let busy = 0, all = 0;
    for (const c of this.d.cpus()) for (const [k, v] of Object.entries(c.times)) { all += v; if (k !== 'idle') busy += v; }
    return { busy, all };
  }
}
