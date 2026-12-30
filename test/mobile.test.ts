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
  // The proof of a certificate is made in door.ts and checked in look.rs. A code of the owner begins the same way in both.
  for (const words of ['atlas door certificate', '/api/vouch']) { assert.ok(door.includes(words)); assert.ok(look.includes(words)); }
  assert.equal(/const OWN: &str = "([^"]+)";/.exec(look)?.[1], /const OWN = '([^']+)';/.exec(read('src', 'core', 'phones.ts'))?.[1]);
  // Watch.kt keeps a line to the PC for notifications, only to an address the app itself would open.
  assert.match(read('mobile', 'android', 'Watch.kt'), /a == 10 \|\| \(a == 172 && b in 16\.\.31\) \|\| \(a == 192 && b == 168\) \|\| \(a == 100 && b in 64\.\.127\)/);
  assert.match(read('mobile', 'android', 'Watch.kt'), /private fun ask\([^\n]*\n\s*if \(!closed\(\)\) throw/, 'and without encryption only through a VPN');
  assert.match(address, /ip\.is_private\(\) \|\| \(a == 100 && \(64\.\.128\)\.contains\(&b\)\)/);
  const page = read('src', 'ui', 'member', 'index.html');
  assert.match(page, /<header class="bar">/, 'on-pc.js puts the way back there'); assert.match(page, /id="code"/, 'on-pc.js fills in the code there');
});

test('a page from a PC gets no rights in the app, and the apps that are given out have no trial line', () => {
  const rights = JSON.parse(read('mobile', 'src-tauri', 'capabilities', 'main.json'));
  assert.equal(rights.local, true); assert.equal(rights.remote, undefined);
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'mobile', 'src-tauri', 'capabilities')), ['main.json']);
  // Android asks OwnPc.kt about a certificate it does not know, and nothing says yes without asking.
  assert.match(read('mobile', 'src-tauri', '.cargo', 'config.toml'), /if \(OwnPc\.knows\(.+\)\) handler\.proceed\(\) else handler\.cancel\(\)/);
  assert.doesNotMatch(read('mobile', 'src-tauri', 'Cargo.toml'), /default\s*=\s*\[/);
  const builds = read('.github', 'workflows', 'mobile.yml').split('\n').filter(l => /tauri ios build|android\/build\.sh/.test(l));
  assert.ok(builds.length >= 4);
  for (const l of builds) if (l.includes('--features trial')) assert.match(l, /--debug /, l);
});

test('F-Droid finds the newest version, the words about it, and the tools the app is really built with', () => {
  const { version } = JSON.parse(read('package.json')), number = storeNumber(version), recipe = read('mobile', 'fdroid', 'com.atlasaicommand.mobile.yml');
  assert.equal(read('mobile', 'fdroid', 'version.txt'), `name=${version}\ncode=${number}\n`);
  // The recipe looks for the version in that file, and for the versions in the tags.
  const [file, code, , name] = /^UpdateCheckData: (.+)$/m.exec(recipe)![1].split('|');
  assert.equal(new RegExp(code).exec(read(...file.split('/')))?.[1], String(number)); assert.equal(new RegExp(name).exec(read(...file.split('/')))?.[1], version);
  assert.match(`v${version}`, new RegExp(/^UpdateCheckMode: Tags (.+)$/m.exec(recipe)![1]));
  const words = ['mobile', 'fastlane', 'metadata', 'android', 'en-US'];
  for (const [f, most] of [['title.txt', 50], ['short_description.txt', 80], ['full_description.txt', 4000], [`changelogs/${number}.txt`, 500]] as const) {
    const text = read(...words, ...f.split('/')).trim(); assert.ok(text && text.length <= most, `${f}: ${text.length}`);
  }
  // F-Droid gives out the app with our signature only when both builds are the same to the last byte.
  const tools = read('mobile', 'android', 'tools.sh'), [, rust, ndk] = /^rust=(\S+) ndk=(\S+)/m.exec(tools)!;
  assert.ok(recipe.includes(`rustup toolchain install ${rust} `) && recipe.includes(`rustup default ${rust}\n`) && recipe.includes(`ndk: ${ndk}\n`));
  assert.ok(recipe.includes('--remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$PWD=/build') && tools.includes('--remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$here=/build'));
});
