// How fast a brain writes, in tokens a second, measured while it writes.
// Only the writing is timed: not the wait, not the start of the brain, not the reading of the question, and not
// the time a tool takes. Counts and times only, nothing of what was written.

export type PaceView = {
  phase: 'reading' | 'writing' | 'resting';   // resting: the brain is not at work right now (a tool runs, a pause, the end)
  now: number | null;          // tokens a second over the last moments; null: nothing to measure yet
  average: number | null;      // tokens a second over all the writing so far
  tokens: number;              // written so far, hidden thinking included
  about: boolean;              // the brain's server does not count along, so Atlas counts the pieces that arrive
  readMs: number;              // from being asked to the first token, in the first round that wrote something; until then, how long it has been so far
};

const RECENT_MS = 2000;        // "now" looks back this far...
const RECENT_LEAST = 6;        // ...or over this many arrivals, for a brain that writes slowly
const LEAST_MS = 100, LEAST_TOKENS = 3;     // less than this says nothing about speed

/** How many tokens a piece of text is likely to be. Servers nearly always send one at a time; a long piece holds several. */
export const pieces = (text: string): number => (text.length > 24 ? Math.round(text.length / 4) : 1);

const tenth = (n: number) => Math.round(n * 10) / 10;

export class Pace {
  private clock: () => number;
  private on = false; private began = 0; private about = false;
  private recent: { at: number; n: number }[] = [];
  private first: { at: number; n: number } | null = null; private last: { at: number; n: number } | null = null;
  private final: { tokens: number; ms?: number } | null = null;
  private sum = { tokens: 0, measured: 0, ms: 0 };       // the rounds before this one
  private readMs: number | null = null;
  constructor(clock: () => number = () => performance.now()) { this.clock = clock; }

  /** The brain is asked something: at the start, and again after every tool. */
  begin() { this.end(); this.on = true; this.began = this.clock(); }
  /** Tokens written so far in this round. */
  tick(tokens: number, about = false) {
    if (!this.on || !(tokens > (this.last?.n ?? 0))) return;
    const at = this.clock();
    this.about ||= about;
    this.readMs ??= at - this.began;
    this.last = { at, n: tokens }; this.first ??= this.last;
    this.recent.push(this.last);
    while (this.recent.length > RECENT_LEAST && this.recent[1].at < at - RECENT_MS) this.recent.shift();
  }
  /** The server's own count at the end of a round, with the time it took to write if it says so. */
  total(tokens: number, ms?: number) { if (this.on && tokens > 0) this.final = { tokens, ms: ms && ms > 0 ? ms : undefined }; }
  /** The round is over, however it ended. */
  end() {
    if (!this.on) return;
    this.sum = this.all();
    this.on = false; this.first = this.last = this.final = null; this.recent = [];
  }

  private all() {
    let tokens = this.last?.n ?? 0, measured = this.first && this.last ? this.last.n - this.first.n : 0, ms = this.first && this.last ? this.last.at - this.first.at : 0;
    const f = this.final;
    if (f?.ms) { tokens = measured = f.tokens; ms = f.ms; }
    else if (f && tokens) {
      // A total far from what arrived also counts tokens that were never sent (thinking in secret): those cannot be timed.
      const k = f.tokens / tokens;
      if (k > 0.6 && k < 1.6) { tokens = f.tokens; measured *= k; }
    }
    return { tokens: this.sum.tokens + tokens, measured: this.sum.measured + measured, ms: this.sum.ms + ms };
  }
  private now(): number | null {
    const a = this.recent[0], z = this.last;
    if (!a || !z || z.n - a.n < LEAST_TOKENS) return null;
    // A brain that falls silent for much longer than usual slows down on screen too, instead of keeping its last figure.
    const quiet = this.clock() - z.at, usual = (z.at - a.at) / (this.recent.length - 1);
    const ms = z.at - a.at + (quiet > Math.max(1000, usual * 3) ? quiet : 0);
    return ms >= LEAST_MS ? tenth((z.n - a.n) * 1000 / ms) : null;
  }
  view(): PaceView {
    const s = this.all();
    return { phase: !this.on ? 'resting' : this.last ? 'writing' : 'reading', now: this.on ? this.now() : null,
      average: s.measured >= LEAST_TOKENS && s.ms >= LEAST_MS ? tenth(s.measured * 1000 / s.ms) : null,
      tokens: Math.round(s.tokens), about: this.about, readMs: Math.round(this.readMs ?? (this.on ? this.clock() - this.began : 0)) };
  }
}
