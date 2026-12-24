A game or animation loop, equally fast on every screen
Rules that are often broken:
- Screens redraw 60, 120 or 144 times a second. Moving "3 pixels a frame" is 2.4 times too fast on a 144 Hz screen. Give every speed in pixels a second and multiply by the time that passed.
- Use requestAnimationFrame, never setInterval, for drawing.
- After the tab was hidden, the first frame reports a long time. Cap it, or everything jumps.
- Draw in a fixed game size (here 800 x 450) and let the canvas scale. Then positions are right on every screen.

```js
const W = 800, H = 450;                        // the size the game thinks in
const canvas = document.getElementById('game'), g = canvas.getContext('2d');
function fit() {                               // as large as the window allows, sharp, never stretched
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H), sharp = window.devicePixelRatio || 1;
  canvas.style.width = W * scale + 'px'; canvas.style.height = H * scale + 'px';
  canvas.width = Math.round(W * scale * sharp); canvas.height = Math.round(H * scale * sharp);
  g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);   // from here on, draw in 0..W and 0..H
}
window.addEventListener('resize', fit); fit();

const STEP = 1 / 60;                           // the game always moves in steps of 1/60 second
let last = null, owed = 0, paused = false;
function frame(now) {                          // now: milliseconds, handed over by the browser
  requestAnimationFrame(frame);
  const passed = last === null ? 0 : Math.min((now - last) / 1000, 0.25);
  last = now;
  if (paused) return;
  owed += passed;
  while (owed >= STEP) { update(STEP); owed -= STEP; }
  draw();
}
requestAnimationFrame(frame);

// Example. Speeds are pixels a second.
const ball = { x: 100, y: 100, vx: 240, vy: 0 };
function update(dt) {                          // dt: seconds
  ball.x += ball.vx * dt; ball.y += ball.vy * dt;
  if (ball.x > W) ball.x -= W;
}
function draw() {
  g.clearRect(0, 0, W, H);
  g.fillStyle = 'tomato'; g.beginPath(); g.arc(ball.x, ball.y, 12, 0, Math.PI * 2); g.fill();
}
```

In the page: `<canvas id="game"></canvas>` with CSS `html, body { margin: 0; height: 100%; overflow: hidden; background: #111 } canvas { display: block; margin: auto }`.
A simple animation without physics may skip the steps: call `update(passed)` once a frame.
For keys and touch read how_to "controls"; for things that hit each other, "collisions".
