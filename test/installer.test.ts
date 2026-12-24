// The installers: what goes in, and what "atlas-server" tells its owner. Building them is tried by .github/workflows/installers.yml.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, tmpDir } from './helpers.ts';
import { greeting } from '../src/core/greeting.ts';
import { APP_VERSION } from '../src/core/app.ts';
import { besides } from '../src/core/engines/supervisor.ts';
import { newer, part, problems } from '../tools/installer/new-version.ts';
import { SIGN_IN } from '../src/core/startup.ts';

const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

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

test('every engine goes in, and an installer without one is refused', () => {
  const dir = tmpDir('installer'), file = path.join(ROOT, 'tools', 'installer', 'config.cjs'), require = createRequire(import.meta.url);
  const load = () => { delete require.cache[file]; process.env.ATLAS_ENGINES_FROM = dir; try { return require(file); } finally { delete process.env.ATLAS_ENGINES_FROM; } };
  const add = (n: string) => { fs.mkdirSync(path.join(dir, n)); fs.writeFileSync(path.join(dir, n, '.installed'), '{}'); };
  add('llama-b1-cuda'); add('llama-b1-cpu'); add('sd-1-cuda');
  assert.throws(load, /vulkan text engine is not in/);
  add('llama-b1-vulkan');
  const c = load();
  assert.deepEqual(c.extraResources.map((r: any) => r.to).sort(), ['app/engines/llama-b1-cpu', 'app/engines/llama-b1-cuda', 'app/engines/llama-b1-vulkan', 'app/engines/sd-1-cuda']);
  for (const d of fs.readdirSync(path.join(ROOT, 'tools'), { withFileTypes: true })) if (d.isDirectory() && !['dev', 'installer', 'proof'].includes(d.name)) assert.ok(c.files.includes(`tools/${d.name}/**/*`), `tools/${d.name} goes in too`);
  assert.equal(c.asar, false); assert.equal(c.nsis.deleteAppDataOnUninstall, false);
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
