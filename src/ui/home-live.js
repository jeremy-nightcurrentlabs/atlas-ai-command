// A live conversation with Atlas in the Home chat: it listens the whole time, answers aloud while the rest of the answer is still being
// written, and is quiet at once when somebody talks over it. This file has the button, the panel, the one microphone and the one voice.
// Who has the word is decided in home-live-turns.js, and home-live-voice.js speaks.
//
// The sound goes to the core on this PC and nowhere else, and nothing of it is kept. What is said this way is never an answer to a question
// Atlas asks: while one is open the microphone lets nothing in.
import { h, s, swap, api, act, bytes } from './util.js';
import { icon } from './icons.js';
import { inWords, locale } from './words.js';
import { loudness, wav } from './home-voice-say.js';
import { needs, Talk } from './home-live-turns.js';
import { Mouth } from './home-live-voice.js';
import { agreeToVoice, canRecord, far, farVoice, getEars, getVoice, hush, joinTalk, leave, load, mayBegin, MIC, micTrouble, openMic, ownVoice, stopEars, stopVoice, voice, voiceTrouble, voiceView, voices, watch, written } from './home-voice.js';

const SETUP = '#/home/abilities', HOLD = 'Atlas is on hold. Press Open at the top first, then talk again.', LOST = 'Atlas is not answering. Is it still running?';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** What the panel says and shows: the sign, the words, and a line of help while there is nothing else to read. */
const SAYS = {
  listen: ['mic', 'Atlas is listening', 'Just talk. It is sent when you pause.'], hear: ['mic', 'Atlas is listening', 'Just talk. It is sent when you pause.'], write: ['pencil', 'Writing down what you said', ''], think: ['clock', 'Atlas is thinking', ''],
  talk: ['speaker', 'Atlas is answering', ''], asks: ['hand', 'Atlas asks you something', 'Answer with the buttons above. A spoken yes does not count.'], mute: ['mic', 'The microphone is off', 'Turn it on when you want to go on talking.'],
};

/** The arc and the star of the mark, with a disc in it that moves with the voice. */
function shape() {
  const at = (deg, r = 53) => [60 + r * Math.cos(deg * Math.PI / 180), 60 + r * Math.sin(deg * Math.PI / 180)].map(n => n.toFixed(2)).join(' '), arc = (from, to) => `M${at(from)} A53 53 0 ${to - from > 180 ? 1 : 0} 1 ${at(to)}`, [x, y] = at(-41).split(' ');
  const sign = h('span', { class: 'live-sign' });
  return { sign, el: h('div', { class: 'live-shape', 'aria-hidden': 'true' }, s('svg', { viewBox: '0 0 120 120' }, s('circle', { class: 'live-halo', cx: 60, cy: 60, r: 39 }), s('circle', { class: 'live-core', cx: 60, cy: 60, r: 34 }),
    s('g', { class: 'live-sky' }, s('path', { d: arc(160, 307) }), s('path', { d: arc(331, 380) }), s('circle', { cx: x, cy: y, r: 5 }))), sign) };
}

/**
 * Joins the Home chat: gives back the button beside the microphone, and the panel over the box.
 * here(): is the chat in sight?; say(words): sends them and gives what the core answers; asks(): is a question to the owner open?;
 * keep(words): puts words in the box; cover(on): the panel takes the place of the box, or gives it back.
 */
export function liveTalk({ here, say, asks, keep, cover }, live) {
  let mode = '', trouble = '', talk = null, mouth = null, mic = null, run = null, hint = '', skip = false, drawn = '', line = Promise.resolve(), frame = 0, loud = 0, shown = 0, own = true;
  const hears = new Map(), held = () => (live.state?.switch?.state ?? 'open') !== 'open', wants = () => needs(voiceView(), { ownVoice: !!voice() && voices().length > 0, lang: locale() ?? 'en' });
  const btn = (key, words, fn, { ico, cls = '' } = {}) => h('button', { type: 'button', class: `btn ${cls}`, 'data-key': key, onclick: fn }, ico ? icon(ico, 16) : null, h('span', { text: words }));

  const button = h('button', { type: 'button', class: 'pick-pill live-go', 'data-key': 'home-live', title: 'Talk with Atlas, and it talks back', onclick: () => press() }, icon('live', 18), h('span', { text: 'Live conversation' }));
  const pic = shape(), title = h('p', { class: 'live-title', role: 'status' }), says = h('p', { class: 'live-says' }), onAir = h('p', { class: 'live-air' }, h('i', { 'aria-hidden': 'true' }), h('span')), note = h('p', { class: 'live-note', role: 'alert' }), where = h('p', { class: 'live-where' });
  const mute = btn('live-mute', '', () => { talk?.mute(!talk.muted); draw(); }), cut = btn('live-cut', 'Interrupt', () => { talk?.interrupt(); draw(); }, { ico: 'stop' }), end = btn('live-end', 'End', () => finish(), { ico: 'cross', cls: 'danger-outline' });
  const stage = h('div', { class: 'live-stage' }, pic.el, h('div', { class: 'live-words' }, h('div', { class: 'live-head' }, title, onAir), says, note, where), h('div', { class: 'live-acts' }, mute, cut, end));
  const panel = h('section', { class: 'live-talk', hidden: true, 'aria-label': 'Live conversation' });

  // ---------------- beginning and ending

  function press({ computer = false } = {}) {
    if (mode === 'live') return; const v = voiceView(); trouble = '';
    if (!canRecord()) { over(MIC.unable); return; } if (!v) { load(); over(voiceTrouble() || 'One moment, then press again.'); return; }
    const w = wants(); if (w.never || w.hear || (w.speak && !computer)) { mode = 'setup'; draw(); return; }
    if (held()) { over(HOLD); return; } begin(computer);
  }
  async function begin(computer) {
    leave(); hush(); load(); own = !computer; mode = 'live'; hint = ''; skip = false; loud = shown = 0; const mine = run = {};
    mouth = new Mouth({ own: () => own && ownVoice(), voice, rate: () => voiceView()?.settings?.speed, lang: locale, begins: n => { talk?.begins(n); draw(); }, ends: n => { talk?.ends(n); draw(); }, mute: () => { hint = 'There is no voice for this language here, so read it in the chat.'; } });
    mouth.wake(); talk = new Talk(out, () => mouth?.where()); cover(true); draw(); end.focus({ preventScroll: true });
    // What listens and what speaks are loaded while the person takes a breath.
    api('/api/home-voice/warm', { method: 'POST', body: { live: true }, noPin: true }).catch(() => { /* said when it is needed */ });
    try {
      const m = await openMic({ ms: 50, gone: () => { if (run === mine) over(MIC.none); }, sound: (c, rate) => { if (run === mine) sound(c, rate); } });
      if (run !== mine) { m.shut(); return; } mic = m; if (asks()) talk.asks(true); draw(); if (!calm.matches) move();
    } catch (e) { if (run === mine) over(micTrouble(e)); }
  }
  /** Closes the microphone and the voice. With words, they stay in sight until the person closes them. */
  function over(words = '') {
    const was = panel.contains(document.activeElement); run = null; mic?.shut(); mic = null; const t = talk; skip = !!t?.sending || (!!t?.turn && !t.turn.done); talk = null; if (t) t.end(); mouth?.close(); mouth = null; for (const x of hears.values()) x.abort(); hears.clear(); cancelAnimationFrame(frame);
    trouble = words; mode = words ? 'over' : ''; cover(false); draw(); if (was) (panel.querySelector('button') ?? button).focus({ preventScroll: true });
  }
  const finish = () => { if (mode) over(); };

  // ---------------- what is to be done

  let speed = 16_000;
  function sound(c, rate) {
    speed = rate; loud = loudness(c);
    // A box is open, such as the one for the PIN: nobody is talking to Atlas.
    talk.feed(document.querySelector('dialog[open]') ? 0 : loud, c.length / rate * 1000, c); draw();
  }
  const inLine = fn => { line = line.then(fn, fn); };
  function out(x) {
    const mine = run, t = talk, still = () => run === mine && !!mine && talk === t;
    if (x.do === 'hear') {
      const stop = new AbortController(); hears.set(x.id, stop);
      written(wav(x.chunks, speed), stop.signal).then(words => { if (still()) t.heard(x.id, words); }, e => { if (still() && !stop.signal.aborted) t.hearFailed(x.id, { status: e.status, message: e.message }); }).finally(() => { hears.delete(x.id); if (still()) draw(); });
    } else if (x.do === 'drop') { hears.get(x.id)?.abort(); hears.delete(x.id); }
    // One after another: what was heard of the last answer has to be known before the next words.
    else if (x.do === 'send') { hint = ''; inLine(async () => { try { const r = await say(x.words); if (still()) t.sent(r?.turn ?? ''); else if (r?.turn) skip = true; } catch (e) { if (still()) t.sendFailed({ status: e.status, message: e.message, asks: asks(), cancelled: e.cancelled }); else if (!e.cancelled) keep(x.words); } if (still()) draw(); }); }
    else if (x.do === 'stop') inLine(() => api('/api/home-live/stop', { method: 'POST', body: { turn: x.turn, heard: x.heard }, noPin: true }).catch(() => { /* it is over already */ }));
    else if (x.do === 'say') mouth?.say(x.seq, x.note ? inWords(x.text) : x.text); else if (x.do === 'forget') mouth?.forget(x.seqs); else if (x.do === 'hold') mouth?.hold(); else if (x.do === 'carry') mouth?.carry(); else if (x.do === 'quiet') mouth?.quiet();
    else if (x.do === 'keep') keep(x.words);
    else if (x.do === 'end' && x.why !== 'person') queueMicrotask(() => { if (still()) over(x.why === 'silence' ? 'I heard nothing for a while, so I stopped listening.' : x.why === 'lost' ? LOST : x.message || HOLD); });
  }

  // ---------------- what is seen

  function move() {
    const level = Math.min(1, talk?.phase === 'talk' ? (mouth?.level() ?? 0) * 6 : ['listen', 'hear'].includes(talk?.phase) ? loud * 7 : 0); shown += (level - shown) * 0.3; pic.el.style.setProperty('--level', shown.toFixed(3)); if (mode === 'live') frame = requestAnimationFrame(move);
  }
  function draw() {
    const w = mode === 'setup' ? wants() : null, v = voiceView(), key = JSON.stringify([mode, trouble, talk && [talk.phase, talk.you, talk.atlas, talk.trouble, talk.muted, talk.busy, !!talk.turn?.working, hint, !!mic], v?.answers, w && [w, v?.own, v?.talker, v?.mayGet]]); if (key === drawn) return; drawn = key;
    panel.hidden = !mode; panel.classList.toggle('on', mode === 'live'); if (!mode) { swap(panel); return; }
    if (mode === 'live') { if (stage.parentNode !== panel) swap(panel, stage); drawTalk(); return; }
    const close = h('button', { type: 'button', class: 'home-file-off', 'aria-label': 'Close', title: 'Close', 'data-key': 'live-close', onclick: finish }, icon('cross', 14));
    if (mode === 'over') { swap(panel, h('div', { class: 'live-bar' }, icon('info', 18), h('p', { role: 'alert', text: trouble }), btn('live-again', 'Talk again', () => press(), { cls: 'small' }), close)); return; }
    drawSetup(w, v, close);
  }
  /** Where the words go, when that is not a model on this PC. */
  function goesTo() { const a = voiceView()?.answers; return !a ? '' : a.away === 'web' ? `Your words go to ${a.name} on the internet, which writes the answers. The sound stays here.` : `Your words go to ${a.name} on another PC, which writes the answers. The sound stays here.`; }
  function drawTalk() {
    // The sign tells the truth: when it says off, the microphone lets nothing in.
    mic?.quiet(talk.muted || talk.phase === 'asks');
    const p = mic || talk.phase === 'asks' ? talk.phase : 'wait', [ico, words, help] = SAYS[p] ?? ['clock', 'One moment, then talk...', ''], calling = p === 'think' && talk.turn?.working;
    panel.dataset.now = p; swap(pic.sign, icon(ico, 34)); title.textContent = calling ? 'Atlas is working on it' : words;
    // While Atlas speaks, its words. Else what it heard last.
    const mine = p !== 'talk' && !talk.held && talk.you && (p !== 'listen' || !talk.atlas), text = p === 'asks' || p === 'mute' || p === 'wait' ? '' : mine ? talk.you : talk.atlas;
    swap(says, text ? [h('span', { class: 'live-who', text: mine ? 'You' : 'Atlas' }), h('span', { dir: 'auto', translate: 'no', text })] : h('span', { class: 'live-help', text: help })); says.classList.toggle('mine', !!mine);
    const a = goesTo(); where.textContent = a; where.hidden = !a;
    note.textContent = talk.trouble || hint; note.hidden = !note.textContent;
    const off = talk.muted || p === 'asks' || !mic; onAir.classList.toggle('off', off); onAir.lastChild.textContent = off ? 'Microphone off' : 'Microphone on';
    swap(mute, icon('mic', 16), h('span', { text: talk.muted ? 'Turn microphone on' : 'Mute microphone' })); mute.setAttribute('aria-pressed', String(talk.muted)); cut.disabled = !talk.busy;
  }
  function drawSetup(w, v, close) {
    const o = v.own, t = v.talker, size = bytes(w.hear), rows = [w.hear && o.doing ? [far(o), o.percent] : null, w.speak && t.doing ? [farVoice(t), t.percent] : null].filter(Boolean), link = h('a', { href: SETUP, 'data-key': 'live-setup', text: 'Set up voice' });
    let words, acts;
    if (w.never) { words = 'To write down what you say, Atlas needs a model that hears speech. There is none on this PC yet.'; acts = [link]; }
    else if (!w.any) { words = 'Everything is here. Press the button, then just talk.'; acts = [btn('live-start', 'Start talking', () => press(), { ico: 'live' })]; }
    else if (rows.length) { words = 'Atlas is getting ready to talk with you. You can go on using it meanwhile.'; acts = [btn('live-get-stop', 'Stop', e => act(e.currentTarget, async () => { if (w.hear && o.doing) await stopEars(); if (w.speak && t.doing) await stopVoice(); }))]; }
    else {
      words = w.hear && w.speak ? `Atlas needs two downloads for this: ${size} for listening and ${bytes(w.speak)} for speaking. Both work on the processor of this PC, and the sound of your voice never leaves it.`
        : w.hear ? `Atlas needs one download for this: ${size} for listening. It works on the processor of this PC, and the sound of your voice never leaves it.` : `Atlas needs one download for this: ${bytes(w.speak)} for speaking. It works on the processor of this PC, and the sound of your voice never leaves it.`;
      acts = v.mayGet ? [btn('live-get', w.hear && w.speak ? 'Download both' : 'Download', e => act(e.currentTarget, async () => { if (w.speak && !await agreeToVoice()) return; if (w.hear) await getEars(); if (w.speak) await getVoice(true); }), { ico: 'download' })] : [h('span', { class: 'hint' }, 'Downloads are turned off. ', h('a', { href: '#/settings/downloads', 'data-key': 'live-net', text: 'See the setting' }))];
      if (!w.hear && voice()) acts.push(btn('live-computer', 'Use a voice of this computer', () => press({ computer: true }), { cls: 'ghost' }));
    }
    swap(panel, h('div', { class: 'live-setup' }, h('div', { class: 'live-setup-top' }, h('h2', { text: 'Live conversation' }), close), w.problem && !w.doing ? h('p', { class: 'note bad', role: 'alert', text: w.problem }) : null, h('p', { class: 'home-p', role: 'status', text: words }),
      rows.map(([text, percent]) => h('div', { class: 'live-row' }, h('p', { text }), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: `width:${percent ?? 100}%` })))),
      goesTo() ? h('p', { class: 'hint', text: goesTo() }) : null, w.any && w.speak && !w.knows ? h('p', { class: 'hint', text: 'This voice does not speak your language. It speaks 31 others, such as English.' }) : null, h('div', { class: 'row wrap' }, acts)));
  }

  // ---------------- what comes in by itself

  live.on('home-live', e => { if (!talk) return; talk.event(e); draw(); });
  live.on('state', () => { if (!talk) return; if (held()) { over(HOLD); return; } talk.asks(asks()); draw(); });
  live.on('connection', on => { if (!on && talk) { talk.lost(); draw(); } });
  // Whoever leaves the screen is no longer listened to.
  document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'live') over('The conversation ended, because Atlas was no longer in sight.'); });
  window.addEventListener('hashchange', () => { if (!here()) finish(); else if (voiceView() && mayBegin()) press(); });
  window.addEventListener('pagehide', finish);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && mode === 'live' && !e.defaultPrevented && !document.querySelector('dialog[open]')) { e.preventDefault(); over(); } });
  watch(() => { if (here() && voiceView() && mayBegin()) press(); draw(); });
  joinTalk({
    /** Does the conversation go on? answer: a line of the chat asks, whether it is said by the conversation or was cut off with it. */
    on: answer => { if (answer && skip && !talk) { skip = false; return true; } return !!talk; },
    note: parts => { for (const x of parts) talk?.say(x, true); }, sees: () => mode === 'setup',
  });
  return { button, panel };
}
