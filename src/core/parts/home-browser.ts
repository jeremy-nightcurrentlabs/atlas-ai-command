// The owner's browser in the home assistant: the brain in Home is told when to use it. What it may do there is decided in
// browser-control.ts, and this adds nothing to it.
import type { Part } from '../parts.ts';
import { HERE, type Ability } from './home.ts';

export const part: Part = {
  name: 'homeBrowser',
  install({ core }) {
    core.parts.home?.extend({ commands: [], topics: {}, help: [],
      prompt: (p, space) => (p.role === 'owner' && space === HERE && core.parts.browserControl?.usable(space)
        ? 'When something has to be done on a website or stands behind the owner\'s sign-in there (an account, a basket, a booking), use browser_open and not look_up, which only finds public pages.' : '') } satisfies Ability);
  },
};
