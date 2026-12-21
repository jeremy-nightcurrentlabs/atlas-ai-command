// The one place that decides whether a brain may use a tool, asks the owner when needed,
// runs it, and records that it was used.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Store } from '../store.ts';
import type { ToolCall, ToolCtx, ToolDef, ToolPolicy, ToolRisk } from './types.ts';

class ToolError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

export type Approval = { id: string; tool: string; title: string; group: string; risk: ToolRisk; summary: string; detail?: string; canTrust?: boolean; userId: string; jobId?: string; space: string; askedAt: number };
const NAME = /^[a-z][a-z0-9_]{1,47}$/;
const MAX_RESULT = 60_000;                   // characters of a tool's answer handed back to the brain
const DEFAULT: Record<ToolRisk, ToolPolicy> = { look: 'allow', change: 'ask', outside: 'ask', run: 'ask' };

type Deps = { store: Store; allowedFor?: (userId: string, tool: ToolDef) => boolean; askTimeoutMs?: number };

export class Tools extends EventEmitter {
  private d: Deps;
  private defs = new Map<string, ToolDef>();
  private waiting = new Map<string, Approval & { done: (ok: boolean) => void; trustKey: string | null }>();
  constructor(d: Deps) { super(); this.d = d; }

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
    if (!ctx.isOwner && (!def.everyone || this.d.allowedFor?.(ctx.userId, def) === false)) return false;
    try { return def.available ? def.available(ctx) : true; } catch { return false; }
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

  approvals(): Approval[] { return [...this.waiting.values()].map(({ done, trustKey, ...a }) => a); }
  /** The owner's answer. `always` remembers "allow" for this tool from now on. */
  answer(id: string, allow: unknown, always?: unknown, trust?: unknown): boolean {
    const w = this.waiting.get(id);
    if (!w) return false;
    // "Do not ask again for exactly this": only this one thing, word for word, and only where the tool offers it.
    if (allow === true && trust === true && w.trustKey) this.trust(w.tool, w.trustKey, w.summary);
    if (allow === true && always === true && !this.defs.get(w.tool)?.alwaysAsk) this.setPolicy(w.tool, 'allow');
    w.done(allow === true);
    return true;
  }
  private ask(def: ToolDef, summary: string, ctx: ToolCtx, trustKey: string | null = null, detail?: string): Promise<boolean> {
    return new Promise(resolve => {
      const id = crypto.randomBytes(8).toString('hex');
      const finish = (ok: boolean) => { if (!this.waiting.delete(id)) return; clearTimeout(timer); ctx.signal.removeEventListener('abort', onAbort); this.emit('change'); resolve(ok); };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish(false), this.d.askTimeoutMs ?? 5 * 60_000);
      ctx.signal.addEventListener('abort', onAbort);
      this.waiting.set(id, { id, tool: def.name, title: def.title, group: def.group, risk: def.risk, summary, ...(detail ? { detail } : {}), canTrust: !!trustKey, userId: ctx.userId, jobId: ctx.jobId, space: ctx.space, askedAt: Date.now(), done: finish, trustKey });
      this.emit('change');
      this.emit('ask', id);
    });
  }

  // ---------- using a tool

  /** Runs one tool for a brain. Never throws: what went wrong is told to the brain in plain words, so it can tell the person. */
  async call(c: ToolCall, ctx: ToolCtx): Promise<{ ok: boolean; text: string }> {
    const def = this.defs.get(c.name);
    if (!def || !this.offered(def, ctx)) return { ok: false, text: `There is no tool called "${String(c.name).slice(0, 60)}" available here.` };
    const args = c.args && typeof c.args === 'object' && !Array.isArray(c.args) ? c.args : {};
    for (const need of def.parameters.required ?? []) if (args[need] === undefined || args[need] === null) return { ok: false, text: `The tool ${def.name} needs "${need}".` };
    for (const [k, v] of Object.entries(args)) {
      const want = def.parameters.properties[k]?.type;
      if (!Object.hasOwn(def.parameters.properties, k)) return { ok: false, text: `The tool ${def.name} has no setting called "${k}".` };
      const is = Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v;
      if (want && want !== is && !(want === 'number' && is === 'integer')) return { ok: false, text: `For the tool ${def.name}, "${k}" must be ${want === 'string' ? 'text' : `a ${want}`}.` };
    }
    let summary = def.title;
    try { if (def.summary) summary = def.summary(args, ctx).slice(0, 400); } catch { /* the title will do */ }
    // A tool without words of its own: show what it was handed, in plain form, and say so when not all of it fits.
    if (!def.summary) {
      const parts = Object.entries(args ?? {}).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' '));
      const all = parts.join(', ');
      if (all) summary = `${def.title}. ${all.length > 300 ? all.slice(0, 300) + ' ... and more that does not fit here.' : all}`;
    }
    // People other than the owner cannot approve anything: a tool that would need asking is not run for them.
    if (this.policy(def) === 'ask') {
      if (!ctx.isOwner) return { ok: false, text: 'That needs the owner\'s approval, so it was not done.' };
      if (ctx.signal.aborted) return { ok: false, text: 'Stopped.' };
      let key: string | null = null;
      try { key = def.trustKey?.(args, ctx) ?? null; } catch { key = null; }
      const known = key !== null && this.trustedList().some(t => t.print === this.print(def.name, key!));
      let detail: string | undefined;
      try { detail = def.detail?.(args, ctx).replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 6000); } catch { detail = undefined; }
      if (!known && !await this.ask(def, summary, ctx, key, detail)) return { ok: false, text: ctx.signal.aborted ? 'Stopped.' : 'The owner did not approve that, so it was not done.' };
    }
    const started = Date.now();
    try {
      const out = await def.run(args, ctx);
      const text = typeof out === 'string' ? out : JSON.stringify(out);
      const pic = /^picture-job: ([\w-]{1,64})$/m.exec(text)?.[1];
      this.record(def, ctx, true, Date.now() - started, pic ? { pictureJobId: pic } : {});
      return { ok: true, text: text.length > MAX_RESULT ? text.slice(0, MAX_RESULT) + '\n[The rest was left out because it is too long.]' : text };
    } catch (e) {
      this.record(def, ctx, false, Date.now() - started, { reason: String((e as Error).message ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 300) });
      return { ok: false, text: `That did not work: ${String((e as Error).message ?? e).slice(0, 500)}` };
    }
  }
  /** Counts only: which tool, for whom, whether it worked. Never what was asked or answered. */
  /** more: told to the owner's screens at that moment and not kept: why it did not work, and a picture it started. */
  private record(def: ToolDef, ctx: ToolCtx, ok: boolean, ms: number, more: { reason?: string; pictureJobId?: string } = {}) {
    try { this.d.store.run('INSERT INTO tool_use (at, tool, user_id, space, ok, ms) VALUES (?,?,?,?,?,?)', Date.now(), def.name, ctx.userId, ctx.space.slice(0, 80), ok ? 1 : 0, Math.round(ms)); } catch { /* the record is not worth failing for */ }
    this.emit('used', { tool: def.name, title: def.title, userId: ctx.userId, jobId: ctx.jobId, space: ctx.space, ok, ...more });
  }
  recent(limit = 50) { return this.d.store.all<any>('SELECT at, tool, user_id AS userId, space, ok, ms FROM tool_use ORDER BY at DESC LIMIT ?', Math.max(1, Math.min(500, limit))); }
  /** Refuses everything still waiting: used when Atlas closes. */
  close() { for (const w of [...this.waiting.values()]) w.done(false); }
}
