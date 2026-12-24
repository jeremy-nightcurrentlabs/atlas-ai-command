// A brain that is the Claude Code program the owner installed and signed in to themselves.
//
// What Atlas does and does not do here:
//   - It starts that program as Anthropic published it. It ships no copy, changes nothing in it and offers no sign-in of its own.
//   - It never reads, keeps or passes on the sign-in. Claude Code finds that by itself; Atlas only asks it "are you signed in?".
//   - Claude Code gets none of its own tools (no files, no commands, no web). It gets the tools Atlas offers for the request, through a
//     small address on this PC that is made for one conversation. So every use goes through the same questions, limits and records as with any other brain.
//
// How a round works: jobs.ts asks a brain for words, and when the brain wants tools the round ends, the tools are used, and it is
// asked again. Claude Code works in one go instead. So the program is kept waiting for the answer of its tool while Atlas uses that
// tool, and goes on in the next round. When the conversation is not the one it knows, a new one is started with everything in it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { pieces } from '../pace.ts';
import type { ToolCall } from '../tools/types.ts';
import type { Brain, BrainRow, ChatMessage, ChatRequest, Place, RunCtx, ToolSpec } from './types.ts';

const WIN = process.platform === 'win32';
/** What a conversation may hold before Atlas sums up its older part, in tokens. */
export const CLAUDE_CTX = 200_000;
/** The models Claude Code knows by a short name. '' leaves the choice to Claude Code. */
export const CLAUDE_MODELS = ['', 'opus', 'sonnet', 'haiku', 'fable'];

const IDLE_MS = 90_000;                    // how long a finished conversation is kept open for a next question
const MOST_IDLE = 2;
const BEAT_MS = 15_000;                    // a tool that takes long: Claude Code hears that often that it is still going on
const MOST_REFUSED = 5;                    // how often it may ask for a tool after it was told there are none left
const MCP_NAME = 'atlas', PREFIX = `mcp__${MCP_NAME}__`;
const NO_MORE = 'You cannot use tools any more in this answer. Nothing was done. Finish in words.';

/** The switches Atlas relies on. A Claude Code that lacks one of them is too old: without them it could use tools of its own. */
const NEEDED = ['--restricted', '--tools', '--strict-mcp-config', '--mcp-config', '--allowedTools', '--permission-prompts', '--no-session-persistence', '--include-partial-messages', '--setting-sources'];

/** For tests: a stand-in for the program. */
let standIn: { cmd: string; args: string[]; env?: Record<string, string> } | null = null;
export function useStandIn(s: typeof standIn) { standIn = s; seen = null; }

/** Where the owner's Claude Code is, or null. Only full folders are looked in, never the folder Atlas happens to run in. */
export function findClaude(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string | null {
  const file = (p: string) => { try { if (!fs.statSync(p).isFile()) return false; if (!WIN) fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } };
  const PATH = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
  const dirs = [...PATH.split(path.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1')), path.join(home, '.local', 'bin'), ...(WIN && env.APPDATA ? [path.join(env.APPDATA, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin'])].filter(d => path.isAbsolute(d));
  for (const d of dirs) {
    // Installed with npm on Windows, the program in PATH is a script; the real one lies beside it.
    for (const p of WIN ? [path.join(d, 'claude.exe'), path.join(d, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')] : [path.join(d, 'claude')]) if (file(p)) return p;
  }
  return null;
}

/**
 * The environment Claude Code is started with: the owner's, without anything that looks like a key or a password, and without settings
 * that would send its work elsewhere. What it is signed in with is then only what the owner signed in to in Claude Code itself.
 */
export function claudeEnv(from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) {
    if (v === undefined || /^(ATLAS_|ANTHROPIC_|NODE_OPTIONS$)/i.test(k) || /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|_PAT$|_DSN$|_AUTH$|DATABASE_URL|CONNECTION_?STRING)/i.test(k)) continue;
    if (/^CLAUDE/i.test(k) && !/^(CLAUDE_CONFIG_DIR|CLAUDE_CODE_GIT_BASH_PATH)$/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    ENABLE_TOOL_SEARCH: 'false', MCP_TOOL_TIMEOUT: String(3 * 3_600_000), MAX_MCP_OUTPUT_TOKENS: '60000', ...(standIn?.env ?? {}) };
}

// ---------- is it there, and is it signed in

export type ClaudeStatus = {
  state: 'ready' | 'missing' | 'old' | 'signed-out' | 'unknown';
  version?: string;
  /** plan: the owner's Claude subscription. key: an API key or a Console account, which is billed by use. */
  pays?: 'plan' | 'key';
  plan?: string;
};
let seen: { at: number; is: ClaudeStatus } | null = null;

function ask(args: string[]): Promise<{ out: string; ok: boolean; late: boolean }> {
  const exe = standIn?.cmd ?? findClaude()!;
  return new Promise(done => {
    execFile(exe, [...(standIn?.args ?? []), ...args], { cwd: os.tmpdir(), env: claudeEnv(), windowsHide: true, timeout: 20_000, maxBuffer: 1024 * 1024 },
      (err, stdout) => done({ out: String(stdout), ok: !err, late: !!(err as any)?.killed })).stdin?.end();
  });
}
/** Asks Claude Code itself. Of its answer only whether it is signed in, and how that is paid for, is looked at: never who the account is. */
export async function claudeStatus(fresh = false): Promise<ClaudeStatus> {
  if (!fresh && seen && Date.now() - seen.at < 20_000) return seen.is;
  const is = await look();
  seen = { at: Date.now(), is };
  return is;
}
async function look(): Promise<ClaudeStatus> {
  if (!standIn && !findClaude()) return { state: 'missing' };
  const [v, help, auth] = await Promise.all([ask(['--version']), ask(['--help']), ask(['auth', 'status', '--json'])]);
  const version = /\d+\.\d+\.\d+/.exec(v.out)?.[0];
  if (!version) return { state: 'unknown' };
  if (help.late || !help.out) return { state: 'unknown', version };
  if (NEEDED.some(f => !help.out.includes(f))) return { state: 'old', version };
  let a: any; try { a = JSON.parse(auth.out); } catch { return { state: 'unknown', version }; }
  if (a?.loggedIn !== true) return { state: 'signed-out', version };
  const plan = typeof a.subscriptionType === 'string' && /^[a-z0-9 _-]{1,20}$/i.test(a.subscriptionType) ? a.subscriptionType : undefined;
  return { state: 'ready', version, pays: a.authMethod === 'claude.ai' ? 'plan' : 'key', ...(plan ? { plan } : {}) };
}

// ---------- one conversation with the program

type Turn = { req: ChatRequest; ctx: RunCtx; tools: boolean; text: string; done: () => void; fail: (e: Error) => void };
type Held = { res: http.ServerResponse; rpc: unknown; beat: NodeJS.Timeout };

const print = (s: string) => crypto.createHash('sha256').update(s).digest('base64url');
/** What a turn is recognised by. A tool's answer by its number: jobs.ts may shorten an old one, and Claude Code has read it already. */
const mark = (m: ChatMessage) => m.role === 'tool' ? 't:' + m.toolCallId : m.toolCalls?.length ? 'a:' + m.toolCalls.map(c => c.id).join() : `${m.role}=${print(m.content.trim())}`;
/** Atlas's own remarks for one round come and go, so they are not looked at when conversations are compared. */
const passing = (m: ChatMessage) => m.role === 'user' && !!m.own;
const kit = (t?: ToolSpec[]) => (t ?? []).map(x => x.name).sort().join();

class Conversation {
  readonly brainId: string; readonly model: string;
  private tools: ToolSpec[];
  private child!: ChildProcess; private server!: http.Server; private dir: string; private key = crypto.randomBytes(24).toString('base64url');
  private turn: Turn | null = null;
  private marks: string[] = [];            // what Claude Code has of the conversation
  private open = new Set<string>();        // tools it asked for whose answers are not there yet
  private known = new Set<string>();
  private results = new Map<string, string>();
  private held = new Map<string, Held>();
  private message: { id: string; calls: { id: string; name: string; json: string }[]; tin: number; tout: number; stop?: string } | null = null;
  private streamed = new Set<string>();
  private arrived = 0; private refused = 0; private err = ''; private resets = 0;
  private idle: NodeJS.Timeout | null = null; idleSince = 0;
  closed = false;

  constructor(brainId: string, model: string, tools: ToolSpec[]) {
    this.brainId = brainId; this.model = model; this.tools = tools;
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-claude-'));
  }

  // ---------- starting it

  private file(name: string, text: string) { const p = path.join(this.dir, name); fs.writeFileSync(p, text, { mode: 0o600 }); return p; }
  private async start(system: string) {
    const exe = standIn?.cmd ?? findClaude();
    if (!exe) throw new Error('Claude Code was not found on this PC. Install it, sign in to it, and try again');
    const cwd = path.join(this.dir, 'empty'); fs.mkdirSync(cwd);
    const port = await this.listen();
    const mcp = this.file('tools.json', JSON.stringify({ mcpServers: this.tools.length ? { [MCP_NAME]: { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${this.key}` } } } : {} }));
    if (this.closed) return;
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--restricted', '--setting-sources', '', '--tools', '', '--strict-mcp-config', '--mcp-config', mcp, '--allowedTools', `mcp__${MCP_NAME}`, '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
      '--no-session-persistence', '--disable-slash-commands', '--no-chrome', '--system-prompt-file', this.file('system.txt', system), ...(this.model ? ['--model', this.model] : [])];
    this.child = spawn(exe, [...(standIn?.args ?? []), ...args], { cwd, env: claudeEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.once('error', () => this.end(new Error('Claude Code could not be started')));
    this.child.once('close', () => this.end(new Error(this.why(this.err) ?? 'Claude Code stopped before it had answered')));
    this.child.stdin!.on('error', () => { /* it ended: said by close */ });
    this.child.stderr!.setEncoding('utf8').on('data', (t: string) => { this.err = (this.err + t).slice(-4000); });
    let buf = '';
    this.child.stdout!.setEncoding('utf8').on('data', (t: string) => {
      buf += t;
      for (let i: number; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) { let j: any; try { j = JSON.parse(buf.slice(0, i)); } catch { continue; } if (!this.closed) this.heard(j); }
    });
  }
  private say(text: string) { this.child?.stdin?.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n'); }

  // ---------- rounds

  /** What is new for Claude Code in this request, or null when this is another conversation than the one it has. */
  news(req: ChatRequest): ChatMessage[] | null {
    if (this.closed || this.turn || (req.tools?.length ? kit(req.tools) !== kit(this.tools) : false)) return null;
    let at = 0, i = 0;
    // A next question comes without the steps with tools that led to the last answer. Claude Code still knows them, which does no harm.
    const over = () => { while (/^[at]:/.test(this.marks[at] ?? '') && !(this.open.size && at === this.marks.length - 1)) at++; };
    for (; i < req.messages.length && at < this.marks.length; i++) {
      if (passing(req.messages[i])) continue;
      const m = mark(req.messages[i]);
      if (m !== this.marks[at]) over();
      if (m !== this.marks[at++]) return null;
    }
    if (at < this.marks.length) return null;
    const rest = req.messages.slice(i);
    if (rest.some(m => m.role !== 'tool' && m.role !== 'user')) return null;
    const got = new Set(rest.filter(m => m.role === 'tool').map(m => m.toolCallId!));
    if (got.size !== this.open.size || [...this.open].some(id => !got.has(id))) return null;
    return rest.length ? rest : null;
  }

  run(req: ChatRequest, ctx: RunCtx, news: ChatMessage[] | null): Promise<void> {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    this.idleSince = 0; this.arrived = 0; this.refused = 0; this.resets = 0;
    return new Promise<void>((resolve, reject) => {
      const stop = () => this.end(ctx.signal.reason instanceof Error ? ctx.signal.reason : new Error('aborted'));
      // Kept to the end of the piece of work, not of the round: a job that is stopped while a tool is used ends this as well.
      if (!news || !this.watching.has(ctx.signal)) { this.watching.add(ctx.signal); ctx.signal.addEventListener('abort', stop, { once: true }); }
      this.turn = { req, ctx, tools: !!req.tools?.length, text: '', done: resolve, fail: reject };
      if (ctx.signal.aborted) return stop();
      for (const m of news ?? req.messages) if (!passing(m)) this.marks.push(mark(m));
      if (!news) { const { system, first } = compose(req); this.start(system).then(() => this.say(first), e => this.end(e as Error)); return; }
      const words = news.filter(m => m.role === 'user').map(m => m.content).join('\n\n');
      const answers = news.filter(m => m.role === 'tool');
      if (!answers.length) { this.say(words); return; }
      answers.forEach((m, n) => {
        // What the person or Atlas added meanwhile goes along with the last answer, under a heading of its own.
        const text = n === answers.length - 1 && words ? `${m.content}\n\n----- End of what the tool said. Atlas adds this, which is not from the tool: -----\n${words}` : m.content;
        this.open.delete(m.toolCallId!); this.results.set(m.toolCallId!, text); this.answer(m.toolCallId!);
      });
    });
  }
  private watching = new WeakSet<AbortSignal>();

  /** The round is over: the words stand, and the tools Claude Code asked for are Atlas's to use. */
  private finish(calls: ToolCall[], finish: string) {
    const t = this.turn; if (!t) return;
    this.turn = null;
    this.marks.push(mark({ role: 'assistant', content: t.text, ...(calls.length ? { toolCalls: calls } : {}) }));
    if (calls.length) { for (const c of calls) this.open.add(c.id); t.ctx.onToolCalls?.(calls); }
    else { this.idleSince = Date.now(); this.idle = setTimeout(() => this.end(), IDLE_MS); this.idle.unref(); tidy(); }
    t.ctx.onEnd?.({ finish });
    t.done();
  }

  // ---------- what the program says

  private heard(j: any) {
    const t = this.turn;
    if (j.type === 'system' && j.subtype === 'init') {
      // It has read them: the instructions and the key do not lie about any longer than needed.
      for (const f of ['system.txt', 'tools.json']) fs.rmSync(path.join(this.dir, f), { force: true });
      // Nothing of its own may be there. If a later version thinks otherwise, no work is given to it.
      const extra = (Array.isArray(j.tools) ? j.tools : []).filter((n: unknown) => typeof n === 'string' && !n.startsWith(PREFIX));
      if (extra.length) return this.end(new Error('This version of Claude Code brings tools of its own that Atlas cannot switch off, so nothing was done'));
      if (this.tools.length && Array.isArray(j.mcp_servers) && !j.mcp_servers.some((s: any) => s?.name === MCP_NAME && s.status === 'connected')) return this.end(new Error('Claude Code could not reach the tools of Atlas'));
      if (typeof j.apiKeySource === 'string' && j.apiKeySource !== 'none') t?.ctx.onNote?.('Claude Code used an API key, which is billed by use');
      return;
    }
    if (j.type === 'rate_limit_event') { const r = j.rate_limit_info; if (r?.status === 'rejected' && typeof r.resetsAt === 'number') this.resets = r.resetsAt; return; }
    if (j.type === 'result') return this.result(j);
    if (!t || j.parent_tool_use_id) return;
    if (j.type === 'stream_event') return this.stream(j.event, t);
    // An answer that did not come in pieces.
    if (j.type === 'assistant' && !this.streamed.has(j.message?.id) && !j.error) for (const c of j.message?.content ?? []) if (c?.type === 'text' && c.text) this.words(c.text, t);
  }
  private words(text: string, t: Turn) { t.text += text; t.ctx.onDelta?.(text); this.pace(text, t); }
  private pace(text: string, t: Turn) { this.arrived += pieces(text); t.ctx.onPace?.(this.arrived, true); }
  private stream(e: any, t: Turn) {
    if (e?.type === 'message_start') {
      // The one before broke off and is being sent anew: its words no longer count.
      if (this.message && t.text) { t.text = ''; t.ctx.onReset?.(); }
      const u = e.message?.usage ?? {}, id = String(e.message?.id ?? '');
      this.streamed.add(id);
      this.message = { id, calls: [], tin: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), tout: 0 };
      return;
    }
    const m = this.message; if (!m) return;
    if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') { m.calls.push({ id: String(e.content_block.id), name: String(e.content_block.name), json: '' }); t.ctx.onWriting?.(); }
    else if (e.type === 'content_block_delta') {
      const d = e.delta ?? {};
      if (d.type === 'text_delta' && d.text) this.words(d.text, t);
      else if (d.type === 'thinking_delta') { t.ctx.onThinking?.(); t.ctx.onWriting?.(); if (d.thinking) this.pace(d.thinking, t); }
      else if (d.type === 'input_json_delta' && m.calls.length) { m.calls[m.calls.length - 1].json += d.partial_json ?? ''; t.ctx.onWriting?.(); this.pace(d.partial_json ?? '', t); }
    } else if (e.type === 'message_delta') {
      m.stop = e.delta?.stop_reason ?? m.stop; m.tout = e.usage?.output_tokens ?? m.tout;
      t.ctx.onUsage?.(m.tin, m.tout);
    } else if (e.type === 'message_stop') {
      this.message = null;
      if (!m.calls.length) return;            // the end is said by "result"
      const calls = m.calls.map(c => { let args: any = {}; try { args = JSON.parse(c.json || '{}'); } catch { /* the tool will say what it needs */ } return { id: c.id, name: bare(c.name), args: args && typeof args === 'object' && !Array.isArray(args) ? args : {} }; });
      if (m.tout) t.ctx.onPaceTotal?.(m.tout);
      this.wants(calls, t);
    }
  }
  private wants(calls: ToolCall[], t: Turn) {
    for (const c of calls) this.known.add(c.id);
    if (t.tools) return this.finish(calls, 'tool_use');
    // It was told that there are none left.
    if (++this.refused > MOST_REFUSED) { this.finish([], 'stop'); return this.end(); }
    if (t.text) { t.text = ''; t.ctx.onReset?.(); }
    for (const c of calls) { this.results.set(c.id, NO_MORE); this.answer(c.id); }
  }
  private result(j: any) {
    const t = this.turn; if (!t) return;
    const said = typeof j.result === 'string' ? j.result : '';
    if (j.is_error || (typeof j.subtype === 'string' && j.subtype !== 'success')) return this.end(new Error(this.why(said + '\n' + (Array.isArray(j.errors) ? j.errors.join('\n') : '') + '\n' + this.err) ?? 'Claude Code could not finish this answer'));
    if (!t.text && said) this.words(said, t);
    this.finish([], typeof j.stop_reason === 'string' ? j.stop_reason : 'stop');
  }
  /** Why it did not work, in Atlas's words. Its own could quote the request, and errors are recorded. */
  private why(s: string): string | null {
    if (/not logged in|please run \/login|claude auth login|oauth token|authentication_error|invalid (api key|authentication)|session expired/i.test(s)) { seen = null; return 'Claude Code is not signed in on this PC. Open Claude Code, sign in there, and ask again'; }
    if (this.resets || /(usage|session|weekly|rate|spending|\d+-hour) limit|hit your .{0,30}limit|limit reached|rate_limit/i.test(s)) {
      const at = this.resets ? new Date(this.resets * 1000) : null;
      return `Your Claude plan's limit is reached.${at ? ` It opens again ${at.toDateString() === new Date().toDateString() ? 'at ' + at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'on ' + at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : ''} Choose another brain until then`;
    }
    if (/overloaded|\b529\b/i.test(s)) return 'Claude is very busy just now. Try again in a few minutes';
    if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|connection error|unable to connect|fetch failed/i.test(s)) return 'Claude Code could not reach Anthropic. Check the internet connection of this PC';
    if (/model.{0,80}(not (exist|available|found)|may not)|not_found_error/i.test(s)) return 'Your Claude account cannot use the model that was chosen for this brain. Choose another one on the Brains screen';
    return null;
  }

  // ---------- the tools of Atlas, for this one conversation

  private listen(): Promise<number> {
    this.server = http.createServer((req, res) => { this.serve(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }); });
    this.server.requestTimeout = 0; this.server.timeout = 0;
    return new Promise((ok, no) => { this.server.once('error', no); this.server.listen(0, '127.0.0.1', () => ok((this.server.address() as AddressInfo).port)); });
  }
  private async serve(req: http.IncomingMessage, res: http.ServerResponse) {
    const sent = Buffer.from(String(req.headers.authorization ?? '')), want = Buffer.from('Bearer ' + this.key);
    if (sent.length !== want.length || !crypto.timingSafeEqual(sent, want) || req.headers.origin !== undefined || !/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? '')) { res.writeHead(403); return res.end(); }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
    const parts: Buffer[] = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > 16 * 1024 * 1024) { res.writeHead(413); return res.end(); } parts.push(c as Buffer); }
    let m: any; try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { res.writeHead(400); return res.end(); }
    if (m?.id === undefined) { res.writeHead(202); return res.end(); }
    const reply = (x: object) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...x })); };
    if (m.method === 'initialize') return reply({ result: { protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'Atlas AI Command', version: '1' } } });
    if (m.method === 'ping') return reply({ result: {} });
    if (m.method === 'tools/list') return reply({ result: { tools: this.tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.parameters })) } });
    if (m.method !== 'tools/call') return reply({ error: { code: -32601, message: 'Not known here' } });
    const name = String(m.params?.name ?? ''), args = m.params?.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {};
    const id = String(m.params?._meta?.['claudecode/toolUseId'] ?? 'call_' + crypto.randomBytes(6).toString('hex')), token = m.params?._meta?.progressToken;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    let n = 0;
    const beat = setInterval(() => { res.write(token === undefined ? ': still working\n\n' : `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++n } })}\n\n`); }, BEAT_MS);
    this.held.set(id, { res, rpc: m.id, beat });
    res.once('close', () => { clearInterval(beat); this.held.delete(id); });
    this.answer(id);
    // It was not announced in the words that came before, as when an answer did not come in pieces: then this is how Atlas hears of it.
    if (!this.known.has(id)) setTimeout(() => { if (this.known.has(id) || this.closed) return; if (this.turn) this.wants([{ id, name, args }], this.turn); else { this.results.set(id, 'Nothing was done. Ask for one tool at a time.'); this.answer(id); } }, 400).unref();
  }
  private answer(id: string) {
    const h = this.held.get(id), text = this.results.get(id);
    if (!h || text === undefined) return;
    this.results.delete(id); this.held.delete(id); clearInterval(h.beat);
    h.res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: h.rpc, result: { content: [{ type: 'text', text }] } })}\n\n`);
  }

  // ---------- the end

  end(e?: Error) {
    if (this.closed) return;
    this.closed = true;
    conversations.delete(this);
    if (this.idle) clearTimeout(this.idle);
    for (const h of this.held.values()) { clearInterval(h.beat); h.res.destroy(); }
    this.held.clear();
    this.server?.close(); this.server?.closeAllConnections?.();
    const c = this.child, sweep = () => { try { fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the system clears its temporary folder */ } };
    if (c && c.pid && c.exitCode === null && c.signalCode === null) {
      c.once('close', sweep);
      c.kill();
      const hard = setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* gone */ } }, 3000); hard.unref(); c.once('close', () => clearTimeout(hard));
    } else sweep();
    const t = this.turn; this.turn = null;
    if (t) t.fail(e ?? new Error('Claude Code was stopped'));
  }
}
const bare = (name: string) => (name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name).slice(0, 64);

/** The instructions, and everything said so far as one text, for a conversation Claude Code does not know yet. */
export function compose(req: ChatRequest): { system: string; first: string } {
  const system = req.messages.filter(m => m.role === 'system').map(m => m.content);
  if (!system.length) system.push('You answer a person who asks you something in Atlas AI Command, a program on their own computer.');
  if (req.tools?.length) system.push(`The names of your tools start with ${PREFIX}. Where these instructions or a tool speak of a tool such as "${req.tools[0].name}", that is ${PREFIX}${req.tools[0].name}. You have no other tools.`);
  const rest = req.messages.filter(m => m.role !== 'system');
  if (rest.length === 1 && rest[0].role === 'user') return { system: system.join('\n\n'), first: rest[0].content };
  const said = rest.map(m => m.role === 'tool' ? `[What the tool ${m.name ?? ''} answered]\n${m.content}`
    : m.role === 'assistant' ? `[You]\n${m.content}${m.toolCalls?.length ? '\n' + m.toolCalls.map(c => `(You used the tool ${c.name} with ${JSON.stringify(c.args)})`).join('\n') : ''}`
    : m.own ? `[Atlas]\n${m.content}` : `[The person]\n${m.content}`);
  return { system: system.join('\n\n'), first: `This is the conversation so far. Go on from where it stops, as if you had been in it all along, and do not repeat what was done.\n\n${said.join('\n\n')}` };
}

const conversations = new Set<Conversation>();
/** Only a few finished conversations stay open. */
function tidy() { const idle = [...conversations].filter(c => c.idleSince).sort((a, b) => b.idleSince - a.idleSince); for (const c of idle.slice(MOST_IDLE)) c.end(); }
/** Ends every conversation, or those of one brain. */
export function endClaude(brainId?: string) { for (const c of [...conversations]) if (!brainId || c.brainId === brainId) c.end(); }
export const claudeOpen = () => conversations.size;

export class ClaudeCodeBrain implements Brain {
  row: BrainRow; managed = false; place: Place = 'cloud'; usesLocalGpu = false;
  caps = { text: true, image: false, canContinue: false };
  constructor(row: BrainRow) { this.row = row; }
  needMb() { return 0; }
  async chat(req: ChatRequest, ctx: RunCtx): Promise<void> {
    const model = String(this.row.config.model ?? '');
    for (const c of conversations) {
      if (c.brainId !== this.row.id || c.model !== model) continue;
      const news = c.news(req);
      if (news) return c.run(req, ctx, news);
    }
    const c = new Conversation(this.row.id, model, req.tools ?? []);
    conversations.add(c);
    return c.run(req, ctx, null);
  }
}

/** Checked when the brain is added or changed. */
export function checkClaude(c: Record<string, any>) {
  if (!CLAUDE_MODELS.includes(c.model ?? '')) throw new Error('Choose one of the Claude models in the list');
  if (typeof c.agreedAt !== 'number') throw new Error('Using Claude Code needs your clear yes first, on the Brains screen');
}
