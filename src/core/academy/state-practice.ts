import type { Topic } from './goals.ts';

type Draw = (min: number, max: number) => number;
type Trace = [prompt: string, answers: number[]];

function splitPane(draw: Draw): Trace {
  const tree = draw(90, 160), editor = draw(180, 260), a = draw(1, 3), b = draw(1, 4);
  const share = draw(14, 44), extra = draw(8, 24), gap = draw(6, 18);
  const width = tree + editor + gap + (a + b) * share;
  const wide = width + (a + b) * extra;
  const cap = tree + a * draw(share + 1, share + extra - 1);
  const gutter = gap + (a + b) * draw(2, extra + 2);
  const open = wide + (a + b) * draw(3, 12);
  function preview(w: number, g: number, max: number) {
    const free = w - g - tree - editor;
    return w - g - Math.min(max, tree + free * a / (a + b));
  }
  return [`A file browser has one horizontal flex row with tree then editor, no padding, borders or margins. CSS pixels throughout.
.row { display:flex; width:${width}px; gap:${gap}px }
.tree { min-width:0; flex:${a} 0 ${tree}px; max-width:${cap}px }
.editor { min-width:0; flex:${b} 0 ${editor}px }
Read the editor width initially and after each successive change to these elements.
1. row.style.width = "${wide}px"
2. row.style.gap = "${gutter}px"
3. tree.style.maxWidth = "none"; row.style.width = "${open}px"`,
    [preview(width, gap, cap), preview(wide, gap, cap), preview(wide, gutter, cap), preview(open, gutter, Infinity)]];
}

function appointment(draw: Draw): Trace {
  const step = 5 * draw(1, 4), slots = draw(9, 18), start = draw(3, slots - 3), reset = draw(2, slots - 2);
  const up = draw(2, slots - start + 2), down = draw(1, start + up - 2);
  const back = draw(1, reset + 1), more = draw(2, slots - reset + 1);
  const at = draw(8, 15) * 60 + draw(0, 11) * 5;
  const first = Math.min(slots, start + up), third = Math.max(1, reset - back);
  return [`An appointment starts ${at} minutes after midnight. The HTML number input q holds its duration in minutes.
<form id="booking"><input id="q" type="number" min="${step}" max="${slots * step}" step="${step}" value="${start * step}"></form>
Run these lines in order. After each line give the end time in minutes after midnight (start + q.valueAsNumber).
q.stepUp(${up});
q.defaultValue = "${reset * step}"; q.stepDown(${down});
booking.reset(); q.stepDown(${back});
q.stepUp(${more});`,
    [first, Math.max(1, first - down), third, Math.min(slots, third + more)].map(n => at + n * step)];
}

function mapZoom(draw: Draw): Trace {
  const left = draw(10, 70), pin = draw(20, 110), start = draw(-40, 30);
  const drag = draw(11, 42), pivot = draw(45, 150), factor = draw(2, 4), shift = draw(12, 55), next = draw(35, 120);
  const first = pin + start + drag;
  const second = pivot + factor * (first - pivot);
  const third = second - shift;
  return [`Before transforms, a map starts ${left}px from the viewport left. Its child pin starts ${pin}px from the map's left edge. No scrolling.
.map { transform-origin:0 0; transform:translateX(var(--x)) scale(var(--z)) }
let x = ${start}, z = 1;
function zoom(anchor, k) { x = anchor + (x - anchor) * k; z *= k; }
function paint() {
  map.style.setProperty("--x", x + "px");
  map.style.setProperty("--z", z);
  return pin.getBoundingClientRect().left;
}
Give the four paint() results in CSS px, including negative positions.
x += ${drag}; paint();
zoom(${pivot}, ${factor}); paint();
x -= ${shift}; paint();
zoom(${next}, 2); paint();`,
    [first, second, third, next + 2 * (third - next)].map(x => left + x)];
}

function notice(draw: Draw): Trace {
  const root = 2 * draw(7, 10), font = 2 * draw(6, 10), large = font + 2 * draw(1, 4);
  const lines = draw(2, 6), extra = draw(2, 5), pad = draw(3, 10), relative = draw(0, 1);
  const initial = font * 1.5, expanded = large * 1.5;
  const details = extra * (relative ? root : font) * 1.5;
  return [`A closed .notice contains ${lines} text lines, then one .details block of ${extra} lines. Line boxes have exactly their CSS line-height. No wrapping, margins or borders.
html { font-size:${root}px }
.notice { font-size:${font}px; line-height:1.5${relative ? '' : 'em'}; padding-block:${pad}px }
.details { display:none; font-size:1rem }
.open .details { display:block }
Give the notice's outer height in px initially and after each cumulative change.
1. notice.classList.add("open")
2. notice.style.fontSize = "${large}px"
3. notice.style.paddingBlock = "0.5rem"; notice.classList.remove("open")`,
    [lines * initial + 2 * pad, lines * initial + details + 2 * pad,
      lines * expanded + extra * (relative ? root * 1.5 : expanded) + 2 * pad, lines * expanded + root]];
}

function playback(draw: Draw): Trace {
  const frames = draw(24, 60), start = draw(1, frames - 1), ms = draw(4, 10) * 10, step = draw(1, 4);
  const rate = ms + draw(1, 4) * 10, jump = step + draw(1, 3);
  const props = draw(0, 1) ? [[ms, step], [ms, step], [rate, step], [rate, jump]]
    : [[ms, step], [ms, jump], [ms, jump], [rate, jump]];
  // Equal props carry a partial tick across renders. Keep ticks off the boundaries.
  const phases = props.map(([delay, stride]) => [delay, stride, draw(2, 9) * delay + draw(delay / 2 + 1, delay - 1)]);
  let frame = start, elapsed = 0;
  const answers = phases.map(([delay, stride, duration], i) => {
    if (i && (delay !== phases[i - 1][0] || stride !== phases[i - 1][1])) elapsed = 0;
    elapsed += duration;
    frame = (frame + Math.floor(elapsed / delay) * stride) % frames;
    elapsed %= delay;
    return frame;
  });
  return [`A React video preview renders the current frame.
const [frame, setFrame] = useState(${start});
useEffect(() => {
  const id = setInterval(() => setFrame(f => (f + step) % ${frames}), ms);
  return () => clearInterval(id);
}, [ms, step]);
Phases [ms, step, duration in ms] are ${JSON.stringify(phases)}.
Mount at time 0. At each later phase boundary the same instance re-renders with the next props. Effects and commits are immediate. Timers are exact, with the first tick one interval after setup. Give the displayed frame at each phase end.`, answers];
}

function undoHistory(draw: Draw): Trace {
  const start = draw(30, 80), add = () => draw(2, 12);
  const batches = [
    [add(), -add(), add(), 'undo'],
    ['undo', ...(draw(0, 1) ? ['redo'] : []), add(), 'redo'],
    [-add(), add(), 'undo', 'undo', ...(draw(0, 1) ? ['redo'] : []), add()],
    ['undo', 'undo', 'redo', -add(), 'redo'],
  ];
  const past: number[] = [], future: number[] = [];
  let value = start;
  const answers = batches.map(batch => {
    for (const action of batch) {
      if (typeof action === 'number') {
        past.push(value);
        value += action;
        future.length = 0;
      } else if (action === 'undo' && past.length) {
        future.push(value);
        value = past.pop()!;
      } else if (action === 'redo' && future.length) {
        past.push(value);
        value = future.pop()!;
      }
    }
    return value;
  });
  return [`A React photo editor uses this exposure history.
function edit({log, i}, action) {
  if (action === "undo") return {log, i: Math.max(0, i-1)};
  if (action === "redo") return {log, i: Math.min(log.length-1, i+1)};
  return {log: [...log.slice(0, i+1), log[i]+action], i: i+1};
}
const [{log, i}, dispatch] = useReducer(edit, {log:[${start}], i:0});
Each click dispatches one batch from ${JSON.stringify(batches)} in order, one action per dispatch. Give log[i] after each click commits.`, answers];
}

function billing(draw: Draw): Trace {
  const rate = draw(3, 12), bump = draw(1, 5), next = rate + bump + draw(1, 4);
  const [a, b, c, d, e, f, g, h] = Array.from({length: 8}, () => draw(1, 8));
  const first = a * rate;
  const second = first + (b + c + d) * (rate + bump);
  const third = second + e * (rate + bump);
  return [`A React meter batches units in a ref. The component stays mounted.
const [rate, setRate] = useState(${rate});
const [bill, setBill] = useState(0);
const pending = useRef(0);
function log(n) { pending.current += n; }
function post() {
  const n = pending.current;
  pending.current = 0;
  setBill(b => b + rate * n);
}
Each line is a separate synchronous click handler from the latest render. Give bill after each click commits.
log(${a}); setRate(r => r + ${bump}); post(); log(${b});
log(${c}); post(); log(${d}); post();
setRate(${next}); log(${e}); post(); log(${f});
log(${g}); post(); log(${h}); post();`, [first, second, third, third + (f + g + h) * next]];
}

function mixer(draw: Draw): Trace {
  const gains = {A: draw(10, 29), B: draw(30, 49), C: draw(50, 69)};
  const keyed = draw(0, 1), a = draw(2, 9), b = draw(2, 9), c = draw(2, 9), d = draw(2, 9);
  const {A, B, C} = gains;
  return [`A React mixer renders rows in the specified order. Each Track exposes a nudge button.
const initial = ${JSON.stringify(gains)};
rows.map((id, i) => <Track key={${keyed ? 'id' : 'i'}} start={initial[id]} />)
// Inside Track
const [gain, setGain] = useState(start);
function nudge(delta) { setGain(g => g + delta); }
Start with ABC. Each reorder, removal, insertion or nudge commits before the next operation. Give the sum of the first two displayed gains at the end of each line.
1. Nudge A by +${a}, C by -${b}. Reorder to CAB.
2. Remove A, leaving CB. Nudge B by +${c}.
3. Insert A at the front to make ACB. Nudge C by +${d}.
4. Reorder to BAC. Nudge A by -${b}.`,
    keyed ? [C - b + A + a, C - b + B + c, A + C - b + d, B + c + A - b]
      : [A + a + B, A + a + B + c, A + a + B + c + d, A + a + B + c + d - b]];
}

function assetCache(draw: Draw): Trace {
  const sizes = Array.from({length: 5}, () => draw(12, 95));
  const limit = draw(2, 3), hot = draw(0, limit - 2), cold = hot === 0 ? 1 : 0;
  const batches = [
    [...sizes.slice(0, limit).keys(), hot],
    [3, draw(0, 1) ? hot : cold, draw(0, limit - 1)],
    [4, draw(0, 3), 3],
    [draw(0, 4), cold, hot, draw(0, 4)],
  ];
  const order: number[] = [];
  let read = 0;
  const answers = batches.map(batch => {
    for (const id of batch) {
      const i = order.indexOf(id);
      if (i < 0) read += sizes[id];
      else order.splice(i, 1);
      order.unshift(id);
      if (order.length > limit) order.pop();
    }
    return read;
  });
  return [`A Node asset service keeps a process-wide cache. load(id) reads one file from disk and returns a Buffer. Byte lengths by zero-based id are ${JSON.stringify(sizes)}.
const cache = new Map();
let bytes = 0;
function get(id) {
  let buf = cache.get(id);
  if (buf) cache.delete(id);
  else { buf = load(id); bytes += buf.length; }
  cache.set(id, buf);
  if (cache.size > ${limit}) cache.delete(cache.keys().next().value);
  return buf;
}
Calls to get in order are grouped as ${JSON.stringify(batches)}. Give cumulative bytes after each group.`, answers];
}

function responses(draw: Draw): Trace {
  const [a, b, c, d, e, f, g] = Array.from({length: 7}, () => draw(10, 85));
  const done = draw(0, 1) ? 'C' : 'D', live = done === 'C' ? d : c;
  return [`A Node HTTP server tracks memory reserved for live responses in KiB.
let active = 0;
function start(res, size) {
  active += size;
  let released = false;
  function free() {
    if (released) return;
    released = true;
    active -= size;
  }
  res.once("finish", free);
  res.once("close", free);
}
A through G are distinct responses. A+${a} means start(A, ${a}). A.finish or A.close means that event fires. Only the listed events occur. Give active after each line.
A+${a} B+${b} C+${c}
A.finish D+${d} B.close
E+${e} A.close ${done}.finish F+${f}
${done}.close E.close G+${g}`,
    [a + b + c, c + d, live + e + f, live + f + g]];
}

function upload(draw: Draw): Trace {
  const mark = draw(10, 18), sizes = Array.from({length: 14}, () => draw(4, 9));
  const checkpoints = [0, draw(1, 2), draw(4, 5), draw(7, 9)];
  let next = 0, queued = 0;
  const answers: number[] = [];
  for (let done = 0; done <= checkpoints[3]; done++) {
    if (queued === 0) {
      while (queued < mark && next < sizes.length) queued += sizes[next++];
    }
    if (checkpoints.includes(done)) answers.push(queued);
    queued -= sizes[done];
  }
  return [`A Node upload uses a byte-mode Writable. The sink holds each write until the test driver calls complete().
const sizes = ${JSON.stringify(sizes)};
let complete;
const out = new Writable({
  highWaterMark: ${mark},
  write(chunk, enc, done) { complete = done; }
});
function pump() {
  while (sizes.length) {
    if (!out.write(Buffer.alloc(sizes.shift()))) break;
  }
}
out.on("drain", pump);
pump();
Call the current complete() once per turn. After all resulting drain handlers, give out.writableLength in bytes at cumulative completion counts ${JSON.stringify(checkpoints)}. Count 0 is just after the initial pump.`, answers];
}

function requestContext(draw: Draw): Trace {
  const a = draw(10, 50), b = draw(10, 50);
  const [p, q, r, s, t, u, v, w] = Array.from({length: 8}, () => draw(1, 12));
  const shared = draw(0, 1);
  const first = a + p + (shared ? q : 0), second = b + r + (shared ? 0 : q);
  return [`A Node service tracks CPU ticks per request with AsyncLocalStorage from node:async_hooks.
const ctx = new AsyncLocalStorage();
function work(n, child) {
  ctx.getStore().ticks += n;
  child?.();
  return ctx.getStore().ticks;
}
function open(ticks) {
  return ctx.run({ticks}, () => AsyncLocalStorage.bind(work));
}
const a = open(${a}), b = open(${b});
Give the return value of each outer call, in sequence.
a(${p}, () => ${shared ? 'work' : 'b'}(${q}));
b(${r}, () => a(${s}));
a(${t}, () => b(${u}));
b(${v}, () => work(${w}));`, [first, second, first + s + t, second + u + v + w]];
}

function transfers(draw: Draw): Trace {
  const a = draw(180, 390), b = draw(90, 210), c = draw(60, 180), fee = draw(1, 6);
  const first = draw(30, 90), split = draw(2, 4), divisor = draw(2, 5);
  const second = Math.floor((b + first) / split);
  const third = Math.floor((c + second) / divisor);
  const fourth = Math.floor((a - first - fee + third) / 2);
  return [`An SQLite settlement runs on a fresh database. All amounts are integer cents. Give the three balances in query order, then total cents wired.
CREATE TABLE wallet(id TEXT PRIMARY KEY, cents INTEGER);
INSERT INTO wallet VALUES ('A',${a}),('B',${b}),('C',${c});
CREATE TABLE wire(src,dst,n);
CREATE TRIGGER settle AFTER INSERT ON wire BEGIN
  UPDATE wallet SET cents=cents-NEW.n-${fee} WHERE id=NEW.src;
  UPDATE wallet SET cents=cents+NEW.n WHERE id=NEW.dst;
END;
BEGIN;
INSERT INTO wire VALUES ('A','B',${first});
INSERT INTO wire SELECT 'B','C',cents/${split} FROM wallet WHERE id='B';
INSERT INTO wire SELECT 'C','A',cents/${divisor} FROM wallet WHERE id='C';
INSERT INTO wire SELECT 'A','B',cents/2 FROM wallet WHERE id='A';
COMMIT;
SELECT cents FROM wallet ORDER BY id;
SELECT SUM(n) FROM wire;`,
    [a - first + third - fourth - 2 * fee, b + first - second + fourth - fee, c + second - third - fee, first + second + third + fourth]];
}

function readings(draw: Draw): Trace {
  const modulus = draw(3, 9) * 100;
  const deltas = Array.from({length: 4}, () => draw(12, modulus / 2));
  let value = draw(modulus - deltas[0] - deltas[1], modulus - 1);
  const rows = [value, ...deltas.map(delta => {
    value = (value + delta) % modulus;
    return value;
  })];
  const values = [3, 0, 2, 4, 1].map(i => `(${i},${rows[i]})`).join(',');
  return [`An SQLite report reads a device counter that wraps to zero at ${modulus}. Give the four interval usages returned, in order.
WITH samples(hour,reading) AS (VALUES ${values}),
diff AS (
  SELECT hour, reading - LAG(reading) OVER (ORDER BY hour) AS change
  FROM samples
)
SELECT CASE WHEN change < 0 THEN change+${modulus} ELSE change END
FROM diff WHERE hour > 0 ORDER BY hour;`, deltas];
}

function assembly(draw: Draw): Trace {
  const kits = draw(3, 18), rails = draw(2, 6), mounts = draw(2, 5);
  const spare = draw(1, 4), bolts = draw(2, 6), extras = draw(1, 5), washers = draw(1, 3), loose = draw(2, 8);
  const railCount = kits * rails, mountCount = railCount * mounts + kits * spare;
  const boltCount = mountCount * bolts + railCount * extras;
  return [`An SQLite packing list expands a kit and its subassemblies. Give the four component quantities in the query's order.
WITH RECURSIVE parts(parent,child,units) AS (
  VALUES ('kit','rail',${rails}),('rail','mount',${mounts}),('kit','mount',${spare}),
         ('mount','bolt',${bolts}),('rail','bolt',${extras}),
         ('bolt','washer',${washers}),('kit','washer',${loose})
), need(item,qty) AS (
  VALUES ('kit',${kits})
  UNION ALL
  SELECT child,qty*units FROM need JOIN parts ON item=parent
)
SELECT SUM(qty) FROM need WHERE item<>'kit' GROUP BY item ORDER BY item;`,
    [boltCount, mountCount, railCount, boltCount * washers + kits * loose]];
}

function mediaLibrary(draw: Draw): Trace {
  const [a, b, c, d, e] = Array.from({length: 5}, () => draw(20, 95));
  const trim = draw(2, 12), move = draw(1, 2);
  const saved = (move === 1 ? a : b) - trim;
  return [`An SQLite media library merges clips, then drops an album. Give the result of each SELECT in sequence.
PRAGMA foreign_keys=ON;
CREATE TABLE album(id INTEGER PRIMARY KEY);
CREATE TABLE clip(id INTEGER PRIMARY KEY, album_id REFERENCES album(id) ON UPDATE CASCADE ON DELETE CASCADE, seconds INTEGER);
INSERT INTO album VALUES (1),(2),(3);
INSERT INTO clip VALUES (1,1,${a}),(2,1,${b}),(3,2,${c}),(4,2,${d}),(5,3,${e});
UPDATE album SET id=7 WHERE id=1;
UPDATE clip SET seconds=seconds-${trim} WHERE album_id=7;
SELECT SUM(seconds) FROM clip WHERE album_id=7;
UPDATE clip SET album_id=2 WHERE id=${move};
SELECT SUM(seconds) FROM clip WHERE album_id=2;
DELETE FROM album WHERE id=7;
SELECT SUM(seconds) FROM clip;
UPDATE clip SET seconds=seconds/2 WHERE album_id=2;
SELECT SUM(seconds) FROM clip;`,
    [a + b - 2 * trim, saved + c + d, saved + c + d + e, Math.floor(saved / 2) + Math.floor(c / 2) + Math.floor(d / 2) + e]];
}

const families = {
  design: [splitPane, appointment, mapZoom, notice],
  react: [playback, undoHistory, billing, mixer],
  node: [assetCache, responses, upload, requestContext],
  data: [transfers, readings, assembly, mediaLibrary],
};

export function statePractice(topic: Exclude<Topic, 'ai'>, serial: number, family: number) {
  const generators = families[topic];
  const make = generators[family % generators.length];
  // Local state keeps examples reproducible even when other topics are skipped.
  let seed = Math.imul(serial + 1, 0x9e3779b1) ^ Math.imul(family + 1, 0x85ebca6b);
  const draw: Draw = (min, max) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return min + Math.floor((seed / 2 ** 32) * (max - min + 1));
  };
  const [prompt, answers] = make(draw);
  return {
    topic,
    prompt: prompt + '\nReturn only JSON with key "answers" containing four integers in order.',
    answer: JSON.stringify({answers}),
  };
}
