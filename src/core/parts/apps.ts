// Other programs on this PC that use Atlas for their AI help: a mail program, an editor. They speak the way most such
// programs do ("OpenAI-compatible"): a list of models, and a conversation that is answered.
//
//   - Nothing listens until the owner connects a program, and it stops when the last one is removed.
//   - It answers on 127.0.0.1 only, on an address of its own. Nothing else of Atlas can be reached there.
//   - Every program has its own key. It is shown once, and only its fingerprint is kept.
//   - Only text models that run on this PC are offered, and what a program sends never goes to another PC or the internet.
//   - A program may describe its own tools to the model. Atlas hands back what the model asks for and uses none itself:
//     no files, no commands and no tools of the owner (see hands.ts).
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import type { Job } from '../jobs.ts';
import { runsOnInternet, type Brain, type ToolSpec } from '../brains/types.ts';
import { MOST_TOOLS, callsFrom, specsFrom, turnsFrom } from '../hands.ts';
import { log } from '../log.ts';

/** The model name that leaves the choice to Atlas. */
export const ANY = 'atlas';
const PORT = 47801, MOST_APPS = 20, MOST_OPEN = 8, MOST_BODY = 8_000_000;
const QUIET_MS = 5000;           // how long a program waits without a word before it is told that Atlas is still busy
const RETRY_MS = 30_000;
const LENGTH = 'reached the length limit';      // the note of jobs.ts for an answer that was cut off

type Row = { id: string; name: string; hash: string; added_at: number; last_used: number | null };
class AppError extends Error { status: number; code: string; constructor(status: number, message: string, code = 'invalid_request_error') { super(message); this.status = status; this.code = code; } }
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** The words of a turn: plain, or in parts as some programs send them. */
function words(v: unknown): string {
  if (typeof v === 'string') return v;
  if (!Array.isArray(v)) return '';
  if (v.some(p => p?.type !== 'text' && p?.type !== 'refusal')) throw new AppError(400, 'Atlas takes only text from other programs, no pictures or files');
  return v.map(p => String(p.text ?? p.refusal ?? '')).join('\n');
}
const parsed = (v: unknown) => { if (typeof v !== 'string') return v; try { return JSON.parse(v || '{}'); } catch { return {}; } };

/** A conversation as such programs write it, as Atlas keeps it. All instructions become one turn at the start, where every model takes them. */
export function conversation(v: unknown) {
  if (!Array.isArray(v) || !v.length) throw new AppError(400, 'There is nothing to answer');
  const all = v.map((m: any) => ({ role: m?.role === 'developer' ? 'system' : m?.role, content: words(m?.content), toolCallId: m?.tool_call_id,
    toolCalls: Array.isArray(m?.tool_calls) ? m.tool_calls.map((c: any) => ({ id: c?.id, name: c?.function?.name, args: parsed(c?.function?.arguments) })) : undefined }));
  const told = all.filter(m => m.role === 'system').map(m => m.content).filter(t => t.trim()).join('\n\n');
  const turns = turnsFrom([...(told ? [{ role: 'system', content: told }] : []), ...all.filter(m => m.role !== 'system')]);
  if (!turns.some(m => m.role === 'user')) throw new AppError(400, 'There is nothing to answer');
  return turns;
}
/** The program's own tools, as descriptions for the model. One that Atlas cannot pass on is refused, not left out without a word. */
function toolsOf(b: any): ToolSpec[] {
  if (!Array.isArray(b.tools) || !b.tools.length || b.tool_choice === 'none') return [];
  if (b.tools.length > MOST_TOOLS) throw new AppError(400, `Atlas takes at most ${MOST_TOOLS} tools`);
  const given = b.tools.map((t: any) => ({ name: t?.function?.name, description: t?.function?.description, parameters: t?.function?.parameters ?? { type: 'object', properties: {} } }));
  const specs = specsFrom(given), missing = given.find((g: any) => !specs.some(s => s.name === g.name));
  if (missing) throw new AppError(400, `Atlas cannot pass on the tool "${String(missing.name).slice(0, 60)}". A name is small letters, numbers and _, and all descriptions together must not be too long.`);
  return specs;
}

class Apps {
  private core: Core; private changed: () => void;
  private server: http.Server | null = null; private problem = ''; private retry: NodeJS.Timeout | null = null; private closed = false;
  private open = new Map<string, { app: string; end: () => void }>();     // requests being answered
  constructor(core: Core, changed: () => void) {
    this.core = core; this.changed = changed;
    core.store.run('CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL, added_at INTEGER NOT NULL, last_used INTEGER)');
  }

  // ---------- the owner's side
  private rows() { return this.core.store.all<Row>('SELECT * FROM apps ORDER BY added_at'); }
  private port() { const p = this.core.store.getSetting('apps.port', PORT); return Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : PORT; }
  count() { return this.rows().length; }
  view() {
    return { address: `http://localhost:${this.port()}/v1`, open: !!this.server, problem: this.problem, any: ANY, models: this.brains().map(b => b.row.name),
      apps: this.rows().map(r => ({ id: r.id, name: r.name, addedAt: r.added_at, lastUsed: r.last_used })) };
  }
  async add(name: unknown) {
    if (typeof name !== 'string' || !name.trim() || name.length > 60 || /[\0-\x1f]/.test(name)) throw new AppError(400, 'Give the program a name of at most 60 letters');
    if (this.count() >= MOST_APPS) throw new AppError(409, 'That is a lot of programs. Remove one first.');
    const id = crypto.randomBytes(6).toString('hex'), key = 'atlas_app_' + crypto.randomBytes(32).toString('base64url');
    this.core.store.run('INSERT INTO apps (id, name, hash, added_at) VALUES (?,?,?,?)', id, name.trim(), sha(key), Date.now());
    this.core.store.logChange('owner', `The program "${name.trim()}" was connected to Atlas`, null, null);
    await this.apply();
    return { ...this.view(), id, key };
  }
  async remove(id: string) {
    const r = this.rows().find(x => x.id === id); if (!r) throw new AppError(404, 'That program is not connected');
    this.core.store.run('DELETE FROM apps WHERE id = ?', id);
    this.core.store.logChange('owner', `The program "${r.name}" was disconnected from Atlas`, null, null);
    for (const o of [...this.open.values()]) if (o.app === id) o.end();
    await this.apply();
    return this.view();
  }

  // ---------- opening and closing
  private applying: Promise<void> = Promise.resolve();
  /** Listens when a program is connected, and only then. */
  apply(): Promise<void> { return this.applying = this.applying.then(() => this.applyNow()); }
  private async applyNow() {
    if (this.retry) clearTimeout(this.retry); this.retry = null;
    const want = !this.closed && this.count() > 0;
    if (!want) { this.problem = ''; await this.shut(); }
    else if (!this.server) {
      const s = http.createServer((q, r) => { void this.handle(q, r); });
      s.headersTimeout = 15_000; s.requestTimeout = 60_000; s.maxHeadersCount = 60;
      try {
        await new Promise<void>((ok, no) => { s.once('error', no); s.listen(this.port(), '127.0.0.1', () => ok()); });
        s.on('error', () => { /* one connection that failed is not the end */ });
        this.server = s; this.problem = '';
        log('apps', 'programs on this PC may ask', { port: (s.address() as AddressInfo).port });
      } catch (e) {
        this.problem = (e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Another program, or a second Atlas, is already using port ${this.port()} on this PC. Close it, and Atlas tries again by itself.` : 'Atlas could not open its address for other programs.';
        this.retry = setTimeout(() => { void this.apply(); }, RETRY_MS); this.retry.unref();
      }
    }
    if (!this.closed) this.changed();
  }
  private async shut() {
    const s = this.server; this.server = null; if (!s) return;
    for (const o of [...this.open.values()]) o.end();
    s.closeAllConnections(); await new Promise<void>(r => s.close(() => r()));
  }
  async stop() { this.closed = true; await this.apply(); }

  // ---------- what a program may use
  /** Text models that run on this PC, with nothing of them anywhere else. */
  private brains(): Brain[] {
    const { brains, split } = this.core;
    return brains.list().filter(b => b.caps.text && !b.pool && (b.managed || b.usesLocalGpu) && !runsOnInternet(b) && !split.bigger(b));
  }
  private pick(model: unknown, turns: ReturnType<typeof conversation>): Brain {
    const all = this.brains();
    if (!all.length) throw new AppError(503, 'Atlas has no text model on this PC yet. Add one on its Models screen.', 'no_model');
    if (model !== undefined && model !== '' && model !== ANY) {
      const b = all.find(x => x.row.name === model); if (b) return b;
      throw new AppError(404, `The model "${String(model).slice(0, 80)}" was not found in Atlas`, 'model_not_found');
    }
    const { mesh, governor } = this.core;
    try { const b = mesh.place({ kind: 'text', userId: 'owner', sized: mesh.size(turns), convo: mesh.key('owner', turns), stay: true }).brain; if (all.includes(b)) return b; } catch { /* it may choose none by itself: then the one that is loaded */ }
    const loaded = new Set(governor.snapshot().loaded.map((l: any) => l.brainId));
    return all.find(b => loaded.has(b.row.id)) ?? all[0];
  }

  // ---------- answering
  private who(req: http.IncomingMessage): Row | null {
    const key = /^Bearer (atlas_app_[\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1];
    return key ? this.core.store.get<Row>('SELECT * FROM apps WHERE hash = ?', sha(key)) ?? null : null;
  }
  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    // A program that is a web page inside (most are) reads the answer only when it is told that it may. The key decides who
    // gets one, not the page's address; there is no cookie here that a page elsewhere could use.
    const head: Record<string, string> = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', Vary: 'Origin', ...(req.headers.origin ? { 'Access-Control-Allow-Origin': req.headers.origin } : {}) };
    const json = (status: number, body: unknown) => { if (!res.headersSent) res.writeHead(status, { ...head, 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      const host = (req.headers.host ?? '').toLowerCase(), port = (this.server?.address() as AddressInfo | null)?.port;
      if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) throw new AppError(403, 'This address is for this PC only');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { ...head, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Max-Age': '600',
          ...(req.headers['access-control-request-private-network'] ? { 'Access-Control-Allow-Private-Network': 'true' } : {}) });
        return void res.end();
      }
      const me = this.who(req);
      if (!me) { await new Promise(r => setTimeout(r, 300)); throw new AppError(401, 'The key is missing or not right. Make one in Atlas: Tools, Connectors, Programs on this PC.', 'invalid_api_key'); }
      if (!me.last_used || Date.now() - me.last_used > 60_000) this.core.store.run('UPDATE apps SET last_used = ? WHERE id = ?', Date.now(), me.id);
      const at = (req.url ?? '/').replace(/[?#].*$/, '');
      if (at === '/v1/models' && req.method === 'GET') return json(200, { object: 'list', data: [ANY, ...this.brains().map(b => b.row.name)].filter((n, i, l) => l.indexOf(n) === i).map(id => ({ id, object: 'model', created: 0, owned_by: 'atlas' })) });
      if (at === '/v1/chat/completions' && req.method === 'POST') return await this.chat(me, await this.body(req), res, head, json);
      throw new AppError(404, 'There is nothing at this address. The address to use ends in /v1.', 'not_found');
    } catch (e) {
      const status = Number.isInteger((e as any).status) ? (e as any).status as number : 400;
      json(status, { error: { message: String((e as Error).message).slice(0, 400), type: 'invalid_request_error', code: (e as any).code ?? null } });
    }
  }
  private async body(req: http.IncomingMessage): Promise<any> {
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new AppError(415, 'Send JSON');
    const parts: Buffer[] = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MOST_BODY) throw new AppError(413, 'That is too long'); parts.push(c as Buffer); }
    let b: any; try { b = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new AppError(400, 'Not valid JSON'); }
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new AppError(400, 'Not valid JSON');
    return b;
  }

  private async chat(me: Row, b: any, res: http.ServerResponse, head: Record<string, string>, json: (status: number, body: unknown) => void) {
    const { jobs } = this.core;
    if ([...this.open.values()].filter(o => o.app === me.id).length >= MOST_OPEN) throw new AppError(429, 'Atlas is still answering earlier requests of this program', 'rate_limit');
    if (this.core.ownerSwitch.state !== 'open') throw new AppError(503, 'Atlas is paused or stopped. Open Atlas and press Resume.', 'paused');
    const messages = conversation(b.messages), specs = toolsOf(b), brain = this.pick(b.model, messages);
    // The key may have been taken back, or the program gone, while the request was still arriving.
    if (!this.rows().some(r => r.id === me.id)) throw new AppError(401, 'This program was disconnected from Atlas', 'invalid_api_key');
    if (res.destroyed) return;
    const job = jobs.submitText({ userId: 'owner', space: 'app', brainId: brain.row.id, messages, theirTools: specs, here: true, maxTokens: b.max_completion_tokens ?? b.max_tokens, temperature: b.temperature });
    const id = 'chatcmpl-' + job.id, created = Math.floor(Date.now() / 1000), base = { id, created, model: brain.row.name };
    const names = new Set(specs.map(s => s.name)), streaming = b.stream === true;
    const part = (delta: object, finish: string | null = null) => ({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] });
    const write = (x: unknown) => {
      if (!res.headersSent) { res.writeHead(200, { ...head, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' }); res.write(`data: ${JSON.stringify(part({ role: 'assistant', content: '' }))}\n\n`); }
      res.write(typeof x === 'string' ? x : `data: ${JSON.stringify(x)}\n\n`);
    };
    let wrote = false;
    await new Promise<void>(done => {
      const over = () => { jobs.off('delta', delta); jobs.off('reset', reset); jobs.off('finished', finished); res.off('close', gone); clearInterval(beat); this.open.delete(job.id); done(); };
      const fail = (status: number, message: string, code: string | null = null) => {
        over();
        if (!res.headersSent) return json(status, { error: { message, type: 'server_error', code } });
        write({ error: { message, type: 'server_error', code } }); res.end();
      };
      // Whoever asked is gone: nobody waits for this answer any more.
      const gone = () => { over(); void jobs.stopJob(job.id).catch(() => {}); };
      const delta = (j: Job, text: string) => { if (j.id === job.id && streaming) { wrote = true; write(part({ content: text })); } };
      // The model had to start again. What was sent cannot be taken back, so the program is told, instead of getting half an answer twice.
      const reset = (j: Job) => { if (j.id === job.id && wrote) { fail(503, 'The answer broke off. Please ask again.'); void jobs.stopJob(job.id).catch(() => {}); } };
      const finished = (j: Job) => {
        if (j.id !== job.id) return;
        if (j.result !== 'ok') {
          if (j.handWhy === 'tooLong') return fail(400, 'This is too long for the model: it exceeds its context length', 'context_length_exceeded');
          if (j.handWhy === 'noTools') return fail(400, 'This model cannot use tools. Choose another one.');
          return fail(j.refused ? 400 : 503, j.result === 'stopped' ? 'Stopped in Atlas' : `Atlas could not answer: ${j.detail}`.slice(0, 400));
        }
        // When the model ran out of room, its last request for a tool is only the start of one.
        const cut = !!j.notes?.includes(LENGTH), calls = callsFrom((j.handBack ?? []).slice(0, cut ? -1 : undefined).filter(c => !c.bad), names);
        if (!calls.length && !j.partial && !cut) return fail(503, 'The model gave no answer. Please ask again.');
        const finish = cut ? 'length' : calls.length ? 'tool_calls' : 'stop';
        const wants = calls.map((c, index) => ({ index, id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
        const usage = { prompt_tokens: j.tokensIn, completion_tokens: j.tokensOut, total_tokens: j.tokensIn + j.tokensOut };
        over();
        if (!streaming) return json(200, { ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: j.partial || null, ...(wants.length ? { tool_calls: wants.map(({ index: _, ...w }) => w) } : {}) }, finish_reason: finish }], usage });
        if (wants.length) write(part({ tool_calls: wants }));
        write(part({}, finish));
        if (b.stream_options?.include_usage === true) write({ ...base, object: 'chat.completion.chunk', choices: [], usage });
        write('data: [DONE]\n\n'); res.end();
      };
      // Loading a model or waiting for a turn can take minutes: a line now and then, so that nobody takes Atlas for dead.
      const beat = setInterval(() => { if (streaming) write(': still working\n\n'); }, QUIET_MS);
      jobs.on('delta', delta); jobs.on('reset', reset); jobs.on('finished', finished); res.on('close', gone);
      this.open.set(job.id, { app: me.id, end: () => { fail(503, 'Atlas ended this request'); void jobs.stopJob(job.id).catch(() => {}); } });
      if (job.result) finished(job); else if (res.destroyed) gone();
    });
  }
}

let mine: Apps | null = null;
async function install({ core, routes, readJson, pin, changed }: PartDeps) {
  const apps = mine = new Apps(core, changed);
  routes['GET /api/apps'] = () => apps.view();
  routes['POST /api/apps'] = async req => { pin(req); return apps.add((await readJson(req))?.name); };
  routes['DELETE /api/apps/([0-9a-f]{12})'] = (req, _res, _url, m) => { pin(req); return apps.remove(m[1]); };
  core.parts.apps = apps;
  // Put back after a crash, but the program that asked is no longer waiting for it.
  for (const j of [...core.jobs.live.values()]) if (j.space === 'app') void core.jobs.stopJob(j.id).catch(() => {});
  await apps.apply();
}

export const part: Part = { name: 'apps', install, state: () => ({ count: mine?.count() ?? 0, problem: !!mine?.view().problem }), stop: () => mine?.stop() };
