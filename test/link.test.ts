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
  rig.core.linking.near = () => [];
  rig.core.linking.walls = async () => ({ state: 'open', can: false, command: '' });
  return Object.assign(rig, { A: api(rig), port });
}
/** What one press on "Link another PC" does first: from then on this PC can be asked, for a while. */
const press = async (r: { A: ReturnType<typeof api> }) => { const v = await r.A('/api/link/look', {}); assert.equal(v.status, 200, JSON.stringify(v.body)); return v.body; };
const shut = async (port: number) => { try { await fetch(`${door(port)}/api/link`); return false; } catch { return true; } };
const door = (port: number) => `http://127.0.0.1:${port}`;
const post = async (port: number, what: string, body: unknown) => { const r = await fetch(`${door(port)}/api/link/${what}`, { method: 'POST', headers: J, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
const brief = async (r: { A: ReturnType<typeof api> }) => (await r.A('/api/state')).body.link;

test('the button on both PCs, one Accept, and they are linked both ways: nothing else is asked of the owner', async () => {
  const a = await pc('Desk PC'), b = await pc('Living room');
  try {
    assert.ok(await shut(a.port), 'nothing listens before a press');
    const closed = await b.A('/api/link/ask', { address: `127.0.0.1:${a.port}` });
    assert.equal(closed.status, 502); assert.match(closed.body.error, /A PC is there .* press "Link another PC" there/);
    b.core.linking.near = () => [{ address: '127.0.0.1', port: a.port }];
    // The first press finds nobody, and opens this PC for the question alone.
    const first = await press(a);
    assert.deepEqual([first.found, first.open, first.pool, first.reach, a.core.door.mode(), a.core.door.status().open], [[], true, false, 'pc', 'off', false]);
    assert.match(first.foundWords, /Press "Link another PC" on the other PC/);
    assert.equal((await fetch(door(a.port) + '/')).status, 403, 'no pages'); assert.equal((await fetch(door(a.port) + '/api/hello')).status, 403);
    assert.equal((await fetch(door(a.port) + '/api/join', { method: 'POST', headers: J, body: '{}' })).status, 403);
    const found = (await press(b)).found;
    assert.deepEqual(found.map((f: any) => [f.name, f.state]), [['Desk PC', 'ready']]);

    assert.equal((await b.A('/api/link/ask', { address: found[0].link })).status, 200);
    await until(async () => (await brief(a)).asks.length === 1, 3000, 'the question');
    const q = (await brief(a)).asks[0], out = (await brief(b)).out;
    assert.equal(q.name, 'Living room'); assert.match(q.number, /^\d{3} \d{3}$/); assert.equal(out.number, q.number); assert.equal(out.state, 'waiting');
    await until(async () => (await brief(b)).out.back === 'ok', 3000, 'the way back to be tried');
    assert.deepEqual([a.core.pool.names(), b.core.pool.names(), a.core.people.list().length, a.core.people.invites().length, a.core.pool.on(), b.core.pool.on()], [[], [], 1, 0, false, false], 'nothing is linked or changed by asking');

    assert.equal((await a.A(`/api/link/asks/${q.id}`, { yes: true })).status, 200);
    await until(async () => (await brief(b)).out.state === 'linked', 8000, 'the link');
    assert.match((await brief(b)).out.words, /are linked/);
    assert.deepEqual(b.core.pool.names(), ['Desk PC']); await until(() => a.core.pool.names().includes('Living room'), 5000, 'the link back');
    await until(async () => (await brief(a)).accepted[0]?.state === 'linked' && !!(await brief(a)).accepted[0].peer, 3000, 'the word here that it is done');
    for (const r of [a, b]) {
      const guest = r.core.people.list().find(p => p.pc)!, v = (await r.A('/api/link')).body, st = (await r.A('/api/state')).body;
      assert.equal(r.core.people.group(guest.groupId)!.name, 'My own PCs'); assert.equal(r.core.people.invites().length, 0);
      await until(() => r.core.pool.view().peers[0].reachable, 4000, 'the other PC to answer');
      assert.deepEqual([v.reach, v.pool, v.auto, r.core.door.mode(), st.door.open, st.door.pcs], ['home', true, false, 'off', false, ['127.0.0.1']], 'the door for people stays shut');
      // Only a linked PC gets anything here, and only over its sealed line.
      assert.equal((await fetch(door(r.port) + '/')).status, 403); assert.equal((await fetch(door(r.port) + '/api/me', { headers: { Authorization: 'Bearer atlas_x' } })).status, 403);
      assert.equal((await (await fetch(door(r.port) + '/api/link')).json() as any).asks, false, 'a link made: no more questions');
    }
    const again = await b.A('/api/link/ask', { address: found[0].link });
    assert.equal(again.status, 409); assert.match(again.body.error, /already in your pool/);
    // Neither the secret nor the code is on a screen.
    assert.ok(!/key|code|secret/i.test(JSON.stringify([await brief(a), await brief(b)])));
    // Sharing turned off: the address for linked PCs is shut as well.
    await a.A('/api/pool', { on: false }); await until(() => shut(a.port), 3000, 'the address to close');
    await a.A('/api/pool', { on: true }); await until(async () => !await shut(a.port), 3000, 'the address to open');
    // The last linked PC removed: nothing listens any more.
    (a.core.door as any).admitted.clear();
    a.core.people.remove(a.core.people.list().find(p => p.pc)!.id); await until(() => shut(a.port), 3000, 'the address to close');
  } finally { await a.close(); await b.close(); }
});

test('Undo takes the link away on both PCs, and only what that link made', async () => {
  const a = await pc('Desk PC'), b = await pc('Living room');
  try {
    await press(a); await press(b);
    a.core.people.invite({ name: 'Sam', groupId: 'friends' });
    assert.equal((await b.A('/api/link/undo', {})).status, 409);
    await b.A('/api/link/ask', { address: `127.0.0.1:${a.port}` }); await until(async () => (await brief(a)).asks.length === 1, 3000, 'the question');
    await a.A(`/api/link/asks/${(await brief(a)).asks[0].id}`, { yes: true });
    await until(async () => (await brief(b)).out.state === 'linked' && a.core.pool.names().length === 1, 8000, 'the link');
    const v = await b.A('/api/link/undo', {}); assert.equal(v.status, 200); assert.equal(v.body.out, null);
    await until(() => !a.core.pool.names().length && !a.core.people.list().some(p => p.pc), 3000, 'the other PC to let go');
    assert.deepEqual([b.core.pool.names(), b.core.people.list().length, a.core.people.invites().map(i => i.name)], [[], 1, ['Sam']]);
  } finally { await a.close(); await b.close(); }
});

test('links made the old way, with a code and a door for people, stay after a restart and beside a new link', async () => {
  const a = await pc('Desk PC'), b = await pc('Ubuntu PC'); let a2: typeof a | null = null; const c = await pc('Third PC');
  try {
    for (const r of [a, b]) { r.core.safety.set({ reach: 'home' }); await r.core.pool.set({ on: true }); await r.core.door.set({ mode: 'address', address: '127.0.0.1' }); }
    for (const [x, y] of [[a, b], [b, a]]) { const i = y.core.people.invite({ name: x.core.rigName, pc: true }); assert.equal((await x.A('/api/pool/peers', { name: y.core.rigName, link: `${door(y.port)}/`, code: i.code })).status, 200); }
    await a.close();
    a2 = await pc('Desk PC', { dir: a.dir, port: a.port }); await a2.core.door.apply();
    const good = async (from: typeof a, to: string) => { await from.core.pool.checkAll(); return from.core.pool.view().peers.find(p => p.name === to)!.reachable; };
    assert.ok(await good(a2, 'Ubuntu PC')); assert.ok(await good(b, 'Desk PC'));
    assert.deepEqual([a2.core.door.mode(), a2.core.door.status().open], ['address', true]);
    // Finding shows it as linked, and a third PC links the new way without disturbing it.
    a2.core.linking.near = () => [{ address: '127.0.0.1', port: b.port }];
    assert.deepEqual((await press(a2)).found.map((f: any) => [f.name, f.state]), [['Ubuntu PC', 'linked']]);
    await c.A('/api/link/ask', { address: `127.0.0.1:${a2.port}` }); await until(async () => (await brief(a2!)).asks.length === 1, 3000, 'the question');
    await a2.A(`/api/link/asks/${(await brief(a2)).asks[0].id}`, { yes: true });
    await until(async () => (await brief(c)).out.state === 'linked' && a2!.core.pool.names().length === 2, 8000, 'the link');
    assert.ok(await good(a2, 'Ubuntu PC')); assert.ok(await good(b, 'Desk PC')); assert.ok(await good(c, 'Desk PC'));
    // The door for people closed later: linked PCs keep the way they were given, and a browser gets nothing.
    await a2.core.door.set({ mode: 'off' });
    assert.ok(await good(c, 'Desk PC')); assert.equal((await fetch(door(a2.port) + '/')).status, 403);
  } finally { await (a2 ?? a).close(); await b.close(); await c.close(); }
});

test('no, or stopped: nothing is linked and no invitation is left. Two PCs that ask each other need one yes', async () => {
  const a = await pc('Desk PC'), b = await pc('Living room');
  try {
    await press(b);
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
    // Said yes there, but it never comes for the yes: the invitation that was made is taken back.
    q = await ask(); (a.core.linking as any).out.stop.abort();
    await b.A(`/api/link/asks/${q.id}`, { yes: true });
    assert.equal(b.core.people.invites().length, 1);
    (b.core.linking as any).ins.get(q.id).at -= 6 * 60_000; (b.core.linking as any).tidy();
    assert.equal(b.core.people.invites().length, 0); assert.equal((await brief(b)).accepted.length, 0);
    assert.deepEqual([a.core.pool.names(), b.core.pool.names(), a.core.people.list().length, b.core.people.list().length], [[], [], 1, 1]);
    // With a PIN, looking, asking and saying yes need it. Saying no does not.
    await a.A('/api/link/cancel', {}); q = await ask();
    await b.A('/api/safety/pin', { pin: '4071' });
    assert.equal((await b.A(`/api/link/asks/${q.id}`, { yes: true })).status, 423); assert.equal((await b.A('/api/link/look', {})).status, 423);
    assert.equal((await b.A(`/api/link/asks/${q.id}`, { yes: false })).status, 200);
    await a.A('/api/link/cancel', {});
  } finally { await a.close(); await b.close(); }
  const c = await pc('Third'), d = await pc('Fourth');
  try {
    await press(c); await press(d);
    const both = await Promise.all([c.A('/api/link/ask', { address: `127.0.0.1:${d.port}` }), d.A('/api/link/ask', { address: `127.0.0.1:${c.port}` })]);
    assert.ok(both.some(r => r.status === 200), JSON.stringify(both.map(r => r.body)));
    const asked = (await brief(c)).asks.length ? c : d, other = asked === c ? d : c;
    await until(async () => (await brief(asked)).asks.length === 1, 3000, 'the question');
    await asked.A(`/api/link/asks/${(await brief(asked)).asks[0].id}`, { yes: true });
    await until(async () => (await brief(other)).out?.state === 'linked' && asked.core.pool.names().length === 1, 8000, 'the link');
    assert.deepEqual([c.core.pool.names().length, d.core.pool.names().length, (await brief(c)).asks.length, (await brief(d)).asks.length], [1, 1, 0, 0]);
  } finally { await c.close(); await d.close(); }
});

test('a stranger at the door cannot ask before the owner pressed the button, cannot flood the owner, and cannot change its part afterwards', async () => {
  const b = await pc('Living room');
  try {
    // The door for people is open, but nobody wants to link a PC here: no name, and no questions.
    await b.core.door.set({ mode: 'address', address: '127.0.0.1' });
    assert.deepEqual(await (await fetch(door(b.port) + '/api/link')).json(), { app: 'Atlas AI Command', v: 1, asks: false });
    const mk = (link = 'http://127.0.0.1:9/') => { const pub = crypto.generateKeyPairSync('x25519').publicKey.export({ format: 'der', type: 'spki' }).toString('hex'), nonce = 'ab'.repeat(16), id = crypto.randomBytes(16).toString('hex');
      return { v: 1, id, name: 'Eve <b>', link, pub, nonce, commit: crypto.createHash('sha256').update(JSON.stringify([pub, nonce])).digest('hex') }; };
    assert.equal((await post(b.port, 'ask', mk())).status, 403);
    await press(b);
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
    // Stop being found ends questions that still wait.
    (b.core.linking as any).noes.clear();
    const last = mk(); await post(b.port, 'ask', last); await post(b.port, 'show', last); assert.equal((await brief(b)).asks.length, 1);
    await b.A('/api/link/stop', {}); assert.equal((await brief(b)).asks.length, 0); assert.equal((await post(b.port, 'ask', mk())).status, 403);
    // The ten minutes run out by themselves.
    await b.core.door.set({ mode: 'off' }); await press(b); assert.equal(await shut(b.port), false);
    (b.core.linking as any).until = Date.now() - 1; await b.core.door.apply(); assert.ok(await shut(b.port));
  } finally { await b.close(); }
});

test('somebody in the middle cannot make both screens show the same number', async () => {
  const a = await pc('Desk PC'), b = await pc('Living room'); let mid: any = null;
  try {
    await press(b);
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
    await b.A(`/api/link/asks/${(await brief(b)).asks[0].id}`, { yes: true });
    await until(async () => ['linked', 'failed'].includes((await brief(a)).out.state), 12000, 'the end');
    return (await brief(a)).out;
  };
  try {
    await press(b);
    assert.equal((await link()).state, 'linked');
    await until(() => b.core.pool.names().length === 1, 4000, 'the link back');
    // The other owner removes this PC from the list of people. Asking again puts that right, with no doubles in the pool.
    b.core.people.remove(b.core.people.list().find(p => p.pc)!.id);
    await press(b); const o = await link(); assert.equal(o.state, 'linked', o.words); assert.match(o.words, /are linked/);
    assert.deepEqual([a.core.pool.names().length, b.core.pool.names().length], [1, 1]);
    assert.equal(a.core.people.invites().length, 0);
  } finally { await a.close(); await b.close(); }
});

test('when a PC cannot be reached, the reason and the remedy are said', async () => {
  const a = await pc('Desk PC'); const mute = net.createServer(s => { s.on('error', () => {}); s.end('no'); }); await new Promise<void>(r => mute.listen(0, '127.0.0.1', () => r()));
  try {
    const l = a.core.linking, own = (address: string, kind: any) => [{ address, name: 'x', kind, words: '' }];
    assert.match(await l.why(`${door(await freePort())}/`), /Atlas does not answer on it/);
    assert.match(await l.why(`${door((mute.address() as any).port)}/`), /it is not Atlas/);
    a.core.door.nets = () => own('192.168.0.5', 'home'); l.tail = async () => [];
    assert.match(await l.why('http://100.64.0.9:47800/'), /Tailscale is not running on this PC/);
    a.core.door.nets = () => own('100.64.0.1', 'tailscale');
    assert.match(await l.why('http://100.64.0.9:47800/'), /does not know that PC/);
    l.tail = async () => [{ address: '100.64.0.9', name: 'x', online: false }];
    assert.match(await l.why('http://100.64.0.9:47800/'), /not online/);
    // The sentence is also on the old way of linking, with a code.
    a.core.door.nets = () => own('127.0.0.1', 'home');
    a.core.safety.set({ reach: 'home' }); await a.core.pool.set({ on: true });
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
