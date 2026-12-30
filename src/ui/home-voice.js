// Talking to the home assistant: the microphone in the chat box, answers read aloud, talking without hands, and the panel "Voice".
//
// Nothing here uses the browser's own speech recognition, because browsers send the sound to their makers. The recording goes to the
// core, where a model on this PC writes it down. For reading aloud only voices of this computer are used: a browser may offer others,
// and those send the text away.
import { h, swap, api, act, toast, bytes } from './util.js';
import { icon } from './icons.js';
import { locale } from './words.js';
import { loudness, pieces, RATE, speakable, Turn, wav } from './home-voice-say.js';

const MOST_MS = 60_000, HERE = '#/home', SETUP = '#/home/abilities', HOME = 'home:pc';
let live = null, view = null, error = '', asked = 0;
const watchers = new Set();
const news = () => { for (const f of watchers) f(); };
const set = () => view?.settings ?? {};

async function load() {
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
function voice() {
  const l = voices(), mine = l.find(v => v.voiceURI === set().voice); if (mine) return mine;
  const want = (locale() ?? navigator.language ?? 'en-US').toLowerCase().replace('_', '-'), of = v => v.lang.toLowerCase().replace('_', '-'), near = l.filter(v => of(v) === want), same = near.length ? near : l.filter(v => of(v).split('-')[0] === want.split('-')[0]);
  return same.find(v => v.default) ?? same[0] ?? l.find(v => v.default) ?? l[0] ?? null;
}
let line = [], now = null;             // what waits to be read, and what is read at this moment: { key, parts }
export const reading = key => !!now && (key === undefined || now.key === key || line.some(x => x.key === key));
export function hush() { line = []; if (now) { now = null; synth?.cancel(); } news(); }
/** Puts something at the end of the line. Two things are never read at once. False: there is nothing to read, or nothing to read it with. */
function read(key, text) {
  const parts = pieces(speakable(text)); if (!parts.length || !voice()) return false;
  line.push({ key, parts }); if (!now) next(); return true;
}
function next() { now = line.shift() ?? null; news(); if (now) part(now, 0); }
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
  if (!voice() || navigator.userActivation?.hasBeenActive === false) return;
  try { if (!(await api('/api/home-voice/turn', { method: 'POST', body: { id: key }, noPin: true })).mine && !free) return; } catch { return; }
  read(key, text);
}

/** The small button on an answer. It starts reading, and stops it. */
export function readButton(t) {
  const key = 'line-' + t.id, b = h('button', { type: 'button', class: 'voice-read', 'data-key': 'home-read-' + t.id });
  b.addEventListener('click', () => { if (reading(key)) { hush(); return; } hush(); if (!read(key, t.text)) toast('There is nothing in this answer to read aloud.'); });
  let was = '';
  const draw = () => {
    if (was && !b.isConnected) { watchers.delete(draw); return; }       // the conversation was cleared
    const on = reading(key), state = `${on} ${voices().length > 0}`; if (state === was) return; was = state;
    b.hidden = !voices().length; b.classList.toggle('on', on); b.title = on ? 'Stop reading' : 'Read this aloud'; b.setAttribute('aria-label', b.title); swap(b, icon(on ? 'stop' : 'speaker', 15));
  };
  draw(); watchers.add(draw); return b;
}

// ---------------- the microphone ----------------

const inApp = () => /\bElectron\//.test(navigator.userAgent);
const canRecord = () => window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && 'AudioWorkletNode' in window;
const MIC = {
  unable: 'This window cannot use a microphone. Open Atlas on the PC it runs on, in the app or in a browser of today.',
  blocked: () => (inApp() ? 'Your computer does not let Atlas use the microphone. Allow it in the privacy settings of your computer, then open Atlas again.' : 'The microphone is blocked for this page. Press the sign at the start of the address bar, allow the microphone, and load the page again.'),
  none: 'No microphone was found. Plug one in, or turn it on in the sound settings of your computer.',
  taken: 'The microphone could not be opened. Another program may be using it.',
};
const micTrouble = e => (e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? MIC.blocked() : e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError' ? MIC.none : MIC.taken);
/** How the microphone stands, without asking for it. */
async function micState() {
  if (!canRecord()) return { ok: false, text: MIC.unable };
  let may = ''; try { may = (await navigator.permissions.query({ name: 'microphone' })).state; } catch { /* this browser does not say */ }
  if (may === 'denied') return { ok: false, text: MIC.blocked() };
  try { if (!(await navigator.mediaDevices.enumerateDevices()).some(x => x.kind === 'audioinput')) return { ok: false, text: MIC.none }; } catch { /* found out when it is used */ }
  return { ok: true, text: may === 'granted' || inApp() ? 'The microphone is ready. It is on only while you see that Atlas listens.' : 'Your browser asks you for the microphone the first time you talk.' };
}

let open = null;                       // the one recording there may be
/**
 * One turn of talking. done: gives the sound as a WAV file, or null when nobody spoke. The microphone is let go the moment it ends.
 * It ends by finish(), by a pause after speech, after a minute, or without a result by drop().
 */
function record({ level = () => {}, patience } = {}) {
  open?.drop();
  const chunks = [], turn = new Turn({ patience }); let stream = null, ctx = null, over = false, rate = RATE, ms = 0, settle;
  const done = new Promise((ok, bad) => { settle = { ok, bad }; });
  const shut = () => { over = true; if (open === me) open = null; for (const t of stream?.getTracks() ?? []) t.stop(); ctx?.close().catch(() => {}); };
  const me = { done, spoke: () => turn.spoke >= 250, finish() { if (over) return; shut(); settle.ok(ms >= 300 ? wav(chunks, rate) : null); }, drop() { if (over) return; shut(); settle.ok(null); } };
  open = me;
  (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (over) { shut(); return; }
      stream.getTracks()[0].addEventListener('ended', () => me.finish());       // unplugged
      const wire = async o => { ctx = new AudioContext(o); await ctx.audioWorklet.addModule('/home-voice-mic.js'); const from = ctx.createMediaStreamSource(stream), mic = new AudioWorkletNode(ctx, 'atlas-mic', { numberOfOutputs: 0 }); from.connect(mic); return mic; };
      let mic; try { mic = await wire({ sampleRate: RATE }); } catch { ctx?.close().catch(() => {}); if (over) return; mic = await wire({}); }       // some browsers take the sound only at the speed of the microphone
      if (over) { shut(); return; }
      rate = ctx.sampleRate; if (ctx.state === 'suspended') await ctx.resume();
      mic.port.addEventListener('message', e => {
        if (over) return; const c = Float32Array.from(e.data), l = loudness(c), each = c.length / rate * 1000; chunks.push(c); ms += each; level(l, ms);
        const said = turn.feed(l, each); if (said === 'nothing') me.drop(); else if (said === 'done' || ms >= MOST_MS) me.finish();
      });
      mic.port.start(); me.on = true; news();
    } catch (e) { if (over) return; shut(); settle.bad(new Error(micTrouble(e))); }
  })();
  return me;
}
const base64 = b => new Promise((ok, bad) => { const r = new FileReader(); r.addEventListener('load', () => ok(String(r.result).replace(/^[^,]*,/, ''))); r.addEventListener('error', () => bad(new Error('The recording could not be read.'))); r.readAsDataURL(new Blob([b])); });
/** What was said, in words. '' when there were none. */
const written = async (sound, signal) => (await api('/api/home-voice/hear', { method: 'POST', body: { sound: await base64(sound) }, signal, noPin: true })).text;

// ---------------- the chat box ----------------

const c = {};                          // the chat: its box, its send(), and how it stands
let state = '', free = null, giveUp = null, trouble = null, byVoice = false, starting = false;
const NOTHING = 'I heard nothing. Talk a little louder, or closer to the microphone.';

/** Joins the chat box: gives back the button, and the line above the box that says what is going on. */
export function talkBox(box, l) {
  Object.assign(c, box); wire(l);
  c.button = h('button', { type: 'button', class: 'pick-pill voice-mic', 'data-key': 'home-mic' });
  c.button.addEventListener('click', press);
  c.bar = h('div', { class: 'voice-bar', hidden: true });
  c.input.addEventListener('input', () => { if (!c.input.value.trim()) byVoice = false; });
  // Whoever leaves the screen is no longer listened to.
  document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); });
  window.addEventListener('hashchange', () => { if (!onHome()) leave(); else if (c.begin) { c.begin = false; handsFree(); } });
  window.addEventListener('pagehide', () => { leave(); hush(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && state && !document.querySelector('dialog[open]')) { e.preventDefault(); cancel(); } });
  watchers.add(drawBar); drawBar();
  return { button: c.button, bar: c.bar, /** Did a machine write some of what is in the box? */ heard: () => byVoice && !!c.input.value.trim(), sent: () => { byVoice = false; } };
}
const onHome = () => location.hash === HERE;
function leave() { if (state || free) cancel(); }
function to(s) { state = s; news(); }
function cancel() { free = null; giveUp?.abort(); giveUp = null; open?.drop(); to(''); }
function press() {
  trouble = null;
  if (free) { cancel(); return; }
  if (state === 'listen') { open?.finish(); return; }
  if (state) { cancel(); return; }
  once();
}
/** Is there everything it takes? If not, the line above the box says what is missing. */
function ready() {
  if (view?.listener && canRecord()) return true;
  trouble = !view ? { text: error || 'One moment, then press again.' } : canRecord() ? { text: 'To write down what you say, Atlas needs a model that hears speech. There is none on this PC yet.', setup: true } : { text: MIC.unable }; news(); return false;
}
/** One turn: gives the words, '' when nothing was said, or null when it was called off. */
async function hear(patience, still) {
  to('listen'); hush(); const meter = c.bar.querySelector('.voice-meter');
  const sound = await record({ patience, level: (l, ms) => { const m = c.bar.querySelector('.voice-meter') ?? meter; if (m) m.style.setProperty('--level', String(Math.min(1, l * 9))); const t = c.bar.querySelector('.voice-time'), s = Math.floor(ms / 1000); if (t && t.dataset.s !== String(s)) { t.dataset.s = String(s); t.textContent = `0:${String(s).padStart(2, '0')}`; } } }).done;
  if (!still()) return null; if (!sound) return '';
  to('write'); const stop = giveUp = new AbortController();
  try { const words = await written(sound, stop.signal); return still() ? words : null; } catch (e) { if (!still() || stop.signal.aborted) return null; throw e; }
}
async function once() {
  if (starting || !ready()) return; starting = true;
  const mine = c.turn = {}, still = () => c.turn === mine && !free && (state === 'listen' || state === 'write');
  try {
    const words = await hear(8000, still); if (words === null) return;
    to(''); if (!words) { trouble = { text: NOTHING }; news(); return; }
    const empty = !c.input.value.trim(); put(words);
    if (set().alone && empty) await c.send(); else c.input.focus();
  } catch (e) { if (c.turn === mine) { trouble = { text: e.message }; to(''); } } finally { starting = false; }
}
function put(words) { const had = c.input.value.trimEnd(); c.input.value = had ? `${had} ${words}` : words; byVoice = true; c.input.dispatchEvent(new Event('input', { bubbles: true })); c.input.setSelectionRange(c.input.value.length, c.input.value.length); }

/** Talking without hands: listen, send, read the answer aloud, listen again. It ends by its button, by leaving the screen, and by itself after a minute of silence. */
export async function handsFree() {
  if (free) return; if (state) cancel();
  if (!ready()) return;
  if (!voice()) { trouble = { text: 'Talking without hands needs a voice of this computer, and there is none this browser can use.', setup: true }; news(); return; }
  if (c.input.value.trim()) { trouble = { text: 'Your words are still in the box. Send them or clear them first.' }; news(); return; }
  trouble = null; const mine = free = {}, still = () => free === mine, sleep = ms => new Promise(r => { setTimeout(r, ms); }); let silent = 0;
  while (starting) await sleep(50);
  try {
    while (still()) {
      const words = await hear(20_000, still); if (words === null) break;
      if (!words) { if (++silent >= 3) { trouble = { text: 'I heard nothing for a minute, so I stopped listening.' }; break; } continue; }
      silent = 0; put(words); to('work'); await c.send(); if (!still()) break;
      if (c.input.value.trim()) break;                    // it was not taken, and the box says why
      // The answer first, all of it, and only then the microphone: or Atlas would listen to itself.
      let calm = 0; while (still() && calm < 4) { calm = c.busy() || reading() ? 0 : calm + 1; to(c.asks() ? 'asks' : reading() ? 'read' : 'work'); await sleep(250); }
      if (c.asks()) continue;
    }
  } catch (e) { if (still()) trouble = { text: e.message }; }
  if (still()) { free = null; open?.drop(); to(''); }
}
export function startHandsFree() { if (onHome()) handsFree(); else { c.begin = true; location.hash = HERE; } }

const FREE = { listen: ['mic', 'Atlas is listening', 'Just talk. It is sent when you pause.'], write: ['pencil', 'Writing down what you said', 'The microphone is off.'], work: ['clock', 'Atlas is working on it', 'The microphone is off.'], read: ['speaker', 'Atlas is answering', 'The microphone is off.'], asks: ['hand', 'Atlas asks you something', 'Answer with the buttons above. A spoken yes does not count.'] };
let drawn = '';
function drawBar() {
  if (!c.bar) return;
  const on = state === 'listen', auto = !state && !free && reading(), key = JSON.stringify([state, !!free, auto, trouble, !!open?.on]); if (key === drawn) return; drawn = key;
  c.button.classList.toggle('on', on); c.button.setAttribute('aria-pressed', on ? 'true' : 'false');
  const name = free ? 'Stop talking without hands' : on ? 'Stop and write it down' : state ? 'Cancel' : 'Talk'; c.button.title = name;
  swap(c.button, icon(state ? 'stop' : 'mic', 18), h('span', { class: 'sr-only', text: name }));
  const btn = (k, words, fn, cls = '') => h('button', { type: 'button', class: `btn small${cls}`, 'data-key': k, onclick: fn }, h('span', { text: words })), meter = h('span', { class: 'voice-meter', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'), h('i'));
  c.bar.hidden = !(state || free || auto || trouble); c.bar.classList.toggle('free', !!free); c.bar.classList.toggle('hot', on);
  if (free) { const [ico, title, sub] = FREE[state] ?? FREE.work; swap(c.bar, h('span', { class: 'voice-sign', 'aria-hidden': 'true' }, icon(ico, 30)), h('div', { class: 'voice-words', role: 'status' }, h('p', { class: 'voice-big', text: title }), h('p', { class: 'voice-sub', text: sub })), on ? meter : null, btn('voice-stop', 'Stop', cancel, ' danger')); }
  else if (on) swap(c.bar, h('span', { class: 'voice-dot', 'aria-hidden': 'true' }), h('span', { class: 'voice-words', role: 'status', text: open?.on ? 'Listening. Press the button again when you are done.' : 'One moment, then talk...' }), h('span', { class: 'voice-time', 'aria-hidden': 'true' }), meter,
    voice() ? btn('voice-free', 'Without hands', () => { cancel(); handsFree(); }, ' ghost') : null, btn('voice-cancel', 'Cancel', cancel));
  else if (state === 'write') swap(c.bar, h('span', { class: 'voice-words working', role: 'status', text: 'Writing down what you said...' }), btn('voice-cancel', 'Cancel', cancel));
  else if (auto) swap(c.bar, icon('speaker', 18), h('span', { class: 'voice-words', role: 'status', text: 'Reading aloud' }), btn('voice-hush', 'Stop reading', hush));
  else if (trouble) swap(c.bar, icon('warn', 18), h('span', { class: 'voice-words', role: 'alert', text: trouble.text }), trouble.setup ? h('a', { href: SETUP, 'data-key': 'voice-setup', text: 'Set up voice' }) : null, h('button', { type: 'button', class: 'home-file-off', 'aria-label': 'Close', title: 'Close', 'data-key': 'voice-close', onclick: () => { trouble = null; news(); } }, icon('cross', 14)));
  else swap(c.bar);
}

// ---------------- what comes in by itself ----------------

function wire(l) {
  if (live) return; live = l; load();
  let seen = '';
  live.on('state', st => { const k = JSON.stringify([(st.brains || []).map(b => [b.id, b.name, b.caps?.hears]), (st.downloads || []).map(x => [x.id, x.state])]); if (k !== seen) { seen = k; load(); } });
  live.on('connection', on => { if (on) load(); else leave(); });
  live.on('home', e => { const t = e.line; if (t?.from === 'atlas' && t.text && (free || set().aloud)) byItself('line-' + t.id, t.text); });
  live.on('reminder', r => {
    // One that was made in the Home chat is said there too, as a line of the chat.
    if (!set().reminders || (set().aloud && r.space === HOME) || !(r.forId ? r.forId === 'room' || r.forId === 'owner' : !r.userId || r.userId === 'owner')) return;
    byItself(`rem-${r.id}:${r.dueAt}:${r.early ? 1 : 0}`, `${r.kind === 'ask' ? '' : 'Reminder: '}${r.text}\n${r.answer ?? ''}`);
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
  if (!l.length) return [h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `This browser offers no voice of this computer, so Atlas cannot read aloud here. ${addVoices()}` })),
    away ? h('p', { class: 'hint', text: 'It does offer voices that work over the internet. They would send your answers away, so Atlas does not use them.' }) : null,
    set().aloud || set().reminders ? [tick('aloud', 'Read answers aloud'), tick('reminders', 'Read reminders aloud')] : null];
  const byName = [...l].sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name)), chosen = l.some(v => v.voiceURI === set().voice) ? set().voice : '';
  return [tick('aloud', 'Read answers aloud', 'Those in the Home chat, as soon as they are there.'), tick('reminders', 'Read reminders aloud', 'When they are due, while Atlas is open in a window.'),
    h('div', { class: 'ck-fields' }, choice('voice', 'Voice', [['', `Chosen by Atlas (${voice()?.name ?? ''})`], ...byName.map(v => [v.voiceURI, `${v.name} (${v.lang})`])], chosen), choice('speed', 'Speed', (view.speeds || [1]).map(x => [String(x), SPEED[x] ?? String(x)]), String(set().speed), Number)),
    h('button', { type: 'button', class: 'btn', 'data-key': 'voice-try', onclick: () => { const was = reading('try'); hush(); if (!was) read('try', SAMPLE); } }, icon(on ? 'stop' : 'speaker', 17), h('span', { text: on ? 'Stop' : 'Try it' })),
    away ? h('p', { class: 'hint', text: 'Only voices of this computer are listed. The others of this browser would send your answers over the internet.' }) : null];
}
async function tryMic() {
  if (state || free) cancel(); if (tried?.now) { if (tried.now === 'listen') open?.finish(); return; }
  if (!ready()) { trouble = null; news(); return; }
  hush(); const mine = tried = { now: 'listen' }; news();
  try { const sound = await record({ patience: 8000 }).done; if (tried !== mine) return; if (!sound) { tried = { bad: NOTHING }; } else { mine.now = 'write'; news(); const text = await written(sound); if (tried !== mine) return; tried = text ? { text } : { bad: NOTHING }; } }
  catch (e) { if (tried === mine) tried = { bad: e.message }; }
  mic = await micState(); news();
}
function talking() {
  const l = view.listener, many = view.models.length > 1, doing = tried?.now;
  return [mic ? h('p', { class: mic.ok ? 'voice-line' : 'note warn' }, icon(mic.ok ? 'mic' : 'warn', 18), h('span', { text: mic.text })) : null,
    l ? [many ? choice('brain', 'Which model listens?', [['', `Chosen by Atlas (${l.name})`], ...view.models.map(m => [m.id, m.name])], view.models.some(m => m.id === set().brain) ? set().brain : '') : h('p', { class: 'voice-line' }, icon('check', 18), h('span', {}, h('strong', { translate: 'no', text: l.name }), ' ', l.processor ? 'writes down what you say. It works on the processor, so the graphics card stays free.' : 'writes down what you say. It takes its turn on the graphics card, like any other work.')),
      tick('alone', 'Send by itself when I stop talking', 'Off: your words wait in the box until you have checked and sent them.'),
      h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'btn', 'data-key': 'voice-mic-try', disabled: doing === 'write', onclick: tryMic }, icon(doing ? 'stop' : 'mic', 17), h('span', { text: doing === 'listen' ? 'Stop' : 'Try the microphone' })),
        voice() ? h('button', { type: 'button', class: 'btn', 'data-key': 'voice-go-free', onclick: () => { tried = null; startHandsFree(); } }, h('span', { text: 'Talk without hands' })) : null),
      tried ? h('p', { class: tried.bad ? 'note warn' : 'voice-got', role: 'status' }, doing === 'listen' ? 'Say something, for example: what is on tomorrow?' : doing ? 'Writing down what you said...' : tried.bad ?? [h('span', { class: 'row-sub', text: 'I heard:' }), ' ', h('span', { dir: 'auto', translate: 'no', text: tried.text })]) : null]
      : [h('p', { class: 'home-p', text: 'To write down what you say, Atlas needs a model that hears speech. Everything stays on this PC.' }),
        view.offers.length ? h('ul', { class: 'home-list voice-offers' }, view.offers.map(o => { const b = h('button', { type: 'button', class: 'btn small', 'data-key': 'voice-get-' + o.id, disabled: !view.canFetch || o.under }, icon('download', 15), h('span', { text: o.under ? 'Downloading' : 'Download' }));
          b.addEventListener('click', () => act(b, async () => { await api('/api/catalog/download', { method: 'POST', body: { id: o.id, file: o.file }, pinFor: `download the model ${o.name}` }); toast(`Downloading ${o.name}. You can keep using Atlas meanwhile.`); await load(); }));
          return h('li', {}, h('span', { class: 'strong', translate: 'no', text: o.name }), b, h('span', { class: 'row-sub', text: `${bytes(o.bytes)}. ${o.only ? 'It only writes down speech, on the processor.' : 'It also answers questions and sees pictures.'}` })); }))
          : h('p', { class: 'hint', text: 'None in the list suits this PC as it is now.' }),
        view.canFetch ? null : h('p', { class: 'hint' }, 'Downloads are turned off. ', h('a', { href: '#/settings/downloads', 'data-key': 'voice-net', text: 'See the setting' })),
        h('p', { class: 'hint' }, view.small ? 'Any model that says "Hears speech" on the Models screen will do. ' : 'Any model that says "Hears speech" on the Models screen will do. Press "Refresh" there to look for a small one made only for this, such as Qwen3 ASR 0.6B. ', h('a', { href: '#/models', 'data-key': 'voice-models', text: 'Open Models' }))]];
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
      h('p', { class: 'home-p', text: 'Talk to your assistant with a microphone, and hear its answers.' }), body);
    watchers.add(drawPanel); window.addEventListener('hashchange', () => { if (tried?.now && location.hash !== SETUP) { tried = null; open?.drop(); } });
    return root;
  },
  show() { shown = ''; load(); micState().then(m => { mic = m; news(); }); },
};
