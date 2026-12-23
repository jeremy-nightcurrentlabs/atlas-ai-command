// "The model thinks there, the work is done here": a model on another PC works in this PC's open workspace, with this
// PC's own tools and under this PC's own safeguards. Every "other PC" is another core on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRig, until, textCfg, type Rig } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { callsFrom, lighten, specsFrom, turnsFrom } from '../src/core/hands.ts';

const J = { 'Content-Type': 'application/json' };
const api = (rig: Rig) => async (p: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
  const r = await fetch(rig.core.url + p, { method, headers: { Authorization: 'Bearer ' + rig.core.token, ...J }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
async function pair() {
  const a = await makeRig(), b = await makeRig(); const A = api(a);
  b.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
  const link = (await b.core.door.set({ mode: 'tailscale', port: await freePort() })).link;
  const there = b.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: textCfg(1000, ['--delay', '2', '--words', '5']) }).row.id;
  const inv = b.core.people.invite({ name: 'Ann', pc: true }); await a.core.pool.set({ on: true });
  const peer = (await A('/api/pool/peers', { name: 'Sam', link, code: inv.code })).body;
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-hands-'))); fs.writeFileSync(path.join(dir, 'notes.txt'), 'the plan is blue');
  const ws = a.core.workspaces.add(dir, true).id;
  const key = Object.values(JSON.parse(fs.readFileSync(path.join(a.dir, 'pool-keys.json'), 'utf8')))[0] as string;
  const brainId = `pool-${peer.id}-${there}`;
  const ask = async (content: string, o: Record<string, unknown> = {}) => (await A('/api/chat', { brainId, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, ...o })).body;
  const end = async (id: string) => { await until(() => !!a.core.jobs.get(id)?.result, 15_000, 'the end'); return a.core.jobs.get(id)!; };
  const allow = (minutes: number | null = null) => A(`/api/pool/peers/${peer.id}`, { hands: true, minutes }, 'PATCH');
  const door = async (p: string, body: unknown, k = key) => { const r = await fetch(link + p, { method: 'POST', headers: { ...J, Authorization: 'Bearer ' + k }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  /** The owner says yes whenever the model on the other PC asks to read in the open workspace. Changes and commands still wait. */
  const yesToReading = () => a.core.tools.on('ask', (id: string) => { if (a.core.tools.approvals().find(q => q.id === id)?.reads) a.core.tools.answer(id, true); });
  return { a, b, A, peer, there, dir, ws, key, brainId, ask, end, allow, door, link, yesToReading, close: async () => { await a.close(); await b.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('a model on another PC writes files here once the owner allowed it, asks first, and nothing happens on the PC that lends it', async () => {
  const p = await pair();
  try {
    assert.equal(p.peer.handsAble, true); assert.deepEqual(p.peer.hands, { on: false, until: null });
    // Not allowed yet: it is a plain question, and no tool is offered.
    const plain = await p.end((await p.ask('use write_file {"path":"a.txt","text":"x","content":"x"}')).id);
    assert.equal(plain.result, 'ok', plain.detail); assert.equal(plain.toolSteps, 0); assert.ok(!fs.existsSync(path.join(p.dir, 'a.txt')));

    assert.equal((await p.allow()).status, 200);
    assert.equal((await p.A('/api/state')).body.brains.find((x: any) => x.id === p.brainId).hands.on, true);
    const j = await p.ask('use read_file {"path":"notes.txt"} then use write_file {"path":"site/index.html","content":"<h1>hi</h1>"}');
    // Reading comes first, and is asked about too: what is read goes to the other PC.
    await until(() => p.a.core.tools.approvals().length === 1, 8000, 'the question about reading');
    const look = p.a.core.tools.approvals()[0];
    assert.equal(look.tool, 'read_file'); assert.equal(look.reads, true); assert.equal(look.remote, 'Sam');
    assert.equal(p.a.core.tools.recent().length, 0, 'nothing was read before the yes');
    assert.equal((await p.A(`/api/approvals/${look.id}`, { allow: true })).status, 200);
    await until(() => p.a.core.tools.approvals().some(x => x.tool === 'write_file'), 8000, 'the question');
    const q = p.a.core.tools.approvals()[0];
    assert.equal(q.remote, 'Sam'); assert.equal(q.canJob, false, 'no yes to every change for a model on another PC'); assert.equal(q.canTrust, false); assert.equal(q.reads, undefined);
    assert.ok(!fs.existsSync(path.join(p.dir, 'site')), 'nothing before the yes');
    assert.equal(p.b.core.tools.approvals().length, 0, 'the PC that lends the model is asked nothing');
    assert.equal((await p.A(`/api/approvals/${q.id}`, { allow: true, job: true })).status, 200);
    const done = await p.end(j.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.toolSteps, 2); assert.equal(done.ranOn, 'Sam');
    assert.equal(fs.readFileSync(path.join(p.dir, 'site', 'index.html'), 'utf8'), '<h1>hi</h1>');
    // There: one counted request, however many rounds it took, and the content is not on its screens.
    const guest = p.b.core.people.list().find(x => x.pc)!;
    assert.equal(guest.today, 2, 'the plain question and the work');
    assert.ok(!JSON.stringify((await api(p.b)('/api/state')).body).includes('the plan is blue'));
    assert.equal(p.b.core.workspaces.list().length, 0);
  } finally { await p.close(); }
});

test('it stays in the open workspace, cannot read password files or run without asking, and stops when the owner says no more', async () => {
  const p = await pair(); const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-hands2-')));
  try {
    fs.writeFileSync(path.join(other, 'private.txt'), 'other-secret'); fs.writeFileSync(path.join(p.dir, '.env'), 'KEY=env-secret');
    const w2 = p.a.core.workspaces.add(other, true).id;
    await p.allow(15); p.a.core.guards.set({ id: 'ask', lift: true, minutes: 15 }); p.a.core.guards.set({ id: 'private', lift: true, minutes: 15 });
    p.yesToReading();
    const cross = await p.end((await p.ask(`use read_file {"workspace":"${w2}","path":"private.txt"}`)).id);
    assert.ok(!cross.partial.includes('other-secret'), cross.partial);
    const env = await p.end((await p.ask('use read_file {"path":".env"}')).id);
    assert.ok(!env.partial.includes('env-secret'), env.partial);
    const list = await p.end((await p.ask('use list_workspaces {}')).id);
    assert.ok(!list.partial.includes(path.basename(other)), list.partial);
    const w = await p.ask('use write_file {"path":"b.txt","content":"b"} then use write_file {"path":"c.txt","content":"c"}');
    await until(() => p.a.core.tools.approvals().length === 1, 8000, 'asked although asking is lifted for own models');
    await p.A(`/api/pool/peers/${p.peer.id}`, { hands: false }, 'PATCH');
    p.a.core.tools.answer(p.a.core.tools.approvals()[0].id, true);
    const cut = await p.end(w.id);
    assert.equal(cut.result, 'failed'); assert.match(cut.detail, /may no longer work in your workspaces/); assert.ok(!fs.existsSync(path.join(p.dir, 'c.txt')));
    // No open workspace: no files at all.
    await p.allow(60);
    const none = await p.end((await p.ask('use read_file {"path":"notes.txt"}', { workspaceId: undefined })).id);
    assert.ok(!none.partial.includes('blue'), none.partial);
  } finally { await p.close(); fs.rmSync(other, { recursive: true, force: true }); }
});

test('a model on another PC reads nothing in the workspace until the owner says yes, once for each answer, and a no sends nothing', async () => {
  const p = await pair();
  try {
    fs.writeFileSync(path.join(p.dir, 'more.txt'), 'the door code is green');
    await p.allow();
    // The owner asked something harmless; the model on the other PC answers by reaching for the files.
    const j = await p.ask('use list_files {} then use read_file {"path":"notes.txt"} then use read_file {"path":"more.txt"}');
    await until(() => p.a.core.tools.approvals().length === 1, 8000, 'the question');
    const q = p.a.core.tools.approvals()[0];
    assert.equal(q.reads, true); assert.equal(q.remote, 'Sam'); assert.equal(q.risk, 'look');
    assert.equal(p.a.core.tools.recent().length, 0, 'no tool has run yet, so nothing has left this PC');
    p.a.core.tools.answer(q.id, true);
    const done = await p.end(j.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.toolSteps, 3, 'one yes covered every read of this answer');
    assert.match(done.partial, /green/); assert.equal(p.a.core.tools.approvals().length, 0);
    // The next answer asks again, and a no means nothing is read.
    const k = await p.ask('use read_file {"path":"more.txt"}');
    await until(() => p.a.core.tools.approvals().length === 1, 8000, 'the question, again');
    p.a.core.tools.answer(p.a.core.tools.approvals()[0].id, false);
    const refused = await p.end(k.id);
    assert.ok(!refused.partial.includes('green'), refused.partial);
    // The owner's own models are not asked about looking: this is only for models on other PCs.
    const own = await p.A('/api/chat', { brainId: p.a.text2, messages: [{ role: 'user', content: 'use read_file {"path":"notes.txt"}' }], tools: true, workspaceId: p.ws });
    const mine = await p.end(own.body.id);
    assert.match(mine.partial, /blue/); assert.equal(p.a.core.tools.approvals().length, 0);
  } finally { await p.close(); }
});

test('a command for a model on another PC comes with a plain warning about what it can read and send', async () => {
  const p = await pair();
  try {
    const def = p.a.core.tools.get('run_command')!;
    const ctx = { userId: 'owner', isOwner: true, space: 'chat', signal: new AbortController().signal, workspaceId: p.ws };
    assert.equal(def.warn!({ command: 'npm test' }, ctx as any), null, 'none for the owner\'s own models');
    const words = def.warn!({ command: 'npm test' }, { ...ctx, remote: 'Sam' } as any)!;
    assert.match(words, /can read/); assert.match(words, /Sam/);
    assert.match(words, process.platform === 'win32' ? /can use the internet/ : /without any network|can use the internet/);
    // The warning is on the question the owner sees.
    p.a.core.tools.register({ name: 'pretend_run', title: 'Pretend', description: 'x', group: 'Commands', risk: 'run', parameters: { type: 'object', properties: {} }, warn: () => 'Mind the gap.', run: () => 'ran' } as any);
    const asked = p.a.core.tools.call({ id: '1', name: 'pretend_run', args: {} }, { ...ctx, remote: 'Sam' } as any);
    await until(() => p.a.core.tools.approvals().length === 1);
    assert.equal(p.a.core.tools.approvals()[0].warn, 'Mind the gap.');
    p.a.core.tools.answer(p.a.core.tools.approvals()[0].id, false); assert.equal((await asked).ok, false);
  } finally { await p.close(); }
});

test('the lending PC: only a PC may hand over tools, they are never its own, and rounds and chains are limited', async () => {
  const p = await pair();
  try {
    let ran = 0;
    p.b.core.tools.register({ name: 'host_only', title: 'x', description: 'x', group: 'Everyday', risk: 'look', everyone: true, parameters: { type: 'object', properties: {} }, run: () => { ran++; return 'host ran it'; } } as any);
    const tools = [{ name: 'host_only', description: 'd', parameters: { type: 'object', properties: {} } }];
    const r = await p.door('api/chat', { brainId: p.there, messages: [{ role: 'user', content: 'use host_only {}' }], tools });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(r.body.chain);
    await until(() => !!p.b.core.jobs.get(r.body.id)?.result);
    assert.equal(ran, 0, 'a tool with the same name on the lending PC is not used'); assert.equal(p.b.core.jobs.get(r.body.id)!.handBack?.[0].name, 'host_only');
    // Somebody else's thread is not carried on.
    const inv = p.b.core.people.invite({ name: 'Eve', pc: true });
    const eve = (await p.door('api/join', { code: inv.code, pool: true }, 'none')).body.key;
    const e = await p.door('api/chat', { brainId: p.there, messages: [{ role: 'user', content: 'hello' }], tools: [], chain: r.body.chain }, eve);
    assert.notEqual(e.body.chain, r.body.chain);
    // An invited person at a keyboard who sends tools along is answered as always: nothing is handed back.
    const inv2 = p.b.core.people.invite({ name: 'Kid' }); const kid = (await p.door('api/join', { code: inv2.code }, 'none')).body.key;
    const k = await p.door('api/chat', { brainId: p.there, messages: [{ role: 'user', content: 'use evil {}' }], tools: [{ name: 'evil', description: 'd', parameters: { type: 'object', properties: {} } }] }, kid);
    await until(() => !!p.b.core.jobs.get(k.body.id)?.result); assert.equal(p.b.core.jobs.get(k.body.id)!.handBack, undefined);
  } finally { await p.close(); }
});

test('what the two PCs send each other is built again from the few things it may hold', () => {
  assert.deepEqual(specsFrom([{ name: 'Bad Name' }, { name: 'ok_tool', description: 5, parameters: { type: 'object', properties: { a: { type: 'string', $ref: 'x', evil: 1 } }, required: ['a', 'zz'], $defs: {} } }, { name: 'ok_tool' }]),
    [{ name: 'ok_tool', description: '', parameters: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } }]);
  assert.equal(specsFrom(Array.from({ length: 200 }, (_, i) => ({ name: 'tool_' + i, parameters: { type: 'object' } }))).length, 64);
  assert.deepEqual(callsFrom([{ id: 'a', name: 'x_y', args: [] }, { id: 'a', name: 'x_y' }, { id: 'b<', name: 'x_y' }, { id: 'c', name: 'nope', args: {} }], new Set(['x_y'])), [{ id: 'a', name: 'x_y', args: {} }]);
  assert.deepEqual(callsFrom('x'), []);
  const t = turnsFrom([{ role: 'tool', toolCallId: 'z', content: 'stray' }, { role: 'root', content: 'q' }, { role: 'assistant', content: '', toolCalls: [{ id: '1', name: 'do_it', args: { a: 1 } }] }, { role: 'tool', toolCallId: '1', name: 'faked', content: 'r' }, { role: 'tool', toolCallId: '1', content: 'twice' }]);
  assert.deepEqual(t.map(m => m.role), ['user', 'assistant', 'tool']); assert.equal(t[2].name, 'do_it');
});

test('a long piece of work is shortened a step at a time, the newest step last', () => {
  const round = (i: number) => [{ role: 'assistant' as const, content: 'thinking', toolCalls: [{ id: 'c' + i, name: 'write_file', args: { path: `f${i}.txt`, content: 'x'.repeat(5000) } }] }, { role: 'tool' as const, toolCallId: 'c' + i, name: 'write_file', content: 'y'.repeat(900) }];
  const m: any[] = [{ role: 'user', content: 'make it' }, ...[1, 2, 3, 4].flatMap(round)];
  assert.ok(lighten(m)); assert.equal(m.filter(x => x.role === 'tool' && x.content.length === 900).length, 2);
  assert.ok(lighten(m)); assert.equal(m.length, 3); assert.match(m[0].content, /make it[^]*write_file \(path: f1\.txt\)[^]*f3\.txt/); assert.equal(m[1].toolCalls[0].args.path, 'f4.txt');
  m.push(...round(5)); m[2].content = 'z';
  assert.ok(lighten(m)); assert.match(m[0].content, /f1\.txt[^]*f4\.txt/); assert.equal(m[0].content.match(/Steps you already took/g)!.length, 1);
  assert.equal(lighten(m), false);
});

test('Automatic may choose a model on another PC for work in a workspace only where the owner allowed it', async () => {
  const p = await pair();
  try {
    await p.a.core.pool.set({ auto: true });
    for (const id of [p.a.text, p.a.text2]) await p.A(`/api/brains/${id}`, undefined, 'DELETE');
    if (p.a.core.brains.list().some(b => b.caps.text && !b.pool)) return assert.fail('the test needs a PC without a text brain of its own');
    const go = () => p.A('/api/chat', { brainId: 'auto', messages: [{ role: 'user', content: 'use read_file {"path":"notes.txt"}' }], tools: true, workspaceId: p.ws });
    const no = await go(); assert.ok(no.status >= 400); assert.match(no.body.error, /have not let models on other PCs/);
    await p.allow(60); await p.a.core.pool.checkAll(); p.yesToReading();
    const yes = await go(); assert.equal(yes.status, 200, JSON.stringify(yes.body));
    const done = await p.end(yes.body.id); assert.equal(done.result, 'ok', done.detail); assert.match(done.partial, /the plan is blue/);
  } finally { await p.close(); }
});
