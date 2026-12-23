// Temperatures: reading them, the levels the owner sets, and the automatic stop. With a pretend card and a pretend processor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cpuFromMonitor, fromLinux, DEFAULTS } from '../src/core/heat.ts';
import { makeRig, tmpDir, finished, until, words, sleep, type Rig } from './helpers.ts';

const call = async (r: Rig, method: string, p: string, body?: unknown) => {
  const res = await fetch(r.core.url + p, { method, headers: { Authorization: 'Bearer ' + r.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json() as any };
};
const ask = (r: Rig) => r.core.jobs.submitText({ brainId: r.text, messages: [{ role: 'user', content: 'count' }] });
/** Two looks, each with a fresh reading of the card. */
const look = async (r: Rig, times = 2) => { for (let i = 0; i < times; i++) { await sleep(3); await r.core.governor.measure(); await r.core.heat.look(); } };
const still = 3_600_000;       // the test looks by itself, not on a timer

test('the processor is read from Libre Hardware Monitor: the right sensor, in degrees Celsius', () => {
  const sensor = (Text: string, SensorId: string, RawValue: number | undefined, Value = '', Type = 'Temperature') => ({ Text, SensorId, Type, RawValue, Value, Children: [] });
  const tree = (...c: unknown[]) => ({ Text: 'Sensor', Children: [{ Text: 'PC', Children: c }] });
  assert.equal(cpuFromMonitor(tree(sensor('CPU Core #1', '/intelcpu/0/temperature/1', 71), sensor('CPU Package', '/intelcpu/0/temperature/9', 66), sensor('CPU Core #1 Distance to TjMax', '/intelcpu/0/temperature/4', 90), sensor('GPU Core', '/gpu-nvidia/0/temperature/0', 95))), 66);
  assert.equal(cpuFromMonitor(tree(sensor('Core (Tctl/Tdie)', '/amdcpu/0/temperature/2', 58.4), sensor('CCD1 (Tdie)', '/amdcpu/0/temperature/3', 55))), 58.4);
  assert.equal(cpuFromMonitor(tree(sensor('CPU Core #1', '/intelcpu/0/temperature/1', 60), sensor('CPU Core #2', '/intelcpu/0/temperature/2', 64))), 64);
  assert.equal(cpuFromMonitor(tree(sensor('CPU Package', '/intelcpu/0/temperature/9', undefined, '122,0 °F'))), 50);
  assert.equal(cpuFromMonitor(tree(sensor('CPU Package', '/intelcpu/0/power/0', 88, '', 'Power'), sensor('GPU Core', '/gpu-nvidia/0/temperature/0', 70))), null);
  assert.equal(cpuFromMonitor(tree(sensor('CPU Package', '/intelcpu/0/temperature/9', 0))), null, 'without its driver that program says 0');
  for (const junk of [null, 5, 'x', {}, { Children: 'x' }, { Children: [null, 3] }]) assert.equal(cpuFromMonitor(junk), null);
});

test('on Linux the hottest sensor of the processor itself counts, and no other', () => {
  const dir = tmpDir('hwmon');
  const add = (d: string, name: string, temps: number[]) => { fs.mkdirSync(path.join(dir, d)); fs.writeFileSync(path.join(dir, d, 'name'), name + '\n'); temps.forEach((t, i) => fs.writeFileSync(path.join(dir, d, `temp${i + 1}_input`), String(t))); };
  add('hwmon0', 'nvme', [90000]);
  assert.equal(fromLinux(dir), null);
  add('hwmon1', 'coretemp', [51000, 63500]);
  assert.equal(fromLinux(dir), 63.5);
  assert.equal(fromLinux(path.join(dir, 'nothing')), null);
});

test('too hot: running work is paused with its place saved, the card is freed, and Open carries on', async () => {
  const r = await makeRig({ heatEveryMs: still, delay: 20 });
  try {
    r.gpu.tempC = 60;
    const job = ask(r), end = finished(r.core, job.id);
    await until(() => job.partial.length > 10, 8000, 'some words');
    await look(r);
    assert.equal(r.core.heat.view().gpu.level, 'ok');
    r.gpu.tempC = DEFAULTS.gpu.stop;
    await look(r, 1);
    assert.equal(r.core.ownerSwitch.state, 'open', 'one reading stops nothing');
    await look(r, 1);
    assert.equal(r.core.ownerSwitch.state, 'paused');
    assert.equal(r.gpu.used(), 0, 'no model is left on the card');
    assert.equal(job.state, 'paused');
    const s = (await call(r, 'GET', '/api/state')).data;
    assert.equal(s.heat.tripped.which, 'gpu');
    assert.match(s.switch.report.why, /graphics card reached 83 °C and your limit is 83 °C/);
    assert.ok(s.events.some((e: any) => /Paused by itself/.test(e.what)));
    r.gpu.tempC = 50;
    await look(r);
    assert.equal(r.core.ownerSwitch.state, 'paused', 'it stays paused until the owner opens it');
    await r.core.ownerSwitch.resume();
    assert.equal(r.core.heat.tripped, null);
    assert.equal((await end).partial.trim(), words(40), 'nothing is lost and nothing is said twice');
  } finally { await r.close(); }
});

test('the processor stops it too, and opened while still too hot it stops again', async () => {
  let cpu: number | null = 99;
  const r = await makeRig({ heatEveryMs: still, delay: 30, cpu: async () => cpu });
  try {
    ask(r);
    await until(() => r.core.jobs.runningJobs().length === 1);
    await look(r);
    assert.equal(r.core.heat.tripped?.which, 'cpu');
    await r.core.ownerSwitch.resume();
    await until(() => r.core.jobs.runningJobs().length === 1);
    assert.equal(r.core.heat.tripped, null);
    await look(r);
    assert.equal(r.core.ownerSwitch.state, 'paused');
  } finally { cpu = null; await r.close(); }
});

test('nothing is stopped when the stop is off, when Atlas is not working, or against a position the owner chose', async () => {
  const r = await makeRig({ heatEveryMs: still, delay: 30 });
  try {
    r.gpu.tempC = 95;
    await look(r, 3);
    assert.equal(r.core.ownerSwitch.state, 'open', 'a game heats the card: not Atlas\'s to stop');
    assert.equal(r.core.heat.view().gpu.level, 'hot');
    assert.equal((await call(r, 'POST', '/api/heat', { gpu: { auto: false } })).status, 200);
    ask(r);
    await until(() => r.core.jobs.runningJobs().length === 1);
    await look(r, 3);
    assert.equal(r.core.ownerSwitch.state, 'open');
    assert.equal(r.core.heat.view().gpu.level, 'warm', 'it still warns');
    await r.core.ownerSwitch.stop();
    assert.equal(await r.core.ownerSwitch.tooHot('x', () => assert.fail('nothing to do')), null);
    assert.equal(r.core.ownerSwitch.state, 'held');
  } finally { await r.close(); }
});

test('a warning does not flicker around its level, and a lost reading is said, never taken for cool', async () => {
  const r = await makeRig({ heatEveryMs: still });
  const level = () => r.core.heat.view().gpu.level;
  try {
    for (const [c, want] of [[77, 'ok'], [78, 'warm'], [77, 'warm'], [75, 'warm'], [74, 'ok'], [77, 'ok']] as const) { r.gpu.tempC = c; await look(r, 1); assert.equal(level(), want, String(c)); }
    r.gpu.tempC = undefined;
    await look(r, 1);
    assert.deepEqual([level(), r.core.heat.view().gpu.lost, r.core.heat.view().gpu.c], ['none', true, null]);
    assert.ok(r.core.governor.events.some(e => /cannot be read any more. The automatic stop cannot work/.test(e.what)));
    r.gpu.tempC = 50; await look(r, 1);
    // The card stops answering: the last number is old, and an old number is no reading.
    r.core.governor.lastReading!.at -= 60_000;
    await r.core.heat.look();
    assert.equal(level(), 'none');
    assert.equal(r.core.heat.view().cpu.lost, false, 'a processor that was never read is not lost');
  } finally { await r.close(); }
});

test('the levels are checked, kept, and guarded by the PIN', async () => {
  let r = await makeRig({ heatEveryMs: still });
  const dir = r.dir;
  try {
    for (const b of [{}, [], { fan: { warn: 50 } }, { gpu: 5 }, { gpu: { warn: 90 } }, { gpu: { stop: 78 } }, { gpu: { warn: 20 } }, { gpu: { stop: 400 } }, { gpu: { warn: 60.5 } }, { gpu: { stop: '85' } }, { gpu: { auto: 1 } }, { gpu: { warn: 60 }, cpu: { warn: 109, stop: 50 } }])
      assert.equal((await call(r, 'POST', '/api/heat', b)).status, 400, JSON.stringify(b));
    assert.deepEqual(r.core.heat.limits(), DEFAULTS, 'a refused change changes nothing');
    assert.equal((await call(r, 'POST', '/api/heat', { gpu: { warn: 60, stop: 70 }, cpu: { auto: false } })).status, 200);
    assert.equal((await call(r, 'POST', '/api/heat', { cpu: { warn: 105 } })).status, 200, 'a stop that is off does not limit the warning');
    assert.equal((await call(r, 'POST', '/api/heat', { cpu: { auto: true } })).status, 400);
    assert.equal((await call(r, 'POST', '/api/heat', { cpu: { warn: DEFAULTS.cpu.warn } })).status, 200);
    assert.equal((await fetch(r.core.url + '/api/heat')).status, 401);
  } finally { await r.close(); }
  r = await makeRig({ dir, heatEveryMs: still });
  try {
    assert.deepEqual(r.core.heat.limits(), { gpu: { warn: 60, stop: 70, auto: true }, cpu: { ...DEFAULTS.cpu, auto: false } });
    assert.equal((await call(r, 'POST', '/api/safety/pin', { pin: '4821' })).status, 200);
    assert.equal((await call(r, 'POST', '/api/heat', { gpu: { auto: false } })).status, 423);
    assert.equal(r.core.heat.limits().gpu.auto, true);
  } finally { await r.close(); }
});

test('after a restart Atlas is still paused and still says why', async () => {
  let r = await makeRig({ heatEveryMs: still, delay: 30 });
  const dir = r.dir;
  try { r.gpu.tempC = 90; ask(r); await until(() => r.core.jobs.runningJobs().length === 1); await look(r); assert.ok(r.core.heat.tripped); } finally { await r.close(); }
  r = await makeRig({ dir, heatEveryMs: still });
  try {
    assert.equal(r.core.ownerSwitch.state, 'paused');
    assert.equal(r.core.heat.tripped?.c, 90);
    await r.core.ownerSwitch.resume();
    assert.equal(r.core.store.getSetting('heat.tripped', null), null);
  } finally { await r.close(); }
});
