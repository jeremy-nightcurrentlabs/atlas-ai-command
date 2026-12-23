// Safety: one calm place to see that Atlas is protected, and to change the few choices that are yours.
import { h, s, swap, api, act, toast, confirmBox, modal, pinField, keepTicket, forgetTicket, isUnlocked, lockNow, when, plural } from './util.js';
import { icon } from './icons.js';
import { loadGuards, guardsPanel, inLine } from './guards.js';
import { loadContent, contentPanel } from './content.js';

let root, live, els = {};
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

export function init(el, l) {
  root = el; live = l;
  els.verdict = h('div', { id: 'safety-verdict' });
  els.checks = h('div', { class: 'panel', id: 'safety-checks' });
  els.guards = h('div', { class: 'panel', id: 'safety-guards' });
  els.content = h('div', { class: 'panel', id: 'safety-content' });
  els.reach = h('div', { class: 'panel choice-card', id: 'safety-reach' });
  els.pin = h('div', { class: 'panel choice-card', id: 'safety-pin' });
  els.keep = h('div', { class: 'panel choice-card', id: 'safety-keep' });
  els.net = h('div', { class: 'panel choice-card', id: 'safety-net' });
  els.start = h('div', { class: 'panel choice-card', id: 'safety-start' });
  els.tidy = h('div', { class: 'panel', id: 'safety-tidy' });
  els.changes = h('div', { class: 'panel detail-only', id: 'safety-changes' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Safety' }),
      h('p', { class: 'lead', text: 'See that Atlas is protected, and change the few choices that are yours.' })),
    els.verdict,
    h('div', { class: 'safety-grid' },
      h('div', { class: 'stack' }, els.checks, els.guards, els.content),
      h('div', { class: 'choices' }, els.reach, els.pin, els.start, els.keep, els.net),
      h('div', { class: 'stack safety-rest' }, els.tidy, els.changes)));
  live.on('safety', v => { if (v) { view = v; error = ''; if (!root.hidden) render(); } });
  live.on('look', () => { if (!root.hidden) render(); });
  // A safeguard was lifted, put back, or its time ran out: read the list again.
  live.on('state', st => { const k = JSON.stringify(st.guards?.lifted || []); if (k !== guardsKey) { guardsKey = k; if (!root.hidden) loadGuardList(); } });
  render();
}

export function show() { load(); loadStart(); loadGuardList(); }

// ---------------- safeguards that can be lifted ----------------

let guardsView = null, guardsError = '', guardsKey = '', contentView = null, contentError = '';
async function loadGuardList() {
  loadContent().then(v => { contentView = v; contentError = ''; }, e => { contentError = e.message; }).then(() => { if (view) renderContent(); });
  try { guardsView = await loadGuards(); guardsError = ''; } catch (e) { guardsError = e.message; }
  if (view) renderGuards();
}
function renderGuards() {
  swap(els.guards, guardsView ? guardsPanel(guardsView, loadGuardList)
    : [h('div', { class: 'panel-head' }, h('h2', { text: 'Safeguards' })), guardsError ? h('p', { class: 'note bad', text: guardsError }) : h('p', { class: 'working', text: 'Looking...' })]);
}

function renderContent() {
  swap(els.content, contentView ? contentPanel(contentView, v => { contentView = v; renderContent(); })
    : [h('div', { class: 'panel-head' }, h('h2', { text: 'What this PC refuses to make' })), contentError ? h('p', { class: 'note bad', text: contentError }) : h('p', { class: 'working', text: 'Looking...' })]);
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
  if (!view) {
    swap(els.verdict, h('div', { class: 'panel' }, error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'Checking...' })));
    for (const k of ['checks', 'guards', 'content', 'reach', 'pin', 'start', 'keep', 'net', 'tidy', 'changes']) els[k].hidden = true;
    return;
  }
  for (const k of ['checks', 'guards', 'content', 'reach', 'pin', 'start', 'keep', 'net', 'tidy', 'changes']) els[k].hidden = false;
  const w = verdictWords(view);
  swap(els.verdict, h('div', { class: `panel verdict ${w.state === 'good' ? 'go' : 'pause'}`, role: 'status' },
    seal(w.state),
    h('div', { class: 'grow' }, h('h2', { class: 'verdict-line', text: w.line }), h('p', { class: 'verdict-sub', text: w.sub }))));
  renderChecks(); renderGuards(); renderContent(); renderReach(); renderPin(); renderStart(); renderKeep(); renderNet(); renderTidy(); renderChanges();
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

async function checkEngines() {
  if (checking) return;
  checking = true; opened.set('engines', true); renderChecks();
  try {
    const out = await api('/api/safety/check-engines', { method: 'POST' });
    toast(out.ok ? `Checked ${plural(out.checked, 'file')}. Nothing has changed.` : 'A model program has changed. See the Safety screen.', !out.ok);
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
  swap(els.reach,
    h('h2', { class: 'question', id: 'q-reach', text: 'Where may Atlas send your work?' }),
    h('p', { class: 'question-sub', text: 'Your work is what you ask and the answers and pictures you get back.' }),
    h('div', { class: 'options', role: 'radiogroup', 'aria-labelledby': 'q-reach' }, REACH.map(r => option(now === r.key, r.name, r.sub, r.tag, 'reach-' + r.key, btn => pick(r, btn)))),
    away.length ? h('ul', { class: 'reach-brains', 'aria-label': 'Brains that are not on this PC' }, away.map(b => h('li', {},
      h('span', {}, h('span', { class: 'strong', text: b.name }), ` runs ${WHERE[b.where] || WHERE.unknown}`),
      b.allowed ? h('span', { class: 'pill go' }, icon('check', 14), 'Allowed now') : h('span', { class: 'pill pause' }, icon('warn', 14), 'Not allowed now')))) : null);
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
      go.disabled = false;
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
    ? [h('button', { type: 'button', class: 'btn', 'data-key': 'pin-change', onclick: async () => after(await setPin(true), 'Your PIN is changed.') }, 'Change PIN'),
       h('button', { type: 'button', class: 'btn', 'data-key': 'pin-off', onclick: async () => after(await removePin(), 'The PIN is turned off.') }, 'Turn off'),
       h('button', { type: 'button', class: 'btn', 'data-key': 'pin-lock', disabled: !isUnlocked(), onclick: async () => { await lockNow(); toast('Locked. Your PIN will be asked for before the next change.'); } }, icon('lock', 16), h('span', { text: 'Lock now' }))]
    : [h('button', { type: 'button', class: 'btn primary', 'data-key': 'pin-on', onclick: async () => after(await setPin(false), 'The PIN is on. Atlas will ask for it before changes.') }, icon('lock', 16), h('span', { text: 'Turn on a PIN' }))];
  swap(els.pin,
    h('h2', { class: 'question', text: 'Ask for a PIN before changes?' }),
    h('p', { class: 'question-sub', text: 'This guards against accidents and casual changes by people you share this PC with.' }),
    h('div', { class: 'row wrap' },
      h('span', { class: `pill ${on ? 'go' : 'grey'}` }, on ? icon('check', 14) : null, on ? (isUnlocked() ? 'On. Unlocked on this screen for a few minutes.' : 'On. Atlas asks before changes.') : 'Off. Changes are not asked about.')),
    h('div', { class: 'row wrap', style: { marginTop: '12px' } }, buttons),
    h('div', { class: 'plain-lines' },
      h('p', { text: 'The owner switch always works without the PIN, so you can always pause or stop Atlas.' }),
      on ? h('p', { text: 'Forgot your PIN? Close Atlas, put an empty file named reset-pin.txt in the Atlas data folder, and start Atlas again.' }) : null));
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
  { on: true, name: 'Yes, when I sign in', sub: 'Atlas starts each time you sign in to this computer, and waits quietly near the clock until you open it.', tag: 'Recommended' },
];

function renderStart() {
  const v = startView;
  const head = [h('h2', { class: 'question', id: 'q-start', text: 'Start Atlas with this computer?' }),
    h('p', { class: 'question-sub', text: 'Then Atlas is ready when you need it, also after the computer was restarted.' })];
  if (!v) { swap(els.start, head, startError ? h('p', { class: 'note bad', text: startError }) : h('p', { class: 'working', text: 'Looking...' })); return; }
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
    : h('p', { class: 'start-advanced', 'data-key': 'start-advanced', text: 'Advanced: Atlas can also run as a background service under its own account, from the moment the computer starts. The guide is the document "Starting Atlas by itself" (docs/STARTUP.md) that comes with Atlas.' });
  swap(els.start, head,
    v.can === false && s.on ? null
      : v.can === false
      ? h('p', { class: 'note', role: 'status' }, icon('info', 17), h('span', { text: v.why || 'This cannot be changed here.' }))
      : h('div', { class: 'options two', role: 'radiogroup', 'aria-labelledby': 'q-start' },
        START.map(o => option(!!v.atSignIn === o.on, o.name, o.sub, o.tag, 'start-' + (o.on ? 'yes' : 'no'), btn => pick(o.on, btn)))),
    service);
}

function renderKeep() {
  const now = view.settings.keepPicturesDays;
  const pick = async (d, btn) => {
    if (d < now && view.pictures > 0 && !(await confirmBox(`Keep pictures for ${d === 1 ? '1 day' : d + ' days'} only?`, `Saved pictures older than ${d === 1 ? '1 day' : d + ' days'} will be deleted.`, 'Yes, keep them for less time'))) return;
    await act(btn, async () => { took(await api('/api/safety', { method: 'POST', body: { keepPicturesDays: d } })); toast(`Saved: pictures are kept for ${d === 1 ? '1 day' : d + ' days'}.`); });
  };
  swap(els.keep,
    h('h2', { class: 'question', id: 'q-keep', text: 'How long should pictures be kept?' }),
    h('p', { class: 'question-sub', text: 'Pictures Atlas makes are saved on this PC so you can look at them again. Older ones are deleted by themselves.' }),
    h('div', { class: 'options', role: 'radiogroup', 'aria-labelledby': 'q-keep' },
      (view.settings.keepChoices || [1, 7, 30]).map(d => option(now === d, d === 1 ? '1 day' : `${d} days`, '', '', 'keep-' + d, btn => pick(d, btn)))));
}

// ---------------- going to the internet: model downloads, and sending projects to GitHub ----------------

const NET = [
  { key: 'modelDownloads', id: 'q-downloads', q: 'May Atlas download models when you ask?',
    sub: 'Atlas goes to the internet for models only when you press Download or Look for new models on the Models screen.',
    yes: 'Yes, when I ask', yesSub: 'The Models screen can download.', no: 'No, never', noSub: 'Atlas does not go to the internet for models.',
    ask: ['Let Atlas download models?', 'When you press Download or Look for new models, Atlas will fetch from the internet. Nothing you ask a brain is sent.', 'Yes, allow downloads'],
    saved: ['Saved: Atlas may download models when you ask.', 'Saved: Atlas will not download models.'] },
  { key: 'gitRemote', id: 'q-github', q: 'May Atlas send your projects to GitHub?',
    sub: 'This is for the Workspace screen. Atlas sends or fetches a project only when you press the button for it.',
    yes: 'Yes, when I ask', yesSub: 'Send and get projects, and use issues and pull requests.', no: 'No, never', noSub: 'Projects stay on this PC.',
    ask: ['Let Atlas send projects to GitHub?', 'When you send a project, its files go over the internet to GitHub. Nothing is sent unless you press the button, or say yes when a model asks. Once you are signed in, Atlas and its models may read the issues and pull requests of the project you have open.', 'Yes, allow sending'],
    saved: ['Saved: Atlas may send projects to GitHub when you ask.', 'Saved: Atlas will not send projects to GitHub.'] },
  { key: 'connectors', id: 'q-connectors', q: 'May Atlas use connectors?',
    sub: 'Connectors link Atlas to other services and tools. Only the ones you add on the Connectors tab of the Tools screen are ever used.',
    yes: 'Yes, the ones I add', yesSub: 'Connectors you have added can be used.', no: 'No, none', noSub: 'Every connector is switched off.',
    ask: ['Let Atlas use connectors?', 'The connectors you add on the Connectors tab of the Tools screen will be able to work. Each one says what leaves this computer before you add it.', 'Yes, allow connectors'],
    saved: ['Saved: Atlas may use the connectors you add.', 'Saved: every connector is switched off.'] },
];

function renderNet() {
  const st = view.settings || {};
  const known = NET.filter(n => typeof st[n.key] === 'boolean');
  els.net.hidden = !known.length;
  const set = async (n, to, btn) => {
    // Turning one on lets Atlas reach further, so it asks first. Turning one off never asks.
    if (to && !(await confirmBox(n.ask[0], [n.ask[1], 'You can change this back at any time.'], n.ask[2], false))) return;
    await act(btn, async () => { took(await api('/api/safety', { method: 'POST', body: { [n.key]: to } })); toast(n.saved[to ? 0 : 1]); });
  };
  swap(els.net, known.map((n, i) => h('div', { class: i ? 'net-next' : '' },
    h('h2', { class: 'question', id: n.id, text: n.q }),
    h('p', { class: 'question-sub', text: n.sub }),
    h('div', { class: 'options two', role: 'radiogroup', 'aria-labelledby': n.id },
      option(st[n.key] === true, n.yes, n.yesSub, '', n.key + '-yes', btn => set(n, true, btn)),
      option(st[n.key] === false, n.no, n.noSub, '', n.key + '-no', btn => set(n, false, btn))))));
}

// ---------------- tidy up, recent changes ----------------

function renderTidy() {
  const row = (key, label, explain, ask, run) => {
    const btn = h('button', { type: 'button', class: 'btn quiet-danger', 'data-key': key }, h('span', { text: label }));
    btn.addEventListener('click', async () => { if (await confirmBox(...ask)) act(btn, run); });
    return h('li', {}, h('div', { class: 'grow' }, h('div', { class: 'strong', text: label }), h('div', { class: 'row-sub', text: explain })), btn);
  };
  swap(els.tidy,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Tidy up' })),
    h('ul', { class: 'tidy' },
      row('tidy-pictures', 'Delete all saved pictures', view.pictures ? `${plural(view.pictures, 'picture')} saved on this PC now.` : 'No pictures are saved now.',
        ['Delete all saved pictures?', `${plural(view.pictures, 'picture')} will be deleted from this PC. This cannot be undone.`, 'Delete the pictures'],
        async () => { const out = await api('/api/safety/delete-pictures', { method: 'POST' }); toast(`Deleted ${plural(out.deleted, 'picture')}.`); await load(); }),
      row('tidy-records', 'Delete activity records', view.records ? `${plural(view.records, 'record')} of what was done and when. The Activity screen and its Usage tab are made from these.` : 'There are no activity records now.',
        ['Delete activity records?', `${plural(view.records, 'record')} will be deleted. Activity and Usage will start again from empty. This cannot be undone.`, 'Delete the records'],
        async () => { const out = await api('/api/safety/delete-records', { method: 'POST' }); toast(`Deleted ${plural(out.deleted, 'record')}.`); await load(); }),
      row('tidy-key', 'Make a new sign-in key', 'Any browser that was signed in will have to sign in again. The desktop app carries on by itself.',
        ['Make a new sign-in key?', 'Any browser that was signed in will have to sign in again. The desktop app carries on by itself.', 'Make a new key'],
        async () => { await api('/api/safety/new-key', { method: 'POST' }); toast('A new sign-in key is in use.'); await load(); })));
}

function renderChanges() {
  const list = [...(view.changes || [])].sort((a, b) => b.at - a.at).slice(0, 8);
  swap(els.changes,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Recent changes' }), h('span', { class: 'panel-meta', text: list.length ? 'newest first' : '' })),
    list.length ? h('ul', { class: 'changes' }, list.map(c => h('li', {}, h('time', { text: when(c.at) }), h('span', { text: c.what }))))
      : h('p', { class: 'empty', text: 'No safety choice has been changed yet.' }));
}
