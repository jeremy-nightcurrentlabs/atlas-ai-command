// People, Chat tab: writing to Atlas from a chat app. One chat network for now (Matrix).
// The sign-in details never pass through the screens: they go in a file on this PC.
import { h, swap, api, act, toast, confirmBox, plural } from './util.js';
import { icon } from './icons.js';
import { option } from './safety.js';
import { copyText } from './people.js';

let root, live;
let view = null, error = '';
let roomsDraft = null, roomsError = '';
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
  els.card = h('div', { class: 'panel choice-card', id: 'chat-matrix' });
  els.settings = h('div', { class: 'panel', id: 'chat-settings' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Chat' }),
      h('p', { class: 'lead', text: 'Write to Atlas from a chat app on your phone or another computer. You and the people you added can ask it things there.' })),
    els.card, els.settings,
    h('p', { class: 'people-honest' }, icon('info', 18), h('span', { text: 'Other chat services can be added later.' })));
  let seen = '';
  live.on('state', st => { const k = JSON.stringify([st.parts?.channels, (st.brains || []).map(b => b.id)]); if (k !== seen) { seen = k; later(); } });
  live.on('look', () => { if (view) render(); });
}

export function show() { load(); }
function later() { if (root.hidden) return; clearTimeout(timer); timer = setTimeout(load, 400); }

async function load() {
  try { view = await api('/api/channels', { noPin: true }); error = ''; }
  catch (e) { error = e.message; }
  render();
}

function render() {
  if (!view) {
    swap(els.card, error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'Reading the chat settings...' }));
    els.settings.hidden = true;
    return;
  }
  els.settings.hidden = false;
  renderCard(); renderSettings();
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
  const onBtn = option(on, 'On', 'Atlas is signed in to your chat server and answers the people it knows.', '', 'matrix-on', btn => set(true, btn));
  if (!m.fileExists && !on) { onBtn.disabled = true; onBtn.setAttribute('aria-describedby', 'matrix-file-first'); }
  const facts = [];
  if (ch.state === 'on') {
    facts.push(plural(ch.rooms || 0, 'room'));
    facts.push(ch.encrypted ? 'Messages in encrypted rooms are encrypted end to end' : 'Encryption is not set up');
  }
  swap(els.card,
    h('h2', { class: 'question', id: 'q-matrix', text: 'Talk to Atlas from Matrix?' }),
    h('p', { class: 'question-sub', text: 'Matrix is an open chat network. You use it with a chat app on your phone or computer. Atlas needs an account of its own there.' }),
    h('div', { class: 'chat-state', role: 'status' },
      h('span', { class: `pill ${tone}` }, ch.state === 'on' ? icon('check', 14) : ch.state === 'problem' ? icon('warn', 14) : null, word),
      detail && detail.toLowerCase() !== String(word).toLowerCase() ? h('p', { class: 'chat-detail', text: detail }) : facts.length ? h('p', { class: 'chat-detail', text: facts.join('. ') + '.' }) : null),
    h('div', { class: 'options two', role: 'radiogroup', 'aria-labelledby': 'q-matrix' },
      option(!on, 'Off', 'Atlas contacts no chat server.', 'Safest', 'matrix-off', btn => set(false, btn)),
      onBtn),
    !m.fileExists && !on ? h('p', { class: 'note', id: 'matrix-file-first' }, icon('info', 18),
      h('span', { class: 'simple-only', text: 'Chat needs a one-time set-up. Open Detailed view for the steps.' }),
      h('span', { class: 'detail-only', text: 'On can be chosen once the sign-in file is in place. Steps 1 and 2 below say how.' })) : null,
    h('div', { class: 'detail-only' },
    h('h3', { class: 'people-sub', text: 'Where the sign-in details go' }),
    h('p', { class: 'question-sub', text: 'The password is never typed into Atlas or into a chat. It goes into one file on this PC, once.' }),
    h('div', { class: 'people-link' }, h('span', { class: 'mono', id: 'matrix-path', text: m.filePath || '' }),
      h('button', { type: 'button', class: 'btn small nowrap', 'data-key': 'matrix-copy', onclick: () => copyText(m.filePath || '', 'The place of the file') }, icon('copy', 16), h('span', { text: 'Copy' }))),
    h('p', { class: 'row-sub chat-file' }, m.fileExists ? icon('check', 15) : icon('info', 15), h('span', { text: m.fileExists ? 'The file is there.' : 'The file is not there yet.' })),
    h('h3', { class: 'people-sub', text: 'How to set it up' }),
    h('ol', { class: 'chat-steps' }, STEPS.map(t => h('li', { text: t }))),
    h('p', { class: 'row-sub', text: 'The full guide, with the exact wording for the file, is the document "Talking to Atlas from Matrix" (docs/MATRIX.md) that comes with Atlas.' })));
}

function renderSettings() {
  const s = view.settings || {};
  const texters = (live.state?.brains || []).filter(b => b.caps?.text);
  const brain = h('select', { id: 'talk-brain', 'data-key': 'talk-brain' },
    h('option', { value: '', selected: !s.defaultBrain, text: 'Let Atlas choose' }),
    texters.map(b => h('option', { value: b.id, selected: b.id === s.defaultBrain, text: b.name })));
  brain.addEventListener('change', () => act(brain, async () => {
    view = await api('/api/channels/settings', { method: 'POST', body: { defaultBrain: brain.value } });
    toast(brain.value ? `Saved: ${texters.find(b => b.id === brain.value)?.name || 'that brain'} answers in chat.` : 'Saved: Atlas chooses the brain for chat.');
    render();
  }));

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
    h('div', { class: 'field detail-only' }, h('label', { for: 'chat-rooms', text: 'Rooms Atlas may answer in' }), rooms,
      h('span', { class: 'hint', text: 'One room id on each line. Leave it empty to answer in every room Atlas was invited to by someone it knows. Your chat app shows a room\'s id in the room settings, under Advanced.' }),
      roomsError ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: roomsError })) : null,
      h('div', { class: 'row end' }, save)));
}
