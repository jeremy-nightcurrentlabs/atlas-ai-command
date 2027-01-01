// Try it: ask a question, or have a picture or a video made, by the brains through the core. One of the three is on the screen at a
// time; the switch at the top chooses, and what is under way in the others goes on.
import { h, swap, api, act, toast, confirmBox, dur, num, plural, cap, plainReason, stepText, stepBar, nameNode, plainBrain } from './util.js';
import { need } from './page-settings.js';
import { icon, mark } from './icons.js';
import { toolLine, usedLine, toolNow, place } from './approvals.js';
import { pictureImg as keptImg, pictureActions, chatPicture } from './picture-keep.js';
import { follow, keepNodes } from './follow.js';
import { renderMarkdown } from './ws-markdown.js';
import { codeBar, copyAnswer, saveCopy, notesLines, AUTO, routeLine, voteButtons, fileCards, filesNote } from './answer-tools.js';
import { paceLine } from './pace.js';
import { tooSoon, EARLY_WORDS } from './stop-guard.js';
import { videoPanel, videoState, pickVideo } from './video.js';
import { planLine } from './plans.js';
import { liveTalk } from './home-live.js';
import { keeper, earlierButton, openTalks, outsideOf, whenGone } from './talks.js';
import { tryFiles, withTexts, sentFiles, JUST } from './try-files.js';

document.head.append(h('link', { rel: 'stylesheet', href: 'handed.css' }));     // the looks of the file cards

let root, live;
let useTools = window.atlasKeep.get('atlas.tools.try') === '1';
const CHAT_BRAIN = 'atlas.try.brain', PIC_BRAIN = 'atlas.try.picbrain';     // the brains last picked here
const MODE = 'atlas.try.mode', MODES = [['answer', 'Answer', 'try'], ['picture', 'Picture', 'picture'], ['video', 'Video', 'video']];
const EXAMPLES = ['What can you do?', 'Explain in simple words how a heat pump works', 'Write a short note to thank a neighbor'];

// ---- chat state ----
const chat = {
  brainId: '',
  turns: [],          // { role: 'user'|'assistant', content, shots?, files?, jobId?, status?, meta? }
  jobId: null,        // the answer being written now
};
/** What of a turn is kept on this PC: its words, and the names of what went along. */
const talks = keeper({ place: 'try', turns: () => chat.turns, gone: forget, begun: t => t.role === 'assistant' && !!t.jobId, rows: t => [t.role === 'user'
  ? { role: 'you', text: t.content, files: (t.files || []).map(f => f.name), lost: t.shots?.length || t.lost }
  : { role: 'atlas', text: isLive(t) ? '' : t.content, job: t.jobId, state: isLive(t) ? 'running' : t.status, brain: t.brainName, ranOn: t.ranOn, error: t.error, files: (t.files || []).map(f => f.name), pictures: (t.pics || []).map(p => p.jobId).filter(Boolean) }] });
const streams = new Map();   // jobId -> words so far

// ---- picture state ----
const pic = {
  brainId: '',
  jobId: null,
  current: null,      // finished JobView shown large
  strip: [],          // last few finished picture jobs
  error: '',
  prompt: '',         // the words of the picture being made
  sized: false,       // the person chose or typed a size of their own
  shape: '',          // square, wide or tall, when that was chosen
};

let els = {};
let chatFollow = null, talk = null, given = null;
const brains = () => live.state?.brains || [];

export function init(el, l) {
  root = el; live = l;
  els.chatBrain = h('select', { id: 'chat-brain', onchange: e => { chat.brainId = e.target.value; window.atlasKeep.set(CHAT_BRAIN, chat.brainId); showPlan(); given.draw(); } });
  els.plan = h('div');
  els.log = h('div', { class: 'chat-log', 'aria-live': 'polite', 'aria-label': 'Conversation', tabindex: '0' });
  chatFollow = follow(els.log);
  els.input = h('textarea', { id: 'chat-input', rows: 1, placeholder: 'Message Atlas' });
  els.send = h('button', { type: 'submit', class: 'btn primary round', title: 'Send' }, h('span', { class: 'sr-only', text: 'Send' }), icon('send', 18));
  els.stop = h('button', { type: 'button', class: 'btn small danger-outline', 'data-key': 'chat-stop', hidden: true, onclick: stopChat }, icon('stop', 14), h('span', { text: 'Stop' }));
  els.clear = h('button', { type: 'button', class: 'btn small', hidden: true, 'data-key': 'chat-new', onclick: newChat }, icon('plus', 16), h('span', { text: 'New conversation' }));
  els.earlier = earlierButton('chat-earlier', () => openTalks({ place: 'try', current: talks.id, open: goOn }));
  els.pace = paceLine(l);
  els.useTools = h('input', { type: 'checkbox', id: 'chat-tools', 'data-key': 'chat-tools', checked: useTools, onchange: e => setTools(e.target.checked) });
  els.useTools.setAttribute('aria-describedby', 'chat-tools-sub');
  els.useToolsSub = h('p', { id: 'chat-tools-sub', class: 'composer-note' });
  els.toolsOff = h('div', { hidden: true });
  els.useToolsLine = h('label', { class: 'pick-pill', for: 'chat-tools' }, els.useTools, icon('tools', 16), h('span', { text: 'Let Atlas use tools' }));
  els.input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); els.form.requestSubmit(); }
    // Arrow up in the empty box brings the last question back.
    if (e.key === 'ArrowUp' && !els.input.value && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing) { const q = chat.turns.findLast(t => t.role === 'user'); if (q) { e.preventDefault(); els.input.value = q.content; els.input.setSelectionRange(q.content.length, q.content.length); } }
  });
  // Escape stops the answer that is being written, as Stop does.
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && chat.jobId && location.hash === '#/try' && els.mode === 'answer' && !els.form.hidden && !document.querySelector('dialog[open]')) { e.preventDefault(); stopNow(); } });
  given = tryFiles({ brains, chosen: () => chat.brainId, auto: AUTO.id, pick: id => { chat.brainId = id; window.atlasKeep.set(CHAT_BRAIN, id); els.chatBrain.value = id; showPlan(); given.draw(); els.input.focus(); }, changed: () => els.input.focus() });

  talk = liveTalk({ key: 'try', here: () => location.hash === '#/try' && els.mode === 'answer', say: sayAloud, asks: () => (live.state?.approvals || []).some(a => a.space === 'dashboard'),
    keep: words => { els.input.value = [els.input.value.trim(), words].filter(Boolean).join(' '); }, cover: on => { els.form.hidden = on; },
    tools: { on: () => useTools, off: () => live.state?.toolsOn === false, set: setTools },
    goes: () => { const b = (live.state?.brains || []).find(x => x.id === chat.brainId); return b?.online ? { name: b.name, away: 'web' } : b?.pool ? { name: b.name, away: 'pc' } : null; } }, l);
  els.form = h('form', { class: 'try-form', onsubmit: e => { e.preventDefault(); sendChat(); } },
    h('div', { class: 'composer' },
      h('label', { for: 'chat-input', class: 'sr-only', text: 'Your message' }), given.box, els.input, given.pick,
      h('div', { class: 'composer-row' },
        h('div', { class: 'pick-pill' }, icon('models', 16), h('label', { for: 'chat-brain', class: 'sr-only', text: 'Answered by' }), els.chatBrain),
        given.button, els.useToolsLine,
        h('span', { class: 'grow' }), els.stop, talk.button, els.send)),
    els.useToolsSub, els.toolsOff);
  // A press anywhere in the box that is not a control goes to the words.
  els.form.firstElementChild.addEventListener('click', e => { if (!e.target.closest('button, select, label, input, textarea, img')) els.input.focus(); });
  given.bind(els.input, els.form, root, () => els.mode === 'answer' && !els.form.hidden);

  els.picBrain = h('select', { id: 'pic-brain', onchange: e => { pic.brainId = e.target.value; window.atlasKeep.set(PIC_BRAIN, pic.brainId); setPicDefaults(); } });
  els.prompt = h('textarea', { id: 'pic-prompt', rows: 3, placeholder: 'A lighthouse at dusk, oil painting' });
  els.prompt.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.target.form.requestSubmit(); } });
  els.width = h('input', { id: 'pic-w', type: 'number', min: 64, max: 4096, step: 64, value: 1024, oninput: ownSize });
  els.height = h('input', { id: 'pic-h', type: 'number', min: 64, max: 4096, step: 64, value: 1024, oninput: ownSize });
  els.shape = h('div', { class: 'seg-buttons', role: 'group', 'aria-label': 'Shape' });
  els.seed = h('input', { id: 'pic-seed', type: 'number', min: 0, placeholder: 'Any' });
  drawShape();
  els.make = h('button', { type: 'submit', class: 'btn primary' }, icon('picture', 17), h('span', { text: 'Make the picture' }));
  els.picStatus = h('div', { class: 'pic-status', 'aria-live': 'polite' });
  els.picView = h('div', { class: 'make-view' });
  els.strip = h('div', { class: 'strip', 'aria-label': 'Pictures made this session' });

  els.modes = h('div', { class: 'seg-buttons try-modes', role: 'group', 'aria-label': 'What should Atlas make?' }, MODES.map(([key, label, ico]) => {
    const b = h('button', { type: 'button', class: 'seg-btn', 'data-key': 'try-' + key }, icon(ico, 16), h('span', { text: label }));
    b.addEventListener('click', () => setMode(key, true));
    return b;
  }));
  els.panes = {
    answer: h('div', { class: 'try-chat' }, els.plan, els.log, els.pace.el, els.form, talk.panel),
    picture: h('div', { class: 'panel make' },
      h('form', { class: 'make-form', onsubmit: e => { e.preventDefault(); makePicture(); } },
        h('h2', { text: 'Make a picture' }),
        h('div', { class: 'field' }, h('label', { for: 'pic-prompt', text: 'Describe the picture' }), els.prompt),
        h('div', { class: 'field' }, h('label', { for: 'pic-brain', text: 'Drawn by' }), els.picBrain),
        h('div', { class: 'field' }, h('span', { class: 'field-label', text: 'Shape' }), els.shape),
        h('div', { class: 'row wrap pic-opts detail-only' },
          h('div', { class: 'field' }, h('label', { for: 'pic-w', text: 'Width' }), els.width),
          h('div', { class: 'field' }, h('label', { for: 'pic-h', text: 'Height' }), els.height),
          h('div', { class: 'field' }, h('label', { for: 'pic-seed', text: 'Seed (optional)' }), els.seed)),
        h('p', { class: 'hint detail-only', text: 'Seed: leave it empty for a new picture each time, or type the seed of an earlier picture to get the same one again.' }),
        els.make, els.picStatus),
      h('div', { class: 'make-out' }, els.picView, els.strip)),
    video: videoPanel(l),
  };
  root.append(h('div', { class: 'page-head' }, h('h1', { text: 'Try it' }), els.modes, els.earlier, els.clear), ...Object.values(els.panes));
  setMode(window.atlasKeep.get(MODE));

  live.on('state', onState);
  live.on('delta', d => { streams.set(d.jobId, (streams.get(d.jobId) || '') + d.text); paintStream(d.jobId); });
  live.on('reset', d => { streams.set(d.jobId, ''); paintStream(d.jobId); });
  live.on('finished', onFinished);
  live.on('tool', u => {
    const turn = chat.jobId && chat.turns.find(t => t.jobId === chat.jobId);
    if (!turn || u.stopped || (u.userId && u.userId !== 'owner')) return;
    (turn.used ||= []).push({ title: u.title || u.tool, ok: u.ok !== false, reason: u.reason || '' });
    // A picture the brain asked for: a card under the answer follows it until it is there.
    if (u.tool === 'make_picture' && u.ok !== false) (turn.pics ||= []).push(chatPicture(live, { space: 'dashboard', id: u.pictureJobId, skip: id => id === pic.jobId, wrote: () => chatFollow.wrote() }));
    renderLog();
  });
  // A question of Atlas stands at the end of the answer it belongs to.
  const from = id => chat.turns.find(t => t.jobId === id);
  place({ find: id => from(id)?.askEl, has: id => !!from(id), follow: card => chatFollow.show(card), go: () => { setMode('answer'); location.hash = '#/try'; } });
  renderLog();
  renderPicture();
  // It opens where the person left off.
  api('/api/talks/now?place=try', { noPin: true }).then(v => { if (v.talk) bringBack(v.talk); }, () => { /* an empty conversation is right too */ });
  // Deleted: it goes from the screen too. Only what is being answered this moment stays.
  whenGone(l, gone => { if (gone(talks.id())) forget(); });
}
function forget() { chat.turns = chat.jobId ? chat.turns.slice(-2) : []; if (!chat.jobId) els.pace.clear(); renderLog(); }

/** A kept conversation stands on the screen again, before what was asked meanwhile. */
function bringBack(talk) {
  const turns = talk.turns.map(t => (t.role === 'you' ? { role: 'user', content: t.text, files: (t.files || []).map(name => ({ name })), lost: t.lost, ...(t.files?.length || t.lost ? { outside: 'given' } : {}) }
    : { role: 'assistant', content: t.text, old: true, jobId: t.job || null, status: t.state === 'running' ? 'queued' : t.state === 'done' ? 'ok' : t.state || 'ok', brainName: t.brain, ranOn: t.ranOn || '', error: t.error || '', files: (t.files || []).map(name => ({ name })),
      pics: (t.pictures || []).map(id => chatPicture(live, { space: 'dashboard', id, made: true })) }));
  // A question that got no answer is not sent along again.
  for (const [i, t] of turns.entries()) if (t.status === 'failed' && turns[i - 1]) turns[i - 1].refused = true;
  if (talk.outside && turns[0] && turns[0].outside !== 'given') turns[0].outside = talk.outside;
  const now = turns.at(-1); if (now?.status === 'queued' && now.jobId && !chat.jobId) { streams.set(now.jobId, ''); chat.jobId = now.jobId; }
  talks.opened(talk.id, turns); chat.turns = [...turns, ...chat.turns];
  renderLog(); chatFollow.jump();
  if (chat.jobId && chat.jobId === now?.jobId) { now.old = false; setWriting(true); els.pace.start(); els.pace.follow(now.jobId); }
  // What is still in the memory of Atlas: an answer that goes on, and files it made in the last hour.
  for (const t of turns.slice(-6)) if (t.jobId && (t.jobId === chat.jobId || t.files.length)) api(`/api/jobs/${encodeURIComponent(t.jobId)}`, { noPin: true }).then(j => {
    if (j.files?.length) { t.files = j.files; t.extraKey = ''; }
    if (j.result && t.jobId === chat.jobId) onFinished(j); else if (streams.has(t.jobId) && (j.text || '').length > streams.get(t.jobId).length) { streams.set(t.jobId, j.text); paintWords(t); }
    renderLog();
  }, () => { /* it is as it was kept */ });
}
/** Goes on with an earlier conversation. The one on the screen stays in the list. */
async function goOn(id) {
  if (chat.jobId || asking) throw new Error('Wait for the answer to finish, or press Stop first.');
  const { talk: t } = await api('/api/talks/now', { method: 'POST', body: { place: 'try', id }, noPin: true });
  chat.turns = []; els.pace.clear(); bringBack(t); els.input.focus({ preventScroll: true });
}

export function show(st) {
  const wanted = /^#\/try\/([\w-]+)$/.exec(location.hash)?.[1];       // "Try it" beside a brain
  if (wanted) { history.replaceState(null, '', '#/try'); pick(wanted); }
  if (st) onState(st);
}

/** One brain, chosen on another screen: it is picked here, on the side for what it makes. */
function pick(id) {
  const caps = (live.state?.brains || []).find(b => b.id === id)?.caps;
  if (caps?.text) { chat.brainId = id; window.atlasKeep.set(CHAT_BRAIN, id); setMode('answer', true); }
  else if (caps?.image) { pic.brainId = id; window.atlasKeep.set(PIC_BRAIN, id); setMode('picture', true); setPicDefaults(); }
  else if (caps?.video) { pickVideo(id); setMode('video', true); }
}

/** Puts one of the three on the screen. The choice of the person is remembered. */
function setMode(to, chosen = false) {
  const mode = els.panes[to] ? to : 'answer';
  if (chosen) window.atlasKeep.set(MODE, mode);
  for (const [key, el] of Object.entries(els.panes)) el.hidden = key !== mode;
  for (const [i, b] of [...els.modes.children].entries()) { const on = MODES[i][0] === mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  if (mode !== 'answer') talk.moved();
  els.mode = mode;
  showClear();
  if (mode === 'answer') chatFollow.wrote();
}

const showClear = () => { els.clear.hidden = els.mode !== 'answer' || !chat.turns.length; els.earlier.hidden = els.mode !== 'answer'; };

function setTools(yes) { useTools = els.useTools.checked = yes; window.atlasKeep.set('atlas.tools.try', yes ? '1' : ''); showTools(); }
/** What the choice "Let Atlas use tools" means, in one line under the box while it is on, or why it cannot be turned on. */
function showTools() {
  const off = live.state?.toolsOn === false;
  els.useTools.disabled = off;
  els.useToolsLine.classList.toggle('is-off', off);
  els.useToolsLine.classList.toggle('on', useTools && !off);
  els.toolsOff.hidden = !off;
  if (off && !els.toolsOff.firstChild) swap(els.toolsOff, need('tools', 'Tools are off, so a model can only write answers.', { then: () => { els.useTools.checked = useTools = true; window.atlasKeep.set('atlas.tools.try', '1'); showTools(); } }));
  els.useToolsSub.textContent = off ? '' : 'It can then read files, set reminders and more. It asks you before it changes, sends or runs anything.';
  els.useToolsSub.classList.toggle('sr-only', !off && !useTools);
}

/** With at least one brain to choose from, letting Atlas choose comes first. */
const withAuto = (list, kind) => (list.length && live.state?.auto?.[kind] !== false ? [AUTO, ...list] : list);

/** A person's own brains first, then the ones other PCs in the pool lend. */
export const ownFirst = list => [...list.filter(b => !b.pool), ...list.filter(b => b.pool)];

function fillSelect(sel, brains, now, picked) {
  const chosen = brains.some(b => b.id === now) ? now : picked;
  const ids = brains.map(b => b.id).join(',');
  if (sel.dataset.ids !== ids) {
    sel.dataset.ids = ids;
    sel.replaceChildren(...(brains.length ? brains.map(b => h('option', { value: b.id, text: b.name })) : [h('option', { value: '', text: 'No AI model for this yet' })]));
  }
  if (chosen && brains.some(b => b.id === chosen)) sel.value = chosen;
  return sel.value;
}

const showPlan = () => swap(els.plan, planLine((live.state?.brains || []).find(b => b.id === chat.brainId)));

function setPicDefaults() {
  const b = (live.state?.brains || []).find(x => x.id === pic.brainId);
  pic.sized = false;
  els.width.value = b?.config?.width || 1024;
  els.height.value = b?.config?.height || 1024;
  if (pic.shape) setShape(pic.shape); else drawShape();
}
function ownSize() { pic.sized = true; pic.shape = ''; drawShape(); }
/** Square, wide or tall, each about as large as what the model draws by itself. On Automatic the smallest model that could be taken counts. */
function setShape(shape) {
  const all = brains().filter(x => x.caps?.image), own = all.find(x => x.id === pic.brainId), size = x => Math.sqrt((x.config?.width || 1024) * (x.config?.height || 1024));
  const base = own ? size(own) : Math.min(1024, ...all.map(size)), long = Math.round(base * 1.2 / 64) * 64, short = Math.round(base * 0.82 / 64) * 64, even = Math.round(base / 64) * 64;
  pic.shape = shape; pic.sized = true;
  [els.width.value, els.height.value] = shape === 'wide' ? [long, short] : shape === 'tall' ? [short, long] : [even, even];
  drawShape();
}
function drawShape() {
  const w = Number(els.width.value), t = Number(els.height.value), now = w === t ? 'square' : w > t ? 'wide' : 'tall';
  swap(els.shape, [['square', 'Square'], ['wide', 'Wide'], ['tall', 'Tall']].map(([key, text]) => h('button', { type: 'button', class: `seg-btn${key === now ? ' on' : ''}`, 'aria-pressed': String(key === now), 'data-key': 'pic-' + key, onclick: () => setShape(key), text })));
}

function onState(st) {
  const now = chat.jobId && st.jobs?.find(j => j.id === chat.jobId); if (now?.granted && !useTools) setTools(true);
  const texters = st.brains.filter(b => b.caps?.text);
  const drawers = st.brains.filter(b => b.caps?.image);
  const hadBrain = !!chat.brainId;
  chat.brainId = fillSelect(els.chatBrain, withAuto(ownFirst(texters), 'text'), chat.brainId, window.atlasKeep.get(CHAT_BRAIN));
  if (given.count) given.draw();
  showPlan();
  const before = pic.brainId;
  pic.brainId = fillSelect(els.picBrain, withAuto(ownFirst(drawers), 'image'), pic.brainId, window.atlasKeep.get(PIC_BRAIN));
  if (before !== pic.brainId) setPicDefaults();
  els.send.disabled = !chat.brainId || !!chat.jobId;
  els.make.disabled = !pic.brainId || !!pic.jobId;
  showTools();
  if (hadBrain !== !!chat.brainId) renderLog();

  // Chat: show paused or waiting notes for the answer being written.
  if (chat.jobId) {
    const j = st.jobs.find(x => x.id === chat.jobId);
    const turn = chat.turns.find(t => t.jobId === chat.jobId);
    if (j && turn) {
      if (turn.auto && j.brainName && j.brainId !== AUTO.id && turn.brainName !== j.brainName) { turn.brainName = j.brainName; renderLog(); }
      const q = st.queue.find(x => x.id === j.id);
      let status = j.state;
      if (j.state === 'running' && (st.loaded || []).some(l => l.brainId === j.brainId && l.state === 'loading')) status = 'loading';
      const now = toolNow(st, j);
      const tool = now ? `${now.state}:${now.title || now.name}` : '';
      if (turn.status !== status || (q && turn.reason !== q.reason) || (turn.toolKey || '') !== tool || (turn.ranOn || '') !== (j.ranOn || '')) { turn.ranOn = j.ranOn || ''; turn.status = status; turn.reason = q?.reason; turn.toolKey = tool; turn.tool = now; renderLog(); }
    }
  }
  renderPicStatus(st);
  videoState(st);
}

// ---------------- chat ----------------

/** Said in a live conversation. What was being answered was stopped by these words, and is over in a moment. */
async function sayAloud(words) {
  if (!chat.brainId) throw new Error('Choose a brain first.');
  for (let n = 0; chat.jobId && n < 100; n++) await new Promise(r => { setTimeout(r, 100); });
  if (chat.jobId) throw new Error('The answer before is still being written. Say that again in a moment.');
  const { job, error } = await send(words, true); if (error) throw error; return job;
}
let asking = false;
async function sendChat() {
  if (asking || chat.jobId || !(els.input.value.trim() || given.count)) return;
  if (!chat.brainId) { toast('Choose a brain first.', true); return; }
  asking = true;
  try { if (!(await given.ready())) return; } finally { asking = false; }
  const text = els.input.value.trim(); if (chat.jobId || !(text || given.count)) return;
  els.input.value = ''; els.input.focus(); send(text || JUST, false, given.take());
}

/** Asks an earlier question anew, with what went along with it: in the same words, or in new ones. What came after it goes, after a question when more was asked since. */
async function askAgain(q, words = q.content) {
  const at = chat.turns.indexOf(q); if (at < 0 || !words) return false;
  if (chat.jobId || asking) { toast('Wait for the answer to finish, or press Stop first.', true); return false; }
  if (!chat.brainId) { toast('Choose a brain first.', true); return false; }
  if (chat.turns.slice(at + 1).some(t => t.role === 'user') && !(await confirmBox('Ask this again?', 'The questions and answers that came after it are taken away.', 'Ask it again', false))) return false;
  if (chat.jobId || chat.turns[at] !== q) return false;
  chat.turns.splice(at);
  if (q.back && els.input.value.trim() === q.content) { els.input.value = ''; given.take(); }      // it was put back there when it did not get through
  send(words, false, { shots: q.shots, files: q.files, lost: q.lost, ...(at ? {} : { was: q }) });
  els.input.focus({ preventScroll: true });
  return true;
}
/** The pictures of the newest questions, at most four in all: a model is never shown more. */
function shotsOf(turns) { const out = new Map(); let left = 4; for (const t of [...turns].reverse()) if (t.shots?.length && left) { const some = t.shots.slice(0, left); left -= some.length; out.set(t, some); } return out; }
async function send(text, aloud = false, along = {}) {
  const { shots = [], files = [], lost = 0 } = along, q = { role: 'user', content: text, ...(lost ? { lost } : {}), ...(shots.length ? { shots } : {}), ...(files.length ? { files } : {}), ...(lost || shots.length || files.length ? { outside: 'given' } : {}) };
  if (along.was) talks.renew(along.was, q);
  chat.turns.push(q);
  const told = chat.turns.filter(t => t.content && !t.refused), withFiles = told.findLast(t => t.role === 'assistant' && t.files?.some(f => f.id)), seen = shotsOf(told), outside = outsideOf(chat.turns);
  const auto = chat.brainId === AUTO.id;
  const turn = { role: 'assistant', content: '', status: 'queued', jobId: null, auto, brainName: auto ? 'Atlas' : (live.state?.brains || []).find(b => b.id === chat.brainId)?.name || 'Brain' };
  chat.turns.push(turn);
  renderLog();
  chatFollow.start();
  setWriting(true);
  els.pace.start();
  try {
    const note = withFiles ? await filesNote(withFiles.jobId, withFiles.files) : '';
    const messages = told.map(t => ({ role: t.role, content: t.role === 'user' ? withTexts(t.content, t.files) + (t.lost ? '\n\n(Pictures went with this. They are not kept, so ask for them again when they are needed.)' : '') : t === withFiles ? t.content + note : t.content, ...(seen.has(t) ? { images: seen.get(t) } : {}), ...(t.role === 'user' && (t.outside === 'given' || (t === q && outside === 'given')) ? { theirs: true } : {}), ...(t.role === 'assistant' && t.jobId ? { job: t.jobId } : {}) }));
    const job = await api('/api/chat', { method: 'POST', body: { brainId: chat.brainId, messages, ...(useTools && live.state?.toolsOn !== false ? { tools: true } : {}), mayAsk: true, ...(outside ? { heard: true } : {}), ...(aloud ? { live: true } : {}) }, ...(aloud ? { noPin: true } : {}) });
    turn.jobId = job.id; chat.jobId = job.id; chat.stopSince = Date.now();
    els.pace.follow(job.id);
    if (!streams.has(job.id)) streams.set(job.id, '');
    renderLog(); return { job };
  } catch (e) {
    turn.status = 'failed'; turn.content = ''; turn.error = e.message;
    // Words that did not get through go back in the box, unless the next ones already stand there.
    const back = !aloud && !els.input.value.trim();
    if (back) { els.input.value = text; given.put(along); q.back = true; }
    if (e.refused || back) leaveOut(turn);
    setWriting(false);
    els.pace.clear();
    renderLog(); return { error: e };
  }
}

/** A question that was refused is not sent along again: the next one would be refused for it too. */
function leaveOut(turn) { const q = chat.turns[chat.turns.indexOf(turn) - 1]; if (q) q.refused = true; }

async function stopChat() {
  if (!chat.jobId) return;
  if (tooSoon(chat.stopSince)) { toast(EARLY_WORDS); return; }
  await stopNow();
}
/** Also by Escape, which cannot be the second click of a double-click on Send. */
async function stopNow() {
  await act(els.stop, () => api(`/api/jobs/${encodeURIComponent(chat.jobId)}/stop`, { method: 'POST' }));
  if (!chat.jobId && document.activeElement === document.body) els.input.focus({ preventScroll: true });
}

function newChat() {
  if (chat.jobId) { toast('Wait for the answer to finish, or press Stop first.', true); return; }
  const gone = chat.turns, kept = talks.id();
  chat.turns = []; els.pace.clear(); renderLog(); els.input.focus();
  toast(kept ? 'A new conversation. The last one is under "Earlier conversations".' : 'A new conversation.', { undo: () => { chat.turns = [...gone, ...chat.turns]; renderLog(); } });
}

function setWriting(on) {
  const onStop = document.activeElement === els.stop;
  els.stop.hidden = !on;
  els.send.hidden = on;
  els.send.disabled = on || !chat.brainId;
  if (!on) chat.jobId = null;
  if (onStop && !on) els.input.focus({ preventScroll: true });
}

function brainWhere(id) { return (live.state?.brains || []).find(b => b.id === id)?.where || ''; }

let tokensExplained = false;
function metaLine(j) {
  const bits = [cap(brainWhere(j.brainId)), `tokens in ${num(j.tokensIn)} / out ${num(j.tokensOut)}${tokensExplained ? '' : ' (tokens are pieces of words)'}`,
    `waited ${dur(j.waitMs)}`, `ran ${dur(j.runMs)}`];
  if (j.detail) bits.push(j.detail);
  tokensExplained = true;
  return bits.filter(Boolean).join(' · ');
}

function onFinished(j) {
  if (j.kind === 'image') return onPictureFinished(j);
  if (j.kind === 'video') return;                 // see video.js
  const turn = chat.turns.find(t => t.jobId === j.id);
  if (!turn) return;
  if (j.granted && !useTools) setTools(true);          // the person said yes to it in the conversation
  const words = j.text ?? streams.get(j.id) ?? '';
  turn.files = j.files || [];
  turn.content = words || (turn.files.length && j.result === 'ok' ? 'Here is what you asked for.' : '');
  turn.status = j.result || j.state;
  if (j.heard) turn.outside = 'read';
  turn.tool = null; turn.toolKey = '';
  turn.meta = metaLine(j);
  turn.notes = j.notes || [];
  turn.ranOn = j.ranOn || '';
  if (turn.auto && j.brainName) turn.brainName = j.brainName;
  turn.route = j.route || null;
  turn.vote = j.vote ?? null;
  if (j.result === 'failed') turn.error = j.detail || 'The brain could not answer.';
  if (j.refused) leaveOut(turn);
  streams.delete(j.id);
  if (chat.jobId === j.id) setWriting(false);
  renderLog();
}

function statusNote(t) {
  switch (t.status) {
    case 'queued': return t.reason ? plainReason(t.reason) : 'Waiting for its turn...';
    case 'loading': return 'Starting the AI model...';
    case 'paused': return 'Paused by the owner. The words so far are kept. Press Open on the Dashboard to carry on.';
    case 'stopped': return 'Stopped. The words so far are kept.';
    case 'cut': return 'Atlas was closed before this was finished.';
    default: return '';
  }
}

/** Says where the work was done when it left this PC through the pool. */
export const ranOnTag = name => (name ? h('span', { class: 'ran-on' }, icon('server', 13), h('span', { text: `Ran on ${name}` })) : null);

const isLive = t => !!t.jobId && streams.has(t.jobId) && chat.jobId === t.jobId;

/**
 * The words of an answer. While they arrive they are added to one piece of text, never rebuilt,
 * so text the person has selected stays selected. A finished answer is laid out once.
 */
function paintWords(t) {
  if (!isLive(t) && t.content) {
    if (t.shown === t.content) return;
    t.shown = t.content; t.node = null;
    t.textEl.classList.add('rich');
    swap(t.textEl, renderMarkdown(t.content, { code: (block, pre) => codeBar(block, pre, { save: saveCopy }) }).el);
    return;
  }
  const text = isLive(t) ? streams.get(t.jobId) || '' : '';
  if (!t.node || t.node.parentNode !== t.textEl) { t.node = document.createTextNode(''); t.shown = null; t.textEl.classList.remove('rich'); swap(t.textEl, t.node); }
  if (text.startsWith(t.node.data)) { if (text.length > t.node.data.length) t.node.appendData(text.slice(t.node.data.length)); } else t.node.data = text;
  const dots = t.textEl.querySelector('.typing');
  if (!text && !['failed', 'stopped', 'cut'].includes(t.status)) { if (!dots) t.textEl.append(h('span', { class: 'typing', text: '...' })); } else dots?.remove();
}

/** A question, with a way to change it: the box opens in its place, and the answer is written anew. */
function asked(t) {
  const words = h('div', { class: 'text', text: t.content }), el = h('div', { class: 'msg user' });
  const edit = h('button', { type: 'button', class: 'voice-read chat-change', 'data-key': 'chat-change', title: 'Change this question', 'aria-label': 'Change this question' }, icon('pencil', 15));
  const sent = () => [sentFiles(t.shots, t.files), t.lost ? h('p', { class: 'hint', text: `${plural(t.lost, 'picture')} went with this. Pictures you attach are not kept.` }) : null];
  const plain = () => swap(el, h('div', { class: 'who', text: 'You' }), sent(), words, edit);
  const close = () => { plain(); edit.focus({ preventScroll: true }); };
  edit.addEventListener('click', () => {
    const box = h('textarea', { rows: 1, 'aria-label': 'Change this question', value: t.content }), go = async () => { const now = box.value.trim(); if (now) await askAgain(t, now); else box.focus(); };
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); }
    });
    swap(el, h('div', { class: 'who', text: 'You' }), sent(), h('div', { class: 'composer try-change' }, box,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn small', text: 'Cancel', onclick: close }), h('button', { type: 'button', class: 'btn small primary', text: 'Ask again', onclick: go }))));
    box.focus(); box.setSelectionRange(box.value.length, box.value.length);
  });
  plain(); return el;
}
/** "Try again" under an answer. */
function againButton(t) {
  const b = h('button', { type: 'button', class: 'code-btn', 'data-key': 'chat-again' }, icon('refresh', 14), h('span', { text: 'Try again' }));
  b.addEventListener('click', () => { const q = chat.turns[chat.turns.indexOf(t) - 1]; if (q?.role === 'user') askAgain(q); });
  return b;
}

/** One turn of the conversation. Its element is made once and then only brought up to date. */
function bubble(t) {
  if (t.role === 'user') return (t.el ||= asked(t));
  if (!t.el) {
    t.whoEl = h('div', { class: 'who' }); t.textEl = h('div', { class: 'text' }); t.extraEl = h('div', { class: 'msg-extra' }); t.askEl = h('div', { class: 'approval-slot' });
    t.el = h('div', { class: 'msg brain' }, t.whoEl, t.textEl, t.extraEl, t.askEl);
  }
  t.el.className = `msg brain${t.status === 'paused' ? ' paused' : ''}${isLive(t) && t.status === 'running' ? ' writing' : ''}`;
  t.el.dataset.job = t.jobId || '';
  const whoKey = (t.brainName || '') + '|' + (t.ranOn || '');
  if (t.whoKey !== whoKey) { t.whoKey = whoKey; swap(t.whoEl, nameNode(plainBrain(t.brainName || 'Brain', t.ranOn)), ranOnTag(t.ranOn)); }
  paintWords(t);
  const note = statusNote(t);
  const done = !isLive(t) && !!t.content, over = done || ['failed', 'stopped', 'cut'].includes(t.status);
  // What stands under the words is redrawn only when it changes, so a selection in the words is not disturbed.
  const key = JSON.stringify([note, t.status, t.toolKey || '', (t.used || []).length, t.error || '', t.meta || '', done, over, t.notes || [], (t.pics || []).length, t.files || [], t.route?.why || '']);
  if (t.extraKey !== key) {
    t.extraKey = key;
    swap(t.extraEl,
      note ? h('div', { class: `msg-note ${t.status}`, text: note }) : null,
      toolLine(t.tool),
      usedLine(t.used),
      (t.pics || []).map(p => p.el),
      t.files?.some(f => f.id) ? fileCards(t.jobId, t.files) : t.files?.length ? sentFiles(null, t.files) : null,
      t.error ? h('div', { class: 'msg-note failed', text: t.error }) : null,
      !isLive(t) ? notesLines(t.notes) : null,
      !isLive(t) ? routeLine(t.route) : null,
      over ? h('div', { class: 'answer-foot' }, done ? copyAnswer(t.content) : null, againButton(t), done && t.jobId && !t.old ? voteButtons(t.jobId, t.vote, v => { t.vote = v; }) : null) : null,
      t.meta ? h('div', { class: 'meta detail-only', text: t.meta }) : null);
  }
  return t.el;
}

function renderLog() {
  showClear(); talks.save();
  if (!chat.turns.length) {
    const none = !!live.state && !chat.brainId;
    swap(els.log, h('div', { class: 'try-hello' }, mark(44), h('h2', { text: 'What can I do for you?' }),
      none ? [h('p', { text: 'Atlas needs a brain before it can answer. You can pick one on the Models screen.' }), h('a', { class: 'btn', href: '#/brains/models', 'data-key': 'try-models' }, icon('models', 16), h('span', { text: 'Open Models to choose a brain' }))]
        : h('div', { class: 'try-examples' }, EXAMPLES.map((text, i) => {
          const b = h('button', { type: 'button', class: 'btn', 'data-key': 'try-example-' + i, text });
          // The words as they stand on the button, so they are in the language of the screens.
          b.addEventListener('click', () => { els.input.value = b.textContent; els.input.focus(); });
          return b;
        }))));
    return;
  }
  keepNodes(els.log, chat.turns.map(bubble));
  chatFollow.wrote();
}

function paintStream(jobId) {
  if (jobId !== chat.jobId) return;
  const turn = chat.turns.find(t => t.jobId === jobId);
  if (!turn || !turn.el) { renderLog(); return; }
  if (turn.status !== 'running' && turn.status !== 'paused') { turn.status = 'running'; renderLog(); return; }
  paintWords(turn);
  chatFollow.wrote();
}

// ---------------- pictures ----------------

async function makePicture() {
  if (els.make.disabled && pic.brainId) return;      // one is being made already
  const prompt = els.prompt.value.trim();
  if (!prompt) { toast('Describe the picture first.', true); els.prompt.focus(); return; }
  if (!pic.brainId) { toast('Choose a brain that can draw.', true); return; }
  const body = { brainId: pic.brainId, prompt };
  // On Automatic the model's own size is used, unless the person typed one.
  if (pic.brainId !== AUTO.id || pic.sized) { body.width = Number(els.width.value) || 1024; body.height = Number(els.height.value) || 1024; }
  if (els.seed.value !== '') body.seed = Number(els.seed.value);
  pic.error = '';
  await act(els.make, async () => {
    const job = await api('/api/picture', { method: 'POST', body });
    pic.jobId = job.id; pic.prompt = prompt; pic.shaped = pic.shape;
    renderPicStatus(live.state);
  });
  els.make.disabled = !pic.brainId || !!pic.jobId;
}

function renderPicStatus(st) {
  if (!pic.jobId) {
    swap(els.picStatus, pic.error ? h('p', { class: 'note bad', text: pic.error }) : null);
    return;
  }
  const j = st?.jobs?.find(x => x.id === pic.jobId);
  const stopBtn = h('button', { type: 'button', class: 'btn small danger-outline', 'data-key': 'pic-stop' }, icon('stop', 13), h('span', { text: 'Stop' }));
  stopBtn.addEventListener('click', () => act(stopBtn, () => api(`/api/jobs/${encodeURIComponent(pic.jobId)}/stop`, { method: 'POST' })));
  let line, bar = null;
  if (!j || j.state === 'queued') {
    const q = st?.queue?.find(x => x.id === pic.jobId);
    line = q?.reason ? plainReason(q.reason) : 'Waiting for its turn...';
  } else if (j.state === 'paused') {
    line = 'Paused by the owner. Press Open on the Dashboard to carry on. The picture starts again with the same seed.';
  } else if ((st.loaded || []).some(l => l.brainId === j.brainId && l.state === 'loading')) {
    line = 'Starting the AI model...';
  } else if (j.progress && j.progress.total) {
    line = stepText(j.progress);
    bar = stepBar(j.progress);
  } else line = 'Getting ready...';
  swap(els.picStatus, h('div', { class: 'row pic-now' }, h('div', { class: 'grow' }, h('div', { class: 'pic-line', text: line }), bar), stopBtn));
}

const pictureImg = (j, cls, gone) => keptImg(j.id, cls, j.prompt, gone);

function onPictureFinished(j) {
  if (j.id !== pic.jobId) return;
  pic.jobId = null;
  els.make.disabled = !pic.brainId;
  if (j.result === 'ok') {
    j.prompt = pic.prompt; j.shape = pic.shaped;
    pic.current = j;
    pic.strip.unshift(j);
    pic.strip = pic.strip.slice(0, 6);
  } else {
    pic.error = j.result === 'stopped' ? 'The picture was stopped.' : (j.detail || 'The picture could not be made.');
  }
  renderPicStatus(live.state);
  renderPicture();
}

/** The words of an earlier picture go back in the box. Words of one's own that stood there can be brought back. */
function likeThis(j) {
  const had = els.prompt.value, shape = pic.shape; els.prompt.value = j.prompt;
  if (j.shape) setShape(j.shape);
  els.prompt.focus();
  if (had.trim() && !pic.strip.some(p => p.prompt === had.trim())) toast('The words of this picture are in the box now.', { undo: () => { els.prompt.value = had; if (shape) setShape(shape); els.prompt.focus(); } });
}

function renderPicture() {
  const j = pic.current;
  const actions = j ? pictureActions(j.id) : null;
  swap(els.picView, j ? [
    h('div', { class: 'pic-frame' }, pictureImg(j, 'pic-big', () => actions.markGone())),
    h('div', { class: 'row pic-words' }, h('p', { class: 'grow', translate: 'no', text: j.prompt }), h('button', { type: 'button', class: 'btn small', 'data-key': 'pic-like', onclick: () => likeThis(j) }, icon('pencil', 15), h('span', { text: 'Make another like this' }))),
    actions,
    j.ranOn ? h('p', { class: 'meta' }, ranOnTag(j.ranOn)) : null,
    routeLine(j.route, 'Drawn by'),
    h('div', { class: 'answer-foot' }, voteButtons(j.id, j.vote ?? null, v => { j.vote = v; })),
    h('p', { class: 'meta detail-only' }, [j.seed !== undefined ? `Seed ${j.seed}: use the same number to get the same picture again` : null, plainBrain(j.brainName, j.ranOn), `waited ${dur(j.waitMs)}`, `made in ${dur(j.runMs)}`, j.detail || null].filter(Boolean).join(' · ')),
  ] : h('div', { class: 'pic-frame' }, h('div', { class: 'pic-empty' }, icon('picture', 26), h('span', { text: 'Your picture will appear here.' }))));
  swap(els.strip, pic.strip.length > 1 ? pic.strip.map(p => {
    const b = h('button', { type: 'button', class: `thumb${p === j ? ' on' : ''}`, 'data-key': 'pic-thumb-' + p.id, 'aria-label': `Show picture with seed ${p.seed ?? ''}` }, pictureImg(p, 'thumb-img'));
    b.addEventListener('click', () => { pic.current = p; renderPicture(); });
    return b;
  }) : null);
}
