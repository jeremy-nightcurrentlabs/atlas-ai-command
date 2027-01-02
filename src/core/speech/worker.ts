// The small program beside Atlas that writes down speech, or says something, on the processor. Each of the two runs in one of its own, so that Atlas can
// listen while it speaks. It holds the model, so that a fault in it cannot take Atlas along, and it
// ends when nobody has talked for a while. It opens no door and reads no message but those of the Atlas that started it. Sound comes in
// over that line and stays in memory.
import fs from '../rooms/fs.ts';
import { takeOut } from './bunzip.ts';
import { Reader, readList } from './phonemes.ts';
import { wavOf } from './sound.ts';
import { placeOf } from './voices.ts';

type Ask = { unpack: { archive: string; dest: string; want: Record<string, number> } } | { load: Load } | { id: number; sound: Uint8Array } | { id: number; say: Say };
type Load = { engine: string; dir: string; threads: number; talks?: boolean };
type Say = { text: string; lang: string; speaker: string; speed: number };
let lib: any = null, model: any = null;
/** For the voice: where its lists of words are, and those that were read already. signs: the sounds it knows. */
let home = '', signs = new Set<string>(); const readers = new Map<string, Reader>();

function load({ engine, dir, threads, talks }: Load) {
  const m = { exports: {} as any }; process.dlopen(m, engine); lib = m.exports;
  const at = (f: string) => `${dir}/${f}`;
  if (talks) { home = dir; signs = new Set(fs.readFileSync(at('tokens.txt'), 'utf8').split('\n').map(l => l.slice(0, l.lastIndexOf(' '))).filter(x => Array.from(x).length === 1)); reader(false); }
  if (talks) model = lib.createOfflineTts({ model: { kokoro: { model: at('model.onnx'), voices: at('voices.bin'), tokens: at('tokens.txt'), lexicon: at('lexicon-us-en.txt') }, numThreads: threads, provider: 'cpu', debug: 0 }, maxNumSentences: 1 });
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
function reader(british: boolean): Reader {
  const f = `lexicon-${british ? 'gb' : 'us'}-en.txt`; let r = readers.get(f); if (!r) { r = new Reader(readList(fs.readFileSync(`${home}/${f}`, 'utf8'))); readers.set(f, r); } return r;
}
function say({ text, speaker, speed }: Say): Buffer {
  let s: any; try {
    const phonemeCodepoints = reader(speaker.startsWith('b')).read(text).map(x => Array.from(x).filter(c => signs.has(c)).map(c => c.codePointAt(0)));
    // Electron does not allow memory that belongs to somebody else, so the sound is copied.
    s = lib.offlineTtsGenerateWithConfig(model, { text: '', enableExternalBuffer: false, generationConfig: { sid: placeOf(speaker), speed, silenceScale: 0.2, phonemeCodepoints } });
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
