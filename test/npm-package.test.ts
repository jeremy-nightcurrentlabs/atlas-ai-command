// The package for npm: what goes in, that it is plain JavaScript, and what its start program says.
// Installing and starting it for real is tried by tools/installer/try-npm.mjs.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { ROOT, sleep, tmpDir } from './helpers.ts';
import { APP_VERSION } from '../src/core/app.ts';
import { makePackage, plain } from '../tools/installer/npm-pack.ts';
import { Updates, kindOf, npmLine, pick } from '../src/core/updates.ts';

const at = path.join(tmpDir('npm'), 'node_modules', 'atlas-ai-command'), BIN = path.join(at, 'bin', 'atlas-ai-command.cjs');
let made: { version: string; files: string[] };
before(() => { made = makePackage(at); });
const run = (args: string[], env: Record<string, string> = {}) => { const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 }); return { code: r.status, out: r.stdout, err: r.stderr }; };

test('the package has the version of the project, a start command, and no scripts that run when it is installed', () => {
  const p = JSON.parse(fs.readFileSync(path.join(at, 'package.json'), 'utf8')), root = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(p.name, 'atlas-ai-command'); assert.equal(p.version, APP_VERSION); assert.equal(made.version, APP_VERSION);
  assert.equal(p.scripts, undefined); assert.equal(p.private, undefined); assert.equal(root.private, true, 'the project itself is never published');
  assert.deepEqual(p.bin, { 'atlas-ai-command': 'bin/atlas-ai-command.cjs' });
  assert.deepEqual(p.optionalDependencies, root.dependencies, 'the same exact version'); for (const v of Object.values(root.dependencies)) assert.match(v as string, /^\d+\.\d+\.\d+$/);
  assert.equal(p.repository.url, 'git+https://github.com/jeremy-nightcurrentlabs/atlas-ai-command.git', 'npm compares this with where it was built');
});

test('only what is needed goes in, and no TypeScript, which Node.js refuses there', () => {
  assert.deepEqual([...new Set(made.files.map(f => f.split('/').slice(0, f.startsWith('src') || f.startsWith('tools') ? 2 : 1).join('/')))].sort(), ['LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.md', 'bin', 'package.json', 'src/core', 'src/ui', 'tools/card', 'tools/confine']);
  assert.deepEqual(made.files.filter(f => /\.ts$/.test(f)), []);
  assert.ok(fs.readFileSync(BIN, 'utf8').startsWith('#!/usr/bin/env node\n'));
});

test('types become spaces, every line stays where it was, and other files are asked for by their new name', () => {
  const all = (f: string) => ['src/core/b.ts', 'src/x.ts'].includes(f);
  const js = plain('src/core/a.ts', "import type { T } from './b.ts';\nimport { b } from './b.ts';\nconst x: number = b as any;\nconst y = await import('../x.ts');\nconst kinds = ['.ts'];\n", all);
  const lines = js.split('\n');
  assert.equal(lines.length, 6); assert.equal(lines[0].trim(), ''); assert.equal(lines[1], "import { b } from './b.js';"); assert.match(lines[2], /^const x\s+= b\s*;$/);
  assert.equal(lines[3], "const y = await import('../x.js');"); assert.equal(lines[4], "const kinds = ['.ts'];");
  assert.throws(() => plain('src/core/a.ts', "import './gone.ts';", all), /not in the package/);
});

test('a folder that is not such a package is never emptied', () => {
  const dir = tmpDir('npm-mine'); fs.writeFileSync(path.join(dir, 'mine.txt'), 'x');
  assert.throws(() => makePackage(dir), /is not empty/); assert.throws(() => makePackage(ROOT), /is not empty/);
  assert.ok(fs.existsSync(path.join(dir, 'mine.txt')));
});

test('the start program answers short questions, and refuses what it does not know', () => {
  assert.equal(run(['--version']).out, `${APP_VERSION}\n`); assert.match(run(['--help']).out, /--no-open/);
  for (const [args, says] of [[['--what'], /does not know "--what"/], [['--port', 'abc'], /whole number/], [['--port', '70000'], /whole number/], [['--port'], /needs a value/], [['--data-dir', '--no-open'], /needs a value/]] as [string[], RegExp][]) { const r = run(args); assert.equal(r.code, 2); assert.match(r.err, says); }
});

test('an older Node.js is told in one sentence what is needed', () => {
  const old = path.join(tmpDir('npm-old'), 'old.cjs');
  fs.writeFileSync(old, "Object.defineProperty(process.versions, 'node', { value: '18.20.0' });");
  const r = spawnSync(process.execPath, ['--require', old, BIN], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(r.status, 1); assert.equal(r.stdout, ''); assert.equal(r.stderr.trim().split('\n').length, 1); assert.match(r.stderr, /needs Node\.js 24 or newer, and this computer has 18\.20\.0/);
});

test('a port that is taken is said in plain words, before anything starts', async t => {
  const s = http.createServer(); await new Promise<void>(r => s.listen(0, '127.0.0.1', r)); t.after(() => { s.close(); });
  const r = spawn(process.execPath, [BIN, '--no-open', '--port', String((s.address() as AddressInfo).port), '--data-dir', tmpDir('npm-port')]); let err = '';
  r.stderr.on('data', d => { err += d; });
  assert.equal(await new Promise(done => r.on('close', done)), 1); assert.match(err, /is used by another program/);
});

test('it starts from a node_modules folder, keeps the key to itself, and stops with the program that started it', async () => {
  const free = http.createServer(), port = await new Promise<number>(r => { free.listen(0, '127.0.0.1', () => { const n = (free.address() as AddressInfo).port; free.close(() => r(n)); }); });
  const dir = tmpDir('npm-run'), p = spawn(process.execPath, [BIN, '--no-open', '--port', String(port), '--data-dir', dir]); let out = '';
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  try {
    for (let i = 0; i < 200 && !/Press Ctrl\+C/.test(out) && p.exitCode === null; i++) await sleep(100);
    const run = JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8')), key = fs.readFileSync(path.join(dir, 'token'), 'utf8').trim();
    assert.ok(out.includes(run.url), out); assert.ok(!out.includes(key));
    const u: any = await (await fetch(run.url + '/api/updates', { headers: { Authorization: 'Bearer ' + key } })).json();
    assert.equal(u.kind, 'npm'); assert.equal(u.version, APP_VERSION);
  } finally { p.kill('SIGKILL'); }              // as when its window is closed: the core notices, and finishes by itself
  if (process.platform === 'win32') return;     // there Windows ends the core together with the program that started it, at once
  for (let i = 0; i < 200 && fs.existsSync(path.join(dir, 'core.lock')); i++) await sleep(100);
  assert.ok(!fs.existsSync(path.join(dir, 'core.lock')));
});

test('a copy from npm says which line to type for a new version', async t => {
  const base = { env: {}, platform: 'linux', arch: 'arm64' };
  for (const root of ['/usr/lib/node_modules/atlas-ai-command', '/home/you/.npm/_npx/ab12/node_modules/atlas-ai-command', 'C:\\Users\\you\\AppData\\Roaming\\npm\\node_modules\\atlas-ai-command']) assert.equal(kindOf({ ...base, root }), 'npm');
  assert.equal(kindOf({ ...base, root: '/home/you/atlas-ai-command' }), 'source'); assert.equal(kindOf({ ...base, root: '/home/you/node_modules/x/atlas-ai-command' }), 'source');
  assert.equal(npmLine('0.2.0-beta.1', '/home/you/.npm/_npx/ab12/node_modules/atlas-ai-command'), 'npx atlas-ai-command@next');
  assert.equal(npmLine('0.2.0-beta.1', 'C:\\x\\_npx\\a\\node_modules\\atlas-ai-command'), 'npx atlas-ai-command@next');
  assert.equal(npmLine('0.2.0-beta.1', '/usr/lib/node_modules/atlas-ai-command'), 'npm install -g atlas-ai-command@next');
  assert.equal(npmLine('0.2.0', '/usr/lib/node_modules/atlas-ai-command'), 'npm install -g atlas-ai-command@latest');
  assert.equal(npmLine('0.2.0', '/home/you/.cache/pnpm/dlx/ab12/x/node_modules/.pnpm/atlas-ai-command@0.1.0/node_modules/atlas-ai-command'), 'pnpm dlx atlas-ai-command@latest');
  assert.equal(npmLine('0.2.0', '/home/you/.local/share/pnpm/global/5/.pnpm/atlas-ai-command@0.1.0/node_modules/atlas-ai-command'), 'pnpm add -g atlas-ai-command@latest');
  const list = [{ tag_name: 'v0.2.0-beta.1', draft: false, body: '', assets: [] }];
  assert.equal(pick(list, '0.1.0-beta.1', 'npm')!.file, null, 'there is nothing to download');
  const s = http.createServer((_q, r) => r.end(JSON.stringify(list))); await new Promise<void>(r => s.listen(0, '127.0.0.1', r)); t.after(() => { s.close(); });
  const u = new Updates(tmpDir('npm-up'), () => false, () => {}, { api: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, version: '0.1.0-beta.1', kind: 'npm' });
  assert.equal(u.view().line, null); await u.look();
  assert.equal(u.view().line, 'npm install -g atlas-ai-command@next'); assert.equal(u.view().megabytes, 0);
  await assert.rejects(u.download(), /nothing to download/);
});
