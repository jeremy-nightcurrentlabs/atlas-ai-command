// The owner's own Grok plan as a brain, through Grok Build, the program xAI publishes for this. xAI has no way for a program like Atlas
// to register for a sign-in of its own, so Atlas does not imitate one: it starts Grok Build in the way xAI describes for other programs
// ("grok agent stdio", the Agent Client Protocol), and Grok Build does the signing in.
//
//   - It ships no copy of Grok Build and changes nothing in it. The owner installs it from xAI.
//   - Grok Build keeps this sign-in itself, in a folder of its own inside Atlas's data folder. Atlas never opens that file. Because the folder
//     is separate, the settings, add-ons and sign-in of a Grok Build the owner uses elsewhere are not touched and not used.
//   - Grok gets none of its own tools (no files, no commands, no web). It gets the tools Atlas offers for the request, through a small address on
//     this PC that is made for one conversation. So every use goes through the same questions, limits and records as with any other brain.
//
// How a round works: jobs.ts asks a brain for words, and when the brain wants tools the round ends, the tools are used, and it is asked
// again. Grok Build works in one go instead. So it is kept waiting for the answer of its tool while Atlas uses that tool, and goes on in the
// next round. When the conversation is not the one it knows, a new one is started with everything in it.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from '../programs.ts';
import type { AddressInfo } from 'node:net';
import { pieces } from '../pace.ts';
import type { ToolCall } from '../tools/types.ts';
import type { Brain, BrainRow, ChatMessage, ChatRequest, Place, RunCtx, ToolSpec } from './types.ts';

const WIN = process.platform === 'win32';
const IDLE_MS = 90_000;                    // how long a finished conversation is kept open for a next question
const MOST_IDLE = 2;
const BEAT_MS = 15_000;                    // a tool that takes long: Grok hears that often that it is still going on
const GATHER_MS = 200;                     // tools asked for in one breath belong to one round
const MOST_REFUSED = 5;                    // how often it may ask for a tool after it was told there are none left
const READY_MS = 60_000;
const NAME = 'atlas', PREFIX = NAME + '__';
const OWN = ['search_tool', 'use_tool'];   // the two ways to reach the tools of a server, the only things of its own that Grok keeps
const NO_MORE = 'You cannot use tools any more in this answer. Nothing was done. Finish in words.';

let home = '';
/** Set by the part that owns this (parts/plans.ts): the folder Grok Build works in for Atlas. */
export function setGrokHome(dir: string) { home = dir; }
/** For tests: a stand-in for the program. */
let standIn: { cmd: string; args: string[]; env?: Record<string, string> } | null = null;
export function useGrokStandIn(s: typeof standIn) { standIn = s; }

/** Where the owner's Grok Build is, or null. Only full folders are looked in, never the folder Atlas happens to run in. */
export function findGrok(env: NodeJS.ProcessEnv = process.env, user = os.homedir()): string | null {
  const file = (p: string) => { try { if (!fs.statSync(p).isFile()) return false; if (!WIN) fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } };
  const PATH = Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? '';
  const dirs = [path.join(user, '.grok', 'bin'), ...PATH.split(path.delimiter).map(d => d.trim().replace(/^"(.*)"$/, '$1')), path.join(user, '.local', 'bin'), ...(WIN ? [] : ['/opt/homebrew/bin', '/usr/local/bin'])].filter(d => path.isAbsolute(d));
  for (const d of dirs) { const p = path.join(d, WIN ? 'grok.exe' : 'grok'); if (file(p)) return p; }
  return null;
}

// Everything of the owner's other programs that Grok Build would pick up by itself is switched off, and what it writes beside the answer.
const SETTINGS = `# Written by Atlas at every start.
[features]
turn_summary = false
title_refresh = false
telemetry = false
[compat.claude]
skills = false
rules = false
agents = false
mcps = false
hooks = false
sessions = false
[compat.cursor]
skills = false
rules = false
agents = false
mcps = false
hooks = false
sessions = false
[compat.codex]
sessions = false
`;
/** The owner's environment without anything that looks like a key, so that only the sign-in made here is used, and without settings that would send the work elsewhere. */
export function grokEnv(from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(from)) {
    if (v === undefined || /^(ATLAS_|GROK_|XAI_|CLAUDE|CURSOR_|NODE_OPTIONS$)/i.test(k) || /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|COOKIE|_PAT$|_DSN$|_AUTH$|DATABASE_URL|CONNECTION_?STRING)/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, GROK_HOME: home, GROK_MEMORY: '0', GROK_SUBAGENTS: '0', GROK_WORKFLOWS: '0', GROK_WEB_FETCH: '0', GROK_TELEMETRY_ENABLED: '0', GROK_TELEMETRY_TRACE_UPLOAD: '0', GROK_FEEDBACK_ENABLED: '0', GROK_TURN_SUMMARY: '0', ...(standIn?.env ?? {}) };
}
function launch(args: string[], cwd: string): ChildProcess {
  const exe = standIn?.cmd ?? findGrok();
  if (!exe) throw new Error('Grok Build was not found on this PC. Install it from xAI, and try again');
  if (!home) throw new Error('Grok is not ready yet');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (!standIn?.env?.KEEP_CONFIG) fs.writeFileSync(path.join(home, 'config.toml'), SETTINGS, { mode: 0o600 });
  return spawn(exe, [...(standIn?.args ?? []), ...args], { cwd, env: grokEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}
/** Grok Build writes its conversations down. Once none is open, Atlas takes them away again: only the sign-in and small settings stay. */
function sweepHome() {
  if (!home || conversations.size || asking) return;
  for (const f of ['sessions', 'logs', 'active_sessions.json', 'prompt_history.jsonl']) { try { fs.rmSync(path.join(home, f), { recursive: true, force: true, maxRetries: 3 }); } catch { /* next time */ } }
}

// ---------- speaking with the program

type Said = { method: string; params: any; id?: unknown };
class Line {
  readonly child: ChildProcess; err = ''; over = false;
  private n = 0; private wait = new Map<number, { ok(v: any): void; no(e: Error): void }>();
  constructor(args: string[], cwd: string, heard: (m: Said) => void, ended: () => void) {
    this.child = launch(args, cwd);
    const end = () => { if (this.over) return; this.over = true; for (const w of this.wait.values()) w.no(new Error('ended')); this.wait.clear(); ended(); };
    this.child.once('error', end); this.child.once('close', end);
    this.child.stdin!.on('error', () => { /* it ended: said by close */ });
    this.child.stderr!.setEncoding('utf8').on('data', (t: string) => { this.err = (this.err + t).slice(-4000); });
    let buf = '';
    this.child.stdout!.setEncoding('utf8').on('data', (t: string) => {
      buf += t;
      for (let i: number; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let j: any; try { j = JSON.parse(buf.slice(0, i)); } catch { continue; }
        if (typeof j?.method === 'string') { heard(j); continue; }
        const w = this.wait.get(j?.id); if (!w) continue;
        this.wait.delete(j.id);
        if (j.error) w.no(Object.assign(new Error('refused'), { said: JSON.stringify(j.error).slice(0, 4000) })); else w.ok(j.result);
      }
    });
  }
  private write(o: object) { if (!this.over) this.child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n'); }
  call(method: string, params: object): Promise<any> { return new Promise((ok, no) => { if (this.over) return no(new Error('ended')); const id = ++this.n; this.wait.set(id, { ok, no }); this.write({ id, method, params }); }); }
  reply(id: unknown, result: object) { this.write({ id, result }); }
  refuse(id: unknown) { this.write({ id, error: { code: -32601, message: 'Not offered here' } }); }
  begin() { return this.call('initialize', { protocolVersion: 1, clientInfo: { name: 'atlas-ai-command', version: '1' }, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } }); }
  kill() {
    const c = this.child; if (!c.pid || c.exitCode !== null || c.signalCode !== null) return;
    c.kill(); const hard = setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* gone */ } }, 3000); hard.unref(); c.once('close', () => clearTimeout(hard));
  }
}

export type GrokModel = { id: string; name: string; ctx: number };
export type GrokStatus = { state: 'ready' | 'missing' | 'signed-out' | 'unknown'; version?: string; models?: GrokModel[] };
let asking = 0;
/** Asks Grok Build itself whether it is signed in for Atlas, and which models there are. Whose account it is, is not asked. */
export async function grokStatus(): Promise<GrokStatus> {
  if (!standIn && !findGrok()) return { state: 'missing' };
  let line: Line | null = null, timer: NodeJS.Timeout | undefined;
  asking++;
  try {
    line = new Line(['agent', '--no-leader', 'stdio'], os.tmpdir(), m => { if (m.id !== undefined) line?.refuse(m.id); }, () => {});
    const r = await Promise.race([line.begin(), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('late')), 20_000); })]);
    const version = /^[\w.-]{1,40}$/.test(r?._meta?.agentVersion ?? '') ? r._meta.agentVersion as string : undefined;
    if (!(r?.authMethods ?? []).some((m: any) => m?.id === 'cached_token')) return { state: 'signed-out', version };
    const models = (r._meta?.modelState?.availableModels ?? []).filter((m: any) => typeof m?.modelId === 'string' && /^[\w][\w.:-]{0,99}$/.test(m.modelId))
      .map((m: any) => ({ id: m.modelId, name: String(m.name ?? m.modelId).slice(0, 80), ctx: Number(m._meta?.totalContextTokens) > 0 ? Number(m._meta.totalContextTokens) : 200_000 }));
    return { state: 'ready', version, models };
  } catch { return { state: 'unknown' }; }
  finally { clearTimeout(timer); line?.kill(); asking--; line?.child.once('close', sweepHome); }
}

// ---------- signing in: Grok Build opens xAI's page itself

let login: { child: ChildProcess; url: string; code: string; timer: NodeJS.Timeout } | null = null, loginProblem = '';
export const grokLogin = () => ({ signingIn: !!login, url: login?.url ?? '', code: login?.code ?? '', problem: loginProblem });
export function startGrokLogin(changed: () => void) {
  cancelGrokLogin(); loginProblem = '';
  const child = launch(['login'], os.tmpdir());
  const mine = login = { child, url: '', code: '', timer: setTimeout(() => { loginProblem = 'The sign-in was not finished in time. Try again.'; cancelGrokLogin(); changed(); }, 10 * 60_000) };
  mine.timer.unref();
  let said = '';
  const hear = (t: string) => {
    said = (said + t).slice(-8000);
    for (const [u] of said.matchAll(/https:\/\/[^\s"'<>]+(?=\s)/g)) { let h = ''; try { h = new URL(u).hostname; } catch { continue; } if (/(^|\.)(x\.ai|grok\.com)$/.test(h) && mine.url !== u) { mine.url = u; changed(); } }
    const code = /^\s+([A-Z0-9]{3,6}-[A-Z0-9]{3,6})\s*$/m.exec(said)?.[1]; if (code && mine.code !== code) { mine.code = code; changed(); }
  };
  child.stdout!.setEncoding('utf8').on('data', hear); child.stderr!.setEncoding('utf8').on('data', hear); child.stdin!.on('error', () => {});
  const over = (ok: boolean) => { if (login !== mine) return; clearTimeout(mine.timer); login = null; if (!ok) loginProblem = 'Grok Build could not finish the sign-in. Check the internet connection of this PC and try again.'; changed(); };
  child.once('error', () => over(false)); child.once('close', c => over(c === 0));
}
export function cancelGrokLogin() { const l = login; login = null; if (l) { clearTimeout(l.timer); l.child.kill(); } }
/** Signs out only the sign-in made for Atlas. */
export async function grokLogout(): Promise<boolean> {
  cancelGrokLogin(); loginProblem = ''; endGrok();
  return new Promise(ok => { const c = launch(['logout'], os.tmpdir()); const t = setTimeout(() => c.kill(), 20_000); c.stdin!.on('error', () => {}).end(); c.stdout!.resume(); c.stderr!.resume(); c.once('error', () => { clearTimeout(t); ok(false); }); c.once('close', x => { clearTimeout(t); sweepHome(); ok(x === 0); }); });
}

// ---------- one conversation

type Turn = { ctx: RunCtx; tools: boolean; text: string; done(): void; fail(e: Error): void };
type Held = { res: http.ServerResponse; rpc: unknown; beat: NodeJS.Timeout };
const print = (s: string) => crypto.createHash('sha256').update(s).digest('base64url');
/** What a turn is recognised by. A tool's answer by its number: jobs.ts may shorten an old one, and Grok has read it already. */
const mark = (m: ChatMessage) => m.role === 'tool' ? 't:' + m.toolCallId : m.toolCalls?.length ? 'a:' + m.toolCalls.map(c => c.id).join() : `${m.role}=${print(m.content.trim())}`;
/** Atlas's own remarks for one round come and go, so they are not looked at when conversations are compared. */
const passing = (m: ChatMessage) => m.role === 'user' && !!m.own;
const kit = (t?: ToolSpec[]) => (t ?? []).map(x => x.name).sort().join();

class Conversation {
  readonly brainId: string; readonly model: string; idleSince = 0; closed = false;
  private tools: ToolSpec[]; private dir: string; private key = crypto.randomBytes(24).toString('base64url');
  private line: Line | null = null; private server: http.Server | null = null; private session = '';
  private turn: Turn | null = null; private marks: string[] = [];
  private asked: ToolCall[] = [];                       // wanted by Grok, not yet told to Atlas
  private open = new Set<string>(); private held = new Map<string, Held>();
  private gather: NodeJS.Timeout | null = null; private idle: NodeJS.Timeout | null = null;
  private arrived = 0; private refused = 0; private tin = 0; private tout = 0; private watching = new WeakSet<AbortSignal>();
  private ready!: () => void; private isReady = new Promise<void>(r => { this.ready = r; });

  constructor(brainId: string, model: string, tools: ToolSpec[]) {
    this.brainId = brainId; this.model = model; this.tools = tools;
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-grok-'));
  }

  private async start(system: string, first: string) {
    const port = this.tools.length ? await this.listen() : 0;
    if (this.closed) return;
    const line = this.line = new Line(['agent', '--no-leader', '--model', this.model, 'stdio'], this.dir, m => this.heard(m), () => this.end(new Error(why(line.err) ?? 'Grok Build stopped before it had answered')));
    const init = await line.begin();
    if (!(init?.authMethods ?? []).some((m: any) => m?.id === 'cached_token')) throw new Error('You are not signed in with Grok. Sign in on the Brains screen, and ask again');
    await line.call('authenticate', { methodId: 'cached_token', _meta: { headless: true } });
    const s = await line.call('session/new', { cwd: this.dir, mcpServers: port ? [{ type: 'http', name: NAME, url: `http://127.0.0.1:${port}/mcp`, headers: [{ name: 'Authorization', value: `Bearer ${this.key}` }] }] : [],
      _meta: { systemPromptOverride: system, agentProfile: { name: 'atlas', description: 'Works with the tools of Atlas only', toolConfig: { tools: OWN.map(t => ({ id: 'GrokBuild:' + t })) }, injectDefaultTools: false, discoverSkills: false, agentsMd: false, permissionMode: 'default' } } });
    this.session = String(s?.sessionId ?? '');
    // It takes a moment to fetch the list of tools. Asked before that, it would say that there are none.
    if (port) { let late: NodeJS.Timeout | undefined; await Promise.race([this.isReady, new Promise((_, no) => { late = setTimeout(() => no(new Error('Grok Build could not reach the tools of Atlas')), READY_MS); })]).finally(() => clearTimeout(late)); }
    this.say(first);
  }
  private say(text: string) {
    this.line!.call('session/prompt', { sessionId: this.session, prompt: [{ type: 'text', text }] }).then(r => {
      const stop = String(r?.stopReason ?? '');
      if (stop === 'refusal' && !this.turn?.text) return this.end(new Error('Grok would not answer this'));
      if (stop === 'cancelled') return this.end(new Error('Grok Build broke off this answer'));
      if (/max_t/.test(stop)) this.turn?.ctx.onNote?.(stop === 'max_tokens' ? 'reached the length limit' : 'Grok ended this answer early');
      this.finish([], stop === 'max_tokens' ? 'length' : 'stop');
    }, e => { if (!this.closed) this.end(new Error(why((e.said ?? '') + '\n' + this.line!.err) ?? 'Grok could not finish this answer')); });
  }

  // ---------- rounds

  /** What is new for Grok in this request, or null when this is another conversation than the one it has. */
  news(req: ChatRequest): ChatMessage[] | null {
    if (this.closed || this.turn || (req.tools?.length ? kit(req.tools) !== kit(this.tools) : false)) return null;
    let at = 0, i = 0;
    // A next question comes without the steps with tools that led to the last answer. Grok still knows them, which does no harm.
    const over = () => { while (/^[at]:/.test(this.marks[at] ?? '') && !(this.open.size && at === this.marks.length - 1)) at++; };
    for (; i < req.messages.length && at < this.marks.length; i++) {
      if (passing(req.messages[i])) continue;
      const m = mark(req.messages[i]);
      if (m !== this.marks[at]) over();
      if (m !== this.marks[at++]) return null;
    }
    if (at < this.marks.length) return null;
    const rest = req.messages.slice(i);
    if (!rest.length || rest.some(m => m.role !== 'tool' && m.role !== 'user')) return null;
    const got = new Set(rest.filter(m => m.role === 'tool').map(m => m.toolCallId!));
    return got.size === this.open.size && [...this.open].every(id => got.has(id)) ? rest : null;
  }

  run(req: ChatRequest, ctx: RunCtx, news: ChatMessage[] | null): Promise<void> {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    this.idleSince = 0; this.arrived = 0; this.refused = 0; this.tin = 0; this.tout = 0;
    return new Promise<void>((resolve, reject) => {
      const stop = () => this.end(ctx.signal.reason instanceof Error ? ctx.signal.reason : new Error('aborted'));
      // Kept to the end of the piece of work, not of the round: a job that is stopped while a tool is used ends this as well.
      if (!this.watching.has(ctx.signal)) { this.watching.add(ctx.signal); ctx.signal.addEventListener('abort', stop, { once: true }); }
      this.turn = { ctx, tools: !!req.tools?.length, text: '', done: resolve, fail: reject };
      if (ctx.signal.aborted) return stop();
      for (const m of news ?? req.messages) if (!passing(m)) this.marks.push(mark(m));
      if (!news) { const { system, first } = composeGrok(req); this.start(system, first).catch(e => this.end(e.message === 'ended' || e.message === 'refused' ? new Error(why((e.said ?? '') + '\n' + (this.line?.err ?? '')) ?? 'Grok Build could not be started') : e)); return; }
      const words = news.filter(m => m.role === 'user').map(m => m.content).join('\n\n'), answers = news.filter(m => m.role === 'tool');
      if (!answers.length) return this.say(words);
      answers.forEach((m, n) => {
        // What the person or Atlas added meanwhile goes along with the last answer, under a heading of its own.
        this.open.delete(m.toolCallId!);
        this.answer(m.toolCallId!, n === answers.length - 1 && words ? `${m.content}\n\n----- End of what the tool said. Atlas adds this, which is not from the tool: -----\n${words}` : m.content);
      });
      if (this.asked.length) this.collect();            // asked for while Atlas was busy with the ones before
    });
  }
  /** The round is over: the words stand, and the tools Grok asked for are Atlas's to use. */
  private finish(calls: ToolCall[], finish: string) {
    const t = this.turn; if (!t) return;
    this.turn = null;
    this.marks.push(mark({ role: 'assistant', content: t.text, ...(calls.length ? { toolCalls: calls } : {}) }));
    if (calls.length) { for (const c of calls) this.open.add(c.id); t.ctx.onToolCalls?.(calls); }
    else { this.idleSince = Date.now(); this.idle = setTimeout(() => this.end(), IDLE_MS); this.idle.unref(); tidy(); }
    if (this.tout) t.ctx.onPaceTotal?.(this.tout);
    t.ctx.onEnd?.({ finish }); t.done();
  }
  private collect() {
    if (this.gather) return;
    this.gather = setTimeout(() => {
      this.gather = null;
      const t = this.turn; if (!t || !this.asked.length) return;
      const calls = this.asked.splice(0);
      if (t.tools) return this.finish(calls, 'tool_calls');
      if (++this.refused > MOST_REFUSED) { this.finish([], 'stop'); return this.end(); }
      if (t.text) { t.text = ''; t.ctx.onReset?.(); }
      for (const c of calls) this.answer(c.id, NO_MORE);
    }, GATHER_MS);
  }

  // ---------- what the program says

  private heard(m: Said) {
    const u = m.params?.update, t = this.turn;
    if (m.method === 'session/request_permission') {
      // Whether a tool may be used is decided by Atlas, when the request reaches it. Anything else Grok would do by itself is refused.
      const c = m.params?.toolCall, raw = c?.rawInput, ours = c?._meta?.['x.ai/tool']?.name === 'use_tool' && typeof raw?.tool_name === 'string' && raw.tool_name.startsWith(PREFIX);
      const pick = (m.params?.options ?? []).find((o: any) => o?.kind === (ours ? 'allow_once' : 'reject_once'));
      return this.line!.reply(m.id, { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } });
    }
    if (m.id !== undefined) return this.line!.refuse(m.id);
    if (m.method === '_x.ai/mcp_initialized') return this.ready();
    if (m.method !== 'session/update' && m.method !== '_x.ai/session_notification') return;
    if (u?.sessionUpdate === 'available_commands_update') {
      // Nothing of its own may be there. If a later version thinks otherwise, it gets no work.
      const extra = (Array.isArray(u._meta?.tools) ? u._meta.tools : []).filter((n: unknown) => typeof n === 'string' && !OWN.includes(n) && !n.startsWith(PREFIX));
      if (extra.length) this.end(new Error('This version of Grok Build brings tools of its own that Atlas cannot switch off, so it was stopped'));
      return;
    }
    if (!t) return;
    if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && u.content.text) { t.text += u.content.text; t.ctx.onDelta?.(u.content.text); this.pace(u.content.text, t); }
    else if (u?.sessionUpdate === 'agent_thought_chunk') { t.ctx.onThinking?.(); t.ctx.onWriting?.(); this.pace(u.content?.text, t); }
    else if (u?.sessionUpdate === 'tool_call_delta_chunk') { t.ctx.onWriting?.(); this.pace(u.arguments_delta, t); }
    else if (u?.sessionUpdate === 'response_completed' && u.usage) { this.tin += u.usage.input_tokens ?? 0; this.tout += u.usage.output_tokens ?? 0; t.ctx.onUsage?.(this.tin, this.tout); }
  }
  private pace(text: unknown, t: Turn) { if (typeof text === 'string' && text) { this.arrived += pieces(text); t.ctx.onPace?.(this.arrived, true); } }

  // ---------- the tools of Atlas, for this one conversation

  private listen(): Promise<number> {
    const s = this.server = http.createServer((req, res) => { this.serve(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); }); });
    s.requestTimeout = 0; s.timeout = 0;
    return new Promise((ok, no) => { s.once('error', no); s.listen(0, '127.0.0.1', () => ok((s.address() as AddressInfo).port)); });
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
    const args = m.params?.arguments, id = 'grok_' + crypto.randomBytes(8).toString('hex'), token = m.params?._meta?.progressToken;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    let n = 0;
    const beat = setInterval(() => { res.write(token === undefined ? ': still working\n\n' : `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++n } })}\n\n`); }, BEAT_MS);
    this.held.set(id, { res, rpc: m.id, beat });
    res.once('close', () => { clearInterval(beat); this.held.delete(id); });
    this.asked.push({ id, name: String(m.params?.name ?? '').slice(0, 64), args: args && typeof args === 'object' && !Array.isArray(args) ? args : {} });
    this.collect();
  }
  private answer(id: string, text: string) {
    const h = this.held.get(id); if (!h) return;
    this.held.delete(id); clearInterval(h.beat);
    h.res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: h.rpc, result: { content: [{ type: 'text', text }] } })}\n\n`);
  }

  end(e?: Error) {
    if (this.closed) return;
    this.closed = true; conversations.delete(this);
    if (this.idle) clearTimeout(this.idle); if (this.gather) clearTimeout(this.gather);
    for (const h of this.held.values()) { clearInterval(h.beat); h.res.destroy(); }
    this.held.clear(); this.server?.close(); this.server?.closeAllConnections();
    const sweep = () => { try { fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* the system clears its temporary folder */ } sweepHome(); };
    if (this.line && !this.line.over) { this.line.child.once('close', sweep); this.line.kill(); } else sweep();
    const t = this.turn; this.turn = null; t?.fail(e ?? new Error('Grok was stopped'));
  }
}

/** Why it did not work, in Atlas's words. Its own could quote the request, and errors are recorded. */
function why(s: string): string | null {
  if (/not (logged|signed) in|grok login|unauthori[sz]ed|authentication|invalid.{0,20}token|\b401\b/i.test(s)) return 'You are not signed in with Grok any more. Sign in again on the Brains screen';
  if (/(usage|weekly|rate|spending).{0,20}limit|limit reached|out of credits|\b429\b|\b402\b/i.test(s)) return 'The limit of your Grok plan is reached. Choose another brain until it opens again';
  if (/subscription|not eligible|\b403\b/i.test(s)) return 'Your Grok account may not use this. xAI asks for a SuperGrok or X Premium subscription that includes Grok Build';
  if (/overloaded|\b50[23]\b|\b529\b/i.test(s)) return 'Grok is very busy just now. Try again in a few minutes';
  if (/ENOTFOUND|connection|dns|tunnel|error sending request|timed? ?out/i.test(s)) return 'Grok Build could not reach xAI. Check the internet connection of this PC';
  return null;
}

/** The instructions, and everything said so far as one text, for a conversation Grok does not know yet. */
export function composeGrok(req: ChatRequest): { system: string; first: string } {
  const system = req.messages.filter(m => m.role === 'system').map(m => m.content);
  if (!system.length) system.push('You answer a person who asks you something in Atlas AI Command, a program on their own computer.');
  // Grok reaches the tools of others through one tool. With the list at hand it need not search first.
  if (req.tools?.length) system.push(`Your tools are the ones below, and you have no others. Use one by calling use_tool with tool_name "${PREFIX}" followed by its name, and its details as tool_input. For example: tool_name "${PREFIX}${req.tools[0].name}". You know them all, so do not use search_tool.\n\n${req.tools.map(t => `## ${t.name}\n${t.description}\nDetails: ${JSON.stringify(t.parameters)}`).join('\n\n')}`);
  const rest = req.messages.filter(m => m.role !== 'system');
  if (rest.length === 1 && rest[0].role === 'user') return { system: system.join('\n\n'), first: rest[0].content };
  const said = rest.map(m => m.role === 'tool' ? `[What the tool ${m.name ?? ''} answered]\n${m.content}`
    : m.role === 'assistant' ? `[You]\n${m.content}${(m.toolCalls ?? []).map(c => `\n(You used the tool ${c.name} with ${JSON.stringify(c.args)})`).join('')}`
    : m.own ? `[Atlas]\n${m.content}` : `[The person]\n${m.content}`);
  return { system: system.join('\n\n'), first: `This is the conversation so far. Go on from where it stops, as if you had been in it all along, and do not repeat what was done.\n\n${said.join('\n\n')}` };
}

const conversations = new Set<Conversation>();
/** Only a few finished conversations stay open. */
function tidy() { const idle = [...conversations].filter(c => c.idleSince).sort((a, b) => b.idleSince - a.idleSince); for (const c of idle.slice(MOST_IDLE)) c.end(); }
/** Ends every conversation, or those of one brain. */
export function endGrok(brainId?: string) { for (const c of [...conversations]) if (!brainId || c.brainId === brainId) c.end(); }
export const grokOpen = () => conversations.size;

export class GrokBrain implements Brain {
  row: BrainRow; managed = false; place: Place = 'cloud'; usesLocalGpu = false;
  caps = { text: true, image: false, canContinue: false };
  constructor(row: BrainRow) { this.row = row; }
  needMb() { return 0; }
  async chat(req: ChatRequest, ctx: RunCtx): Promise<void> {
    const model = String(this.row.config.model);
    for (const c of conversations) { if (c.brainId !== this.row.id || c.model !== model) continue; const news = c.news(req); if (news) return c.run(req, ctx, news); }
    const c = new Conversation(this.row.id, model, req.tools ?? []);
    conversations.add(c);
    return c.run(req, ctx, null);
  }
}
