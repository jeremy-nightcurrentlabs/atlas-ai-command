// The home assistant: the page for every day. What is not set up, or has nothing to say, is not there.
// Its parts are in files of their own: home-talk.js, home-reminders.js, home-devices.js, home-lists.js and home-routines.js.
import { make, box, button, icon, put } from './kit.js';
import { got, bad, load, fresh, watch, forget, quiet, failed } from './home-parts.js';
import { askForm, heard, newestLines } from './home-talk.js';
import { chooseQuick, devicesSection } from './home-devices.js';
import { todaySection, withSettings } from './home-reminders.js';
import { listsSection } from './home-lists.js';
import { routinesSection } from './home-routines.js';
import { openSettings, setupCard } from './home-setup.js';

// Without these the page is not drawn yet. The others may take a while: a calendar on the internet, or a house that does not answer.
const FIRST = ['setup', 'home', 'reminders', 'lists'], LATER = ['devices', 'calendar', 'checkins', 'routines'];
let form, place, stop = null, slow = 0, looked = 0;

function draw() {
  if (!place) return;
  if (FIRST.some(n => !got[n] && !bad[n])) return;
  clearTimeout(slow);
  const all = [...FIRST, ...LATER], none = FIRST.every(n => !got[n]), wrong = all.filter(n => !got[n] && bad[n]);
  if (none) { put(place, [['bad', box('mg-card', failed(bad.home, () => load(...all)))]]); return; }
  put(talk, [['last', newestLines(form)]]);
  put(place, [['setup', setupCard(got.setup ?? null)], ['ask', got.home ? speak : null], ['today', got.reminders ? todaySection() : null], ['devices', devicesSection()], ['lists', listsSection()], ['routines', routinesSection()],
    ['bad', wrong.length ? box('mg-card', failed(bad[wrong[0]], () => load(...wrong))) : null]]);
}
let speak, talk;

export const home = {
  build(el) {
    if (!document.querySelector('link[href="home.css"]')) { const css = make('link'); css.rel = 'stylesheet'; css.href = 'home.css'; document.head.append(css); }
    withSettings(openSettings); form = askForm('home-say'); talk = box('hm-talk-last'); speak = make('section', 'hm-speak'); speak.append(form, talk); place = el;
    slow = setTimeout(() => { if (!el.firstChild) put(el, [['wait', make('p', 'small mg-none', 'Loading')]]); }, 300);
    stop = watch(draw);
  },
  show() { looked = Date.now(); chooseQuick(); draw(); fresh(3, ...FIRST, ...LATER); },
  hide() { quiet(); },
  /** now: what the PC said about itself, about every five seconds. The home is read half as often, and what changes seldom once a minute. */
  look(now) {
    heard(now);
    // Not asked for a while: another page lay on top, such as the settings, and may have changed anything.
    if (Date.now() - looked > 8000) fresh(3, 'setup', 'calendar', 'checkins', 'routines'); looked = Date.now();
    fresh(10, 'home', 'reminders', 'devices', 'lists'); fresh(60, 'setup', 'calendar', 'checkins', 'routines');
  },
  clear() { stop?.(); forget(); place = null; },
  buttons() { const b = button(undefined, 'icon-btn', () => openSettings()); b.setAttribute('aria-label', 'Settings'); b.append(icon('gear', 22)); return [b]; },
};
