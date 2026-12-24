Keep scores and settings in the browser
Rules that are often broken:
- localStorage keeps text only: turn things into text with JSON.stringify and back with JSON.parse.
- Reading and writing can fail (private window, full, switched off). Without try and catch the whole page then stops.
- What was saved by an older version may lack new fields: lay it over the starting values.
- Save when something changes, not on every frame. Never save passwords here.

```js
const SAVE_KEY = 'my-page-v1';                 // one name for this page
function loadSaved(start) {                    // start: the values of a first visit
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...start, ...saved } : { ...start };
  } catch { return { ...start }; }
}
function save(state) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); return true; } catch { return false; }
}
function forget() { try { localStorage.removeItem(SAVE_KEY); } catch {} }
```

Using it:

```js
const state = loadSaved({ best: 0, sound: true });
function gameOver(score) { if (score > state.best) { state.best = score; save(state); } }
```

To check it: change something, load the page again, and see that it is still there.
