// Settings: every setting of Atlas in one place, in groups of what belongs together, with a box to search them.
//
// A setting has an address of its own, #/settings/<id>. Whoever comes from another screen that way finds it marked, with a button
// back to where they were. The same settings stand on the screens where they matter, in a panel (page-settings.js).
import { h, swap } from './util.js';
import { langPicker } from './lang-picker.js';
import { icon } from './icons.js';
import { tab, panel, loadStart } from './safety.js';
import { row } from './page-settings.js';

let live = null, from = null, rows = [];
const els = {}, mine = new Map(), drawn = new Map();      // drawn: what each row was last drawn from
const own = id => { const box = h('div', {}); mine.set(id, box); return box; };       // drawn here, from page-settings.js
const at = (id, box, more = '') => { box.dataset.setting = id; box.dataset.more = more; rows.push(box); return box; };

// Ordinary words that people search for and that do not stand in the setting itself. They are never shown. Each is one text, so that
// it can be translated like any other text of the screens.
const ALSO = {
  run: 'graphics card, GPU, video card, memory, RAM, speed, slow, performance',
  idle: 'unload, free memory, GPU, timeout, close model, sleep',
  heat: 'hot, heat, fan, cooling, too warm',
  downloads: 'download, get models, offline',
  reach: 'privacy, private, online, offline, network, cloud, share',
  connectors: 'services, apps, accounts, plug-ins, online',
  github: 'git, code, account',
  updates: 'update, upgrade, version, new version, notification, about',
  tools: 'permissions, allow, files, web search',
  others: 'guests, family, share, sharing, users, privacy, permissions',
  start: 'startup, start up, boot, sign in, login, autostart, background, tray',
  pin: 'password, passcode, code, lock, security, sign out, logout',
  keep: 'storage, disk space, delete, history, save, privacy',
  look: 'color, theme, dark mode, light mode, night, day, appearance, font, letters, bigger, zoom, display, translate',
  'tools/connectors': 'services, apps, accounts, sign in, calendar, drive',
  'tools/email': 'email, mail, gmail, password, mailbox, account',
  'settings/safeguards': 'safety, permissions, privacy, security, protection',
  people: 'phone, mobile, guests, family, account, user, name, invite',
  'people/pool': 'computers, network, link, share',
  'people/limits': 'children, kids, parental control, content, block',
  'settings/cleanup': 'conversations, chats, delete, remove, storage, disk space, history, reset, clear, privacy, backup',
};
// Settings that people look for here and that stand on another screen.
const ELSEWHERE = [['home/abilities', 'Voice and microphone', 'On the Home screen, under Abilities.', 'microphone, mic, voice, speech, sound, speaker, audio, talk, listen'],
  ['home/reminders', 'Reminders', 'What Atlas reminds you of, and when.', 'notification, notifications, alert, alarm, calendar, sound'],
  ['home/lists', 'Lists', 'What to do, what to buy, and any other list.', 'to-do, todo, shopping, groceries, tasks, checklist']];

/** A thing with a page of its own: its name, what is there, and the way to it. */
const page = (href, title, sub) => at(href, h('a', { class: 'set-page', href: '#/' + href, 'data-key': 'set-' + href.replace('/', '-') }, h('span', {}, h('strong', { text: title }), h('small', { text: sub })), icon('right', 16)));

const group = (title, ...inside) => h('section', { class: 'set-group' }, h('h2', { text: title }), h('div', { class: 'panel choice-rows' }, inside));

const build = () => {
  els.find = h('input', { type: 'search', id: 'set-find', placeholder: 'Search the settings', 'aria-label': 'Search the settings', oninput: find });
  els.none = h('p', { class: 'empty', role: 'status', hidden: true, text: 'No setting with these words.' });
  els.back = h('div', { class: 'set-back', hidden: true });
  // app.js draws the three rows of buttons, here and in the Display box at the bottom of the menu.
  const lookLine = (label, el) => h('div', { class: 'set-look' }, h('span', { class: 'look-label', text: label }), el), choice = (id, label) => h('div', { id, class: 'seg-buttons', role: 'group', 'aria-label': label });
  const lang = langPicker('set-lang'); lang.setAttribute('aria-label', 'Language');
  return [els.back, h('div', { class: 'set-find' }, icon('search', 17), els.find), els.none, h('div', { class: 'set-groups' }, h('div', { class: 'set-cols' },
    // Each group has its own column. Columns that the browser balances by itself threw the groups about when a setting brought up another one.
    h('div', {}, group('Models', at('run', own('run')), at('idle', own('idle')), at('heat', own('heat')), at('downloads', panel('modelDownloads', ''))),
    group('Internet and other services', at('reach', panel('reach', '')), at('connectors', panel('connectors', '')), at('github', panel('gitRemote', '')), at('updates', panel('updates', '')),
      page('tools/connectors', 'Your connectors', 'Add a service, sign in, or switch one off.'), page('tools/email', 'Email', 'Your mailbox, and who Atlas may write to.'))),
    h('div', { class: 'set-side' }, h('div', {}, group('What models may do', at('tools', own('tools')), at('browser', own('browser')), at('browser-later', own('browser-later')), page('settings/safeguards', 'Safeguards', 'What models may not do without you.')),
    group('Other people and other PCs', at('others', own('others')), page('people', 'People and your phone', 'Invite someone, or use Atlas on your own phone.'),
      page('people/pool', 'Other PCs', 'Link another PC, and share work with it.'), page('people/limits', 'What others may not ask', 'What this PC refuses to make for them.'))),
    h('div', {}, group('This PC', at('start', panel('start', '')), at('notices', own('notices')), at('pin', panel('pin', '')), at('keep', own('keep')), at('tips', own('tips')),
      at('look', h('div', { class: 'ps-row' }, h('div', {}, h('h3', { text: 'How Atlas looks' }), lookLine('View', choice('set-view', 'View')), lookLine('Text size', choice('set-size', 'Text size')), lookLine('Colors', choice('set-theme', 'Colors')), lookLine('Language', lang)))),
      page('settings/cleanup', 'Clean up', 'What Atlas keeps on this PC, and how to delete it.')),
    els.more = h('section', { class: 'set-group', hidden: true }, h('h2', { text: 'On other screens' }), h('div', { class: 'panel choice-rows' }, ELSEWHERE.map(([href, title, sub]) => page(href, title, sub)))))))),
  els.also = h('div', { hidden: true }, [...Object.entries(ALSO), ...ELSEWHERE.map(x => [x[0], x[3]])].map(([id, text]) => h('p', { 'data-also': id, text })))];
};

function draw() {
  if (!live || !els.find || els.find.closest('[hidden]')) return;
  // The state comes in every second or two. A row is drawn again only when it changed, or a press that falls on that moment is lost.
  for (const [id, box] of mine) {
    const now = row(id, draw), same = now?.outerHTML ?? '';
    if (drawn.get(id) === same) continue;
    drawn.set(id, same); swap(box, now);
  }
  if (els.find.value) find();
}

function find() {
  const words = els.find.value.toLowerCase().split(/\s+/).filter(Boolean);
  let any = false;
  const also = new Map([...els.also.children].map(p => [p.dataset.also, p.textContent]));
  els.more.hidden = !words.length;
  els.find.closest('.subscreen')?.classList.toggle('set-finding', !!words.length);      // what was found stands in one column
  for (const r of rows) {
    const text = `${r.textContent} ${also.get(r.dataset.setting) ?? ''}`.toLowerCase(), hit = words.every(w => text.includes(w));
    r.classList.toggle('set-not', !hit); any ||= hit;
  }
  for (const g of document.querySelectorAll('.set-group')) g.classList.toggle('set-not', !g.querySelector('[data-setting]:not(.set-not)'));
  els.none.hidden = any;
}

/** Marks the setting that the address names, and offers the way back. */
function mark() {
  const id = /^#\/settings\/([\w-]+)$/.exec(location.hash)?.[1], to = rows.find(r => r.dataset.setting === id);
  for (const r of rows) r.classList.toggle('set-here', r === to);
  els.back.hidden = !(to && from);
  if (!to) return;
  if (from) swap(els.back, h('button', { type: 'button', class: 'btn small', 'data-key': 'set-back', onclick: goBack }, icon('left', 15), h('span', { text: 'Back' }), h('span', { class: 'set-from', text: from.title })));
  els.find.value = ''; find(); draw();
  to.scrollIntoView({ block: 'center' });
  // The answer that is chosen now takes the keyboard, so that the arrow or Tab key goes on from there.
  to.querySelector('[aria-checked="true"], [aria-pressed="true"], button, a')?.focus({ preventScroll: true });
}

function goBack() {
  const { hash, top } = from;
  from = null;
  window.addEventListener('hashchange', () => { document.documentElement.scrollTop = top; document.getElementById('main').focus({ preventScroll: true }); }, { once: true });
  location.hash = hash;
}

const base = tab('Settings', 'Every setting in one place. You can change them back at any time.', build, loadStart);
export const settings = {
  init(el, l) {
    live = l;
    base.init(el, l);
    for (const ev of ['state', 'safety', 'look']) l.on(ev, draw);
    // This runs before the screens change, so the screen that is left still has its title and its place.
    window.addEventListener('hashchange', e => {
      const old = new URL(e.oldURL).hash;
      if (!location.hash.startsWith('#/settings')) return;
      if (!old.startsWith('#/settings') && !old.startsWith('#/safety')) from = { hash: old || '#/', title: document.title.replace(/ - Atlas AI Command$/, ''), top: document.documentElement.scrollTop };
      requestAnimationFrame(mark);
    });
  },
  show() { base.show(); draw(); requestAnimationFrame(mark); },
};
