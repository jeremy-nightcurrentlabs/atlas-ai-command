// New versions of Atlas: finding, downloading, checking and installing them. With a stand-in for GitHub and small pretend files.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { DEB_SCRIPT, Updates, kindOf, pick, shellWord, type Kind, type ToDesktop, type UpdatesOpts } from '../src/core/updates.ts';
import { ROOT, makeRig, tmpDir } from './helpers.ts';
import { lineWords, notesOf } from '../src/ui/updates.js';

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const DATA = crypto.randomBytes(300_000), V = '0.1.0-beta.3';
const NAMES: Record<string, string> = { deb: `Atlas-${V}-amd64.deb`, server: `Atlas-${V}-amd64.deb`, appimage: `Atlas-${V}-x86_64.AppImage`, setup: `Atlas-Setup-${V}.exe` };
const release = (v: string, more: object = {}) => ({ tag_name: 'v' + v, draft: false, prerelease: v.includes('beta'), body: `## What changed\n\n- **New:** ${v}\n\n**This is a beta.** Expect rough edges.\n\n## Which file\n\n- no`,
  assets: ['deb', 'appimage', 'setup'].map(k => ({ name: NAMES[k].replace(V, v), size: DATA.length, digest: 'sha256:' + sha(DATA) })), ...more });

/** A stand-in for GitHub. cut: the first answers stop halfway. */
async function hub(t: { after(fn: () => void): void }, o: { list?: unknown; status?: number; data?: Buffer; cut?: number; hold?: boolean } = {}) {
  const asked: { url: string; range?: string; agent?: string }[] = []; let cut = o.cut ?? 0;
  const s = http.createServer((q, r) => {
    asked.push({ url: q.url!, range: q.headers.range, agent: q.headers['user-agent'] });
    if (q.url === '/api') { r.statusCode = o.status ?? 200; r.end(JSON.stringify(o.list ?? [release(V), release('0.1.0-beta.2')])); return; }
    const all = o.data ?? DATA, from = Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0), rest = all.subarray(from);
    r.writeHead(from ? 206 : 200, { 'Content-Length': rest.length });
    if (o.hold) { r.write(rest.subarray(0, 1000)); return; }
    if (cut-- > 0) { r.write(rest.subarray(0, 100_000), () => setTimeout(() => r.destroy(), 30)); return; }
    r.end(rest);
  });
  await new Promise<void>(res => s.listen(0, '127.0.0.1', res));
  t.after(() => { s.closeAllConnections(); s.close(); });
  const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  return { asked, api: at + '/api', page: at + '/rel' };
}
const make = (h: { api: string; page: string }, kind: Kind, o: UpdatesOpts = {}) => {
  const dir = tmpDir('updates'), told: Parameters<ToDesktop>[0][] = [];
  return { dir, told, u: new Updates(dir, () => false, () => {}, { api: h.api, page: h.page, version: '0.1.0-beta.2', kind, desktop: m => { told.push(m); }, ...o }), file: path.join(dir, 'updates', NAMES[kind] ?? 'none') };
};

test('the newest version is found, whatever the order, and nothing older or unfinished', () => {
  const list = [release('0.1.0-beta.9'), release('0.1.0-beta.10'), release('0.1.0-beta.2'), { ...release('0.2.0-beta.1'), draft: true }, { ...release(V), tag_name: 'nightly' }];
  assert.equal(pick(list, '0.1.0-beta.2', 'deb')?.version, '0.1.0-beta.10');
  assert.equal(pick(list, '0.1.0-beta.10', 'deb'), null);
  assert.equal(pick(list, '0.1.0', 'deb'), null, 'a finished version is not followed by its own betas');
  assert.equal(pick([release('0.2.0-beta.1')], '0.1.0', 'deb'), null, 'nor offered a beta');
  assert.throws(() => pick({ message: 'x' }, '0.1.0', 'deb'), /does not understand/);
});

test('the right file for each kind of install, at an address of our own making, and never one without a fingerprint', () => {
  for (const k of ['deb', 'server', 'appimage', 'setup'] as Kind[]) { const r = pick([release(V)], '0.1.0-beta.2', k)!; assert.equal(r.file!.name, NAMES[k]); assert.equal(r.file!.url, `https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases/download/v${V}/${NAMES[k]}`); }
  assert.equal(pick([release(V)], '0.1.0-beta.2', 'source')!.file, null);
  const arm = { deb: `Atlas-${V}-arm64.deb`, server: `Atlas-${V}-arm64.deb`, appimage: `Atlas-${V}-arm64.AppImage`, setup: `Atlas-Setup-${V}-arm64.exe` }, both = release(V);
  for (const name of new Set(Object.values(arm))) both.assets.push({ ...both.assets[0], name });
  for (const [k, name] of Object.entries(arm)) { assert.equal(pick([both], '0.1.0-beta.2', k as Kind, undefined, 'arm64')!.file!.name, name); assert.equal(pick([both], '0.1.0-beta.2', k as Kind, undefined, 'x64')!.file!.name, NAMES[k]); }
  assert.equal(pick([release(V)], '0.1.0-beta.2', 'deb', undefined, 'arm64')!.file, null, 'never the file for another processor');
  const without = release(V); delete (without.assets[0] as any).digest;
  assert.equal(pick([without], '0.1.0-beta.2', 'deb')!.file, null);
  assert.equal(pick([release(V)], '0.1.0-beta.2', 'deb')!.notes, `- **New:** ${V}`, 'only what changed');
  assert.equal(pick([release(V, { body: null })], '0.1.0-beta.2', 'deb')!.notes, '');
});

test('Atlas knows how it was installed', () => {
  const root = '/opt/Atlas AI Command/resources/app', on = { env: {}, platform: 'linux', arch: 'x64', byDpkg: true };
  assert.equal(kindOf({ ...on, root, desktop: true }), 'deb');
  assert.equal(kindOf({ ...on, root }), 'server');
  assert.equal(kindOf({ ...on, root, desktop: true, byDpkg: false }), 'other');
  const image = { APPIMAGE: '/home/you/Atlas.AppImage', APPDIR: '/tmp/.mount_x' };
  assert.equal(kindOf({ ...on, root: '/tmp/.mount_x/resources/app', env: image, desktop: true }), 'appimage');
  assert.equal(kindOf({ ...on, root, env: image, desktop: true }), 'deb', 'started from another AppImage');
  assert.equal(kindOf({ ...on, root: 'C:\\x\\resources\\app', platform: 'win32', desktop: true, bySetup: true }), 'setup');
  assert.equal(kindOf({ ...on, root: 'C:\\x\\resources\\app', platform: 'win32', desktop: true, bySetup: false }), 'other', 'only unpacked, so there is no Setup to run over it');
  assert.equal(kindOf({ ...on, root: '/home/you/atlas-ai-command', desktop: true }), 'source');
  for (const at of ['/snap', '/var/lib/snapd/snap']) for (const desktop of [true, false]) assert.equal(kindOf({ ...on, arch: 'arm64', root: `${at}/atlas-ai-command/x1/app/resources/app`, desktop }), 'snap');
  assert.equal(kindOf({ ...on, arch: 'arm64', root, desktop: true }), 'deb'); assert.equal(kindOf({ ...on, arch: 'riscv64', root, desktop: true }), 'other');
  assert.equal(kindOf({ ...on, root: '/Applications/Atlas AI Command.app/Contents/Resources/app', platform: 'darwin', desktop: true }), 'mac');
  assert.equal(kindOf({ ...on, root: '/snap/other/1/app/resources/app', desktop: true }), 'other');
  assert.equal(kindOf({ ...on, root: '/app/atlas/resources/app', desktop: true, flatpak: true }), 'flatpak'); assert.equal(kindOf({ ...on, root: '/app/atlas/resources/app', desktop: true, flatpak: false }), 'other');
  assert.equal(kindOf({ ...on, root, env: { ATLAS_SERVICE: '1' }, desktop: true }), 'service');
});

test('nothing is asked of GitHub by itself, and an answer says nothing about this computer', async t => {
  const h = await hub(t), { u } = make(h, 'deb');
  u.start(); await new Promise(r => setTimeout(r, 50)); u.stop();
  assert.equal(h.asked.length, 0);
  await u.look();
  assert.deepEqual(h.asked, [{ url: '/api', range: undefined, agent: 'atlas-ai-command' }]);
  assert.equal(u.view().found, V); assert.equal(u.view().ready, false);
});

test('what goes wrong with GitHub is said in plain words', async t => {
  const busy = make(await hub(t, { status: 403 }), 'deb').u; await assert.rejects(busy.look(), /Try again in an hour/); assert.match(busy.view().problem!, /Try again in an hour/);
  await assert.rejects(make({ api: 'http://127.0.0.1:9/api', page: 'x' }, 'deb').u.look(), /connected to the internet/);
});

test('a download that breaks off goes on where it was', async t => {
  const h = await hub(t, { cut: 2 }), { u, file } = make(h, 'deb');
  await u.look(); await u.download();
  assert.deepEqual(fs.readFileSync(file), DATA); assert.equal(u.view().ready, true); assert.equal(u.view().percent, null);
  const files = h.asked.filter(a => a.url.startsWith('/rel'));
  assert.equal(files.length, 3); assert.ok(files[1].range && files[2].range);
  assert.ok(!fs.existsSync(file + '.part'));
});

test('a file that is not the one on the page is deleted, and one that is too large is refused', async t => {
  const other = make(await hub(t, { data: crypto.randomBytes(DATA.length) }), 'deb');
  await other.u.look(); await assert.rejects(other.u.download(), /not the same as the file on the releases page/);
  assert.deepEqual(fs.readdirSync(path.dirname(other.file)), []); assert.equal(other.u.view().ready, false);
  const big = make(await hub(t, { data: Buffer.concat([DATA, DATA]) }), 'deb');
  await big.u.look(); await assert.rejects(big.u.download(), /larger than it should be/);
});

test('it can be stopped, only one thing happens at a time, and a full disk is noticed first', async t => {
  const h = await hub(t, { hold: true }), { u } = make(h, 'deb');
  await u.look(); const p = u.download(); p.catch(() => {});
  await assert.rejects(u.download(), /busy/);
  while (h.asked.length < 2) await new Promise(r => setTimeout(r, 5));
  u.cancel(); await assert.rejects(p, /was stopped/); assert.equal(u.view().doing, null);
  const full = make(h, 'deb', { free: () => ({ disk: '1', bytes: DATA.length * 3 }) }).u;
  await full.look(); await assert.rejects(full.download(), /not enough room/);
});

test('a .deb goes through the script of the package and the password window; then Atlas starts again', async t => {
  const h = await hub(t), ran: string[][] = [], { u, told, file } = make(h, 'deb', { run: async (c, a) => { ran.push([c, ...a]); return { code: 0, out: '' }; } });
  await assert.rejects(u.install(), /Download the new version first/);
  await u.look(); await u.download(); await u.install();
  assert.deepEqual(ran, [['pkexec', DEB_SCRIPT, V, file, sha(DATA)]]); assert.deepEqual(told, [{ do: 'restart' }]); assert.ok(!fs.existsSync(file));
});

test('without a password nothing is installed, the file stays, and the line to type is shown', async t => {
  const h = await hub(t);
  for (const [code, out, words] of [[126, '', /password was not given/], [127, '', /did not show a password window/], [100, 'x\nE: Unmet dependencies.\n', /It said: E: Unmet dependencies/]] as const) {
    const { u, told, file } = make(h, 'deb', { run: async () => ({ code, out }) });
    await u.look(); await u.download(); assert.equal(u.view().line, null);
    await assert.rejects(u.install(), words);
    assert.equal(u.view().line, `sudo apt install ${shellWord(file)}`); assert.ok(u.view().ready); assert.deepEqual(told, []);
  }
  assert.equal(shellWord("/a b/it's"), `'/a b/it'\\''s'`);
});

test('a server without a window downloads it and shows the line, and cannot install it', async t => {
  const { u, file } = make(await hub(t), 'server', { desktop: undefined });
  await u.look(); assert.equal(u.view().line, null); await u.download();
  assert.equal(u.view().line, `sudo apt install ${shellWord(file)}`);
  await assert.rejects(u.install(), /cannot install it by itself/);
});

test('an AppImage is replaced in one step, and stays as it was if the new file was changed', async t => {
  const h = await hub(t), dir = tmpDir('image'), image = path.join(dir, 'My Atlas.AppImage'); fs.writeFileSync(image, 'old', { mode: 0o755 });
  const { u, told, file } = make(h, 'appimage', { appImage: image });
  await u.look(); await u.download();
  const good = fs.readFileSync(file); good[5] ^= 1; fs.writeFileSync(file, good);
  await assert.rejects(u.install(), /has changed since it was checked/);
  assert.equal(fs.readFileSync(image, 'utf8'), 'old'); assert.deepEqual(fs.readdirSync(dir), ['My Atlas.AppImage']); assert.deepEqual(told, []);
  await u.download(); await u.install();
  assert.deepEqual(fs.readFileSync(image), DATA); assert.deepEqual(told, [{ do: 'restart' }]);
  if (process.platform !== 'win32') assert.ok(fs.statSync(image).mode & 0o100);
});

test('on Windows the Setup file is checked once more and handed to the window', async t => {
  const { u, told, file } = make(await hub(t), 'setup');
  await u.look(); await u.download(); await u.install(); assert.deepEqual(told, [{ do: 'setup', file }]);
  fs.appendFileSync(file, ''); const b = fs.readFileSync(file); b[0] ^= 1; fs.writeFileSync(file, b);
  await assert.rejects(u.install(), /has changed/); assert.equal(told.length, 1); assert.ok(!fs.existsSync(file));
});

test('files of versions that are here already are cleared away', () => {
  const dir = tmpDir('tidy'), at = path.join(dir, 'updates'); fs.mkdirSync(at);
  for (const n of ['Atlas-0.1.0-beta.2-amd64.deb', 'Atlas-Setup-0.1.0-beta.1.exe', 'junk', `Atlas-${V}-amd64.deb.part`]) fs.writeFileSync(path.join(at, n), 'x');
  new Updates(dir, () => false, () => {}, { version: '0.1.0-beta.2', kind: 'deb' });
  assert.deepEqual(fs.readdirSync(at), [`Atlas-${V}-amd64.deb.part`]);
});

test('the screens: once a day only after a yes, and the PIN is asked for before anything changes', async t => {
  const h = await hub(t), r = await makeRig({ updates: { api: h.api, page: h.page, kind: 'deb', version: '0.1.0-beta.2', desktop: () => {} } }); t.after(() => r.core.stop());
  const call = async (p: string, body?: unknown) => { const res = await fetch(r.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + r.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: res.status, data: await res.json() as any }; };
  assert.equal((await call('/api/updates')).data.daily, null); assert.equal(h.asked.length, 0);
  const seen = (await call('/api/updates/look', {})).data; assert.equal(seen.found, V); assert.match(seen.notes, /New/);
  assert.equal((await call('/api/state')).data.parts.updates.found, V);
  assert.equal((await call('/api/updates/daily', { on: 'x' })).status, 400);
  assert.equal((await call('/api/updates/daily', { on: true })).data.daily, true);
  assert.equal((await call('/api/safety')).data.settings.updates, true);
  assert.equal((await call('/api/safety/pin', { pin: '4821' })).status, 200);
  for (const p of ['download', 'install', 'daily']) assert.equal((await call('/api/updates/' + p, { on: false })).status, 423, p);
});

test('the words on the screens', () => {
  const v = { found: V, version: '0.1.0-beta.2', doing: null, percent: null, ready: false };
  assert.equal(lineWords({ ...v, found: null }, true, ''), null); assert.equal(lineWords(v, false, ''), null, 'not during the first setup'); assert.equal(lineWords(v, true, V), null, 'put away');
  assert.match(lineWords(v, true, '')!.title, /is out/); assert.equal(lineWords({ ...v, ready: true }, true, '')!.go, 'Install'); assert.match(lineWords({ ...v, doing: 'Downloading', percent: 40 }, true, '')!.text, /40%/);
  assert.deepEqual(notesOf('- **A:** b `c`\n  more\n- d'), [[{ text: 'A:', bold: true }, { text: ' b c more', bold: false }], [{ text: 'd', bold: false }]]);
});

// The script that runs as the system administrator. It really installs, so only where that is asked for: ATLAS_TEST_INSTALL=1, as root, on a machine to throw away.
const real = process.platform === 'linux' && process.getuid?.() === 0 && process.env.ATLAS_TEST_INSTALL === '1';
test('the install script takes only a newer Atlas, only the file that was checked, and no links', { skip: !real && 'installs a package for real' }, t => {
  const dir = tmpDir('script'), script = path.join(ROOT, 'tools', 'installer', 'install-update');
  const deb = (name: string, version: string) => {
    const at = path.join(dir, `${name}-${version}`), out = `${at}.deb`; fs.mkdirSync(path.join(at, 'DEBIAN'), { recursive: true });
    fs.writeFileSync(path.join(at, 'DEBIAN', 'control'), `Package: ${name}\nVersion: ${version.replace('-', '~')}\nArchitecture: all\nMaintainer: a <a@b.c>\nDescription: x\n`);
    execFileSync('dpkg-deb', ['--build', at, out], { stdio: 'ignore' }); return out;
  };
  const run = (v: string, f: string, s = sha(fs.readFileSync(f))) => { const r = spawnSync(script, [v, f, s], { encoding: 'utf8' }); return { code: r.status, said: r.stdout + r.stderr }; };
  const here = () => spawnSync('dpkg-query', ['-W', '-f', '${Version}', 'atlas-ai-command'], { encoding: 'utf8' }).stdout;
  t.after(() => { spawnSync('dpkg', ['--purge', 'atlas-ai-command']); });
  assert.equal(here(), '', 'not on a machine that has Atlas');
  const two = deb('atlas-ai-command', '0.1.0-beta.2'), three = deb('atlas-ai-command', V), other = deb('something-else', V);
  const link = path.join(dir, 'link.deb'); fs.symlinkSync(two, link);
  assert.equal(run('0.1.0-beta.2', two).code, 0); assert.equal(here(), '0.1.0~beta.2');
  assert.equal(run(V, three, sha(DATA)).code, 40); assert.equal(run(V, other).code, 41); assert.equal(run('0.1.0-beta.4', three).code, 41); assert.equal(run('0.1.0-beta.2', link).code, 41);
  assert.equal(here(), '0.1.0~beta.2');
  const up = run(V, three); assert.equal(up.code, 0, up.said); assert.equal(here(), '0.1.0~beta.3');
  assert.match(run('0.1.0-beta.2', two).said, /not newer/); assert.equal(here(), '0.1.0~beta.3');
  assert.deepEqual(fs.readdirSync('/var/tmp').filter(n => n.startsWith('atlas-update.')), []);
});

test('the package carries the script and the words of the password window, which is shown every time', () => {
  const read = (f: string) => fs.readFileSync(path.join(ROOT, 'tools', 'installer', f), 'utf8'), conf = read('config.cjs'), policy = read('com.atlas-ai-command.update.policy');
  assert.ok(conf.includes(`=${DEB_SCRIPT}'`)); assert.ok(policy.includes(`exec.path">${DEB_SCRIPT}<`));
  assert.equal(policy.match(/>auth_admin</g)?.length, 3); assert.ok(!policy.includes('auth_admin_keep'));
  if (process.platform !== 'win32') assert.ok(fs.statSync(path.join(ROOT, 'tools', 'installer', 'install-update')).mode & 0o100);
});
