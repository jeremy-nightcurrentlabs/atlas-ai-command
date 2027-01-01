// The small program beside Atlas that writes down speech, or says something, on the processor. Each of the two runs in one of its own, so that Atlas can
// listen while it speaks. It holds the model, so that a fault in it cannot take Atlas along, and it
// ends when nobody has talked for a while. It opens no door and reads no message but those of the Atlas that started it. Sound comes in
// over that line and stays in memory.
import { takeOut } from './bunzip.ts';
import { wavOf } from './sound.ts';

type Ask = { unpack: { archive: string; dest: string; want: Record<string, number> } } | { load: Load } | { id: number; sound: Uint8Array } | { id: number; say: Say };
type Load = { engine: string; dir: string; threads: number; talks?: boolean };
type Say = { text: string; lang: string; speaker: number; speed: number };
let lib: any = null, model: any = null;

/** How often the voice goes over a sentence. More takes longer and is hardly heard. */
const STEPS = 5;

function load({ engine, dir, threads, talks }: Load) {
  const m = { exports: {} as any }; process.dlopen(m, engine); lib = m.exports;
  const at = (f: string) => `${dir}/${f}`;
  if (talks) model = lib.createOfflineTts({ model: { supertonic: { durationPredictor: at('duration_predictor.int8.onnx'), textEncoder: at('text_encoder.int8.onnx'), vectorEstimator: at('vector_estimator.int8.onnx'), vocoder: at('vocoder.int8.onnx'), ttsJson: at('tts.json'), unicodeIndexer: at('unicode_indexer.bin'), voiceStyle: at('voice.bin') }, numThreads: threads, provider: 'cpu', debug: 0 }, maxNumSentences: 1 });
  else model = lib.createOfflineRecognizer({ featConfig: { sampleRate: 16_000, featureDim: 80 }, modelConfig: { transducer: { encoder: at('encoder.int8.onnx'), decoder: at('decoder.int8.onnx'), joiner: at('joiner.int8.onnx') }, tokens: at('tokens.txt'), numThreads: threads, provider: 'cpu', debug: 0, modelType: 'nemo_transducer' } });
  if (!model) throw new Error('the model did not load');
}
/** A WAV file that Atlas has checked before (home/voice.ts): 44 bytes, then the sound. */
function write(sound: Uint8Array): string {
  const b = Buffer.from(sound.buffer, sound.byteOffset, sound.byteLength), n = (b.length - 44) >> 1, samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = b.readInt16LE(44 + i * 2) / 32_768;
  const s = lib.createOfflineStream(model); lib.acceptWaveformOffline(s, { sampleRate: 16_000, samples }); lib.decodeOfflineStream(model, s);
  // What a fault says about its text may hold the words, and those are told to nobody.
  try { return String(JSON.parse(lib.getOfflineStreamResultAsJson(s)).text ?? ''); } catch { throw new Error('the words could not be read'); }
}
function say({ text, lang, speaker, speed }: Say): Buffer {
  let s: any; try {
    // Electron does not allow memory that belongs to somebody else, so the sound is copied.
    s = lib.offlineTtsGenerateWithConfig(model, { text, enableExternalBuffer: false, generationConfig: { sid: speaker, speed, numSteps: STEPS, silenceScale: 0.2, extra: JSON.stringify({ lang }) } });
  } catch { /* what it complains about may hold the words, and those are told to nobody */ }
  if (!s?.samples?.length) throw new Error('no sound was made');
  return wavOf(s.samples, s.sampleRate);
}
process.on('disconnect', () => { process.exit(0); });
process.on('message', (m: Ask) => {
  try {
    if ('unpack' in m) { takeOut(m.unpack.archive, m.unpack.dest, m.unpack.want, percent => { process.send!({ percent }); }); process.send!({ done: true }); }
    else if ('load' in m) { load(m.load); process.send!({ done: true }); }
    else if ('say' in m) process.send!({ id: m.id, wav: say(m.say) });
    else process.send!({ id: m.id, text: write(m.sound) });
  } catch (e) { process.send!({ ...('id' in m ? { id: m.id } : {}), bad: String((e as Error).message).slice(0, 200) }); }
});
