// Things that happen one after another, or at the same time.
import type { Task } from '../types.ts';

const PKG = '{\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n';

export const TIMING: Task[] = [
  {
    id: 'try-again', category: 'timing', title: 'Trying again after a failure',
    ask: 'Please write retry.js with retry(work, options). It calls work({ attempt, signal }), with attempt counted from 1, and gives back a promise of what work gives. When work fails, by throwing or by a promise that fails, it is tried again, "tries" times in all (3 if left out). Before the second try it waits "wait" milliseconds (100 if left out), before each further one twice as long as before, but never longer than "most" (no limit if left out). If the error has a number "retryAfter", it waits exactly that many milliseconds instead that time, whatever "most" says, and the doubling goes on as if nothing had happened. When "again" is given, it is called as again(error, attempt), and only if it gives something true is there another try. When there is no further try, the promise fails with the last error, the very same object. options.signal is an AbortSignal: when it is aborted before the beginning, work is never called; when it is aborted during a wait, the wait ends at once and there is no further try. In both cases, and also when work fails after it was aborted, the promise fails with signal.reason. If work succeeds all the same, its result counts. Nothing may stay behind when it is over: no timers and no listeners on the signal. All waiting is done with options.sleep(ms, signal) when it is given, which is what the tests use; it gives a promise and fails when the signal is aborted. There are tests for the beginning in test/retry.test.js.',
    files: {
      'package.json': PKG,
      'test/retry.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { retry } from '../retry.js';

test('tries again and waits longer each time', async () => {
  const waits = [];
  const got = await retry(({ attempt }) => { if (attempt < 3) throw new Error('no'); return attempt; }, { sleep: async ms => { waits.push(ms); } });
  assert.equal(got, 3);
  assert.deepEqual(waits, [100, 200]);
});
test('gives up in the end', async () => {
  await assert.rejects(retry(() => Promise.reject(new Error('never')), { sleep: async () => {} }), { message: 'never' });
});
`,
    },
    checks: `
const { retry } = await load('retry.js');
const run = async (work, o = {}) => { const waits = []; let n = 0; try { const v = await retry(x => { n++; return work(x); }, { sleep: async ms => { waits.push(ms); }, ...o }); return { v, n, waits }; } catch (e) { return { e, n, waits }; } };
const fail = () => { throw new Error('x'); };
check('how long it waits', async () => { assert.deepEqual((await run(fail, { tries: 6, wait: 10, most: 50 })).waits, [10, 20, 40, 50, 50]); assert.deepEqual((await run(fail, { tries: 1 })).waits, []); });
check('retryAfter', async () => { const r = await run(({ attempt }) => { throw Object.assign(new Error('x'), attempt === 2 ? { retryAfter: 999 } : {}); }, { tries: 5, wait: 10, most: 50 }); assert.deepEqual(r.waits, [10, 999, 40, 50]); const z = await run(() => { throw Object.assign(new Error('x'), { retryAfter: 0 }); }, { tries: 2 }); assert.deepEqual(z.waits, [0]); });
check('again', async () => { const seen = []; const r = await run(({ attempt }) => { throw new Error('e' + attempt); }, { tries: 5, again: (e, a) => { seen.push([e.message, a]); return a < 2; } }); assert.equal(r.n, 2); assert.equal(r.e.message, 'e2'); assert.deepEqual(seen, [['e1', 1], ['e2', 2]]); });
check('the very same error', async () => { const e = { odd: true }; assert.equal((await run(() => Promise.reject(e), { tries: 2 })).e, e); });
check('aborted before', async () => { const why = new Error('stop'); const r = await run(() => 1, { signal: AbortSignal.abort(why) }); assert.equal(r.n, 0); assert.equal(r.e, why); });
check('aborted during a wait', async () => { const ac = new AbortController(), why = new Error('stop'); let n = 0; const p = retry(() => { n++; throw new Error('x'); }, { signal: ac.signal, wait: 60000 }); setTimeout(() => ac.abort(why), 20); const t = Date.now(); await assert.rejects(p, e => e === why); assert.ok(Date.now() - t < 2000); assert.equal(n, 1); });
check('aborted during the work', async () => { const ac = new AbortController(), why = new Error('stop'); const r = await run(() => { ac.abort(why); throw new Error('x'); }, { signal: ac.signal }); assert.equal(r.e, why); assert.equal(r.n, 1); const a2 = new AbortController(); assert.equal((await run(() => { a2.abort(); return 5; }, { signal: a2.signal })).v, 5); });
check('nothing stays behind', async () => { const ac = new AbortController(); let on = 0; const s = ac.signal, add = s.addEventListener.bind(s), rem = s.removeEventListener.bind(s), live = new Set(); s.addEventListener = (t, f, o) => { live.add(f); on++; add(t, f, o); }; s.removeEventListener = (t, f, o) => { live.delete(f); rem(t, f, o); }; let i = 0; await retry(() => { if (i++ < 3) throw new Error('x'); }, { signal: s, tries: 5, wait: 1 }); assert.equal(live.size, 0); });
`,
  },
  {
    id: 'one-at-a-time', category: 'timing', title: 'Taking turns at a file',
    ask: 'Please write lock.js with a class Lock, for work on a file that many may read at the same time but only one may change. read(fn) runs fn while others may read as well, and write(fn) runs fn alone; both give a promise of what fn gives, or fail with its error, after which the next one has its turn as usual. Turns are given in the order in which they were asked for: a read that was asked for after a waiting write waits until that write is over, also when others are reading at the moment, and reads that stand next to each other in the line begin together. When nothing is in the way, fn begins before read or write returns. Both take a second value { signal, timeout }: when the signal is aborted, or "timeout" milliseconds have passed, while it still waits for its turn, its fn is never called and the promise fails, with signal.reason or with an Error "timeout", and those behind it move up at once where they can. Once fn has begun, neither has any effect. A signal that is aborted already means that fn is never called. lock.waiting is the number of those who wait, and lock.idle() gives a promise that is fulfilled as soon as nobody works and nobody waits, at once when that is so already. There are tests for the beginning in test/lock.test.js.',
    files: {
      'package.json': PKG,
      'test/lock.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Lock } from '../lock.js';

const later = ms => new Promise(r => setTimeout(r, ms));

test('a write is alone', async () => {
  const lock = new Lock(), log = [];
  const work = name => async () => { log.push(name + ' begins'); await later(5); log.push(name + ' ends'); return name; };
  const got = await Promise.all([lock.write(work('a')), lock.write(work('b'))]);
  assert.deepEqual(got, ['a', 'b']);
  assert.deepEqual(log, ['a begins', 'a ends', 'b begins', 'b ends']);
});
`,
    },
    checks: `
const { Lock } = await load('lock.js');
const job = () => { const o = { began: false }; o.fn = () => { o.began = true; return new Promise((y, n) => { o.end = y; o.fail = n; }); }; return o; };
check('reads together, in line behind a write', async () => { const l = new Lock(), [a, b, w, c, d, w2] = Array.from({ length: 6 }, job); const ps = [l.read(a.fn), l.read(b.fn), l.write(w.fn), l.read(c.fn), l.read(d.fn), l.write(w2.fn)]; await tick(); assert.deepEqual([a, b, w, c, d, w2].map(x => x.began), [true, true, false, false, false, false]); assert.equal(l.waiting, 4); a.end(1); await tick(); assert.equal(w.began, false); b.end(2); await tick(); assert.equal(w.began, true); assert.equal(c.began, false); w.end(3); await tick(); assert.deepEqual([c.began, d.began, w2.began], [true, true, false]); c.end(4); d.end(5); await tick(); w2.end(6); assert.deepEqual(await Promise.all(ps), [1, 2, 3, 4, 5, 6]); });
check('begins at once', () => { const l = new Lock(); let n = 0; l.write(() => { n++; }); assert.equal(n, 1); });
check('errors', async () => { const l = new Lock(), e = new Error('x'); const p = l.write(() => { throw e; }), q = l.write(async () => { throw e; }), r = l.read(() => 7); await assert.rejects(p, x => x === e); await assert.rejects(q, x => x === e); assert.equal(await r, 7); });
check('aborted while it waits', async () => { const l = new Lock(), a = job(), w = job(), c = job(), ac = new AbortController(), why = new Error('stop'); l.read(a.fn); const p = l.write(w.fn, { signal: ac.signal }); l.read(c.fn); await tick(); assert.equal(c.began, false); const seen = assert.rejects(p, x => x === why); ac.abort(why); await seen; await tick(); assert.equal(c.began, true); assert.equal(w.began, false); assert.equal(l.waiting, 0); });
check('a signal that is aborted already', async () => { const l = new Lock(), w = job(), why = new Error('no'); await assert.rejects(l.write(w.fn, { signal: AbortSignal.abort(why) }), x => x === why); assert.equal(w.began, false); assert.equal(await l.write(() => 1), 1); });
check('waited too long', async () => { const l = new Lock(), a = job(), w = job(), c = job(); l.read(a.fn); const p = l.write(w.fn, { timeout: 20 }); const q = l.read(c.fn); await assert.rejects(p, { message: 'timeout' }); await tick(); assert.equal(c.began, true); assert.equal(w.began, false); c.end(3); assert.equal(await q, 3); });
check('no effect once it has begun', async () => { const l = new Lock(), a = job(), ac = new AbortController(); const p = l.write(a.fn, { signal: ac.signal, timeout: 10 }); ac.abort(); await new Promise(r => setTimeout(r, 30)); a.end('ok'); assert.equal(await p, 'ok'); });
check('idle', async () => { const l = new Lock(), a = job(), b = job(); await l.idle(); l.write(a.fn); l.write(b.fn).catch(() => {}); let done = false; const p = l.idle().then(() => { done = true; }); a.end(); await tick(); assert.equal(done, false); b.fail(new Error('x')); await p; assert.equal(l.waiting, 0); });
`,
  },
  {
    id: 'ask-together', category: 'timing', title: 'Many small questions in one',
    ask: 'Please write loader.js with a class Loader that turns many single questions into few large ones. new Loader(fetchAll, { max, keep }) takes a function that gets a list of keys and gives a promise of a list of answers in the same order. load(key) gives a promise of one answer. All keys that are asked for in the same turn of the program, that is before setTimeout(..., 0) could run, also from promises that are fulfilled in between, go into one call of fetchAll, in the order in which they were first asked for and each only once; with "max", into several calls of at most that many keys. An answer that is an Error makes only the promise of that key fail. When fetchAll fails or throws, or gives a list of another length, all promises of that call fail; for another length with an Error "wrong number of answers". Unless keep is false, answers are kept, and a key that is there or on its way is not asked for again; keys are the same as they are for a Map. A key that failed is not kept, so the next load asks again. loadAll(keys) gives a promise of a list with the answers in order, in which a key that failed has its Error in its place, so that this promise never fails. forget(key) takes a kept answer away, forget() all of them; when that happens while the question is on its way, those who wait still get their answer, but it is not kept. put(key, value) keeps an answer without asking, unless there is one or it is on its way. With keep: false, a key that is asked for twice in the same turn still goes into the call only once. There are tests for the beginning in test/loader.test.js.',
    files: {
      'package.json': PKG,
      'test/loader.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Loader } from '../loader.js';

test('one call for many keys', async () => {
  const calls = [];
  const l = new Loader(async keys => { calls.push(keys); return keys.map(k => k * 2); });
  assert.deepEqual(await Promise.all([l.load(1), l.load(2), l.load(1)]), [2, 4, 2]);
  assert.deepEqual(calls, [[1, 2]]);
});
`,
    },
    checks: `
const { Loader } = await load('loader.js');
const make = (o, f = k => k + '!') => { const calls = [], l = new Loader(async keys => { calls.push([...keys]); await tick(); return keys.map(f); }, o); return { l, calls }; };
check('from promises in between', async () => { const { l, calls } = make(); await Promise.all([l.load('a'), Promise.resolve().then(() => l.load('b')), (async () => { await null; await null; return l.load('c'); })()]); assert.deepEqual(calls, [['a', 'b', 'c']]); });
check('at most so many', async () => { const { l, calls } = make({ max: 2 }); assert.deepEqual(await l.loadAll(['a', 'b', 'c', 'd', 'e']), ['a!', 'b!', 'c!', 'd!', 'e!']); assert.deepEqual(calls, [['a', 'b'], ['c', 'd'], ['e']]); });
check('answers are kept', async () => { const { l, calls } = make(); const p = l.load('a'); await new Promise(r => setTimeout(r, 1)); await Promise.all([p, l.load('a')]); await l.load('a'); assert.equal(calls.length, 1); });
check('one key fails', async () => { let bad = true; const { l, calls } = make({}, k => (k === 'b' && bad ? new Error('no b') : k)); const got = await l.loadAll(['a', 'b']); assert.equal(got[0], 'a'); assert.equal(got[1].message, 'no b'); bad = false; assert.equal(await l.load('b'), 'b'); assert.deepEqual(calls, [['a', 'b'], ['b']]); });
check('the whole call fails', async () => { let n = 0; const l = new Loader(keys => { n++; if (n === 1) throw new Error('down'); return n === 2 ? Promise.resolve([]) : Promise.resolve(keys); }); await assert.rejects(l.load(1), { message: 'down' }); await assert.rejects(l.load(1), { message: 'wrong number of answers' }); assert.equal(await l.load(1), 1); });
check('without keeping', async () => { const { l, calls } = make({ keep: false }); await Promise.all([l.load('a'), l.load('a')]); await l.load('a'); assert.deepEqual(calls, [['a'], ['a']]); });
check('forgetting', async () => { const { l, calls } = make(); await l.loadAll(['a', 'b']); l.forget('a'); await l.loadAll(['a', 'b']); assert.deepEqual(calls, [['a', 'b'], ['a']]); l.forget(); await l.load('b'); assert.equal(calls.length, 3); });
check('forgetting on the way', async () => { const { l, calls } = make(); const p = l.load('a'); l.forget('a'); assert.equal(await p, 'a!'); await l.load('a'); assert.equal(calls.length, 2); });
check('putting', async () => { const { l, calls } = make(); l.put('a', 'mine'); assert.equal(await l.load('a'), 'mine'); const p = l.load('b'); l.put('b', 'late'); assert.equal(await p, 'b!'); assert.equal(await l.load('b'), 'b!'); l.put('a', 'other'); assert.equal(await l.load('a'), 'mine'); assert.equal(calls.length, 1); });
check('keys as in a Map', async () => { const { l, calls } = make(); await Promise.all([l.load(1), l.load('1'), l.load(NaN), l.load(NaN)]); assert.equal(calls[0].length, 3); });
`,
  },
  {
    id: 'not-too-often', category: 'timing', title: 'Saving, but not too often',
    ask: 'Please write saver.js with saver(save, { quiet, longest, clock }) for a text editor that saves by itself. It gives an object with change(value), flush(), cancel() and pending. After change(value), save(value) is called once "quiet" milliseconds have passed without another change, with the newest value; but when changes never stop, at the latest "longest" milliseconds after the first change that is not saved yet (no limit if left out). save may give a promise. There is never more than one save at a time: what is changed while one is running is saved after it, as soon as both that one has ended and its own time has come; its times are counted from the changes themselves, not from the end of the save. When a save fails, by throwing or by a promise that fails, its value counts as not saved, and it is tried again "quiet" milliseconds after it failed, unless there was a newer change meanwhile, whose own time then counts. flush() saves what is not saved yet without waiting, after a running save if there is one, and gives a promise that is fulfilled when everything is saved; when that save fails, the promise fails with its error. With nothing to save and nothing running it is fulfilled at once and does not call save. cancel() throws away what is not saved yet; a running save goes on. pending is true as long as something is not saved, or is being saved. clock has the functions setTimeout, clearTimeout and now, for the tests; without it the usual ones are used, with Date.now. There are tests for the beginning in test/saver.test.js, with a clock in test/clock.js.',
    files: {
      'package.json': PKG,
      'test/clock.js': `// A clock that only moves when it is told to.
export function fakeClock() {
  let now = 0, next = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout(fn, ms) { timers.set(next, { fn, at: now + Math.max(0, ms) }); return next++; },
    clearTimeout(id) { timers.delete(id); },
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        await new Promise(r => setImmediate(r));
        const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!due) break;
        now = Math.max(now, due[1].at);
        timers.delete(due[0]);
        due[1].fn();
      }
      now = end;
    },
  };
}
`,
      'test/saver.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { saver } from '../saver.js';
import { fakeClock } from './clock.js';

test('saves the newest value when it is quiet', async () => {
  const clock = fakeClock(), saved = [];
  const s = saver(v => { saved.push([clock.now(), v]); }, { quiet: 100, clock });
  s.change('a');
  await clock.pass(60);
  s.change('ab');
  await clock.pass(99);
  assert.deepEqual(saved, []);
  await clock.pass(1);
  assert.deepEqual(saved, [[160, 'ab']]);
});
`,
    },
    checks: `
const { saver } = await load('saver.js');
const fakeClock = () => { let now = 0, next = 1; const timers = new Map(); return { now: () => now, setTimeout(fn, ms) { timers.set(next, { fn, at: now + Math.max(0, ms || 0) }); return next++; }, clearTimeout(id) { timers.delete(id); }, async pass(ms) { const end = now + ms; for (;;) { await tick(); const d = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0]; if (!d) break; now = Math.max(now, d[1].at); timers.delete(d[0]); d[1].fn(); } now = end; } }; };
const make = (o, work = () => {}) => { const clock = fakeClock(), log = []; const s = saver(v => { log.push([clock.now(), v]); return work(v, clock, log.length); }, { quiet: 100, clock, ...o }); return { clock, log, s }; };
check('at the latest', async () => { const { clock, log, s } = make({ longest: 250 }); for (let i = 0; i < 8; i++) { s.change(i); await clock.pass(50); } await clock.pass(500); assert.deepEqual(log, [[250, 4], [450, 7]]); });
check('never two at a time', async () => { const { clock, log, s } = make({}, (v, c) => new Promise(r => c.setTimeout(r, 300))); s.change('a'); await clock.pass(150); s.change('b'); await clock.pass(100); assert.deepEqual(log, [[100, 'a']]); await clock.pass(1000); assert.deepEqual(log, [[100, 'a'], [400, 'b']]); });
check('its own time counts', async () => { const { clock, log, s } = make({}, (v, c) => new Promise(r => c.setTimeout(r, 30))); s.change('a'); await clock.pass(120); s.change('b'); await clock.pass(500); assert.deepEqual(log, [[100, 'a'], [220, 'b']]); });
check('a save that fails', async () => { const { clock, log, s } = make({}, (v, c, n) => { if (n === 1) throw new Error('x'); if (n === 2) return Promise.reject(new Error('y')); }); s.change('a'); await clock.pass(1000); assert.deepEqual(log, [[100, 'a'], [200, 'a'], [300, 'a']]); assert.equal(s.pending, false); });
check('a newer change after a failure', async () => { const { clock, log, s } = make({}, (v, c, n) => (n === 1 ? new Promise((_, no) => c.setTimeout(() => no(new Error('x')), 50)) : undefined)); s.change('a'); await clock.pass(120); s.change('b'); await clock.pass(1000); assert.deepEqual(log, [[100, 'a'], [220, 'b']]); });
check('flush', async () => { const { clock, log, s } = make(); await s.flush(); assert.deepEqual(log, []); s.change('a'); await s.flush(); assert.deepEqual(log, [[0, 'a']]); await clock.pass(500); assert.equal(log.length, 1); });
check('flush behind a running save', async () => { const { clock, log, s } = make({}, (v, c) => new Promise(r => c.setTimeout(r, 50))); s.change('a'); await clock.pass(110); s.change('b'); let done = false; const p = s.flush().then(() => { done = true; }); await clock.pass(45); assert.deepEqual(log, [[100, 'a'], [150, 'b']]); assert.equal(done, false); await clock.pass(50); await p; assert.equal(s.pending, false); });
check('flush that fails', async () => { const { s } = make({}, () => { throw new Error('full'); }); s.change('a'); await assert.rejects(Promise.resolve(s.flush()), { message: 'full' }); assert.equal(s.pending, true); });
check('cancel and pending', async () => { const { clock, log, s } = make(); assert.equal(s.pending, false); s.change('a'); assert.equal(s.pending, true); s.cancel(); assert.equal(s.pending, false); await clock.pass(500); assert.deepEqual(log, []); s.change('b'); await clock.pass(100); assert.deepEqual(log, [[600, 'b']]); });
`,
  },
];
