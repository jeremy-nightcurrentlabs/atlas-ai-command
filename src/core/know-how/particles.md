Snow, rain and sparks at a calm, steady speed
Rules that are often broken:
- Speeds are pixels a SECOND, multiplied by the time that passed (see how_to "game-loop"). Snow moved by a fixed amount each frame races on a fast screen.
- Snow is slow: a flake takes 5 to 10 seconds to cross the picture. Rain takes about 1 second.
- Make a fixed number once and send each one back to the top when it leaves. Adding new ones every frame slows the page to a halt.
- Spread the first ones over the whole picture, or they all arrive in one row.

```js
const flakes = [];
function newFlake(W, H, anywhere) {
  const size = 1 + Math.random() * 2.5;
  return { x: Math.random() * W, y: anywhere ? Math.random() * H : -size, size, fall: 30 + size * 14, sway: Math.random() * 6.28 };
}
function makeSnow(count, W, H) { flakes.length = 0; for (let i = 0; i < count; i++) flakes.push(newFlake(W, H, true)); }
function updateSnow(dt, W, H) {                // dt: seconds since the last update
  for (const f of flakes) {
    f.sway += dt;
    f.y += f.fall * dt;                        // 44 to 80 pixels a second: bigger flakes are nearer and faster
    f.x += Math.sin(f.sway) * 12 * dt;
    if (f.y > H + f.size) Object.assign(f, newFlake(W, H, false));
  }
}
function drawSnow(g) {
  g.fillStyle = 'rgba(255, 255, 255, 0.85)';
  for (const f of flakes) { g.beginPath(); g.arc(f.x, f.y, f.size, 0, 6.28); g.fill(); }
}

// Sparks that fly apart and fade: these are made on an event and removed when their time is up.
const sparks = [];
function burst(x, y, count = 30) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * 6.28, speed = 60 + Math.random() * 180;
    sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, left: 0.6 + Math.random() * 0.6 });
  }
  if (sparks.length > 600) sparks.splice(0, sparks.length - 600);
}
function updateSparks(dt) {
  for (let i = sparks.length - 1; i >= 0; i--) {             // backwards, because some are removed
    const s = sparks[i];
    s.left -= dt; s.vy += 300 * dt; s.x += s.vx * dt; s.y += s.vy * dt;
    if (s.left <= 0) sparks.splice(i, 1);
  }
}
```

Using it: `makeSnow(150, W, H)` once, then `updateSnow(dt, W, H)` in update and `drawSnow(g)` last in draw. 100 to 200 flakes are enough for 800 x 450.
