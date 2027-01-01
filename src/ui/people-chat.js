// People, Chat tab: writing to Atlas from a chat app: Matrix here, Telegram and Discord in people-chat-apps.js.
// The sign-in details never pass through the screens: they go in a file on this PC.
import { h, swap, api, act, toast, confirmBox, plural, loadFailed } from './util.js';
import { icon } from './icons.js';
import { copyText, yesNo } from './people.js';
import * as apps from './people-chat-apps.js';

let root, live;
let view = null, error = '';
let roomsDraft = null, roomsError = '';
let voiceDraft = null, open = '', roomDraft = null, roomError = '';     // open: the room whose settings are shown
let howOpen = null;          // the steps, once the owner has opened or closed them
let stepsShown = false;       // in the Simple view the steps open when they are asked for
let timer = 0;
const els = {};

const STATE = {
  off: ['grey', 'Off'],
  starting: ['pause', 'Signing in'],
  on: ['go', 'Signed in'],
  problem: ['stop', 'Something is wrong'],
};
const STEPS = [
  'Make a new account for Atlas on your chat server, with a long password. Never use an account that you, another person or another program already uses.',
  'Make a text file called exactly matrix.json at the place shown above. Put three lines of details in it: the address of your chat server, the full name of Atlas\'s account, and its password. The guide shows the exact wording.',
  'Come back here and turn Matrix on. Atlas signs in once and then takes the password out of the file by itself.',
  'On the People tab, link each person\'s Matrix name to them, and your own name to you. Atlas answers only names it knows.',
  'In your chat app, make a room and invite Atlas\'s account to it.',
];

export function init(el, l) {
  root = el; live = l;
  els.card = h('div', { class: 'panel', id: 'chat-matrix' });
  els.settings = h('div', { class: 'panel', id: 'chat-settings' });
  els.rooms = h('div', { class: 'panel', id: 'chat-room-settings' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Chat' }),
      h('p', { class: 'lead', text: 'Write to Atlas from a chat app on your phone or another computer. You and the people you added can ask it things there.' })),
    h('div', { class: 'stack' }, els.card, apps.init(() => load(true)), h('div', { class: 'people-grid' }, els.settings, els.rooms)));
  let seen = '';
  live.on('state', st => { const k = JSON.stringify([st.parts?.channels, st.parts?.['chat-apps'], (st.brains || []).map(b => b.id)]); if (k !== seen) { seen = k; later(); } });
  live.on('look', () => { if (view) render(); });
}

export function show() { if (!view) render(); load(); }
function later() { if (root.hidden) return; clearTimeout(timer); timer = setTimeout(load, 400); }

async function load(rest = false) {
  try { view = await api('/api/channels', { noPin: true }); error = ''; }
  catch (e) { error = e.message; }
  render();
  if (rest !== true) apps.load();
}

function render() {
  if (!view) {
    swap(els.card, error ? loadFailed(error, load) : h('p', { class: 'working', text: 'Reading the chat settings...' }));
    els.settings.hidden = true; els.rooms.hidden = true;
    return;
  }
  els.settings.hidden = false;
  renderCard(); renderSettings(); renderRooms();
}

function renderCard() {
  const ch = (view.channels || []).find(c => c.kind === 'matrix' || c.id === 'matrix') || { state: 'off', detail: '' };
  const m = view.matrix || {};
  const on = !!m.on;
  const [tone, word] = STATE[ch.state] || STATE.off;
  // The core's own detail can be written for a programmer: say what to do in plain words instead.
  const detail = /npm\s+install/i.test(ch.detail || '') ? 'The encryption part for chat is missing. Install Atlas again, then turn chat on.' : (ch.detail || '');
  const set = async (to, btn) => {
    if (to && !(await confirmBox('Turn Matrix on?', ['Atlas will sign in to the chat server named in the file, with the account you made for it. Messages you and the people you added write to it there are answered by a brain on this PC.', 'You can turn it off again at any time.'], 'Yes, turn it on', false))) return;
    await act(btn, async () => {
      view = await api('/api/channels/matrix', { method: 'POST', body: { on: to } });
      toast(to ? 'Saved: Matrix is on. Atlas is signing in.' : 'Saved: Matrix is off. Atlas has left the chat server.');
      render();
    });
  };
  const facts = [];
  if (ch.state === 'on') {
    facts.push(plural(ch.rooms || 0, 'room'));
    facts.push(ch.encrypted ? 'Messages in encrypted rooms are encrypted end to end' : 'Encryption is not set up');
  }
  const ask = yesNo('q-matrix', 'Talk to Atlas from Matrix?', 'Matrix is an open chat network. You use it with a chat app on your phone or computer. Atlas needs an account of its own there.', on, ['matrix-on', 'matrix-off'], set, ['On', 'Off']);
  if (!m.fileExists && !on) { const b = ask.querySelector('[data-key="matrix-on"]'); b.disabled = true; b.setAttribute('aria-describedby', 'matrix-file-first'); }
  swap(els.card, ask,
    ch.state === 'off' && (!detail || /^off\.?$/i.test(detail)) ? null : h('div', { class: 'chat-state', role: 'status' },
      h('span', { class: `pill ${tone}` }, ch.state === 'on' ? icon('check', 14) : ch.state === 'problem' ? icon('warn', 14) : null, word),
      detail && detail.toLowerCase() !== String(word).toLowerCase() ? h('p', { class: 'chat-detail', text: detail }) : facts.length ? h('p', { class: 'chat-detail', text: facts.join('. ') + '.' }) : null),
    !m.fileExists && !on ? h('p', { class: 'note', id: 'matrix-file-first' }, icon('info', 18),
      h('div', { class: 'simple-only' }, h('span', { text: 'Chat needs a one-time set-up.' }),
        stepsShown ? null : h('div', {}, h('button', { type: 'button', class: 'btn small', 'data-key': 'matrix-steps', onclick: () => { stepsShown = howOpen = true; renderCard(); els.card.querySelector('[data-key="matrix-how"] summary')?.focus(); }, text: 'Show the steps' }))),
      h('span', { class: 'detail-only', text: 'On can be chosen once the sign-in file is in place. Steps 1 and 2 below say how.' })) : null,
    h('details', { class: `people-steps${stepsShown ? '' : ' detail-only'}`, 'data-key': 'matrix-how', open: howOpen ?? !m.fileExists ? '' : null },
      h('summary', { onclick: e => { howOpen = !e.currentTarget.parentElement.open; } }, h('span', { text: 'How to set it up' }), h('span', { class: 'check-more' }, h('span', { class: 'closed', text: 'Show the steps' }), h('span', { class: 'opened', text: 'Hide the steps' }))),
      h('div', { class: 'chat-how' },
        h('h3', { class: 'people-sub', text: 'Where the sign-in details go' }),
        h('p', { class: 'question-sub', text: 'The password is never typed into Atlas or into a chat. It goes into one file on this PC, once.' }),
        h('div', { class: 'people-link' }, h('span', { class: 'mono', id: 'matrix-path', text: m.filePath || '' }),
          h('button', { type: 'button', class: 'btn small nowrap', 'data-key': 'matrix-copy', onclick: () => copyText(m.filePath || '', 'The place of the file') }, icon('copy', 16), h('span', { text: 'Copy' }))),
        h('p', { class: 'row-sub chat-file' }, m.fileExists ? icon('check', 15) : icon('info', 15), h('span', { text: m.fileExists ? 'The file is there.' : 'The file is not there yet.' })),
        h('ol', { class: 'chat-steps' }, STEPS.map(t => h('li', { text: t }))),
        h('p', { class: 'row-sub', text: 'The full guide, with the exact wording for the file, is the document "Talking to Atlas from Matrix" (docs/MATRIX.md) that comes with Atlas.' }))));
}

function renderSettings() {
  const s = view.settings || {};
  const texters = (live.state?.brains || []).filter(b => b.caps?.text);
  const brain = h('select', { id: 'talk-brain', 'data-key': 'talk-brain' },
    h('option', { value: '', selected: !s.defaultBrain, text: 'Let Atlas choose' }),
    texters.map(b => h('option', { value: b.id, selected: b.id === s.defaultBrain, text: b.online ? `${b.name} (on the internet)` : b.name })));
  brain.addEventListener('change', () => act(brain, async () => {
    view = await api('/api/channels/settings', { method: 'POST', body: { defaultBrain: brain.value } });
    toast(brain.value ? `Saved: ${texters.find(b => b.id === brain.value)?.name || 'that brain'} answers in chat.` : 'Saved: Atlas chooses the brain for chat.');
    render();
  }).then(() => { brain.value = view.settings?.defaultBrain || ''; }));      // what was not saved does not stay chosen

  if (roomsDraft === null) roomsDraft = (s.rooms || []).join('\n');
  const rooms = h('textarea', { id: 'chat-rooms', rows: 4, spellcheck: 'false', 'data-key': 'chat-rooms', placeholder: '!abcdefgh:example.org' });
  rooms.value = roomsDraft;
  rooms.addEventListener('input', () => { roomsDraft = rooms.value; });
  const save = h('button', { type: 'button', class: 'btn', 'data-key': 'chat-rooms-save' }, h('span', { text: 'Save the rooms' }));
  save.addEventListener('click', async () => {
    const list = roomsDraft.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const bad = list.find(x => !/^![^\s]{1,250}$/.test(x));
    roomsError = bad ? `"${bad.slice(0, 60)}" is not a room id. A room id starts with an exclamation mark and has no spaces.` : '';
    if (roomsError) { renderSettings(); return; }
    save.disabled = true;
    try {
      view = await api('/api/channels/settings', { method: 'POST', body: { rooms: list } });
      roomsDraft = null; roomsError = '';
      toast(list.length ? `Saved: Atlas answers in ${plural(list.length, 'room')} only.` : 'Saved: Atlas answers in any room it was invited to by someone it knows.');
    } catch (x) { roomsError = x.cancelled ? '' : x.message; }
    render();
  });
  const n = (s.rooms || []).length;
  swap(els.settings,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Chat settings' })),
    h('div', { class: 'field' }, h('label', { for: 'talk-brain', text: 'Which brain answers in chat?' }), brain,
      h('span', { class: 'hint', text: 'Someone in a chat can still ask for another brain they are allowed to use.' })),
    h('p', { class: 'row-sub simple-only', text: n ? `Atlas answers in ${plural(n, 'chosen room')} only. Switch to Detailed to change them.` : 'Atlas answers in any room it was invited to by someone it knows.' }),
    h('div', { class: 'field detail-only' }, h('label', { for: 'chat-rooms', text: 'Matrix rooms Atlas may answer in' }), rooms,
      h('span', { class: 'hint', text: 'One room id on each line. Leave it empty to answer in every room Atlas was invited to by someone it knows. Your chat app shows a room\'s id in the room settings, under Advanced.' }),
      roomsError ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: roomsError })) : null,
      h('div', { class: 'row end' }, save)));
}

/** How Atlas behaves in each room: what it answers, what is off there, and how it sounds. */
function renderRooms() {
  const rooms = view.roomList || [], kinds = view.kinds || [];
  els.rooms.hidden = false;
  if (open && !rooms.some(r => r.space === open)) { open = ''; roomDraft = null; }
  const MOST = 300, example = 'For example: dry humor, teases us a little';
  const box = (id, value, draft) => { const t = h('textarea', { id, rows: 2, maxlength: MOST, 'data-key': id, placeholder: example }); t.value = value; t.addEventListener('input', () => draft(t.value)); return t; };
  const voice = box('chat-voice', voiceDraft ?? view.voice ?? '', v => { voiceDraft = v; });
  const saveVoice = h('button', { type: 'button', class: 'btn', 'data-key': 'chat-voice-save' }, h('span', { text: 'Save the voice' }));
  saveVoice.addEventListener('click', () => act(saveVoice, async () => {
    view = await api('/api/channels/settings', { method: 'POST', body: { voice: voice.value } });
    voiceDraft = null; toast(view.voice ? 'Saved: this is how Atlas sounds in chat.' : 'Saved: Atlas sounds like itself in chat.'); render();
  }));
  const said = r => [!r.shared || r.everything ? 'Answers everything' : 'Answers when called', r.off.length ? `Off: ${kinds.filter(k => r.off.includes(k.id)).map(k => k.name).join(', ')}` : '', r.voice ? 'A voice of its own' : ''].filter(Boolean).join('. ') + '.';
  const tick = (key, checked, words, sub, change) => { const b = h('input', { type: 'checkbox', id: key, 'data-key': key, checked }); b.addEventListener('change', () => change(b.checked)); return h('label', { class: 'check-line', for: key }, b, h('span', {}, words, sub ? h('span', { class: 'check-sub', text: sub }) : null)); };
  const form = r => {
    const d = roomDraft ||= { everything: r.everything, off: [...r.off], voice: r.voice };
    const save = h('button', { type: 'button', class: 'btn', 'data-key': 'room-save' }, h('span', { text: 'Save this room' }));
    save.addEventListener('click', async () => {
      save.disabled = true;
      try { view = await api('/api/channels/room', { method: 'POST', body: { space: r.space, ...d } }); open = ''; roomDraft = null; roomError = ''; toast('Saved: the settings of this room.'); }
      catch (x) { roomError = x.cancelled ? '' : x.message; }
      render();
    });
    return h('div', { class: 'stack' },
      r.shared ? tick('room-everything', d.everything, 'Answer everything in this room', 'Without this, Atlas answers only when somebody calls its name or sends a command.', on => { d.everything = on; }) : null,
      h('h3', { class: 'people-sub', text: 'What works in this room' }),
      h('div', {}, kinds.map(k => tick('room-kind-' + k.id, !d.off.includes(k.id), k.name, '', on => { d.off = on ? d.off.filter(x => x !== k.id) : [...d.off, k.id]; }))),
      h('div', { class: 'field' }, h('label', { for: 'room-voice', text: 'How Atlas sounds in this room' }), box('room-voice', d.voice, v => { d.voice = v; }), h('span', { class: 'hint', text: 'Leave it empty to use the voice for all rooms.' })),
      roomError ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: roomError })) : null,
      h('div', { class: 'row end' }, save));
  };
  swap(els.rooms,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Rooms and voice' })),
    h('div', { class: 'field' }, h('label', { for: 'chat-voice', text: 'How should Atlas sound in chat?' }), voice,
      h('span', { class: 'hint', text: 'A few words of your own. It changes the tone only. Serious questions still get a serious answer.' }),
      h('div', { class: 'row end' }, saveVoice)),
    rooms.length ? rooms.map((r, i) => h('div', { class: 'chat-room' },
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('strong', { text: r.name }), h('p', { class: 'row-sub', text: said(r) })),
        h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'room-open-' + i, 'aria-expanded': String(open === r.space), 'aria-label': `Settings of ${r.name}`, onclick: () => { open = open === r.space ? '' : r.space; roomDraft = null; roomError = ''; render(); } }, h('span', { text: open === r.space ? 'Close' : 'Change' }))),
      open === r.space ? form(r) : null)) : h('p', { class: 'row-sub', text: 'The rooms Atlas is in are listed here.' }));
}
