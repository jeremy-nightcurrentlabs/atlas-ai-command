// The terminal part: routes for the Workspace screen's command panel, the run_command tool for brains,
// and a way for other parts to start one program without a shell. The work itself is in ../terminal.ts.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import type { Core } from '../core.ts';
import type { Part } from '../parts.ts';
import type { ToolCtx } from '../tools/types.ts';
import { ONE_ENDED, OVER_MS, QUIET_MS, TESTS, allTests, cutsTests } from '../checks.ts';
import { isTest } from '../codemap.ts';
import { takesAway } from '../deletes.ts';
import { BeforeCommand } from '../before-command.ts';
import { Terminal, TERMINAL_NOTE, type Rules, type RunInfo, type Trial } from '../terminal.ts';
import { visible } from '../tools/registry.ts';
import { TOO_OLD, WATCH_SAYS, beside, parseWatch, tellSeen, type Watch } from '../watching.ts';
import { PREPARING_NOTE, WAITING_NOTE, cutsNetwork } from '../confine.ts';

// One per running core. (The real program has one core; the tests may have two at once.)
const live = new Map<Core, Terminal>();

const TAIL = 8000;                // characters of output handed back to a brain
const FULL = 600_000, HEAD = 1500;  // of tests that failed, all is read for the failures, and the beginning is handed back
const ASK_LIMIT = 400;            // the registry shows the owner at most this much of a summary
const BELOW_LIMIT = 4000;         // a longer command is shown whole below the question, to its last letter; one longer than this is not run
const RUN = '/api/terminal/runs/([0-9a-f]{12})';

/** The workspace a brain means: by id, or by name whatever the capitals, or the one the request is about. */
function findWorkspace(core: Core, value: unknown, ctx: ToolCtx) {
  const all = core.workspaces.list().filter(w => w.exists && (!w.wide || core.guards.lifted('folders', ctx)));
  const want = typeof value === 'string' && value.trim() ? value.trim() : ctx.workspaceId;
  const names = core.guards.strict(ctx) ? '' : all.length ? `The workspaces are: ${all.map(w => `"${w.name}"`).join(', ')}.` : 'No workspace has been added yet.';
  if (!want) throw new Error(`Say which workspace. ${names}`);
  const byName = all.filter(w => w.name.toLowerCase() === want.toLowerCase());
  const w = all.find(x => x.id === want) ?? (byName.length === 1 ? byName[0] : undefined);
  if (!w && byName.length > 1) throw new Error(`More than one workspace is called "${want}". Use its id instead: ${byName.map(x => x.id).join(', ')}.`);
  if (!w) throw new Error(`There is no workspace called "${want.slice(0, 80)}". ${names}`);
  return w;
}

/** What the owner is asked. The rights the command will get come first, in a few words; then every character of the command. */
const RIGHTS = { reduced: 'Run with reduced rights in', full: 'Run with FULL rights in', refused: 'Will NOT run (reduced rights are not possible here) in' } as const;
const askText = (rights: keyof typeof RIGHTS, name: string, command: string) => `${RIGHTS[rights]} "${name}": ${visible(command)}`;

function said(r: RunInfo, seconds: number, output: string, over = false): string {
  const how = r.state === 'timed-out' ? timeUp('command', r, seconds, over)
    : r.state === 'stopped' ? 'The command was stopped before it ended.'
    : r.state === 'done' ? 'The command ended with exit code 0, which means it worked.'
    : r.exitCode === null ? 'The command could not be run.'
    : `The command ended with exit code ${r.exitCode}, which means it reported a problem.`;
  // A careful command that reported a problem: one sentence, in case the problem was the reduced rights.
  const note = r.note ? `\n${r.note}` : '';
  if (!output.trim()) return `${how}\nIt printed nothing.${note}`;
  return `${how}\n${output.length >= TAIL ? `The last ${TAIL.toLocaleString('en-US')} characters of what it printed:` : 'What it printed:'}\n${output}${note}`;
}

/** PowerShell takes npm.ps1 before npm.cmd, and Windows refuses scripts unless the owner allowed them: so the .cmd is named there,
 *  at the start and after a ";", "&" or "|" that is not in quotes. A ">" in a text without spaces would reach a .cmd without its quotes, so such a command stays as it is. */
export function forThisPc(command: string, windows = process.platform === 'win32', there = (file: string) => (process.env.PATH ?? '').split(path.delimiter).some(d => !!d && fs.existsSync(path.join(d, file)))): string {
  if (!windows || /"[^"\s]*>[^"\s]*"/.test(command)) return command;
  return command.replace(/(^|[;&|]\s*)(npm|npx|pnpm|yarn)(?= )/g, (all, before: string, name: string, at: number) => {
    const quotes = command.slice(0, at).replace(/"[^"]*"|'[^']*'/g, '');
    return /["']/.test(quotes) || !there(`${name}.cmd`) ? all : `${before}${name}.cmd`;
  });
}

/** Why it was stopped: its time was up, or its tests had ended or fallen silent long before that. */
export const timeUp = (what: string, r: RunInfo, seconds: number, over = false) => (r.endedAt ?? 0) - r.startedAt >= seconds * 1000 - 500 ? `The ${what} was stopped because it took longer than ${seconds} seconds.`
  : over ? `The ${what} was stopped because all its tests had ended, but the program went on without printing anything.` : `The ${what} was stopped because it printed nothing more for ${QUIET_MS / 1000} seconds after a test had ended.`;

export const part: Part = {
  name: 'terminal',

  install(d) {
    const core = d.core;
    const term = new Terminal({ store: core.store, workspaces: core.workspaces, dataDir: core.paths.root, guards: core.guards });
    live.set(core, term);
    // Screens are told that a command started or ended, never what it printed. `preparing` says a careful
    // command's workspace folder is being made ready the first time (the run's `note` says so in words).
    const tell = (r: RunInfo) => { d.changed(); d.send('terminal', { id: r.id, state: r.state, preparing: r.state === 'running' && (r.note === PREPARING_NOTE || r.note === WAITING_NOTE) }); };
    term.on('start', tell); term.on('prepare', tell); term.on('end', tell);

    const overview = () => ({ workspaces: term.where(), runs: term.list(), running: term.running(), note: TERMINAL_NOTE, careful: term.carefulInfo() });

    Object.assign(d.routes, {
      'GET /api/terminal': () => overview(),
      'POST /api/terminal/allow': async (req: any) => { d.pin(req); const b = await d.readJson(req); term.setAllowed(b?.workspaceId, b?.allow); if (b?.allow === false) core.tools.endSession(g => g.risk === 'run' && g.place === b.workspaceId, 'commands were switched off there'); d.changed(); return overview(); },
      // Careful commands: { mode: 'brains' | 'all' | 'off' }, or { workspaceId, fullRights: true | false } for one workspace.
      'POST /api/terminal/careful': async (req: any) => {
        d.pin(req);
        const b = await d.readJson(req);
        const said = term.setCareful({ mode: b?.mode, workspaceId: b?.workspaceId, fullRights: b?.fullRights });
        core.store.logChange('owner', said, null, null);
        d.changed();
        return overview();
      },
      'POST /api/terminal/run': async (req: any) => {
        d.pin(req);
        const b = await d.readJson(req);
        let timeoutMs: number | undefined;
        if (b?.timeoutSeconds !== undefined) {
          if (!Number.isInteger(b.timeoutSeconds) || b.timeoutSeconds < 1 || b.timeoutSeconds > 7200) throw d.fail(400, 'The time limit must be a whole number of seconds, from 1 to 7200 (two hours)');
          timeoutMs = b.timeoutSeconds * 1000;
        }
        return term.start(b?.workspaceId, b?.command, { userId: 'owner', timeoutMs });
      },
      [`GET ${RUN}`]: (_req: unknown, _res: unknown, url: URL, m: RegExpMatchArray) => {
        const from = url.searchParams.get('from');
        if (from !== null && !/^\d{1,12}$/.test(from)) throw d.fail(400, 'The place to read from must be a whole number');
        return term.read(m[1], Number(from ?? 0));
      },
      // Text sent to a command can do as much as a new command can, so it is guarded the same way.
      [`POST ${RUN}/input`]: async (req: any, _res: unknown, _url: URL, m: RegExpMatchArray) => { d.pin(req); term.write(m[1], (await d.readJson(req))?.text); return { ok: true }; },
      // Stopping is always possible, PIN or not.
      [`POST ${RUN}/stop`]: (_req: unknown, _res: unknown, _url: URL, m: RegExpMatchArray) => term.stop(m[1]),
    });

    // In a workspace where a command has run with reduced rights, Atlas's own git calls run with reduced rights too (see workspace.ts).
    core.workspaces.gitGuard = { marked: cwd => term.marked(cwd), run: (cwd, program, args, o) => term.runGit(cwd, program, args, o), exclusive: (cwd, fn) => term.exclusive(cwd, fn), scratchFile: (cwd, prefix) => term.scratchFile(cwd, prefix) };

    core.workspaces.atWork = id => { const ids = term.around(id); return term.working(ids) || [...core.jobs.live.values()].some(j => !!j.workspaceId && ids.has(j.workspaceId)); };

    // What a command of an answer changes is found by comparing the workspace before and after it (see before-command.ts).
    const past: BeforeCommand = core.parts.beforeCommand = new BeforeCommand({ root: core.paths.root, workspaces: core.workspaces, answers: () => core.answers });
    core.tools.on('used', (u: { jobId?: string; root?: string }) => past.used(u.root ?? u.jobId));
    core.tools.on('job ended', (id: string) => { void past.ended(id); });

    core.parts.terminal = {
      careful: term.careful,
      allowed: (workspaceId: string) => term.allowed(workspaceId),
      /** Is there a workspace this request may run commands in? */
      usable: (ctx: ToolCtx) => term.where().some(w => w.allowed),
      allow: (workspaceId: string) => term.setAllowed(workspaceId, true),
      rights: (workspaceId: string, ctx: ToolCtx) => term.rightsNow(workspaceId, how(ctx)),
      /** A new folder for a copy of the workspace, where a command of this request may work. */
      trialFolder: (workspaceId: string, ctx: ToolCtx) => term.trialFolder(workspaceId, how(ctx)),
      find: (value: unknown, ctx: ToolCtx) => findWorkspace(core, value, ctx),
      /** The rules a command for this request runs under, for parts that start one themselves (browser.ts). */
      rules: (ctx: ToolCtx) => ({ forBrain: true, strict: how(ctx), apartLifted: core.guards.lifted('apart', ctx) }),
      term,
      /** One program, a list of arguments, no shell. Answers { exitCode, output, state }; exitCode is null when it was stopped or ran out of time. */
      gitConfinedCalls: () => term.gitConfinedCalls,
      gitRelayCalls: () => term.gitRelayCalls,
      runAndWait: (workspaceId: string, program: string, args: string[], opts: { timeoutMs?: number; signal?: AbortSignal } = {}) => term.runProgram(workspaceId, program, args, opts),
    };

    /** Whose rules hold for a command: those for another PC's model, the usual ones, or whatever the owner lifted. */
    const how = (ctx: ToolCtx): Rules => core.guards.strict(ctx) ? 'strict' : core.guards.lifted('careful', ctx) ? 'lifted' : 'usual';
    const shown = new WeakMap<object, string>();       // the rights a question showed, by the details it was about
    /**
     * The one door for a command a brain asks for. run_command uses it, and so does check_project (check-project.ts), so both get the
     * same question, the same rights and limits, and the same Stop. `more` is shown to the owner after the command, letter for
     * letter: for a command that came from a file of the project, where it came from and what it starts.
     */
    const door = {
      /** One exact command in one workspace, for "do not ask again for exactly this". */
      key(workspace: unknown, command: unknown, ctx: ToolCtx, more = ''): string | null { try { return typeof command === 'string' && command.trim() ? `${findWorkspace(core, workspace, ctx).id}\n${command}${more && `\n${more}`}` : null; } catch { return null; } },
      /** "Work freely here": no question, but only while the command really gets reduced rights. */
      free(workspace: unknown, command: unknown, ctx: ToolCtx, more = '', most = ASK_LIMIT): boolean { const w = findWorkspace(core, workspace, ctx); return !!w.free && term.rightsNow(w.id, how(ctx)) === 'reduced' && String(command ?? '').length + visible(more).length < most; },
      /** A command for a model on another PC: reduced rights keep it from changing things, not from reading them. */
      warn(ctx: ToolCtx): string | null {
        if (!core.guards.strict(ctx)) return null;
        return cutsNetwork()
          ? `This command can read files outside the workspace too. It runs without any network, so it cannot send them anywhere itself, but what it prints is sent to ${ctx.remote}.`
          : `This command can read most of your files, not only the workspace, and it can use the internet, so it could send them anywhere. Windows cannot prevent that for a command. Say yes only if you understand every part of the command and trust the owner of ${ctx.remote}.`;
      },
      /** The question. `args` is the tool call it is about, so that the run can tell whether the rights changed meanwhile. */
      summary(args: object, workspace: unknown, command: unknown, ctx: ToolCtx, more = '', most = ASK_LIMIT): string {
        shown.delete(args);
        let name: string, id: string;
        try { ({ name, id } = findWorkspace(core, workspace, ctx)); } catch { return 'Run a command (the workspace could not be found, so this will be refused)'; }
        const rights = term.rightsNow(id, how(ctx)); shown.set(args, rights);
        const text = askText(rights, name, String(command)) + visible(more);
        // The owner must see every character of what would run. A command too long to show is not run at all.
        if (text.length > ASK_LIMIT && text.length <= most) return `${RIGHTS[rights]} "${name}": a command of ${String(command).length} letters. All of it is shown below.`;
        return text.length <= ASK_LIMIT ? text : `${text.slice(0, 240)} ... (this command is too long to show in full, so it will be refused)`;
      },
      /** All of a long command, for below the question. '' : the question itself says it. */
      below(workspace: unknown, command: unknown, ctx: ToolCtx, more = ''): string { try { const { name, id } = findWorkspace(core, workspace, ctx); return askText(term.rightsNow(id, how(ctx)), name, String(command) + more).length > ASK_LIMIT ? `The whole command:\n\n${String(command)}${more}` : ''; } catch { return ''; } },
      /** Runs it and waits. Answers how it ended and a way to read the end of what it printed. */
      async run(args: object, workspace: unknown, command: unknown, seconds: unknown, ctx: ToolCtx, more = '', most = ASK_LIMIT, watch?: Watch[], also?: { files?: Record<string, string>; env?: (dir: string, env: Record<string, string>) => Record<string, string>; /** it runs in a copy of the project */ trial?: Trial }): Promise<{ ended: RunInfo; seconds: number; tail: (chars: number) => string; seen: string }> {
        const w = findWorkspace(core, workspace, ctx);
        if (typeof command !== 'string' || !command.trim()) throw new Error('A command is needed.');
        // What the owner said yes to is what runs: when the rights changed while the question waited, it is asked again.
        if (shown.has(args) && shown.get(args) !== term.rightsNow(w.id, how(ctx))) throw new Error('The rights this command would get changed while the owner was being asked, so it was not run. Ask again.');
        if ((askText(term.rightsNow(w.id, how(ctx)), w.name, command) + visible(more)).length > most) throw new Error('That command is too long to show the owner in full, so it was not run. Put the steps in a script file and run that, or use a shorter command.');
        if (!Number.isInteger(seconds) || (seconds as number) < 1 || (seconds as number) > 600) throw new Error('The time limit must be a whole number of seconds, from 1 to 600.');
        if (ctx.signal.aborted) throw new Error('Stopped.');
        // Files beside the command: the helper that looks inside, and whatever the part that asked has laid there.
        const lay = (watched: boolean) => { const eyes = watched ? beside(fs.realpathSync.native(w.path), watch!) : undefined; return also?.files ? { files: { ...eyes?.files, ...also.files }, read: eyes?.read ?? '', env: (dir: string, env: Record<string, string>) => { const mine = eyes ? eyes.env(dir, env) : env; return also.env?.(dir, mine) ?? mine; } } : eyes; };
        const testing = !also?.trial && TESTS.test(command), go = (watched: boolean) => term.start(w.id, command, { userId: ctx.userId, timeoutMs: (seconds as number) * 1000, forBrain: true, strict: how(ctx), apartLifted: core.guards.lifted('apart', ctx), quiet: testing ? { ms: allTests(command) ? QUIET_MS : (seconds as number) * 1000, after: ONE_ENDED, soon: OVER_MS, over: (printed: string) => core.parts.checks?.over(w.id, command, printed) === true } : undefined, beside: lay(watched), trial: also?.trial });
        let run: RunInfo | undefined, blind = '';
        const onAbort = () => { if (run) void term.stop(run.id).catch(() => { /* already gone */ }); };
        // A trial works in a copy. Where the box lets it only look at the project, nothing there can change. Elsewhere what changes is most likely the person's own work.
        const was = also?.trial && term.rightsNow(w.id, how(ctx)) === 'reduced' && cutsNetwork() ? null : await past.before(ctx, w.id, !!also?.trial);
        ctx.signal.addEventListener('abort', onAbort);
        try {
          if (ctx.signal.aborted) throw new Error('Stopped.');
          // The look took a moment: the rights are still those the owner said yes to.
          if (shown.has(args) && shown.get(args) !== term.rightsNow(w.id, how(ctx))) throw new Error('The rights this command would get changed just before it began, so it was not run. Ask again.');
          run = go(!!watch); also?.trial?.started?.(run.id);
          let ended = await term.wait(run.id);
          if (watch && ended.exitCode && TOO_OLD.test(term.tail(run.id, 3000)) && !ctx.signal.aborted) { run = go(false); ended = await term.wait(run.id); blind = watch.length ? 'Nothing could be watched: this project is run by a version of Node older than 18.18.' : ''; }
          const id = run.id;
          return { ended, seconds: seconds as number, tail: chars => term.tail(id, chars), seen: !watch ? '' : blind || tellSeen(term.leftBeside(id), watch) };
        }
        finally { ctx.signal.removeEventListener('abort', onAbort); await past.after(was, !!also?.trial); }
      },
    };
    core.parts.terminal.door = door;
    /** What a model typed, as it can run here. The question, the rules and the run all get this one. */
    const typed = (args: Record<string, any>) => (typeof args.command === 'string' ? forThisPc(args.command) : args.command);
    /** What is to be watched inside the command: shown to the owner with it, because these values are worked out in the program. */
    const eyes = (args: Record<string, any>) => (Array.isArray(args.watch) && args.watch.length ? `\nand look inside at: ${args.watch.map(String).join(' | ')}` : '');
    /** Why a command is not run at all: it would hide what the project's tests have to say, and check_project says it in full. */
    const better = (args: Record<string, any>, ctx: ToolCtx): string | null => {
      // Tests are thrown away with delete_file, which asks once more and keeps a copy. A model took all tests of a project away here, and its steps were used up before it had written them anew.
      if (typeof args.command === 'string' && ctx.jobId && /^\s*(?:remove-item|ri|rm|del|erase)\s/i.test(args.command) && args.command.split(/[\s,;"']+/).some(p => { const f = p.replace(/\\/g, '/').replace(/^\.\/|\/$/g, ''); return isTest(f) || /^(?:tests?|__tests__|specs?)$/i.test(f); })) return 'This was not run, because it throws away tests, and they guard what works. Repair the code, or correct the one line of the test that is wrong. If a test file really has to go, use delete_file, which keeps a copy.';
      if (typeof args.command !== 'string' || !cutsTests(args.command) || !core.tools.offer(ctx, ['check_project']).length) return null;
      try { const tests = core.parts.checks?.project(findWorkspace(core, args.workspace, ctx).id).checks.find((c: any) => c.what === 'tests'); if (!tests || tests.needs) return null; } catch { return null; }
      return 'This was not run, because it cuts the output of the tests short, and then you do not see which ones failed and why. Use check_project instead: it runs the same tests and lists every failure with its file, line, message and code. For one test or one file, set "only".';
    };
    core.tools.register({
      name: 'run_command',
      title: 'Run a command',
      group: 'Commands',
      risk: 'run',
      alwaysAsk: true,          // a command can read and send anything the owner's account can: every one is shown first
      description: 'Runs one command line in a workspace folder on this PC, waits for it to end, and returns its exit code and the last part of what it printed. Use it to run tests, builds, installers or scripts for the project you are working on. '
        + `It is run by ${process.platform === 'win32' ? 'Windows PowerShell' : 'the sh or bash shell'}, with the workspace folder as the working folder. The owner is shown the exact command and approves it first, so keep it short and say plainly what it does. `
        + 'It cannot answer questions a program asks and cannot show full-screen programs, so use options that need no answers. To read or change files, use the file tools instead. '
        + 'Depending on the owner\'s settings and this PC, it may run with reduced rights, so that it cannot change most files outside the workspace folder; the owner sees which before approving.',
      parameters: { type: 'object', required: ['command'], properties: {
        workspace: { type: 'string', description: 'The name or id of the workspace to run in. Leave out to use the workspace this request is about.' },
        command: { type: 'string', description: 'The command line, exactly as it would be typed.' },
        watch: { type: 'array', items: { type: 'string' }, description: WATCH_SAYS },
        timeoutSeconds: { type: 'integer', description: 'Stop the command after this many seconds. 120 if left out, 600 at most.' },
      } },
      available: ctx => core.parts.terminal.usable(ctx),
      // The owner may stop being asked about one exact command in one workspace. A different command, or the same one elsewhere, asks.
      noAsk: (args, ctx) => !!better(args, ctx),
      trustKey: (args, ctx) => door.key(args.workspace, typed(args), ctx, eyes(args)),
      // Deleting files that were there before is asked about, as it is in delete_file.
      free(args, ctx) { const w = findWorkspace(core, args.workspace, ctx); return !takesAway(String(args.command), f => !!core.parts.mayGo?.(w, f, ctx, true)) && door.free(args.workspace, typed(args), ctx, eyes(args), BELOW_LIMIT); },
      warn: (_args, ctx) => door.warn(ctx),
      summary: (args, ctx) => door.summary(args, args.workspace, typed(args), ctx, eyes(args), BELOW_LIMIT),
      detail: (args, ctx) => door.below(args.workspace, typed(args), ctx, eyes(args)),
      async run(args, ctx) {
        const no = better(args, ctx); if (no) throw new Error(no);
        const r = await door.run(args, args.workspace, typed(args), args.timeoutSeconds ?? 120, ctx, eyes(args), BELOW_LIMIT, eyes(args) ? parseWatch(args.watch) : undefined);
        if (typeof r.ended.exitCode === 'number' && r.ended.state !== 'timed-out') core.parts.checks?.saw(ctx, r.ended.workspaceId, typed(args), r.tail(FULL), r.ended.exitCode, r.ended.startedAt);
        if (r.ended.workspaceId === ctx.workspaceId && !(r.ended.state === 'timed-out' && TESTS.test(args.command))) core.jobs.commanded(ctx.root ?? ctx.jobId, typed(args));
        // Tests that failed: what failed where comes first, and of what was printed only the beginning, where a test's own lines stand.
        const failed = r.ended.state === 'failed' && r.ended.exitCode ? core.parts.checks?.failures(r.ended.workspaceId, typed(args), r.tail(FULL), r.ended.exitCode) : null;
        if (failed) { const all = r.tail(FULL).trim(); return `${said(r.ended, r.seconds, all.length > HEAD ? `${all.slice(0, HEAD)}\n[The rest is left out. What failed is listed below.]` : all)}\n\n${failed}${r.seen && `\n\n${r.seen}`}`; }
        const over = r.ended.state === 'timed-out' && core.parts.checks?.over(r.ended.workspaceId, typed(args), r.tail(FULL)) === true, text = said(r.ended, r.seconds, r.tail(TAIL), over), stuck = r.ended.state === 'timed-out' && TESTS.test(args.command) ? core.parts.checks?.unfinished(r.ended.workspaceId, r.tail(TAIL), typed(args), ctx) : null;
        const none = r.ended.exitCode === 0 ? core.parts.checks?.none(r.ended.workspaceId, typed(args), r.tail(FULL)) : null;
        return [text, none ?? stuck, r.seen].filter(Boolean).join('\n\n');
      },
    });
  },

  state() {
    let running = 0;
    for (const t of live.values()) running += t.running();
    return { running };
  },

  async stop() {
    // A core that is closing has marked its line of work as closing: end that core's commands, not another's.
    const closing = [...live].filter(([c]) => c.jobs.closing);
    for (const [c, t] of closing.length ? closing : [...live]) { live.delete(c); await t.stopAll(); }
  },
};
