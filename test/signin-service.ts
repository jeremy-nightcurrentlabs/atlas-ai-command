// A stand-in for a service on the web that wants an account: the connector itself and its sign-in server, on this PC.
import crypto from 'node:crypto';
import http from 'node:http';

export type Odd = { noRegister?: boolean; issuer?: string; iss?: string | null; noPkce?: boolean; resource?: string; plain?: boolean; signInAt?: string; secret?: string; dieRefresh?: number; slowMeta?: number };

export async function signInService(odd: Odd = {}) {
  const seen = { registered: [] as any[], tokens: [] as { form: Record<string, string>; auth?: string }[], revoked: [] as string[], used: [] as (string | undefined)[], asked: [] as URLSearchParams[] };
  const codes = new Map<string, { challenge: string; back: string; client: string; resource: string }>();
  const good = { access: new Set<string>(), refresh: new Set<string>() };
  const clients = new Map<string, string[]>();
  let origin = '', n = 0, life = 3600;
  const json = (s: http.ServerResponse, status: number, body: unknown, h: Record<string, string> = {}) => { s.writeHead(status, { 'Content-Type': 'application/json', ...h }); s.end(JSON.stringify(body)); };
  const give = (s: http.ServerResponse) => { const access = 'pass-access-' + ++n, refresh = 'pass-renew-' + n; good.access.add(access); good.refresh.add(refresh); json(s, 200, { access_token: access, token_type: 'bearer', expires_in: life, refresh_token: refresh }); };
  const srv = http.createServer(async (q, s) => {
    let raw = ''; for await (const c of q) raw += c;
    const u = new URL(q.url!, origin);
    const issuer = odd.issuer ?? origin;
    if (u.pathname === '/.well-known/oauth-protected-resource/mcp' && !odd.plain) return json(s, 200, { resource: odd.resource ?? origin + '/mcp', authorization_servers: [odd.signInAt ?? origin], scopes_supported: ['read'] });
    if (u.pathname === '/.well-known/oauth-authorization-server') {
      if (odd.slowMeta) await new Promise(r => setTimeout(r, odd.slowMeta));
      return json(s, 200, { issuer, authorization_endpoint: origin + '/authorize?tenant=1', token_endpoint: origin + '/token', revocation_endpoint: origin + '/revoke', ...(odd.noRegister ? {} : { registration_endpoint: origin + '/register' }),
        ...(odd.noPkce ? {} : { code_challenge_methods_supported: ['S256'] }), scopes_supported: ['read', 'offline_access'], token_endpoint_auth_methods_supported: odd.secret ? ['client_secret_post'] : ['none'], authorization_response_iss_parameter_supported: !odd.plain });
    }
    if (u.pathname === '/register') { const b = JSON.parse(raw); seen.registered.push(b); const id = 'client-' + seen.registered.length; clients.set(id, b.redirect_uris); return json(s, 201, { client_id: id, token_endpoint_auth_method: 'none' }); }
    if (u.pathname === '/authorize') {      // the page where a person signs in: here they always say yes at once, unless ?no
      const p = u.searchParams; seen.asked.push(p); const back = new URL(p.get('redirect_uri')!);
      const code = 'code-' + crypto.randomBytes(8).toString('hex'); codes.set(code, { challenge: p.get('code_challenge')!, back: back.href, client: p.get('client_id')!, resource: p.get('resource')! });
      back.searchParams.set('code', code); back.searchParams.set('state', p.get('state')!);
      const iss = odd.iss === undefined ? (odd.plain ? null : issuer) : odd.iss; if (iss !== null) back.searchParams.set('iss', iss);
      s.writeHead(302, { Location: back.href }); return s.end();
    }
    if (u.pathname === '/token') {
      const f = Object.fromEntries(new URLSearchParams(raw)); seen.tokens.push({ form: f, auth: q.headers.authorization });
      if (odd.secret && f.client_secret !== odd.secret) return json(s, 401, { error: 'invalid_client' });
      if (f.grant_type === 'refresh_token') {
        if (odd.dieRefresh) return json(s, odd.dieRefresh, { error: 'temporarily_unavailable' });
        if (!good.refresh.delete(f.refresh_token)) return json(s, 400, { error: 'invalid_grant' });
        return give(s);
      }
      const c = codes.get(f.code); codes.delete(f.code);
      if (!c || c.back !== f.redirect_uri || c.client !== f.client_id || c.resource !== f.resource || crypto.createHash('sha256').update(f.code_verifier ?? '').digest('base64url') !== c.challenge) return json(s, 400, { error: 'invalid_grant' });
      return give(s);
    }
    if (u.pathname === '/revoke') { const t = new URLSearchParams(raw).get('token')!; seen.revoked.push(t); good.refresh.delete(t); s.writeHead(200); return s.end(); }
    if (u.pathname === '/mcp') {
      const key = q.headers.authorization?.replace('Bearer ', ''); seen.used.push(key);
      if (!key || !good.access.has(key)) { s.writeHead(401, odd.plain ? {} : { 'WWW-Authenticate': `Bearer realm="x", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="read write"` }); return s.end(); }
      const m = JSON.parse(raw); if (m.id === undefined) { s.writeHead(202); return s.end(); }
      if (m.method === 'tools/call' && m.params.name === 'more') { s.writeHead(403, { 'WWW-Authenticate': 'Bearer error="insufficient_scope", scope="admin"' }); return s.end(); }
      return json(s, 200, { jsonrpc: '2.0', id: m.id, result: m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'Stand-in' } }
        : m.method === 'tools/list' ? { tools: [{ name: 'notes', description: 'Reads your notes.' }, { name: 'more', description: 'Needs more access.' }] } : { content: [{ type: 'text', text: 'your notes' }] } });
    }
    s.writeHead(404); s.end();
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(srv.address() as any).port}`;
  return { url: origin + '/mcp', origin, seen, good, odd, setLife: (s: number) => { life = s; }, close: () => { srv.closeAllConnections(); srv.close(); } };
}
