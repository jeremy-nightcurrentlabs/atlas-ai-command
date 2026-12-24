// Atlas Proof with six things people often ask for: a right version by hand of each, an exam in the lines a model writes, and versions
// with one quiet fault. The right one must pass everything, and each fault must be found. This shows where the lines, their reader or the
// test room would turn right work away. Needs Electron, like proof-room.test.ts.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeMarker } from '../src/core/proof/marker.ts';
import { cleanPlan, readExam, skeleton } from '../src/core/proof/exam.ts';
import type { Name, Plan } from '../src/core/proof/types.ts';

const marker = makeMarker(), able = await marker.can(), skip = able.can ? false : 'the test room cannot run here: ' + able.why;
after(() => marker.close());

/** broken: [what is wrong, this piece of the right work, what stands there instead]. */
type Thing = { title: string; done: string[]; names: [string, Name['is'], string][]; exam: string; body: string; script: string; broken: [string, string, string][] };
async function tryOut(t: Thing) {
  const plan: Plan = cleanPlan({ title: t.title, kind: 'page', done: t.done, names: t.names.map(([name, is, means]) => ({ name, is, means })) });
  const page = (script: string, body = t.body) => `<!doctype html><html><head><meta charset="utf-8"><title>${t.title}</title></head><body>${body}<script>const $ = id => document.getElementById(id);\n${script}</script></body></html>`;
  const mark = (content: string) => marker.mark({ work: { kind: 'page', content }, names: plan.names, checks });
  const { checks, bad } = readExam(t.exam, plan); assert.deepEqual(bad, [], 'every line is understood'); assert.equal(checks.length, t.exam.match(/^CHECK/gm)!.length);
  const right = await mark(page(t.script)); assert.deepEqual([...right.basics, ...right.checks].filter(m => !m.ok), [], 'right work passes');
  assert.deepEqual((await mark(skeleton(plan).content)).checks.filter(c => c.ok), [], 'a page that does nothing passes none of them');
  for (const [what, from, to] of t.broken) {
    const all = t.body + '\u0000' + t.script; assert.equal(all.split(from).length, 2, what); const [body, script] = all.split(from).join(to).split('\u0000');
    const r = await mark(page(script, body)); assert.ok(r.checks.some(c => !c.ok), what + ' is found');
    if (process.env.SHOW) for (const c of r.checks) if (!c.ok) console.log(`${t.title}, ${what}: ${c.id} ${c.why}`);
  }
}

test('a to-do list that remembers', { skip }, () => tryOut({
  title: 'To-do list',
  done: ['Writing a task and pressing Add, or Enter, adds one line to the list', 'The counter shows how many tasks are open', 'The list is still there when the page is closed and opened again', 'Pressing Clear empties the list, for good'],
  names: [['task', 'field', 'what to do'], ['add', 'button', 'adds the task'], ['clear', 'button', 'empties the list'], ['open', 'output', 'how many tasks are open, only the number, starts at 0'], ['list', 'area', 'one line (one child element) for each task']],
  exam: `CHECK Two tasks are remembered
FOR 1, 3
WORK Milk and Bread are added, that is 2. After opening the page again they are still there.
type task: Milk
click add
type task: Bread
press Enter
count list = 2
reopen
count list = 2
see list has Milk
see list has Bread
see open = 2
CHECK Nothing is lost between adding and opening again
type task: Milk
click add
count list = 1
reopen
see list not changed
CHECK A task can be added after opening again
type task: Milk
click add
Reopen the page.
type task: Tea
click add
see list changed
see open = 2
CHECK An emptied list stays empty
type task: Milk
click add
click clear
close and reopen
count list = 0
see page not has Milk
type task: Tea
click add
count list = 1`,
  body: '<form id="f"><input id="task"><button id="add">Add</button></form><button id="clear">Clear</button> Open: <span id="open">0</span><ul id="list"></ul>',
  script: `let all = JSON.parse(localStorage.getItem('all') || '[]');
const show = () => { $('list').replaceChildren(...all.map(t => Object.assign(document.createElement('li'), { textContent: t }))); $('open').textContent = all.length; };
const save = () => { localStorage.setItem('all', JSON.stringify(all)); show(); };
$('f').onsubmit = e => { e.preventDefault(); const t = $('task').value.trim(); if (t) { all.push(t); $('task').value = ''; save(); } };
$('clear').onclick = () => { all = []; save(); };
show();`,
  broken: [['it forgets', "localStorage.setItem('all'", "sessionStorage.setItem('all'"], ['Clear is not stored', 'all = []; save()', 'all = []; show()']],
}));

const KANBAN = {
  title: 'Board',
  done: ['Dragging a card onto another column moves it there', 'Each column shows how many cards are in it', 'A card stays where it is when it is let go outside the columns', 'The board looks the same when it is opened again'],
  names: [['plan', 'area', 'a card that is in the column todo at the start'], ['build', 'area', 'a card that is in the column todo at the start'], ['todo', 'area', 'the column To do: its cards'], ['doing', 'area', 'the column Doing: its cards'], ['finished', 'area', 'the column Done: its cards'], ['total', 'output', 'how many cards are in Done, only the number, starts at 0'], ['trash', 'area', 'a place that is no column']] as Thing['names'],
  exam: `CHECK A card moves to Doing
drag plan to doing
count doing = 1
count todo = 1
see doing has Plan
see todo not has Plan
CHECK A card goes on to Done, and is counted
drag "plan" onto "doing"
drag plan into finished
see total = 1
count doing = 0
CHECK Both cards are remembered where they are
drag plan to finished
drag build to finished
see total = 2
reopen
count finished = 2
count todo = 0
see total = 2
CHECK Nothing happens outside the columns
drag plan to doing
drag plan to trash
count doing = 1
CHECK A card can go back
drag plan to doing
drag plan to todo
count todo = 2
see doing not has Plan`,
  body: '<style>.c{display:inline-block;vertical-align:top;width:200px;min-height:200px;margin:8px;background:#eee}.k{padding:10px;margin:6px;background:#fff;touch-action:none}#trash{height:60px;border:1px dashed}</style><h3>To do</h3><div id="todo" class="c"><div id="plan" class="k">Plan</div><div id="build" class="k">Build</div></div><div id="doing" class="c"></div><div id="finished" class="c"></div><p id="trash">Not here</p>Done: <span id="total">0</span>',
};
const KEEP = `const cols = ['todo', 'doing', 'finished'];
const save = () => { localStorage.where = JSON.stringify(cols.map(c => [...$(c).children].map(k => k.id))); $('total').textContent = $('finished').children.length; };
if (localStorage.where) JSON.parse(localStorage.where).forEach((l, i) => l.forEach(k => $(cols[i]).append($(k)))); save();
`;
test('a board with cards, moved with HTML drag and drop', { skip }, () => tryOut({ ...KANBAN,
  script: KEEP + `for (const k of document.querySelectorAll('.k')) { k.draggable = true; k.addEventListener('dragstart', e => e.dataTransfer.setData('text/plain', k.id)); }
for (const c of cols) { $(c).addEventListener('dragover', e => e.preventDefault()); $(c).addEventListener('drop', e => { e.preventDefault(); $(c).append($(e.dataTransfer.getData('text/plain'))); save(); }); }`,
  broken: [['dragover is forgotten, so nothing can be dropped', "'dragover', e => e.preventDefault()", "'dragover', () => {}"], ['a copy stays behind', "$(c).append($(e.dataTransfer.getData('text/plain')))", "$(c).append($(e.dataTransfer.getData('text/plain')).cloneNode(true))"]],
}));
test('the same board, moved with the pointer', { skip }, () => tryOut({ ...KANBAN,
  script: KEEP + `let held = null, dx = 0, dy = 0;
document.addEventListener('pointerdown', e => { held = e.target.closest('.k'); if (held) { dx = e.clientX; dy = e.clientY; held.setPointerCapture(e.pointerId); } });
document.addEventListener('pointermove', e => { if (held) held.style.transform = 'translate(' + (e.clientX - dx) + 'px,' + (e.clientY - dy) + 'px)'; });
document.addEventListener('pointerup', e => { if (!held) return; const k = held; held = null; k.style.transform = ''; k.style.visibility = 'hidden'; const c = document.elementFromPoint(e.clientX, e.clientY)?.closest('.c'); k.style.visibility = ''; if (c) c.append(k); save(); });`,
  broken: [['the count is never made again', 'c.append(k); save()', 'c.append(k)'], ['a card let go outside is lost', 'if (c) c.append(k)', 'if (c) c.append(k); else k.remove()']],
}));

test('a drawing canvas', { skip }, () => tryOut({
  title: 'Drawing',
  done: ['Dragging the mouse over the canvas draws a line', 'Clear wipes the canvas', 'The line has the chosen colour', 'Undo takes the last line away', 'A click with the right button on the canvas makes a dot'],
  names: [['paper', 'area', 'the canvas one draws on'], ['wipe', 'button', 'clears the canvas'], ['undo', 'button', 'takes the last line away'], ['colour', 'choice', 'Black or Red'], ['lines', 'output', 'how many lines there are, only the number, starts at 0']],
  exam: `CHECK Dragging draws a line
drag paper to 80%
see paper changed
see lines = 1
CHECK Clear takes the drawing away
drag paper to 80%
see paper changed
click wipe
see paper changed
see lines = 0
CHECK Moving the mouse without pressing draws nothing
drag paper to 80%
see paper changed
click undo
see lines = 0
see paper changed
CHECK The second line in another colour is seen on top of the first
drag paper to 90%
choose colour: Red
see paper changed
drag paper to 90%
see paper changed
see lines = 2
CHECK The right button makes a dot
right-click paper
see lines = 1
see paper changed`,
  body: '<canvas id="paper" width="500" height="300" style="border:1px solid"></canvas><br><button id="wipe">Clear</button><button id="undo">Undo</button><select id="colour"><option>Black</option><option>Red</option></select> <span id="lines">0</span>',
  script: `const g = $('paper').getContext('2d'); let all = [], now = null; g.lineWidth = 4;
const show = () => { g.clearRect(0, 0, 500, 300); for (const l of all) { g.strokeStyle = l.c; g.beginPath(); l.p.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); } $('lines').textContent = all.length; };
$('paper').onmousedown = e => { if (e.button) return; now = { c: $('colour').value.toLowerCase(), p: [[e.offsetX, e.offsetY]] }; all.push(now); };
$('paper').onmousemove = e => { if (now) { now.p.push([e.offsetX, e.offsetY]); show(); } }; onmouseup = () => { now = null; };
$('paper').oncontextmenu = e => { e.preventDefault(); all.push({ c: 'black', p: [[e.offsetX, e.offsetY], [e.offsetX + 4, e.offsetY]] }); show(); };
$('wipe').onclick = () => { all = []; show(); }; $('undo').onclick = () => { all.pop(); show(); };`,
  broken: [['the colour is not used', "g.strokeStyle = l.c", "g.strokeStyle = 'black'"], ['Clear only sets the number back', 'all = []; show()', "all = []; $('lines').textContent = 0"]],
}));

const SLIDER = {
  title: 'Volume', done: ['Dragging the slider sets the volume from 0 to 100', 'Mute sets the volume to 0, pressing it again brings the old one back', 'The volume is kept when the page is opened again'],
  names: [['volume', 'field', 'a slider from 0 to 100, starts at 50'], ['level', 'output', 'the volume, only the number, starts at 50'], ['mute', 'button', 'sound off and on']] as Thing['names'],
  exam: `CHECK The slider sets the volume
drag volume to 80%
see level = 80
drag volume to 20%
see level = 20
CHECK All the way up and down
drag volume to 100%
see level > 98
drag volume to 0 %
see level < 2
CHECK Mute and back
drag volume to 30% of its width
click mute
see level = 0
click mute
see level = 30
CHECK The volume is kept
drag volume to 70%
reopen
see level = 70
drag volume to 10%
see level < 12`,
};
const LEVEL = `let v = Number(localStorage.v ?? 50), old = null; const show = () => { $('level').textContent = v; place(); }; const set = n => { v = Math.max(0, Math.min(100, Math.round(n))); localStorage.v = v; show(); };
$('mute').onclick = () => { if (old === null) { old = v; set(0); } else { set(old); old = null; } };
`;
const LEVEL_BROKEN: Thing['broken'] = [['the volume is not kept', 'localStorage.v = v; ', ''], ['Mute brings back 50', 'set(old); old = null', 'set(50); old = null']];
test('a volume slider of the browser', { skip }, () => tryOut({ ...SLIDER, body: '<input id="volume" type="range" min="0" max="100" value="50"> <span id="level">50</span> <button id="mute">Mute</button>',
  script: `const place = () => { $('volume').value = v; }; ${LEVEL} $('volume').oninput = () => set(Number($('volume').value)); show();`, broken: LEVEL_BROKEN }));
test('a volume slider made by hand', { skip }, () => tryOut({ ...SLIDER, body: '<style>#volume{position:relative;width:300px;height:8px;background:#ccc;margin:30px}#knob{position:absolute;top:-6px;width:20px;height:20px;margin-left:-10px;border-radius:50%;background:#06c}</style><div id="volume"><div id="knob"></div></div> <span id="level">50</span> <button id="mute">Mute</button>',
  script: `const place = () => { $('knob').style.left = v + '%'; }; ${LEVEL} let on = false; $('knob').onmousedown = e => { on = true; e.preventDefault(); }; onmousemove = e => { if (on) { const r = $('volume').getBoundingClientRect(); set((e.clientX - r.left) / r.width * 100); } }; onmouseup = () => { on = false; }; show();`,
  broken: [...LEVEL_BROKEN, ['the handle does not let go', 'on = false; };', '};']] }));

test('a snake game', { skip }, () => tryOut({
  title: 'Snake',
  done: ['Start begins the game, and the snake moves by itself to the right', 'The arrow keys turn it', 'Running into the wall ends the game', 'Space holds the game and goes on again', 'The best score is kept when the page is opened again', 'Pressing Start after the end begins again with 0 points'],
  names: [['start', 'button', 'begins'], ['board', 'area', 'the canvas with the snake'], ['score', 'output', 'points, only the number, starts at 0'], ['state', 'output', 'one word: ready, playing, paused or over'], ['speed', 'choice', 'Slow or Fast']],
  exam: `CHECK Start makes it move
click start
see state = playing
see board changed
wait 300
see board changed
CHECK Space holds the game
click start
wait 300
press Space
see state = paused
see board changed
wait 500
see board not changed
press Space
see state has playing
CHECK Turning up ends at the wall sooner or later
choose speed: Fast
click start
press ArrowUp
wait 4000
see state = over
click start
see state = playing
see score = 0
CHECK Holding it when it has not begun does nothing
press Space
see state = ready
click start
see state = playing
CHECK Opening it again begins from the start
click start
press ArrowDown
reopen
see state = ready
wait 400
see board not changed
click start
see board changed`,
  body: '<select id="speed"><option>Slow</option><option>Fast</option></select><button id="start">Start</button> <span id="score">0</span> <span id="state">ready</span><br><canvas id="board" width="400" height="400" style="border:1px solid"></canvas>',
  script: `const g = $('board').getContext('2d'), turn = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }; let s, d, next, food, state = 'ready', timer;
const reset = () => { s = [[10, 10], [9, 10], [8, 10]]; d = next = [1, 0]; food = [15, 3]; $('score').textContent = 0; };
const say = w => { state = w; $('state').textContent = w; };
const draw = () => { g.fillStyle = '#111'; g.fillRect(0, 0, 400, 400); g.fillStyle = '#e33'; g.fillRect(food[0] * 20, food[1] * 20, 20, 20); g.fillStyle = '#3c3'; for (const [x, y] of s) g.fillRect(x * 20 + 1, y * 20 + 1, 18, 18); };
const step = () => { if (state !== 'playing') return; d = next; const h = [s[0][0] + d[0], s[0][1] + d[1]]; if (h[0] < 0 || h[1] < 0 || h[0] > 19 || h[1] > 19 || s.some(p => p[0] === h[0] && p[1] === h[1])) { clearInterval(timer); say('over'); return; }
  s.unshift(h); if (h[0] === food[0] && h[1] === food[1]) { $('score').textContent = s.length - 3; food = [Math.floor(Math.random() * 20), Math.floor(Math.random() * 20)]; } else s.pop(); draw(); };
$('start').onclick = () => { reset(); draw(); say('playing'); clearInterval(timer); timer = setInterval(step, $('speed').value === 'Fast' ? 80 : 150); $('start').blur(); };
document.addEventListener('keydown', e => { if (e.key === ' ') { e.preventDefault(); if (state === 'playing') say('paused'); else if (state === 'paused') say('playing'); } const t = turn[e.key]; if (t && t[0] !== -d[0]) next = t; });
reset(); draw();`,
  broken: [['it still moves while it is held', "if (state !== 'playing') return;", "if (state !== 'playing' && state !== 'paused') return;"], ['the wall is not there', "clearInterval(timer); say('over'); return;", 's = [[10, 10]]; return;']],
}));

test('a countdown timer', { skip }, () => tryOut({
  title: 'Countdown',
  done: ['Writing seconds and pressing Start counts down to 0, one each second', 'At 0 the state shows done', 'Pause holds the time, and Start goes on from there', 'Reset goes back to the seconds that were written', 'The seconds that were written are kept when the page is opened again'],
  names: [['seconds', 'field', 'how many seconds, starts at 60'], ['start', 'button', 'begins or goes on'], ['pause', 'button', 'holds the time'], ['reset', 'button', 'back to the start'], ['left', 'output', 'the time left as minutes and seconds, like 1:05, starts at 1:00'], ['state', 'output', 'one word: ready, running, paused or done']],
  exam: `CHECK It counts down to the end
type seconds: 2
click start
see state = running
wait 3000
see left = 0:00
see state = done
CHECK Pause holds the time
type seconds: 90
click start
wait 1200
click pause
see state = paused
see left changed
wait 1500
see left not changed
CHECK Reset goes back
type seconds: 75
click start
wait 1500
click reset
see left = 1:15
see state = ready
CHECK The seconds are kept
type seconds: 30
reopen
see seconds = 30
see left has 0:30
click start
wait 1500
see left changed`,
  body: '<input id="seconds" type="number" min="1" value="60"><button id="start">Start</button><button id="pause">Pause</button><button id="reset">Reset</button> <span id="left">1:00</span> <span id="state">ready</span>',
  script: `let left = 60, end = 0, timer = 0; const say = w => { $('state').textContent = w; }, show = () => { $('left').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'); };
const back = () => { clearInterval(timer); timer = 0; left = Math.max(1, Number($('seconds').value) || 0); say('ready'); show(); };
$('seconds').onchange = () => { localStorage.setItem('seconds', $('seconds').value); back(); };
$('start').onclick = () => { if (timer || !left) return; end = Date.now() + left * 1000; say('running'); timer = setInterval(() => { left = Math.max(0, Math.ceil((end - Date.now()) / 1000)); show(); if (!left) { clearInterval(timer); timer = 0; say('done'); } }, 100); };
$('pause').onclick = () => { if (timer) { clearInterval(timer); timer = 0; say('paused'); } }; $('reset').onclick = back;
if (localStorage.getItem('seconds')) $('seconds').value = localStorage.getItem('seconds'); back();`,
  broken: [['Pause only says so', "clearInterval(timer); timer = 0; say('paused')", "say('paused')"], ['the end is never told', "say('done')", 'show()']],
}));
