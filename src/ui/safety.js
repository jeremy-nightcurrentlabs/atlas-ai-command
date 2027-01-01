// Safety: one calm place to see that Atlas is protected, and to change the few choices that are yours.
//
// Short tabs, so nobody has to read it all to find one thing. Safety, Safeguards and Clean up stand on the Settings screen, beside
// the choices themselves (settings.js); what is refused to other people stands under People. The first says how things stand and leads to the others. They share one picture of the core, read here.
// A title and a state are always in sight; the explanation is one press away ("Show more").
import { h, s, swap, api, act, toast, notice, confirmBox, modal, pinField, keepTicket, forgetTicket, isUnlocked, lockNow, when, plural, cap } from './util.js';
import { deleteAll, setKeep } from './talks.js';
import { icon } from './icons.js';
import { remember, loadGuards, guardGroups, fixedPanel, inLine } from './guards.js';
import { loadContent, contentPanels } from './content.js';

let live = null;
const els = {};
let view = null, error = '', checking = false;
const opened = new Map();      // check id -> whether the person opened or closed it

export const REACH = [
  { key: 'pc', name: 'This PC only', tag: 'Safest', sub: 'Nothing you ask ever leaves this computer.' },
  { key: 'home', name: 'My home network too', sub: 'Also other computers in your home, such as a second PC.' },
  { key: 'internet', name: 'Internet services too', sub: 'Also online AI services. What you ask them is sent over the internet.' },
];
export const WIDER = {
  home: ['Let Atlas use other computers in your home?', 'Brains you add that run on another computer in your home will be allowed. What you ask those brains is sent to that computer over your home network.', 'Yes, allow my home network'],
  internet: ['Let Atlas use internet services?', 'Brains you add that are online AI services will be allowed. What you ask those brains is sent over the internet to the company that runs them.', 'Yes, allow internet services'],
};
const WHERE = { pc: 'on this PC', home: 'on your home network', internet: 'on the internet', unknown: 'somewhere Atlas could not work out' };
const SIGN = { good: ['check', 'go', 'Good'], attention: ['warn', 'pause', 'Needs attention'], info: ['info', 'info', 'For your information'] };

const ALL = ['glance', 'checks', 'reach', 'pin', 'start', 'modelDownloads', 'gitRemote', 'connectors', 'updates', 'guards', 'fixed', 'content', 'stricter', 'keep', 'talks', 'tidy', 'changes'];
const head = (title, lead) => h('div', { class: 'page-head' }, h('h1', { text: title }), h('p', { class: 'lead', text: lead }));
const panel = (key, cls = 'panel') => (els[key] = h('div', { class: cls, id: 'safety-' + key }));

/** The first of the tabs to be drawn listens for news, for all of them. */
function listen(l) {
  if (live) return;
  live = l;
  live.on('safety', v => { if (v) { view = v; error = ''; render(); } });
  live.on('look', render);
  live.on('self-check', n => { loadSelf(); notice('Atlas checked itself', [n.changed ? plural(n.changed, 'thing has changed', 'things have changed') : plural(n.trouble, 'thing needs a look', 'things need a look'), 'See it in Settings, under Safety.'], { ico: icon('safety', 18), key: 'self-check' }); });
  // A safeguard was lifted, put back, or its time ran out: read the list again.
  live.on('state', st => { const k = JSON.stringify(st.guards?.lifted || []); if (k !== guardsKey) { guardsKey = k; loadGuardList(); } });
}
/** One tab: its title, a line about it, and its panels. `more` is read besides the checks when it is opened. */
const tab = (title, lead, build, more) => ({
  init(el, l) {
    listen(l);
    const wait = els['wait-' + title] = h('div', { class: 'panel' });
    el.append(head(title, lead), wait, ...build());
    render();
  },
  show() { load(); more?.(); },
});

export const overview = tab('Safety', 'See that Atlas is protected.', () => [
  els.verdict = h('div', { id: 'safety-verdict' }),
  h('div', { class: 'safety-two' }, panel('glance'), panel('checks'), panel('self', 'panel wide'))], () => { loadGuardList(); loadSelf(); });
/** For the Settings screen (settings.js), which holds the choices in its own groups. */
export { tab, panel, loadStart };
export const safeguards = tab('Safeguards', 'What models may not do without you.', () => [
  h('p', { class: 'safety-intro', text: 'Is one in your way? Turn it off for a while, or until you put it back. Atlas first says what could go wrong. Unless it says otherwise, this counts only for your own work on this PC, never for people you invited.' }),
  els.guards = h('div', { class: 'safety-two', id: 'safety-guards' }), panel('fixed', 'panel safety-next')], loadGuardList);
export const others = tab('Other people', 'What this PC refuses to make for them.', () => [
  h('p', { class: 'safety-intro', text: 'This is for requests from other people, other PCs and chat rooms. Who asks is told that this PC does not permit it. Your PC decides, so they cannot switch it off.' }),
  h('div', { class: 'safety-two' }, panel('content'), panel('stricter'))], loadGuardList);
export const cleanup = tab('Clean up', 'What Atlas keeps on this PC, and how to delete it.', () => [
  h('div', { class: 'panel choice-rows' }, panel('talks', ''), panel('keep', ''), panel('tidy', '')), panel('changes', 'panel safety-next detail-only')]);

// ---------------- safeguards that can be lifted ----------------

let guardsView = null, guardsError = '', guardsKey = '', contentView = null, contentError = '';
async function loadGuardList() {
  loadContent().then(v => { contentView = v; contentError = ''; }, e => { contentError = e.message; }).then(() => { if (view) { renderContent(); renderGlance(); } });
  try { guardsView = await loadGuards(); guardsError = ''; } catch (e) { guardsError = e.message; }
  if (view) { renderGuards(); renderGlance(); }
}
const waiting = err => (err ? h('p', { class: 'note bad', text: err }) : h('p', { class: 'working', text: 'Looking...' }));

function renderGuards() {
  els.fixed.hidden = !guardsView?.fixed?.length;
  if (!guardsView) { swap(els.guards, h('div', { class: 'panel wide' }, waiting(guardsError))); return; }
  swap(els.guards, guardGroups(guardsView, loadGuardList));
  swap(els.fixed, fixedPanel(guardsView));
}

function renderContent() {
  els.stricter.hidden = !contentView;
  if (!contentView) { swap(els.content, waiting(contentError)); return; }
  const parts = contentPanels(contentView, v => { contentView = v; renderContent(); renderGlance(); });
  swap(els.content, parts.kinds);
  swap(els.stricter, parts.stricter);
}

async function load() {
  const v = await live.checkSafety();
  if (!v) { error = 'Atlas is not answering, so the Safety picture could not be read.'; render(); }
}
/** Use a fresh picture the core just sent back, or fetch one. */
function took(v) { if (v && v.checks) live.setSafety(v); else return load(); return undefined; }

/** The seal: the arc and star of the Atlas mark round a tick or a warning sign. */
export function seal(state, small = false) {
  const good = state === 'good';
  const ticks = [];
  for (let i = 0; i < 24; i++) {
    const a = (i * 15) * Math.PI / 180, r1 = 24.5, r2 = i % 6 === 0 ? 21 : 22.6;
    ticks.push(s('line', { x1: (32 + r1 * Math.cos(a)).toFixed(2), y1: (32 + r1 * Math.sin(a)).toFixed(2), x2: (32 + r2 * Math.cos(a)).toFixed(2), y2: (32 + r2 * Math.sin(a)).toFixed(2) }));
  }
  return h('div', { class: `seal ${good ? 'go' : 'pause'}${small ? ' small' : ''}`, 'aria-hidden': 'true' },
    s('svg', { viewBox: '0 0 64 64', class: 'dial-ring' },
      s('circle', { cx: 32, cy: 32, r: 29, class: 'dial-track' }),
      small ? null : s('g', { class: 'seal-ticks' }, ticks),
      s('path', { d: 'M5.8 44.2A29 29 0 1 1 58.2 44.2', class: 'dial-arc' }),
      s('circle', { cx: 52.5, cy: 11.5, r: 3.2, class: 'dial-star' })),
    icon(good ? 'check' : 'warn', small ? 24 : 40));
}

/** The verdict in words, used here and on the Dashboard. */
export function verdictWords(v) {
  const need = (v?.checks || []).filter(c => c.state === 'attention');
  // "Protected" alone would not be the whole truth while the owner has lifted a safeguard.
  const off = live?.state?.guards?.lifted || [];
  if (!need.length && off.length) {
    return { state: 'attention', line: off.length === 1 ? '1 safeguard is off for now' : `${off.length} safeguards are off for now`,
      sub: `You turned off: ${off.map(g => inLine(g.title)).join('; ')}. Everything else is good.` };
  }
  if (!need.length) {
    // With the door open or chat on, "nothing leaves" would not be true: say what is shared.
    const door = (v?.checks || []).some(c => c.id === 'door'), chat = (v?.checks || []).some(c => c.id === 'chat');
    const pool = (v?.checks || []).some(c => c.id === 'pool');
    const first = door && chat ? 'Sharing is on: people you invited can reach Atlas, and Atlas answers in your chat rooms.'
      : door ? 'Sharing is on: people you invited can reach Atlas.'
      : chat ? 'Chat is on: Atlas answers in your chat rooms.'
      : '';
    const sub = pool ? (first ? first + ' The pool is on: Atlas may send requests to other PCs in your pool.' : 'The pool is on: Atlas may send requests to other PCs in your pool.')
      : first || 'Every check is good. There is nothing you need to do.';
    return { state: 'good', line: 'Atlas is protected', sub };
  }
  return { state: 'attention', line: need.length === 1 ? '1 thing needs your attention' : `${need.length} things need your attention`, sub: need.length === 1 ? need[0].detail : 'They are marked in the list below.' };
}

function render() {
  if (ALL.some(k => !els[k])) return;            // not every tab has been drawn yet
  const waits = Object.keys(els).filter(k => k.startsWith('wait-'));
  for (const k of waits) { els[k].hidden = !!view; if (!view) swap(els[k], error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'Checking...' })); }
  for (const k of ['verdict', ...ALL]) els[k].hidden = !view;
  if (!view) return;
  const w = verdictWords(view);
  swap(els.verdict, h('div', { class: `panel verdict ${w.state === 'good' ? 'go' : 'pause'}`, role: 'status' },
    seal(w.state),
    h('div', { class: 'grow' }, h('h2', { class: 'verdict-line', text: w.line }), h('p', { class: 'verdict-sub', text: w.sub }))));
  renderGlance(); renderChecks(); renderGuards(); renderContent(); renderReach(); renderPin(); renderStart(); renderKeep(); renderTalks(); renderNet(); renderTidy(); renderChanges();
}

// ---------------- at a glance: how each thing stands, and the way to change it ----------------

const listed = l => (l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`);
function renderGlance() {
  const st = view.settings, guards = guardsView?.guards || [], kinds = contentView?.kinds || [];
  const off = guards.filter(g => g.lifted).length, refused = kinds.filter(k => k.refused).length;
  const net = [st.modelDownloads && 'model downloads', st.gitRemote && 'GitHub', st.connectors && 'connectors'].filter(Boolean);
  const row = (to, name, words, tone = '') => h('li', {}, h('a', { class: 'glance', href: '#/' + to, 'data-key': 'glance-' + name },
    h('span', { class: 'glance-name', text: name }), h('span', { class: `glance-now ${tone}`, text: words }), icon('right', 16)));
  swap(els.glance,
    h('div', { class: 'panel-head' }, h('h2', { text: 'At a glance' })),
    h('ul', { class: 'glances' },
      row('settings/reach', 'Your work may go to', { pc: 'This PC only', home: 'Your home network too', internet: 'Internet services too' }[st.reach] || ''),
      row('settings/downloads', 'Allowed when you ask', net.length ? cap(listed(net)) : 'Nothing on the internet'),
      row('settings/pin', 'PIN before changes', st.pinSet ? 'On' : 'Off'),
      row('settings/safeguards', 'Safeguards', !guards.length ? '...' : off ? `${off} of ${guards.length} off for now` : `All ${guards.length} on`, off ? 'pause' : ''),
      row('people/limits', 'Harmful requests from others', !kinds.length ? '...' : !contentView.on ? 'Not checked for now' : refused === kinds.length ? 'Refused' : `${kinds.length - refused} of ${kinds.length} kinds allowed`, kinds.length && (!contentView.on || refused < kinds.length) ? 'pause' : ''),
      row('settings/cleanup', 'Pictures are kept for', plural(st.keepPicturesDays, 'day'))));
}

// ---------------- the checks ----------------

function renderChecks() {
  const detailed = window.atlasLook.view() === 'detailed';
  swap(els.checks,
    h('div', { class: 'panel-head' }, h('h2', { text: 'What Atlas checks' })),
    h('ul', { class: 'checks' }, view.checks.map(c => {
      const [ico, tone, word] = SIGN[c.state] || SIGN.info;
      const open = opened.has(c.id) ? opened.get(c.id) : (detailed || c.state === 'attention');
      let extra = null;
      if (c.id === 'engines') {
        const btn = h('button', { type: 'button', class: `btn small${checking ? ' busy' : ''}`, 'data-key': 'check-engines', disabled: checking },
          checking ? h('span', { class: 'working', text: 'Checking the model programs...' }) : [icon('refresh', 15), h('span', { text: 'Check now' })]);
        btn.addEventListener('click', checkEngines);
        extra = h('div', {}, btn);
      }
      // Two checks are about choices made on the People screen: say where, with a way there.
      if (c.id === 'door') extra = h('div', {}, h('a', { class: 'btn small', href: '#/people', 'data-key': 'check-door-go' }, icon('people', 15), h('span', { text: 'Open People' })));
      if (c.id === 'pool') extra = h('div', {}, h('a', { class: 'btn small', href: '#/people/pool', 'data-key': 'check-pool-go' }, icon('server', 15), h('span', { text: 'Open the Pool tab' })));
      if (c.id === 'chat') extra = h('div', {}, h('a', { class: 'btn small', href: '#/people/chat', 'data-key': 'check-chat-go' }, icon('try', 15), h('span', { text: 'Open the Chat tab' })));
      if ((c.id === 'pin' && !view.settings.pinSet) || (c.id === 'reach' && c.state === 'attention')) extra = h('div', {}, h('a', { class: 'btn small', href: '#/settings/' + c.id, 'data-key': `check-${c.id}-go` }, icon('sliders', 15), h('span', { text: 'See the setting' })));
      const d = h('details', { open },
        h('summary', { 'data-key': 'check-' + c.id },
          h('span', { class: `check-sign ${tone}` }, icon(ico, 16)),
          h('span', {}, h('span', { class: 'sr-only', text: word + ': ' }), c.title),
          h('span', { class: 'check-more' }, h('span', { class: 'closed', text: 'Show more' }), h('span', { class: 'opened', text: 'Show less' }))),
        h('div', { class: 'check-detail' }, h('p', { text: c.detail }), extra));
      d.addEventListener('toggle', () => opened.set(c.id, d.open));
      return h('li', { class: 'check' }, d);
    })));
}

let self = null, selfError = '', selfBusy = false;
async function loadSelf() { try { self = await api('/api/self-check'); selfError = ''; } catch (e) { selfError = e.message; } renderSelf(); }
/** Atlas checks itself every night: what has changed since the owner last said that it was fine. */
function renderSelf() {
  if (!els.self) return;
  const title = h('div', { class: 'panel-head' }, h('h2', { text: 'Atlas checks itself' }), self?.report ? h('span', { class: 'panel-meta', text: when(self.report.at) }) : null);
  if (!self) { swap(els.self, title, waiting(selfError)); return; }
  const go = (btn, path, body) => act(btn, async () => { self = await api('/api/self-check' + path, { method: 'POST', body }); renderSelf(); });
  const button = (key, label, ico, press, cls = 'btn small') => { const b = h('button', { type: 'button', class: cls, 'data-key': key }, ico ? icon(ico, 15) : null, h('span', { text: label })); b.addEventListener('click', () => press(b)); return b; };
  const r = self.report, row = (text, sub, btn, tone, ico) => h('li', {}, h('span', { class: `check-sign ${tone}` }, icon(ico, 16)), h('div', { class: 'grow' }, h('div', { class: 'strong', text }), sub ? h('div', { class: 'row-sub', text: sub }) : null), btn);
  swap(els.self, title,
    h('p', { class: 'question-sub', text: 'Every night Atlas looks at its own files, settings, people and keys, and tells only you what is different. It does not look after the PC itself.' }),
    r && (r.changed.length || r.trouble.length) ? h('ul', { class: 'tidy' },
      r.changed.map((c, i) => row(c.name, 'If this was not you, change your keys and look at your choices.', button('self-' + c.id, 'That was me', 'check', b => go(b, '/fine', { ids: [c.id] })), 'pause', 'warn')),
      r.trouble.map(t => row(t, '', null, 'pause', 'warn')))
      : h('p', { class: 'note' }, icon(r ? 'check' : 'info', 18), h('span', { text: r ? 'Nothing has changed, and nothing is wrong.' : 'It has not looked yet. The first look only writes down how things are.' })),
    h('div', { class: 'row wrap' },
      button('self-run', selfBusy ? 'Checking...' : 'Check now', 'refresh', async b => { selfBusy = true; b.lastChild.textContent = 'Checking...'; await go(b, '/run'); selfBusy = false; renderSelf(); }),
      r?.changed.length > 1 ? button('self-all', 'All of it was me', 'check', b => go(b, '/fine', { all: true })) : null,
      button('self-on', self.on ? 'Stop checking at night' : 'Check every night', '', b => go(b, '', { on: !self.on }))));
}

async function checkEngines() {
  if (checking) return;
  checking = true; opened.set('engines', true); renderChecks();
  try {
    const out = await api('/api/safety/check-engines', { method: 'POST' });
    toast(out.ok ? `Checked ${plural(out.checked, 'file')}. Nothing has changed.` : 'A model program has changed. See Settings, under Safety.', !out.ok);
  } catch (e) { toast(e.message, true); }
  checking = false;
  await load();
  renderChecks();
}

// ---------------- your choices ----------------

export function option(on, name, sub, tag, key, pick) {
  const btn = h('button', { type: 'button', class: `option${on ? ' on' : ''}`, role: 'radio', 'aria-checked': on ? 'true' : 'false', 'data-key': key },
    h('span', { class: 'option-name' }, name, tag ? h('span', { class: 'tag', text: tag }) : null),
    sub ? h('span', { class: 'option-sub' }, sub) : null);
  btn.addEventListener('click', () => { if (!on) pick(btn); });
  return btn;
}

/** One choice as a row: the question and a line at the left, what one can do about it at the right, anything more below. */
const choiceRow = (id, title, sub, acts, ...more) => h('div', { class: 'choice-row' },
  h('div', { class: 'choice-words' }, h('h2', { class: 'question', id, text: title }), [].concat(sub).filter(Boolean).map(t => h('p', { class: 'question-sub', text: t }))),
  acts ? h('div', { class: 'choice-acts' }, acts) : null, ...more);
/** The answers to a question, side by side. Each is [on, name, key, pick, tag]. */
const choiceSwitch = (id, answers) => h('div', { class: 'seg-buttons', role: 'radiogroup', 'aria-labelledby': id }, answers.map(([on, name, key, pick, tag]) => {
  const btn = h('button', { type: 'button', class: `seg-btn${on ? ' on' : ''}`, role: 'radio', 'aria-checked': on ? 'true' : 'false', 'data-key': key }, name, tag ? h('span', { class: 'seg-tag', text: tag }) : null);
  btn.addEventListener('click', () => { if (!on) pick(btn); });
  return btn;
}));

function renderReach() {
  const now = view.settings.reach;
  const rank = k => REACH.findIndex(r => r.key === k);
  const pick = async (r, btn) => {
    // Widening what is allowed asks first, in plain words. Narrowing never does.
    if (rank(r.key) > rank(now)) {
      const [title, text, yes] = WIDER[r.key];
      if (!(await confirmBox(title, [text, 'You can change this back at any time.'], yes, false))) return;
    }
    await act(btn, async () => { took(await api('/api/safety', { method: 'POST', body: { reach: r.key } })); toast(`Saved: ${r.name.toLowerCase()}.`); });
  };
  const away = (view.brains || []).filter(b => b.where !== 'pc');
  swap(els.reach, choiceRow('q-reach', 'Where may Atlas send your work?',
    ['Your work is what you ask and the answers and pictures you get back.', REACH.find(r => r.key === now)?.sub],
    choiceSwitch('q-reach', REACH.map(r => [now === r.key, r.name, 'reach-' + r.key, btn => pick(r, btn), r.tag])),
    away.length ? h('ul', { class: 'reach-brains', 'aria-label': 'Brains that are not on this PC' }, away.map(b => h('li', {},
      h('span', {}, h('span', { class: 'strong', text: b.name }), ` runs ${WHERE[b.where] || WHERE.unknown}`),
      b.allowed ? h('span', { class: 'pill go' }, icon('check', 14), 'Allowed now') : h('span', { class: 'pill pause' }, icon('warn', 14), 'Not allowed now')))) : null));
}

/** A small form in a box: fields, the core's own words when it refuses, Cancel and one answer. */
function pinDialog(title, intro, fields, okLabel, send) {
  return modal(done => {
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary', text: okLabel });
    const say = t => { error.textContent = t; error.hidden = false; };
    const form = h('form', {},
      h('h2', { id: 'dialog-title', text: title }), intro ? h('p', { text: intro }) : null,
      fields.map(f => f.el), error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const problem = send.check ? send.check() : '';
      if (problem) { say(problem); return; }
      go.disabled = true; done.busy(true);
      try { done(await send.run()); return; } catch (err) { say(err.message); done.busy(false, err.cancelled ? '' : err.message); }
      go.disabled = false; fields[0].input.focus(); fields[0].input.select();
    });
    return form;
  }, { calm: true });
}

export function setPin(change) {
  const cur = change ? pinField('pin-current', 'Your PIN now') : null;
  const a = pinField('pin-new', change ? 'New PIN' : 'Choose a PIN', '4 or more numbers or letters. Pick something you will remember.');
  const b = pinField('pin-again', 'Type it again');
  return pinDialog(change ? 'Change your PIN' : 'Turn on a PIN',
    change ? '' : 'Atlas will ask for this PIN before changes. This guards against accidents and casual changes by people you share this PC with.',
    [cur, a, b].filter(Boolean), change ? 'Change PIN' : 'Turn on the PIN', {
      check: () => (change && !cur.input.value ? 'Type your PIN as it is now.' : a.input.value.length < 4 ? 'The PIN needs 4 or more numbers or letters.' : a.input.value !== b.input.value ? 'The two do not match. Type the same PIN in both boxes.' : ''),
      run: async () => keepTicket(await api('/api/safety/pin', { method: 'POST', noPin: true, body: change ? { pin: a.input.value, current: cur.input.value } : { pin: a.input.value } })),
    });
}

function removePin() {
  const cur = pinField('pin-current', 'Your PIN');
  return pinDialog('Turn off the PIN?', 'After this, anyone using this PC can change the Atlas settings without being asked.', [cur], 'Turn off the PIN', {
    check: () => (cur.input.value ? '' : 'Type your PIN to turn it off.'),
    run: async () => { const out = await api('/api/safety/pin', { method: 'POST', noPin: true, body: { remove: true, current: cur.input.value } }); forgetTicket(); return out || true; },
  });
}

function renderPin() {
  const on = !!view.settings.pinSet;
  const after = async (out, words) => { if (!out) return; toast(words); const st = await api('/api/state').catch(() => null); if (st) { live.state = st; live.emit('state', st); } await load(); };
  const buttons = on
    ? [h('button', { type: 'button', class: 'btn small', 'data-key': 'pin-change', onclick: async () => after(await setPin(true), 'Your PIN is changed.') }, 'Change PIN'),
       h('button', { type: 'button', class: 'btn small', 'data-key': 'pin-off', onclick: async () => after(await removePin(), 'The PIN is turned off.') }, 'Turn off'),
       h('button', { type: 'button', class: 'btn small', 'data-key': 'pin-lock', disabled: !isUnlocked(), onclick: async () => { await lockNow(); toast('Locked. Your PIN will be asked for before the next change.'); } }, icon('lock', 16), h('span', { text: 'Lock now' }))]
    : [h('button', { type: 'button', class: 'btn small', 'data-key': 'pin-on', onclick: async () => after(await setPin(false), 'The PIN is on. Atlas will ask for it before changes.') }, icon('lock', 16), h('span', { text: 'Turn on a PIN' }))];
  swap(els.pin, choiceRow('q-pin', 'Ask for a PIN before changes?',
    ['This guards against accidents and casual changes by people you share this PC with.', 'The owner switch always works without it.',
      on ? 'Forgot your PIN? Close Atlas, put an empty file named reset-pin.txt in the Atlas data folder, and start Atlas again.' : ''],
    [h('span', { class: `pill ${on ? 'go' : 'grey'}` }, on ? icon('check', 14) : null, on ? (isUnlocked() ? 'On. Unlocked on this screen for a few minutes.' : 'On. Atlas asks before changes.') : 'Off'), buttons]));
}

// ---------------- starting with the computer ----------------

let startView = null, startError = '';
async function loadStart() {
  try { startView = await api('/api/startup', { noPin: true }); startError = ''; }
  catch (e) { if (!e.cancelled) startError = e.message; }
  if (view) renderStart();
}

export const START = [
  { on: false, name: 'No, I start it myself', sub: 'Atlas starts when you open it.' },
  { on: true, name: 'Yes, when I sign in', sub: 'Atlas waits quietly near the clock until you open it.', tag: 'Recommended' },
];

function renderStart() {
  const v = startView;
  const row = (sub, acts, ...more) => swap(els.start, choiceRow('q-start', 'Start Atlas with this computer?', ['Then Atlas is ready when you need it, also after a restart.', sub], acts, ...more));
  if (!v) { row('', startError ? h('p', { class: 'note bad', text: startError }) : h('p', { class: 'working', text: 'Looking...' })); return; }
  const pick = (to, btn) => act(btn, async () => {
    try { startView = await api('/api/startup', { method: 'POST', body: { atSignIn: to }, pinFor: to ? 'let Atlas start when you sign in' : 'stop Atlas starting by itself' }); }
    catch (e) { if (e.cancelled) { toast(e.message); return; } throw e; }
    toast(to ? 'Saved: Atlas starts when you sign in.' : 'Saved: you start Atlas yourself.');
    renderStart();
  });
  const s = v.service || {};
  const needs = s.needs || [];
  const service = s.on
    ? h('div', { class: 'start-service', role: 'status', 'data-key': 'start-service' },
      h('p', { class: 'start-service-line' }, icon('check', 17), h('span', { text: `Atlas runs as a background service under its own account${s.account ? ` (${s.account})` : ''}.` })),
      needs.length ? [h('p', { class: 'start-service-ask', text: 'These folders are waiting for your permission:' }),
        h('ul', { class: 'start-folders' }, needs.map(p => h('li', { text: p }))),
        h('p', { text: 'Answer the question in the Atlas window to let Atlas use these folders.' })] : null)
    : remember('start-advanced', h('details', { class: 'tech start-advanced' }, h('summary', { 'data-key': 'start-advanced' }, 'Advanced: start before anyone signs in', h('span', { class: 'check-more' }, h('span', { class: 'closed', text: 'Show more' }), h('span', { class: 'opened', text: 'Show less' }))),
      h('p', { text: 'Atlas can also run as a background service under its own account, from the moment the computer starts. The guide is the document "Starting Atlas by itself" (docs/STARTUP.md) that comes with Atlas.' })));
  row(v.can === false ? '' : START.find(o => o.on === !!v.atSignIn).sub,
    v.can === false && s.on ? null
      : v.can === false
      ? h('p', { class: 'note', role: 'status' }, icon('info', 17), h('span', { text: v.why || 'This cannot be changed here.' }))
      : choiceSwitch('q-start', START.map(o => [!!v.atSignIn === o.on, o.name, 'start-' + (o.on ? 'yes' : 'no'), btn => pick(o.on, btn), o.tag])),
    service);
}

function renderKeep() {
  const now = view.settings.keepPicturesDays;
  const pick = async (d, btn) => {
    if (d < now && view.pictures > 0 && !(await confirmBox(`Keep pictures and videos for ${d === 1 ? '1 day' : d + ' days'} only?`, `Saved pictures and videos older than ${d === 1 ? '1 day' : d + ' days'} will be deleted.`, 'Yes, keep them for less time'))) return;
    await act(btn, async () => { took(await api('/api/safety', { method: 'POST', body: { keepPicturesDays: d } })); toast(`Saved: pictures and videos are kept for ${d === 1 ? '1 day' : d + ' days'}.`); });
  };
  swap(els.keep, choiceRow('q-keep', 'How long should pictures and videos be kept?', 'They are saved on this PC. Older ones are deleted by themselves.',
    choiceSwitch('q-keep', (view.settings.keepChoices || [1, 7, 30]).map(d => [now === d, d === 1 ? '1 day' : `${d} days`, 'keep-' + d, btn => pick(d, btn)]))));
}

function renderTalks() {
  const { on, count } = view.talks;
  swap(els.talks, choiceRow('q-talks', 'Should Atlas keep your conversations?', `Those of Try it, Home and the Workspace, on this PC only. What you attach is not kept, and keys, passwords and the like are blacked out.${count ? ` ${plural(count, 'conversation')} now. Beyond 2,000 the oldest go first.` : ''}`,
    choiceSwitch('q-talks', [
      [on, 'Yes, keep them', 'talks-yes', btn => setKeep(true, btn, load)],
      [!on, 'No', 'talks-no', btn => setKeep(false, btn, load)]])));
}

// ---------------- going to the internet: model downloads, and sending projects to GitHub ----------------

export const NET = [
  { key: 'modelDownloads', id: 'q-downloads', q: 'May Atlas download models when you ask?',
    sub: 'Only when you press Download or Look for new models on the Models screen.',
    yes: 'Yes, when I ask', no: 'No, never',
    ask: ['Let Atlas download models?', 'When you press Download or Look for new models, Atlas will fetch from the internet. Nothing you ask a brain is sent.', 'Yes, allow downloads'],
    saved: ['Saved: Atlas may download models when you ask.', 'Saved: Atlas will not download models.'] },
  { key: 'gitRemote', id: 'q-github', q: 'May Atlas send your projects to GitHub?',
    sub: 'For the Workspace screen. Only when you press the button, or say yes when a model asks.',
    yes: 'Yes, when I ask', no: 'No, never',
    ask: ['Let Atlas send projects to GitHub?', 'When you send a project, its files go over the internet to GitHub. Nothing is sent unless you press the button, or say yes when a model asks. Once you are signed in, Atlas and its models may read the issues and pull requests of the project you have open.', 'Yes, allow sending'],
    saved: ['Saved: Atlas may send projects to GitHub when you ask.', 'Saved: Atlas will not send projects to GitHub.'] },
  { key: 'connectors', id: 'q-connectors', q: 'May Atlas use connectors?',
    sub: 'They link Atlas to other services. Only the ones you add on the Tools screen are ever used.',
    yes: 'Yes, the ones I add', no: 'No, none',
    ask: ['Let Atlas use connectors?', 'The connectors you add on the Connectors tab of the Tools screen will be able to work. Each one says what leaves this computer before you add it.', 'Yes, allow connectors'],
    saved: ['Saved: Atlas may use the connectors you add.', 'Saved: every connector is switched off.'] },
  { key: 'updates', id: 'q-updates', q: 'May Atlas look for a new version of itself once a day?',
    sub: 'It asks GitHub which versions there are. Nothing is downloaded or installed until you press for it.',
    yes: 'Yes, once a day', no: 'No, only when I press',
    ask: ['Look for a new version once a day?', 'Atlas will ask GitHub which versions there are. Nothing about you or your work is sent, but GitHub sees the internet address of this computer, as every website does.', 'Yes, once a day'],
    saved: ['Saved: Atlas looks for a new version once a day.', 'Saved: Atlas looks only when you press "Look for a new version" at the bottom of a screen.'] },
];

function renderNet() {
  const st = view.settings || {};
  const set = async (n, to, btn) => {
    // Turning one on lets Atlas reach further, so it asks first. Turning one off never asks.
    if (to && !(await confirmBox(n.ask[0], [n.ask[1], 'You can change this back at any time.'], n.ask[2], false))) return;
    await act(btn, async () => { took(await api('/api/safety', { method: 'POST', body: { [n.key]: to } })); toast(n.saved[to ? 0 : 1]); });
  };
  for (const n of NET) {
    els[n.key].hidden = typeof st[n.key] !== 'boolean';
    swap(els[n.key], choiceRow(n.id, n.q, n.sub, choiceSwitch(n.id, [
      [st[n.key] === true, n.yes, n.key + '-yes', btn => set(n, true, btn)],
      [st[n.key] === false, n.no, n.key + '-no', btn => set(n, false, btn)]])));
  }
}

// ---------------- tidy up, recent changes ----------------

const SPANS = [['hour', 'Of the last hour'], ['day', 'Of the last 24 hours'], ['old', 'Older than 30 days'], ['all', 'All of them']];
/** Asks which records go: of the last hour, the last day, the old ones, or all. Gives 'hour', 'day', 'old', 'all', or null. */
function spanBox(title, text, yes) {
  return modal(done => {
    const go = h('button', { type: 'button', class: 'btn danger', text: yes, disabled: true, onclick: () => done(box.querySelector('input:checked')?.value ?? null) });
    const box = h('div', { class: 'tidy-spans', role: 'radiogroup', 'aria-labelledby': 'dialog-title', onchange: () => { go.disabled = false; } }, SPANS.map(([value, words]) => h('label', { class: 'check-line' }, h('input', { type: 'radio', name: 'tidy-span', value }), h('span', { text: words }))));
    return [h('h2', { id: 'dialog-title', text: title }), h('p', { text }), box, h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), go)];
  });
}

function renderTidy() {
  // ask: the question and its answer, or what asks by itself, with the words of the button after it.
  const row = (key, label, explain, ask, run) => {
    const own = typeof ask === 'function';
    const btn = h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': key, 'aria-describedby': 'q-' + key, 'aria-haspopup': 'dialog' }, h('span', { text: own ? run : ask[2] }));
    btn.addEventListener('click', async () => { if (own) act(btn, ask); else { const yes = await (ask.spans ? spanBox(...ask) : confirmBox(...ask)); if (yes) act(btn, () => run(yes)); } });
    return choiceRow('q-' + key, label, explain, btn);
  };
  swap(els.tidy,
    row('tidy-pictures', 'Delete all saved pictures and videos', view.pictures ? `${plural(view.pictures, 'picture or video', 'pictures and videos')} saved on this PC now.` : 'No pictures or videos are saved now.',
      ['Delete all saved pictures and videos?', `${plural(view.pictures, 'picture or video', 'pictures and videos')} will be deleted from this PC. This cannot be undone.`, 'Delete them'],
      async () => { const out = await api('/api/safety/delete-pictures', { method: 'POST' }); toast(`Deleted ${plural(out.deleted, 'picture or video', 'pictures and videos')}.`); await load(); }),
    row('tidy-talks', 'Delete all conversations', view.talks.count ? `${plural(view.talks.count, 'conversation')} from Try it, Home and the Workspace on this PC now.` : 'No conversations are kept now.',
      () => deleteAll(view.talks.count, load), 'Delete them'),
    row('tidy-records', 'Delete activity records', view.records ? `${plural(view.records, 'record')} of what was done and when, shown on the Activity screen.` : 'There are no activity records now.',
      Object.assign(['Delete activity records?', 'Activity and Usage will not show them any more. This cannot be undone.', 'Delete the records'], { spans: true }),
      async which => { const out = await api('/api/safety/delete-records', { method: 'POST', body: { which } }); toast(`Deleted ${plural(out.deleted, 'record')}.`); await load(); }),
    row('tidy-memory', 'Delete everything Atlas remembers', 'What you and others asked it to remember. Your own list is on the Home screen, under Abilities.',
      ['Delete everything Atlas remembers?', 'What you, and everybody else here, asked Atlas to remember will be deleted. This cannot be undone.', 'Delete all of it'],
      async () => { const out = await api('/api/home-memory/delete-all', { method: 'POST', body: { everyone: true } }); toast(`Deleted ${plural(out.deleted, 'thing')}.`); }),
    row('tidy-key', 'Make a new sign-in key', 'Signs out every browser. The desktop app carries on by itself.',
      ['Make a new sign-in key?', 'Any browser that was signed in will have to sign in again. The desktop app carries on by itself.', 'Make a new key'],
      async () => { await api('/api/safety/new-key', { method: 'POST' }); toast('A new sign-in key is in use.'); await load(); }));
}

function renderChanges() {
  const list = [...(view.changes || [])].sort((a, b) => b.at - a.at).slice(0, 8);
  swap(els.changes,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Recent changes' }), h('span', { class: 'panel-meta', text: list.length ? 'newest first' : '' })),
    list.length ? h('ul', { class: 'changes' }, list.map(c => h('li', {}, h('time', { text: when(c.at) }), h('span', { text: c.what }))))
      : h('p', { class: 'empty', text: 'No safety choice has been changed yet.' }));
}
