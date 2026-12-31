// The voice Atlas answers with: a small model on the processor that turns a sentence into sound. It is got and kept like speech to text (speech.ts),
// and runs in a program of its own, so that Atlas can listen while it speaks. Sound and words stay in memory on this PC, and neither is logged.
import os from 'node:os';
import { Helper, type SpeechModel, type SpeechOpts } from './speech.ts';

/** Supertonic 3 by Supertone Inc. in the form of the sherpa-onnx project. Fingerprints taken on 2026-12-31. */
export const TALKER: SpeechModel = {
  id: 'supertonic-3-int8', name: 'Supertonic 3', licence: 'OpenRAIL-M, by Supertone Inc.',
  url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2',
  bytes: 128_774_318, sha256: '82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427',
  files: {
    'duration_predictor.int8.onnx': { bytes: 3_700_147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
    'text_encoder.int8.onnx': { bytes: 36_416_150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
    'vector_estimator.int8.onnx': { bytes: 78_400_833, sha256: '20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd' },
    'vocoder.int8.onnx': { bytes: 25_991_073, sha256: 'e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152' },
    'tts.json': { bytes: 8253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
    'unicode_indexer.bin': { bytes: 262_144, sha256: '8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30' },
    'voice.bin': { bytes: 517_168, sha256: '67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8' },
    LICENSE: { bytes: 1070, sha256: '0dfe0d0ba84416fe3879d9a34f4909d8d0137c78d1e95834177b0414ac096fa2' },
  },
};

/** The middle pitch of each voice in hertz, measured with the same two sentences. */
const PITCH = [184, 188, 167, 193, 163, 127, 88, 98, 123, 85];
export const SPEAKERS = PITCH.map((hz, id) => ({ id, name: `Voice ${id + 1} (${hz > 150 ? 'high' : hz > 110 ? 'middle' : 'low'})` }));

// ---------- which language

export const LANGUAGES = ['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi'];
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

export type Say = { text: string; lang: string; speaker: number; speed: number };
/** So many wait while one is spoken. */
export const MOST_WAITING = 6;
export class LineFull extends Error {}
/** A sentence takes a second or two, the longest text on a slow PC perhaps half a minute. */
const STUCK_MS = 90_000;

export class Talker extends Helper {
  private line: (() => void)[] = []; private talking = false;
  constructor(o: SpeechOpts) {
    super(o, {
      // Four threads are no quicker than two (measured), and the rest of the processor is needed for listening.
      folder: 'talker', talks: true, threads: Math.min(2, os.availableParallelism()), need: 0.6e9, ready: 'the voice is in place', none: 'There is no voice for this kind of PC.',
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
    try { const { wav } = await this.work({ say: what }, signal, () => { /* it is finished */ }); return Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength); }
    finally { clearTimeout(late); const next = this.line.shift(); if (next) next(); else this.talking = false; }
  }
}
