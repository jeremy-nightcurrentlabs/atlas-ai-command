// What a model on this PC can take in besides words. A model that sees or hears has a second file beside it (the "mmproj"), and that
// file says which of the two it is made for. Nothing is guessed from a name.
import fs from './rooms/fs.ts';
import { readParts } from './engines/gguf.ts';
import type { Brain } from './brains/types.ts';

/** only: made to write down speech and nothing else, so it is no use for a question. */
export type Ears = { hears: boolean; sees: boolean; only: boolean };
const known = new Map<string, Ears>();
const stamp = (p: string) => { const s = fs.statSync(p); return `${p}|${s.size}|${s.mtimeMs}`; };
/** The marks by which the engine itself tells a model that only writes down speech: Qwen3-ASR, VibeVoice-ASR and Cohere Transcribe (common/chat.cpp of llama.cpp b13528). */
const SCRIBE = /<asr_text>|transcribes audio input into text output in JSON format|<\|startofcontext\|><\|startoftranscript\|>/;

/** Reads it from the files, once for as long as they stay the same. Null when they cannot be read. */
export function earsOf(modelPath: unknown, mmprojPath: unknown): Ears | null {
  if (typeof mmprojPath !== 'string' || !mmprojPath) return { hears: false, sees: false, only: false };
  try {
    const key = `${stamp(mmprojPath)}|${typeof modelPath === 'string' ? stamp(modelPath) : ''}`, had = known.get(key); if (had) return had;
    const { meta } = readParts(mmprojPath), hears = meta.get('clip.has_audio_encoder') === true, sees = meta.get('clip.has_vision_encoder') === true || !hears;
    const only = hears && !sees && typeof modelPath === 'string' && SCRIBE.test(String(readParts(modelPath).meta.get('tokenizer.chat_template') ?? ''));
    const out = { hears, sees, only }; if (known.size > 200) known.clear(); known.set(key, out); return out;
  } catch { return null; }
}

/** Can this brain write down what is said? Only a model that runs on this very PC with Atlas's own engine: speech goes nowhere else. */
export const canHear = (b: Brain | undefined): boolean => !!b && !b.pool && b.row.kind === 'builtin-text' && b.caps.hears === true;
