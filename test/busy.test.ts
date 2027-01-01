// How busy this PC is (src/core/busy.ts), and the line about downloads that every screen shows (src/ui/download-line.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BusyMeter } from '../src/core/busy.ts';
import { makeRig } from './helpers.ts';

const GB = 1024 ** 3;
test('the processor is measured between two looks, and the memory each time', () => {
  let now = 0, busy = 0, idle = 0, free = 12 * GB;
  const m = new BusyMeter({ cpus: () => [{ times: { user: busy, sys: 0, idle } }, { times: { user: busy, sys: 0, idle } }], free: () => free, total: () => 16 * GB, now: () => now });
  assert.deepEqual(m.look(), { cpuPct: null, memUsedMb: 4096, memTotalMb: 16_384 });
  now = 2000; busy = 500; idle = 1500; free = 4 * GB; assert.deepEqual(m.look(), { cpuPct: 25, memUsedMb: 12_288, memTotalMb: 16_384 });
  now = 2100; busy = 600; assert.equal(m.look().cpuPct, 25, 'too soon to measure again');
  now = 4000; idle = 1600; busy = 1400; assert.equal(m.look().cpuPct, 90);
  now = 200_000; assert.equal(m.look().cpuPct, null, 'nobody looked for long');
});

test('the screens are told', async () => {
  const rig = await makeRig();
  try {
    const st = await (await fetch(rig.core.url + '/api/state', { headers: { Authorization: `Bearer ${rig.core.token}` } })).json() as any;
    assert.ok(st.busy.memTotalMb > 0 && st.busy.memUsedMb <= st.busy.memTotalMb);
  } finally { await rig.close(); }
});

test('downloads are told as one line, and each end is told once', async () => {
  const g = globalThis as any; g.window ??= { addEventListener() { /* nobody presses */ } };
  const { together, ended } = await import('../src/ui/download-line.js'), d = (key: string, state: string, doneBytes = 0) => ({ key, name: key, state, doneBytes, totalBytes: 100 });
  assert.equal(together([]), null); assert.equal(together([d('a', 'done', 100), d('b', 'cancelled', 5)]), null);
  assert.deepEqual(together([d('a', 'downloading', 50), d('b', 'waiting'), d('c', 'done', 100)]), { n: 2, name: 'a', pct: 25, checking: false });
  const was = new Set<string>(), keys = (...l: ReturnType<typeof d>[]) => ended(l, was).map(x => x.key);
  assert.deepEqual(keys(d('old', 'done')), [], 'it was done before the screen looked'); assert.deepEqual(keys(d('a', 'downloading'), d('b', 'checking')), []);
  assert.deepEqual(keys(d('a', 'done'), d('b', 'failed')), ['a', 'b']); assert.deepEqual(keys(d('a', 'done'), d('b', 'failed')), []);
  keys(d('a', 'downloading')); assert.deepEqual(keys(d('a', 'cancelled')), [], 'a pause is no end');
});
