// People, Chat tab: Telegram and Discord, each folded away until it is wanted. The token of a bot is typed here once and
// never comes back to the screen. Said before anything is connected: the company behind the app can read what is said there.
import { h, swap, api, act, toast, confirmBox, plural } from './util.js';
import { icon } from './icons.js';
import { copyText, yesNo } from './people.js';

let box, view = null, error = '', timer = 0, again = () => {};
const open = new Set(), draft = {}, wrong = {}, picked = {}, code = {};      // by app

const STATE = { off: ['grey', 'Off'], starting: ['pause', 'Signing in'], on: ['go', 'On'], problem: ['stop', 'Something is wrong'] };
const out = (href, text, key) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', 'data-key': key, text });
const APPS = {
  telegram: {
    name: 'Telegram', what: 'Write to Atlas in the Telegram app, alone or in a group.', field: 'The token BotFather gave you',
    steps: () => [
      ['In Telegram, open a chat with ', out('https://t.me/botfather', '@BotFather', 'ca-botfather'), '. That is Telegram\'s own bot for making bots.'],
      ['Send /newbot. Give your bot a name, for example Atlas, and then a username that ends in "bot".'],
      ['BotFather answers with a token. Copy it, paste it below and press "Save". Show it to nobody: whoever has it can write as your bot.'],
      ['Turn Telegram on here, and link yourself with a code.'],
    ],
    groups: ['In a group Atlas answers when somebody replies to it or sends a command such as /ask or /weather. For that, add your bot to the group.',
      'Telegram does not show the bot anything else that is written there. To change that, send /setprivacy to @BotFather, choose your bot, and press "Disable". Then take the bot out of the group and add it again.'],
  },
  discord: {
    name: 'Discord', what: 'Write to Atlas in the Discord app, alone or on a server.', field: 'The token of your bot',
    steps: () => [
      ['Open the ', out('https://discord.com/developers/applications', 'Discord Developer Portal', 'ca-portal'), ', make a new application, give it a name, for example Atlas, and press "Create".'],
      ['Open "Bot" in the menu at the left. Under "Token", press "Reset Token" and copy the token. Show it to nobody: whoever has it can write as your bot.'],
      ['On the same page, under "Privileged Gateway Intents", turn on "Message Content". Without it, Atlas hears only messages that call it by name.'],
      ['Paste the token below, press "Save", and turn Discord on here.'],
      ['Press "Add it to a server". You can write to the bot alone once you are on a server together. Then link yourself with a code.'],
    ],
    groups: ['On a server Atlas answers when somebody calls it by name with @, replies to it, or sends a command such as .weather.'],
  },
};

/** The place on the page. more: reads the rest of the screen again, because the rooms are listed there. */
export function init(more) { again = more; box = h('div', { class: 'stack', id: 'chat-apps' }); return box; }
export async function load() {
  const was = JSON.stringify(view);
  try { view = await api('/api/chat-apps', { noPin: true }); error = ''; } catch (e) { error = e.message; }
  if (error || !view || JSON.stringify(view) !== was || !box.firstChild) { render(); if (was !== 'null') again(true); }
  watch();
}
/** While Atlas signs in, or a code waits for somebody to send it, this looks again every few seconds. */
function watch() {
  clearTimeout(timer);
  if (box.offsetParent && view?.apps.some(a => a.state === 'starting' || a.waiting.length)) timer = setTimeout(load, 2500);
}
const send = (id, path, body = {}) => api(`/api/chat-apps/${id}${path}`, { method: 'POST', body });

function render() {
  if (!view) { swap(box, error ? h('p', { class: 'note bad', text: error }) : null); return; }
  swap(box, view.apps.map(card));
}

function card(a) {
  const app = APPS[a.id], isOpen = open.has(a.id), [tone, word] = STATE[a.state] || STATE.off;
  return h('details', { class: 'panel people-steps chat-app', id: 'chat-' + a.id, open: isOpen ? '' : null },
    h('summary', { 'data-key': `ca-open-${a.id}`, onclick: () => { if (open.has(a.id)) open.delete(a.id); else open.add(a.id); } },
      h('span', { class: 'grow' }, h('span', { class: 'chat-app-name', text: app.name }), h('span', { class: 'question-sub', text: app.what })),
      a.on || a.key ? h('span', { class: `pill ${tone}` }, a.state === 'on' ? icon('check', 14) : a.state === 'problem' ? icon('warn', 14) : null, word) : null,
      h('span', { class: 'check-more' }, h('span', { class: 'closed', text: a.key ? 'Open' : 'Set it up' }), h('span', { class: 'opened', text: 'Close' }))),
    h('div', { class: 'chat-app-in' }, readable(app.name), onOff(a, app), steps(a, app), token(a, app), people(a, app),
      h('div', {}, h('h3', { class: 'people-sub', text: 'With others' }), app.groups.map(t => h('p', { class: 'question-sub', text: t })))));
}

const readable = name => h('p', { class: 'note' }, icon('eye', 18), h('span', { text: `${name} can read what is said there. Atlas keeps your private things out of it: your calendar, mail, memories and own tools stay on the Atlas screens and in encrypted rooms.` }));

function onOff(a, app) {
  const set = async (to, btn) => {
    if (to && !(await confirmBox(`Turn ${app.name} on?`, [`${app.name} can read what is said there. Atlas keeps your private things out of it.`, 'Atlas answers you and the people you linked, and nobody else. You can turn it off again at any time.'], 'Yes, turn it on', false))) return;
    await act(btn, async () => { view = await send(a.id, '', { on: to }); toast(to ? `Saved: ${app.name} is on. Atlas is signing in.` : `Saved: ${app.name} is off.`); render(); again(); watch(); });
  };
  const ask = yesNo('q-' + a.id, `Talk to Atlas from ${app.name}?`, a.key ? '' : 'On can be chosen once the token of your bot is saved.', a.on, [`ca-on-${a.id}`, `ca-off-${a.id}`], set, ['On', 'Off']);
  if (!a.key && !a.on) ask.querySelector(`[data-key="ca-on-${a.id}"]`).disabled = true;
  return h('div', {}, ask,
    a.on || a.state === 'problem' ? h('div', { class: 'chat-state', role: 'status' }, h('p', { class: 'chat-detail', text: a.detail })) : null,
    a.key && !view.internet ? h('p', { class: 'note' }, icon('info', 18), h('span', {}, 'Your safety setting does not allow the internet, which this needs. ', h('a', { href: '#/safety/choices', 'data-key': `ca-safety-${a.id}`, text: 'Open Settings' }))) : null,
    a.on && a.invite ? h('p', { class: 'chat-app-go' }, h('a', { class: 'btn', href: a.invite, target: '_blank', rel: 'noopener noreferrer', 'data-key': `ca-invite-${a.id}`, text: 'Add it to a server' })) : null);
}

const steps = (a, app) => {
  const list = h('ol', { class: 'chat-steps' }, app.steps().map(l => h('li', {}, l)));
  // Once the token is there the steps are out of the way.
  return a.key ? h('details', { class: 'people-steps' }, h('summary', { 'data-key': `ca-steps-${a.id}` }, h('span', { text: 'How the bot is made' }), h('span', { class: 'check-more' }, h('span', { class: 'closed', text: 'Show the steps' }), h('span', { class: 'opened', text: 'Hide the steps' }))), list)
    : h('div', {}, h('h3', { class: 'people-sub', text: 'Make a bot' }), list);
};

function token(a, app) {
  const id = `ca-token-${a.id}`, input = h('input', { type: 'password', id, 'data-key': id, maxlength: 400, autocomplete: 'off', spellcheck: 'false', placeholder: a.key ? 'Saved. Paste a new one to replace it' : '' });
  input.value = draft[a.id] ?? ''; input.addEventListener('input', () => { draft[a.id] = input.value; });
  const press = (key, label, fn, cls = '') => { const b = h('button', { type: 'button', class: `btn ${cls}`.trim(), 'data-key': `ca-${key}-${a.id}`, text: label }); b.addEventListener('click', () => fn(b)); return b; };
  const run = async (btn, fn) => { btn.disabled = true; wrong[a.id] = ''; try { await fn(); } catch (x) { wrong[a.id] = x.cancelled ? '' : x.message; } render(); };
  const save = btn => run(btn, async () => { if (!(draft[a.id] || '').trim()) throw new Error('Paste the token first.'); view = await send(a.id, '/key', { key: draft[a.id].trim() }); draft[a.id] = ''; toast('Saved: the token. It is not shown again.'); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); save(input); } });
  return h('div', { class: 'field' }, h('label', { for: id, text: app.field }), h('div', { class: 'chat-app-row' }, input, press('save', 'Save', save),
    a.key ? press('test', 'Test', btn => run(btn, async () => { const r = await send(a.id, '/test'); view = r; toast(r.said); })) : null,
    a.key ? press('remove', 'Remove', async btn => { if (await confirmBox('Remove the token?', `Atlas then leaves ${app.name}. The people you linked stay linked.`, 'Remove it')) run(btn, async () => { view = await send(a.id, '/key', { key: '' }); toast('The token is removed.'); again(); }); }, 'ghost') : null),
    h('span', { class: 'hint', text: `It stays in a file on this PC and is sent to ${app.name} only.` }),
    wrong[a.id] ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: wrong[a.id] })) : null);
}

function people(a, app) {
  const free = view.people, sel = h('select', { id: `ca-who-${a.id}`, 'data-key': `ca-who-${a.id}`, 'aria-label': 'Who to connect' }, free.map(p => h('option', { value: p.id, selected: p.id === (picked[a.id] ?? 'owner'), text: p.owner ? `${p.name} (you)` : p.name })));
  sel.addEventListener('change', () => { picked[a.id] = sel.value; });
  const make = h('button', { type: 'button', class: 'btn', 'data-key': `ca-code-${a.id}`, disabled: a.state !== 'on' }, icon('plus', 15), h('span', { text: 'Connect somebody' }));
  make.addEventListener('click', () => act(make, async () => { const r = await send(a.id, '/code', { userId: sel.value }); view = r; code[a.id] = r.code; render(); watch(); }));
  const c = code[a.id]; if (c && (c.until < Date.now() || !a.waiting.some(w => w.person === c.userId))) delete code[a.id];
  const now = code[a.id];
  return h('div', {}, h('h3', { class: 'people-sub', text: 'Who may write to it' }),
    a.linked.length ? h('ul', { class: 'people-invites' }, a.linked.map(l => h('li', {}, h('span', { class: 'grow' }, h('span', { class: 'strong', text: l.owner ? `${l.name} (you)` : l.name }), h('span', { class: 'row-sub detail-only', text: ` Number ${l.handle}` })), unlink(a, app, l))))
      : h('p', { class: 'question-sub', text: 'Nobody is connected yet, so Atlas answers nobody there.' }),
    now ? h('div', { class: 'people-fresh chat-app-code' },
      h('p', { text: `${now.name} sends this code to ${a.bot || 'the bot'} in a private chat on ${app.name}, before ${new Date(now.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. It works once.` }),
      h('div', { class: 'people-code-row' }, h('span', { class: 'people-code', tabindex: '0', text: now.code }), h('button', { type: 'button', class: 'btn', 'data-key': `ca-copy-${a.id}`, onclick: () => copyText(now.code, 'The code') }, icon('copy', 16), h('span', { text: 'Copy' }))),
      now.link ? h('p', { class: 'question-sub' }, 'Or open this link on the phone and press "Start": ', out(now.link, now.link, `ca-link-${a.id}`)) : null)
      : h('div', { class: 'chat-app-row' }, free.length ? sel : null, make),
    a.state === 'on' ? null : h('p', { class: 'question-sub', text: `Turn ${app.name} on first, so that Atlas hears the code.` }),
    a.rooms ? h('p', { class: 'question-sub', text: `Atlas knows ${plural(a.rooms, 'chat')} there. What works in each one is set below, under "Rooms and voice".` }) : null);
}
const unlink = (a, app, l) => {
  const b = h('button', { type: 'button', class: 'btn small ghost', 'data-key': `ca-unlink-${a.id}-${l.handle}`, 'aria-label': `Disconnect ${l.name}`, text: 'Disconnect' });
  b.addEventListener('click', async () => { if (await confirmBox(`Disconnect ${l.name}?`, `Atlas then no longer answers them on ${app.name}.`, 'Disconnect')) act(b, async () => { view = await send(a.id, '/unlink', { handle: l.handle }); toast('Disconnected.'); render(); again(); }); });
  return b;
};
