// Trying out a page in the closed room. The trials themselves need the app's own browser and, on Linux, a screen:
// where one is missing they are skipped, and the rest is still checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { makeRig, tmpDir } from './helpers.ts';
import { judge, ready } from '../src/core/proof.ts';
import { parseSteps, report, roomCommand, tryPage } from '../src/core/try-page.ts';

const room = roomCommand();
const canTry = !!room && (process.platform !== 'linux' || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY);
// Only an administrator of a Linux test machine needs this: the browser refuses its sandbox there.
const command = room && process.getuid?.() === 0 ? [room[0], '--no-sandbox', ...room.slice(1)] : room;
const skip = canTry ? false : 'no window can be opened here';
const signal = () => new AbortController().signal;
const page = (html: string, more: Record<string, string> = {}) => (f: string) => { const v = ({ 'a.html': html, ...more } as Record<string, string>)[f]; if (v === undefined) throw new Error('there is no such file'); return Buffer.from(v); };

test('steps are read as people and small models write them, and nonsense is refused in plain words', () => {
  const one = (s: string) => parseSteps([s])[0];
  assert.deepEqual([one('press ArrowLeft x5').text, one('press ArrowLeft x5').times], ['ArrowLeft', 5]);
  assert.equal(one('Click "New game"').text, 'New game');
  assert.deepEqual([one('click 120, 200').x, one('click 120, 200').y], [120, 200]);
  assert.equal(one('wait 99999').ms, 10_000);
  assert.deepEqual([one('hold Space 800').text, one('hold Space 800').ms], ['Space', 800]);
  assert.equal(one('js state.x x2').text, 'state.x x2');
  assert.equal(one('press a x9999'.replace('9999', '999')).times, 60);
  assert.deepEqual(parseSteps(undefined), []);
  for (const bad of [['fly away'], ['press'], 'press a', [3], [' ']]) assert.throws(() => parseSteps(bad), /step/);
  assert.equal(parseSteps(Array(37).fill('wait 1')).length, 30, 'the first ones are done; the report says so');
});

test('a page is used like a person would: keys, buttons, typing, message boxes and script values', { skip }, async () => {
  const html = `<!doctype html><p id=n>0</p><input id=i><button onclick="n.textContent='pressed'; alert('Well done')">New game</button>
    <button onclick="if (confirm('Sure?')) n.textContent = 'sure'">Reset</button><script src="b.js"></script>`;
  const steps = parseSteps(['press ArrowLeft x3', 'click New game', 'click #i', 'type hi there', 'js score + i.value', 'click Reset', 'click Nowhere', 'js nothing.here', 'press Banana', 'js new Promise(r => setTimeout(() => r([1, { a: 2 }]), 300))', 'js ({ b: [3] })']);
  const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html, { 'b.js': `let score = 0; addEventListener('keydown', e => { if (e.key === 'ArrowLeft') n.textContent = ++score; });` }) });
  assert.match(t.seen[1].text, /^3/); assert.match(t.seen[2].text, /pressed/); assert.match(t.seen[4].text, /\[hi there\]/);
  assert.equal(t.seen[5].said, '"3hi there"'); assert.match(t.seen[6].text, /sure/); assert.match(t.seen[7].said!, /nothing was clicked/);
  assert.match(t.seen[8].said!, /ReferenceError/); assert.match(t.seen[9].said!, /no key called/);
  assert.equal(t.seen[10].said, '[1,{"a":2}]'); assert.equal(t.seen[11].said, '{"b":[3]}');
  assert.deepEqual(t.boxes.map(b => [b.kind, b.step]), [['alert', 2], ['confirm', 6]]);
  assert.deepEqual(t.faults, []); assert.deepEqual(t.seen[0].buttons, ['New game', 'Reset']);
  const said = report('a.html', steps, t);
  assert.match(said, /Faults reported by the page: none/); assert.match(said, /message box: "Well done"/); assert.match(said, /No faults does not mean it works/);
});

test('a page that hangs is told with the line and its values, a line can be watched, and an error says where it came from', { skip }, async () => {
  assert.deepEqual([parseSteps(['watch 12: a, f(b, "x,y"), [1, 2]'])[0].list, parseSteps(['watch app.js line 3: total'])[0].at, parseSteps(['watch errors'])[0].text], [['a', 'f(b, "x,y")', '[1, 2]'], 'app.js 3', 'errors']);
  assert.throws(() => parseSteps(['watch total']), /names a line and the values/);
  const html = `<!doctype html><button onclick="spin(3)">Go</button><script src="app.js"></script>
<script>
function sum(list) {
  let total = 0;
  for (const n of list) {
    total += n;
  }
  return total;
}
function safe() { try { return inner(); } catch { return 'ERROR'; } }
function inner() {
  return null.length;
}
function spin(step) {
  const queue = [step];
  while (queue.length) { const next = queue.shift(); queue.push(next); }
}
</script>`;
  const read = (p: string) => Buffer.from(p === 'app.js' ? 'function twice(x) {\n  const y = x * 2;\n  return y;\n}' : html);
  const go = async (list: string[]) => { const steps = parseSteps(list), t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read }); return { t, says: report('a.html', steps, t) }; };
  const a = await go(['watch 6: n, total', 'js sum([1, 2])', 'watch app.js 3: y', 'js twice(4)', 'watch errors', 'js safe()', 'js 1 + 1', 'js inner()', 'watch 6: a b', 'watch 900: x']);
  assert.match(a.says, /STEP 2: js sum\(\[1, 2\]\)\. Answer: 3\nWATCHED: \nline 6: n = 1, total = 0\nline 6: n = 2, total = 1/);
  assert.match(a.says, /Answer: 8\nWATCHED: \napp\.js line 3: y = 8/);
  assert.match(a.says, /Answer: "ERROR"\nWATCHED: \nerror TypeError: Cannot read properties of null[^\n]* thrown in inner\(\), a\.html line 12/);
  assert.match(a.says, /Answer: 2\nWATCHED: none of these lines ran/);
  assert.match(a.says, /that failed: TypeError[^\n]*\(in inner\(\), a\.html line 12\)/);
  assert.match(a.says, /"a b" cannot be watched/); assert.match(a.says, /no script at line 900/);
  for (const steps of [['js 1 + 1', 'click Go'], ['js spin(3)']]) {
    const b = await go(steps); assert.equal(b.t.stuck, steps.length);
    assert.match(b.says, /STOPPED ANSWERING at step \d.*It was here, from the inside out: spin\(\), a\.html line 16.*queue = \[3\]/, b.says);
  }
});

test('the mouse can drag, double click, right click and point, and keys go together', { skip }, async () => {
  const one = (s: string) => parseSteps([s])[0];
  assert.deepEqual([one('drag Milk to #done').text, one('drag Milk to #done').to], ['Milk', '#done']);
  assert.deepEqual([one('drag "Go to bed" onto "Done"').text, one('drag "Go to bed" onto "Done"').to], ['Go to bed', 'Done']);
  assert.deepEqual(one('drag .knob by -40, 5').by, [-40, 5]);
  assert.deepEqual([one('double click Milk').do, one('dblclick Milk').do, one('double-click on Milk').text, one('right click Milk').do, one('hover over Menu').do, one('hover over Menu').text], ['double', 'double', 'Milk', 'right', 'hover', 'Menu']);
  const html = `<!doctype html><style>.c{width:200px;height:40px;background:#ddd;margin:4px}#menu b{display:none}#menu:hover b{display:block}</style>
    <div id=a class=c draggable=true>Native</div><div id=z class=c>Zone</div><div id=k class=c style="position:absolute;left:300px;top:10px;width:60px;margin:0">Knob</div>
    <div id=menu class=c>Menu<b>Open now</b></div><p id=p class=c>Text</p><input id=i><select id=s><option value=1>One</option><option value=2>Two</option></select><script>
    const log = []; a.ondragstart = e => { e.dataTransfer.setData('text/plain', 'card'); log.push('start ' + e.isTrusted); }; z.ondragover = e => e.preventDefault(); z.ondrop = e => { e.preventDefault(); log.push('drop ' + e.dataTransfer.getData('text/plain')); }; a.ondragend = () => log.push('end');
    let on = null; k.onpointerdown = e => { on = e.clientX - k.offsetLeft; k.setPointerCapture(e.pointerId); }; k.onpointermove = e => { if (on !== null) k.style.left = e.clientX - on + 'px'; }; k.onpointerup = () => { on = null; };
    p.ondblclick = () => log.push('double'); p.oncontextmenu = e => { e.preventDefault(); log.push('right'); };
    addEventListener('keydown', e => { if (e.ctrlKey && e.key === 'z') log.push('undo' + (e.shiftKey ? '!' : '')); if (e.ctrlKey && e.key === 'Z') log.push('redo'); }); s.onchange = () => log.push('chose ' + s.value);</script>`;
  const steps = parseSteps(['drag Native to #z', 'js log.join()', 'drag Knob by 90,0', 'js k.offsetLeft', 'double click Text', 'right click Text', 'press Ctrl+Z', 'press ctrl+shift+z', 'js log.slice(3).join()', 'hover Menu', 'type hello in #i', 'press Ctrl+A', 'press Delete', 'js i.value', 'type Two in #s', 'js log.at(-1)', 'drag Native to Nowhere', 'type Three in #s', 'press Shift+a', 'js i.value']);
  const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) }), said = (n: number) => t.seen[n].said;
  assert.equal(said(2), '"start true,drop card,end"'); assert.equal(said(4), '390'); assert.equal(said(9), '"double,right,undo,redo"');
  assert.match(t.seen[10].text, /Open now/); assert.equal(said(14), '""'); assert.equal(said(16), '"chose 2"');
  assert.match(said(17)!, /nothing on the page is called "Nowhere", so nothing was dragged/); assert.match(said(18)!, /no choice "Three". It has: One, Two/);
  assert.match(report('a.html', steps, t), /STEP 1: drag Native to #z\./); assert.deepEqual(t.faults, []);
});

test('"type ... in ..." goes into the field that is named, and stays ordinary text when no field is', { skip }, async () => {
  const html = '<!doctype html><label>Your name <input id=name></label><textarea placeholder="Message"></textarea><input name=city value="">';
  const steps = parseSteps(['type Ada in #name', 'type "Hello in there" in Message', 'type Rome into the city field', 'type meet me in Paris', 'type x in #gone', 'type y in Your name', 'js [document.querySelector("#name").value, document.querySelector("textarea").value, document.querySelector("[name=city]").value]']);
  const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) });
  assert.equal(t.seen[7].said, JSON.stringify(['y', 'Hello in there', 'Romemeet me in Paris'])); assert.match(t.seen[5].said!, /no field #gone/);
});

test('a date, a time and a color are filled in as they are written, and the page hears of it', { skip }, async () => {
  const html = '<!doctype html><input type=date id=d><input type=time id=t><input type=color id=c><p id=p>-</p><script>d.addEventListener("change", () => p.textContent = d.value)</script>';
  const steps = parseSteps(['type 2026-12-31 in #d', 'type 14:30 in #t', 'type #ff8800 in #c', 'js [d.value, t.value, c.value, p.textContent]', 'type 12/24/2026 in #d', 'js d.value']);
  const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) });
  assert.equal(t.seen[4].said, JSON.stringify(['2026-12-31', '14:30', '#ff8800', '2026-12-31']));
  assert.match(t.seen[5].said!, /does not fit this date field.*2026-12-31/); assert.equal(t.seen[6].said, '"2026-12-31"');
});

test('a step that only reads is not compared as a picture, and one that changes something always is', { skip }, async () => {
  const t = await tryPage({ start: 'a.html', signal: signal(), command, read: page(`<!doctype html><body style="margin:0"><p id=t>one</p><div id=b style="width:200px;height:200px;background:#000"></div><script>let n = 1; const paint = () => { b.style.background = 'red'; n++; };</script>`),
    steps: parseSteps(['js n + 1', 'js document.getElementById("t").textContent', 'js paint()', 'js n']) });
  assert.deepEqual(t.seen.slice(1).map(v => v.said), ['2', '"one"', 'undefined', '2']);
  assert.deepEqual(t.seen.slice(1).map(v => v.moved === null), [true, true, false, true]); assert.ok(t.seen[3].moved! > 1); assert.match(t.seen[4].text, /one/);
});

test('what a step really did is measured: whether anything besides the text changed, and what can be heard', { skip }, async () => {
  // Things fall past all the time, as snow does: that is not what a step did.
  const html = `<!doctype html><style>button:hover { background: gold }</style><body style="margin:0;background:#123;color:#fff"><p id=t>zero</p><canvas id=k width=600 height=300></canvas>
    <div id=b style="position:absolute;left:400px;top:400px;width:14px;height:14px;background:#fff"></div>
    <button onclick="t.textContent='one'">Words</button><button onclick="b.style.background='red'">Lamp</button><button>Dead</button>
    <button onclick="c = new AudioContext(); for (let i = 0; i < 20; i++) { const o = c.createOscillator(); o.frequency.value = i ? 392 : 330; o.connect(c.destination); o.start(c.currentTime + i); o.stop(c.currentTime + i + .8); }">Song</button>
    <button onclick="t.textContent='stopped'">Stop</button><button onclick="c.close(); t.textContent='quiet'">Really stop</button>
    <script>const x = k.getContext('2d'), f = Array.from({ length: 40 }, () => [Math.random() * 600, Math.random() * 300]); setInterval(() => { x.clearRect(0, 0, 600, 300); x.fillStyle = '#fff'; for (const p of f) { p[1] = (p[1] + 3) % 300; x.fillRect(p[0], p[1], 3, 3); } }, 16);</script>`;
  const steps = parseSteps(['click Words', 'click Lamp', 'click Dead', 'click Song', 'click Stop', 'click Really stop']);
  const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) });
  assert.deepEqual(t.faults, []); assert.equal(t.seen[0].sound, undefined, 'a silent page says nothing about sound');
  assert.deepEqual([t.seen[1].moved, t.seen[3].moved], [0, 0]); assert.ok(t.seen[2].moved! > 0);
  assert.ok(t.seen[5].sound!.later > 10, 'the notes that are still to come are counted'); assert.deepEqual([t.seen[6].sound!.now, t.seen[6].sound!.later], [0, 0]);
  const said = report('a.html', steps, t);
  assert.match(said, /STEP 1: click Words\.\n[^]*?ONLY THE TEXT CHANGED[^]*STEP 2/); assert.match(said, /STEP 2: click Lamp\. The text did not change, but [\d.]+% of the rest/);
  assert.match(said, /STEP 3: click Dead\. NOTHING CHANGED/); assert.match(said, /STEP 5: click Stop\.[^]*?\d+ notes still to come\.\n\nSTEP 6/);
  assert.match(said, /nothing can be heard, and no notes are left to come/); assert.match(said, /NOTES the page started[^]*E4 0\.(?:79|8|81)s, G4 0\.(?:79|8|81)s/);
});

test('snow that falls by itself, and a button that looks pressed, are not taken for lights that changed', { skip }, async () => {
  const html = `<!doctype html><style>button { padding: 14px 40px } button.on { background: gold }</style><body style="margin:0;background:#123;color:#fff"><canvas id=k width=1000 height=500></canvas>
    <div id=row></div><button id=play onclick="this.classList.toggle('on')">Play</button><button onclick="[...row.children].slice(0, 5).forEach(d => d.style.background = 'red')">Five lamps</button><button id=sq onclick="this.style.background='red'" style="width:40px;height:40px"></button>
    <script>for (let i = 0; i < 40; i++) { const d = document.createElement('i'); d.style.cssText = 'display:inline-block;width:12px;height:12px;border-radius:6px;margin:4px;background:#fc6'; row.append(d); }
    const x = k.getContext('2d'), f = Array.from({ length: 90 }, () => [Math.random() * 1000, Math.random() * 500, 1 + Math.random() * 2, .3 + Math.random()]); (function go() { x.clearRect(0, 0, 1000, 500); x.fillStyle = '#fff'; for (const p of f) { p[1] = (p[1] + p[3]) % 500; x.beginPath(); x.arc(p[0], p[1], p[2], 0, 7); x.fill(); } requestAnimationFrame(go); })();</script>`;
  const steps = parseSteps(['press 2', 'press 3', 'click Play', 'press 4', 'click Five lamps', 'press 5', 'click #sq']);
  const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) }), did = t.seen.map(v => [v.moved, !!v.only, !!v.livelier]);
  for (const i of [1, 2, 4, 6]) assert.deepEqual(did[i], [0, false, false], `step ${i}: ${JSON.stringify(did)}`);
  assert.ok(did[3][0]! > 0 && did[3][1], 'only the button: ' + JSON.stringify(did)); for (const i of [5, 7]) assert.ok(did[i][0]! > 0 && !did[i][1], `step ${i}: ${JSON.stringify(did)}`);
  assert.match(report('a.html', steps, t), /STEP 3: click Play\. ONLY A BUTTON OR SLIDER LOOKS DIFFERENT/);
});

test('what can be clicked but not hit is named: bulbs behind others, and not what only looks like it', { skip }, async () => {
  const open = async (body: string) => { const t = await tryPage({ start: 'a.html', steps: [], signal: signal(), command, read: page('<!doctype html><body style="margin:0">' + body) }); assert.deepEqual(t.faults, []); return { c: t.seen[0].covered, said: report('a.html', [], t), web: report('a.html', [], t, 'web') }; };
  const svg = (inside: string, more = '') => `<svg width=600 height=400 ${more}>${inside}</svg>`, bulb = (x: number, y = 50, more = '') => `<circle class="bulb" cx=${x} cy=${y} r=10 fill=red ${more}></circle>`;
  const row = [50, 100, 150, 200, 250].map(x => bulb(x)).join(''), listen = `<script>document.querySelectorAll('.bulb').forEach(b => b.addEventListener('click', () => b.setAttribute('fill', 'blue')))</script>`;
  const none = /clickable thing/;
  const [inSvg, inHtml, start, fine, stacked] = await Promise.all([
    // One exactly behind another, one so close that its middle is the neighbor's, and one that only touches.
    open(svg('<rect width=600 height=400 fill=green></rect>' + row + bulb(100) + bulb(156) + bulb(265)) + listen),
    open('<style>i { position: absolute; width: 20px; height: 20px; background: red; cursor: pointer; border-radius: 10px }</style><i class=lamp style="left:50px;top:50px"></i><i class=lamp style="left:54px;top:50px"></i><i class=lamp style="left:150px;top:50px"></i><button style="position:absolute;left:300px;top:50px">Play it</button><div id=note style="position:absolute;left:290px;top:40px;width:120px;height:50px;background:#fff">Hello</div>'),
    open('<button>One</button><button>Two</button>' + svg(row) + listen + '<div id=start style="position:fixed;inset:0;background:#000c;color:#fff"><h1>Welcome</h1><button>Start</button></div>'),
    // All of these are as they should be.
    open('<style>.t { position: absolute; left: 0; top: 0 } .s { position: absolute; left: 0; top: 0; width: 60px; height: 24px; background: #ccc }</style><button>Go</button><button disabled>Off</button><div style="position:fixed;inset:0;pointer-events:none;background:#0001"></div>'
      + '<div style="position:relative"><input id=f><label class=t for=f style="width:160px;height:20px">Name</label></div><label style="position:relative;display:block;width:60px;height:24px"><input type=checkbox style="width:60px;height:24px;margin:0"><span class=s></span></label>'
      // A ring with a star in its hole; a group with a gap in its middle; a clear circle that makes a bulb easier to hit; a shine and its bulb in one group that listens.
      + svg('<circle class=star cx=50 cy=50 r=8 fill=gold onclick="1"></circle><circle class=ring cx=50 cy=50 r=30 fill=none stroke=red stroke-width=4 onclick="2"></circle><g onclick="3"><rect x=100 y=20 width=10 height=60></rect><rect x=180 y=20 width=10 height=60></rect></g><rect x=130 y=30 width=30 height=30 fill=blue></rect>'
        + '<circle class=lit cx=250 cy=50 r=6 fill=red onclick="4"></circle><circle cx=250 cy=50 r=16 fill=transparent onclick="4"></circle><g id=g><circle class=b cx=300 cy=50 r=12 fill=red style="cursor:pointer"></circle><circle class=shine cx=300 cy=50 r=4 fill=white></circle></g>' + bulb(400))
      // A flake that is sometimes over the bulb and never stays.
      + '<script>g.addEventListener("click", () => {}); const d = document.createElement("div"); d.style.cssText = "position:fixed;top:0;width:300px;height:150px;background:#eee"; let n = 0; document.body.append(d); setInterval(() => { d.style.left = (n += 7) % 200 + "px"; }, 16)</script>' + listen),
    open(svg(Array(6).fill(bulb(80)).join('') + '<g class=k onclick="1"><circle cx=300 cy=50 r=9></circle></g><g class=k onclick="2"><circle cx=300 cy=50 r=9></circle></g>', 'onclick="0"') + '<style>.bulb { cursor: pointer }</style>')]);
  assert.match(inSvg.said, /\n2 of 8 clickable things cannot be clicked in their middle, because something lies over them: circle\.bulb number 2 is under circle\.bulb number 6, circle\.bulb number 3 is under circle\.bulb number 7\. That is fine/);
  assert.doesNotMatch(inSvg.web, none, 'nothing of it for a website');
  assert.match(inHtml.said, /\n2 of 4 clickable things [^\n]*: i\.lamp number 1 is under i\.lamp number 2, button "Play it" is under div#note "Hello"\. That is fine/);
  assert.equal(start.c?.count, 0); assert.match(start.said, /\ndiv#start "Welcome Start" lies over 7 clickable things and gets the clicks meant for them\. That is right for a start screen/);
  assert.equal(fine.c, undefined, JSON.stringify(fine.c)); assert.doesNotMatch(fine.said, none);
  assert.deepEqual([stacked.c?.count, stacked.c?.of, stacked.c?.over], [6, 8, undefined]); assert.match(stacked.said, /circle\.bulb number 1 is under circle\.bulb number 6, [^\n]*, and 3 more\./);
});

test('a play button that has only the sign is found, and a word that stands in other text is clicked but said', { skip }, async () => {
  const html = `<!doctype html><p>Press Play to hear it, or Paint to paint</p><button onclick="document.title='x'; this.textContent='playing'">&#9654; Jingle Bells</button>`;
  const steps = parseSteps(['click Play', 'click Paint']), t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) });
  assert.match(t.seen[1].text, /playing/); assert.deepEqual([t.seen[1].loose, t.seen[2].loose], [undefined, true]); assert.match(report('a.html', steps, t), /No button is called "Paint": some text/);
});

test('faults, missing files and an endless loop are all reported, and the trial still ends', { skip }, async () => {
  const html = `<!doctype html><b>Hello</b><script src="gone.js"></script><script>addEventListener('keydown', e => { if (e.key === 'a') broken(); if (e.key === 'b') for (;;); }); console.error('odd', 4);</script>`;
  const steps = parseSteps(['press a x2', 'press b', 'press c']);
  const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) });
  assert.deepEqual(t.missing, ['gone.js (there is no such file)']);
  assert.ok(t.faults.some(f => /broken is not defined/.test(f.text) && f.times === 2 && f.step === 1), JSON.stringify(t.faults));
  assert.ok(t.faults.some(f => /odd 4/.test(f.text) && f.step === 0));
  assert.equal(t.stuck, 2);
  assert.match(report('a.html', steps, t), /STOPPED ANSWERING at step 2 \(press b\)/);
});

test('a page in the closed room reaches nothing outside it: not this PC, not the internet, not by leaving or by a socket', { skip }, async () => {
  let hits = 0; const s = http.createServer((_q, r) => { hits++; r.setHeader('Access-Control-Allow-Origin', '*'); r.end('secret'); });
  s.on('upgrade', (_q, sock) => { hits++; sock.destroy(); }); s.on('connection', () => { hits++; });
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r)); const at = `127.0.0.1:${(s.address() as any).port}`;
  try {
    const html = `<!doctype html><p id=o>waiting</p><img src="http://${at}/i.png"><iframe src="http://${at}/f"></iframe><a href="http://${at}/leave">Leave</a><script>
      fetch('http://${at}/x').then(r => r.text()).then(t => o.textContent = t, () => o.textContent = 'refused');
      try { new WebSocket('ws://${at}/s'); } catch {} navigator.sendBeacon('http://${at}/b', 'x'); window.open('http://${at}/w');
      fetch('file:///etc/passwd').then(() => o.textContent = 'FILE', () => {});</script>`;
    const steps = parseSteps(['wait 500', 'click Leave', 'js typeof require + typeof process + typeof RTCPeerConnection']);
    const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) });
    assert.match(t.seen[1].text, /refused/); assert.match(t.seen[2].text, /refused/, 'it is still the same page');
    assert.match(t.seen[3].said!, /^"undefinedundefined/);
    assert.equal(hits, 0); assert.ok(t.outside.some(u => u.includes('/x')));
  } finally { s.close(); s.closeAllConnections(); }
});

test('the room ends at once when the job is stopped, and when a trial takes too long', { skip }, async () => {
  const stop = new AbortController(); setTimeout(() => stop.abort(), 1200); const began = Date.now();
  await assert.rejects(tryPage({ start: 'a.html', steps: parseSteps(['wait 5000']), signal: stop.signal, command, read: page('x') }), /Stopped/);
  await assert.rejects(tryPage({ start: 'a.html', steps: parseSteps(['wait 5000']), signal: signal(), command, longest: 1200, read: page('x') }), /took too long/);
  assert.ok(Date.now() - began < 4500);
});

test('the tool: only pages, only the owner\'s own models, and never a private file, by whatever name', async () => {
  const rig = await makeRig(); const up = tmpDir('try'), dir = path.join(up, 'site'); fs.mkdirSync(dir); fs.writeFileSync(path.join(up, 'outside.html'), '<p>out there');
  fs.writeFileSync(path.join(dir, 'a.html'), '<!doctype html><p id=o>?</p><script>fetch(".env").then(r => r.text()).then(t => o.textContent = "got:" + t)</script>');
  fs.writeFileSync(path.join(dir, '.env'), 'PASSWORD=tulip-secret'); fs.writeFileSync(path.join(dir, 'b.js'), 'x');
  try {
    const w = rig.core.workspaces.add(dir, true, 'site'); rig.core.tools.setPolicy('write_file', 'allow');
    const ctx = (more = {}) => ({ userId: 'owner', isOwner: true, space: 'test', signal: signal(), workspaceId: w.id, ...more });
    const use = (name: string, args: any, c = ctx()) => rig.core.tools.call({ id: '1', name, args }, c);
    const offered = (c: any) => rig.core.tools.offer(c).some(t => t.name === 'try_page');
    assert.equal(offered(ctx()), !!room);
    assert.equal(offered(ctx({ remote: 'other-pc' })), false); assert.equal(offered(ctx({ isOwner: false, userId: 'guest' })), false);
    const wrote = await use('write_file', { path: 'c.html', content: '<p>x' });
    assert.equal(/try_page/.test(wrote.text), !!room);
    assert.doesNotMatch((await use('write_file', { path: 'c.md', content: 'x' })).text, /try_page/);
    assert.equal(/try_page/.test((await use('write_file', { path: 'src/d.js', content: 'x' })).text), !!room, 'a script with a page in the top folder');
    const other = rig.core.workspaces.add(tmpDir('no-page'), true, 'tool');
    assert.doesNotMatch((await use('write_file', { path: 'e.js', content: 'x' }, ctx({ workspaceId: other.id }))).text, /try_page/);
    if (!room) return;
    assert.match((await use('try_page', { path: 'b.js' })).text, /Only a web page/);
    for (const p of ['../outside.html', path.join(up, 'outside.html'), 'none.html', '../.env', path.join(dir, '.env')]) assert.equal((await use('try_page', { path: p })).ok, false, p);
    if (!canTry || process.getuid?.() === 0) return;           // the tool itself never starts the browser without its sandbox
    const r = await use('try_page', { path: 'a.html', steps: ['wait 300'] });
    assert.ok(r.ok, r.text); assert.doesNotMatch(r.text, /tulip/); assert.match(r.text, /\.env \(That file usually holds passwords/);
  } finally { await rig.close(); }
});

test('pictures: of the moments asked for or else of the end, and none when the model cannot see', { skip }, async () => {
  const html = '<!doctype html><body style="background:#fff"><canvas id=c width=300 height=200></canvas><script>addEventListener("keydown", () => { document.body.style.background = "#d00"; });</script>';
  const go = (steps: string[], pictures?: boolean) => tryPage({ start: 'a.html', steps: parseSteps(steps), signal: signal(), command, read: page(html), pictures });
  const two = await go(['look', 'press a', 'look'], true), end = await go(['press a'], true), none = await go(['look']);
  assert.deepEqual(two.pictures!.map(p => p.step), [1, 3]); assert.notEqual(two.pictures![0].data, two.pictures![1].data);
  for (const p of [...two.pictures!, ...end.pictures!]) assert.deepEqual([...Buffer.from(p.data, 'base64').subarray(0, 2)], [0xff, 0xd8]);
  assert.deepEqual(end.pictures!.map(p => p.step), [1]); assert.deepEqual(none.pictures, []);
  const steps = parseSteps(['look', 'press a', 'look']);
  assert.match(report('a.html', steps, two, undefined, true), /You get pictures of the page with this: when it had opened; after step 2 \(press a\)/);
  assert.match(report('a.html', parseSteps(['look']), none, undefined, false), /You did not get a picture/);
});

test('a model that can see gets the pictures in its next round only, one that cannot is never sent any, and a refused picture is left out', async () => {
  const { textCfg, finished } = await import('./helpers.ts');
  const rig = await makeRig({ delay: 5 }); const data = Buffer.from([0xff, 0xd8, 1, 2, 3]).toString('base64');
  try {
    let could = false;
    rig.core.tools.register({ name: 'peek', title: 'Peek', description: 'x', group: 'Everyday', risk: 'look', parameters: { type: 'object', properties: {} }, run: async (_a, ctx) => { could = !!ctx.show; ctx.show?.([{ of: 'when it had opened', data }, { of: 'after step 1', data }]); return 'peeked'; } });
    const run = async (more: object, extra: string[] = []) => {
      const id = rig.core.brains.add({ name: 'B' + Math.random(), kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '2', ...extra]), ctx: 16_384, ...more } }).row.id;
      return finished(rig.core, rig.core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content: 'use peek {} then report' }], tools: ['peek'], space: 'test' } as any).id);
    };
    const sees = { mmprojPath: path.join(rig.dir, 'eyes.gguf') };
    const a = await run(sees); assert.equal(a.partial, 'saw 2, done: peeked'); assert.ok(could);
    assert.ok(!JSON.stringify(a.messages).includes(data), 'a picture is not kept in the conversation');
    const b = await run({}); assert.equal(b.partial, 'done: peeked'); assert.equal(could, false);
    const c = await run(sees, ['--blind', '1']); assert.equal(c.result, 'ok', c.detail); assert.equal(c.partial, 'done: peeked');
    const log = fs.readFileSync(path.join(rig.dir, 'logs', 'ai.log'), 'utf8'); assert.match(log, /"pictures":2/); assert.ok(!log.includes(data));
  } finally { await rig.close(); }
});

test('a click on a place counts when something changes there, a script can say where that is, and a reload keeps what was saved', { skip }, async () => {
  const html = `<!doctype html><body style="margin:0"><canvas id=c width=900 height=600></canvas><script>const x = c.getContext('2d'), bulb = { x: 300, y: 200 }; let n = +(localStorage.n || 0);
    c.onclick = e => { if (Math.hypot(e.clientX - bulb.x, e.clientY - bulb.y) < 12) { n++; localStorage.n = n; } };
    function f() { x.fillStyle = '#013'; x.fillRect(0, 0, 900, 600); x.fillStyle = ['red', 'lime'][n % 2]; x.beginPath(); x.arc(300, 200, 7, 0, 7); x.fill(); requestAnimationFrame(f); } f();</script>`;
  const go = async (...steps: string[]) => { const s = parseSteps(steps), t = await tryPage({ start: 'a.html', steps: s, signal: signal(), command, read: page(html) }); return { t, said: report('a.html', s, t) }; };
  const [hit, miss, none] = await Promise.all([go('click js bulb', 'reload', 'js n'), go('click 500,300'), go('click js gone')]), odd = await go('click js () => bulb', 'click js [bulb.x]');
  assert.equal(hit.t.seen[1].near, true); assert.ok(hit.t.seen[1].moved); assert.equal(hit.t.seen[3].said, '1', 'it is remembered');
  assert.equal(miss.t.seen[1].near, false); assert.match(miss.said, /Nothing changed at the place that was clicked/);
  assert.equal(odd.t.seen[1].near, true); assert.match(odd.said, /STEP 2: [^\n]*gave no place on the page/);
  assert.match(none.said, /Not done: "js gone" gave no place on the page[^]*gone is not defined/);
});

test('how fast a number of the page grows is measured before and after a slider', { skip }, async () => {
  // How fast a number of the page grows is measured there, before and after the slider.
  const slider = await (async () => { const c = ready('Speed slider changes how fast it moves', { page: 'a.html', steps: ['type 3 in #speed'], expect: ['faster: animTime'] }), body = '<!doctype html><input id=speed type=range min=0.5 max=3 step=0.5 value=1><script>let animTime = 0, last = performance.now(); setInterval(() => { const n = performance.now(); animTime += (n - last) / 1000 * SPEED; last = n; }, 16)</script>';
    return Promise.all(['document.getElementById("speed").value', '1'].map(async s => judge(c, await tryPage({ start: 'a.html', steps: c.steps, signal: signal(), command, read: page(body.replace('SPEED', s)) })))); })();
  assert.equal(slider[0].ok, true, slider[0].facts); assert.match(slider[0].facts, /animTime grows by (?:1|0\.9|1\.0)\d* a second/); assert.equal(slider[1].ok, false, slider[1].facts);
});

test('the clock of the page stands still while Atlas looks, so a wait is exactly as long as it says', { skip: !command && 'no browser here' }, async () => {
  const go = async (html: string, ...steps: string[]) => { const t = await tryPage({ start: 'a.html', steps: parseSteps(steps), signal: signal(), command, read: page(html) }); assert.equal(t.stuck, undefined, t.dead); assert.deepEqual(t.faults, []); return t.seen.slice(1).map(v => v.said); };
  // A game that moves 8 squares a second. With a real clock it ran on for seconds while pictures were taken, and right games failed their checks.
  const game = await go(`<!doctype html><canvas id=c width=400 height=400></canvas><script>let x = 0, dir = 0, last = null, acc = 0; const g = c.getContext('2d'); addEventListener('keydown', e => { if (e.key === 'ArrowRight') dir = 1; }); function f(t) { requestAnimationFrame(f); if (last !== null) acc += t - last; last = t; while (acc >= 125) { acc -= 125; x += dir; } g.fillRect(x * 20 % 400, 40, 20, 20); } requestAnimationFrame(f);</script>`, 'press ArrowRight', 'js x', 'wait 1000', 'js x', 'wait 2000', 'js x');
  assert.equal(Number(game[3]) - Number(game[1]), 8); assert.equal(Number(game[5]) - Number(game[3]), 16);
  // timers and the time of day go together
  const watch = await go('<p id=t>0</p><script>let n = 0, a = Date.now(); setInterval(() => { n++; t.textContent = n; }, 100);</script>', 'js [n, Date.now() - a]', 'wait 1000', 'js [n, Date.now() - a]');
  const [a, b] = [watch[0], watch[2]].map(s => JSON.parse(s!)); assert.equal(b[0] - a[0], 10); assert.ok(Math.abs(b[1] - a[1] - 1000) <= 1, 'whole milliseconds are rounded');
  // a search that waits until nobody types any more has its time
  assert.equal((await go(`<input id=i><p id=o>-</p><script>i.oninput = () => { clearTimeout(window.q); window.q = setTimeout(() => { o.textContent = 'found ' + i.value; }, 400); };</script>`, 'type abc in #i', 'js o.textContent'))[1], '"found abc"');
  // a field that is named holds what was typed and nothing else; without a name the text goes behind; an empty text empties the field
  assert.deepEqual((await go('<input id=i value=old><textarea id=t>old</textarea>', 'type "" in #i', 'js i.value', 'type    in #t', 'js t.value', 'type "a b" in #i', 'type c in #i', 'js i.value', 'type d', 'js i.value')).filter(Boolean), ['""', '""', '"c"', '"cd"']);
});
