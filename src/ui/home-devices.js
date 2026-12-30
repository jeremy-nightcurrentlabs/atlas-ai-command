// Home, Abilities, "Your smart home": lights, plugs, heating and the rest, through the Home Assistant app (home-assistant.io) when the
// owner runs it. That program is never just called "Home Assistant" here, because a tab of Atlas has nearly the same name.
import { h, swap, api, act, toast, modal, confirmBox, plural } from './util.js';
import { refusal } from './page-settings.js';
import { icon } from './icons.js';

const EVERY = 10_000, MOST = 80;
let el, view = null, error = '', said = '', timer = 0, asked = 0, words = '', held = 0, open = false;
const USES = [['use', 'May use'], ['look', 'Look only'], ['hidden', 'Hidden']];

const seen = () => !!el?.isConnected && el.offsetParent !== null && !document.hidden;
/** Reads the devices, and again every few seconds while the panel is on the screen. */
async function load() {
  clearTimeout(timer); const mine = ++asked; let same = false;
  try { const v = await api('/api/home-devices', { noPin: true }); if (mine !== asked) return; const as = JSON.stringify([view, error, said]); view = v; error = ''; same = as === JSON.stringify([view, error, said]); } catch (e) { if (mine !== asked) return; error = e.message; same = false; }
  // Nothing new, or somebody is choosing or typing here right now: what is on the screen stays.
  if (el.hidden || !(same || el.contains(document.activeElement?.closest('select, #dev-find')))) draw(); wait();
}
function wait() { clearTimeout(timer); if (view?.ready && seen()) timer = setTimeout(() => { if (seen()) load(); }, EVERY); }
/** Sends one change and shows the house as it is afterwards. */
const send = (btn, path, body, method = 'POST') => act(btn, async () => {
  said = ''; const mine = ++asked;
  try { const v = await api('/api/home-devices' + path, { method, ...(body ? { body } : {}) }); if (mine === asked) { view = v; error = ''; } } catch (e) { if (!e.cancelled) said = e.message; if (mine === asked) queueMicrotask(load); }
  draw(); wait();
});

const button = (key, cls, text, fn, ico) => { const b = h('button', { type: 'button', class: cls, 'data-key': key }, ico ? icon(ico, 15) : null, h('span', { text })); b.addEventListener('click', () => fn(b)); return b; };
const app = () => h('a', { href: 'https://www.home-assistant.io', target: '_blank', rel: 'noopener noreferrer' }, 'home-assistant.io');
const head = more => h('div', { class: 'panel-head' }, h('h2', { text: 'Your smart home' }), more);

function draw() {
  if (held) return;                    // a slider is being moved: it is not taken out of the hand
  el.hidden = false;
  if (!view) { swap(el, head(), error ? h('p', { class: 'note bad', role: 'alert', text: error }) : h('p', { class: 'working', text: 'One moment...' })); return; }
  if (!view.ready) {
    swap(el, head(), h('p', { class: 'home-p' }, 'Lights, plugs, heating and sensors in your home, by a button or a word to Atlas. It works through the Home Assistant app, a free program that connects the devices of a home (', app(), ').'),
      error ? h('p', { class: 'note bad', role: 'alert', text: error }) : null, h('div', { class: 'row' }, button('dev-connect', 'btn', 'Connect it', connectBox, 'plug')));
    return;
  }
  const shown = view.devices.filter(d => d.use !== 'hidden'), rooms = Map.groupBy(shown, d => d.area), used = shown.filter(d => d.use === 'use').length, trouble = said || error || view.trouble;
  swap(el, head(h('span', { class: 'panel-meta', text: `Atlas may use ${used} of ${plural(view.devices.length, 'device')}` })),
    trouble ? refusal(trouble, { then: load }) : null,
    shown.length ? h('div', { class: 'dev-rooms' }, [...rooms].map(([name, l]) => h('section', {}, h('h3', { class: 'home-sub', ...(name ? { translate: 'no', text: name } : { text: rooms.size > 1 ? 'No room' : 'Devices' }) }),
      h('ul', { class: 'home-list dev-list' }, [...l].sort((a, b) => (a.can.length ? 0 : 1) - (b.can.length ? 0 : 1)).slice(0, MOST).map(row)))))
      : trouble ? null : h('p', { class: 'empty', text: 'Atlas sees no device yet. Choose some below.' }),
    choices(), h('div', { class: 'row end' }, button('dev-test', 'btn small ghost', 'Test', b => act(b, async () => { const r = await api('/api/home-devices/test', { method: 'POST', body: {} }); toast(`It works. There are ${plural(r.devices, 'device')}.`); })), button('dev-change', 'btn small ghost', 'Change the key', connectBox),
      button('dev-off', 'btn small ghost', 'Disconnect', async b => { if (await confirmBox('Disconnect your smart home?', 'Atlas forgets the key and what you chose for each device. The devices stay as they are.', 'Disconnect')) send(b, '', null, 'DELETE'); })));
}

const set = (b, d, op, value) => send(b, '/set', { id: d.id, op, ...(value === undefined ? {} : { value }) });
/** A door, a gate or an alarm: asked every time. */
const guarded = async (b, d, op, title, text, ok) => { if (await confirmBox(title, text, ok)) send(b, '/set', { id: d.id, op, sure: true }); };
function row(d) {
  const may = d.use === 'use' && d.reachable, key = 'dev-' + d.id, out = [];
  if (may && d.guarded) {
    const go = (op, text) => out.push(button(`${key}-${op}`, 'btn small', text, b => guarded(b, d, op, `${text}: ${d.name}?`, 'This opens or guards your home, so Atlas asks every time.', text)));
    if (d.kind === 'gate') go(/^open/.test(d.state) ? 'close' : 'open', /^open/.test(d.state) ? 'Close' : 'Open');
    if (d.kind === 'lock') go(d.state === 'locked' ? 'unlock' : 'lock', d.state === 'locked' ? 'Unlock' : 'Lock');
    if (d.kind === 'alarm') go(d.state === 'disarmed' ? 'arm' : 'disarm', d.state === 'disarmed' ? 'Turn on' : 'Turn off');
    if (d.kind === 'switch') go(d.on ? 'off' : 'on', d.on ? 'Turn off' : 'Turn on');
    if (d.kind === 'scene') go('on', 'Start');                  // one with a lock or a gate in it
    if (d.kind === 'blind') go(d.state === 'closed' ? 'open' : 'close', d.state === 'closed' ? 'Open' : 'Close');
  } else if (may) {
    if (d.dims && (d.kind === 'blind' || d.on)) {
      const s = h('input', { type: 'range', class: 'dev-dim', min: d.kind === 'blind' ? 0 : 1, max: 100, value: d.pct ?? 100, 'data-key': key + '-dim', 'aria-label': `${d.kind === 'blind' ? 'How far open' : 'How bright'}: ${d.name}` });
      const hold = () => { held = 1; }, free = () => { held = 0; };
      s.addEventListener('pointerdown', hold); s.addEventListener('pointerup', free); s.addEventListener('pointercancel', free); s.addEventListener('blur', free);
      s.addEventListener('change', () => { free(); set(null, d, 'dim', Number(s.value)); }); out.push(s);
    }
    if (d.kind === 'climate' && d.target !== null) { const step = d.step && d.step > 0 ? d.step : 0.5; for (const [way, sign, text] of [[-1, '\u2212', 'Cooler'], [1, '+', 'Warmer']]) { const b = button(`${key}-${way}`, 'btn small dev-step', sign, x => set(x, d, 'heat', Number((d.target + way * step).toFixed(2)))); b.setAttribute('aria-label', `${text}: ${d.name}`); out.push(b); } }
    if (d.kind === 'blind') { const shut = d.state === 'closed'; out.push(button(key + '-go', 'btn small', shut ? 'Open' : 'Close', b => set(b, d, shut ? 'open' : 'close'))); }
    else if (d.kind === 'scene') out.push(button(key + '-go', 'btn small', 'Start', b => set(b, d, 'on')));
    else if (d.can.includes('on')) out.push(button(key + '-go', 'btn small', d.on ? 'Turn off' : 'Turn on', b => set(b, d, d.on ? 'off' : 'on')));
  }
  return h('li', {}, h('span', { class: 'dev-name' }, h('span', { translate: 'no', text: d.name }), d.kind === 'scene' && may ? null : h('span', { class: `row-sub${d.on && ['light', 'switch', 'fan', 'media'].includes(d.kind) ? ' dev-on' : ''}`, text: d.state })), out.length ? h('span', { class: 'dev-do' }, out) : null);
}

/** What Atlas may do, for each device. */
function choices() {
  const list = h('ul', { class: 'home-list dev-list' }), note = h('p', { class: 'row-sub', role: 'status' });
  const fill = () => {
    const w = words.toLowerCase().split(/\s+/).filter(Boolean), l = view.devices.filter(d => w.every(x => `${d.name} ${d.area} ${d.what}`.toLowerCase().includes(x)));
    note.textContent = l.length > MOST ? `The first ${MOST} of ${l.length}. Type a few letters to find others.` : l.length ? '' : 'No device fits.';
    swap(list, l.slice(0, MOST).map(d => {
      const s = h('select', { 'data-key': 'dev-use-' + d.id, 'aria-label': `What may Atlas do with ${d.name}?` }, USES.filter(([k]) => k !== 'use' || d.can.length).map(([k, t]) => h('option', { value: k, selected: d.use === k, text: k === 'use' && d.guarded ? 'May use (it asks)' : t })));
      s.addEventListener('change', async () => {
        if (s.value === 'use' && d.guarded && !(await confirmBox(`Let Atlas use ${d.name}?`, ['It opens or guards your home. Atlas then asks you every single time, only on its own screens, and never does it by itself.', 'You can change this back at any time.'], 'Yes, let it'))) { s.value = d.use; return; }
        send(null, '/use', { id: d.id, use: s.value });
      });
      return h('li', {}, h('span', { class: 'dev-name' }, h('span', { translate: 'no', text: d.name }), h('span', { class: 'row-sub' }, d.what[0].toUpperCase() + d.what.slice(1), d.area ? [', ', h('span', { translate: 'no', text: d.area })] : null)), h('span', { class: 'dev-do' }, s));
    }));
  };
  const find = h('input', { type: 'search', id: 'dev-find', maxlength: 60, autocomplete: 'off', value: words, 'data-key': 'dev-find', placeholder: 'A name, a room or a kind', 'aria-label': 'Find a device' });
  find.addEventListener('input', () => { words = find.value; fill(); });
  const people = h('input', { type: 'checkbox', id: 'dev-people', checked: view.people, 'data-key': 'dev-people' });
  people.addEventListener('change', async () => {
    if (people.checked && !(await confirmBox('Let people you know use your lights?', ['Everyone on your People screen can then turn lights, plugs and scenes on and off from an encrypted chat room, where you let Atlas use them. They cannot see how your home is, and nothing else works for them.', 'You can change this back at any time.'], 'Yes, let them', false))) { people.checked = false; return; }
    send(null, '/people', { on: people.checked });
  });
  fill();
  const box = h('details', { class: 'home-fold', id: 'dev-choose', open }, h('summary', { 'data-key': 'dev-choose' }, icon('down', 15), h('h2', { text: 'What Atlas may use' })),
    h('div', { class: 'home-fold-body' }, h('p', { class: 'home-p', text: 'Set a plug to "Look only" when it must never go off, such as the one of a freezer. "Turn everything off" then leaves it alone.' }), find, note, list,
      h('label', { class: 'dev-people', for: 'dev-people' }, people, h('span', { text: 'People I know may use lights and plugs in chat' }))));
  box.addEventListener('toggle', () => { open = box.open; });
  return box;
}

function connectBox() {
  modal(done => {
    const address = h('input', { type: 'url', id: 'dev-address', maxlength: 300, autocomplete: 'off', spellcheck: 'false', value: view.address }), token = h('input', { type: 'password', id: 'dev-token', maxlength: 2000, autocomplete: 'off', spellcheck: 'false' });
    const out = h('div', { class: 'dev-out', role: 'status' }), go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'dev-go' }, h('span', { text: 'Connect' })), test = h('button', { type: 'button', class: 'btn', 'data-key': 'dev-try' }, h('span', { text: 'Test' }));
    const run = async (path, then) => {
      go.disabled = test.disabled = true; done.busy(true); swap(out, h('p', { class: 'working', text: 'Asking your smart home...' })); let words = '';
      try { const r = await api('/api/home-devices/' + path, { method: 'POST', body: { address: address.value, token: token.value } }); swap(out); done.busy(false); then(r); }
      catch (e) { words = e.cancelled ? '' : e.message; swap(out, words ? refusal(words, { link: false }) : null); done.busy(false, words); }
      go.disabled = test.disabled = false;
    };
    test.addEventListener('click', () => run('test', r => swap(out, h('p', { class: 'note' }, icon('check', 18), h('span', { text: `It works. There are ${plural(r.devices, 'device')}.` })))));
    return h('form', { class: 'home-box', novalidate: true, onsubmit: e => { e.preventDefault(); run('connect', v => { token.value = ''; view = v; done(true); }); } }, h('h2', { id: 'dialog-title', text: 'Connect your smart home' }),
      h('p', { class: 'home-p' }, 'You need the Home Assistant app (', app(), ') running in your home. In it, open your profile, then Security, and make a long-lived access token. That is the key.'),
      h('div', { class: 'field' }, h('label', { for: 'dev-address', text: 'Its address' }), address),
      h('div', { class: 'field' }, h('label', { for: 'dev-token', text: 'The key' }), token, h('span', { class: 'hint', text: 'Whoever has it can use your whole home. Atlas keeps it in a file on this PC, sends it only to that address, and does not show it again.' })),
      out, h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), test, go));
  }, { calm: true }).then(ok => { if (ok) { open = true; said = ''; toast('Connected. Look over what Atlas may use.'); draw(); wait(); } });
}

/** One panel of the Abilities tab. */
export const panel = {
  init() { el = h('section', { class: 'panel', id: 'home-devices', hidden: true }); document.addEventListener('visibilitychange', () => { if (view?.ready && seen()) load(); }); return el; },
  show() { load(); },
};
