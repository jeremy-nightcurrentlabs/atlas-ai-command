// Trying out a page in the closed room. The trials themselves need the app's own browser and, on Linux, a screen:
// where one is missing they are skipped, and the rest is still checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { makeRig, tmpDir } from './helpers.ts';
import { judge, ready, type Ready, spareCheck } from '../src/core/proof.ts';
import { parseSteps, report, roomCommand, tryPage, type Trial } from '../src/core/try-page.ts';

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

test('"type ... in ..." goes into the field that is named, and stays ordinary text when no field is', { skip }, async () => {
  const html = '<!doctype html><label>Your name <input id=name></label><textarea placeholder="Message"></textarea><input name=city value="">';
  const steps = parseSteps(['type Ada in #name', 'type "Hello in there" in Message', 'type Rome into the city field', 'type meet me in Paris', 'type x in #gone', 'type y in Your name', 'js [document.querySelector("#name").value, document.querySelector("textarea").value, document.querySelector("[name=city]").value]']);
  const t = await tryPage({ start: 'a.html', steps, signal: signal(), command, read: page(html) });
  assert.equal(t.seen[7].said, JSON.stringify(['Aday', 'Hello in there', 'Romemeet me in Paris'])); assert.match(t.seen[5].said!, /no field #gone/);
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
  const rig = await makeRig(); const dir = tmpDir('try');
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
    for (const p of ['../a.html', 'none.html']) assert.equal((await use('try_page', { path: p })).ok, false);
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

test('snow that is worked out and never drawn is noticed, however a page draws it', { skip }, async () => {
  // Stars that twinkle in their places, and snow that each page draws in its own way. Only the first two forget it.
  const scene = (draw: string, more = '') => `<!doctype html><body style="margin:0"><canvas id=c width=800 height=500></canvas>${more}<script>const c = document.getElementById('c').getContext('2d'), stars = Array.from({ length: 40 }, (_, i) => [i * 19, i * 37 % 200]), snow = Array.from({ length: 60 }, (_, i) => ({ x: i * 13, y: i * 8 })), flake = document.createElement('canvas'); flake.width = flake.height = 8; flake.getContext('2d').fillRect(0, 0, 8, 8); const P = new Path2D('M0 0h4v4z');
    function frame(t) { c.fillStyle = '#012'; c.fillRect(0, 0, 800, 500); c.fillStyle = '#fff'; stars.forEach(([x, y], i) => { c.globalAlpha = 0.5 + 0.5 * Math.sin(t / 300 + i); c.fillRect(x, y, 2, 2); }); c.globalAlpha = 1; for (const f of snow) { f.y = (f.y + 0.6) % 500; ${draw} } requestAnimationFrame(frame); } requestAnimationFrame(frame);</script>`;
  const open = async (html: string) => { const t = await tryPage({ start: 'a.html', steps: [], signal: signal(), command, read: page(html) }); assert.deepEqual(t.faults, []); return { falls: t.seen[0].falls, said: report('a.html', [], t) }; };
  const [none, one, ...fine] = await Promise.all([scene(''), scene('').replace('requestAnimationFrame(frame); }', 'c.fillRect(t / 9 % 800, 300, 9, 9); requestAnimationFrame(frame); }'), scene('c.beginPath(); c.arc(f.x, f.y, 2, 0, 7); c.fill();'), scene('c.save(); c.translate(f.x, f.y); c.fill(P); c.restore();'), scene('c.drawImage(flake, f.x, f.y);'), scene("c.fillText('*', f.x, f.y);")].map(open));
  assert.deepEqual([none.falls, one.falls, ...fine.map(f => f.falls)], [false, false, true, true, true, true]); assert.match(none.said, /\nThe page speaks of snow or rain in its script, but nothing that falls is drawn/); assert.doesNotMatch(fine[0].said, /nothing that falls/);
  // How fast it falls is measured as well: a slider that works, and one that only has a label.
  const faster = await Promise.all(['* speed', ''].map(async k => { const c = ready('Speed slider', spareCheck('Speed slider', 'a.html')!); return judge(c, await tryPage({ start: 'a.html', steps: c.steps, signal: signal(), command, read: page(scene('c.beginPath(); c.arc(f.x, f.y, 2, 0, 7); c.fill();', '<input type=range id=speed min=1 max=3 value=1 oninput="speed = +value"><script>var speed = 1</script>').replace('f.y + 0.6', 'f.y + 0.6 ' + k)) })); }));
  assert.deepEqual(faster.map(f => f.ok), [true, false], JSON.stringify(faster)); assert.equal(faster[1].hint, true);
  // Flakes that are elements of the page, and a page without snow: nothing is said.
  const [html, other] = await Promise.all([scene('', '<i class=snowflake>*</i>'), scene('').replaceAll('snow', 'dust').replaceAll('flake', 'speck')].map(open)); assert.deepEqual([html.falls, other.falls], [undefined, undefined]);
});

test('lights that hang in the air beside the tree are counted, and what cannot be followed is not judged', { skip }, async () => {
  // A house, a tree of one triangle, snow that falls, stars, a thin wire. lights: where they hang. more: what else the page draws.
  const scene = (lights: number[][], more = '') => `<!doctype html><body style="margin:0"><canvas id=c width=1000 height=600></canvas><script>const c = document.getElementById('c').getContext('2d'), lights = ${JSON.stringify(lights)}, snow = Array.from({ length: 60 }, (_, i) => [i * 16, i * 9]);
    function draw() { c.fillStyle = '#012'; c.fillRect(0, 0, 1000, 600); c.fillStyle = '#fff'; c.fillRect(0, 520, 1000, 80); c.fillStyle = '#743'; c.fillRect(100, 300, 300, 220); c.beginPath(); c.moveTo(80, 300); c.lineTo(250, 180); c.lineTo(420, 300); c.closePath(); c.fill();
      c.save(); c.translate(700, 200); c.fillStyle = '#163'; c.beginPath(); c.moveTo(0, 0); c.lineTo(120, 320); c.lineTo(-120, 320); c.fill(); c.restore(); ${more}
      c.strokeStyle = '#333'; c.lineWidth = 1; c.beginPath(); lights.forEach(([x, y]) => c.lineTo(x, y)); c.stroke();
      lights.forEach(([x, y], i) => { const g = c.createRadialGradient(x, y, 0, x, y, 20); g.addColorStop(0, 'red'); g.addColorStop(1, 'transparent'); c.fillStyle = g; c.beginPath(); c.arc(x, y, 20, 0, 7); c.fill(); c.fillStyle = ['#ff0000', '#00ff00', 'rgb(20, 80, 255)'][i % 3]; c.beginPath(); c.arc(x, y, 5, 0, Math.PI * 2); c.fill(); });
      for (const s of snow) { s[1] = (s[1] + 2) % 600; c.fillStyle = '#ff4444'; c.beginPath(); c.arc(s[0], s[1], 3, 0, 7); c.fill(); } requestAnimationFrame(draw); } draw();</script>`;
  const open = async (html: string) => { const t = await tryPage({ start: 'a.html', steps: [], signal: signal(), command, read: page(html) }); assert.deepEqual(t.faults, []); return { t, air: t.seen[0].air, said: report('a.html', [], t) }; };
  const roof = Array.from({ length: 11 }, (_, i) => [90 + i * 32, 300 - 120 + Math.abs(i - 5) * 24 - 4]), tree = [[700, 260], [690, 340], [730, 400], [640, 480]], beside = [[600, 260], [810, 300], [580, 400], [860, 420]];
  const [bad, good, unknown, once] = await Promise.all([open(scene([...roof, ...tree, ...beside])), open(scene([...roof, ...tree])), open(scene([...roof, ...beside], "c.fill(new Path2D('M500 100h400v400h-400z'));")), open(scene([...roof, ...beside]).replace('requestAnimationFrame(draw);', ''))]);
  assert.deepEqual(bad.air, { of: 19, count: 4, some: beside }); assert.match(bad.said, /\n4 of 19 colored lights hang in the air, beside everything else that is drawn, for example at 600,260 and 810,300 and 580,400 and 860,420 /);
  assert.deepEqual(good.air, { of: 15, count: 0, some: [] }); assert.doesNotMatch(good.said, /in the air/); assert.equal(unknown.air, undefined); assert.equal(once.air?.some.filter(p => beside.some(b => b.join() === p.join())).length, 4);
  // All in one color is said; white ones between them are a color too, and a light that changes its color has several.
  const paint = (colors: string) => scene([...roof, ...tree]).replace("['#ff0000', '#00ff00', 'rgb(20, 80, 255)'][i % 3]", colors);
  const [red, mixed, turns] = await Promise.all([open(paint("'#ff3b3b'")), open(paint("i % 3 ? '#ff3b3b' : '#ffffff'")), open(paint("'hsl(' + (performance.now() / 5) % 360 + ',100%,50%)'"))]);
  assert.deepEqual(red.air?.one, ['red', 15]); assert.match(red.said, /\n15 of 15 colored lights have the same color, red\./); assert.deepEqual([mixed.air?.one, turns.air?.one, good.air?.one], [undefined, undefined, undefined]);
  // How fast a number of the page grows is measured there, before and after the slider.
  const slider = await (async () => { const c = ready('Speed slider changes how fast it moves', { page: 'a.html', steps: ['type 3 in #speed'], expect: ['faster: animTime'] }), body = '<!doctype html><input id=speed type=range min=0.5 max=3 step=0.5 value=1><script>let animTime = 0, last = performance.now(); setInterval(() => { const n = performance.now(); animTime += (n - last) / 1000 * SPEED; last = n; }, 16)</script>';
    return Promise.all(['document.getElementById("speed").value', '1'].map(async s => judge(c, await tryPage({ start: 'a.html', steps: c.steps, signal: signal(), command, read: page(body.replace('SPEED', s)) })))); })();
  assert.equal(slider[0].ok, true, slider[0].facts); assert.match(slider[0].facts, /animTime grows by (?:1|0\.9|1\.0)\d* a second/); assert.equal(slider[1].ok, false, slider[1].facts);
  // The line about it is not ticked by counting them, and other lines are not held up by it.
  const line = (what: string, steps: string[] = []) => ready(what, { page: 'a.html', steps, expect: ['js: lights.length >= 15'] }), told = (r: Ready, t: Trial) => judge(r, { ...t, seen: [...t.seen, ...r.steps.map(() => ({ ...t.seen[0], air: undefined, said: 'true' }))] });
  const no = told(line('At least 15 colored bulbs along the roof and a tree'), bad.t); assert.equal(no.ok, false); assert.match(no.facts, /^4 of 19 colored lights hang in the air/);
  assert.equal(told(line('At least 15 colored bulbs along the roof and a tree'), good.t).ok, true); assert.equal(told(line('There are at least 15 bulbs'), bad.t).ok, true);
});
