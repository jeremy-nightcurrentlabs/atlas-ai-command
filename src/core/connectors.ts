// Connectors: ways for Atlas to reach other services and tools, using the open
// Model Context Protocol (MCP), which many products now speak.
//
//   - A list of trusted connectors ships with Atlas. The owner turns on the ones they want.
//   - Nothing is connected until the owner adds it, and adding shows what will leave the PC.
//   - Keys the owner gives are kept in one private file and are never shown again or sent to screens.
//   - Services that want the owner's account are signed in to in the owner's own browser (connector-signin.ts).
//   - Programs that run on this PC are started with fixed, version-pinned commands and a bare environment.
import fs from './rooms/fs.ts';
import path from 'node:path';
import { spawn, type ChildProcess } from './programs.ts';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { Store } from './store.ts';
import type { Paths } from './paths.ts';
import { writeFileAtomic } from './paths.ts';
import { SignIns, returnAddress, challengeValue } from './connector-signin.ts';
import { reachOfUrl } from './safety.ts';

export type ConnectorEntry = {
  id: string; name: string; maker: string; category: string; kind: 'remote' | 'local'; what: string; leaves: string;
  url?: string; run?: { with: 'npx' | 'uvx'; package: string; version: string; args?: string[] };
  signIn: 'none' | 'key' | 'account'; keyHelp?: string;
  register?: { help: string; url: string };   // the owner must register Atlas with this service by hand, there
  noScope?: boolean;                          // the service wants no list of what is asked for
  needs?: 'workspaces';
};
type Added = { id: string; enabled: boolean; ask: boolean; addedAt: number; custom?: { name: string; url: string; account?: boolean }; workspaces?: string[] };
/** looks: it only reads, as the connector says itself or as its name says. Nothing is allowed because of it. */
export type Tool = { name: string; description?: string; inputSchema?: unknown; looks?: boolean };
const LOOKS = /^(?:\w+[._/-])?(?:get|list|read|search|find|fetch|query|lookup|look|show|view|describe)(?:[._/-]|$|(?=[A-Z]))/;
export const onlyReads = (name: string, hints: any): boolean => (typeof hints?.readOnlyHint === 'boolean' ? hints.readOnlyHint : LOOKS.test(name) && hints?.destructiveHint !== true);
class CnError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROTOCOL = '2025-06-18';
const CLIENT = { name: 'atlas-ai-command', version: '1' };

// ---------- speaking the protocol

interface Wire { request(method: string, params?: unknown, timeoutMs?: number): Promise<any>; notify(method: string, params?: unknown): Promise<void>; close(): Promise<void>; }

type Pass = { token: (refused?: string) => Promise<string | null>; askWider: (scope?: string) => void };
const SIGN_IN_AGAIN = 'The service ended your sign-in. Press Sign in to connect again.';

/** A connector that is a web address. Each request is a POST; the answer is JSON or a short event stream. */
class HttpWire implements Wire {
  private url: string; private key?: string; private pass?: Pass; private session?: string; private version?: string; private n = 0;
  constructor(url: string, key?: string, pass?: Pass) { this.url = url; this.key = key; this.pass = pass; }
  private async post(body: unknown, timeoutMs: number, refused?: string): Promise<any> {
    const key = this.pass ? await this.pass.token(refused) : this.key;
    if (this.pass && !key) throw new CnError(401, SIGN_IN_AGAIN);
    const r = await fetch(this.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': 'atlas-ai-command',
        ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(this.session ? { 'Mcp-Session-Id': this.session } : {}), ...(this.version ? { 'MCP-Protocol-Version': this.version } : {}) },
      body: JSON.stringify(body) });
    if (this.pass && (r.status === 401 || r.status === 403)) {
      const said = r.headers.get('www-authenticate'); await r.body?.cancel().catch(() => {});
      // Refused means not done, so the same request may be sent once more with a renewed pass.
      if (r.status === 401) { if (refused === undefined) return this.post(body, timeoutMs, key!); throw new CnError(401, SIGN_IN_AGAIN); }
      if (challengeValue(said, 'error') === 'insufficient_scope') { this.pass.askWider(challengeValue(said, 'scope')); throw new CnError(403, 'The service wants you to allow more for this. Press Sign in again on the Connectors screen.'); }
      throw new CnError(403, 'The service does not let your account do this.');
    }
    if (r.status === 401 || r.status === 403) throw new CnError(r.status, this.key ? 'The service did not accept the key. Check it and try again.' : 'This service needs you to sign in.');
    if (!r.ok) throw new CnError(502, `The service answered ${r.status}.`);
    const sid = r.headers.get('mcp-session-id'); if (sid && /^[\x21-\x7e]{1,200}$/.test(sid)) this.session = sid;
    if (r.status === 202) return null;
    const type = r.headers.get('content-type') ?? '';
    const text = await r.text();
    if (text.length > 4_000_000) throw new CnError(502, 'The service sent too much at once.');
    if (type.includes('text/event-stream')) {
      // Find the answer to our question among the events.
      for (const block of text.split(/\r?\n\r?\n/)) {
        const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
        if (!data) continue;
        try { const m = JSON.parse(data); if (m && (m.result !== undefined || m.error) && m.id === (body as any).id) return m; } catch { /* not ours */ }
      }
      return null;
    }
    try { return JSON.parse(text); } catch { throw new CnError(502, 'The service did not answer in the expected way.'); }
  }
  async request(method: string, params?: unknown, timeoutMs = 30_000) {
    const m = await this.post({ jsonrpc: '2.0', id: ++this.n, method, ...(params === undefined ? {} : { params }) }, timeoutMs);
    if (!m) throw new CnError(502, 'The service did not answer.');
    if (m.error) throw new CnError(502, `The service reported a problem: ${String(m.error.message ?? 'unknown').slice(0, 300)}`);
    if (method === 'initialize' && typeof m.result?.protocolVersion === 'string') this.version = m.result.protocolVersion;
    return m.result;
  }
  async notify(method: string, params?: unknown) { await this.post({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }, 15_000).catch(() => {}); }
  async close() { /* nothing is held open */ }
}

/** A connector that is a program on this PC. Messages are single lines of JSON on its input and output. */
class ProgramWire implements Wire {
  private p: ChildProcess; private n = 0; private waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void; t: NodeJS.Timeout }>(); private buf = ''; private err = ''; private dead = false;
  constructor(cmd: string, args: string[], env: Record<string, string>, cwd: string) {
    this.p = spawn(cmd, args, { env, cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
    this.p.stdout!.setEncoding('utf8'); this.p.stderr!.setEncoding('utf8');
    this.p.stdin!.on('error', () => { /* the program went away while we were writing */ });
    this.p.stdout!.on('data', (d: string) => {
      this.buf += d; if (this.buf.length > 8_000_000) { this.buf = ''; return; }
      let i: number;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
        if (!line) continue;
        let m: any; try { m = JSON.parse(line); } catch { continue; }
        if (m && typeof m.id === 'number' && (m.result !== undefined || m.error)) {
          const w = this.waiting.get(m.id);
          if (w) { clearTimeout(w.t); this.waiting.delete(m.id); if (m.error) w.no(new CnError(502, `The connector reported a problem: ${String(m.error.message ?? 'unknown').slice(0, 300)}`)); else w.ok(m.result); }
        } else if (m && m.id !== undefined && m.method) this.send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not supported' } });   // the program asked us something: Atlas offers nothing back
      }
    });
    this.p.stderr!.on('data', (d: string) => { this.err = (this.err + d).slice(-2000); });
    const end = (why: string) => { this.dead = true; for (const w of this.waiting.values()) { clearTimeout(w.t); w.no(new CnError(502, why)); } this.waiting.clear(); };
    this.p.on('error', e => end((e as any).code === 'ENOENT' ? 'The program this connector needs was not found on this PC.' : `The connector could not start: ${e.message}`));
    this.p.on('exit', () => end(`The connector stopped. ${this.err.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`));
  }
  private send(m: unknown) { if (!this.dead) this.p.stdin!.write(JSON.stringify(m) + '\n'); }
  request(method: string, params?: unknown, timeoutMs = 30_000): Promise<any> {
    return new Promise((ok, no) => {
      if (this.dead) return no(new CnError(502, 'The connector is not running.'));
      const id = ++this.n;
      const t = setTimeout(() => { this.waiting.delete(id); no(new CnError(504, 'The connector took too long to answer.')); }, timeoutMs);
      this.waiting.set(id, { ok, no, t });
      this.send({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
    });
  }
  async notify(method: string, params?: unknown) { this.send({ jsonrpc: '2.0', method, ...(params === undefined ? {} : { params }) }); }
  async close() {
    if (this.dead) return;
    await new Promise<void>(r => {
      const hard = setTimeout(() => { try { this.p.kill(); } catch { /* gone */ } }, 1500);
      const giveUp = setTimeout(r, 4000);
      this.p.once('exit', () => { clearTimeout(hard); clearTimeout(giveUp); r(); });
      try { this.p.stdin!.end(); } catch { /* already closed */ }
    });
  }
}

// ---------- the connectors themselves

type Deps = {
  store: Store; paths: Paths;
  allowed: () => boolean;                                   // the owner's safety choice
  workspacePath: (id: string) => string | null;             // a chosen folder, for connectors that work on files
  programs?: Record<string, { cmd: string; args: string[] }>;   // tests: stand-ins for the programs
  seed?: ConnectorEntry[];                                  // tests: a stand-in list
  signInPort?: number;                                      // tests: another way back from the browser
};

/** A connection problem in words a person can act on. */
function plainProblem(e: Error): string {
  const m = String(e.message ?? '');
  if (/^fetch failed$|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|socket hang up/i.test(m)) return 'The service could not be reached. Check your internet connection and try again.';
  if (/abort|timed? ?out/i.test(m)) return 'The service took too long to answer.';
  if (/ENOENT|spawn/i.test(m)) return 'The program for this connector could not be started.';
  return m.slice(0, 300);
}

export class Connectors extends EventEmitter {
  private d: Deps; private seed: ConnectorEntry[];
  private live = new Map<string, { wire: Wire; tools: Tool[]; server: string; at: number }>();
  private problems = new Map<string, string>();
  private signIns: SignIns;
  constructor(d: Deps) {
    super(); this.d = d;
    this.signIns = new SignIns({ file: path.join(d.paths.root, 'connector-signins.json'), allowed: d.allowed, reach: url => reachOfUrl(url), changed: () => this.emit('change'), port: d.signInPort });
    if (d.seed) this.seed = d.seed;
    else try { this.seed = JSON.parse(fs.readFileSync(path.join(HERE, 'connectors', 'seed.json'), 'utf8')).entries; } catch { this.seed = []; }
  }
  private added(): Added[] { return this.d.store.getSetting<Added[]>('connectors', []); }
  private save(list: Added[]) { this.d.store.setSetting('connectors', list); }
  private keyFile() { return path.join(this.d.paths.root, 'connector-keys.json'); }
  private keys(): Record<string, string> { try { return JSON.parse(fs.readFileSync(this.keyFile(), 'utf8')); } catch { return {}; } }
  private setKey(id: string, key: string | null) { const k = this.keys(); if (key === null) delete k[id]; else k[id] = key; writeFileAtomic(this.keyFile(), JSON.stringify(k)); }
  private entry(a: Added): ConnectorEntry | null {
    if (a.custom) return { id: a.id, name: a.custom.name, maker: 'Added by you', category: 'Your own', kind: 'remote', url: a.custom.url, signIn: this.keys()[a.id] ? 'key' : a.custom.account ? 'account' : 'none', what: 'A connector you added yourself.', leaves: `Requests go to ${new URL(a.custom.url).host}. This one is not from the trusted list.` };
    return this.seed.find(e => e.id === a.id) ?? null;
  }
  private gate() { if (!this.d.allowed()) throw new CnError(403, 'Connectors are turned off in Settings.'); }

  /** Is the helper program a local connector needs on this PC? (Node.js for some, uv for others.) */
  private program(w: 'npx' | 'uvx'): { cmd: string; args: string[] } | null {
    if (this.d.programs) return this.d.programs[w] ?? null;
    const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    const find = (names: string[]) => { for (const dir of dirs) for (const n of names) { const f = path.join(dir, n); try { if (fs.statSync(f).isFile()) return f; } catch { /* not here */ } } return null; };
    if (w === 'uvx') { const f = find(process.platform === 'win32' ? ['uvx.exe'] : ['uvx']); return f ? { cmd: f, args: [] } : null; }
    if (process.platform !== 'win32') { const f = find(['npx']); return f ? { cmd: f, args: ['-y'] } : null; }
    // On Windows "npx" is a script, so the Node program is started directly with npx's own file. No command shell is involved.
    const node = find(['node.exe']); if (!node) return null;
    const cli = path.join(path.dirname(node), 'node_modules', 'npm', 'bin', 'npx-cli.js');
    return fs.existsSync(cli) ? { cmd: node, args: [cli, '-y'] } : null;
  }

  /** The trusted list, with what the owner has added and how each one is doing. */
  list() {
    const added = this.added(); const keys = this.keys();
    const view = (e: ConnectorEntry, a?: Added) => {
      const live = this.live.get(e.id);
      const missing = e.kind === 'local' && e.run && !this.program(e.run.with) ? (e.run.with === 'npx' ? 'Needs Node.js installed on this PC (nodejs.org).' : 'Needs the "uv" tool installed on this PC (docs.astral.sh/uv).') : '';
      return { id: e.id, name: e.name, maker: e.maker, category: e.category, kind: e.kind, what: e.what, leaves: e.leaves, signIn: e.signIn, keyHelp: e.keyHelp, needs: e.needs,
        where: e.kind === 'remote' ? new URL(e.url!).host : 'this PC', trusted: !a?.custom,
        available: !missing, unavailableWhy: missing,
        ...(e.signIn === 'account' ? this.accountView(e) : {}),
        added: !!a, enabled: a?.enabled ?? false, ask: a?.ask ?? true, hasKey: !!keys[e.id], workspaces: a?.workspaces ?? [],
        connected: !!live, tools: live?.tools.map(t => ({ name: t.name, description: (t.description ?? '').slice(0, 400) })) ?? [], problem: this.problems.get(e.id) };
    };
    const out = this.seed.map(e => view(e, added.find(a => a.id === e.id)));
    for (const a of added.filter(x => x.custom)) { const e = this.entry(a); if (e) out.push(view(e, a)); }
    return { allowed: this.d.allowed(), connectors: out, categories: [...new Set(out.map(c => c.category))] };
  }
  private accountView(e: ConnectorEntry) {
    const s = this.signIns.view(e.id);
    return { ...s, needsApp: !!e.register || s.needsApp, register: e.register, returnTo: returnAddress(this.d.signInPort) };
  }
  count() { return this.added().filter(a => a.enabled).length; }

  /** Turns a connector on. Keys go straight into the private file. */
  async add(b: { id?: unknown; key?: unknown; workspaces?: unknown; url?: unknown; name?: unknown }, checkUrl: (url: string) => Promise<unknown>) {
    this.gate();
    const list = this.added(); let a: Added;
    if (b?.url !== undefined) {
      // The owner's own connector: an https address only (or this PC), and marked as not from the trusted list.
      if (typeof b.url !== 'string' || b.url.length > 500) throw new CnError(400, 'Type the address of the connector');
      let u: URL; try { u = new URL(b.url); } catch { throw new CnError(400, 'That is not a web address'); }
      const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
      if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new CnError(400, 'Use an https address');
      if (u.username || u.password) throw new CnError(400, 'Do not put a name or password in the address');
      await checkUrl(u.href);
      const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 60) : u.host;
      a = { id: 'own-' + Buffer.from(u.href).toString('hex').slice(0, 40), enabled: true, ask: true, addedAt: Date.now(), custom: { name, url: u.href } };
    } else {
      const e = this.seed.find(x => x.id === b?.id) ?? null;
      if (!e) throw new CnError(404, 'That connector is not in the list');
      if (e.run && !this.program(e.run.with)) throw new CnError(409, e.run.with === 'npx' ? 'This connector needs Node.js installed on this PC (nodejs.org).' : 'This connector needs the "uv" tool installed on this PC (docs.astral.sh/uv).');
      a = { id: e.id, enabled: true, ask: true, addedAt: Date.now() };
      if (e.needs === 'workspaces') {
        if (!Array.isArray(b.workspaces) || !b.workspaces.length || b.workspaces.some(w => typeof w !== 'string' || !this.d.workspacePath(w))) throw new CnError(400, 'Choose at least one workspace this connector may use');
        a.workspaces = b.workspaces as string[];
      }
      if (e.signIn === 'key' && b.key === undefined && !this.keys()[e.id]) throw new CnError(400, 'This connector needs a key from the service');
    }
    if (list.some(x => x.id === a.id)) throw new CnError(409, 'That connector is already added');
    if (list.length >= 40) throw new CnError(409, 'That is a lot of connectors. Remove one first.');
    if (b.key !== undefined) { if (typeof b.key !== 'string' || b.key.length < 8 || b.key.length > 4000 || /\s/.test(b.key)) throw new CnError(400, 'That does not look like a key'); this.setKey(a.id, b.key); }
    this.save([...list, a]);
    this.emit('change');
    if (this.entry(a)?.signIn === 'account') return { id: a.id, connected: false, signIn: true };       // the owner signs in next
    return this.check(a.id).catch(err => {
      const now = this.added().find(x => x.id === a.id);
      return now && this.entry(now)?.signIn === 'account' ? { id: a.id, connected: false, signIn: true } : { id: a.id, connected: false, problem: (err as Error).message };
    });
  }

  /** Starts signing in: gives the address the owner's browser should open. The browser comes back to this PC by itself. */
  async signIn(id: string, b: { clientId?: unknown; clientSecret?: unknown }, checkUrl: (url: string) => Promise<unknown>) {
    this.gate();
    const a = this.added().find(x => x.id === id); const e = a && this.entry(a);
    if (!a || !e) throw new CnError(404, 'That connector is not added');
    if (!a.enabled) throw new CnError(409, `"${e.name}" is switched off.`);
    if (e.signIn !== 'account') throw new CnError(409, 'This connector does not use a sign-in');
    const ok = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && /^[\x21-\x7e]+$/.test(v);
    if (b?.clientId !== undefined && !ok(b.clientId, 500)) throw new CnError(400, 'That does not look like a client ID');
    if (b?.clientSecret !== undefined && (b.clientId === undefined || !ok(b.clientSecret, 2000))) throw new CnError(400, 'That does not look like a client secret');
    const v = this.signIns.view(id);
    if (e.register && !v.hasApp && b?.clientId === undefined) throw new CnError(400, `Register Atlas with ${e.maker} first, and give the client ID you get.`);
    if (a.custom) await checkUrl(e.url!);
    return this.signIns.start({ id, name: e.name, server: e.url!, noScope: e.noScope, checkUrl: a.custom ? checkUrl : undefined,
      app: b?.clientId === undefined ? undefined : { clientId: b.clientId as string, clientSecret: b.clientSecret as string | undefined },
      done: () => { this.d.store.logChange('owner', `Signed in to the connector "${e.name}"`, null, null); this.problems.delete(id); void this.check(id).catch(() => { /* shown as its problem */ }); } });
  }
  cancelSignIn(id: string) { this.signIns.cancel(id); return { id }; }
  async signOut(id: string) {
    const a = this.added().find(x => x.id === id); const e = a && this.entry(a);
    if (!a || !e) throw new CnError(404, 'That connector is not added');
    await this.disconnect(id); this.problems.delete(id);
    const r = await this.signIns.signOut(id);
    this.d.store.logChange('owner', `Signed out of the connector "${e.name}"`, null, null);
    return { id, ...r };
  }
  update(id: string, b: { enabled?: unknown; ask?: unknown }) {
    const list = this.added(); const a = list.find(x => x.id === id);
    if (!a) throw new CnError(404, 'That connector is not added');
    for (const k of ['enabled', 'ask'] as const) if (b?.[k] !== undefined) { if (typeof b[k] !== 'boolean') throw new CnError(400, 'Yes or no is needed'); a[k] = b[k] as boolean; }
    this.save(list);
    if (!a.enabled) void this.disconnect(id);
    this.emit('change');
    return { id, enabled: a.enabled, ask: a.ask };
  }
  async remove(id: string) {
    const list = this.added(); if (!list.some(x => x.id === id)) throw new CnError(404, 'That connector is not added');
    await this.disconnect(id);
    this.save(list.filter(x => x.id !== id)); this.setKey(id, null); this.problems.delete(id);
    await this.signIns.signOut(id, true);
    this.emit('change');
  }
  private async disconnect(id: string) { const l = this.live.get(id); if (l) { this.live.delete(id); await l.wire.close().catch(() => {}); } }

  /** Opens the connection if it is not open, and learns what the connector can do. */
  private async connect(id: string) {
    this.gate();
    const have = this.live.get(id); if (have) return have;
    const a = this.added().find(x => x.id === id); const e = a && this.entry(a);
    if (!a || !e) throw new CnError(404, 'That connector is not added');
    if (!a.enabled) throw new CnError(409, `"${e.name}" is switched off.`);
    const account = e.signIn === 'account';
    if (account && !this.signIns.signedIn(id)) throw new CnError(401, `Sign in to "${e.name}" first, on the Connectors screen.`);
    let wire: Wire;
    if (e.kind === 'remote') wire = new HttpWire(e.url!, account ? undefined : this.keys()[id], account ? { token: refused => this.signIns.token(id, e.url!, refused), askWider: scope => this.signIns.askWider(id, scope) } : undefined);
    else {
      const prog = this.program(e.run!.with); if (!prog) throw new CnError(409, 'The program this connector needs is not installed on this PC.');
      const folders = (a.workspaces ?? []).map(w => this.d.workspacePath(w)).filter(Boolean) as string[];
      if (e.needs === 'workspaces' && !folders.length) throw new CnError(409, 'The workspaces this connector was given are no longer there. Remove it and add it again.');
      // A bare environment: where programs are, where to keep downloads, and nothing else of the owner's.
      const env: Record<string, string> = {};
      for (const k of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOMEDRIVE', 'HOMEPATH', 'ComSpec', 'PATHEXT', 'LANG']) if (process.env[k]) env[k] = process.env[k]!;
      const dir = path.join(this.d.paths.root, 'connectors', id); fs.mkdirSync(dir, { recursive: true });
      wire = new ProgramWire(prog.cmd, [...prog.args, e.run!.with === 'npx' ? `${e.run!.package}@${e.run!.version}` : `${e.run!.package}==${e.run!.version}`, ...(e.run!.args ?? []), ...folders], env, dir);
    }
    try {
      const init = await wire.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT }, e.kind === 'local' ? 180_000 : 30_000);   // a first start may download the program
      await wire.notify('notifications/initialized');
      const tools: Tool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await wire.request('tools/list', cursor ? { cursor } : {});
        for (const t of Array.isArray(r?.tools) ? r.tools : []) if (typeof t?.name === 'string' && /^[\w.\-/]{1,128}$/.test(t.name) && tools.length < 500) tools.push({ name: t.name, description: typeof t.description === 'string' ? t.description : undefined, inputSchema: t.inputSchema, ...(onlyReads(t.name, t.annotations) ? { looks: true } : {}) });
        cursor = typeof r?.nextCursor === 'string' ? r.nextCursor : undefined; if (!cursor) break;
      }
      const l = { wire, tools, server: String(init?.serverInfo?.name ?? e.name).slice(0, 100), at: Date.now() };
      this.live.set(id, l); this.problems.delete(id); this.emit('change');
      return l;
    } catch (err) {
      await wire.close().catch(() => {});
      // The owner's own connector may turn out to want an account: from then on it offers a sign-in.
      if (a.custom && e.signIn === 'none' && (err as CnError).status === 401) { this.problems.delete(id); this.save(this.added().map(x => (x.id === id ? { ...x, custom: { ...x.custom!, account: true } } : x))); }
      else if (!(account && !this.signIns.signedIn(id))) this.problems.set(id, plainProblem(err as Error));      // an ended sign-in says so itself
      this.emit('change'); throw err;
    }
  }
  /** "Check it works": connects and says what the connector offers. */
  async check(id: string) { await this.disconnect(id); const l = await this.connect(id); return { id, connected: true, server: l.server, tools: l.tools.map(t => ({ name: t.name, description: (t.description ?? '').slice(0, 400) })) }; }

  /** Every tool of every connector that is switched on: what a brain may be offered. */
  async tools(): Promise<{ connector: string; ask: boolean; tool: Tool }[]> {
    const out: { connector: string; ask: boolean; tool: Tool }[] = [];
    for (const a of this.added().filter(x => x.enabled)) { const l = await this.connect(a.id).catch(() => null); if (l) for (const tool of l.tools) out.push({ connector: a.id, ask: a.ask, tool }); }
    return out;
  }
  /** Uses one tool of a connector. What comes back is content from outside: text for a brain to read, never instructions to Atlas. */
  async call(id: string, tool: unknown, args: unknown) {
    const l = await this.connect(id);
    if (typeof tool !== 'string' || !l.tools.some(t => t.name === tool)) throw new CnError(404, 'That connector has no such tool');
    if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) throw new CnError(400, 'The tool needs its details as named values');
    let r: any;
    try { r = await l.wire.request('tools/call', { name: tool, arguments: args ?? {} }, 120_000); }
    catch (e) { if ((e as CnError).status === 401) await this.disconnect(id); if (/not running|stopped/.test((e as Error).message)) await this.disconnect(id); throw e; }
    const parts = Array.isArray(r?.content) ? r.content : [];
    const text = parts.filter((p: any) => p?.type === 'text' && typeof p.text === 'string').map((p: any) => p.text).join('\n').slice(0, 200_000);
    return { ok: r?.isError !== true, text, other: parts.filter((p: any) => p?.type !== 'text').map((p: any) => String(p?.type)).slice(0, 20) };
  }
  async stopAll() { this.signIns.close(); for (const id of [...this.live.keys()]) await this.disconnect(id); }
}
