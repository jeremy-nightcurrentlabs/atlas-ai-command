// The sealed line: what two PCs in a pool say to each other is encrypted by Atlas itself, on any network (src/core/sealed.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { makeRig, sealFake, type Rig } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { lineTest, sealedFetch, sealFromCode, sealFromKey, tidyCode } from '../src/core/sealed.ts';

const J = { 'Content-Type': 'application/json' };
async function openDoor(rig: Rig): Promise<string> {
  rig.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
  return (await rig.core.door.set({ mode: 'tailscale', port: await freePort() })).link;
}
const listen = (s: net.Server) => new Promise<number>(r => s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port)));
/** Stands between two PCs like someone on the same Wi-Fi: passes everything on, and keeps a copy of it. */
async function listener(toPort: number) {
  const seen: Buffer[] = []; const open = new Set<net.Socket>();
  const s = net.createServer(a => { const b = net.connect(toPort, '127.0.0.1'); for (const x of [a, b]) { open.add(x); x.on('error', () => {}); x.on('close', () => open.delete(x)); }
    a.on('data', d => { seen.push(d); b.write(d); }); b.on('data', d => { seen.push(d); a.write(d); }); a.on('end', () => b.end()); b.on('end', () => a.end()); });
  const port = await listen(s);
  return { port, all: () => Buffer.concat(seen).toString('latin1'), close: () => { for (const x of open) x.destroy(); s.close(); } };
}

test('someone listening between two PCs sees no code, no key and no words, and a plain request still works for a browser', async () => {
  const code = 'ABCD-EFGH-JKLM-NPQR', key = 'atlas_' + 'k'.repeat(43);
  const got: { url: string; sealed: boolean; auth: string; body: string }[] = [];
  const door = http.createServer((q, r) => { let t = ''; q.on('data', d => { t += d; }); q.on('end', () => { got.push({ url: q.url ?? '', sealed: (q.socket as any).encrypted === true, auth: q.headers.authorization ?? '', body: t }); r.writeHead(200, J); r.end(JSON.stringify({ secret: 'the answer is forty-two' })); }); });
  sealFake(door, code, key);
  const doorPort = await listen(door); const wire = await listener(doorPort);
  try {
    const url = `http://127.0.0.1:${wire.port}/api/chat`;
    const joined = await sealedFetch(url.replace('chat', 'join'), { method: 'POST', headers: J, body: JSON.stringify({ code }), seal: sealFromCode(code.toLowerCase().replace(/-/g, ' ')) });
    assert.equal(joined.status, 200, 'the code may be typed in small letters or with spaces: the secret is the same');
    const r = await sealedFetch(url, { method: 'POST', headers: { ...J, Authorization: 'Bearer ' + key }, body: JSON.stringify({ messages: [{ role: 'user', content: 'my private question' }] }), seal: sealFromKey(key) });
    assert.deepEqual(await r.json(), { secret: 'the answer is forty-two' });
    assert.deepEqual(got.map(g => [g.url, g.sealed]), [['/api/join', true], ['/api/chat', true]]);
    assert.equal(got[1].auth, 'Bearer ' + key); assert.match(got[1].body, /my private question/);
    const all = wire.all();
    assert.ok(all.length > 500, 'something did go over the wire');
    for (const hidden of [code, key, 'Bearer', 'api/chat', 'api/join', 'my private question', 'forty-two', 'HTTP/1.1']) assert.ok(!all.includes(hidden), `"${hidden}" is not readable on the wire`);
    // A person's browser still speaks plain http to the same port.
    const plain = await fetch(`http://127.0.0.1:${doorPort}/page`);
    assert.equal(plain.status, 200); assert.equal(got[2].sealed, false);
  } finally { wire.close(); (door as any).closeAllConnections?.(); door.close(); }
});

test('without the same secret there is no line: a wrong code, a wrong key, and a door that is not what it says', async () => {
  const code = 'ABCD-EFGH-JKLM-NPQR', key = 'atlas_' + 'k'.repeat(43);
  let reached = 0, toldPlain = '';
  const door = http.createServer((_q, r) => { reached++; r.end('{}'); }); sealFake(door, code, key);
  // Someone who answers at the address of the other PC, but holds neither the code nor the key.
  const impostor = http.createServer((_q, r) => { reached++; r.end('{}'); }); sealFake(impostor, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ');
  // And something that is no door at all: it writes down whatever arrives.
  const plain = net.createServer(s => { s.on('data', d => { toldPlain += d.toString('latin1'); s.destroy(); }); s.on('error', () => {}); });
  const [dp, ip, pp] = [await listen(door), await listen(impostor), await listen(plain)];
  const tryIt = (port: number, seal: ReturnType<typeof sealFromKey>) => sealedFetch(`http://127.0.0.1:${port}/api/me`, { headers: { Authorization: 'Bearer ' + key }, seal, signal: AbortSignal.timeout(4000) }).then(r => r.status, e => (e.refused ? 'refused' : 'failed'));
  try {
    assert.equal(await tryIt(dp, sealFromKey(key)), 200);
    assert.equal(await tryIt(dp, sealFromCode('ABCD-EFGH-JKLM-NPQS')), 'refused', 'a wrong code');
    assert.equal(await tryIt(dp, sealFromKey('atlas_' + 'x'.repeat(43))), 'refused', 'a wrong key');
    assert.equal(await tryIt(ip, sealFromKey(key)), 'refused', 'a door that does not hold this PC\'s key');
    assert.notEqual(await tryIt(pp, sealFromKey(key)), 200);
    assert.equal(reached, 1, 'only the real door was ever asked anything');
    assert.ok(toldPlain.length > 0); assert.ok(!toldPlain.includes(key) && !toldPlain.includes('Bearer') && !toldPlain.includes('api/me'), 'nothing was said in plain to what is not a door');
    assert.equal(tidyCode(' abcd efgh-jklm npqr '), code);
  } finally { for (const s of [door, impostor]) { (s as any).closeAllConnections?.(); s.close(); } plain.close(); }
});

test('two real PCs: joining and everything after goes over the sealed line, and a key that was taken away opens nothing', async () => {
  const a = await makeRig(), b = await makeRig();
  const real = globalThis.fetch; const plainTo: string[] = [], sealedTo: string[] = []; let linkB = 'http://none';
  globalThis.fetch = ((u: any, o: any) => { if (String(u).startsWith(linkB)) plainTo.push(String(u)); return real(u, o); }) as typeof fetch;
  lineTest.sent = u => { sealedTo.push(u); };
  try {
    linkB = await openDoor(b); await a.core.pool.set({ on: true });
    // A wrong code: no line comes about, the owner is told in plain words, and the real invitation is still good.
    const inv = b.core.people.invite({ name: 'PC A', pc: true });
    await assert.rejects(a.core.pool.add({ name: 'PC B', link: linkB, code: 'AAAA-AAAA-AAAA-AAAA' }), /That invitation code is not right/);
    assert.equal(b.core.people.invites().length, 1);
    const peer = await a.core.pool.add({ name: 'PC B', link: linkB, code: inv.code.toLowerCase() }) as any;
    assert.equal(peer.reachable, true); assert.ok(peer.brains.length > 0);
    assert.deepEqual(plainTo, [], 'nothing went to the other PC in plain');
    assert.ok(sealedTo.includes(linkB + 'api/join') && sealedTo.includes(linkB + 'api/me'));
    const key = Object.values(JSON.parse(fs.readFileSync(path.join(a.dir, 'pool-keys.json'), 'utf8')))[0] as string;
    const me = await (await sealedFetch(linkB + 'api/me', { headers: { Authorization: 'Bearer ' + key }, seal: sealFromKey(key) })).json() as any;
    assert.equal(me.sealed, true, 'the door knows the line is sealed');
    // The owner of B takes the key away: the line itself no longer comes about.
    b.core.people.revokeKeys(b.core.people.list().find(p => p.pc)!.id);
    await assert.rejects(sealedFetch(linkB + 'api/me', { headers: { Authorization: 'Bearer ' + key }, seal: sealFromKey(key) }), (e: any) => e.refused === true);
    await a.core.pool.checkAll();
    assert.match(a.core.pool.view().peers[0].words, /is not letting this PC in/);
  } finally { globalThis.fetch = real; lineTest.sent = null; await a.close(); await b.close(); }
});

test('only an invitation made for a PC makes a PC: saying so gives no rights, and the daily limit holds', async () => {
  const rig = await makeRig();
  try {
    const link = await openDoor(rig);
    const call = async (p: string, body?: unknown, key?: string) => { const r = await fetch(link + p, { method: body === undefined ? 'GET' : 'POST', headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(body === undefined ? {} : J) }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => null) as any }; };
    const g = rig.core.people.groups()[0]; rig.core.people.updateGroup(g.id, { dailyJobs: 2 });
    const inv = rig.core.people.invite({ name: 'Mallory' });
    // Saying "I am a PC" with an invitation made for a person is turned away, and the invitation stays good.
    const lie = await call('api/join', { code: inv.code, pool: true });
    assert.equal(lie.status, 400); assert.match(lie.body.error, /made for a person, not for a PC/);
    assert.equal(rig.core.people.invites().length, 1); assert.ok(!rig.core.people.list().some(p => p.pc));
    const key = (await call('api/join', { code: inv.code })).body.key as string;
    assert.equal(rig.core.people.list().find(p => p.name === 'Mallory')!.pc, false);
    assert.equal((await call('api/mesh', undefined, key)).status, 403, 'what is for PCs stays closed');
    // The limit: two requests, then no more, also when each is dressed up as a further step of earlier work.
    const ask = (more: Record<string, unknown> = {}) => call('api/chat', { brainId: rig.text2, messages: [{ role: 'user', content: 'hi' }], ...more }, key);
    const first = await ask({ tools: [], chain: 'x' }); assert.equal(first.status, 200);
    assert.equal(first.body.chain, undefined, 'no chain of uncounted steps is handed to a person');
    assert.equal((await ask({ tools: [] })).status, 200);
    for (let i = 0; i < 4; i++) assert.equal((await ask({ tools: [], chain: first.body.chain })).status, 429);
    // The name of this PC is told only to people who were let in.
    assert.deepEqual((await call('api/hello')).body, { app: 'Atlas AI Command', signedIn: false });
    assert.equal((await call('api/hello', undefined, key)).body.rig, rig.core.rigName);
  } finally { await rig.close(); }
});

test('wrong codes are counted for each address, so one guesser cannot keep everyone else from joining', async () => {
  const rig = await makeRig();
  try {
    const inv = rig.core.people.invite({ name: 'Sam' });
    for (let i = 0; i < 5; i++) await assert.rejects(rig.core.people.accept('AAAA-AAAA-AAAA-AAAA', 'x', false, '10.0.0.66'), /not right/);
    await assert.rejects(rig.core.people.accept(inv.code, 'x', false, '10.0.0.66'), /Too many wrong codes/);
    assert.equal((await rig.core.people.accept(inv.code, 'phone', false, '10.0.0.7')).person.name, 'Sam');
  } finally { await rig.close(); }
});
