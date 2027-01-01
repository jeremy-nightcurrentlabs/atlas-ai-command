// Atlas's voice in the page: pieces of text in, one after another without a gap, and quiet at once when somebody talks over it.
// The sound is made by the core on this PC (parts/voice.ts) and played here, through one AudioContext: the browser can take only sound of
// this page out of the microphone again. What that voice does not speak is said by a voice of the computer, when there is one.
import { loudness } from './home-voice-say.js';

const AHEAD = 2, STEP = 30, TRIES = 4;
const pause = ms => new Promise(r => { setTimeout(r, ms); });

/** A piece of text as sound. Throws { status, code }. Not api() from util.js, because what comes back is no JSON. */
async function spoken(text, lang, who, signal) {
  let r; try { r = await fetch('/api/home-voice/say', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, ...(lang ? { lang } : {}), ...(who ? { who } : {}) }), signal }); } catch (e) { throw Object.assign(new Error(e.message), { status: 0 }); }
  if (!r.ok) { const b = await r.json().catch(() => null); throw Object.assign(new Error(b?.error || 'Atlas could not say this.'), { status: r.status, code: b?.code }); }
  return r.arrayBuffer();
}

/**
 * own(): may the voice of Atlas be used? who(): one of its voices, when it is not the chosen one. voice(): a voice of this computer, or null. rate(), lang(): for both.
 * begins(seq), ends(seq): what is heard. mute(text): this could be said by nobody.
 */
export class Mouth {
  constructor({ own = () => true, who = () => '', voice = () => null, rate = () => 1, lang = () => '', begins = () => {}, ends = () => {}, mute = () => {} } = {}) {
    Object.assign(this, { own, who, voice, rate, lang, begins, ends, mute }); this.line = []; this.held = false; this.end = 0; this.timer = 0; this.closed = false; this.synth = globalThis.speechSynthesis;
  }
  /** Has to follow a press of the person: a browser makes no sound before one. */
  wake() {
    if (this.closed) return; if (this.ctx) { if (!this.held) this.ctx.resume().catch(() => {}); return; }
    this.ctx = new AudioContext(); this.gain = this.ctx.createGain(); this.ear = this.ctx.createAnalyser(); this.ear.fftSize = 1024; this.wave = new Float32Array(1024); this.gain.connect(this.ear); this.ear.connect(this.ctx.destination); this.ctx.resume().catch(() => {});
  }
  /** How loud it is this moment, for the picture. */
  level() { if (!this.ctx || this.held) return 0; if (this.line[0]?.by === 'synth' && this.line[0].begun) return 0.05 + 0.04 * Math.sin(performance.now() / 90); this.ear.getFloatTimeDomainData(this.wave); return loudness(this.wave); }
  say(seq, text) { if (this.closed) return; this.wake(); this.line.push({ seq, text, by: this.own() ? 'atlas' : 'synth', stop: null, sound: null, at: 0, begun: false }); this.timer ||= setInterval(() => this.tick(), STEP); this.tick(); }
  /** Not needed any more, unless it is being said. */
  forget(seqs) { for (const x of this.line) if (seqs.includes(x.seq) && !x.begun) this.off(x); this.line = this.line.filter(x => x.begun || !seqs.includes(x.seq)); const last = this.line.findLast(x => x.from); this.end = last ? last.at + last.sound.duration : 0; }
  hold() {
    if (this.held) return; this.held = true; if (!this.ctx) return;
    this.gain.gain.cancelScheduledValues(0); this.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.012); setTimeout(() => { if (this.held && !this.closed) this.ctx.suspend().catch(() => {}); }, 60);
    const x = this.line[0]; if (x?.by === 'synth' && x.begun) { x.words = null; x.begun = false; this.synth?.cancel(); }       // it is said again from its beginning
  }
  carry() { if (!this.held || this.closed) return; this.held = false; if (this.ctx) { this.ctx.resume().catch(() => {}); this.gain.gain.cancelScheduledValues(0); this.gain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02); } this.tick(); }
  quiet() { for (const x of this.line) this.off(x); this.line = []; this.end = 0; clearInterval(this.timer); this.timer = 0; this.held = true; this.carry(); }
  close() { if (this.closed) return; this.quiet(); this.closed = true; this.ctx?.close().catch(() => {}); }
  off(x) { x.gone = true; x.stop?.abort(); try { x.from?.stop(); } catch { /* it had not begun */ } x.from?.disconnect(); x.from = null; if (x.by === 'synth' && x.words) this.synth?.cancel(); }
  /** What is said now, and how much of it is out. */
  where() {
    const x = this.line[0]; if (!x?.begun) return null; if (x.by === 'synth') return { seq: x.seq, share: Math.min(1, x.char ? x.char / x.text.length : (performance.now() - x.since) / (x.text.length * 70)) };
    return { seq: x.seq, share: Math.max(0, Math.min(1, (this.ctx.currentTime - (this.ctx.outputLatency || 0) - x.at) / x.sound.duration)) };
  }

  tick() {
    if (this.closed) return; const now = this.ctx.currentTime;
    // What is over, and what has begun. While it is held, the clock of the sound stands still.
    while (this.line[0]?.from && now >= this.line[0].at + this.line[0].sound.duration) { const x = this.line.shift(); if (!x.begun) this.begins(x.seq); this.ends(x.seq); if (this.closed) return; }
    const x = this.line[0]; if (!x) { clearInterval(this.timer); this.timer = 0; return; }
    if (x.from && !x.begun && now >= x.at) { x.begun = true; this.begins(x.seq); }
    if (x.by === 'synth' && !x.words && !this.held) this.aloud(x);
    // The next ones are made while this one is heard.
    let open = 0; for (const y of this.line) { if (y.by !== 'atlas' || y.sound) { if (!y.begun) open++; } else { if (!y.stop) { if (open >= AHEAD) break; this.make(y); } open++; } if (open >= AHEAD + 1) break; }
    for (const y of this.line) { if (y.by !== 'atlas' || !y.sound) break; if (!y.from) this.join(y); }
  }
  /** Fits the sound to the end of what stands before it. */
  join(x) { const from = x.from = this.ctx.createBufferSource(); from.buffer = x.sound; from.connect(this.gain); x.at = Math.max(this.ctx.currentTime + 0.02, this.end); this.end = x.at + x.sound.duration; from.start(x.at); }
  async make(x) {
    x.stop = new AbortController();
    for (let n = 1; !x.gone; n++) {
      try { const sound = await this.ctx.decodeAudioData(await spoken(x.text, this.lang(), this.who(), x.stop.signal)); if (x.gone) return; x.sound = sound; break; } catch (e) {
        if (x.gone) return;
        // The core has its hands full, or was busy starting: once more. Else a voice of the computer, and else it is only read.
        if ((e.status === 429 || e.status >= 500 || e.status === 0) && n < TRIES) { await pause(250 * n); continue; }
        x.by = 'synth'; x.why = e; break;
      }
    }
    this.tick();
  }
  aloud(x) {
    const v = this.voice(); x.words = {};
    if (!v || !this.synth) { x.begun = true; this.begins(x.seq); this.mute(x.text, x.why); setTimeout(() => this.over(x), 0); return; }
    const u = x.words = new SpeechSynthesisUtterance(x.text); u.voice = v; u.lang = v.lang; u.rate = this.rate() || 1; let late = 0;
    // Held or thrown away meanwhile: then its end means nothing. Some voices never say that they are done.
    const go = () => { clearTimeout(late); if (x.words === u) this.over(x); }; late = setTimeout(() => { if (x.words === u) this.synth.cancel(); go(); }, 10_000 + x.text.length * 220);
    u.addEventListener('start', () => { if (x.words !== u || x.gone) return; x.begun = true; x.since = performance.now(); this.begins(x.seq); });
    u.addEventListener('boundary', e => { x.char = e.charIndex; }); u.addEventListener('end', go); u.addEventListener('error', go); this.synth.speak(u);
  }
  over(x) { if (x.gone || this.line[0] !== x) return; this.line.shift(); this.end = 0; this.ends(x.seq); this.tick(); }
}
