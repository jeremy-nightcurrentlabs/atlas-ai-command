// Tries the package for npm the way a new owner would meet it, on Windows, macOS and Linux: packs it, installs it with npm in an
// empty folder, starts it, asks it a few things, and stops it. It uses a data folder of its own, never the owner's.
//   node tools/installer/try-npm.mjs [a finished .tgz]
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), WIN = process.platform === 'win32';
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'atlas try npm ')), data = path.join(dir, 'data');       // with spaces, as many Windows names have
const sleep = ms => new Promise(r => setTimeout(r, ms)), done = [];
const need = (ok, what, more = '') => { if (!ok) throw new Error(`${what}${more ? `\n${more}` : ''}`); done.push(what); console.log(`  ok  ${what}`); };
let program = null, out = '';

// npm is a script of Node.js. Started that way, Windows needs no command window, and no quotes around names with spaces.
const beside = path.dirname(process.execPath);
const cli = [process.env.npm_execpath, path.join(beside, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(beside, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find(f => f && /npm-cli\.js$/.test(f) && fs.existsSync(f));
const run = (cmd, args, cwd, shell = false) => { const r = spawnSync(cmd, args, { cwd, shell, encoding: 'utf8', timeout: 600_000, windowsHide: true, maxBuffer: 64 << 20 }); return { code: r.status, out: r.stdout ?? '', err: `${r.stderr ?? ''}${r.error?.message ?? ''}` }; };
const npm = (args, cwd) => cli ? run(process.execPath, [cli, ...args], cwd) : run('npm', args, cwd, WIN);

try {
  let tgz = process.argv[2] ? path.resolve(process.argv[2]) : '';
  if (!tgz) {
    const made = run(process.execPath, [path.join(ROOT, 'tools', 'installer', 'npm-pack.ts'), path.join(dir, 'package')], dir);
    need(made.code === 0, 'the package folder is made', made.out + made.err);
    const packed = npm(['pack', './package'], dir);
    need(packed.code === 0, 'npm packs it', packed.out + packed.err);
    tgz = path.join(dir, `atlas-ai-command-${VERSION}.tgz`);
  }
  const home = path.join(dir, 'home'); fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, 'package.json'), '{ "private": true }\n');
  fs.copyFileSync(tgz, path.join(home, 'atlas.tgz'));
  const put = npm(['install', '--no-audit', '--no-fund', './atlas.tgz'], home), at = path.join(home, 'node_modules', 'atlas-ai-command');
  need(put.code === 0 && fs.existsSync(at), 'npm installs it', put.out + put.err);
  need(!fs.lstatSync(at).isSymbolicLink(), 'as real files');

  // The same with pnpm, which puts its files in other places.
  const other = path.join(dir, 'other'); fs.mkdirSync(other);
  const dlx = npm(['exec', '--yes', '--package=pnpm@12.30.1', '--', 'pnpm', 'dlx', path.join(home, 'atlas.tgz'), '--version'], other);
  need(dlx.code === 0 && dlx.out.split(/\r?\n/).includes(VERSION), 'pnpm dlx starts it', dlx.out + dlx.err);

  // The command npm made, by its name. On Windows that is a .cmd file, which only a command window can start.
  const named = WIN ? run('node_modules\\.bin\\atlas-ai-command.cmd', ['--version'], home, true) : run('./node_modules/.bin/atlas-ai-command', ['--version'], home);
  need(named.code === 0 && named.out.trim() === VERSION, `--version says ${VERSION}`, named.out + named.err);
  const bin = path.join(at, 'bin', 'atlas-ai-command.cjs');
  need(/--data-dir/.test(run(process.execPath, [bin, '--help'], home).out), '--help explains the options');
  need(run(process.execPath, [bin, '--nonsense'], home).code === 2, 'an unknown option is refused');

  const port = await new Promise((yes, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => yes(p)); }); });
  const env = { ...process.env }; for (const k of Object.keys(env)) if (/^ATLAS_/.test(k)) delete env[k];
  program = spawn(process.execPath, [bin, '--no-open', '--port', String(port), '--data-dir', data], { cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  program.stdout.on('data', d => { out += d; }); program.stderr.on('data', d => { out += d; });
  const gone = new Promise(r => program.on('exit', r));
  for (let i = 0; i < 240 && !/Press Ctrl\+C/.test(out) && program.exitCode === null; i++) await sleep(250);
  need(/Press Ctrl\+C/.test(out), 'it starts and says how to reach it', out);

  const url = `http://127.0.0.1:${port}`, token = fs.readFileSync(path.join(data, 'token'), 'utf8').trim();
  need(!out.includes(token), 'the sign-in key is not written where no person reads along');
  const get = (page, key = true, body) => fetch(url + page, { method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { ...(key ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  const json = async page => { const r = await get(page); if (!r.ok) throw new Error(`${page} answered ${r.status}`); return r.json(); };
  const hello = await (await get('/api/hello?nonce=0123456789abcdef', false)).json();
  need(hello.proof === crypto.createHmac('sha256', token).update('0123456789abcdef').digest('hex'), 'it proves that it knows its key');
  need((await get('/api/state', false)).status === 401, 'without the key it says nothing');
  const { code } = await (await get('/api/safety/browser-code', true, {})).json(), enter = await get(`/?code=${code}`, false), cookie = (enter.headers.get('set-cookie') ?? '').split(';')[0];
  const page = await fetch(url, { headers: { Cookie: cookie } }), html = await page.text(), script = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
  need(enter.status === 302 && page.status === 200 && /Atlas AI Command/.test(html), 'a browser with a code gets the page');
  need(script && (await fetch(new URL(script, url), { headers: { Cookie: cookie } })).ok, 'and its scripts');
  need((await json('/api/state')).setupDone !== undefined, '/api/state answers');
  const updates = await json('/api/updates');
  need(updates.version === VERSION && updates.kind === 'npm', 'it knows its version, and that it came from npm', JSON.stringify(updates));
  need((await json('/api/engines')).text.build, 'it knows its engines');
  const room = (await json('/api/proof')).room;
  need(room.can === false && /not in this copy of Atlas/.test(room.why), 'the test room says in plain words that it is not here', JSON.stringify(room));

  const again = run(process.execPath, [bin, '--no-open', '--data-dir', data], home);
  need(again.code === 0 && /running on this computer already/.test(again.out) && again.out.includes(url), 'started twice, it shows the one that runs', again.out + again.err);

  program.kill(WIN ? 'SIGKILL' : 'SIGINT');
  await Promise.race([gone, sleep(30_000)]);
  if (WIN) {
    // Windows has no Ctrl+C that one program can send another. The start program is ended here, and Windows ends the core with it.
    // What is left behind must not keep Atlas from starting again.
    for (let i = 0; i < 80 && await fetch(url).then(() => true, () => false); i++) await sleep(250);
    program = spawn(process.execPath, [bin, '--no-open', '--port', String(port), '--data-dir', data], { cwd: home, env, stdio: 'ignore', windowsHide: true });
    let up = false; for (let i = 0; i < 160 && !up; i++) { await sleep(250); up = await fetch(url).then(() => true, () => false); }
    need(up, 'ended the hard way, it starts again');
    const ended = new Promise(r => program.on('exit', r)); program.kill('SIGKILL'); await ended;
    for (let i = 0; i < 80 && await fetch(url).then(() => true, () => false); i++) await sleep(250);
  } else {
    for (let i = 0; i < 80 && fs.existsSync(path.join(data, 'core.lock')); i++) await sleep(250);
    need(!fs.existsSync(path.join(data, 'core.lock')) && !fs.existsSync(path.join(data, 'runtime.json')), 'it stops cleanly', out);
  }
  need(await fetch(url).then(() => false, () => true), 'and nothing answers any more');

  const crypt = run(process.execPath, ['-e', "console.log(typeof require('@matrix-org/matrix-sdk-crypto-nodejs').OlmMachine)"], at);
  console.log(crypt.out.trim() === 'function' ? '  ok  chat encryption loads' : '  --  chat encryption is not there: npm did not run the install step of its package (see npm/README.md)');
  console.log(`PASSED: ${done.length} checks on ${process.platform} ${process.arch}, Node.js ${process.versions.node}`);
} catch (e) {
  console.error(`FAILED: ${e.message}`);
  if (out) console.error(`What Atlas said:\n${out}`);
  process.exitCode = 1;
} finally {
  if (program && program.exitCode === null && program.signalCode === null) program.kill('SIGKILL');
  await sleep(500);
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { console.error(`Left behind: ${dir}`); }
}
