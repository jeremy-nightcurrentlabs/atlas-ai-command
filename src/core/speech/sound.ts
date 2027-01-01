// What the voice made, as a sound file for the page: 16 bit, one track.
/** Quieter than this (over a hundredth of a second) is silence. */
const QUIET = 0.004;
/** Silence that stays before and after the words, in seconds. The model leaves about half a second at each end: that would be heard as a slow answer, and as a hole between two sentences. */
const BEFORE = 0.05, AFTER = 0.2;

/** From where to where there are words, with a little silence around them. Nothing but silence stays as it is. */
export function wordsIn(s: Float32Array, rate: number): [from: number, to: number] {
  const step = Math.max(1, Math.round(rate / 100)), loud = (at: number) => { let sum = 0; const to = Math.min(s.length, at + step); for (let i = at; i < to; i++) sum += s[i] * s[i]; return Math.sqrt(sum / (to - at)) > QUIET; };
  let from = 0; while (from < s.length && !loud(from)) from += step; if (from >= s.length) return [0, s.length];
  let to = Math.floor((s.length - 1) / step) * step; while (!loud(to)) to -= step;
  return [Math.max(0, from - Math.round(BEFORE * rate)), Math.min(s.length, to + step + Math.round(AFTER * rate))];
}

/** A WAV file. The first and last few milliseconds are faded, so that a cut is not heard as a click. */
export function wavOf(s: Float32Array, rate: number): Buffer {
  const [from, to] = wordsIn(s, rate), n = to - from, b = Buffer.alloc(44 + n * 2), fade = Math.min(Math.round(rate / 200), n >> 1);
  b.write('RIFF', 0, 'latin1'); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8, 'latin1'); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36, 'latin1'); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s[from + i] || 0)) * 32_767 * Math.min(1, i / fade, (n - 1 - i) / fade)), 44 + i * 2);
  return b;
}
