// Files between the owner's phone and a workspace: sent in two steps, and kept on the phone. Through a real door, because the line itself matters here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { deskTakes } from '../src/core/phone-desk/desk.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { makeRig, tmpDir, until } from './helpers.ts';

Object.assign(globalThis, { window: Object.assign(new EventTarget(), {}), document: { createElement: () => ({ setAttribute() {}, addEventListener() {} }) } });
const { matches } = await import('../src/ui/member/workspace-kit.js') as any;
const { goodName } = await import('../src/ui/member/workspace-upload.js') as any;

const OCTETS = 'application/octet-stream';
type Said = { status: number; body: any; raw: Buffer; headers: http.IncomingHttpHeaders };
async function open(t: { after(fn: () => unknown): void }, write = true) {
  const rig = await makeRig(); t.after(() => rig.close()); const { core } = rig;
  core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
  const { link, port } = await core.door.set({ mode: 'tailscale', port: await freePort() }), dir = tmpDir('phone-up'); fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n'); fs.mkdirSync(path.join(dir, 'pictures'));
  const ws = core.workspaces.add(dir, write, 'Garden'), key = core.parts.phones.join(core.parts.phones.newCode('My phone').code, true)!.key as string;
  /** As the page asks. send: bytes as they are, or something that is sent as JSON. */
  const ask = (asked: string, send?: unknown, more: Record<string, string | number> = {}, who = key) => new Promise<Said>((yes, no) => {
    const [method, at] = asked.split(' '), bytes = Buffer.isBuffer(send) ? send : send === undefined ? undefined : Buffer.from(JSON.stringify(send));
    const req = http.request(new URL(at, link), { method, agent: false, headers: { Authorization: 'Bearer ' + who, ...(bytes ? { 'Content-Type': Buffer.isBuffer(send) ? OCTETS : 'application/json', 'Content-Length': bytes.length } : {}), ...more } }, res => {
      const all: Buffer[] = []; res.on('data', x => all.push(x)); res.on('error', no);
      res.on('end', () => { const raw = Buffer.concat(all); let body: any = null; try { body = JSON.parse(raw.toString()); } catch { /* a file */ } yes({ status: res.statusCode!, body, raw, headers: res.headers }); });
    });
    req.on('error', no); req.end(bytes);
  });
  const W = `/api/owner/pc/workspaces/${ws.id}`, begin = async (name: string, bytes: number, more = {}) => { const r = await ask(`POST ${W}/add`, { path: name, bytes }, more); assert.equal(r.status, 200, r.raw.toString()); return `${W}/add/${r.body.id}`; };
  return { rig, core, dir, ws, ask, begin, W, key, port, left: (at = '') => fs.readdirSync(path.join(dir, at)).filter(n => n.startsWith('.atlas-')) };
}

test('a file comes in whole, also a large one, and an equal name gets a number', async t => {
  const { dir, ask, begin, left } = await open(t), big = Buffer.alloc(9_000_000, 'photo');
  for (const name of ['rose.jpg', 'rose (2).jpg']) { const r = await ask(`POST ${await begin('pictures/rose.jpg', big.length)}`, big); assert.deepEqual([r.status, r.body], [200, { path: `pictures/${name}` }]); }
  assert.ok(fs.readFileSync(path.join(dir, 'pictures/rose.jpg')).equals(big)); assert.deepEqual(left('pictures'), []);
  const none = await ask(`POST ${await begin('empty.bin', 0)}`, Buffer.alloc(0)); assert.equal(none.status, 200); assert.equal(fs.statSync(path.join(dir, 'empty.bin')).size, 0);
});

test('a size that is not true leaves nothing behind, and each address works once', async t => {
  const { dir, ask, begin, left, W } = await open(t);
  for (const [said, sent] of [[10, 9], [10, 11], [10, 3_000_000], [0, 1]]) { const r = await ask(`POST ${await begin('x.bin', said)}`, Buffer.alloc(sent)); assert.equal(r.status, 400, `${said} ${sent}`); assert.match(r.body.error, /did not arrive whole/); }
  const at = await begin('y.bin', 2); assert.equal((await ask(`POST ${at}`, Buffer.from('ab'))).status, 200); assert.equal((await ask(`POST ${at}`, Buffer.from('ab'))).status, 409);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.txt', 'pictures', 'y.bin']); assert.deepEqual(left(), []);
  for (const bytes of [200 * 1024 * 1024 + 1, -1, 1.5, '5', undefined]) assert.ok((await ask(`POST ${W}/add`, { path: 'z', bytes })).status >= 400);
});

test('a line that breaks off takes the part of the file with it', async t => {
  const { dir, begin, left, key, port } = await open(t), at = await begin('pictures/long.mp4', 5_000_000);
  const req = http.request({ host: '127.0.0.1', port, path: at, method: 'POST', agent: false, headers: { Authorization: 'Bearer ' + key, 'Content-Type': OCTETS, 'Content-Length': 5_000_000 } });
  req.on('error', () => { /* it is broken off here */ }); req.write(Buffer.alloc(400_000));
  await until(() => left('pictures').length === 1); req.destroy();
  await until(() => left('pictures').length === 0); assert.deepEqual(fs.readdirSync(path.join(dir, 'pictures')), []);
});

test('only the one address takes bytes, and it takes nothing else', async t => {
  const { ask, begin, W } = await open(t), bytes = Buffer.from('{}');
  assert.equal(deskTakes('/workspaces/0123456789ab/add/abc'), 'file'); for (const p of ['/workspaces/0123456789ab/add', '/workspaces/0123456789ab/add/a/b', '/reminders']) assert.equal(deskTakes(p), undefined, p);
  for (const at of ['/add', '/file', '/folder', '/rename']) assert.equal((await ask(`POST ${W}${at}`, bytes)).status, 415, at);
  assert.equal((await ask('POST /api/owner/switch', bytes)).status, 415);
  const at = await begin('a.json', 2); assert.equal((await ask(`POST ${at}`, {})).status, 415); assert.equal((await ask(`POST ${at}`, bytes, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await ask(`POST ${at}?as=delete`, bytes)).status, 404); assert.equal((await ask(`POST ${at}`, bytes)).status, 200, 'what was refused did not use it up');
});

test('not for a guest, a stranger, another site, another workspace, or one that only reads', async t => {
  const { rig, core, dir, ask, begin, W, ws } = await open(t), x = Buffer.from('x'), at = await begin('b.txt', 1);
  const inv = core.people.invite({ name: 'Ann' } as any), { key } = await core.people.accept((inv as any).code, 'a device');
  for (const [who, status] of [[key, 404], ['atlas_' + 'x'.repeat(43), 401]] as const) for (const [asked, send] of [[`POST ${at}`, x], [`POST ${W}/add`, { path: 'c', bytes: 1 }], [`GET ${W}/save?path=a.txt`, undefined]] as const) assert.equal((await ask(asked, send, {}, who)).status, status, asked);
  assert.equal((await ask(`POST ${at}`, x, { Origin: 'http://evil.example' })).status, 403); assert.equal((await ask(`GET ${W}/save?path=a.txt`, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  const other = core.workspaces.add(tmpDir('phone-two'), true, 'Two'); assert.equal((await ask(`POST ${at.replace(ws.id, other.id)}`, x)).status, 409); assert.equal((await ask(`POST ${at.replace(ws.id, '0123456789ab')}`, x)).status, 404);
  const shut = core.workspaces.add(tmpDir('phone-look'), false, 'Look'); assert.equal((await ask(`POST ${W.replace(ws.id, shut.id)}/add`, { path: 'c', bytes: 1 })).status, 403);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.txt', 'pictures']); assert.ok(rig);
});

test('a name cannot lead anywhere else', async t => {
  const { ask, W, dir } = await open(t);
  for (const name of ['../out.txt', '/../out.txt', 'pictures/../../out.txt', String.raw`..\out.txt`, 'C:/out.txt', '.git/config', 'x/.GIT/hooks/a', 'a\0b', 'a\nb', '', '.', 5, null]) { const r = await ask(`POST ${W}/add`, { path: name, bytes: 1 }); assert.ok(r.status >= 400, String(name)); assert.ok(!r.raw.includes(dir)); }
});

test('the PIN: for the question of a file, and for taking a private one along', async t => {
  const { core, dir, ask, begin, W } = await open(t); fs.writeFileSync(path.join(dir, '.env'), 'KEY=1\n'); if (process.platform !== 'win32') fs.symlinkSync('.env', path.join(dir, 'plain.txt'));
  core.safety.setPin('4071'); const pin = { 'x-atlas-unlock': (core.safety.unlock('4071') as any).ticket as string }, secret = ['.env', ...(process.platform === 'win32' ? [] : ['plain.txt'])];
  assert.equal((await ask(`POST ${W}/add`, { path: 'b', bytes: 1 })).status, 423); assert.equal((await ask(`POST ${await begin('b', 1, pin)}`, Buffer.from('b'))).status, 200);
  for (const p of secret) for (const how of ['save', 'file']) { assert.equal((await ask(`GET ${W}/${how}?path=${p}`)).status, 423, `${how} ${p}`); assert.equal((await ask(`GET ${W}/${how}?path=${p}`, undefined, pin)).status, 200); }
  assert.equal((await ask(`GET ${W}/save?path=a.txt`)).status, 200); assert.equal((await ask(`POST ${W}/move`, { from: 'a.txt', into: 'pictures' })).status, 423);
});

test('a file for the phone is a download and never a page', async t => {
  const { dir, ask, W } = await open(t), page = '<script>alert(1)</script>', name = "Ann's (new) page 雪.html"; fs.writeFileSync(path.join(dir, name), page); fs.writeFileSync(path.join(dir, 'none'), '');
  const r = await ask(`GET ${W}/save?path=${encodeURIComponent(name)}`); assert.equal(r.raw.toString(), page);
  assert.equal(r.headers['content-type'], OCTETS); assert.equal(r.headers['x-content-type-options'], 'nosniff'); assert.match(r.headers['content-security-policy']!, /^sandbox/); assert.equal(r.headers['content-length'], String(page.length));
  assert.equal(r.headers['content-disposition'], "attachment; filename*=UTF-8''Ann%27s%20%28new%29%20page%20%E9%9B%AA.html");
  const big = Buffer.alloc(40_000_000, 'x'); fs.writeFileSync(path.join(dir, 'big.bin'), big); assert.ok((await ask(`GET ${W}/save?path=big.bin`)).raw.equals(big)); assert.equal((await ask(`GET ${W}/save?path=none`)).raw.length, 0);
  fs.truncateSync(path.join(dir, 'none'), 200 * 1024 * 1024 + 1); assert.equal((await ask(`GET ${W}/save?path=none`)).status, 413);
  fs.mkdirSync(path.join(dir, '.git')); fs.writeFileSync(path.join(dir, '.git/config'), 'x'); if (process.platform !== 'win32') { fs.symlinkSync('.git/config', path.join(dir, 'c')); fs.symlinkSync('/etc/hostname', path.join(dir, 'd')); }
  for (const p of ['.git/config', 'pictures', 'gone', '../x', '', ...(process.platform === 'win32' ? [] : ['c', 'd'])]) { const e = await ask(`GET ${W}/save?path=${encodeURIComponent(p)}`); assert.ok(e.status >= 400, p); assert.ok(!e.raw.includes(dir)); }
});

test('a file that becomes shorter on its way is never taken for the whole', async t => {
  const { dir, W, key, port } = await open(t); fs.writeFileSync(path.join(dir, 'big.bin'), Buffer.alloc(60_000_000));
  const broke = await new Promise<boolean>((yes, no) => {
    http.get({ host: '127.0.0.1', port, path: `${W}/save?path=big.bin`, agent: false, headers: { Authorization: 'Bearer ' + key } }, res => { res.pause(); fs.truncateSync(path.join(dir, 'big.bin'), 10); res.on('error', () => { yes(true); }); res.on('end', () => { yes(false); }); res.resume(); }).on('error', no);
  });
  assert.equal(broke, true);
});

test('a long Japanese text is saved, and one for other addresses is still too long', async t => {
  const { dir, ask, W } = await open(t), text = '雪'.repeat(400_000);
  assert.equal((await ask(`POST ${W}/file`, { path: 'a.txt', text })).status, 200); assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), text);
  assert.equal((await ask(`POST ${W}/folder`, { path: text })).status, 413); assert.equal((await ask(`POST ${W}/file`, { path: 'a.txt', text: text + text })).status, 413);
  assert.equal((await ask(`POST ${W}/move`, { from: 'a.txt', into: 'pictures' })).body.path, 'pictures/a.txt');
});

test('names on the phone: a photo without a good one gets its time, and nothing a PC cannot keep stays in', () => {
  const at = new Date(2027, 0, 2, 9, 5, 7).getTime(), name = (n: string, type = 'image/jpeg') => goodName({ name: n, type, lastModified: at });
  for (const n of ['image.jpg', '1000012345.jpg', '', 'blob']) assert.equal(name(n), 'Photo 2027-01-02 09.05.07.jpg', n);
  assert.equal(name('1000012345.mp4', 'video/mp4'), 'Video 2027-01-02 09.05.07.mp4'); assert.equal(name('IMG_1234.HEIC', 'image/heic'), 'IMG_1234.HEIC'); assert.equal(name('20240102.jpg'), '20240102.jpg'); assert.equal(name('', ''), 'File 2027-01-02 09.05.07');
  assert.equal(name('a/b:c?.txt', 'text/plain'), 'a b c.txt'); assert.equal(name('con.txt', ''), '_con.txt'); assert.equal(name('x. ', ''), 'x');
  const long = name('雪'.repeat(200) + '.pdf', ''); assert.ok(Buffer.byteLength(long) <= 200 && long.endsWith('.pdf'));
  assert.deepEqual(matches(['One one', 'none'], 'one'), [[0, 0, 3], [0, 4, 7], [1, 1, 4]]); assert.deepEqual(matches(['a.b'], '.'), [[0, 1, 2]]); assert.deepEqual(matches(['x'], ''), []);
});
