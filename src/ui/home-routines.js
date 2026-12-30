import { h } from './util.js';

/** One panel of the Abilities tab. */
export const panel = {
  init() { return h('section', { class: 'panel', id: 'home-routines', hidden: true }); },
  show() {},
};
