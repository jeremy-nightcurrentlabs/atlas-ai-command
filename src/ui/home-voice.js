// Talking to the home assistant: the microphone in the chat box, answers read aloud, and the panel "Voice". A whole conversation by voice is
// in home-live.js, and uses the microphone and the voices of this file.
//
// Nothing here uses the browser's own speech recognition, because browsers send the sound to their makers. The recording goes to the
// core, where a model on this PC writes it down. Things are read aloud by the voice of Atlas, which works on this PC too, or by a voice of
// this computer: a browser may offer others, and those send the text away.
import { h, swap, api, act, toast, bytes, confirmBox } from './util.js';
import { icon } from './icons.js';
import { inWords, locale } from './words.js';
import { loudness, pieces, RATE, speakable, Turn, wav } from './home-voice-say.js';
import { Mouth } from './home-live-voice.js';

const MOST_MS = 60_000, HERE = '#/home', SETUP = '#/home/abilities', HOME = 'home:pc';
let live = null, view = null, error = '', asked = 0;
const watchers = new Set();
export const watch = f => { watchers.add(f); };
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
/** The voice of Atlas itself is on this PC. It is taken before any voice of the computer. */
export const ownVoice = () => !!view?.talker?.installed;
const canRead = () => ownVoice() || voices().length > 0;
let line = [], now = null;             // what waits to be read, and what is read at this moment: { key, parts }
let mouth = null, talk = null;         // what Atlas's voice plays here; and the live conversation, while there is one
export const joinTalk = t => { talk = t; };
export const reading = key => !!now && (key === undefined || now.key === key || line.some(x => x.key === key));
export function hush() { line = []; if (now) { now = null; synth?.cancel(); mouth?.close(); mouth = null; } news(); }
/** Puts something at the end of the line. Two things are never read at once. False: there is nothing to read, or nothing to read it with. */
function read(key, text) {
  const parts = pieces(speakable(text)); if (!parts.length || !(ownVoice() || voice())) return false;
  line.push({ key, parts }); if (!now) next(); return true;
}
function next() { mouth?.close(); mouth = null; now = line.shift() ?? null; news(); if (now) { if (ownVoice()) byAtlas(now); else part(now, 0); } }
function byAtlas(job) {
  let left = job.parts.length; mouth = new Mouth({ voice, rate: () => set().speed, lang: locale, ends: () => { if (!--left && now === job) next(); }, mute: (text, why) => { if (now !== job) return; hush(); toast(why?.message || 'This could not be read aloud.', true); } });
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
  b.addEventListener('click', () => { if (reading(key)) { hush(); return; } if (talk?.on()) { toast('End the live conversation first.'); return; } hush(); if (!read(key, t.text)) toast('There is nothing in this answer to read aloud.'); });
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
export const MIC = {
  unable: 'This window cannot use a microphone. Open Atlas on the PC it runs on, in the app or in a browser of today.',
  blocked: () => (inApp() ? 'Your computer does not let Atlas use the microphone. Allow it in the privacy settings of your computer, then open Atlas again.' : 'The microphone is blocked for this page. Press the sign at the start of the address bar, allow the microphone, and load the page again.'),
  none: 'No microphone was found. Plug one in, or turn it on in the sound settings of your computer.',
  taken: 'The microphone could not be opened. Another program may be using it.',
};
export const micTrouble = e => (e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? MIC.blocked() : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? MIC.none : MIC.taken);
/** How the microphone stands, without asking for it. */
async function micState() {
  if (!canRecord()) return { ok: false, text: MIC.unable };
  let may = ''; try { may = (await navigator.permissions.query({ name: 'microphone' })).state; } catch { /* this browser does not say */ }
  if (may === 'denied') return { ok: false, text: MIC.blocked() };
  try { if (!(await navigator.mediaDevices.enumerateDevices()).some(x => x.kind === 'audioinput')) return { ok: false, text: MIC.none }; } catch { /* found out when it is used */ }
  return { ok: true, text: may === 'granted' || inApp() ? 'The microphone is ready. It is on only while you see that Atlas listens.' : 'Your browser asks you for the microphone the first time you talk.' };
}

/** Opens the microphone. sound(piece, rate) gets what is heard, every so many milliseconds, and gone() is called when it is unplugged. Gives { shut, quiet }: let it go, and let nothing in for a while. */
export async function openMic({ sound, gone, ms = 100 }) {
  let ctx = null, over = false; const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const shut = () => { over = true; for (const t of stream.getTracks()) t.stop(); ctx?.close().catch(() => {}); };
  try {
    stream.getTracks()[0].addEventListener('ended', () => { if (!over) gone(); });
    const wire = async o => { ctx = new AudioContext(o); await ctx.audioWorklet.addModule('/home-voice-mic.js'); const from = ctx.createMediaStreamSource(stream), mic = new AudioWorkletNode(ctx, 'atlas-mic', { numberOfOutputs: 0, processorOptions: { ms } }); from.connect(mic); return mic; };
    let mic; try { mic = await wire({ sampleRate: RATE }); } catch { ctx?.close().catch(() => {}); mic = await wire({}); }       // some browsers take the sound only at the speed of the microphone
    const rate = ctx.sampleRate; if (ctx.state === 'suspended') await ctx.resume();
    mic.port.addEventListener('message', e => { if (!over) sound(Float32Array.from(e.data), rate); }); mic.port.start();
  } catch (e) { shut(); throw e; }
  return { shut, quiet: on => { for (const t of stream.getTracks()) t.enabled = !on; } };
}

let open = null;                       // the one recording there may be
/**
 * One turn of talking. done: gives the sound as a WAV file, or null when nobody spoke. The microphone is let go the moment it ends.
 * It ends by finish(), by a pause after speech, after a minute, or without a result by drop().
 */
function record({ level = () => {}, patience } = {}) {
  open?.drop();
  const chunks = [], turn = new Turn({ patience }); let mic = null, over = false, rate = RATE, ms = 0, settle;
  const done = new Promise((ok, bad) => { settle = { ok, bad }; });
  const shut = () => { over = true; if (open === me) open = null; mic?.shut(); };
  const me = { done, spoke: () => turn.spoke >= 250, finish() { if (over) return; shut(); settle.ok(ms >= 300 ? wav(chunks, rate) : null); }, drop() { if (over) return; shut(); settle.ok(null); } };
  open = me;
  openMic({ gone: () => me.finish(), sound: (c, r) => {
    if (over) return; rate = r; const l = loudness(c), each = c.length / rate * 1000; chunks.push(c); ms += each; level(l, ms);
    const said = turn.feed(l, each); if (said === 'nothing') me.drop(); else if (said === 'done' || ms >= MOST_MS) me.finish();
  } }).then(m => { mic = m; if (over) { m.shut(); return; } me.on = true; news(); }, e => { if (over) return; shut(); settle.bad(new Error(micTrouble(e))); });
  return me;
}
const base64 = b => new Promise((ok, bad) => { const r = new FileReader(); r.addEventListener('load', () => ok(String(r.result).replace(/^[^,]*,/, ''))); r.addEventListener('error', () => bad(new Error('The recording could not be read.'))); r.readAsDataURL(new Blob([b])); });
/** What was said, in words. '' when there were none. */
export const written = async (sound, signal) => (await api('/api/home-voice/hear', { method: 'POST', body: { sound: await base64(sound) }, signal, noPin: true })).text;

// ---------------- the chat box ----------------

const boxes = [];                      // every box that can be talked into
let c = null;                          // the one that is talked into now, or was last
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
  const sound = await record({ patience, level: (l, ms) => { me.bar.querySelector('.voice-meter')?.style.setProperty('--level', String(Math.min(1, l * 9))); const t = me.bar.querySelector('.voice-time'), s = Math.floor(ms / 1000); if (t && t.dataset.s !== String(s)) { t.dataset.s = String(s); t.textContent = `0:${String(s).padStart(2, '0')}`; } } }).done;
  if (!still()) return null; if (!sound) return '';
  to('write'); const stop = giveUp = new AbortController();
  try { const words = await written(sound, stop.signal); return still() ? words : null; } catch (e) { if (!still() || stop.signal.aborted) return null; throw e; }
}
async function once(me) {
  if (starting || !ready(me)) return; starting = true;
  const mine = me.turn = {}, where = me.place(), still = () => c === me && me.turn === mine && me.place() === where && (state === 'listen' || state === 'write');
  try {
    const words = await hear(me, 8000, still); if (words === null) return;
    to(''); if (!words) { say(me, { text: NOTHING }); return; }
    const empty = !me.input().value.trim(); put(me, words);
    if (me.send && set().alone && empty) await me.send(); else me.input().focus();
  } catch (e) { if (c === me && me.turn === mine) { me.trouble = { text: e.message }; to(''); } } finally { starting = false; }
}
function put(me, words) { const box = me.input(), had = box.value.trimEnd(); box.value = had ? `${had} ${words}` : words; me.byVoice = true; box.dispatchEvent(new Event('input', { bubbles: true })); box.setSelectionRange(box.value.length, box.value.length); }

/** The way to the live conversation from another screen: it begins by itself there. */
let begin = false;
export const mayBegin = () => { const b = begin; begin = false; return b; };
function startTalk() { begin = true; if (location.hash === HERE) news(); else location.hash = HERE; }

// ---------------- Atlas's own speech to text ----------------

/** The two helpers of Atlas on the processor: one that writes down speech, and one that speaks. */
const change = async (path, opts) => { const v = await api('/api/home-voice/' + path, { method: 'POST', body: {}, ...opts }); asked++; view = v; news(); };
export const getEars = () => change('get', { pinFor: 'download speech to text' });
/** Shown here and not in a window of its own: the app would hand that to a browser, which is not signed in. */
function wholeLicence() {
  const text = h('pre', { class: 'voice-licence', translate: 'no', tabindex: '0' }), box = h('details', {}, h('summary', { 'data-key': 'voice-licence', text: 'Read the whole licence' }), text);
  box.addEventListener('toggle', async () => { if (!box.open || text.textContent) return; try { const r = await fetch('/licences/supertonic-3.txt', { credentials: 'same-origin' }); if (!r.ok) throw new Error(String(r.status)); text.textContent = await r.text(); } catch { box.open = false; toast('Atlas is not answering. Is it still running?', true); } });
  return box;
}
/** The licence of the voice asks that everybody who uses it agrees to its rules, and is given the whole text. */
export const agreeToVoice = () => confirmBox('The rules of this voice', [
  'This voice is Supertonic 3 by Supertone Inc. It is free, also for a business, under the OpenRAIL-M licence. Everybody who uses it has to keep to the rules of that licence.',
  'For example, do not use it to break the law, to deceive or harass people, to pass it off as a real person who did not agree, for medical advice, or for decisions about the rights of somebody. When others hear it, tell them that a computer speaks.',
  wholeLicence()], 'Agree and download', false);
export const getVoice = async (agreed = false) => { if (agreed || await agreeToVoice()) await change('talker/get', { body: { agreed: true }, pinFor: 'download the voice of Atlas' }); };
export const stopEars = () => change('get/stop', { noPin: true }), stopVoice = () => change('talker/stop', { noPin: true });
const getOwn = btn => act(btn, getEars), stopOwn = btn => act(btn, stopEars);
export const far = o => (o.doing === 'download' ? `Downloading speech to text: ${o.percent ?? 0}% of ${bytes(o.bytes)}` : o.doing === 'unpack' ? `Unpacking speech to text: ${o.percent ?? 0}%. This takes a minute or two.` : 'Checking the download...');
export const farVoice = o => (o.doing === 'download' ? `Downloading the voice: ${o.percent ?? 0}% of ${bytes(o.bytes)}` : o.doing === 'unpack' ? `Unpacking the voice: ${o.percent ?? 0}%` : 'Checking the download...');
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
  const mine = c === me, now = mine ? state : '', on = now === 'listen', auto = !!me.send && !state && reading(), t = me.trouble, key = JSON.stringify([now, auto, t, on && !!open?.on, now === 'write' && writing(), t?.setup && [view?.own, view?.mayGet, !!view?.listener]]); if (key === me.drawn) return; me.drawn = key;
  me.button.classList.toggle('on', on); me.button.setAttribute('aria-pressed', on ? 'true' : 'false');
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
  live.on('speech', o => { if (!view) return; const was = view.own?.doing; view = { ...view, own: o }; news(); if (was && !o.doing) { load(); if (o.installed && !(talk?.sees?.())) toast('Speech to text is ready.'); } });
  live.on('talker', o => { if (!view) return; const was = view.talker?.doing; view = { ...view, talker: o }; news(); if (was && !o.doing) { load(); if (o.installed && !talk?.sees?.()) toast('The voice of Atlas is ready.'); } });
  live.on('connection', on => { if (on) load(); else leave(); });
  live.on('home', e => { const t = e.line; if (t?.from === 'atlas' && t.text && set().aloud && !t.live && !talk?.on(true)) byItself('line-' + t.id, t.text); });
  live.on('reminder', r => {
    // One that was made in the Home chat is said there too, as a line of the chat.
    if (!set().reminders || (set().aloud && r.space === HOME) || !(r.forId ? r.forId === 'room' || r.forId === 'owner' : !r.userId || r.userId === 'owner')) return;
    const key = `rem-${r.id}:${r.dueAt}:${r.early ? 1 : 0}`, text = `${r.kind === 'ask' ? '' : 'Reminder: '}${r.text}\n${r.answer ?? ''}`;
    // The conversation says it itself, and takes it before another window does.
    if (talk?.on()) { api('/api/home-voice/turn', { method: 'POST', body: { id: key }, noPin: true }).catch(() => {}); talk.note(pieces(speakable(text))); return; }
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
function hearing() {
  const l = voices(), away = offered().length - l.length, on = reading('try');
  const pace = () => choice('speed', 'Speed', (view.speeds || [1]).map(x => [String(x), SPEED[x] ?? String(x)]), String(set().speed), Number), ticks = () => [tick('aloud', 'Read answers aloud', 'Those in the Home chat, as soon as they are there.'), tick('reminders', 'Read reminders aloud', 'When they are due, while Atlas is open in a window.')];
  const tryIt = () => h('button', { type: 'button', class: 'btn', 'data-key': 'voice-try', onclick: () => { const was = reading('try'); hush(); if (!was) read('try', inWords(SAMPLE)); } }, icon(on ? 'stop' : 'speaker', 17), h('span', { text: on ? 'Stop' : 'Try it' }));
  if (ownVoice()) return [ticks(), h('div', { class: 'ck-fields' }, choice('speaker', 'Voice', (view.talker.speakers ?? []).map(x => [String(x.id), x.name]), String(set().speaker ?? 0), Number), pace()), tryIt(), ownSpeech()];
  const get = ownSpeech();
  if (!l.length && get) return [ticks(), get];
  if (!l.length) return [h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `This browser offers no voice of this computer, so Atlas cannot read aloud here. ${addVoices()}` })),
    away ? h('p', { class: 'hint', text: 'It does offer voices that work over the internet. They would send your answers away, so Atlas does not use them.' }) : null,
    set().aloud || set().reminders ? [tick('aloud', 'Read answers aloud'), tick('reminders', 'Read reminders aloud')] : null];
  const byName = [...l].sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name)), chosen = l.some(v => v.voiceURI === set().voice) ? set().voice : '';
  return [ticks(),
    h('div', { class: 'ck-fields' }, choice('voice', 'Voice', [['', `Chosen by Atlas (${voice()?.name ?? ''})`], ...byName.map(v => [v.voiceURI, `${v.name} (${v.lang})`])], chosen), pace()),
    tryIt(), get,
    away ? h('p', { class: 'hint', text: 'Only voices of this computer are listed. The others of this browser would send your answers over the internet.' }) : null];
}
async function tryMic() {
  if (state) cancel(); if (tried?.now) { if (tried.now === 'listen') open?.finish(); return; }
  if (!view?.listener || !canRecord()) { news(); return; }
  hush(); const mine = tried = { now: 'listen' }; news();
  try { const sound = await record({ patience: 8000 }).done; if (tried !== mine) return; if (!sound) { tried = { bad: NOTHING }; } else { mine.now = 'write'; news(); const text = await written(sound); if (tried !== mine) return; tried = text ? { text } : { bad: NOTHING }; } }
  catch (e) { if (tried === mine) tried = { bad: e.message }; }
  mic = await micState(); news();
}
/** The voice of Atlas in the panel: getting it, how far that is, and taking it away again. */
function ownSpeech() {
  const o = view.talker; if (!o?.possible) return null;
  const btn = (k, ico, words, fn, cls = 'btn') => { const b = h('button', { type: 'button', class: cls, 'data-key': k }, icon(ico, 16), h('span', { text: words })); b.addEventListener('click', () => act(b, fn)); return b; };
  if (o.doing) return h('div', { class: 'voice-own' }, h('p', { role: 'status', text: farVoice(o) }), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: `width:${o.percent ?? 100}%` })), btn('voice-talker-stop', 'stop', 'Stop', stopVoice, 'btn small'));
  if (o.installed) return h('p', { class: 'hint voice-own' }, `The voice of Atlas (${o.name}, ${o.licence}) speaks ${o.languages?.length ?? 31} languages, on the processor of this PC. `, h('button', { type: 'button', class: 'linkish', 'data-key': 'voice-talker-off', onclick: async e => { const b = e.currentTarget; if (await confirmBox('Remove the voice of Atlas?', ['A live conversation then needs a voice of this computer, or you download this one again.'], 'Remove it', false)) await act(b, () => change('talker/remove', { pinFor: 'remove the voice of Atlas' })); } }, 'Remove it'));
  return h('div', { class: 'voice-own' }, h('p', { class: 'home-p', text: 'Atlas can answer you with a voice of its own. It works on the processor of this PC, and your answers stay here.' }),
    o.problem ? h('p', { class: 'note bad', role: 'alert', text: o.problem }) : null,
    view.mayGet ? btn('voice-talker-get', 'download', `Download the voice (${bytes(o.bytes)})`, () => getVoice()) : h('p', { class: 'hint' }, 'Downloads are turned off. ', h('a', { href: '#/settings/downloads', 'data-key': 'voice-net-2', text: 'See the setting' })),
    h('p', { class: 'hint', text: `Once, from GitHub. It is ${o.name} (${o.licence}) and speaks ${o.languages?.length ?? 31} languages.` }));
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
function talking() {
  const l = view.listener, many = view.models.length > 1, doing = tried?.now;
  return [mic ? h('p', { class: mic.ok ? 'voice-line' : 'note warn' }, icon(mic.ok ? 'mic' : 'warn', 18), h('span', { text: mic.text })) : null,
    l ? [many ? choice('brain', 'Which model listens?', [['', `Chosen by Atlas (${l.name})`], ...view.models.map(m => [m.id, m.name])], view.models.some(m => m.id === set().brain) ? set().brain : '') : h('p', { class: 'voice-line' }, icon('check', 18), h('span', {}, h('strong', { translate: 'no', text: l.name }), ' ', l.processor ? 'writes down what you say. It works on the processor, so the graphics card stays free.' : 'writes down what you say. It takes its turn on the graphics card, like any other work.')),
      tick('alone', 'Send by itself when I stop talking', 'In the Home chat. Off: your words wait in the box until you have checked and sent them. In the Workspace they always do.'),
      h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'btn', 'data-key': 'voice-mic-try', disabled: doing === 'write', onclick: tryMic }, icon(doing ? 'stop' : 'mic', 17), h('span', { text: doing === 'listen' ? 'Stop' : 'Try the microphone' })),
        h('button', { type: 'button', class: 'btn', 'data-key': 'voice-go-live', onclick: () => { tried = null; open?.drop(); startTalk(); } }, icon('live', 17), h('span', { text: 'Live conversation' }))),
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
  if (!root?.isConnected || !root.offsetParent) return;
  if (!view) { swap(body, error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'One moment...' })); return; }
  const key = JSON.stringify([view, mic, tried, reading('try'), voices().map(v => v.voiceURI), offered().length]); if (key === shown) return; shown = key;
  swap(body, h('div', { class: 'ck-two' }, h('div', {}, h('h3', { text: 'Hearing answers' }), hearing()), h('div', {}, h('h3', { text: 'Talking to Atlas' }), talking())),
    h('p', { class: 'hint voice-kept', text: 'Your voice is written down by a model on this PC. The sound is not saved and not sent anywhere. A spoken yes never answers a question Atlas asks you: use the buttons for that.' }));
}

/** One panel of the Abilities tab. */
export const panel = {
  init(l) {
    wire(l); body = h('div');
    root = h('section', { class: 'panel', id: 'home-voice', 'aria-labelledby': 'voice-title' }, h('div', { class: 'panel-head' }, h('h2', { id: 'voice-title', text: 'Voice' })),
      h('p', { class: 'home-p', text: 'Talk to Atlas with a microphone, here and in the Workspace, and hear the answers of your assistant.' }), body);
    watchers.add(drawPanel); window.addEventListener('hashchange', () => { if (tried?.now && location.hash !== SETUP) { tried = null; open?.drop(); } });
    return root;
  },
  show() { shown = ''; load(); micState().then(m => { mic = m; news(); }); },
};
