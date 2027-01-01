// Settings: every setting of Atlas in one place, in groups of what belongs together, with a box to search them.
//
// A setting has an address of its own, #/settings/<id>. Whoever comes from another screen that way finds it marked, with a button
// back to where they were. The same settings stand on the screens where they matter, in a panel (page-settings.js).
import { h, swap } from './util.js';
import { icon } from './icons.js';
import { tab, panel, loadStart } from './safety.js';
import { row, findKey } from './page-settings.js';

let live = null, from = null, rows = [];
const els = {}, mine = new Map(), drawn = new Map();      // drawn: what each row was last drawn from
const own = id => { const box = h('div', {}); mine.set(id, box); return box; };       // drawn here, from page-settings.js
const at = (id, box, more = '') => { box.dataset.setting = id; box.dataset.more = more; rows.push(box); return box; };

/** A thing with a page of its own: its name, what is there, and the way to it. */
const page = (href, title, sub) => at(href, h('a', { class: 'set-page', href: '#/' + href, 'data-key': 'set-' + href.replace('/', '-') }, h('span', {}, h('strong', { text: title }), h('small', { text: sub })), icon('right', 16)));

const group = (title, ...inside) => h('section', { class: 'set-group' }, h('h2', { text: title }), h('div', { class: 'panel choice-rows' }, inside));

const build = () => {
  els.find = h('input', { type: 'search', id: 'set-find', placeholder: 'Search the settings', 'aria-label': 'Search the settings', oninput: find });
  els.none = h('p', { class: 'empty', role: 'status', hidden: true, text: 'No setting with these words.' });
  els.back = h('div', { class: 'set-back', hidden: true });
  const look = h('button', { type: 'button', class: 'btn small', 'data-key': 'set-look', onclick: () => document.getElementById('look-toggle').click() }, 'Change');
  return [els.back, h('div', { class: 'set-find' }, icon('search', 17), els.find), els.none, h('div', { class: 'set-groups' }, h('div', { class: 'set-cols' },
    // Each group has its own column. Columns that the browser balances by itself threw the groups about when a setting brought up another one.
    h('div', {}, group('Models', at('run', own('run')), at('idle', own('idle')), at('heat', own('heat')), at('downloads', panel('modelDownloads', ''))),
    group('Internet and other services', at('reach', panel('reach', '')), at('connectors', panel('connectors', '')), at('github', panel('gitRemote', '')), at('updates', panel('updates', '')),
      page('tools/connectors', 'Your connectors', 'Add a service, sign in, or switch one off.'), page('tools/email', 'Email', 'Your mailbox, and who Atlas may write to.'))),
    h('div', { class: 'set-side' }, h('div', {}, group('What models may do', at('tools', own('tools')), at('browser', own('browser')), at('browser-later', own('browser-later')), page('settings/safeguards', 'Safeguards', 'What models may not do without you.')),
    group('Other people and other PCs', at('others', own('others')), page('people', 'People and your phone', 'Invite someone, or use Atlas on your own phone.'),
      page('people/pool', 'Other PCs', 'Link another PC, and share work with it.'), page('people/limits', 'Limits', 'What this PC refuses to make for them.'))),
    h('div', {}, group('This PC', at('start', panel('start', '')), at('notices', own('notices')), at('pin', panel('pin', '')), at('keep', own('keep')),
      at('look', h('div', { class: 'ps-row' }, h('div', {}, h('h3', { text: 'How Atlas looks' }), h('p', { text: 'View, text size, colours and language.' })), look)),
      page('settings/cleanup', 'Clean up', 'What Atlas keeps on this PC, and how to delete it.'))))))];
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
  for (const r of rows) {
    const text = r.textContent.toLowerCase(), hit = words.every(w => text.includes(w));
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
    findKey(el, els.find);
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
