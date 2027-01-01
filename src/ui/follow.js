// "Follow the newest words": one behaviour for every place where text arrives a little at a time.
//
//   - The view stays at the bottom only while the person is at the bottom.
//   - The moment they scroll up, press a key that moves up, or start selecting text, following
//     stops and new words do not move the view at all.
//   - When they scroll back to the bottom themselves, following starts again.
//   - While following is off and new words have arrived that cannot be seen from there, a small button offers the way down. Where the
//     last words are on the screen it stays away, also when only the buttons under them are not.
//
// It is decided from where the view is and what the person did, never from a timer.
// No imports, so the page for invited people can use it too.

const NEAR = 40;      // this close to the bottom counts as "at the bottom"
const UNDER = 120;    // more than this under the edge is more than the buttons that stand under an answer

/**
 * el: the scrolling area. Returns { wrote(), show(), jump(), start(), following() }.
 *   show(part): like wrote(), for a part that has to be seen as a whole. When it is taller than the area its start is shown,
 *   and the view then stays there for as long as the part does. end(): a place in it that must be in sight, such as its buttons, or
 *   null. Where both do not fit, the view stands so that this is at the lower edge.
 *   wrote(): call after new words were put in. start(): a new question was sent, follow again.
 */
export function follow(el, { words = 'New words below' } = {}) {
  let on = true;            // following
  let unseen = false;       // words arrived while following was off
  let mine = -1;            // the place this code last scrolled to, so its own scrolling is not mistaken for the person's
  let was = 0;              // how tall the words were after the last ones arrived
  let goingUp = false;      // the person has just asked to go up, and the view has not moved yet
  let held = null;          // the part that is shown for now, see show()
  let heldEnd = null;

  const atBottom = () => el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR;

  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'follow-btn'; btn.dataset.key = 'follow-jump';
  const label = document.createElement('span'); label.textContent = words;
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  arrow.setAttribute('viewBox', '0 0 20 20'); arrow.setAttribute('width', '16'); arrow.setAttribute('height', '16'); arrow.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M10 3.6v12.2M4.8 10.8 10 16l5.2-5.2'); path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '2'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
  arrow.append(path); btn.append(label, arrow);
  // The button sits in a holder of no height that sticks to the bottom edge of the area, so it takes no room.
  const holder = document.createElement('div');
  holder.className = 'follow-holder'; holder.hidden = true; holder.append(btn);

  /** Are the last words under the edge? */
  const below = () => {
    const rest = el.scrollHeight - el.scrollTop - el.clientHeight; if (rest <= NEAR || !el.clientHeight) return false; if (rest > UNDER) return true;
    const text = [...el.querySelectorAll('.text, .md')].at(-1); return !text || text.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom + 4;
  };
  const paint = () => {
    const show = !on && unseen && below();
    if (holder.hidden === !show && holder.parentNode === el && holder === el.lastChild) return;
    holder.hidden = !show;
    if (show && (holder.parentNode !== el || holder !== el.lastChild)) el.append(holder);
    if (!show && holder.parentNode) holder.remove();
  };
  const holds = () => { if (held && !el.contains(held)) held = null; return !!held; };
  /** Nothing was said yet: only the choices to start with stand here (workspace.js). They are read from their beginning. */
  const starts = () => !!el.querySelector?.(':scope > .ws-ask-empty');
  const down = () => { el.scrollTop = starts() ? 0 : el.scrollHeight; mine = el.scrollTop; };
  /** Shows the part that is held, from its start or so that its end can be seen. */
  const hold = () => {
    const box = el.getBoundingClientRect(), size = box.height / el.offsetHeight || 1;      // the text size makes the page larger as a whole
    const top = (held.getBoundingClientRect().top - box.top) / size - 8, last = heldEnd?.();
    const under = last ? (last.getBoundingClientRect().bottom - box.top) / size - el.clientHeight + 8 : top;
    el.scrollTop += Math.max(top, under); mine = el.scrollTop;
  };
  /** Still where this code put it: what grew or came after that may move it. */
  const again = () => { if (heldEnd && Math.abs(el.scrollTop - mine) <= 1) hold(); };
  const stop = () => { if (on) { on = false; paint(); } };
  const selecting = () => { const s = document.getSelection(); return !!s && !s.isCollapsed && !!s.anchorNode && el.contains(s.anchorNode); };
  const go = () => { held = null; on = true; unseen = false; goingUp = false; paint(); down(); was = el.scrollHeight; };

  el.addEventListener('scroll', () => {
    if (Math.abs(el.scrollTop - mine) <= 1) return;       // this code moved it
    mine = -1; goingUp = false;
    if (holds()) { if (held.getBoundingClientRect().top < el.getBoundingClientRect().bottom) return; held = null; }
    if (atBottom()) { if (!on || unseen) { on = true; unseen = false; paint(); } } else if (on) stop(); else paint();
  }, { passive: true });
  // Going up is noticed at once, before the view has moved, so the next words cannot pull it back.
  // Where nothing is above, nothing moves, and following goes on.
  const up = () => { if (el.scrollTop > 0) { goingUp = true; stop(); } };
  el.addEventListener('wheel', e => { if (e.deltaY < 0 && !e.ctrlKey) up(); }, { passive: true });
  el.addEventListener('touchmove', () => { if (!atBottom()) stop(); }, { passive: true });
  el.addEventListener('keydown', e => { if (['PageUp', 'ArrowUp', 'Home'].includes(e.key) && !/^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName)) up(); });
  // Selecting text inside the area: stay put, so the words under the mouse do not run away.
  document.addEventListener('selectionchange', () => { if (selecting()) stop(); });
  btn.addEventListener('click', go);

  // The area itself becomes larger or smaller, such as when the box under it opens.
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (!el.clientHeight) return; if (on && !holds()) down(); else { if (on) again(); paint(); } }).observe(el);

  // The choices came back, such as after "New conversation": whatever was scrolled before them is gone.
  if (typeof MutationObserver === 'function') new MutationObserver(l => { if (starts() && l.some(m => [...m.addedNodes].some(n => n.classList?.contains('ws-ask-empty'))) && el.scrollTop) down(); }).observe(el, { childList: true });

  return {
    show(part, end) {
      if (!on || part.offsetHeight + NEAR <= el.clientHeight) { this.wrote(); return; }
      held = part; heldEnd = end; hold();
    },
    wrote() {
      if (on && holds()) { again(); return; }
      // The person came back to the end of what was there before these words: that is the bottom, so follow again.
      if (!on && !goingUp && !selecting() && was - el.scrollTop - el.clientHeight <= NEAR && el.clientHeight) { on = true; unseen = false; paint(); }
      if (on) down(); else { if (el.scrollHeight > was) unseen = true; paint(); }      // drawn again without a new line is nothing new
      was = el.scrollHeight;
    },
    jump: go,
    start: go,
    following: () => on,
  };
}

/**
 * Puts these elements into el in this order, moving only what is out of place and leaving the
 * rest alone, so text someone has selected inside them stays selected.
 */
export function keepNodes(el, nodes) {
  const keep = new Set(nodes);
  for (const c of [...el.childNodes]) if (!keep.has(c) && !(c.classList && c.classList.contains('follow-holder'))) c.remove();
  let at = el.firstChild;
  for (const n of nodes) { if (at === n) at = at.nextSibling; else el.insertBefore(n, at); }
}
