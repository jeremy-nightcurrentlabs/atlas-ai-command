// "Your browser" in Home: what the assistant does with it, the switch, the window, and the sites it may look at by itself.
// The same thing as on the Tools screen, made of the same pieces (browser-control.js).
import { h, swap } from './util.js';
import { need, row } from './page-settings.js';
import { button, load, save, sites, shows, standing, windowButtons } from './browser-control.js';
import { suggest } from './home.js';

const EXAMPLES = [
  ['due', 'Check when my library books are due', 'Go to library.example and check when my books are due.'],
  ['basket', 'Put milk in my basket', 'Go to shop.example and put two litres of milk in my basket. Do not order it.'],
  ['week', 'Look every Friday by yourself', 'Every Friday at 5pm tell me which books are due at library.example.'],
];
let root = null;

function draw(v, error) {
  if (!root) return;
  const head = [h('div', { class: 'panel-head' }, h('h2', { text: 'Your browser' }), v ? h('span', { class: 'panel-meta', role: 'status', text: !v.browsers.length ? '' : !v.on ? 'Off' : !v.running ? 'On' : v.held ? 'You are using it' : 'Open' }) : null),
    h('p', { class: 'home-p', text: 'Atlas looks things up on websites for you and does small jobs there, in a window you can watch. Passwords and card numbers are typed by you only.' })];
  if (!v) { swap(root, head, h('p', { class: error ? 'note bad' : 'working', text: error || 'One moment...' })); return; }
  if (!v.browsers.length) { swap(root, head, h('p', { class: 'note', text: 'No Brave, Chrome, Edge, Vivaldi or Chromium was found on this PC. Install one of them, then come back here.' })); return; }
  if (!v.on) { swap(root, head, need('browser', 'It is off. Atlas asks you before each new site and before each important step.', { then: load })); return; }
  swap(root, head,
    h('div', { class: 'hb-window' }, h('p', { class: 'home-p', text: standing(v) }), h('div', { class: 'chromium-line' }, windowButtons(v))),
    h('div', { class: 'hb-try' }, h('h3', { id: 'hb-try', text: 'Try it' }), h('p', { class: 'hint', text: 'This puts the words in the box. Change the site to your own before you send them.' }),
      h('div', { class: 'chromium-line', role: 'group', 'aria-labelledby': 'hb-try' }, EXAMPLES.map(([key, title, text]) => h('button', { type: 'button', class: 'btn small', 'data-key': 'hb-' + key, onclick: () => suggest(text) }, title)))),
    h('div', { class: 'bc-sites' }, v.anySite ? [h('p', { class: 'home-p', text: 'Atlas may use every website without asking. Scheduled requests still look only at the sites on your list.' }), button('any', 'hand', 'Ask me about new sites again', b => save(b, { anySite: false }))] : null, sites(v, 'hb')),
    row('browser-later', load),
    v.later && !v.sites.length ? h('p', { class: 'hint', text: 'The list is empty, so scheduled requests cannot look anywhere yet.' }) : null);
}

/** One panel of the Abilities tab. */
export const panel = {
  init(live) { root = h('section', { class: 'panel', id: 'home-browser' }); shows(live, draw); return root; },
  show() { load(); },
};
