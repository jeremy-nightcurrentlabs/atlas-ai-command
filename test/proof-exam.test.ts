// Atlas Proof: plans, exams, tries and cards, with pretend models and a pretend test room. The real room has its own tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { makeRig, sleep, tmpDir, until } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { canonical, cleanExam, examPrompt, mendPrompt, planPrompt, print, readExam, readPlan, readWork, agreed, secondPrompt, settlePrompt, settled, skeleton, workPrompt } from '../src/core/proof/exam.ts';
import { EXAM, attempt, makeExam, makePlan, openCount, runProof } from '../src/core/proof/run.ts';
import { makeCard, ownSigner, readProofFile, recheck, verifyCard } from '../src/core/proof/card.ts';
import type { Ask, Check, Exam, Marker, MarkRequest, Plan, Report, Work } from '../src/core/proof/types.ts';

const PLAN: Plan = { title: 'Egg timer', kind: 'page', done: ['Pressing Start starts the timer', 'The state shows "running"'], names: [
  { name: 'start', is: 'button', means: 'starts' }, { name: 'minutes', is: 'field', means: 'how long' }, { name: 'state', is: 'output', means: '"ready" or "running"' }, { name: 'left', is: 'output', means: 'seconds left' }] };
const word = (i: number) => ['heron', 'maple', 'quartz', 'velvet', 'walnut', 'zephyr', 'juniper', 'copper', 'lantern', 'mosaic', 'nutmeg', 'orchid', 'pebble', 'saffron'][i];
/** Checks that can be told apart by a word of their own, in the sentence and in the steps. */
const checks = (n: number, from = 0): Check[] => Array.from({ length: n }, (_, i) => ({ id: 'c' + (i + 1), says: `It knows ${word(from + i)}`, steps: [{ do: 'type', on: 'minutes', text: word(from + i) }, { do: 'click', on: 'start' }, { see: 'text', on: 'state', has: word(from + i) }] as Check['steps'] }));
const examText = (l: Check[]) => 'Here you are:\n```json\n' + JSON.stringify({ checks: l.map(({ says, steps }) => ({ says, steps })) }) + '\n```';
const examOf = (n: number, open: number[]): Exam => ({ v: 1, planPrint: print(PLAN), seal: 'x'.repeat(32), checks: checks(n), open: open.map(i => 'c' + i) });
/** A page that knows these words. "all" knows everything. */
const page = (...knows: string[]) => `<!doctype html><html><body><p>knows:${knows.join(',')};</p></body></html>`;
const fenced = (s: string) => '```html\n' + s + '\n```';
const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('pretend')]).toString('base64');

/** A pretend test room. What it says holds the words of the checks it ran, so that a leak would be seen. */
class PretendRoom implements Marker {
  asked: MarkRequest[] = []; delay = 0; broken = 0; weak: string[] = []; closed = false; available = true;
  async can() { return this.available ? { can: true } : { can: false, why: 'There is no window here.' }; }
  async mark(r: MarkRequest, signal?: AbortSignal): Promise<Report> {
    this.asked.push(r);
    if (this.broken > 0) { this.broken--; throw new Error('pretend crash'); }
    if (this.delay) await sleep(this.delay);
    if (signal?.aborted) throw signal.reason;
    const c = r.work.content, knows = /knows:([^;]*);/.exec(c)?.[1].split(',') ?? [], ok = (x: Check) => knows.includes('all') || knows.some(k => k && x.says.endsWith(k)) || (!/knows:/.test(c) && this.weak.some(w => x.says.endsWith(w)));
    return { basics: [{ id: 'opens', ok: !c.includes('faulty'), ...(c.includes('faulty') ? { why: 'It stopped with an error.' } : {}) }, { id: 'named', ok: true }],
      checks: r.checks.map(x => (ok(x) ? { id: x.id, ok: true } : { id: x.id, ok: false, why: `state did not show ${x.says.split(' ').at(-1)}`, at: 2, saw: `state did not show ${x.says.split(' ').at(-1)}` })),
      errors: r.checks.filter(x => !ok(x)).map(x => `ReferenceError near ${x.says}`), ...(r.picture ? { picture: PNG } : {}), ms: 1, room: 'Pretend room' };
  }
  async close() { this.closed = true; }
}
type Msgs = Parameters<Ask>[0];
const SECOND = /^You work out exactly what/, LOOKS = /^You (?:look for mistakes in a plan|compare what a test says|say what a page shows)/;      // read once more: nothing found
/** A sample to try the exam on: like a try, but it is shown no checks. */
const isSample = (m: { content: string }[]) => /\nMake this\.|^Make this\./.test(m[1]?.content ?? '') && !/For example, this must work/.test(m[1].content);
/** The second answer of an examiner that is sure of everything. */
const sure = (text: string) => [...text.matchAll(/^(\d+[a-z]): Does /gm)].map(m => `${m[1]}: so it says => yes`).join('\n');
const scripted = (answers: (string | ((m: Msgs) => string))[]) => { const seen: string[] = []; const ask: Ask = async m => { if (LOOKS.test(m[0].content) || isSample(m)) return { text: 'FINE', cut: false }; if (SECOND.test(m[0].content)) return { text: sure(m[1].content), cut: false }; seen.push(m.map(x => x.content).join('\n')); const a = answers[Math.min(seen.length - 1, answers.length - 1)]; return { text: typeof a === 'function' ? a(m) : a, cut: false }; }; return { ask, seen }; };

// ---------- reading

test('a plan is read out of whatever a small model wraps round it, and rebuilt from the known fields', async () => {
  const p = readPlan(`<think>{"title": broken</think>Sure! The {plan} is:\n{title: 'Egg timer', // a comment\n "kind": "page", "done": ["Pressing Start starts it",], "extra": {"evil": 1}, "names": [{"name":"#start","is":"btn","means":"starts"},{"name":"left","is":"display","means":"seconds"},{"name":"left","is":"output"},{"name":"bad name","is":"button"},{"name":"x","is":"spaceship"}],}`);
  assert.deepEqual(p, { title: 'Egg timer', kind: 'page', done: ['Pressing Start starts it'], names: [{ name: 'start', is: 'button', means: 'starts' }, { name: 'left', is: 'output', means: 'seconds' }] });
  const named = (kind: string, is: string) => readPlan(JSON.stringify({ title: 'x', kind, done: ['a'], names: ['new', 'delete', 'document', 'word'].map(name => ({ name, is, means: 'm' })) })).names.map(n => n.name);
  assert.deepEqual(named('page', 'output'), ['new', 'delete', 'word'], 'on a page a word of JavaScript is only a label'); assert.deepEqual(named('functions', 'function'), ['word']);
  assert.throws(() => readPlan('I cannot do that.'), /no JSON object/);
  assert.throws(() => readPlan('{"title":"x","done":["a"],"names":[]}'), /"names" needs the parts/);
  assert.throws(() => readPlan('{"title":"x","done":["a"],"names":[{"name":"go","is":"button"}]}'), /at least one "output"/);
  const f = readPlan('{"title":"Sums","kind":"functions","done":["adds"],"names":[{"name":"add()","is":"function","means":"two numbers"},{"name":"a-b","is":"function"},{"name":"delete","is":"function"}]}');
  assert.deepEqual(f.names.map(n => n.name), ['add']);
  const { ask, seen } = scripted(['no idea', JSON.stringify(PLAN)]);
  assert.deepEqual(await makePlan({ ask, request: 'an egg timer' }), PLAN);
  assert.match(seen[1], /could not be used: There is no JSON object/, 'asked again once, with the exact problem');
  const twice = (second: string): Ask => async m => ({ text: /^You look for mistakes/.test(m[0].content) ? second : JSON.stringify(PLAN), cut: false }), fixed = { ...PLAN, done: ['Pressing Start starts it, and goes on after a pause'] };
  assert.deepEqual(await makePlan({ ask: twice('Start does two things.\n' + JSON.stringify(fixed)), request: 'x' }), fixed); for (const s of ['All fits. FINE', '{"title": "half', JSON.stringify({ ...PLAN, kind: 'functions' })]) assert.deepEqual(await makePlan({ ask: twice(s), request: 'x' }), PLAN);
  await assert.rejects(makePlan({ ask: scripted(['no']).ask, request: 'x' }), /did not write a plan/);
});

test('hostile exam JSON becomes data inside the limits or nothing at all', () => {
  const step = { see: 'text', on: 'state', has: 'x' };
  const bad = [
    { says: 'unknown part', steps: [{ do: 'click', on: 'cookie' }, step] }, { says: 'unknown step', steps: [{ do: 'eval', on: 'start', code: 'alert(1)' }, step] }, { says: 'never looks', steps: [{ do: 'click', on: 'start' }] },
    { says: 'too many', steps: Array(17).fill(step) }, { says: 'a call on a page', steps: [{ call: 'fetch', with: ['http://x'], gives: 1 }] }, { says: 'no number', steps: [{ see: 'number', on: 'left', is: 'equal', than: 'NaN' }] },
    { says: 'a sentence as a key', steps: [{ do: 'press', key: 'rm -rf /' }, step] }, { says: '', steps: [step] }, { steps: 5 }, null, 7,
  ];
  const good = { says: 'fine\u202e\n<b>', __proto__: { polluted: 1 }, steps: [{ do: 'wait', ms: 5000, extra: 'x' }, { do: 'press', key: 'left', times: 60, holdMs: 0 }, { do: 'type', on: 'Minutes', text: 'y'.repeat(400) }, { see: 'number', on: 'left', is: '>', than: '3' }] };
  const r = readExam(JSON.stringify({ checks: [...bad, good] }), PLAN);
  assert.equal(r.checks.length, 1); assert.equal(r.bad.length, 10);
  assert.deepEqual(r.checks[0], { id: 'c1', says: 'fine <b>', steps: [{ do: 'wait', ms: 5000 }, { do: 'press', key: 'ArrowLeft', times: 60 }, { do: 'type', on: 'minutes', text: 'y'.repeat(400) }, { see: 'number', on: 'left', is: 'more', than: 3 }] });
  for (const s of [{ do: 'wait', ms: 9000 }, { do: 'press', key: 'left', times: 61 }, { do: 'press', key: 'left', holdMs: 3001 }, { do: 'press', key: 'Lend' }, { do: 'type', on: 'minutes', text: 'y'.repeat(401) }]) assert.equal(readExam(JSON.stringify({ checks: [{ says: 'a', steps: [s, { see: 'number', on: 'left', than: 5 }] }] }), PLAN).checks.length, 0, 'over a limit it is refused, never brought down to it');
  assert.equal(readExam('{"checks":' + '['.repeat(100_000), PLAN).checks.length, 0, 'deep nesting neither hangs nor crashes');
  assert.equal(readExam('{'.repeat(200_000), PLAN).checks.length, 0);
  const cut = examText(checks(5)); assert.equal(readExam(cut.slice(0, cut.length * 0.7), PLAN).checks.length, 3, 'what was complete before the answer was cut off is kept');
  const many = readExam(JSON.stringify({ checks: Array.from({ length: 50 }, (_, i) => ({ says: 'n' + i, steps: [{ do: 'press', key: 'a' }, { see: 'text', has: 'n' + i }] })) }), PLAN); assert.equal(many.checks.length, 24);
});

test('work is taken out of the longest block, and an answer that was cut off is noticed', () => {
  const ok = (a: string, k: Work['kind'] = 'page', cut = false) => { const r = readWork(a, k, cut); return 'work' in r ? r.work.content.trim() : r.cut ? 'CUT' : 'NONE'; };
  assert.equal(ok('Like `this`:\n```html\n<b>\n```\nand all of it:\n```html\n' + page('a') + '\n```\nEnjoy!'), page('a'));
  assert.equal(ok('Here: ' + page('a') + ' done'), page('a')); assert.equal(ok('<think>```html\nold\n```</think>' + fenced(page('b'))), page('b'));
  assert.equal(ok('```html\n<!doctype html><html><body><script>let a = 1'), 'CUT'); assert.equal(ok('```html\n<div>half', 'page', true), 'CUT'); assert.equal(ok('Sorry.'), 'NONE');
  assert.equal(ok('```js\nexport function add(a, b) { return a + b; }\n```', 'functions'), 'function add(a, b) { return a + b; }'); assert.equal(ok('```js\nfunction add(a', 'functions', true), 'CUT');
  assert.match(ok('```html\n<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><script src="app.js"></script></body></html>\n```\n```css\nb{color:red}\n```\n```js\nlet s = "$&";\n```'), /<style>\nb\{color:red\}\n<\/style>.*<script>\nlet s = "\$&";\n<\/script>/s);
});

test('the prompts fit a small model\'s memory', () => {
  const plan = { ...PLAN, done: Array(8).fill('w'.repeat(150)), names: Array.from({ length: 14 }, (_, i) => ({ name: 'part' + i, is: 'output' as const, means: 'm'.repeat(100) })) };
  for (const p of [planPrompt('w'.repeat(1000)), examPrompt(plan, 12), workPrompt({ plan, open: checks(4), request: 'w'.repeat(1000) }), mendPrompt({ plan, open: checks(4) }, { kind: 'page', content: '' }, ['x'.repeat(1000)])]) {
    assert.deepEqual(p.map(m => m.role), ['system', 'user'], 'one question: a longer conversation could be summed up on the way');
    assert.ok(p.reduce((n, m) => n + m.content.length, 0) / 3.2 < 3000);
  }
  assert.ok(skeleton({ ...PLAN, title: '<script>x</script>' }).content.includes('&#60;script'));
});

test('an exam written in lines is read, and a line that makes no sense costs only its own check', () => {
  const plan: Plan = { ...PLAN, names: [...PLAN.names, { name: 'size', is: 'choice', means: 'how big' }, { name: 'list', is: 'area', means: 'laps' }, { name: 'board', is: 'area', means: 'the canvas' }] };
  const r = readExam(`<think>CHECK no\nclick start</think>Here are the checks:
**CHECK 1: Everything there is**
WORK: type 5, then see left = 9 is nonsense, it is 5
- type minutes: 5
type "7 up" into minutes
click start x2
choose size: Large
press ArrowLeft hold 500
press Space x3
wait 200 ms
see left = 5
see left > 2.5
see state has "running"
see state not has ready
see page has 12:30
see state = running
count list = 2
see size changed
see left not changed

CHECK a broken line
click start
see left is about 5
CHECK only looks
see left = 5
CHECK counts a drawing
click start
count board = 3
CHECK an unknown part
click cookie
see left = 1
CHECK starts by itself
wait 500
see left changed
CHECK cut off in the mid`, plan);
  assert.deepEqual(r.checks.map(c => c.says), ['Everything there is', 'starts by itself']);
  assert.deepEqual(r.checks[0].steps, [{ do: 'type', on: 'minutes', text: '5' }, { do: 'type', on: 'minutes', text: '7 up' }, { do: 'click', on: 'start', times: 2 }, { do: 'choose', on: 'size', option: 'Large' }, { do: 'press', key: 'ArrowLeft', holdMs: 500 }, { do: 'press', key: ' ', times: 3 }, { do: 'wait', ms: 200 },
    { see: 'number', on: 'left', is: 'equal', than: 5 }, { see: 'number', on: 'left', is: 'more', than: 2.5 }, { see: 'text', on: 'state', has: 'running' }, { see: 'text', on: 'state', has: 'ready', not: true }, { see: 'text', has: '12:30' }, { see: 'text', on: 'state', has: 'running' }, { see: 'count', on: 'list', is: 'equal', than: 2 }, { see: 'changed', on: 'size' }, { see: 'changed', on: 'left', not: true }]);
  assert.equal(r.bad.length, 5); assert.match(r.bad.join('\n'), /is about 5" is not one of the steps[\s\S]*does nothing before it looks[\s\S]*canvas cannot be counted[\s\S]*"cookie" that is not in the plan/);
  const f: Plan = { title: 'Sums', kind: 'functions', done: ['adds'], names: [{ name: 'total', is: 'function', means: 'a list of numbers' }, { name: 'say', is: 'function', means: 'a text' }] };
  const calls = readExam(`CHECK a\ncall total([1, 2.5]) = 3.5\ncall total([]) = 0\nCHECK b\ncall say("it's (=) \\"so\\"", {a: 1}) = {"x": [1, null]}\nCHECK c\ncall total([10]) = 100 / 3\nCHECK d\ncall total([1]) = 1 or so\nCHECK e\ncall fetch("x") = 1\nCHECK f\ncall total([1, 2) = 3\nCHECK g\ncall say('x') = 'y'`, f);
  assert.deepEqual(calls.checks.map(c => c.steps), [[{ call: 'total', with: [[1, 2.5]], gives: 3.5 }, { call: 'total', with: [[]], gives: 0 }], [{ call: 'say', with: ['it\'s (=) "so"', { a: 1 }], gives: { x: [1, null] } }], [{ call: 'say', with: ['x'], gives: 'y' }]]);
  for (const s of ['CHECK x\ncall say(' + '['.repeat(50_000), 'CHECK x\ncall say(' + '"'.repeat(50_001), 'CHECK '.repeat(30_000), 'CHECK a\nclick ' + ' x'.repeat(50_000)]) { const t = Date.now(); assert.equal(readExam(s, f).checks.length, 0); assert.ok(Date.now() - t < 2000, 'a hostile line takes no time'); }
});

test('reopening, dragging, double clicks and the right button are steps everywhere, inside the limits', () => {
  const plan: Plan = { ...PLAN, names: [...PLAN.names, { name: 'card', is: 'area', means: 'a card' }, { name: 'pile', is: 'area', means: 'the pile' }] };
  const read = (...l: string[]) => { const r = readExam(`CHECK a\n${l.join('\n')}\nsee left = 5`, plan); return r.checks[0]?.steps.slice(0, -1) ?? r.bad[0]; };
  for (const l of ['reopen', 'Reopen the page.', 'close and reopen', 'close the page and open it again']) assert.deepEqual(read(l), [{ do: 'reopen' }], l);
  for (const l of ['drag card to pile', 'drag "card" onto "pile".', 'drag card into pile', 'drag card -> pile']) assert.deepEqual(read(l), [{ do: 'drag', on: 'card', to: 'pile' }], l);
  for (const l of ['drag minutes to 80%', 'drag minutes to 80 %', 'drag minutes to 80% of its width']) assert.deepEqual(read(l), [{ do: 'drag', on: 'minutes', to: 80 }], l);
  assert.deepEqual(read('double click card', 'double-click on card', 'right click card', 'right-click the card'), [{ do: 'double', on: 'card' }, { do: 'double', on: 'card' }, { do: 'right', on: 'card' }, { do: 'right', on: 'card' }]);
  for (const [l, no] of [['drag card to card', /to itself/], ['drag card to cookie', /"cookie", which is not a part/], ['drag cookie to pile', /"cookie" that is not in the plan/], ['drag minutes to 120%', /0% up to 100%/], ['drag minutes to 80', /needs its %/], ['drag card', /not one of the steps/], ['drag card from pile to card x2', /not one of the steps/], ['right click cookie', /not in the plan/], ['reload', /write: reopen/], ['refresh the page', /write: reopen/], ['reopen quickly', /not one of the steps/], ['close the window', /not one of the steps/]] as const) assert.match(String(read(l)), no, l);
  assert.match(readExam('CHECK a\n' + 'reopen\n'.repeat(3) + 'wait 5000\n'.repeat(11) + 'press a hold 3000\nsee left = 5', plan).bad[0], /longer than 60 seconds/, 'opening again takes its time');
  const j = (s: object) => readExam(JSON.stringify({ checks: [{ says: 'a', steps: [s, { see: 'number', on: 'left', than: 5 }] }] }), plan).checks[0]?.steps[0];
  assert.deepEqual(j({ do: 'drag', on: 'card', to: '35%', x: 1 }), { do: 'drag', on: 'card', to: 35 }); assert.deepEqual(j({ do: 'reopen', on: 'card' }), { do: 'reopen' }); for (const to of [-1, 101, null, {}, '1e9%', NaN]) assert.equal(j({ do: 'drag', on: 'card', to }), undefined);
  const all = readExam('CHECK a\ndrag card to pile\ndrag minutes to 80%\ndouble click card\nright click card\nreopen\nsee card changed\nsee card not changed\nclick start\nsee card not changed\nsee left changed', plan).checks;
  assert.match(workPrompt({ plan, open: all })[1].content, /drag card onto pile, then drag minutes to 80% of its width, then double-click card, then click card with the right mouse button, then close the page and open it again \(only what it stored is still there\)/);
  const asked = secondPrompt(plan, all)[1].content; assert.match(asked, /1a: Does card look different than right before the page was closed\?[\s\S]*1b: Does card look different than at the last question[\s\S]*1c: Does card look different than at the last question[\s\S]*1d: Does left look different than when the page was opened again\?/);
  assert.match(examPrompt(plan, 8)[1].content, /drag NAME to NAME[\s\S]*reopen /);
});

test('an exam from before these steps is still valid, with the same fingerprint', () => {
  const plan: Plan = { ...PLAN, names: [...PLAN.names, { name: 'size', is: 'choice', means: 'how big' }] };
  const exam = { v: 1, planPrint: 'a'.repeat(64), seal: 's'.repeat(32), open: ['c1'], checks: [{ id: 'c1', says: 'Everything there was', of: [1], steps: [{ do: 'click', on: 'start', times: 2 }, { do: 'type', on: 'minutes', text: '5' }, { do: 'choose', on: 'size', option: 'Large' }, { do: 'press', key: 'ArrowLeft', times: 3, holdMs: 500 }, { do: 'wait', ms: 200 },
    { see: 'text', on: 'state', has: 'done.', not: true }, { see: 'text', has: 'x' }, { see: 'number', on: 'left', is: 'equal', than: 5 }, { see: 'count', on: 'left', is: 'less', than: 5 }, { see: 'changed', on: 'left', not: true }] }] };
  assert.equal(print(cleanExam(JSON.parse(JSON.stringify(exam)), plan)), '523ac011896fca3ac3a7a6e5246e6e9e55b5c212c656956734caadc58097f2ca');
});

test('a line with only one meaning is understood in other words too', () => {
  const plan: Plan = { ...PLAN, names: [...PLAN.names, { name: 'size', is: 'choice', means: 'how big' }] }, step = (l: string) => readExam(`CHECK a\nclick start\n${l}\nsee left = 5`, plan).checks[0]?.steps[1];
  for (const [l, s] of [['wait 2 seconds', { do: 'wait', ms: 2000 }], ['wait 1.5s', { do: 'wait', ms: 1500 }], ['press Up for 1 second', { do: 'press', key: 'ArrowUp', holdMs: 1000 }], ['press Enter twice', { do: 'press', key: 'Enter', times: 2 }], ['press the space bar', { do: 'press', key: ' ' }],
    ['click the start button', { do: 'click', on: 'start' }], ['click on start x3', { do: 'click', on: 'start', times: 3 }], ['type Milk in minutes', { do: 'type', on: 'minutes', text: 'Milk' }], ['choose Large in size', { do: 'choose', on: 'size', option: 'Large' }],
    ['see left = 80%', { see: 'number', on: 'left', is: 'equal', than: 80 }], ['see state = running.', { see: 'text', on: 'state', has: 'running' }], ['see state not has done.', { see: 'text', on: 'state', has: 'done.', not: true }], ['see state does not have done', { see: 'text', on: 'state', has: 'done', not: true }], ['see state unchanged', { see: 'changed', on: 'state', not: true }], ['see state did not change', { see: 'changed', on: 'state', not: true }]] as const) assert.deepEqual(step(l), s, l);
  const area: Plan = { ...plan, names: [...plan.names, { name: 'list', is: 'area', means: 'lines' }] }, inside = (l: string) => readExam(`CHECK a\n${l}\nsee left = 5`, area).checks[0]?.steps[0];
  for (const [l, s] of [['click item 2 of list', { do: 'click', on: 'list', item: 2 }], ['click "Delete" in list', { do: 'click', on: 'list', says: 'Delete' }], ['click Delete in the list x2', { do: 'click', on: 'list', times: 2, says: 'Delete' }], ['click "Delete" in item 3 of list', { do: 'click', on: 'list', item: 3, says: 'Delete' }], ['click the list', { do: 'click', on: 'list' }]] as const) assert.deepEqual(inside(l), s, l);
  for (const l of ['click item 0 of list', 'click item 2 of start', 'click Delete in cookie', 'click item 201 of list']) assert.equal(inside(l), undefined, l);
  for (const l of ['click the cookie button', 'wait a moment', 'press Enter for ever', 'see left = 80 or 90%']) assert.equal(step(l), undefined, l);
});

test('several tries that fail only the same check end the run, and the owner is asked', async () => {
  const but = checks(5).map(c => c.says.split(' ').at(-1)!), o = { plan: PLAN, exam: examOf(6, [1, 2]), marker: new PretendRoom(), mends: 0, tries: 9 };
  assert.deepEqual(await runProof({ ...o, ask: scripted([fenced(page(...but))]).ask }), { why: 'same', tries: 3, about: 'c6' });
  assert.deepEqual(await runProof({ ...o, exam: examOf(6, [1, 6]), ask: scripted([fenced(page(...but))]).ask }), { why: 'same', tries: 3, about: 'c6' }, 'a check that is open can be the wrong one too');
  assert.equal((await runProof({ ...o, asked: ['c6'], ask: scripted([fenced(page(...but))]).ask })).tries, 9, 'the owner was asked about this one and said to keep trying');
  assert.equal((await runProof({ ...o, ask: scripted([fenced(page('heron', 'maple'))]).ask })).why, 'tries', 'many failed checks say nothing about the exam');
  assert.equal((await runProof({ ...o, tries: 4, ask: scripted([fenced(page(...but)), fenced(page(...but)), fenced(page(...but.slice(0, 4), 'zephyr')), fenced(page(...but))]).ask })).why, 'tries', 'not the same check each time');
});

test('what the checks are about is kept, and the card names the sentences nobody checked', () => {
  const r = readExam('CHECK a\nFOR 2, 9\nclick start\nsee left = 5\nCHECK b\nfor 2 and 2\nclick start\nsee left = 6', PLAN).checks; assert.deepEqual(r.map(c => c.of), [[2], [2]]);
  const of = (l: string) => readExam(`CHECK a\n${l}\nclick start\nsee left = 5`, { ...PLAN, done: Array.from({ length: 6 }, (_, i) => 's' + i) }).checks[0]?.of;
  for (const l of ['FOR 1-3', 'For sentences 1, 2 and 3.', 'FOR: 1 & 2, 3', 'FOR #1 #2 #3 (the counter)', 'for 1 to 3']) assert.deepEqual(of(l), [1, 2, 3], l);
  assert.equal(of('for 3 books the count is 3'), undefined); const t = Date.now(); of('FOR ' + '1'.repeat(75) + 'x'); assert.ok(Date.now() - t < 100, 'and never slowly');
  const exam = examOf(6, [1, 2]); exam.checks[0].of = [2]; const said = (e: typeof exam) => cardFor(e, { kind: 'page', content: page('all') }).notChecked.filter(x => /agreed list/.test(x));
  assert.deepEqual(said(exam), [], 'nothing is claimed while the examiner left it out of some checks'); for (const c of exam.checks) c.of = [2];
  assert.deepEqual(said(exam), ['The examiner named no check for point 1 of the agreed list'], 'only the number: the sentence is the sender\'s own words');
  assert.match(examPrompt(PLAN, 8, ['x'], [], true, [1])[1].content, /1\. Pressing Start starts the timer[\s\S]*No check is about these sentences yet[\s\S]*1\. Pressing Start starts the timer/);
});

test('a line that could mean something else drops the check, instead of being read wrongly', () => {
  const plan: Plan = { ...PLAN, names: [...PLAN.names, { name: 'x2', is: 'button', means: 'doubles' }, { name: 'size', is: 'choice', means: 'how big' }, { name: 'list', is: 'area', means: 'laps' }] };
  const read = (l: string) => { const r = readExam(`CHECK a\nclick start\n${l}\nsee left = 5`, plan); return r.checks[0]?.steps.slice(1, -1); };
  for (const l of ['count list >= 2', 'count list <= 2', 'see list has not Dune', 'see list has no Dune', 'see state = not playing', 'see list has "Dune" and "Emma"', 'see state = "ready" or "playing"', 'see left = 2 (Dune and Emma)', 'see left = 2 // two books', 'see left = 0 again',
    'see left = 100 * 0.1 = 10', 'see left = 2 and list has Dune', 'type minutes: Dune // a book', 'select size: Large', 'enter minutes: 5', 'clear minutes', 'reload', 'see left ~ 5', 'click ' + '1'.repeat(100_000), 'press a' + ' '.repeat(100_000) + 'b']) { const t = Date.now(); assert.equal(read(l), undefined, l.slice(0, 60)); assert.ok(Date.now() - t < 300, 'and at once'); }
  assert.deepEqual(read('click x2'), [{ do: 'click', on: 'x2' }]); assert.deepEqual(read('click x2 x3'), [{ do: 'click', on: 'x2', times: 3 }]); assert.deepEqual(read('see state has changed'), [{ see: 'changed', on: 'state' }]); assert.deepEqual(read('type minutes: (blank)'), [{ do: 'type', on: 'minutes', text: '' }]);
  assert.deepEqual(read('see state has "not yet"'), [{ see: 'text', on: 'state', has: 'not yet' }]); assert.deepEqual(read('see left = 12:30'), [{ see: 'text', on: 'left', has: '12:30' }]);
  assert.deepEqual(readExam('CHECK a\nclick start\nCheck that it is added:\nsee left = 5', plan).checks.map(c => c.steps.length), []);
  const f: Plan = { ...PLAN, kind: 'functions', names: [{ name: 'f', is: 'function', means: 'x' }] };
  for (const l of ['f(1,000, 3) = 1', 'f(7) = 7 // 2', 'f(7 // 2, 3) = 1', 'f(undefined) = 1', 'f(1) = 1,000']) assert.equal(readExam('CHECK a\ncall ' + l, f).checks.length, 0, l);
  assert.equal(readExam('CHECK a\ncall f("http://x, 1,000") = [1,2]', f).checks.length, 1);
  assert.match(readExam('CHECK slow\npress a hold 3000 x60\nsee left = 5', plan).bad[0], /longer than 60 seconds/);
  for (const [l, s] of [['see left = 2 within 15 s', { see: 'number', on: 'left', is: 'equal', than: 2, within: 15000 }], ['see state has over within 20 seconds.', { see: 'text', on: 'state', has: 'over', within: 20000 }], ['wait until left < 3', { see: 'number', on: 'left', is: 'less', than: 3, within: 15000 }], ['wait until count list = 2 for at most 500 ms', { see: 'count', on: 'list', is: 'equal', than: 2, within: 500 }]] as const) assert.deepEqual(read(l), [s], l);
  for (const l of ['see state is empty', 'see state = (empty)', 'see state =', 'see state has nothing', 'see state is blank.', 'see state = ""']) assert.deepEqual(read(l), [{ see: 'empty', on: 'state' }], l); assert.deepEqual(read('see state is not empty within 5 s'), [{ see: 'empty', on: 'state', not: true, within: 5000 }]);
  for (const [l, s] of [['see state moved left', { way: 'left' }], ['see state has moved to the right.', { way: 'right' }], ['see state moved', {}], ['see state not moved', { not: true }], ['see state did not move up', { way: 'up', not: true }]] as const) assert.deepEqual(read(l), [{ see: 'moved', on: 'state', ...s }], l);
  assert.match(readExam('CHECK a\nclick start\nsee left = 5\nsee left changed', plan).bad[0], /right after another look/); assert.equal(readExam('CHECK a\nclick start\nsee left = 5\nsee state changed\nclick start\nsee left changed', plan).checks.length, 1);
  for (const l of ['see left = 2 within 31 s', 'see state changed within 5 s', 'see state moved within 5 s', 'see state moved forward']) assert.equal(read(l), undefined, l);
  for (const l of ['hit Enter twice', 'repeat 3 times', '• wait 10000', 'type minutes: 5, state: x', 'type minutes: 5 then click start', 'type minutes: empty', 'press Start', 'see state has increased', 'see left is about 5', 'see state is not ready']) assert.equal(read(l), undefined, l);
  for (const [l, s] of [['1. click Start', { do: 'click', on: 'start' }], ['• `click start`', { do: 'click', on: 'start' }], ['`click start`', { do: 'click', on: 'start' }], ['then click start', { do: 'click', on: 'start' }], ['type minutes: <empty>', { do: 'type', on: 'minutes', text: '' }], ['press left arrow', { do: 'press', key: 'ArrowLeft' }], ['see state is over', { see: 'text', on: 'state', has: 'over' }], ['see left = 1,234', { see: 'number', on: 'left', is: 'equal', than: 1234 }], ['count list is 2', { see: 'count', on: 'list', is: 'equal', than: 2 }]] as const) assert.deepEqual(read(l), [s], l);
  const says = { ...plan, names: [...plan.names, { name: 'message', is: 'output' as const, means: 'empty, or "No books yet"' }] };
  assert.deepEqual(readExam('CHECK a\nWORK so it goes\nThen it is over.\nclick start\nsee message has No books yet\n\nThis check is a good one.', says).checks[0]?.steps[1], { see: 'text', on: 'message', has: 'No books yet' }, 'the plan itself says these words');
  for (const s of ['click start\nsee left = 1.\n\nThese checks cover every sentence.\nLet me know if you want more.\n| a | b |', 'WORK\ncount starts at 0. Dune makes 1.\n- see that it is 1.\nclick start\nsee left = 1']) assert.equal(readExam('CHECK a\n' + s, plan).checks[0]?.steps.length, 2, s);
  assert.equal(readExam('CHECK a\nWORK it is 1\ntype minutes 5\nclick start\nsee left = 1', plan).checks.length, 0, 'a broken first step is no working');
  const slow = Date.now(); readWork('<think>'.repeat(40_000), 'page'); agreed('1a: ' + ' '.repeat(100_000) + 'x', [{ id: 'c1', says: 'a', steps: [{ call: 'f', with: [], gives: 1 }] }]); assert.ok(Date.now() - slow < 500);
  const t = Date.now(); readWork('```' + 'a'.repeat(200_000) + '`', 'page'); assert.ok(Date.now() - t < 500);
});

test('the examiner answers its own checks a second time without seeing what it expected, and only the same answer twice counts', () => {
  const steps = (...s: Check['steps']) => s, l: Check[] = [
    { id: 'c1', says: 'It goes to SECRETSAYS', steps: steps({ do: 'click', on: 'start' }, { see: 'number', on: 'left', is: 'equal', than: 1234 }, { see: 'text', on: 'state', has: 'ready', not: true }) },
    { id: 'c2', says: 'b', steps: steps({ do: 'click', on: 'start' }, { see: 'number', on: 'left', is: 'more', than: 3 }) }, { id: 'c3', says: 'c', steps: steps({ do: 'press', key: 'a' }, { see: 'changed', on: 'left' }) }, { id: 'c4', says: 'd', steps: steps({ do: 'press', key: 'b' }, { see: 'changed', on: 'left' }) }];
  const p = secondPrompt(PLAN, l)[1].content; assert.doesNotMatch(p, /1234|SECRETSAYS|not show/); assert.match(p, /1a: What is the number in left\?\n1b: Does state show "ready"\? yes or no/);
  assert.deepEqual([...agreed('1a: 1000 + 234 = 1234 => **1,234**\n1b: it runs => no\n2a: => unknown\n**3a**: moved => yes.', l)], ['c1', 'c3']);
  assert.deepEqual([...agreed('1a: => 1234\n1b: => yes\n<think>2a: => yes</think>4a: yes', l)], ['c4']);
  const f: Plan = { ...PLAN, kind: 'functions', names: [{ name: 'share', is: 'function', means: 'x' }] }, c: Check[] = [{ id: 'c1', says: 'a', steps: [{ call: 'share', with: [100, 10, 3], gives: 33.67 }] }, { id: 'c2', says: 'b', steps: [{ call: 'share', with: [50, 20, 2], gives: { a: [30, 'x'] } }] }];
  assert.doesNotMatch(secondPrompt(f, c)[1].content, /33\.67/); assert.deepEqual([...agreed('1a: 100 + 10 = 110, 110 / 3 => 36.67\n2a: => {"a": [30, "x"]}', c)], ['c2']);
});

// ---------- the exam

test('a check that no sample passes stays only when the plan bears it out, and who is the check is not said', async () => {
  const known = checks(9).map(c => c.says.split(' ').at(-1)!), html = (l: string[]) => '```html\n<!doctype html><html><body><p id="state">ready</p><p>knows:' + l.join(',') + ';</p><script>1</script></body></html>\n```';
  const run = async (samples: string[], settle: (m: Msgs) => string) => {
    const base = scripted([examText(checks(9)), 'WRONG a\n' + examText(checks(9))]), settled: string[] = []; let n = 0;
    const ask: Ask = async (m, o) => (/^You settle/.test(m[0].content) ? (settled.push(m[1].content), { text: settle(m), cut: false }) : isSample(m) ? { text: samples[n++] ?? 'none', cut: false } : base.ask(m, o));
    return { ...await makeExam({ ask, plan: PLAN, marker: new PretendRoom(), random: () => 0.9 }), settled, n };
  };
  const good = await run([html(known)], () => ''); assert.equal(good.n, 1, 'one sample that passes everything is enough'); assert.equal(good.settled.length, 0); assert.equal(good.exam.checks.length, 9);
  const two = await run([html(known.slice(1)), html(known)], () => ''); assert.equal(two.settled.length, 0, 'what one of two samples passes can be done'); assert.equal(two.exam.checks.length, 9);
  const open = await run([html(known.slice(2)), html(known.slice(2))], () => '1: the plan does not say => open\n2: it says so => A'); assert.deepEqual(open.against.map(c => c.says), [checks(9)[0].says]); assert.equal(open.exam.checks.length, 8);
  assert.match(open.settled[0], /Case 1\. Done with the page freshly opened: [^\n]+\n   A: state shows "heron"\n   B: state did not show heron/); assert.doesNotMatch(open.settled[0], /\bchecks?\b|\bexam\b|expected/i);
  let round = 0; const again = await run([html(known.slice(3)), html(known.slice(3))], m => (round++ ? [...m[1].content.matchAll(/^Case (\d+)[^\n]*\n   (A|B): state shows/gm)].map(x => `${x[1]}: so => ${x[2]}`).join('\n') : 'thinking and thinking'));
  assert.deepEqual(again.settled.map(s => s.match(/^Case \d+/gm)!.length), [3, 2, 1], 'without a readable answer it is asked again in smaller parts'); assert.equal(again.exam.checks.length, 9);
  const none = await run(['no idea', '```html\n<!doctype html><html><body>faulty</body></html>\n```'], () => ''); assert.equal(none.exam.checks.length, 9, 'without a sample that opens, nothing is thrown away for it');
  const l = checks(3).map(check => ({ check, at: 2, saw: 'x' })); assert.deepEqual([...settled('Case 1: a => **B**\n2. b =>\n(A)\n3: c\n3 => open', l, [true, true, false]).values()], ['check', 'work', 'open']); assert.match(settlePrompt(PLAN, l, [true, false, false])[1].content, /A: x\n   B: state shows/);
});

test('checks that a page doing nothing passes are thrown away, and the examiner is asked for others', async () => {
  const room = new PretendRoom(); room.weak = ['heron', 'maple', 'quartz'];
  const { ask, seen } = scripted([examText(checks(7)), examText([...checks(2), ...checks(4, 7)])]);
  const { exam, weak } = await makeExam({ ask, plan: PLAN, marker: room });
  assert.deepEqual(weak.map(c => c.says.split(' ').at(-1)), room.weak);
  assert.equal(exam.checks.length, 8); assert.equal(exam.open.length, openCount(8)); assert.equal(exam.planPrint, print(PLAN));
  assert.match(seen[1], /"It knows heron": something that does nothing at all passes this too/); assert.match(seen[1], /Write different ones:\n- It knows velvet/);
  assert.ok(room.asked.every(r => r.work.content === skeleton(PLAN).content));
  assert.deepEqual(cleanExam(JSON.parse(JSON.stringify(exam)), PLAN), exam);
  const last = scripted([examText(checks(7)), 'WRONG It forgets the last one\n' + examText(checks(3, 9))]), more = await makeExam({ ask: last.ask, plan: PLAN, marker: new PretendRoom() });
  assert.equal(more.exam.checks.length, 10, 'with enough checks it is asked once more, for what is easy to miss'); assert.equal(last.seen.length, 2); assert.doesNotMatch(last.seen[0], /WRONG/); assert.match(last.seen[1], /begins with WRONG/); assert.match(last.seen[1], /Write different ones:\n- It knows heron/);
  const two = scripted([examText(checks(9))]), doubts: Ask = async (m, o) => (SECOND.test(m[0].content) ? { text: sure(m[1].content).replace('=> yes', '=> no'), cut: false } : two.ask(m, o));
  const says = { ask: (async (m, x) => (/^You compare/.test(m[0].content) ? { text: '1. fine => yes\n**2.** nothing makes it end => **No**\n9: => no', cut: false } : scripted([examText(checks(9))]).ask(m, x))) as Ask };
  const kept = await makeExam({ ...says, plan: PLAN, marker: new PretendRoom() }); assert.equal(kept.other[0].says, checks(9)[1].says, 'a check that does something else than it says is thrown away');
  // Nine checks, and all of them pass on a page that only shows what is there at the start: three of them may stay, and that is no exam.
  const begun = new PretendRoom(), mark = begun.mark.bind(begun), none = scripted([examText(checks(9))]).ask;
  begun.mark = async (q, s) => { const r = await mark(q, s); return q.work.content.includes('ready-to-go') ? { ...r, checks: q.checks.map(c => ({ id: c.id, ok: true })) } : r; };
  await assert.rejects(makeExam({ ask: (async (m, x) => (/^You say what a page shows/.test(m[0].content) ? { text: 'state => ready-to-go\nleft => 5', cut: false } : none(m, x))) as Ask, plan: PLAN, marker: begun }), /stays as it was|only 3 checks/);
  const sorted = await makeExam({ ask: doubts, plan: PLAN, marker: new PretendRoom() }); assert.deepEqual(sorted.unsure.map(c => c.says), ['It knows heron']); assert.equal(sorted.exam.checks.length, 8);
  // A second working-out that is cut off: only what it did not come to is asked again, in two halves, and never more often than that.
  const cutAt = (n: number) => { const sizes: number[] = [], w = scripted([examText(checks(9)), 'WRONG a\n' + examText(checks(9))]); const ask: Ask = async (m, o) => { if (!SECOND.test(m[0].content)) return w.ask(m, o); const all = sure(m[1].content).split('\n').filter(Boolean); sizes.push(all.length); return sizes.length === 1 || n < 2 ? { text: all.slice(0, n).join('\n'), cut: true } : { text: all.join('\n'), cut: false }; }; return { ask, sizes, seen: w.seen }; };
  const once = cutAt(4), whole = await makeExam({ ask: once.ask, plan: PLAN, marker: new PretendRoom() }); assert.equal(whole.exam.checks.length, 9); assert.deepEqual(once.sizes, [9, 3, 3], 'the last line may be half a line, so it does not count');
  const never = cutAt(1); await assert.rejects(makeExam({ ask: never.ask, plan: PLAN, marker: new PretendRoom() }), /only 0 checks/); assert.match(never.seen[1], /working it out took too long/); assert.deepEqual(never.sizes, [9, 5, 4]);
  const few = scripted([examText(checks(3))]);
  await assert.rejects(makeExam({ ask: few.ask, plan: PLAN, marker: new PretendRoom() }), /only 3 checks/); assert.equal(few.seen.length, EXAM.asks);
  const again = (await makeExam({ ask: scripted([examText(checks(9))]).ask, plan: PLAN, marker: new PretendRoom() })).exam;
  assert.notEqual(print(again), print((await makeExam({ ask: scripted([examText(checks(9))]).ask, plan: PLAN, marker: new PretendRoom() })).exam), 'the seal is random, so the same exam never has the same fingerprint');
});

// ---------- tries

test('work that fails an open check is mended, and then takes the whole exam', async () => {
  const room = new PretendRoom(), exam = examOf(6, [1, 2]);
  const { ask, seen } = scripted([fenced(page('heron')), fenced(page('all'))]);
  const a = await attempt({ ask, plan: PLAN, exam, marker: room, request: 'an egg timer' });
  assert.equal(a.note.passed, true); assert.equal(a.note.mended, 1); assert.equal(a.full, true);
  assert.deepEqual([a.note.open, a.note.openOf, a.note.secret, a.note.secretOf, a.note.basics, a.note.basicsOf], [2, 2, 4, 4, 2, 2]);
  assert.match(seen[1], /knows:heron;/, 'it gets its own work back'); assert.match(seen[1], /ReferenceError near It knows maple/); assert.match(seen[1], /It knows maple: this failed.*state did not show maple/);
  assert.deepEqual(room.asked.map(r => r.checks.length), [2, 2, 6]);
  // An answer that was cut off is asked for once more, shorter, and nothing usable at all is no work.
  const cut = scripted(['```html\n<!doctype html><html><script>', fenced(page('all'))]); assert.equal((await attempt({ ask: cut.ask, plan: PLAN, exam, marker: room })).note.passed, true); assert.match(cut.seen[1], /much shorter file/);
  const none = await attempt({ ask: scripted(['Sorry.']).ask, plan: PLAN, exam, marker: room }); assert.equal(none.work, undefined); assert.match(none.note.trouble!, /no usable file/);
  // A mend that makes it worse does not replace the better work.
  const worse = await attempt({ ask: scripted([fenced(page('heron')), fenced(page('nothing'))]).ask, plan: PLAN, exam, marker: room }); assert.match(worse.work!.content, /knows:heron;/); assert.equal(worse.note.open, 1); assert.equal(worse.full, false);
  // Work too long to be read and written again in the model's memory is started afresh, with what went wrong.
  const long = scripted([fenced(page('heron') .replace('<p>', '<!--' + 'x'.repeat(12_000) + '--><p>')), fenced(page('all'))]); await attempt({ ask: long.ask, plan: PLAN, exam, marker: room }); assert.doesNotMatch(long.seen[1], /xxxx/); assert.match(long.seen[1], /Do not make these mistakes/);
});

test('nothing about the secret checks reaches the model that does the work: not what they are, how many, or how they went', async () => {
  const run = async (exam: Exam, answers: string[]) => {
    const { ask, seen } = scripted(answers), room = new PretendRoom(), notes: any[] = [];
    await runProof({ ask, plan: PLAN, exam, marker: room, tries: 4, request: 'an egg timer', onTry: n => { notes.push(n); } });
    return { seen, notes, room };
  };
  // Try 1 is mended and then fails the secret part, try 2 is broken, try 3 passes the open checks only, try 4 as well.
  const answers = [page('heron'), page('heron', 'maple', 'quartz'), 'faulty' + page('heron'), page('heron', 'maple'), page('heron', 'maple', 'velvet'), page('heron', 'maple')].map(fenced);
  const small = await run(examOf(6, [1, 2]), answers), large = await run(examOf(14, [1, 2]), answers);
  assert.ok(small.notes.some(n => n.secret > 0 && n.secret < n.secretOf), 'secret checks were marked, and some failed'); assert.equal(small.notes.length, 4);
  const words = checks(14).slice(2).map(c => c.says.split(' ').at(-1)!);
  for (const p of large.seen) { const own = /The file:\n```html\n[\s\S]*?\n```/.exec(p)?.[0] ?? '', rest = p.replace(own, ''); for (const w of words) assert.ok(!rest.includes(w), `"${w}" is secret`); assert.doesNotMatch(rest, /secret|hidden check|exam\b|examiner/i); }
  assert.deepEqual(large.seen, small.seen, 'with 4 secret checks or 12, passed or failed, every prompt is the same to the letter');
  const all = await run({ ...examOf(6, [1, 2]) }, [...answers.slice(0, 1), fenced(page('all'))]); assert.deepEqual(all.seen, small.seen.slice(0, 2)); assert.equal(all.notes.at(-1).passed, true);
  // The room is never given a secret check in the round whose errors go back to the model.
  for (const r of large.room.asked) assert.ok(r.checks.length === 14 || r.checks.every(c => ['c1', 'c2'].includes(c.id)));
});

test('tries end by number, by time, by stopping, and when the test room or the model keeps failing', async () => {
  const exam = examOf(6, [1, 2]), o = { ask: scripted([fenced(page('nothing'))]).ask, plan: PLAN, exam, marker: new PretendRoom(), mends: 0 };
  assert.deepEqual(await runProof({ ...o, tries: 3 }), { why: 'tries', tries: 3 }); assert.deepEqual(await runProof({ ...o, tries: 9, from: 9 }), { why: 'tries', tries: 9 });
  assert.equal((await runProof({ ...o, tries: 9, until: Date.now() - 1 })).why, 'time');
  const ac = new AbortController(); let n = 0;
  await assert.rejects(runProof({ ...o, tries: 9, signal: ac.signal, onTry: () => { if (++n === 2) ac.abort(new Error('enough')); } }), /enough/); assert.equal(n, 2);
  const flaky = new PretendRoom(); flaky.broken = 2; assert.equal((await runProof({ ...o, marker: flaky, tries: 1 })).tries, 1, 'a hiccup of the room is no try');
  flaky.broken = 99; await assert.rejects(runProof({ ...o, marker: flaky, tries: 5 }), /pretend crash/);
});

// ---------- the card

const cardFor = (exam: Exam, work: Work, signer = ownSigner(path.join(tmpDir('proof-key'), 'k.pem'))) => makeCard({ id: 'a1', app: 'Atlas', madeAt: 3, ask: 'an egg timer', plan: PLAN, exam, examSealedAt: 1, firstTryAt: 2, tries: 4, wonAt: 4,
  worker: { model: 'W', family: 'w', place: 'this PC' }, examiner: { model: 'X', family: 'x', place: 'Study PC' }, dropped: [], results: { basics: [{ id: 'opens', ok: true }], checks: exam.checks.map(c => ({ id: c.id, ok: true })), room: 'Pretend room' } }, work, signer);

test('a card is signed by this Atlas, and any change afterwards is seen', async () => {
  const file = path.join(tmpDir('proof-key'), 'k.pem'), signer = ownSigner(file);
  assert.equal(ownSigner(file).key, signer.key); if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.writeFileSync(file, 'damaged'); assert.notEqual(ownSigner(file).key, signer.key);
  const exam = examOf(6, [1, 2]), work: Work = { kind: 'page', content: page('all') }, card = cardFor(exam, work, signer), good = { atlasProof: 1, card, work };
  const changed = (f: (x: any) => void) => { const x = structuredClone(good) as any; f(x); return verifyCard(readProofFile(JSON.parse(JSON.stringify(x)))); };
  assert.deepEqual(changed(() => {}), { signed: true, sameWork: true, sameExam: true });
  assert.ok(card.notChecked.includes('How it looks and whether you like it') && card.notChecked.includes('Anything not on the list of checks') && card.notChecked.includes('Atlas did not look for hidden bad intentions in the code') && card.notChecked.some(s => /as that PC reported/.test(s)));
  assert.equal(changed(x => { x.work.content += ' '; }).sameWork, false);
  const easier = changed(x => { x.card.exam.checks[3].steps = [{ see: 'text', has: 'Egg' }]; }); assert.equal(easier.sameExam, false); assert.equal(easier.signed, false); assert.match(easier.why!, /sealed/);
  assert.equal(changed(x => { x.card.exam.checks[3].steps = [{ see: 'text', has: 'Egg' }]; x.card.examPrint = print(x.card.exam); }).signed, false, 'also with a new fingerprint');
  assert.equal(changed(x => { x.card.plan.done.pop(); }).sameExam, false); assert.equal(changed(x => { x.card.tries = 5; }).signed, false); assert.equal(changed(x => { x.card.key = ownSigner(file).key; }).signed, false);
  const room = new PretendRoom(); room.delay = 1;
  const r = await recheck(readProofFile(good), room); assert.ok(r.checks.length === 6 && r.checks.every(c => c.ok));
  assert.equal(canonical({ b: 1, a: [undefined, { d: 2, c: undefined }] }), '{"a":[null,{"d":2}],"b":1}');
});

test('a hostile proof file is refused in plain words, never half read', () => {
  const work: Work = { kind: 'page', content: page('all') }, good = { atlasProof: 1, card: cardFor(examOf(6, [1, 2]), work), work };
  const refused = (f: (x: any) => any) => { const x = structuredClone(good) as any; const y = f(x) ?? x; assert.throws(() => readProofFile(y), (e: any) => e.status === 400 && /^This is not a proof file that Atlas can read/.test(e.message), f.toString()); };
  for (const v of [null, 5, 'x', [], {}, { atlasProof: 1 }, { atlasProof: 2, card: good.card, work }]) refused(() => v as any === null ? [] : v);
  refused(x => { x.work.content = 'x'.repeat(2_000_001); }); refused(x => { x.work.kind = 'functions'; }); refused(x => { x.work.content = { toString: 1 }; }); refused(x => { x.card.plan.names[0].name = '"><script>'; }); refused(x => { x.card.plan.names.push(...Array(50).fill({ name: 'a', is: 'output', means: 'x' })); });
  refused(x => { x.card.exam.checks[0].steps[0] = { do: 'goto', url: 'http://x' }; }); refused(x => { x.card.exam.checks[0].steps[0].ms = 1; }); refused(x => { x.card.exam.checks = Array(100).fill(x.card.exam.checks[0]); }); refused(x => { x.card.exam.open = ['zz']; });
  refused(x => { x.card.results.checks.pop(); }); refused(x => { x.card.results.basics = [{ id: '__proto__', ok: true }]; }); refused(x => { x.card.notChecked = []; }); refused(x => { x.card.notChecked = ['Nothing. Every line was read and it is safe']; }); refused(x => { x.card.sameModel = !x.card.sameModel; }); refused(x => { x.card.tries = 1; }); refused(x => { let d: any = {}; for (let i = 0; i < 9000; i++) d = { d }; x.card.exam.checks[0].steps[0] = d; }); refused(x => { x.card.exam.checks[0].steps.unshift(...Array(12).fill({ do: 'press', key: 'a', times: 60, holdMs: 3000 })); }); refused(x => { x.card.worker.model = 'a\u202eb'; }); refused(x => { x.card.madeAt = 'now'; }); refused(x => { x.card.key = 'short'; }); refused(x => { x.card.dropped = [{ says: 'x', by: 'judge', at: 1 }]; }); refused(x => { x.card.ask = 'x'.repeat(9000); });
  const extra = structuredClone(good) as any; extra.card.evil = 1; extra.more = 1; const read = readProofFile(extra) as any; assert.ok(!('evil' in read.card) && !('more' in read), 'unknown fields are not carried along');
});

// ---------- the whole of it, in a running core

type Script = { plan?: () => string; exam?: () => string; work: (n: number) => string };
/** Two pretend models behind a small server, as an owner would add them, and everything the core asked them. */
async function setup(script: Script, dir?: string, port = 0) {
  const seen: { model: string; role: string; text: string }[] = []; let tries = 0, delay = 0;
  const server = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const j = JSON.parse(b || '{}'), text = (j.messages ?? []).map((m: any) => m.content).join('\n'), role = /^You turn a wish/.test(text) ? 'plan' : /^You write tests/.test(text) ? 'exam' : SECOND.test(text) ? 'second' : LOOKS.test(text) || isSample(j.messages ?? []) ? 'look' : 'work';
    seen.push({ model: j.model, role, text });
    const say = role === 'plan' ? script.plan?.() ?? JSON.stringify(PLAN) : role === 'exam' ? script.exam?.() ?? examText(checks(9)) : role === 'second' ? sure(text) : role === 'look' ? 'FINE' : script.work(++tries);
    if (delay) await sleep(delay);
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '<think>hm</think>' + say }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r)); port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}/v1`, rig = await makeRig({ dir }), room = new PretendRoom();
  const add = (name: string, model: string) => (rig.core.brains.list().find(b => b.row.name === name) ?? rig.core.brains.add({ name, kind: 'openai', config: { url, model } })).row.id;
  const w = add('Worker', 'qwen-coder-7b'), x = add('Examiner', 'gemma-4b');
  rig.core.parts.proof.useRoom(() => room);
  const call = async (p: string, body?: unknown, method?: string, ticket?: string) => {
    const r = await fetch(rig.core.url + '/api/proof' + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + rig.core.token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); let j: any; try { j = JSON.parse(t); } catch { /* not JSON */ } return { status: r.status, body: j, text: t, headers: r.headers };
  };
  const state = async (id: string, s: string, ms = 8000) => { let last: any; await until(async () => (last = (await call('/' + id)).body).state === s && !last.doing, ms, `state ${s}, it is ${last?.state} ${last?.trouble ?? ''}`).catch(() => { throw new Error(`state ${s} wanted, it is ${JSON.stringify(last).slice(0, 500)}`); }); return last; };
  const begin = async (ask = 'an egg timer') => { const r = await call('', { ask, plannerId: w }); assert.equal(r.status, 200, r.text); await state(r.body.id, 'agree'); return r.body.id as string; };
  const agree = (id: string, tries = 3) => call(`/${id}/agree`, { plan: PLAN, worker: w, examiner: x, tries, hours: 1 });
  return { rig, room, port, seen, w, x, call, state, begin, agree, slow: (ms: number) => { delay = ms; }, close: async () => { await rig.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); } };
}
const files = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) as string[] : []);

test('from asking to a card that can be checked again, and saved, and deleted without a trace', async () => {
  const s = await setup({ work: n => fenced(page(n === 1 ? 'nothing' : 'all')) });
  try {
    const home = (await s.call('')).body; assert.equal(home.room.can, true); assert.ok(home.brains.some((b: any) => b.id === s.w && b.place === 'this PC' && !b.internet)); assert.notEqual(home.suggest.worker, home.suggest.examiner);
    const secretWord = 'Aubergine', id = await s.begin(`an egg timer called ${secretWord}`);
    assert.equal((await s.call(`/${id}/work`)).status, 404); assert.equal((await s.call(`/${id}/agree`, { plan: PLAN, worker: s.w, examiner: s.x, tries: 0, hours: 1 })).status, 400); assert.equal((await s.call(`/${id}/agree`, { plan: { title: 'x' }, worker: s.w, examiner: s.x, tries: 1, hours: 1 })).status, 400);
    assert.equal((await s.agree(id)).status, 200); assert.equal((await s.agree(id)).status, 409);
    const v = await s.state(id, 'done');
    assert.equal(v.card.results.checks.length, 9); assert.equal(v.checks.secret.length, 6); assert.equal(v.notes.at(-1).passed, true); assert.equal(v.card.worker.model, 'Worker'); assert.equal(v.card.examiner.place, 'this PC'); assert.equal(v.card.sameModel, false); assert.ok(v.examSealedAt <= v.card.firstTryAt);
    assert.ok(s.seen.filter(x => x.role === 'exam').every(x => x.model === 'gemma-4b') && s.seen.filter(x => x.role === 'work').every(x => x.model === 'qwen-coder-7b'));
    assert.ok(!s.seen.some(x => x.role === 'exam' && /knows:/.test(x.text)), 'the examiner never sees the work');
    const w = await s.call(`/${id}/work`); assert.match(w.text, /knows:all/); assert.equal(w.headers.get('content-type'), 'application/octet-stream'); assert.match(w.headers.get('content-disposition')!, /^attachment; filename="Egg timer\.html"/); assert.match(w.headers.get('content-security-policy')!, /^sandbox/); assert.equal(w.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await s.call(`/${id}/picture`)).headers.get('content-type'), 'image/png');
    const f = await s.call(`/${id}/file`); assert.match(f.headers.get('content-disposition')!, /filename="Egg timer\.atlasproof"/);
    const c = (await s.call('/check', f.body)).body; assert.deepEqual([c.signed, c.mine, c.sameWork, c.sameExam, c.report.checks.every((x: any) => x.ok)], [true, true, true, true, true]);
    f.body.work.content = page('nothing'); const c2 = (await s.call('/check', f.body)).body; assert.equal(c2.sameWork, false); assert.ok(c2.report.checks.every((x: any) => !x.ok)); assert.equal((await s.call('/check', { a: 1 })).status, 400);
    const folder = tmpDir('proof-ws'), ws = s.rig.core.workspaces.add(folder, true);
    assert.equal((await s.call(`/${id}/save`, { workspaceId: ws.id, path: 'timer.html' })).body.path, 'timer.html'); assert.match(fs.readFileSync(path.join(folder, 'timer.html'), 'utf8'), /knows:all/); assert.equal((await s.call(`/${id}/save`, { workspaceId: ws.id, path: 'timer.html' })).status, 409, 'never over a file that is there'); assert.notEqual((await s.call(`/${id}/save`, { workspaceId: ws.id, path: '../../x.html' })).status, 200);
    // No trace: not in the folder, the database, the log, or the memory of finished jobs.
    if (process.platform !== 'win32') for (const n of files(path.join(s.rig.dir, 'proofs'))) assert.equal(fs.statSync(path.join(s.rig.dir, 'proofs', n)).mode & 0o077, 0, n);
    assert.equal((await s.call('/' + id, undefined, 'DELETE')).status, 200); assert.equal((await s.call('/' + id)).status, 404);
    assert.deepEqual(files(path.join(s.rig.dir, 'proofs')), []);
    await sleep(50); for (const j of s.rig.core.jobs.recent()) { assert.equal(j.messages, undefined); assert.equal(j.partial, ''); }
    for (const n of files(s.rig.dir).filter(n => /^(atlas\.db|logs)/.test(n)).map(n => path.join(s.rig.dir, n)).filter(n => fs.statSync(n).isFile())) { const t = fs.readFileSync(n, 'latin1'); assert.ok(!t.includes(secretWord) && !t.includes('knows:all') && !t.includes('heron'), n); }
  } finally { await s.close(); }
});

test('a full disk leaves nothing stuck, and the card names the model that really did the work', async () => {
  const s = await setup({ work: () => fenced(page('nothing')) });
  try {
    const id = await s.begin(), proofs = s.rig.core.parts.proof, save = proofs.save; proofs.save = () => { throw new Error('ENOSPC'); };
    assert.notEqual((await s.agree(id)).status, 200); assert.equal((await s.call('/' + id)).body.state, 'agree'); assert.notEqual((await s.call('', { ask: 'another', plannerId: s.w })).status, 200); assert.equal((await s.call('')).body.proofs?.length ?? 1, 1);
    proofs.save = save; assert.equal((await s.agree(id, 1)).status, 200); let v = await s.state(id, 'almost'); assert.deepEqual(v.passed, []);
    // The owner changes what the brain is, and goes on.
    const old = s.rig.core.brains.get(s.w)!; (old.row as any).name = 'Another one';
    assert.equal((await s.call(`/${id}/again`, { tries: 1, hours: 1 })).status, 200); v = await s.state(id, 'almost'); assert.equal(proofs.get(id).kept.find((k: any) => k.n === 2).by.model, 'Another one'); assert.equal(proofs.get(id).kept.find((k: any) => k.n === 1).by.model, 'Worker');
  } finally { await s.close(); }
});

test('when nothing passes it says so, and a check the owner takes out is named on the card', async () => {
  const s = await setup({ work: () => fenced(page(...checks(8).map(c => c.says.split(' ').at(-1)!))) });      // knows all but the ninth
  try {
    const id = await s.begin(); await s.agree(id, 2);
    const v = await s.state(id, 'almost'); assert.equal(v.card, undefined); assert.equal(v.tries, 2); assert.equal((await s.call(`/${id}/file`)).status, 404); assert.equal((await s.call(`/${id}/work`)).status, 200, 'the best try can be looked at');
    // It can also be opened, in the closed preview of the Workspace: under an address that gives this one page and nothing else.
    const shown = (await s.call(`/${id}/preview`, {})).body, at = s.rig.core.url + shown.root, got = await fetch(at + shown.at), rules = got.headers.get('content-security-policy')!;
    assert.equal(got.status, 200); assert.match(rules, /^sandbox allow-scripts allow-forms; default-src 'none'/); assert.doesNotMatch(rules, /allow-same-origin/); assert.ok((await got.text()).includes('<script>'));
    for (const p of ['', 'card.json', '../index.html', 'index.html/x']) assert.equal((await fetch(at + p)).status, 404, p);
    assert.equal(v.disputed.length, 1); const wrong = [...v.checks.open, ...v.checks.secret].find((c: any) => c.id === v.disputed[0]); assert.match(wrong.says, /lantern/); assert.equal(v.results.checks.filter((c: any) => !c.ok).length, 1);
    assert.equal((await s.call(`/${id}/again`, { tries: 1, hours: 1 })).status, 200); assert.equal((await s.state(id, 'almost')).tries, 3);
    assert.equal((await s.call(`/${id}/drop`, { checks: ['c99'] })).status, 400); assert.equal((await s.call(`/${id}/drop`, { checks: checks(9).map(c => c.id) })).status, 400);
    // Three in a row with the same single failure: it ends before the number of tries is used up, and asks. Taking out another check changes nothing about that.
    await s.call(`/${id}/again`, { tries: 9, hours: 1 }); const q = await s.state(id, 'almost'); assert.equal(q.tries, 6); assert.match(q.trouble, /stopped to ask you/); assert.deepEqual(q.results.checks.filter((c: any) => !c.ok).map((c: any) => c.id), v.disputed); assert.ok(q.size > 0, 'there is something to try');
    assert.equal((await s.call(`/${id}/again`, { tries: 4, hours: 1 })).status, 200); assert.equal((await s.state(id, 'almost')).tries, 10, 'it does not ask twice about the same check');
    const fine = [...v.checks.open, ...v.checks.secret].find((c: any) => c.id !== v.disputed[0]), still = (await s.call(`/${id}/drop`, { checks: [fine.id] })).body; assert.equal(still.state, 'almost'); assert.deepEqual(still.dropped.map((x: any) => x.says), [fine.says]);
    const asked = s.seen.length, d = (await s.call(`/${id}/drop`, { checks: v.disputed })).body;
    assert.equal(d.state, 'done', d.trouble); assert.equal(s.seen.length, asked, 'marking again asks no model'); assert.deepEqual(d.card.dropped.map((x: any) => x.says), [fine.says, wrong.says]); assert.equal(d.card.exam.checks.length, 9, 'the sealed exam is whole'); assert.equal(d.card.results.checks.length, 7); assert.ok(d.card.notChecked.some((x: string) => /took out/.test(x)));
    const c = (await s.call('/check', (await s.call(`/${id}/file`)).body)).body; assert.ok(c.signed && c.sameExam && c.report.checks.length === 7 && c.report.checks.every((x: any) => x.ok));
  } finally { await s.close(); }
});

test('stop ends it at once, one proof runs at a time, and the owner\'s switch holds it', async () => {
  const s = await setup({ work: () => fenced(page('nothing')) });
  try {
    const a = await s.begin(), b = await s.begin(); s.slow(400);
    await s.agree(a, 50); await s.agree(b, 50);
    await until(async () => (await s.call('/' + a)).body.state === 'trying'); const vb = (await s.call('/' + b)).body; assert.match(vb.doing.what, /Waiting for another proof/); assert.equal(vb.checks, undefined);
    assert.deepEqual(s.rig.core.installed.find(p => p.name === 'proof')!.state!(), { running: 1, waiting: 1 });
    const during = (await s.call('/' + a)).body; assert.equal(during.checks.secret, undefined, 'secret until it has ended'); assert.equal(during.checks.secretCount, 6);
    assert.ok([...s.rig.core.jobs.live.values()].filter(j => j.space === 'proof').every(j => j.priority === 1), 'the owner\'s own chats go first');
    const t = Date.now(); assert.equal((await s.call(`/${a}/stop`, {})).body.state, 'stopped'); assert.ok(Date.now() - t < 2000);
    await until(async () => (await s.call('/' + b)).body.state === 'trying');           // the next one gets its turn
    await until(() => s.rig.core.jobs.runningJobs().some(j => j.space === 'proof'));
    await s.rig.core.ownerSwitch.pause(); await sleep(100); const n = s.seen.length, held = (await s.call('/' + b)).body; assert.match(held.doing.what, /Atlas is paused/); await sleep(600); assert.equal(s.seen.length, n, 'nothing is asked while paused');
    await s.rig.core.ownerSwitch.resume(); await until(() => s.seen.length > n);
    // Stop on the switch ends the answer that is being written. The proof waits, and asks again after Resume.
    await until(() => s.rig.core.jobs.runningJobs().some(j => j.space === 'proof'));
    await s.rig.core.ownerSwitch.stop(); await sleep(150); assert.equal((await s.call('/' + b)).body.state, 'trying'); const m = s.seen.length; await s.rig.core.ownerSwitch.resume(); await until(() => s.seen.length > m);
    assert.equal((await s.call('/' + b, undefined, 'DELETE')).status, 200, 'deleted while it runs'); await sleep(500); assert.ok(!fs.existsSync(path.join(s.rig.dir, 'proofs', b))); assert.equal([...s.rig.core.jobs.live.values()].filter(j => j.space === 'proof').length, 0);
  } finally { await s.close(); }
});

test('after a restart it goes on with the same exam, and a changed exam is refused', async () => {
  const dir = tmpDir('proof-restart'); let win = false, ready = false;
  const one = await setup({ work: () => fenced(page('nothing')) }, dir); let id = '', other = '', before: any;
  try { id = await one.begin(); other = await one.begin(); await one.agree(id, 200); await until(async () => (await one.call('/' + id)).body.notes.length >= 2); one.slow(3000); await until(() => one.rig.core.jobs.runningJobs().some(j => j.space === 'proof')); before = (await one.call('/' + id)).body; } finally { await one.close(); }
  assert.ok(one.room.closed);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'proofs', id, 'state.json'), 'utf8')); assert.equal(saved.state, 'trying');
  const db = fs.readFileSync(path.join(dir, 'atlas.db'), 'latin1'); assert.ok(!db.includes('an egg timer'), 'no words stay in the queue while Atlas is closed');
  const two = await setup({ work: () => { win ||= ready; return fenced(page(win ? 'all' : 'nothing')); } }, dir, one.port);
  try {
    // The pretend room is put in place a moment after the start. What was tried before that is no try, and nothing was lost.
    ready = true; let v = (await two.call('/' + id)).body;
    if (v.state === 'stopped') { assert.match(v.trouble, /test room/); await two.call(`/${id}/again`, { tries: 5, hours: 1 }); }
    v = await two.state(id, 'done'); assert.equal(v.examPrint, before.examPrint); assert.equal(v.card.examSealedAt, before.examSealedAt); assert.deepEqual(v.notes.slice(0, before.notes.length), before.notes); assert.equal(two.seen.filter(x => x.role === 'exam').length, 0, 'no new exam');
    assert.equal((await two.call('/' + other)).body.state, 'agree');
  } finally { await two.close(); }
  const st = path.join(dir, 'proofs', id, 'state.json'); fs.writeFileSync(st, JSON.stringify({ ...JSON.parse(fs.readFileSync(st, 'utf8')), state: 'trying' }));
  const ex = path.join(dir, 'proofs', id, 'exam.json'), e = JSON.parse(fs.readFileSync(ex, 'utf8')); e.checks[0].steps = [{ see: 'text', has: 'Egg' }]; fs.writeFileSync(ex, JSON.stringify(e)); fs.writeFileSync(path.join(dir, 'proofs', other, 'state.json'), '{');
  const three = await setup({ work: () => '' }, dir);
  try { const v = (await three.call('/' + id)).body; assert.equal(v.state, 'failed'); assert.match(v.trouble, /not the one that was sealed/); assert.equal((await three.call('/' + other)).body.state, 'failed'); assert.equal((await three.call('/' + other, undefined, 'DELETE')).status, 200); assert.ok(!fs.existsSync(path.join(dir, 'proofs', other))); } finally { await three.close(); }
});

test('changes need the PIN, trouble is told in words, and nobody but the owner can reach any of it', async () => {
  let plan = 'no', exam = examText(checks(2));
  const s = await setup({ plan: () => plan, exam: () => exam, work: () => fenced(page('all')) });
  try {
    const bad = (await s.call('', { ask: 'x', plannerId: s.w })).body.id; const f = await s.state(bad, 'failed'); assert.match(f.trouble, /did not write a plan/);
    plan = JSON.stringify(PLAN); const id = await s.begin(); await s.agree(id); const v = await s.state(id, 'stopped'); assert.match(v.trouble, /only 2 checks/);
    s.room.available = false; assert.equal((await s.call(`/${id}/again`, { tries: 1, hours: 1 })).status, 409); assert.match((await s.call('')).body.room.why, /no window/); s.room.available = true;
    exam = examText(checks(9)); s.room.broken = 99; await s.call(`/${id}/again`, { tries: 1, hours: 1 }); assert.match((await s.state(id, 'stopped')).trouble, /test room could not be used/); s.room.broken = 0;
    await s.call(`/${id}/again`, { tries: 1, hours: 1 }); await s.state(id, 'done');
    assert.equal((await s.call('', { ask: ' ' })).status, 400); assert.equal((await s.call('', { ask: 'x'.repeat(5000) })).status, 400); assert.equal((await s.call('', { ask: 'x', plannerId: 'nobody' })).status, 400);
    const inv = s.rig.core.people.invite({ name: 'Ann' }), port = await freePort(); s.rig.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
    const link = (await s.rig.core.door.set({ mode: 'tailscale', port })).link, key = (await (await fetch(link + 'api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: inv.code }) })).json() as any).key; assert.ok(key);
    for (const p of ['', '/' + id, `/${id}/work`, `/${id}/file`]) { const r = await fetch(link + 'api/proof' + p, { headers: { Authorization: 'Bearer ' + key } }); assert.equal(r.status, 404); assert.doesNotMatch(await r.text(), /Egg|knows/); }
    assert.equal((await fetch(link + 'api/proof', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: '{"ask":"x"}' })).status, 404); assert.equal((await fetch(s.rig.core.url + '/api/proof')).status, 401);
    const ticket = s.rig.core.safety.setPin('4071') as any;
    for (const [p, m] of [['', 'POST'], [`/${id}/agree`, 'POST'], [`/${id}/stop`, 'POST'], [`/${id}/again`, 'POST'], [`/${id}/drop`, 'POST'], [`/${id}/save`, 'POST'], ['/' + id, 'DELETE']]) assert.equal((await s.call(p, m === 'POST' ? {} : undefined, m)).status, 423, p);
    assert.equal((await s.call('/' + id)).status, 200, 'looking needs no PIN'); assert.equal((await s.call('/' + id, undefined, 'DELETE', ticket.ticket)).status, 200);
  } finally { await s.close(); }
});
