// Linking two PCs by asking and saying yes. Every "other PC" here is another core on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { makeRig, sleep, until, type Rig } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { privateAddresses } from '../src/core/door.ts';
import { judge, lookScript, openScript } from '../src/core/firewall.ts';
import { readPeers } from '../src/core/tailscale.ts';

const J = { 'Content-Type': 'application/json' };
const api = (rig: Rig) => async (p: string, body?: unknown) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
/** A rig that stands on a "network" of its own and has pressed nothing yet. */
async function pc(name: string, o: { dir?: string; port?: number } = {}): Promise<Rig & { A: ReturnType<typeof api>; port: number }> {
  const rig = await makeRig({ dir: o.dir }), port = o.port ?? await freePort();
  rig.core.rigName = name;
  rig.core.store.setSetting('door.port', port);
  rig.core.door.nets = () => [{ address: '127.0.0.1', name: 'Wi-Fi', kind: 'home', words: 'test' }];
  rig.core.linking.walls = async () => ({ state: 'open', can: false, command: '' });
  return Object.assign(rig, { A: api(rig), port });
}
const ready = async (r: { A: ReturnType<typeof api> }) => { const v = await r.A('/api/link/ready', {}); assert.equal(v.status, 200, JSON.stringify(v.body)); return v.body; };
const door = (port: number) => `http://127.0.0.1:${port}`;
const post = async (port: number, what: string, body: unknown) => { const r = await fetch(`${door(port)}/api/link/${what}`, { method: 'POST', headers: J, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
const brief = async (r: { A: ReturnType<typeof api> }) => (await r.A('/api/state')).body.link;

test('two PCs find each other, one asks, the other says yes, and they are linked both ways without a code', async () => {
  const a = await pc('Desk PC'), b = await pc('Living room');
  try {
    const before = (await a.A('/api/link')).body;
    assert.equal(before.ready, false); assert.equal(a.core.door.status().open, false);
    assert.equal((await a.A('/api/link/look', {})).status, 409, 'nothing is searched for before this PC is ready');
    const v = await ready(a);
    assert.deepEqual([v.ready, v.mayAsk, v.reach, v.address], [true, true, 'home', '127.0.0.1']); assert.equal(a.core.pool.on(), true);
    a.core.linking.near = () => [{ address: '127.0.0.1', port: b.port }];
    // The other PC has pressed nothing: it is not found, and asking it says what to do there.
    assert.deepEqual((await a.A('/api/link/look', {})).body.found, []);
    const closed = await a.A('/api/link/ask', { address: `127.0.0.1:${b.port}` });
    assert.equal(closed.status, 502); assert.match(closed.body.error, /A PC is there .* press "Get this PC ready"/);
    await ready(b);
    const found = (await a.A('/api/link/look', {})).body.found;
    assert.deepEqual(found.map((f: any) => [f.name, f.state]), [['Living room', 'ready']]);

    assert.equal((await a.A('/api/link/ask', { address: found[0].link })).status, 200);
    await until(async () => (await brief(b)).asks.length === 1, 3000, 'the question');
    const q = (await brief(b)).asks[0], out = (await brief(a)).out;
    assert.equal(q.name, 'Desk PC'); assert.match(q.number, /^\d{3} \d{3}$/); assert.equal(out.number, q.number); assert.equal(out.state, 'waiting');
    await until(async () => (await brief(a)).out.back === 'ok', 3000, 'the way back to be tried');
    assert.deepEqual([a.core.pool.names(), b.core.pool.names(), b.core.people.list().length, b.core.people.invites().length], [[], [], 1, 0], 'nothing is linked by asking');

    assert.equal((await b.A(`/api/link/asks/${q.id}`, { yes: true, mine: true })).status, 200);
    await until(async () => (await brief(a)).out.state === 'yes', 4000, 'the yes');
    assert.deepEqual(a.core.pool.names(), [], 'the owner who asked has not compared the number yet');
    const done = (await a.A('/api/link/confirm', { mine: true })).body;
    assert.equal(done.out.state, 'linked', done.out.words); assert.match(done.out.words, /are linked/);
    assert.deepEqual(a.core.pool.names(), ['Living room']); await until(() => b.core.pool.names().includes('Desk PC'), 5000, 'the link back');
    for (const r of [a, b]) {
      const guest = r.core.people.list().find(p => p.pc)!;
      assert.equal(r.core.people.group(guest.groupId)!.name, 'My own PCs'); assert.equal(r.core.people.invites().length, 0);
      await until(() => r.core.pool.view().peers[0].reachable, 4000, 'the other PC to answer');
    }
    const again = await a.A('/api/link/ask', { address: found[0].link });
    assert.equal(again.status, 409); assert.match(again.body.error, /already in your pool/);
    // Neither the secret nor the code is on a screen.
    assert.ok(!/key|code|secret/i.test(JSON.stringify([await brief(a), await brief(b)])));
  } finally { await a.close(); await b.close(); }
});

test('no, cancelled, or not the same number: nothing is linked and no invitation is left', async () => {
  const a = await pc('Desk PC'), b = await pc('Living room');
  try {
    await ready(a); await ready(b);
    const ask = async () => { assert.equal((await a.A('/api/link/ask', { address: `127.0.0.1:${b.port}` })).status, 200); await until(async () => (await brief(b)).asks.length === 1, 3000, 'the question'); return (await brief(b)).asks[0]; };
    let q = await ask();
    assert.equal((await a.A('/api/link/ask', { address: `127.0.0.1:${b.port}` })).status, 409, 'one question at a time');
    assert.equal((await b.A(`/api/link/asks/${q.id}`, { yes: false })).status, 200);
    await until(async () => (await brief(a)).out.state === 'no', 4000, 'the no');
    assert.equal((await b.A(`/api/link/asks/${q.id}`, { yes: true })).status, 404, 'a no cannot be turned into a yes later');
    await a.A('/api/link/cancel', {});
    q = await ask();
    await a.A('/api/link/cancel', {});
    await until(async () => (await brief(b)).asks.length === 0, 3000, 'the question to go away');
    // Said yes there, but the owner here sees another number: the invitation that was made is taken back.
    q = await ask();
    await b.A(`/api/link/asks/${q.id}`, { yes: true });
    await until(async () => (await brief(a)).out.state === 'yes', 4000, 'the yes');
    assert.equal(b.core.people.invites().length, 1);
    await a.A('/api/link/cancel', {});
    assert.equal(b.core.people.invites().length, 0);
    assert.deepEqual([a.core.pool.names(), b.core.pool.names(), a.core.people.list().length, b.core.people.list().length], [[], [], 1, 1]);
    // With a PIN, asking and saying yes need it. Saying no does not.
    q = await ask();
    await b.A('/api/safety/pin', { pin: '4071' });
    assert.equal((await b.A(`/api/link/asks/${q.id}`, { yes: true })).status, 423);
    assert.equal((await b.A('/api/link/ready', {})).status, 423);
    assert.equal((await b.A(`/api/link/asks/${q.id}`, { yes: false })).status, 200);
  } finally { await a.close(); await b.close(); }
});

test('a stranger at the door learns no name while asking is off, cannot flood the owner, and cannot change its part afterwards', async () => {
  const b = await pc('Living room');
  try {
    await ready(b); await b.A('/api/link/may-ask', { on: false });
    assert.deepEqual(await (await fetch(door(b.port) + '/api/link')).json(), { app: 'Atlas AI Command', v: 1, asks: false });
    const mk = (link = 'http://127.0.0.1:9/') => { const pub = crypto.generateKeyPairSync('x25519').publicKey.export({ format: 'der', type: 'spki' }).toString('hex'), nonce = 'ab'.repeat(16), id = crypto.randomBytes(16).toString('hex');
      return { v: 1, id, name: 'Eve <b>', link, pub, nonce, commit: crypto.createHash('sha256').update(JSON.stringify([pub, nonce])).digest('hex') }; };
    assert.equal((await post(b.port, 'ask', mk())).status, 403);
    await b.A('/api/link/may-ask', { on: true });
    for (const bad of [{ ...mk(), id: 'x' }, { ...mk(), commit: '' }, { ...mk(), v: 9 }, {}]) assert.equal((await post(b.port, 'ask', bad)).status, 400);
    // It may only name the address it really comes from.
    const far = await post(b.port, 'ask', mk('http://192.168.1.50:47800/')); assert.equal(far.status, 409); assert.equal(far.body.why, 'path');
    await sleep(5); (b.core.linking as any).asked.clear();
    // Another part than the one it promised: forgotten at once, and the owner never sees it.
    const cheat = mk(); assert.equal((await post(b.port, 'ask', cheat)).status, 200);
    assert.equal((await post(b.port, 'show', { id: cheat.id, pub: mk().pub, nonce: cheat.nonce })).status, 400);
    assert.equal((await post(b.port, 'show', { id: cheat.id, pub: cheat.pub, nonce: cheat.nonce })).status, 404);
    assert.equal((await brief(b)).asks.length, 0);
    const eve = mk(); await post(b.port, 'ask', eve); assert.equal((await post(b.port, 'show', eve)).status, 200);
    const shown = (await brief(b)).asks; assert.equal(shown.length, 1); assert.ok(!/[<>]/.test(shown[0].name));
    assert.equal((await post(b.port, 'ask', mk())).status, 429, 'one question at a time from one address');
    for (const what of ['wait', 'cancel']) assert.equal((await post(b.port, what, { id: eve.id, proof: '0'.repeat(64) })).status, 403);
    // The way back does not exist, and the owner is told.
    await until(async () => (await brief(b)).asks[0].back === 'refused', 4000, 'the way back to be tried');
    await b.A(`/api/link/asks/${eve.id}`, { yes: false });
    for (let i = 0; i < 2; i++) { const e = mk(); assert.equal((await post(b.port, 'ask', e)).status, 200); await post(b.port, 'show', e); await b.A(`/api/link/asks/${e.id}`, { yes: false }); }
    (b.core.linking as any).asked.clear();
    assert.equal((await post(b.port, 'ask', mk())).status, 429, 'after three times No that address is quiet for a while');
    // Turning asking off ends questions that still wait.
    (b.core.linking as any).noes.clear();
    const last = mk(); await post(b.port, 'ask', last); await post(b.port, 'show', last); assert.equal((await brief(b)).asks.length, 1);
    await b.A('/api/link/may-ask', { on: false }); assert.equal((await brief(b)).asks.length, 0);
  } finally { await b.close(); }
});

test('somebody in the middle cannot make both screens show the same number', async () => {
  const a = await pc('Desk PC'), b = await pc('Living room'); let mid: any = null;
  try {
    await ready(a); await ready(b);
    // The one in the middle answers A as if it were B, with a part of its own, and asks B as if it were A.
    const http = await import('node:http'); const port = await freePort();
    const mine = crypto.generateKeyPairSync('x25519').publicKey.export({ format: 'der', type: 'spki' }).toString('hex'), nonce = 'cd'.repeat(16);
    mid = http.createServer((req, res) => { void (async () => {
      let t = ''; for await (const c of req) t += c; const body = t ? JSON.parse(t) : null;
      const say = (o: unknown) => { res.writeHead(200, J); res.end(JSON.stringify(o)); };
      if (req.method === 'GET') return say({ app: 'Atlas AI Command', v: 1, asks: true, name: 'Living room' });
      if (req.url!.endsWith('/ask')) { await post(b.port, 'ask', { ...body, commit: crypto.createHash('sha256').update(JSON.stringify([mine, nonce])).digest('hex') }); return say({ v: 1, name: 'Living room', pub: mine, nonce }); }
      if (req.url!.endsWith('/show')) { await post(b.port, 'show', { id: body.id, pub: mine, nonce }); return say({ ok: true }); }
      say({ state: 'waiting' });
    })(); });
    await new Promise<void>(r => mid.listen(port, '127.0.0.1', () => r()));
    assert.equal((await a.A('/api/link/ask', { address: `127.0.0.1:${port}` })).status, 200);
    await until(async () => (await brief(b)).asks.length === 1, 3000, 'the question');
    assert.notEqual((await brief(a)).out.number, (await brief(b)).asks[0].number);
  } finally { mid?.close(); await a.close(); await b.close(); }
});

test('a link that one side has thrown away is made anew', async () => {
  const a = await pc('Desk PC'), b = await pc('Living room');
  const link = async () => {
    const r = await a.A('/api/link/ask', { address: `127.0.0.1:${b.port}` }); assert.equal(r.status, 200, JSON.stringify(r.body));
    await until(async () => (await brief(b)).asks.length === 1, 3000, 'the question');
    await a.A('/api/link/confirm', {}); await b.A(`/api/link/asks/${(await brief(b)).asks[0].id}`, { yes: true });
    await until(async () => ['linked', 'failed'].includes((await brief(a)).out.state), 12000, 'the end');
    return (await brief(a)).out;
  };
  try {
    await ready(a); await ready(b);
    assert.equal((await link()).state, 'linked');
    await until(() => b.core.pool.names().length === 1, 4000, 'the link back');
    // The other owner removes this PC from the list of people. Asking again puts that right, with no doubles in the pool.
    b.core.people.remove(b.core.people.list().find(p => p.pc)!.id);
    const o = await link(); assert.equal(o.state, 'linked', o.words); assert.match(o.words, /are linked/);
    assert.deepEqual([a.core.pool.names().length, b.core.pool.names().length], [1, 1]);
    assert.equal(a.core.people.invites().length, 0);
  } finally { await a.close(); await b.close(); }
});

test('when a PC cannot be reached, the reason and the remedy are said', async () => {
  const a = await pc('Desk PC'); const mute = net.createServer(s => { s.on('error', () => {}); s.end('no'); }); await new Promise<void>(r => mute.listen(0, '127.0.0.1', () => r()));
  try {
    await ready(a);
    const l = a.core.linking, own = (address: string, kind: any) => [{ address, name: 'x', kind, words: '' }];
    assert.match(await l.why(`${door(await freePort())}/`), /Atlas is not open for other PCs on it/);
    assert.match(await l.why(`${door((mute.address() as any).port)}/`), /it is not Atlas/);
    a.core.door.nets = () => own('192.168.0.5', 'home'); l.tail = async () => [];
    assert.match(await l.why('http://100.64.0.9:47800/'), /Tailscale is not running on this PC/);
    a.core.door.nets = () => own('100.64.0.1', 'tailscale');
    assert.match(await l.why('http://100.64.0.9:47800/'), /does not know that PC/);
    l.tail = async () => [{ address: '100.64.0.9', name: 'x', online: false }];
    assert.match(await l.why('http://100.64.0.9:47800/'), /not online/);
    // The sentence is also on the old way of linking, with a code.
    a.core.door.nets = () => own('127.0.0.1', 'home');
    const old = await a.A('/api/pool/peers', { name: 'x', link: `${door(await freePort())}/`, code: 'AAAA' });
    assert.equal(old.status, 502); assert.match(old.body.error, /^Nothing answered at that link\. A PC is there/);
  } finally { mute.close(); await a.close(); }
});

test('networks inside this PC are never offered for a link, and Tailscale\'s own list is read', () => {
  const ip = (address: string) => [{ address, family: 'IPv4', internal: false } as any];
  const list = privateAddresses({ 'vEthernet (WSL)': ip('172.20.0.1'), docker0: ip('172.17.0.1'), 'VMware Network Adapter VMnet8': ip('192.168.80.1'), 'Wi-Fi': ip('192.168.1.7') });
  assert.equal(list[0].address, '192.168.1.7'); assert.deepEqual(list.map(a => !!a.inside), [false, true, true, true]);
  assert.deepEqual(readPeers(JSON.stringify({ Peer: { k1: { HostName: 'laptop', TailscaleIPs: ['100.70.1.2', 'fd7a::1'], Online: true }, k2: { HostName: 'x', TailscaleIPs: null } } })), [{ address: '100.70.1.2', name: 'laptop', online: true }]);
  assert.deepEqual(readPeers('{"Peer":null}'), []);
});

test('the firewall is judged by what lets Atlas in and what shuts it out, and a path cannot break out of the script', () => {
  assert.equal(judge({ on: 2, in: 2, out: 0 }), 'open'); assert.equal(judge({ on: 0, in: 0, out: 0 }), 'open');
  assert.equal(judge({ on: 4, in: 2, out: 0 }), 'shut'); assert.equal(judge({ on: 6, in: 2, out: 0 }), 'shut'); assert.equal(judge({ on: 2, in: 2, out: 2 }), 'shut');
  for (const s of [lookScript, openScript]) assert.ok(s("C:\\O'Neil\\Atlas.exe", 47800).includes("'C:\\O''Neil\\Atlas.exe'"));
});
