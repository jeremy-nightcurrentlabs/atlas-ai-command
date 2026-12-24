Do two things touch, and bouncing off walls and blocks
Rules that are often broken:
- Say where x, y is. Here a rectangle has x, y at its top left corner with w, h; a circle has x, y at its centre with r.
- After a hit, push the thing out of what it hit. If you only turn the speed around, it sticks and shakes.
- Turn the speed with Math.abs, toward the free side. Flipping the sign can flip it back on the next frame.
- A fast thing can jump over a thin one between two frames: use fixed small steps (how_to "game-loop") and keep speed times step below the thickness.
- When removing things that were hit, go through the list backwards or use filter.

```js
const rectsTouch = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const circlesTouch = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < (a.r + b.r) ** 2;
function circleTouchesRect(c, r) {
  const nx = Math.max(r.x, Math.min(c.x, r.x + r.w)), ny = Math.max(r.y, Math.min(c.y, r.y + r.h));   // the rectangle's nearest point
  return (c.x - nx) ** 2 + (c.y - ny) ** 2 < c.r ** 2;
}
const pointInRect = (px, py, r) => px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;

/** A ball { x, y, r, vx, vy } inside a field W x H: keeps it in and turns it around. Says which wall it hit, or null. */
function bounceInField(ball, W, H) {
  let hit = null;
  if (ball.x < ball.r) { ball.x = ball.r; ball.vx = Math.abs(ball.vx); hit = 'left'; }
  if (ball.x > W - ball.r) { ball.x = W - ball.r; ball.vx = -Math.abs(ball.vx); hit = 'right'; }
  if (ball.y < ball.r) { ball.y = ball.r; ball.vy = Math.abs(ball.vy); hit = 'top'; }
  if (ball.y > H - ball.r) { ball.y = H - ball.r; ball.vy = -Math.abs(ball.vy); hit = 'bottom'; }
  return hit;
}
/** A ball against a block or bat: pushes it out on the nearest side and turns it around. Says the side, or null. */
function bounceOffRect(ball, r) {
  if (!circleTouchesRect(ball, r)) return null;
  const left = ball.x + ball.r - r.x, right = r.x + r.w - (ball.x - ball.r), top = ball.y + ball.r - r.y, bottom = r.y + r.h - (ball.y - ball.r);
  const least = Math.min(left, right, top, bottom);
  if (least === left) { ball.x -= left; ball.vx = -Math.abs(ball.vx); return 'left'; }
  if (least === right) { ball.x += right; ball.vx = Math.abs(ball.vx); return 'right'; }
  if (least === top) { ball.y -= top; ball.vy = -Math.abs(ball.vy); return 'top'; }
  ball.y += bottom; ball.vy = Math.abs(ball.vy); return 'bottom';
}
```

Using it, in update(dt):

```js
ball.x += ball.vx * dt; ball.y += ball.vy * dt;
if (bounceInField(ball, W, H) === 'bottom') lives--;
bounceOffRect(ball, bat);
blocks = blocks.filter(b => !bounceOffRect(ball, b));
```
