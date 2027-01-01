// Home, Abilities: what the assistant remembers, does by itself, and may use. Each panel is a file of its own.
import { h } from './util.js';
import { panel as browser } from './home-browser.js';
import { panel as memory } from './home-memory.js';
import { panel as checkins } from './home-checkins.js';
import { panel as routines } from './home-routines.js';
import { panel as devices } from './home-devices.js';
import { panel as voice } from './home-voice.js';

const PANELS = [[memory, 'What it remembers'], [checkins, 'Automatic updates'], [routines, 'Routines'], [browser, 'Your browser'], [devices, 'Your smart home'], [voice, 'Voice']];
/** The way to one panel, with the keyboard going there too. */
const to = el => { el.scrollIntoView({ block: 'start' }); el.focus({ preventScroll: true }); };

export const abilities = {
  init(el, live) {
    const all = PANELS.map(([p, name]) => { const x = p.init(live); x.tabIndex = -1; if (!x.hasAttribute('aria-labelledby')) x.setAttribute('aria-label', name); return x; });
    el.append(h('div', { class: 'page-head' }, h('h1', { text: 'Abilities' }), h('p', { class: 'lead', text: 'What your assistant remembers, does by itself, and may use.' })),
      h('nav', { class: 'ab-jump', 'aria-label': 'On this page' }, PANELS.map(([, name], i) => h('button', { type: 'button', class: 'btn small', 'data-key': 'ab-to-' + i, onclick: () => to(all[i]), text: name }))),
      h('div', { class: 'stack' }, all));
  },
  show() { for (const [p] of PANELS) p.show(); },
};
