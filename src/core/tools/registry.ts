// The one place that decides whether a brain may use a tool, asks the owner when needed,
// runs it, and records that it was used.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Store } from '../store.ts';
import { aiLog, plainReason } from '../log.ts';
import type { Guards } from '../guards.ts';
import type { ToolCall, ToolCtx, ToolDef, ToolPolicy, ToolRisk } from './types.ts';

class ToolError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

export type Approval = { id: string; tool: string; title: string; group: string; risk: ToolRisk; summary: string; detail?: string; canTrust?: boolean; remote?: string; canJob?: boolean; reads?: boolean; warn?: string; userId: string; jobId?: string; root?: string; space: string; askedAt: number };
const NAME = /^[a-z][a-z0-9_]{1,47}$/;
const MAX_RESULT = 60_000;                   // characters of a tool's answer handed back to the brain
const DEFAULT: Record<ToolRisk, ToolPolicy> = { look: 'allow', change: 'ask', outside: 'ask', run: 'ask' };

/**
 * Text a question to the owner is made of: characters that cannot be seen, or that turn the reading direction around,
 * are shown as marks, so that nothing hides in it. oneLine: a new line is a mark as well.
 */
export function visible(s: string, oneLine = true): string {
  return s.replace(/\r\n/g, '\n').replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800\u3164\uFFA0]/gu, c => c === '\n' ? (oneLine ? ' ⏎ ' : c) : c === '\t' ? (oneLine ? ' ' : c) : `‹U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}›`)
    .replace(oneLine ? / {8,}/g : / {200,}/g, m => ` ‹${m.length} spaces› `)
    .replace(/(?:[^\S\n]*\n){20,}/g, m => `\n\n‹${m.split('\n').length - 1} empty lines›\n\n`);
}
/** The same file, however its path is written. */
export const plainPath = (p: unknown) => String(p ?? '').trim().replace(/\\/g, '/').split('/').filter(x => x && x !== '.').join('/').toLowerCase();
const MOST_DETAIL = 60_000;
/** The only changes "yes to every file change in this answer" covers. */
const JOB_YES = new Set(['write_file', 'edit_file', 'make_folder']);
/** What a model on another PC may be offered at all: work in the open workspace, and a few harmless helpers. */
const REMOTE_GROUPS = new Set(['Files', 'Code map', 'Commands', 'GitHub', 'Everyday', 'Helpers']);
/** Tools that look beyond the open workspace. */
const REMOTE_NOT = new Set(['list_workspaces']);
type Deps = { store: Store; guards?: Guards; allowedFor?: (userId: string, tool: ToolDef) => boolean; askTimeoutMs?: number };

export class Tools extends EventEmitter {
  private d: Deps;
  private defs = new Map<string, ToolDef>();
  private waiting = new Map<string, Approval & { done: (ok: boolean) => void; trustKey: string | null }>();
  private yes = new Map<string, number>();       // answers for which the owner said yes to every file change
  private reads = new Set<string>();             // answers for which the owner let a model on another PC read the open workspace
  private away = new Set<string>();            // answers in which a question was not answered in time
  private wary = new Set<string>();              // answers that have read words of strangers (email): what goes out or runs is asked about
  private noes = new Map<string, Set<string>>(); // what was asked during an answer and got no yes: it is not asked again in the same answer
  constructor(d: Deps) { super(); this.d = d; }

  /** The owner can turn kinds of things off in a chat room: true when this tool is one of them there. */
  barred: ((tool: string, space: string) => boolean) | null = null;

  register(def: ToolDef) {
    if (!NAME.test(def.name)) throw new Error(`"${def.name}" is not a usable tool name`);
    if (!def.title || !def.description || def.parameters?.type !== 'object') throw new Error(`The tool ${def.name} is not fully described`);
    this.defs.set(def.name, def);
    this.emit('change');
  }
  unregister(name: string) { if (this.defs.delete(name)) this.emit('change'); }
  get(name: string) { return this.defs.get(name); }

  // ---------- the owner's choices

  enabled(): boolean { return this.d.store.getSetting('tools.enabled', true) === true; }
  setEnabled(v: unknown) { if (typeof v !== 'boolean') throw new ToolError(400, 'Yes or no is needed'); this.d.store.setSetting('tools.enabled', v); this.emit('change'); }
  policy(def: ToolDef): ToolPolicy {
    const set = this.d.store.getSetting<Record<string, ToolPolicy>>('tools.policy', {})[def.name];
    const p = set === 'ask' || set === 'allow' || set === 'off' ? set : def.usual ?? DEFAULT[def.risk];
    return def.alwaysAsk && p === 'allow' ? 'ask' : p;
  }
  setPolicy(name: string, p: unknown) {
    if (!this.defs.has(name)) throw new ToolError(404, 'There is no such tool');
    if (p !== 'ask' && p !== 'allow' && p !== 'off' && p !== 'default') throw new ToolError(400, 'Choose ask, allow or off');
    if (p === 'allow' && this.defs.get(name)!.alwaysAsk) throw new ToolError(400, 'This tool always asks first. It can be switched off, but not allowed without asking.');
    const all = { ...this.d.store.getSetting<Record<string, ToolPolicy>>('tools.policy', {}) };
    if (p === 'default') delete all[name]; else all[name] = p;
    this.d.store.setSetting('tools.policy', all);
    this.emit('change');
  }

  /** May this person's brain be offered this tool at all? */
  private offered(def: ToolDef, ctx: ToolCtx): boolean {
    if (!this.enabled() || this.policy(def) === 'off') return false;
    if (this.barred?.(def.name, ctx.space)) return false;
    if (!ctx.isOwner && (!def.everyone || this.d.allowedFor?.(ctx.userId, def) === false)) return false;
    if (this.strict(ctx) && (!REMOTE_GROUPS.has(def.group) || REMOTE_NOT.has(def.name) || (this.inWorkspace(def) && !ctx.workspaceId))) return false;
    try { return def.available ? def.available(ctx) : true; } catch { return false; }
  }
  private strict(ctx: ToolCtx) { return this.d.guards ? this.d.guards.strict(ctx) : !!ctx.remote; }
  private inWorkspace(def: ToolDef) { return Object.hasOwn(def.parameters.properties, 'workspace') || ['Files', 'Code map', 'Commands', 'GitHub'].includes(def.group); }
  /** Must the owner be asked about this use? Trusted commands are looked at separately, because only the exact command counts. */
  private mustAsk(def: ToolDef, ctx: ToolCtx, args: Record<string, any> = {}): boolean {
    const p = this.policy(def), g = this.d.guards;
    // A model on another PC: every change and every command is asked about, whatever was allowed for the owner's own models.
    // Looking is asked about as well, once for each answer: what it reads in the workspace is sent to that PC.
    if (this.strict(ctx)) return p === 'ask' || def.risk !== 'look' || (this.inWorkspace(def) && !(ctx.jobId && this.reads.has(ctx.jobId)));
    if (def.neverFree) return true;
    // An email may try to talk a model into sending something away. What the owner allowed for ordinary work does not count here; a lifted safeguard does.
    if ((def.lasts || (def.risk === 'outside' && !def.onlyLooks) || def.risk === 'run') && this.wary.has(ctx.root ?? ctx.jobId ?? '')) return !g?.lifted(def.alwaysAsk || def.risk === 'run' ? 'askRun' : 'ask', ctx);
    if (p !== 'ask') return false;
    // The owner lets their own models work freely in this workspace, or already said yes to this. Anything unclear is asked about.
    if (def.free && g?.mayBeFree(ctx)) { try { if (def.free(args, ctx)) return false; } catch { /* asked about */ } }
    return !g?.lifted(def.alwaysAsk || def.risk === 'run' ? 'askRun' : 'ask', ctx);
  }
  /** What a brain is told about a tool. A model on another PC works in the open workspace only, so it is not told it could name one. */
  describe(def: ToolDef, ctx: ToolCtx): ToolDef {
    if (!this.strict(ctx) || !Object.hasOwn(def.parameters.properties, 'workspace')) return def;
    const { workspace, ...properties } = def.parameters.properties;
    return { ...def, parameters: { ...def.parameters, properties } };
  }
  /** The tools a brain may be told about for this request. `only` narrows the list to named tools or groups. */
  offer(ctx: ToolCtx, only?: string[]): ToolDef[] {
    const want = only?.length ? new Set(only.map(s => s.toLowerCase())) : null;
    return [...this.defs.values()].filter(d => this.offered(d, ctx) && (!want || want.has(d.name) || want.has(d.group.toLowerCase()))).slice(0, 64);
  }
  /** For screens: every tool, with the owner's choice for it. */
  list() {
    return { enabled: this.enabled(), tools: [...this.defs.values()].map(d => ({ name: d.name, title: d.title, group: d.group, risk: d.risk, everyone: !!d.everyone, alwaysAsk: !!d.alwaysAsk, description: d.description, policy: this.policy(d), usual: d.usual ?? DEFAULT[d.risk] })),
      waiting: this.approvals(), trusted: this.trusted() };
  }

  // ---------- exact things the owner said need no question any more

  /** One exact use of a tool the owner trusts. Only a fingerprint of it is compared; the words are what the owner was shown. */
  private trustedList(): { id: string; tool: string; print: string; words: string; at: number }[] { const v = this.d.store.getSetting<any[]>('tools.trusted', []); return Array.isArray(v) ? v : []; }
  private print(tool: string, key: string) { return crypto.createHash('sha256').update(tool + '\0' + key).digest('hex'); }
  trusted() { return this.trustedList().filter(t => this.defs.has(t.tool)).map(({ print, ...t }) => ({ ...t, title: this.defs.get(t.tool)!.title })); }
  private trust(tool: string, key: string, words: string) {
    const list = this.trustedList(); const print = this.print(tool, key);
    if (list.some(t => t.print === print)) return;
    if (list.length >= 200) throw new ToolError(409, 'That is a lot of things allowed without asking. Remove some on the Tools screen first.');
    this.d.store.setSetting('tools.trusted', [...list, { id: crypto.randomBytes(6).toString('hex'), tool, print, words: words.slice(0, 400), at: Date.now() }]);
  }
  untrust(id: string) {
    const list = this.trustedList();
    if (!list.some(t => t.id === id)) throw new ToolError(404, 'That is not on the list');
    this.d.store.setSetting('tools.trusted', list.filter(t => t.id !== id)); this.emit('change');
  }

  // ---------- asking the owner

  /** An answer has ended: a yes that was for that answer only ends with it. */
  jobEnded(id: string) { this.emit('job ended', id); this.yes.delete(id); this.reads.delete(id); this.noes.delete(id); this.away.delete(id); this.wary.delete(id); }
  approvals(): Approval[] { return [...this.waiting.values()].map(({ done, trustKey, ...a }) => a); }
  /** The owner's answer. `always` remembers "allow" for this tool from now on. */
  answer(id: string, allow: unknown, always?: unknown, trust?: unknown, job?: unknown): boolean {
    const w = this.waiting.get(id);
    if (!w) return false;
    if (allow === true && job === true && w.canJob && w.jobId) {
      const answer = w.root ?? w.jobId;
      this.yes.set(answer, Date.now());
      // Questions of the same answer that are already waiting are covered by it too.
      for (const o of [...this.waiting.values()]) if (o !== w && o.canJob && (o.root ?? o.jobId) === answer) o.done(true);
    }
    // A yes to a model on another PC that wants to look covers its looking for the rest of this one answer, and nothing else.
    if (allow === true && w.reads && w.jobId) {
      this.reads.add(w.jobId);
      for (const o of [...this.waiting.values()]) if (o !== w && o.reads && o.jobId === w.jobId) o.done(true);
    }
    // What a model on another PC asks is never remembered beyond this answer.
    if (w.remote) { w.done(allow === true); return true; }
    // "Do not ask again for exactly this": only this one thing, word for word, and only where the tool offers it.
    if (allow === true && trust === true && w.trustKey) this.trust(w.tool, w.trustKey, w.summary);
    if (allow === true && always === true && !this.defs.get(w.tool)?.alwaysAsk) this.setPolicy(w.tool, 'allow');
    w.done(allow === true);
    return true;
  }
  private ask(def: ToolDef, summary: string, ctx: ToolCtx, trustKey: string | null = null, detail?: string, warn?: string, wait = 1): Promise<boolean | 'nobody'> {
    return new Promise(resolve => {
      const id = crypto.randomBytes(8).toString('hex');
      const finish = (ok: boolean | 'nobody') => { if (!this.waiting.delete(id)) return; clearTimeout(timer); ctx.signal.removeEventListener('abort', onAbort); this.emit('change'); resolve(ok); };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish('nobody'), (this.d.askTimeoutMs ?? 5 * 60_000) * wait);
      ctx.signal.addEventListener('abort', onAbort);
      this.waiting.set(id, { id, tool: def.name, title: def.title, group: def.group, risk: def.risk, summary, ...(detail ? { detail } : {}), ...(warn ? { warn } : {}), canTrust: !!trustKey, ...(ctx.remote ? { remote: ctx.remote } : {}), canJob: this.canJob(def, ctx), ...(this.readsAsk(def, ctx) ? { reads: true } : {}), userId: ctx.userId, jobId: ctx.jobId, ...(ctx.root ? { root: ctx.root } : {}), space: ctx.space, askedAt: Date.now(), done: finish, trustKey });
      this.emit('change');
      this.emit('ask', id);
    });
  }

  /**
   * "Yes to every file change in this answer" is offered for changes to files in the workspace, and for nothing else.
   * Never for a model on another PC: each of its changes is shown and asked about.
   */
  private canJob(def: ToolDef, ctx: ToolCtx) { return JOB_YES.has(def.name) && def.risk === 'change' && !def.alwaysAsk && !!ctx.jobId && !this.strict(ctx); }
  /** Is this the question whether a model on another PC may look into the open workspace during this answer? */
  private readsAsk(def: ToolDef, ctx: ToolCtx) { return this.strict(ctx) && def.risk === 'look' && this.inWorkspace(def) && !!ctx.jobId && this.policy(def) !== 'ask'; }

  // ---------- using a tool

  /** Runs one tool for a brain. Never throws: what went wrong is told to the brain in plain words, so it can tell the person. */
  async call(c: ToolCall, ctx: ToolCtx): Promise<{ ok: boolean; text: string }> {
    const began = Date.now(), out = await this.use(c, ctx), def = this.defs.get(c.name);
    // Atlas's own words say why. What a connector, a command or an own tool says is theirs, so it stays out of the log.
    const own = !def || ['Files', 'Code map', 'Everyday'].includes(def.group);
    aiLog(ctx.jobId ?? '--------', out.ok ? 'used a tool' : 'A TOOL DID NOT WORK', { tool: def ? def.name : 'unknown', ms: Date.now() - began, ...(out.ok ? { answerLetters: out.text.length } : { why: def ? own ? plainReason(out.why ?? out.text, c.args ?? {}, Object.keys(def.parameters.properties)) : 'not kept: these are not Atlas\'s own words' : 'there is no such tool here' }) });
    return out;
  }
  /** Would the owner be asked first? Also true when it may not be used at all. */
  wouldAsk(name: string, ctx: ToolCtx): boolean { const def = this.defs.get(name); return !def || !this.offered(def, ctx) || this.mustAsk(def, ctx); }
  /** The same for exactly this use of it: what the owner allowed for the whole answer, or for this very command, counts too. */
  wouldAskFor(name: string, args: Record<string, any>, ctx: ToolCtx): boolean {
    const def = this.defs.get(name); if (!def || !this.offered(def, ctx)) return true;
    if (!this.mustAsk(def, ctx, args) || (ctx.jobId && this.yes.has(ctx.root ?? ctx.jobId) && this.canJob(def, ctx))) return false;
    try { const key = this.strict(ctx) ? null : def.trustKey?.(args, ctx) ?? null; return key === null || !this.trustedList().some(t => t.print === this.print(def.name, key)); } catch { return true; }
  }
  private async use(c: ToolCall, ctx: ToolCtx): Promise<{ ok: boolean; text: string; why?: string }> {
    const def = this.defs.get(c.name);
    if (!def || !this.offered(def, ctx)) return { ok: false, text: `There is no tool called "${String(c.name).slice(0, 60)}" available here.` };
    const args = c.args && typeof c.args === 'object' && !Array.isArray(c.args) ? { ...c.args } : {};
    // A model on another PC works in the open workspace, whatever it names.
    if (this.strict(ctx) && Object.hasOwn(def.parameters.properties, 'workspace')) args.workspace = ctx.workspaceId;
    for (const need of def.parameters.required ?? []) if (args[need] === undefined || args[need] === null) return { ok: false, text: `The tool ${def.name} needs "${need}".` };
    for (const [k, v] of Object.entries(args)) {
      const want = def.parameters.properties[k]?.type;
      if (!Object.hasOwn(def.parameters.properties, k)) return { ok: false, text: `The tool ${def.name} has no setting called "${k}".` };
      const is = Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v;
      if (want && want !== is && !(want === 'number' && is === 'integer')) return { ok: false, text: `For the tool ${def.name}, "${k}" must be ${want === 'string' ? 'text' : `a ${want}`}.` };
    }
    if (ctx.mayChange && def.risk === 'change' && !ctx.mayChange.includes(plainPath(args.path))) return { ok: false, text: `You may only change these files: ${ctx.mayChange.join(', ')}. Another helper may be working on the others. Say in your report what else should change.` };
    let summary = def.title;
    try { if (def.summary) { summary = visible(def.summary(args, ctx)); if (summary.length > 1200) summary = summary.slice(0, 1200) + ' ... and more that does not fit here.'; } } catch { /* the title will do */ }
    // A tool without words of its own: show what it was handed, in plain form, and say so when not all of it fits.
    if (!def.summary) {
      const parts = Object.entries(args ?? {}).map(([k, v]) => visible(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`));
      const all = parts.join(', ');
      if (all) summary = `${def.title}. ${all.length > 300 ? all.slice(0, 300) + ' ... and more that does not fit here.' : all}`;
    }
    // People other than the owner cannot approve anything: a tool that would need asking is not run for them.
    let own = false;
    try { own = !this.strict(ctx) && def.noAsk?.(args, ctx) === true; } catch { /* then it is asked about */ }
    if (!own && this.mustAsk(def, ctx, args) && !(ctx.jobId && this.yes.has(ctx.root ?? ctx.jobId) && this.canJob(def, ctx))) {
      if (!ctx.isOwner) return { ok: false, text: 'That needs the owner\'s approval, so it was not done.' };
      if (ctx.signal.aborted) return { ok: false, text: 'Stopped.' };
      let key: string | null = null;
      try { key = this.strict(ctx) ? null : def.trustKey?.(args, ctx) ?? null; } catch { key = null; }
      const known = key !== null && this.trustedList().some(t => t.print === this.print(def.name, key!));
      let detail: string | undefined;
      try { { const all = def.detail?.(args, ctx); detail = all === undefined ? undefined : visible(all, false); if (detail && detail.length > MOST_DETAIL) detail = `[This is too long to show in full: ${(detail.length - MOST_DETAIL).toLocaleString('en-US')} characters at the end are not shown.]\n\n${detail.slice(0, MOST_DETAIL)}`; } } catch { detail = undefined; }
      let warn: string | undefined;
      try { warn = visible(def.warn?.(args, ctx) ?? '').slice(0, 600) || undefined; } catch { warn = undefined; }
      // The same question twice in one answer would only make the owner say no twice, or the model wait twice.
      const answer = ctx.root ?? ctx.jobId, same = this.print(def.name, JSON.stringify(args));
      if (!known && answer && this.noes.get(answer)?.has(same)) return { ok: false, text: 'The owner was already asked exactly this during this answer and did not say yes, so it was not done and they are not asked again. Go on without it, and say in your answer what was left out.' };
      // Nobody answered a question of this answer: the next ones wait a fifth as long, until one is answered.
      const said = known || await this.ask(def, summary, ctx, key, detail, warn, answer && this.away.has(answer) ? 0.2 : 1);
      if (answer) { if (said === 'nobody') this.away.add(answer); else if (!known) this.away.delete(answer); }
      if (said !== true) {
        if (ctx.signal.aborted) return { ok: false, text: 'Stopped.' };
        if (answer) this.noes.set(answer, (this.noes.get(answer) ?? new Set()).add(same));
        return { ok: false, text: said === 'nobody' ? 'Nobody was there to say yes or no, so it was not done. Do the work with what you have, and say in your answer what was left out.' : 'The owner did not approve that, so it was not done.' };
      }
    }
    const started = Date.now();
    try {
      if (def.theirs && (ctx.root ?? ctx.jobId)) this.wary.add((ctx.root ?? ctx.jobId)!);
      const out = await def.run(args, ctx);
      const text = typeof out === 'string' ? out : JSON.stringify(out);
      const pic = /^picture-job: ([\w-]{1,64})$/m.exec(text)?.[1];
      this.record(def, ctx, true, Date.now() - started, pic ? { pictureJobId: pic } : {});
      return { ok: true, text: text.length > MAX_RESULT ? text.slice(0, MAX_RESULT) + '\n[The rest was left out because it is too long.]' : text };
    } catch (e) {
      this.record(def, ctx, false, Date.now() - started, { reason: String((e as Error).message ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 300) });
      // forModel: more for the model's eyes, such as the lines of a file. It is not part of the reason that is logged and shown.
      const why = `That did not work: ${String((e as Error).message ?? e).slice(0, 500)}`, more = (e as any).forModel;
      return { ok: false, text: typeof more === 'string' ? `${why}\n${more.slice(0, 2500)}` : why, why };
    }
  }
  /** Counts only: which tool, for whom, whether it worked. Never what was asked or answered. */
  /** more: told to the owner's screens at that moment and not kept: why it did not work, and a picture it started. */
  private record(def: ToolDef, ctx: ToolCtx, ok: boolean, ms: number, more: { reason?: string; pictureJobId?: string } = {}) {
    try { this.d.store.run('INSERT INTO tool_use (at, tool, user_id, space, ok, ms) VALUES (?,?,?,?,?,?)', Date.now(), def.name, ctx.userId, ctx.space.slice(0, 80), ok ? 1 : 0, Math.round(ms)); } catch { /* the record is not worth failing for */ }
    this.emit('used', { tool: def.name, title: def.title, userId: ctx.userId, jobId: ctx.jobId, ...(ctx.root ? { root: ctx.root } : {}), space: ctx.space, ok, ...more });
  }
  recent(limit = 50) { return this.d.store.all<any>('SELECT at, tool, user_id AS userId, space, ok, ms FROM tool_use ORDER BY at DESC LIMIT ?', Math.max(1, Math.min(500, limit))); }
  /** Refuses everything still waiting: used when Atlas closes. */
  close() { for (const w of [...this.waiting.values()]) w.done(false); }
}
