// Talking to the home assistant: checks a short recording before it goes to a model on this PC, and the words that come back.
import { COMPUTER, FIRST, isSpeaker } from '../speech/voices.ts';

export const RATE = 16_000, MOST_SECONDS = 60, LEAST_SECONDS = 0.3;
const HEAD = 44, SPARE = RATE;                                         // the page may go on for up to half a second after the last one
export const MOST_SOUND = HEAD + MOST_SECONDS * RATE * 2 + SPARE;
/** Under this much in its loudest tenth of a second a recording is silence. A model asked about silence may make up words. */
const QUIET = 0.004;

export class VoiceError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
const BROKEN = 'The recording did not arrive whole. Try again.';

/** Only what Atlas's own page makes gets through: a plain WAV file with one track of 16-bit sound, 16,000 times a second. Gives its length and how loud it gets. */
export function readSound(b: Buffer): { seconds: number; loudest: number } {
  if (b.length > MOST_SOUND) throw new VoiceError(413, `That is too long. Talk for up to ${MOST_SECONDS} seconds at a time.`);
  const word = (at: number) => b.toString('latin1', at, at + 4);
  if (b.length < HEAD || word(0) !== 'RIFF' || word(8) !== 'WAVE' || word(12) !== 'fmt ' || word(36) !== 'data' || b.readUInt32LE(4) !== b.length - 8 || b.readUInt32LE(16) !== 16
    || b.readUInt16LE(20) !== 1 || b.readUInt16LE(22) !== 1 || b.readUInt32LE(24) !== RATE || b.readUInt32LE(28) !== RATE * 2 || b.readUInt16LE(32) !== 2 || b.readUInt16LE(34) !== 16
    || b.readUInt32LE(40) !== b.length - HEAD || b.length % 2) throw new VoiceError(400, BROKEN);
  const n = (b.length - HEAD) / 2, piece = RATE / 10; let loudest = 0;
  if (n < LEAST_SECONDS * RATE) throw new VoiceError(400, 'That was too short. Press the microphone, talk, then press it again.');
  for (let from = 0; from < n; from += piece) {
    let sum = 0; const to = Math.min(n, from + piece); for (let i = from; i < to; i++) { const v = b.readInt16LE(HEAD + i * 2) / 32768; sum += v * v; }
    loudest = Math.max(loudest, Math.sqrt(sum / (to - from)));
  }
  return { seconds: n / RATE, loudest };
}
export const isSilence = (s: { loudest: number }) => s.loudest < QUIET;

/** What the model wrote down, as one line of plain words. It never begins with a dot: speech gives no commands, and so no ".yes" either. */
export function heardWords(v: unknown): string {
  if (typeof v !== 'string') return '';
  const t = v.replace(/<\|[^|>]{0,40}\|>/g, ' ').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^["“]([^"“”]*)["”]$/, '$1');
  return noCommand(t).slice(0, 4000);
}
export const noCommand = (t: string) => t.replace(/^[\p{C}\s.…·]+/u, '');

export type VoiceSettings = { aloud: boolean; reminders: boolean; alone: boolean; voice: string; speed: number; brain: string; who: string; patience: string };
export const START: VoiceSettings = { aloud: false, reminders: false, alone: false, voice: '', speed: 1, brain: '', who: FIRST, patience: 'normal' };
/** How long a live conversation waits when the person pauses. */
export const PATIENCE = ['quick', 'normal', 'patient'];
export const SPEEDS = [0.8, 1, 1.2, 1.5];
/** Who speaks: a voice of Atlas, or the computer with the one in "voice". */
export const isWho = (v: unknown): v is string => v === COMPUTER || isSpeaker(v);
/** What is kept, whatever stands there. */
export function settingsFrom(v: any): VoiceSettings {
  const out = { ...START }; if (!v || typeof v !== 'object') return out;
  for (const k of ['aloud', 'reminders', 'alone'] as const) out[k] = v[k] === true;
  if (typeof v.voice === 'string' && v.voice.length <= 300) out.voice = v.voice;
  if (typeof v.brain === 'string' && v.brain.length <= 40) out.brain = v.brain;
  if (SPEEDS.includes(v.speed)) out.speed = v.speed;
  if (isWho(v.who)) out.who = v.who; if (PATIENCE.includes(v.patience)) out.patience = v.patience;
  return out;
}
