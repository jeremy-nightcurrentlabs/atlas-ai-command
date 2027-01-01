// The one place that decides whether a brain may use a tool, asks the owner when needed,
// runs it, and records that it was used.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Store } from '../store.ts';
import { aiLog, plainReason } from '../log.ts';
import { SCREENS, type Guards } from '../guards.ts';
import { FILES, SessionYes, printOfTool, type Kind, type Place, type Rights } from './session.ts';
import { AFTER_OUTSIDE, everyCommand, everyFile, everyUse, everywhere, exactCommand } from './covers.ts';
import type { ToolCall, ToolCtx, ToolDef, ToolPolicy, ToolRisk } from './types.ts';

class ToolError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

/** How long a yes may last, beyond this once. what: a full sentence saying exactly what it would cover. */
export type Scope = { id: 'session' | 'always'; what: string };
/** answer: the answer the question belongs to. scopes: the longer yeses that are possible for it, if any. */
export type Approval = { id: string; answer?: string; scopes: Scope[]; tool: string; title: string; group: string; risk: ToolRisk; summary: string; detail?: string; canTrust?: boolean; remote?: string; canJob?: boolean; reads?: boolean; warn?: string; yes?: string; userId: string; jobId?: string; root?: string; space: string; askedAt: number; until: number };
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
const JOB_YES = new Set(['write_file', 'edit_file', 'make_folder', 'make_pictures']);
/** What a model on another PC may be offered at all: work in the open workspace, and a few harmless helpers. */
const REMOTE_GROUPS = new Set(['Files', 'Code map', 'Commands', 'GitHub', 'Everyday', 'Helpers']);
/** Tools that look beyond the open workspace. */
const REMOTE_NOT = new Set(['list_workspaces']);
/** Where the owner's own work comes from: this PC's screens and the owner's phones. A yes for the session counts for nothing else. */
const OWNER_SPACES = new Set([...SCREENS, 'phone']);
/** Tools whose words come from somewhere else. What they call a workspace is not one of Atlas's. */
const FOREIGN = new Set(['Connectors', 'Your own tools']);
/** A name inside a sentence for the owner: nothing hides in it, and it cannot end the quotation marks early. */
const quoted = (s: string) => `"${visible(s).replace(/["\u201C\u201D\u201E\u201F\uFF02]/g, '\'').slice(0, 120)}"`;
type Deps = { store: Store; guards?: Guards;
  /** The workspace a request means, found as the tools find it. Throws when there is none. */
  place?: (named: unknown, ctx: ToolCtx) => Place;
  /** A workspace as it is now, or null. */
  workspace?: (id: string) => Place | null;
  /** The rights a command of this request gets there. */
  rights?: (workspaceId: string, ctx: ToolCtx) => Rights; allowedFor?: (userId: string, tool: ToolDef) => boolean; askTimeoutMs?: number };

export class Tools extends EventEmitter {
  private d: Deps;
  private defs = new Map<string, ToolDef>();
  private waiting = new Map<string, Omit<Approval, 'scopes'> & { done: (ok: boolean) => void; trustKey: string | null; def: ToolDef; ctx: ToolCtx; args: Record<string, any>; first: Kind | null }>();
  private session: SessionYes;                   // what the owner allowed until Atlas closes
  private yes = new Map<string, number>();       // answers for which the owner said yes to every file change
  private reads = new Set<string>();             // answers for which the owner let a model on another PC read the open workspace
  private away = new Set<string>();            // answers in which a question was not answered in time
  private given = new Set<string>();             // answers whose request came with a file, a photo or the like
  private wary = new Set<string>();              // answers that have read words of strangers (email): what goes out or runs is asked about
  private outside = new Set<string>();           // answers that have read words from outside, such as a web page: a yes for the session does not count for commands
  private noes = new Map<string, Set<string>>(); // what was asked during an answer and got no yes: it is not asked again in the same answer
  constructor(d: Deps) { super(); this.d = d; this.session = new SessionYes(id => this.d.workspace?.(id) ?? null, k => this.covered(k)); }

  /** The owner can turn kinds of things off in a chat room: true when this tool is one of them there. */
  barred: ((tool: string, space: string) => boolean) | null = null;

  /** true: this answer works with nobody watching and has read a page in the owner's browser (parts/browser-control.ts). It may look on; everything else is asked about, whatever was allowed before. */
  alone: ((ctx: ToolCtx) => boolean) | null = null;
  private mayLookOnly(def: ToolDef, ctx: ToolCtx) { return def.risk !== 'look' && this.alone?.(ctx) === true; }

  register(def: ToolDef) {
    if (!NAME.test(def.name)) throw new Error(`"${def.name}" is not a usable tool name`);
    if (!def.title || !def.description || def.parameters?.type !== 'object') throw new Error(`The tool ${def.name} is not fully described`);
    this.defs.set(def.name, def);
    this.emit('change');
  }
  unregister(name: string) { if (this.defs.delete(name)) this.emit('change'); }
  get(name: string) { return this.defs.get(name); }
  /** A new tool takes this name. Nothing the owner chose for the one that had it before counts for it. */
  forget(name: string) {
    const { [name]: had, ...rest } = this.d.store.getSetting<Record<string, ToolPolicy>>('tools.policy', {});
    if (had) this.d.store.setSetting('tools.policy', rest);
    this.endSession(g => g.kind === name, 'another tool has that name now');
  }

  // ---------- the owner's choices

  enabled(): boolean { return this.d.store.getSetting('tools.enabled', true) === true; }
  setEnabled(v: unknown) { if (typeof v !== 'boolean') throw new ToolError(400, 'Yes or no is needed'); this.d.store.setSetting('tools.enabled', v); if (!v) this.endSession(() => true, 'tools were switched off'); this.emit('change'); }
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
    const def = this.defs.get(name)!, words = { ask: 'asks every time', allow: 'is allowed without asking', off: 'is off', default: 'is as it was in the beginning' }[p];
    this.d.store.logChange('owner', `The tool ${quoted(def.title)} ${words}`, null, null);
    // An owner who wants to be asked is asked, also where they had said yes for this session.
    if (p !== 'allow') this.endSession(g => g.kind === this.kindOf(def), '');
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
    if (this.mayLookOnly(def, ctx)) return true;
    // A model on another PC: every change and every command is asked about, whatever was allowed for the owner's own models.
    // Looking is asked about as well, once for each answer: what it reads in the workspace is sent to that PC.
    if (this.strict(ctx)) return p === 'ask' || def.risk !== 'look' || (this.inWorkspace(def) && !(ctx.jobId && this.reads.has(ctx.jobId)));
    if (def.neverFree || this.each(def, ctx, args)) return true;
    // An email may try to talk a model into sending something away. What the owner allowed for ordinary work does not count here; a lifted safeguard does.
    if (this.heedful(def, ctx)) return !g?.lifted(def.alwaysAsk || def.risk === 'run' ? 'askRun' : 'ask', ctx);
    if (p !== 'ask') return false;
    // The owner lets their own models work freely in this workspace, or already said yes to this. Anything unclear is asked about.
    if (def.free && g?.mayBeFree(ctx)) { try { if (def.free(args, ctx)) return false; } catch { /* asked about */ } }
    // "Yes, for this session" covers this kind of thing in this place.
    { const k = this.sessionKind(def, ctx, args); if (k && this.session.covers(k)) return false; }
    return !g?.lifted(def.alwaysAsk || def.risk === 'run' ? 'askRun' : 'ask', ctx);
  }
  /** Has this answer read words of strangers, and is this something that goes out, runs or lasts? */
  private heedful(def: ToolDef, ctx: ToolCtx) { return (!!def.lasts || (def.risk === 'outside' && !def.onlyLooks) || def.risk === 'run') && (this.wary.has(ctx.root ?? ctx.jobId ?? '') || (!!def.heeds && this.outside.has(ctx.root ?? ctx.jobId ?? ''))); }
  /** Is this one use asked about every time? What cannot be told is asked about. */
  private each(def: ToolDef, ctx: ToolCtx, args: Record<string, any>): boolean { try { return def.each?.(args, ctx) === true; } catch { return true; } }

  /** Words of strangers came with the request itself, so its answer is treated as if a tool had read them. given: false when an earlier answer of the conversation had read them. */
  heard(answer: string, given = true) { this.wary.add(answer); this.outside.add(answer); if (given) this.given.add(answer); }
  /** What this answer counts as having read. */
  marks(ctx: ToolCtx): { wary: boolean; outside: boolean } { const id = ctx.root ?? ctx.jobId ?? ''; return { wary: this.wary.has(id), outside: this.outside.has(id) }; }
  /** What an earlier answer of the conversation read goes along, so this one counts as having read the same. */
  carry(answer: string, m: { wary: boolean; outside: boolean }) { if (m.wary) this.wary.add(answer); if (m.outside) this.outside.add(answer); }
  /** Did words of strangers come with the request itself, such as a file? For tools with questions of their own. */
  wasGiven(answer: string): boolean { return this.given.has(answer); }
  /** Has this answer read words from outside? For the warning beside a question. */
  hasHeard(ctx: ToolCtx): boolean { const id = ctx.root ?? ctx.jobId ?? ''; return this.wary.has(id) || this.outside.has(id); }
  /** Has this answer read words from outside, and is this a command? Then what the owner said for the session does not count. */
  private misled(def: ToolDef, ctx: ToolCtx) { return def.risk === 'run' && this.outside.has(ctx.root ?? ctx.jobId ?? ''); }

  // ---------- "yes, for this session"

  private kindOf(def: ToolDef) { return JOB_YES.has(def.name) && def.group === 'Files' && def.risk === 'change' ? FILES : def.name; }
  /** The workspace this use is really about, whatever the request itself is about. null: none. Throws when it cannot be told. */
  private placeOf(def: ToolDef, ctx: ToolCtx, args: Record<string, any>): Place | null {
    if (FOREIGN.has(def.group)) return null;
    const names = Object.hasOwn(def.parameters.properties, 'workspace');
    if (!names && !(this.inWorkspace(def) && ctx.workspaceId)) return null;
    if (!this.d.place) throw new Error('not known');
    return this.d.place(names ? args.workspace : undefined, ctx);
  }
  /**
   * What a yes for the session would cover for this use, or null when there can be none: only what the owner asks on this
   * PC's screens or their phone, now, by their own models, and never what must be looked at each time.
   */
  private sessionKind(def: ToolDef, ctx: ToolCtx, args: Record<string, any>): Kind | null { return this.misled(def, ctx) ? null : this.kindHere(def, ctx, args); }
  private kindHere(def: ToolDef, ctx: ToolCtx, args: Record<string, any>): Kind | null {
    if (!ctx.isOwner || ctx.remote || this.strict(ctx) || ctx.later || !OWNER_SPACES.has(ctx.space)) return null;
    if (def.neverFree || this.each(def, ctx, args) || this.heedful(def, ctx)) return null;
    // It brings in words of strangers and goes out as well: from the second use on it would be asked about anyway.
    if (def.theirs && def.risk === 'outside' && !def.onlyLooks) return null;
    // What it leaves is carried out later, with nobody there, and outlasts the session: the owner reads each one.
    if (def.alwaysAsk && def.lasts) return null;
    let place: Place | null, rights: Rights | null = null;
    try { place = this.placeOf(def, ctx, args); if (place && def.risk === 'run') rights = this.d.rights?.(place.id, ctx) ?? 'refused'; } catch { return null; }
    // In a whole drive or a system folder Atlas always asks.
    if (place?.wide || rights === 'refused') return null;
    const kind = this.kindOf(def);
    return { kind, title: kind === FILES ? 'Write files' : def.title, risk: def.risk, place, rights, print: kind === FILES ? FILES : printOfTool(def) };
  }
  /** What such a yes covers, in words. */
  private covered(k: Kind): string {
    const w = k.place ? quoted(k.place.name) : '';
    return k.kind === FILES ? everyFile(w) : k.kind === 'run_command' ? everyCommand(w, k.rights === 'full') : everyUse(quoted(k.title), w, k.risk);
  }
  /** Which longer yeses are possible for a question, as things are at this moment. */
  private scopesOf(w: { def: ToolDef; ctx: ToolCtx; args: Record<string, any>; trustKey: string | null; tool: string; first: Kind | null }): Scope[] {
    const def = this.defs.get(w.tool), { ctx, args } = w;
    if (!def || printOfTool(def) !== printOfTool(w.def) || !ctx.isOwner || ctx.remote || this.strict(ctx)) return [];
    const out: Scope[] = [], k = this.policy(def) === 'ask' ? this.sessionKind(def, ctx, args) : null, was = w.first;
    // What the owner reads is what they say yes to: not when the name means another folder by now, or commands get other rights.
    if (k && was && k.place?.id === was.place?.id && k.place?.path === was.place?.path && k.rights === was.rights) out.push({ id: 'session', what: this.covered(k) });
    if (def.neverFree || this.each(def, ctx, args) || this.heedful(def, ctx) || this.mayLookOnly(def, ctx)) return out;
    if (!def.alwaysAsk && def.risk !== 'run') {
      out.push({ id: 'always', what: this.everywhere(def) });
    } else if (w.trustKey) out.push({ id: 'always', what: this.exactly(def, ctx, args) });
    return out;
  }
  private everywhere(def: ToolDef) { return everywhere(quoted(def.title), def.risk, !!def.everyone); }
  private exactly(def: ToolDef, ctx: ToolCtx, args: Record<string, any>) {
    let w = ''; try { const p = this.placeOf(def, ctx, args); if (p) w = quoted(p.name); } catch { /* without a name */ }
    return exactCommand(w);
  }
  /** What is allowed for this session. */
  allowedNow() { return this.session.view(); }
  /** Takes one of them back. */
  takeBack(id: string) { if (!this.endSession(g => g.id === id, '')) throw new ToolError(404, 'That is not on the list'); }
  /** Ends every yes for the session that fits. why: said in the record. Answers how many there were. */
  endSession(which: Parameters<SessionYes['end']>[0], why: string): number {
    const gone = this.session.end(which);
    for (const what of gone) this.d.store.logChange('owner', `No longer allowed for this session${why && ` (${why})`}: ${what}`, null, null);
    if (gone.length) this.emit('change');
    return gone.length;
  }
  /** A workspace was changed or removed. */
  workspacesChanged() { if (this.session.check()) this.emit('change'); }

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
    return { enabled: this.enabled(), tools: [...this.defs.values()].map(d => ({ name: d.name, title: d.title, group: d.group, risk: d.risk, everyone: !!d.everyone, alwaysAsk: !!d.alwaysAsk, ...(d.neverFree ? { neverFree: true } : {}), description: d.description, policy: this.policy(d), usual: d.usual ?? DEFAULT[d.risk] })),
      waiting: this.approvals(), trusted: this.trusted(), session: this.allowedNow() };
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
  /** Tools the owner chose to allow without asking. */
  allowedTools(): { name: string; title: string; what: string }[] {
    const set = this.d.store.getSetting<Record<string, ToolPolicy>>('tools.policy', {});
    return [...this.defs.values()].filter(d => Object.hasOwn(set, d.name) && set[d.name] === 'allow' && this.policy(d) === 'allow').map(d => ({ name: d.name, title: d.title, what: this.everywhere(d) }));
  }
  untrust(id: string) {
    const list = this.trustedList();
    if (!list.some(t => t.id === id)) throw new ToolError(404, 'That is not on the list');
    this.d.store.setSetting('tools.trusted', list.filter(t => t.id !== id));
    this.d.store.logChange('owner', 'A command that was allowed without asking is asked about again', null, null); this.emit('change');
  }

  // ---------- asking the owner

  /** An answer has ended: a yes that was for that answer only ends with it. */
  /** The person started this anew: what they gave no yes to may be asked again. */
  askAgain(id: string) { this.noes.delete(id); }
  jobEnded(id: string) { this.emit('job ended', id); this.yes.delete(id); this.reads.delete(id); this.noes.delete(id); this.away.delete(id); this.wary.delete(id); this.outside.delete(id); this.given.delete(id); }
  approvals(): Approval[] { return [...this.waiting.values()].map(w => { const { done, trustKey, def, ctx, args, first, ...a } = w; return { ...a, scopes: this.scopesOf(w) }; }); }
  /**
   * The owner's answer. `always` remembers "allow" for this tool from now on. `more.scope`: one of the longer yeses the question
   * offers. One that is not possible is refused, never quietly made smaller or bigger. `more.by`: the phone it came from.
   */
  answer(id: string, allow: unknown, always?: unknown, trust?: unknown, job?: unknown, more: { scope?: unknown; by?: { id: string; name: string } } = {}): boolean {
    const w = this.waiting.get(id);
    if (!w) return false;
    const { scope } = more;
    if (scope !== undefined && scope !== 'session' && scope !== 'always') throw new ToolError(400, 'Choose once, for this session or always');
    if (allow === true && scope !== undefined) {
      if (!this.scopesOf(w).some(s => s.id === scope)) throw new ToolError(409, 'That answer is not possible for this question. Say yes once, or no.');
      const from = more.by ? `, said on the phone ${quoted(more.by.name)}` : '';
      if (scope === 'session') {
        const k = this.sessionKind(w.def, w.ctx, w.args)!;
        this.session.grant(k, more.by?.id);
        this.d.store.logChange('owner', `Allowed for this session${from}: ${this.covered(k)}`, null, null);
      } else if (this.defs.get(w.tool)!.alwaysAsk || w.def.risk === 'run') { this.trust(w.tool, w.trustKey!, w.summary); this.d.store.logChange('owner', `Allowed from now on${from}: ${this.exactly(w.def, w.ctx, w.args)}`, null, null); }
      else this.setPolicy(w.tool, 'allow');
      this.covering(w, scope);          // questions of the same kind that already wait
      w.done(true);
      return true;
    }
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
    if (allow === true && always === true && !this.defs.get(w.tool)?.alwaysAsk && !this.each(w.def, w.ctx, w.args)) this.setPolicy(w.tool, 'allow');
    w.done(allow === true);
    return true;
  }
  /** Answers the other questions of the same kind that already wait and are covered by the owner's yes now. */
  private covering(w: { id: string; def: ToolDef; tool: string; trustKey: string | null }, scope: 'session' | 'always') {
    for (const o of [...this.waiting.values()]) {
      if (o.id === w.id || this.strict(o.ctx) || o.ctx.remote || !o.ctx.isOwner) continue;
      const same = scope === 'session' ? this.kindOf(o.def) === this.kindOf(w.def) : o.tool === w.tool;
      if (!same) continue;
      const known = scope === 'always' && o.trustKey !== null && o.trustKey === w.trustKey;
      if (known || !this.mustAsk(o.def, o.ctx, o.args)) o.done(true);
    }
  }
  /** Something is off that a request needs (access.ts). There is no longer yes for it, because what is turned on stays on. */
  askAccess(ctx: ToolCtx, q: { title: string; summary: string; risk: 'change' | 'outside'; yes?: string }): Promise<boolean | 'nobody'> {
    return this.ask({ name: 'ask_for_tools', title: q.title, group: 'Access', risk: q.risk, alwaysAsk: true, neverFree: true, description: '', parameters: { type: 'object', properties: {} }, run: async () => '' } as ToolDef, {}, visible(q.summary).slice(0, 1200), ctx, null, undefined, undefined, 1, q.yes);
  }
  private ask(def: ToolDef, args: Record<string, any>, summary: string, ctx: ToolCtx, trustKey: string | null = null, detail?: string, warn?: string, wait = 1, yes?: string): Promise<boolean | 'nobody'> {
    return new Promise(resolve => {
      const id = crypto.randomBytes(8).toString('hex');
      const finish = (ok: boolean | 'nobody') => { if (!this.waiting.delete(id)) return; clearTimeout(timer); ctx.signal.removeEventListener('abort', onAbort); this.emit('change'); resolve(ok); };
      const onAbort = () => finish(false);
      const ms = (this.d.askTimeoutMs ?? 5 * 60_000) * wait, timer = setTimeout(() => finish('nobody'), ms);
      ctx.signal.addEventListener('abort', onAbort);
      this.waiting.set(id, { id, tool: def.name, title: visible(def.title), group: def.group, risk: def.risk, summary, ...(detail ? { detail } : {}), ...(warn ? { warn } : {}), ...(yes ? { yes } : {}), canTrust: !!trustKey, ...(ctx.remote ? { remote: ctx.remote } : {}), canJob: this.canJob(def, ctx), ...(this.readsAsk(def, ctx) ? { reads: true } : {}), userId: ctx.userId, jobId: ctx.jobId, ...(ctx.root ? { root: ctx.root } : {}), ...(ctx.root ?? ctx.jobId ? { answer: ctx.root ?? ctx.jobId } : {}), space: ctx.space, askedAt: Date.now(), until: Date.now() + ms, done: finish, trustKey, def, ctx, args, first: this.sessionKind(def, ctx, args) });
      this.emit('change');
      this.emit('ask', id);
    });
  }

  /**
   * "Yes to every file change in this answer" is offered for changes to files in the workspace, and for nothing else.
   * Never for a model on another PC: each of its changes is shown and asked about.
   */
  private canJob(def: ToolDef, ctx: ToolCtx) { return JOB_YES.has(def.name) && def.risk === 'change' && !def.alwaysAsk && !!ctx.jobId && !this.strict(ctx) && !this.mayLookOnly(def, ctx); }
  /** Is this the question whether a model on another PC may look into the open workspace during this answer? */
  private readsAsk(def: ToolDef, ctx: ToolCtx) { return this.strict(ctx) && def.risk === 'look' && this.inWorkspace(def) && !!ctx.jobId && this.policy(def) !== 'ask'; }

  // ---------- using a tool

  /** Runs one tool for a brain. Never throws: what went wrong is told to the brain in plain words, so it can tell the person. */
  /** path: the file it was really about, when the brain gave its path another way. */
  async call(c: ToolCall, ctx: ToolCtx): Promise<{ ok: boolean; text: string; path?: string }> {
    const began = Date.now(), out = await this.use(c, ctx), def = this.defs.get(c.name);
    // Atlas's own words say why. What a connector, a command or an own tool says is theirs, so it stays out of the log.
    const own = !def || ['Files', 'Code map', 'Everyday'].includes(def.group);
    aiLog(ctx.jobId ?? '--------', out.ok ? 'used a tool' : 'A TOOL DID NOT WORK', { tool: def ? def.name : 'unknown', ms: Date.now() - began, ...(out.ok ? { answerLetters: out.text.length } : { why: def ? out.forLog ? out.why : own ? plainReason(out.why ?? out.text, c.args ?? {}, Object.keys(def.parameters.properties)) : 'not kept: these are not Atlas\'s own words' : 'there is no such tool here' }) });
    return out;
  }
  /** Would the owner be asked first? Also true when it may not be used at all. */
  wouldAsk(name: string, ctx: ToolCtx): boolean { const def = this.defs.get(name); return !def || !this.offered(def, ctx) || this.mustAsk(def, ctx); }
  /** The same for exactly this use of it: what the owner allowed for the whole answer, or for this very command, counts too. */
  wouldAskFor(name: string, args: Record<string, any>, ctx: ToolCtx): boolean {
    const def = this.defs.get(name); if (!def || !this.offered(def, ctx)) return true;
    if (!this.mustAsk(def, ctx, args) || (ctx.jobId && this.yes.has(ctx.root ?? ctx.jobId) && this.canJob(def, ctx))) return false;
    try { const key = this.strict(ctx) || this.mayLookOnly(def, ctx) ? null : def.trustKey?.(args, ctx) ?? null; return key === null || !this.trustedList().some(t => t.print === this.print(def.name, key)); } catch { return true; }
  }
  private async use(c: ToolCall, ctx: ToolCtx): Promise<{ ok: boolean; text: string; why?: string; forLog?: boolean; path?: string }> {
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
    let path: string | undefined; try { path = def.tidy?.(args, ctx); } catch { /* the tool says itself what is wrong */ }
    const taken = path === undefined ? '' : `\n[There is no "${String(args.path).slice(0, 200)}" here, so this was done with "${path}". Write the path like that from now on.]`; if (path !== undefined) args.path = path;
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
      try { key = this.strict(ctx) || this.mayLookOnly(def, ctx) ? null : def.trustKey?.(args, ctx) ?? null; } catch { key = null; }
      const known = key !== null && this.trustedList().some(t => t.print === this.print(def.name, key!));
      let detail: string | undefined;
      try { { const all = def.detail?.(args, ctx); detail = all === undefined ? undefined : visible(all, false); if (detail && detail.length > MOST_DETAIL) detail = `[This is too long to show in full: ${(detail.length - MOST_DETAIL).toLocaleString('en-US')} characters at the end are not shown.]\n\n${detail.slice(0, MOST_DETAIL)}`; } } catch { detail = undefined; }
      let warn: string | undefined;
      try { warn = visible(def.warn?.(args, ctx) ?? '').slice(0, 600) || undefined; } catch { warn = undefined; }
      // The owner said yes for the session and is asked all the same: the question says why.
      if (this.misled(def, ctx)) { const k = this.kindHere(def, ctx, args); if (k && this.session.covers(k)) warn = warn ? `${warn} ${AFTER_OUTSIDE}` : AFTER_OUTSIDE; }
      // The same question twice in one answer would only make the owner say no twice, or the model wait twice.
      const answer = ctx.root ?? ctx.jobId, same = this.print(def.name, JSON.stringify(args));
      if (!known && answer && this.noes.get(answer)?.has(same)) return { ok: false, text: 'The owner was already asked exactly this during this answer and did not say yes, so it was not done and they are not asked again. Go on without it, and say in your answer what was left out.' };
      // Nobody answered a question of this answer: the next ones wait a fifth as long, until one is answered.
      const said = known || await this.ask(def, args, summary, ctx, key, detail, warn, answer && this.away.has(answer) ? 0.2 : 1);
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
      if ((def.outside || def.theirs || FOREIGN.has(def.group)) && (ctx.root ?? ctx.jobId)) this.outside.add((ctx.root ?? ctx.jobId)!);
      const out = await def.run(args, ctx);
      const text = typeof out === 'string' ? out : JSON.stringify(out);
      const pic = /^picture-job: ([\w-]{1,64})$/m.exec(text)?.[1];
      this.record(def, ctx, true, Date.now() - started, pic ? { pictureJobId: pic } : {});
      return { ok: true, text: (text.length > MAX_RESULT ? text.slice(0, MAX_RESULT) + '\n[The rest was left out because it is too long.]' : text) + taken, ...(path === undefined ? {} : { path }) };
    } catch (e) {
      this.record(def, ctx, false, Date.now() - started, { ...(ctx.signal.aborted ? { stopped: true } : {}), reason: String((e as Error).message ?? '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 300) });
      // forModel: more for the model's eyes, such as the lines of a file. It is not part of the reason that is logged and shown.
      const why = `That did not work: ${String((e as Error).message ?? e).slice(0, 500)}`, more = (e as any).forModel;
      // forLog: a fixed sentence of Atlas, with at most numbers in it. It may stand in the log as it is.
      const forLog = (e as any).forLog === true && !def.theirs && !FOREIGN.has(def.group);
      return { ok: false, text: typeof more === 'string' ? `${why}${taken}\n${more.slice(0, 7000)}` : why + taken, why, ...(forLog ? { forLog } : {}) };
    }
  }
  /** Counts only: which tool, for whom, whether it worked. Never what was asked or answered. */
  /** more: told to the owner's screens at that moment and not kept: why it did not work, that it was only stopped or paused, and a picture it started. */
  private record(def: ToolDef, ctx: ToolCtx, ok: boolean, ms: number, more: { reason?: string; stopped?: boolean; pictureJobId?: string } = {}) {
    try { this.d.store.run('INSERT INTO tool_use (at, tool, user_id, space, ok, ms) VALUES (?,?,?,?,?,?)', Date.now(), def.name, ctx.userId, ctx.space.slice(0, 80), ok ? 1 : 0, Math.round(ms)); } catch { /* the record is not worth failing for */ }
    this.emit('used', { tool: def.name, title: def.title, userId: ctx.userId, jobId: ctx.jobId, ...(ctx.root ? { root: ctx.root } : {}), space: ctx.space, ok, ...more });
  }
  recent(limit = 50) { return this.d.store.all<any>('SELECT at, tool, user_id AS userId, space, ok, ms FROM tool_use ORDER BY at DESC LIMIT ?', Math.max(1, Math.min(500, limit))); }
  /** Refuses everything still waiting: used when Atlas closes. */
  close() { for (const w of [...this.waiting.values()]) w.done(false); }
}
