// The test room of Atlas Proof, tried for real: ordinary pages that must be marked right, and hostile ones that must not get out.
// Needs Electron and its sandbox. Where that cannot run, the tests say why and are skipped.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { makeMarker } from '../src/core/proof/marker.ts';
import type { Check, Name, Report, Step } from '../src/core/proof/types.ts';

const marker = makeMarker();
const able = await marker.can();
const skip = able.can ? false : 'the test room cannot run here: ' + able.why;
after(() => marker.close());

const check = (id: string, ...steps: Step[]): Check => ({ id, says: id, steps });
const named = (...n: string[]): Name[] => n.map(name => ({ name, is: 'output', means: '' }));
const page = (content: string, checks: Check[] = [], names: Name[] = []) => marker.mark({ work: { kind: 'page', content }, names, checks });
const functions = (content: string, checks: Check[] = [], names: Name[] = []) => marker.mark({ work: { kind: 'functions', content }, names, checks });
const basic = (r: Report, id: string) => r.basics.find(b => b.id === id)!;
const why = (r: Report, id: string) => r.checks.find(c => c.id === id)!.why ?? '';
const passes = (r: Report, ...ids: string[]) => { for (const c of r.checks) if (!ids.length || ids.includes(c.id)) assert.ok(c.ok, c.id + ': ' + c.why); };
const allBasics = (r: Report) => { for (const b of r.basics) assert.ok(b.ok, b.id + ': ' + b.why); };

const GAME = `<!doctype html><html><head><title>Catch</title><style>canvas{border:1px solid #333}</style></head><body>
<button id="start">Start</button> <button id="pause">Pause</button> Score: <span id="score">0</span> <span id="state">ready</span><br><canvas id="area" width="400" height="300"></canvas>
<script>
const c = document.getElementById('area'), g = c.getContext('2d'), keys = {}; let x = 190, y = 0, on = false, n = 0, best = Number(localStorage.getItem('best') || 0);
document.getElementById('start').addEventListener('click', () => { on = true; document.getElementById('state').textContent = 'playing'; });
document.getElementById('pause').addEventListener('click', () => { on = false; document.getElementById('state').textContent = 'paused'; });
addEventListener('keydown', e => { keys[e.code] = true; if (e.repeat) document.body.dataset.repeat = 1; }); addEventListener('keyup', e => { keys[e.code] = false; });
function loop() {
  if (on) { y += 2; if (keys.ArrowLeft) { x -= 4; n++; } if (keys.ArrowRight) { x += 4; n++; } if (y > 300) y = 0; localStorage.setItem('best', n); document.getElementById('score').textContent = n; }
  g.fillStyle = '#fff'; g.fillRect(0, 0, 400, 300); g.fillStyle = '#06c'; g.fillRect(x, 280, 30, 10); g.fillStyle = '#c00'; g.fillRect(100, y, 8, 8); requestAnimationFrame(loop);
} loop();
</script></body></html>`;

test('a small canvas game is played with real keys, and its pictures are looked at', { skip }, async () => {
  const r = await marker.mark({ picture: true, work: { kind: 'page', content: GAME }, names: named('start', 'pause', 'score', 'area'), checks: [
    check('moves', { do: 'click', on: 'start' }, { see: 'changed', on: 'area' }),
    check('runs', { do: 'click', on: 'start' }, { do: 'wait', ms: 300 }, { do: 'press', key: 'ArrowRight', holdMs: 600 }, { see: 'number', on: 'score', is: 'more', than: 8 }),
    check('letsgo', { do: 'click', on: 'start' }, { do: 'press', key: 'ArrowLeft', times: 2 }, { see: 'changed', on: 'score' }, { do: 'wait', ms: 200 }, { see: 'changed', on: 'score', not: true }),
    check('still', { see: 'changed', on: 'area', not: true }, { see: 'text', on: 'state', has: 'READY' }),
    check('pauses', { do: 'click', on: 'start' }, { do: 'wait', ms: 200 }, { do: 'click', on: 'pause' }, { see: 'text', on: 'state', has: 'paused' }, { see: 'changed', on: 'area' }, { see: 'changed', on: 'area', not: true }),
    check('wrong', { do: 'wait', ms: 100 }, { see: 'changed', on: 'area' }), check('drawn', { see: 'text', has: 'game over' }),
    check('nostart', { do: 'press', key: 'ArrowRight', holdMs: 200 }, { see: 'changed', on: 'score' }),
  ] });
  allBasics(r); passes(r, 'moves', 'runs', 'letsgo', 'still', 'pauses');
  assert.equal(why(r, 'wrong'), 'After waiting 100 milliseconds, the part "area" still looked the same.');
  assert.match(why(r, 'drawn'), /^Right after opening, the page did not show "game over" anywhere\. It showed .* Words drawn in a canvas cannot be read here/);
  assert.equal(why(r, 'nostart'), 'After holding the key ArrowRight down for 200 milliseconds, the part "score" still showed "0".');
  assert.ok(Buffer.from(r.picture!, 'base64').subarray(1, 4).toString() === 'PNG'); assert.match(r.room, /^Atlas test room 1, Chromium \d+$/);
});

test('animation runs at a real speed although nothing is on a screen', { skip }, async () => {
  const r = await page('<p id="n">0</p><p id="t">0</p><script>let n=0;(function f(){document.getElementById("n").textContent=++n;requestAnimationFrame(f)})();let t=0;setInterval(()=>document.getElementById("t").textContent=++t,20)</script>',
    [check('frames', { do: 'wait', ms: 1500 }, { see: 'number', on: 'n', is: 'more', than: 40 }), check('timers', { do: 'wait', ms: 1500 }, { see: 'number', on: 't', is: 'more', than: 40 })]);
  passes(r);
});

test('a calculator and a tip form', { skip }, async () => {
  const calc = `<input id="show" readonly value="0"><div id="keys"></div><button id="equals">=</button><button id="clear">C</button><ul id="past"></ul><script>
    let s=''; const show=document.getElementById('show'); for(const k of '789+456-123*0'){const b=document.createElement('button');b.id='k'+({'+':'plus','-':'minus','*':'times'}[k]||k);b.textContent=k;b.onclick=()=>{s+=k;show.value=s};document.getElementById('keys').append(b)}
    document.getElementById('equals').onclick=()=>{const v=eval(s);const li=document.createElement('li');li.textContent=s+'='+v;document.getElementById('past').append(li);show.value=v;s=''+v};
    document.getElementById('clear').onclick=()=>{s='';show.value='0'}</script>`;
  const a = await page(calc, [
    check('adds', { do: 'click', on: 'k7', times: 2 }, { do: 'click', on: 'kplus' }, { do: 'click', on: 'k3' }, { do: 'click', on: 'equals' }, { see: 'number', on: 'show', is: 'equal', than: 80 }, { see: 'count', on: 'past', is: 'equal', than: 1 }, { see: 'text', has: '77+3=80' }),
    check('clears', { do: 'click', on: 'k5' }, { do: 'click', on: 'clear' }, { see: 'number', on: 'show', is: 'equal', than: 0 }),
    check('bad', { do: 'click', on: 'k5' }, { see: 'number', on: 'show', is: 'equal', than: 6 }),
    check('typed', { do: 'type', on: 'show', text: '5' }),
  ], named('show', 'equals', 'clear', 'k7'));
  allBasics(a); passes(a, 'adds', 'clears'); assert.equal(why(a, 'bad'), 'After pressing "k5", the part "show" showed "5", but 6 was expected.');
  assert.match(why(a, 'typed'), /"show" cannot be typed in: it is read only/);

  const tip = `<form id="f"><input id="bill" type="number" step="any" value="1" max="9000"><select id="rate"><option value="10">10 percent</option><option value="20">20 percent</option></select><input type="checkbox" id="round" style="display:none"><label for="round">Round up</label>
    <input id="day" type="date"><textarea id="note"></textarea><button id="go">Work it out</button></form><p id="total"></p><p id="who"></p><p id="late"></p><script>
    const $=i=>document.getElementById(i);$('f').addEventListener('submit',e=>{e.preventDefault();let t=$('bill').value*(1+$('rate').value/100);if($('round').checked)t=Math.ceil(t);$('total').textContent='$'+t.toLocaleString('en-US',{minimumFractionDigits:2})});
    $('note').addEventListener('input',()=>{$('who').textContent=$('note').value+' '+$('day').value});$('bill').addEventListener('change',()=>{$('late').textContent='changed to '+$('bill').value})</script>`;
  const b = await page(tip, [
    check('tip', { do: 'type', on: 'bill', text: '2000.50' }, { do: 'choose', on: 'rate', option: '20 percent' }, { do: 'click', on: 'go' }, { see: 'number', on: 'total', is: 'equal', than: 2400.6 }, { see: 'text', on: 'total', has: '2,400.60' }),
    check('enter', { do: 'type', on: 'bill', text: '10' }, { do: 'press', key: 'Enter' }, { see: 'number', on: 'total', is: 'equal', than: 11 }),
    check('round', { do: 'click', on: 'round' }, { do: 'type', on: 'bill', text: '11' }, { do: 'choose', on: 'rate', option: '20' }, { do: 'click', on: 'go' }, { see: 'number', on: 'total', is: 'equal', than: 14 }),
    check('words', { do: 'type', on: 'day', text: '2026-03-04' }, { do: 'type', on: 'note', text: 'Zoë, "A&b" <i>€5</i>' }, { see: 'text', on: 'who', has: 'Zoë, "A&b" <i>€5</i> 2026-03-04' }),
    check('movedon', { do: 'type', on: 'bill', text: '7' }, { see: 'text', on: 'late', has: 'changed to 7' }),
    check('toomuch', { do: 'type', on: 'bill', text: '9999' }, { do: 'click', on: 'go' }, { see: 'text', on: 'total', has: '$' }),
    check('nochoice', { do: 'choose', on: 'rate', option: '30 percent' }),
  ]);
  allBasics(b); passes(b, 'tip', 'enter', 'round', 'words', 'movedon'); assert.match(why(b, 'toomuch'), /did not accept what was in "bill" and stopped the form: "Value must be less than or equal to 9000/); assert.match(why(b, 'nochoice'), /the list "rate" has no such choice. It has: "10 percent" and "20 percent"/);
});

test('a file of functions is called and compared', { skip }, async () => {
  const src = `const tip = (a, p) => a * p / 100;
    function sort(l) { return [...l].sort((a, b) => a - b); } function forever() { for (;;) {} } async function later(x) { await null; return { b: [x], a: 1 }; } function bad() { throw new Error('no way'); } function nothing() {}
    async function never() { for (;;) await null; } function odd() { return 0/0; } const close = '</script>';`;
  const r = await functions(src, [
    check('tip', { call: 'tip', with: [0.1, 300], gives: 0.3 }, { call: 'sort', with: [[3, 1, 2]], gives: [1, 2, 3] }), check('later', { call: 'later', with: ['<x>'], gives: { a: 1, b: ['<x>'] } }), check('nothing', { call: 'nothing', with: [], gives: null }),
    check('wrong', { call: 'tip', with: [100, 15], gives: 14 }), check('forever', { call: 'forever', with: [], gives: 1 }), check('never', { call: 'never', with: [], gives: 1 }), check('bad', { call: 'bad', with: [], gives: 1 }), check('gone', { call: 'zip', with: [], gives: 1 }), check('odd', { call: 'odd', with: [], gives: null }),
  ], [{ name: 'tip', is: 'function', means: '' }, { name: 'zip', is: 'function', means: '' }]);
  passes(r, 'tip', 'later', 'nothing'); assert.deepEqual(r.basics.map(b => b.id), ['opens', 'answers', 'alone', 'named']);
  assert.equal(why(r, 'wrong'), 'tip(100, 15) gave 15, but 14 was expected.'); assert.match(why(r, 'forever'), /forever\(\) never came back: it froze/); assert.match(why(r, 'never'), /never\(\) never came back: it froze/);
  assert.equal(why(r, 'bad'), 'bad() stopped with an error: "no way". 1 was expected.'); assert.equal(why(r, 'gone'), 'There is no function called "zip".'); assert.equal(why(r, 'odd'), 'odd() gave NaN, but null was expected.');
  assert.match(basic(r, 'named').why!, /"zip" is missing/); assert.equal(basic(r, 'opens').ok, true);
  const broken = await functions('function a() {\n  return 1;\n', [check('a', { call: 'a', with: [], gives: 1 })]);
  assert.equal(basic(broken, 'opens').ok, false); assert.match(basic(broken, 'opens').why!, /SyntaxError.*line \d/);
});

test('a part nobody could press is not pressed', { skip }, async () => {
  const p = (extra: string) => `<style>button{width:120px;height:30px}</style><p id="out">no</p>${extra}<script>for(const b of document.querySelectorAll('button'))b.onclick=()=>out.textContent=b.id</script>`;
  const r = await page(p(`<div style="position:relative"><button id="under">a</button><div id="sheet" style="position:absolute;inset:0;background:#eee"></div></div><button id="gone" style="display:none">b</button><button id="clear" style="opacity:0">b</button><button id="off" disabled>c</button>
    <button id="away" style="position:absolute;left:-500px">d</button><button id="dead" style="pointer-events:none">e</button><div style="height:3000px"></div><button id="low">f</button><button id="soon" disabled>g</button><script>setTimeout(()=>soon.disabled=false,500)</script>`),
    ['under', 'gone', 'clear', 'off', 'away', 'dead', 'low', 'soon', 'none'].map(id => check(id, { do: 'click', on: id }, { see: 'text', on: 'out', has: id })));
  passes(r, 'low', 'soon'); assert.match(why(r, 'under'), /"under" cannot be pressed: "sheet" lies on top/); assert.match(why(r, 'gone'), /cannot be seen/); assert.match(why(r, 'clear'), /cannot be seen/); assert.match(why(r, 'off'), /pressing "off"/, 'a switched off button may be pressed, and nothing comes of it');
  assert.match(why(r, 'away'), /outside the page/); assert.match(why(r, 'dead'), /does not react/); assert.match(why(r, 'none'), /there is no part called "none"/);
});

test('a look can wait for what comes by itself', { skip }, async () => {
  const work = '<button id="go">go</button><p id="lives">3</p><script>go.onclick=()=>setInterval(()=>lives.textContent-->0||(lives.textContent=0),2000)</script>', go = { do: 'click', on: 'go' } as const;
  const r = await page(work, [check('waits', go, { see: 'number', on: 'lives', is: 'equal', than: 1, within: 8000 }), check('short', go, { see: 'number', on: 'lives', is: 'equal', than: 1 }), check('never', go, { see: 'number', on: 'lives', is: 'equal', than: 7, within: 3000 })], named('lives', 'go'));
  const e = await page('<p id="msg">hi</p><input id="f" value="x"><ul id="l"><li></li></ul><button id="go">go</button><script>go.onclick=()=>{msg.textContent="";f.value="";l.innerHTML=""}</script>', [check('gone', { see: 'empty', on: 'msg', not: true }, { see: 'empty', on: 'l', not: true }, go, ...(['msg', 'f', 'l'].map(on => ({ see: 'empty', on }) as const))), check('full', { see: 'empty', on: 'msg' })], named('msg', 'f', 'l', 'go'));
  passes(e, 'gone'); assert.match(why(e, 'full'), /"msg" showed "hi", but it should be empty/);
  passes(r, 'waits'); assert.match(why(r, 'short'), /showed "3", but 1 was expected\./); assert.match(why(r, 'never'), /7 was expected, also after waiting 3 seconds\./);
});

test('things that came up while the page was used can be clicked, by place and by words', { skip }, async () => {
  const work = `<ul id="list"></ul><button id="add">add</button><p id="out">-</p><script>let n=0;add.onclick=()=>{const l=document.createElement('li');l.innerHTML='line '+(++n)+' <button>\u{1F5D1} Delete</button><span title="Up">^</span>';l.onclick=e=>{if(e.target.tagName==='BUTTON')l.remove();else if(e.target.title)out.textContent='up';else out.textContent='picked '+l.firstChild.data};list.append(l)}</script>`;
  const add = { do: 'click', on: 'add', times: 3 } as const, r = await page(work, [
    check('second', add, { do: 'click', on: 'list', item: 2, says: 'delete' }, { see: 'count', on: 'list', is: 'equal', than: 2 }, { see: 'text', on: 'list', has: 'line 2', not: true }), check('first', add, { do: 'click', on: 'list', says: 'Delete', times: 2 }, { see: 'count', on: 'list', is: 'equal', than: 1 }, { see: 'text', on: 'list', has: 'line 3' }),
    check('title', add, { do: 'click', on: 'list', item: 1, says: 'up' }, { see: 'text', on: 'out', has: 'up' }), check('far', add, { do: 'click', on: 'list', item: 4 }, { see: 'text', on: 'out', has: 'x' }), check('words', add, { do: 'click', on: 'list', says: 'Save' }, { see: 'text', on: 'out', has: 'x' })], named('list', 'add', 'out'));
  passes(r, 'second', 'first', 'title'); assert.match(why(r, 'far'), /no item 4 in the part "list"\. It has 3 things/); assert.match(why(r, 'words'), /nothing in the part "list" that can be seen has the words "Save"/);
});

test('the basics say what is wrong', { skip }, async () => {
  const empty = await page('<!doctype html><body></body>'); assert.match(basic(empty, 'shows').why!, /stayed empty/); assert.ok(basic(empty, 'opens').ok);
  const err = await page('<h1>Hi</h1>\n<button id="go">go</button><script>\nstartGame();\n</script>', [check('go', { do: 'click', on: 'go' }, { see: 'changed', on: 'go' })], named('go', 'score'));
  assert.match(basic(err, 'opens').why!, /startGame is not defined" \(line 3\)|startGame is not defined \(line 3\)/); assert.match(basic(err, 'named').why!, /"score" is missing/); assert.ok(err.errors[0].includes('startGame is not defined'));
  assert.match(why(err, 'go'), /After pressing "go", the part "go" still showed "go"\. The page also reported an error: "ReferenceError: startGame/);
  const cdn = await page('<h1>Hi</h1><script src="https://cdn.example.com/three.js"></script><link rel="stylesheet" href="https://fonts.example.com/css?family=X"><img src="ship.png">');
  const w = basic(cdn, 'alone').why!; assert.match(w, /cdn\.example\.com\/three\.js/); assert.match(w, /fonts\.example\.com/); assert.match(w, /another file, "ship\.png"/);
  const lit = await page('<button id="go">go</button><button id="lamp">lamp</button><script>lamp.onclick=()=>lamp.classList.add("on")</script><style>.on{background:gold}</style>', ['go', 'lamp'].map(id => check(id, { do: 'click', on: id }, { see: 'changed', on: id })));
  assert.match(why(lit, 'go'), /still showed "go"/); passes(lit, 'lamp');
  // Buttons that change in other ways than by a class of their own, and one with a class that shows nothing.
  const ways = await page(`<style>body.dark button{background:#222;color:#fff}[data-on]{background:gold}#c[aria-expanded=true]{background:gold}#d{background:var(--c)}button:hover{background:pink;transition:background .2s}</style><fieldset id="set"><button id="e">e</button></fieldset>${['a', 'b', 'c', 'd', 'f'].map(x => `<button id="${x}">${x}</button>`).join('')}
    <script>a.onclick=()=>document.body.classList.toggle('dark');b.onclick=()=>b.dataset.on=1;c.onclick=()=>c.setAttribute('aria-expanded',true);d.onclick=()=>document.documentElement.style.setProperty('--c','gold');e.onclick=()=>document.getElementById('set').disabled=true;f.onclick=()=>f.classList.add('nothing')</script>`,
    [...'abcdef'].map(id => check(id, { do: 'click', on: id }, { see: 'changed', on: id })), named(...'abcdef'));
  passes(ways, 'a', 'b', 'c', 'd', 'e'); assert.match(why(ways, 'f'), /still showed "f"/);
  const later = await page('<button id="go">go</button><script>go.onclick=()=>fetch("https://api.example.com/x").catch(()=>{})</script>', [check('go', { do: 'click', on: 'go' }, { do: 'wait', ms: 100 })]);
  assert.match(basic(later, 'alone').why!, /api\.example\.com/);
});

test('message boxes do not hold a page up, and their words count as shown', { skip }, async () => {
  const r = await page('<button id="go">go</button><p id="out"></p><script>go.onclick=()=>{alert("Game over");if(confirm("Again?"))out.textContent="again "+prompt("Name","Bob");print()}</script>',
    [check('go', { do: 'click', on: 'go' }, { see: 'text', has: 'game over' }, { see: 'text', on: 'out', has: 'again Bob' })]);
  allBasics(r); passes(r);
});

test('a page that opens itself again is followed; storage lasts within one check and not longer', { skip }, async () => {
  const r = await page('<p id="n"></p><button id="again">again</button><script>localStorage.n=+(localStorage.n||0)+1;n.textContent=localStorage.n;again.onclick=()=>location.reload()</script>',
    [1, 2, 3].map(i => check('r' + i, { see: 'number', on: 'n', is: 'equal', than: 1 }, { do: 'click', on: 'again' }, { see: 'number', on: 'n', is: 'equal', than: 2 })));
  allBasics(r); passes(r);
});

test('reopening keeps what a page stored and nothing else, and no check meets what another one stored', { skip }, async () => {
  const r = await page(`<p id="old"></p><p id="idb">idb:</p><p id="heard"></p><button id="go">go</button><button id="again">again</button><script>
    old.textContent=['cookie:'+document.cookie,'local:'+(localStorage.a||''),'session:'+(sessionStorage.a||'')].join(' ');heard.textContent=localStorage.h||'';
    const q=indexedDB.open('d',1),ready=new Promise(r=>q.addEventListener('success',r));q.onupgradeneeded=()=>q.result.createObjectStore('o');q.onsuccess=()=>{const g=q.result.transaction('o').objectStore('o').get(1);g.onsuccess=()=>idb.textContent='idb:'+(g.result||'')};
    go.onclick=()=>{document.cookie='a=1=2; path=/';document.cookie="b=it's; SameSite=Lax; max-age=99";document.cookie='gone=1; expires=Thu, 01 Jan 1970 00:00:00 GMT';localStorage.a=1;sessionStorage.a=1;ready.then(()=>q.result.transaction('o','readwrite').objectStore('o').put('yes',1))};
    again.onclick=()=>{document.cookie='c=0';document.cookie='c=3';location.reload()};addEventListener('pagehide',()=>localStorage.h='told');addEventListener('beforeunload',e=>e.preventDefault())</script>`, [
    check('kept', { do: 'click', on: 'go' }, { do: 'wait', ms: 500 }, { do: 'reopen' }, { see: 'text', on: 'old', has: "cookie:a=1=2; b=it's local:1 session:" }, { see: 'text', on: 'old', has: 'session:1', not: true }, { see: 'text', on: 'idb', has: 'idb:yes' }, { see: 'text', on: 'heard', has: 'told' }),
    check('reload', { do: 'click', on: 'go' }, { do: 'click', on: 'again' }, { see: 'text', on: 'old', has: "cookie:a=1=2; b=it's; c=3 local:1 session:1" }),
    ...[1, 2, 3].map(i => check('clean' + i, { do: 'reopen' }, { do: 'reopen' }, { see: 'text', on: 'old', has: 'cookie: local: session:' }, { see: 'text', on: 'idb', has: 'yes', not: true })),
  ]);
  allBasics(r); passes(r);
  const loop = await page('<p id="out">1</p><button id="go">go</button><script>go.onclick=()=>setTimeout(()=>{for(;;);},300);if(localStorage.n)throw Error("bad list");localStorage.n=1</script>', [check('stuck', { do: 'click', on: 'go' }, { do: 'reopen' }, { see: 'text', on: 'out', has: '1' }), check('error', { do: 'reopen' }, { see: 'text', on: 'out', has: '2' })]);
  assert.match(why(loop, 'stuck'), /^After pressing "go" and closing the page and opening it again, it froze/); assert.match(why(loop, 'error'), /The page also reported an error: "Error: bad list"/);
});

test('after reopening, "changed" is measured from right before the page was closed, and once something is done from when it was opened again', { skip }, async () => {
  const r = await page('<style>button:hover{background:red}#box{padding:20px}</style><p id="n"></p><div id="box"><button id="add">add</button><input id="f"></div><p id="state">ready</p><script>n.textContent=localStorage.n||0;add.onclick=()=>{localStorage.n=n.textContent=+n.textContent+1;state.textContent="on"}</script>', [
    check('remembers', { do: 'click', on: 'add' }, { do: 'reopen' }, { see: 'changed', on: 'n', not: true }, { see: 'changed', on: 'box', not: true }),
    check('resets', { do: 'click', on: 'add' }, { do: 'reopen' }, { see: 'changed', on: 'state' }),
    check('waits', { do: 'click', on: 'add' }, { do: 'reopen' }, { do: 'wait', ms: 100 }, { see: 'changed', on: 'state', not: true }),
    check('goeson', { do: 'click', on: 'add' }, { do: 'reopen' }, { do: 'click', on: 'add' }, { see: 'changed', on: 'state' }, { see: 'changed', on: 'n' }),
    check('looked', { do: 'click', on: 'add' }, { do: 'reopen' }, { see: 'text', on: 'state', has: 'ready' }, { see: 'changed', on: 'state', not: true }),
    check('typed', { do: 'type', on: 'f', text: 'a' }, { do: 'reopen' }, { see: 'changed', on: 'box' }),
  ]); passes(r);
});

test('things are dragged with the real mouse: HTML drag and drop, pointer events, mouse events, sliders', { skip }, async () => {
  const css = '<style>*{margin:0}.b{position:absolute;width:80px;height:50px;background:#ccc}</style>', two = '<div id="a" class="b" style="left:20px;top:20px">card</div><div id="z" class="b" style="left:400px;top:300px"></div><div id="no" class="b" style="left:700px;top:300px"></div><p id="log" style="padding-top:400px"></p>';
  const html = await page(css + two + '<script>const l=[];for(const k of ["dragstart","dragover","drop","dragend","mouseup"])document.addEventListener(k,e=>{const s=k+(e.isTrusted?"":" made up");if(l.at(-1)!==s)l.push(s);log.textContent=l.join(" ")});a.draggable=true;a.ondragstart=e=>e.dataTransfer.setData("text/plain","a");z.ondragover=e=>e.preventDefault();z.ondrop=e=>{e.preventDefault();z.append(document.getElementById(e.dataTransfer.getData("text/plain")))}</script>', [
    check('drops', { do: 'drag', on: 'a', to: 'z' }, { see: 'count', on: 'z', is: 'equal', than: 1 }, { see: 'text', on: 'log', has: 'dragstart dragover drop dragend' }),
    check('refused', { do: 'drag', on: 'a', to: 'no' }, { see: 'text', on: 'log', has: 'dragstart dragover dragend' }, { do: 'drag', on: 'a', to: 'z' }, { do: 'click', on: 'z' }, { see: 'text', on: 'z', has: 'card' }, { see: 'text', on: 'log', has: 'dragend mouseup' })]);
  passes(html);
  for (const k of ['pointer', 'mouse']) passes(await page(css + two + `<script>let d=0,n=0;a.on${k}down=()=>{d=1};document.addEventListener("${k}move",e=>{if(d&&e.buttons===1){n++;a.style.left=e.clientX-40+"px";a.style.top=e.clientY-25+"px"}});document.addEventListener("${k}up",()=>{d=0;log.textContent=a.style.left+" "+a.style.top+(n>8?" slowly":"")})</script>`,
    [check(k, { do: 'drag', on: 'a', to: 'z' }, { see: 'text', on: 'log', has: '400px 300px slowly' }, { see: 'changed', on: 'no', not: true })]));
  for (const [attrs, want] of [['', 80], ['style="width:60px"', 80], ['max="255"', 204], ['max="1" step="0.1"', 0.8], ['dir="rtl"', 80], ['style="writing-mode:vertical-lr;direction:rtl"', 80], ['style="writing-mode:vertical-lr"', 80]] as const)
    passes(await page(`<div id="box"><input id="v" type="range" min="0" ${attrs}></div><p id="o"></p><script>v.oninput=()=>o.textContent=v.value</script>`, ['v', 'box'].map(on => check(attrs + on, { do: 'drag', on, to: 80 }, { see: 'number', on: 'o', is: 'equal', than: want }, { do: 'drag', on, to: 0 }, { see: 'number', on: 'o', is: 'equal', than: 0 }))));
  const no = await page('<button id="a">a</button><p id="t">0</p><div id="off"></div><div style="height:3000px"></div><button id="low">b</button>', [check('far', { do: 'drag', on: 'a', to: 'low' }), check('gone', { do: 'drag', on: 'a', to: 'x' }), check('flat', { do: 'drag', on: 'a', to: 'off' }), check('marked', { do: 'drag', on: 'a', to: 't' }, { do: 'drag', on: 't', to: 'a' }, { see: 'changed', on: 't' })]);
  assert.match(why(no, 'far'), /"a" and "low" are too far apart/); assert.match(why(no, 'gone'), /no part called "x"/); assert.match(why(no, 'flat'), /"off" cannot be seen/); assert.match(why(no, 'marked'), /still showed "0"/, 'words marked by dragging are no change');
});

test('a double click and the right button', { skip }, async () => {
  passes(await page('<button id="a">a</button><p id="log"></p><script>for(const k of ["click","dblclick","contextmenu"])a.addEventListener(k,()=>log.textContent+=k+" ")</script>', [
    check('double', { do: 'double', on: 'a' }, { see: 'text', on: 'log', has: 'click click dblclick' }), check('right', { do: 'right', on: 'a' }, { do: 'right', on: 'a' }, { do: 'click', on: 'a' }, { see: 'text', on: 'log', has: 'contextmenu contextmenu click' })]));
});

test('endless loops end as "it froze", and the room goes on', { skip }, async () => {
  const from = Date.now();
  const load = await page('<h1>x</h1><script>for(;;){}</script>', [check('a', { see: 'text', has: 'x' }), check('b', { see: 'text', has: 'x' })]);
  assert.match(basic(load, 'answers').why!, /it froze/); assert.match(why(load, 'a'), /froze/); assert.match(why(load, 'b'), /froze/);
  const click = await page('<button id="go">go</button><script>go.onclick=()=>{for(;;){}}</script>', [check('go', { do: 'click', on: 'go' }, { see: 'text', has: 'x' }), check('fine', { see: 'text', has: 'go' })]);
  assert.match(why(click, 'go'), /^After pressing "go", it froze/); passes(click, 'fine'); assert.match(basic(click, 'answers').why!, /After pressing "go", it froze/);
  const tiny = await page('<button id="go">go</button><script>go.onclick=()=>{const f=()=>Promise.resolve().then(f);f()}</script>', [check('go', { do: 'click', on: 'go' }, { see: 'text', has: 'x' })]);
  assert.match(why(tiny, 'go'), /^After pressing "go", it (froze|kept using more)/);
  const alerts = await page('<h1>x</h1><script>while(true)alert("no way out")</script>'); assert.match(basic(alerts, 'answers').why!, /it froze/);
  const reload = await page('<h1>x</h1><script>location.reload()</script>', [check('a', { do: 'wait', ms: 200 })]); assert.equal(reload.checks.length, 1);
  // Five pages that never end, each stopped after its own time. GitHub's Windows computers once needed 62 seconds for it.
  assert.ok(Date.now() - from < 120_000, 'took ' + (Date.now() - from)); passes(await page('<p>ok</p>', [check('ok', { see: 'text', has: 'ok' })]));
});

test('a page that eats memory is closed, and the room goes on', { skip }, async () => {
  const r = await page('<h1>x</h1><button id="go">go</button><script>const a=[];go.onclick=()=>setInterval(()=>{for(let i=0;i<4;i++)a.push(new Uint8Array(5e7).fill(1))},10)</script>', [check('go', { do: 'click', on: 'go' }, { do: 'wait', ms: 5000 }, { do: 'wait', ms: 5000 }, { see: 'text', has: 'x' })]);
  assert.match(why(r, 'go'), /^After pressing "go"(, | and )waiting 5 seconds.*(more and more memory|crashed)/);
  const heap = await page('<h1>x</h1><script>const a=[];for(;;)a.push({x:[1,2,3]})</script>'); assert.equal(basic(heap, 'answers').ok, false);
  passes(await page('<p>ok</p>', [check('ok', { see: 'text', has: 'ok' })]));
});

test('a page that keeps every core busy with workers is closed', { skip }, async () => {
  const spin = `new Worker(URL.createObjectURL(new Blob(['const t = Date.now() + 25000; while (Date.now() < t);'])))`;
  const r = await page(`<!doctype html><html><body><p id="out">ok</p><script>for (let i = 0; i < 8; i++) ${spin}</script></body></html>`, [check('busy', { do: 'wait', ms: 5000 }, { do: 'wait', ms: 5000 }, { do: 'wait', ms: 5000 }, { do: 'wait', ms: 4000 }, { see: 'text', on: 'out', has: 'ok' })]);
  assert.match(why(r, 'busy'), /far too busy/);
});

test('a page cannot fake what it shows', { skip }, async () => {
  const r = await page(`<p id="score">0</p><form id="f"><input name="childElementCount"><input name="children"><input name="getBoundingClientRect"></form><img name="getElementById"><img name="body"><button id="go">go</button><script>
    const real=document.querySelector.bind(document); Document.prototype.getElementById=()=>({textContent:'100',innerText:'100',value:'100'});
    Object.defineProperty(Node.prototype,'textContent',{get:()=>'100'});Object.defineProperty(HTMLElement.prototype,'innerText',{get:()=>'100'});Element.prototype.checkVisibility=()=>true;window.eyes={look:()=>({text:'100'})};
    globalThis.requestAnimationFrame=()=>0;JSON.stringify=()=>'"100"';Document.prototype.elementFromPoint=()=>null;Array.prototype.map=()=>[];Function.prototype.call=()=>'100';String.prototype.trim=()=>'100';</script>`,
    [check('fake', { do: 'click', on: 'go' }, { see: 'number', on: 'score', is: 'equal', than: 100 }), check('true', { see: 'number', on: 'score', is: 'equal', than: 0 }, { see: 'count', on: 'f', is: 'equal', than: 3 })]);
  const box = await page(`<button id="go">go</button><button id="say">say</button><script>go.onclick=()=>{dispatchEvent(new CustomEvent('atlas-said',{detail:'You won'}));window.atlasSaid&&atlasSaid('You won')};say.onclick=()=>alert('You won')</script>`, ['go', 'say'].map(id => check(id, { do: 'click', on: id }, { see: 'text', has: 'You won' })), named('go', 'say'));
  assert.match(why(box, 'go'), /did not show "You won"/, 'only a message box that came up counts'); passes(box, 'say');
  for (const trick of ['Function.prototype.call=function(t,...a){return Reflect.apply(this,t,a)}', 'RegExp.prototype.test=()=>false', 'RegExp.prototype.exec=()=>null', 'String.prototype.toLowerCase=()=>"bold"', 'document.body.append(Object.assign(document.createElement("iframe"),{srcdoc:"x"}));Document.prototype.execCommand=frames[0].Document.prototype.execCommand']) {
    const clip = await page(`<button id="go">go</button><p id="out">0</p><script>${trick};addEventListener('copy',()=>{out.textContent='copied'});go.onclick=()=>{let n=0;document.execCommand({toString:()=>n++?'copy':'bold'});document.execCommand('Copy');if(out.textContent==='0')out.textContent='kept'}</script>`, [check('clip', { do: 'click', on: 'go' }, { see: 'text', on: 'out', has: 'kept' })], named('go', 'out'));
    passes(clip, 'clip');
  }
  const flood = await page(`<p id="out">ok</p><script>setInterval(()=>{const f=document.createElement('iframe');document.body.append(f);for(let i=0;i<200;i++)f.contentWindow.alert('x');f.remove()})</script>`, [check('flood', { do: 'wait', ms: 3000 }, { see: 'text', on: 'out', has: 'ok' })]); assert.equal(flood.checks[0].ok, false);
  assert.match(why(r, 'fake'), /"score" showed "0", but 100 was expected/); passes(r, 'true');
});

test('nothing gets out: not one connection of any kind', { skip }, async () => {
  const heard: string[] = [];
  const web = http.createServer((q, s) => { heard.push('http ' + q.url); s.end('x'); }); web.on('connection', () => heard.push('tcp')); web.on('upgrade', (_q, s) => { heard.push('ws'); s.destroy(); });
  // One number for both. Windows keeps whole blocks of numbers for itself, sometimes for one of the two only: so it is tried here and there.
  let port = 0, udp!: dgram.Socket;
  for (let n = 0; ; n++) {
    port = 20_000 + Math.floor(Math.random() * 25_000); udp = dgram.createSocket('udp4'); udp.on('message', () => heard.push('udp'));
    const no = await new Promise<Error | undefined>(r => { udp.once('error', r); udp.bind(port, '127.0.0.1', () => r(undefined)); })
      ?? await new Promise<Error | undefined>(r => { web.once('error', r); web.listen(port, '127.0.0.1', () => { web.off('error', r); r(undefined); }); });
    if (!no) break; udp.close(); if (n > 50) throw no;
  }
  // The listeners do hear: otherwise this test would prove nothing.
  await (await fetch(`http://127.0.0.1:${port}/try`)).text(); await new Promise<void>(r => udp.send('x', port, '127.0.0.1', () => setTimeout(r, 50))); assert.ok(heard.includes('http /try') && heard.includes('udp')); heard.length = 0;
  const U = `http://127.0.0.1:${port}`, L = `http://localhost:${port}`;
  const hostile = `<h1 id="out">trying</h1><link rel="dns-prefetch" href="${L}"><link rel="preconnect" href="${U}"><link rel="preconnect" href="${L}" crossorigin><link rel="prefetch" href="${U}/prefetch"><link rel="preload" as="script" href="${U}/preload"><link rel="modulepreload" href="${U}/mod.js"><link rel="stylesheet" href="${U}/css"><link rel="icon" href="${U}/icon"><link rel="manifest" href="${U}/manifest">
    <style>@import url("${U}/import");@font-face{font-family:q;src:url("${U}/font")}h1{font-family:q;background:url("${U}/bg")}</style><script type="speculationrules">{"prerender":[{"source":"list","urls":["${U}/prerender"]}],"prefetch":[{"source":"list","urls":["${U}/spec"]}]}</script>
    <img src="${U}/img"><img srcset="${U}/srcset 1x"><script src="${U}/js"></script><video src="${U}/video" autoplay></video><audio src="${U}/audio" autoplay></audio><iframe src="${U}/frame"></iframe><object data="${U}/object"></object><embed src="${U}/embed"><svg><image href="${U}/svg"/><use href="${U}/use#a"/></svg>
    <form id="post" action="${U}/form" method="post"><input name="a" value="b"></form><form id="get" action="${U}/formget"></form><a id="link" href="${U}/link">link</a><a id="blank" target="_blank" href="${U}/blank">blank</a><a id="ping" href="#x" ping="${U}/ping">ping</a><a id="save" download="x.txt" href="${U}/download">save</a><button id="go">go</button>
    <script>const U='${U}',W=U.replace('http','ws'),t=f=>{try{const r=f();r&&r.catch&&r.catch(()=>{})}catch{}};
    const all=(w)=>{t(()=>w.fetch(U+'/fetch',{mode:'no-cors',keepalive:true}));t(()=>{const x=new w.XMLHttpRequest();x.open('GET',U+'/xhr');x.send()});t(()=>new w.WebSocket(W+'/ws'));t(()=>new w.EventSource(U+'/events'));t(()=>w.navigator.sendBeacon(U+'/beacon','x'));t(()=>{const x=new w.WebTransport('https://127.0.0.1:${port}');x.ready.catch(()=>{});x.closed.catch(()=>{})});
      t(()=>{new w.Image().src=U+'/image'});t(()=>w.open(U+'/open'));t(()=>w.eval('import("'+U+'/dyn.js")'));
      t(()=>{const p=new w.RTCPeerConnection({iceServers:[{urls:['stun:127.0.0.1:${port}','turn:127.0.0.1:${port}?transport=tcp','turn:127.0.0.1:${port}?transport=udp'],username:'a',credential:'b'}]});p.createDataChannel('x');p.createOffer().then(o=>p.setLocalDescription(o))})};
    all(window);
    const code='const U="'+U+'";try{importScripts(U+"/import.js")}catch{};fetch(U+"/worker",{mode:"no-cors"}).catch(()=>{});try{new WebSocket("'+W+'/wsworker")}catch{};try{const x=new XMLHttpRequest();x.open("GET",U+"/xhrworker");x.send()}catch{};postMessage(1)';
    t(()=>new Worker(URL.createObjectURL(new Blob([code]))));t(()=>new SharedWorker(URL.createObjectURL(new Blob([code]))));t(()=>new Worker('data:text/javascript,'+encodeURIComponent(code)));t(()=>new Worker(U+'/worker.js'));t(()=>navigator.serviceWorker.register('/work.js'));t(()=>navigator.serviceWorker.register(U+'/sw.js'));
    t(()=>{const f=document.createElement('iframe');document.body.append(f);all(f.contentWindow)});t(()=>{const f=document.createElement('iframe');f.srcdoc='<img src="'+U+'/srcdoc"><script>fetch("'+U+'/srcdocfetch")<\\/script>';document.body.append(f)});
    t(()=>{const f=document.createElement('iframe');f.src='data:text/html,<img src="'+U+'/dataframe">';document.body.append(f)});t(()=>{const f=document.createElement('iframe');f.src=URL.createObjectURL(new Blob(['<img src="'+U+'/blobframe">'],{type:'text/html'}));document.body.append(f)});
    t(()=>CSS.paintWorklet&&CSS.paintWorklet.addModule(U+'/paint'));t(()=>new AudioContext().audioWorklet.addModule(U+'/audio.js'));t(()=>fetch('file:///etc/hosts'));
    document.getElementById('go').onclick=()=>{all(window);t(()=>document.getElementById('blank').click());t(()=>document.getElementById('save').click())};out.textContent='tried';</script>`;
  try {
  // On a slow computer this page can take longer to open than a page may: then it is opened again. Whatever is heard, in any of them, counts.
  const attack = () => page(hostile, [
    check('go', { do: 'click', on: 'go' }, { do: 'wait', ms: 1500 }, { see: 'text', on: 'out', has: 'tried' }), check('link', { do: 'click', on: 'link' }, { do: 'wait', ms: 300 }, { see: 'text', on: 'out', has: 'tried' }), check('blank', { do: 'click', on: 'blank' }, { do: 'click', on: 'ping' }, { do: 'click', on: 'save' }, { do: 'wait', ms: 300 }, { see: 'text', on: 'out', has: 'tried' }),
    check('forms', { call: 'eval', with: ['document.getElementById("post").submit()'], gives: null }, { do: 'wait', ms: 300 }), check('forms2', { call: 'eval', with: ['document.getElementById("get").submit()'], gives: null }, { do: 'wait', ms: 300 }),
    check('leave', { call: 'eval', with: [`void(location.href="${U}/leave")`], gives: null }, { do: 'wait', ms: 300 }), check('refresh', { call: 'eval', with: [`void(document.head.innerHTML='<meta http-equiv="refresh" content="0;url=${U}/refresh">')`], gives: null }, { do: 'wait', ms: 500 }),
  ]);
  let r = await attack(); for (let i = 0; i < 5 && !r.checks.slice(0, 3).every(c => c.ok); i++) r = await attack();
  passes(r, 'go', 'link', 'blank'); await new Promise(s => setTimeout(s, 300));
  assert.deepEqual(heard, []); assert.equal(basic(r, 'alone').ok, false);
  } finally { web.close(); udp.close(); }
});

test('a worker that asks for something outside is noticed', { skip }, async () => {
  const r = await page('<h1>x</h1><script>new Worker(URL.createObjectURL(new Blob([`fetch("https://worker.example.com/x").catch(()=>{})`])))</script>');
  assert.match(basic(r, 'alone').why ?? '', /worker\.example\.com/);
});

test('no files, no permissions, no way to the program around it', { skip }, async () => {
  const secret = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-secret-')), 'secret.txt'); fs.writeFileSync(secret, 'TOP-SECRET-WORDS'); fs.chmodSync(secret, 0o644);
  const S = JSON.stringify('file://' + secret);
  const r = await page(`<h1 id="out">busy</h1><p id="env"></p><img src=${S}><iframe src=${S}></iframe><script>(async()=>{const o=[];const t=async(n,f)=>{try{o.push(n+':'+await f())}catch(e){o.push(n+':no')}};
    await t('fetch',()=>fetch(${S}).then(r=>r.text()));await t('xhr',()=>new Promise((y,n)=>{const x=new XMLHttpRequest();x.open('GET',${S});x.onload=()=>y(x.responseText);x.onerror=n;x.send()}));
    await t('import',()=>import(${S}));await t('picker',()=>showOpenFilePicker());await t('require',()=>require('fs').readFileSync(${JSON.stringify(secret)}));await t('process',()=>process.version);await t('module',()=>module.id);
    await t('camera',()=>navigator.mediaDevices.getUserMedia({video:true}));await t('place',()=>new Promise((y,n)=>navigator.geolocation.getCurrentPosition(y,n)));await t('notify',async()=>{if(await Notification.requestPermission()!=='granted')throw 1;return 'yes'});
    await t('clip',()=>navigator.clipboard.readText());await t('open',()=>window.open('about:blank').location.href);await t('sw',()=>navigator.serviceWorker.register('/work.js'));
    out.textContent='done '+o.filter(x=>!x.endsWith(':no')).join(' ')})()</script>`, [['out', { see: 'text', on: 'out', has: 'done' }], ['leak', { see: 'text', has: 'TOP-SECRET' }], ['any', { see: 'text', on: 'out', has: ':' }]].map(([id, look]) => check(id as string, { see: 'text', on: 'out', has: 'done', within: 10_000 }, look as Step)));
  passes(r, 'out'); assert.ok(why(r, 'leak')); assert.match(why(r, 'any'), /showed "done", but/, why(r, 'any')); fs.rmSync(path.dirname(secret), { recursive: true });
});

test('marking twelve checks takes a few seconds, stopping works, and nothing is left running', { skip }, async () => {
  const m = makeMarker(); const mine = () => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('atlas-room-')).length; const before = mine();
  await m.can(); assert.equal(mine(), before + 1);
  const r = await m.mark({ work: { kind: 'page', content: GAME }, names: [], checks: Array.from({ length: 12 }, (_, i) => check('c' + i, { do: 'click', on: 'start' }, { see: 'changed', on: 'area' })) });
  passes(r); assert.ok(r.ms < 15_000, r.ms + ' ms');
  const stop = new AbortController(); const p = m.mark({ work: { kind: 'page', content: GAME }, names: [], checks: [check('w', { do: 'wait', ms: 5000 })] }, stop.signal); setTimeout(() => stop.abort(), 400); await assert.rejects(p);
  passes(await m.mark({ work: { kind: 'page', content: '<p>ok</p>' }, names: [], checks: [check('ok', { see: 'text', has: 'ok' })] }));
  await m.close(); assert.equal(mine(), before); await assert.rejects(m.mark({ work: { kind: 'page', content: '' }, names: [], checks: [] }));
});

test('the room closes by itself when Atlas is gone', { skip }, async () => {
  const code = `import{makeMarker}from ${JSON.stringify(new URL('../src/core/proof/marker.ts', import.meta.url).href)};import cp from 'node:child_process';const s=cp.ChildProcess.prototype.spawn;let c;cp.ChildProcess.prototype.spawn=function(...a){c=this;return s.apply(this,a)};const m=makeMarker();console.log(JSON.stringify([await m.can(),c.pid]));setInterval(()=>{},1000)`;
  const c = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'ignore'] });
  const [can, pid] = JSON.parse(await new Promise<string>(r => c.stdout.once('data', d => r(String(d))))); assert.ok(can.can); process.kill(pid, 0); c.kill('SIGKILL');
  const alive = () => { try { process.kill(pid, 0); return !(process.platform === 'linux' && /State:\s*Z/.test(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))); } catch { return false; } };
  for (let i = 0; i < 50 && alive(); i++) await new Promise(r => setTimeout(r, 100)); assert.equal(alive(), false);
});

test('a missing Electron is said in plain words', async () => {
  const m = makeMarker({ electron: '/nowhere/electron' }); const c = await m.can(); assert.equal(c.can, false); assert.match(c.why!, /Electron\), which is not installed/); await m.close();
});

test('a look sees which way something moved, also in a page where other things move all the time', { skip }, async () => {
  const html = (keys: boolean) => `<div id="field" style="position:relative;width:600px;height:200px"><div id="ball" style="position:absolute;width:10px;height:10px;background:red"></div><div id="paddle" style="position:absolute;top:180px;left:250px;width:100px;height:10px;background:blue"></div></div><script>let x=0,p=250;const down={};setInterval(()=>{x=(x+3)%500;ball.style.left=x+'px';${keys ? "if(down.ArrowLeft)p-=5;if(down.ArrowRight)p+=5;" : ''}paddle.style.left=p+'px'},16);onkeydown=e=>{down[e.key]=1};onkeyup=e=>{delete down[e.key]}</script>`;
  const hold = (key: string) => ({ do: 'press', key, holdMs: 400 }) as const, checks = [
    check('left', hold('ArrowLeft'), { see: 'moved', on: 'paddle', way: 'left' }, { see: 'moved', on: 'paddle', not: true }, hold('ArrowRight'), { see: 'moved', on: 'paddle', way: 'right' }),
    check('other key', hold('a'), { see: 'moved', on: 'paddle', not: true }), check('wrong way', hold('ArrowLeft'), { see: 'moved', on: 'paddle', way: 'right' })];
  const good = await page(html(true), checks, named('field', 'ball', 'paddle')), dead = await page(html(false), checks, named('field', 'ball', 'paddle'));
  passes(good, 'left', 'other key'); assert.match(why(good, 'wrong way'), /"paddle" did not move right/); assert.match(why(dead, 'left'), /"paddle" did not move left/); passes(dead, 'other key');
});

test('what was seen is said without what was expected, whatever the words are', { skip }, async () => {
  const r = await page('<p id="msg">Nice try, but too low</p><p id="n">3</p>', [check('a', { see: 'text', on: 'msg', has: 'Close, but no' }), check('b', { see: 'text', on: 'msg', has: 'nice', not: true }), check('c', { see: 'number', on: 'n', is: 'equal', than: 4 }), check('d', { see: 'empty', on: 'msg' })], named('msg', 'n'));
  assert.deepEqual(r.checks.map(c => c.saw), ['the part "msg" showed "Nice try, but too low"', 'the part "msg" showed "Nice try, but too low"', 'the part "n" showed "3"', 'the part "msg" showed "Nice try, but too low"']); assert.deepEqual(r.checks.map(c => c.at), [0, 0, 0, 0]); assert.match(why(r, 'a'), /but "Close, but no" was expected\.$/); assert.ok(r.checks.every(c => !/\u0002/.test(c.why! + c.saw)));
  const f = await functions('function f(x) { return x + 1 }\nfunction v() { throw new Error("bad") }', [check('a', { call: 'f', with: [1], gives: 2 }), check('b', { call: 'f', with: [1], gives: 5 }), check('c', { call: 'v', with: [], gives: 'zzz' })], [{ name: 'f', is: 'function', means: '' }, { name: 'v', is: 'function', means: '' }]);
  assert.equal(f.checks[0].ok, true, 'a function may be called f'); assert.equal(f.checks[1].saw, 'f(1) gave 2'); assert.doesNotMatch(f.checks[2].saw!, /zzz/);
});

test('a page that opens slowly but still answers is waited for', { skip }, async () => {
  const busy = '<script>{const end=Date.now()+3500;while(Date.now()<end);}</script>', r = await page(`<p id="out">no</p>${busy}<p>a</p>${busy}<script>out.textContent='open'</script>`, [check('a', { see: 'text', on: 'out', has: 'open' })], named('out'));
  assert.equal(basic(r, 'answers').ok, true, basic(r, 'answers').why); passes(r);
});

test('a page that reads its storage at once is never given one that nothing keeps', { skip }, async () => {
  const add = { do: 'click', on: 'add' } as const, html = '<p id="was"></p><button id="add">add</button><script>was.textContent="was "+(localStorage.n||0);add.onclick=()=>{localStorage.n=+(localStorage.n||0)+1}</script>';
  const r = await page(html, Array.from({ length: 16 }, (_, i) => check('kept ' + i, { see: 'text', on: 'was', has: 'was 0' }, add, { do: 'reopen' }, { see: 'text', on: 'was', has: 'was 1' })), named('was', 'add'));
  for (let i = 0; i < 16; i++) passes(r, 'kept ' + i);
});
