// "Yes, for this session": what the owner allowed until Atlas closes, for at most 12 hours.
//
// One such yes covers one kind of thing (one tool, or writing files) in one place (one workspace, or none), and nothing else.
//   - It lives in memory only. Nothing a brain, a page or a guest says can make one: only the owner's answer to a question can.
//   - It is for what the owner asks on this PC's screens and their own phones. Whether it may count for a request at all is
//     decided anew at each use, in registry.ts.
//   - It ends when its workspace is removed, made look only or given another folder, and when the tool has become another one.
import crypto from 'node:crypto';
import type { ToolDef } from './types.ts';

/** A workspace as it is now. */
export type Place = { id: string; name: string; path: string; write: boolean; wide?: boolean };
/** The rights a command gets there. */
export type Rights = 'reduced' | 'full' | 'refused';
/** One kind of thing in one place. print: what the tool was then, so that another one under the same name gets nothing. */
export type Kind = { kind: string; title: string; risk: ToolDef['risk']; place: Place | null; rights: Rights | null; print: string };
type Grant = Kind & { id: string; at: number; until: number; by?: string };
export type SessionView = { id: string; title: string; what: string; at: number; until: number };

export const SESSION_MS = 12 * 60 * 60_000;
/** Writing, changing and making folders count together. */
export const FILES = 'files';

export const printOfTool = (d: ToolDef) => crypto.createHash('sha256').update(JSON.stringify([d.name, d.title, d.description, d.group, d.risk, d.parameters, d.made])).digest('hex');

export class SessionYes {
  private all: Grant[] = [];
  private now: (id: string) => Place | null;
  private words: (k: Kind) => string;
  constructor(now: (id: string) => Place | null, words: (k: Kind) => string) { this.now = now; this.words = words; }

  /** Takes out what has ended by itself, and answers what is left. */
  private live(): Grant[] {
    const t = Date.now();
    this.all = this.all.filter(g => {
      if (t >= g.until || t < g.at) return false;            // a clock that was set back makes nothing last longer
      if (!g.place) return true;
      const w = this.now(g.place.id);
      return !!w && w.path === g.place.path && (w.write || !g.place.write);
    });
    return this.all;
  }
  /** Looks at every workspace at the moment one changes, so that a yes that ended does not come back when the change is undone. */
  check() { const n = this.all.length; return this.live().length !== n; }

  covers(k: Kind): boolean {
    return this.live().some(g => g.kind === k.kind && g.print === k.print && (g.place?.id ?? '') === (k.place?.id ?? '')
      // What was allowed with reduced rights does not count once commands get more.
      && (g.rights === k.rights || (g.rights === 'full' && k.rights === 'reduced')));
  }
  grant(k: Kind, by?: string) {
    const at = Date.now();
    this.all = this.live().filter(g => !(g.kind === k.kind && g.place?.id === k.place?.id));
    this.all.push({ ...k, id: crypto.randomBytes(6).toString('hex'), at, until: at + SESSION_MS, ...(by ? { by } : {}) });
  }
  view(): SessionView[] { return this.live().map(g => ({ id: g.id, title: g.title, what: this.said(g), at: g.at, until: g.until })); }
  private said(g: Grant) { return this.words(g.place ? { ...g, place: this.now(g.place.id) ?? g.place } : g); }
  /** Ends those that fit, and answers in words what they were. */
  end(which: (g: { id: string; kind: string; place: string | null; risk: ToolDef['risk']; by?: string }) => boolean): string[] {
    const gone = this.live().filter(g => which({ id: g.id, kind: g.kind, place: g.place?.id ?? null, risk: g.risk, by: g.by }));
    const said = gone.map(g => this.said(g));
    this.all = this.all.filter(g => !gone.includes(g));
    return said;
  }
}
