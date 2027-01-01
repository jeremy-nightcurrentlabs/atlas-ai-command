// The settings of a screen, on that screen. Every screen with settings of its own has one "Settings" button beside its title. It
// opens a panel at the side with only what matters there. The same choice can stand on several screens: it is one setting in the
// core, asked for in the same words and with the same warning before anything is widened.
//
// To add one: write it in ITEMS, and name it under its screen in PAGES. Another file can do both with addSetting().
//
// Where a screen needs something that is off, need() says so and turns it on right there, or leads to that one setting on the
// Settings screen: #/settings/<id>. A refusal of the core that names such a setting gets the same button by itself (REPAIRS).
import { h, swap, api, act, confirmBox, modal, toast, repairs } from './util.js';
import { icon } from './icons.js';
import { REACH, WIDER, NET } from './safety.js';
import { levels } from './heat.js';
import { inApp } from './text-keys.js';

let live = null;
const safety = () => live.safety?.settings || {};
const saveSafety = async body => { const v = await api('/api/safety', { method: 'POST', body }); if (v?.checks) live.setSafety(v); else await live.checkSafety(); };
const saveCore = async body => { const out = await api('/api/settings', { method: 'POST', body }); if (live.state) { live.state.runMode = out.runMode; live.state.othersAllowed = out.othersAllowed; live.state.settings = out; live.emit('state', live.state); } };
const BACK = 'You can change this back at any time.';

/** One of the yes-or-no choices about the internet, as it stands on the Safety screen. */
const net = key => {
  const n = NET.find(x => x.key === key);
  return { title: n.q, sub: n.sub, now: () => safety()[key], options: [[true, 'Yes'], [false, 'No']],
    ask: to => (to ? [n.ask[0], [n.ask[1], BACK], n.ask[2]] : null), save: to => saveSafety({ [key]: to }) };
};

// now(): the value in the core, or undefined while it is not known. options: [value, words]. ask(to): the question before a change
// that lets Atlas do more, or null. A setting with `open` has a button that opens its own box instead.
const ITEMS = {
  reach: { title: 'Where may Atlas send your work?', sub: 'Your work is what you ask and the answers and pictures you get back.', now: () => safety().reach,
    options: REACH.map(r => [r.key, { pc: 'This PC', home: 'Home network', internet: 'Internet' }[r.key]]),
    ask: to => (REACH.findIndex(r => r.key === to) > REACH.findIndex(r => r.key === safety().reach) ? [WIDER[to][0], [WIDER[to][1], BACK], WIDER[to][2]] : null), save: to => saveSafety({ reach: to }) },
  tools: { title: 'May brains use tools?', sub: 'Without tools a brain can only write answers.', now: () => (live.state ? live.state.toolsOn !== false : undefined), options: [[true, 'Yes'], [false, 'No']], more: ['#/tools', 'Choose tool by tool'],
    ask: to => (to ? ['Let brains use tools?', ['A brain can then use the tools below when you switch on "Let Atlas use tools" for a question. Anything that changes something, or sends something, still asks you first.', BACK], 'Yes, allow tools'] : null),
    save: async to => { await api('/api/tools/settings', { method: 'POST', body: { enabled: to } }); if (live.state) { live.state.toolsOn = to; live.emit('state', live.state); } } },
  others: { title: 'Take requests from other people?', sub: 'Turn it off and only you can use Atlas, whoever is invited.', now: () => live.state?.othersAllowed, options: [[true, 'Yes'], [false, 'No']],
    ask: to => (to ? ['Take requests from other people?', ['People you have invited can then ask questions, make pictures and download files a model writes for them. They cannot see or change files on this PC. Your own work always goes first, and the owner switch pauses or stops everything.', BACK], 'Yes, take their requests'] : null), save: to => saveCore({ othersAllowed: to }) },
  run: { title: 'How should models run?', sub: 'Together lets bigger models run, more slowly.', now: () => live.state?.runMode, options: [['gpu', 'Graphics card only'], ['mixed', 'Together with memory']], save: to => saveCore({ runMode: to }) },
  idle: { title: 'Unload a model nobody has used for', sub: 'Unloading frees graphics memory for other programs.', now: () => Math.round((live.state?.settings?.idleUnloadMs ?? 300_000) / 60_000),
    options: [[1, '1 min'], [5, '5 min'], [30, '30 min'], [0, 'Keep loaded']], unit: ' min', save: to => saveCore({ idleUnloadMs: to * 60_000 }) },
  keep: { title: 'How long should pictures and videos be kept?', sub: 'They are saved on this PC. Older ones are deleted by themselves.', now: () => safety().keepPicturesDays, options: () => (safety().keepChoices || [1, 7, 30]).map(d => [d, d === 1 ? '1 day' : `${d} days`]),
    ask: to => (to < safety().keepPicturesDays && live.safety?.pictures > 0 ? [`Keep pictures and videos for ${to === 1 ? '1 day' : to + ' days'} only?`, `Saved pictures and videos older than ${to === 1 ? '1 day' : to + ' days'} will be deleted.`, 'Yes, keep them for less time', true] : null), save: to => saveSafety({ keepPicturesDays: to }) },
  heat: { title: 'Temperature limits', sub: 'Atlas warns you, or pauses the models, when this PC gets too hot.', open: ['Set limits', () => levels(live.state.heat)] },
  // The desktop app reads this choice (src/desktop/main.cjs). Without it there is nobody to show a message.
  notices: { title: 'Show a message when Atlas is not in front?', sub: 'When a question waits for you, a reminder is due or a long task has ended. It never says what it is about.', now: () => (inApp() ? window.atlasKeep.get('atlas-notices') !== 'off' : undefined),
    options: [[true, 'Yes'], [false, 'No']], save: to => { if (to) window.atlasKeep.remove('atlas-notices'); else window.atlasKeep.set('atlas-notices', 'off'); } },
  downloads: net('modelDownloads'), github: net('gitRemote'), connectors: net('connectors'), updates: net('updates'),
};

const PAGES = {
  dashboard: ['heat', 'idle', 'updates'],
  workspace: ['tools', 'github', 'reach'],
  try: ['tools', 'reach', 'keep'],
  home: ['tools', 'connectors'],
  brains: ['run', 'idle', 'downloads', 'reach'],
  models: ['run', 'downloads'],
  people: ['others', 'reach'],
  tools: ['tools', 'connectors'],
  connectors: ['connectors'],
  activity: ['keep'],
};

/** For a screen with a setting of its own: addSetting('workspace', 'my-setting', { title, sub, now, options, save }). */
export function addSetting(page, id, item) { ITEMS[id] = item; (PAGES[page] ||= []).push(id); }

// ---------------- something is off: turn it on here, or go to the setting ----------------

// The words on the button that turns a setting on. A setting with more than two answers says which one is meant.
const ON = {
  tools: ['Turn on tools', true], connectors: ['Turn on connectors', true], downloads: ['Allow downloads', true], github: ['Allow GitHub', true], others: ['Take requests', true],
  home: ['Allow my home network', 'home', 'reach'], internet: ['Allow internet services', 'internet', 'reach'], run: ['Use memory as well', 'mixed'],
  browser: ['Turn it on', true],      // the setting itself is in browser-control.js
};
// What the core says when a setting is in the way, and which one it is.
const REPAIRS = [
  [/^Connectors are turned off/, 'connectors'], [/from the internet is turned off/, 'downloads'], [/GitHub is turned off/, 'github'],
  [/^That address is on the internet\.|works on the internet, and your safety setting/, 'internet'],
  [/^That address is another computer|is another computer, and your safety setting/, 'home'], [/your setting is "graphics card only"/, 'run'],
];
const repairFor = text => REPAIRS.find(([is]) => is.test(text))?.[1];

/** Turns a setting on, with its own question first. True when it is on. */
async function turnOn(key, btn) {
  const [, to, id = key] = ON[key], it = ITEMS[id], q = it.ask?.(to);
  if (q && !(await confirmBox(q[0], q[1], q[2], q[3] === true))) return false;
  let done = false;
  await act(btn, async () => { await it.save(to); done = true; });
  return done;
}

/** A line that says what is off, with the button that turns it on and the way to the setting. `then` runs once it is on. */
export function need(key, words, { then, link = true, title = '' } = {}) {
  const [label, , id = key] = ON[key];
  const btn = h('button', { type: 'button', class: 'btn small', 'data-key': 'need-' + key }, label);
  btn.addEventListener('click', async () => {
    if (!(await turnOn(key, btn))) return;
    toast('Saved. It is on now.');
    await then?.();
    if (document.activeElement === document.body) document.getElementById('main')?.focus({ preventScroll: true });
  });
  return h('div', { class: 'note need', role: 'status' }, icon('sliders', 18), h('div', { class: 'need-words' }, title ? h('p', { class: 'strong', text: title }) : null, h('p', { text: words })),
    h('div', { class: 'need-acts' }, btn, link ? h('a', { class: 'ps-more', href: '#/settings/' + id, 'data-key': 'need-go-' + key }, 'See the setting', icon('right', 14)) : null));
}

/** A refusal of the core that stays on the screen. When a setting is the reason, it can be turned on right there. */
export function refusal(text, opts) {
  const key = repairFor(text);
  if (key) return need(key, text, opts);
  return h('div', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text }));
}
repairs.find = text => {
  const key = repairFor(text);
  return key ? { label: ON[key][0], run: async () => { if (await turnOn(key)) toast('Saved. Please try again.'); } } : null;
};

/** Ctrl+F on a screen that has a box to search in goes to that box. */
export function findKey(screen, box) {
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f' || e.defaultPrevented || !screen.offsetParent || document.querySelector('dialog[open]')) return;
    if (e.target !== box && e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    e.preventDefault(); box.focus(); box.select();
  });
}

/** One setting as a row. The panel of a screen and the Settings screen both use it. */
export function row(id, redraw) {
  const it = ITEMS[id], now = it.now?.(), title = 'setting-' + id, options = typeof it.options === 'function' ? it.options() : it.options;
  if (it.now && now === undefined) return null;
  const words = h('div', {}, h('h3', { id: title, text: it.title }), it.sub ? h('p', { text: it.sub }) : null);
  if (it.open) return h('div', { class: 'ps-row' }, words, h('button', { type: 'button', class: 'btn small', 'data-key': title, onclick: it.open[1] }, it.open[0]));
  // A value set somewhere else that is not one of these is shown too, so that nothing looks chosen that is not.
  const list = options.some(([v]) => v === now) ? options : [[now, now + (it.unit ?? '')], ...options];
  const pick = async (to, btn) => {
    if (to === now) return;
    const q = it.ask?.(to);
    if (q && !(await confirmBox(q[0], q[1], q[2], q[3] === true))) return;
    await act(btn, async () => { await it.save(to); redraw(id); });
  };
  return h('div', { class: 'ps-row' }, words,
    h('div', { class: 'seg-buttons', role: 'group', 'aria-labelledby': title }, list.map(([v, label]) => {
      const b = h('button', { type: 'button', class: `seg-btn${v === now ? ' on' : ''}`, 'aria-pressed': v === now ? 'true' : 'false', 'data-key': `${title}-${v}`, text: label });
      b.addEventListener('click', () => pick(v, b));
      return b;
    })),
    it.more ? h('a', { class: 'ps-more', href: it.more[0] }, it.more[1], icon('right', 14)) : null);
}

let redrawOpen = null;      // draws the panel that is open again when the core says that something changed

function open(key, title) {
  const body = h('div', { class: 'ps-rows' }), said = h('p', { class: 'ps-said', role: 'status' });
  let drawn = '';
  const draw = (saved = '') => {
    const known = JSON.stringify([live.safety?.settings, live.state?.toolsOn, live.state?.othersAllowed, live.state?.runMode, live.state?.settings]);
    if (!saved && drawn === known) return;
    drawn = known;
    swap(body, PAGES[key].map(id => row(id, draw)));
    if (saved) said.textContent = 'Saved';
  };
  draw();
  redrawOpen = () => draw();
  return modal(() => h('div', { class: 'page-settings' }, h('h2', { id: 'dialog-title', text: `Settings: ${title}` }), body, said,
    h('a', { class: 'ps-more', href: '#/settings' }, 'All settings', icon('right', 14))), { calm: true }).finally(() => { redrawOpen = null; });
}

/** Puts the button beside the title of every screen that has settings. Called once, when the screens are drawn. */
export function addSettingsButtons(screens, l) {
  live = l;
  for (const ev of ['safety', 'state']) live.on(ev, () => redrawOpen?.());
  for (const [name, sc] of Object.entries(screens)) for (const [key, title, id] of sc.tabs ? sc.tabs.map(t => [t.key, t.title, 'part-' + t.key]) : [[name, sc.title, 'screen-' + name]]) {
    const head = PAGES[key] && document.querySelector(`#${id} .page-head`);
    if (!head) continue;
    head.append(h('button', { type: 'button', class: 'btn small page-settings-btn', 'data-key': 'settings-' + key, onclick: () => open(key, title) }, icon('sliders', 16), h('span', { text: 'Settings' })));
  }
}
