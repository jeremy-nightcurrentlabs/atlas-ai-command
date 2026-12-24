// Atlas Proof: how much an exam notices. The reader and the counting with a pretend test room, then a few copies in the real one.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep, tmpDir } from './helpers.ts';
import { print } from '../src/core/proof/exam.ts';
import { makeCard, ownSigner, readProofFile, verifyCard, withStrength } from '../src/core/proof/card.ts';
import { brokenCopies, faultsIn, measure, programs, tokens, withFault } from '../src/core/proof/strength.ts';
import { makeMarker } from '../src/core/proof/marker.ts';
import { Proofs } from '../src/core/proof/proof.ts';
import type { Check, Exam, Marker, MarkRequest, Plan, Report, Work } from '../src/core/proof/types.ts';

const js = (content: string): Work => ({ kind: 'functions', content }), page = (content: string): Work => ({ kind: 'page', content });
const all = (w: Work) => faultsIn(w).map(f => [f.kind, w.content.slice(f.at, f.end), f.to]);
const kinds = (w: Work, kind: string) => all(w).filter(f => f[0] === kind).map(f => f[1]);

test('nothing inside words, comments, patterns or templates is changed, but the code inside a template is', () => {
  const w = js('var a = "1 + 2 < 3"; // 4 + 5\n/* 6 < 7 */ var b = \'it\\\'s 8 - 9\', c = /[/"]1+2/g.test(a), d = `10 - ${a.length * 11} < ${`12 ${13}`} + 14`;\nvar e = a.length / 15 / 16;');
  assert.deepEqual(kinds(w, 'number'), ['11', '13', '15', '16']); assert.deepEqual(kinds(w, 'sum'), ['*', '/', '/']); assert.deepEqual(kinds(w, 'edge'), []);
  assert.deepEqual(tokens('if (x) /a+b/.test(y)').list.filter(t => t.k === 'regex').map(t => t.s), ['/a+b/']);
  assert.deepEqual(tokens('return /a/.test(y)').list[1].k, 'regex'); assert.deepEqual(tokens('(a + b) / c / d').list.filter(t => t.k === 'regex'), []);
  // After a } it can be either, so reading stops there. What came before is still used.
  assert.deepEqual(kinds(js('var a = 1 + 2; {} /3+4/.test("x");'), 'number'), ['1', '2']);
  for (const bad of ['"open', '`open ${1', '/* open', 'a ) b', '`${ ( }`', '@x', '/[/', '\\u0061']) assert.doesNotThrow(() => tokens(bad), bad);
});

test('the faults are the small ones that are meant, in the places that are meant', () => {
  const w = js('function f(n, l) {\n  let s = 0\n  for (let i = 0; i < l.length; i++) { s += l[i]; }\n  if (n > 3 && s === 2) return -1;\n  l.sort();\n  s++\n  return "sum " + s;\n}');
  assert.deepEqual(all(w).filter(f => f[0] !== 'number'), [['edge', '<', '<='], ['gone', 's += l[i]', ''], ['sum', '+=', '-='], ['turned', '(n > 3 && s === 2)', '(!(n > 3 && s === 2))'], ['edge', '>', '>='], ['both', '&&', '||'], ['turned', '===', '!=='], ['gone', 'l.sort()', ''], ['gone', 's++', ''], ['sum', '++', '--'], ['gone', 'return "sum " + s', '']]);
  assert.deepEqual(kinds(js('if (a)\n  go()\nstop()'), 'gone'), ['stop()'], 'what an if decides about is not left out: the next line would take its place');
  assert.deepEqual(all(js('x = 2.50')).filter(f => f[0] === 'number'), [['number', '2.50', '3.50']]); assert.deepEqual(kinds(js('x = 0x10 + 1e5 + 10n'), 'number'), []);
  assert.equal(withFault(js('a = 1'), { kind: 'number', at: 4, end: 5, to: '1' }), null, 'the same as before'); assert.equal(withFault(js('a = 1'), { kind: 'number', at: 4, end: 5, to: '(', script: { at: 0, end: 5 } }), null, 'does not parse');
  const buttons = js('go.addEventListener("click", () => { n(1, 2); }, false); stop.onclick = halt; x.onclick = null; r.onclick = () => { a(); b(); };');
  assert.deepEqual(kinds(buttons, 'dead'), ['() => { n(1, 2); }', 'halt', '() => { a(); b(); }']);
});

test('in a page only its programs and what its parts react to are changed', () => {
  const w = page('<!doctype html><!-- <script>var no = 1;</script> --><style>p{width:2px}</style><p title="a > 3" onclick="go(4)" on="">5 + 6</p><textarea><script>7</script></textarea>\n<script type="application/json">{"a":8}</script><script src="x.js">9</script><SCRIPT type="module">var a = 10;</SCRIPT><script>var b = "</p>" + 11;</script><script>this does not parse 12</script>');
  assert.equal(programs(w).scripts.length, 3); assert.deepEqual(all(w), [['number', '10', '11'], ['number', '11', '12'], ['dead', '"go(4)"', '""']]);
  assert.deepEqual(faultsIn(page('<p>1 + 1</p>')), []); assert.deepEqual(faultsIn(page('<script>var a = 1')), []); assert.deepEqual(faultsIn(js('a=1;'.repeat(60_000))), [], 'too long to be read here');
  const from = Date.now(); for (const s of ['<', '<a ', '<script>', '<!--', '<a b="']) faultsIn(page(s.repeat(150_000 / s.length))); for (const s of ['(', 'a+', '`${', '{a;', 'a\n', 'if(a)', '/', 'x.onclick=']) faultsIn(js(s.repeat(150_000 / s.length)));
  assert.ok(Date.now() - from < 8000, `hostile work does not hold Atlas up (${Date.now() - from} ms)`);
});

const SUMS = js('function add(a, b) { return a + b; }\nfunction big(n) { if (n > 10 && n < 100) { return true; } return false; }\nfunction twice(n) { n = n * 2; return n; }\nfunction third(l) { return l[2]; }\n');
test('the same seed gives the same copies, never more than twenty, all different and all of them programs', () => {
  const a = brokenCopies(SUMS, 'one'), b = brokenCopies(SUMS, 'one'), c = brokenCopies(SUMS, 'two');
  assert.deepEqual(a, b); assert.notDeepEqual(a.map(x => x.work.content), c.map(x => x.work.content));
  const many = brokenCopies(js(Array.from({ length: 80 }, (_, i) => `function f${i}(a) { return a + ${i} * 2 > 5; }`).join('\n')), 'x');
  assert.equal(many.length, 20); assert.ok(new Set(many.map(x => x.fault.kind)).size >= 4, 'of several kinds');
  for (const x of [...a, ...many]) assert.doesNotThrow(() => new Function(x.work.content)); assert.equal(new Set(a.map(x => x.work.content)).size, a.length); assert.ok(a.every(x => x.work.content !== SUMS.content));
});

// ---------- counting, with a pretend test room

const CHECKS: Check[] = [{ id: 'c1', says: 'Adds', steps: [{ call: 'add', with: [1, 2], gives: 3 }] }, { id: 'c2', says: 'Tells big ones', steps: [{ call: 'big', with: [50], gives: true }, { call: 'big', with: [5], gives: false }] }];
const NAMES = ['add', 'big', 'twice', 'third'].map(name => ({ name, is: 'function' as const, means: name + '(...)' }));
/** A pretend room that finds a copy at fault when `sees` says so. */
const room = (sees: (content: string) => boolean, o: { hang?: (n: number) => boolean; fail?: number } = {}) => {
  const asked: MarkRequest[] = [];
  const m: Marker = { can: async () => ({ can: true }), close: async () => {}, mark: async (r, signal): Promise<Report> => {
    asked.push(r); const n = asked.length;
    if (o.fail === n) throw new Error('pretend crash');
    if (o.hang?.(n)) await new Promise((_, no) => signal!.addEventListener('abort', () => no(signal!.reason), { once: true }));
    signal?.throwIfAborted(); const bad = r.work.content !== SUMS.content && sees(r.work.content);
    return { basics: [{ id: 'opens', ok: true }], checks: r.checks.map((c, i) => ({ id: c.id, ok: !(bad && i === 0) })), errors: [], ms: 1, room: 'Pretend' };
  } };
  return { m, asked };
};
const go = (m: Marker, more = {}) => measure({ work: SUMS, names: NAMES, checks: CHECKS, marker: m, seed: 's', ...more });

test('it counts what is noticed, and says nothing when that would not be honest', async () => {
  const n = brokenCopies(SUMS, 's').length, some = room(c => !c.includes('a + b')), got = await go(some.m);
  assert.deepEqual([got!.made, some.asked.length], [n, n + 1]); assert.ok(got!.noticed > 0 && got!.noticed < n); assert.ok(some.asked.every(r => r.firstFail && !r.picture)); assert.equal(some.asked[0].work.content, SUMS.content, 'the work itself first');
  assert.deepEqual(await go(room(() => false).m), { made: n, noticed: 0 }); assert.deepEqual(await go(room(() => true).m), { made: n, noticed: n });
  const few = room(() => true); assert.equal(await measure({ work: js('function a() { return 1; }'), names: [], checks: CHECKS, marker: few.m, seed: 's' }), null); assert.equal(few.asked.length, 0, 'too few places for a fault');
  assert.equal(await go({ ...some.m, mark: async r => ({ basics: [{ id: 'opens', ok: true }], checks: r.checks.map(c => ({ id: c.id, ok: false })), errors: [], ms: 1, room: '' }) }), null, 'the work itself does not pass a second time');
});

test('it ends at its time and at once when it is stopped, and a copy that hangs does not count', async () => {
  let from = Date.now(); assert.equal(await go(room(() => true, { hang: n => n === 1 }).m, { budgetMs: 150 }), null); assert.ok(Date.now() - from < 2000);
  from = Date.now(); assert.equal(await go(room(() => true, { hang: n => n === 8 }).m, { budgetMs: 400 }).then(s => s?.made), 6); assert.ok(Date.now() - from < 2000);
  const ac = new AbortController(); setTimeout(() => ac.abort(new Error('enough')), 50); from = Date.now();
  await assert.rejects(go(room(() => true, { hang: n => n === 3 }).m, { signal: ac.signal }), /enough/); assert.ok(Date.now() - from < 2000);
  await assert.rejects(go(room(() => true, { fail: 3 }).m), /pretend crash/);
});

// ---------- the card

const PLAN: Plan = { title: 'Sums', kind: 'functions', done: ['add adds'], names: NAMES }, EXAM: Exam = { v: 1, planPrint: print(PLAN), seal: 'x'.repeat(32), checks: CHECKS, open: ['c1'] };
const signer = ownSigner(path.join(tmpDir('proof-key'), 'k.pem')), by = { model: 'M', family: 'm', place: 'this PC' };
const CARD = makeCard({ id: 'a1', app: 'Atlas', madeAt: 3, ask: 'sums', plan: PLAN, exam: EXAM, examSealedAt: 1, firstTryAt: 2, tries: 1, wonAt: 1, worker: by, examiner: by, dropped: [], results: { basics: [{ id: 'opens', ok: true }], checks: CHECKS.map(c => ({ id: c.id, ok: true })), room: 'Pretend' } }, SUMS, signer);

test('on the card it is signed and read strictly, and a card without it stays good', () => {
  const file = (card: unknown) => readProofFile(JSON.parse(JSON.stringify({ atlasProof: 1, card, work: SUMS })));
  assert.ok(verifyCard(file(CARD)).signed); assert.ok(!('strength' in file(CARD).card));
  const now = withStrength(CARD, { made: 20, noticed: 15 }, signer), read = file(now); assert.deepEqual(read.card.strength, { made: 20, noticed: 15 }); assert.deepEqual(verifyCard(read), { signed: true, sameWork: true, sameExam: true }); assert.equal(now.madeAt, CARD.madeAt);
  assert.equal(verifyCard(file({ ...now, strength: { made: 20, noticed: 20 } })).signed, false); assert.equal(verifyCard(file({ ...now, strength: undefined })).signed, false);
  for (const s of [null, 15, [], {}, 'all', { made: 20 }, { made: 4, noticed: 4 }, { made: 21, noticed: 1 }, { made: 10, noticed: 11 }, { made: 10, noticed: -1 }, { made: 10.5, noticed: 1 }, { made: '10', noticed: 1 }]) assert.throws(() => file({ ...CARD, strength: s }), /not a proof file/, JSON.stringify(s));
  assert.throws(() => withStrength(CARD, { made: 2, noticed: 1 }, signer));
});

test('the card is there at once, the number comes later, and a failure or a stop leaves the card as it was', async () => {
  const start = (marker: Marker) => {
    const ps = new Proofs({ paths: { root: tmpDir('proof-strength') }, ownerSwitch: { state: 'open' }, jobs: { live: new Map() } } as any, { news: () => {}, room: () => marker }) as any, id = '0123456789abcdef', dir = path.join(ps.dir, id);
    fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'try-1.txt'), SUMS.content);
    const p = { v: 1, id, ask: 'sums', title: 'Sums', state: 'trying', createdAt: 1, plan: PLAN, exam: EXAM, examPrint: print(EXAM), examSealedAt: 1, firstTryAt: 2, worker: by, examiner: by, dropped: [],
      notes: [{ n: 1, at: 1, ms: 1, mended: 0, basics: 1, basicsOf: 1, open: 1, openOf: 1, secret: 1, secretOf: 1, passed: true }], kept: [{ n: 1, results: CARD.results, room: 'Pretend', full: true, by }] } as any;
    ps.all.set(id, p); assert.equal(ps.won(p), true);
    assert.equal(p.state, 'done'); assert.equal(ps.view(p).measuring, true); assert.ok(verifyCard(ps.file(id).file).signed, 'handed over while it is still being measured'); assert.equal(p.card.strength, undefined);
    return { ps, p, id, dir, saved: () => JSON.parse(fs.readFileSync(path.join(dir, 'card.json'), 'utf8')) };
  };
  const good = start(room(c => !c.includes('a + b')).m); await good.p.measuring.done;
  assert.equal(good.ps.view(good.p).measuring, undefined); assert.ok(good.p.card.strength.noticed > 0); assert.deepEqual(good.saved(), good.p.card); assert.ok(verifyCard(good.ps.file(good.id).file).signed);
  good.ps.save(good.p); assert.ok(!fs.readFileSync(path.join(good.dir, 'state.json'), 'utf8').includes('measuring'));
  const failed = start(room(() => true, { fail: 4 }).m); await failed.p.measuring.done; assert.equal(failed.p.state, 'done'); assert.equal(failed.saved().strength, undefined); assert.ok(verifyCard(failed.ps.file(failed.id).file).signed);
  const stopped = start(room(() => true, { hang: n => n === 3 }).m); await sleep(30); await stopped.ps.stop(stopped.id); assert.equal(stopped.p.state, 'done'); assert.equal(stopped.saved().strength, undefined);
  const deleted = start(room(() => true, { hang: n => n === 3 }).m); await sleep(30); await deleted.ps.remove(deleted.id); assert.equal(fs.existsSync(deleted.dir), false);
  const closing = start(room(() => true, { hang: n => n === 3 }).m), from = Date.now(); await closing.ps.close(); assert.ok(Date.now() - from < 2000); assert.equal(closing.saved().strength, undefined);
});

// ---------- the real test room

const marker = makeMarker(), able = await marker.can(), skip = able.can ? false : 'the test room cannot run here: ' + able.why;
after(() => marker.close());

test('in the real room marking can stop at the first thing that is wrong, and a copy that freezes holds nothing up', { skip }, async () => {
  const slow: Check[] = Array.from({ length: 12 }, (_, i) => ({ id: 's' + i, says: 's' + i, steps: i ? [{ do: 'wait', ms: 2500 }, { see: 'text', has: 'hello' }] : [{ see: 'text', has: 'never there' }] }));
  const work = page('<!doctype html><p id="a">hello</p>'), names = [{ name: 'a', is: 'output' as const, means: '' }];
  let from = Date.now(); const r = await marker.mark({ work, names, checks: slow, firstFail: true }); assert.ok(Date.now() - from < 4500, `${Date.now() - from} ms`); assert.ok(r.checks.every(c => !c.ok));
  assert.ok((await marker.mark({ work, names, checks: slow.slice(1, 3), firstFail: true })).checks.every(c => c.ok), 'the next marking is not disturbed, and what is right passes');
  from = Date.now(); const f = await marker.mark({ work: js('function add() { for (;;) {} }'), names: NAMES.slice(0, 1), checks: CHECKS.slice(0, 1), firstFail: true }); assert.equal(f.checks[0].ok, false); assert.ok(Date.now() - from < 15_000, `${Date.now() - from} ms`);
});
test('in the real room an exam that looks closely notices nearly all of the faults in a small page', { skip }, async () => {
  const work = page('<!doctype html><button id="up">Up</button><button id="down">Down</button><p>Count: <span id="n">0</span></p><script>\nlet n = 0;\nconst show = () => { document.getElementById("n").textContent = `${n}`; };\ndocument.getElementById("up").addEventListener("click", () => { if (n < 3) n += 1; show(); });\ndocument.getElementById("down").onclick = () => { if (n > 0) { n -= 1; } show(); };\n</script>');
  const names = [{ name: 'up', is: 'button' as const, means: '' }, { name: 'down', is: 'button' as const, means: '' }, { name: 'n', is: 'output' as const, means: '' }], c = (on: string, times: number) => ({ do: 'click' as const, on, times }), n = (than: number) => ({ see: 'number' as const, on: 'n', is: 'equal' as const, than });
  const close: Check[] = [{ id: 'c2', says: 'Up to three', steps: [c('up', 2), n(2), c('up', 3), n(3)] }, { id: 'c3', says: 'Down to none', steps: [c('up', 2), c('down', 1), n(1), c('down', 3), n(0)] }];
  const b = await measure({ work, names, checks: close, marker, seed: 's' });
  assert.ok(b!.noticed >= b!.made - 2, JSON.stringify(b));
});
