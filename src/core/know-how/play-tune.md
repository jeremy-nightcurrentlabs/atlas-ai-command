Play a melody in a web page: sound, Stop, tempo, lights in time
Rules that are often broken:
- A browser plays no sound before the person clicks or presses a key. Start from a button, never when the page loads.
- Time the sound with the audio clock (`ctx.currentTime`), not with setTimeout or setInterval: those drift.
- Stop must silence notes that are already planned and cancel the timers. A flag alone stops nothing.
- Take the notes from a tune sheet (how_to with "tune-jingle-bells" and the like), never from memory.
- Lights that follow the notes must be seen in every pattern, also in one where all are on: while the tune plays, dim all lights and light up those of the note. After the tune, draw the pattern again.
- Add key and button listeners when the page loads, not inside playTune, so they work before any music.

```js
// A tune as text: "E4 E4 E4:2 | G4:1.5 -:0.5". Name and octave, then ":" and the length in beats (1 if left out).
// "#" or "b" after the letter raises or lowers it, "-" is a pause, "|" only helps reading. A4 is 440 Hz.
const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function parseTune(text) {
  return text.split(/[\s|]+/).filter(Boolean).map(word => {
    const m = /^(?:([A-G])([#b]?)(\d)|-)(?::(\d*\.?\d+))?$/.exec(word);
    if (!m) throw new Error('Not a note: ' + word);
    const key = m[1] ? 12 * (Number(m[3]) + 1) + STEPS[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) : null;
    return { name: word.split(':')[0], freq: key === null ? 0 : 440 * 2 ** ((key - 69) / 12), beats: Number(m[4] || 1) };
  });
}

let audio = null, sounding = [], timers = [], playing = false;
let onNote = (note, index) => {};   // called at the moment each note starts: flash a light here
let onEnd = () => {};               // called when the tune is over or was stopped

/** Silences everything that sounds or is planned. */
function hush() {
  for (const osc of sounding) { try { osc.stop(); } catch {} osc.disconnect(); }
  for (const t of timers) clearTimeout(t);
  sounding = []; timers = [];
}
function stopTune() {
  hush();
  if (playing) { playing = false; onEnd(); }
}

/** bpm: beats a minute. Call it only from a click or a key press. Calling it again starts anew, for example with another tempo. */
function playTune(text, bpm = 120, loop = false) {
  hush();                             // not stopTune: a tune that starts anew has not ended
  audio = audio || new (window.AudioContext || window.webkitAudioContext)();   // one for the whole page
  audio.resume();
  playing = true;
  const beat = 60 / bpm, wait = at => Math.max(0, (at - audio.currentTime) * 1000);
  let at = audio.currentTime + 0.1;
  parseTune(text).forEach((note, index) => {
    const length = note.beats * beat;
    if (note.freq) {
      const osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = 'triangle'; osc.frequency.value = note.freq;
      gain.gain.setValueAtTime(0.0001, at);                                  // a soft start and end: no clicks
      gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length * 0.95);
      osc.connect(gain); gain.connect(audio.destination);
      osc.start(at); osc.stop(at + length);
      sounding.push(osc);
    }
    timers.push(setTimeout(() => onNote(note, index), wait(at)));
    at += length;
  });
  timers.push(setTimeout(() => { if (loop) playTune(text, bpm, true); else stopTune(); }, wait(at)));
}
```

Using it:

```js
// TUNE is the text of a tune sheet, such as 'E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:0.5 | E4:4'.
const lamps = [...document.querySelectorAll('.light')];
onNote = (note, index) => {
  if (!note.freq) return;                                    // a pause lights nothing
  lamps.forEach((el, i) => el.classList.toggle('on', i === index % lamps.length));
};
onEnd = () => lamps.forEach(el => el.classList.remove('on'));
document.getElementById('play').addEventListener('click', () => playTune(TUNE, 200));
document.getElementById('stop').addEventListener('click', stopTune);
```

To check it: after Play, lights must change with each note; after Stop, nothing may change or sound any more.
