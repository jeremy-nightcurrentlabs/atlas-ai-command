// The owner's own ChatGPT plan as a brain, through "Sign in with ChatGPT", which OpenAI offers to open-source programs that run on a
// person's own computer: https://developers.openai.com/siwc/token-sharing-open-source
//
//   1. The owner's normal browser opens OpenAI's page. The password is typed there: Atlas never sees it.
//   2. OpenAI sends the browser back to a short-lived address on this PC (127.0.0.1) with a one-time code, and with the number under which
//      this Atlas is known from then on. Atlas starts under one general name and has no key of its own that could leak.
//   3. Atlas swaps the code for a pass, checks who signed it, and checks that the owner allowed the use of the plan.
//   4. Requests go to OpenAI's public address with that pass. OpenAI keeps no copy to continue from (store: false), so each request carries what it needs.
//
// OpenAI's terms for this: the pass stays on this PC, only the owner's own requests use it, and it is not lent, pooled or passed on.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import http from 'node:http';
import { writeFileAtomic } from '../paths.ts';
import { pieces } from '../pace.ts';
import { ask, b64, page, same, SignInError, word } from '../connector-signin.ts';
import type { ToolCall } from '../tools/types.ts';
import { httpError, streamLines, type Brain, type BrainRow, type ChatMessage, type ChatRequest, type Place, type RunCtx } from './types.ts';

const SCOPES = ['openid', 'profile', 'email', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct'];
const PLAN = 'chatgpt.tokens.use.direct';
const FIRST_NAME = 'dynamic_agent_client';                    // what every new program starts as; OpenAI answers with a number of its own
const APP = 'Atlas AI Command';
const BACK = '/auth/callback';                                // OpenAI keeps to this path; only the port may differ
const PORT = 47656;
const WAIT_MS = 10 * 60_000;
export const CHATGPT_CTX = 200_000;
export const USAGE_PAGE = 'https://chatgpt.com/settings/usage';

type Where = { auth: string; api: string; port?: number };
const REAL: Where = { auth: 'https://auth.openai.com', api: 'https://api.openai.com/v1' };
let where = REAL;
/** For tests: a stand-in for OpenAI on this PC. */
export function useOpenAiAt(w: Where | null) { where = w ?? REAL; }

type Pass = { access: string; refresh?: string; id: string; until: number; sub: string };
type Saved = { host: string; clientId?: string; sub?: string; pass?: Pass; ended?: boolean };
type Flow = { server: http.Server; timer: NodeJS.Timeout; stop(why?: string): void };

export class ChatGptAccount {
  private file: string; private allowed: () => boolean; private changed: () => void;
  private flow: Flow | null = null; private turn = 0;
  private renewing: Promise<string> | null = null;
  problem = '';
  constructor(d: { file: string; allowed: () => boolean; changed: () => void }) { this.file = d.file; this.allowed = d.allowed; this.changed = d.changed; }

  private read(): Saved {
    let s: Saved | null = null; try { s = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* none yet */ }
    if (s && typeof s.host === 'string') return s;
    // A number for this PC that says nothing about whose it is. OpenAI asks that it stays the same.
    const fresh = { host: 'urn:uuid:' + crypto.randomUUID() }; this.write(fresh); return fresh;
  }
  private write(s: Saved) { writeFileAtomic(this.file, JSON.stringify(s)); }

  /** What the screens may know: never a pass, and never whose account it is. */
  view() { const s = this.read(); return { signedIn: !!s.pass && !s.ended, signingIn: !!this.flow, problem: this.problem }; }

  private async about() {
    const r = await ask(where.auth + '/.well-known/openid-configuration');
    if (r.status !== 200 || r.body?.issuer !== where.auth) throw new SignInError(502, 'OpenAI did not say how to sign in. Try again later.');
    const ours = (u: unknown) => { try { return new URL(String(u)).origin === where.auth ? String(u) : ''; } catch { return ''; } };
    return { keys: ours(r.body.jwks_uri), revoke: ours(r.body.revocation_endpoint) };
  }
  private post(url: string, form: Record<string, string>) { return ask(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() }); }
  private tokenUrl = () => where.auth + '/api/accounts/oauth/token';

  // ---------- signing in

  /** Gives the address for the owner's browser. The rest happens when the browser comes back. */
  async start(): Promise<{ url: string }> {
    const turn = ++this.turn;
    this.flow?.stop(); this.problem = '';
    const saved = this.read();
    let handle: http.RequestListener = (_q, r) => { r.writeHead(503); r.end(); };
    const server = http.createServer((q, r) => handle(q, r));
    const port = await listen(server, where.port ?? PORT);
    if (turn !== this.turn) { server.close(); throw new SignInError(409, 'This sign-in was stopped.'); }
    const back = `http://127.0.0.1:${port}${BACK}`;
    const state = b64(crypto.randomBytes(32)), nonce = b64(crypto.randomBytes(32)), verifier = b64(crypto.randomBytes(48));
    const u = new URL(where.auth + '/api/accounts/authorize');
    for (const [k, v] of Object.entries({
      client_id: saved.clientId ?? FIRST_NAME, ...(saved.clientId ? {} : { agent_name_hint: APP }), ext_agent_host_id: saved.host,
      response_type: 'code', redirect_uri: back, scope: SCOPES.join(' '), resource: where.api, state, nonce,
      code_challenge_method: 'S256', code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()),
    })) u.searchParams.set(k, v);

    let used = false;
    const flow: Flow = { server, timer: setTimeout(() => flow.stop('The sign-in was not finished in time. Try again.'), WAIT_MS),
      stop: why => { clearTimeout(flow.timer); server.close(); setTimeout(() => server.closeAllConnections(), 3000).unref(); if (this.flow === flow) { this.flow = null; if (why) this.problem = why; this.changed(); } } };
    flow.timer.unref();
    handle = (req, res) => {
      const say = (status: number, title: string, text: string) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', Connection: 'close',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'" }); res.end(page(title, text)); };
      const at = new URL(req.url ?? '/', back);
      if (req.method !== 'GET' || at.pathname !== BACK || req.headers.host !== `127.0.0.1:${port}`) return say(404, 'Nothing here', 'This address is only used while you sign in.');
      // Something else on this PC may knock here. It cannot know the state, and it does not end the sign-in.
      if (used || !same(at.searchParams.get('state') ?? '', state)) return say(400, 'This is not the sign-in Atlas is waiting for', 'Go back to Atlas and start the sign-in again.');
      used = true;
      this.finish(at.searchParams, saved, back, verifier, nonce, () => this.flow === flow).then(
        () => { flow.stop(); say(200, 'You are signed in', 'You can close this page and go back to Atlas.'); },
        e => { flow.stop(e instanceof SignInError ? e.message : 'OpenAI could not be reached to finish the sign-in. Try again.'); say(400, 'The sign-in did not work', 'Go back to Atlas to see why, and to try again.'); });
    };
    this.flow = flow; this.changed();
    return { url: u.href };
  }

  private async finish(q: URLSearchParams, saved: Saved, back: string, verifier: string, nonce: string, current: () => boolean) {
    const error = q.get('error');
    if (error !== null) throw new SignInError(403, error === 'access_denied' ? 'The sign-in was refused or cancelled on OpenAI\'s page.' : `OpenAI refused the sign-in${/^[\w.-]{1,60}$/.test(error) ? ` (${error})` : ''}.`);
    const code = q.get('code'), given = q.get('client_id');
    if (!word(code, 8000)) throw new SignInError(502, 'OpenAI did not send what Atlas needs to finish the sign-in.');
    if (saved.clientId && given !== null && given !== saved.clientId) throw new SignInError(502, 'OpenAI answered for another program than this one. The answer was not used.');
    const clientId = saved.clientId ?? given;
    if (!word(clientId, 500) || clientId === FIRST_NAME) throw new SignInError(502, 'OpenAI did not register Atlas. Try again.');
    if (!this.allowed()) throw new SignInError(403, 'Your safety setting no longer allows Atlas to use the internet.');
    const r = await this.post(this.tokenUrl(), { grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: back, resource: where.api });
    if (r.status !== 200 || !word(r.body?.access_token, 40_000) || !word(r.body?.id_token, 40_000)) throw new SignInError(502, `OpenAI did not finish the sign-in (it answered ${r.status}). Try again.`);
    const about = await this.about();
    const sub = await whoSigned(r.body.id_token, about.keys, clientId, nonce);
    // Being signed in is not enough: the owner must have allowed the use of the plan on OpenAI's page.
    if (!String(r.body.scope ?? q.get('scope') ?? '').split(/\s+/).includes(PLAN)) throw new SignInError(403, 'OpenAI signed you in, but did not allow Atlas to use your ChatGPT plan. Try again and allow it, or check with OpenAI whether your plan includes this.');
    if (!current()) { if (about.revoke) void this.post(about.revoke, { token: r.body.refresh_token ?? r.body.access_token, client_id: clientId }).catch(() => {}); throw new SignInError(409, 'This sign-in was stopped.'); }
    this.write({ host: saved.host, clientId, sub, pass: passFrom(r.body, sub, r.body.id_token) });
  }
  cancel() { this.turn++; this.flow?.stop(); }

  // ---------- using and renewing the pass

  /** The pass for a request, renewed when it is about to run out. Throws a plain sentence when the owner has to sign in (again). */
  async pass(refused?: string): Promise<string> {
    const s = this.read(), p = s.pass;
    if (!p || s.ended) throw new Error(s.ended ? 'Your ChatGPT sign-in has ended. Sign in again on the Brains screen' : 'You are not signed in with ChatGPT. Sign in on the Brains screen, and ask again');
    if (p.access !== refused && p.until - Date.now() > 60_000) return p.access;
    // A renewal can be used once, so requests at the same moment share one.
    return this.renewing ??= this.renew(s, p).finally(() => { this.renewing = null; });
  }
  private async renew(s: Saved, p: Pass): Promise<string> {
    const over = () => { const now = this.read(); if (now.pass?.access === p.access) { this.write({ host: now.host, clientId: now.clientId, sub: now.sub, ended: true }); this.problem = 'Your ChatGPT sign-in has ended. Sign in again.'; this.changed(); } return new Error('Your ChatGPT sign-in has ended. Sign in again on the Brains screen'); };
    if (!p.refresh) throw over();
    const r = await this.post(this.tokenUrl(), { grant_type: 'refresh_token', client_id: s.clientId!, refresh_token: p.refresh, resource: where.api })
      .catch(() => { throw new Error('OpenAI could not be reached. Check the internet connection of this PC'); });
    if (r.status === 200 && word(r.body?.access_token, 40_000)) {
      const now = this.read();
      if (now.pass?.access !== p.access) throw new Error('You signed out of ChatGPT');
      this.write({ ...now, pass: { ...passFrom(r.body, p.sub, p.id), refresh: word(r.body.refresh_token, 40_000) ? r.body.refresh_token : p.refresh } });
      return r.body.access_token;
    }
    const code = String(r.body?.error?.code ?? r.body?.error ?? '');
    if (/^(invalid_grant|invalid_refresh_token|token_expired|refresh_token_(expired|invalidated|reused))$/.test(code)) throw over();
    throw new Error('OpenAI could not renew your sign-in just now. Try again later');
  }

  /** The models this account may use. */
  async models(): Promise<{ id: string; name: string }[]> {
    // OpenAI sends long texts with every model (such as its instructions), so this list is far larger than its names.
    const get = async (p: string) => ask(where.api + '/models', { headers: { Authorization: `Bearer ${p}` } }, 20_000_000);
    let p = await this.pass(), r = await get(p);
    if (r.status === 401) { p = await this.pass(p); r = await get(p); }
    if (r.status !== 200 || !Array.isArray(r.body?.models)) throw new SignInError(502, r.status === 403 ? 'OpenAI does not allow the use of this plan here. It depends on your plan, your workspace and your country.' : `OpenAI did not give the list of models (it answered ${r.status}). Try again later.`);
    return r.body.models.filter((m: any) => m?.visibility === 'list' && word(m.slug, 100)).map((m: any) => ({ id: m.slug, name: typeof m.display_name === 'string' && m.display_name.trim() ? m.display_name.slice(0, 80) : m.slug }));
  }

  /** Forgets the pass on this PC and asks OpenAI to end it there. The number of this Atlas is kept for a next time. */
  async signOut(): Promise<{ endedThere: boolean }> {
    this.cancel();
    const s = this.read(); this.problem = '';
    this.write({ host: s.host, clientId: s.clientId, sub: s.sub }); this.changed();
    if (!s.pass) return { endedThere: false };
    try {
      const { revoke } = await this.about();
      return { endedThere: !!revoke && (await this.post(revoke, { token: s.pass.refresh ?? s.pass.access, token_type_hint: s.pass.refresh ? 'refresh_token' : 'access_token', client_id: s.clientId! })).status === 200 };
    } catch { return { endedThere: false }; }
  }
}

function passFrom(b: any, sub: string, id: string): Pass {
  const secs = Number(b.expires_in);
  return { access: b.access_token, refresh: word(b.refresh_token, 40_000) ? b.refresh_token : undefined, id: word(b.id_token, 40_000) ? b.id_token : id, until: Date.now() + (Number.isFinite(secs) && secs > 0 ? secs : 600) * 1000, sub };
}
async function listen(server: http.Server, usual: number): Promise<number> {
  const on = (port: number) => new Promise<number>((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => { server.off('error', no); ok((server.address() as any).port); }); });
  try { return await on(usual); } catch { return on(0); }
}

/** Checks the signed note that says who signed in, and gives back the account's number. */
async function whoSigned(note: string, keysAt: string, clientId: string, nonce: string): Promise<string> {
  const bad = () => new SignInError(502, 'The answer of OpenAI could not be checked, so it was not used. Try again.');
  if (!keysAt) throw bad();
  const [h, b, sig] = note.split('.');
  let head: any, body: any; try { head = JSON.parse(Buffer.from(h, 'base64url').toString()); body = JSON.parse(Buffer.from(b, 'base64url').toString()); } catch { throw bad(); }
  const kinds: Record<string, string> = { RS256: 'RSA', ES256: 'EC' };
  const keys = (await ask(keysAt)).body?.keys;
  const jwk = Object.hasOwn(kinds, head?.alg) && Array.isArray(keys) ? keys.find((k: any) => k?.kid === head.kid && k.kty === kinds[head.alg]) : null;
  if (!jwk || !sig) throw bad();
  let good = false;
  try { good = crypto.verify('sha256', Buffer.from(`${h}.${b}`), { key: crypto.createPublicKey({ key: jwk, format: 'jwk' }), ...(head.alg === 'ES256' ? { dsaEncoding: 'ieee-p1363' as const } : {}) }, Buffer.from(sig, 'base64url')); } catch { /* not good */ }
  const forUs = Array.isArray(body.aud) ? body.aud.includes(clientId) : body.aud === clientId;
  if (!good || body.iss !== where.auth || !forUs || !(Number(body.exp) * 1000 > Date.now() - 60_000) || typeof body.nonce !== 'string' || !same(body.nonce, nonce) || !word(body.sub, 500)) throw bad();
  return body.sub;
}

let account: ChatGptAccount | null = null;
/** Set by the part that owns the sign-in (parts/plans.ts). */
export function setChatGpt(a: ChatGptAccount | null) { account = a; }

// ---------- asking

const wire = (m: ChatMessage): Record<string, unknown>[] => m.role === 'tool' ? [{ type: 'function_call_output', call_id: m.toolCallId, output: m.content }]
  : m.role === 'assistant' ? [...(m.content ? [{ role: 'assistant', content: m.content }] : []), ...(m.toolCalls ?? []).map(c => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.args ?? {}) }))]
  : [{ role: 'user', content: m.content }];

/** Why it did not work, in Atlas's words. OpenAI's own could quote the request, and errors are recorded. */
function why(code: string, status?: number): Error {
  if (/usage_limit_exceeded|rate_limit/.test(code) || status === 429) return new Error(`Usage limit reached. It can be the limit of your ChatGPT plan or one for Atlas. See ${USAGE_PAGE}, or choose another brain`);
  if (/usage_unavailable|user_unavailable|overloaded|server_error/.test(code) || status === 503) return new Error('OpenAI is not available just now. Try again in a few minutes');
  if (/unsupported_capability|model_not_found/.test(code) || status === 404) return new Error('Your ChatGPT plan cannot do this with the model you chose. Add another model on the Brains screen');
  if (/context_length/.test(code)) return Object.assign(new Error('The conversation is too long for this model'), { tooLong: true });
  if (status === 401) return new Error('OpenAI did not accept your sign-in. Sign in again on the Brains screen');
  if (status === 403) return new Error('OpenAI does not allow the use of this ChatGPT plan here. It depends on your plan, your workspace and your country');
  return new Error('ChatGPT could not finish this answer');
}

export class ChatGptBrain implements Brain {
  row: BrainRow; managed = false; place: Place = 'cloud'; usesLocalGpu = false;
  caps = { text: true, image: false, canContinue: false };
  constructor(row: BrainRow) { this.row = row; }
  needMb() { return 0; }

  async chat(req: ChatRequest, ctx: RunCtx): Promise<void> {
    if (!account) throw new Error('You are not signed in with ChatGPT. Sign in on the Brains screen, and ask again');
    const system = req.messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
    const body = JSON.stringify({
      model: this.row.config.model, instructions: system || 'You answer a person who asks you something in Atlas AI Command, a program on their own computer.',
      input: req.messages.filter(m => m.role !== 'system').flatMap(wire), store: false, stream: true,
      ...(req.tools?.length ? { tools: req.tools.map(t => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false })) } : {}),
    });
    const send = (pass: string) => fetch(where.api + '/responses', { method: 'POST', redirect: 'error', signal: ctx.signal, body, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pass}` } })
      .catch(e => { throw ctx.signal.aborted ? e : new Error('OpenAI could not be reached. Check the internet connection of this PC'); });
    let pass = await account.pass(), res = await send(pass);
    if (res.status === 401) { await res.body?.cancel().catch(() => {}); pass = await account.pass(pass); res = await send(pass); }
    if (!res.ok) {
      const copy = res.clone(); let code = ''; try { code = String((await res.json() as any)?.error?.code ?? ''); } catch { /* only words */ }
      const long = await httpError(copy, 'ChatGPT');
      throw (long as any).tooLong ? long : why(code, res.status);
    }
    const calls: ToolCall[] = [], unreadable: { tool: string; chars: number }[] = [];
    let arrived = 0, ended = '', words = false;
    const pace = (t: unknown) => { if (typeof t === 'string' && t) { arrived += pieces(t); ctx.onPace?.(arrived, true); } };
    for await (const line of streamLines(res)) {
      if (!line.startsWith('data:')) continue;
      let e: any; try { e = JSON.parse(line.slice(5)); } catch { continue; }
      if (e.type === 'response.output_text.delta' || e.type === 'response.refusal.delta') { if (e.delta) { words = true; ctx.onDelta?.(e.delta); pace(e.delta); } }
      else if (typeof e.type === 'string' && e.type.startsWith('response.reasoning')) { ctx.onThinking?.(); ctx.onWriting?.(); pace(e.delta); }
      else if (e.type === 'response.output_item.added') { if (e.item?.type === 'reasoning') ctx.onThinking?.(); ctx.onWriting?.(); }
      else if (e.type === 'response.function_call_arguments.delta') { ctx.onWriting?.(); pace(e.delta); }
      else if (e.type === 'response.output_item.done' && e.item?.type === 'function_call' && typeof e.item.name === 'string') {
        let args: any = null; const raw = String(e.item.arguments || '{}');
        try { args = JSON.parse(raw); } catch { unreadable.push({ tool: e.item.name.slice(0, 64), chars: raw.length }); }
        const fine = args && typeof args === 'object' && !Array.isArray(args);
        calls.push({ id: String(e.item.call_id), name: e.item.name.slice(0, 64), args: fine ? args : {}, ...(args === null ? { bad: 'unreadable' as const } : {}) });
      }
      else if (e.type === 'error' || e.type === 'response.failed') throw why(String(e.response?.error?.code ?? e.error?.code ?? e.code ?? ''));
      else if (e.type === 'response.completed' || e.type === 'response.incomplete') {
        const u = e.response?.usage; ended = e.type === 'response.completed' ? 'stop' : e.response?.incomplete_details?.reason === 'max_output_tokens' ? 'length' : 'cut off';
        if (u) { ctx.onUsage?.(u.input_tokens ?? 0, u.output_tokens ?? 0); if (u.output_tokens) ctx.onPaceTotal?.(u.output_tokens); }
      }
    }
    // Only OpenAI's own word that it is complete counts: a line that broke is not an answer.
    if (!ended) throw new Error('The connection to ChatGPT broke before the answer was complete');
    if (ended === 'length') ctx.onNote?.('reached the length limit');
    else if (ended === 'cut off') { if (!words) throw why(''); ctx.onNote?.('ChatGPT ended this answer early'); }
    if (calls.length && req.tools?.length && ended === 'stop') ctx.onToolCalls?.(calls.slice(0, 8));
    ctx.onEnd?.({ finish: calls.length ? 'tool_calls' : ended, unreadable });
  }
}
