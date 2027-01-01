// The mesh: PCs that tell each other their news as it happens, and requests that Atlas places by itself.
// Every "other PC" here is another whole core on 127.0.0.1, with a pretend card and stand-in engines.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { makeRig, finished, until, textCfg, sleep, words, sealFake, type Rig } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { sizeUp } from '../src/core/mesh/tasks.ts';
import { familyOf, paramsOf, Scores, startMark } from '../src/core/mesh/scores.ts';
import { choose, type Option } from '../src/core/mesh/router.ts';
import { Frames, Listener, meshCard, readCard, TIMING, type Card } from '../src/core/mesh/pulse.ts';

const FAST = { beatMs: 200, lateMs: 700, lostMs: 1200, gatherMs: 30, retryMs: 100, retryMaxMs: 400, olderMs: 500 };
const hi = [{ role: 'user' as const, content: 'hello there' }];
const code = [{ role: 'user' as const, content: 'Fix this function:\n```js\nfunction add(a, b) { return a - b }\n```' }];
const long = [{ role: 'user' as const, content: 'Write an essay about rivers and explain step by step how they form, with examples from three countries.' }];
const rig = (o: Parameters<typeof makeRig>[0] = {}) => makeRig({ mesh: FAST, ...o });
/** Leaves a rig with only the brains named here. file: what the model is; delay: ms for each word. */
function only(r: Rig, ...models: { name: string; file: string; delay?: number; words?: number; vram?: number }[]) {
  for (const b of r.core.brains.list()) if (!b.pool) r.core.brains.remove(b.row.id);
  return models.map(m => r.core.brains.add({ name: m.name, kind: 'builtin-text', config: { ...textCfg(m.vram ?? 1000, ['--delay', String(m.delay ?? 10), '--words', String(m.words ?? 20)]), modelPath: `D:/models/${m.file}.gguf` } }).row.id);
}
async function openDoor(r: Rig): Promise<string> {
  r.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
  return (await r.core.door.set({ mode: 'tailscale', port: await freePort() })).link;
}
async function join(from: Rig, to: Rig, name: string, invite: Record<string, unknown> = {}) {
  const link = to.core.door.status().link || await openDoor(to);
  const inv = to.core.people.invite({ name: 'A PC', pc: true, ...invite });
  if (!from.core.pool.on()) await from.core.pool.set({ on: true, auto: true });
  const p = await from.core.pool.add({ name, link, code: inv.code });
  await until(() => from.core.mesh.speaks(p.id), 5000, 'the line to open');
  return p.id;
}
const ask = (r: Rig, messages: any = hi, o: Record<string, unknown> = {}) => r.core.jobs.submitText({ brainId: 'auto', messages, ...o });
const node = (r: Rig, id: string) => r.core.mesh.view().nodes.find(n => n.key === id)!;
const api = (r: Rig) => async (p: string, body?: unknown) => {
  const x = await fetch(r.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + r.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: x.status, body: await x.json().catch(() => null) as any };
};
const door = (r: Rig, key: string) => async (p: string, body?: unknown) => {
  const x = await fetch(r.core.door.status().link.replace(/\/$/, '') + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: x.status, body: await x.json().catch(() => null) as any };
};
const closeAll = async (...rigs: Rig[]) => { for (const r of rigs) await r.close().catch(() => {}); };

// ---------- the parts on their own

test('the kind of a request is worked out from its words, in a moment', () => {
  const kind = (t: string) => sizeUp([{ role: 'user', content: t }]).task;
  assert.equal(kind(code[0].content), 'coding');
  assert.equal(kind('Translate this to Spanish: good morning'), 'translate');
  assert.equal(kind('Tell me a story'), 'writing');
  assert.equal(kind('What is the capital of France?'), 'quick');
  const t0 = Date.now(); sizeUp([{ role: 'user', content: 'a '.repeat(750_000) }]); assert.ok(Date.now() - t0 < 1000);
});

test('one model is one model whatever file it came in, and starts with a mark that fits it', () => {
  assert.equal(familyOf('qwen3:8b-q8_0'), familyOf('Qwen3-8B-Q4_K_M.gguf'));
  assert.equal(paramsOf('qwen3-8b'), 8);
  assert.ok(startMark('big-70b', 'chat') > startMark('small-3b', 'chat'));
  assert.ok(startMark('qwen2.5-coder-7b', 'coding') > startMark('llama-7b', 'coding'));
  assert.equal(startMark('qwen3-8b', 'chat', 'qwen3-8b-q8_0'), startMark('qwen3-8b', 'chat', ''), 'the 3 in a name is not hard compression');
  assert.ok(startMark('x-8b', 'chat', 'x-8b-q2_k') < startMark('x-8b', 'chat', 'x-8b-q8_0'));
});

test('the choice weighs quality, waiting, load, trust and the owner\'s wish', () => {
  const o = (x: Partial<Option>): Option => ({ brainId: x.node ?? 'me', node: 'me', where: 'this PC', model: 'M', family: 'm', quality: 0.6, waitMs: 0, loadMs: 0, runMs: 5000, busy: 0, slow: 1, trust: 1, sticky: false, ...x });
  const s = sizeUp(hi); const pick = (list: Option[], mode: any = 'balanced') => choose(list, s, mode)!.best.node;
  assert.equal(pick([o({}), o({ node: 'b' })]), 'me', 'equal: stay');
  assert.equal(pick([o({ waitMs: 60_000 }), o({ node: 'b' })]), 'b', 'a queue here: the free twin');
  assert.equal(pick([o({ busy: 0.9 }), o({ node: 'b', busy: 0 })]), 'b', 'the one that worked less');
  assert.equal(pick([o({ node: 'b', trust: 0.3 }), o({ node: 'c' })]), 'c', 'the one that finishes what it starts');
  assert.equal(pick([o({ quality: 0.8, waitMs: 40_000 }), o({ node: 'b', quality: 0.6 })], 'best'), 'me');
  assert.equal(pick([o({ quality: 0.8, waitMs: 40_000 }), o({ node: 'b', quality: 0.6 })], 'fastest'), 'b');
  assert.equal(choose([], s, 'balanced'), null);
});

test('votes move the mark, stars count most, and one other PC can only do so much', async () => {
  const r = await rig();
  try {
    const s: Scores = r.core.mesh.scores; const at = () => s.mark('m-8b', 'chat');
    const start = at();
    const run = (id: string, userId = 'owner', ok = true) => s.record({ jobId: id, userId, task: 'chat', family: 'm-8b', brainId: 'x', node: '', tokensIn: 5, tokensOut: 50, runMs: 1000, ok });
    for (let i = 0; i < 5; i++) { run('j' + i); s.vote('j' + i, 'owner', false); }
    const low = at(); assert.ok(low < start - 0.1);
    assert.equal(s.vote('j0', 'owner', null), null); assert.ok(at() > low);
    assert.throws(() => s.vote('j1', 'someone-else', true), /can no longer be voted on/);
    assert.throws(() => s.vote('nothing', 'owner', true), /can no longer be voted on/);
    assert.throws(() => s.vote('j1', 'owner', 'yes'), /Thumbs/);
    run('bad', 'owner', false); assert.throws(() => s.vote('bad', 'owner', true), /finished/);
    s.setStars('m-8b', 'chat', 5); assert.ok(at() > 0.7); s.setStars('m-8b', 'chat', null);
    const before = s.mark('other-8b', 'chat');
    s.heard('p', [{ family: 'other-8b', task: 'chat', up: 0, down: 100_000 }]);
    const after = s.mark('other-8b', 'chat'); assert.ok(after < before && after > before - 0.2, `${before} ${after}`);
    s.heard('p', null); assert.equal(s.mark('other-8b', 'chat'), before);
    assert.equal(s.speed('x'), 50);
    s.forget(); assert.equal(s.runs('m-8b', 'chat'), 0); assert.equal(s.tallies()[0].down, 4);
    assert.equal(r.core.store.get<any>("SELECT COUNT(*) AS n FROM mesh_votes WHERE user_id <> ''")!.n, 0);
  } finally { await r.close(); }
});

test('what another PC says is cut to size, and nonsense is left out', () => {
  const good = { hello: { v: 1, node: 'a'.repeat(16) }, state: { switch: 'open', taking: true }, load: { waitMs: 5, waiting: 1, running: 1, busy: 0.5, gpu: null } };
  assert.equal(readCard(null, null), null); assert.equal(readCard(null, { hello: good.hello }), null); assert.equal(readCard(null, { ...good, state: { switch: 'root' } }), null);
  const c = readCard(null, { ...good, load: { waitMs: -5, waiting: 1e99, running: NaN, busy: 7, gpu: { name: '<b>x</b>', totalMb: 'a' } },
    models: [{ id: '../x', name: 'a' }, { id: 'ok', name: '<img onerror=1>\u202e' + 'n'.repeat(500), ctx: 1, tps: 1e9 }, 5, null], work: Array(900).fill({ task: 'chat', state: 'x', leftMs: 'a' }), votes: [{ family: '__proto__ ', task: 'chat' }], links: ['x', 5], evil: 1, __proto__: { a: 1 } })!;
  assert.equal(c.load.waitMs, 0); assert.equal(c.load.busy, 1); assert.equal(c.load.running, 0); assert.equal(c.load.waiting, 100_000);
  assert.equal(c.models.length, 1); assert.ok(!/[<>\u202e]/.test(c.models[0].name) && c.models[0].name.length <= 60); assert.equal(c.models[0].tps, 2000);
  assert.equal(c.work.length, 60); assert.deepEqual([c.votes, c.links, (c as any).evil], [[], [], undefined]);
  assert.equal(readCard(c, { hello: { v: 1, node: 'b'.repeat(16) } })!.hello.node, 'a'.repeat(16), 'who a PC is does not change');
  const f = new Frames(100); assert.throws(() => f.push(Buffer.from('x'.repeat(200))), /too much/);
  const g = new Frames(); assert.deepEqual([...g.push(Buffer.from('event: beat\nda')), ...g.push(Buffer.from('ta: {"seq":1}\n\ndata: {bad\n'))], [{ event: 'beat', data: { seq: 1 } }]);
});

test('the name of any maker\'s card is told whole and shown short', async () => {
  // The screen's own file, with a stand-in for the few things it asks a browser for when it is read.
  const g0 = globalThis as any, had = g0.window; g0.window ??= { matchMedia: () => ({ matches: true, addEventListener() {} }) }; g0.matchMedia ??= g0.window.matchMedia;
  const { shortCard } = await import('../src/ui/mesh-map.js').finally(() => { if (!had) delete g0.window; }) as { shortCard: (g: unknown) => string };
  const short = (name: string, more = {}) => shortCard({ name, ...more });
  for (const [name, want] of [['NVIDIA GeForce RTX 4090', 'RTX 4090'], ['NVIDIA RTX A6000', 'RTX A6000'], ['Tesla P40', 'Tesla P40'], ['AMD Radeon RX 7900 XTX', 'RX 7900 XTX'], ['AMD Radeon Pro W7800', 'Radeon Pro W7800'], ['Intel(R) Arc(TM) A770 Graphics', 'Arc A770'],
    ['Intel(R) UHD Graphics 770', 'UHD 770'], ['Intel Arc B580', 'Arc B580'], ['Moore Threads MTT S80', 'Moore Threads MTT S80'], ['AMD graphics card', 'AMD graphics card'], ['Intel(R) Graphics', 'Intel Graphics']]) assert.equal(short(name), want);
  const g = { kind: 'amd', name: 'AMD Radeon Graphics (built in, memory shared with the system)', builtIn: true, totalMb: 8000, freeMb: 5000, usedMb: 3000, exact: false, at: 1 } as const;
  assert.deepEqual(meshCard(g, 512), { name: 'AMD Radeon Graphics (built in)', builtIn: true, totalMb: 8000, freeMb: 5120 });
  assert.equal(shortCard(meshCard(g)), 'Radeon, built in');
  const long = meshCard({ ...g, name: 'AMD Ryzen AI Max+ PRO 395 with Radeon 8060S Graphics of a very long name' })!.name;
  assert.ok(long.length <= 60 && /\w \(built in\)$/.test(long), long);
  assert.equal(meshCard({ ...g, kind: 'system' }), null);
  assert.deepEqual(readCard(null, { hello: { v: 1, node: 'a'.repeat(16) }, state: { switch: 'open', taking: true }, load: { gpu: meshCard(g) }, models: [] })?.load.gpu, meshCard(g));
});

test('a line that goes silent, floods or lies is dropped, and opened again', async () => {
  let mode = 'silent', opened = 0;
  const card = { hello: { v: 1, node: 'a'.repeat(16) }, state: { switch: 'open', taking: true }, load: { waitMs: 0, waiting: 0, running: 0, busy: 0, gpu: null } };
  const srv = http.createServer((_q, s) => { opened++; s.writeHead(mode === 'old' ? 404 : 200); if (mode === 'old') return void s.end(); if (mode === 'flood') return void s.write('x'.repeat(400_000)); if (mode === 'good') s.write(`event: card\ndata: ${JSON.stringify(card)}\n\n`); else s.flushHeaders(); });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const l = new Listener(signal => fetch(url, { signal }), () => {}, { ...TIMING, ...FAST, lateMs: 150, lostMs: 300 }); const w = setInterval(() => l.watch(), 30);
  try {
    await until(() => opened >= 2, 4000, 'a silent line to be given up'); assert.equal(l.now.state, 'lost');
    mode = 'flood'; const n = opened; await until(() => opened >= n + 2, 4000, 'a flood to be given up'); assert.equal(l.now.card, null);
    mode = 'good'; await until(() => l.now.state === 'live', 4000, 'a good card');
    await until(() => l.now.state === 'lost', 4000, 'silence after the card'); assert.equal(l.now.card, null, 'old news is not kept');
    mode = 'old'; await until(() => l.now.state === 'older', 4000, 'an older Atlas');
  } finally { clearInterval(w); l.stop(); srv.closeAllConnections(); srv.close(); }
});

test('what a stranger sends cannot freeze Atlas: blanks, dots and half patterns are sized up in no time', () => {
  for (const s of ['\n', ' ', '1 ', 'in english ', 'a  ', '- ', '<', 'write ', '\n \n1'])
    for (const tail of ['x', '']) { const t0 = performance.now(); sizeUp([{ role: 'user', content: 'in english' + s.repeat(100_000 / s.length) + tail }]); const ms = performance.now() - t0; assert.ok(ms < 300, JSON.stringify(s) + ' took ' + ms); }
});

test('a PC that floods with news, or opens and closes its line over and over, is hung up on and tried less and less', async () => {
  const card = JSON.stringify({ hello: { v: 1, node: 'a'.repeat(16) }, state: { switch: 'open', taking: true }, load: { waitMs: 0, waiting: 0, running: 0, busy: 0, gpu: null } });
  let mode = 'flap', opened = 0, news = 0;
  const srv = http.createServer((_q, s) => { opened++; s.writeHead(200); s.write(`event: card\ndata: ${card}\n\n`); if (mode === 'flap') s.end(); else { const t = setInterval(() => s.write((mode === 'noise' ? ': x\n' : 'event: part\ndata: {}\n\n').repeat(mode === 'noise' ? 20_000 : 50)), 5); s.on('close', () => clearInterval(t)); } });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  const l = new Listener(signal => fetch(url, { signal }), (_h, w) => { if (w === 'card') news++; if (w === 'state') l?.hurry(); }, { ...TIMING, retryMs: 100 });
  try {
    await sleep(1500); assert.ok(opened >= 2 && opened <= 8, 'opened ' + opened + ' times');
    mode = 'noise'; opened = 0; const t0 = process.cpuUsage(); await sleep(2000); assert.ok(opened <= 4, 'noise: opened ' + opened); assert.ok(process.cpuUsage(t0).user < 1_600_000);
    // The line that is still open from before floods as well, and is not among the opened ones.
    mode = 'flood'; news = 0; opened = 0; await sleep(2500); assert.ok(news <= 70 * (opened + 1) && opened <= 6, `${news} pieces of news over ${opened} lines`);
  } finally { l.stop(); srv.closeAllConnections(); srv.close(); }
});

// ---------- whole PCs

test('news of a queue reaches the other PC within a second, with no words and no names in it', async () => {
  const a = await rig(), b = await rig();
  try {
    const [mb] = only(b, { name: 'Bee', file: 'bee-8b', delay: 40, words: 60 });
    const pb = await join(a, b, 'PC B');
    assert.equal(node(a, pb).link, 'live');
    const secret = 'my secret garden';
    b.core.jobs.submitText({ brainId: mb, messages: [{ role: 'user', content: secret }] });
    const t0 = Date.now(); await until(() => node(a, pb).work.length === 1, 3000, 'the news'); const took = Date.now() - t0;
    assert.ok(took < 1000, `news took ${took} ms`);
    const n = node(a, pb); assert.equal(n.work[0].model, 'Bee'); assert.equal(n.work[0].mine, false); assert.ok(n.waitMs >= 0);
    assert.ok(!JSON.stringify(a.core.mesh.view()).includes(secret));
    b.core.mesh.set({ shareWork: false });
    await until(() => node(a, pb).hidden && !node(a, pb).work.length, 2000, 'the queue to be hidden');
    // The model the guest may not use is not named, and not lent.
    b.core.mesh.set({ shareWork: true });
    const guest = b.core.people.list().find(p => p.pc)!;
    const g = b.core.people.addGroup({ name: 'None', brains: [] });
    b.core.people.update(guest.id, { groupId: g.id }); await until(() => node(a, pb).models.length === 0, 7000, 'the model to be taken back'); assert.ok(!JSON.stringify(node(a, pb).work).includes('Bee'));
  } finally { await closeAll(a, b); }
});

test('three PCs with the same model share the work, and no single one does it all', async () => {
  const rigs = [await rig(), await rig(), await rig()]; const [a, b, c] = rigs;
  try {
    for (const r of rigs) only(r, { name: 'Same', file: 'same-8b-q4_k_m', delay: 30, words: 40 });
    const pb = await join(a, b, 'PC B'), pc = await join(a, c, 'PC C');
    const jobs = await Promise.all(Array.from({ length: 9 }, () => ask(a)).map(j => finished(a.core, j.id, 60_000)));
    const where = (n?: string) => jobs.filter(j => j.ranOn === n).length;
    assert.ok(jobs.every(j => j.result === 'ok'), jobs.map(j => j.detail).join('; '));
    assert.ok(jobs.every(j => j.partial === words(40)));
    const counts = [where(undefined), where('PC B'), where('PC C')];
    assert.ok(counts.every(n => n >= 2 && n <= 5), 'shared out as ' + counts.join(', '));
    assert.ok(jobs.every(j => j.route.why && j.route.options.length));
    const v = a.core.mesh.view(); assert.equal(v.decisions.length, 9); assert.deepEqual(v.links.slice(0, 2), [['me', pb], ['me', pc]]);
  } finally { await closeAll(...rigs); }
});

test('the best model for the task is chosen across PCs, and votes change the choice', async () => {
  const a = await rig(), b = await rig(); const A = api(a);
  try {
    only(a, { name: 'Chatty', file: 'chatty-8b' }); only(b, { name: 'Coder', file: 'super-coder-14b' });
    const pb = await join(a, b, 'PC B');
    await A('/api/mesh', { mode: 'best' });
    const j = await finished(a.core, ask(a, code).id); assert.equal(j.ranOn, 'PC B', j.route.why); assert.equal(j.task, 'coding'); assert.match(j.route.why, /Coder on PC B/);
    const v = await A(`/api/jobs/${j.id}/vote`, { up: true }); assert.deepEqual(v.body, { vote: true });
    assert.equal((await A(`/api/jobs/${j.id}`)).body.vote, true);
    for (let i = 0; i < 12; i++) { a.core.mesh.scores.record({ jobId: 'v' + i, userId: 'owner', task: 'coding', family: 'super-coder-14b', brainId: 'q', node: pb, tokensIn: 0, tokensOut: 0, runMs: 0, ok: true }); a.core.mesh.scores.vote('v' + i, 'owner', false); }
    const k = await finished(a.core, ask(a, code).id); assert.equal(k.ranOn, undefined, k.route.why);
    const e = await A('/api/mesh/explain', { text: code[0].content }); assert.equal(e.body.task, 'coding'); assert.ok(e.body.options.length === 2);
    const s = await A('/api/mesh/scores'); assert.ok(s.body.models.some((m: any) => m.family === 'super-coder-14b' && m.scores.coding.down === 12));
    assert.equal((await A('/api/mesh/stars', { family: 'super-coder-14b', task: 'coding', stars: 5 })).status, 200);
    const l = await finished(a.core, ask(a, code).id); assert.equal(l.ranOn, 'PC B', 'the owner\'s stars win');
    await A('/api/safety/pin', { pin: '4071' }); assert.equal((await A('/api/mesh', { mode: 'fastest' })).status, 423); assert.equal((await A('/api/mesh/stars', { family: 'x', task: 'chat', stars: 1 })).status, 423);
  } finally { await closeAll(a, b); }
});

test('two PCs that count on the same free place: the place is promised once, the other request goes elsewhere', async () => {
  const b = await rig(); const a = await rig(), c = await rig();
  try {
    for (const r of [a, b, c]) only(r, { name: 'Same', file: 'same-8b', delay: 60, words: 40 });
    await join(a, b, 'PC B'); await join(c, b, 'PC B');
    const who = b.core.people.list().filter(p => p.pc).map(p => p.id); const brainId = b.core.brains.list()[0].row.id;
    const q = { brainId, task: 'chat', tokensIn: 10, tokensOut: 300, maxWaitMs: 200 };
    const one = b.core.mesh.offer(who[0], q), two = b.core.mesh.offer(who[1], q);
    assert.equal(one.ok, true); assert.equal(two.ok, false); assert.ok(two.waitMs > 200);
    b.core.mesh.arrived(who[1], one.hold); assert.equal(b.core.mesh.offer(who[1], q).ok, false, 'only the one it was promised to can use it');
    b.core.mesh.arrived(who[0], one.hold); assert.equal(b.core.mesh.offer(who[1], q).ok, true);
    assert.throws(() => b.core.mesh.offer(who[0], { ...q, brainId: 'nothing' }), /does not exist/); assert.throws(() => b.core.mesh.offer('owner', q), /Only a linked PC/);
    for (let i = 0; i < 9; i++) b.core.mesh.offer(who[0], { ...q, maxWaitMs: 1e9 });
    assert.ok(b.core.mesh.waitMs(0) <= 4 * 60_000, 'asking alone cannot fill the queue');
  } finally { await closeAll(a, b, c); }
});

test('a PC that dies in the middle of an answer: the answer starts again elsewhere and arrives whole', async () => {
  const a = await rig(), b = await rig();
  try {
    only(a, { name: 'Small', file: 'small-1b', delay: 5 }); only(b, { name: 'Big', file: 'big-70b', delay: 50, words: 200 });
    const pb = await join(a, b, 'PC B'); a.core.mesh.set({ mode: 'best' });
    const j = ask(a, long); await until(() => !!a.core.jobs.get(j.id)!.partial, 8000, 'the first words from PC B');
    const done = finished(a.core, j.id, 20_000);
    for (const o of (b.core.door as any).openings.values()) o.server.closeAllConnections(); await b.close();
    const f = await done; assert.equal(f.result, 'ok', f.detail); assert.equal(f.ranOn, undefined); assert.equal(f.partial, words(20));
    assert.notEqual(node(a, pb).link, 'live'); assert.ok(node(a, pb).trust < 1);
    const next = await finished(a.core, ask(a, long).id); assert.equal(next.result, 'ok');
  } finally { await closeAll(a, b); }
});

test('off means off: Pause brings work home, tools and workspaces stay, and the switches of the pool hold', async () => {
  const a = await rig(), b = await rig();
  try {
    only(a, { name: 'Small', file: 'small-1b', delay: 5 }); only(b, { name: 'Big', file: 'big-70b', delay: 40, words: 150 });
    const pb = await join(a, b, 'PC B'); a.core.mesh.set({ mode: 'best' });
    const j = ask(a, long); await until(() => a.core.jobs.get(j.id)!.ranOn === 'PC B', 5000, 'it to run on PC B');
    await a.core.ownerSwitch.pause();
    await until(() => b.core.jobs.live.size === 0, 5000, 'the work there to stop'); assert.equal(a.core.jobs.get(j.id)!.awayId, undefined);
    await a.core.ownerSwitch.resume(); await a.core.jobs.stopJob(j.id);
    assert.equal((await finished(a.core, ask(a, long, { workspaceId: 'abcdefabcdef' }).id)).ranOn, undefined, 'a workspace stays');
    assert.equal((await finished(a.core, ask(a, long, { tools: true }).id)).ranOn, undefined, 'tools stay');
    a.core.pool.update(pb, { auto: false }); assert.equal((await finished(a.core, ask(a, long).id)).ranOn, undefined, 'not to that PC');
    a.core.pool.update(pb, { auto: true }); await a.core.pool.set({ auto: false }); assert.equal((await finished(a.core, ask(a, long).id)).ranOn, undefined, 'no work sent by itself');
    await a.core.pool.set({ auto: true });
    await a.core.pool.set({ on: false }); await until(() => !b.core.mesh.view().guests[0].live, 2000, 'the line to be closed'); assert.equal(node(a, pb).link, 'off');
    assert.equal((await finished(a.core, ask(a, long).id)).result, 'ok');
  } finally { await closeAll(a, b); }
});

test('the owner of the other PC decides: paused there, removed there, or signed out, and the line ends', async () => {
  const a = await rig(), b = await rig();
  try {
    only(a, { name: 'Small', file: 'small-1b', delay: 5 }); only(b, { name: 'Big', file: 'big-70b', delay: 5 });
    const pb = await join(a, b, 'PC B'); a.core.mesh.set({ mode: 'best' });
    await b.core.ownerSwitch.pause(); await until(() => node(a, pb).link === 'paused', 2000, 'news of the pause');
    assert.equal((await finished(a.core, ask(a, long).id)).ranOn, undefined);
    await b.core.ownerSwitch.resume(); await until(() => node(a, pb).link === 'live', 2000, 'news of the opening');
    assert.equal((await finished(a.core, ask(a, long).id)).ranOn, 'PC B');
    const guest = b.core.people.list().find(p => p.pc)!; await b.core.people.remove(guest.id);
    await until(() => !a.core.mesh.speaks(pb), 3000, 'the line to end'); assert.equal(b.core.mesh.view().guests.length, 0);
    assert.equal((await finished(a.core, ask(a, long).id)).ranOn, undefined);
  } finally { await closeAll(a, b); }
});

test('invited people get the automatic choice and votes, but no news of other PCs; and a PC\'s work goes no further', async () => {
  const a = await rig(), b = await rig();
  try {
    only(a, { name: 'Small', file: 'small-1b', delay: 5 }); only(b, { name: 'Big', file: 'big-70b', delay: 5 });
    await join(a, b, 'PC B'); a.core.mesh.set({ mode: 'best' }); await openDoor(a);
    const inv = a.core.people.invite({ name: 'Ann' }), { key } = await a.core.people.accept(inv.code, 'phone'); const D = door(a, key);
    const me = await D('/api/me'); assert.equal(me.body.auto, true, JSON.stringify(me));
    assert.equal((await D('/api/mesh')).status, 403); assert.equal((await D('/api/mesh/offer', { brainId: 'x' })).status, 403);
    const sent = await D('/api/chat', { brainId: 'auto', messages: hi }); assert.equal(sent.status, 200, JSON.stringify(sent.body));
    const f = await finished(a.core, sent.body.id); assert.equal(f.ranOn, undefined, 'members stay here until the owner allows it');
    assert.equal((await D(`/api/jobs/${sent.body.id}/vote`, { up: false })).body.vote, false);
    const own = await finished(a.core, ask(a).id); assert.notEqual((await D(`/api/jobs/${own.id}/vote`, { up: true })).status, 200, 'not on someone else\'s answer');
    await a.core.pool.set({ members: true });
    const again = await D('/api/chat', { brainId: 'auto', messages: long }); assert.equal((await finished(a.core, again.body.id)).ranOn, 'PC B');
    const seen = (await D('/api/jobs/' + again.body.id)).body; assert.equal(seen.brainName, 'Big'); assert.match(seen.detail, /ran on PC B/, 'they are told where it ran'); assert.equal(seen.route, undefined, 'but not what the other choices were');
    const pcInv = a.core.people.invite({ name: 'PC C', pc: true }), pc = await a.core.people.accept(pcInv.code, 'pc', true); const P = door(a, pc.key);
    assert.ok(!(await P('/api/me')).body.auto); assert.equal((await P('/api/chat', { brainId: 'auto', messages: hi })).status, 404);
  } finally { await closeAll(a, b); }
});

test('one invitation links both ways when both owners ask for it, and only then', async () => {
  const a = await rig(), b = await rig(), c = await rig();
  try {
    const lb = await openDoor(b); await openDoor(a); await openDoor(c);
    for (const r of [a, b, c]) await r.core.pool.set({ on: true, auto: true });
    const one = await a.core.pool.add({ name: 'PC B', link: lb, code: b.core.people.invite({ name: 'PC A', pc: true, both: true }).code, both: true }) as any;
    assert.equal(one.bothWays, true); await until(() => b.core.pool.names().includes('PC A'), 5000, 'the link back');
    await until(() => a.core.mesh.view().guests[0]?.nodeId === one.id, 5000, 'both lines to be seen as one PC');
    const two = await c.core.pool.add({ name: 'PC B', link: lb, code: b.core.people.invite({ name: 'PC C', pc: true }).code, both: true }) as any;
    assert.equal(two.bothWays, false); await sleep(600);
    assert.deepEqual(b.core.pool.names(), ['PC A']); assert.equal(c.core.people.invites().length, 0, 'the unused invitation is taken back');
    const before = b.core.pool.names().length; await b.core.pool.addBack('Evil', { link: 'http://127.0.0.1:9', code: 'x' }, '10.9.9.9'); assert.equal(b.core.pool.names().length, before);
  } finally { await closeAll(a, b, c); }
});

test('asking for both ways opens nothing for a PC that says no, answers nonsense, or never comes back', async () => {
  const a = await rig(); let answer: (b: any) => [number, any] = () => [403, { error: 'no' }]; let early = 0;
  const srv = http.createServer((q, s) => { let t = ''; q.on('data', d => { t += d; }); q.on('end', async () => {
    if (q.url !== '/api/join') { s.writeHead(404); return void s.end('{}'); }
    const b = JSON.parse(t); if (b.back) { const x = await fetch(b.back.link + 'api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: b.back.code, pool: true }) }); if (x.ok) early++; }
    const [st, o] = answer(b); s.writeHead(st); s.end(JSON.stringify(o)); }); });
  sealFake(srv, 'AAAA', 'atlas_' + 'k'.repeat(43));
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r)); const link = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
  try {
    await openDoor(a); await a.core.pool.set({ on: true });
    const clean = () => { assert.equal(early, 0); assert.equal(a.core.people.invites().length, 0); assert.ok(!a.core.people.list().some(p => p.pc)); };
    await assert.rejects(a.core.pool.add({ name: 'Evil', link, code: 'AAAA', both: true })); clean();
    answer = () => [200, { key: 'bad', both: true }]; await assert.rejects(a.core.pool.add({ name: 'Evil', link, code: 'AAAA', both: true })); clean();
    answer = () => [200, { key: 'atlas_' + 'k'.repeat(43), both: true }]; const p = await a.core.pool.add({ name: 'Slow', link, code: 'AAAA', both: true }) as any;
    assert.equal(p.bothWays, false); assert.match(p.bothWords, /one way only/); clean();
  } finally { srv.closeAllConnections(); srv.close(); await a.close(); }
});

test('Automatic keeps to what it may choose: no internet model, no tools away, no model too small, no unnamed votes', async () => {
  const a = await rig(), b = await rig();
  try {
    only(a); const [open] = only(b, { name: 'Open', file: 'open-8b', delay: 5 }, { name: 'Secret', file: 'secret-project-7b', delay: 5 });
    const g = b.core.people.addGroup({ name: 'One', brains: [open] });
    for (const f of ['open-8b', 'secret-project-7b']) { b.core.mesh.scores.record({ jobId: f, userId: 'owner', task: 'chat', family: f, brainId: 'x', node: '', tokensIn: 1, tokensOut: 1, runMs: 1, ok: true }); b.core.mesh.scores.vote(f, 'owner', true); }
    const pb = await join(a, b, 'PC B', { groupId: g.id });
    const card = (a.core.mesh as any).card(pb) as Card; assert.deepEqual(card.votes.map(v => v.family), ['open-8b']); assert.ok(!JSON.stringify(card).includes('secret'));
    // No brain here: words may go to PC B, a workspace or tools may not.
    assert.equal((await finished(a.core, ask(a).id)).ranOn, 'PC B');
    assert.throws(() => ask(a, hi, { workspaceId: 'abcdefabcdef' }), /have not let models on other PCs do such work here/); assert.throws(() => ask(a, hi, { tools: true }), /have not let models on other PCs do such work here/);
    assert.equal(b.core.jobs.live.size, 0);
    // A long conversation goes where it fits.
    const small = a.core.brains.add({ name: 'Tiny', kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '5']), modelPath: 'D:/m/tiny-8b.gguf', ctx: 1024 } }).row.id;
    const big = [{ role: 'user' as const, content: 'Here is my diary. ' + 'A long day by the river. '.repeat(900) }];
    assert.equal((await finished(a.core, ask(a, big).id)).ranOn, 'PC B');
    a.core.brains.remove(small);
    // A model that a local server passes on to the internet is not chosen, not lent, and not offered.
    a.core.brains.add({ name: 'Far', kind: 'ollama', config: { url: 'http://127.0.0.1:9', model: 'gpt-oss:120b-cloud' } });
    await a.core.pool.set({ on: false }); assert.equal(a.core.mesh.can('owner'), false); assert.throws(() => ask(a), /no brain here/);
    assert.equal((await api(a)('/api/state')).body.auto.text, false);
    // A file that only has such a name is an ordinary model here. The same name on another PC is not taken.
    a.core.brains.add({ name: 'Storm', kind: 'builtin-text', config: { ...textCfg(1000), modelPath: 'D:/m/storm-cloud.gguf' } }); assert.equal(a.core.mesh.can('owner'), true);
    b.core.people.updateGroup(g.id, { brains: 'local' }); b.core.brains.add({ name: 'Storm there', kind: 'builtin-text', config: { ...textCfg(1000), modelPath: 'D:/m/storm-cloud.gguf' } });
    await a.core.pool.set({ on: true }); assert.ok(!a.core.pool.view().peers[0].brains.some(x => x.name === 'Storm there')); assert.ok(a.core.pool.view().peers[0].brains.some(x => x.name === 'Open'));
    assert.equal(a.core.people.get(undefined as any), null);
  } finally { await closeAll(a, b); }
});

test('without a brain here, or with an older Atlas on the other side, it still works', async () => {
  const a = await rig(), b = await rig();
  try {
    only(a); only(b, { name: 'Big', file: 'big-70b', delay: 5 });
    assert.throws(() => ask(a), /no brain here/);
    const real = b.core.mesh.listen; const link = await openDoor(b);
    // An Atlas from before the mesh does not know these addresses.
    const handler = (b.core.door as any).handle?.bind(b.core.door); if (handler) (b.core.door as any).handle = (q: any, s: any, at: any) => (q.url.startsWith('/api/mesh') ? (s.writeHead(404), s.end('{}')) : handler(q, s, at));
    void real; await a.core.pool.set({ on: true, auto: true });
    const p = await a.core.pool.add({ name: 'PC B', link, code: b.core.people.invite({ name: 'A', pc: true }).code });
    if (handler) await until(() => node(a, p.id).link === 'older', 4000, 'the older Atlas to be recognised');
    const f = await finished(a.core, ask(a).id); assert.equal(f.result, 'ok', f.detail); assert.equal(f.ranOn, 'PC B');
  } finally { await closeAll(a, b); }
});

test('the choice survives a restart of Atlas, and deleting the records forgets what was run', async () => {
  const a = await rig();
  let dir = a.dir;
  only(a, { name: 'Slow', file: 'slow-8b', delay: 60, words: 60 });
  const j = ask(a); await until(() => !!a.core.jobs.get(j.id)!.partial, 5000, 'the first words'); await a.close();
  const b = await rig({ dir });
  try {
    const f = await finished(b.core, j.id, 20_000); assert.equal(f.result, 'ok', f.detail); assert.equal(f.auto, true);
    assert.ok(b.core.mesh.scores.runs('slow-8b', f.task) >= 1);
    b.core.safety.deleteRecords(); assert.equal(b.core.mesh.scores.runs('slow-8b', f.task), 0);
  } finally { await b.close(); }
});
