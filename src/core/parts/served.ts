// Checks of web pages that come from a server of the project (see ../served.ts). The server is started by parts/trials.ts in a scratch
// copy, with the rights of a command, a port of its own, and an end. The page is opened in the closed browser of try_site, which
// reaches the ports of that server and nothing else. Used by the list (plan.ts) and by large work (conduct.ts). Never asks anything.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Part, PartDeps } from '../parts.ts';
import type { ToolCtx } from '../tools/types.ts';
import { judge, ready, type Check } from '../proof.ts';
import { ASKS, addressFor, addressOf, commandOf, scriptOf, served, startIn } from '../served.ts';
import type { Outcome } from '../trials.ts';
import { parseSteps, type Site, type Step, type Trial } from '../try-page.ts';

/** What was seen when a page was only opened. why: what is wrong with it. unknown: it could not be opened, or there is no such page. */
export type Opened = { why?: string; unknown?: boolean; says: string; names: string[] };
/** The names on a page as it stands there now, for whoever writes the checks and does not see the code. */
const NAMES = String.raw`js [...document.querySelectorAll('[id],input,textarea,select')].filter(e => !/^(script|style|link|meta)$/.test(e.localName)).map(e => e.id ? e.localName + ' #' + e.id : e.placeholder ? 'field "' + e.placeholder + '"' : e.name ? e.localName + '[name=' + e.name + ']' : '').filter(Boolean).slice(0, 60).join(', ').slice(0, 700)`;
/** An address of this PC that the page wanted and could not have. */
const NEAR = /^(?:https?|wss?):\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i;

function install({ core }: PartDeps) {
  const may = (ctx: ToolCtx): boolean => { try { const site = core.tools.get('try_site'); return !!core.parts.pages?.room && !!core.parts.pages.site && !!core.parts.trials?.visit && core.tools.offer(ctx, ['try_page']).length > 0 && (!site || core.tools.policy(site) !== 'off') && core.parts.trials.may(ctx) === true; } catch { return false; } };
  /** A text file of the project, or ''. */
  const text = (ctx: ToolCtx, p: string): string => { try { const f: any = core.workspaces.read(ctx.workspaceId!, p); return f.kind === 'text' && !f.sensitive ? String(f.text) : ''; } catch { return ''; } };
  const start = (ctx: ToolCtx, known: string[]) => known.map(commandOf).find(Boolean) ?? startIn(text(ctx, 'package.json'));
  /** Does a page, or a script it loads from its own folder, ask a server for things? */
  const asks = (ctx: ToolCtx, page: string): boolean => { const t = text(ctx, page); return ASKS.test(t) || [...t.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']?([^"'\s>?#]+)/gi)].slice(0, 8).some(m => !/^(?:\w+:|\/\/)/.test(m[1]) && ASKS.test(text(ctx, m[1].startsWith('/') ? path.posix.join(path.posix.dirname(page), m[1].slice(1)) : path.posix.join(path.posix.dirname(page), m[1])))); };

  /** The check as it is carried out, when its page comes from a server: with the address and the command. null: it is another kind of check, or its page can be opened as a file. known: commands that may start the server. */
  const of = (check: Check, ctx: ToolCtx, known: string[] = []): Check | null => {
    if (check.program || !may(ctx)) return null;
    const file = check.page.replace(/\\/g, '/').replace(/^\.\//, ''), at = addressOf(file), cmd = start(ctx, [check.start ?? '', ...known]);
    if (at !== null) {
      // "/index.html" where nothing is a server: the file is meant.
      if (!cmd && /\.html?$/i.test(at)) { try { if (fs.existsSync(core.workspaces.resolve(core.workspaces.get(ctx.workspaceId!), at.slice(1)))) return null; } catch { /* no such file */ } }
      return { ...check, page: at, ...(cmd ? { start: cmd } : {}) };
    }
    return cmd && /\.html?$/i.test(file) && (check.start || asks(ctx, file)) ? { ...check, page: addressFor(file, text(ctx, scriptOf(cmd))), start: cmd } : null;
  };

  /** Starts the server, opens the page, and hands what was measured to `judged`. */
  const visit = async (check: Check, steps: Step[], ctx: ToolCtx, until: number, o: { halt?: boolean; glance?: boolean; looks?: boolean }, judged: (t: Trial) => Outcome): Promise<Outcome> => {
    if (!check.start) return { ok: false, hint: true, facts: `the page ${check.page} comes from a server. Say in "start" which command starts it, for example "node server.mjs"` };
    return core.parts.trials.visit({ start: check.start, before: check.before ?? [], page: check.page, open: async (site: Site, ms: number, signal: AbortSignal): Promise<Outcome> => {
      let t: Trial; try { t = await core.parts.pages.site(site, steps, signal, { longest: ms, ...o }); } catch (e) { return { ok: false, cannot: true, facts: `${check.page} could not be opened: ${String((e as Error).message ?? '').slice(0, 200)}` }; }
      const status = t.answer?.status ?? 200;
      if (status >= 500) return { ok: false, facts: `the server answered with status ${status} when the page ${check.page} was opened` };
      if (status >= 400 || t.answer?.html === false) return { ok: false, hint: true, facts: `the server has no page at ${check.page}: it answered with status ${status}${t.answer?.html === false ? ', and not with a page' : ''}. Give the address of the page` };
      const r = judged(t), far = t.outside.map(u => NEAR.exec(u)?.[0]).find(Boolean);
      // The port is Atlas's choice, so a page that names one itself cannot be blamed for what it did not get.
      return !r.ok && far ? { ok: false, hint: true, facts: `the page asks ${far}, but Atlas gave the server another port in PORT. Let the page ask its own server without naming it, for example fetch("/api")` } : r;
    } }, ctx, { until });
  };

  core.parts.served = { may, of,
    /** Carries out a check that `of` has made. */
    prove(what: string, check: Check, ctx: ToolCtx, until: number): Promise<Outcome> {
      let r; try { r = ready(what, check); } catch (e) { return Promise.resolve({ ok: false, hint: true, facts: String((e as Error).message) }); }
      return visit(check, r.steps, ctx, until, { halt: true, looks: r.wants.some(x => x.kind === 'looks' || x.kind === 'each') }, t => judge(r, t));
    },
    /** Only opens a page: is it there, does it break, and what stands on it. */
    async look(page: string, cmd: string, ctx: ToolCtx, until: number): Promise<Opened> {
      const out: Opened = { says: '', names: [] };
      const r = await visit({ page, steps: [], expect: [], start: cmd }, parseSteps([NAMES]), ctx, until, { glance: true }, t => {
        const f = t.faults.find(x => !x.text.startsWith('console.')), names = /^"([\s\S]*?)\\?"?$/.exec(t.seen[1]?.said ?? '')?.[1].replace(/\\"/g, '"') ?? '';
        out.says = t.seen[0]?.text ?? ''; out.names = [...names.split(', ').filter(Boolean), ...(t.seen[0]?.buttons ?? []).map(b => `button "${b}"`)];
        const why = t.dead || (t.stuck === undefined ? f ? f.text : t.missing.length ? `it did not get ${t.missing.slice(0, 3).join(', ')}` : '' : 'it stopped answering while it was opening');
        return { ok: !why, facts: why };
      });
      return r.ok ? out : r.hint || r.cannot ? { ...out, unknown: true } : { ...out, why: r.facts };
    } };
}
export { served };
export const part: Part = { name: 'served', install };
