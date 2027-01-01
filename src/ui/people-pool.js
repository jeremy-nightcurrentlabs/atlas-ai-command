// People, Pool tab: several PCs whose owners trust each other share work.
// Off until the owner turns it on. Everything here asks the core and shows its words as they are.
import { h, swap, api, act, toast, confirmBox, modal, ago, plural, loadFailed } from './util.js';
import { need } from './page-settings.js';
import { icon } from './icons.js';
import { yesNo, rowFold, factsLine, typingIn } from './people.js';
import { option } from './safety.js';
import * as linking from './link.js';
import { acrossLink } from './brains-across.js';
import { askButton } from './asks.js';
import { timeBox, leftNode, isLifted } from './guards.js';

let root, live;
let view = null, error = '';
let draft = { name: '', link: '', code: '', both: false }, addError = '', adding = false;
const opened = new Set();     // the PCs whose settings are open
let timer = 0;
const els = {};

const ABOUT = 'Link PCs that each run Atlas and whose owners trust each other. When this PC is busy, a request can be answered by a linked PC that is free, and you can pick a brain on another PC yourself. The PCs talk straight to each other, with nothing in the middle.';
const PRIVACY = 'The owner of the PC that runs a request could see it. Link only PCs of people you would trust with what you ask.';

export function init(el, l) {
  root = el; live = l;
  els.card = h('div', { class: 'panel', id: 'pool-card' });
  els.choices = h('div', { class: 'panel', id: 'pool-choices' });
  els.list = h('div', { class: 'panel flush', id: 'pool-list' });
  els.add = h('div', { id: 'pool-add' });
  els.how = h('div', { id: 'pool-how' });
  els.link = h('div', { class: 'panel', id: 'pool-link' });
  linking.panel(els.link, l, () => load());
  // The way with a link and a code stays, for a PC that cannot be found or whose Atlas is older.
  const code = h('details', { class: 'panel flush people-steps pool-by-code', 'data-key': 'pool-by-code' }, h('summary', {}, h('span', { text: 'Link with a code instead' }), h('span', { class: 'check-more', text: 'For a PC somewhere else, or with an older Atlas' })),
    h('div', { class: 'pool-grid' }, els.add, els.how));
  els.far = h('div', { hidden: true });
  els.on = h('div', { class: 'pool-on' }, els.far, els.list, els.choices, code);
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Share with other PCs' }),
      h('p', { class: 'lead', text: 'Share work between this PC and other PCs that run Atlas.' })),
    h('div', { class: 'stack' }, els.link, els.on, acrossLink('pool-across'), els.card));
  let seen = '';
  live.on('state', st => { const k = JSON.stringify(st.pool || null); if (k !== seen) { seen = k; later(); } });
  live.on('look', () => { if (view) render(); });
  // The other PCs are asked every few seconds by Atlas: show its newest words while this tab is open.
  setInterval(() => { if (!root.hidden && view?.on && view.peers.length && !document.querySelector('dialog[open]')) load(); }, 15000);
}

export function show() {
  const wanted = /^#\/people\/pool\/([\w-]+)$/.exec(location.hash)?.[1];      // one PC, chosen on the Mesh screen
  if (wanted) { history.replaceState(null, '', '#/people/pool'); opened.add(wanted); }
  if (!view) render();
  load().then(() => { if (wanted) els.list.querySelector(`[data-key="pool-set-${CSS.escape(wanted)}"]`)?.closest('li')?.scrollIntoView({ block: 'start' }); });
  linking.load();
}
function later() { if (root.hidden) return; clearTimeout(timer); timer = setTimeout(load, 300); }

async function load() {
  try { view = await api('/api/pool', { noPin: true }); error = ''; }
  catch (e) { error = e.message; }
  render();
}

function render() {
  if (!view) {
    swap(els.card, error ? loadFailed(error, load) : h('p', { class: 'working', text: 'Reading the settings...' }));
    els.on.hidden = true;
    return;
  }
  renderCard();
  els.on.hidden = !view.on;
  if (!view.on) return;
  els.far.hidden = live.safety?.settings?.reach !== 'pc';
  if (!els.far.hidden) swap(els.far, need('home', 'Atlas may send your work nowhere but this PC, so it reaches no other PC.', { then: load }));
  renderChoices(); renderList(); renderHow();
  if (!typingIn(els.add)) renderAdd();
}

function renderCard() {
  const on = !!view.on;
  const set = async (to, btn) => {
    if (to === on) return;
    if (to && !(await confirmBox('Share work with other PCs?', ['Atlas will then talk to the PCs you link. Nothing is sent until you link a PC, and nothing goes by itself until you say so below.', PRIVACY, 'You can turn this off again at any time.'], 'Yes, turn it on', false))) return;
    if (!to && view.peers.length && !(await confirmBox('Stop sharing work with other PCs?', ['Atlas stops talking to every linked PC at once. A request that is running on another PC is let go.', 'The PCs stay on your list, so you can turn this on again later.'], 'Yes, turn it off'))) return;
    await act(btn, async () => {
      view = await api('/api/pool', { method: 'POST', body: { on: to }, pinFor: to ? 'turn sharing work on' : 'turn sharing work off' });
      toast(to ? 'Saved: sharing work is on. Link a PC above.' : 'Saved: sharing work is off. Atlas contacts no other PC.');
      render();
    });
  };
  swap(els.card, yesNo('q-pool', 'Share work with other PCs?', on ? PRIVACY : ABOUT, on, ['pool-on', 'pool-off'], set),
    on ? null : h('p', { class: 'note' }, icon('eye', 18), h('span', { text: PRIVACY })));
}

function renderChoices() {
  const line = (key, on, words, sub, body, saved, off = false) => {
    const box = h('input', { type: 'checkbox', id: 'pool-' + key, 'data-key': 'pool-' + key, checked: on, disabled: off });
    box.addEventListener('change', async () => {
      const to = box.checked;
      try {
        view = await api('/api/pool', { method: 'POST', body: body(to), pinFor: 'change what may go to other PCs' });
        toast(saved(to));
      } catch (e) { if (!e.cancelled) toast(e.message, true); }
      render();
    });
    return h('label', { class: `check-line pool-choice${off ? ' is-off' : ''}`, for: 'pool-' + key }, box, h('span', {}, words, h('span', { class: 'check-sub', text: sub })));
  };
  swap(els.choices,
    h('div', { class: 'panel-head' }, h('h2', { text: 'What may go to other PCs' })),
    h('p', { class: 'question-sub', text: 'With both of these off, a request goes to another PC only when you pick a brain that is on that PC.' }),
    line('auto', !!view.auto, 'Send my requests to a free PC by themselves when this PC is busy',
      'Only to a linked PC that has the same model. Requests that use tools or a workspace always stay on this PC.',
      to => ({ auto: to }), to => (to ? 'Saved: your requests may go to a free PC when this PC is busy.' : 'Saved: your requests wait on this PC.')),
    line('members', !!view.members, 'Requests from people I invited may be passed on too',
      view.auto || view.members ? 'What they write then reaches another PC, and its owner could see it.' : 'What they write would then reach another PC, and its owner could see it. Turn on the first choice to use this.',
      to => ({ members: to }), to => (to ? 'Saved: requests from people you invited may be passed on.' : 'Saved: requests from people you invited stay on this PC.'), !view.auto && !view.members));
}

function peerRow(p) {
  const lends = p.brains || [];
  const check = h('button', { type: 'button', class: 'btn small', 'data-key': 'pool-check-' + p.id }, icon('refresh', 15), h('span', { text: 'Check now' }));
  check.addEventListener('click', () => act(check, async () => {
    const now = await api(`/api/pool/peers/${p.id}/check`, { method: 'POST', pinFor: `ask ${p.name} how it is` });
    toast(now.reachable ? `${p.name} is answering.` : `${p.name}: ${now.words}.`, !now.reachable);
    await load();
  }));
  const remove = h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'pool-remove-' + p.id }, icon('remove', 15), h('span', { text: 'Remove' }));
  remove.addEventListener('click', async () => {
    if (!(await confirmBox(`Remove ${p.name} from your linked PCs?`, [`This PC will no longer send anything to ${p.name}, and its brains leave your list.`, `To add it again you will need a new code from its owner. If ${p.name} also sends requests here, that is not changed: remove it on the People tab to stop that.`], 'Remove it'))) return;
    act(remove, async () => { await api(`/api/pool/peers/${p.id}`, { method: 'DELETE', pinFor: `remove ${p.name} from your linked PCs` }); toast(`${p.name} was removed from your linked PCs.`); await load(); });
  });
  const good = p.reachable && p.words === 'Reachable';
  const tone = good ? 'go' : p.reachable ? 'pause' : p.checkedAt ? 'stop' : 'grey';
  const words = good ? 'Answering' : p.words;
  const facts = [
    ['Waiting there', p.reachable ? plural(p.waiting || 0, 'request') + (p.running ? `, ${p.running} running` : '') : 'Not known'],
    ['Last checked', p.checkedAt ? ago(p.checkedAt) : 'Not yet'],
  ];
  const [set, fold] = rowFold(opened, p.id, 'pool-set-' + p.id, p.name, renderList, () => [
    h('div', { class: 'pool-lends' },
      h('span', { class: 'row-sub', text: lends.length ? 'Brains it lends you:' : p.reachable ? 'No model there that this PC may use yet. Add one on that PC. If it has one, its owner chooses who may use it in the group your PC is in.' : 'Its models are not known, because it does not answer.' }),
      lends.length ? h('ul', { class: 'pool-brains' }, lends.map(b => h('li', {}, icon(b.kind === 'picture' ? 'picture' : 'try', 15), h('span', { class: 'strong', text: b.name }), h('span', { class: 'row-sub', text: b.kind === 'picture' ? 'draws pictures' : 'writes answers' }), h('span', { class: 'row-sub mono detail-only', text: b.model || '' })))) : null),
    view.auto ? autoLine(p) : null,
    handsPart(p),
    h('p', { class: 'row-sub detail-only' }, 'Its link: ', h('span', { class: 'mono', text: p.link })),
    h('div', { class: 'row wrap person-acts' }, check, renameBtn(p), remove)]);
  return h('li', { class: 'who' },
    h('div', { class: 'who-head' },
      h('span', { class: 'person-ico', 'aria-hidden': 'true' }, icon('server', 17)),
      h('div', { class: 'who-words' },
        h('div', { class: 'who-name' }, h('strong', { class: 'person-name', text: p.name }), h('span', { class: `pill pool-words ${tone}`, role: 'status', text: words })),
        lends.length ? h('div', { class: 'who-lends' }, h('span', { class: 'sr-only', text: 'Brains it lends you:' }), h('span', { class: 'bname', text: lends.map(b => b.name).join(', ') })) : null,
        factsLine(facts),
        // What was allowed stays in sight, also while the settings are folded.
        p.hands?.on ? h('div', { class: 'who-allowed' }, icon('unlock', 14), h('span', { text: `Models on ${p.name} may work on your files` })) : null),
      h('div', { class: 'who-acts' }, askButton('pool-ask-' + p.id, { peer: p.id, cls: 'small' }), set)),
    fold);
}

// ---------------- may models on that PC work on the files of this one ----------------

const HANDS_WORDS = [
  'Whatever the model on that PC asks to read in the workspace you have open is sent to that PC, and its owner could see it. That can be any file there, except files that usually hold passwords or keys.',
  'The model asks here to read and change files in the workspace you have open, and to run commands there. Atlas on this PC does that work. It asks you once in each answer before the model reads anything, and before each change and each command.',
];
// The promise above holds only while the stricter rules are on.
const looseWords = () => (isLifted('remote') ? 'Right now the safeguard "Stricter rules for models on other PCs" is off, so Atlas may not ask you.' : '');
/**
 * Asks whether models on a PC of the pool may work in the open workspace here, and for how long.
 * Answers true when the owner said yes. Also opened from other screens, when a brain on such a PC is picked.
 */
export async function handsBox(peerId, peerName, { always = false } = {}) {
  const ok = await timeBox({
    kicker: 'Models on another PC', title: `Let models on ${peerName} work on your files?`, words: [HANDS_WORDS[1], looseWords()].filter(Boolean),
    riskTitle: `What leaves this PC`, risk: `${HANDS_WORDS[0]} Say yes only if you trust the owner of ${peerName} with this project.`,
    times: [{ minutes: 15, name: '15 minutes', tag: 'Safest' }, { minutes: 60, name: '1 hour' }, { minutes: 480, name: '8 hours' }, { minutes: null, name: 'Always, until I turn it off' }],
    first: always ? null : 15,
    after: 'You can turn this off at any moment on the People screen, under "Share with other PCs".',
    okLabel: m => (m === null ? 'Yes, always' : `Yes, for ${m === 15 ? '15 minutes' : m === 60 ? '1 hour' : '8 hours'}`),
    send: m => api(`/api/pool/peers/${peerId}`, { method: 'PATCH', body: { hands: true, minutes: m }, pinFor: `let models on ${peerName} work on your files` }),
  });
  if (ok) { toast(`Saved: models on ${peerName} may work on your files.`); if (view) load(); }
  return ok;
}

function handsPart(p) {
  if (p.handsAble === undefined) return null;
  const q = 'q-hands-' + p.id;
  const head = h('h3', { id: q, text: 'May models on this PC work on your files?' });
  if (!p.handsAble) return h('div', { class: 'pool-hands' }, head, h('p', { class: 'row-sub', text: `Not possible yet: Atlas on ${p.name} is too old for this, it has not answered yet, or none of the brains it lends can use tools. Its brains can still answer you.` }));
  const on = !!p.hands?.on, forNow = on && !!p.hands.until;
  const off = btn => act(btn, async () => {
    await api(`/api/pool/peers/${p.id}`, { method: 'PATCH', body: { hands: false }, pinFor: `stop models on ${p.name} working on your files` });
    toast(`Saved: models on ${p.name} may not work on your files.`); await load();
  });
  return h('div', { class: 'pool-hands' }, head,
    h('p', { class: 'question-sub', text: looseWords() || 'Only in the workspace you have open. Atlas asks you once in each answer before the model reads, and before each change and each command.' }),
    h('div', { class: 'options', role: 'radiogroup', 'aria-labelledby': q },
      option(!on, 'No', 'Its models only answer.', 'Safest', 'hands-no-' + p.id, off),
      option(forNow, 'For a while', forNow ? leftNode(p.hands.until) : 'You choose how long.', '', 'hands-while-' + p.id, () => handsBox(p.id, p.name)),
      option(on && !forNow, 'Always', 'Until you turn it off.', '', 'hands-always-' + p.id, () => handsBox(p.id, p.name, { always: true }))));
}

// Each PC has its own say in the shared queue: a PC that is not fully trusted can still be used by picking its brains.
function autoLine(p) {
  const box = h('input', { type: 'checkbox', id: 'pool-pc-auto-' + p.id, 'data-key': 'pool-pc-auto-' + p.id, checked: p.auto !== false });
  box.addEventListener('change', async () => {
    const to = box.checked;
    try {
      await api(`/api/pool/peers/${p.id}`, { method: 'PATCH', body: { auto: to }, pinFor: to ? `let work go to ${p.name} by itself` : `stop work going to ${p.name} by itself` });
      toast(to ? `Saved: work may go to ${p.name} by itself.` : `Saved: work goes to ${p.name} only when you pick one of its brains.`);
    } catch (e) { if (!e.cancelled) toast(e.message, true); }
    await load();
  });
  return h('label', { class: 'check-line pool-choice', for: 'pool-pc-auto-' + p.id }, box, h('span', {}, 'Work may go to this PC by itself',
    h('span', { class: 'check-sub', text: 'This PC reports its own load and models, so only tick this for a PC you trust.' })));
}

function renameBtn(p) {
  const btn = h('button', { type: 'button', class: 'btn small', 'data-key': 'pool-rename-' + p.id }, icon('pencil', 15), h('span', { text: 'Rename' }));
  btn.addEventListener('click', async () => {
    const ok = await modal(done => {
      const input = h('input', { type: 'text', id: 'pool-new-name', 'data-key': 'pool-new-name', value: p.name, maxlength: 40, autocomplete: 'off' });
      const err = h('p', { class: 'pin-error', role: 'alert', hidden: true });
      const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'pool-rename-go', text: 'Save the name' });
      const form = h('form', {}, h('h2', { id: 'dialog-title', text: `Rename ${p.name}` }),
        h('p', { text: 'This is only the name you see in your own lists. Nothing changes on the other PC.' }),
        h('div', { class: 'field' }, h('label', { for: 'pool-new-name', text: 'New name' }), input), err,
        h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(''), text: 'Cancel' }), go));
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const name = input.value.trim();
        if (!name) { err.textContent = 'Type a name first.'; err.hidden = false; return; }
        if (name === p.name) { done(''); return; }
        go.disabled = true; done.busy(true);
        try { await api(`/api/pool/peers/${p.id}`, { method: 'PATCH', body: { name }, pinFor: `rename ${p.name} to ${name}` }); done(name); return; }
        catch (x) { if (x.cancelled) { done(''); return; } err.textContent = x.message; err.hidden = false; done.busy(false, x.message); }
        go.disabled = false;
      });
      return form;
    }, { calm: true });
    if (ok) { toast(`Saved: that PC is now called ${ok}.`); await load(); }
  });
  return btn;
}

function renderList() {
  const peers = view.peers || [];
  const up = peers.filter(p => p.reachable).length;
  swap(els.list,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Your linked PCs' }), h('span', { class: 'panel-meta', text: peers.length ? `${up} of ${plural(peers.length, 'PC')} answering` : 'none yet' })),
    peers.length
      ? h('ul', { class: 'who-rows' }, peers.map(peerRow))
      : h('div', { class: 'empty pool-empty who-empty' }, h('p', { class: 'strong', text: 'No PC yet.' }),
        h('p', { text: 'Press "Link another PC" above, and the same button on the other PC.' })));
}

function renderAdd() {
  const d = draft;
  const name = h('input', { type: 'text', id: 'pool-name', value: d.name, maxlength: 40, autocomplete: 'off', 'data-key': 'pool-name', placeholder: 'For example: Sam\'s PC' });
  const link = h('input', { type: 'text', id: 'pool-far-link', class: 'mono', value: d.link, maxlength: 60, autocomplete: 'off', spellcheck: 'false', 'data-key': 'pool-link', placeholder: 'http://100.64.0.2:47800/' });
  const code = h('input', { type: 'text', id: 'pool-code', class: 'mono', value: d.code, maxlength: 40, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'characters', 'data-key': 'pool-code', placeholder: 'AAAA-BBBB-CCCC-DDDD' });
  for (const [el, k] of [[name, 'name'], [link, 'link'], [code, 'code']]) el.addEventListener('input', () => { d[k] = el.value; });
  const both = h('input', { type: 'checkbox', id: 'pool-both', 'data-key': 'pool-both', checked: !!d.both });
  both.addEventListener('change', () => { d.both = both.checked; });
  const go = h('button', { type: 'submit', class: 'btn', 'data-key': 'pool-add-go', disabled: adding }, icon('plus', 17), h('span', { text: adding ? 'Asking the other PC...' : 'Add this PC' }));
  const form = h('form', { class: 'pool-add-form', novalidate: '' },
    h('div', { class: 'field' }, h('label', { for: 'pool-name', text: 'A name for the other PC' }), name, h('span', { class: 'hint', text: 'You choose it. It is what you will see in your lists.' })),
    h('div', { class: 'field' }, h('label', { for: 'pool-far-link', text: 'The link the other PC shows' }), link, h('span', { class: 'hint', text: 'Its owner finds it on the People tab, under "How do people reach this computer?".' })),
    h('div', { class: 'field' }, h('label', { for: 'pool-code', text: 'The code its owner gave you' }), code, h('span', { class: 'hint', text: 'A code works once.' })),
    h('label', { class: 'check-line', for: 'pool-both' }, both, h('span', {}, 'Link both ways',
      h('span', { class: 'check-sub', text: 'The other PC may then also send work here. It needs a yes on both sides: its owner ticks the same box when making the code. Other PCs must be able to connect to this one (People tab).' }))),
    addError ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: addError })) : null,
    h('div', { class: 'row end' }, go));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (adding) return;
    addError = !d.name.trim() ? 'Type a name for the other PC first.' : !d.link.trim() ? 'Type the link the other PC shows.' : !d.code.trim() ? 'Type the code the owner of the other PC gave you.' : '';
    if (addError) { renderAdd(); return; }
    adding = true; renderAdd();
    const wanted = d.both;
    try {
      const made = await api('/api/pool/peers', { method: 'POST', body: { name: d.name.trim(), link: d.link.trim(), code: d.code.trim(), ...(d.both ? { both: true } : {}) }, pinFor: `add ${d.name.trim()} to your linked PCs` });
      draft = { name: '', link: '', code: '', both: false }; addError = '';
      toast(made.bothWords ? made.bothWords : wanted && made.bothWays === false ? `${made.name} was added, one way only: its owner did not tick "Link both ways" when making the code, or it cannot reach this PC at its link.` : made.bothWays ? `${made.name} is linked, both ways.` : made.reachable ? `${made.name} is linked.` : `${made.name} was added. ${made.words}.`);
    } catch (x) { addError = x.cancelled ? '' : x.message; }
    adding = false;
    await load(); renderAdd();
  });
  swap(els.add,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Add a PC' }), h('span', { class: 'panel-meta detail-only', text: `up to ${view.most || 20}` })),
    form);
}

function renderHow() {
  const steps = (title, list) => h('div', { class: 'pool-how-half' }, h('h3', { class: 'people-sub', text: title }), h('ol', { class: 'chat-steps' }, list.map(t => h('li', { text: t }))));
  swap(els.how,
    h('div', { class: 'panel-head' }, h('h2', { text: 'How to link two PCs' })),
    steps('To use another PC', [
      'Ask its owner for the link their Atlas shows, and for a code made for a PC.',
      'Type a name, the link and the code under "Add a PC".',
      'Its brains then appear in your lists as, for example, "Writer on Sam\'s PC".',
    ]),
    steps('To let another PC use this one', [
      'On the People tab, choose how others connect.',
      'Make an invitation and tick "This invitation is for another PC".',
      'Give the other owner your link and the code.',
    ]),
    h('p', { class: 'note' }, icon('info', 18), h('span', { text: 'For work to go both ways with one code, both owners tick "Link both ways": one when making the code, the other when typing it. Without the tick, each owner invites the other.' })),
    h('p', { class: 'row-sub', text: 'In Settings, "Where may Atlas send your work?" must allow your home network. On "This PC only" Atlas reaches no other computer.' }),
    h('p', { class: 'row-sub detail-only', text: 'The full guide is the document "Sharing Atlas" (docs/SHARING.md) that comes with Atlas, under "Pools".' }));
}
