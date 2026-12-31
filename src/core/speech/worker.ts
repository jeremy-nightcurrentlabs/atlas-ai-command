// The small program beside Atlas that writes down speech, on the processor. It holds the model, so that a fault in it cannot take Atlas along, and it
// ends when nobody has talked for a while. It opens no door and reads no message but those of the Atlas that started it. Sound comes in
// over that line and stays in memory.
import { takeOut } from './bunzip.ts';

type Ask = { unpack: { archive: string; dest: string; want: Record<string, number> } } | { load: { engine: string; dir: string; threads: number } } | { id: number; sound: Uint8Array };
let lib: any = null, model: any = null;

function load({ engine, dir, threads }: { engine: string; dir: string; threads: number }) {
  const m = { exports: {} as any }; process.dlopen(m, engine); lib = m.exports;
  const at = (f: string) => `${dir}/${f}`;
  model = lib.createOfflineRecognizer({ featConfig: { sampleRate: 16_000, featureDim: 80 }, modelConfig: { transducer: { encoder: at('encoder.int8.onnx'), decoder: at('decoder.int8.onnx'), joiner: at('joiner.int8.onnx') }, tokens: at('tokens.txt'), numThreads: threads, provider: 'cpu', debug: 0, modelType: 'nemo_transducer' } });
  if (!model) throw new Error('the model did not load');
}
/** A WAV file that Atlas has checked before (home/voice.ts): 44 bytes, then the sound. */
function write(sound: Uint8Array): string {
  const b = Buffer.from(sound.buffer, sound.byteOffset, sound.byteLength), n = (b.length - 44) >> 1, samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = b.readInt16LE(44 + i * 2) / 32_768;
  const s = lib.createOfflineStream(model); lib.acceptWaveformOffline(s, { sampleRate: 16_000, samples }); lib.decodeOfflineStream(model, s);
  return String(JSON.parse(lib.getOfflineStreamResultAsJson(s)).text ?? '');
}
process.on('disconnect', () => { process.exit(0); });
process.on('message', (m: Ask) => {
  try {
    if ('unpack' in m) { takeOut(m.unpack.archive, m.unpack.dest, m.unpack.want, percent => { process.send!({ percent }); }); process.send!({ done: true }); }
    else if ('load' in m) { load(m.load); process.send!({ done: true }); }
    else process.send!({ id: m.id, text: write(m.sound) });
  } catch (e) { process.send!({ ...('id' in m ? { id: m.id } : {}), bad: String((e as Error).message).slice(0, 200) }); }
});
