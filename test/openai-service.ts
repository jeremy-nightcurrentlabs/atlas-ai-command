// A stand-in for OpenAI, on this PC: its sign-in page (which always says yes at once), its passes, and its answers.
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export async function openAiService() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }), stranger = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const odd: { nonce?: string; forged?: boolean; noPlan?: boolean; no?: boolean; client?: string; refresh?: number; refreshError?: string; answer?: (b: any, s: http.ServerResponse) => boolean; life?: number; long?: number } = {};
  const seen = { asked: [] as URLSearchParams[], tokens: [] as Record<string, string>[], revoked: [] as Record<string, string>[], bodies: [] as any[], refused: 0 };
  const good = new Set<string>(); let origin = '', n = 0; const codes = new Map<string, URLSearchParams>();
  const json = (s: http.ServerResponse, status: number, b: unknown) => { s.writeHead(status, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(b)); };
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const idToken = (aud: string, nonce: string) => { const t = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({ iss: origin, aud, exp: Date.now() / 1000 + 3600, nonce, sub: 'user-1', email: 'someone@example.com' })}`; return `${t}.${crypto.sign('sha256', Buffer.from(t), odd.forged ? stranger : privateKey).toString('base64url')}`; };
  const give = (extra: object) => { const access = 'access-' + ++n; good.add(access); return { access_token: access, refresh_token: 'renew-' + n, token_type: 'Bearer', expires_in: odd.life ?? 3600, ...extra }; };
  const srv = http.createServer(async (q, s) => {
    let raw = ''; for await (const c of q) raw += c;
    const u = new URL(q.url!, origin), form = () => Object.fromEntries(new URLSearchParams(raw));
    if (u.pathname === '/.well-known/openid-configuration') return json(s, 200, { issuer: origin, jwks_uri: origin + '/jwks', revocation_endpoint: origin + '/revoke' });
    if (u.pathname === '/jwks') return json(s, 200, { keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }] });
    if (u.pathname === '/revoke') { seen.revoked.push(form()); s.writeHead(200); return s.end(); }
    if (u.pathname === '/api/accounts/authorize') {
      const p = u.searchParams; seen.asked.push(p); const back = new URL(p.get('redirect_uri')!), code = 'code-' + ++n; codes.set(code, p);
      back.searchParams.set('state', p.get('state')!);
      if (odd.no) back.searchParams.set('error', 'access_denied'); else { back.searchParams.set('code', code); back.searchParams.set('client_id', odd.client ?? (p.get('client_id') === 'dynamic_agent_client' ? 'oaiapp_1' : p.get('client_id')!)); }
      s.writeHead(302, { Location: back.href }); return s.end();
    }
    if (u.pathname === '/api/accounts/oauth/token') {
      const f = form(); seen.tokens.push(f);
      if (f.grant_type === 'refresh_token') return odd.refresh ? json(s, odd.refresh, { error: odd.refreshError }) : json(s, 200, give({}));
      const p = codes.get(f.code);
      if (!p || !codes.delete(f.code) || f.client_id !== 'oaiapp_1' || f.redirect_uri !== p.get('redirect_uri') || f.resource !== p.get('resource') || crypto.createHash('sha256').update(f.code_verifier).digest('base64url') !== p.get('code_challenge')) return json(s, 400, { error: 'invalid_grant' });
      return json(s, 200, give({ id_token: idToken(f.client_id, odd.nonce ?? p.get('nonce')!), scope: odd.noPlan ? 'openid email' : p.get('scope') }));
    }
    if (!good.has(q.headers.authorization?.slice(7) ?? '')) { seen.refused++; return json(s, 401, { detail: 'no' }); }
    if (u.pathname === '/v1/models') return json(s, 200, { models: [{ slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide', base_instructions: 'x'.repeat(odd.long ?? 0) }, { slug: 'gpt-9', display_name: 'GPT-9', visibility: 'list' }] });
    if (u.pathname === '/v1/responses') {
      const b = JSON.parse(raw); seen.bodies.push(b);
      if (odd.answer?.(b, s)) return;
      s.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const ev = (e: object) => s.write(`data: ${JSON.stringify(e)}\n\n`), last = b.input.at(-1);
      const done = () => { ev({ type: 'response.completed', response: { usage: { input_tokens: 100, output_tokens: 20 } } }); s.end(); };
      if (last.type === 'function_call_output') ev({ type: 'response.output_text.delta', delta: `Files say ${b.input.filter((x: any) => x.type === 'function_call_output').map((x: any) => /apple|banana/.exec(x.output)?.[0] ?? 'nothing').join(' and ')}` });
      else if (/READ/.test(last.content) && b.tools) ['a.txt', 'b.txt'].forEach((f, i) => ev({ type: 'response.output_item.done', item: { type: 'function_call', call_id: `call_${n}_${i}`, name: 'read_file', arguments: JSON.stringify({ path: f }) } }));
      else { ev({ type: 'response.output_text.delta', delta: 'I read: ' }); ev({ type: 'response.output_text.delta', delta: last.content }); }
      return done();
    }
    s.writeHead(404); s.end();
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  return { origin, at: { auth: origin, api: origin + '/v1', port: 0 }, odd, seen, expire: () => good.clear(), close: () => { srv.closeAllConnections(); srv.close(); } };
}
