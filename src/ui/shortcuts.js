// The list of keyboard shortcuts (F1 or ?), and the arrow keys in the menu and in groups of choices.
import { h, modal } from './util.js';
import { icon } from './icons.js';
import { inApp } from './text-keys.js';

const MAC = /Mac/.test(navigator.userAgent);
/** [keys, what they do, only in the desktop app]. "Ctrl" is "Cmd" on a Mac. */
const KEYS = [
  ['Everywhere', [
    [['F1', '?'], 'Show this list'],
    [['Ctrl+F'], 'Find on this screen'],
    [['Tab'], 'Go to the next button or box'],
    [['Up', 'Down', 'Left', 'Right'], 'Move through the menu, and through choices that stand side by side'],
    [['Space'], 'Press the button you are on, or pick the choice'],
    [['Esc'], 'Close what has opened'],
    [['Ctrl++', 'Ctrl+-', 'Ctrl+0'], 'Larger text, smaller text, normal text', true],
    [['F11'], 'Fill the whole screen, and back', true],
  ]],
  ['When you write to Atlas', [
    [['Enter'], 'Send'],
    [['Shift+Enter'], 'Begin a new line'],
  ]],
  ['In the Workspace', [
    [['Ctrl+P'], 'Open a file by its name'],
    [['Ctrl+Shift+P'], 'Show everything you can do'],
    [['Ctrl+S'], 'Save the file'],
    [['Ctrl+Z', 'Ctrl+Y'], 'Undo, and do it again'],
    [['Tab', 'Shift+Tab'], 'In the text of a file: move it to the right, or back'],
    [['Esc', 'Tab'], 'Leave the text of a file: press one, then the other'],
    [['Ctrl+H'], 'Replace words in the file'],
    [['Ctrl+G'], 'Go to a line'],
    [['Ctrl+Tab'], 'Go to the next open file'],
    [['Ctrl+W'], 'Close the file'],
    [['Ctrl+Shift+T'], 'Open the last closed file again'],
  ]],
];

export function showShortcuts() {
  if (document.querySelector('dialog[open]')) return;
  const look = document.getElementById('look'); if (look?.matches(':popover-open')) look.hidePopover();
  modal(() => [h('h2', { id: 'dialog-title', text: 'Keyboard shortcuts' }),
    h('div', { class: 'keys-list' }, KEYS.map(([name, list]) => [h('h3', { text: name }), h('dl', {}, list.filter(k => !k[2] || inApp()).map(([keys, does]) => h('div', {},
      h('dt', {}, keys.map(k => h('kbd', { translate: 'no', text: MAC && k !== 'Ctrl+Tab' ? k.replace('Ctrl+', 'Cmd+') : k }))), h('dd', { text: does }))))]))], { calm: true, keeps: true });
}

const typing = el => !!el?.closest?.('input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"]), textarea, select, [contenteditable]');
/** Does this key ask for the list? A question mark that is typed into a box stays a question mark. */
export const asksList = e => !e.defaultPrevented && !e.repeat && !e.isComposing && !e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'F1' || (e.key === '?' && !typing(e.target)));

/** Where an arrow key leads in a list of n, from place at. upDown: a list that only goes up and down. Null when the key is not one of them. */
export function stepTo(key, at, n, { upDown = false, rtl = false } = {}) {
  const on = (at + 1) % n, back = (at - 1 + n) % n;
  if (key === 'Home') return 0; if (key === 'End') return n - 1;
  if (key === 'ArrowDown') return on; if (key === 'ArrowUp') return back;
  if (upDown) return null;
  return key === 'ArrowRight' ? (rtl ? back : on) : key === 'ArrowLeft' ? (rtl ? on : back) : null;
}

const GROUP = '[role="radiogroup"], .seg-buttons';
const choices = g => [...g.querySelectorAll('button[role="radio"], button.seg-btn')].filter(b => !b.disabled && b.offsetParent);
const shown = nav => [...nav.querySelectorAll('a, button')].filter(b => !b.disabled && b.offsetParent);

// An arrow key only goes to a choice. Space or Enter picks it, because many of them are saved at once or ask something first.
function arrows(e) {
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || !/^(?:Arrow|Home$|End$)/.test(e.key)) return;
  const el = e.target.closest?.('button, a'), nav = el?.closest('.nav'), group = nav ? null : el?.closest(GROUP); if (!nav && !group) return;
  const list = nav ? shown(nav) : choices(group), at = list.indexOf(el); if (at < 0 || list.length < 2) return;
  const to = stepTo(e.key, at, list.length, { upDown: !!nav && !document.documentElement.classList.contains('le720'), rtl: getComputedStyle(group ?? nav).direction === 'rtl' });
  if (to === null) return;
  e.preventDefault(); list[to].focus();
}

// One press of Tab goes to a group of choices, to the one that is chosen, and the next one leaves it.
let tabbed = 0;
function enter(e) {
  const g = e.target.closest?.('[role="radiogroup"]'); if (!g || e.target.getAttribute('role') !== 'radio') return;
  const list = choices(g), from = e.relatedTarget;
  const chosen = Date.now() - tabbed < 300 && !(from && g.contains(from)) ? list.find(b => b.getAttribute('aria-checked') === 'true') : null;
  if (chosen && chosen !== e.target) { chosen.focus(); return; }
  for (const b of list) b.tabIndex = b === e.target ? 0 : -1;
}
function leave(e) {
  const g = e.target.closest?.('[role="radiogroup"]'); if (!g || g.contains(e.relatedTarget)) return;
  for (const b of g.querySelectorAll('button[role="radio"][tabindex]')) b.removeAttribute('tabindex');
}

export function startShortcuts() {
  const open = h('button', { type: 'button', class: 'btn small', 'data-key': 'look-keys', onclick: showShortcuts }, icon('key', 15), h('span', { text: 'Show the list (F1)' }));
  document.getElementById('look').append(h('div', { class: 'look-group' }, h('span', { class: 'look-label', text: 'Keyboard shortcuts' }), h('div', {}, open)));
  window.addEventListener('keydown', e => { if (asksList(e)) { e.preventDefault(); showShortcuts(); } });
  document.addEventListener('keydown', e => { if (e.key === 'Tab') tabbed = Date.now(); }, true);
  document.addEventListener('keydown', arrows);
  document.addEventListener('focusin', enter);
  document.addEventListener('focusout', leave);
}
