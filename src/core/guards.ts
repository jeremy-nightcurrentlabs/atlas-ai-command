// Safeguards the owner may lift: for a while, or until they put them back.
//
// Atlas starts careful. When a safeguard is in the way, the owner of THIS PC may lift it after a plain warning.
// The rules that hold for every one of them:
//   - Only this PC's own screens can lift one, behind the PIN when there is one. Nothing a brain, a tool, a guest,
//     a chat room or another PC says ever reaches lift().
//   - Lifting counts for what the owner asks on this PC's screens only: never for people the owner invited, a chat room,
//     or a request planned for later. The one exception is "content": it is about what other people ask, and says so.
//   - Work that a model on another PC is doing stays under the stricter rules, unless "remote" is lifted as well.
//   - A time limit runs out by the clock, also while Atlas is closed. Every lift and every "put back" is recorded.
import { EventEmitter } from 'node:events';
import type { Store } from './store.ts';
import type { ToolCtx } from './tools/types.ts';

export type GuardId = 'ask' | 'askRun' | 'careful' | 'apart' | 'private' | 'folders' | 'rounds' | 'remote' | 'content';
type Guard = { id: GuardId; title: string; words: string; risk: string };
class GuardError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

export const GUARDS: Guard[] = [
  { id: 'ask', title: 'Asking before files are changed or the internet is used',
    words: 'A model must ask you before it changes a file in a workspace, or sends or fetches something outside this PC.',
    risk: 'A model can then write, change and delete files in your workspaces and use the services you connected, without asking first. Models make mistakes, and a web page or a file they read can mislead them. Atlas still keeps a copy of every file it changes or deletes with its own file tools.' },
  { id: 'askRun', title: 'Asking before a command is run',
    words: 'A model must ask you every time before it runs a command on this PC, or plans work for later.',
    risk: 'A model can then run any command it likes in your workspaces, one after the other, without asking first. A wrong command can delete work, install programs or send files away, and there may be no way to undo it.' },
  { id: 'careful', title: 'Reduced rights for commands',
    words: 'Commands a model runs may change files only in their own workspace, not in the rest of your PC.',
    risk: 'Commands a model runs then have the same rights as you: they can change or delete any of your files, install programs and change settings of this PC.' },
  { id: 'apart', title: 'Keeping workspaces apart',
    words: 'On Windows, a command in one workspace cannot change your other workspaces. This also stops some programs from making secure connections, so turn it off when a download in a command fails for that reason.',
    risk: 'A command a model runs in one workspace can then also change or delete files in the other workspaces where such commands have run.' },
  { id: 'private', title: 'Keeping password files from models',
    words: 'Files that usually hold passwords or keys, such as .env, are never shown to a model.',
    risk: 'A model can then read passwords and keys that are in your workspaces. What it reads can end up in its answers, in files it writes, and in anything it sends out.' },
  { id: 'folders', title: 'No whole drives or system folders as a workspace',
    words: 'A workspace must be an ordinary folder. Whole drives, your whole user folder, system folders and hidden settings folders are refused.',
    risk: 'A model can then be given a whole drive or a system folder. One mistake there can lose private files or stop this PC from working. When you put this safeguard back, such a workspace can no longer be used. Chat rooms, requests planned for later and models on other PCs cannot use it.' },
  { id: 'rounds', title: 'A limit on how long a model works by itself',
    words: 'A model must stop and answer you after 12 rounds of using tools, or 40 rounds when it works in a workspace.',
    risk: 'A model that goes in circles can then keep this PC, or the PC that lends it, busy for a long time. You can always press Stop.' },
  { id: 'remote', title: 'Stricter rules for models on other PCs',
    words: 'A model on another PC may only work in the workspace you have open, and must ask before every change and every command, whatever else you allowed.',
    risk: 'A model on another PC is then treated like one of your own: everything you allowed your own models, it may do too. The owner of that PC decides what runs there, so turn this off only for people you would let sit at your keyboard.' },
  { id: 'content', title: 'Refusing harmful requests from other people',
    words: 'What other people, other PCs and chat rooms ask is checked before this PC works on it. Nude or sexual pictures and other harmful requests are refused. You choose what is refused under Other people on the Safety screen.',
    risk: 'Unlike the other safeguards, this one counts for everybody you share this PC with. They can then have it make anything its models are able to make: nude or cruel pictures, sexual writing, or help with weapons and crime. It is made on your PC. Sexual content involving anyone under 18 is still refused.' },
];
/** What stays, and why. Shown beside the list, so nobody has to guess. */
export const FIXED = [
  { title: 'Atlas\'s own data stays closed to models', why: 'It holds the key that opens these screens. With it a model could change every setting, these safeguards included.' },
  { title: 'Guests cannot use the tools or files of this PC', why: 'People and PCs you share a model with get its answers. Their own Atlas does the work on their own PC.' },
  { title: 'No sexual content involving anyone under 18', why: 'This PC refuses it from everybody, you included. The check cannot be turned off.' },
  { title: 'The safeguards of other PCs', why: 'The person at each PC decides for that PC only. You cannot turn off theirs, and they cannot turn off yours.' },
];
/** This PC's own screens. */
export const SCREENS = new Set(['dashboard', 'workspace']);
const MINUTES = [15, 60, 480];
const FOREVER = 0;

export class Guards extends EventEmitter {
  private store: Store;
  private timer: NodeJS.Timeout | null = null;
  private wasLifted = '';
  /** While a benchmark runs: the folder Atlas made for it (see parts/real-tasks.ts). The owner started it, and nothing else of theirs lies there. */
  bench: string | null = null;
  constructor(store: Store) { super(); this.store = store; this.wasLifted = this.now().map(g => g.id).join(); this.wait(); }
  close() { if (this.timer) clearTimeout(this.timer); this.timer = null; }

  private saved(): Record<string, number> { const v = this.store.getSetting<unknown>('guards.lifted', {}); return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, number> : {}; }
  /** Until when it is lifted: null when it is not, 0 when it stays lifted until it is put back. */
  private until(id: GuardId): number | null { const u = this.saved()[id]; return u === FOREVER || (typeof u === 'number' && u > Date.now()) ? u : null; }

  /** Is this safeguard lifted, for this request? Without a request: for the owner's own work here. */
  lifted(id: GuardId, ctx?: Pick<ToolCtx, 'isOwner' | 'remote' | 'space' | 'later'>): boolean {
    if (this.until(id) === null) return false;
    if (!ctx) return true;
    // Only what was asked on this PC's own screens: not from a chat room, whoever writes there, and not work planned for later.
    if (ctx.later || (ctx.space && !SCREENS.has(ctx.space))) return false;
    return ctx.isOwner && (!ctx.remote || id === 'remote' || this.until('remote') !== null);
  }
  /**
   * May a yes the owner gave for a whole workspace ("work freely here") count for this request? The same limits as for
   * lifting: asked by the owner on this PC's screens, not planned for later, and not by a model on another PC.
   */
  mayBeFree(ctx: Pick<ToolCtx, 'isOwner' | 'remote' | 'space' | 'later' | 'workspaceId'>): boolean {
    if (this.bench && ctx.workspaceId === this.bench) return ctx.isOwner && !ctx.remote;
    return ctx.isOwner && !ctx.later && SCREENS.has(ctx.space) && (!ctx.remote || this.lifted('remote', ctx));
  }
  /** Is this work of a model on another PC, under the stricter rules? */
  strict(ctx: Pick<ToolCtx, 'isOwner' | 'remote' | 'space' | 'later'>): boolean { return !!ctx.remote && !this.lifted('remote', ctx); }

  now() { return GUARDS.filter(g => this.until(g.id) !== null).map(g => ({ id: g.id, title: g.title, until: this.until(g.id) || null })); }
  view() { return { guards: GUARDS.map(g => ({ ...g, lifted: this.until(g.id) !== null, until: this.until(g.id) || null })), fixed: FIXED, anyLifted: this.now().length > 0 }; }

  /** Called only from this PC's own screens (see api.ts). */
  set(b: any) {
    if (typeof b?.lift !== 'boolean') throw new GuardError(400, 'Yes or no is needed');
    if (b.all === true) {
      if (b.lift) throw new GuardError(400, 'Safeguards are lifted one at a time');
      const names = this.now().map(g => g.title);
      this.store.setSetting('guards.lifted', {});
      if (names.length) this.store.logChange('owner', `Safeguards put back: ${names.join('; ')}`, null, null);
      this.emit('all back');                   // also ends what was allowed for this session (core.ts)
    } else {
      const g = GUARDS.find(x => x.id === b.id);
      if (!g) throw new GuardError(404, 'There is no such safeguard');
      if (b.lift && b.minutes !== null && !MINUTES.includes(b.minutes)) throw new GuardError(400, 'Choose 15 minutes, 1 hour, 8 hours, or until you put it back');
      const all = { ...this.saved() };
      if (b.lift) all[g.id] = b.minutes === null ? FOREVER : Date.now() + b.minutes * 60_000; else delete all[g.id];
      this.store.setSetting('guards.lifted', all);
      this.store.logChange('owner', b.lift ? `Safeguard lifted ${b.minutes === null ? 'until it is put back' : b.minutes === 15 ? 'for 15 minutes' : b.minutes === 60 ? 'for 1 hour' : 'for 8 hours'}: ${g.title}` : `Safeguard put back: ${g.title}`, null, null);
    }
    this.wait(); this.tell();
    return this.view();
  }
  private tell() { this.wasLifted = this.now().map(g => g.id).join(); this.emit('change'); }
  /** Tells the screens at the moment a time limit runs out. */
  private wait() {
    this.close();
    const next = Math.min(...Object.values(this.saved()).filter(u => u > Date.now()));
    if (!Number.isFinite(next)) return;
    this.timer = setTimeout(() => { if (this.now().map(g => g.id).join() !== this.wasLifted) this.tell(); this.wait(); }, Math.min(next - Date.now() + 20, 86_400_000));
    this.timer.unref();
  }
}
