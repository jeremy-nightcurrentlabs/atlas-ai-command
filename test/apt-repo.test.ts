// The apt repository: its lists, its signature, and a real apt that finds and fetches a package through it, from a stand-in
// for GitHub that answers every download with "it is over there", as GitHub does.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, tmpDir } from './helpers.ts';
import { control, make, packages, release } from '../tools/installer/apt-repo.ts';

const V = '0.1.0-beta.9', SCRIPT = path.join(ROOT, 'tools', 'installer', 'apt-repo.ts');
const has = (cmd: string) => !spawnSync(cmd, ['--version'], { stdio: 'ignore' }).error;
// The lists are made on Linux only. The gpg that comes with git for Windows cannot use a folder written as C:\...
const GPG = process.platform === 'linux' && has('gpg') ? false : 'only on Linux, with gpg', APT = GPG || (process.platform === 'linux' && has('apt-get') && has('dpkg-deb') ? false : 'apt is not on this computer');

const tar = (files: Record<string, string>) => Buffer.concat([...Object.entries(files).map(([n, t]) => {
  const h = Buffer.alloc(512); h.write(n); h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116); h.write(Buffer.byteLength(t).toString(8).padStart(11, '0') + '\0', 124); h.write('00000000000\0', 136); h.write('        ', 148); h.write('0', 156); h.write('ustar\x0000', 257);
  h.write(h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([h, Buffer.from(t), Buffer.alloc((512 - Buffer.byteLength(t) % 512) % 512)]);
}), Buffer.alloc(1024)]);
/** A small package with the same outside as the one electron-builder makes. */
function deb(dir: string, arch: string, o: { version?: string; pack?: (b: Buffer) => Buffer; end?: string; name?: string } = {}) {
  const text = `Package: ${o.name ?? 'atlas-ai-command'}\nVersion: ${(o.version ?? V).replace('-', '~')}\nArchitecture: ${arch}\nMaintainer: x <x@example.com>\nInstalled-Size: 1\nDescription: Run AI models\n  on your own computer\n`;
  const part = (n: string, b: Buffer) => Buffer.concat([Buffer.from(n.padEnd(16) + '0'.padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '100644'.padEnd(8) + String(b.length).padEnd(10) + '`\n'), b, Buffer.alloc(b.length % 2, '\n')]);
  const file = path.join(dir, `Atlas-${V}-${arch}.deb`);
  fs.writeFileSync(file, Buffer.concat([Buffer.from('!<arch>\n'), part('debian-binary', Buffer.from('2.0\n')), part('control.tar' + (o.end ?? '.gz'), (o.pack ?? zlib.gzipSync)(tar({ './control': text }))), part('data.tar.gz', zlib.gzipSync(tar({})))]));
  return file;
}
/** A key for one test. More than one may be asked for. */
function newKey(names: string[], passphrase = '') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-key-')), env = { ...process.env, GNUPGHOME: home };
  const gpg = (args: string[]) => { const r = spawnSync('gpg', ['--batch', '--quiet', '--pinentry-mode', 'loopback', '--passphrase', passphrase, ...args], { env }); assert.equal(r.status, 0, r.stderr.toString()); return r.stdout.toString(); };
  try { for (const n of names) gpg(['--quick-gen-key', n, 'ed25519', 'sign', 'never']); return gpg(['--armor', '--export-secret-keys']); }
  finally { spawnSync('gpgconf', ['--kill', 'all'], { env }); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }); }
}
const run = (cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env, cwd = ROOT) => new Promise<{ code: number | null; out: string }>(done => {
  const c = spawn(cmd, args, { env: { ...env, LC_ALL: 'C' }, cwd }); let out = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('close', code => done({ code, out }));
});

test('the list comes from the packages themselves, for the processors there are', async () => {
  const dir = tmpDir('apt'), a = deb(dir, 'amd64');
  let p = await packages(V, dir);
  assert.deepEqual(p.archs, ['amd64']);
  assert.match(p.text, /^Package: atlas-ai-command\nVersion: 0\.1\.0~beta\.9\nArchitecture: amd64\n/);
  assert.match(p.text, /\n  on your own computer\nFilename: v0\.1\.0-beta\.9\/Atlas-0\.1\.0-beta\.9-amd64\.deb\n/);
  assert.ok(p.text.includes(`\nSize: ${fs.statSync(a).size}\nSHA256: ${crypto.createHash('sha256').update(fs.readFileSync(a)).digest('hex')}\n`));
  deb(dir, 'arm64', { pack: zlib.zstdCompressSync, end: '.zst' });
  p = await packages(V, dir);
  assert.deepEqual(p.archs, ['amd64', 'arm64']); assert.equal(p.text.split('\n\n').length, 2, 'one empty line between two packages');
});

test('a package that is not the Atlas it says it is does not go in the list', async () => {
  const dir = tmpDir('apt');
  await assert.rejects(packages(V, dir), /There is no Atlas/);
  await assert.rejects(packages('nightly', dir), /not a version/);
  deb(dir, 'amd64', { version: '0.1.0-beta.8' }); await assert.rejects(packages(V, dir), /Version: 0\.1\.0~beta\.8/);
  deb(dir, 'amd64', { name: 'other' }); await assert.rejects(packages(V, dir), /Package: other/);
  const file = deb(dir, 'amd64', { end: '.xz' }); assert.throws(() => control(file), /cannot read/);
  fs.writeFileSync(file, '!<arch>\n'); assert.throws(() => control(file), /cut off/);
  fs.writeFileSync(file, 'hello, this is a page and not a package'); assert.throws(() => control(file), /not a package/);
});

test('what is signed names every list by size and fingerprint', () => {
  const r = release({ Packages: Buffer.from('abc') }, ['amd64', 'arm64'], new Date('2026-12-25T07:00:00Z'));
  assert.match(r, /^Date: Fri, 25 Dec 2026 07:00:00 UTC$/m); assert.match(r, /^Architectures: amd64 arm64$/m);
  assert.match(r, /^SHA256:\n ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad 3 Packages$/m);
  assert.doesNotMatch(r, /Valid-Until|By-Hash/);
});

test('without a key nothing is made, and a release goes on', async () => {
  const dir = tmpDir('apt'), out = path.join(dir, 'out'); deb(dir, 'amd64');
  for (const key of ['', ' \n']) { const r = await run(process.execPath, [SCRIPT, V, dir, out], { ...process.env, APT_GPG_KEY: key }); assert.equal(r.code, 0); assert.match(r.out, /was not made: there is no key/); assert.ok(!fs.existsSync(out)); }
});

test('a key that does not work stops with the reason, and is not shown', { skip: GPG }, async () => {
  const dir = tmpDir('apt'), out = path.join(dir, 'out'), key = newKey(['A'], 'right'); deb(dir, 'amd64');
  const go = (k: string, word: string) => run(process.execPath, [SCRIPT, V, dir, out], { ...process.env, APT_GPG_KEY: k, APT_GPG_PASSPHRASE: word });
  let r = await go(key, 'wrong-word'); assert.equal(r.code, 1, r.out); assert.match(r.out, /FAILED: gpg could not do "--clear-sign"/); assert.ok(!r.out.includes('wrong-word') && !fs.existsSync(out));
  r = await go('not a key', ''); assert.equal(r.code, 1); assert.match(r.out, /FAILED: gpg could not do "--import"/);
  r = await go(key, 'right'); assert.equal(r.code, 0, r.out);
  assert.deepEqual(fs.readdirSync(out).sort(), ['InRelease', 'Packages', 'Packages.gz', 'Release', 'Release.gpg', 'atlas-ai-command.asc', 'atlas-ai-command.gpg']);
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('atlas-gpg-')), [], 'the key is gone again');
});

/** GitHub's downloads: /releases/download/<tag>/<file>, each sent on to another address with a signature in it. */
async function hub(t: { after(fn: () => void): void }, files: (tag: string, name: string) => string) {
  const asked: string[] = [], listen = async (s: http.Server) => { await new Promise<void>(r => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); }); return (s.address() as AddressInfo).port; };
  const store = await listen(http.createServer((q, r) => {
    const file = Buffer.from(new URL(q.url!, 'http://x').pathname.slice(1), 'base64url').toString(), all = fs.readFileSync(file), from = Number(/bytes=(\d+)-/.exec(q.headers.range ?? '')?.[1] ?? 0);
    asked.push(`store ${path.basename(file)}${from ? ' from ' + from : ''}`);
    r.writeHead(from ? 206 : 200, { 'Content-Length': all.length - from, 'Accept-Ranges': 'bytes', 'Last-Modified': fs.statSync(file).mtime.toUTCString(), ...(from ? { 'Content-Range': `bytes ${from}-${all.length - 1}/${all.length}` } : {}) }); r.end(all.subarray(from));
  }));
  const port = await listen(http.createServer((q, r) => {
    asked.push(q.url!); const m = /^\/you\/atlas\/releases\/download\/([^/]+)\/([^/]+)$/.exec(q.url!), file = m && files(m[1], m[2]);
    if (!file || !fs.existsSync(file)) { r.writeHead(404); r.end(); return; }
    r.writeHead(302, { Location: `http://localhost:${store}/${Buffer.from(file).toString('base64url')}?sig=a%2Fb&se=1` }); r.end();
  }));
  return { asked, url: `http://127.0.0.1:${port}/you/atlas/releases/download/` };
}

test('a real apt finds Atlas, fetches it from the release of its version, and refuses a changed list', { skip: APT }, async t => {
  const dir = tmpDir('apt'), out = path.join(dir, 'out'), root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-apt-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.chmodSync(root, 0o755);
  const file = deb(dir, 'amd64'); await make(V, dir, out, newKey(['Old', 'New']));
  const h = await hub(t, (tag, name) => tag === 'apt' ? path.join(out, name) : path.join(dir, name));
  // An apt with folders of its own: the one of this computer is not touched.
  for (const d of ['state/lists/partial', 'cache/archives/partial', 'etc/sources.list.d', 'etc/preferences.d', 'etc/apt.conf.d', 'etc/trusted.gpg.d', 'got']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(root, 'status'), ''); fs.copyFileSync(path.join(out, 'atlas-ai-command.gpg'), path.join(root, 'key.gpg'));
  fs.writeFileSync(path.join(root, 'etc/sources.list.d/atlas.sources'), `Types: deb\nURIs: ${h.url}\nSuites: apt/\nArchitectures: amd64 arm64\nSigned-By: ${root}/key.gpg\n`);
  fs.writeFileSync(path.join(root, 'apt.conf'), Object.entries({ 'Dir::State': 'state', 'Dir::State::status': 'status', 'Dir::Cache': 'cache', 'Dir::Etc': 'etc' }).map(([k, v]) => `${k} "${root}/${v}";\n`).join('')
    + `APT::Architecture "amd64"; APT::Architectures { "amd64"; "arm64"; }; APT::Sandbox::User ""; Acquire::Languages "none"; Acquire::http::Proxy "DIRECT"; Acquire::Retries "0";\n`);
  const apt = (...a: string[]) => run('apt-get', a, { ...process.env, APT_CONFIG: path.join(root, 'apt.conf') }, path.join(root, 'got'));
  let r = await apt('update', '--error-on=any'); assert.equal(r.code, 0, r.out); assert.doesNotMatch(r.out, /^[WE]:/m);
  assert.ok(h.asked.includes('/you/atlas/releases/download/apt/InRelease')); assert.ok(!h.asked.some(a => a.includes('by-hash')), h.asked.join('\n'));
  r = await apt('install', '--print-uris', '-y', 'atlas-ai-command'); assert.ok(r.out.includes(`'${h.url}v${V}/Atlas-${V}-amd64.deb'`), r.out);
  r = await apt('download', 'atlas-ai-command'); assert.equal(r.code, 0, r.out);
  assert.ok(h.asked.includes(`/you/atlas/releases/download/v${V}/Atlas-${V}-amd64.deb`));
  const got = fs.readdirSync(path.join(root, 'got')); assert.equal(got.length, 1); assert.ok(fs.readFileSync(path.join(root, 'got', got[0])).equals(fs.readFileSync(file)));
  // Somebody else's list, or one uploaded and the other not yet: apt keeps what it knew, and says so.
  const was = fs.readFileSync(path.join(out, 'InRelease'), 'utf8'), lists = path.join(root, 'state/lists'), known = () => fs.readdirSync(lists).filter(n => /_(InRelease|Packages)$/.test(n)).map(n => fs.readFileSync(path.join(lists, n), 'utf8')).join();
  const before = known(); assert.match(before, /Filename: v0/);
  await new Promise(res => setTimeout(res, 1100));                                    // the lists carry their time in whole seconds
  await make(V, dir, path.join(dir, 'next'), newKey(['Other']));
  fs.copyFileSync(path.join(dir, 'next', 'InRelease'), path.join(out, 'InRelease'));
  r = await apt('update', '--error-on=any'); assert.notEqual(r.code, 0); assert.match(r.out, /NO_PUBKEY|not signed|signature/i); assert.equal(known(), before);
  fs.writeFileSync(path.join(out, 'InRelease'), was.replace('Suite: apt', 'Suite: bad'));
  r = await apt('update', '--error-on=any'); assert.notEqual(r.code, 0); assert.match(r.out, /BADSIG|not signed|signature/i); assert.equal(known(), before);
  fs.writeFileSync(path.join(out, 'InRelease'), was); for (const n of ['Packages', 'Packages.gz']) fs.writeFileSync(path.join(out, n), 'Package: evil\n');
  fs.rmSync(lists, { recursive: true }); fs.mkdirSync(path.join(lists, 'partial'), { recursive: true });
  r = await apt('update', '--error-on=any'); assert.notEqual(r.code, 0); assert.match(r.out, /unexpected size|Hash Sum mismatch/i); assert.doesNotMatch(known(), /evil/);
});
