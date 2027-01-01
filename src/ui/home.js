// Home: the household assistant. A chat for reminders, searches and games, and a tab for searches and one for games and polls.
// Everything here can also be asked from a chat app; the core does the work either way.
import { h, swap, api, act, toast, notice, modal, confirmBox, plural, num, ago, who } from './util.js';
import { need } from './page-settings.js';
import { locale } from './words.js';
import { icon, mark } from './icons.js';
import { follow, keepNodes } from './follow.js';
import { codeBar, copyText, downloadText, saveCopy } from './answer-tools.js';
import { renderMarkdown } from './ws-markdown.js';
import { enlarges, pictureActions, pictureImg } from './picture-keep.js';
import { drawn } from './ask-pictures.js';
import { place, sync as showQuestion, toolLine, toolNow } from './approvals.js';
import { readButton, talkBox } from './home-voice.js';
import { liveTalk } from './home-live.js';
import { earlierButton, openTalks, whenGone } from './talks.js';
import { openReminder, plainText, plainWhen } from './reminders.js';
import { unfinished } from './home-setup.js';
import { addTip, tipBox } from './tips.js';

let live = null;
let view = null, error = '';
let timer = 0, asked = 0;
const screens = [];            // the three tabs: { root, draw }

const open = () => screens.some(s => !s.root.hidden);
function later() { if (!open()) return; clearTimeout(timer); timer = setTimeout(load, 250); }
async function load() {
  const mine = ++asked;
  try { const v = await api('/api/home', { noPin: true }); if (mine !== asked) return; view = v; error = ''; }
  catch (e) { if (mine !== asked) return; error = e.message; }
  draw();
}
function draw() { for (const s of screens) if (!s.root.hidden) s.draw(); }

/** What all three tabs need from the live connection, set up once. */
function wire(l) {
  if (live) return;
  live = l;
  let seen = '';
  live.on('state', st => { const k = JSON.stringify([st.parts?.home, st.parts?.reminders, st.parts?.lists, st.parts?.channels, st.safety, (st.brains || []).length]); if (k !== seen) { seen = k; later(); } });
  live.on('home', e => {
    if (!view) return;
    if (e.line && !view.talk.some(t => t.id === e.line.id)) view.talk.push(e.line);
    if ('typing' in e) view.typing = e.typing;
    draw();
  });
  live.on('home-news', n => {
    later();
    // Whoever has the chat or the searches in front of them sees it there.
    if (!document.hidden && screens.slice(0, 2).some(s => !s.root.hidden)) return;
    const mine = n.userId === 'owner';
    notice(mine ? n.title : `${n.title}, for ${view?.people.find(p => p.id === n.userId)?.name || who(n.userId)}`, [...n.lines, n.more ? `And ${n.more} more. They are on the Home screen, under Searches.` : 'See it on the Home screen, under Searches.'], { ico: icon('search', 20), key: 'find-' + n.id });
  });
  live.on('reminder', later);
  whenGone(live, later);
  live.on('connection', on => { if (on) later(); });      // what was said in the meantime
  live.on('look', draw);
}
const screen = (root, drawIt) => { screens.push({ root, draw: drawIt }); };
const loading = () => (error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'One moment...' }));
const money = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
const away = (url, text, cls) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: cls || null }, text);
const say = (text, voice = false) => api('/api/home/say', { method: 'POST', body: { text, ...(voice ? { voice } : {}) } });
const isText = b => b.caps?.text;

/** Draws a screen whose boxes are kept and only put in place again. The one being typed in keeps the keyboard, and its place in the words. */
export function steady(drawIt) {
  const at = document.activeElement;
  drawIt();
  if (at !== document.activeElement && at?.isConnected && at !== document.body) at.focus({ preventScroll: true });
}

/** Setup that folds itself away once it is done, and is opened by itself while something is missing, until the person opens or folds it. */
export function setupFold(id, title, cls = '') {
  const meta = h('span', { class: 'home-fold-meta' }), body = h('div', { class: 'home-fold-body' });
  let own = false, was = null;
  const el = h('details', { class: `home-fold ${cls}`, id }, h('summary', { 'data-key': id + '-fold' }, icon('down', 15), h('h2', { text: title }), meta), body);
  el.querySelector('summary').addEventListener('click', () => { own = true; });
  return { el, meta, body, need(missing) { if (missing !== was) { own = false; was = missing; } if (!own) el.open = missing; } };
}

/** Words with the web addresses in them as links. Nothing else in them is ever read as anything but words. */
function withLinks(text) {
  const out = []; let from = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)]/g)) { out.push(text.slice(from, m.index), away(m[0], m[0])); from = m.index + m[0].length; }
  out.push(text.slice(from));
  return out;
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The core writes a time as "Thursday 24 December 2026 at 09:00". Here it stands the way this person reads a clock. at: when it was said. */
function inClock(text, at) {
  return text.replace(/\b(?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day (\d{1,2}) ([A-Z][a-z]+) (\d{4}) at (\d\d):(\d\d)\b/g, (all, day, month, year, hour, min, from) => {
    const m = MONTHS.indexOf(month); if (m < 0) return all;
    const when = plainWhen(new Date(Number(year), m, Number(day), Number(hour), Number(min)).getTime(), at);
    return /[a-z,] $/.test(text.slice(0, from)) ? when.replace(/^(?:Today|Tomorrow|Yesterday)/, w => w.toLowerCase()) : when;
  });
}
/** An answer, laid out. Nothing in it is ever read as anything but words (ws-markdown.js). */
const laidOut = t => renderMarkdown(inClock(t.text, t.at), { said: true, code: (block, pre) => codeBar(block, pre, { save: saveCopy }) }).el;

// ---------------- the assistant ----------------

const CHIPS = [
  ['bell', 'Set a reminder', 'Remind me tomorrow at 9am to '],
  ['search', 'Find something', '.find standing desk under 300'],
  ['car', 'Find a car', '.car 2015-2020 honda civic under 15000 near '],
  ['wand', 'Look something up', '.research which robot vacuum is best for dog hair'],
  ['clock', 'What is on near me', '.events in Austin this weekend'],
  ['game', 'Play trivia', '.trivia space 5 easy'],
  ['info', 'What can you do?', '.help'],
];
const a = {};
const bubbles = new Map();

export const assistant = {
  init(el, l) {
    wire(l);
    a.log = h('div', { class: 'chat-log home-log', role: 'log', 'aria-live': 'polite', 'aria-label': 'Conversation with your home assistant', tabindex: '0' });
    a.follow = follow(a.log);
    a.input = h('textarea', { id: 'home-say', rows: 1, maxlength: 12000, 'data-key': 'home-say', placeholder: 'For example: remind me in 20 minutes to take the bread out' });
    a.input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); a.form.requestSubmit(); } });
    a.send = h('button', { type: 'submit', class: 'btn primary round', 'data-key': 'home-send', title: 'Send' }, h('span', { class: 'sr-only', text: 'Send' }), icon('send', 18));
    a.clear = h('button', { type: 'button', class: 'btn small', 'data-key': 'home-clear', hidden: true }, icon('plus', 16), h('span', { text: 'New conversation' }));
    a.clear.addEventListener('click', () => act(a.clear, async () => { const kept = view?.conversation; await api('/api/home/clear', { method: 'POST', body: {} }); if (view) { view.conversation = ''; view.talk = []; view.typing = false; } draw(); load(); a.input.focus({ preventScroll: true });
      toast(kept ? 'A new conversation. The last one is under "Earlier conversations".' : 'A new conversation.', { undo: async () => { try { await api('/api/home/clear/undo', { method: 'POST', body: {} }); await load(); a.follow.jump(); } catch (e) { toast(e.message, true); } } }); }));
    a.earlier = earlierButton('home-earlier', () => openTalks({ place: 'home', current: () => view?.conversation || '', open: async id => { await api('/api/home/go-on', { method: 'POST', body: { id } }); await load(); a.follow.jump(); } }));
    a.chips = h('div', { class: 'home-chips try-examples', id: 'home-chips', role: 'group' });
    a.more = h('button', { type: 'button', class: 'pick-pill', 'data-key': 'home-examples', 'aria-controls': 'home-chips', onclick: () => { a.wide = !a.wide; drawChips(); a.follow.wrote(); } }, icon('wand', 16), h('span', { text: 'Examples' }));
    a.now = h('div', { class: 'home-now' });
    a.pick = h('input', { type: 'file', multiple: true, hidden: true, accept: ACCEPT, 'aria-hidden': 'true', tabindex: -1, onchange: e => { attach([...e.target.files]); e.target.value = ''; } });
    a.add = h('button', { type: 'button', class: 'pick-pill home-add', 'data-key': 'home-attach', title: 'Attach a picture or a document. You can also paste one, or drop it here.', onclick: () => a.pick.click() }, icon('plus', 17), h('span', { text: 'Attach' }));
    a.files = h('div', { class: 'home-files', hidden: true });
    a.voice = talkBox({ key: 'home', input: () => a.input, here: () => location.hash === '#/home', send: () => send(a.input.value) }, l);
    a.live = liveTalk({
      here: () => location.hash === '#/home', cover: on => { a.form.hidden = on; a.follow.wrote(); },
      say: text => { a.trouble.hidden = true; a.follow.start(); return api('/api/home/say', { method: 'POST', body: { text, voice: true, live: true } }); },
      asks: () => working().some(j => (live.state?.approvals || []).some(q => q.jobId === j.id || q.root === j.id)),
      keep: text => { a.input.value = [a.input.value.trimEnd(), text].filter(Boolean).join('\n'); },
    }, l);
    a.form = h('form', { class: 'home-form', onsubmit: e => { e.preventDefault(); send(a.input.value); } }, h('div', { class: 'composer' },
      h('label', { for: 'home-say', class: 'sr-only', text: 'Your message' }), a.files, a.input, a.pick,
      h('div', { class: 'composer-row' }, a.add, a.more, h('span', { class: 'grow' }), a.live.button, a.voice.button, a.send)));
    takesFiles();
    // A press anywhere in the box that is not a control goes to the words.
    a.form.firstElementChild.addEventListener('click', e => { if (!e.target.closest('button, label, textarea')) a.input.focus(); });
    a.trouble = h('p', { class: 'note bad', role: 'alert', hidden: true });
    a.soon = h('section', { id: 'home-soon' });
    a.lists = h('section', { id: 'home-side-lists' });
    a.watch = h('section', { id: 'home-watch' });
    a.phone = h('section', { id: 'home-phone' });
    a.setup = h('section', { id: 'home-setup-link', hidden: true }, h('p', { class: 'home-p' }, h('a', { href: '#/home/setup', 'data-key': 'home-setup-side', text: 'Let Atlas set up your day' })));
    addTip('home', { id: 'home-setup', icon: 'wand', title: 'Let Atlas set up your day', text: 'Atlas asks about your day, and builds your summary, your reminders and more from the answers.', button: 'Start',
      run: () => { location.hash = '#/home/setup'; }, on: () => a.wizard === false, fits: () => a.wizard === true && !!view?.talk.length });      // an empty conversation has the card
    a.tips = tipBox('home', { calm: () => location.hash === '#/home' && !!view && !view.typing && !view.game && !working().length && !a.form.hidden && !a.input.value.trim() });
    a.side = h('div', { class: 'home-side' }, a.soon, a.lists, a.watch, a.phone, a.setup);
    el.append(
      h('div', { class: 'page-head' }, h('h1', { text: 'Home assistant' }), a.earlier, a.clear),
      h('div', { class: 'home-ask' },
        h('div', { class: 'home-talk' }, a.log, h('div', { class: 'home-foot' }, a.trouble, a.now, a.tips.el, a.live.panel, a.voice.bar, a.form)),
        a.side));
    new ResizeObserver(fitSide).observe(a.side);
    screen(el, drawAssistant);
    // A question Atlas has about a request from here stands here, with its buttons.
    place({ find: id => (working().some(j => j.id === id) ? a.askEl : null), has: id => working().some(j => j.id === id), follow: card => a.follow.show(card), go: () => { location.hash = '#/home'; } });
    l.on('state', () => { if (!view || el.hidden) return; if (!!a.typing?.isConnected !== (view.typing || working().length > 0)) drawAssistant(); else drawDoing(); });
  },
  show() { load(); a.follow.jump(); unfinished().then(on => { if (a.wizard === on) return; a.wizard = on; if (view) drawAssistant(); }); },
};

async function send(text, btn = a.send) {
  const files = btn === a.send ? [...held] : [];
  text = text.trim(); if (!(text || files.length) || btn.disabled) return;
  if (files.some(f => !f.id)) { toast('One moment: your file is still being read.'); return; }
  btn.disabled = true; a.trouble.hidden = true; a.follow.start();
  try {
    if (files.length) { await api('/api/home-files/say', { method: 'POST', body: { text, files: files.map(f => f.id) } }); held = held.filter(f => !files.includes(f)); drawFiles(); }
    else await say(text, btn === a.send && a.voice.heard());
    if (!view?.conversation) later();
    if (a.input.value.trim() === text) { a.input.value = ''; a.voice.sent(); }
  }
  // The box says already why a picture cannot be looked at. It is asked again each time, because a model that can see may have been added.
  catch (e) { if (e.status === 409 && files.some(f => f.blind)) toast('Take the picture off first, or add a model that can see it.', true); else if (!e.cancelled) { a.trouble.textContent = e.message; a.trouble.hidden = false; } }
  btn.disabled = false;
  if (btn === a.send) a.input.focus();
}

// Pictures and documents that go with the next words. They are read by the core as soon as they are chosen, so that what does not work is said at once.
const MOST_FILES = 4, MOST_BYTES = 25_000_000, ACCEPT = 'image/png,image/jpeg,image/webp,.pdf,.txt,.md,.csv,.html,.htm,application/pdf,text/plain,text/markdown,text/csv,text/html';
let held = [];           // { name, id?, pic?, word?, note?, blind?, of?, unit? }: without an id it is still being read
const base64 = blob => new Promise((ok, bad) => { const r = new FileReader(); r.addEventListener('load', () => ok(String(r.result).replace(/^[^,]*,/, ''))); r.addEventListener('error', () => bad(new Error('That file could not be read.'))); r.readAsDataURL(blob); });
async function attach(files) {
  a.trouble.hidden = true;
  for (const blob of files) {
    if (held.length >= MOST_FILES) { toast(`At most ${MOST_FILES} files go with one message.`, true); break; }
    const f = { name: blob.name || 'Pasted picture' }; held.push(f); drawFiles();
    try {
      let data;
      if (/^image\//.test(blob.type)) { const d = await drawn(blob); f.pic = d.url; drawFiles(); data = d.url.replace(/^[^,]*,/, ''); }
      else { if (blob.size > MOST_BYTES) throw new Error('This file is too big. I read PDFs of up to 25 MB.'); data = await base64(blob); }
      const got = await api('/api/home-files', { method: 'POST', body: { name: f.name, data } });
      if (held.includes(f)) Object.assign(f, got); else api('/api/home-files/' + got.id, { method: 'DELETE' }).catch(() => {});
    } catch (e) { held = held.filter(x => x !== f); if (!e.cancelled) { a.trouble.textContent = `${f.name}: ${e.message}`; a.trouble.hidden = false; } }
    drawFiles();
  }
  a.input.focus();
}
function takeOff(f) { held = held.filter(x => x !== f); if (f.id) api('/api/home-files/' + f.id, { method: 'DELETE' }).catch(() => {}); drawFiles(); }
function drawFiles() {
  a.files.hidden = !held.length; a.add.disabled = held.length >= MOST_FILES;
  const words = [...new Set(held.filter(f => f.id && !f.blind).map(f => f.word))], blind = held.find(f => f.blind);
  swap(a.files, h('ul', { 'aria-label': 'What goes with your message' }, held.map((f, i) => h('li', { class: 'home-file' },
    f.pic ? h('img', { src: f.pic, alt: '' }) : icon('file', 20),
    h('span', { class: 'home-file-words' }, h('span', { class: 'home-file-name', text: f.name }), f.id ? f.kind === 'paper' && f.unit === 'page' ? h('span', { class: 'row-sub', text: plural(f.of, 'page') }) : null : h('span', { class: 'row-sub', text: 'Reading...' })),
    h('button', { type: 'button', class: 'home-file-off', 'data-key': 'home-file-off-' + i, title: 'Take this off', 'aria-label': `Take ${f.name} off`, onclick: () => { takeOff(f); a.input.focus(); } }, icon('cross', 14))))),
  held.filter(f => f.note).map(f => h('p', { class: 'home-file-note', text: f.note })),
  blind ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', {}, blind.word, ' ', h('a', { href: '#/models', 'data-key': 'home-file-models', text: 'Open Models' }))) : null,
  words.map(w => h('p', { class: 'home-file-note', role: 'status', text: w })));
}
/** Pasting into the box, and dropping anywhere on the conversation. Words go where they always went. */
function takesFiles() {
  const files = l => [...(l || [])].filter(x => x.kind === undefined || x.kind === 'file').map(x => (x.getAsFile ? x.getAsFile() : x)).filter(Boolean), has = e => [...(e.dataTransfer?.types || [])].includes('Files');
  a.input.addEventListener('paste', e => { const got = files(e.clipboardData?.items); if (got.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); attach(got); } });
  for (const el of [a.log, a.form]) {
    el.addEventListener('dragover', e => { if (has(e)) { e.preventDefault(); a.form.classList.add('home-over'); } });
    el.addEventListener('dragleave', () => a.form.classList.remove('home-over'));
    el.addEventListener('drop', e => { a.form.classList.remove('home-over'); if (!has(e)) return; e.preventDefault(); attach(files(e.dataTransfer.files)); });
  }
}
/** What the person sent, in their line. A picture the conversation no longer holds is only named. */
function givenOf(g) {
  const chip = () => h('span', { class: 'home-file' }, icon(g.kind === 'picture' ? 'picture' : 'file', 18), h('span', { class: 'home-file-name', text: g.name }));
  if (g.kind !== 'picture') return chip();
  const img = enlarges(h('img', { class: 'home-pic', src: `/api/home-files/${g.id}/picture`, alt: g.name }));
  img.addEventListener('error', () => img.replaceWith(chip()));
  return img;
}

const copyButton = t => h('button', { type: 'button', class: 'voice-read', 'data-key': 'home-copy-' + t.id, title: 'Copy answer', 'aria-label': 'Copy answer', onclick: () => copyText(t.text, 'Answer copied') }, icon('file', 15));
function bubble(t) {
  let el = bubbles.get(t.id);
  if (!el) {
    el = h('div', { class: `msg ${t.from === 'you' ? 'user' : 'brain'}` },
      h('div', { class: 'who' }, t.from === 'you' ? 'You' : 'Atlas', h('span', { class: 'home-at', text: new Date(t.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) }), t.from === 'atlas' && t.text ? [readButton(t), copyButton(t)] : null),
      t.given ? h('div', { class: 'home-given' }, t.given.map(givenOf)) : null,
      t.names ? h('div', { class: 'home-given' }, t.names.map(name => h('span', { class: 'home-file', title: 'Only the name of this file was kept.' }, icon('file', 18), h('span', { class: 'home-file-name', translate: 'no', text: name })))) : null,
      t.picture ? [t.made && !t.picture.startsWith('data:') ? pictureImg(t.made, 'home-pic', t.text || 'A picture Atlas made') : enlarges(h('img', { class: 'home-pic', src: t.picture, alt: t.text || 'A picture Atlas made' })), t.made ? pictureActions(t.made) : null] : null,
      t.file ? h('div', { class: 'text' }, h('button', { type: 'button', class: 'btn small', 'data-key': 'home-file-' + t.id, onclick: () => downloadText(t.file.name, t.file.text) }, icon('download', 16), h('span', { text: t.file.name }))) : null,
      t.text ? t.from === 'you' ? h('div', { class: 'text', text: t.text }) : h('div', { class: 'text rich' }, laidOut(t)) : null);
    bubbles.set(t.id, el);
  }
  return el;
}

function drawAssistant() {
  if (!view) { swap(a.log, loading()); return; }
  const ids = new Set(view.talk.map(t => t.id));
  for (const id of bubbles.keys()) if (!ids.has(id)) bubbles.delete(id);
  a.hello ||= h('div', { class: 'try-hello' }, mark(52), h('h2', { text: 'What can I do for you?' }), h('p', { text: 'Reminders, searches and games in one place. Write to it here, or from a chat app on your phone.' }));
  // The questions about the day are offered here until they were answered once and set up.
  a.card ||= h('a', { class: 'hs-card', href: '#/home/setup', 'data-key': 'home-setup-go' }, icon('wand', 22), h('span', {}, h('strong', { text: 'Let Atlas set up your day' }), h('span', { text: 'A few short questions, and it runs with you.' })), icon('right', 16));
  if (!a.wizard) a.card.remove(); else if (!a.card.parentNode) a.hello.querySelector('p').after(a.card);
  if (!a.typing) {
    a.doing = h('div', { class: 'msg-extra' }); a.askEl = h('div', { class: 'approval-slot' });
    a.stop = h('button', { type: 'button', class: 'btn small', 'data-key': 'home-stop' }, icon('stop', 15), h('span', { text: 'Stop' }));
    a.stop.addEventListener('click', () => act(a.stop, async () => { for (const j of working()) await api(`/api/jobs/${encodeURIComponent(j.id)}/stop`, { method: 'POST' }); }));
    a.typing = h('div', { class: 'msg brain' }, h('div', { class: 'who', text: 'Atlas' }), h('div', { class: 'text typing', text: '...' }), a.doing, a.askEl, h('div', { class: 'home-stop' }, a.stop));
  }
  // One of two requests may be done while the other still works, or asks something.
  const busy = view.typing || working().length > 0, nodes = view.talk.length || busy ? [...view.talk.map(bubble), ...(busy ? [a.typing] : [])] : [a.hello];
  a.clear.hidden = !view.talk.length;
  const last = nodes.at(-1), grew = last !== a.last || nodes.length !== a.count; a.last = last; a.count = nodes.length;
  keepNodes(a.log, nodes);
  if (grew) a.follow.wrote();
  drawDoing(); drawChips(); drawSide(); a.tips.check();
  if (a.next) { const t = a.next; a.next = ''; fill(t); }
}

/** What was asked here and is not answered yet. A request that was set for a time is told when it is done. */
const working = () => (live?.state?.jobs || []).filter(j => j.space === 'home:pc' && j.userId === 'owner' && !j.later && !j.helperOf && !j.result);
/** What Atlas is doing for it this moment, under its dots, and the way to stop it. */
function drawDoing() {
  if (!a.typing) return;
  const jobs = working(), job = jobs.find(j => j.tool) || jobs[0], tool = job && toolNow(live.state, job), step = live.state?.parts?.browserControl?.now;
  // In the browser the step itself is told, such as which button is pressed at which site.
  const said = tool?.state === 'working' && step?.job === job.id ? { ...tool, own: true, title: `In the browser: ${step.words}` } : tool, key = JSON.stringify([said?.state, said?.title, jobs.length]);
  a.stop.parentNode.hidden = !jobs.length;
  if (a.doing.dataset.now === key) return;
  a.doing.dataset.now = key; swap(a.doing, toolLine(said)); showQuestion();
  if (a.typing.isConnected) a.follow.wrote();
}
/** Another tab puts an example in the box of the assistant. */
export function suggest(text) { a.next = text; location.hash = '#/home'; }

function drawChips() {
  const g = view.game, talking = !!(view.talk.length || view.typing);
  // Nothing said yet: the examples stand under the greeting. Later they are one press away. What a game needs is always there.
  const home = talking || g ? a.now : a.hello;
  if (a.chips.parentNode !== home) home.append(a.chips);
  a.chips.hidden = talking && !g && !a.wide;
  a.more.hidden = !talking || !!g; a.more.classList.toggle('on', !!a.wide); a.more.setAttribute('aria-expanded', String(!!a.wide));
  const key = g?.kind === 'trivia' ? `t${g.at}` : g?.kind || '';
  if (a.chips.dataset.for === key && a.chips.firstChild) return;
  a.chips.dataset.for = key;
  a.chips.setAttribute('aria-label', g ? 'The game that is on' : 'Examples');
  const chip = (k, ico, word, press) => h('button', { type: 'button', class: 'btn small', 'data-key': 'home-chip-' + k, onclick: press }, ico ? icon(ico, 16) : null, h('span', { text: word }));
  const now = (k, word, text) => { const b = chip(k, null, word, () => send(text, b)); return b; };
  if (g?.kind === 'trivia') swap(a.chips, g.choices.map((c, i) => now('abcd'[i], `${'ABCD'[i]}. ${c}`, '.' + 'abcd'[i])), now('next', 'Skip', '.next'), now('stop', 'End the game', '.stop'));
  else if (g) swap(a.chips, g.kind === 'price' ? chip('guess', 'game', 'Guess', () => fill('.guess ')) : null, g.kind === 'price' && !g.solo ? now('done', 'Show the price', '.done') : null, now('stop', g.kind === 'making' ? 'Stop' : 'End the game', '.stop'));
  else swap(a.chips, CHIPS.map(([ico, word, text]) => chip(ico, ico, word, () => (text === '.help' ? send(text) : fill(text)))));
}
/** Puts an example in the box, never over words the person typed. */
function fill(text) { a.wide = false; drawChips(); const has = a.input.value; if (has.trim() && has !== a.filled) { toast('Your words are still in the box. Send them or clear them first.'); a.input.focus(); return; } a.filled = text; a.input.value = text; a.input.focus(); a.input.setSelectionRange(text.length, text.length); }

const soonWhen = (ms, now) => {
  const d = new Date(ms), n = new Date(now), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), days = Math.round((day(d) - day(n)) / 86_400_000);
  return `${days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`;
};

const FEW = 3; let few = FEW;      // lines of each part at the side: fewer in a low window
const moreLine = (n, href) => (n > 0 ? h('p', { class: 'home-more' }, h('a', { href, text: `And ${n} more` })) : null);
function drawSoon() {
  const some = view.reminders.slice(0, few);
  swap(a.soon, h('div', { class: 'panel-head' }, h('h2', { text: 'Coming up' }), h('a', { class: 'panel-meta', href: '#/home/reminders', 'data-key': 'home-all-rem', text: 'All reminders' })),
    some.length ? h('ul', { class: 'home-list' }, some.map(r => h('li', {}, h('button', { type: 'button', class: 'home-soon-go', title: 'Open this reminder', 'data-key': 'home-rem-' + r.id, onclick: () => openReminder(r.id) }, h('span', { class: 'home-when', text: soonWhen(r.dueAt, view.now) }), h('span', { class: 'rem-text home-short', text: plainText(r.text) })))))
      : h('p', { class: 'empty', text: 'No reminders are waiting.' }), moreLine(view.waiting - some.length, '#/home/reminders'));
}
/** The first lists with something on them. Ticking and the rest are on their own tab. */
function drawLists() {
  swap(a.lists, h('div', { class: 'panel-head' }, h('h2', { text: 'Lists' }), h('a', { class: 'panel-meta', href: '#/home/lists', 'data-key': 'home-all-lists', text: 'All lists' })),
    view.lists.length ? view.lists.map(l => [h('h3', { ...(l.own ? { translate: 'no', dir: 'auto' } : {}), text: l.name }), h('ul', { class: 'home-list' }, l.open.slice(0, few).map(t => h('li', {}, h('span', { class: 'home-short', translate: 'no', dir: 'auto', text: t })))), moreLine(l.count - Math.min(few, l.open.length), '#/home/lists')])
      : h('p', { class: 'empty', text: 'Nothing is on your lists.' }));
}
/** No scroll bar of its own beside the conversation: in a low window the hint about the phone gives way first, then the later lines, then the searches. */
function fitSide() {
  const el = a.side; if (!view || !el.clientHeight) return;
  for (const [hidden, lines] of [[0, 3], [1, 3], [1, 2], [1, 1], [2, 1]]) {
    a.phone.hidden = hidden > 0; a.watch.hidden = hidden > 1; if (lines !== few) { few = lines; drawLines(); }
    el.classList.remove('full'); if (el.scrollHeight <= el.clientHeight + 1) return;
  }
  el.classList.add('full');        // very large letters in a very low window: everything can still be reached
}

function drawLines() {
  drawSoon(); drawLists();
  const s = view.searches.filter(x => !x.paused);
  swap(a.watch, h('div', { class: 'panel-head' }, h('h2', { text: 'Watching for' }), h('a', { class: 'panel-meta', href: '#/home/searches', 'data-key': 'home-all-find', text: 'All searches' })),
    s.length ? h('ul', { class: 'home-list' }, s.slice(0, few).map(x => h('li', {}, h('span', { class: 'home-short', text: x.words }), h('span', { class: 'row-sub', text: x.found[0] ? `Cheapest now ${money(Math.min(...x.found.map(f => f.price)))}` : 'Nothing found yet' }))))
      : h('p', { class: 'empty', text: 'Atlas is not looking for anything.' }));
}
function drawSide() {
  a.setup.hidden = !a.wizard || !view.talk.length;      // an empty conversation has the card
  drawLines();
  const on = live.state?.parts?.channels?.matrix === 'on' || Object.values(live.state?.parts?.['chat-apps'] ?? {}).includes('on'), rooms = view.rooms.length;
  swap(a.phone, h('div', { class: 'panel-head' }, h('h2', { text: 'On your phone' })),
    h('p', { class: 'home-p', text: rooms ? `Atlas is in ${plural(rooms, 'chat room')}. Everything here works there too, with the same words. Send .help for the list.` : on ? 'Chat is on. Invite Atlas to a room in your chat app, and everything here works there too.' : 'The same assistant can answer in a chat app on your phone. It needs an account of its own there, once.' }),
    rooms || on ? null : h('p', { class: 'home-p' }, h('a', { href: '#/people/chat', 'data-key': 'home-phone-go', text: 'Set up chat' })));
  fitSide();
}

// ---------------- searches ----------------

const f = {};
const look = { kind: 'item', busy: false, out: null, error: '' };
const EVERY = [[4, 'Every 4 hours'], [8, 'Every 8 hours'], [12, 'Every 12 hours'], [24, 'Once a day']];
const EXAMPLE = {
  item: ['standing desk under 300', 'Say what it is, and what it may cost. Add "on ikea.com" for one shop.'],
  car: ['2015-2020 honda civic under 15000 under 80000 miles', 'Say the make and model. Years, price, miles, and "near" with a ZIP code are read too.'],
};

export const searches = {
  init(el, l) {
    wire(l);
    f.kind = h('div', { class: 'seg-buttons', role: 'group', 'aria-label': 'What to look for' });
    f.words = h('input', { type: 'text', id: 'home-look', maxlength: 300, 'data-key': 'home-look', autocomplete: 'off' });
    f.hint = h('span', { class: 'hint', id: 'home-look-hint' }); f.words.setAttribute('aria-describedby', 'home-look-hint');
    f.go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'home-look-go' }, icon('search', 17), h('span', { text: 'Look now' }));
    f.keep = h('button', { type: 'button', class: 'btn', 'data-key': 'home-keep' }, icon('eye', 17), h('span', { text: 'Keep looking' }));
    f.keep.addEventListener('click', keepLooking);
    f.form = h('form', { class: 'home-look', onsubmit: e => { e.preventDefault(); lookNow(); } }, f.kind,
      h('div', { class: 'field' }, h('label', { for: 'home-look', text: 'What are you looking for?' }), h('div', { class: 'row wrap' }, f.words, f.go, f.keep), f.hint));
    f.net = h('div', { class: 'home-net' });
    f.out = h('div', { class: 'home-out', 'aria-live': 'polite' });
    f.list = h('div', { class: 'panel', id: 'home-searches' });
    f.url = h('input', { type: 'url', id: 'home-page-url', maxlength: 2000, 'data-key': 'home-page-url', autocomplete: 'off', placeholder: 'https://' });
    f.page = h('div', { class: 'panel', id: 'home-page' }, h('div', { class: 'panel-head' }, h('h2', { text: 'Watch the price of one page' })), h('div', { class: 'home-page-bad' }),
      h('form', { onsubmit: e => { e.preventDefault(); watchPage(e.submitter); } }, h('div', { class: 'field' }, h('label', { for: 'home-page-url', text: 'The address of a product in a shop' }), h('div', { class: 'row' }, f.url, h('button', { type: 'submit', class: 'btn', 'data-key': 'home-page-go' }, icon('eye', 17), h('span', { text: 'Watch' }))),
        h('span', { class: 'hint', text: 'Atlas tells you when the price changes, and when it is sold out or there again. It needs no key.' }))));
    f.services = setupFold('home-services', 'Search services');
    f.place = setupFold('home-place', 'Your area');
    el.append(
      h('div', { class: 'page-head' }, h('h1', { text: 'Searches' }),
        h('p', { class: 'lead', text: 'Look for things and used cars at your price. Atlas can keep looking and tell you when something new turns up or gets cheaper.' })),
      h('div', { class: 'stack' }, h('div', { class: 'panel' }, f.net, f.form, f.out, f.services.el, f.place.el), h('div', { class: 'grid home-grid' }, f.list, f.page)));
    screen(el, drawSearches); drawKind();
  },
  show() { load(); },
};

const ready = kind => !!view?.services.some(x => (x.id === kind || x.id === 'ebay' || x.id === 'market' || (x.id === 'reader' && kind === 'item')) && x.ready);
function drawKind() {
  swap(f.kind, [['item', 'search', 'Things'], ['car', 'car', 'Used cars']].map(([k, ico, word]) => h('button', { type: 'button', class: `seg-btn${look.kind === k ? ' on' : ''}`, 'aria-pressed': look.kind === k ? 'true' : 'false', 'data-key': 'home-kind-' + k, onclick: () => { look.kind = k; look.out = null; look.error = ''; drawKind(); drawSearches(); } }, icon(ico, 17), h('span', { text: word }))));
  f.words.placeholder = 'For example: ' + EXAMPLE[look.kind][0]; f.hint.textContent = EXAMPLE[look.kind][1];
}
async function lookNow() {
  if (look.busy) return;
  const text = f.words.value.trim();
  if (!text) { look.error = 'Type what to look for first.'; drawLook(); f.words.focus(); return; }
  look.busy = true; look.error = ''; look.out = null; drawLook();
  try { look.out = await api('/api/home/look', { method: 'POST', body: { kind: look.kind, text } }); } catch (e) { look.error = e.cancelled ? '' : e.message; }
  look.busy = false; drawLook(); later();
}
function keepLooking() {
  const text = f.words.value.trim();
  if (!text) { look.error = 'Type what to look for first.'; drawLook(); f.words.focus(); return; }
  if (!ready(look.kind)) { look.error = `To keep looking, Atlas needs a key for ${view?.services.find(x => x.id === look.kind)?.name || 'the search service'} first. "Look now" gives you ready-made links without one.`; drawLook(); return; }
  look.error = ''; drawLook();
  watchBox({ kind: look.kind, text, fresh: true, title: 'Keep looking for this?', ok: 'Keep looking', every: look.kind === 'car' ? 8 : 12, space: '', save: b => api('/api/home-searches', { method: 'POST', body: { kind: look.kind, ...b } }) })
    .then(ok => { if (ok) { toast('Atlas keeps looking and tells you when something turns up.'); f.words.value = ''; look.out = null; load(); } });
}
/** One small box for a search that is kept: what, how often, and where Atlas tells you. */
function watchBox({ kind, text, fresh = false, title, ok, every, space, save }) {
  return modal(done => {
    const words = h('input', { type: 'text', id: 'hw-text', maxlength: 300, value: text, readonly: kind === 'page' || null });
    const often = h('select', { id: 'hw-every' }, EVERY.map(([n, w]) => h('option', { value: n, selected: n === every, text: w })));
    const room = h('select', { id: 'hw-room' }, h('option', { value: '', selected: !space || space.startsWith('home:'), text: 'On this PC only' }), view.rooms.map(r => h('option', { value: r.space, selected: r.space.slice(0, 80) === space, text: `Also in ${r.name}${r.shared ? ' (others can read it)' : ''}` })));
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'hw-go' }, h('span', { text: ok }));
    return h('form', { class: 'home-box', onsubmit: async e => {
      e.preventDefault(); go.disabled = true; err.hidden = true; done.busy(true);
      try { await save({ ...(words.value.trim() === text && !fresh ? {} : { text: words.value.trim() }), everyHours: Number(often.value), space: room.value }); done(true); return; }
      catch (x) { if (!x.cancelled) { err.textContent = x.message; err.hidden = false; } done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    } }, h('h2', { id: 'dialog-title', text: title }),
      h('div', { class: 'field' }, h('label', { for: 'hw-text', text: kind === 'car' ? 'The car' : kind === 'page' ? 'The page' : 'What to look for' }), words),
      h('div', { class: 'field' }, h('label', { for: 'hw-every', text: 'How often should Atlas look?' }), often, h('span', { class: 'hint', text: kind === 'car' ? 'This is the same for all your car searches. Each look counts toward the month\'s searches.' : 'Each look counts toward the month\'s searches.' })),
      h('div', { class: 'field' }, h('label', { for: 'hw-room', text: 'Where should Atlas tell you?' }), room),
      err, h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
  }, { calm: true });
}

const findRow = x => h('li', { class: 'home-find' },
  h('span', { class: 'home-price', text: money(x.price) }),
  h('div', { class: 'grow' }, away(x.url, x.title), h('div', { class: 'row-sub', text: [x.off, x.where, x.note, x.says].filter(Boolean).join(', ') })));
/** Listings of eBay stand in a list of their own, as its rules want. */
const findLists = list => { const own = list.filter(x => !x.from), sold = list.filter(x => x.from === 'ebay'), face = list.filter(x => x.from === 'facebook'); return [own.length ? h('ul', { class: 'home-finds' }, own.map(findRow)) : null, sold.length ? [h('h4', { class: 'home-sub', text: 'From sellers on eBay' }), h('ul', { class: 'home-finds' }, sold.map(findRow))] : null, face.length ? [h('h4', { class: 'home-sub', text: 'On Facebook Marketplace' }), h('ul', { class: 'home-finds' }, face.map(findRow))] : null]; };
const linkRow = list => h('div', { class: 'row wrap home-links' }, list.map(l => away(l.url, l.name, 'btn small')));

function drawLook() {
  f.go.disabled = look.busy;
  const o = look.out, none = o && Array.isArray(o.finds) && !o.finds.length;
  swap(f.out,
    look.error ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: look.error })) : null,
    look.busy ? h('p', { class: 'working', text: 'Looking. This can take half a minute.' }) : null,
    !o ? null : [
      h('h3', { class: 'home-sub', text: o.finds ? `${none ? 'Nothing' : plural(o.finds.length, 'result')} for ${o.words}` : `Ready to open: ${o.words}` }),
      o.finds?.length ? findLists(o.finds) : null,
      o.trouble?.length ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `Not everything worked. ${o.trouble.join(' ')}` })) : null,
      none ? h('p', { class: 'empty', text: 'Atlas found nothing with a price it could check. Try fewer words, or a higher price.' }) : null,
      o.near?.length ? [h('h3', { class: 'home-sub', text: look.kind === 'car' ? 'Worth a look' : 'Just over your price' }), findLists(o.near)] : null,
      o.note ? h('p', { class: 'row-sub', text: o.note }) : null,
      h('p', { class: 'home-p', text: o.finds ? 'Or look yourself, with the search filled in:' : 'Atlas has no key for this kind of search yet, so it cannot look by itself. These pages open in your browser with the search filled in:' }),
      linkRow(o.links),
    ]);
}

async function watchPage(btn) {
  const url = f.url.value.trim(), bad = t => swap(f.page.querySelector('.home-page-bad'), t ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: t })) : null);
  if (!url) { f.url.focus(); return; }
  bad('');
  await act(btn, async () => { try { await api('/api/home-searches/page', { method: 'POST', body: { text: url } }); f.url.value = ''; toast('Atlas watches that page.'); } catch (e) { if (!e.cancelled) bad(e.message); } await load(); });
}
function searchRow(s) {
  const paused = s.paused, mine = s.userId === 'owner';
  const btn = (k, ico, word, fn, cls = '') => { const b = h('button', { type: 'button', class: 'btn small ' + cls, 'data-key': `hs-${k}-${s.id}` }, icon(ico, 15), h('span', { text: word })); b.addEventListener('click', () => fn(b)); return b; };
  const room = view.rooms.find(r => r.space.slice(0, 80) === s.space);
  const run = btn('run', 'search', 'Look now', b => act(b, async () => { const r = await api(`/api/home-searches/${s.id}/run`, { method: 'POST', body: {} }); toast(r.news ? `${plural(r.news, 'new thing')} found.` : 'Nothing new.'); await load(); }));
  if (s.running) run.disabled = true;
  return h('li', { class: 'home-search' },
    h('div', { class: 'home-search-top' }, icon(s.kind === 'car' ? 'car' : s.kind === 'page' ? 'eye' : 'search', 18), h('div', { class: 'grow' }, h('div', { class: 'strong', text: s.words }),
      h('div', { class: 'row-sub', text: [paused ? 'Paused' : EVERY.find(e => e[0] === s.everyHours)?.[1], s.running ? 'looking now' : s.lastAt ? `last looked ${ago(s.lastAt)}` : 'not looked yet', room ? `also told in ${room.name}` : '', mine ? '' : `for ${s.userName}`].filter(Boolean).join(', ') }))),
    s.trouble ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', { text: `The last look did not work. ${s.trouble}` })) : null,
    s.found.length ? h('details', { class: 'home-found', open: shown.has(s.id), ontoggle: e => { if (e.target.open) shown.add(s.id); else shown.delete(s.id); } }, h('summary', { 'data-key': 'hs-sum-' + s.id, text: `${plural(s.found.length, 'result')}, from ${money(Math.min(...s.found.map(x => x.price)))}` }), findLists(s.found), linkRow(s.links)) : null,
    h('div', { class: 'row wrap home-acts' }, run,
      btn('pause', paused ? 'open' : 'paused', paused ? 'Go on' : 'Pause', b => act(b, async () => { await api(`/api/home-searches/${s.id}`, { method: 'PATCH', body: { paused: !paused } }); await load(); })),
      btn('edit', 'pencil', 'Change', () => watchBox({ kind: s.kind, text: s.kind === 'page' ? s.words : textOf(s), title: 'Change this search', ok: 'Save the changes', every: s.everyHours, space: s.space, save: b => api(`/api/home-searches/${s.id}`, { method: 'PATCH', body: b.space === '' && !room && !s.space.startsWith('home:') ? { ...b, space: undefined } : b }) }).then(ok => { if (ok) { toast('Saved.'); load(); } })),
      btn('del', 'remove', 'Remove', async b => { if (await confirmBox(s.kind === 'page' ? 'Stop watching this page?' : 'Stop looking for this?', [s.words, 'What was found for it is removed too.'], 'Remove it')) act(b, async () => { await api(`/api/home-searches/${s.id}`, { method: 'DELETE' }); toast('Removed.'); await load(); }); }, 'quiet-danger')));
}
const shown = new Set();
/** A kept search as one line that can be typed again. */
const textOf = s => { const p = s.spec; return [p.cond || '', p.yearMin ? (p.yearMax === undefined ? `${p.yearMin}+` : p.yearMax === p.yearMin ? p.yearMin : `${p.yearMin}-${p.yearMax}`) : '', p.words, p.min !== undefined ? `over ${p.min}` : '', p.max !== undefined ? `under ${p.max}` : '', p.maxMiles !== undefined ? `under ${p.maxMiles} miles` : '', s.kind === 'car' || p.near ? `within ${p.radius} miles of ${p.mine ? 'home' : p.zip}` : '', p.sites?.length ? `on ${p.sites.join(', ')}` : ''].filter(Boolean).join(' '); };

function drawSearches() {
  if (!view) { swap(f.list, loading()); f.services.el.hidden = f.place.el.hidden = true; return; }
  f.services.el.hidden = f.place.el.hidden = false;
  drawLook();
  swap(f.list, h('div', { class: 'panel-head' }, h('h2', { text: 'Atlas keeps looking for' }), h('span', { class: 'panel-meta', text: view.searches.length ? plural(view.searches.length, 'search', 'searches') : '' })),
    view.searches.length ? h('ul', { class: 'home-searches' }, view.searches.map(searchRow)) : h('p', { class: 'empty', text: 'Nothing yet. Type a search above and press "Keep looking".' }));
  drawServices(); drawPlace();
}

function keyBox(s) {
  return modal(done => {
    const field = id => h('input', { type: 'password', id, autocomplete: 'off', spellcheck: 'false', maxlength: 320 }), key = field('hk-key'), secret = s.two ? field('hk-secret') : null;
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'hk-go' }, h('span', { text: 'Save the key' }));
    return h('form', { class: 'home-box', onsubmit: async e => {
      e.preventDefault(); go.disabled = true; err.hidden = true; done.busy(true);
      try { await api('/api/home/key', { method: 'POST', body: { kind: s.id, key: key.value, ...(secret ? { secret: secret.value } : {}) } }); key.value = ''; if (secret) secret.value = ''; done(true); return; }
      catch (x) { if (!x.cancelled) { err.textContent = x.message; err.hidden = false; } done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    } }, h('h2', { id: 'dialog-title', text: `Your key for ${s.name}` }),
      h('p', { class: 'home-p' }, 'Make an account and a key on ', away(s.signUp, `the page of ${s.name}`), ', then paste the key here. It stays in a file on this PC and is only sent to that service.'),
      h('div', { class: 'field' }, h('label', { for: 'hk-key', text: s.two ? s.two[0] : 'The key' }), key), secret ? h('div', { class: 'field' }, h('label', { for: 'hk-secret', text: s.two[1] }), secret) : null, err,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
  }, { calm: true }).then(ok => { if (ok) { toast(s.pages ? 'Saved.' : 'Saved. Atlas can search now.'); load(); } });
}

function drawServices() {
  if (f.services.el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;     // do not take away what is being typed
  const on = view.services.filter(s => s.ready);
  swap(f.net, view.internet ? null : need('internet', 'Your safety setting keeps work off the internet, so Atlas cannot search.', { then: load }));
  f.services.need(!ready(look.kind));
  swap(f.services.meta, on.length ? h('span', { class: 'pill go' }, icon('check', 14), on.map(s => s.name).join(', ')) : h('span', { class: 'pill grey', text: 'Not set up yet' }));
  swap(f.services.body,
    h('p', { class: 'home-p', text: 'To look by itself, Atlas uses outside services. One is enough to start. Each needs a key of your own. They get the words of a search, the price and the area, and nothing else about you.' }),
    h('div', { class: 'home-services' }, view.services.map(s => {
      const cap = h('input', { type: 'number', id: 'hc-' + s.id, min: 0, max: 100000, step: 50, value: s.cap, 'data-key': 'hc-' + s.id });
      cap.addEventListener('change', () => act(cap, async () => { const r = await api('/api/home/settings', { method: 'POST', body: { kind: s.id, cap: Number(cap.value) } }); view.services = r.services; toast('Saved.'); cap.blur(); draw(); }));
      return h('div', { class: 'home-service' },
        h('div', { class: 'row' }, h('span', { class: 'strong grow', text: s.name }), h('span', { class: `pill ${s.ready ? 'go' : 'grey'}` }, s.ready ? icon('check', 14) : null, s.ready ? 'Ready' : 'Not set up yet')),
        h('p', { class: 'row-sub', text: s.what }),
        s.ready && s.left !== null ? h('p', { class: s.low ? 'note warn' : 'row-sub' }, s.low ? icon('warn', 18) : null, h('span', { text: s.left ? `About ${num(s.left)} credits are left there.` : 'Your credits there are used up.' })) : null,
        s.ready ? h('p', { class: 'row-sub', text: s.credits ? (s.per === 'day' ? `${num(s.used)} of ${num(s.cap)} credits used today. Atlas stops there.` : `${num(s.used)} of ${num(s.cap)} credits used this month. Atlas stops there.`) : s.per === 'day' ? `${num(s.used)} of ${num(s.cap)} requests used today. Atlas stops there.` : `${num(s.used)} of ${num(s.cap)} searches used this month. Atlas stops there.` }) : null,
        s.ready ? h('div', { class: 'field inline detail-only' }, h('label', { for: 'hc-' + s.id, text: s.credits ? (s.per === 'day' ? 'Most credits a day' : 'Most credits a month') : s.per === 'day' ? 'Most requests a day' : 'Most searches a month' }), cap) : null,
        h('div', { class: 'row wrap' },
          h('button', { type: 'button', class: 'btn small', 'data-key': 'hk-' + s.id, onclick: () => keyBox(s) }, icon('key', 15), h('span', { text: s.ready ? 'Change the key' : 'Add a key' })),
          s.ready ? h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'hkr-' + s.id, onclick: async e => { const b = e.currentTarget; if (await confirmBox(`Remove the key for ${s.name}?`, 'Atlas cannot search with it any more until you add one again.', 'Remove it')) act(b, async () => { await api('/api/home/key', { method: 'POST', body: { kind: s.id, key: null } }); toast('The key is removed from this PC.'); await load(); }); } }, h('span', { text: 'Remove' })) : away(s.signUp, 'Get a key', 'btn small ghost')));
    })));
}

function drawPlace() {
  if (f.place.el.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return;
  const zip = h('input', { type: 'text', id: 'home-zip', inputmode: 'numeric', maxlength: 5, value: view.place.zip || '', 'data-key': 'home-zip', autocomplete: 'off' });
  const town = h('input', { type: 'text', id: 'home-town', maxlength: 60, value: view.place.town || '', 'data-key': 'home-town', autocomplete: 'off' }), keep = h('button', { type: 'submit', class: 'btn small', 'data-key': 'home-town-save' }, h('span', { text: 'Save' }));
  const save = h('button', { type: 'submit', class: 'btn small', 'data-key': 'home-zip-save' }, h('span', { text: 'Save' }));
  f.place.need(look.kind === 'car' && !view.place.zip);
  swap(f.place.meta, [view.place.zip, view.place.town].filter(Boolean).join(', '));
  swap(f.place.body,
    h('form', { onsubmit: e => { e.preventDefault(); act(save, async () => { const r = await api('/api/home/settings', { method: 'POST', body: { zip: zip.value.trim() } }); view.place = r.place; zip.blur(); toast('Saved.'); draw(); }); } },
      h('div', { class: 'field' }, h('label', { for: 'home-zip', text: 'ZIP code' }), h('div', { class: 'row' }, zip, save), h('span', { class: 'hint', text: 'Used only to look for cars near you, when a search does not name a place.' }))),
    h('form', { onsubmit: e => { e.preventDefault(); act(keep, async () => { const r = await api('/api/home/settings', { method: 'POST', body: { town: town.value.trim() } }); view.place = r.place; town.blur(); toast('Saved.'); draw(); }); } },
      h('div', { class: 'field' }, h('label', { for: 'home-town', text: 'Town' }), h('div', { class: 'row' }, town, keep), h('span', { class: 'hint', text: 'Used for .events and .weather, when you do not name a town.' }))));
}

// ---------------- games ----------------

const g = {};
const pick = { do: 'trivia', count: 5, level: 'medium', together: false, who: 'owner', on: '', betting: false };

export const games = {
  init(el, l) {
    wire(l);
    g.topic = h('input', { type: 'text', id: 'hg-topic', maxlength: 80, 'data-key': 'hg-topic', autocomplete: 'off' });
    g.amount = h('input', { type: 'number', id: 'hg-amount', min: 0, step: 'any', inputmode: 'decimal', 'data-key': 'hg-amount' });
    g.play = h('div', { class: 'panel', id: 'home-game' });
    g.scores = h('div', { class: 'panel', id: 'home-scores' });
    g.poll = h('div', { class: 'panel', id: 'home-poll' });
    g.stake = h('input', { type: 'number', id: 'hg-stake', min: 1, step: 1, inputmode: 'numeric', 'data-key': 'hg-stake', value: 50 });
    g.asks = h('input', { type: 'text', id: 'hp-q', maxlength: 300, 'data-key': 'hp-q', autocomplete: 'off', placeholder: 'For example: What do we eat?' });
    g.choices = h('textarea', { id: 'hp-o', rows: 3, maxlength: 1100, 'data-key': 'hp-o' });
    g.last = '';
    el.append(
      h('div', { class: 'page-head' }, h('h1', { text: 'Games' }),
        h('p', { class: 'lead', text: 'Games and polls, here or in a chat room with everyone in it. The points are shared.' })),
      h('div', { class: 'grid home-grid' }, g.play, h('div', { class: 'stack' }, g.poll, g.scores)));
    g.topic.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); g.play.querySelector('[data-key="hg-go"]')?.click(); } });
    screen(el, () => steady(drawGames));
  },
  show() { load(); },
};

async function play(btn, body) {
  g.trouble = '';
  await act(btn, async () => {
    try { const r = await api('/api/home/game', { method: 'POST', body: { userId: (view.game ? !view.game.solo : pick.together) ? pick.who : 'owner', together: pick.together, ...body } }); g.last = body.do === 'trivia' || body.do === 'price' || (body.do === 'stop' && !/bet/.test(r.said)) ? '' : r.said; }
    catch (e) { if (!e.cancelled) g.trouble = e.message; }
    await load();
  });
}
const segment = (label, name, list) => h('div', { class: 'field' }, h('span', { class: 'field-label', id: 'hg-l-' + name, text: label }),
  h('div', { class: 'seg-buttons', role: 'group', 'aria-labelledby': 'hg-l-' + name }, list.map(([v, w]) => h('button', { type: 'button', class: `seg-btn${pick[name] === v ? ' on' : ''}`, 'aria-pressed': pick[name] === v ? 'true' : 'false', 'data-key': `hg-${name}-${v}`, onclick: () => { pick[name] = v; if (name === 'do') g.topic.value = ''; g.trouble = ''; drawGames(); }, text: w }))));
/** What was said about the last answer, without the next question: that one stands on the screen itself. */
const lastSaid = () => { const t = g.last.split(/\n\nQuestion \d+ of \d+:/)[0].replace(/ ?(?:Send \.\w+[^.]*\.|Play again with \.\w+\.|Anyone else\?)/g, '').trim(); return t ? h('div', { class: 'note home-said', role: 'status' }, h('span', {}, withLinks(t))) : null; };

const called = id => (id === 'owner' ? 'You' : view.people.find(p => p.id === id)?.name || who(id));
/** Play money on who wins the game that is on. Only for games with others. */
function betting(on) {
  if (on.solo || view.people.length < 2 || (!on.bets && !view.bets.length)) return null;
  const has = view.bank.find(x => x.userId === pick.who)?.money ?? 0;
  if (!view.people.some(p => p.id === pick.on)) pick.on = pick.who;
  const list = view.bets.length ? h('ul', { class: 'home-list' }, view.bets.map(b => h('li', {}, b.on === b.userId ? `${called(b.userId)}: ${num(b.stake)} on themselves` : `${called(b.userId)}: ${num(b.stake)} on ${called(b.on)} to win`))) : null;
  return h('details', { class: 'home-bets', open: !!pick.betting, ontoggle: e => { pick.betting = e.target.open; } }, h('summary', { 'data-key': 'hg-bets', text: view.bets.length ? plural(view.bets.length, 'bet') : 'Bet on this game' }), list,
    on.bets ? h('form', { onsubmit: e => { e.preventDefault(); play(e.submitter, { do: 'bet', on: pick.on, amount: Number(g.stake.value) }); } },
      segment('Who wins?', 'on', view.people.map(p => [p.id, called(p.id)])),
      h('div', { class: 'field' }, h('label', { for: 'hg-stake', text: 'How many Atlas Bucks?' }), h('div', { class: 'row' }, g.stake, h('button', { type: 'submit', class: 'btn', 'data-key': 'hg-bet' }, h('span', { text: 'Bet' }))),
        h('span', { class: 'hint', text: `${called(pick.who)}: ${num(has)} to bet with. This is play money. A right bet doubles it. Whoever bets on somebody else watches this game.` }))) : null);
}

async function pollDo(btn, body) {
  g.pollBad = '';
  await act(btn, async () => {
    try { const r = await api('/api/home/poll', { method: 'POST', body }); g.pollSaid = body.do === 'end' ? r.said : ''; if (body.do === 'open') { g.asks.value = ''; g.choices.value = ''; } }
    catch (e) { if (!e.cancelled) g.pollBad = e.message; }
    await load();
  });
}
function drawPoll() {
  const p = view.poll, solo = view.people.length < 2, bad = g.pollBad ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: g.pollBad })) : null;
  if (!p) {
    swap(g.poll, h('div', { class: 'panel-head' }, h('h2', { text: 'Poll' })), g.pollSaid ? h('div', { class: 'note home-said', role: 'status', text: g.pollSaid }) : null, bad,
      h('form', { onsubmit: e => { e.preventDefault(); pollDo(e.submitter, { do: 'open', question: g.asks.value.trim(), options: g.choices.value.split('\n') }); } },
        h('div', { class: 'field' }, h('label', { for: 'hp-q', text: 'What do you want to ask?' }), g.asks),
        h('div', { class: 'field' }, h('label', { for: 'hp-o', text: 'What can people choose?' }), g.choices, h('span', { class: 'hint', text: 'One choice on each line, up to 10.' })),
        h('div', { class: 'row end' }, h('button', { type: 'submit', class: 'btn', 'data-key': 'hp-go' }, h('span', { text: 'Start the poll' })))));
    return;
  }
  const all = p.options.reduce((n, o) => n + o.voters.length, 0);
  swap(g.poll, h('div', { class: 'panel-head' }, h('h2', { text: p.question || 'Poll' }), h('span', { class: 'panel-meta', text: plural(all, 'vote') })), bad,
    solo ? null : segment('Who is voting?', 'who', view.people.map(x => [x.id, called(x.id)])),
    h('div', { class: 'home-votes' }, p.options.map((o, i) => { const mine = o.voters.includes(solo ? 'owner' : pick.who), x = h('button', { type: 'button', class: `btn home-vote${mine ? ' on' : ''}`, 'aria-pressed': mine ? 'true' : 'false', 'data-key': 'hp-v' + i },
      h('span', { class: 'home-vote-bar', style: `inline-size:${all ? Math.round(o.voters.length / all * 100) : 0}%`, 'aria-hidden': 'true' }), h('span', { class: 'grow' }, h('span', { text: o.text }), o.voters.length ? h('span', { class: 'row-sub', text: o.voters.map(called).join(', ') }) : null), h('span', { class: 'home-total', text: num(o.voters.length) }));
      x.addEventListener('click', () => pollDo(x, { do: 'vote', choice: i + 1, userId: solo ? 'owner' : pick.who })); return x; })),
    h('div', { class: 'row end' }, (() => { const x = h('button', { type: 'button', class: 'btn', 'data-key': 'hp-end' }, h('span', { text: 'End the poll' })); x.addEventListener('click', () => pollDo(x, { do: 'end' })); return x; })()));
}

function drawGames() {
  if (!view) { swap(g.play, loading()); g.scores.hidden = g.poll.hidden = true; return; }
  g.scores.hidden = g.poll.hidden = false;
  const on = view.game, solo = view.people.length < 2;
  if (!view.people.some(p => p.id === pick.who)) pick.who = 'owner';
  drawPoll();
  const trouble = g.trouble ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: g.trouble })) : null;
  const whose = () => (solo || on.solo ? null : segment('Who is answering?', 'who', view.people.map(p => [p.id, p.id === 'owner' ? 'You' : p.name])));
  const b = (key, cls, word, body, ico) => { const x = h('button', { type: 'button', class: cls, 'data-key': key }, ico ? icon(ico, 17) : null, h('span', { text: word })); x.addEventListener('click', () => play(x, typeof body === 'function' ? body() : body)); return x; };
  const stop = word => b('hg-stop', 'btn', word, { do: 'stop' });
  if (!on) {
    const trivia = pick.do === 'trivia', noText = !(live.state?.brains || []).some(isText);
    g.topic.placeholder = trivia ? 'For example: space, or movies from the 90s' : 'For example: coffee maker';
    swap(g.play, lastSaid(), trouble,
      h('div', { class: 'panel-head' }, h('h2', { text: 'Start a game' })),
      segment('Which game?', 'do', [['trivia', 'Trivia'], ['price', 'Guess the price']]),
      h('p', { class: 'home-p', text: trivia ? 'A model on your PC writes the questions, so a wrong one can slip in now and then.' : 'Atlas picks something from a shop, and you guess what it costs.' }),
      h('div', { class: 'field' }, h('label', { for: 'hg-topic', text: trivia ? 'About what?' : 'What kind of thing?' }), g.topic, h('span', { class: 'hint', text: 'Leave it empty for a surprise.' })),
      h('div', { class: 'row wrap home-segs' }, trivia ? segment('How many questions?', 'count', [[5, '5'], [10, '10'], [15, '15']]) : null, trivia ? segment('How hard?', 'level', [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']]) : null,
        solo ? null : segment('Who plays?', 'together', [[false, 'Just me'], [true, 'Together']])),
      trivia && noText ? h('p', { class: 'note warn' }, icon('warn', 18), h('span', {}, 'A model that can write is needed for this. Add one under ', h('a', { href: '#/brains', 'data-key': 'hg-brains', text: 'Brains' }), '.')) : null,
      !trivia && !ready('item') ? h('p', { class: 'note' }, icon('info', 18), h('span', {}, 'This game needs the key for searching things. Add it under ', h('a', { href: '#/home/searches', 'data-key': 'hg-key', text: 'Searches' }), '. Or paste the https address of one product above, and let the others guess.')) : null,
      h('div', { class: 'row end' }, b('hg-go', 'btn primary', 'Start', () => ({ do: pick.do, topic: g.topic.value.trim(), count: pick.count, level: pick.level }), 'game')));
  } else if (on.kind === 'making') {
    swap(g.play, h('div', { class: 'panel-head' }, h('h2', { text: on.what === 'trivia' ? 'Trivia' : 'Guess the price' })),
      h('p', { class: 'working', role: 'status', text: on.what === 'trivia' ? 'Writing the questions. This can take a minute.' : 'Looking for something to guess.' }), h('div', { class: 'row end' }, stop('Stop')));
  } else if (on.kind === 'trivia') {
    swap(g.play, lastSaid(), trouble, h('div', { class: 'panel-head' }, h('h2', { text: `Trivia: ${on.topic}` }), h('span', { class: 'panel-meta', text: `Question ${on.at} of ${on.of}` })),
      whose(), h('p', { class: 'home-question', id: 'hg-q', text: on.question }),
      h('div', { class: 'home-answers', role: 'group', 'aria-labelledby': 'hg-q' }, on.choices.map((c, i) => { const x = b('hg-' + 'abcd'[i], 'btn home-answer', '', { do: 'answer', letter: 'abcd'[i] }); swap(x, h('span', { class: 'home-letter', text: 'ABCD'[i] }), h('span', { text: c })); return x; })), betting(on),
      h('div', { class: 'row end' }, stop('End the game'), b('hg-next', 'btn', 'Show the answer', { do: 'next' })));
  } else {
    const all = !on.solo;
    swap(g.play, lastSaid(), trouble, h('div', { class: 'panel-head' }, h('h2', { text: 'Guess the price' }), h('span', { class: 'panel-meta', text: on.where })),
      h('p', { class: 'home-question', text: on.title }), whose(),
      h('form', { onsubmit: e => { e.preventDefault(); const v = g.amount.value; if (v === '') { g.amount.focus(); return; } play(e.submitter, { do: 'guess', amount: Number(v) }).then(() => { if (!g.trouble) g.amount.value = ''; }); } },
        h('div', { class: 'field' }, h('label', { for: 'hg-amount', text: 'Your guess, in dollars' }), h('div', { class: 'row' }, g.amount, h('button', { type: 'submit', class: 'btn primary', 'data-key': 'hg-guess' }, h('span', { text: 'Guess' }))),
          h('span', { class: 'hint', text: all ? 'Everyone guesses once. The closest without going over wins.' : 'The closer you are, the more points.' }))),
      betting(on), h('div', { class: 'row end' }, stop('End the game'), all ? b('hg-done', 'btn', 'Show the price', { do: 'next' }) : null));
  }
  const s = view.scores, moved = view.bank.some(x => x.money !== 1000);
  swap(g.scores, h('div', { class: 'panel-head' }, h('h2', { text: 'Points' })),
    s.length || moved ? [h('ol', { class: 'home-list home-points' }, s.map(x => h('li', {}, h('span', { class: 'grow', text: x.userId === 'owner' ? 'You' : x.name }), h('span', { class: 'row-sub', text: `trivia ${num(x.trivia)}, prices ${num(x.price)}` }), h('span', { class: 'home-total', text: num(x.total) })))),
      moved ? [h('h3', { class: 'home-sub', text: 'Atlas Bucks, for bets' }), h('ul', { class: 'home-list home-points' }, view.bank.map(x => h('li', {}, h('span', { class: 'grow', text: called(x.userId) }), h('span', { class: 'home-total', text: num(x.money) }))))] : null,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn small', 'data-key': 'hg-reset', onclick: async e => { const btn = e.currentTarget; if (await confirmBox('Start again from zero?', 'Everyone\'s points and Atlas Bucks go back to the start, also those from chat rooms.', 'Yes, start again')) play(btn, { do: 'reset' }).then(() => { g.last = ''; }); }, text: 'Start again from zero' }))]
      : h('p', { class: 'empty', text: 'No points yet.' }));
}
