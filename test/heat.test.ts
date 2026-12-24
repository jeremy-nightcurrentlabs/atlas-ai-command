// Temperatures: reading them, the levels the owner sets, and the automatic stop. With a pretend card and a pretend processor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cardFromMonitor, cpuFromMonitor, defaultsFor, fromLinux, DEFAULTS, Heat } from '../src/core/heat.ts';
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

test('AMD processors: the made-up number for the fans is never taken for the temperature', () => {
  const sensor = (Text: string, n: number, RawValue: number) => ({ Text, SensorId: `/amdcpu/0/temperature/${n}`, Type: 'Temperature', RawValue, Children: [] });
  const tree = (...c: unknown[]) => ({ Text: 'Sensor', Children: [{ Text: 'PC', Children: [{ Text: 'AMD', Children: [{ Text: 'Temperatures', Children: c }] }] }] });
  assert.equal(cpuFromMonitor(tree(sensor('Core (Tctl)', 0, 87), sensor('Core (Tdie)', 1, 60))), 60, 'an older Threadripper adds 27');
  assert.equal(cpuFromMonitor(tree(sensor('Core (Tctl/Tdie)', 0, 71), sensor('CCD1 (Tdie)', 1, 74), sensor('CCDs Max (Tdie)', 2, 74), sensor('CCDs Average (Tdie)', 3, 70))), 71);
  assert.equal(cpuFromMonitor(tree(sensor('CCD1 (Tdie)', 1, 66), sensor('Core #1', 4, 90))), 66);
  assert.equal(cpuFromMonitor(tree(sensor('CPU Cores', 0, 55))), 55, 'before Ryzen');
  assert.equal(cpuFromMonitor(tree(sensor('Core (Tctl)', 0, 80))), 80, 'better than nothing');
  const dir = tmpDir('hwmon-amd');
  const add = (d: string, name: string, temps: [string, number][]) => { fs.mkdirSync(path.join(dir, d)); fs.writeFileSync(path.join(dir, d, 'name'), name + '\n'); temps.forEach(([l, t], i) => { fs.writeFileSync(path.join(dir, d, `temp${i + 1}_input`), String(t)); if (l) fs.writeFileSync(path.join(dir, d, `temp${i + 1}_label`), l + '\n'); }); };
  add('hwmon0', 'k10temp', [['', 41000]]); assert.equal(fromLinux(dir), 41);
  add('hwmon1', 'k10temp', [['Tctl', 62000], ['Tccd1', 64500]]); assert.equal(fromLinux(dir), 62);
  add('hwmon2', 'zenpower', [['cpu1 Tdie', 63000], ['cpu1 Tctl', 90000]]); assert.equal(fromLinux(dir), 63);
  add('hwmon3', 'k10temp', [['Tctl', 92000], ['Tdie', 65000], ['Tccd1', 64000]]); assert.equal(fromLinux(dir), 65, 'the warmest of several processors');
});

test('the first levels suit the processor: a Ryzen that works at 95 by design is not called too warm', () => {
  for (const p of ['AMD Ryzen 9 7950X 16-Core Processor', 'AMD Ryzen Threadripper PRO 7995WX 96-Cores', 'AMD EPYC 9354']) { const l = defaultsFor(p).cpu; assert.ok(l.warn > 95 && l.warn < l.stop, p); }
  for (const p of ['13th Gen Intel(R) Core(TM) i9-13900K', 'AMD FX(tm)-8350 Eight-Core Processor', '']) assert.deepEqual(defaultsFor(p), { gpu: { warn: 78, stop: 83, auto: true }, cpu: { warn: 88, stop: 97, auto: true } }, p);
});

const monitorCard = (id: string, name: string, c: number) => ({ Text: name, HardwareId: id, Children: [{ Text: 'Temperatures', Children: [{ Text: 'GPU Core', SensorId: id + '/temperature/0', Type: 'Temperature', RawValue: c, Children: [] }, { Text: 'GPU Hot Spot', SensorId: id + '/temperature/7', Type: 'Temperature', RawValue: c + 15, Children: [] }] }] });
test('an AMD or Intel card on Windows: its own temperature, never that of another one', () => {
  const tree = (...c: unknown[]) => ({ Text: 'Sensor', Children: [{ Text: 'PC', Children: c }] });
  const amd = { kind: 'amd', name: 'AMD Radeon RX 7800 XT' } as const, big = monitorCard('/gpu-amd/1', 'AMD Radeon RX 7800 XT', 61), small = monitorCard('/gpu-amd/0', 'AMD Radeon(TM) Graphics', 88);
  assert.equal(cardFromMonitor(tree(small, big), amd), 61);
  assert.equal(cardFromMonitor(tree(small, big), { kind: 'amd', name: 'AMD Radeon Graphics (built in, memory shared with the system)' } as any), 88);
  assert.equal(cardFromMonitor(tree(small, big), { kind: 'amd', name: 'AMD graphics card' }), null, 'two, and neither has this name');
  assert.equal(cardFromMonitor(tree(big), { kind: 'amd', name: 'AMD graphics card' }), 61);
  assert.equal(cardFromMonitor(tree(monitorCard('/gpu-intel/8086-56a0', 'Intel(R) Arc(TM) A770 Graphics', 55), big), { kind: 'intel', name: 'Intel Arc A770 Graphics' } as any), 55);
  assert.equal(cardFromMonitor(tree(big), { kind: 'nvidia', name: 'x' }), null);
  assert.equal(cardFromMonitor(null, amd), null);
});

test('a card that tells nothing itself is asked for elsewhere; a sleeping one, and a computer without a card, are not', async () => {
  let c: number | null = 85, asked = 0; const said: string[] = [];
  const reading: any = { kind: 'amd', name: 'card', totalMb: 8000, freeMb: 8000, usedMb: 0, exact: true, at: Date.now() };
  const governor: any = { lastReading: reading, tell: (s: string) => said.push(s) };
  const kept = new Map<string, any>(), store: any = { getSetting: (k: string, d: any) => kept.get(k) ?? d, setSetting: (k: string, v: any) => kept.set(k, v) };
  const heat = new Heat({ store, governor, ownerSwitch: { state: 'open', on() {}, off() {}, busyHere: () => false } as any, cpu: async () => null, card: async () => { asked++; return c; }, everyMs: 0 });
  await heat.look(); assert.deepEqual([heat.view().gpu.c, heat.view().gpu.level, asked], [85, 'hot', 1]);
  c = null; await heat.look(); assert.equal(heat.view().gpu.c, 85, 'one missed answer says nothing');
  Object.assign(reading, { asleep: true }); await heat.look(); assert.deepEqual([heat.view().gpu.c, heat.view().gpu.resting, heat.view().gpu.lost, asked], [null, true, false, 2]);
  assert.deepEqual(said.filter(s => /cannot be read/.test(s)), []);
  Object.assign(reading, { asleep: false, builtIn: true, tempC: 86 }); await heat.look();
  assert.deepEqual([heat.view().gpu.level, heat.limits().gpu], ['ok', DEFAULTS.cpu], 'graphics in the processor are as warm as the processor');
  governor.lastReading = { ...reading, builtIn: undefined, tempC: undefined, kind: 'system' }; await heat.look();
  assert.deepEqual([heat.view().noCard, asked], [true, 2]);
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
  let cpu: number | null = DEFAULTS.cpu.stop + 1;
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
