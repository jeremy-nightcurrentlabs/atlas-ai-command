// The core is held to its own folders by Node, and each folder of the owner has a helper that can open that one alone (src/core/lock.cjs, rooms/).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import lock from '../src/core/lock.cjs';
import { tmpDir } from './helpers.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), ROOMS = pathToFileURL(path.join(ROOT, 'src', 'core', 'rooms', 'fs.ts')).href, PROGRAMS = pathToFileURL(path.join(ROOT, 'src', 'core', 'programs.ts')).href;
const WIN = process.platform === 'win32', sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// Not under a name that starts with "atlas-": the core may use such folders in the temporary place.
const place = (name: string) => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(path.dirname(tmpDir('lock')), `x-lock-${name}-`))); after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d; };
const link = (to: string, at: string, dir = false) => { fs.symlinkSync(to, at, dir ? 'junction' : 'file'); };

/** Runs a few lines in a program that is held as the core is, and gives what it printed as JSON. */
function held(data: string, lines: string): any {
  const file = path.join(data, 'run.mjs'); fs.writeFileSync(file, `import path from 'node:path'; const { default: fs, give, chooser, forMoment, names } = await import(${JSON.stringify(ROOMS)}); const P = await import(${JSON.stringify(PROGRAMS)});\nconst code = f => { try { f(); return 'done'; } catch (e) { return e.code ?? e.message; } };\n${lines}\nprocess.exit(0);`);
  const out = execFileSync(process.execPath, [...lock.lockArgs({ program: ROOT, data }), file], { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' }, timeout: 60_000 });
  return JSON.parse(out.trim().split('\n').at(-1)!);
}
const say = (o: string) => `console.log(JSON.stringify(${o}));`;

test('without a folder given nothing of the owner opens; given, only that one does; taken back, it is closed', () => {
  const data = place('data'), mine = place('mine'), other = place('other'), twin = `${mine}-2`; fs.mkdirSync(twin); after(() => fs.rmSync(twin, { recursive: true, force: true }));
  fs.writeFileSync(path.join(mine, 'a.txt'), 'hello'); fs.writeFileSync(path.join(other, 's.txt'), 'secret'); fs.writeFileSync(path.join(twin, 't.txt'), 'twin');
  const r = held(data, `const M = ${JSON.stringify(mine)}, O = ${JSON.stringify(other)}, read = p => code(() => fs.readFileSync(p)), write = p => code(() => fs.writeFileSync(p, 'x')), o = {}, me = {};
    o.before = read(M + '/a.txt'); o.seen = fs.existsSync(M + '/a.txt'); o.chooser = chooser.readdirSync(M); o.names = names.statSync(M).isDirectory(); o.namesRead = code(() => names.readFileSync(M + '/a.txt'));
    give(me, [{ path: M, write: false }]); o.given = fs.readFileSync(M + '/a.txt', 'utf8'); o.write = write(M + '/new'); o.remove = code(() => fs.rmSync(M + '/a.txt')); o.other = read(O + '/s.txt'); o.up = read(M + '/../' + path.basename(O) + '/s.txt'); o.twin = read(M + '-2/t.txt');
    give(me, [{ path: M, write: true }]); o.may = write(M + '/new'); o.otherWrite = write(O + '/new'); o.data = write(${JSON.stringify(path.join(data, 'own'))});
    give(me, []); o.after = read(M + '/a.txt'); o.moment = forMoment(O, () => fs.readFileSync(O + '/s.txt', 'utf8')); o.momentOver = read(O + '/s.txt'); ${say('o')}`);
  const no = 'EACCES';
  assert.deepEqual(r, { before: no, seen: false, chooser: ['a.txt'], names: true, namesRead: no, given: 'hello', write: no, remove: no, other: no, up: no, twin: no, may: 'done', otherWrite: no, data: 'done', after: no, moment: 'secret', momentOver: no });
  assert.deepEqual(fs.readdirSync(mine).sort(), ['a.txt', 'new']); assert.deepEqual(fs.readdirSync(other), ['s.txt']);
});

test('a link that leads out of a folder is not followed, for reading or for writing', () => {
  const data = place('data'), mine = place('mine'), other = place('other'); fs.writeFileSync(path.join(other, 's.txt'), 'secret'); link(other, path.join(mine, 'dir'), true);
  if (!WIN) { link(path.join(other, 's.txt'), path.join(mine, 'file')); link(path.join(other, 'not-yet'), path.join(mine, 'dangling')); }
  const r = held(data, `const M = ${JSON.stringify(mine)}, o = {}; give({}, [{ path: M, write: true }]);
    for (const n of ['dir/s.txt'${WIN ? '' : ", 'file'"}]) o['read ' + n] = code(() => fs.readFileSync(M + '/' + n)); for (const n of ['dir/new', 'dir/s.txt'${WIN ? '' : ", 'file', 'dangling'"}]) o['write ' + n] = code(() => fs.writeFileSync(M + '/' + n, 'x'));
    o.list = code(() => fs.readdirSync(M + '/dir')); o.remove = code(() => fs.rmSync(M + '/dir/s.txt')); o.move = code(() => fs.renameSync(M + '/dir/s.txt', M + '/mine')); o.copy = code(() => fs.copyFileSync(M + '/dir/s.txt', M + '/mine')); ${say('o')}`);
  for (const [what, got] of Object.entries(r)) assert.equal(got, 'EACCES', what);
  assert.deepEqual(fs.readdirSync(other), ['s.txt']); assert.equal(fs.readFileSync(path.join(other, 's.txt'), 'utf8'), 'secret');
});

test('a link that a command left in a folder of Atlas does not lead out of it', () => {
  const data = place('data'), other = place('other'), mine = place('mine'); fs.writeFileSync(path.join(other, 's.txt'), 'secret'); fs.writeFileSync(path.join(mine, 'a.txt'), 'hello'); link(other, path.join(data, 'out'), true); link(mine, path.join(data, 'given'), true); link(path.join(data, 'in-it'), path.join(data, 'in'), true); fs.mkdirSync(path.join(data, 'in-it'));
  const r = held(data, `const D = ${JSON.stringify(data)}, o = {}; give({}, [{ path: ${JSON.stringify(mine)}, write: false }]);
    o.read = code(() => fs.readFileSync(D + '/out/s.txt')); o.write = code(() => fs.writeFileSync(D + '/out/new', 'x')); o.open = code(() => fs.openSync(D + '/out/s.txt', 'r')); o.list = code(() => fs.readdirSync(D + '/out')); o.copy = code(() => fs.copyFileSync(D + '/out/s.txt', D + '/got')); o.soon = await fs.promises.readFile(D + '/out/s.txt').then(() => 'done', e => e.code); o.stream = code(() => fs.createReadStream(D + '/out/s.txt'));
    o.given = code(() => fs.readFileSync(D + '/given/a.txt')); o.givenWrite = code(() => fs.writeFileSync(D + '/given/a.txt', 'x')); o.inside = code(() => fs.writeFileSync(D + '/in/f', 'x')); ${say('o')}`);
  const no = 'EACCES'; assert.deepEqual(r, { read: no, write: no, open: no, list: no, copy: no, soon: no, stream: no, given: 'done', givenWrite: no, inside: 'done' }); assert.deepEqual(fs.readdirSync(other), ['s.txt']);
});

test('updates: the list of the system that says how Atlas was installed is seen through the lock, and so is the room on a disk', () => {
  const data = place('data'), other = place('system'), list = path.join(other, 'atlas-ai-command.list'); fs.writeFileSync(list, '');
  const r = held(data, `const { kindOf } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'core', 'updates.ts')).href)}), D = ${JSON.stringify(other)}, as = dpkg => kindOf({ root: '/opt/Atlas/resources/app', env: {}, platform: 'linux', arch: 'x64', desktop: true, flatpak: false, dpkg });
    ${say(`{ with: as(${JSON.stringify(list)}), without: as(D + '/no.list'), room: forMoment(D, () => fs.statfsSync(D).bavail > 0, false) }`)}`);
  assert.deepEqual(r, { with: 'deb', without: 'other', room: true });
});

test('files go between a folder and Atlas in pieces, by stream and by number, and come out the same', () => {
  const data = place('data'), mine = place('mine'), bytes = Buffer.alloc(2_500_001, 'atlas!'); fs.writeFileSync(path.join(mine, 'big'), bytes); fs.mkdirSync(path.join(mine, 'd', 'e'), { recursive: true }); fs.writeFileSync(path.join(mine, 'd', 'e', 'f'), '1');
  const r = held(data, `const M = ${JSON.stringify(mine)}, D = ${JSON.stringify(data)}, o = {}; give({}, [{ path: M, write: true }]);
    fs.copyFileSync(M + '/big', D + '/big'); fs.copyFileSync(D + '/big', M + '/back'); fs.cpSync(M + '/d', D + '/d', { recursive: true }); o.cp = fs.readFileSync(D + '/d/e/f', 'utf8'); o.excl = code(() => fs.copyFileSync(D + '/big', M + '/back', fs.constants.COPYFILE_EXCL));
    await new Promise((ok, no) => fs.createReadStream(M + '/big').pipe(fs.createWriteStream(M + '/stream')).on('close', ok).on('error', no)); let n = 0; for await (const c of fs.createReadStream(M + '/big', { start: 5, end: 104 })) n += c.length; o.part = n;
    const fd = fs.openSync(M + '/big', 'r'); o.fd = fs.readFileSync(fd).length; o.size = fs.fstatSync(fd).size; fs.closeSync(fd); o.big = typeof fs.statSync(M + '/big', { bigint: true }).mtimeNs; o.kinds = fs.readdirSync(M, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
    o.later = (await fs.promises.readFile(M + '/d/e/f', 'utf8')); const h = await fs.promises.open(M + '/big', 'r'); o.held = (await h.stat()).size; let m = 0; for await (const c of h.createReadStream({ start: 0, end: 999_999 })) m += c.length; o.heldPart = m; await h.close(); o.move = code(() => fs.renameSync(M + '/back', D + '/moved')); ${say('o')}`);
  assert.deepEqual(r, { cp: '1', excl: 'EEXIST', part: 100, fd: bytes.length, size: bytes.length, big: 'bigint', kinds: ['d'], later: '1', held: bytes.length, heldPart: 1_000_000, move: 'EXDEV' });
  for (const n of ['back', 'stream']) assert.ok(fs.readFileSync(path.join(mine, n)).equals(bytes), n);
});

test('a model kept somewhere else is opened alone, and a folder that holds it keeps its own rules', () => {
  const data = place('data'), other = place('other'), model = path.join(other, 'm.gguf'); fs.writeFileSync(model, 'GGUF'); fs.writeFileSync(path.join(other, 's.txt'), 'secret');
  const r = held(data, `const O = ${JSON.stringify(other)}, m = O + '/m.gguf', o = {}, a = {}, b = {}; o.look = forMoment(m, () => fs.readFileSync(m, 'utf8'), false); o.turned = forMoment(${JSON.stringify(model.replaceAll('\\', '/'))}, () => fs.readFileSync(m, 'utf8'), false); o.over = code(() => fs.readFileSync(m));
    give(a, [{ path: path.resolve(m), write: false, file: true }]); o.model = fs.readFileSync(m, 'utf8'); o.size = fs.statSync(m).size; o.beside = code(() => fs.readFileSync(O + '/s.txt')); o.write = code(() => fs.writeFileSync(m, 'x'));
    give(b, [{ path: O, write: true }]); o.inFolder = code(() => fs.writeFileSync(m, 'GGUF2')); give(b, []); o.again = fs.readFileSync(m, 'utf8'); ${say('o')}`);
  assert.deepEqual(r, { look: 'GGUF', turned: 'GGUF', over: 'EACCES', model: 'GGUF', size: 4, beside: 'EACCES', write: 'EACCES', inFolder: 'done', again: 'GGUF2' });
});

test('no part of Atlas goes past the lock: files are opened through rooms/fs.ts', () => {
  const core = path.join(import.meta.dirname, '..', 'src', 'core'), own = new Set(['lock.cjs', 'rooms/fs.ts', 'rooms/helper.ts']);
  const past = fs.readdirSync(core, { recursive: true, encoding: 'utf8' }).map(f => f.replaceAll('\\', '/')).filter(f => /\.(ts|cjs|mjs)$/.test(f) && !own.has(f) && /^import [^;\n]* from ['"](node:)?fs(\/promises)?['"]/m.test(fs.readFileSync(path.join(core, f), 'utf8')));
  assert.deepEqual(past, []);
});

test('the lock of the core is not passed on to the programs it starts, and the owner\'s own settings for Node stay', () => {
  const data = place('data'), other = place('other'); fs.writeFileSync(path.join(other, 's.txt'), 'open');
  const r = held(data, `const o = {}, line = ${JSON.stringify(`process.stdout.write(typeof process.permission + ' ' + (process.noDeprecation ? 'mine' : 'lost') + ' ' + require('fs').readFileSync(${JSON.stringify(path.join(other, 's.txt'))}, 'utf8'))`)};
    o.plain = P.execFileSync(process.execPath, ['-e', line], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '--no-deprecation' } });
    o.call = await new Promise(ok => P.execFile(process.execPath, ['-p', 'typeof process.permission'], (e, out) => ok(e ? String(e) : out.trim()))); ${say('o')}`);
  assert.deepEqual(r, { plain: 'undefined mine open', call: 'undefined' });
});

test('Atlas as it is started: held, with a folder that opens when it is added and closes when it is removed', async () => {
  const data = place('data'), mine = place('mine'); fs.writeFileSync(path.join(mine, 'a.txt'), 'hello');
  const free = http.createServer(), port = await new Promise<number>(r => { free.listen(0, '127.0.0.1', () => { const n = (free.address() as AddressInfo).port; free.close(() => r(n)); }); });
  const p = spawn(process.execPath, [path.join(ROOT, 'src', 'core', 'main.ts')], { env: { ...process.env, ATLAS_DATA_DIR: data, ATLAS_PORT: String(port), ATLAS_NO_OPEN: '1', NODE_NO_WARNINGS: '1', ATLAS_SKIP_ACL: '1' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }); let out = '';
  p.stdout!.on('data', d => { out += d; }); p.stderr!.on('data', d => { out += d; });
  try {
    for (let i = 0; i < 300 && !/ATLAS_READY/.test(out) && p.exitCode === null; i++) await sleep(100);
    assert.match(out, /ATLAS_READY/); assert.doesNotMatch(out, /could not start|ERR_ACCESS_DENIED|restricted/);
    const key = fs.readFileSync(path.join(data, 'token'), 'utf8').trim(), ask = async (way: string, where: string, body?: object): Promise<any> => (await fetch(`http://127.0.0.1:${port}/api${where}`, { method: way, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
    assert.ok((await ask('GET', `/folders?path=${encodeURIComponent(path.dirname(mine))}`)).folders.some((f: any) => f.path === mine));
    const w = await ask('POST', '/workspaces', { path: mine }); assert.equal((await ask('GET', `/workspaces/${w.id}/file?path=a.txt`)).text, 'hello');
    await ask('PATCH', `/workspaces/${w.id}`, { write: true }); assert.equal((await ask('POST', `/workspaces/${w.id}/file`, { path: 'b.txt', text: 'new', create: true })).path, 'b.txt'); assert.equal(fs.readFileSync(path.join(mine, 'b.txt'), 'utf8'), 'new');
    assert.ok((await ask('POST', `/workspaces/${w.id}/delete`, { path: 'b.txt' })).kept); assert.ok(!fs.existsSync(path.join(mine, 'b.txt')));
    assert.deepEqual(await ask('DELETE', `/workspaces/${w.id}`), { ok: true }); assert.equal(fs.readFileSync(path.join(mine, 'a.txt'), 'utf8'), 'hello');
  } finally { p.send('stop'); await Promise.race([new Promise(r => p.once('exit', r)), sleep(15_000)]); p.kill('SIGKILL'); }
  assert.ok(!fs.existsSync(path.join(data, 'core.lock')), 'it ended gently');
});
