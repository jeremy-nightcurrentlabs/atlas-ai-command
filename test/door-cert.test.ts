// Encryption for people in a browser on a plain home network: https with a certificate Atlas makes itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import tls from 'node:tls';
import { makeRig, tmpDir, type Rig } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { doorCert, makeCert } from '../src/core/door-cert.ts';
import { sealedFetch, sealFromKey } from '../src/core/sealed.ts';
import type { NetAddress } from '../src/core/door.ts';

const HOME: NetAddress = { address: '127.0.0.1', name: 'Wi-Fi', kind: 'home', words: 'test' };
const J = { 'Content-Type': 'application/json' };
type Answer = { status: number; body: any; text: string; headers: http.IncomingHttpHeaders };
/** One request as a browser makes it. `ca` is the certificate the person agreed to. */
const ask = (url: string, o: { body?: unknown; headers?: Record<string, string>; ca?: string } = {}) => new Promise<Answer>((ok, no) => {
  const web = url.startsWith('https:'), body = o.body === undefined ? undefined : JSON.stringify(o.body);
  const rq = (web ? https : http).request(url, { method: body ? 'POST' : 'GET', headers: { ...(body ? J : {}), ...o.headers }, agent: false, ...(web ? { ca: o.ca } : {}) }, rs => {
    let text = ''; rs.on('data', d => { text += d; }); rs.on('error', no);
    rs.on('end', () => { let b: any = null; try { b = JSON.parse(text); } catch { /* a page */ } ok({ status: rs.statusCode!, body: b, text, headers: rs.headers }); });
  });
  rq.on('error', no); rq.end(body);
});
const cookies = (a: Answer) => (a.headers['set-cookie'] ?? []);
const certOf = (rig: Rig) => JSON.parse(fs.readFileSync(path.join(rig.core.paths.root, 'door-cert.json'), 'utf8')).certs['127.0.0.1'] as string;
async function home(encrypt?: boolean) {
  const rig = await makeRig(); rig.core.door.nets = () => [HOME];
  const s = await rig.core.door.set({ mode: 'address', address: HOME.address, port: await freePort(), ...(encrypt === undefined ? {} : { encrypt }) });
  return { rig, s };
}
const invite = (rig: Rig, name: string, pc = false) => rig.core.people.invite({ name, pc }).code;
const doorCheck = async (rig: Rig) => (await rig.core.safety.view()).checks.find(c => c.id === 'door')!;

test('the certificate is for one address, is kept, and is made new when it nears its end', () => {
  const file = path.join(tmpDir('cert'), 'door-cert.json');
  const a = doorCert(file, '192.168.0.20'), c = new crypto.X509Certificate(a.cert);
  assert.equal(c.checkIP('192.168.0.20'), '192.168.0.20'); assert.equal(c.checkIP('192.168.0.21'), undefined);
  assert.ok(c.verify(c.publicKey)); assert.equal(c.ca, false);
  assert.ok(c.validToDate.getTime() - c.validFromDate.getTime() <= 825 * 86_400_000, 'an iPhone refuses longer ones');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'only this account can read the key');
  assert.deepEqual(doorCert(file, '192.168.0.20'), a, 'the same one again, so browsers do not ask again');
  const b = doorCert(file, '10.0.0.5'); assert.notEqual(b.fingerprint, a.fingerprint); assert.equal(b.key, a.key);
  assert.deepEqual(doorCert(file, '192.168.0.20'), a, 'an address that comes back keeps its certificate');
  const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
  kept.certs['192.168.0.20'] = makeCert(crypto.createPrivateKey(a.key), '192.168.0.20', Date.now() - 780 * 86_400_000);
  fs.writeFileSync(file, JSON.stringify(kept));
  assert.notEqual(doorCert(file, '192.168.0.20').cert, kept.certs['192.168.0.20'], 'one that ends soon is replaced');
  fs.writeFileSync(file, 'broken'); assert.ok(doorCert(file, '192.168.0.20').cert);
});

test('encryption is off until the owner turns it on, and only people make the lack of it a warning', async () => {
  const { rig, s } = await home();
  try {
    assert.equal(s.encrypt, false); assert.equal(s.encrypted, false); assert.equal(s.webLink, s.link); assert.match(s.link, /^http:/);
    assert.equal((await ask(s.link)).status, 200);
    await assert.rejects(ask(s.link.replace('http', 'https')));
    assert.equal(s.guests || s.invited, false); assert.equal((await doorCheck(rig)).state, 'info');
    // Another PC is encrypted anyway, invited or joined.
    const code = invite(rig, 'Ubuntu PC', true); assert.equal((await doorCheck(rig)).state, 'info');
    await rig.core.people.accept(code, 'pc', true, '127.0.0.1');
    assert.equal(rig.core.door.status().guests, false); assert.equal((await doorCheck(rig)).state, 'info');
    const ann = invite(rig, 'Ann'); assert.equal(rig.core.door.status().invited, true); assert.equal((await doorCheck(rig)).state, 'attention');
    await ask(s.link + 'api/join', { body: { code: ann } });
    assert.equal(rig.core.door.status().guests, true); assert.equal((await doorCheck(rig)).state, 'attention');
    await rig.core.door.set({ encrypt: true }); assert.equal((await doorCheck(rig)).state, 'info');
    await assert.rejects(rig.core.door.set({ encrypt: 'yes' }), /Yes or no/);
  } finally { await rig.close(); }
});

test('with encryption on, a person joins and asks over https, and plain requests get nothing but the way there', async () => {
  const { rig, s } = await home(true);
  try {
    assert.equal(s.encrypted, true); assert.match(s.webLink, /^https:/); assert.match(s.link, /^http:/, 'other PCs know this one by the plain link');
    const ca = certOf(rig), web = s.webLink; assert.equal(new crypto.X509Certificate(ca).fingerprint256, s.fingerprint);
    await assert.rejects(ask(web), /self.signed/i, 'nobody vouches for it, so a browser asks first');
    const first = await ask(s.link); assert.equal(first.status, 302); assert.equal(first.headers.location, web); assert.equal(first.text, '');
    assert.deepEqual((await ask(s.link + 'api/hello')).body, { app: 'Atlas AI Command', signedIn: false, encrypted: true, certificate: s.fingerprint });
    assert.match((await ask(web, { ca })).text, /<html/i);
    const code = invite(rig, 'Ann');
    const refused = await ask(s.link + 'api/join', { body: { code } }); assert.equal(refused.status, 403); assert.match(refused.body.error, /https:/);
    const origin = web.slice(0, -1);
    assert.equal((await ask(web + 'api/join', { ca, body: { code }, headers: { Origin: origin.replace('https', 'http') } })).status, 403, 'the plain page may not speak for the encrypted one');
    const joined = await ask(web + 'api/join', { ca, body: { code }, headers: { Origin: origin, 'Sec-Fetch-Site': 'same-origin' } });
    assert.equal(joined.status, 200);
    const mine = cookies(joined).find(c => c.startsWith('__Host-atlas_member='))!; assert.match(mine, /; Secure$/); assert.match(mine, /HttpOnly/);
    const headers = { Cookie: mine.split(';')[0] };
    const me = await ask(web + 'api/me', { ca, headers }); assert.equal(me.body.name, 'Ann'); assert.equal(me.body.sealed, false, 'encrypted, but not the line of a linked PC');
    assert.equal((await ask(s.link + 'api/me', { headers })).status, 403);
    const out = await ask(web + 'api/sign-out', { ca, headers, body: {} }); assert.equal(cookies(out).length, 2);
    assert.equal((await ask(web + 'api/me', { ca, headers })).status, 401);
  } finally { await rig.close(); }
});

test('who joined before stays signed in, with a cookie that is never sent in plain again', async () => {
  const { rig, s } = await home();
  try {
    const joined = await ask(s.link + 'api/join', { body: { code: invite(rig, 'Ann') } });
    const old = cookies(joined)[0]; assert.match(old, /^atlas_member=/);
    const now = await rig.core.door.set({ encrypt: true }), ca = certOf(rig);
    const hello = await ask(now.webLink + 'api/hello', { ca, headers: { Cookie: old.split(';')[0] } });
    assert.equal(hello.body.signedIn, true);
    assert.ok(cookies(hello).some(c => /^__Host-atlas_member=[\w-]{20,};.*Secure$/.test(c))); assert.ok(cookies(hello).some(c => /^atlas_member=;.*Max-Age=0/.test(c)));
    const again = await ask(now.webLink + 'api/hello', { ca, headers: { Cookie: cookies(hello)[0].split(';')[0] } });
    assert.equal(again.body.signedIn, true); assert.equal(cookies(again).length, 0);
  } finally { await rig.close(); }
});

test('a browser on https is never taken for a linked PC, and linked PCs work as before', async () => {
  const { rig, s } = await home(true);
  try {
    const { key } = await rig.core.people.accept(invite(rig, 'Ubuntu PC', true), 'pc', true, '127.0.0.1'), ca = certOf(rig);
    const headers = { Authorization: 'Bearer ' + key };
    const sealed = await sealedFetch(s.link + 'api/me', { headers, seal: sealFromKey(key) });
    assert.equal(((await sealed.json()) as any).sealed, true);
    // The right key over https is not enough for what only the sealed line may do.
    assert.equal((await ask(s.webLink + 'api/me', { ca, headers })).body.sealed, false);
    assert.equal((await ask(s.webLink + 'api/split/borrow', { ca, headers, body: {} })).status, 403);
    await assert.rejects(sealedFetch(s.link + 'api/me', { headers, seal: sealFromKey('atlas_' + 'x'.repeat(43)) }), 'a wrong secret does not fall back to the certificate');
  } finally { await rig.close(); }
});

test('both versions of TLS work, and the choice is kept when encryption is not needed', async () => {
  const { rig, s } = await home(true);
  try {
    const u = new URL(s.webLink), ca = certOf(rig);
    for (const v of ['TLSv1.2', 'TLSv1.3'] as const) await new Promise<void>((ok, no) => { const c = tls.connect({ host: u.hostname, port: Number(u.port), ca, minVersion: v, maxVersion: v }, () => { assert.equal(c.getProtocol(), v); assert.ok(!/PSK/.test(c.getCipher().name)); c.destroy(); ok(); }); c.on('error', no); });
    rig.core.door.nets = () => [{ ...HOME, kind: 'tailscale' }];
    const ts = await rig.core.door.set({ mode: 'tailscale' });
    assert.equal(ts.encrypt, true); assert.equal(ts.encrypted, true); assert.match(ts.webLink, /^http:/, 'Tailscale encrypts by itself, so nobody is asked anything');
    assert.equal((await ask(ts.webLink)).status, 200);
  } finally { await rig.close(); }
});

test('without its certificate the door for people stays closed instead of opening in plain', async () => {
  const { rig, s } = await home();
  try {
    fs.mkdirSync(path.join(rig.core.paths.root, 'door-cert.json'));      // a folder in its place: nothing can be saved there
    const now = await rig.core.door.set({ encrypt: true });
    assert.equal(now.open, false); assert.match(now.problem, /cannot connect yet/);
    await assert.rejects(ask(s.link));
  } finally { await rig.close(); }
});
