// A live conversation with Atlas in the Home chat: it listens the whole time, answers aloud while the rest of the answer is still being
// written, and is quiet at once when somebody talks over it. This file has the button, the panel, the one microphone and the one voice.
// Who has the word is decided in home-live-turns.js, and home-live-voice.js speaks.
//
// The sound goes to the core on this PC and nowhere else, and nothing of it is kept. What is said this way is never an answer to a question
// Atlas asks: while one is open the microphone lets nothing in.
import { h, s, swap, api, act, bytes } from './util.js';
import { icon } from './icons.js';
import { inWords, locale } from './words.js';
import { loudness, pieces, raised, wav } from './home-voice-say.js';
import { addressIn, which } from './home-live-address.js';
import { needs, Talk } from './home-live-turns.js';
import { Mouth } from './home-live-voice.js';
import { canRecord, chooseMic, far, farVoice, getEars, getVoice, hush, joinTalk, leave, load, mayBegin, MIC, micChooser, micTrouble, onlyTalk, onlyWrites, openMic, ownVoice, stopEars, stopVoice, voice, voiceChooser, voiceName, voices, voiceTrouble, voiceView, watch, written } from './home-voice.js';

const SITES = 'atlas.sites';
/** The web addresses the person has said before, in this browser only. They make the next guess better. */
const sites = () => { try { const l = JSON.parse(window.atlasKeep.get(SITES) ?? '[]'); return Array.isArray(l) ? l.filter(x => typeof x === 'string' && x.length < 80).slice(0, 30) : []; } catch { return []; } };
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
 * Joins a chat (Home, or the Workspace): gives back the button that begins, and the panel over the box. key: its name on the screen.
 * here(): is the chat in sight?; say(words): sends them and gives what the core answers; asks(): is a question to the owner open?;
 * keep(words): puts words in the box; cover(on): the panel takes the place of the box, or gives it back; goes(): { name, away } of what answers when that is not on this PC.
 * tools: only where the person chooses whether Atlas may use tools: { on(), off(): is it off for all of Atlas?, set(yes) }.
 * work: only where answers are work that may take long, see Talk. { add(words): more for what is running; halt(): stops what runs there and says whether it did; runs(): does something run?; waits(): does a plan or a question wait for words?; place(): where the words belong, given back with each of them }
 * leads: Atlas leads the conversation with questions of its own, as in the home assistant wizard. It speaks first: say('') asks for its first words. "Stop" and "enough" are then
 * answers too while it is quiet, and nothing is looked through for web addresses. With `last` in what say() gives back, the conversation ends when those words were said.
 */
export function liveTalk({ key: where4 = 'home', here, say, asks, keep, cover, goes = () => voiceView()?.answers, tools = null, work = null, leads = false }, live) {
  let chooser = null, byItself = false, pickLink = false, dead = false, mode = '', trouble = '', talk = null, mouth = null, mic = null, run = null, hint = '', skip = false, drawn = '', line = Promise.resolve(), frame = 0, loud = 0, shown = 0, own = true, bye = false, anew = false;
  const hearing = new Map(), held = () => (live.state?.switch?.state ?? 'open') !== 'open', wants = () => needs(voiceView(), { ownVoice: !!voice() && voices().length > 0, lang: locale() ?? 'en' });
  const btn = (key, words, fn, { ico, cls = '' } = {}) => h('button', { type: 'button', class: `btn ${cls}`, 'data-key': key, onclick: fn }, ico ? icon(ico, 16) : null, h('span', { text: words }));

  const button = h('button', { type: 'button', class: `pick-pill live-go${work ? ' small-sign' : ''}`, 'data-key': `${where4}-live`, title: 'Talk with Atlas, and it talks back', onclick: () => press() }, icon('mic', 18), h('span', { text: 'Live conversation' }));
  const pic = shape(), title = h('p', { class: 'live-title', role: 'status' }), says = h('p', { class: 'live-says' }), onAir = h('p', { class: 'live-air' }, h('i', { 'aria-hidden': 'true' }), h('span')), note = h('p', { class: 'live-note', role: 'alert' }), where = h('p', { class: 'live-where' });
  const micName = h('span', { class: 'live-mic-name', translate: 'no' }), micBar = h('span', { class: 'mic-bar', 'aria-hidden': 'true' }, h('i')), micRow = h('button', { type: 'button', class: 'live-mic', 'data-key': 'live-mic', title: 'Choose another microphone', onclick: () => (chooser && !chooser.voices ? pickDone() : pick()) }, icon('mic', 15), micName, micBar, h('span', { class: 'live-mic-do', text: 'Change' })), choose = h('div', { class: 'live-choose', hidden: true }), siteBox = h('div', { class: 'live-choose', hidden: true });
  const whoName = h('span', { class: 'live-mic-name', translate: 'no' }), whoRow = h('button', { type: 'button', class: 'live-mic', 'data-key': 'live-who', title: 'Choose another voice', onclick: () => (chooser?.voices ? pickDone() : pickVoice()) }, icon('speaker', 15), whoName, h('span', { class: 'live-mic-do', text: 'Change' }));
  const toolDo = h('span', { class: 'live-mic-do' }), toolRow = h('button', { type: 'button', class: 'live-mic', role: 'switch', 'data-key': 'live-tools', title: 'It can then open websites, set reminders and more. It asks you before it changes, sends or runs anything.', hidden: true,
    onclick: () => { if (tools.off()) location.hash = '#/tools'; else tools.set(!tools.on()); draw(); } }, icon('tools', 15), h('span', { class: 'live-mic-name', text: 'Let Atlas use tools' }), toolDo);
  /** Does work go on that the person may want to stop? */
  const runs = () => !!work && (!!(talk?.turn && !talk.turn.done) || !!talk?.sending || work.runs());
  const halt = async () => { const t = talk; try { if (await work.halt() && talk === t) t?.say('Stopped.', true); } catch (e) { if (t) t.trouble = e.message; } draw(); };
  const mute = btn('live-mute', '', () => { talk?.mute(!talk.muted); draw(); }), cut = btn('live-cut', '', () => { if (runs()) talk?.haltWork(); else talk?.interrupt(); draw(); }), end = btn('live-end', 'End', () => finish(), { ico: 'cross', cls: 'danger-outline' });
  const stage = h('div', { class: 'live-stage' }, pic.el, h('div', { class: 'live-words' }, h('div', { class: 'live-head' }, title, onAir), says, siteBox, note, micRow, whoRow, toolRow, choose, where), h('div', { class: 'live-acts' }, mute, cut, end));
  const panel = h('section', { class: 'live-talk', hidden: true, 'aria-label': 'Live conversation' });

  // ---------------- beginning and ending

  function press({ computer = false } = {}) {
    if (mode === 'live') return; const v = voiceView(); trouble = '';
    if (!canRecord()) { over(MIC.unable); return; } if (!v) { load(); over(voiceTrouble() || 'One moment, then press again.'); return; }
    const w = wants(); if (w.never || w.hear || (w.speak && !computer)) { mode = 'setup'; draw(); return; }
    if (held()) { over(HOLD); return; } begin(computer);
  }
  async function begin(computer) {
    onlyTalk(me); leave(); hush(); load(); own = !computer; mode = 'live'; hint = ''; skip = false; loud = shown = 0; bye = anew = false; const mine = run = { where: work?.place() };
    mouth = new Mouth({ own: () => own && ownVoice(), voice, rate: () => voiceView()?.settings?.speed, lang: locale, begins: n => { talk?.begins(n); draw(); }, ends: n => { talk?.ends(n); draw(); }, mute: () => { hint = 'There is no voice for this language here, so read it in the chat.'; } });
    mouth.wake(); talk = new Talk(out, () => mouth?.where(), { work: !!work, waits: () => !!work?.waits(), patience: () => voiceView()?.settings?.patience, hears, picks: () => !!asked }); cover(true); asked = null; draw(); end.focus({ preventScroll: true });
    // What listens and what speaks are loaded while the person takes a breath.
    api('/api/home-voice/warm', { method: 'POST', body: { live: true }, noPin: true }).catch(() => { /* said when it is needed */ });
    await listen(mine); if (run === mine && mic) { if (asks()) talk.asks(true); if (leads && !talk.over) talk.send(''); draw(); move(); }
  }
  async function listen(mine) {
    dead = false;
    try {
      const m = await openMic({ ms: 50, gone: () => { if (run === mine && mic === m) over(MIC.none, true); }, pulse: p => { if (run !== mine) return; dead = p === 'dead'; if (dead && !chooser) { pick(); byItself = true; } else if (!dead && chooser && byItself) pickDone(); draw(); }, sound: (c, rate) => { if (run === mine) sound(c, rate); } });
      if (run !== mine) { m.shut(); return; } mic?.shut(); mic = m; m.quiet(talk.muted || talk.phase === 'asks');
    } catch (e) { if (run === mine) over(micTrouble(e), true); }
  }
  /** The list of microphones. Meanwhile nothing that is said goes to Atlas. */
  function pick() { chooser?.close(); byItself = false; chooser = micChooser({ picked: id => { chooseMic(id); pickDone(); const mine = run; listen(mine).then(() => { if (run === mine) draw(); }); } }); swap(choose, chooser.el); choose.hidden = false; draw(); }
  /** The list of voices. What Atlas is saying ends, so that one is heard at a time. */
  function pickVoice() { if (talk?.phase === 'talk') talk.interrupt(); chooser?.close(); byItself = false; chooser = { ...voiceChooser({ picked: pickDone }), voices: true }; swap(choose, chooser.el); choose.hidden = false; draw(); }
  function pickDone() { chooser?.close(); chooser = null; choose.hidden = true; swap(choose); drawn = ''; draw(); }
  /** Closes the microphone and the voice. With words, they stay in sight until the person closes them. */
  function over(words = '', micTold = false) {
    pickLink = micTold;
    const was = panel.contains(document.activeElement); run = null; mic?.shut(); mic = null; if (chooser) pickDone(); dead = false; const t = talk; skip = where4 === 'home' && (!!t?.sending || (!!t?.turn && !t.turn.done)); talk = null; if (t) t.end(); mouth?.close(); mouth = null; for (const x of hearing.values()) x.abort(); hearing.clear(); cancelAnimationFrame(frame);
    trouble = words; mode = words ? 'over' : ''; cover(false); draw(); if (was) (panel.querySelector('button') ?? button).focus({ preventScroll: true });
  }
  const finish = () => { if (mode) over(); };

  // ---------------- a web address that was said

  let asked = null, last = '';                                         // { options, put, typed }: which address is meant?
  const took = host => { last = host.split('/')[0]; window.atlasKeep.set(SITES, JSON.stringify([last, ...sites().filter(x => x !== last)].slice(0, 30))); };
  /** What was said, with its web address put right. '' when the person has to say first which one is meant. */
  function hears(words) {
    if (leads) { talk.question = true; return words; }
    const english = (locale() ?? 'en').startsWith('en'), found = addressIn(words, { known: sites(), last: asked ? asked.options[0] : last, english });
    if (asked) {
      const n = which(words, asked.options.length);
      if (typeof n === 'number') { const { put, options } = asked; asked = null; took(options[n]); return put(options[n]); }
      if (n === 'no') { talk.told = inWords('Then say it again, spell it, or type it.'); return ''; }
      if (/^\W*(?:never ?mind|cancel|forget it|stop)\W*$/i.test(words)) { asked = null; return ''; }
      // Said again: what was asked for stays, and only the address is another one.
      if (found) { const was = asked, short = words.split(/\s+/).length <= 8 || /\b(?:no|meant|spell)/i.test(words), put = short ? was.put : found.put, same = found.options.find(x => was.options.includes(x)); if (found.sure || same) { asked = null; const host = same ?? found.options[0]; took(host); return put(host); } ask({ ...found, put }); return ''; }
      asked = null; return words;
    }
    if (!found) return words; if (found.sure) { took(found.options[0]); return found.put(found.options[0]); }
    ask(found); return '';
  }
  function ask(a) { asked = a; drawn = ''; if (chooser) pickDone(); talk.told = inWords(a.options.length > 1 ? `Did you mean ${a.options[0]}? You see the others on the screen.` : `Did you mean ${a.options[0]}?`); }
  function pickSite(host) { if (!asked || !talk) return; const { put } = asked; asked = null; took(host); talk.quietly(put(host)); draw(); }
  function siteCard() {
    const box = h('input', { type: 'text', id: `${where4}-live-site`, 'data-key': 'live-site', value: asked.options[0], autocomplete: 'off', spellcheck: false, autocapitalize: 'off', dir: 'ltr', maxlength: 300 });
    const form = h('form', { class: 'live-site' }, h('label', { for: box.id, text: 'Or type it' }), h('div', { class: 'row' }, box, h('button', { type: 'submit', class: 'btn small', 'data-key': 'live-site-go', text: 'Use this one' })));
    form.addEventListener('submit', e => { e.preventDefault(); const v = box.value.trim().replace(/^https?:\/\//i, ''); if (/^[^\s/]+\.[^\s]+$/.test(v)) pickSite(v); else box.focus(); });
    return h('div', { class: 'live-sites', role: 'group', 'aria-label': 'Which web address did you mean?' }, asked.options.map((x, i) => h('button', { type: 'button', class: `btn${i ? '' : ' primary'}`, 'data-key': `live-site-${i}`, dir: 'ltr', translate: 'no', text: x, onclick: () => pickSite(x) })),
      btn('live-site-none', 'None of these', () => { asked = null; draw(); }, { cls: 'ghost' }), form);
  }

  // ---------------- what is to be done

  let speed = 16_000;
  function sound(c, rate) {
    speed = rate; loud = loudness(c);
    // A box is open, such as the one for the PIN: nobody is talking to Atlas.
    talk.feed(chooser || document.querySelector('dialog[open]') ? 0 : loud, c.length / rate * 1000, c); draw();
  }
  const inLine = fn => { line = line.then(fn, fn); };
  function out(x) {
    const mine = run, t = talk, still = () => run === mine && !!mine && talk === t;
    if (x.do === 'hear') {
      const stop = new AbortController(); hearing.set(x.id, stop);
      written(wav(raised(x.chunks), speed), stop.signal).then(words => { if (still()) t.heard(x.id, words); }, e => { if (still() && !stop.signal.aborted) t.hearFailed(x.id, { status: e.status, message: e.message }); }).finally(() => { hearing.delete(x.id); if (still()) draw(); });
    } else if (x.do === 'drop') { hearing.get(x.id)?.abort(); hearing.delete(x.id); }
    // One after another: what was heard of the last answer has to be known before the next words.
    else if (x.do === 'send') { hint = ''; bye = false; inLine(async () => { try { const r = await say(x.words, mine?.where); if (still()) { t.sent(r?.turn ?? ''); bye = !!r?.last && !t.sending; if (anew && !t.sending) again(); if (r?.note) for (const p of pieces(inWords(r.note))) t.say(p, true); } else if (r?.turn && where4 === 'home') skip = true; } catch (e) { if (still()) t.sendFailed({ status: e.status, message: e.message, asks: asks(), cancelled: e.cancelled }); else if (!e.cancelled) keep(x.words, mine?.where); } if (still()) draw(); }); }
    else if (x.do === 'stop') inLine(() => api('/api/home-live/stop', { method: 'POST', body: { turn: x.turn, heard: x.heard }, noPin: true }).then(() => { if (x.tell && still()) t.say('Stopped.', true); }, e => { if (x.tell && still()) t.trouble = e.message; }));
    else if (x.do === 'say') mouth?.say(x.seq, x.note ? inWords(x.text) : x.text); else if (x.do === 'forget') mouth?.forget(x.seqs); else if (x.do === 'hold') mouth?.hold(); else if (x.do === 'carry') mouth?.carry(); else if (x.do === 'quiet') mouth?.quiet();
    else if (x.do === 'halt') void halt();
    else if (x.do === 'add') inLine(() => work.add(x.words, mine?.where).then(() => { if (still()) t.added(); else return; draw(); }, e => { if (still()) { t.addFailed(x.words, e.message); draw(); } else keep(x.words, mine?.where); }));
    else if (x.do === 'keep') keep(x.words, mine?.where);
    else if (x.do === 'end' && x.why !== 'person') queueMicrotask(() => { if (still()) over(x.why === 'silence' ? 'I heard nothing for a while, so I stopped listening.' : x.why === 'lost' ? LOST : x.message || HOLD); });
  }

  /** The screen has moved on: what is being said ends, and Atlas asks what is there now. */
  function again() { const t = talk; anew = false; if (!t || t.over) return; t.forgetSound(); t.interrupt(); if (t.sending) anew = true; else t.send(''); draw(); }

  // ---------------- what is seen

  function move() {
    const level = Math.min(1, talk?.phase === 'talk' ? (mouth?.level() ?? 0) * 6 : ['listen', 'hear'].includes(talk?.phase) ? loud * 7 : 0); shown += (level - shown) * 0.3; if (!calm.matches) pic.el.style.setProperty('--level', shown.toFixed(3)); micBar.style.setProperty('--level', talk?.muted ? '0' : Math.min(1, loud * 9).toFixed(3)); if (mode === 'live') frame = requestAnimationFrame(move);
  }
  function draw() {
    if (bye && talk && !talk.busy && !talk.seg) { bye = false; const t = talk; queueMicrotask(() => { if (talk === t) over(); }); }
    // A question takes the place of everything, and no microphone is open then.
    if (chooser && talk?.phase === 'asks') { pickDone(); return; }
    const w = mode === 'setup' ? wants() : null, v = voiceView(), key = JSON.stringify([mode, trouble, talk && [talk.phase, talk.you, talk.atlas, talk.trouble, talk.muted, talk.busy, !!talk.turn?.working, hint, !!mic, mic?.name, dead, !!chooser, !!chooser?.voices, asked?.options, voiceName(), runs(), tools?.on(), tools?.off()], goes(), w && [w, v?.own, v?.talker, v?.mayGet]]); if (key === drawn) return; drawn = key;
    panel.hidden = !mode; panel.classList.toggle('on', mode === 'live'); if (!mode) { swap(panel); return; }
    if (mode === 'live') { if (stage.parentNode !== panel) swap(panel, stage); drawTalk(); return; }
    const close = h('button', { type: 'button', class: 'home-file-off', 'aria-label': 'Close', title: 'Close', 'data-key': 'live-close', onclick: finish }, icon('cross', 14));
    if (mode === 'over') { swap(panel, h('div', { class: 'live-bar' }, icon('info', 18), h('p', { role: 'alert', text: trouble }), pickLink ? h('a', { href: SETUP, 'data-key': 'live-mic-pick', text: 'Choose the microphone' }) : null, btn('live-again', 'Talk again', () => press(), { cls: 'small' }), close)); return; }
    drawSetup(w, v, close);
  }
  /** Where the words go, when that is not a model on this PC. */
  function goesTo() { const a = goes(); return !a ? '' : a.away === 'web' ? `Your words go to ${a.name} on the internet, which writes the answers. The sound stays here.` : `Your words go to ${a.name} on another PC, which writes the answers. The sound stays here.`; }
  function drawTalk() {
    // The sign tells the truth: when it says off, the microphone lets nothing in.
    mic?.quiet(talk.muted || talk.phase === 'asks');
    const p = mic || talk.phase === 'asks' ? talk.phase : 'wait', [ico, words, help] = SAYS[p] ?? ['clock', 'One moment, then talk...', ''], calling = p === 'think' && talk.turn?.working;
    const which4 = asked && p !== 'asks';
    panel.dataset.now = p; swap(pic.sign, icon(ico, 34)); siteBox.hidden = !which4; const sitesNow = which4 ? asked.options.join(' ') : ''; if (siteBox.dataset.now !== sitesNow) { siteBox.dataset.now = sitesNow; swap(siteBox, which4 ? siteCard() : null); }
    title.textContent = which4 && !chooser ? 'Which web address did you mean?' : chooser?.voices ? 'Choose the voice' : chooser ? 'Choose the microphone' : calling ? 'Atlas is working on it' : words;
    // While Atlas speaks, its words. Else what it heard last.
    const mine = p !== 'talk' && !talk.held && talk.you && (p !== 'listen' || !talk.atlas), text = which4 || p === 'asks' || p === 'mute' || p === 'wait' ? '' : mine ? talk.you : talk.atlas;
    swap(says, text ? [h('span', { class: 'live-who', text: mine ? 'You' : 'Atlas' }), h('span', { dir: 'auto', translate: 'no', text })] : h('span', { class: 'live-help', text: chooser ? 'What you say now is not sent.' : which4 ? 'Press it, say "yes" or "the second one", or say it again.' : help })); says.classList.toggle('mine', !!mine);
    const a = goesTo(); where.textContent = a; where.hidden = !a;
    micRow.hidden = !mic || !!chooser?.voices || !!which4; micName.textContent = mic?.name || 'Microphone'; const open4 = [!!chooser && !chooser.voices, !!chooser?.voices]; for (const [i, row] of [micRow, whoRow].entries()) { row.setAttribute('aria-expanded', String(open4[i])); row.lastChild.textContent = open4[i] ? 'Done' : 'Change'; } whoName.textContent = voiceName(); whoRow.hidden = !mic || !whoName.textContent || (!!chooser && !chooser.voices) || !!which4;
    toolRow.hidden = !tools || !mic || !!chooser || !!which4; if (tools) { const off4 = tools.off(), on4 = !off4 && tools.on(); toolRow.setAttribute('aria-checked', String(on4)); toolDo.textContent = off4 ? 'Off for all of Atlas' : on4 ? 'On' : 'Off'; }
    const none = dead && !talk.muted && p !== 'asks' ? MIC.dead(mic?.name) : ''; note.classList.toggle('bad', !!none);
    note.textContent = none || talk.trouble || hint; note.hidden = !note.textContent;
    const off = !chooser && (talk.muted || p === 'asks' || !mic); onAir.classList.toggle('off', off); onAir.lastChild.textContent = off ? 'Microphone off' : 'Microphone on';
    swap(mute, icon('mic', 16), h('span', { text: talk.muted ? 'Turn microphone on' : 'Mute microphone' })); mute.setAttribute('aria-pressed', String(talk.muted)); const ran = runs(); swap(cut, icon('stop', 16), h('span', { text: ran ? 'Stop the work' : 'Interrupt' })); cut.disabled = !talk.busy && !ran;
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
      acts = v.mayGet ? [btn('live-get', w.hear && w.speak ? 'Download both' : 'Download', e => act(e.currentTarget, async () => { if (w.hear) await getEars(); if (w.speak) await getVoice(); }), { ico: 'download' })] : [h('span', { class: 'hint' }, 'Downloads are turned off. ', h('a', { href: '#/settings/downloads', 'data-key': 'live-net', text: 'See the setting' }))];
      if (!w.hear && voice()) acts.push(btn('live-computer', 'Use a voice of this computer', () => press({ computer: true }), { cls: 'ghost' }));
    }
    swap(panel, h('div', { class: 'live-setup' }, h('div', { class: 'live-setup-top' }, h('h2', { text: 'Live conversation' }), close), w.problem && !w.doing ? h('p', { class: 'note bad', role: 'alert', text: w.problem }) : null, h('p', { class: 'home-p', role: 'status', text: words }),
      rows.map(([text, percent]) => h('div', { class: 'live-row' }, h('p', { text }), h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: `width:${percent ?? 100}%` })))),
      goesTo() ? h('p', { class: 'hint', text: goesTo() }) : null, w.any && w.speak && !w.knows ? h('p', { class: 'hint', text: 'These voices speak English. Atlas reads other languages with a voice of this computer, and there is none for yours.' }) : null, h('div', { class: 'row wrap' }, acts)));
  }

  // ---------------- what comes in by itself

  live.on('home-live', e => { if (!talk) return; talk.event(e); draw(); });
  live.on('state', () => { if (!talk) return; if (held()) { over(HOLD); return; } talk.asks(asks()); draw(); });
  live.on('connection', on => { if (!on && talk) { talk.lost(); draw(); } });
  // Whoever leaves the screen is no longer listened to.
  // A short look at something else, such as at the page Atlas has made, does not end it.
  let away = 0;
  document.addEventListener('visibilitychange', () => { clearTimeout(away); if (document.hidden && mode === 'live') away = setTimeout(() => { if (document.hidden && mode === 'live') over('The conversation ended, because Atlas was out of sight for a minute.'); }, 60_000); });
  window.addEventListener('hashchange', () => { if (!here()) finish(); else if (where4 === 'home' && voiceView() && mayBegin()) press(); });
  window.addEventListener('pagehide', finish);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && mode === 'live' && !e.defaultPrevented && !document.querySelector('dialog[open]')) { e.preventDefault(); over(); } });
  watch(() => { button.hidden = !!work && onlyWrites(); if (where4 === 'home' && here() && voiceView() && mayBegin()) press(); draw(); });
  const me = { end: () => finish(),
    /** Does the conversation go on? answer: a line of the chat asks, whether it is said by the conversation or was cut off with it. */
    on: answer => { if (answer && skip && !talk) { skip = false; return true; } return !!talk; },
    note: parts => { for (const x of parts) talk?.say(x, true); }, sees: () => mode === 'setup',
  };
  joinTalk(me);
  return { button, panel, /** It belongs to something else now. */ moved: () => finish(), on: () => mode === 'live', again, /** Something for the person that is not in an answer: said aloud while the conversation goes on. */ tell: text => { if (talk) for (const p of pieces(inWords(text))) talk.say(p, true); } };
}
