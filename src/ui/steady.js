// Screens draw themselves again with every piece of news. A part that the person is using right now waits with that: otherwise a
// press that began on the old button never arrives, and text that was marked to be copied is no longer marked.
const LONGEST = 60_000;          // marked text holds back the news this long at most

/** Returns inUse(part). again() is called when a press is over, to draw what waited. */
export function steady(root, again) {
  let pressed = null, markedAt = 0;
  const over = () => { if (pressed) setTimeout(() => { pressed = null; again(); }); };      // after the click that belongs to it
  root.addEventListener('pointerdown', e => { pressed = e.target; });
  root.addEventListener('keydown', e => { if (e.key === ' ') pressed = e.target; });
  for (const name of ['pointerup', 'pointercancel', 'keyup', 'blur']) window.addEventListener(name, over);
  document.addEventListener('selectionchange', () => { markedAt = Date.now(); });
  return part => {
    if (pressed && part.contains(pressed)) return true;
    const marked = getSelection();
    return !!marked && !marked.isCollapsed && Date.now() - markedAt < LONGEST && marked.getRangeAt(0).intersectsNode(part);
  };
}
