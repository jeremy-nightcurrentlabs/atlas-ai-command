// Connectors (links to other services and tools) and the first-time setup steps.
// Services are played by stand-ins here: no test goes to the internet or downloads a program.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { startCore } from '../src/core/core.ts';
import { FakeGpu, MeteredSupervisor, tmpDir, FAKE, ROOT } from './helpers.ts';
import type { ConnectorEntry } from '../src/core/connectors.ts';

const J = { 'Content-Type': 'application/json' };
const api = (core: any) => async (p: string, body?: unknown, method?: string) => {
  const r = await fetch(core.url + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + core.token, ...J }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};

/** A stand-in service on the web: wants a key, answers one request as JSON and the next as an event stream. */
async function fakeService() {
  const seen: { auth?: string; session?: string; version?: string; method: string }[] = [];
  const srv = http.createServer(async (q, s) => {
    let raw = ''; for await (const c of q) raw += c;
    const m = JSON.parse(raw);
    seen.push({ auth: q.headers.authorization, session: q.headers['mcp-session-id'] as string, version: q.headers['mcp-protocol-version'] as string, method: m.method });
    if (q.url === '/open' ? false : q.headers.authorization !== 'Bearer good-key-12345') { s.writeHead(401); return s.end(); }
    if (m.id === undefined) { s.writeHead(202); return s.end(); }
    const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'Stand-in service' } }
      : m.method === 'tools/list' ? { tools: [{ name: 'lookup', description: 'Looks something up.' }, { name: 'bad name!', description: 'not offered' }] }
      : { content: [{ type: 'text', text: 'found: ' + m.params.arguments.q }, { type: 'image', data: 'x' }] };
    if (m.method === 'tools/call') { s.writeHead(200, { 'Content-Type': 'text/event-stream' }); return s.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress' })}\n\nevent: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`); }
    s.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'session-1' }); s.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(srv.address() as any).port}`, seen, close: () => { (srv as any).closeAllConnections?.(); srv.close(); } };
}

async function rig(seed: ConnectorEntry[]) {
  const dir = tmpDir('connectors'); const gpu = new FakeGpu(8000);
  const core = await startCore({ dataDir: dir, port: 0, gpu, supervisor: new MeteredSupervisor(gpu), quiet: true, hf: 'http://127.0.0.1:9', connectorSeed: seed,
    connectorPrograms: { npx: { cmd: process.execPath, args: [FAKE('mcp').replace('fake-mcp.mjs', 'fake-mcp.mjs')] } } });
  return { core, dir, call: api(core) };
}

test('the list that ships with Atlas is well formed, and every entry says what leaves the PC', () => {
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'core', 'connectors', 'seed.json'), 'utf8')).entries as ConnectorEntry[];
  assert.ok(seed.length >= 15);
  assert.equal(new Set(seed.map(e => e.id)).size, seed.length);
  for (const e of seed) {
    assert.ok(e.name && e.maker && e.category && e.what && e.leaves, e.id);
    if (e.kind === 'remote') assert.match(e.url!, /^https:\/\//, e.id);
    else { assert.match(e.run!.package, /^(@[\w.-]+\/)?[\w.-]+$/, e.id); assert.match(e.run!.version, /^\d+\.\d+\.\d+$/, e.id + ' has a fixed version'); assert.ok(!e.run!.args, 'no free-form arguments'); }
    if (e.signIn === 'key') assert.ok(e.keyHelp, e.id);
  }
});

test('a connector is used only after the owner adds it; its key is kept private; it can be switched off', async () => {
  const svc = await fakeService();
  const r = await rig([
    { id: 'service', name: 'Service', maker: 'Someone', category: 'Research', kind: 'remote', url: svc.url + '/keyed', signIn: 'key', keyHelp: 'paste it', what: 'Looks things up.', leaves: 'Your question.' },
    { id: 'account', name: 'Account', maker: 'Someone', category: 'Research', kind: 'remote', url: svc.url + '/keyed', signIn: 'account', what: 'x', leaves: 'x' },
    { id: 'uv-tool', name: 'Uv tool', maker: 'Someone', category: 'This PC', kind: 'local', run: { with: 'uvx', package: 'thing', version: '1.0.0' }, signIn: 'none', what: 'x', leaves: 'x' },
  ]);
  const { call, core } = r;
  try {
    let list = (await call('/api/connectors')).body;
    assert.equal(list.connectors.find((c: any) => c.id === 'service').added, false);
    assert.equal(list.connectors.find((c: any) => c.id === 'account').available, false);
    assert.match(list.connectors.find((c: any) => c.id === 'uv-tool').unavailableWhy, /uv/);
    assert.equal(svc.seen.length, 0, 'nothing is contacted just by looking at the list');
    assert.equal((await call('/api/connectors/service/check', {})).status, 404, 'not added means not used');
    assert.equal((await call('/api/connectors', { id: 'account' })).status, 409);
    assert.equal((await call('/api/connectors', { id: 'uv-tool' })).status, 409);
    assert.equal((await call('/api/connectors', { id: 'service' })).status, 400, 'a key is needed');
    assert.equal((await call('/api/connectors', { id: 'nothing' })).status, 404);
    // A wrong key: the connector is added but reports the problem plainly.
    const wrong = await call('/api/connectors', { id: 'service', key: 'wrong-key-12345' });
    assert.equal(wrong.body.connected, false); assert.match(wrong.body.problem, /did not accept the key/);
    await call('/api/connectors/service', undefined, 'DELETE');
    const ok = await call('/api/connectors', { id: 'service', key: 'good-key-12345' });
    assert.equal(ok.body.connected, true, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.tools.map((t: any) => t.name), ['lookup'], 'a tool with an odd name is not offered');
    // The key is in one private file and nowhere a screen can read.
    list = (await call('/api/connectors')).body;
    assert.equal(list.connectors.find((c: any) => c.id === 'service').hasKey, true);
    assert.ok(!JSON.stringify(list).includes('good-key'));
    assert.ok(!JSON.stringify((await call('/api/state')).body).includes('good-key'));
    assert.ok(!JSON.stringify((await call('/api/changes')).body).includes('good-key'), 'not in the record of changes either');
    assert.match(fs.readFileSync(path.join(r.dir, 'connector-keys.json'), 'utf8'), /good-key-12345/);
    const used = await call('/api/connectors/service/call', { tool: 'lookup', args: { q: 'lighthouses' } });
    assert.equal(used.body.text, 'found: lighthouses'); assert.deepEqual(used.body.other, ['image']);
    assert.equal(svc.seen.at(-1)!.session, 'session-1'); assert.equal(svc.seen.at(-1)!.version, '2025-06-18');
    assert.equal((await call('/api/connectors/service/call', { tool: 'delete-everything' })).status, 404);
    assert.equal((await call('/api/state')).body.connectors, 1);
    // Switched off, then all connectors off on the Safety screen, then removed.
    await call('/api/connectors/service', { enabled: false }, 'PATCH');
    assert.equal((await call('/api/connectors/service/call', { tool: 'lookup', args: { q: 'x' } })).status, 409);
    await call('/api/connectors/service', { enabled: true }, 'PATCH');
    await call('/api/safety', { connectors: false });
    const off = await call('/api/connectors/service/call', { tool: 'lookup', args: { q: 'x' } });
    assert.equal(off.status, 403); assert.match(off.body.error, /Safety screen/);
    await call('/api/safety', { connectors: true });
    assert.equal((await call('/api/connectors/service', undefined, 'DELETE')).status, 200);
    assert.ok(!fs.readFileSync(path.join(r.dir, 'connector-keys.json'), 'utf8').includes('good-key'), 'removing a connector removes its key');
    // The owner's own connector: this PC or https only, and marked as not from the trusted list.
    assert.equal((await call('/api/connectors', { url: 'http://example.com/mcp' })).status, 400);
    assert.equal((await call('/api/connectors', { url: 'https://user:pw@example.com/mcp' })).status, 400);
    assert.equal((await call('/api/connectors', { url: 'https://8.8.8.8/mcp' })).status, 403, 'the internet is off until allowed on the Safety screen');
    const own = await call('/api/connectors', { url: svc.url + '/open', name: 'Mine' });
    assert.equal(own.body.connected, true, JSON.stringify(own.body));
    const mine = (await call('/api/connectors')).body.connectors.find((c: any) => c.name === 'Mine');
    assert.equal(mine.trusted, false); assert.match(mine.leaves, /not from the trusted list/);
    // With a PIN set, adding and using need it.
    await call('/api/safety/pin', { pin: '4071' });
    assert.equal((await call('/api/connectors', { id: 'service', key: 'good-key-12345' })).status, 423);
    assert.equal((await call(`/api/connectors/${mine.id}/call`, { tool: 'lookup', args: { q: 'x' } })).status, 423);
  } finally { await core.stop(); svc.close(); }
});

test('a connector program on this PC gets a fixed command, only the chosen folders, and none of the owner\'s secrets', async () => {
  process.env.MY_SECRET_API_KEY = 'do-not-leak';
  const r = await rig([
    { id: 'files', name: 'Files', maker: 'Someone', category: 'This PC', kind: 'local', run: { with: 'npx', package: '@scope/files', version: '1.2.3' }, needs: 'workspaces', signIn: 'none', what: 'x', leaves: 'x' },
  ]);
  const { call, core } = r;
  try {
    assert.equal((await call('/api/connectors', { id: 'files' })).status, 400, 'a folder must be chosen');
    assert.equal((await call('/api/connectors', { id: 'files', workspaces: ['000000000000'] })).status, 400, 'and it must be a workspace');
    const folder = tmpDir('ws');
    const w = (await call('/api/workspaces', { path: folder })).body;
    const added = await call('/api/connectors', { id: 'files', workspaces: [w.id] });
    assert.equal(added.body.connected, true, JSON.stringify(added.body));
    assert.deepEqual(added.body.tools.map((t: any) => t.name), ['echo', 'started-with', 'fail'], 'a long list arrives in pages');
    assert.equal((await call('/api/connectors/files/call', { tool: 'echo', args: { text: 'hello' } })).body.text, 'you said: hello');
    const how = JSON.parse((await call('/api/connectors/files/call', { tool: 'started-with' })).body.text);
    assert.deepEqual(how.args, ['@scope/files@1.2.3', fs.realpathSync(folder)]);
    assert.ok(!how.env.includes('MY_SECRET_API_KEY'), 'the owner\'s environment is not handed over');
    assert.ok(how.env.some((k: string) => k.toUpperCase() === 'PATH'));
    assert.ok(how.cwd.startsWith(fs.realpathSync(r.dir)));
    const bad = await call('/api/connectors/files/call', { tool: 'fail' });
    assert.equal(bad.body.ok, false); assert.equal(bad.body.text, 'it did not work');
    assert.equal((await call('/api/connectors/files/call', { tool: 'echo', args: ['not', 'named'] })).status, 400);
  } finally { await core.stop(); delete process.env.MY_SECRET_API_KEY; }
});

test('first-time setup: the steps say where the owner stands, and it can be run again', async () => {
  const r = await rig([]);
  const { call, core } = r;
  try {
    let s = (await call('/api/setup')).body;
    assert.equal(s.done, false); assert.equal((await call('/api/state')).body.setupDone, false);
    assert.deepEqual(s.steps.map((x: any) => x.id), ['welcome', 'computer', 'brain', 'safety', 'pictures', 'workspace', 'connectors', 'finish']);
    const brain = s.steps.find((x: any) => x.id === 'brain');
    assert.equal(brain.done, false);
    assert.ok(brain.suggestion.id && brain.suggestion.file && brain.suggestion.downloadBytes > 0, 'a first model is suggested for this computer');
    assert.match(s.steps.find((x: any) => x.id === 'computer').words, /8 GB of graphics memory/);
    assert.equal(s.steps.find((x: any) => x.id === 'safety').reach, 'pc');
    await call('/api/setup', { seen: 'welcome' }); await call('/api/setup', { seen: 'safety' });
    assert.equal((await call('/api/setup', { seen: '../x' })).status, 400);
    core.brains.add({ name: 'First', kind: 'ollama', config: { url: 'http://127.0.0.1:9', model: 'm' } });
    await call('/api/setup', { done: true });
    s = (await call('/api/setup')).body;
    assert.equal(s.done, true); assert.equal(s.steps.find((x: any) => x.id === 'brain').done, true); assert.equal(s.steps.find((x: any) => x.id === 'safety').done, true);
    assert.equal((await call('/api/state')).body.setupDone, true);
    // "Run setup again" from the menu.
    await call('/api/setup', { done: false });
    s = (await call('/api/setup')).body;
    assert.equal(s.done, false); assert.equal(s.steps.find((x: any) => x.id === 'welcome').done, false);
    assert.equal(s.steps.find((x: any) => x.id === 'brain').done, true, 'what is already set up stays set up');
  } finally { await core.stop(); }
});
