// Signing in to a connector with an account. The service, its sign-in page and the browser are stand-ins on this PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { startCore } from '../src/core/core.ts';
import { challengeValue } from '../src/core/connector-signin.ts';
import { FakeGpu, MeteredSupervisor, tmpDir, sleep } from './helpers.ts';
import { signInService, type Odd } from './signin-service.ts';
import type { ConnectorEntry } from '../src/core/connectors.ts';

const freePort = () => new Promise<number>(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => r(p)); }); });
async function rig(odd: Odd = {}, extra: Partial<ConnectorEntry> = {}) {
  const svc = await signInService(odd); const dir = tmpDir('signin'); const gpu = new FakeGpu(8000); const port = await freePort();
  const core = await startCore({ dataDir: dir, port: 0, gpu, supervisor: new MeteredSupervisor(gpu), quiet: true, hf: 'http://127.0.0.1:9', signInPort: port,
    connectorSeed: [{ id: 'notes', name: 'Notes', maker: 'Someone', category: 'Notes', kind: 'remote', url: svc.url, signIn: 'account', what: 'x', leaves: 'x', ...extra }] });
  const call = async (p: string, body?: unknown, method?: string) => {
    const r = await fetch(core.url + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) as any };
  };
  const card = async (id = 'notes') => (await call('/api/connectors')).body.connectors.find((c: any) => c.id === id);
  const settled = async (id = 'notes') => { for (let i = 0; i < 100; i++) { const c = await card(id); if (c.connected || c.problem || c.signInProblem) return c; await sleep(50); } throw new Error('nothing happened'); };
  /** What a browser does: opens the page, and follows it back to this PC. */
  const browse = async (url: string) => { const r = await fetch(url); return { status: r.status, text: await r.text(), headers: r.headers }; };
  const file = path.join(dir, 'connector-signins.json');
  return { svc, core, dir, port, call, card, settled, browse, file, stop: async () => { await core.stop(); svc.close(); } };
}

test('signing in: the browser does it, Atlas keeps the pass to itself, and signing out ends it', async () => {
  const r = await rig(); const { call, svc } = r;
  try {
    assert.equal((await call('/api/connectors/notes/sign-in', {})).status, 404, 'only after it is added');
    assert.deepEqual((await call('/api/connectors', { id: 'notes' })).body, { id: 'notes', connected: false, signIn: true });
    assert.equal(svc.seen.used.length, 0, 'nothing is sent before the owner signs in');
    assert.equal((await call('/api/connectors/notes/check', {})).status, 401);
    const s = await call('/api/connectors/notes/sign-in', {});
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const u = new URL(s.body.url);
    assert.equal(u.searchParams.get('tenant'), '1', 'what was in the address stays there');
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256'); assert.equal(u.searchParams.get('resource'), svc.url);
    assert.equal(u.searchParams.get('scope'), 'read write offline_access'); assert.equal(u.searchParams.get('redirect_uri'), `http://127.0.0.1:${r.port}/callback`);
    assert.equal(svc.seen.registered[0].application_type, 'native'); assert.deepEqual(svc.seen.registered[0].redirect_uris, [`http://127.0.0.1:${r.port}/callback`]);
    assert.equal((await r.card()).signingIn, true);
    // Something else that knocks on the way back is refused, and does not end the sign-in.
    assert.equal((await r.browse(`http://127.0.0.1:${r.port}/callback?code=x&state=wrong`)).status, 400);
    assert.equal((await r.browse(`http://127.0.0.1:${r.port}/other`)).status, 404);
    const page = await r.browse(s.body.url);
    assert.equal(page.status, 200); assert.match(page.text, /You are signed in/); assert.match(page.headers.get('content-security-policy')!, /default-src 'none'/);
    const c = await r.settled();
    assert.equal(c.connected, true, JSON.stringify(c)); assert.equal(c.signedIn, true); assert.equal(c.signingIn, false);
    assert.equal((await call('/api/connectors/notes/call', { tool: 'notes' })).body.text, 'your notes');
    await assert.rejects(fetch(`http://127.0.0.1:${r.port}/callback`), 'the way back is closed again');
    // The pass is in one private file and nowhere a screen or a record can show it.
    assert.match(fs.readFileSync(r.file, 'utf8'), /pass-access-1/);
    for (const p of ['/api/connectors', '/api/state', '/api/changes']) assert.ok(!/pass-(access|renew)|code-[0-9a-f]{16}|client-1/.test(JSON.stringify((await call(p)).body)), p);
    assert.match(JSON.stringify((await call('/api/changes')).body), /Signed in to the connector/);
    for (const f of fs.readdirSync(path.join(r.dir, 'logs'))) assert.ok(!/pass-access|pass-renew/.test(fs.readFileSync(path.join(r.dir, 'logs', f), 'utf8')), f);
    const out = await call('/api/connectors/notes/sign-out', {});
    assert.equal(out.body.endedThere, true); assert.deepEqual(svc.seen.revoked, ['pass-renew-1']);
    assert.ok(!/pass-/.test(fs.readFileSync(r.file, 'utf8'))); assert.equal((await r.card()).signedIn, false);
    assert.equal((await call('/api/connectors/notes/call', { tool: 'notes' })).status, 401);
  } finally { await r.stop(); }
});

test('a pass is renewed quietly, once for requests at the same moment; an ended sign-in says so', async () => {
  const r = await rig(); const { call, svc } = r;
  try {
    svc.setLife(30);      // about to run out from the start
    await call('/api/connectors', { id: 'notes' });
    await r.browse((await call('/api/connectors/notes/sign-in', {})).body.url);
    assert.equal((await r.settled()).connected, true);
    svc.setLife(3600);
    const many = await Promise.all([1, 2, 3].map(() => call('/api/connectors/notes/call', { tool: 'notes' })));
    assert.ok(many.every(m => m.status === 200), JSON.stringify(many));
    const renewals = () => svc.seen.tokens.filter(t => t.form.grant_type === 'refresh_token');
    assert.equal(new Set(renewals().map(t => t.form.refresh_token)).size, renewals().length, 'no renewal is used twice');
    assert.ok(renewals().every(t => t.form.resource === svc.url));
    // Refused before its time: renewed, and the same request is sent again.
    const before = renewals().length; svc.good.access.clear();
    assert.equal((await call('/api/connectors/notes/call', { tool: 'notes' })).status, 200); assert.equal(renewals().length, before + 1);
    // The service has a bad moment: the sign-in is kept.
    svc.good.access.clear(); svc.odd.dieRefresh = 503;
    assert.equal((await call('/api/connectors/notes/call', { tool: 'notes' })).status, 502); assert.equal((await r.card()).signedIn, true);
    delete svc.odd.dieRefresh;
    assert.equal((await call('/api/connectors/notes/call', { tool: 'notes' })).status, 200);
    // More access is wanted: said plainly, and asked for at the next sign-in.
    assert.match((await call('/api/connectors/notes/call', { tool: 'more' })).body.error, /allow more/);
    assert.match(new URL((await call('/api/connectors/notes/sign-in', {})).body.url).searchParams.get('scope')!, /read write offline_access admin/);
    await call('/api/connectors/notes/sign-in/cancel', {});
    // Ended at the service.
    svc.good.access.clear(); svc.good.refresh.clear();
    assert.equal((await call('/api/connectors/notes/call', { tool: 'notes' })).status, 401);
    const c = await r.card(); assert.equal(c.signedIn, false); assert.match(c.signInProblem, /Press Sign in/);
    assert.ok(!/pass-/.test(fs.readFileSync(r.file, 'utf8')));
  } finally { await r.stop(); }
});

test('a sign-in that is not what it says is refused, and nothing is kept', async () => {
  const start: [Odd, RegExp][] = [
    [{ issuer: 'https://someone-else.example' }, /another name/], [{ noPkce: true }, /PKCE/], [{ resource: 'https://bank.example/mcp' }, /another service/],
    [{ signInAt: 'file:///C:/x' }, /not safe/], [{ signInAt: 'http://192.168.1.5/' }, /not safe/]];
  for (const [odd, why] of start) {
    const r = await rig(odd);
    try { await r.call('/api/connectors', { id: 'notes' }); const s = await r.call('/api/connectors/notes/sign-in', {}); assert.equal(s.status, 502); assert.match(s.body.error, why); assert.match((await r.card()).signInProblem, why); } finally { await r.stop(); }
  }
  for (const iss of ['https://someone-else.example', null]) {
    const r = await rig({ iss });
    try {
      await r.call('/api/connectors', { id: 'notes' });
      assert.equal((await r.browse((await r.call('/api/connectors/notes/sign-in', {})).body.url)).status, 400);
      const c = await r.card(); assert.equal(c.signedIn, false); assert.match(c.signInProblem, /did not come from/); assert.equal(r.svc.seen.tokens.length, 0, 'the code went nowhere');
    } finally { await r.stop(); }
  }
});

test('saying no, stopping, removing and the Safety screen all end a sign-in', async () => {
  const r = await rig(); const { call } = r;
  try {
    await call('/api/connectors', { id: 'notes' });
    const sign = async () => new URL((await call('/api/connectors/notes/sign-in', {})).body.url);
    const back = (u: URL, extra: string) => r.browse(`${u.searchParams.get('redirect_uri')}?state=${u.searchParams.get('state')}&iss=${encodeURIComponent(r.svc.origin)}&${extra}`);
    assert.equal((await back(await sign(), 'error=access_denied')).status, 400); assert.match((await r.card()).signInProblem, /refused or cancelled/);
    const u = await sign(); await call('/api/connectors/notes/sign-in/cancel', {});
    assert.equal((await r.card()).signingIn, false); await assert.rejects(r.browse(u.href));
    const v = await sign(); await call('/api/safety', { connectors: false });
    assert.equal((await r.browse(v.href)).status, 400); assert.equal(r.svc.seen.tokens.length, 0);
    assert.equal((await call('/api/connectors/notes/sign-in', {})).status, 403);
    await call('/api/safety', { connectors: true });
    // Stopped while Atlas is still asking the service where to sign in: no page is opened afterwards.
    r.svc.odd.slowMeta = 300; const slow = call('/api/connectors/notes/sign-in', {}); await sleep(120); await call('/api/connectors/notes/sign-in/cancel', {});
    assert.equal((await slow).status, 409); assert.equal((await r.card()).signingIn, false); r.svc.odd.slowMeta = 0;
    await r.browse((await sign()).href); assert.equal((await r.settled()).connected, true);
    await call('/api/connectors/notes', undefined, 'DELETE');
    assert.equal(r.svc.seen.revoked.length, 1); assert.ok(!/pass-/.test(fs.readFileSync(r.file, 'utf8')));
    await call('/api/connectors', { id: 'notes' });
    await call('/api/safety/pin', { pin: '4071' });
    assert.equal((await call('/api/connectors/notes/sign-in', {})).status, 423); assert.equal((await call('/api/connectors/notes/sign-out', {})).status, 423);
  } finally { await r.stop(); }
});

test('a service that wants Atlas registered by hand gets what the owner was given there', async () => {
  const r = await rig({ noRegister: true, secret: 'hush-secret' }, { register: { help: 'Do this.', url: 'https://example.com' }, noScope: true }); const { call } = r;
  try {
    await call('/api/connectors', { id: 'notes' });
    const c = await r.card(); assert.equal(c.needsApp, true); assert.equal(c.returnTo, `http://127.0.0.1:${r.port}/callback`);
    assert.equal((await call('/api/connectors/notes/sign-in', {})).status, 400);
    assert.equal((await call('/api/connectors/notes/sign-in', { clientId: 'a b' })).status, 400);
    const busy = net.createServer().listen(r.port, '127.0.0.1'); await sleep(50);
    assert.match((await call('/api/connectors/notes/sign-in', { clientId: 'my-app', clientSecret: 'hush-secret' })).body.error, /Another program/, 'the registered address cannot be swapped for another');
    await new Promise(ok => busy.close(ok));
    const s = await call('/api/connectors/notes/sign-in', { clientId: 'my-app', clientSecret: 'hush-secret' });
    assert.equal(new URL(s.body.url).searchParams.get('scope'), null); assert.equal(new URL(s.body.url).searchParams.get('client_id'), 'my-app'); assert.ok(!s.body.url.includes('hush'));
    await r.browse(s.body.url); assert.equal((await r.settled()).connected, true);
    assert.ok(!JSON.stringify(await r.card()).includes('hush')); assert.equal((await r.card()).hasApp, true);
    await call('/api/connectors/notes/sign-out', {});
    assert.equal((await call('/api/connectors/notes/sign-in', {})).status, 200, 'the registration is remembered after signing out');
    await call('/api/connectors/notes', undefined, 'DELETE');
    assert.ok(!/hush|my-app/.test(fs.readFileSync(r.file, 'utf8')), 'and forgotten when the connector is removed');
  } finally { await r.stop(); }
});

test('a connector the owner adds by address offers a sign-in when it wants one, also in the older way', async () => {
  const r = await rig({ plain: true }); const { call } = r;
  try {
    const own = await call('/api/connectors', { url: r.svc.url, name: 'Mine' });
    assert.equal(own.body.signIn, true, JSON.stringify(own.body));
    const id = own.body.id; assert.equal((await r.card(id)).signIn, 'account');
    const s = await call(`/api/connectors/${id}/sign-in`, {}); assert.equal(s.status, 200, JSON.stringify(s.body));
    await r.browse(s.body.url); const c = await r.settled(id); assert.equal(c.connected, true, JSON.stringify(c));
  } finally { await r.stop(); }
});

test('the line a service answers with is read whether its values are quoted or not', () => {
  const h = 'Bearer realm="a, scope=no", resource_metadata=https://x.example/y, error="insufficient_scope", scope="a b"';
  assert.equal(challengeValue(h, 'resource_metadata'), 'https://x.example/y'); assert.equal(challengeValue('Bearer scope="a b"', 'scope'), 'a b'); assert.equal(challengeValue(null, 'scope'), undefined);
  assert.equal(challengeValue(h, 'scope'), 'a b');
});
