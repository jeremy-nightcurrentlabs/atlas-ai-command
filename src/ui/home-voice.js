// Talking to the home assistant: the microphone in the chat box, answers read aloud, and the panel "Voice". A whole conversation by voice is
// in home-live.js, and uses the microphone and the voices of this file.
//
// Nothing here uses the browser's own speech recognition, because browsers send the sound to their makers. The recording goes to the
// core, where a model on this PC writes it down. Things are read aloud by the voice of Atlas, which works on this PC too, or by a voice of
// this computer: a browser may offer others, and those send the text away.
import { h, swap, api, act, toast, bytes, confirmBox } from './util.js';
import { icon } from './icons.js';
import { inWords, locale } from './words.js';
import { loudness, pieces, Pulse, raised, RATE, speakable, Turn, wav } from './home-voice-say.js';
import { Mouth } from './home-live-voice.js';

const MOST_MS = 60_000, HERE = '#/home', SETUP = '#/home/abilities', HOME = 'home:pc';
let live = null, view = null, error = '', asked = 0;
const watchers = new Set();
export const watch = f => { watchers.add(f); return () => { watchers.delete(f); }; };
export const news = () => { for (const f of watchers) f(); };
/** What the core last said about listening and speaking, or why it said nothing. */
export const voiceView = () => view, voiceTrouble = () => error;
const set = () => view?.settings ?? {};

export async function load() {
  const mine = ++asked;
  try { const v = await api('/api/home-voice', { noPin: true }); if (mine !== asked) return; view = v; error = ''; } catch (e) { if (mine !== asked) return; error = e.message; }
  news();
}
const save = async body => { const v = await api('/api/home-voice/settings', { method: 'POST', body }); asked++; view = v; news(); };

// ---------------- reading aloud ----------------

const synth = window.speechSynthesis;
const offered = () => { try { return synth?.getVoices() ?? []; } catch { return []; } };
/** Voices of this computer. One that needs the internet says so itself, and is never used. */
export const voices = () => offered().filter(v => v.localService === true);
export function voice() {
  const l = voices(), mine = l.find(v => v.voiceURI === set().voice); if (mine) return mine;
  const want = (locale() ?? navigator.language ?? 'en-US').toLowerCase().replace('_', '-'), of = v => v.lang.toLowerCase().replace('_', '-'), near = l.filter(v => of(v) === want), same = near.length ? near : l.filter(v => of(v).split('-')[0] === want.split('-')[0]);
  return same.find(v => v.default) ?? same[0] ?? l.find(v => v.default) ?? l[0] ?? null;
}
/** The owner took a voice of the computer, and this browser has it. */
const byComputer = () => set().who === 'pc' && voices().some(v => v.voiceURI === set().voice);
/** The voice of Atlas itself is on this PC, and no other was chosen. */
export const ownVoice = () => !!view?.talker?.installed && !byComputer();
const canRead = () => ownVoice() || voices().length > 0;
let line = [], now = null;             // what waits to be read, and what is read at this moment: { key, parts }
let mouth = null;                      // what Atlas's voice plays here
const talks = [];                      // the live conversations there may be, on Home and in the Workspace. Only one goes on at a time.
export const joinTalk = t => { talks.push(t); };
const talk = { on: answer => talks.some(t => t.on(answer)), note: parts => talks.find(t => t.on())?.note(parts), sees: () => talks.some(t => t.sees()) };
/** One begins: the other ends. */
export const onlyTalk = mine => { for (const t of talks) if (t !== mine) t.end(); };
export const reading = key => !!now && (key === undefined || now.key === key || line.some(x => x.key === key));
export function hush() { line = []; if (now) { now = null; synth?.cancel(); mouth?.close(); mouth = null; } news(); }
/** Puts something at the end of the line. Two things are never read at once. False: there is nothing to read, or nothing to read it with. */
function read(key, text) {
  const parts = pieces(speakable(text)); if (!parts.length || !(ownVoice() || voice())) return false;
  line.push({ key, parts }); if (!now) next(); return true;
}
/** One voice, to hear it before it is chosen. */
function sample(x) {
  const key = 'hear ' + x.key, was = reading(key); hush(); if (was) return;
  if (x.who) { line.push({ key, who: x.who, parts: [`Hello, I am ${x.name}. This is how I sound when I read an answer to you.`] }); next(); return; }
  now = { key, parts: [] }; const mine = now, u = new SpeechSynthesisUtterance(inWords(SAMPLE)), over = () => { if (now === mine) next(); }; u.voice = x.voice; u.lang = x.voice.lang; u.rate = set().speed || 1; u.addEventListener('end', over); u.addEventListener('error', over); news(); synth.speak(u);
}
const ACCENT = { American: 'American English', British: 'British English', Spanish: 'English with a Spanish accent', French: 'English with a French accent', Hindi: 'English with a Hindi accent', Italian: 'English with an Italian accent', Japanese: 'English with a Japanese accent', Portuguese: 'English with a Portuguese accent', Chinese: 'English with a Chinese accent' };
/** The name of the voice that speaks. */
export const voiceName = () => (ownVoice() ? view.talker.speakers?.find(x => x.id === set().who)?.name ?? 'Heart' : voice()?.name ?? '');
/** Every voice there is here, each with a button to hear it. The same list stands in Abilities and in the live conversation. */
export function voiceChooser({ picked = () => {} } = {}) {
  let drawn = '', top = 0; const list = h('div', { class: 'mic-list voice-list', tabindex: '0', role: 'group', 'aria-label': 'Voices' }), el = h('div', { class: 'mic-choose' }, h('p', { class: 'mic-say', text: 'Press Listen to hear a voice, and press its name to take it.' }), list);
  list.addEventListener('scroll', () => { if (list.isConnected) top = list.scrollTop; });
  const draw = () => {
    const own = view?.talker?.installed ? view.talker.speakers ?? [] : [], l = [...voices()].sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name)), mine = ownVoice() ? set().who : voice()?.voiceURI;
    const key = JSON.stringify([own.length, l.map(v => v.voiceURI), mine, now?.key]);
    if (key !== drawn) {
      const first = !drawn; drawn = key; const groups = new Map(); for (const x of own) groups.set(x.accent, [...groups.get(x.accent) ?? [], { key: x.id, who: x.id, name: x.name, sub: x.kind === 'woman' ? 'Woman' : 'Man' }]);
      if (l.length) groups.set('', l.map(v => ({ key: v.voiceURI, voice: v, name: v.name, sub: v.lang })));
      const focus = list.contains(document.activeElement) ? document.activeElement.dataset.key : '';
      swap(list, [...groups].map(([g, all]) => h('section', {}, h('h4', { text: g ? ACCENT[g] ?? g : 'Voices of this computer' }), h('ul', { class: 'mic-list' }, all.map(x => {
        const on = x.key === mine, plays = reading('hear ' + x.key);
        const take = h('button', { type: 'button', class: `mic-one${on ? ' on' : ''}`, 'aria-pressed': String(on), 'data-key': 'voice-take-' + x.key }, icon(on ? 'check' : 'speaker', 16), h('span', { class: 'mic-name' }, h('span', { translate: 'no', text: x.name }), h('span', { class: 'mic-sub', text: x.sub })));
        take.addEventListener('click', () => act(take, async () => { await save(x.who ? { who: x.who } : { who: 'pc', voice: x.key }); shown = ''; news(); picked(); }));
        return h('li', { class: 'voice-one' }, take, h('button', { type: 'button', class: 'btn small', 'data-key': 'voice-hear-' + x.key, 'aria-label': `${plays ? 'Stop' : 'Listen'}: ${x.name}`, onclick: () => sample(x) }, icon(plays ? 'stop' : 'speaker', 15), h('span', { text: plays ? 'Stop' : 'Listen' })));
      })))));
      if (focus) list.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
      if (first) setTimeout(() => { const on = list.querySelector('.mic-one.on'); if (on && list.isConnected) list.scrollTop = top = Math.max(0, on.parentNode.offsetTop - 60); }, 0);
    }
    const at = top; setTimeout(() => { if (list.scrollTop !== at && at) list.scrollTop = at; }, 0);
  };
  const off = watch(draw); draw(); return { el, draw, close: () => { off?.(); if (now?.key.startsWith?.('hear ')) hush(); } };
}
function next() { mouth?.close(); mouth = null; now = line.shift() ?? null; news(); if (now) { if (ownVoice()) byAtlas(now); else part(now, 0); } }
function byAtlas(job) {
  let left = job.parts.length; mouth = new Mouth({ who: () => job.who, voice, rate: () => set().speed, lang: () => (job.who ? 'en' : locale()), ends: () => { if (!--left && now === job) next(); }, mute: (text, why) => { if (now !== job) return; hush(); toast(why?.message || 'This could not be read aloud.', true); } });
  for (const [i, text] of job.parts.entries()) mouth?.say(i, text);
}
function part(job, i) {
  if (now !== job) return; if (i >= job.parts.length) { next(); return; }
  const v = voice(); if (!v) { hush(); return; }
  const u = new SpeechSynthesisUtterance(job.parts[i]); u.voice = v; u.lang = v.lang; u.rate = set().speed || 1;
  let over = false, late = 0; const go = () => { if (over) return; over = true; clearTimeout(late); part(job, i + 1); };
  // Some voices never say that they are done.
  late = setTimeout(() => { if (over || now !== job) return; synth.cancel(); go(); }, 10_000 + job.parts[i].length * 220);
  u.addEventListener('end', go);
  u.addEventListener('error', e => { if (e.error === 'not-allowed' && now === job) { over = true; clearTimeout(late); hush(); toast('Your browser reads aloud only after you have pressed something on this page.'); } else go(); });
  job.now = u; synth.speak(u);         // held, or some browsers forget it before it is said
}
/** By itself: only once, whatever number of windows show Atlas, and only where the person has used this page. */
async function byItself(key, text) {
  if (!canRead() || navigator.userActivation?.hasBeenActive === false) return;
  try { if (!(await api('/api/home-voice/turn', { method: 'POST', body: { id: key }, noPin: true })).mine) return; } catch { return; }
  read(key, text);
}

/** The small button on an answer. It starts reading, and stops it. */
export function readButton(t) {
  const key = 'line-' + t.id, b = h('button', { type: 'button', class: 'voice-read', 'data-key': 'home-read-' + t.id });
  b.addEventListener('click', () => { if (reading(key)) { hush(); return; } if (talk.on()) { toast('End the live conversation first.'); return; } hush(); if (!read(key, t.text)) toast('There is nothing in this answer to read aloud.'); });
  let was = '';
  const draw = () => {
    if (was && !b.isConnected) { watchers.delete(draw); return; }       // the conversation was cleared
    const on = reading(key), state = `${on} ${canRead()}`; if (state === was) return; was = state;
    b.hidden = !canRead(); b.classList.toggle('on', on); b.title = on ? 'Stop reading' : 'Read this aloud'; b.setAttribute('aria-label', b.title); swap(b, icon(on ? 'stop' : 'speaker', 15));
  };
  draw(); watchers.add(draw); return b;
}

// ---------------- the microphone ----------------

const inApp = () => /\bElectron\//.test(navigator.userAgent);
export const canRecord = () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && 'AudioWorkletNode' in window;
const onWindows = () => /Win/i.test(navigator.platform);
export const MIC = {
  unable: 'This window cannot use a microphone. Open Atlas on the PC it runs on, in the app or in a browser of today.',
  blocked: () => (inApp() && onWindows() ? 'Windows does not let Atlas use the microphone. Open the Settings of Windows, then "Privacy & security" and "Microphone", turn on "Microphone access" and "Let desktop apps access your microphone", and try again.' : inApp() ? 'Your computer does not let Atlas use the microphone. Allow it in the privacy settings of your computer, then open Atlas again.' : 'The microphone is blocked for this page. Press the sign at the start of the address bar, allow the microphone, and load the page again.'),
  none: 'No microphone was found. Plug one in, or turn it on in the sound settings of your computer.',
  taken: () => (onWindows() ? 'Windows gives Atlas no sound from this microphone. Open the Settings of Windows, then "Privacy & security" and "Microphone", and turn on "Let desktop apps access your microphone". If it is on, close other programs that use the microphone.' : 'The microphone could not be opened. Another program may be using it.'),
  dead: name => (onWindows() ? 'No sound at all comes from this microphone. Press the one whose bar moves while you talk. When none moves, it may be muted with a button on it, or Windows holds it back: see "Privacy & security" and "Microphone" in the Settings of Windows.' : name ? `No sound at all comes from "${name}". It may be muted, with a button on it or in your computer, or it is not the one you talk into.` : 'No sound at all comes from this microphone. It may be muted, with a button on it or in your computer, or it is not the one you talk into.'),
};
export const micTrouble = e => (e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? MIC.blocked() : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? MIC.none : MIC.taken());
/** How the microphone stands, without asking for it. */
async function micState() {
  if (!canRecord()) return { ok: false, text: MIC.unable };
  let may = ''; try { may = (await navigator.permissions.query({ name: 'microphone' })).state; } catch { /* this browser does not say */ }
  if (may === 'denied') return { ok: false, text: MIC.blocked() };
  try { if (!(await navigator.mediaDevices.enumerateDevices()).some(x => x.kind === 'audioinput')) return { ok: false, text: MIC.none }; } catch { /* found out when it is used */ }
  return { ok: true, text: may === 'granted' || inApp() ? 'The microphone is ready. It is on only while you see that Atlas listens.' : 'Your browser asks you for the microphone the first time you talk.' };
}

const MINE = 'atlas.mic';
/** The microphone the person chose on this PC. '' is the one the computer uses by itself. */
export const chosenMic = () => window.atlasKeep.get(MINE) || '';
export const chooseMic = id => { if (id) window.atlasKeep.set(MINE, id); else window.atlasKeep.remove(MINE); news(); };
/** clean: without the echo and noise of the room. Some microphones give nothing at all that way, so it can be left out. */
const asked4 = (id, clean = true) => ({ audio: { channelCount: 1, echoCancellation: clean, noiseSuppression: clean, autoGainControl: true, ...(id ? { deviceId: { exact: id } } : {}) } });
async function stream4(id, clean, only = false) {
  const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  try { return await get(asked4(id, clean)); } catch (e) { if (only || !id || !['OverconstrainedError', 'NotFoundError'].includes(e?.name)) throw e; return get(asked4('', clean)); }      // the chosen one is not plugged in
}
/**
 * Opens the microphone. sound(piece, rate) gets what is heard, every so many milliseconds, gone() is called when it is unplugged, and pulse('dead' or 'ok') when no
 * sound at all comes, or comes again. Gives { shut, quiet, name }: let it go, let nothing in for a while, and what it is called.
 */
export async function openMic({ sound, gone, pulse = () => {}, ms = 100 }) {
  let now = null, over = false, quiet = false, plain = false, name = ''; const beat = new Pulse();
  const heard = (c, rate) => {
    if (over) return; if (quiet) { sound(c, rate); return; }
    const p = beat.feed(c, c.length / rate * 1000); sound(c, rate); if (!p || over) return;
    if (p === 'dead' && !plain) { plain = true; beat.none = 0; beat.state = ''; again(); return; } pulse(p);
  };
  const open = clean => oneMic({ ms, clean, gone: () => { if (!over) gone(); }, sound: heard });
  /** Once more without the cleaning, in case that is what swallows the sound. */
  const again = async () => { const old = now; try { const next = await open(false); if (over) { next.shut(); return; } now = next; next.quiet(quiet); old.shut(); } catch { pulse('dead'); } };
  now = await open(true); name = now.name;
  return { shut: () => { over = true; now.shut(); }, quiet: on => { quiet = on; now.quiet(on); }, get name() { return now.name || name; } };
}
async function oneMic({ sound, gone, ms, clean }) {
  let ctx = null, over = false; const stream = await stream4(chosenMic(), clean);
  const shut = () => { over = true; for (const t of stream.getTracks()) t.stop(); ctx?.close().catch(() => {}); };
  try {
    stream.getTracks()[0].addEventListener('ended', () => { if (!over) gone(); });
    const wire = async o => { ctx = new AudioContext(o); await ctx.audioWorklet.addModule('/home-voice-mic.js'); const from = ctx.createMediaStreamSource(stream), mic = new AudioWorkletNode(ctx, 'atlas-mic', { numberOfOutputs: 0, processorOptions: { ms } }); from.connect(mic); return mic; };
    let mic; try { mic = await wire({ sampleRate: RATE }); } catch { ctx?.close().catch(() => {}); mic = await wire({}); }       // some browsers take the sound only at the speed of the microphone
    const rate = ctx.sampleRate; if (ctx.state === 'suspended') await ctx.resume();
    mic.port.addEventListener('message', e => { if (!over) sound(Float32Array.from(e.data), rate); }); mic.port.start();
  } catch (e) { shut(); throw e; }
  return { shut, name: bareName(stream.getAudioTracks()[0]?.label), quiet: on => { for (const t of stream.getTracks()) t.enabled = !on; } };
}
/** "Default - Headset (1234:5678)" is the headset. */
const bareName = s => String(s ?? '').replace(/^(?:Default|Communications|Standard|Kommunikation) - /, '').replace(/\s*\([\da-f]{4}:[\da-f]{4}\)$/i, '').trim();

/**
 * All microphones of this computer, each with a bar that moves with what it hears, so that the right one is found by talking.
 * picked(id) is called with the one that was pressed. Gives { el, close }. All of them are let go by close().
 */
export function micChooser({ picked }) {
  let over = false, ctx = null, timer = 0; const open = [], list = h('ul', { class: 'mic-list' }), say = h('p', { class: 'mic-say', role: 'status', text: 'One moment...' }), el = h('div', { class: 'mic-choose', role: 'group', 'aria-label': 'Choose the microphone' }, say, list);
  const stop = s => { for (const t of s?.getTracks() ?? []) t.stop(); }, close = () => { over = true; clearInterval(timer); for (const x of open) stop(x.stream); ctx?.close().catch(() => {}); };
  (async () => {
    let first; try { first = await stream4('', true); } catch (e) { if (!over) say.textContent = micTrouble(e); return; }      // the names are told only after the person allowed it
    const all = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput' && d.deviceId !== 'communications'); let now = chosenMic(); stop(first); if (over) return;
    const main = all.find(d => d.deviceId === 'default'), rest = all.filter(d => d !== main); if (!all.some(d => d.deviceId === now)) now = ''; ctx = new AudioContext(); ctx.resume().catch(() => {});
    say.textContent = 'Say something, and press the microphone whose bar moves.';
    for (const d of [...(main ? [main] : []), ...rest]) {
      const id = d === main ? '' : d.deviceId, on = now ? now === id : d === main || (!main && d === rest[0]), bar = h('span', { class: 'mic-bar', 'aria-hidden': 'true' }, h('i')), word = h('span', { class: 'mic-word' });
      const b = h('button', { type: 'button', class: `mic-one${on ? ' on' : ''}`, 'aria-pressed': String(on), 'data-key': `mic-${id || 'default'}`, onclick: () => picked(id) }, icon(on ? 'check' : 'mic', 16), h('span', { class: 'mic-name' }, h('span', { translate: 'no', text: bareName(d.label) || 'Microphone' }), d === main ? h('span', { class: 'mic-sub', text: 'The one your computer uses' }) : null), bar, word);
      list.append(h('li', {}, b)); const x = { bar, word, talked: 0, shown: 0 }; open.push(x);
      stream4(id, true, true).then(s => { if (over) { stop(s); return; } x.stream = s; const ear = ctx.createAnalyser(); ear.fftSize = 2048; ctx.createMediaStreamSource(s).connect(ear); x.ear = ear; x.wave = new Float32Array(2048); }, () => { word.textContent = 'Cannot be opened'; });
    }
    if (!all.length) say.textContent = MIC.none;
    timer = setInterval(() => { for (const x of open) { if (!x.ear) continue; x.ear.getFloatTimeDomainData(x.wave); const l = loudness(x.wave); x.shown += (l - x.shown) * 0.5; x.bar.style.setProperty('--level', String(Math.min(1, x.shown * 9))); if (l > 0.012 && ++x.talked === 4) { x.word.textContent = 'Hears you'; x.bar.parentNode.classList.add('hears'); } } }, 60);
  })().catch(() => { if (!over) say.textContent = MIC.taken(); });
  return { el, close };
}

let open = null;                       // the one recording there may be
/**
 * One turn of talking. done: gives the sound as a WAV file, or null when nobody spoke. The microphone is let go the moment it ends.
 * It ends by finish(), by a pause after speech, after a minute, or without a result by drop().
 */
function record({ level = () => {}, patience, pulse = () => {} } = {}) {
  open?.drop();
  const chunks = [], turn = new Turn({ patience }); let mic = null, over = false, rate = RATE, ms = 0, settle;
  const done = new Promise((ok, bad) => { settle = { ok, bad }; });
  const shut = () => { over = true; if (open === me) open = null; mic?.shut(); };
  const me = { done, spoke: () => turn.spoke >= 250, finish() { if (over) return; shut(); settle.ok(ms >= 300 ? wav(turn.spoke ? raised(chunks) : chunks, rate) : null); }, drop() { if (over) return; shut(); settle.ok(null); } };
  open = me;
  openMic({ pulse: p => { me.dead = p === 'dead'; pulse(p); }, gone: () => me.finish(), sound: (c, r) => {
    if (over) return; rate = r; const l = loudness(c), each = c.length / rate * 1000; chunks.push(c); ms += each; level(l, ms);
    const said = turn.feed(l, each); if (said === 'nothing') me.drop(); else if (said === 'done' || ms >= MOST_MS) me.finish();
  } }).then(m => { mic = m; if (over) { m.shut(); return; } me.on = true; me.name = m.name; news(); }, e => { if (over) return; shut(); settle.bad(new Error(micTrouble(e))); });
  return me;
}
const base64 = b => new Promise((ok, bad) => { const r = new FileReader(); r.addEventListener('load', () => ok(String(r.result).replace(/^[^,]*,/, ''))); r.addEventListener('error', () => bad(new Error('The recording could not be read.'))); r.readAsDataURL(new Blob([b])); });
/** What was said, in words. '' when there were none. */
export const written = async (sound, signal) => (await api('/api/home-voice/hear', { method: 'POST', body: { sound: await base64(sound) }, signal, noPin: true })).text;

// ---------------- the chat box ----------------

const boxes = [];                      // every box that can be talked into
let c = null;                          // the one that is talked into now, or was last
let silent = '';                       // why the last recording had nothing in it, when that is known
let state = '', giveUp = null, starting = false;
const NOTHING = 'I heard nothing. Talk a little louder, or closer to the microphone.';

/**
 * Joins a box for words: gives back the button, and the line above the box that says what is going on.
 * input(): the box as it is now; here(): is it in sight?; place(): what it belongs to; send: the chat, for a box that may
 * send by itself (home). Every other box only gets the words, and the person sends them.
 */
export function talkBox(box, l) {
  const me = { place: () => '', ...box, trouble: null, byVoice: false, drawn: '' }, first = !boxes.length; boxes.push(me); c ??= me; wire(l);
  me.button = h('button', { type: 'button', class: 'pick-pill voice-mic', 'data-key': `${me.key}-mic` });
  me.button.addEventListener('click', () => press(me));
  me.bar = h('div', { class: 'voice-bar', hidden: true });
  if (first) {
    document.addEventListener('input', e => { for (const b of boxes) if (e.target === b.input() && !e.target.value.trim()) b.byVoice = false; });
    // Whoever leaves the screen is no longer listened to.
    document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); });
    window.addEventListener('hashchange', () => { if (!c.here()) leave(); if (location.hash !== HERE) begin = false; });
    window.addEventListener('pagehide', () => { leave(); hush(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && state && !document.querySelector('dialog[open]')) { e.preventDefault(); cancel(); } });
  }
  watchers.add(() => drawBar(me)); drawBar(me);
  return { button: me.button, bar: me.bar, /** Did a machine write some of what is in the box? */ heard: () => me.byVoice && !!me.input()?.value.trim(), sent: () => { me.byVoice = false; }, /** Words that were put away come back, with what was known about them. */ mark: on => { me.byVoice = !!on; },
    /** The box belongs to something else now: what is being said was not meant for that. */ moved: () => { if (c === me) leave(); } };
}
export function leave() { if (state) cancel(); }
function to(s) { state = s; news(); }
function cancel() { giveUp?.abort(); giveUp = null; open?.drop(); to(''); }
const say = (me, trouble) => { me.trouble = trouble; news(); };
function press(me) {
  if (c !== me) { leave(); c = me; } me.trouble = null;
  if (state === 'listen') { open?.finish(); return; }
  if (state) { cancel(); return; }
  once(me);
}
/** Is there everything it takes? If not, the line above the box says what is missing. */
function ready(me) {
  if (view?.listener && canRecord()) return true;
  say(me, !view ? { text: error || 'One moment, then press again.' } : canRecord() ? { setup: true } : { text: MIC.unable }); return false;
}
/** One turn: gives the words, '' when nothing was said, or null when it was called off. */
async function hear(me, patience, still) {
  to('listen'); hush();
  // What writes it down is loaded meanwhile. The answer says who that is, and whether it has to start first.
  api('/api/home-voice/warm', { method: 'POST', body: {}, noPin: true }).then(v => { if (v?.listener) { view = v; news(); } }, () => { /* said when the words are asked for */ });
  const rec = record({ patience, pulse: () => news(), level: (l, ms) => { me.bar.querySelector('.voice-meter')?.style.setProperty('--level', String(Math.min(1, l * 9))); const t = me.bar.querySelector('.voice-time'), s = Math.floor(ms / 1000); if (t && t.dataset.s !== String(s)) { t.dataset.s = String(s); t.textContent = `0:${String(s).padStart(2, '0')}`; } } }), sound = await rec.done; silent = rec.dead ? MIC.dead(rec.name) : '';
  if (!still()) return null; if (!sound) return '';
  to('write'); const stop = giveUp = new AbortController();
  try { const words = await written(sound, stop.signal); return still() ? words : null; } catch (e) { if (!still() || stop.signal.aborted) return null; throw e; }
}
async function once(me) {
  if (starting || !ready(me)) return; starting = true;
  const mine = me.turn = {}, where = me.place(), still = () => c === me && me.turn === mine && me.place() === where && (state === 'listen' || state === 'write');
  try {
    const words = await hear(me, 8000, still); if (words === null) return;
    to(''); if (!words) { say(me, { text: silent || NOTHING, link: true }); return; }
    const empty = !me.input().value.trim(); put(me, words);
    if (me.send && set().alone && empty) await me.send(); else me.input().focus();
  } catch (e) { if (c === me && me.turn === mine) { me.trouble = { text: e.message }; to(''); } } finally { starting = false; }
}
function put(me, words) { const box = me.input(), had = box.value.trimEnd(); box.value = had ? `${had} ${words}` : words; me.byVoice = true; box.dispatchEvent(new Event('input', { bubbles: true })); box.setSelectionRange(box.value.length, box.value.length); }

/** Does the microphone only write in the box, for the person to read and send? Kept for this browser. Else it begins a conversation. */
const WRITES = 'atlas.mic.writes';
export const onlyWrites = () => window.atlasKeep.get(WRITES) === '1';

/** The way to the live conversation from another screen: it begins by itself there. */
let begin = false;
export const mayBegin = () => { const b = begin; begin = false; return b; };
function startTalk() { begin = true; if (location.hash === HERE) news(); else location.hash = HERE; }

// ---------------- Atlas's own speech to text ----------------

/** The two helpers of Atlas on the processor: one that writes down speech, and one that speaks. */
const change = async (path, opts) => { const v = await api('/api/home-voice/' + path, { method: 'POST', body: {}, ...opts }); asked++; view = v; news(); };
export const getEars = () => change('get', { pinFor: 'download speech to text' });
export const getVoice = () => change('talker/get', { pinFor: 'download the voices of Atlas' });
export const stopEars = () => change('get/stop', { noPin: true }), stopVoice = () => change('talker/stop', { noPin: true });
const getOwn = btn => act(btn, getEars), stopOwn = btn => act(btn, stopEars);
export const far = o => (o.doing === 'download' ? `Downloading speech to text: ${o.percent ?? 0}% of ${bytes(o.bytes)}` : o.doing === 'unpack' ? `Unpacking speech to text: ${o.percent ?? 0}%. This takes a minute or two.` : 'Checking the download...');
export const farVoice = o => (o.doing === 'download' ? `Downloading the voices: ${o.percent ?? 0}% of ${bytes(o.bytes)}` : o.doing === 'unpack' ? `Unpacking the voices: ${o.percent ?? 0}%` : 'Checking the download...');
/** The line above the box while there is nothing yet that writes down speech. */
function missing(btn) {
  const o = view?.own, link = h('a', { href: SETUP, 'data-key': 'voice-setup', text: 'Set up voice' });
  if (view?.listener) return ['check', 'Speech to text is ready. Press the microphone and talk.'];
  if (o?.doing) return ['download', far(o), btn('voice-get-stop', 'Stop', e => stopOwn(e.currentTarget))];
  if (o?.possible && view.mayGet) return [o.problem ? 'warn' : 'info', o.problem || `Atlas can write down what you say, on this PC. That needs one download of ${bytes(o.bytes)}.`, btn('voice-get', 'Download', e => getOwn(e.currentTarget)), link];
  return ['warn', 'To write down what you say, Atlas needs a model that hears speech. There is none on this PC yet.', link];
}
/** A model on the graphics card may have to start first, and another one goes to rest for it. */
const writing = () => { const m = view?.listener; return m && !m.processor && m.resting ? `Starting ${m.name} on the graphics card. If there is no room beside it, the model that was loaded rests until your next request.` : 'Writing down what you said...'; };

function drawBar(me) {
  const mine = c === me, now = mine ? state : '', on = now === 'listen', auto = !!me.send && !state && reading(), t = me.trouble, key = JSON.stringify([onlyWrites(), now, auto, t, on && !!open?.on, now === 'write' && writing(), t?.setup && [view?.own, view?.mayGet, !!view?.listener]]); if (key === me.drawn) return; me.drawn = key;
  me.button.hidden = !onlyWrites() && !now; me.button.classList.toggle('on', on); me.button.setAttribute('aria-pressed', on ? 'true' : 'false');
  const name = on ? 'Stop and write it down' : now ? 'Cancel' : 'Talk'; me.button.title = name;
  swap(me.button, icon(now ? 'stop' : 'mic', 18), h('span', { class: 'sr-only', text: name }));
  const btn = (k, words, fn) => h('button', { type: 'button', class: 'btn small', 'data-key': k, onclick: fn }, h('span', { text: words })), meter = h('span', { class: 'voice-meter', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i'));
  me.bar.hidden = !(now || auto || t);
  if (on) swap(me.bar, h('span', { class: 'voice-dot', 'aria-hidden': 'true' }), h('span', { class: 'voice-words', role: 'status', text: open?.on ? 'Listening. Press the button again when you are done.' : 'One moment, then talk...' }), h('span', { class: 'voice-time', 'aria-hidden': 'true' }), meter, btn('voice-cancel', 'Cancel', cancel));
  else if (now === 'write') swap(me.bar, h('span', { class: 'voice-words working', role: 'status', text: writing() }), btn('voice-cancel', 'Cancel', cancel));
  else if (auto) swap(me.bar, icon('speaker', 18), h('span', { class: 'voice-words', role: 'status', text: 'Reading aloud' }), btn('voice-hush', 'Stop reading', hush));
  else if (t) { const [ico, words, ...more] = t.setup ? missing(btn) : ['warn', t.text, t.link ? h('a', { href: SETUP, 'data-key': 'voice-setup', text: 'Set up voice' }) : null]; swap(me.bar, icon(ico, 18), h('span', { class: 'voice-words', role: t.setup ? 'status' : 'alert', text: words }), more, h('button', { type: 'button', class: 'home-file-off', 'aria-label': 'Close', title: 'Close', 'data-key': 'voice-close', onclick: () => say(me, null) }, icon('cross', 14))); }
  else swap(me.bar);
}

// ---------------- what comes in by itself ----------------

function wire(l) {
  if (live) return; live = l; load();
  let seen = '';
  live.on('state', st => { const k = JSON.stringify([(st.brains || []).map(b => [b.id, b.name, b.caps?.hears]), (st.downloads || []).map(x => [x.id, x.state])]); if (k !== seen) { seen = k; load(); } });
  live.on('speech', o => { if (!view) return; const was = view.own?.doing; view = { ...view, own: o }; news(); if (was && !o.doing) { load(); if (o.installed && !talk.sees()) toast('Speech to text is ready.'); } });
  live.on('talker', o => { if (!view) return; const was = view.talker?.doing; view = { ...view, talker: o }; news(); if (was && !o.doing) { load(); if (o.installed && !talk.sees()) toast('The voice of Atlas is ready.'); } });
  live.on('connection', on => { if (on) load(); else leave(); });
  live.on('home', e => { const t = e.line; if (t?.from === 'atlas' && t.text && set().aloud && !t.live && !talk.on(true)) byItself('line-' + t.id, t.text); });
  live.on('reminder', r => {
    // One that was made in the Home chat is said there too, as a line of the chat.
    if (!set().reminders || (set().aloud && r.space === HOME) || !(r.forId ? r.forId === 'room' || r.forId === 'owner' : !r.userId || r.userId === 'owner')) return;
    const key = `rem-${r.id}:${r.dueAt}:${r.early ? 1 : 0}`, text = `${r.kind === 'ask' ? '' : 'Reminder: '}${r.text}\n${r.answer ?? ''}`;
    // The conversation says it itself, and takes it before another window does.
    if (talk.on()) { api('/api/home-voice/turn', { method: 'POST', body: { id: key }, noPin: true }).catch(() => {}); talk.note(pieces(speakable(text))); return; }
    setTimeout(() => byItself(key, text), 400);
  });
  synth?.addEventListener?.('voiceschanged', news); offered();
}

// ---------------- the panel ----------------

const SPEED = { 0.8: 'Slow', 1: 'Normal', 1.2: 'Quicker', 1.5: 'Fast' };
const SAMPLE = 'Hello. This is how I sound when I read an answer to you.';
let root = null, body = null, mic = null, tried = null, shown = '';

function addVoices() {
  const p = `${navigator.userAgentData?.platform ?? ''} ${navigator.platform} ${navigator.userAgent}`;
  return /Win/i.test(p) ? 'Open the Settings of Windows, then "Time & language" and "Speech", and add a voice there. Then open Atlas again.' : /Mac/i.test(p) ? 'Open the System Settings, then "Accessibility" and "Spoken Content", and add a voice there. Then open Atlas again.' : 'On Linux, install "speech-dispatcher" and "espeak-ng" with your package manager, then open the browser again.';
}
function tick(key, words, sub, off = false) {
  const box = h('input', { type: 'checkbox', id: 'voice-' + key, 'data-key': 'voice-' + key, checked: set()[key], disabled: off });
  box.addEventListener('change', async () => { const on = box.checked; await act(box, () => save({ [key]: on })); shown = ''; news(); });
  return h('label', { class: 'check-line', for: box.id }, box, h('span', {}, words, sub ? h('span', { class: 'check-sub', text: sub }) : null));
}
function choice(key, words, options, value, pick) {
  const s = h('select', { id: 'voice-' + key, 'data-key': 'voice-' + key }, options.map(([v, t]) => h('option', { value: v, selected: v === value, text: t })));
  s.addEventListener('change', async () => { await act(s, () => save({ [key]: pick ? pick(s.value) : s.value })); shown = ''; news(); });
  return h('div', { class: 'field' }, h('label', { for: s.id, text: words }), s);
}
let list = null;                       // the list of voices here
function hearing() {
  const l = voices(), away = offered().length - l.length, get = ownSpeech();
  const ticks = [tick('aloud', 'Read answers aloud', 'Those in the Home chat, as soon as they are there.'), tick('reminders', 'Read reminders aloud', 'When they are due, while Atlas is open in a window.')];
  const remote = l.length && away ? h('p', { class: 'hint', text: 'Only voices of this computer are listed. The others of this browser would send your answers over the internet.' }) : null;
  if (view.talker?.installed || l.length) { list ??= voiceChooser(); list.draw(); return [ticks, choice('speed', 'Speed', (view.speeds || [1]).map(x => [String(x), SPEED[x] ?? String(x)]), String(set().speed), Number), h('h3', { class: 'voice-head', text: 'The voice' }), list.el, get, remote]; }
  if (get) return [ticks, get];
  return [h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `This browser offers no voice of this computer, so Atlas cannot read aloud here. ${addVoices()}` })),
    away ? h('p', { class: 'hint', text: 'It does offer voices that work over the internet. They would send your answers away, so Atlas does not use them.' }) : null,
    set().aloud || set().reminders ? [tick('aloud', 'Read answers aloud'), tick('reminders', 'Read reminders aloud')] : null];
}
async function tryMic() {
  pickOff();
  if (state) cancel(); if (tried?.now) { if (tried.now === 'listen') open?.finish(); return; }
  if (!view?.listener || !canRecord()) { news(); return; }
  hush(); const mine = tried = { now: 'listen' }; news();
  try { const rec = record({ patience: 8000 }), sound = await rec.done; if (tried !== mine) return; if (!sound) { tried = { bad: rec.dead ? MIC.dead(rec.name) : NOTHING }; } else { mine.now = 'write'; news(); const text = await written(sound); if (tried !== mine) return; tried = text ? { text } : { bad: NOTHING }; } }
  catch (e) { if (tried === mine) tried = { bad: e.message }; }
  mic = await micState(); news();
}
/** The voice of Atlas in the panel: getting it, how far that is, and taking it away again. */
function ownSpeech() {
  const o = view.talker; if (!o?.possible) return null;
  const btn = (k, ico, words, fn, cls = 'btn') => { const b = h('button', { type: 'button', class: cls, 'data-key': k }, icon(ico, 16), h('span', { text: words })); b.addEventListener('click', () => act(b, fn)); return b; };
  if (o.doing) return h('div', { class: 'voice-own' }, h('p', { role: 'status', text: farVoice(o) }), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: `width:${o.percent ?? 100}%` })), btn('voice-talker-stop', 'stop', 'Stop', stopVoice, 'btn small'));
  if (o.installed) return h('p', { class: 'hint voice-own' }, `The ${o.speakers?.length ?? 54} voices of Atlas (${o.name}, ${o.licence}) work on the processor of this PC and speak English. They are open source, and free to use for anything. `, h('button', { type: 'button', class: 'linkish', 'data-key': 'voice-talker-off', onclick: async e => { const b = e.currentTarget; if (await confirmBox('Remove the voices of Atlas?', ['A live conversation then needs a voice of this computer, or you download these again.'], 'Remove it', false)) await act(b, () => change('talker/remove', { pinFor: 'remove the voices of Atlas' })); } }, 'Remove it'));
  return h('div', { class: 'voice-own' }, h('p', { class: 'home-p', text: `Atlas has ${o.speakers?.length ?? 54} voices of its own to choose from. They work on the processor of this PC, and your answers stay here.` }),
    o.problem ? h('p', { class: 'note bad', role: 'alert', text: o.problem }) : null,
    view.mayGet ? btn('voice-talker-get', 'download', `Download the voices (${bytes(o.bytes)})`, () => getVoice()) : h('p', { class: 'hint' }, 'Downloads are turned off. ', h('a', { href: '#/settings/downloads', 'data-key': 'voice-net-2', text: 'See the setting' })),
    h('p', { class: 'hint', text: `Once, from GitHub. It is ${o.name} (${o.licence}): open source, and free to use for anything. It speaks English. Answers in another language are read by a voice of this computer.` }));
}
/** Atlas's own speech to text in the panel: getting it, how far that is, and taking it away again. */
function own() {
  const o = view.own, busy = !!o?.doing, l = view.listener; if (!o?.possible) return null;
  const btn = (k, ico, words, fn, cls = 'btn') => { const b = h('button', { type: 'button', class: cls, 'data-key': k }, icon(ico, 16), h('span', { text: words })); b.addEventListener('click', () => fn(b)); return b; };
  if (busy) return h('div', { class: 'voice-own' }, h('p', { role: 'status', text: far(o) }), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: `width:${o.percent ?? 100}%` })), btn('voice-own-stop', 'stop', 'Stop', stopOwn, 'btn small'));
  if (o.installed) return h('p', { class: 'hint' }, `Speech to text of Atlas (${o.name}, ${o.licence}) understands 25 languages of Europe. `, h('button', { type: 'button', class: 'linkish', 'data-key': 'voice-own-off', onclick: async e => { const b = e.currentTarget; if (await confirmBox('Remove speech to text?', ['The microphone stops working until you download it again, unless another model on this PC hears speech.'], 'Remove it', false)) await act(b, async () => { const v = await api('/api/home-voice/get/remove', { method: 'POST', body: {}, pinFor: 'remove speech to text' }); asked++; view = v; news(); }); } }, 'Remove it'));
  return h('div', { class: 'voice-own' }, h('p', { class: 'home-p', text: l ? 'Atlas also has speech to text of its own. It works on the processor, so the model you work with can stay on the graphics card.' : 'Atlas can write down what you say, in the Home chat and in the Workspace. It works on the processor, so the model you work with stays on the graphics card. Everything stays on this PC.' }),
    o.problem ? h('p', { class: 'note bad', role: 'alert', text: o.problem }) : null,
    view.mayGet ? btn('voice-own-get', 'download', `Download speech to text (${bytes(o.bytes)})`, getOwn, l ? 'btn' : 'btn primary') : h('p', { class: 'hint' }, 'Downloads are turned off. ', h('a', { href: '#/settings/downloads', 'data-key': 'voice-net', text: 'See the setting' })),
    h('p', { class: 'hint', text: `Once, from GitHub. It is ${o.name} (${o.licence}) and understands 25 languages of Europe. While you talk it needs about 1 GB of ordinary memory.` }));
}
let picking = null;                    // the list of microphones, while it is open here
const pickOff = () => { picking?.close(); picking = null; };
function writes() {
  const box = h('input', { type: 'checkbox', id: 'voice-writes', 'data-key': 'voice-writes', checked: onlyWrites() }); box.addEventListener('change', () => { if (box.checked) window.atlasKeep.set(WRITES, '1'); else window.atlasKeep.remove(WRITES); news(); });
  return h('label', { class: 'check-line', for: box.id }, box, h('span', {}, 'The microphone only writes down what I say', h('span', { class: 'check-sub', text: 'Your words then wait in the box, and you send them yourself. Off: the microphone begins a live conversation.' })));
}
function talking() {
  const l = view.listener, many = view.models.length > 1, doing = tried?.now;
  return [mic ? h('p', { class: mic.ok ? 'voice-line' : 'note warn' }, icon(mic.ok ? 'mic' : 'warn', 18), h('span', { text: mic.text })) : null,
    l ? [many ? choice('brain', 'Which model listens?', [['', `Chosen by Atlas (${l.name})`], ...view.models.map(m => [m.id, m.name])], view.models.some(m => m.id === set().brain) ? set().brain : '') : h('p', { class: 'voice-line' }, icon('check', 18), h('span', {}, h('strong', { translate: 'no', text: l.name }), ' ', l.processor ? 'writes down what you say. It works on the processor, so the graphics card stays free.' : 'writes down what you say. It takes its turn on the graphics card, like any other work.')),
      choice('patience', 'How long Atlas waits when you pause', [['quick', 'Short: it answers quickly'], ['normal', 'Normal'], ['patient', 'Long: take your time']], set().patience ?? 'normal'),
      writes(), onlyWrites() ? tick('alone', 'Send by itself when I stop talking', 'In the Home chat. Off: your words wait in the box until you have checked and sent them. In the Workspace they always do.') : null,
      picking ? picking.el : h('div', { class: 'mic-now' }, h('button', { type: 'button', class: 'btn', 'data-key': 'voice-mic-pick', onclick: () => { if (tried?.now) { tried = null; open?.drop(); } hush(); picking = micChooser({ picked: id => { chooseMic(id); pickOff(); news(); } }); news(); } }, icon('mic', 17), h('span', { text: 'Choose the microphone' }))),
      h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'btn', 'data-key': 'voice-mic-try', disabled: doing === 'write', onclick: tryMic }, icon(doing ? 'stop' : 'mic', 17), h('span', { text: doing === 'listen' ? 'Stop' : 'Try the microphone' })),
        h('button', { type: 'button', class: 'btn', 'data-key': 'voice-go-live', onclick: () => { tried = null; open?.drop(); pickOff(); startTalk(); } }, icon('live', 17), h('span', { text: 'Live conversation' }))),
      tried ? h('p', { class: tried.bad ? 'note warn' : 'voice-got', role: 'status' }, doing === 'listen' ? 'Say something, for example: what is on tomorrow?' : doing ? 'Writing down what you said...' : tried.bad ?? [h('span', { class: 'row-sub', text: 'I heard:' }), ' ', h('span', { dir: 'auto', translate: 'no', text: tried.text })]) : null]
      : view.own?.possible ? null : [h('p', { class: 'home-p', text: 'To write down what you say, Atlas needs a model that hears speech. Everything stays on this PC.' }),
        view.offers.length ? h('ul', { class: 'home-list voice-offers' }, view.offers.map(o => { const b = h('button', { type: 'button', class: 'btn small', 'data-key': 'voice-get-' + o.id, disabled: !view.canFetch || o.under }, icon('download', 15), h('span', { text: o.under ? 'Downloading' : 'Download' }));
          b.addEventListener('click', () => act(b, async () => { await api('/api/catalog/download', { method: 'POST', body: { id: o.id, file: o.file }, pinFor: `download the model ${o.name}` }); toast(`Downloading ${o.name}. You can keep using Atlas meanwhile.`); await load(); }));
          return h('li', {}, h('span', { class: 'strong', translate: 'no', text: o.name }), b, h('span', { class: 'row-sub', text: `${bytes(o.bytes)}. ${o.only ? 'It only writes down speech, on the processor.' : 'It also answers questions and sees pictures.'}` })); }))
          : h('p', { class: 'hint', text: 'None in the list suits this PC as it is now.' }),
        view.canFetch ? null : h('p', { class: 'hint' }, 'Downloads are turned off. ', h('a', { href: '#/settings/downloads', 'data-key': 'voice-net', text: 'See the setting' })),
        h('p', { class: 'hint' }, view.small ? 'Any model that says "Hears speech" on the Models screen will do. ' : 'Any model that says "Hears speech" on the Models screen will do. Press "Refresh" there to look for a small one made only for this, such as Qwen3 ASR 0.6B. ', h('a', { href: '#/models', 'data-key': 'voice-models', text: 'Open Models' }))],
    own()];
}
function drawPanel() {
  if (picking && !view?.listener) pickOff();
  if (!root?.isConnected || !root.offsetParent) return;
  if (!view) { swap(body, error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'One moment...' })); return; }
  const key = JSON.stringify([view, mic, tried, reading('try'), onlyWrites(), chosenMic(), !!picking, voices().map(v => v.voiceURI), offered().length]); if (key === shown) return; shown = key;
  swap(body, h('div', { class: 'ck-two' }, h('div', {}, h('h3', { text: 'Hearing answers' }), hearing()), h('div', {}, h('h3', { text: 'Talking to Atlas' }), talking())),
    h('p', { class: 'hint voice-kept', text: 'Your voice is written down by a model on this PC. The sound is not saved and not sent anywhere. A spoken yes never answers a question Atlas asks you: use the buttons for that.' }));
}

/** One panel of the Abilities tab. */
export const panel = {
  init(l) {
    wire(l); body = h('div');
    root = h('section', { class: 'panel', id: 'home-voice', 'aria-labelledby': 'voice-title' }, h('div', { class: 'panel-head' }, h('h2', { id: 'voice-title', text: 'Voice' })),
      h('p', { class: 'home-p', text: 'Talk to Atlas with a microphone, here and in the Workspace, and hear the answers of your assistant.' }), body);
    watchers.add(drawPanel); window.addEventListener('hashchange', () => { if (location.hash === SETUP) return; if (tried?.now) { tried = null; open?.drop(); } pickOff(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && picking) { pickOff(); news(); } });
    return root;
  },
  show() { shown = ''; load(); micState().then(m => { mic = m; news(); }); },
};
