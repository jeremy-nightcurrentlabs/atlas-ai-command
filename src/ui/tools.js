// Tools: what a brain may do for you while it answers, and your say over each tool.
import { h, swap, api, act, toast, confirmBox, when, dur, plural } from './util.js';
import { chromiumBlock } from './chromium.js';
import { browserControl } from './browser-control.js';
import { icon } from './icons.js';
import { option } from './safety.js';
import { riskTag, spaceWords, personName } from './approvals.js';

let root, live;
let view = null, error = '';
let timer = 0;
const els = {};

/** One plain sentence for each group of tools the core has. Anything new falls back to a general line. */
const GROUP = {
  Files: 'Read the files in your workspaces, and change them. Atlas asks you before every change.',
  'Code map': 'Find things in the code of your workspaces without reading every file.',
  Commands: 'Run a command in a workspace folder. Atlas asks you every single time, and shows the exact command.',
  Reminders: 'Set, list and cancel reminders for the person who asked.',
  'Your own tools': 'Tools you made yourself on the "Your own tools" tab, and suggestions for new ones.',
  Home: 'Look for things to buy and for used cars. Atlas asks first, because the words of the search leave this PC.',
  Everyday: 'Small helpers that only work things out: the time and sums.',
  Pictures: 'Start a picture from a description, drawn by a picture brain on this PC.',
  Email: 'Find and read your email, and write drafts. An email is only sent after you have read it, to addresses you trust.',
  Web: 'Read one web page you or the brain names. Atlas asks first, because the address leaves this PC.',
  'Browser control': 'Use websites in a browser window you can watch. You turn it on under "Your browser".',
  Connectors: 'What the connectors you added can do. Each one is listed on the Connectors tab.',
};
const POLICY = [['ask', 'Ask first'], ['allow', 'Allow'], ['off', 'Off']];

/** The first sentence of a description written for a brain: enough for a person to know what the tool is. */
const firstSentence = t => { const m = /^(.*?[.!?])(\s|$)/.exec(String(t || '')); const s = (m ? m[1] : String(t || '')).trim(); return s.length > 180 ? s.slice(0, 177) + '...' : s; };

export function init(el, l) {
  root = el; live = l;
  els.master = h('div', { class: 'panel choice-card', id: 'tools-master' });
  els.groups = h('div', { class: 'tools-groups', id: 'tools-groups' });
  els.recent = h('div', { class: 'panel', id: 'tools-recent' });
  els.session = h('div', { class: 'panel', id: 'tools-session' });
  els.trusted = h('div', { class: 'panel', id: 'tools-trusted' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Tools' }),
      h('p', { class: 'lead', text: 'Tools let a brain do things for you while it answers, such as read a file or set a reminder. You decide what it may do.' })),
    els.master, h('div', { class: 'panel', id: 'tools-your-browser' }, browserControl(l)), els.groups, els.session, els.trusted, h('div', { class: 'panel', id: 'tools-browser' }, chromiumBlock(l)), els.recent,
    h('p', { class: 'tools-honest' }, icon('info', 18), h('span', { text: 'A brain only gets tools when you switch on "Let Atlas use tools" for a question. Atlas keeps which tool was used, by whom and when. It never keeps what was asked or answered.' })));
  live.on('tool', () => later());
  let seen = '';
  live.on('state', st => { const k = JSON.stringify([st.toolsOn, (st.approvals || []).length]); if (k !== seen) { seen = k; later(); } });
  live.on('look', () => { if (view) render(); });
}

export function show() { load(); }
function later() { if (root.hidden) return; clearTimeout(timer); timer = setTimeout(load, 400); }

async function load() {
  try { view = await api('/api/tools', { noPin: true }); error = ''; }
  catch (e) { error = e.message; }
  render();
}

function render() {
  if (!view) {
    swap(els.master, error ? h('p', { class: 'note bad', text: error }) : h('p', { class: 'working', text: 'Reading the tools...' }));
    els.groups.hidden = els.recent.hidden = els.session.hidden = els.trusted.hidden = true;
    return;
  }
  els.groups.hidden = els.recent.hidden = els.session.hidden = els.trusted.hidden = false;
  renderMaster(); renderGroups(); renderSession(); renderTrusted(); renderRecent();
}

// ---------------- the one switch over everything ----------------

function renderMaster() {
  const on = !!view.enabled;
  const set = async (to, btn) => {
    if (to && !(await confirmBox('Let brains use tools?', ['A brain can then use the tools below when you switch on "Let Atlas use tools" for a question. Anything that changes something, or sends something, still asks you first.', 'You can change this back at any time.'], 'Yes, allow tools', false))) return;
    await act(btn, async () => { await api('/api/tools/settings', { method: 'POST', body: { enabled: to } }); toast(to ? 'Saved: brains may use tools.' : 'Saved: no brain can use any tool.'); await load(); });
  };
  swap(els.master,
    h('h2', { class: 'question', id: 'q-tools', text: 'May brains use tools?' }),
    h('p', { class: 'question-sub', text: 'Without tools a brain can only write answers. With tools it can also do the things listed below.' }),
    h('div', { class: 'options two', role: 'radiogroup', 'aria-labelledby': 'q-tools' },
      option(on, 'Yes, the ones I allow', 'Each tool below has its own choice.', '', 'tools-on', btn => set(true, btn)),
      option(!on, 'No, none', 'Brains only write answers.', 'Safest', 'tools-off', btn => set(false, btn))));
}

// ---------------- the tools, by group ----------------

const groupsOf = () => { const m = new Map(); for (const t of view.tools) { if (!m.has(t.group)) m.set(t.group, []); m.get(t.group).push(t); } return [...m]; };

async function setPolicy(t, policy, btn) {
  if (policy === 'allow' && t.risk !== 'look' && t.policy !== 'allow') {
    const ok = await confirmBox(`Let "${t.title}" work without asking?`, [`Atlas will no longer ask you before a brain uses this tool. It ${t.risk === 'outside' ? 'sends something to another service' : t.risk === 'run' ? 'runs a program on this PC' : 'changes something on this PC'}.`, 'You can change this back at any time.'], 'Yes, allow it', false);
    if (!ok) return;
  }
  await act(btn, async () => { await api(`/api/tools/${t.name}/policy`, { method: 'POST', body: { policy } }); toast(policy === 'default' ? `"${t.title}" is back to its usual choice.` : `Saved: "${t.title}" ${policy === 'ask' ? 'asks you first' : policy === 'allow' ? 'is allowed without asking' : 'is off'}.`); await load(); });
}

function toolRow(t, off) {
  const choices = POLICY.filter(([p]) => !(p === 'allow' && t.alwaysAsk));
  const seg = h('div', { class: 'seg-buttons tool-policy', role: 'group', 'aria-label': `Your choice for ${t.title}` }, choices.map(([p, word]) => {
    const b = h('button', { type: 'button', class: `seg-btn${t.policy === p ? ' on' : ''}`, 'aria-pressed': t.policy === p ? 'true' : 'false', disabled: off, 'data-key': `pol-${t.name}-${p}`, text: word });
    b.addEventListener('click', () => { if (t.policy !== p) setPolicy(t, p, b); });
    return b;
  }));
  const usual = t.policy !== t.usual
    ? h('button', { type: 'button', class: 'linkish', disabled: off, 'data-key': `pol-${t.name}-default`, onclick: e => setPolicy(t, 'default', e.currentTarget) }, `Back to the usual choice (${POLICY.find(p => p[0] === t.usual)?.[1] || t.usual})`)
    : null;
  return h('li', { class: `tool-row${t.policy === 'off' ? ' is-off' : ''}` },
    h('div', { class: 'grow' },
      h('div', { class: 'tool-title' }, h('span', { class: 'strong', text: t.title }), h('span', { class: 'tool-name detail-only', text: t.name })),
      h('div', { class: 'row-sub', text: firstSentence(t.description) }),
      h('div', { class: 'tool-tags' }, riskTag(t.risk),
        t.everyone ? h('span', { class: 'tag people-tag' }, icon('people', 14), h('span', { text: 'Also for people you invited' })) : null,
        t.alwaysAsk ? h('span', { class: 'tag ask-tag', text: 'Always asks first' }) : null),
      t.name === 'run_command' ? h('div', { class: 'row-sub', 'data-key': 'run-command-note', text: 'You can stop being asked when Atlas asks: for this session, or always for one command. Or for a whole folder, with "Change" on the Workspace screen.' }) : null),
    h('div', { class: 'tool-choice' }, seg, usual));
}

function groupCard(name, list) {
  const off = !view.enabled;
  const detailed = window.atlasLook.view() === 'detailed';
  const live = list.filter(t => t.policy !== 'off');
  const state = !live.length ? 'off' : live.length === list.length ? 'on' : 'some';
  const setGroup = (to, btn) => act(btn, async () => {
    for (const t of list) { if (to && t.policy === 'off') await api(`/api/tools/${t.name}/policy`, { method: 'POST', body: { policy: 'default' } }); if (!to && t.policy !== 'off') await api(`/api/tools/${t.name}/policy`, { method: 'POST', body: { policy: 'off' } }); }
    toast(to ? `Saved: the ${name} tools are on, each with its usual choice.` : `Saved: the ${name} tools are off.`);
    await load();
  });
  const sw = (to, word) => {
    const now = to ? state !== 'off' : state === 'off';
    const b = h('button', { type: 'button', class: `seg-btn${now ? ' on' : ''}`, 'aria-pressed': now ? 'true' : 'false', disabled: off, 'data-key': `grp-${name}-${to ? 'on' : 'off'}`, text: word });
    b.addEventListener('click', () => { if (to ? state !== 'on' : state !== 'off') setGroup(to, b); });
    return b;
  };
  const asks = list.filter(t => t.policy === 'ask').length, allowed = list.filter(t => t.policy === 'allow').length;
  const sum = state === 'off' ? 'All off.' : [state === 'some' ? `${plural(list.length - live.length, 'tool')} off` : '', allowed ? `${plural(allowed, 'tool')} allowed without asking` : '', asks ? `${plural(asks, 'tool')} ${asks === 1 ? 'asks' : 'ask'} you first` : ''].filter(Boolean).join(', ') + '.';
  return h('section', { class: `panel tools-group${off ? ' is-disabled' : ''}`, 'aria-label': `${name} tools` },
    h('div', { class: 'tools-group-head' },
      h('div', { class: 'grow' },
        h('h2', { class: 'tools-group-name', text: name }),
        h('p', { class: 'tools-group-sub', text: GROUP[name] || 'Tools that came with something you added.' }),
        h('p', { class: 'tools-group-sum', text: sum.charAt(0).toUpperCase() + sum.slice(1) })),
      h('div', { class: 'seg-buttons tools-group-switch', role: 'group', 'aria-label': `${name} tools on or off` }, sw(true, 'On'), sw(false, 'Off'))),
    detailed
      ? h('ul', { class: 'tool-rows' }, list.map(t => toolRow(t, off)))
      : h('p', { class: 'tools-names' }, h('span', { class: 'tools-names-label', text: 'In this group: ' }), list.map(t => `${t.title}${t.policy === 'off' ? ' (off)' : ''}`).join(', ') + '.'));
}

function renderGroups() {
  const off = !view.enabled;
  swap(els.groups,
    off ? h('p', { class: 'note' }, icon('info', 18), h('span', { text: 'Tools are switched off above, so nothing below is used. Your choices are kept for when you switch tools on again.' })) : null,
    window.atlasLook.view() === 'simple' ? h('p', { class: 'tools-simple-hint', text: 'Switch a whole group on or off here. To choose tool by tool, change the view to Detailed at the top.' }) : null,
    groupsOf().map(([name, list]) => groupCard(name, list)));
}

// ---------------- what the owner said needs no question ----------------

const titleOf = t => t.title || view.tools.find(x => x.name === t.tool)?.title || t.tool;
/** One thing that is allowed, with the button that takes it back. */
function allowedRow({ title, times, what, mono, key, word, back }) {
  const btn = h('button', { type: 'button', class: 'btn small', 'data-key': key }, icon('hand', 15), h('span', { text: word }));
  btn.addEventListener('click', () => act(btn, async () => { await back(); await load(); }));
  return h('li', {},
    h('div', { class: 'grow' },
      h('div', { class: 'trusted-head' }, h('span', { class: 'strong', text: title }), times.map(t => h('time', { class: 'row-sub', text: t }))),
      h('div', { class: `trusted-words${mono ? ' mono' : ''}`, text: what })),
    btn);
}

let sessionEnds = 0;
function renderSession() {
  const list = (view.session || []).filter(s => !s.until || s.until > Date.now());
  // One that runs out leaves the list by itself.
  clearTimeout(sessionEnds);
  const ends = list.map(s => s.until).filter(Boolean);
  if (ends.length) sessionEnds = setTimeout(renderSession, Math.min(...ends) - Date.now() + 100);
  swap(els.session,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Allowed for this session' }), h('span', { class: 'panel-meta', text: list.length ? plural(list.length, 'thing') : '' })),
    h('p', { class: 'question-sub', text: 'What you answered "Yes, for this session" to. It ends when Atlas closes, after 12 hours at most, or when you take it back.' }),
    list.length
      ? h('ul', { class: 'trusted-rows' }, list.map(s => allowedRow({
        title: titleOf(s), times: [`since ${when(s.at)}`, s.until ? `until ${when(s.until)}` : 'until Atlas closes'], what: s.what, key: 'session-back-' + s.id, word: 'Take back',
        back: async () => { await api(`/api/tools/session/${s.id}`, { method: 'DELETE' }); toast('Taken back: Atlas asks you again.'); },
      })))
      : h('p', { class: 'empty', text: 'Nothing right now.' }));
}

function renderTrusted() {
  const list = view.trusted || [], tools = view.tools.filter(t => t.policy === 'allow' && t.usual !== 'allow');
  const n = list.length + tools.length;
  swap(els.trusted,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Always allowed' }), h('span', { class: 'panel-meta', text: n ? plural(n, 'thing') : '' })),
    h('p', { class: 'question-sub', text: 'What you answered "Always" to, and tools you set to "Allow". A command is allowed only letter for letter, in its own workspace.' }),
    n
      ? h('ul', { class: 'trusted-rows' },
        list.map(t => allowedRow({
          title: titleOf(t), times: [`allowed ${when(t.at)}`], what: t.words, mono: true, key: 'trusted-ask-' + t.id, word: 'Ask me again',
          back: async () => { await api(`/api/tools/trusted/${t.id}`, { method: 'DELETE', pinFor: 'ask you again about this command' }); toast('Saved: Atlas will ask you again before it does that.'); },
        })),
        tools.map(t => allowedRow({
          title: t.title, times: [], what: 'Every use of this tool, on every screen and in chat rooms.', key: 'allowed-ask-' + t.name, word: 'Ask me again',
          back: async () => { await api(`/api/tools/${t.name}/policy`, { method: 'POST', body: { policy: 'ask' }, pinFor: 'ask you again about this tool' }); toast(`Saved: "${t.title}" asks you first.`); },
        })))
      : h('p', { class: 'empty', text: 'Nothing yet. Atlas asks before every command.' }));
}

// ---------------- recently used ----------------

function renderRecent() {
  const detailed = window.atlasLook.view() === 'detailed';
  const list = (view.recent || []).slice(0, detailed ? 30 : 8);
  const title = name => view.tools.find(t => t.name === name)?.title || name;
  swap(els.recent,
    h('div', { class: 'panel-head' }, h('h2', { text: 'Recently used' }), h('span', { class: 'panel-meta', text: list.length ? 'newest first' : '' })),
    list.length
      ? h('ul', { class: 'tools-used' }, list.map(u => h('li', {},
        h('span', { class: `pill ${u.ok ? 'go' : 'stop'}` }, icon(u.ok ? 'check' : 'cross', 14), u.ok ? 'Worked' : 'Did not work'),
        h('span', { class: 'strong grow', text: title(u.tool) }),
        h('span', { class: 'tools-used-who', text: `for ${personName(u.userId)}` }),
        h('span', { class: 'tools-used-where detail-only', text: `from ${spaceWords(u.space)}, took ${dur(u.ms)}` }),
        h('time', { text: when(u.at) }))))
      : h('p', { class: 'empty', text: 'No tool has been used yet.' }));
}
