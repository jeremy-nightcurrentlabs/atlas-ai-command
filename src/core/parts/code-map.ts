// The code map part: three tools a brain uses to ask about the code in a workspace (where is this
// defined and used, what would a change affect, what is in this file or folder) instead of reading
// files one by one, and two routes for the screens. The map itself is built in ../codemap.ts.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Core } from '../core.ts';
import type { Job } from '../jobs.ts';
import type { Part } from '../parts.ts';
import type { ToolCtx, ToolDef } from '../tools/types.ts';
import { Workspaces } from '../workspace.ts';
import { asked } from './first-look.ts';
import { aiLog } from '../log.ts';
import { changedFor, relevant } from '../relevant.ts';
import { CodeMaps, answerFind, answerImpact, answerOutline, countNames, languages, viewOf } from '../codemap.ts';

// One per running core. (The real program has one core; the tests may have two at once.)
const live = new Map<Core, CodeMaps>();
/** For tests: the maps of one core. */
export const mapsOf = (core: Core) => live.get(core);
/** How long after the core starts the maps are brought up to date in the background. Tests may shorten it. */
export const warmUp = { delayMs: 5000 };
const timers = new Map<Core, NodeJS.Timeout>();
/** How long after files changed the map is brought up to date, and from how many files of code on this waits for the end of the work. Tests may change both. */
export const keepUp = { delayMs: 1500, large: 3000 };
const soonOf = new Map<Core, Map<string, NodeJS.Timeout>>();

const WORKSPACE = { type: 'string', description: 'Workspace name or id. Leave out for the one this request is about.' };
const PRIVATE = 'That file usually holds passwords or keys. Files like that are never handed to a brain, and are not in the code map.';

/** The workspace a brain means: by id, or by name whatever the capitals, or the one the request is about. */
function findWorkspace(core: Core, value: unknown, ctx: ToolCtx) {
  const all = core.workspaces.list().filter(w => w.exists && (!w.wide || core.guards.lifted('folders', ctx)));
  const want = typeof value === 'string' && value.trim() ? value.trim() : ctx.workspaceId;
  const names = core.guards.strict(ctx) ? '' : all.length ? `The workspaces are: ${all.map(w => `"${w.name}"`).join(', ')}.` : 'No workspace has been added yet. The owner adds a folder in the Workspace screen.';
  if (!want) throw new Error(`Say which workspace. ${names}`);
  const byName = all.filter(w => w.name.toLowerCase() === want.toLowerCase());
  const w = all.find(x => x.id === want) ?? (byName.length === 1 ? byName[0] : undefined);
  if (!w && byName.length > 1) throw new Error(`More than one workspace is called "${want}". Use its id instead: ${byName.map(x => x.id).join(', ')}.`);
  if (!w) throw new Error(`There is no workspace called "${want.slice(0, 80)}". ${names}`);
  return w;
}

const textArg = (v: unknown, what: string): string | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${what} must be text.`);
  if (v.length > 300) throw new Error(`${what} can be up to 300 characters long.`);
  return v.trim();
};
const privateName = (p: string) => Workspaces.describe(p.replace(/\\/g, '/').split('/').pop() ?? '', 0).sensitive || Workspaces.inGit(p);

function tools(core: Core, maps: CodeMaps): ToolDef[] {
  const base = { group: 'Code map', risk: 'look' as const, usual: 'allow' as const, available: (ctx: ToolCtx) => core.workspaces.list().some(w => w.exists) };
  const mapFor = async (args: Record<string, any>, ctx: ToolCtx) => {
    const w = findWorkspace(core, args.workspace, ctx);
    return { w, m: await maps.get(w, { signal: ctx.signal }) };
  };
  return [
    {
      ...base, name: 'code_find', title: 'Find in the code map',
      description: 'Finds where a function, class, type or file is defined in a workspace, and every place it is used (file, line, and the function each use is in). Much quicker than searching file by file. Different things with the same name are listed apart, each with its own uses.',
      parameters: { type: 'object', required: ['name'], properties: { workspace: WORKSPACE, name: { type: 'string', description: 'A name such as loadConfig, or a file such as src/app.ts. Part of a name works too.' } } },
      async run(args, ctx) {
        const name = textArg(args.name, 'The name');
        if (!name) throw new Error('Give the name of a function, class, type or file.');
        if (privateName(name)) throw new Error(PRIVATE);
        const { w, m } = await mapFor(args, ctx);
        return answerFind(m, w.name, name);
      },
    },
    {
      ...base, name: 'code_impact', title: 'See what a change could affect',
      description: 'Before changing code, shows what could break: the code that uses a name directly, the code that uses that, the files that import its file, and the test files that touch any of these. Give a name (function, class, type, or Class.method), a file, or both when several files have that name.',
      parameters: { type: 'object', properties: { workspace: WORKSPACE, name: { type: 'string', description: 'A function, class or type name.' }, file: { type: 'string', description: 'Or a file, such as src/app.ts.' } } },
      async run(args, ctx) {
        const name = textArg(args.name, 'The name'), file = textArg(args.file, 'The file');
        if (!name && !file) throw new Error('Give a "name" or a "file".');
        if (file && privateName(file)) throw new Error(PRIVATE);
        const { w, m } = await mapFor(args, ctx);
        return answerImpact(m, w.name, { name, file });
      },
    },
    {
      ...base, name: 'code_outline', title: 'Outline the code',
      description: 'With a file: the functions, classes and other names in it, in order, with line numbers. Without a file: an overview of the workspace code (languages, main folders, most-used names, likely starting points). Use it to find your way around before reading files.',
      parameters: { type: 'object', properties: { workspace: WORKSPACE, file: { type: 'string', description: 'A file such as src/app.ts. Leave out for an overview.' } } },
      async run(args, ctx) {
        const file = textArg(args.file, 'The file');
        if (file && privateName(file)) throw new Error(PRIVATE);
        const { w, m } = await mapFor(args, ctx);
        return answerOutline(m, w.name, file);
      },
    },
  ];
}

export const part: Part = {
  name: 'code-map',

  install(d) {
    const core = d.core;
    const maps = new CodeMaps({
      workspaces: core.workspaces, root: core.paths.root,
      // Screens are told that a map is being built or is ready, never what is in it.
      onEvent: e => { d.send('codemap', e); d.changed(); },
    });
    live.set(core, maps);
    maps.prune();

    /** Builds a map in the background unless it is already being built. A tool asking meanwhile waits for that same build. */
    const quietly = (w: { id: string }, since?: number) => { const ws = core.workspaces.list().find(x => x.id === w.id && x.exists); if (ws && !maps.stopped) return maps.get(ws, { since }).catch(() => null); return Promise.resolve(null); };
    // Shortly after starting, every workspace's map is built or refreshed, one workspace at a time.
    const timer = setTimeout(async () => {
      timers.delete(core);
      for (const w of core.workspaces.list()) { if (maps.stopped) return; await quietly(w); }
    }, warmUp.delayMs);
    timer.unref?.();
    timers.set(core, timer);

    // Once files changed, the map follows a moment later: one timer for each workspace, so that many changes are one look.
    const soon = new Map<string, NodeJS.Timeout>(), late = new Set<string>(); soonOf.set(core, soon);
    const arm = (id: string) => {
      if (soon.has(id) || maps.stopped || core.jobs.closing) return;
      const t = setTimeout(() => {
        soon.delete(id);
        // One that is being made already may have passed the file that changed.
        if (maps.building(id)) arm(id); else void quietly({ id }, Date.now());
      }, keepUp.delayMs);
      t.unref?.(); soon.set(id, t);
    };
    const large = (id: string) => { const m = maps.peek(id); return !!core.workspaces.list().find(w => w.id === id)?.wide || !!m && (m.capped || Object.keys(m.files).length >= keepUp.large); };
    const changed = (id: string) => { if (large(id) && [...core.jobs.live.values()].some(j => j.workspaceId === id)) late.add(id); else arm(id); };
    core.workspaces.onFiles = changed;
    core.tools.on('used', (u: { tool: string; ok: boolean; jobId?: string; root?: string }) => {
      const id = core.jobs.live.get(u.root ?? u.jobId ?? '')?.workspaceId;
      if (u.ok && id && core.tools.get(u.tool)?.risk !== 'look') changed(id);
    });
    core.jobs.on('finished', (job: Job) => { const id = job.workspaceId; if (!id || job.helperOf) return; if (late.delete(id) || !large(id)) arm(id); });

    const overview = () => core.workspaces.list().map(w => {
      const m = maps.peek(w.id);
      return { workspaceId: w.id, name: w.name, files: m ? Object.keys(m.files).length : 0, names: m ? countNames(m) : 0, languages: m ? languages(m) : {},
        updatedAt: m?.updatedAt ?? null, checkedAt: m?.checkedAt ?? null, capped: !!m?.capped, notes: m?.notes ?? [], skipped: m?.skipped ?? [], building: maps.building(w.id) };
    });

    Object.assign(d.routes, {
      'GET /api/codemap': () => {
        // A workspace with no map yet has one started now; the answer does not wait for it.
        for (const w of core.workspaces.list()) if (w.exists && !maps.peek(w.id) && !maps.building(w.id)) void quietly(w);
        return { workspaces: overview(), note: 'The code map lists names, line numbers and one-line signatures, kept on this PC only. It is read from the text of the files, so it is a guide, not an exact answer.' };
      },
      'POST /api/codemap/rebuild': async (req: any) => {
        d.pin(req);
        const b = await d.readJson(req);
        if (typeof b?.workspaceId !== 'string') throw d.fail(400, 'Choose a workspace');
        const w = core.workspaces.list().find(x => x.id === b.workspaceId);
        if (!w) throw d.fail(404, 'That workspace does not exist');
        if (!w.exists) throw d.fail(404, `The folder of "${w.name}" is no longer there`);
        // Started here, finished in the background: the screen is told when it is ready.
        maps.get(w, { force: true }).catch(() => { /* told to the screens as "failed" */ });
        return { ok: true, building: true };
      },
    });

    for (const t of tools(core, maps)) core.tools.register(t);

    core.parts.codeMap = {
      forget: (workspaceId: string) => maps.forget(workspaceId),
      /** How many files of code there are, as far as is known without looking. */
      size(workspaceId: string): number { const m = maps.peek(workspaceId); return m ? Object.keys(m.files).length : 0; },
      /** The map, for as long as somebody can be made to wait for it. null: not yet. */
      async map(workspaceId: string, signal: AbortSignal) {
        const w = core.workspaces.list().find(x => x.id === workspaceId && x.exists); if (!w) return null; let late: NodeJS.Timeout | undefined;
        return Promise.race([maps.get(w, { signal }), new Promise<null>(r => { late = setTimeout(() => r(null), 8000); })]).catch(() => null).finally(() => clearTimeout(late));
      },
      /** For a second opinion: the files that these import, then those that import them, and the names of all files of code. A map that takes long is not waited for. */
      async around(workspaceId: string, files: string[]): Promise<{ near: string[]; names: string[] }> {
        const w = core.workspaces.list().find(x => x.id === workspaceId && x.exists), none = { near: [], names: [] }; if (!w || w.wide) return none;
        // A file system may date a file some milliseconds too early.
        const since = 100 + Math.max(0, ...files.map(f => fs.statSync(path.join(w.path, f), { throwIfNoEntry: false })?.mtimeMs ?? 0));
        let late: NodeJS.Timeout | undefined;
        const m = await Promise.race([maps.get(w, { since }), new Promise<null>(r => { late = setTimeout(() => r(null), 8000); })]).catch(() => null).finally(() => clearTimeout(late)); if (!m) return none;
        const v = viewOf(m), own = new Set(files), used = files.flatMap(f => m.files[f]?.imps.flatMap(i => (i.to && !i.to.endsWith('/') ? [i.to] : [])) ?? []), by = files.flatMap(f => (m.files[f] ? v.importersOf(f).map(x => x.f) : []));
        return { near: [...new Set([...used, ...by])].filter(f => !own.has(f)), names: Object.keys(m.files) };
      },
      /** For the start of a job: the code that fits the request. A map that takes long is not waited for: the next request has it. */
      async told(job: Job, ctx: ToolCtx, share: number): Promise<string> {
        if (core.tools.wouldAsk('code_find', ctx) || share < 3000) return '';
        const w = core.workspaces.list().find(x => x.id === job.workspaceId && x.exists); if (!w || w.wide) return '';
        const { words, open } = asked((job.messages ?? []).findLast(m => m.role === 'user' && !m.own)?.content ?? '');
        const m = await core.parts.codeMap.map(w.id, ctx.signal); if (!m) return '';
        const text = relevant(m, w.path, words, { open, room: Math.floor(share * 0.3) }); if (text) aiLog(job.id, 'told which code fits the request', { files: Object.keys(m.files).length, letters: text.length });
        return text;
      },
      /** After an edit: who else uses what was changed. From the map as it is, so nobody waits. */
      changed(workspaceId: string, file: string, before: string, after: string): string { try { const m = maps.peek(workspaceId); return m ? changedFor(m, file, before, after) : ''; } catch { return ''; } },
    };
  },

  state() {
    let building = 0; for (const m of live.values()) building += m.buildingCount();
    return { building };
  },

  async stop() {
    // The core that is closing has marked itself as closing: stop that one's map building and leave any other alone.
    const closing = [...live].filter(([c]) => c.jobs.closing);
    for (const [c, m] of closing.length ? closing : [...live]) {
      for (const t of soonOf.get(c)?.values() ?? []) clearTimeout(t); soonOf.delete(c);
      clearTimeout(timers.get(c)); timers.delete(c); live.delete(c); await m.stop(); }
  },
};
