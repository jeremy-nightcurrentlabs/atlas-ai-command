// Talking about what the live preview shows: "Click something to ask about it" (click one thing on the page, and it goes along with the next
// request as a chip at the Ask Atlas box), and the quiet line with the faults a page ran into.
//
// This is the only place where a screen of Atlas listens to messages, and they come from an untrusted page. The rules:
//   - a message counts only when it comes from the window of a preview frame that is on screen now, which has no origin;
//   - it must have the exact shape the helper in the page sends (point-words.js), and only so many are taken from one page;
//   - its text is shown as text and never as markup, and goes to a model marked as "reported by the page";
//   - a message never sends a request, opens anything or changes a setting. It can add a line here, and a chip only right
//     after the person pressed "Click something to ask about it". Sending stays with the Send button;
//   - a message may also open the small bar to find words on the page, but only while the keyboard is in that page;
//   - the page is told two fixed words, "start pointing" and "stop pointing", the words the person looks for in it, and nothing else.
import { h, swap, plural } from './util.js';
import { icon } from './icons.js';
import { canFind, closeFind, openFind } from './find-bar.js';
import { inApp } from './text-keys.js';
import { readMessage, thingLabel, thingNote, faultWords, faultsNote } from './point-words.js';

const MOST_TAKEN = { fault: 150, other: 50, find: 5000 }, MOST_FAULTS = 12, MOST_HELD = 3;      // from one frame, however often its page loads
const frames = new Set();                   // the preview frames on screen, each with what its page reported

function take(e) {
  let r = null;
  if (e.source) for (const x of frames) if (x.f.contentWindow === e.source) { r = x; break; }
  if (!r || e.origin !== 'null') return;
  // Counted before it is read, so a page that sends very many costs next to nothing. Faults and pointing are counted apart.
  const sort = e.data?.kind === 'fault' ? 'fault' : e.data?.kind === 'found' || e.data?.kind === 'seek' ? 'find' : 'other';
  if (r.taken[sort] >= MOST_TAKEN[sort]) return;
  r.taken[sort]++;
  const m = readMessage(e.data, r.root);
  if (!m) return;
  if (m.kind === 'fault') {
    const words = faultWords(m), same = r.faults.find(f => f.words === words);
    if (same) same.times += m.what !== 'blocked'; else if (r.faults.length < MOST_FAULTS) r.faults.push({ ...m, words, times: 1 }); else r.more++;
    // Many at once are drawn once.
    r.soon ||= setTimeout(() => { r.soon = 0; r.changed(); }, 200);
  } else if (m.kind === 'found') r.found(m);
  else if (m.kind === 'seek') { if (document.activeElement === r.f && inApp() && canFind()) openFind(r.finder); }
  else if (r.pointing) {                  // nobody asked the page to point: then it has nothing to say about it
    r.pointing = false;
    if (m.kind === 'thing') hold({ kind: 'thing', label: thingLabel(m, r.name), note: thingNote(m, r.path) });
    r.changed();
  }
}

/** Called once. */
export function startPointing() {
  window.addEventListener('message', take);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') for (const r of frames) if (r.pointing) r.point(false); }, true);
}

// ---- what goes along with the next request ----
const held = [];
const chips = h('div', { class: 'ws-point-chips', 'data-key': 'ws-point-chips', hidden: true });
function drawChips() {
  chips.hidden = !held.length;
  swap(chips, held.map(c => h('span', { class: 'ws-point-chip', title: 'Goes along with your next request, so Atlas knows what you mean' }, icon(c.kind === 'faults' ? 'warn' : 'hand', 14), h('span', { class: 'ws-point-word', text: c.label }),
    h('button', { type: 'button', class: 'ws-point-off', 'data-key': 'ws-point-off', title: 'Take it off', 'aria-label': `Take off: ${c.label}`, onclick: () => { held.splice(held.indexOf(c), 1); drawChips(); } }, icon('cross', 13)))));
}
function hold(c) {
  if (c.kind === 'faults') { const i = held.findIndex(x => x.kind === 'faults'); if (i >= 0) held.splice(i, 1); }
  held.push(c);
  while (held.filter(x => x.kind === 'thing').length > MOST_HELD) held.splice(held.findIndex(x => x.kind === 'thing'), 1);
  drawChips();
}
/** The chips, for the Ask Atlas box. One element that stays the same. */
export const pointChips = () => chips;
/** Takes the chips off for a request: what they say as a model reads it (empty when there are none), their words, and back() for a request that was not taken. */
export function pointTake() {
  const was = held.splice(0);
  drawChips();
  return { note: was.map(c => c.note).join('\n\n'), labels: was.map(c => c.label), back: () => { for (const c of was) if (!held.includes(c)) hold(c); } };
}
export function pointClear() { held.length = 0; drawChips(); }

/** The button and the lines one preview has. say: the element whose words tell what to do while pointing. watch(f, root) when a frame is made, use(f) when it is the one in sight (null: none). */
export function pointTools({ name, path, say }) {
  let cur = null, open = false;
  const usual = say.textContent;
  const mine = new Set();
  // Finding words on the page: the bar is the one of the screen (find-bar.js), the looking is done inside the page.
  let lookFor = '', tellFound = null;
  const ask = (f, m) => { try { f.contentWindow?.postMessage({ atlas: 'find', ...m }, '*'); } catch { /* the frame is gone */ } };
  const finder = {
    look(words, told) { tellFound = told; lookFor = words.trim(); if (cur) ask(cur.f, { words: lookFor }); if (!lookFor) told(0, 0); },
    step(by) { if (cur && lookFor) ask(cur.f, { words: lookFor, step: by }); },
    end() { lookFor = ''; tellFound = null; if (cur) ask(cur.f, { words: '' }); },
  };
  const word = h('span', { text: 'Click something to ask about it' });
  const button = h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-point', title: 'Click one thing on the page, then say what should change', disabled: true, onclick: () => cur?.point(!cur.pointing) }, icon('hand', 15), word);
  const bar = h('div', { class: 'ws-point-bar' });
  function fix() {
    if (!cur?.faults.length) return;
    hold({ kind: 'faults', label: `${plural(cur.faults.length + cur.more, 'problem')} of ${name}`, note: faultsNote(cur.faults, path, cur.more) });
    const box = document.querySelector('#ws-ask-q');
    if (box && !box.value.trim()) box.value = 'Please fix the problems the preview shows.';
    box?.focus();
  }
  function draw() {
    const on = !!cur?.pointing, n = cur ? cur.faults.length + cur.more : 0;
    button.disabled = !cur; button.classList.toggle('is-on', on); word.textContent = on ? 'Stop pointing' : 'Click something to ask about it';
    // The words change in the line that is there, so the page does not move under the pointer.
    say.style.minHeight = on ? `${say.offsetHeight}px` : '';
    say.textContent = on ? 'Click the thing you mean on the page. Press Escape to leave.' : usual; say.parentNode?.classList.toggle('ws-point-how', on);
    swap(bar,
      n ? h('p', { class: 'ws-preview-note ws-faults', 'data-key': 'ws-faults' }, icon('warn', 16), h('span', { class: 'grow', text: `${plural(n, 'problem')} in this page${cur.taken.fault >= MOST_TAKEN.fault ? ', or more' : ''}.` }),
        h('button', { type: 'button', class: 'linkish', 'data-key': 'ws-faults-show', 'aria-expanded': String(open), onclick: () => { open = !open; draw(); } }, open ? 'Hide' : 'Show'),
        h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-faults-fix', title: 'Puts a request with these problems in the Ask Atlas box. You send it.', onclick: fix }, 'Ask Atlas to fix it')) : null,
      n && open ? h('ul', { class: 'ws-faults-list' }, cur.faults.map(f => h('li', { text: f.words + (f.times > 1 ? ` (${f.times} times)` : '') })), cur.more ? h('li', { text: `and ${cur.more} more` }) : null) : null);
  }
  function watch(f, root) {
    const r = { f, name, path, root, taken: { fault: 0, other: 0, find: 0 }, finder, found: m => { if (r === cur) tellFound?.(m.n, m.of); }, faults: [], more: 0, pointing: false, soon: 0, changed: () => { if (r === cur) draw(); },
      point(on) { r.pointing = on; try { f.contentWindow?.postMessage(on ? 'atlas-point-on' : 'atlas-point-off', '*'); } catch { /* the frame is gone */ } r.changed(); } };
    // The page went to another of its pages while the person points: the new one is told too.
    f.addEventListener('load', () => { if (r.pointing && frames.has(r)) r.point(true); if (r === cur && lookFor) ask(r.f, { words: lookFor, stay: true }); });
    frames.add(r); mine.add(r);
  }
  function use(f) {
    for (const r of [...mine]) if (r.f !== f) { clearTimeout(r.soon); frames.delete(r); mine.delete(r); }
    cur = [...mine].find(r => r.f === f) || null;
    // The page was loaded anew while the person looks for something, or it is gone.
    if (lookFor && cur) ask(cur.f, { words: lookFor, stay: true }); else if (lookFor) closeFind(finder);
    draw();
  }
  return { button, bar, watch, use, finder };
}
