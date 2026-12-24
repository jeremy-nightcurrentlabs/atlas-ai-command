Keyboard, mouse and touch controls that work at once
Rules that are often broken:
- Add the listeners when the page loads, on `window`. Not inside a start function, and not on the canvas (a canvas does not get key presses).
- A key must do its job whatever else is running. Do not make keys depend on music or a game having been started.
- A held key reports again and again: keep a set of held keys for moving, and act once for single presses.
- Arrow keys and Space scroll the page unless you call preventDefault.
- `e.code` names the key's place ("KeyA", "Digit1", "Numpad1", "ArrowLeft", "Space"); `e.key` gives the letter typed.
- For fingers use pointer events (they also cover the mouse) and CSS `touch-action: none` on what is touched.

```js
const held = new Set();                        // the keys that are down right now
let onPress = code => {};                      // called once for each press
const SCROLLS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
window.addEventListener('keydown', e => {
  if (SCROLLS.includes(e.code)) e.preventDefault();
  if (e.repeat || held.has(e.code)) return;
  held.add(e.code); onPress(e.code);
});
window.addEventListener('keyup', e => held.delete(e.code));
window.addEventListener('blur', () => held.clear());      // else a key hangs when the window loses focus

/** A button on the screen that acts like a key, for finger and mouse. */
function actsAsKey(button, code) {
  button.addEventListener('pointerdown', e => { e.preventDefault(); if (!held.has(code)) { held.add(code); onPress(code); } });
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) button.addEventListener(name, () => held.delete(code));
}
/** -1, 0 or 1 from two opposite keys, for use in update(dt): x += axis('ArrowLeft', 'ArrowRight') * speed * dt */
const axis = (minus, plus) => (held.has(plus) ? 1 : 0) - (held.has(minus) ? 1 : 0);
/** The digit of a number key, top row or number pad, or null. */
const digitOf = code => { const m = /^(?:Digit|Numpad)(\d)$/.exec(code); return m ? Number(m[1]) : null; };
/** Where a pointer is, in the game's own size (W x H), however the canvas is scaled. */
function pointIn(canvas, e, W, H) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
}
```

Using it:

```js
onPress = code => {
  const n = digitOf(code);
  if (n >= 1 && n <= 5) choosePattern(n);      // keys 1 to 5, at any time
  if (code === 'Space') jump();
};
actsAsKey(document.getElementById('left'), 'ArrowLeft');
```

Show the keys on the page in one short line, so the person knows them.
