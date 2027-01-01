// Runs beside the page and hands over the sound of the microphone, a tenth of a second at a time, or as often as is asked for (home-voice.js).
class Mic extends globalThis.AudioWorkletProcessor {
  constructor(o) { super(); this.held = new Float32Array(Math.round(globalThis.sampleRate * (o?.processorOptions?.ms ?? 100) / 1000)); this.at = 0; }
  process([input]) {
    const n = input?.[0]?.length ?? 0;
    for (let i = 0; i < n; i++) {
      let sum = 0; for (const track of input) sum += track[i];
      this.held[this.at++] = sum / input.length;
      if (this.at === this.held.length) { this.port.postMessage(this.held); this.at = 0; }
    }
    return true;
  }
}
globalThis.registerProcessor('atlas-mic', Mic);
