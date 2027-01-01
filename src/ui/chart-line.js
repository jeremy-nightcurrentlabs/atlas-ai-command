// A small line chart of one thing over time, such as the price of a stock: round numbers at the side, days below, the value under
// the pointer or the arrow keys, and the same numbers as a table for whoever cannot see the line.
import { h, s, swap } from './util.js';
import { locale } from './words.js';

const TALL = 168, TOP = 12, FOOT = 24, DAY = 86_400_000;
const at = day => Date.parse(day + 'T12:00:00Z');
const date = (day, long = false) => new Date(at(day)).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC', ...(long ? { year: 'numeric' } : {}) });

/** Round numbers that hold everything from low to high: three to five of them. */
export function ticks(low, high) {
  const wide = high > low ? high - low : Math.abs(high) * 0.02 || 1, rough = wide / 3, unit = 10 ** Math.floor(Math.log10(rough)), step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n >= rough);
  const first = Math.floor(low / step), last = Math.max(first + 1, Math.ceil(high / step));
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

/**
 * points: [{ day: '2026-12-24', value }], the oldest first and at least two. name: what the line shows, in words.
 * say(value): the value as it is read. side(value): the same, short, for the numbers at the side.
 */
export function lineChart({ points, name, say, side = say }) {
  const plot = h('div', { class: 'lc-plot' }), tip = h('div', { class: 'lc-tip', hidden: true }), read = h('span', { class: 'sr-only', role: 'status' });
  const low = points.reduce((a, b) => (b.value < a.value ? b : a)), high = points.reduce((a, b) => (b.value > a.value ? b : a)), last = points.at(-1);
  const box = h('div', { class: 'lc-box', role: 'group', tabindex: 0, 'aria-label': `${name}. From ${date(points[0].day, true)} to ${date(last.day, true)}. Lowest ${say(low.value)}, highest ${say(high.value)}, last ${say(last.value)}.` }, plot, tip);
  const table = h('details', { class: 'lc-table' }, h('summary', { text: 'Show the numbers' }),
    h('div', { class: 'lc-scroll', tabindex: 0, role: 'region', 'aria-label': name }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Day' }), h('th', { scope: 'col', text: 'Value' }))),
      h('tbody', {}, points.toReversed().map(x => h('tr', {}, h('td', { text: date(x.day, true) }), h('td', { text: say(x.value) })))))));
  const el = h('div', { class: 'lc' }, box, read, table);
  let now = -1, mark = null, place = null, wide = 0;

  function draw() {
    const w = Math.round(box.clientWidth); if (!w || w === wide) return; wide = w;
    const marks = ticks(low.value, high.value), t0 = at(points[0].day), t1 = at(last.day);
    const text = (x, y, words, anchor) => s('text', { x, y, 'text-anchor': anchor, class: 'lc-word' }, words);
    // The widest number at the side decides how much room it gets.
    const labels = marks.map(v => text(0, 0, side(v), 'end')), rule = s('svg', { width: w, height: TALL }, ...labels); swap(plot, rule);
    const left = Math.ceil(Math.max(...labels.map(x => x.getComputedTextLength()))) + 10, right = w - 8, bottom = TALL - FOOT;
    const X = day => left + (at(day) - t0) / (t1 - t0 || 1) * (right - left), Y = v => bottom - (v - marks[0]) / (marks.at(-1) - marks[0]) * (bottom - TOP);
    // As many days below as fit beside each other, spread evenly over the time, each only once.
    const n = Math.max(2, Math.min(4, Math.floor((right - left) / 90), Math.round((t1 - t0) / DAY) + 1)), days = Array.from({ length: n }, (_, i) => new Date(t0 + Math.round((t1 - t0) / DAY * i / (n - 1)) * DAY).toISOString().slice(0, 10));
    const path = points.map((x, i) => `${i ? 'L' : 'M'}${X(x.day).toFixed(1)} ${Y(x.value).toFixed(1)}`).join('');
    const cross = s('line', { class: 'lc-cross', y1: TOP, y2: bottom, x1: 0, x2: 0 }), dot = s('circle', { class: 'lc-dot', r: 4, cx: X(last.day), cy: Y(last.value) }); cross.style.display = 'none';
    swap(plot, s('svg', { width: w, height: TALL, 'aria-hidden': 'true' },
      ...marks.flatMap(v => [s('line', { class: 'lc-grid', x1: left, x2: right, y1: Y(v), y2: Y(v) }), text(left - 8, Y(v) + 4, side(v), 'end')]),
      ...days.map((d, i) => text(X(d), TALL - 5, date(d), i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle')),
      s('path', { class: 'lc-line', d: path }), cross, dot));
    place = { X, Y, w }; mark = { cross, dot }; if (now >= 0) show(now);
  }
  function show(i, aloud = false) {
    now = i; const x = points[i] ?? last, cx = place.X(x.day); mark.dot.setAttribute('cx', cx); mark.dot.setAttribute('cy', place.Y(x.value));
    mark.cross.style.display = i < 0 ? 'none' : ''; tip.hidden = i < 0; if (i < 0) return;
    mark.cross.setAttribute('x1', cx); mark.cross.setAttribute('x2', cx);
    swap(tip, h('strong', { text: say(x.value) }), h('span', { text: date(x.day, true) }));
    tip.style.left = `${Math.max(0, Math.min(place.w - tip.offsetWidth, cx - tip.offsetWidth / 2))}px`;
    tip.style.top = place.Y(x.value) < tip.offsetHeight + 12 ? `${Math.min(place.Y(x.value) + 12, TALL - tip.offsetHeight)}px` : `${place.Y(x.value) - tip.offsetHeight - 12}px`;
    if (aloud) read.textContent = `${date(x.day, true)}: ${say(x.value)}`;
  }
  const point = e => { if (!place) return; const px = e.clientX - box.getBoundingClientRect().left; let best = 0; for (const [i, x] of points.entries()) if (Math.abs(place.X(x.day) - px) < Math.abs(place.X(points[best].day) - px)) best = i; show(best); };
  box.addEventListener('pointermove', point); box.addEventListener('pointerdown', point);
  box.addEventListener('pointerleave', () => { if (place && document.activeElement !== box) show(-1); });
  box.addEventListener('blur', () => { if (place) show(-1); });
  box.addEventListener('keydown', e => {
    const from = now < 0 ? points.length : now, to = { ArrowLeft: from - 1, ArrowRight: now < 0 ? points.length - 1 : from + 1, Home: 0, End: points.length - 1 }[e.key];
    if (to === undefined || !place) return; e.preventDefault(); show(Math.max(0, Math.min(points.length - 1, to)), true);
  });
  new ResizeObserver(draw).observe(box);
  return el;
}
