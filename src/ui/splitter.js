// A handle between two parts of a screen that can be dragged to make one bigger and the other smaller.
// Mouse, touch and pen drag it; with the keyboard, the arrow keys move it, Home and End go to the
// limits, and a double click (or Enter) puts it back where it started. The place is remembered.
import { h } from './util.js';

/**
 * o: {
 *   key        name it is remembered under (local storage), and its data-key
 *   label      what it does, for a screen reader: "Width of the files column"
 *   upDown     true for a handle that moves up and down
 *   flip       true when dragging right (or down) makes the measured part SMALLER (it sits after the handle)
 *   start()    the size to begin with, and to go back to
 *   limits()   [smallest, biggest] allowed right now
 *   set(px)    apply a size
 * }
 * Returns { el, size(), apply() }. apply() puts the remembered size back, inside today's limits.
 */
export function splitter(o) {
  const store = 'atlas.split.' + o.key;
  let size = 0, chosen = 0;      // chosen: what the person dragged it to, or 0 while it follows the window
  try { chosen = Number(localStorage.getItem(store)) || 0; } catch { /* not remembered */ }
  const el = h('div', { class: `split${o.upDown ? ' updown' : ''}`, role: 'separator', tabindex: '0', 'data-key': 'split-' + o.key,
    'aria-orientation': o.upDown ? 'horizontal' : 'vertical', 'aria-label': o.label, title: 'Drag to resize. Double click to put it back.' }, h('span', { class: 'split-grip', 'aria-hidden': 'true' }));
  const clamp = v => { const [lo, hi] = o.limits(); return Math.round(Math.max(lo, Math.min(Math.max(lo, hi), v))); };
  const put = (v, keep = true) => {
    size = clamp(v);
    o.set(size);
    const [lo, hi] = o.limits();
    el.setAttribute('aria-valuemin', lo); el.setAttribute('aria-valuemax', Math.max(lo, hi)); el.setAttribute('aria-valuenow', size);
    if (keep) chosen = size;
    if (keep) try { localStorage.setItem(store, String(size)); } catch { /* not remembered */ }
  };
  const reset = () => { try { localStorage.removeItem(store); } catch { /* nothing kept */ } chosen = 0; put(o.start(), false); };

  el.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button > 0) return;
    e.preventDefault();
    const zoom = Number(getComputedStyle(document.documentElement).getPropertyValue('--scale')) || 1;   // the pointer moves in screen units, sizes are in page units
    const from = o.upDown ? e.clientY : e.clientX, was = size || clamp(o.start());
    try { el.setPointerCapture(e.pointerId); } catch { /* the drag still works while the pointer stays on the handle */ }
    el.classList.add('dragging'); document.documentElement.classList.add('splitting');
    const move = ev => { const d = ((o.upDown ? ev.clientY : ev.clientX) - from) / zoom; put(was + (o.flip ? -d : d)); };
    const end = () => { el.classList.remove('dragging'); document.documentElement.classList.remove('splitting'); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  });
  el.addEventListener('dblclick', reset);
  el.addEventListener('keydown', e => {
    const [lo, hi] = o.limits();
    const more = o.upDown ? 'ArrowDown' : 'ArrowRight', less = o.upDown ? 'ArrowUp' : 'ArrowLeft';
    const step = o.flip ? -24 : 24, now = size || clamp(o.start());
    if (e.key === more) put(now + step);
    else if (e.key === less) put(now - step);
    else if (e.key === 'Home') put(o.flip ? hi : lo);
    else if (e.key === 'End') put(o.flip ? lo : hi);
    else if (e.key === 'Enter') reset();
    else return;
    e.preventDefault();
  });
  return { el, size: () => size, apply: () => put(chosen || o.start(), false) };
}
