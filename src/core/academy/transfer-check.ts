import { createHash } from 'node:crypto';
import type { Topic } from './goals.ts';

type Draw = (min: number, max: number) => number;

// The code is question text only. Compute keys separately, without an interpreter.
function trace(scene: string, code: string, observe: string, expected: [number, number, number, number]) {
  return {
    prompt: `${scene}\n\n${code}\n\n${observe} Return only {"answers":[...]} with four integers in that order.`,
    expected,
  };
}

function layout(draw: Draw) {
  const pad = draw(10, 28), rail = draw(120, 219), gap = draw(8, 24);
  const weight = draw(2, 3), unit = 2 * draw(70, 140), inset = draw(6, 20);
  const content = rail + 2 * gap + (1 + weight) * unit;
  const panel = weight * unit, preview = panel - 2 * inset;
  return trace(
    'Trace this CSS editor grid with no margins, borders or scrollbars. Only the shown CSS applies to these block elements.',
    `<div class="editor"><aside></aside><div></div><article><div class="preview"></div></article></div>
<style>
.editor { display:grid; box-sizing:border-box; width:${content + 2 * pad}px; padding:${pad}px;
  gap:${gap}px; grid-template-columns:${rail}px 1fr ${weight}fr }
article { padding:${inset}px }
.preview { width:100%; aspect-ratio:2 / 1 }
</style>`,
    'Give the editor content width, article border-box width, preview width and preview height in CSS px.',
    [content, panel, preview, preview / 2],
  );
}

function form(draw: Draw) {
  const min = draw(1, 8), step = draw(3, 10), value = min + step * draw(2, 9);
  const add = draw(2, 7), extra = draw(1, 5 * step), remove = draw(1, 3), price = draw(3, 19);
  const ordered = value + add * step, packed = ordered + Math.ceil(extra / step) * step;
  const final = packed - remove * step;
  return trace(
    'Trace an HTML bulk order. On a step mismatch, stepUp() rounds up to the next valid value.',
    `<form><input type="number" name="qty" min="${min}" step="${step}" value="${value}"></form>
<script>
const q = document.forms[0].elements.qty;
q.stepUp(${add});
const ordered = q.valueAsNumber;
q.valueAsNumber += ${extra};
if (q.validity.stepMismatch) q.stepUp();
const packed = q.valueAsNumber;
q.stepDown(${remove});
const total = q.valueAsNumber * ${price};
</script>`,
    'Give ordered, packed, the final input value and total.',
    [ordered, packed, final, final * price],
  );
}

function navigation(draw: Draw) {
  const start = draw(10, 99), skip = draw(2, 18), next = draw(6, 18), adjust = draw(1, next - 1), branch = draw(20, 39);
  const first = start + skip, second = first + next;
  return trace(
    'Trace this reader on an HTTPS page. Each button updates the current page number in browser history.',
    `<nav>
<button onclick="turn(${skip})">Skip</button>
<button onclick="turn(${next})">Next</button>
<button onclick="turn(-${adjust}, true)">Adjust</button>
<button onclick="turn(${branch})">Chapter</button>
</nav>
<script>
history.replaceState({page:${start}}, "");
function turn(delta, replace = false) {
  const page = history.state.page + delta;
  history[replace ? "replaceState" : "pushState"]({page}, "", "?page=" + page);
}
</script>`,
    'Click Skip, Next and Adjust. Go Back once, wait for traversal, then click Chapter. Give history.state.page after each button click.',
    [first, second, second - adjust, first + branch],
  );
}

function accessibility(draw: Draw) {
  const start = draw(30, 120), step = draw(2, 9), jump = draw(6, 12) * step;
  const max = start + jump + draw(1, 3 * step);
  const first = start + 2 * step, second = Math.min(first + jump, max) - step;
  const third = second - jump;
  return trace(
    'Trace the focused seek slider. Each key fires one keydown.',
    `<div role="slider" tabindex="0" aria-label="Seconds" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${start}"></div>
<script>
const bar = document.querySelector('[role=slider]');
const moves = {ArrowRight:${step}, ArrowLeft:-${step}, PageUp:${jump}, PageDown:-${jump}};
bar.onkeydown = e => {
  if (!(e.key in moves)) return;
  e.preventDefault();
  const n = Number(bar.getAttribute("aria-valuenow")) + moves[e.key];
  bar.setAttribute("aria-valuenow", Math.max(0, Math.min(${max}, n)));
};
</script>`,
    'Give aria-valuenow after each successive group (ArrowRight twice), (PageUp then ArrowLeft), (PageDown), (ArrowLeft twice).',
    [first, second, third, third - 2 * step],
  );
}

function updates(draw: Draw) {
  const lo = draw(5, 65), hi = lo + draw(80, 240), a = draw(3, 8), b = draw(2, 6);
  const left = lo + Math.floor((hi - lo) / a), right = hi - Math.floor((hi - left) / a);
  const next = left + Math.floor((right - left) / b);
  return trace(
    'Trace a React chart zoom. Both setters run in one click. Wait for each click to commit.',
    `function useRange() {
  const [range, setRange] = useState({lo:${lo}, hi:${hi}});
  function narrow(d: number) {
    setRange(r => ({...r, lo: r.lo + Math.floor((r.hi - r.lo) / d)}));
    setRange(r => ({...r, hi: r.hi - Math.floor((r.hi - r.lo) / d)}));
  }
  return {...range, narrow};
}`,
    `Click narrow(${a}) then narrow(${b}). Give lo then hi after each click.`,
    [left, right, next, right - Math.floor((right - next) / b)],
  );
}

function asynchronous(draw: Draw) {
  const quota = draw(100, 240), a = draw(24, 45), b = draw(12, 32);
  const usedA = a - draw(1, 12), usedB = b - draw(1, 10);
  const first = quota - a;
  return trace(
    'Trace a React upload quota. Each upload reserves space until its promise reports actual usage. Wait for commits after every event.',
    `function useQuota() {
  const [left, setLeft] = useState(${quota});
  async function upload(estimate: number, result: Promise<number>) {
    setLeft(n => n - estimate);
    const used = await result;
    setLeft(n => n + estimate - used);
  }
  return {left, upload};
}`,
    `Start upload(${a}, A), start upload(${b}, B), resolve B with ${usedB}, then resolve A with ${usedA}. Give left after each event.`,
    [first, first - b, first - usedB, quota - usedA - usedB],
  );
}

function list(draw: Draw) {
  const clips = Array.from({ length: 5 }, () => draw(12, 80));
  const fade = draw(2, 9);
  // Each join includes the clip produced by the previous one.
  const indices = draw(0, 1) ? [2, 1, 1, 0] : [1, 1, 0, 0];
  const duration = (i: number, length: number) => clips.slice(i, i + length).reduce((x, y) => x + y - fade);
  return trace(
    'Trace a React audio editor. clips holds durations in seconds. Each click merges adjacent clips with a crossfade.',
    `function useClips() {
  const [clips, setClips] = useState(${JSON.stringify(clips)});
  function join(i: number) {
    setClips(xs => xs.toSpliced(i, 2, xs[i] + xs[i + 1] - ${fade}));
  }
  return {clips, join};
}`,
    `Click join(i) at zero-based indices ${indices.join(', ')} in sequence. After each commit give the new clips[i].`,
    [duration(indices[0], 2), duration(indices[1], 3), duration(indices[2], 4), duration(0, 5)],
  );
}

function reducer(draw: Draw) {
  const width = draw(40, 120), grow = draw(5, 28), trim = draw(2, 16), extend = draw(1, 20), crop = draw(2, 18);
  const saved = width + grow, revised = saved - trim;
  return trace(
    'Trace a React canvas width with undo history. Actions in each group are dispatched left to right.',
    `type Action = number | "undo" | "double";
function resize(stack: number[], action: Action) {
  if (action === "undo") return stack.length > 1 ? stack.slice(0, -1) : stack;
  const w = stack.at(-1)!;
  return [...stack, action === "double" ? 2 * w : w + action];
}
function useCanvas() {
  const [stack, dispatch] = useReducer(resize, [${width}]);
  return {width: stack.at(-1), dispatch};
}`,
    `Give width after each successive group [${grow}], ["double", ${extend}], ["undo", "undo", -${trim}], ["double", -${crop}].`,
    [saved, 2 * saved + extend, revised, 2 * revised - crop],
  );
}

function validation(draw: Draw) {
  const start = draw(30, 95), seq = draw(10, 80);
  const a = draw(3, 19), b = draw(2, 21), c = draw(5, 21), d = draw(3, 16);
  const first = start + a, second = first - b, third = second + c;
  const events = [
    [seq, a], [seq, -a], [seq + 1, String(b)], [seq + 1, -b],
    [seq + 3, d], [seq + 2, -start - 30], [seq + 2, c], [seq + 3, -d],
  ];
  return trace(
    'Trace one Node.js Express stock import. Each event contains a sequence number and a signed change.',
    `function importStock(req, res) {
  let next = ${seq}, stock = ${start};
  const accepted = [];
  for (const [id, delta] of req.body) {
    if (id !== next || !Number.isSafeInteger(delta) || stock + delta < 0) continue;
    next++;
    stock += delta;
    accepted.push(stock);
  }
  res.json(accepted);
}
const body = ${JSON.stringify(events)};`,
    'With req.body set to body, give the balances in the response array.',
    [first, second, third, third - d],
  );
}

function retry(draw: Draw) {
  const ttl = draw(15, 50), cost = draw(2, 15), wait = draw(2, 12);
  const hit = draw(2, ttl - 1), last = draw(5, 60);
  const first = 2 * cost + wait, third = first + ttl + 3 * cost + 3 * wait;
  return trace(
    'Trace a Node.js cache refresh with a simulated clock in ms. Attempts consume the listed statuses in order. All other overhead is zero.',
    `const statuses = [503, 200, 503, 503, 200, 200];
let now = 0, expires = 0;
async function refresh() {
  if (now < expires) return;
  let delay = ${wait};
  for (;;) {
    now += ${cost};
    if (statuses.shift() === 200) break;
    now += delay;
    delay *= 2;
  }
  expires = now + ${ttl};
}
for (const gap of [0, ${hit}, ${ttl - hit}, ${last}]) {
  now += gap;
  await refresh();
  console.log(now);
}`,
    'Give the logged completion times.',
    [first, first + hit, third, third + last + (last >= ttl ? cost : 0)],
  );
}

function workers(draw: Draw) {
  const jobs = Array.from({ length: 4 }, () => [draw(2, 30), draw(2, 30)]);
  let parsed = 0, written = 0;
  function finish([read, write]: number[]) {
    parsed += read;
    written = Math.max(parsed, written) + write;
    return written;
  }
  return trace(
    'Trace a Node.js import starting at t=0. parse(ms) and write(ms) run on separate workers. Each starts when called and resolves exactly ms later. Ignore overhead.',
    `const jobs = ${JSON.stringify(jobs)};
let parsed = Promise.resolve();
let written = Promise.resolve();
for (const [p, w] of jobs) {
  parsed = parsed.then(() => parse(p));
  written = Promise.all([parsed, written]).then(() => write(w));
}
await written;`,
    'Give the four write completion timestamps in ms, in job order.',
    [finish(jobs[0]), finish(jobs[1]), finish(jobs[2]), finish(jobs[3])],
  );
}

function pagination(draw: Draw) {
  const cap = draw(30, 96), min = Math.floor(cap / 3) + 1;
  // At most two files fit, so eight files guarantee at least four pages.
  const sizes = Array.from({ length: 8 }, () => draw(min, 2 * min));
  let cursor = 0, sent = 0;
  function download() {
    const size = sizes[cursor++];
    sent += size;
    if (size + sizes[cursor] <= cap) sent += sizes[cursor++];
    return sent;
  }
  return trace(
    'Trace a Node.js Express download API. Files are indivisible. The cursor is the next zero-based file index.',
    `const sizes = ${JSON.stringify(sizes)};
function page(req, res) {
  let i = Number(req.query.cursor), bytes = 0;
  while (i < sizes.length && bytes + sizes[i] <= ${cap}) {
    bytes += sizes[i++];
  }
  res.json({bytes, next:i});
}`,
    'Start at cursor 0 and pass each next as the following cursor. Give cumulative bytes received after each of the first four pages.',
    [download(), download(), download(), download()],
  );
}

function pages(draw: Draw) {
  const samples = Array.from({ length: 9 }, () => draw(2, 65));
  const bad = draw(2, 6), offset = draw(2, 4);
  const rows = samples.map((n, i) => `(${i},${n},${Number(i !== bad)})`);
  const [a, b, c, d, e, f] = samples.filter((_, i) => i !== bad).slice(offset - 2);
  return trace(
    'Trace a page of rolling traffic totals in SQLite.',
    `WITH traffic(hour, hits, valid) AS (VALUES ${rows.join(',')})
SELECT SUM(hits) OVER (ORDER BY hour ROWS BETWEEN 2 PRECEDING AND CURRENT ROW)
FROM traffic WHERE valid = 1 ORDER BY hour LIMIT 4 OFFSET ${offset};`,
    'Give the four returned totals in row order.',
    [a + b + c, b + c + d, c + d + e, d + e + f],
  );
}

function updatesSQL(draw: Draw) {
  const ready = draw(80, 230), held = draw(12, 75), take = draw(2, 6), release = draw(2, 5);
  const move = Math.floor(ready / take), pending = held + move, back = Math.floor(pending / release);
  return trace(
    'Trace a SQLite job queue. Run both updates on the same row.',
    `CREATE TABLE jobs(ready INTEGER, held INTEGER);
INSERT INTO jobs VALUES (${ready}, ${held});
UPDATE jobs SET ready=ready-ready/${take}, held=held+ready/${take} RETURNING ready, held;
UPDATE jobs SET ready=ready+held/${release}, held=held-held/${release} RETURNING ready, held;`,
    'Give ready then held from each RETURNING in statement order.',
    [ready - move, pending, ready - move + back, pending - back],
  );
}

function groups(draw: Draw) {
  const threshold = draw(10, 26), cap = draw(4, 12), rate = draw(3, 16);
  const a = draw(8, 32), b = draw(4, 30), c = draw(2, 20), d = draw(4, 28), e = draw(2, 18);
  const units = [a + d, threshold + b, c + e].filter(n => n >= threshold);
  const total = units.reduce((sum, n) => sum + n, 0);
  const boxes = units.reduce((sum, n) => sum + Math.ceil(n / cap), 0);
  return trace(
    'Trace a SQLite packing report. Each qualifying store gets separate cartons.',
    `WITH orders(store, qty) AS (VALUES (1,${a}),(2,${b}),(3,${c}),(1,${d}),(2,${threshold}),(3,${e}),(4,${threshold - 1})),
loads AS (SELECT store, SUM(qty) AS n FROM orders GROUP BY store HAVING SUM(qty) >= ${threshold}),
packed AS (SELECT SUM(n) AS units, SUM((n+${cap - 1})/${cap}) AS boxes FROM loads)
SELECT units, boxes, boxes*${cap}-units, boxes*${rate}+units FROM packed;`,
    'Give units, boxes, empty slots and shipping cost from the result row.',
    [total, boxes, boxes * cap - total, boxes * rate + total],
  );
}

function joins(draw: Draw) {
  const a = draw(2, 8), b = draw(2, 9), c = draw(1, 6);
  const x = draw(12, 38), y = draw(10, 30), discount = draw(2, 9), rate = draw(5, 20);
  const gross = (a + c) * x + b * y, net = gross - (a + c) * discount, tax = Math.floor(net * rate / 100);
  return trace(
    'Trace a SQLite receipt with per-unit rebates and integer cents.',
    `WITH lines(sku,qty) AS (VALUES (1,${a}),(2,${b}),(1,${c})),
prices(sku,price) AS (VALUES (1,${x}),(2,${y}),(3,50)),
rebates(sku,off) AS (VALUES (1,${discount}),(3,5)),
bill AS (
  SELECT SUM(qty*price) AS gross, SUM(qty*(price-COALESCE(off,0))) AS net
  FROM lines JOIN prices USING(sku) LEFT JOIN rebates USING(sku)
)
SELECT gross, net, net*${rate}/100, net+net*${rate}/100 FROM bill;`,
    'Give gross, net, tax and final charge from the result row.',
    [gross, net, tax, net + tax],
  );
}

const families = {
  design: [layout, form, navigation, accessibility],
  react: [updates, asynchronous, list, reducer],
  node: [validation, retry, workers, pagination],
  data: [pages, updatesSQL, groups, joins],
};

export function transferCheck(topic: Exclude<Topic, 'ai'>, seed: number, variant: number): { prompt: string; expected: number[] } {
  const make = families[topic][variant];
  if (!make) throw new RangeError('Expected a transfer variant from 0 to 3');
  const bytes = createHash('sha256').update(`transfer/${topic}/${variant}/${seed}`).digest();
  let i = 0;
  return make((min, max) => min + (bytes[i++] % (max - min + 1)));
}
