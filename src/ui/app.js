// Atlas AI Command screens: live connection to the core, navigation, the look of the screens, and the footer.
import { h, swap, api, conn, isUnlocked, onLockChange, lockNow, askPin, toast, notice, when } from './util.js';
import { icon, mark, wordmark } from './icons.js';
import { startWords } from './words.js';
import { langPicker } from './lang-picker.js';
import * as dashboard from './dashboard.js';
import * as tryIt from './try.js';
import * as proof from './proof.js';
import * as brains from './brains.js';
import * as mesh from './mesh.js';
import * as models from './models.js';
import * as workspace from './workspace.js';
import * as connectors from './connectors.js';
import * as email from './email.js';
import * as people from './people.js';
import * as peopleChat from './people-chat.js';
import * as peoplePool from './people-pool.js';
import * as across from './brains-across.js';
import * as tools from './tools.js';
import * as ownTools from './own-tools.js';
import * as reminders from './reminders.js';
import * as lists from './lists.js';
import * as home from './home.js';
import { paper } from './home-paper.js';
import { abilities } from './home-abilities.js';
import * as homeSetup from './home-setup.js';
import * as approvals from './approvals.js';
import * as setup from './setup.js';
import * as activity from './activity.js';
import * as usage from './usage.js';
import * as safety from './safety.js';
import { settings } from './settings.js';
import * as guards from './guards.js';
import * as heat from './heat.js';
import * as link from './link.js';
import * as asks from './asks.js';
import * as updates from './updates.js';
import * as downloadLine from './download-line.js';
import { addSettingsButtons } from './page-settings.js';
import { inApp, textKeys } from './text-keys.js';
import { startShortcuts } from './shortcuts.js';
import { canFind, openFind } from './find-bar.js';

/** Shared live picture of the core, plus a tiny event hub the screens subscribe to. */
export const live = {
  state: null,
  connected: false,
  safety: null,          // the last answer of GET /api/safety, for the verdict shown on every screen
  handlers: { state: [], delta: [], reset: [], plan: [], heard: [], pace: [], finished: [], connection: [], safety: [], look: [], tool: [], reminder: [], terminal: [], codemap: [], mesh: [], chromium: [], speech: [], talker: [], preview: [], proof: [], home: [], 'home-live': [], 'home-news': [], 'self-check': [], checkins: [], tuning: [], tests: [], flow: [], tasks: [], 'second-look': [], talks: [], pictures: [] },
  on(ev, fn) { this.handlers[ev].push(fn); },
  emit(ev, data) { for (const fn of this.handlers[ev]) { try { fn(data); } catch (e) { console.warn(e); } } },
  /** Ask the core for the Safety picture again (never asks for the PIN by itself). */
  async checkSafety() {
    try { this.setSafety(await api('/api/safety', { noPin: true })); } catch { /* the banner already says when Atlas is not answering */ }
    return this.safety;
  },
  setSafety(view) { if (view && view.checks) { this.safety = view; this.emit('safety', view); } },
};

// The menu has at most twelve items (two rows of six on a phone). An item is one screen (mod), or a few screens side by side as
// tabs. A tab is addressed as #/<item>/<tab id>; the first tab has the empty id, so #/<item> opens it.
// Each tab is a screen module of its own, drawn into <div id="screen-<key>"> inside the item's section.
// To add a tab: add { id, key, label, title, mod } to the item's list here. Nothing else is needed.
const SCREENS = {
  dashboard: { title: 'Dashboard', mod: dashboard },
  home: { title: 'Home', tabs: [
    { id: '', key: 'home', ico: 'try', label: 'Assistant', title: 'Home assistant', mod: home.assistant },
    { id: 'setup', key: 'home-setup', ico: 'home', label: 'Set up', title: 'Set up your home assistant', mod: homeSetup },
    { id: 'abilities', key: 'home-abilities', ico: 'wand', label: 'Abilities', title: 'Abilities', mod: abilities },
    { id: 'reminders', key: 'reminders', ico: 'bell', label: 'Reminders', title: 'Reminders', mod: reminders },
    { id: 'lists', key: 'home-lists', ico: 'check', label: 'Lists', title: 'Lists', mod: lists },
    { id: 'searches', key: 'home-searches', ico: 'search', label: 'Searches', title: 'Searches', mod: home.searches },
    { id: 'games', key: 'home-games', ico: 'game', label: 'Games', title: 'Games', mod: home.games },
    { id: 'paper', key: 'home-paper', ico: 'trend', label: 'Paper trading', title: 'Paper trading', mod: paper },
  ] },
  try: { title: 'Try it', mod: tryIt },
  proof: { title: 'Proof', mod: proof },
  brains: { title: 'Brains', tabs: [
    { id: '', key: 'brains', label: 'Your brains', title: 'Brains', mod: brains },
    { id: 'models', key: 'models', label: 'Models', title: 'Models', mod: models },
    { id: 'across', key: 'across', ico: 'server', label: 'Across PCs', title: 'One model on several PCs', mod: across },
  ] },
  mesh: { title: 'Mesh', mod: mesh },
  workspace: { title: 'Workspace', mod: workspace },
  people: { title: 'People', tabs: [
    { id: '', key: 'people', label: 'Everyone', title: 'People', mod: people },
    { id: 'chat', key: 'people-chat', ico: 'try', label: 'Chat apps', title: 'Chat apps', mod: peopleChat },
    { id: 'pool', key: 'people-pool', ico: 'server', label: 'Share with other PCs', title: 'Share with other PCs', mod: peoplePool },
    { id: 'limits', key: 'safety-others', ico: 'lock', label: 'What others may not ask', title: 'What others may not ask', mod: safety.others },
  ] },
  tools: { title: 'Tools', tabs: [
    { id: '', key: 'tools', label: 'All tools', title: 'Tools', mod: tools },
    { id: 'own', key: 'own-tools', ico: 'pencil', label: 'Your own tools', title: 'Your own tools', mod: ownTools },
    { id: 'connectors', key: 'connectors', label: 'Connectors', title: 'Connectors', mod: connectors },
    { id: 'email', key: 'email', ico: 'mail', label: 'Email', title: 'Email', mod: email },
  ] },
  activity: { title: 'Activity', tabs: [
    { id: '', key: 'activity', label: 'History', title: 'Activity', mod: activity },
    { id: 'usage', key: 'usage', label: 'Usage', title: 'Usage', mod: usage },
  ] },
  settings: { title: 'Settings', tabs: [
    { id: '', key: 'settings', ico: 'sliders', label: 'All settings', title: 'Settings', mod: settings },
    { id: 'safety', key: 'safety', label: 'Safety', title: 'Safety', mod: safety.overview },
    { id: 'safeguards', key: 'safety-safeguards', ico: 'lock', label: 'Safeguards', title: 'Safeguards', mod: safety.safeguards },
    { id: 'cleanup', key: 'safety-cleanup', ico: 'remove', label: 'Clean up', title: 'Clean up', mod: safety.cleanup },
  ] },
};
// Addresses from before the screens were grouped still work.
const MOVED = { models: 'brains/models', connectors: 'tools/connectors', usage: 'activity/usage', reminders: 'home/reminders', 'tools/reminders': 'home/reminders', academy: 'brains', 'tools/codeforge': 'brains',
  safety: 'settings/safety', 'safety/choices': 'settings', 'safety/safeguards': 'settings/safeguards', 'safety/others': 'people/limits', 'safety/cleanup': 'settings/cleanup' };

let current = null, gone = 0;          // gone: counts the changes of screen, so an old wish to scroll is dropped
const places = new Map();              // how far down each screen was when it was left
let showing = new Set();

function where() {
  let path = location.hash.replace(/^#\/?/, '') || 'dashboard';
  const first = path.split('/')[0];
  path = MOVED[path] || MOVED[first] || path;
  const [name, sub = ''] = path.split('/');
  const key = SCREENS[name] ? name : 'dashboard';
  const sc = SCREENS[key];
  const tab = sc.tabs ? (sc.tabs.find(t => t.id === sub) || sc.tabs[0]) : null;
  return { key, sc, tab };
}

/** Puts a screen back where it was left. What is read again may come a moment later, so a page that is still too short is tried again. */
function returnTo(top) {
  const mine = ++gone, page = document.documentElement, until = Date.now() + 2000;
  let put = -1;
  const touched = () => { if (mine === gone) gone++; };
  for (const ev of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(ev, touched, { once: true, passive: true });
  const go = () => {
    // Somebody scrolled, went on, or was led to one place on the screen.
    if (mine !== gone || (put >= 0 && Math.abs(page.scrollTop - put) > 1)) return;
    page.scrollTop = top; put = page.scrollTop;
    if (Math.abs(put - top) > 1 && Date.now() < until) requestAnimationFrame(go);
  };
  go();
}

function route() {
  const { key, sc, tab } = where();
  const left = document.documentElement.scrollTop;
  for (const a of document.querySelectorAll('.nav a[data-screen]')) {
    if (a.dataset.screen === key) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  for (const sec of document.querySelectorAll('main > section')) sec.hidden = sec.id !== 'screen-' + key;
  // Tabs of every item: only the chosen tab of the open item is not hidden, so a screen can tell by its own root.
  for (const [k, s] of Object.entries(SCREENS)) for (const t of s.tabs || []) {
    const on = k === key && t === tab;
    document.getElementById('part-' + t.key).hidden = !on;
    for (const id of ['tab-', 'sub-']) {
      const link = document.getElementById(id + t.key);
      if (on) { link.setAttribute('aria-current', 'page'); link.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else link.removeAttribute('aria-current');
    }
  }
  document.title = `${tab ? tab.title : sc.title} - Atlas AI Command`;
  const now = key + '/' + (tab ? tab.id : '');
  const changed = current !== now;
  if (changed && current) places.set(current, left);
  current = now;
  showing = new Set([key, tab ? tab.key : key]);
  if (changed) {
    (tab ? tab.mod : sc.mod).show?.(live.state);
    applyOffline();
    returnTo(places.get(now) ?? 0);
  }
}

/** Is this screen (a menu item, or one of its tabs, by key) the one in front right now? */
export const isShowing = key => showing.has(key);

/**
 * Draws a root for each tab of a menu item, and the ways to them: in the menu, under the item that is open, and as a strip above the
 * screen for when the menu is folded or at the bottom of a narrow window (approvals.css shows one of the two).
 */
function buildTabs(key, sc) {
  const sec = document.getElementById('screen-' + key);
  const links = (id, size) => sc.tabs.map(t => h('a', { id: id + t.key, href: `#/${key}${t.id ? '/' + t.id : ''}`, 'data-key': id + t.key }, size ? icon(t.ico || t.key, size) : null, h('span', { text: t.label })));
  const strip = h('nav', { class: 'subnav', 'aria-label': `Parts of ${sc.title}`, hidden: sc.tabs.length < 2 },
    links('tab-', 17));
  const item = document.querySelector(`.nav a[data-screen="${key}"]`);
  item.append(icon('right', 14, 'nav-has'));
  item.after(h('ul', { class: 'nav-sub', 'aria-label': `Parts of ${sc.title}` }, links('sub-').map(a => h('li', {}, a))));
  sec.append(strip, ...sc.tabs.map(t => h('div', { id: 'part-' + t.key, class: 'subscreen', hidden: true })));
}

// The way back into the first-time setup, at the bottom of every screen.
const setupAgain = h('button', { type: 'button', class: 'foot-item foot-setup', 'data-key': 'setup-again' }, icon('wand', 16), h('span', { text: 'Run setup again' }));
setupAgain.addEventListener('click', () => setup.runAgain(setupAgain));

const lookForUpdate = updates.footButton();

let footDrawn = '';
function renderFooter(st) {
  const el = document.getElementById('footer');
  if (!st) return;
  renderLamp();
  renderPadlock();
  // The state comes in every second. Drawing again each time would lose a press, and what was marked to be copied.
  const now = JSON.stringify([st.app.name, st.app.version, st.app.build, st.app.rig, !!st.door?.open, !!st.door?.pcs?.length, !!st.door?.asking]);
  if (now === footDrawn) return;
  footDrawn = now;
  swap(el,
    h('span', { class: 'app-name', text: `${st.app.name}` }),
    h('span', { class: 'foot-item', text: `Version ${st.app.version}${st.app.build ? ` (${st.app.build})` : ''}` }),
    h('span', { class: 'foot-item detail-only' }, 'This computer: ', h('span', { class: 'foot-strong', text: st.app.rig })),
    lookForUpdate,
    setupAgain,
    st.door?.open
      ? h('span', { class: 'foot-item foot-lock' }, icon('people', 15), 'Your screens stay on this PC. Invited people can reach Atlas.')
      : st.door?.pcs?.length || st.door?.asking
        ? h('span', { class: 'foot-item foot-lock' }, icon('server', 15), st.door.pcs?.length ? 'Your screens stay on this PC. Linked PCs can reach Atlas.' : 'Other PCs can ask to be linked for a few minutes.')
        : h('span', { class: 'foot-item foot-lock' }, icon('lock', 15), 'Only this PC can reach Atlas'));
}

// ---- the parts of the window that are always there: the brand, the menu, the lamp, the look ----

const LAMP = { open: 'Running', paused: 'Paused', draining: 'Finishing', held: 'Stopped', off: 'No answer' };

/** The lamp in the top bar: the position of the owner switch, on every screen. */
function renderLamp() {
  const el = document.getElementById('lamp');
  const state = live.connected && live.state ? (live.state.switch?.state || 'open') : 'off';
  if (el.dataset.state === state && el.dataset.drawn) return;
  el.dataset.state = state; el.dataset.drawn = '1';
  swap(document.getElementById('lamp-glyph'), icon(state, 15));
  document.getElementById('lamp-word').textContent = LAMP[state] || LAMP.open;
  el.setAttribute('aria-label', state === 'off' ? 'Atlas is not answering' : `Atlas: ${LAMP[state]}. Go to the Dashboard to change it.`);
}

/** The padlock: shown only when a PIN is set. Closed means the PIN will be asked for before changes. */
function renderPadlock() {
  const el = document.getElementById('padlock');
  const pinSet = !!live.state?.safety?.pinSet;
  el.hidden = !pinSet;
  const open = isUnlocked(), now = pinSet ? (open ? 'open' : 'locked') : '';
  if (el.dataset.now === now) return;
  el.dataset.now = now;
  if (!pinSet) return;
  el.classList.toggle('open', open);
  swap(el, icon(open ? 'unlock' : 'lock', 17), h('span', { class: 'word', text: open ? 'Lock now' : 'Locked' }));
  el.setAttribute('aria-label', open ? 'Changes are unlocked on this screen. Press to lock now.' : 'Changes are locked. Press to enter your PIN.');
}

/** The Safety sign: only when something needs attention. */
function renderSafetySign() {
  const el = document.getElementById('safety-sign');
  // The core says how many things need attention with every state, so nothing is fetched for this sign.
  const brief = live.state?.safety;
  const n = typeof brief?.attention === 'number' ? brief.attention : (live.safety?.checks || []).filter(c => c.state === 'attention').length;
  if (el.dataset.n === String(n)) return;
  el.dataset.n = String(n);
  el.hidden = n === 0;
  if (n) swap(el, icon('warn', 17), h('span', { class: 'long', text: n === 1 ? '1 thing needs attention' : `${n} things need attention` }), h('span', { class: 'short', text: 'Attention' }));
  if (n) el.setAttribute('aria-label', `Safety: ${n === 1 ? '1 thing needs' : n + ' things need'} your attention. See Settings, Safety.`);
}

const SYSTEM = /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac/.test(navigator.userAgent) ? 'macOS' : 'this computer';
const THEMES = [['night', 'Night', 'Always dark'], ['day', 'Day', 'Always light'], ['auto', 'Auto', `Follows ${SYSTEM}`]];
const SIZES = [['smaller', 'Smaller', 10], ['small', 'Small', 12], ['normal', 'Normal', 14], ['large', 'Large', 17], ['larger', 'Larger', 20]];
const VIEWS = [['simple', 'Simple', 'Shows what you need'], ['detailed', 'Detailed', 'Adds the figures and logs']];

function seg(id, items, now, pick, inside) {
  const el = document.getElementById(id);
  if (!el || el.dataset.now === now) return;
  el.dataset.now = now;
  swap(el, items.map(([key, label, extra]) => h('button', {
    type: 'button', class: `seg-btn${now === key ? ' on' : ''}`, 'aria-pressed': now === key ? 'true' : 'false', 'data-key': `${id}-${key}`,
    'aria-label': typeof extra === 'string' ? `${label}. ${extra}` : label,
    onclick: () => pick(key),
  }, inside ? inside(key, extra) : null, h('span', { text: label }))));
}

function renderLook() {
  const look = window.atlasLook;
  // The same three stand in the Display box and on the Settings screen.
  for (const id of ['look-view', 'set-view']) seg(id, VIEWS, look.view(), v => { look.setView(v); toast(v === 'simple' ? 'Simple view: only what you need.' : 'Detailed view: figures and logs are shown too.'); });
  for (const id of ['look-size', 'set-size']) seg(id, SIZES, look.size(), v => { look.setSize(v); if (id === 'set-size') document.getElementById(id).scrollIntoView({ block: 'center' }); }, (key, px) => h('span', { class: 'size-a', 'aria-hidden': 'true', style: { fontSize: px + 'px' }, text: 'A' }));
  for (const id of ['theme', 'set-theme']) seg(id, THEMES, window.atlasTheme.get(), v => window.atlasTheme.set(v), key => icon(key, 17));
  const root = document.documentElement, rail = root.classList.contains('rail'), fold = document.getElementById('side-fold');
  // A window too narrow for the whole menu keeps it folded, so there is nothing to choose.
  fold.hidden = root.classList.contains('rail-only');
  const word = rail ? 'Show the whole menu' : 'Fold the menu';
  fold.setAttribute('aria-label', word); fold.title = word;
  for (const el of document.querySelectorAll('.nav a, #nav-more, #look-toggle')) { if (rail) el.title = el.querySelector('span').textContent; else el.removeAttribute('title'); }
}

function drawChrome() {
  const lookBox = document.getElementById('look'), lookButton = document.getElementById('look-toggle');
  lookButton.prepend(icon('display', 18));
  lookBox.addEventListener('toggle', e => lookButton.setAttribute('aria-expanded', e.newState === 'open' ? 'true' : 'false'));
  const fold = document.getElementById('side-fold');
  fold.append(icon('sidebar', 18));
  fold.addEventListener('click', () => window.atlasLook.setSide(window.atlasLook.side() === 'small' ? 'full' : 'small'));
  document.getElementById('brand').prepend(mark(30));
  document.getElementById('brand-words').prepend(wordmark(12));
  for (const a of document.querySelectorAll('.nav a')) a.prepend(icon(a.dataset.screen === 'settings' ? 'sliders' : a.dataset.screen, 18));
  const more = document.getElementById('nav-more'), openMore = on => { more.setAttribute('aria-expanded', on ? 'true' : 'false'); more.closest('.nav').classList.toggle('more-open', on); };
  more.prepend(icon('down', 18));
  more.addEventListener('click', () => { const on = more.getAttribute('aria-expanded') !== 'true'; openMore(on); if (on) window.atlasKeep.set('atlas-more', '1'); else window.atlasKeep.remove('atlas-more'); });
  openMore(window.atlasKeep.get('atlas-more') === '1');
  document.getElementById('offline-icon').append(icon('warn', 20));
  document.getElementById('padlock').addEventListener('click', async () => {
    if (isUnlocked()) { await lockNow(); toast('Locked. Your PIN will be asked for before the next change.'); } else if (await askPin()) toast('Unlocked on this screen for ten minutes.');
  });
  document.getElementById('look-lang-place').append(langPicker('look-lang'));
  renderLook();
  renderLamp();
  window.addEventListener('atlas-look', () => {
    renderLook();
    live.emit('look');
    if (live.state) live.emit('state', live.state);
    window.dispatchEvent(new Event('resize'));
  });
  window.addEventListener('resize', renderLook);
  onLockChange(() => { renderPadlock(); live.emit('safety', live.safety); });
  live.on('safety', renderSafetySign);
  live.on('state', renderSafetySign);
}

// ---- a reminder has come due: a message that stays until it is dismissed ----
function onReminder(r) {
  const whom = r.forId && r.forId !== 'room' ? r.forId : r.userId, mine = !whom || whom === 'owner';
  const title = r.kind === 'ask' ? (mine ? 'Your scheduled request has been answered' : `A scheduled request for ${approvals.personName(r.userId)} has been answered`) : (mine ? 'Reminder' : `Reminder for ${approvals.personName(whom)}`);
  const card = notice(title, [r.text, r.early ? `Ahead of time: this is for ${when(r.dueAt)}.` : '', r.answer ? `Atlas answers: ${r.answer}` : '', r.late ? `This was meant for ${when(r.dueAt)}. Atlas was not running then.` : ''],
    { ico: icon('bell', 20), okLabel: 'Dismiss', key: `${r.id}:${r.dueAt}${r.early ? ':early' : ''}` });
  reminders.dueButtons(card, r, () => onReminder(r));
}

// ---- when Atlas stops answering ----
// Every control on the screens is switched off while the core is unreachable, so nothing
// looks live when it is not. Only controls we switched off are switched back on.
function applyOffline() {
  const off = !live.connected;
  conn.online = !off;
  document.body.classList.toggle('offline', off);
  document.getElementById('offline').hidden = !off;
  const scope = document.querySelectorAll('main > section');
  for (const sec of scope) {
    if (off) {
      for (const el of sec.querySelectorAll('button, input, select, textarea')) {
        if (!el.disabled) { el.disabled = true; el.dataset.offline = '1'; }
      }
    } else {
      for (const el of sec.querySelectorAll('[data-offline]')) { el.disabled = false; delete el.dataset.offline; }
    }
  }
}

// The desktop app says when it starts the core again, and when it has given up (tellPage in src/desktop/main.cjs). Then the button asks it to
// try once more: the app catches this address before anything is opened, and a browser never shows the button.
function coreStopped(yes) {
  document.getElementById('offline-trying').hidden = yes;
  for (const id of ['offline-stopped', 'offline-again']) document.getElementById(id).hidden = !yes;
}
window.addEventListener('atlas-core', e => coreStopped(e.detail === 'stopped'));
document.getElementById('offline-again').addEventListener('click', () => { coreStopped(false); window.open('/start-again'); });

function setConnected(on) {
  if (live.connected === on) return;
  live.connected = on;
  renderLamp();
  live.emit('connection', on);
  applyOffline();
  if (on) { coreStopped(false); live.checkSafety(); }
}

let lastHeard = Date.now();
let es = null;
let safetyKey = '';

function connect() {
  es = new EventSource('/api/events');
  es.addEventListener('open', () => { lastHeard = Date.now(); });
  es.addEventListener('error', () => {
    setConnected(false);
    // A closed stream (for example after a refusal) does not retry by itself.
    if (es.readyState === EventSource.CLOSED) setTimeout(connect, 3000);
  });
  es.addEventListener('state', e => {
    lastHeard = Date.now();
    live.state = JSON.parse(e.data);
    setConnected(true);
    renderFooter(live.state);
    live.emit('state', live.state);
    applyOffline();
    // A change of the Safety choices, the verdict or the list of brains: read the full Safety picture once
    // (the Dashboard card and the Safety screen show its sentences). Nothing is asked on a timer.
    const key = JSON.stringify([live.state.safety, (live.state.brains || []).map(b => b.id)]);
    if (key !== safetyKey) { safetyKey = key; live.checkSafety(); }
  });
  for (const ev of ['delta', 'reset', 'pace', 'finished', 'tool', 'plan', 'heard', 'reminder', 'terminal', 'codemap', 'mesh', 'chromium', 'speech', 'talker', 'preview', 'proof', 'home', 'home-live', 'home-news', 'self-check', 'checkins', 'tuning', 'tests', 'flow', 'tasks', 'second-look', 'talks', 'pictures']) es.addEventListener(ev, e => { lastHeard = Date.now(); live.emit(ev, JSON.parse(e.data)); });
}

/** Ctrl+F goes to the box to search in, on a screen that has one. On any other the desktop app opens its own small bar, as a browser does. Anything nearer to the keyboard that answers it first keeps it. */
function findOnScreen(e) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'f' || e.defaultPrevented || document.body.classList.contains('in-setup')) return;
  const open = [...document.querySelectorAll('dialog[open]')].at(-1);
  const box = [...(open ?? document.getElementById('main')).querySelectorAll('input[type="search"]')].find(x => !x.disabled && x.offsetParent);
  if (!box) { if (!open && inApp() && canFind()) { e.preventDefault(); openFind(); } return; }
  e.preventDefault(); box.focus(); box.select(); box.scrollIntoView({ block: 'nearest' });
}

async function start() {
  await startWords({ choice: window.atlasKeep.get('atlas-lang') || 'auto' });
  drawChrome();
  textKeys();
  startShortcuts();
  for (const [key, sc] of Object.entries(SCREENS)) {
    if (!sc.tabs) { sc.mod.init(document.getElementById('screen-' + key), live); continue; }
    buildTabs(key, sc);
    for (const t of sc.tabs) t.mod.init(document.getElementById('part-' + t.key), live);
  }
  addSettingsButtons(SCREENS, live);
  renderLook();
  setup.init(document.getElementById('setup'), live);
  approvals.init(live, document.getElementById('approval-banner'));
  guards.init(live, document.getElementById('approval-banner'));
  heat.init(live);
  link.init(live);
  asks.init(live);
  updates.init(live);
  downloadLine.init(live);
  live.on('reminder', onReminder);
  window.addEventListener('keydown', findOnScreen);
  history.scrollRestoration = 'manual';
  window.addEventListener('hashchange', route);
  try {
    live.state = await api('/api/state');
    live.connected = true;
    renderFooter(live.state);
    live.emit('state', live.state);
  } catch (e) {
    live.connected = false;
    footDrawn = ''; document.getElementById('footer').textContent = e.message;
  }
  renderLamp();
  route();
  applyOffline();
  connect();
  live.checkSafety();
  setInterval(() => {
    // The core sends the state at least every 5 seconds. Silence for longer means it is gone.
    if (live.connected && Date.now() - lastHeard > 12000) { setConnected(false); es.close(); connect(); }
    // Keep "2 minutes ago" and "idle for" fresh, but freeze the counters while offline.
    if (live.connected && live.state) { live.emit('state', live.state); applyOffline(); }
  }, 5000);
}

start();
