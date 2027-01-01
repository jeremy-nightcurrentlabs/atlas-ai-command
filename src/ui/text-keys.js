// In the desktop app, Ctrl (Cmd on a Mac) with plus, minus and 0 goes through the five text sizes of Atlas. A browser has a zoom of its own
// on these keys, and it goes further, so there they are left alone.
const SIZES = ['smaller', 'small', 'normal', 'large', 'larger'];

/** True in the window of the desktop app. */
export const inApp = () => /\bElectron\//.test(navigator.userAgent);

/** The size that a key leads to from this one, or null when it is not one of these keys. */
export function sizeFor(now, e) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') return e.shiftKey ? null : 'normal';
  const step = e.key === '+' || e.key === '=' ? 1 : e.key === '-' || e.key === '_' ? -1 : 0;
  return step ? SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(now) + step))] : null;
}

export function textKeys() {
  if (!inApp()) return;
  window.addEventListener('keydown', e => {
    const now = window.atlasLook.size(), to = e.defaultPrevented ? null : sizeFor(now, e);
    if (!to) return;
    e.preventDefault();
    if (to !== now) window.atlasLook.setSize(to);
  });
}
