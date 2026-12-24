Draw a scene and place things exactly on it, such as lights along a roof
Rules that are often broken:
- x grows to the right, y grows DOWN. The top left corner is 0, 0.
- Keep each shape as numbers in one place and use the same numbers for drawing it and for placing things on it. Lights whose positions were guessed apart from the house end up beside it.
- Work in one fixed size (here 800 x 450). SVG scales by `viewBox`; for canvas see how_to "game-loop".
- Draw from back to front: sky, ground, house, lights, snow.

```js
// The house: the wall's top left corner and size, and how high the roof rises above the wall.
const house = { x: 250, y: 250, w: 300, h: 170, roof: 110, over: 20 };
// The roof line from left to right: left edge, top, right edge.
const roofLine = [[house.x - house.over, house.y], [house.x + house.w / 2, house.y - house.roof], [house.x + house.w + house.over, house.y]];

/** n points spread evenly along a line through the given corners, ends included. For lights, fence posts, windows. */
function pointsAlong(corners, n) {
  const lengths = corners.slice(1).map((p, i) => Math.hypot(p[0] - corners[i][0], p[1] - corners[i][1]));
  const total = lengths.reduce((a, b) => a + b, 0), out = [];
  for (let k = 0; k < n; k++) {
    let d = n === 1 ? total / 2 : total * k / (n - 1), i = 0;
    while (i < lengths.length - 1 && d > lengths[i]) d -= lengths[i++];
    const t = lengths[i] ? Math.min(1, d / lengths[i]) : 0, a = corners[i], b = corners[i + 1];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}
const lights = pointsAlong(roofLine, 15);      // [[x, y], ...] exactly on the roof

// On a canvas (g is canvas.getContext('2d')):
const COLORS = ['#ff4040', '#40d060', '#40a0ff', '#ffd040'];
function drawHouse(g) {
  g.fillStyle = '#7a4b2a'; g.fillRect(house.x, house.y, house.w, house.h);
  g.fillStyle = '#8b1e1e'; g.beginPath(); g.moveTo(...roofLine[0]); g.lineTo(...roofLine[1]); g.lineTo(...roofLine[2]); g.closePath(); g.fill();
}
function drawLights(g, isOn) {                 // isOn(i): whether light i shines now
  lights.forEach(([x, y], i) => {
    g.fillStyle = isOn(i) ? COLORS[i % COLORS.length] : '#3a3a3a';
    g.beginPath(); g.arc(x, y + 6, 5, 0, Math.PI * 2); g.fill();      // 6 below the line: it hangs from the roof
  });
}

// The same in SVG. In the page: <svg id="scene" viewBox="0 0 800 450" style="width:100%;height:auto"></svg>
function svgAdd(parent, tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);   // createElement would show nothing
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  parent.appendChild(el); return el;
}
function svgScene(svg) {
  svgAdd(svg, 'rect', { x: house.x, y: house.y, width: house.w, height: house.h, fill: '#7a4b2a' });
  svgAdd(svg, 'polygon', { points: roofLine.map(p => p.join(',')).join(' '), fill: '#8b1e1e' });
  return lights.map(([x, y]) => svgAdd(svg, 'circle', { cx: x, cy: y + 6, r: 5, fill: '#3a3a3a' }));
}
// const bulbs = svgScene(document.getElementById('scene')); bulbs[0].setAttribute('fill', COLORS[0]);
```

A window or door inside the wall: `house.x + house.w * 0.2` and the like, never a free number.
A light that is "on" must look different from one that is off: another color, and a glow if you like (`g.shadowBlur = 12; g.shadowColor = color`, set back to 0 afterwards).
