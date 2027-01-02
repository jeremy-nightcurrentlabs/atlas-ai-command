// Shared Model Split: a model too big for one card runs on the cards of several PCs. Every "other PC" here is another core on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { makeRig, finished, until, sleep, textCfg, type Rig } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { LOAN, lendProgram, shareOut, wideArgs } from '../src/core/split.ts';
import { sealFromKey, sealedFetch, sealedLine } from '../src/core/sealed.ts';
import { LLAMA_BUILD } from '../src/core/engines/manifest.ts';

const FAST = { beatMs: 100, silentMs: 1500, quietMs: 200, waitMs: 3000 };
const hi = [{ role: 'user' as const, content: 'hello' }];
const api = (rig: Rig) => async (p: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
  const r = await fetch(rig.core.url + p, { method, headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const guest = (rig: Rig) => rig.core.people.list().find(p => p.pc)!.id;
/** "from" joins "to". Gives the key it got. */
async function link(from: Rig, to: Rig, name: string): Promise<{ key: string; url: string; id: string }> {
  to.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
  if (!to.core.door.status().open) await to.core.door.set({ mode: 'tailscale', port: await freePort() });
  await from.core.pool.set({ on: true });
  const url = to.core.door.status().link;
  const p: any = await from.core.pool.add({ name, link: url, code: to.core.people.invite({ name: 'Study PC', pc: true }).code });
  return { id: p.id, url, key: JSON.parse(fs.readFileSync(path.join(from.dir, 'pool-keys.json'), 'utf8'))[p.id] };
}
/** A model that needs 12 GB: more than the 8 GB card of any one PC here. */
const giant = (rig: Rig, extra: string[] = []) => rig.core.brains.add({ name: 'Giant', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '10', '--words', '30', ...extra]), vramEstimateMb: 12_000 } }).row.id;
/** Two linked PCs, with both owners' yes. */
async function pair(words: string[] = []) {
  const a = await makeRig({ split: FAST }), b = await makeRig({ split: FAST });
  const l = await link(a, b, 'Sam\'s PC');
  await b.core.split.setLend({ id: guest(b), on: true }); a.core.split.set({ use: true });
  await a.core.pool.checkAll();
  return { a, b, l, big: giant(a, words), close: async () => { await a.close(); await b.close(); } };
}

/** Greets the lending program over a line, the way the real engine does (see split-guard.ts). */
const HELLO = Buffer.concat([Buffer.from([14, 24]), Buffer.alloc(7), Buffer.alloc(24, 9)]);
async function greet(s: NodeJS.ReadWriteStream) { s.write(HELLO); let got = Buffer.alloc(0); while (got.length < 36) got = Buffer.concat([got, await new Promise<Buffer>(ok => s.once('data', ok))]); assert.equal(got[8], 12); assert.ok(got.subarray(12).every(x => x === 0), 'nothing that leads past the guard'); }

test('who holds how much: this PC first, as few others as possible, and room kept on every card', () => {
  const two = shareOut(18_000, 15_000, [{ id: 'small', freeMb: 3000 }, { id: 'big', freeMb: 7500 }])!;
  assert.equal(two.here, 13_800); assert.deepEqual(two.from.map(f => f.id), ['big']);
  assert.ok(two.here + two.from[0].takeMb >= 18_000 && two.from[0].askMb <= 7500 && two.from[0].askMb > two.from[0].takeMb);
  assert.deepEqual(shareOut(22_000, 15_000, [{ id: 'small', freeMb: 4000 }, { id: 'big', freeMb: 7500 }])!.from.map(f => f.id), ['big', 'small']);
  assert.equal(shareOut(40_000, 15_000, [{ id: 'big', freeMb: 7500 }]), null);
  assert.equal(shareOut(18_000, 15_000, [{ id: 'crumbs', freeMb: 900 }]), null);
  const w = { at: ['127.0.0.1:1', '127.0.0.1:2'], take: [4000, 2000, 13_800], device: 'CUDA0' };
  assert.deepEqual(wideArgs({ step: 0, ...w }), ['--rpc', '127.0.0.1:1,127.0.0.1:2', '--device', 'RPC0,RPC1,CUDA0', '-ngl', '999', '--fit', 'off', '--tensor-split', '4000,2000,13800']);
  assert.ok(wideArgs({ step: 1, ...w }).join(' ').endsWith('--fit on --fit-target 1024'));
  assert.equal(lendProgram({ backend: 'cpu', exe: '/x/llama-server' }, '/x'), null, 'a processor is never lent');
});

test('off until both owners say yes; then a model too big for one card answers, and the card goes back', async () => {
  const a = await makeRig({ split: FAST }), b = await makeRig({ split: FAST }); const A = api(a), B = api(b);
  try {
    await link(a, b, 'Sam\'s PC'); const big = giant(a);
    const ask = async () => finished(a.core, a.core.jobs.submitText({ brainId: big, messages: hi }).id);
    let j = await ask(); assert.equal(j.result, 'failed'); assert.match(j.detail, /needs about 12,000 MB/);
    // Only this side said yes.
    assert.equal((await A('/api/split', { use: true })).body.use, true);
    j = await ask(); assert.equal(j.result, 'failed'); assert.match(j.detail, /more than this PC and the PCs/);
    assert.match((await A('/api/split')).body.others[0].words, /does not lend its graphics card/);
    // Both did.
    const v = (await B('/api/split/lend', { id: guest(b), on: true })).body; assert.equal(v.guests[0].on, true);
    j = await ask(); assert.equal(j.result, 'ok', j.detail); assert.equal(j.partial.trim().split(/\s+/).length, 30);
    const lent = (await B('/api/split')).body.lent; assert.equal(lent.name, 'Study PC'); assert.ok(lent.mb > 4000 && lent.mb < 8000);
    assert.ok(b.core.governor.snapshot().loaded.some(l => l.brainId === LOAN)); assert.deepEqual((await A('/api/split')).body.using, ['Sam\'s PC']);
    // A model that fits here stays here.
    assert.equal(a.core.split.bigger(a.core.brains.get(a.text)!), null);
    await a.core.governor.unload(big, 'test');
    await until(() => !b.core.split.lent() && b.gpu.used() === 0, 3000, 'the card to go back');
    assert.equal(b.core.store.get<{ n: number }>('SELECT COUNT(*) AS n FROM measured WHERE brain_id = ?', LOAN)!.n, 0);
    // The PIN guards both choices, and odd values are refused.
    assert.equal((await A('/api/split', { use: 'yes' })).status, 400); assert.equal((await B('/api/split/lend', { id: 'owner', on: true })).status, 404);
    await A('/api/safety/pin', { pin: '4071' }); assert.equal((await A('/api/split', { use: false })).status, 423);
    await B('/api/safety/pin', { pin: '4071' }); assert.equal((await B('/api/split/lend', { id: guest(b), on: false })).status, 423);
    assert.equal((await B('/api/split/back', {})).status, 200, 'taking the card back needs no PIN');
  } finally { await a.close(); await b.close(); }
});

test('three PCs together, and what a PC sends goes no further than one hop', async () => {
  const a = await makeRig({ split: FAST }), b = await makeRig({ split: FAST }), c = await makeRig({ split: FAST }), d = await makeRig();
  try {
    await link(a, b, 'B'); await link(a, c, 'C');
    for (const r of [b, c]) await r.core.split.setLend({ id: guest(r), on: true });
    a.core.split.set({ use: true });
    const big = a.core.brains.add({ name: 'Giant', kind: 'builtin-text', config: { ...textCfg(5000), vramEstimateMb: 17_000 } }).row.id;
    const j = await finished(a.core, a.core.jobs.submitText({ brainId: big, messages: hi }).id); assert.equal(j.result, 'ok', j.detail);
    assert.ok(b.core.split.lent() && c.core.split.lent());
    // Another PC is a guest of this one: it may not use a model that needs the cards of others.
    await link(d, a, 'A'); const pc = guest(a);
    assert.equal(a.core.people.mayUse(pc, a.core.brains.get(big)!), false); assert.equal(a.core.people.mayUse(pc, a.core.brains.get(a.text)!), true);
  } finally { for (const r of [a, b, c, d]) await r.close(); }
});

test('the other PC pauses in the middle of an answer: the answer fails in plain words, nothing hangs, and it works again after', async () => {
  const { a, b, big, close } = await pair(['--words', '400']);
  try {
    const id = a.core.jobs.submitText({ brainId: big, messages: hi }).id;
    await until(() => (a.core.jobs.get(id)?.partial?.length ?? 0) > 10, 8000, 'the first words');
    await b.core.ownerSwitch.pause();
    const j = await finished(a.core, id, 10_000); assert.equal(j.result, 'failed'); assert.match(j.detail, /graphics memory|graphics card/);
    await until(() => !b.core.split.lent(), 3000, 'the loan to end'); assert.equal(b.gpu.used(), 0);
    assert.equal(a.core.split.view().using.length, 0);
    await b.core.ownerSwitch.resume();
    const again = a.core.jobs.submitText({ brainId: big, messages: hi }).id;
    await until(() => (a.core.jobs.get(again)?.partial?.length ?? 0) > 10, 8000, 'words again'); a.core.jobs.stopJob(again);
  } finally { await close(); }
});

test('the owner of the lent card comes first: at the next quiet moment it goes back by itself, or at once by hand', async () => {
  const { a, b, big, close } = await pair();
  try {
    const run = async () => { const j = await finished(a.core, a.core.jobs.submitText({ brainId: big, messages: hi }).id); assert.equal(j.result, 'ok', j.detail); };
    await run(); assert.ok(b.core.split.lent());
    const own = await finished(b.core, b.core.jobs.submitText({ brainId: b.text, messages: hi }).id, 10_000);
    assert.equal(own.result, 'ok', own.detail); assert.equal(b.core.split.lent(), false);
    await until(() => a.core.split.view().using.length === 0, 4000, 'this side to notice');
    await b.core.governor.unload(b.text, 'test'); await run(); assert.ok(b.core.split.lent());
    assert.equal((await api(b)('/api/split/back', {})).body.lent, null); assert.equal(b.gpu.used(), 0);
  } finally { await close(); }
});

test('a PC that goes silent, is removed, or loses the yes gets no more of the card', async () => {
  const { b, l, close } = await pair(); const who = guest(b);
  const post = (what: string, body: unknown) => sealedFetch(l.url + 'api/split/' + what, { method: 'POST', seal: sealFromKey(l.key), headers: { Authorization: 'Bearer ' + l.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() as any }));
  const borrow = () => post('borrow', { mb: 3000, build: LLAMA_BUILD });
  const open = (loan: string) => sealedLine(l.url + 'api/split/line', { kind: 'atlas-split', seal: sealFromKey(l.key), headers: { Authorization: 'Bearer ' + l.key, 'X-Atlas-Loan': loan } });
  try {
    // Asked wrongly.
    assert.equal((await post('borrow', { mb: 3000, build: 'b1' })).status, 409); assert.equal((await post('borrow', { mb: 10, build: LLAMA_BUILD })).status, 400); assert.equal((await post('borrow', { mb: 9000, build: LLAMA_BUILD })).status, 409);
    await assert.rejects(open('0'.repeat(24)), /refused/);
    // A line works, and only for the loan it belongs to.
    let r = await borrow(); assert.equal(r.status, 200);
    await greet(await open(r.body.id).then(x => x.on('error', () => {})));
    await assert.rejects(open('0'.repeat(24)), /refused/);
    // A message that does not add up cuts the line, ends the loan, and the owner reads why. After that the card can be lent again.
    const bad = await open(r.body.id); bad.on('error', () => {}); await greet(bad);
    const cut = new Promise(ok => bad.once('close', ok)); bad.write(Buffer.concat([Buffer.from([20, 80]), Buffer.alloc(87)])); await cut;
    await until(() => /does not add up/.test(JSON.stringify(b.core.split.view())), 3000, 'the owner to read why'); assert.equal(b.core.split.lent(), false);
    r = await borrow(); assert.equal(r.status, 200); const s = await open(r.body.id); await greet(s);
    // Silence ends it, on the line too.
    await new Promise(ok => { s.once('close', ok); s.on('error', () => {}); }); assert.equal(b.core.split.lent(), false); assert.deepEqual((await post('beat', { id: r.body.id })).body, { ok: false });
    r = await borrow(); assert.equal(r.status, 200); await b.core.split.setLend({ id: who, on: false });
    assert.equal(b.core.split.lent(), false); assert.equal((await borrow()).status, 403); await assert.rejects(open(r.body.id), /refused/);
    await b.core.split.setLend({ id: who, on: true }); r = await borrow(); assert.equal(r.status, 200);
    b.core.people.remove(who); await until(() => !b.core.split.lent(), 2000, 'the loan to end');
  } finally { await close(); }
});

test('a first start that takes longer than the wait for the card is waited for', async () => {
  const a = await makeRig({ split: FAST }), b = await makeRig({ split: { ...FAST, waitMs: 300, lateMs: 1200 } });
  try {
    const l = await link(a, b, 'B'); await b.core.split.setLend({ id: guest(b), on: true });
    const r = await sealedFetch(l.url + 'api/split/borrow', { method: 'POST', seal: sealFromKey(l.key), headers: { Authorization: 'Bearer ' + l.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ mb: 3000, build: LLAMA_BUILD }) });
    assert.equal(r.status, 200); assert.ok(b.core.split.lent());
  } finally { await a.close(); await b.close(); }
});

test('the card is lent only over a sealed line, and the lending program answers on this PC alone', async () => {
  const { b, l, close } = await pair(); const u = new URL(l.url), auth = { Authorization: 'Bearer ' + l.key, 'Content-Type': 'application/json' };
  try {
    const plain = await fetch(l.url + 'api/split/borrow', { method: 'POST', headers: auth, body: JSON.stringify({ mb: 3000, build: LLAMA_BUILD }) }); assert.equal(plain.status, 403);
    assert.equal(((await (await fetch(l.url + 'api/me', { headers: auth })).json()) as any).split, undefined);
    const status = await new Promise(ok => { const q = http.request({ host: u.hostname, port: u.port, path: '/api/split/line', headers: { ...auth, Connection: 'Upgrade', Upgrade: 'atlas-split', 'X-Atlas-Loan': 'x' } }); q.on('upgrade', () => ok('open')); q.on('response', r => { r.resume(); ok(r.statusCode); }); q.on('error', ok); q.end(); });
    assert.equal(status, 403);
    // Another kind of upgrade is not taken either, and the door goes on answering.
    const s = net.connect(Number(u.port), u.hostname); s.write(`GET / HTTP/1.1\r\nHost: ${u.host}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
    assert.match(String(await new Promise(ok => s.once('data', ok))), /^HTTP\/1.1 403/); s.destroy();
    assert.equal((await fetch(l.url)).status, 200);
    const p = lendProgram.toString(); assert.match(p, /'-H', '127\.0\.0\.1'/); assert.equal(typeof b.core.parts.terminal.careful.lowProgram, 'function', 'what core.ts makes the box with');
  } finally { await close(); }
});

test('a line for the card works on an address for linked PCs only, never on one that only listens for link questions, and ends when its address closes', async () => {
  const { b, l, close } = await pair(); const head = { Authorization: 'Bearer ' + l.key };
  try {
    const r = await sealedFetch(l.url + 'api/split/borrow', { method: 'POST', seal: sealFromKey(l.key), headers: { ...head, 'Content-Type': 'application/json' }, body: JSON.stringify({ mb: 3000, build: LLAMA_BUILD }) }); assert.equal(r.status, 200);
    const { id } = await r.json() as any, open = () => sealedLine(l.url + 'api/split/line', { kind: 'atlas-split', seal: sealFromKey(l.key), headers: { ...head, 'X-Atlas-Loan': id } });
    const at = [...(b.core.door as any).openings.values()][0];
    at.level = 'ear'; await assert.rejects(open());
    at.level = 'pcs'; const s = await open(); s.on('error', () => {}); await greet(s);
    const beat = setInterval(() => b.core.split.beat(guest(b), id), 100);   // so that only the closed address can end it
    try { const gone = new Promise(ok => s.once('close', () => ok('closed'))); await (b.core.door as any).close(at); assert.equal(await Promise.race([gone, sleep(1000)]), 'closed'); assert.equal(b.core.split.lent(), true); } finally { clearInterval(beat); }
  } finally { await close(); }
});

test('turning the pool or the split off lets the other card go at once', async () => {
  const { a, b, big, close } = await pair();
  try {
    for (const off of [async () => { a.core.split.set({ use: false }); }, async () => { await a.core.pool.set({ on: false }); }]) {
      a.core.split.set({ use: true }); await a.core.pool.set({ on: true }); await sleep(50);
      const j = await finished(a.core, a.core.jobs.submitText({ brainId: big, messages: hi }).id); assert.equal(j.result, 'ok', j.detail);
      await off(); assert.equal(a.core.split.view().using.length, 0); await until(() => !b.core.split.lent(), 4000, 'the loan to end');
    }
  } finally { await close(); }
});

test('the owner picks which PCs run a big model: one, several, or all of them', async () => {
  const a = await makeRig({ split: FAST }), b = await makeRig({ split: FAST }), c = await makeRig({ split: FAST }); const A = api(a);
  try {
    const B = (await link(a, b, 'B')).id, C = (await link(a, c, 'C')).id;
    for (const r of [b, c]) await r.core.split.setLend({ id: guest(r), on: true });
    const on = () => a.core.split.view().others.filter(o => o.on).map(o => o.name), big = giant(a);
    const ask = async (id = big) => finished(a.core, a.core.jobs.submitText({ brainId: id, messages: hi }).id);
    assert.deepEqual(on(), [], 'off at first'); assert.deepEqual(a.core.split.view().models.map(m => m.name), ['Giant'], 'and it says what would need it');
    a.core.split.set({ use: true }); await a.core.pool.checkAll(); assert.deepEqual(on(), ['B', 'C']); const all = a.core.split.extraMb();
    // What they can run together goes by idle cards. Only a start goes by what is free.
    const calm = a.core.split.view(), now = a.core.split.extraMb(true); for (const r of [a, b, c]) { r.gpu.externalMb = 7800; await r.core.governor.measure(); } await a.core.pool.checkAll();
    assert.deepEqual(a.core.split.view().others.map(o => o.state), ['busy', 'busy']); assert.ok(a.core.split.view().togetherMb > 18_000 && calm.togetherMb >= a.core.split.view().togetherMb); assert.ok(a.core.split.extraMb() > 10_000 && now > 0); assert.equal(a.core.split.extraMb(true), 0);
    for (const r of [a, b, c]) { r.gpu.externalMb = 0; await r.core.governor.measure(); } await a.core.pool.checkAll(); assert.equal(a.core.split.extraMb(), all);
    // One of them: only that one is asked, and only its room counts.
    assert.equal((await A('/api/split', { use: true, pcs: [C] })).status, 200); assert.deepEqual(on(), ['C']); assert.ok(a.core.split.extraMb() < all);
    let j = await ask(); assert.equal(j.result, 'ok', j.detail); assert.ok(c.core.split.lent() && !b.core.split.lent());
    const huge = a.core.brains.add({ name: 'Huge', kind: 'builtin-text', config: { ...textCfg(5000), vramEstimateMb: 17_000 } }).row.id;
    j = await ask(huge); assert.equal(j.result, 'failed'); assert.match(j.detail, /B is not picked for big models/);
    // Taken off the list while it helps: its card goes back at once.
    j = await ask(); assert.equal(j.result, 'ok', j.detail); await A('/api/split', { use: true, pcs: [B] });
    await until(() => !c.core.split.lent(), 4000, 'the card of C to go back');
    // Both by name, and all again.
    await A('/api/split', { use: true, pcs: [B, C] }); j = await ask(huge); assert.equal(j.result, 'ok', j.detail); assert.ok(b.core.split.lent() && c.core.split.lent());
    assert.equal((await A('/api/split', { use: true, pcs: null })).body.others.every((o: any) => o.on), true);
    for (const pcs of [[], ['nobody'], 'all', [7]]) assert.equal((await A('/api/split', { use: true, pcs })).status, 400);
  } finally { for (const r of [a, b, c]) await r.close(); }
});
