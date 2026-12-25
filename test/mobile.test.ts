// The phone apps (mobile/): the numbers for the stores, the changes to Tauri's own project, and what must stay the same as in the core.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';
import { APP_NAME } from '../src/core/app.ts';
// @ts-ignore: plain JavaScript, run by the builds
import { appleBuild, gradle, manifest, storeNumber, swap } from '../mobile/prepare.mjs';

const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

test('the numbers for the stores go up with every version, and a beta comes before what it leads to', () => {
  const order = ['0.1.0-beta.4', '0.1.0-beta.5', '0.1.0-beta.10', '0.1.0', '0.1.1-beta.1', '0.1.1', '0.2.0-beta.1', '0.10.0', '1.0.0-beta.1', '1.0.0', '20.999.999'].map(storeNumber);
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], String(order));
  assert.ok(order.at(-1)! <= 2_100_000_000, 'the highest number Google Play takes');
  for (const bad of ['1.0', '1.0.0-rc.1', '1.0.0-beta.99', '1.0.0-beta.0', '21.0.0', '1.1000.0', 'v1.0.0', '']) assert.throws(() => storeNumber(bad), Error, bad);
  storeNumber(JSON.parse(read('package.json')).version);
  const t = Date.UTC(2026, 11, 25);
  assert.match(appleBuild(100004, t), /^\d+\.\d+$/); assert.ok(appleBuild(100004, t).length <= 18, 'the longest number Apple takes');
  assert.ok(Number(appleBuild(1, t + 60_000).split('.')[1]) > Number(appleBuild(1, t).split('.')[1]));
});

test('a change to Tauri\'s project that no longer fits stops the build', () => {
  assert.equal(swap('a b c', 'b', '$&', 'x'), 'a $& c');
  assert.throws(() => swap('a c', 'b', 'd', 'the file'), /the file/); assert.throws(() => swap('b b', 'b', 'd', 'x'));
  assert.throws(() => manifest('<manifest/>')); assert.throws(() => gradle('android {}'));
});

test('the apps agree with the core about its name, its port and which addresses are private', () => {
  const door = read('src', 'core', 'door.ts'), address = read('mobile', 'src-tauri', 'src', 'address.rs'), look = read('mobile', 'src-tauri', 'src', 'look.rs');
  assert.equal(/const DEFAULT_PORT: u16 = (\d+);/.exec(address)?.[1], /const DEFAULT_PORT = (\d+);/.exec(door)?.[1]);
  assert.equal(/const NAME: &str = "([^"]+)";/.exec(look)?.[1], APP_NAME);
  const page = read('src', 'ui', 'member', 'index.html');
  assert.match(page, /<header class="bar">/, 'on-pc.js puts the way back there'); assert.match(page, /id="code"/, 'on-pc.js fills in the code there');
});

test('a page from a PC gets no rights in the app, and the apps that are given out have no trial line', () => {
  const rights = JSON.parse(read('mobile', 'src-tauri', 'capabilities', 'main.json'));
  assert.equal(rights.local, true); assert.equal(rights.remote, undefined);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'mobile', 'src-tauri', 'capabilities')), ['main.json']);
  assert.doesNotMatch(read('mobile', 'src-tauri', 'Cargo.toml'), /default\s*=\s*\[/);
  const builds = read('.github', 'workflows', 'mobile.yml').split('\n').filter(l => /tauri ios build|android\/build\.sh/.test(l));
  assert.ok(builds.length >= 4);
  for (const l of builds) if (l.includes('--features trial')) assert.match(l, /--debug .*aarch64-sim.* x86_64\)/, l);
});
