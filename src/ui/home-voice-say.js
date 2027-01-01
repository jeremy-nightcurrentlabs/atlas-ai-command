// The parts of talking that need no screen: what of an answer is read aloud, a recording as a WAV file, and when somebody has stopped talking.

/** An answer as it is said: without web addresses, code, the marks of formatting, small pictures and the list of pages at its end. */
export function speakable(text) {
  return String(text ?? '').replace(/\n\nPages I read for this:\n[^]*$/, '')
    .replace(/^ {0,3}(```|~~~)[^]*?(?:^ {0,3}\1.*$|(?![^]))/gm, '\nThere is code here. It is on the screen.\n')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').replace(/<?\bhttps?:\/\/[^\s<>"']+>?/g, ' ').replace(/`+([^`\n]*)`+/g, '$1')
    .replace(/^ {0,3}(?:#{1,6}|>+|[-*+•])\s+/gm, '').replace(/^\s*(?:[-*_=]\s*){3,}$/gm, '').replace(/^[\s|:-]*\|[\s|:-]*$/gm, '')
    .replace(/(\*\*|__|~~)(\S(?:[^\n]*?\S)?)\1/g, '$2').replace(/(^|[^\p{L}\p{N}*_])([*_])(\S(?:[^*_\n]*\S)?)\2(?![\p{L}\p{N}])/gu, '$1$3')
    .replace(/^\s*\|(.*)\|\s*$/gm, '$1').replace(/\s*\|\s*/g, ', ')
    .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\uFE0F|\u200D/gu, '').replace(/\(\s*\)|\[\s*\]/g, '')
    // The end of a line is a pause.
    .split('\n').map(l => l.replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim()).filter(l => /[\p{L}\p{N}]/u.test(l)).map(l => (/[.!?…:;,。！？]["')\]]?$/.test(l) ? l : l + '.')).join('\n');
}

/** Cut at the ends of sentences, because many voices give up in the middle of a long text. */
export function pieces(text, most = 220) {
  const out = []; let now = '';
  const put = s => { if (now && now.length + s.length + 1 > most) { out.push(now); now = ''; } now += (now ? ' ' : '') + s; };
  for (let s of text.split(/(?<=[.!?…]["')\]]?)\s+|(?<=[。！？])|\n+/)) {
    s = s.trim();
    while (s.length > most) {
      const head = s.slice(0, most), at = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; ')), cut = at > most / 3 ? at + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : most;
      put(s.slice(0, cut).trim()); s = s.slice(cut).trim();
    }
    if (s) put(s);
  }
  if (now) out.push(now);
  return out;
}

export const RATE = 16_000;
/** Pieces of sound, as numbers from -1 to 1, as one WAV file: one track, 16 bits, 16,000 times a second. */
export function wav(chunks, rate = RATE) {
  let n = 0; for (const c of chunks) n += c.length;
  const all = new Float32Array(n); let at = 0; for (const c of chunks) { all.set(c, at); at += c.length; }
  const step = rate / RATE, m = Math.floor(n / step), out = new ArrayBuffer(44 + m * 2), v = new DataView(out), word = (o, s) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  word(0, 'RIFF'); v.setUint32(4, 36 + m * 2, true); word(8, 'WAVE'); word(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); word(36, 'data'); v.setUint32(40, m * 2, true);
  for (let i = 0; i < m; i++) {
    // Each value is the middle of what it stands for, so that high tones do not fold into the speech.
    const from = Math.floor(i * step), to = Math.max(from + 1, Math.floor((i + 1) * step)); let sum = 0; for (let k = from; k < to; k++) sum += all[k] ?? 0;
    v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sum / (to - from))) * 32767), true);
  }
  return new Uint8Array(out);
}

/** A microphone that is turned down gives little: the same sound, loud enough to be understood. Noise alone is not made louder by this, because only speech is sent. */
export function raised(chunks) {
  let top = 0; for (const c of chunks) for (const x of c) { const a = Math.abs(x); if (a > top) top = a; }
  if (!top || top >= 0.25) return chunks; const by = Math.min(20, 0.5 / top); return chunks.map(c => c.map(x => x * by));
}

/**
 * Does any sound come at all? A microphone that is muted, or is not the one that is talked into, gives nothing but noughts.
 * feed(chunk, ms) gives 'dead' once that has lasted from the beginning on, 'ok' with the first sound, and '' else. After that it is known to
 * work: some headsets also give noughts whenever nobody talks.
 */
export class Pulse {
  constructor(after = 2000) { this.after = after; this.none = 0; this.state = ''; }
  feed(chunk, ms) {
    if (this.state === 'ok') return ''; let any = false; for (const x of chunk) if (Math.abs(x) > 1e-5) { any = true; break; }
    this.none = any ? 0 : this.none + ms; const now = any ? 'ok' : this.none >= this.after ? 'dead' : this.state; if (now === this.state) return ''; this.state = now; return now;
  }
}

export const loudness = chunk => { let s = 0; for (const x of chunk) s += x * x; return Math.sqrt(s / (chunk.length || 1)); };

/** Tells from how loud it is whether somebody talks, and when they have stopped. A room is never quite silent, so its own noise is learnt. */
export class Turn {
  constructor({ pause = 1700, patience = 8000 } = {}) { this.pause = pause; this.patience = patience; this.floor = 0.005; this.spoke = 0; this.quiet = 0; this.all = 0; }
  /** Gives 'done' after a pause that follows speech, 'nothing' when nobody said anything for long, and '' while it goes on. */
  feed(level, ms) {
    this.all += ms;
    const loud = level > Math.max(0.005, this.floor * 2.5);
    this.floor = level < this.floor ? level * 0.5 + this.floor * 0.5 : Math.min(0.05, this.floor + (loud ? 0.00002 : 0.0002) * ms / 10);
    if (loud) { this.spoke += ms; this.quiet = 0; } else this.quiet += ms;
    // A click or a cough is not speech.
    if (this.spoke < 250) { if (this.quiet > 1000) this.spoke = 0; return this.all >= this.patience ? 'nothing' : ''; }
    return this.quiet >= this.pause ? 'done' : '';
  }
}
