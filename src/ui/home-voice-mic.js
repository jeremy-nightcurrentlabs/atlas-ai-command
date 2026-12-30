// Runs beside the page and hands over the sound of the microphone, a tenth of a second at a time (home-voice.js).
class Mic extends globalThis.AudioWorkletProcessor {
  constructor() { super(); this.held = new Float32Array(Math.round(globalThis.sampleRate / 10)); this.at = 0; }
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
