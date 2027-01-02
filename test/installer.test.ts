// The installers: what goes in, and what "atlas-server" tells its owner. Building them is tried by .github/workflows/installers.yml.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ROOT, tmpDir } from './helpers.ts';
import { greeting } from '../src/core/greeting.ts';
import { APP_VERSION, newer } from '../src/core/app.ts';
import { besides } from '../src/core/engines/supervisor.ts';
import { lines, next, part, problems, short } from '../tools/installer/new-version.ts';
import { FLATPAK, SIGN_IN, inFlatpak, signInCommand, signInFile } from '../src/core/startup.ts';

const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

test('what F-Droid says about a version fits, and ends with the link', () => {
  const link = 'https://github.com/x/y/releases/tag/v0.1.0-beta.7';
  assert.equal(short('- **Email:** connect it. More.\n- See [the page](https://x.y/z) for `it`. More.\n  still more', link), `- Email.\n- See the page for it.\n\nEverything that changed: ${link}\n`);
  const long = short(Array.from({ length: 40 }, (_, i) => `- Change number ${i} of this version.`).join('\n'), link);
  assert.ok(long.length <= 500 && long.endsWith(`${link}\n`), String(long.length)); assert.match(short('', link), /^\nEverything/);
});

test('the version is the same everywhere', () => {
  assert.equal(JSON.parse(read('package.json')).version, APP_VERSION);
  assert.equal(read('tools', 'installer', 'RELEASE').trim(), APP_VERSION);
});

test('a beta is published only with a new number, the same everywhere, and with what changed', () => {
  const log = '# x\n\n## Next\n\n- a\n\n## 0.1.0-beta.2 (2026-12-25)\n\n- b\n- c\n\n## 0.1.0-beta.1 (2026-12-24)\n\n- d\n', v = '0.1.0-beta.2';
  const all = { release: v, app: v, package: v, lock: v, changelog: log };
  assert.equal(part(log, v), '- b\n- c'); assert.equal(part(log, 'Next'), '- a'); assert.equal(part(log, '0.1.0'), null);
  assert.deepEqual(problems(all, ['v0.1.0-beta.1']), []);
  assert.match(problems(all, ['v0.1.0-beta.2'])[0], /published already/);
  assert.match(problems(all, ['v0.1.0-beta.10'])[0], /beta\.10 is newer/);
  assert.match(problems({ ...all, app: '0.1.0-beta.1' }, [])[0], /app\.ts says 0\.1\.0-beta\.1/);
  assert.match(problems({ ...all, changelog: '' }, [])[0], /does not say what changed/);
  assert.ok(newer('0.1.0', '0.1.0-beta.9')); assert.ok(newer('0.1.0-beta.10', '0.1.0-beta.9')); assert.ok(!newer(v, v));
  assert.ok(part(read('CHANGELOG.md'), APP_VERSION), 'the version in use has its notes');
});

test('the next number follows the rules of semver, and betas end in the version they were for', () => {
  const after = (v: string) => ['beta', 'patch', 'minor', 'major'].map(k => next(v, k));
  assert.deepEqual(after('0.1.0-beta.4'), ['0.1.0-beta.5', '0.1.0', '0.1.0', '1.0.0']);
  assert.deepEqual(after('0.1.0'), ['0.1.1-beta.1', '0.1.1', '0.2.0', '1.0.0']);
  assert.deepEqual(after('1.2.3-beta.9'), ['1.2.3-beta.10', '1.2.3', '1.3.0', '2.0.0']);
  assert.deepEqual(after('2.0.0-beta.1'), ['2.0.0-beta.2', '2.0.0', '2.0.0', '2.0.0']);
  for (const v of ['0.1.0-beta.4', '0.1.0', '1.2.3-beta.9', '2.0.0-beta.1']) for (const n of after(v)) assert.ok(newer(n!, v), `${n} is newer than ${v}`);
  assert.equal(next('0.1.0', 'other'), null); assert.equal(next('x', 'beta'), null);
  assert.equal(lines(['A door opens', 'Merge branch \'x\'', 'A door opens.', '', 'Version 0.1.0-beta.4', 'It closes again']), '- A door opens.\n- It closes again.');
  // Commits say what kind of change they are: an owner hears of what is new, repaired or faster, without the mark in front.
  assert.equal(lines(['feat(home): add a door', 'fix: close it again', 'chore(release): 0.1.0-beta.4', 'docs: tell about doors', 'perf(home)!: open it faster']), '- Add a door.\n- Close it again.\n- Open it faster.');
});

test('every engine goes in, and an installer without one is refused', () => {
  const dir = tmpDir('installer'), file = path.join(ROOT, 'tools', 'installer', 'config.cjs'), require = createRequire(import.meta.url), argv = process.argv;
  const load = (...args: string[]) => {
    delete require.cache[file]; process.env.ATLAS_ENGINES_FROM = dir; process.argv = [...argv.slice(0, 2), ...args];
    try { return require(file); } finally { delete process.env.ATLAS_ENGINES_FROM; process.argv = argv; }
  };
  const add = (n: string) => { fs.mkdirSync(path.join(dir, n)); fs.writeFileSync(path.join(dir, n, '.installed'), '{}'); };
  add('llama-b1-cuda'); add('llama-b1-cpu'); add('sd-1-cuda');
  assert.throws(() => load('--linux', '--x64'), /vulkan text engine is not in/);
  assert.throws(() => load('--mac', '--arm64'), /metal text engine is not in/);
  add('llama-b1-vulkan');
  const c = load('--linux', '--x64');
  assert.deepEqual(c.extraResources.map((r: any) => r.to).sort(), ['app/engines/llama-b1-cpu', 'app/engines/llama-b1-cuda', 'app/engines/llama-b1-vulkan', 'app/engines/sd-1-cuda']);
  for (const d of fs.readdirSync(path.join(ROOT, 'tools'), { withFileTypes: true })) if (d.isDirectory() && !['dev', 'engines', 'installer', 'proof'].includes(d.name)) assert.ok(c.files.includes(`tools/${d.name}/**/*`), `tools/${d.name} goes in too`);
  assert.equal(c.asar, false); assert.equal(c.nsis.deleteAppDataOnUninstall, false);
  // The update button of every Atlas out there looks for these names.
  assert.equal(load('--win', '--x64').nsis.artifactName, 'Atlas-Setup-${version}.${ext}'); assert.equal(load('--win', '--arm64').nsis.artifactName, 'Atlas-Setup-${version}-arm64.${ext}');
  assert.equal(c.deb.artifactName, 'Atlas-${version}-${arch}.${ext}'); assert.equal(c.appImage.artifactName, 'Atlas-${version}-${arch}.${ext}');
  assert.equal(load('--mac', '--x64').mac.identity, '-', 'without a certificate the app is signed by nobody');
});

test('removing Atlas on Windows takes away the same sign-in entry that Atlas makes', () => {
  assert.ok(read('tools', 'installer', 'nsis.nsh').includes(`DeleteRegValue HKCU "${SIGN_IN.runKey.replace('HKCU\\', '')}" "${SIGN_IN.value}"`));
});

test('atlas-server says how to reach it, and shows the key only to a person at the terminal', () => {
  const key = 'k'.repeat(32), say = (person: boolean) => greeting('http://127.0.0.1:4777', key, '/home/you/token', 'you', 'server', person);
  assert.match(say(true), /ssh -L 4777:127\.0\.0\.1:4777 you@server/);
  assert.ok(say(true).includes(`http://127.0.0.1:4777/?token=${key}`));
  assert.ok(!say(false).includes(key)); assert.match(say(false), /key in \/home\/you\/token/);
});

test('on Linux the engine is told where NVIDIA\'s files are, in the folder beside its own', () => {
  const dir = tmpDir('besides'), engine = path.join(dir, 'llama-b1');
  fs.mkdirSync(engine); assert.deepEqual(besides(engine), []);
  fs.mkdirSync(path.join(dir, 'cudart-llama-b1')); assert.deepEqual(besides(engine), [path.join(dir, 'cudart-llama-b1')]);
});

test('a snap starts at sign-in by the name that stays when it is updated', () => {
  const cmd = (exe: string) => signInCommand({ ATLAS_APP_COMMAND: JSON.stringify([exe, '--hidden']) }).cmd;
  assert.deepEqual(cmd('/snap/atlas-ai-command/12/app/atlas-ai-command'), ['/snap/bin/atlas-ai-command', '--hidden']);
  assert.deepEqual(cmd('/var/lib/snapd/snap/atlas-ai-command/x1/app/atlas-ai-command'), ['/var/lib/snapd/snap/bin/atlas-ai-command', '--hidden']);
  assert.deepEqual(cmd('/opt/Atlas AI Command/atlas-ai-command'), ['/opt/Atlas AI Command/atlas-ai-command', '--hidden']);
});

test('a Flatpak starts at sign-in through Flatpak, from the settings folder of the owner', () => {
  assert.deepEqual(signInCommand({ ATLAS_APP_COMMAND: JSON.stringify([FLATPAK.start, '--hidden']) }).cmd, ['flatpak', 'run', 'com.atlasaicommand.Atlas', '--hidden']);
  const file = (env: object) => signInFile({ sys: 'linux', home: '/home/you', env: { XDG_CONFIG_HOME: '/home/you/.var/app/com.atlasaicommand.Atlas/config', ...env } });
  assert.equal(file({ FLATPAK_ID: FLATPAK.id }), path.join('/home/you/.config/autostart/atlas-ai-command.desktop'));
  assert.equal(file({ FLATPAK_ID: FLATPAK.id, HOST_XDG_CONFIG_HOME: '/home/you/settings' }), path.join('/home/you/settings/autostart/atlas-ai-command.desktop'));
  assert.equal(inFlatpak('/app/atlas/resources/app', true), true); assert.equal(inFlatpak('/app/atlas/resources/app', false), false); assert.equal(inFlatpak('/opt/atlas/resources/app', true), false);
  const yaml = read('flatpak', 'com.atlasaicommand.Atlas.yml');
  for (const id of [`id: ${FLATPAK.id}\n`, `/app/bin/${path.posix.basename(FLATPAK.start)}\n`]) assert.ok(yaml.includes(id), id);
  assert.ok(read('src', 'desktop', 'main.cjs').includes(`'${FLATPAK.start}'`));
});

test('the snap takes along every library the .deb asks for, and starts with what the system has', { skip: process.platform === 'linux' ? false : 'only on Linux' }, () => {
  const yaml = read('snap', 'snapcraft.yaml'), dir = tmpDir('snap'), snap = path.join(dir, 'snap'), own = path.join(snap, 'usr', 'lib', 'x86_64-linux-gnu'), home = path.join(dir, 'home');
  // Files of the system, and not libraries of a program: these the .deb asks for and the snap does not.
  const names = [...read('tools', 'installer', 'config.cjs').matchAll(/depends: \[(.*)\]/g)][0][1].match(/[\w.+-]+(?=['" ])/g)!.filter(n => !['libasound2', 'xdg-utils', 'mesa-vulkan-drivers', 'libuuid1'].includes(n));
  for (const n of names) assert.match(yaml, new RegExp(`- ${n.replace(/[.+]/g, '\\$&')}(t64)?\\n`), n);
  // A stand-in for ldd: libone is missing, and once it is there, libtwo is missed by it.
  fs.mkdirSync(own, { recursive: true }); fs.mkdirSync(path.join(dir, 'bin')); for (const n of ['libone.so.1', 'libtwo.so.2', 'libthree.so.3']) fs.writeFileSync(path.join(own, n), '');
  fs.writeFileSync(path.join(dir, 'bin', 'ldd'), `#!/bin/sh\nd=\${LD_LIBRARY_PATH%%:*}\n[ -n "$ALL" ] && exit 0\n[ -e "$d/libone.so.1" ] || { printf '\\tlibone.so.1 => not found\\n'; exit; }\n[ -e "$d/libtwo.so.2" ] || printf '\\tlibtwo.so.2 => not found\\n'\n[ -z "$OLD" ] || echo "/x/liba.so: /lib/libc.so.6: version \\\`GLIBC_2.38' not found (required by /x/liba.so)"\n`, { mode: 0o755 });
  const start = (more: object) => spawnSync('sh', [path.join(ROOT, 'snap', 'local', 'atlas-start'), 'sh', '-c', 'echo "$LD_LIBRARY_PATH|$PATH"'], { encoding: 'utf8', env: { PATH: `${dir}/bin:/usr/bin:/bin`, SNAP: snap, SNAP_USER_COMMON: home, ...more } });
  let r = start({ ALL: '1' }); assert.equal(r.stdout, `|${dir}/bin:/usr/bin:/bin:${snap}/usr/bin\n`); assert.ok(!fs.existsSync(home), 'nothing is changed where nothing is missing');
  r = start({}); assert.match(r.stdout, new RegExp(`^${home}/libraries\\|`)); assert.equal(r.stderr, '');
  assert.deepEqual(fs.readdirSync(path.join(home, 'libraries')).sort(), ['for', 'libone.so.1', 'libtwo.so.2'], 'only what is missing');
  r = start({ OLD: '1' }); assert.equal(r.status, 0); assert.match(r.stderr, /lacks something Atlas needs:\n.*GLIBC_2\.38/);
});
