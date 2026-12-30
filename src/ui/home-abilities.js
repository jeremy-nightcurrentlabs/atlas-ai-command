// Home, Abilities: what the assistant remembers, does by itself, and may use. Each panel is a file of its own.
import { h } from './util.js';
import { panel as browser } from './home-browser.js';
import { panel as memory } from './home-memory.js';
import { panel as checkins } from './home-checkins.js';
import { panel as routines } from './home-routines.js';
import { panel as devices } from './home-devices.js';
import { panel as voice } from './home-voice.js';

const PANELS = [memory, checkins, routines, browser, devices, voice];

export const abilities = {
  init(el, live) {
    el.append(h('div', { class: 'page-head' }, h('h1', { text: 'Abilities' }), h('p', { class: 'lead', text: 'What your assistant remembers, does by itself, and may use.' })),
      h('div', { class: 'stack' }, PANELS.map(p => p.init(live))));
  },
  show() { for (const p of PANELS) p.show(); },
};
