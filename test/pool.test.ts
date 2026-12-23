// The pool: several PCs sharing work, door to door. Every "other PC" here is another core on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { makeRig, finished, until, textCfg, words, sealFake, type Rig } from './helpers.ts';
import { lineTest } from '../src/core/sealed.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { peerLink } from '../src/core/pool.ts';
import { modelLabel } from '../src/core/brains/types.ts';

const J = { 'Content-Type': 'application/json' };
const SAME = 'D:/models/Shared-Model.Q4_K_M.gguf';
const hi = [{ role: 'user' as const, content: 'hello' }];
const api = (rig: Rig) => async (p: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', headers: Record<string, string> = {}) => {
  const r = await fetch(rig.core.url + p, { method, headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any, text: '' };
};
/** Opens a rig's door on this PC, standing in for its Tailscale address. */
async function openDoor(rig: Rig): Promise<string> {
  rig.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
  return (await rig.core.door.set({ mode: 'tailscale', port: await freePort() })).link;
}
/** The owner of "to" makes an invitation; the owner of "from" enters the link and the code. Returns the PC as "from" sees it. */
async function join(from: Rig, to: Rig, link: string, name: string, invite: Record<string, unknown> = {}) {
  const inv = to.core.people.invite({ name: 'A PC', pc: true, ...invite });
  if (!from.core.pool.on()) await from.core.pool.set({ on: true });
  const r = await api(from)('/api/pool/peers', { name, link, code: inv.code });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as { id: string; name: string; reachable: boolean; words: string; brains: { id: string; name: string; kind: string; model: string; brainId: string }[] };
}
/** A text brain whose model file has the given name, so two rigs can have "the same model". */
const model = (rig: Rig, name: string, file = SAME, delay = 15, n = 20) =>
  rig.core.brains.add({ name, kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', String(delay), '--words', String(n)]), modelPath: file } }).row.id;
/** Counts requests this process sends to addresses that start with the given text. */
function watch(prefix: () => string) {
  const real = globalThis.fetch; let n = 0;
  globalThis.fetch = ((u: any, o: any) => { if (String(u).startsWith(prefix())) n++; return real(u, o); }) as typeof fetch;
  lineTest.sent = u => { if (u.startsWith(prefix())) n++; };      // what goes to another PC goes over the sealed line
  return { get n() { return n; }, done() { globalThis.fetch = real; lineTest.sent = null; } };
}
const usage = (rig: Rig) => rig.core.store.get<{ n: number }>('SELECT COUNT(*) AS n FROM usage')!.n;
const closeAll = async (...rigs: Rig[]) => { for (const r of rigs) await r.close(); };

test('the pool is off until the owner turns it on, and while it is off nothing is contacted', async () => {
  const a = await makeRig(), b = await makeRig(); const A = api(a);
  let linkB = 'http://none';
  const sent = watch(() => linkB);
  try {
    const first = (await A('/api/pool')).body;
    assert.deepEqual([first.on, first.auto, first.members, first.peers], [false, false, false, []]);
    assert.equal((await A('/api/state')).body.pool.on, false);
    assert.ok(!(await A('/api/safety')).body.checks.some((c: any) => c.id === 'pool'));
    linkB = await openDoor(b);
    // Off: a PC cannot even be added, and the other PC hears nothing.
    const inv = b.core.people.invite({ name: 'A PC', pc: true });
    const refused = await A('/api/pool/peers', { name: 'Sam\'s PC', link: linkB, code: inv.code });
    assert.equal(refused.status, 409); assert.match(refused.body.error, /Turn on sharing work/);
    assert.equal(sent.n, 0);
    // On, joined, then off again: looking, checking and asking all stay on this PC.
    assert.equal((await A('/api/pool', { on: true })).body.on, true);
    const peer = (await A('/api/pool/peers', { name: 'Sam\'s PC', link: linkB, code: inv.code })).body;
    assert.equal(peer.reachable, true, JSON.stringify(peer));
    const safety = (await A('/api/safety')).body.checks.find((c: any) => c.id === 'pool');
    assert.equal(safety.state, 'info'); assert.match(safety.detail, /Atlas may send requests to these PCs: Sam's PC\./);
    const lent = peer.brains.find((x: any) => x.name === 'Text 1GB').brainId;
    assert.ok(a.core.brains.get(lent), 'the lent brain is offered while the pool is on');
    assert.equal((await A('/api/pool', { on: false })).body.on, false);
    const before = sent.n;
    await a.core.pool.checkAll();
    const checked = (await A(`/api/pool/peers/${peer.id}/check`, {})).body;
    assert.equal(checked.reachable, false); assert.match(checked.words, /turned off/);
    assert.equal(a.core.brains.get(lent), undefined);
    assert.ok(!(await A('/api/state')).body.brains.some((x: any) => x.place === 'pool'));
    assert.equal((await A('/api/chat', { brainId: lent, messages: hi })).status, 400);
    assert.equal((await A(`/api/pool/peers/${peer.id}`, undefined, 'DELETE')).status, 200);     // removing while off tells nobody
    assert.equal(sent.n, before, 'nothing was sent while the pool was off');
    assert.ok(!(await A('/api/safety')).body.checks.some((c: any) => c.id === 'pool'));
    // Every change needs the PIN once one is set. Odd values are refused.
    assert.equal((await A('/api/pool', { auto: 'yes' })).status, 400);
    await A('/api/safety/pin', { pin: '4071' });
    assert.equal((await A('/api/pool', { on: true })).status, 423);
    assert.equal((await A('/api/pool/peers', { name: 'x', link: linkB, code: 'AAAA' })).status, 423);
    assert.equal((await A('/api/pool/peers/00000000', undefined, 'DELETE')).status, 423);
    assert.equal((await A('/api/pool')).body.on, false);
  } finally { sent.done(); await closeAll(a, b); }
});

test('joining with a code keeps the key in a private file, and the key never appears on a screen, in the state or in the record of changes', async () => {
  const a = await makeRig(), b = await makeRig(); const A = api(a);
  try {
    const linkB = await openDoor(b);
    model(b, 'Shared');
    await A('/api/pool', { on: true });
    const wrong = await A('/api/pool/peers', { name: 'Sam\'s PC', link: linkB, code: 'AAAA-BBBB-CCCC-DDDD' });
    assert.equal(wrong.status, 400); assert.match(wrong.body.error, /invitation code is not right/);
    for (const name of ['', 'x'.repeat(41), 'a<b>', 7]) assert.equal((await A('/api/pool/peers', { name, link: linkB, code: 'AAAA' })).status, 400, String(name));
    const peer = await join(a, b, linkB, 'Sam\'s PC');
    assert.equal(peer.reachable, true); assert.equal(peer.words, 'Reachable');
    const key = Object.values(JSON.parse(fs.readFileSync(path.join(a.dir, 'pool-keys.json'), 'utf8')))[0] as string;
    assert.match(key, /^atlas_[\w-]{40,50}$/);
    // What the other PC lends, with a label for its model that is never a path.
    const shared = peer.brains.find(x => x.name === 'Shared')!;
    assert.equal(shared.model, 'shared-model.q4_k_m'); assert.equal(shared.kind, 'text');
    assert.equal(peer.brains.find(x => x.name === 'Picture 6GB')!.kind, 'picture');
    assert.equal(modelLabel({ id: 'x', name: 'x', kind: 'ollama', config: { model: 'Qwen2.5:7b' } }), 'qwen2.5:7b');
    assert.equal(modelLabel({ id: 'x', name: 'x', kind: 'builtin-image', config: { diffusionModel: 'C:\\Models\\Flux\\Flux-Dev.safetensors' } }), 'flux-dev');
    const me = await (await fetch(linkB + 'api/me', { headers: { Authorization: 'Bearer ' + key } })).json() as any;
    assert.ok(!/[\\/]|gguf/.test(JSON.stringify(me.brains.map((x: any) => x.model))), 'no path and no file ending leaves the other PC');
    // The other PC sees a guest that is a PC.
    assert.equal(b.core.people.list().find(p => p.role !== 'owner')!.pc, true);
    // The same PC cannot be added twice.
    assert.equal((await A('/api/pool/peers', { name: 'Again', link: linkB, code: b.core.people.invite({ name: 'x', pc: true }).code })).status, 409);
    // Nowhere but the private file.
    const state = (await A('/api/state')).body;
    assert.deepEqual([state.pool.on, state.pool.peers, state.pool.reachable], [true, 1, 1]);
    const lentBrain = state.brains.find((x: any) => x.name === 'Shared on Sam\'s PC');
    assert.equal(lentBrain.place, 'pool'); assert.equal(lentBrain.pool.peerId, peer.id); assert.equal(lentBrain.usesLocalGpu, false);
    const shown = JSON.stringify([(await A('/api/pool')).body, state, (await A('/api/changes')).body, (await A('/api/safety')).body, (await A('/api/people')).body, peer,
      a.core.store.all('SELECT * FROM change_log'), a.core.store.all('SELECT * FROM settings'), a.core.store.all('SELECT * FROM pool_peers')]);
    assert.ok(!shown.includes(key) && !shown.includes(key.slice(6, 30)), 'the key is not shown or recorded');
    for (const f of fs.readdirSync(a.core.paths.logs)) assert.ok(!fs.readFileSync(path.join(a.core.paths.logs, f), 'utf8').includes(key.slice(6, 30)), 'the key is not in a log');
    const changes = (await A('/api/safety')).body.changes.map((c: any) => c.what);
    assert.ok(changes.includes('A PC was added to your pool: Sam\'s PC'), changes.join(' | '));
    assert.ok(changes.includes('Sharing work with other PCs (the pool) was turned on or off'));
    // After a restart the PC is still in the pool, and its key still works.
    await a.close();
    const again = await makeRig({ dir: a.dir });
    try {
      await again.core.pool.checkAll();
      const p = (await api(again)('/api/pool')).body.peers[0];
      assert.equal(p.name, 'Sam\'s PC'); assert.equal(p.reachable, true); assert.ok(p.brains.length >= 4);
    } finally { await again.close(); }
  } finally { await closeAll(a, b); }
});

test('links are taken only as plain http to a numeric private address: no names, no public addresses, no redirects', async () => {
  const a = await makeRig(); const A = api(a);
  let elsewhere = 0;
  const target = http.createServer((_q, r) => { elsewhere++; r.end('{}'); });
  const bouncer = http.createServer((_q, r) => { r.writeHead(307, { Location: `http://127.0.0.1:${(target.address() as any).port}/api/join` }); r.end(); });
  sealFake(target, 'AAAA'); sealFake(bouncer, 'AAAA');
  await new Promise<void>(r => target.listen(0, '127.0.0.1', () => r())); await new Promise<void>(r => bouncer.listen(0, '127.0.0.1', () => r()));
  const sent = watch(() => 'http://');
  try {
    await a.core.pool.set({ on: true });
    const own = a.core.url.length;
    const bad = ['http://8.8.8.8:47800/', 'http://example.com:47800/', 'http://localhost:47800/', 'https://127.0.0.1:47800/', 'http://sam:secret@127.0.0.1:47800/', 'http://127.0.0.1/', 'http://127.0.0.1:47800/api',
      'http://127.0.0.1:47800/?x=1', 'http://2130706433:47800/', 'http://0x7f.0.0.1:47800/', 'http://010.0.0.1:47800/', 'http://[::1]:47800/', 'http://100.128.0.1:47800/', 'http://172.32.0.1:47800/',
      'http://192.169.1.1:47800/', 'http://127.0.0.1:99999/', 'http://127.0.0.1:47800/ http://8.8.8.8:1/', 'ftp://10.0.0.1:21/', '', 5, null];
    const before = sent.n;
    for (const link of bad) {
      assert.throws(() => peerLink(link), String(link));
      const r = await fetch(a.core.url + '/api/pool/peers', { method: 'POST', headers: { Authorization: 'Bearer ' + a.core.token, ...J }, body: JSON.stringify({ name: 'x', link, code: 'AAAA' }) });
      assert.equal(r.status, 400, String(link));
    }
    assert.equal(sent.n - before, bad.length, 'only the test\'s own calls to this rig were made');
    assert.ok(own > 0);
    for (const [link, out] of [['http://100.64.0.2:47800', 'http://100.64.0.2:47800/'], [' http://10.1.2.3:1024/ ', 'http://10.1.2.3:1024/'], ['http://172.31.255.1:47800/', 'http://172.31.255.1:47800/'], ['http://192.168.0.9:47800/', 'http://192.168.0.9:47800/'], ['http://127.0.0.1:5/', 'http://127.0.0.1:5/']])
      assert.equal(peerLink(link), out);
    // The safety setting "this PC only" also holds for the pool: another computer is not contacted at all.
    const far = await A('/api/pool/peers', { name: 'Sam\'s PC', link: 'http://192.168.77.77:47800/', code: 'AAAA' });
    assert.equal(far.status, 403); assert.match(far.body.error, /your safety setting allows this PC only\. Nothing was sent/);
    assert.equal(sent.n - before, bad.length + 1);
    // An address that answers by pointing somewhere else is not followed.
    const bounced = await A('/api/pool/peers', { name: 'Sam\'s PC', link: `http://127.0.0.1:${(bouncer.address() as any).port}/`, code: 'AAAA' });
    assert.equal(bounced.status, 502); assert.match(bounced.body.error, /Nothing answered at that link/);
    assert.equal(elsewhere, 0);
    // Something that is not a door of another PC is not taken for one.
    const odd = await A('/api/pool/peers', { name: 'Sam\'s PC', link: `http://127.0.0.1:${(target.address() as any).port}/`, code: 'AAAA' });
    assert.equal(odd.status, 502);
    assert.deepEqual((await A('/api/pool')).body.peers, []);
    assert.ok(!fs.existsSync(path.join(a.dir, 'pool-keys.json')));
  } finally { sent.done(); target.close(); bouncer.close(); await a.close(); }
});

test('a brain on another PC answers there and the words come back here, with no room taken on this PC\'s card', async () => {
  const a = await makeRig(), b = await makeRig(); const A = api(a);
  try {
    const linkB = await openDoor(b);
    const peer = await join(a, b, linkB, 'Sam\'s PC');
    const lent = (n: string) => peer.brains.find(x => x.name === n)!.brainId;
    let pieces = 0; a.core.jobs.on('delta', () => { pieces++; });
    const job = (await A('/api/chat', { brainId: lent('Text 1GB'), messages: [{ role: 'system', content: 'be brief' }, ...hi], tools: true })).body;
    assert.equal(job.brainName, 'Text 1GB on Sam\'s PC');
    const done = await finished(a.core, job.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.partial, words(40)); assert.equal(done.detail, 'ran on Sam\'s PC');
    assert.ok(pieces > 5, 'the words arrived a few at a time: ' + pieces);
    assert.deepEqual(a.sup.started, []); assert.equal(a.gpu.peakUsedMb, 0); assert.deepEqual(b.sup.started, ['Text 1GB']);
    const row = a.core.store.get<any>('SELECT * FROM usage WHERE job_id = ?', job.id);
    assert.equal(row.place, 'on another PC in your pool'); assert.equal(row.rig, 'Sam\'s PC');
    // On the other PC it was an ordinary request of its guest, in its own queue.
    const guest = b.core.people.list().find(p => p.pc)!;
    assert.equal(b.core.store.get<any>('SELECT user_id, result FROM usage').user_id, guest.id);
    // A picture is made there and fetched.
    const pic = a.core.jobs.submitImage({ brainId: lent('Picture 6GB'), prompt: 'a lighthouse' });
    const made = await finished(a.core, pic.id, 20000);
    assert.equal(made.result, 'ok', made.detail);
    assert.equal(fs.readFileSync(made.pictureFile).readUInt32BE(0), 0x89504e47);
    assert.equal(a.gpu.peakUsedMb, 0);
    // A brain on another PC is the owner's to choose: a person invited here cannot use it, and it is not lent on at this PC's own door.
    const { person, key } = await a.core.people.accept(a.core.people.invite({ name: 'Ann' }).code);
    assert.throws(() => a.core.jobs.submitText({ userId: person.id, brainId: lent('Text 1GB'), messages: hi }), /cannot use/);
    const linkA = await openDoor(a);
    const offered = (await (await fetch(linkA + 'api/me', { headers: { Authorization: 'Bearer ' + key } })).json() as any).brains;
    assert.ok(offered.length >= 3 && !offered.some((x: any) => / on Sam/.test(x.name)));
    // When the line of events cannot be opened (too many are open already), the answer is fetched by asking now and then.
    const guestKey = Object.values(JSON.parse(fs.readFileSync(path.join(a.dir, 'pool-keys.json'), 'utf8')))[0] as string;
    const ac = new AbortController();
    for (let i = 0; i < 5; i++) assert.equal((await fetch(linkB + 'api/events', { headers: { Authorization: 'Bearer ' + guestKey }, signal: ac.signal })).status, 200);
    const asked = a.core.jobs.submitText({ brainId: lent('Text 1GB'), messages: hi });
    const slow = await finished(a.core, asked.id);
    ac.abort();
    assert.equal(slow.result, 'ok', slow.detail); assert.equal(slow.partial, words(40));
  } finally { await closeAll(a, b); }
});

test('Stop here stops the work there; Pause stops it there and it is asked again from the start', async () => {
  const a = await makeRig(), b = await makeRig({ delay: 40 });
  try {
    const peer = await join(a, b, await openDoor(b), 'Sam\'s PC');
    const lent = peer.brains.find(x => x.name === 'Text 1GB')!.brainId;
    const theirs = () => [...b.core.jobs.live.values()];
    const one = a.core.jobs.submitText({ brainId: lent, messages: hi });
    await until(() => one.partial.length > 0, 8000, 'the first words');
    const there = theirs()[0];
    assert.equal(await a.core.jobs.stopJob(one.id), true);
    assert.equal(one.result, 'stopped');
    await until(() => there.result === 'stopped', 4000, 'the other PC to stop');
    assert.equal(theirs().length, 0);
    // Pause: the other PC stops, and Resume asks again from the start.
    const two = a.core.jobs.submitText({ brainId: lent, messages: hi });
    await until(() => two.partial.length > 0, 8000, 'the first words');
    const second = theirs()[0];
    await a.core.jobs.pauseRunning();
    assert.equal(two.state, 'paused');
    assert.match((two.notes ?? []).join(), /stopped on Sam's PC at the pause, to be asked again from the start/);
    await until(() => second.result === 'stopped', 4000, 'the other PC to stop');
    a.core.jobs.resumePaused();
    const done = await finished(a.core, two.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.partial, words(40));
    assert.match(done.detail, /paused 1 time/); assert.match(done.detail, /restarted after pause/);
    assert.equal(usage(b), 3, 'two stopped and one answered on the other PC');
  } finally { await closeAll(a, b); }
});

test('the shared queue: a waiting job goes to a free PC with the same model, never to one with a different model', async () => {
  const a = await makeRig(), b = await makeRig(), c = await makeRig(); const A = api(a);
  try {
    const mine = model(a, 'Shared', SAME, 60, 40), theirs = model(b, 'Same model, other name', 'E:/elsewhere/SHARED-MODEL.Q4_K_M.GGUF');
    model(c, 'Shared', 'D:/models/Other-Model.gguf');
    const pb = await join(a, b, await openDoor(b), 'Sam\'s PC'), pc = await join(a, c, await openDoor(c), 'Kim\'s PC');
    assert.equal((await A('/api/pool', { auto: true })).body.auto, true);
    // Nothing ahead here: the job runs here, even though another PC is free.
    const first = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.equal(first.awayId, undefined);
    await until(() => first.state === 'running' && first.partial.length > 0, 8000, 'the first job to run here');
    // Sam's PC is busy with its own work, Kim's PC is free but has a different model: the second job waits here.
    const own = b.core.jobs.submitText({ brainId: theirs, messages: hi });
    await until(() => own.state === 'running');
    await A(`/api/pool/peers/${pb.id}/check`, {});
    const second = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.equal(second.awayId, undefined, 'not sent to a busy PC, nor to a different model');
    assert.equal(second.state, 'queued');
    // A job for a model no other PC has stays as well.
    const lone = a.core.jobs.submitText({ brainId: a.text2, messages: hi });
    assert.equal(lone.awayId, undefined);
    // When Sam's PC is free again, the next look moves the waiting job there.
    await finished(b.core, own.id);
    await a.core.pool.checkAll();
    assert.equal(second.awayId, pb.brains.find(x => x.name === 'Same model, other name')!.brainId);
    const done = await finished(a.core, second.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.ranOn, 'Sam\'s PC'); assert.match(done.detail, /^ran on Sam's PC/); assert.equal(done.partial, words(20));
    assert.equal(first.state, 'running', 'it finished there while the first was still running here');
    assert.equal(usage(b), 2); assert.equal(usage(c), 0);
    assert.ok(pc.brains.length > 0);
    // While this PC's own switch is not Open, nothing is sent away: the owner's switch is never routed around.
    await a.core.ownerSwitch.pause();
    await a.core.pool.checkAll();
    const held = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.equal(held.awayId, undefined);
    await a.core.pool.checkAll();
    assert.equal(held.awayId, undefined); assert.equal(usage(b), 2);
    await a.core.jobs.stopJob(held.id); await a.core.jobs.stopJob(lone.id); await a.core.jobs.stopJob(first.id);
  } finally { await closeAll(a, b, c); }
});

test('when the other PC refuses, the job goes back in line here once and is answered here', async () => {
  const a = await makeRig(), b = await makeRig();
  try {
    const mine = model(a, 'Shared', SAME, 30, 20); model(b, 'Shared');
    await join(a, b, await openDoor(b), 'Sam\'s PC');
    await a.core.pool.set({ auto: true });
    const first = a.core.jobs.submitText({ brainId: mine, messages: hi });
    await until(() => first.state === 'running');
    // Sam turns off requests from others after this PC last looked: the refusal comes when the job is sent.
    b.core.store.setSetting('others.allowed', false);
    const second = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.ok(second.awayId, 'it was sent away');
    const done = await finished(a.core, second.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.partial, words(20));
    assert.equal(done.ranOn, undefined); assert.equal(done.awayId, undefined);
    assert.match(done.detail, /Sam's PC could not take it, so it ran here/);
    assert.equal(usage(b), 0);
    assert.equal(a.core.store.get<any>('SELECT rig, place FROM usage WHERE job_id = ?', second.id).place, 'on this PC');
    // A PC that does not answer at all: the same.
    b.core.store.setSetting('others.allowed', true);
    await a.core.pool.checkAll();
    const third = a.core.jobs.submitText({ brainId: mine, messages: hi });
    await until(() => third.state === 'running');
    await b.core.door.set({ mode: 'off' });
    const fourth = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.ok(fourth.awayId);
    const back = await finished(a.core, fourth.id);
    assert.equal(back.result, 'ok', back.detail); assert.equal(back.ranOn, undefined);
    await a.core.pool.checkAll();
    const p = a.core.pool.view().peers[0];
    assert.equal(p.reachable, false); assert.equal(p.words, 'Sam\'s PC is not answering');
    assert.ok(!a.core.brains.list().some(x => x.place === 'pool'), 'brains of a PC that does not answer are not offered');
  } finally { await closeAll(a, b); }
});

test('one hop only: what one PC sends to a second is never passed on to a third', async () => {
  const a = await makeRig(), b = await makeRig(), c = await makeRig();
  try {
    const onB = model(b, 'Shared', SAME, 40, 150); model(c, 'Shared');
    // A line: this PC is a guest at Sam's, and Sam's PC is a guest at Kim's.
    await join(b, c, await openDoor(c), 'Kim\'s PC');
    const sam = await join(a, b, await openDoor(b), 'Sam\'s PC');
    await b.core.pool.set({ auto: true, members: true });
    b.core.tools.setEnabled(false);          // so that only the hop rule is being tested here
    assert.ok(sam.brains.every(x => !/Kim/.test(x.name)), 'Sam\'s PC does not lend what it borrows from Kim');
    const busy = b.core.jobs.submitText({ brainId: onB, messages: hi });
    await until(() => busy.state === 'running');
    // A person Sam invited: with "pass on requests from people I invited" on, their waiting request goes to Kim's PC.
    const ann = (await b.core.people.accept(b.core.people.invite({ name: 'Ann' }).code)).person;
    const hers = b.core.jobs.submitText({ userId: ann.id, space: 'door', brainId: onB, messages: hi, tools: true });
    assert.ok(hers.awayId, 'a person\'s request may take one hop');
    assert.equal((await finished(b.core, hers.id)).ranOn, 'Kim\'s PC');
    assert.equal(usage(c), 1);
    await b.core.pool.checkAll();
    // The same request arriving from this PC, in the same queue and with Kim's PC free, stays on Sam's PC.
    const mine = a.core.jobs.submitText({ brainId: sam.brains.find(x => x.name === 'Shared')!.brainId, messages: hi });
    const guest = b.core.people.list().find(p => p.pc)!;
    await until(() => [...b.core.jobs.live.values()].some(j => j.userId === guest.id), 8000, 'the request to arrive');
    const atSam = [...b.core.jobs.live.values()].find(j => j.userId === guest.id)!;
    assert.equal(atSam.awayId, undefined); assert.equal(atSam.state, 'queued');
    await b.core.pool.checkAll();
    assert.equal(atSam.awayId, undefined, 'not moved by a later look either');
    assert.equal(b.core.pool.route(atSam), null);
    // It is the PC mark, kept by Sam's own rig, that decides: nothing this PC sends can change it.
    assert.equal(guest.pc, true);
    await b.core.jobs.stopJob(busy.id);
    await until(() => atSam.state === 'running' && mine.partial.length > 0, 8000, 'Sam\'s PC to answer it itself');
    assert.equal(atSam.ranOn, undefined);
    await a.core.jobs.stopJob(mine.id);
    await until(() => atSam.result === 'stopped', 4000, 'the stop to reach Sam\'s PC');
    assert.equal(usage(c), 1, 'Kim\'s PC never saw it');
    // An invitation the owner made for a PC counts as a PC even when the joiner does not say so.
    const inv = b.core.people.invite({ name: 'Quiet PC', pc: true });
    assert.equal((await b.core.people.accept(inv.code)).person.pc, true);
  } finally { await closeAll(a, b, c); }
});

test('requests that use tools, requests from invited people (unless the owner allows it), and brains at other addresses are never passed on', async () => {
  const a = await makeRig(), b = await makeRig();
  try {
    const mine = model(a, 'Shared', SAME, 40, 100); model(b, 'Shared');
    await join(a, b, await openDoor(b), 'Sam\'s PC');
    await a.core.pool.set({ auto: true });
    const busy = a.core.jobs.submitText({ brainId: mine, messages: hi });
    await until(() => busy.state === 'running');
    const ann = (await a.core.people.accept(a.core.people.invite({ name: 'Ann' }).code)).person;
    const stays = (job: any, why: string) => { assert.equal(job.awayId, undefined, why); return job; };
    const made = [
      stays(a.core.jobs.submitText({ brainId: mine, messages: hi, tools: true }), 'a request that may use tools'),
      stays(a.core.jobs.submitText({ brainId: mine, messages: hi, tools: ['calculate'] }), 'a request that may use one tool'),
      stays(a.core.jobs.submitText({ userId: ann.id, brainId: mine, messages: hi }), 'a request from an invited person'),
    ];
    // A brain that is at another address (here, one on the internet) is not this PC's card to share out.
    const cloud = a.core.brains.add({ name: 'Cloud', kind: 'openai', config: { url: 'https://api.example.com/v1', model: 'shared-model.q4_k_m' } }).row.id;
    assert.equal(a.core.pool.route({ ...made[0], useTools: false, brainId: cloud } as any), null);
    assert.equal(a.core.pool.route({ ...made[0], useTools: false, workspaceId: '0123456789ab' } as any), null);
    assert.ok(a.core.pool.route({ ...made[0], useTools: false } as any), 'the same request without tools would go');
    await a.core.pool.checkAll();
    for (const j of made) stays(j, 'not moved by a later look');
    for (const j of made) await a.core.jobs.stopJob(j.id);
    // With tools turned off altogether, a request that asked for them has none to use, and may go.
    // With "pass on requests from people I invited" on, Ann's may go too.
    a.core.tools.setEnabled(false);
    await a.core.pool.set({ members: true });
    a.core.tools.setEnabled(true);      // an invited person's request goes with tools on too, as long as none was used yet
    const hers = a.core.jobs.submitText({ userId: ann.id, brainId: mine, messages: hi, tools: true });
    assert.ok(hers.awayId);
    assert.equal(a.core.pool.route({ ...hers, awayId: undefined, toolSteps: 1 } as any), null, 'not once a tool was used');
    const done = await finished(a.core, hers.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.ranOn, 'Sam\'s PC');
    // What the other PC answers is only ever text: it cannot ask this PC to use a tool.
    assert.equal(done.toolSteps, 0); assert.ok(!done.messages?.some((m: any) => m.toolCalls));
    await a.core.jobs.stopJob(busy.id);
  } finally { await closeAll(a, b); }
});

test('the other PC\'s daily limit, its owner\'s pause and its switches are respected, and said in plain words', async () => {
  const a = await makeRig(), b = await makeRig({ delay: 40 });
  try {
    // Sam puts PCs in a group of their own, with one request a day.
    const group = b.core.people.addGroup({ name: 'PCs in my pool', dailyJobs: 1 });
    const peer = await join(a, b, await openDoor(b), 'Sam\'s PC', { groupId: group.id });
    const lent = peer.brains.find(x => x.name === 'Text 1GB')!.brainId;
    const ask = async () => finished(a.core, a.core.jobs.submitText({ brainId: lent, messages: hi }).id);
    const words1 = () => a.core.pool.view().peers[0].words;
    assert.equal((await ask()).result, 'ok');
    const over = await ask();
    assert.equal(over.result, 'failed'); assert.equal(over.detail, 'Sam\'s PC has reached today\'s limit for you'); assert.equal(over.retries, 0);
    await until(() => words1() === 'Sam\'s PC has reached today\'s limit for you', 4000, 'the screens to say so');
    assert.equal(usage(b), 1, 'nothing more ran there');
    b.core.people.updateGroup(group.id, { dailyJobs: 100 });
    // Sam pauses this PC as a guest.
    const guest = b.core.people.list().find(p => p.pc)!;
    b.core.people.update(guest.id, { paused: true });
    await a.core.pool.checkAll();
    assert.match((await ask()).detail, /^Sam's PC is not letting this PC in/);
    b.core.people.update(guest.id, { paused: false });
    // Sam turns off requests from others.
    b.core.store.setSetting('others.allowed', false);
    await a.core.pool.checkAll();
    assert.equal((await ask()).detail, 'Sam\'s PC is not taking requests from other PCs right now');
    b.core.store.setSetting('others.allowed', true);
    // Sam presses Pause on his own PC: nothing is sent to wait there.
    await b.core.ownerSwitch.pause();
    await a.core.pool.checkAll();
    assert.equal(words1(), 'Sam\'s PC is paused by its owner right now');
    assert.equal((await ask()).detail, 'Sam\'s PC is paused by its owner right now');
    assert.equal(b.core.jobs.live.size, 0);
    await b.core.ownerSwitch.resume();
    await a.core.pool.checkAll();
    assert.equal(words1(), 'Reachable');
    // Sam presses Pause while this PC's request is being answered: it ends here with the reason, and is not left waiting there.
    const job = a.core.jobs.submitText({ brainId: lent, messages: hi });
    await until(() => job.partial.length > 0, 8000, 'the first words');
    await b.core.ownerSwitch.pause();
    const cut = await finished(a.core, job.id);
    assert.equal(cut.result, 'failed'); assert.equal(cut.detail, 'Sam\'s PC was paused by its owner before the answer was finished');
    await until(() => b.core.jobs.live.size === 0, 4000, 'the request to be let go there');
  } finally { await closeAll(a, b); }
});

test('removing a PC throws its key away, takes its brains off the list and is written in the record of changes', async () => {
  const a = await makeRig(), b = await makeRig(); const A = api(a);
  try {
    const linkB = await openDoor(b);
    const peer = await join(a, b, linkB, 'Sam\'s PC');
    const lent = peer.brains[0].brainId;
    assert.ok((await A('/api/state')).body.brains.some((x: any) => x.id === lent));
    const oldKey = Object.values(JSON.parse(fs.readFileSync(path.join(a.dir, 'pool-keys.json'), 'utf8')))[0] as string;
    assert.equal((await fetch(linkB + 'api/me', { headers: { Authorization: 'Bearer ' + oldKey } })).status, 200);
    const told = watch(() => linkB + 'api/sign-out');
    try {
      assert.equal((await A('/api/pool/peers/ffffffff', undefined, 'DELETE')).status, 404);
      assert.equal((await A(`/api/pool/peers/${peer.id}`, undefined, 'DELETE')).status, 200);
      assert.equal(told.n, 1, 'the other PC was told');
    } finally { told.done(); }
    assert.equal((await fetch(linkB + 'api/me', { headers: { Authorization: 'Bearer ' + oldKey } })).status, 401, 'the other PC no longer takes the key');
    assert.deepEqual((await A('/api/pool')).body.peers, []);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(a.dir, 'pool-keys.json'), 'utf8')), {});
    assert.ok(!(await A('/api/state')).body.brains.some((x: any) => x.place === 'pool'));
    assert.equal((await A('/api/chat', { brainId: lent, messages: hi })).status, 400);
    assert.equal((await A(`/api/pool/peers/${peer.id}/check`, {})).status, 404);
    const changes = (await A('/api/safety')).body.changes.map((c: any) => c.what);
    assert.ok(changes.includes('A PC was removed from your pool: Sam\'s PC'), changes.join(' | '));
    // The pool brains of a PC cannot be changed or removed like the owner's own brains.
    const again = await join(a, b, linkB, 'Sam again');
    assert.equal((await A('/api/brains/' + again.brains[0].brainId, { name: 'Mine now' }, 'PATCH')).status, 400);
    assert.equal((await A('/api/brains/' + again.brains[0].brainId, undefined, 'DELETE')).body.removed, false);
    assert.ok(a.core.brains.get(again.brains[0].brainId));
  } finally { await closeAll(a, b); }
});

// ---------- what the independent review found, each kept closed by a test

/** A stand-in for another PC's door that misbehaves in one chosen way. It never finishes a request by itself. */
async function oddPeer(how: 'quiet' | 'no-line' | 'drip' | 'too-much' | 'bad-picture') {
  const id = crypto.randomUUID(); const got = { stops: 0, asked: 0 };
  const lines = new Set<http.ServerResponse>();
  const say = (event: string, data: unknown) => { for (const r of lines) r.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const server = http.createServer(async (req, res) => {
    const json = (s: number, d: unknown) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    for await (const _ of req) { /* the body is not needed */ }
    const p = req.url ?? '';
    if (p === '/api/join') return json(200, { name: 'x', key: 'atlas_' + 'k'.repeat(43) });
    if (p === '/api/me') return json(200, { taking: true, rigState: 'open', dailyLimit: 100, today: 0, brains: [{ id: 'b1', name: 'Shared', makes: how === 'bad-picture' ? 'pictures' : 'answers', model: 'shared-model.q4_k_m', here: true }] });
    if (p === '/api/queue') return json(200, { waiting: 0, running: 0, mine: [] });
    if (p === '/api/events') {
      if (how === 'no-line') return json(429, { error: 'Too many open pages' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(': connected\n\n'); lines.add(res);
      // Signs of life that are not progress: "still here" lines, and the same news about the request over and over.
      const t = setInterval(() => { res.write(': still here\n\n'); if (got.asked) { say('job', { id, state: 'running' }); if (how === 'drip') say('delta', { id, text: 'x' }); } }, 40);
      res.on('close', () => { clearInterval(t); lines.delete(res); });
      return;
    }
    if (p === '/api/chat' || p === '/api/picture') {
      got.asked++;
      if (how === 'too-much') setTimeout(() => say('finished', { id, result: 'ok', text: 'y'.repeat(2_200_000) }), 60);
      if (how === 'bad-picture') setTimeout(() => say('finished', { id, result: 'ok' }), 60);
      return json(200, { id, state: 'queued' });
    }
    if (p === `/api/jobs/${id}`) return json(200, { id, state: 'running', text: '' });
    if (p === `/api/jobs/${id}/stop`) { got.stops++; return json(200, { stopped: true }); }
    if (p === `/api/pictures/${id}.png`) {
      // Starts like a PNG, but says it is nothing wide.
      const png = Buffer.alloc(64); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png); png.writeUInt32BE(13, 8); png.write('IHDR', 12, 'latin1'); png.writeUInt32BE(0, 16); png.writeUInt32BE(64, 20);
      res.writeHead(200, { 'Content-Type': 'image/png' }); return void res.end(png);
    }
    json(404, {});
  });
  sealFake(server, 'AAAA', 'atlas_' + 'k'.repeat(43));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  return { link: `http://127.0.0.1:${(server.address() as any).port}/`, got, close: () => { (server as any).closeAllConnections?.(); server.close(); } };
}
const order = (rig: Rig) => rig.core.governor.snapshot().queue.map((q: any) => q.id);

test('a job that comes back from the pool takes its own place in line, never ahead of the owner', async () => {
  const a = await makeRig(), b = await makeRig();
  try {
    const mine = model(a, 'Shared', SAME, 40, 100); model(b, 'Shared');
    await join(a, b, await openDoor(b), 'Sam\'s PC');
    await a.core.pool.set({ auto: true, members: true });
    const ann = (await a.core.people.accept(a.core.people.invite({ name: 'Ann' }).code)).person;
    const busy = a.core.jobs.submitText({ brainId: mine, messages: hi });
    await until(() => busy.state === 'running');
    const own = a.core.jobs.submitText({ brainId: mine, messages: hi, tools: true });     // the owner's, waiting here
    b.core.store.setSetting('others.allowed', false);                                     // Sam will refuse
    const hers = a.core.jobs.submitText({ userId: ann.id, brainId: mine, messages: hi });
    assert.ok(hers.awayId, 'it was sent away');
    await until(() => !hers.awayId && order(a).includes(hers.id), 8000, 'it to come back');
    assert.deepEqual(order(a), [own.id, hers.id], 'the owner\'s request is still first');
    // A request with no words in it is not sent to another PC at all.
    const peer = a.core.pool.view().peers[0];
    b.core.store.setSetting('others.allowed', true); await a.core.pool.checkAll();
    const empty = await finished(a.core, a.core.jobs.submitText({ brainId: peer.brains.find(x => x.name === 'Shared')!.brainId, messages: [{ role: 'user', content: '  \n ' }] }).id);
    assert.equal(empty.detail, 'There are no words in this request to send to another PC'); assert.equal(usage(b), 0);
    for (const j of [hers, own, busy]) await a.core.jobs.stopJob(j.id);
  } finally { await closeAll(a, b); }
});

test('another PC cannot hold a job for ever: signs of life are not progress, and there is a limit in all', async () => {
  const a = await makeRig(); const A = api(a);
  const peers = { quiet: await oddPeer('quiet'), noLine: await oddPeer('no-line'), drip: await oddPeer('drip'), tooMuch: await oddPeer('too-much'), badPicture: await oddPeer('bad-picture') };
  try {
    await a.core.pool.set({ on: true });
    a.core.pool.limits = { firstMs: 500, quietMs: 700, textMs: 2200, pictureMs: 2200 };
    const lent: Record<string, string> = {};
    for (const [name, p] of Object.entries(peers)) {
      const r = await A('/api/pool/peers', { name, link: p.link, code: 'AAAA' });
      assert.equal(r.status, 200, JSON.stringify(r.body)); lent[name] = r.body.brains[0].brainId;
    }
    const start = Date.now();
    const ask = (name: string) => finished(a.core, (name === 'badPicture' ? a.core.jobs.submitImage({ brainId: lent[name], prompt: 'a lighthouse' }) : a.core.jobs.submitText({ brainId: lent[name], messages: hi })).id);
    const [quiet, noLine, drip, tooMuch, badPicture] = await Promise.all(['quiet', 'noLine', 'drip', 'tooMuch', 'badPicture'].map(ask));
    assert.equal(quiet.detail, 'quiet went quiet, so the request was stopped there'); assert.equal(peers.quiet.got.stops, 1);
    assert.equal(noLine.detail, 'noLine went quiet, so the request was stopped there'); assert.equal(peers.noLine.got.stops, 1);
    assert.equal(drip.detail, 'drip took too long, so the request was stopped there'); assert.ok(drip.partial.length > 5); assert.equal(peers.drip.got.stops, 1);
    assert.equal(tooMuch.detail, 'tooMuch sent more than an answer may hold'); assert.equal(tooMuch.partial, '');
    assert.equal(badPicture.detail, 'badPicture did not send a proper picture'); assert.equal(badPicture.pictureFile, undefined);
    for (const j of [quiet, noLine, drip, tooMuch, badPicture]) assert.equal(j.result, 'failed');
    assert.ok(Date.now() - start < 6000, 'none of them was held longer than the limits');
    // A job the shared queue sent to a PC that then says nothing comes back, and is answered here.
    const mine = model(a, 'Shared', SAME, 15, 20);
    await a.core.pool.set({ auto: true });
    const busy = a.core.jobs.submitText({ brainId: mine, messages: hi });
    await until(() => busy.state === 'running');
    const sent = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.equal(sent.awayId, lent.quiet);
    const back = await finished(a.core, sent.id);
    assert.equal(back.result, 'ok', back.detail); assert.equal(back.partial, words(20)); assert.match(back.detail, /quiet could not take it, so it ran here/);
  } finally { for (const p of Object.values(peers)) p.close(); await a.close(); }
});

test('when the owner\'s switch leaves Open, jobs the pool sent away come home, and no job on another PC keeps this PC from holding', async () => {
  const a = await makeRig(), b = await makeRig({ delay: 60 });
  try {
    const mine = model(a, 'Shared', SAME, 25, 40); model(b, 'Shared', SAME, 40, 60);
    const peer = await join(a, b, await openDoor(b), 'Sam\'s PC');
    await a.core.pool.set({ auto: true });
    const first = a.core.jobs.submitText({ brainId: mine, messages: hi });
    await until(() => first.state === 'running');
    const sent = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.ok(sent.awayId);
    await until(() => sent.partial.length > 0, 8000, 'words from the other PC');
    const there = [...b.core.jobs.live.values()][0];
    const picked = a.core.jobs.submitText({ brainId: peer.brains.find(x => x.name === 'Text 1GB')!.brainId, messages: hi });
    await until(() => picked.partial.length > 0, 8000, 'the picked brain to answer');
    assert.equal(await a.core.ownerSwitch.drain(), 'draining');
    // The job that was sent away is back in line here, with nothing of what the other PC wrote, and is stopped there.
    assert.equal(sent.awayId, undefined); assert.equal(sent.state, 'queued'); assert.equal(sent.partial, ''); assert.equal(sent.ranOn, undefined);
    assert.equal(there.result, 'stopped');
    // The local job finishes and this PC holds, while the brain the owner picked on the other PC is still answering.
    await until(() => a.core.ownerSwitch.state === 'held', 8000, 'this PC to hold');
    assert.equal(picked.state, 'running');
    assert.equal((await finished(a.core, picked.id)).result, 'ok');
    assert.equal(sent.state, 'queued');
    await a.core.ownerSwitch.resume();
    const done = await finished(a.core, sent.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.partial, words(40));
    assert.match(done.detail, /stopped on Sam's PC and started again on this PC/); assert.ok(!/ran on/.test(done.detail));
  } finally { await closeAll(a, b); }
});

test('removing a PC cuts what it was doing for this one, and jobs that were waiting for it are settled in plain words', async () => {
  const a = await makeRig(), b = await makeRig(); const A = api(a);
  try {
    const mine = model(a, 'Shared', SAME, 40, 100); model(b, 'Shared', SAME, 40, 80);
    const peer = await join(a, b, await openDoor(b), 'Sam\'s PC');
    const lent = peer.brains.find(x => x.name === 'Shared')!.brainId;
    await a.core.pool.set({ auto: true });
    a.core.mesh.stop();        // no live news here: it would say at once that the other PC is busier than this one
    // Two requests on a brain the owner picked there, a third waiting for it, and one the shared queue wants to send there.
    const p1 = a.core.jobs.submitText({ brainId: lent, messages: hi }), p2 = a.core.jobs.submitText({ brainId: lent, messages: hi });
    await until(() => p1.partial.length > 0 && p2.state === 'running', 8000, 'the first words');
    const p3 = a.core.jobs.submitText({ brainId: lent, messages: hi });
    const busy = a.core.jobs.submitText({ brainId: mine, messages: hi });
    await until(() => busy.state === 'running');
    const sent = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.equal(sent.awayId, lent); assert.equal(p3.state, 'queued'); assert.equal(sent.state, 'queued');
    assert.equal((await A(`/api/pool/peers/${peer.id}`, undefined, 'DELETE')).status, 200);
    for (const j of [p1, p2]) { assert.equal(j.result, 'failed'); assert.equal(j.detail, 'Sam\'s PC is no longer in your pool'); }
    const had = p1.partial.length;
    await until(() => !!p3.result && !sent.awayId, 5000, 'the waiting jobs to be settled');
    assert.equal(p3.result, 'failed'); assert.match(p3.detail, /^"Shared on Sam's PC" is not on offer any more/);
    // The job the shared queue had sent there is simply back in line here.
    assert.equal(sent.result, undefined); assert.equal(sent.state, 'queued'); assert.deepEqual(order(a), [sent.id]);
    await until(() => b.core.jobs.live.size === 0, 4000, 'the other PC to stop');
    assert.equal(p1.partial.length, had, 'nothing more was taken from the removed PC');
    await a.core.jobs.stopJob(busy.id);
    const done = await finished(a.core, sent.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.ranOn, undefined);
  } finally { await closeAll(a, b); }
});

test('words another PC wrote are never what this PC\'s model carries on from, and turning the pool off tells the other PC to stop', async () => {
  const a = await makeRig(), b = await makeRig(); const A = api(a);
  try {
    const mine = model(a, 'Shared', SAME, 25, 60); model(b, 'Shared', SAME, 40, 60);
    await join(a, b, await openDoor(b), 'Sam\'s PC');
    await a.core.pool.set({ auto: true });
    const away = async () => {
      const busy = a.core.jobs.submitText({ brainId: mine, messages: hi });
      await until(() => busy.state === 'running');
      const sent = a.core.jobs.submitText({ brainId: mine, messages: hi });
      assert.ok(sent.awayId);
      await until(() => sent.partial.length > 0, 8000, 'words from the other PC');
      return { busy, sent, there: [...b.core.jobs.live.values()][0] };
    };
    // Pause and Resume.
    const one = await away();
    await a.core.jobs.pauseRunning(j => j.id === one.sent.id);
    assert.equal(one.sent.state, 'paused'); assert.equal(one.sent.partial, ''); assert.equal(one.sent.awayId, undefined);
    assert.equal(JSON.parse(a.core.store.get<any>('SELECT checkpoint FROM jobs WHERE id = ?', one.sent.id).checkpoint).partial, '', 'nor is it saved');
    await until(() => one.there.result === 'stopped', 4000, 'the other PC to stop');
    await a.core.jobs.stopJob(one.busy.id);
    a.core.jobs.resumePaused();
    const done = await finished(a.core, one.sent.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.partial, words(60)); assert.ok(done.restarts >= 1);
    assert.match(done.detail, /stopped on Sam's PC and started again on this PC/);
    // Turning the pool off: the other PC is told to stop before this PC goes silent, and the job starts again here.
    await a.core.pool.checkAll();
    const two = await away();
    assert.equal((await A('/api/pool', { on: false })).body.on, false);
    assert.equal(two.there.result, 'stopped', 'it was told before the pool went off');
    assert.equal(two.sent.partial, ''); assert.equal(two.sent.awayId, undefined); assert.equal(two.sent.result, undefined);
    await a.core.jobs.stopJob(two.busy.id);
    const home = await finished(a.core, two.sent.id);
    assert.equal(home.result, 'ok', home.detail); assert.equal(home.partial, words(60));
  } finally { await closeAll(a, b); }
});

test('the owner can say for each PC whether work is sent there by itself, since a PC reports its own load and models', async () => {
  const a = await makeRig(), b = await makeRig(); const A = api(a);
  try {
    const mine = model(a, 'Shared', SAME, 40, 100); model(b, 'Shared');
    const peer = await join(a, b, await openDoor(b), 'Sam\'s PC');
    await a.core.pool.set({ auto: true });
    assert.equal((await A('/api/pool')).body.peers[0].auto, true);
    assert.equal((await A(`/api/pool/peers/${peer.id}`, { auto: 'no' }, 'PATCH')).status, 400);
    assert.equal((await A(`/api/pool/peers/${peer.id}`, { auto: false }, 'PATCH')).body.auto, false);
    const busy = a.core.jobs.submitText({ brainId: mine, messages: hi });
    await until(() => busy.state === 'running');
    const stays = a.core.jobs.submitText({ brainId: mine, messages: hi });
    assert.equal(stays.awayId, undefined, 'a free PC with the same model, but the owner said no');
    await a.core.pool.checkAll();
    assert.equal(stays.awayId, undefined);
    // Said yes again, the same waiting job may go.
    assert.equal((await A(`/api/pool/peers/${peer.id}`, { auto: true, name: 'Kim\'s PC' }, 'PATCH')).body.name, 'Kim\'s PC');
    await a.core.pool.checkAll();
    assert.ok(stays.awayId);
    assert.equal((await finished(a.core, stays.id)).ranOn, 'Kim\'s PC');
    assert.ok((await A('/api/state')).body.brains.some((x: any) => x.name === 'Shared on Kim\'s PC'));
    const changes = (await A('/api/safety')).body.changes.map((c: any) => c.what);
    assert.ok(changes.includes('Sending work by itself to a PC in your pool was turned off: Sam\'s PC'), changes.join(' | '));
    // With a PIN set, the choice and a check of the other PC both need it.
    await a.core.jobs.stopJob(busy.id);
    await A('/api/safety/pin', { pin: '4071' });
    assert.equal((await A(`/api/pool/peers/${peer.id}`, { auto: false }, 'PATCH')).status, 423);
    assert.equal((await A(`/api/pool/peers/${peer.id}/check`, {})).status, 423);
    assert.equal(a.core.pool.view().peers[0].auto, true);
    // A key file that cannot be read is never written over.
    fs.writeFileSync(path.join(a.dir, 'pool-keys.json'), '{ not json');
    await assert.rejects(a.core.pool.remove(peer.id), /cannot be read, so nothing was changed/);
    assert.equal(fs.readFileSync(path.join(a.dir, 'pool-keys.json'), 'utf8'), '{ not json'); assert.equal(a.core.pool.view().peers.length, 1);
  } finally { await closeAll(a, b); }
});
