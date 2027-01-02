// Speaking to Atlas from the phone, and hearing its answers. The phone only records and plays. What writes down the words, and what speaks, is a
// model on the PC (src/core/parts/voice.ts). Neither the browser's own speech recognition nor that of the phone is used, because both send
// the sound to a company.
//
// There are two ways to the microphone. A browser gives it to a page that came over https. The Android app records by itself (Ear.kt),
// because the pages of a PC may come over plain http inside Tailscale: the page asks it with the address "atlas-mic:on", and the sound comes
// back through window.atlasHeard. On either way it ends after a pause, after a minute, and when the person leaves the page.
import { make, box, ask, pc } from './kit.js';
import { loudness, pieces, raised, RATE, speakable, Turn, wav } from './home-voice-say.js';
import { locale } from './words.js';

const MOST_MS = 60_000, BARS = 28, TRIES = 3;
const NOTHING = 'I heard nothing. Talk a little louder, or closer to the microphone.', TAKEN = 'The microphone could not be opened. Another program may be using it.';
const DRAW = { mic: 'M12 3.500A2.700 2.700 0 0 0 9.300 6.200v5a2.700 2.700 0 0 0 5.400 0v-5A2.700 2.700 0 0 0 12 3.500zM6 11a6 6 0 0 0 12 0M12 17v3.500', speaker: 'M4.500 9.500h3L12 5.500v13l-4.500-4h-3zM15.500 9.500a4 4 0 0 1 0 5M18 7a7.500 7.500 0 0 1 0 10', close: 'M6.500 6.500l11 11M17.500 6.500l-11 11', done: 'M5 12.500l4.500 4.500L19 7.500' };
/** kit.js has the other drawings. */
export function drawing(name, size = 22) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  p.setAttribute('d', DRAW[name]); svg.append(p); return svg;
}
const round = (cls, name, label, run) => { const b = make('button', cls); b.type = 'button'; b.append(drawing(name)); b.setAttribute('aria-label', label); b.addEventListener('click', run); return b; };

// ---------- what the PC can do, and what this phone can do

let view = null, read = 0; const watchers = new Set();
/** f is called whenever something here is different, until the function that this gives back is called. */
export const onVoice = f => { watchers.add(f); return () => watchers.delete(f); };
const news = () => { for (const f of watchers) f(); };
/** Asks the PC again when that was more than this many seconds ago. */
export async function know(seconds = 60) {
  if (Date.now() - read < seconds * 1000) return; read = Date.now();
  try { view = await pc('/home-voice'); news(); } catch { /* it is asked again later */ }
}
/**
 * 'app': the app records. 'web': the browser does. '': this phone cannot. The app says itself what it can (on-pc.js). One from before this
 * has no permission for the microphone, and says nothing.
 */
const inApp = () => !!window.atlasSay, way = () => window.atlasMic ?? (inApp() ? '' : 'web');
export const canRecord = () => { const w = way(); return w === 'app' || (w === 'web' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && 'AudioWorkletNode' in window); };
/** Is there everything it takes to speak? */
export const canTalk = () => !!view?.hears && canRecord();
/** Could this phone be spoken to, if only the PC had what writes it down? */
export const wantsEars = () => !!view && !view.hears && canRecord();
/** Is the voice of Atlas on the PC? */
export const canSpeak = () => !!view?.speaks;

// ---------- the microphone. Both ways give pieces of sound: numbers from -1 to 1

const trouble = e => (e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? inApp() ? 'Your phone does not let Atlas use the microphone. Allow it in the settings of your phone, then try again.' : 'The microphone is blocked for this page. Press the sign at the start of the address bar, allow the microphone, and load the page again.' : TAKEN);
/**
 * The PC lets only the page of a signed-in phone use the microphone. One that was opened from a link in a message came without the sign-in, and is
 * refused at once, before anybody is asked. Loaded anew it may. Once only: the person may also have said no for good.
 */
function anew() { try { if (sessionStorage.getItem('atlas.anew')) return false; sessionStorage.setItem('atlas.anew', '1'); } catch { return false; } location.reload(); return true; }
/** Has to be called in the touch itself: a phone begins to listen and to play only then. */
function openWeb({ begun, sound, over, no }) {
  const ctx = new AudioContext(), at = Date.now(); let stream, shut = false; ctx.resume().catch(() => {});
  const end = () => { shut = true; for (const t of stream?.getTracks() ?? []) t.stop(); ctx.close().catch(() => {}); };
  (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (shut) { end(); return; }
      stream.getTracks()[0].addEventListener('ended', () => { if (!shut) over(); });
      await ctx.audioWorklet.addModule('/home-voice-mic.js'); if (shut) return;
      const mic = new AudioWorkletNode(ctx, 'atlas-mic'); ctx.createMediaStreamSource(stream).connect(mic);
      // It gives no sound itself. Joined to the loudspeaker all the same, because some browsers do not run a part that leads nowhere.
      mic.connect(ctx.destination); if (ctx.state === 'suspended') await ctx.resume(); if (shut) return; begun();
      mic.port.addEventListener('message', e => { if (!shut) sound(Float32Array.from(e.data), ctx.sampleRate); }); mic.port.start();
    } catch (e) { if (shut) return; end(); if (!stream && e.name === 'NotAllowedError' && Date.now() - at < 300 && anew()) return; no(trouble(e)); }
  })();
  return end;
}
function openApp({ begun, sound, over, no }) {
  let shut = false, rate = RATE;
  const end = () => { if (shut) return; shut = true; delete window.atlasHeard; location.href = 'atlas-mic:off'; };
  // The answer tells the app whether anybody is still listening here. If not, it stops at once.
  window.atlasHeard = (what, more) => {
    if (shut) return false;
    if (what === 'on') { rate = Number(more) || RATE; begun(); } else if (what === 'sound') sound(numbers(more), rate); else if (what === 'over') over(more === 'left'); else if (what === 'no') no(more === 'refused' ? trouble({ name: 'NotAllowedError' }) : more === 'cancel' ? '' : TAKEN);
    return !shut;
  };
  location.href = 'atlas-mic:on'; return end;
}
/** 16 bits for each number, the small half first, written as base64. */
export function numbers(text) {
  // eslint-disable-next-line no-restricted-globals -- what is advised instead is missing in the browsers of older phones
  const s = atob(text), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  const v = new DataView(b.buffer); return Float32Array.from({ length: b.length >> 1 }, (_, i) => v.getInt16(i * 2, true) / 32_768);
}

/**
 * One turn of talking. Gives { done, finish, drop }. done: the sound as the PC wants it, null when nobody spoke, undefined when it was called off.
 * It fails with the words for the person.
 */
function record({ begun, level }) {
  const chunks = [], turn = new Turn(); let shut = () => {}, over = false, rate = RATE, ms = 0, settle;
  const done = new Promise((ok, bad) => { settle = { ok, bad }; }), end = (how, what) => { if (over) return; over = true; shut(); how(what); };
  const me = { done, drop: () => end(settle.ok, undefined), finish: () => end(settle.ok, ms >= 300 ? wav(turn.spoke ? raised(chunks) : chunks, rate) : null) };
  const close = (way() === 'app' ? openApp : openWeb)({
    begun, no: words => (words ? end(settle.bad, new Error(words)) : me.drop()), over: left => (left ? me.drop() : me.finish()),
    sound(c, r) {
      if (over) return; rate = r; const l = loudness(c), each = c.length / r * 1000; chunks.push(c); ms += each; level(l, ms);
      const said = turn.feed(l, each); if (said === 'nothing') end(settle.ok, null); else if (said === 'done' || ms >= MOST_MS) me.finish();
    },
  });
  shut = close; if (over) close(); return me;
}
const base64 = bytes => new Promise((yes, no) => { const r = new FileReader(); r.onload = () => yes(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = no; r.readAsDataURL(new Blob([bytes])); });

// ---------- a line to type in that can be talked into

let now = null;         // the one that is talked into: { stop }
/** Ends what is being recorded or written down, without a word. */
export const leave = () => now?.stop();
document.addEventListener('visibilitychange', () => { if (!document.hidden) return; hush(); if (now?.on) leave(); });
window.addEventListener('pagehide', () => { leave(); hush(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && now && !document.querySelector('dialog[open]')) { e.preventDefault(); leave(); } });

/**
 * Listens once, and shows that in place of form. words(text): what was said. problem(text): what went wrong, or '' at the beginning.
 */
export async function listen({ form, words, problem }) {
  if (now || !canTalk()) return; hush(); if (aloud()) wake(); problem('');
  const meter = box('vc-meter', ...Array.from({ length: BARS }, () => make('i'))), levels = Array.from({ length: BARS }, () => 0), time = make('span', 'vc-time', '0:00'), said = make('span', 'vc-words', 'One moment, then talk...'); let rec = null, second = 0;
  meter.setAttribute('aria-hidden', 'true'); time.setAttribute('aria-hidden', 'true'); said.setAttribute('role', 'status');
  const off = round('vc-round', 'close', 'Cancel', () => me.stop()), go = round('vc-round go', 'done', 'Stop and write it down', () => rec?.finish()), bar = box('vc-bar', off, said, meter, time, go);
  const me = now = { on: false, stop() { if (now !== me) return; now = null; rec?.drop(); end(); } };
  const end = () => { const back = bar.contains(document.activeElement); form.classList.remove('vc-on'); bar.remove(); if (back) form.querySelector('.vc-mic')?.focus({ preventScroll: true }); };
  const tell = text => { said.textContent = text; };
  bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Talk'); bar.dataset.now = 'open'; form.append(bar); form.classList.add('vc-on'); go.focus({ preventScroll: true });
  // What writes it down is loaded meanwhile, and the voice too when the answer is going to be read aloud.
  pc('/home-voice/warm', aloud() ? { live: true } : {}).catch(() => { /* said when the words are asked for */ });
  try {
    rec = record({
      begun() {
        // The person may have gone away while the browser asked. The app looks at that itself.
        if (document.hidden && way() !== 'app') { me.stop(); return; }
        me.on = true; bar.dataset.now = 'listen'; tell('Listening. Press the button again when you are done.'); },
      level(l, ms) {
        // Whoever goes to another page is no longer listened to.
        if (!form.getClientRects().length) { me.stop(); return; }
        levels.shift(); levels.push(Math.min(1, Math.sqrt(l) * 2)); levels.forEach((x, i) => { meter.children[i].style.transform = `scaleY(${Math.max(0.08, x).toFixed(2)})`; });
        const s = Math.floor(ms / 1000); if (s !== second) { second = s; time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
      },
    });
    const sound = await rec.done; if (now !== me) return;
    if (!sound) { me.stop(); if (sound === null) problem(NOTHING); return; }
    me.on = false; bar.dataset.now = 'write'; tell('Writing down what you said...'); if (document.activeElement === go) off.focus({ preventScroll: true });
    const { text } = await pc('/home-voice/hear', { sound: await base64(sound) }); if (now !== me) return;
    me.stop(); if (text) await words(text); else problem(NOTHING);
  } catch (e) { if (now !== me) return; me.stop(); problem(e.message); }
}
/** The microphone beside a line to type in. It is there only while it works: form has the class "vc-can" then. b.end() when the line is gone. */
export function micButton(options, b = make('button', 'vc-mic')) {
  if (!b.firstChild) b.append(drawing('mic')); b.type = 'button'; b.classList.add('vc-mic'); b.setAttribute('aria-label', 'Talk'); style();
  const look = () => { const on = canTalk() && options.may?.() !== false; b.hidden = !on; options.form.classList.toggle('vc-can', on); };
  b.addEventListener('click', () => listen(options)); b.end = onVoice(look); look(); know(); return b;
}
function style() { if (document.querySelector('link[href="voice.css"]')) return; const css = make('link'); css.rel = 'stylesheet'; css.href = 'voice.css'; document.head.append(css); }

/** The chat (member.js): the words go into the box behind what stands there, and the person sends them. */
export function inChat() {
  const text = document.getElementById('text'), b = document.getElementById('mic'), form = document.getElementById('ask'); if (!b) return; if (b.firstChild) { know(); return; }
  const problem = words => { document.getElementById('ask-problem').textContent = words; };
  micButton({ form, problem, may: () => !!window.atlasOwner, words(said) {
    const had = text.value.trimEnd(); text.value = had ? `${had} ${said}` : said; text.dispatchEvent(new Event('input', { bubbles: true })); text.scrollTop = text.scrollHeight;
    if (matchMedia('(pointer: fine)').matches) text.focus();      // on a phone the keyboard would cover what was written down
  } }, b);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) know(); }); text.addEventListener('focus', () => know());
}

// ---------- reading aloud: the PC makes the sound, a few sentences at a time, and it is played here

const ALOUD = 'atlas.aloud'; let loud = false; try { loud = localStorage.getItem(ALOUD) === '1'; } catch { /* then it is off */ }
/** Are answers in the talk with Home read aloud on this phone? */
export const aloud = () => loud && canSpeak();
export function setAloud(on) { loud = on; try { localStorage.setItem(ALOUD, on ? '1' : '0'); } catch { /* it lasts as long as the page */ } if (on) wake(); else hush(); news(); }
let player = null, reading = null;         // reading: { line, from }
/** A phone makes no sound before it was touched, so this is called in a touch. */
export function wake() { player ??= new AudioContext(); if (player.state !== 'running') player.resume().catch(() => {}); }
export const isReading = () => !!reading;
export function hush() { const r = reading; if (!r) return; reading = null; r.stop?.(); news(); }
async function spoken(text) {
  for (let n = 1; ; n++) {
    try { return await player.decodeAudioData(await (await ask('/pc/home-voice/say', { text, lang: locale() }, 'blob')).arrayBuffer()); }
    catch (e) { if (!(e.status === 429 || e.status >= 500) || n >= TRIES || !reading) throw e; await new Promise(r => { setTimeout(r, 400 * n); }); }
  }
}
const play = (r, buffer) => new Promise(over => { const from = player.createBufferSource(); from.buffer = buffer; from.connect(player.destination); r.stop = () => { try { from.stop(); } catch { /* it had ended */ } over(); }; from.addEventListener('ended', over); from.start(); });
/** Reads this, behind what is being read. problem(words): why it could not. */
export async function readAloud(text, problem) {
  const parts = pieces(speakable(text)); if (!parts.length || !canSpeak()) return; wake();
  if (reading) { reading.line.push(...parts); return; }
  const r = reading = { line: parts }; news();
  try {
    let next = spoken(r.line.shift());
    while (next && reading === r) {
      const buffer = await next; if (reading !== r) return;
      // The next piece is made while this one is heard. What goes wrong with it is said when its turn comes.
      next = r.line.length ? spoken(r.line.shift()) : null; next?.catch(() => {});
      await play(r, buffer); if (!next && r.line.length) next = spoken(r.line.shift());
    }
  } catch (e) { if (reading === r) problem(e.message); } finally { if (reading === r) { reading = null; news(); } }
}
/** This phone is no longer let in. */
export function forgetVoice() { leave(); hush(); view = null; read = 0; loud = false; news(); }
