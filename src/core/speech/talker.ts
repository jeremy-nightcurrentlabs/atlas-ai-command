// The voice Atlas answers with: a small model on the processor that turns a sentence into sound. It is got and kept like speech to text (speech.ts),
// and runs in a program of its own, so that Atlas can listen while it speaks. Sound and words stay in memory on this PC, and neither is logged.
import os from 'node:os';
import { Helper, type SpeechModel, type SpeechOpts } from './speech.ts';

/** Kokoro 82M v1.0 in the form of the sherpa-onnx project. Fingerprints taken on 2027-01-01. The smaller form (8 bits) takes more than twice as long on a processor. */
export const TALKER: SpeechModel = {
  id: 'kokoro-82m-v1.0', name: 'Kokoro 82M', licence: 'Apache 2.0, by hexgrad',
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_0.tar.bz2',
  bytes: 349_894_751, sha256: '554078e536e7f426be00f3bda601307dbc26b3baa3607af962abe61fe167c25c',
  files: {
    'model.onnx': { bytes: 325_560_556, sha256: 'b40f62b166ac8164b0627ef48a0b358eda0985e272fb03ef5252e7206305da11' },
    'voices.bin': { bytes: 28_200_960, sha256: '1c5a5b983d3d50d8586d437a51f3faa2da7919ce76a013c081e65671a3447c29' },
    'tokens.txt': { bytes: 687, sha256: '6ebb6bb288f20f3ae8d004d3c2ca27697da27c037d75e81a60e2a6a663f95425' },
    'lexicon-us-en.txt': { bytes: 5_956_885, sha256: '7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14' },
    'lexicon-gb-en.txt': { bytes: 6_366_635, sha256: 'c4cbb37316f62210dff52718a7afcaae24f50c032cc75ab47ae67b831d1049e7' },
    LICENSE: { bytes: 11_358, sha256: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30' },
  },
};

// ---------- which language

/** What it speaks. The model knows more, but how their words sound is worked out only for English here (phonemes.ts). */
export const LANGUAGES = ['en'];
/** The languages of each script other than ours. The first is meant when nothing says which. Those that the voice does not speak stand here too, so that they are not read as another one. */
const SCRIPTS: [RegExp, string[]][] = [
  [/\p{Script=Cyrillic}/gu, ['ru', 'uk', 'bg', 'be', 'sr', 'mk', 'kk', 'ky', 'mn', 'tg']], [/\p{Script=Greek}/gu, ['el']], [/\p{Script=Arabic}/gu, ['ar', 'fa', 'ur', 'ps', 'ku']], [/\p{Script=Devanagari}/gu, ['hi', 'mr', 'ne', 'sa']],
  [/\p{Script=Hangul}/gu, ['ko']], [/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, ['zh', 'ja', 'yue']], [/\p{Script=Hebrew}/gu, ['he', 'yi']], [/\p{Script=Thai}/gu, ['th']],
];
const LETTERS = /\p{L}/gu, LATIN = /\p{Script=Latin}/gu;
/** The language to read this in: what its letters say, else what the page says, else English. '' is a script nobody here knows. */
export function tongue(text: string, said = ''): string {
  const lang = said.toLowerCase().split(/[-_]/)[0], count = (r: RegExp) => text.match(r)?.length ?? 0, all = count(LETTERS), ours = count(LATIN);
  // A name in our letters inside a sentence of another script is common, the other way around is rare. One such sign often stands for a whole syllable or word.
  const [n, at] = SCRIPTS.map(([r], i) => [count(r) * 3, i]).sort((a, b) => b[0] - a[0])[0];
  if (!all) return lang || 'en';
  if (!n && !ours) return '';
  if (ours >= n) return lang && !SCRIPTS.some(([, l]) => l.includes(lang)) ? lang : 'en';
  const langs = SCRIPTS[at][1];
  if (langs[0] === 'zh') return /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) || lang === 'ja' ? 'ja' : 'zh';
  if (langs[0] === 'ru') { if (/[ўЎ]/.test(text)) return 'be'; if (/[їєґЇЄҐ]/.test(text)) return 'uk'; }
  if (langs.includes(lang)) return lang;
  if (langs[0] === 'ru') return /[ђћјљњџѓќѕ]/i.test(text) ? 'sr' : /[іІ]/.test(text) ? 'uk' : /[ыэё]/i.test(text) ? 'ru' : /ъ(?![еёюя])/i.test(text) ? 'bg' : 'ru';      // in Russian that sign stands only before these four
  if (langs[0] === 'ar' && /[پچژگ]/.test(text)) return 'fa';
  return langs[0];
}

/** One line without signs that control something. Nothing when there is no word and no number in it: the model would make up a sound. */
export function sayable(v: string): string {
  const t = v.replaceAll(/[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Cn}]/gu, ' ').replaceAll(/\p{Cf}/gu, '').replaceAll(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(t) ? t : '';
}

// ---------- the voice

export type Say = { text: string; lang: string; speaker: string; speed: number };
/** So many wait while one is spoken. */
export const MOST_WAITING = 6;
export class LineFull extends Error {}
/** A sentence takes a second or two, the longest text on a slow PC perhaps half a minute. */
const STUCK_MS = 90_000;

export class Talker extends Helper {
  private line: (() => void)[] = []; private talking = false;
  constructor(o: SpeechOpts) {
    super(o, {
      // Measured: with two threads a sentence takes 0.4 of the time it lasts, with four 0.3. The rest of the processor is needed for listening.
      folder: 'talker', talks: true, threads: Math.min(4, Math.max(2, os.availableParallelism() >> 1)), need: 0.9e9, ready: 'the voice is in place', none: 'There is no voice for this kind of PC.',
      refused: code => `The voice could not be downloaded (GitHub answered ${code}).`, full: (need, free) => `The voice needs ${need} GB of ordinary memory, and ${free} GB is free. Close a program, or let a model rest, and try again.`,
    }, TALKER);
  }
  /** One after another, in the order they were asked for. Whoever leaves while waiting is out of the line at once. What is being made is finished: that is quicker than loading the model again. */
  async say(what: Say, signal: AbortSignal): Promise<Buffer> {
    signal.throwIfAborted();
    if (this.talking) {
      if (this.line.length >= MOST_WAITING) throw new LineFull('too many are waiting');
      await new Promise<void>((ok, bad) => {
        const go = () => { signal.removeEventListener('abort', leave); ok(); };
        const leave = () => { this.line.splice(this.line.indexOf(go), 1); bad(signal.reason as Error); };
        this.line.push(go); signal.addEventListener('abort', leave, { once: true });
      });
    }
    this.talking = true;
    const late = setTimeout(() => { this.drop(); }, STUCK_MS);
    try { const { wav } = await this.work({ say: what }, signal); return Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength); }
    finally { clearTimeout(late); const next = this.line.shift(); if (next) next(); else this.talking = false; }
  }
}
