// Tips: a small card that shows one useful feature at the moment it fits, and the list of all features of a screen.
// Every screen uses this one. A feature is told here with addTip(), and stands in both: as a tip and in the list.
//
// Rules that keep tips from being a nuisance (tested in test/tips.test.ts):
//   - One a day on all screens together, answered or not.
//   - A no is for good. So is a yes. A tip that is not answered is shown on three days at most.
//   - A card comes only when the screen says that it is calm, and it never takes the keyboard.
//   - One switch for all of them (page-settings.js). The list stays there without it.
// What was answered is kept in the core with the other choices about the screens (keep.js), so it holds after a restart too.
import { h, swap, modal, toast } from './util.js';
import { icon } from './icons.js';

const KEY = 'atlas.tips', DAYS = 3;
const today = (now = new Date()) => `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

// ---------------- what was answered ----------------

/** What is kept: off, gone { id: 1 }, seen { id: [days] }, rest: the day of the last answer. Anything odd counts as nothing. */
export function readKept(text) {
  let k;
  try { k = JSON.parse(text || '{}'); } catch { /* begins anew */ }
  const map = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  return { off: k?.off === true, gone: map(k?.gone), seen: map(k?.seen), rest: typeof k?.rest === 'string' ? k.rest : '' };
}
/** The tip to show now, or null. list: in the order of their worth. */
export function choose(list, kept, day) {
  if (kept.off || kept.rest === day) return null;
  const days = id => (Array.isArray(kept.seen[id]) ? kept.seen[id] : []), todays = Object.keys(kept.seen).find(id => days(id).includes(day));
  return list.find(t => {
    if (todays && todays !== t.id) return false;
    return t.fits && !kept.gone[t.id] && (todays || days(t.id).length < DAYS) && !t.on?.() && !t.cannot?.() && t.fits();
  }) ?? null;
}

const load = () => readKept(window.atlasKeep.get(KEY));
const change = fn => { const k = load(); fn(k); window.atlasKeep.set(KEY, JSON.stringify(k)); };
export const tipsOn = () => !load().off;
export function setTips(on) { change(k => { k.off = !on; }); for (const b of boxes) b.drop(); }
/** The person found this feature without help: no tip for it any more. */
export function used(id) { if (!load().gone[id]) { change(k => { k.gone[id] = 1; }); for (const b of boxes) b.drop(); } }

// ---------------- the features of each screen ----------------

const FEATURES = {}, boxes = [];
/**
 * Tells of a feature. screen: 'workspace', 'home'. The first ones told are worth the most.
 * { id, icon, title, text: in one sentence what one gets, button, run(): turns it on or opens it,
 *   fits?(): does it suit this moment? without it, it stands only in the list, on?(): is it in use already?,
 *   cannot?(): why it cannot be used now, or '', more?: true for what only some people need }
 */
export function addTip(screen, feature) { (FEATURES[screen] ||= []).push(feature); }

/** The place for the tips of a screen. calm(): is this a good moment for a new card? Call check() when something ended or was opened. */
export function tipBox(screen, { calm = () => true } = {}) {
  const el = h('div', { class: 'tip-slot', 'aria-live': 'polite' });
  let now = null;
  const close = () => { now = null; swap(el); };
  const answer = id => { change(k => { k.gone[id] = 1; k.rest = today(); }); close(); };
  /** Takes the card away when it does not fit any more. */
  const drop = () => { if (now && !choose([now], load(), today())) close(); };
  function check() {
    drop();
    if (now) return;
    const day = today(), kept = load(), t = calm() ? choose(FEATURES[screen] ?? [], kept, day) : null;
    if (!t) return;
    now = t;
    if (!kept.seen[t.id]?.includes?.(day)) change(k => { k.seen[t.id] = [...(Array.isArray(k.seen[t.id]) ? k.seen[t.id] : []), day]; });
    draw(t);
  }
  function draw(t) {
    const no = () => { const inside = el.contains(document.activeElement); answer(t.id); if (inside) document.getElementById('main')?.focus({ preventScroll: true }); };
    swap(el, h('section', { class: 'tip', 'aria-label': 'Tip', onkeydown: e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); no(); } } },
      h('span', { class: 'tip-ico', 'aria-hidden': 'true' }, icon(t.icon, 18)),
      h('div', { class: 'tip-words' }, h('p', { class: 'tip-title', text: t.title }), h('p', { text: t.text })),
      h('div', { class: 'tip-acts' },
        h('button', { type: 'button', class: 'btn small primary', 'data-key': 'tip-go', onclick: () => { answer(t.id); void t.run(); } }, t.button),
        h('button', { type: 'button', class: 'btn small', 'data-key': 'tip-no', onclick: no }, 'No thanks'),
        h('button', { type: 'button', class: 'linkish', 'data-key': 'tip-off', onclick: () => { setTips(false); toast('Tips are off. You can turn them on again in Settings.'); } }, 'Turn off tips'))));
  }
  const box = { el, check, drop };
  boxes.push(box);
  return box;
}

// ---------------- all features in one place ----------------

function featureRow(t, done) {
  const why = t.cannot?.() ?? '', on = !why && !!t.on?.();
  return h('li', { class: 'feature' }, h('span', { class: 'tip-ico', 'aria-hidden': 'true' }, icon(t.icon, 18)),
    h('div', { class: 'tip-words' }, h('p', { class: 'tip-title' }, h('span', { id: `feature-name-${t.id}`, text: t.title }), on ? h('span', { class: 'tag', text: 'On' }) : null), h('p', { text: t.text }), why ? h('p', { class: 'feature-why', text: why }) : null),
    why ? null : h('button', { type: 'button', class: 'btn small', 'data-key': `feature-${t.id}`, 'aria-describedby': `feature-name-${t.id}`, onclick: () => done(t) }, on ? 'Change' : t.button));
}

/** Every feature of a screen, what is on already, and the switch for the tips. */
export async function openFeatures(screen) {
  const all = FEATURES[screen] ?? [], rows = (list, done) => h('ul', { class: 'features' }, list.map(t => featureRow(t, done)));
  const t = await modal(done => {
    const more = all.filter(f => f.more);
    return h('div', { class: 'feature-box' }, h('h2', { id: 'dialog-title', text: 'What Atlas can do here' }),
      rows(all.filter(f => !f.more), done),
      more.length ? h('details', { class: 'feature-more' }, h('summary', { 'data-key': 'features-more', text: 'More for experienced users' }), rows(more, done)) : null,
      h('label', { class: 'check-line', for: 'tips-on' }, h('input', { type: 'checkbox', id: 'tips-on', 'data-key': 'tips-on', checked: tipsOn(), onchange: e => setTips(e.target.checked) }),
        h('span', {}, 'Show me a tip now and then', h('span', { class: 'check-sub', text: 'At most one a day, when it fits what you are doing.' }))));
  }, { calm: true });
  if (!t) return;
  used(t.id);
  await t.run();
}
/** The button that opens the list. */
export const featuresButton = screen => h('button', { type: 'button', class: 'btn small features-btn', 'data-key': `features-${screen}`, onclick: () => openFeatures(screen) }, icon('star', 16), h('span', { text: 'Features' }));
