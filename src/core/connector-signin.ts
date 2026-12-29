// Signing in to a connector with an account, the way the open Model Context Protocol describes it (OAuth 2.1).
//
//   1. Atlas asks the service where people sign in, and checks that the answer belongs to that service.
//   2. The owner's normal browser opens that page. The password is typed there: Atlas never sees it.
//   3. The service sends the browser back to a short-lived address on this PC (127.0.0.1) with a one-time code.
//   4. Atlas swaps the code for a pass. The code is worthless without a secret that never left Atlas (PKCE).
//
// Passes live in one private file. They are never logged, shown on a screen, given to a model or sent to another PC.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { writeFileAtomic } from './paths.ts';

export class SignInError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

/** What the owner got by registering Atlas with a service that asks for that. It belongs to one sign-in server only. */
type AppId = { issuer: string; clientId: string; clientSecret?: string };
type Pass = { server: string; issuer: string; tokenUrl: string; revokeUrl?: string; clientId: string; clientSecret?: string; auth: Auth; resource: string; scope?: string; access: string; refresh?: string; until?: number; ended?: boolean };
type Saved = { passes: Record<string, Pass>; apps: Record<string, AppId> };
type Auth = 'none' | 'client_secret_post' | 'client_secret_basic';
type Flow = { id: string; server: http.Server; timer: NodeJS.Timeout; stop: (why?: string) => void };
type Found = { issuer: string; authorizeUrl: string; tokenUrl: string; registerUrl?: string; revokeUrl?: string; auths: string[] | null; issInAnswer: boolean; resource: string; scope?: string };

type Deps = {
  file: string;
  allowed: () => boolean;                                      // the owner's safety choice, looked at again when the browser comes back
  reach: (url: string) => Promise<string>;                     // 'pc', 'home' or 'internet'
  changed: () => void;
  port?: number; waitMs?: number;
};
export type StartFor = { id: string; name: string; server: string; checkUrl?: (url: string) => Promise<unknown>; app?: { clientId: string; clientSecret?: string }; noScope?: boolean; done: () => void };

/** The usual port for the way back. A service where the owner registers Atlas by hand must be told this exact address. */
export const SIGN_IN_PORT = 47655;
export const returnAddress = (port = SIGN_IN_PORT) => `http://127.0.0.1:${port}/callback`;
const WAIT_MS = 10 * 60_000;
const NEAR: Record<string, number> = { pc: 0, home: 1, internet: 2 };

export const b64 = (b: Buffer) => b.toString('base64url');
export const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const loopback = (u: URL) => ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
export const word = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && /^[\x21-\x7e]+$/.test(v);
const words = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(' ') : []).filter((x): x is string => word(x, 200)).slice(0, 200);
const trim = (u: string) => u.replace(/\/+$/, '');

/** One value out of a "WWW-Authenticate" line, quoted or not. */
export function challengeValue(header: string | null, name: string): string | undefined {
  for (const m of (header ?? '').slice(0, 8000).matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|([^\s,"]+))/g)) if (m[1].toLowerCase() === name) return m[2] ?? m[3];
  return undefined;
}

/** A small answer as JSON; most: the bytes it may have. Never follows a redirect, so a secret cannot be carried on to another address. */
export async function ask(url: string, init: RequestInit = {}, most = 500_000): Promise<{ status: number; body: any; headers: Headers }> {
  const r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { Accept: 'application/json', 'User-Agent': 'atlas-ai-command', ...(init.headers as object ?? {}) } });
  let size = 0; const parts: Uint8Array[] = [];
  if (r.body) for await (const c of r.body as any) { size += c.length; if (size > most) throw new SignInError(502, 'The service sent too much at once.'); parts.push(c); }
  let body: any = null; try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { /* not JSON */ }
  return { status: r.status, body: body && typeof body === 'object' && !Array.isArray(body) ? body : null, headers: r.headers };
}

export const page = (title: string, text: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Atlas AI Command</title>
<style>body{font:18px/1.5 system-ui;background:#14161a;color:#e8e8ea;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:460px;padding:24px}</style><main><h1>${title}</h1><p>${text}</p></main></html>`;

export class SignIns {
  private d: Deps;
  private flow: Flow | null = null;
  private preparing: string | null = null;
  private turn = 0;                                             // the newest start() wins, also over one still being prepared
  private refreshing = new Map<string, Promise<string | null>>();
  private problems = new Map<string, string>();
  private needApp = new Set<string>();
  private wider = new Map<string, string[]>();                  // more access a service asked for while it was in use
  constructor(d: Deps) { this.d = d; }

  // ---------- the private file

  private read(): Saved {
    try { const s = JSON.parse(fs.readFileSync(this.d.file, 'utf8')); return { passes: s.passes ?? {}, apps: s.apps ?? {} }; } catch { return { passes: {}, apps: {} }; }
  }
  private change(f: (s: Saved) => void) { const s = this.read(); f(s); writeFileAtomic(this.d.file, JSON.stringify(s)); }

  /** What the screens may know: never a pass, a code or a secret. */
  view(id: string) {
    const s = this.read(); const p = s.passes[id];
    return { signedIn: !!p && !p.ended, signingIn: this.flow?.id === id, signInProblem: this.problems.get(id), needsApp: this.needApp.has(id), hasApp: !!s.apps[id] };
  }
  signedIn(id: string) { const p = this.read().passes[id]; return !!p && !p.ended; }

  // ---------- finding out where to sign in

  /** An address the service named may be used only if it is safe to: https, and never nearer to this PC than the service itself. */
  private async proper(url: unknown, f: StartFor): Promise<string> {
    let u: URL; try { u = new URL(String(url)); } catch { throw new SignInError(502, 'The service gave a sign-in address that is not a web address.'); }
    const home = new URL(f.server);
    if (u.username || u.password || (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback(u) && loopback(home)))) throw new SignInError(502, 'The service gave a sign-in address that is not safe to use.');
    if (f.checkUrl) await f.checkUrl(u.href);
    if (u.host !== home.host && NEAR[await this.d.reach(u.href)] < NEAR[await this.d.reach(home.href)]) throw new SignInError(502, 'The service gave a sign-in address inside your own network. Atlas does not use it.');
    return u.href;
  }

  private async discover(f: StartFor): Promise<Found> {
    const server = new URL(f.server);
    const first = await ask(f.server, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'atlas-ai-command', version: '1' } } }) });
    const said = first.status === 401 ? first.headers.get('www-authenticate') : null;
    const where = server.pathname === '/' ? '' : trim(server.pathname);
    const named = challengeValue(said, 'resource_metadata');
    const tries = named ? [named] : [...new Set([`${server.origin}/.well-known/oauth-protected-resource${where}`, `${server.origin}/.well-known/oauth-protected-resource`])];
    let about: any = null;
    for (const t of tries) { const r = await ask(await this.proper(t, f)); if (r.status === 200 && r.body) { about = r.body; break; } }
    // The description must be about this very service: otherwise a pass meant for somebody else could be asked for.
    let resource = f.server;
    if (about) {
      let r: URL; try { r = new URL(about.resource); } catch { throw new SignInError(502, 'The service did not say clearly what the sign-in is for.'); }
      const p = trim(r.pathname);
      if (r.origin !== server.origin || !(trim(server.pathname) === p || trim(server.pathname).startsWith(p + '/'))) throw new SignInError(502, 'The sign-in this service points to is for another service. Atlas does not use it.');
      resource = about.resource;
    }
    // Older services say nothing about themselves; there the sign-in is at the same address.
    const listed = about ? (Array.isArray(about.authorization_servers) ? about.authorization_servers[0] : null) : server.origin;
    if (typeof listed !== 'string') throw new SignInError(502, 'The service does not say where to sign in.');
    const iss = new URL(await this.proper(listed, f)); const sub = iss.pathname === '/' ? '' : trim(iss.pathname);
    let meta: any = null;
    for (const t of [`${iss.origin}/.well-known/oauth-authorization-server${sub}`, `${iss.origin}/.well-known/openid-configuration${sub}`, ...(sub ? [`${iss.origin}${sub}/.well-known/openid-configuration`] : [])]) {
      const r = await ask(t); if (r.status === 200 && r.body) { meta = r.body; break; }
    }
    if (!meta) throw new SignInError(502, about || first.status === 401 ? `Atlas could not find out where this service signs people in.${f.checkUrl ? ' If it gave you a key, remove this connector and add it again with that key.' : ''}` : 'This service did not ask for a sign-in.');
    if (meta.issuer !== listed) throw new SignInError(502, 'The sign-in server of this service gives another name than expected. Atlas does not use it.');
    if (!words(meta.code_challenge_methods_supported).includes('S256')) throw new SignInError(502, 'The sign-in of this service lacks a protection Atlas needs (PKCE).');
    const scope = new Set(said && challengeValue(said, 'scope') ? words(challengeValue(said, 'scope')) : words(about?.scopes_supported));
    for (const s of this.wider.get(f.id) ?? []) scope.add(s);
    if (scope.size && words(meta.scopes_supported).includes('offline_access')) scope.add('offline_access');
    return {
      issuer: meta.issuer, resource, scope: f.noScope || !scope.size ? undefined : [...scope].join(' '),
      authorizeUrl: await this.proper(meta.authorization_endpoint, f), tokenUrl: await this.proper(meta.token_endpoint, f),
      registerUrl: meta.registration_endpoint ? await this.proper(meta.registration_endpoint, f) : undefined,
      revokeUrl: meta.revocation_endpoint ? await this.proper(meta.revocation_endpoint, f) : undefined,
      auths: Array.isArray(meta.token_endpoint_auth_methods_supported) ? words(meta.token_endpoint_auth_methods_supported) : null,
      issInAnswer: meta.authorization_response_iss_parameter_supported === true,
    };
  }

  private authFor(secret: string | undefined, auths: string[] | null): Auth { return !secret ? 'none' : auths?.includes('client_secret_post') ? 'client_secret_post' : 'client_secret_basic'; }

  /** Who Atlas is to this service: what the owner registered, or else Atlas introduces itself. */
  private async client(f: StartFor, w: Found, back: string): Promise<{ clientId: string; clientSecret?: string; auth: Auth }> {
    const app = f.app ? { issuer: w.issuer, ...f.app } : this.read().apps[f.id];
    if (app) {
      if (app.issuer !== w.issuer) throw new SignInError(409, 'This service now signs people in somewhere else. Register Atlas with it again and give the new details.');
      if (f.app) this.change(s => { s.apps[f.id] = app; });
      this.needApp.delete(f.id);
      return { clientId: app.clientId, clientSecret: app.clientSecret, auth: this.authFor(app.clientSecret, w.auths) };
    }
    if (!w.registerUrl) { this.needApp.add(f.id); throw new SignInError(409, 'This service wants you to register Atlas with it first, and then give Atlas the client ID you get.'); }
    const how: Auth = !w.auths || w.auths.includes('none') ? 'none' : this.authFor('x', w.auths);
    const r = await ask(w.registerUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Atlas AI Command', client_uri: 'https://atlasaicommand.com', application_type: 'native',
      redirect_uris: [back], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: how, ...(w.scope ? { scope: w.scope } : {}) }) });
    if ((r.status !== 200 && r.status !== 201) || !word(r.body?.client_id, 2000)) { this.needApp.add(f.id); throw new SignInError(502, `This service did not let Atlas introduce itself (it answered ${r.status}). You can register Atlas with the service yourself and give Atlas the client ID you get.`); }
    const secret = word(r.body.client_secret, 4000) ? r.body.client_secret as string : undefined;
    const given = r.body.token_endpoint_auth_method;
    return { clientId: r.body.client_id, clientSecret: secret, auth: secret && ['none', 'client_secret_post', 'client_secret_basic'].includes(given) ? given : this.authFor(secret, w.auths) };
  }

  // ---------- signing in

  /** Gets everything ready and gives the address for the owner's browser. The rest happens when the browser comes back. */
  async start(f: StartFor): Promise<{ url: string }> {
    const turn = ++this.turn;
    this.flow?.stop('This sign-in was stopped because another one was started.');
    this.problems.delete(f.id); this.preparing = f.id;
    let made: http.Server | null = null;
    try {
      const w = await this.discover(f);
      const own = !!f.app || !!this.read().apps[f.id];
      let handle: (q: http.IncomingMessage, r: http.ServerResponse) => void = (_q, r) => { r.writeHead(503); r.end(); };
      const server = made = http.createServer((q, r) => handle(q, r));
      const port = await this.listen(server, own);
      const back = returnAddress(port);
      const c = await this.client(f, w, back);
      if (turn !== this.turn) throw new SignInError(409, 'This sign-in was stopped.');
      const state = b64(crypto.randomBytes(32)), verifier = b64(crypto.randomBytes(48));
      const u = new URL(w.authorizeUrl);
      const q: Record<string, string | undefined> = { response_type: 'code', client_id: c.clientId, redirect_uri: back, state, code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', resource: w.resource, scope: w.scope };
      for (const [k, v] of Object.entries(q)) if (v !== undefined) u.searchParams.set(k, v);

      let used = false;
      const flow: Flow = { id: f.id, server, timer: setTimeout(() => flow.stop('The sign-in was not finished in time. Press Sign in to try again.'), this.d.waitMs ?? WAIT_MS),
        stop: why => { clearTimeout(flow.timer); server.close(); setTimeout(() => server.closeAllConnections(), 3000).unref(); if (this.flow === flow) { this.flow = null; if (why) this.problems.set(f.id, why); this.d.changed(); } } };
      flow.timer.unref();
      handle = (req, res) => {
        const say = (status: number, title: string, text: string) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', Connection: 'close',
          'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" }); res.end(page(title, text)); };
        const at = new URL(req.url ?? '/', back);
        if (req.method !== 'GET' || at.pathname !== '/callback' || req.headers.host !== `127.0.0.1:${port}`) return say(404, 'Nothing here', 'This address is only used while you sign in to a connector.');
        // Something else on this PC, or an old browser tab, may knock here. It cannot know the state, and it does not end the sign-in.
        if (used || !same(at.searchParams.get('state') ?? '', state)) return say(400, 'This is not the sign-in Atlas is waiting for', 'Go back to Atlas and press Sign in again.');
        used = true;
        this.finish(f, w, c, back, verifier, at.searchParams, () => this.flow === flow).then(() => {
          flow.stop(); say(200, 'You are signed in', 'You can close this page and go back to Atlas.'); f.done();
        }, e => {
          const why = e instanceof SignInError ? e.message : 'The service could not be reached to finish the sign-in. Try again.';
          flow.stop(why); say(400, 'The sign-in did not work', 'Go back to Atlas to see why, and to try again.');
        });
      };
      this.flow = flow; this.preparing = null; this.d.changed();
      return { url: u.href };
    } catch (e) {
      made?.close();
      const err = e instanceof SignInError || (e as any).status ? e as Error : new SignInError(502, /timeout|abort/i.test(String((e as Error).name)) ? 'The service took too long to answer.' : 'The service could not be reached. Check your internet connection and try again.');
      if (turn === this.turn) { this.preparing = null; this.problems.set(f.id, err.message); this.d.changed(); }
      throw err;
    }
  }

  private async listen(server: http.Server, exact: boolean): Promise<number> {
    const on = (port: number) => new Promise<number>((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => { server.off('error', no); ok((server.address() as any).port); }); });
    const usual = this.d.port ?? SIGN_IN_PORT;
    try { return await on(usual); } catch {
      if (exact) throw new SignInError(409, `Another program on this PC is using the address this sign-in needs (port ${usual}). Close it and try again.`);
      return on(0);
    }
  }

  private async finish(f: StartFor, w: Found, c: { clientId: string; clientSecret?: string; auth: Auth }, back: string, verifier: string, q: URLSearchParams, current: () => boolean) {
    // Who answered comes first: nothing else in the answer counts, not even an error, if it came from somebody else.
    const iss = q.get('iss');
    if (iss !== null ? iss !== w.issuer : w.issInAnswer) throw new SignInError(502, 'The answer did not come from the sign-in server Atlas asked. It was not used.');
    const error = q.get('error');
    if (error !== null) throw new SignInError(403, error === 'access_denied' ? 'The sign-in was refused or cancelled on the page of the service.' : `The service refused the sign-in${/^[\w.-]{1,60}$/.test(error) ? ` (${error})` : ''}.`);
    const code = q.get('code');
    if (!code || code.length > 8000) throw new SignInError(502, 'The service did not send what Atlas needs to finish the sign-in.');
    if (!this.d.allowed()) throw new SignInError(403, 'Connectors are turned off on the Safety screen.');
    const base = { server: f.server, issuer: w.issuer, tokenUrl: w.tokenUrl, revokeUrl: w.revokeUrl, clientId: c.clientId, clientSecret: c.clientSecret, auth: c.auth, resource: w.resource, scope: w.scope };
    const r = await this.tokenCall(base, { grant_type: 'authorization_code', code, redirect_uri: back, code_verifier: verifier, resource: w.resource });
    const got = this.passFrom(r, base);
    if (!got) throw new SignInError(502, `The service did not finish the sign-in (it answered ${r.status}). Try again.`);
    if (!current()) { void this.revoke(got); throw new SignInError(409, 'This sign-in was stopped.'); }
    this.change(s => { s.passes[f.id] = got; });
    this.wider.delete(f.id);
  }

  private tokenCall(p: Pick<Pass, 'tokenUrl' | 'clientId' | 'clientSecret' | 'auth'>, form: Record<string, string>, url = p.tokenUrl) {
    const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, '+');
    const body = new URLSearchParams(form); const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (p.auth === 'client_secret_basic') headers.Authorization = 'Basic ' + Buffer.from(`${enc(p.clientId)}:${enc(p.clientSecret ?? '')}`).toString('base64');
    else { body.set('client_id', p.clientId); if (p.auth === 'client_secret_post') body.set('client_secret', p.clientSecret ?? ''); }
    return ask(url, { method: 'POST', headers, body: body.toString() });
  }
  private passFrom(r: { status: number; body: any }, base: Omit<Pass, 'access'>, refresh?: string): Pass | null {
    const b = r.body;
    if (r.status !== 200 || !word(b?.access_token, 20_000) || (b.token_type !== undefined && String(b.token_type).toLowerCase() !== 'bearer')) return null;
    const secs = Number(b.expires_in);
    return { ...base, access: b.access_token, refresh: word(b.refresh_token, 20_000) ? b.refresh_token : refresh, until: Number.isFinite(secs) && secs > 0 ? Date.now() + secs * 1000 : undefined, ended: undefined };
  }

  // ---------- using and renewing a pass

  /** The pass for a request to this service, renewed when it is about to run out. Null: the owner has to sign in (again). */
  async token(id: string, server: string, refused?: string): Promise<string | null> {
    const p = this.read().passes[id];
    if (!p || p.ended || p.server !== server) return null;      // a pass is only ever sent to the service it was made for
    const old = refused !== undefined && refused === p.access;
    if (!old && !(p.until && p.until - Date.now() < 60_000)) return p.access;
    if (!p.refresh) { if (!old && p.until! > Date.now()) return p.access; this.end(id, p.access); return null; }
    // Many services let a renewal be used once, so two requests at the same moment share one.
    let run = this.refreshing.get(id);
    if (!run) { run = this.renew(id, p).finally(() => this.refreshing.delete(id)); this.refreshing.set(id, run); }
    return run;
  }
  private async renew(id: string, p: Pass): Promise<string | null> {
    const r = await this.tokenCall(p, { grant_type: 'refresh_token', refresh_token: p.refresh!, resource: p.resource });
    const got = this.passFrom(r, p, p.refresh);
    if (this.read().passes[id]?.access !== p.access) { if (got) void this.revoke(got); return null; }      // signed out, or in again, meanwhile
    if (got) { this.change(s => { s.passes[id] = got; }); return got.access; }
    if (r.status === 400 || r.status === 401) { this.end(id, p.access); return null; }
    throw new SignInError(502, `The service could not renew your sign-in just now (it answered ${r.status}). Try again later.`);
  }
  /** The service no longer accepts this sign-in: what is left of it is of no use, so it is not kept. */
  private end(id: string, access: string) {
    this.change(s => { const p = s.passes[id]; if (p && p.access === access) s.passes[id] = { ...p, access: '', refresh: undefined, clientSecret: undefined, ended: true }; });
    this.problems.set(id, 'The service ended your sign-in. Press Sign in to connect again.'); this.d.changed();
  }
  /** The service said this pass does not reach far enough: the next sign-in asks for what was missing as well. */
  askWider(id: string, scope: string | undefined) { const p = this.read().passes[id]; if (scope && p) this.wider.set(id, [...new Set([...words(p.scope), ...words(scope)])]); }

  // ---------- signing out

  /** Forgets the sign-in on this PC, and asks the service to end it there as well. */
  async signOut(id: string, app = false): Promise<{ endedThere: boolean }> {
    this.cancel(id);
    const s = this.read(); const p = s.passes[id];
    this.problems.delete(id); this.wider.delete(id);
    if (p || (app && s.apps[id])) this.change(x => { delete x.passes[id]; if (app) delete x.apps[id]; });
    if (app) this.needApp.delete(id);
    this.d.changed();
    return { endedThere: p && !p.ended ? await this.revoke(p) : false };
  }
  private async revoke(p: Pass): Promise<boolean> {
    if (!p.revokeUrl) return false;
    try { return (await this.tokenCall(p, p.refresh ? { token: p.refresh, token_type_hint: 'refresh_token' } : { token: p.access, token_type_hint: 'access_token' }, p.revokeUrl)).status === 200; } catch { return false; }
  }
  cancel(id: string) { if (this.preparing === id) { this.turn++; this.preparing = null; } if (this.flow?.id === id) this.flow.stop(); }
  close() { this.turn++; this.flow?.stop(); }
}
