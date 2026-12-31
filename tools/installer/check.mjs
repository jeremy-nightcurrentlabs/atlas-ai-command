// Tries an installed Atlas the way a new owner would meet it: opens the window, checks every engine, tries a page in the
// closed room and, with a small model, gets an answer. It uses a data folder of its own, never the owner's.
//   node tools/installer/check.mjs <program> <new empty folder for results> [model.gguf] [--no-window]
// ATLAS_CHECK_WINDOW: the program that opens a window, where that is another one (in a Flatpak).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2).filter(a => !a.startsWith('--')), window = !process.argv.includes('--no-window');
const [exe, out, model] = args.map(a => path.resolve(a)), opens = process.env.ATLAS_CHECK_WINDOW || exe;
const MAC = process.platform === 'darwin';
const app = MAC ? path.join(path.dirname(exe), '..', 'Resources', 'app') : path.join(path.dirname(exe), 'resources', 'app'), result = {};
// As on a new PC: nothing of this project, and no other Node.js, can be reached by name.
const WIN = process.platform === 'win32', sys = process.env.SystemRoot ?? 'C:\\Windows';
delete process.env.ELECTRON_RUN_AS_NODE; // when Atlas's own program runs this file, because the computer has no Node.js
const clean = { ...process.env, PATH: WIN ? `${sys}\\System32;${sys};${sys}\\System32\\WindowsPowerShell\\v1.0` : '/usr/bin:/bin' };
if (WIN) delete clean.Path;
const fail = why => { console.error('FAILED: ' + why); console.log(JSON.stringify(result, null, 2)); process.exit(1); };
const need = (ok, why) => { if (!ok) fail(why); };
fs.mkdirSync(out, { recursive: true });

if (window) {
  const shot = path.join(out, 'window.png');
  const p = spawn(opens, [], { env: { ...clean, ATLAS_DATA_DIR: path.join(out, 'data-window'), ATLAS_DESKTOP_SELFTEST: shot }, stdio: 'inherit' });
  const code = await new Promise(res => { const t = setTimeout(() => { p.kill(); res('too slow'); }, 90_000); p.on('exit', c => { clearTimeout(t); res(c); }); p.on('error', e => res(e.message)); });
  try { result.window = JSON.parse(fs.readFileSync(path.join(out, 'window.json'), 'utf8')); } catch { fail(`the window did not open (${code})`); }
  need(result.window.ok && result.window.coreStartedByApp && result.window.startupHow === 'app', 'the window did not show the dashboard');
}

const node = { ...clean, ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1', ATLAS_APP_COMMAND: JSON.stringify([opens]) };
if (WIN) node.PATH += ';' + path.dirname(exe);
const inside = code => execFileSync(exe, ['--input-type=module', '-e', code], { env: node, cwd: app, timeout: 60_000, encoding: 'utf8' }).trim();
const lib = f => JSON.stringify(pathToFileURL(path.join(app, 'src', 'core', f)).href);
result.encryption = inside(`import { createRequire } from 'node:module'; const m = createRequire(${lib('main.ts')})('@matrix-org/matrix-sdk-crypto-nodejs'); console.log(typeof m.OlmMachine);`);
need(result.encryption === 'function', 'chat encryption does not load');
result.page = JSON.parse(inside(`import { tryPage, parseSteps } from ${lib('try-page.ts')};
  const t = await tryPage({ start: 'a.html', steps: parseSteps(['click Go', 'js document.title']), read: () => Buffer.from('<title>x</title><button onclick="document.title=String(6*7)">Go</button>'), signal: AbortSignal.timeout(50000) });
  console.log(JSON.stringify({ last: t.seen.at(-1)?.said, faults: t.faults, dead: t.dead ?? null })); process.exit(0);`));
need(/42/.test(result.page.last ?? ''), 'a page could not be tried');
// The test room of Proof: right work passes, wrong work does not. Where it cannot run (as root on Linux), it must say why.
result.proof = JSON.parse(inside(`import { makeMarker } from ${lib('proof/marker.ts')};
  const m = makeMarker(), can = await m.can(); if (!can.can) { console.log(JSON.stringify(can)); process.exit(0); }
  const sees = (id, than) => ({ id, says: id, steps: [{ do: 'click', on: 'go' }, { see: 'number', on: 'out', is: 'equal', than }] });
  const r = await m.mark({ work: { kind: 'page', content: '<button id="go" onclick="out.textContent=6*7">Go</button><p id="out">0</p>' }, names: [{ name: 'go', is: 'button', means: '' }, { name: 'out', is: 'output', means: '' }], checks: [sees('right', 42), sees('wrong', 43)] });
  console.log(JSON.stringify({ can: true, basics: r.basics.every(b => b.ok), right: r.checks[0].ok, wrong: r.checks[1].ok })); process.exit(0);`));
need(result.proof.can ? result.proof.basics && result.proof.right && !result.proof.wrong : result.proof.why, 'the test room of Proof does not work');

// Careful commands: where this computer can do them, a command writes in its own folder, sees nothing of the owner's, and can be kept off the network.
result.careful = JSON.parse(inside(`import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
  import { canConfine, confine, SCRATCH_DIRS } from ${lib('confine.ts')};
  const can = canConfine(); if (!can.can || process.platform !== 'linux') { console.log(JSON.stringify(can)); process.exit(0); }
  const at = fs.mkdtempSync(${JSON.stringify(path.join(out, 'careful-'))}), [workspace, scratch, dataDir] = ['work', 'scratch', 'data'].map(d => { const p = path.join(at, d); fs.mkdirSync(p); return p; });
  for (const d of SCRATCH_DIRS) fs.mkdirSync(path.join(scratch, d)); fs.writeFileSync(path.join(dataDir, 'secret'), 'x');
  const run = (line, more = {}) => { const c = confine({ program: '/bin/sh', args: ['-c', line], cwd: workspace, env: { PATH: process.env.PATH, HOME: process.env.HOME, WORD: 'two words' }, workspace, scratch, dataDir, ...more }); const r = spawnSync(c.program, c.args, { cwd: workspace, env: c.env, encoding: 'utf8', timeout: 20000 }); return { code: r.status, out: (r.stdout + r.stderr).trim() }; };
  const made = run('echo "$WORD" > made && cat made && echo x > "$TMPDIR/t" && echo x > "$HOME/h"; exit 7');
  console.log(JSON.stringify({ ...can, writes: made.code === 7 && made.out === 'two words' && fs.existsSync(path.join(workspace, 'made')), said: made.out.slice(0, 300), secret: run('cat ../data/secret').code === 0, outside: run('echo x > ../outside').code === 0 && fs.existsSync(path.join(at, 'outside')),
    alone: run('cat /proc/net/route | wc -l', { noNetwork: true }).out })); process.exit(0);`));
if (result.careful.can && result.careful.writes !== undefined) need(result.careful.writes && !result.careful.secret && !result.careful.outside && Number(result.careful.alone) <= 1, `careful commands do not hold: ${JSON.stringify(result.careful)}`);

// Speech to text: its library is there, whole, and opens in this program. Its model is not part of the installer.
const speech = fs.globSync('engines/speech-*/**/sherpa-onnx.node', { cwd: app }).map(f => path.join(app, f));
need(speech.length === 1, 'the engine for speech to text is missing');
result.speech = JSON.parse(inside(`const m = { exports: {} }; process.dlopen(m, ${JSON.stringify(speech[0])}); console.log(JSON.stringify(typeof m.exports.createOfflineRecognizer)); process.exit(0);`));
need(result.speech === 'function', 'the engine for speech to text does not open');

// The program that lends a card to another PC sits beside every text engine, and the one for the processor opens its line.
// On a Mac Atlas lends nothing (lendProgram in src/core/split.ts), so there is nothing to try there.
const lenders = fs.globSync(`engines/llama-*/**/ggml-rpc-server${WIN ? '.exe' : ''}`, { cwd: app }).map(f => path.join(app, f));
for (const kind of MAC ? [] : ['cuda', 'vulkan', 'cpu']) need(lenders.some(f => f.includes('-' + kind) && fs.existsSync(path.join(path.dirname(f), WIN ? 'llama-server.exe' : 'llama-server'))), `the ${kind} engine cannot lend its card`);
if (!MAC) {
  const file = lenders.find(f => f.includes('-cpu')) ?? lenders[0], port = 47000 + process.pid % 700;
  const p = spawn(file, ['-H', '127.0.0.1', '-p', String(port)], { cwd: path.dirname(file), env: node, stdio: 'ignore' }); p.on('error', () => {});
  const open = () => new Promise(res => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); res(true); }); c.on('error', () => res(false)); });
  result.lender = false;
  for (let i = 0; i < 40 && p.exitCode === null && !result.lender; i++) { await new Promise(r => setTimeout(r, 500)); result.lender = await open(); }
  p.kill(); need(result.lender, `the program that lends a card did not start (${p.exitCode})`);
}

const data = path.join(out, 'data-core');
const core = spawn(exe, [path.join(app, 'src', 'core', 'main.ts')], { env: { ...node, ATLAS_DATA_DIR: data }, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
const url = await new Promise((res, rej) => { let t = ''; core.stdout.on('data', d => { t += d; const m = /ATLAS_READY (\{.*\})/.exec(t); if (m) res(JSON.parse(m[1]).url); }); core.on('exit', () => rej(new Error('the core stopped'))); setTimeout(() => rej(new Error('the core did not start')), 30_000).unref(); });
const token = fs.readFileSync(path.join(data, 'token'), 'utf8').trim();
const call = async (p, body) => { const r = await fetch(url + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${JSON.stringify(j)}`); return j; };
try {
  result.engines = await call('/api/engines');
  for (const e of [result.engines.text, result.engines.picture]) { need(e.backends.length, `there is no engine ${e.build} for this computer`); for (const b of e.backends) need(b.installed, `the ${b.backend} engine is missing`); }
  result.files = await call('/api/safety/check-engines', {});
  need(result.files.ok, 'an engine file is missing or changed');
  if (model) {
    const brain = await call('/api/brains', { name: 'Small', kind: 'builtin-text', config: { modelPath: model, ctx: 512 } });
    let job = await call('/api/chat', { brainId: brain.id, messages: [{ role: 'user', content: 'Once upon a time' }], maxTokens: 20 });
    for (const end = Date.now() + 100_000; !job.result && Date.now() < end;) { await new Promise(r => setTimeout(r, 500)); job = await call('/api/jobs/' + job.id); }
    result.answer = { result: job.result, detail: job.detail, tokens: job.tokensOut };
    need(job.result === 'ok' && job.tokensOut > 0, 'the model did not answer');
  }
} catch (e) { fail(e.message); } finally { core.send('stop'); await new Promise(r => { core.on('exit', r); setTimeout(() => { core.kill(); r(); }, 15_000).unref(); }); }
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
console.log('PASSED');
