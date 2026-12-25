// Other programs on this PC that use Atlas for their AI help (parts/apps.ts), and everything that address must refuse.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeRig, textCfg, tmpDir, until } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';

const J = { 'Content-Type': 'application/json' }, PAGE = 'http://tauri.localhost';
async function rigged(o: Parameters<typeof makeRig>[0] = {}) {
  const rig = await makeRig({ delay: 2, words: 5, ...o }), { core } = rig, port = await freePort();
  core.store.setSetting('apps.port', port);
  const owner = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(core.url + p, { method, headers: { Authorization: `Bearer ${core.token}`, ...J }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const at = `http://127.0.0.1:${port}`;
  const as = (key?: string) => (p: string, body?: unknown, more: RequestInit = {}) => fetch(at + p, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: PAGE, ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : J) }, body: body === undefined ? undefined : JSON.stringify(body), ...more });
  const connect = async (name = 'Forward Email') => { const r = await owner('POST', '/api/apps', { name }); assert.equal(r.status, 200, JSON.stringify(r.body)); return { ...r.body as { id: string; key: string; address: string }, ask: as(r.body.key) }; };
  return { rig, core, port, at, owner, as, connect };
}
const hi = [{ role: 'user', content: 'hello' }];
const events = (t: string) => t.split('\n\n').filter(l => l.startsWith('data: {')).map(l => JSON.parse(l.slice(6)));
const TOOL = { type: 'function', function: { name: 'search_messages', description: 'Looks for mail', parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } } };

test('nothing listens until a program is connected, and it stops with the last one', async () => {
  const s = await rigged();
  try {
    await assert.rejects(s.as()('/v1/models'));
    const a = await s.connect(), b = await s.connect('Editor');
    assert.equal(a.address, `http://localhost:${s.port}/v1`);
    assert.ok(!JSON.stringify((await s.owner('GET', '/api/apps')).body).includes('atlas_app_'), 'the key is shown once');
    assert.ok(!JSON.stringify(s.core.store.all('SELECT * FROM apps')).includes(a.key)); assert.ok(!JSON.stringify(s.core.store.all('SELECT * FROM change_log')).includes(a.key));
    assert.equal((await a.ask('/v1/models')).status, 200);
    await s.owner('DELETE', `/api/apps/${a.id}`);
    assert.equal((await a.ask('/v1/models')).status, 401, 'a removed program is out at once'); assert.equal((await b.ask('/v1/models')).status, 200);
    await s.owner('DELETE', `/api/apps/${b.id}`);
    await assert.rejects(b.ask('/v1/models'));
  } finally { await s.rig.close(); }
});

test('it is there again after a restart, and says so when its port is taken', async () => {
  const dir = tmpDir('apps'), s = await rigged({ dir }), a = await s.connect(); await s.rig.close();
  let rig = await makeRig({ dir });
  assert.equal((await a.ask('/v1/models')).status, 200); await rig.close();
  const other = http.createServer(); await new Promise<void>(r => other.listen(s.port, '127.0.0.1', () => r()));
  rig = await makeRig({ dir });
  try { assert.match(rig.core.parts.apps.view().problem, /already using port/); } finally { await rig.close(); other.close(); }
});

test('only the key opens it, only models, and nothing else of Atlas', async () => {
  const s = await rigged();
  try {
    const a = await s.connect();
    for (const key of [undefined, 'atlas_app_' + 'x'.repeat(43), s.core.token]) assert.equal((await s.as(key)('/v1/chat/completions', { messages: hi })).status, 401);
    for (const p of ['/', '/api/state', '/api/apps', '/v1/../api/state', '/v1/files']) assert.equal((await a.ask(p)).status, 404, p);
    const elsewhere = await new Promise<number>(ok => http.get({ port: s.port, host: '127.0.0.1', path: '/v1/models', headers: { Host: 'evil.example', Authorization: `Bearer ${a.key}` } }, r => { r.resume(); ok(r.statusCode!); }));
    assert.equal(elsewhere, 403, 'a name that points at this PC');
    const inside = await fetch(s.core.url + '/api/state', { headers: { Authorization: `Bearer ${a.key}` } }); assert.equal(inside.status, 401, 'the key of a program is no key to Atlas');
    const pre = await fetch(s.at + '/v1/chat/completions', { method: 'OPTIONS', headers: { Origin: PAGE, 'Access-Control-Request-Private-Network': 'true' } });
    assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), PAGE); assert.match(pre.headers.get('access-control-allow-headers')!, /authorization/); assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
    assert.equal(pre.headers.get('access-control-allow-credentials'), null);
    s.core.brains.add({ name: 'Far', kind: 'openai', config: { url: 'https://example.com/v1', model: 'x' } });
    const list = await (await a.ask('/v1/models')).json() as any;
    assert.deepEqual(list.data.map((m: any) => m.id).sort(), ['Text 1GB', 'Text 5GB', 'atlas'], 'no picture model, and none that is not on this PC');
    const no = await a.ask('/v1/chat/completions', { model: 'Far', messages: hi }); assert.equal(no.status, 404); assert.match((await no.json() as any).error.message, /model .* not found/i);
    assert.equal((await a.ask('/v1/chat/completions', { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'x' } }] }] })).status, 400);
    assert.equal((await a.ask('/v1/chat/completions', { messages: [] })).status, 400);
    assert.equal((await a.ask('/v1/chat/completions', { messages: hi, tools: [{ type: 'function', function: { name: 'Bad Name' } }] })).status, 400);
  } finally { await s.rig.close(); }
});

test('it answers, whole and in pieces, and never by way of the pool', async () => {
  const s = await rigged();
  try {
    const a = await s.connect(); let asked = 0;
    s.core.pool.route = () => { asked++; return null; };
    const whole = await (await a.ask('/v1/chat/completions', { model: 'atlas', messages: [{ role: 'system', content: 'Be kind' }, { role: 'developer', content: 'Be short' }, ...hi] })).json() as any;
    assert.equal(whole.choices[0].message.content, 'w1 w2 w3 w4 w5'); assert.equal(whole.choices[0].finish_reason, 'stop'); assert.ok(whole.usage.total_tokens > 0);
    const r = await a.ask('/v1/chat/completions', { model: 'Text 1GB', messages: hi, stream: true, stream_options: { include_usage: true } });
    assert.match(r.headers.get('content-type')!, /event-stream/); assert.equal(r.headers.get('access-control-allow-origin'), PAGE);
    const text = await r.text(), all = events(text);
    assert.equal(all.map(e => e.choices[0]?.delta.content ?? '').join(''), 'w1 w2 w3 w4 w5'); assert.ok(text.trimEnd().endsWith('data: [DONE]'));
    assert.equal(all.at(-1).usage.completion_tokens, 5); assert.equal(all.at(-2).choices[0].finish_reason, 'stop');
    assert.equal(asked, 0, 'the pool was never asked');
    const row = s.core.store.all<any>('SELECT * FROM usage'); assert.ok(row.length === 2 && row.every(x => x.space === 'app' && x.user_id === 'owner'));
    assert.equal(s.core.store.all('SELECT * FROM jobs').length, 0);
  } finally { await s.rig.close(); }
});

test('the program uses its own tools: Atlas passes on what the model asks for, and uses none itself', async () => {
  const s = await rigged();
  try {
    const a = await s.connect(), first = { role: 'user', content: 'use search_messages {"q":"invoice"}' };
    let used = 0; s.core.tools.on('used', () => used++);
    for (const stream of [true, false]) {
      const r = await a.ask('/v1/chat/completions', { model: 'Text 1GB', messages: [first], tools: [TOOL], stream });
      const c = stream ? events(await r.text()).flatMap(e => e.choices).find((x: any) => x.delta.tool_calls)?.delta.tool_calls[0] : (await r.json() as any).choices[0].message.tool_calls[0];
      assert.equal(c.function.name, 'search_messages'); assert.deepEqual(JSON.parse(c.function.arguments), { q: 'invoice' });
      const next = await (await a.ask('/v1/chat/completions', { model: 'Text 1GB', tools: [TOOL], messages: [first, { role: 'assistant', content: null, tool_calls: [{ id: c.id, type: 'function', function: c.function }] }, { role: 'tool', tool_call_id: c.id, content: 'one invoice' }] })).json() as any;
      assert.equal(next.choices[0].message.content, 'done: one invoice');
    }
    const own = await (await a.ask('/v1/chat/completions', { model: 'Text 1GB', messages: [{ role: 'user', content: 'use write_file {"path":"x","content":"y"}' }], tools: [TOOL] })).json() as any;
    assert.equal(own.choices[0].message.tool_calls, undefined, 'a tool the program did not offer is not passed on'); assert.equal(used, 0);
  } finally { await s.rig.close(); }
});

test('a program that goes away, is removed, or asks while Atlas is paused', async () => {
  const s = await rigged({ words: 5000, delay: 10 });
  try {
    const a = await s.connect(), ac = new AbortController();
    const r = await a.ask('/v1/chat/completions', { model: 'Text 1GB', messages: hi, stream: true }, { signal: ac.signal });
    assert.equal(r.status, 200); assert.equal(s.core.jobs.live.size, 1);
    ac.abort(); await until(() => s.core.jobs.live.size === 0, 8000, 'the work to end');
    const b = await a.ask('/v1/chat/completions', { model: 'Text 1GB', messages: hi, stream: true });
    await s.owner('DELETE', `/api/apps/${a.id}`);
    await b.text().catch(() => ''); await until(() => s.core.jobs.live.size === 0, 8000, 'the work to end');
    const c = await s.connect(); await s.owner('POST', '/api/switch', { action: 'pause' });
    const no = await c.ask('/v1/chat/completions', { messages: hi }); assert.equal(no.status, 503); assert.match((await no.json() as any).error.message, /Resume/);
  } finally { await s.rig.close(); }
});

test('too long for the model, and a model without tools, are said as such', async () => {
  const s = await rigged();
  try {
    const a = await s.connect();
    s.core.brains.add({ name: 'Small', kind: 'builtin-text', config: textCfg(500, ['--ctx', '500']) }); s.core.brains.add({ name: 'Plain', kind: 'builtin-text', config: textCfg(500, ['--no-tools', '1']) });
    const long = await (await a.ask('/v1/chat/completions', { model: 'Small', messages: [{ role: 'user', content: 'word '.repeat(2000) }] })).json() as any; assert.equal(long.error.code, 'context_length_exceeded');
    const plain = await a.ask('/v1/chat/completions', { model: 'Plain', messages: hi, tools: [TOOL] }); assert.equal(plain.status, 400); assert.match((await plain.json() as any).error.message, /cannot use tools/);
  } finally { await s.rig.close(); }
});

test('the PIN guards connecting and removing a program', async () => {
  const s = await rigged();
  try {
    s.core.safety.setPin('482913');
    assert.equal((await s.owner('POST', '/api/apps', { name: 'x' })).status, 423); assert.equal((await s.owner('DELETE', '/api/apps/0123456789ab')).status, 423);
  } finally { await s.rig.close(); }
});
