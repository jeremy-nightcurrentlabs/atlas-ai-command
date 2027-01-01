// The browser part: what a model uses to see its work the way a person would, beyond a single page (try_page).
//
//   try_site       starts a project's own server in its workspace, opens the site and uses it, then stops the server.
//                  It is a command like any other: reduced rights, and a question first unless the owner lets models
//                  work freely in that workspace. The browser reaches only the ports of that server.
//   open_website   opens a website in the same closed browser. The owner is asked, with the address and every step.
//                  It is signed in nowhere, keeps nothing, and cannot reach this PC or the home network.
//   get_chromium   asks the owner to install a separate Chromium, for projects whose own tests start a browser.
//                  The same thing is a button on the Tools and Workspace screens (chromium.ts).
//
// None of them is offered to a model on another PC.
import net from 'node:net';
import type { Part } from '../parts.ts';
import type { ToolCtx } from '../tools/types.ts';
import { Chromium } from '../chromium.ts';
import { aiLog } from '../log.ts';
import { MOST_STEPS, of, parseSteps, report, roomCommand, tryPage, type Site } from '../try-page.ts';

const WAIT = 60;                   // seconds a server gets to answer for the first time, if nothing else is said
const HERE = /^(localhost|127\.0\.0\.1)$/;
const STEPS = { type: 'array', items: { type: 'string' }, description: `What to do there, in order, up to ${MOST_STEPS}: "click Sign up", "type Maya in #name" (or in the field with that label), "press Enter", "double click", "drag A to B", "wait 500", "js document.title". Leave out to only open it.` };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Does something answer on this port of this PC? */
const answers = (port: number) => Promise.all(['127.0.0.1', '::1'].map(host => new Promise<boolean>(done => {
  const s = net.connect({ port, host, timeout: 1000 }); const end = (v: boolean) => { s.destroy(); done(v); };
  s.once('connect', () => end(true)); s.once('error', () => end(false)); s.once('timeout', () => end(false));
}))).then(l => l.some(Boolean));

function address(v: unknown): URL {
  let u: URL;
  try { u = new URL(String(v ?? '').trim()); } catch { throw new Error('The address must be complete, for example "http://localhost:5173/".'); }
  if (u.username || u.password) throw new Error('An address with a name or a password in it is not opened.');
  return u;
}
function sitePorts(args: Record<string, any>): { url: URL; ports: number[] } {
  const url = address(args.address);
  if (url.protocol !== 'http:' || !HERE.test(url.hostname) || !url.port) throw new Error('The address must be of a server on this PC with its port, for example "http://localhost:5173/". For a website on the internet use open_website.');
  const more = args.otherPorts ?? [];
  if (!Array.isArray(more) || more.length > 5) throw new Error('"otherPorts" is a list of up to 5 numbers.');
  const ports = [...new Set([Number(url.port), ...more])];
  if (ports.some(p => !Number.isInteger(p) || p < 1024 || p > 65535)) throw new Error('A port is a whole number from 1024 to 65535.');
  return { url, ports };
}

// Tests on a Linux machine as its administrator start the browser with an extra word; nothing else changes this.
export const browserTest: { command?: string[] | null } = {};

export const part: Part = {
  name: 'browser',
  install(d) {
    const core = d.core, terminal = core.parts.terminal, term = terminal.term;
    let told = 0;
    const chromium = new Chromium(core.paths.root, () => { const v = chromium.view(); if (v.doing && v.percent && Date.now() - told < 400) return; told = Date.now(); d.send('chromium', v); if (!v.doing) d.changed(); });
    core.parts.chromium = chromium;
    term.browser = () => chromium.forCommands();

    Object.assign(d.routes, {
      'GET /api/chromium': () => chromium.view(),
      'POST /api/chromium/install': (req: any) => { d.pin(req); if (!chromium.view().possible) throw d.fail(400, 'There is no Chromium for this kind of PC'); void chromium.install().then(() => core.store.logChange('owner', 'Chromium for tests installed', null, null), () => { /* said in the view */ }); return chromium.view(); },
      'POST /api/chromium/stop': () => { chromium.cancel(); return chromium.view(); },
      'POST /api/chromium/remove': (req: any) => { d.pin(req); try { chromium.remove(); } catch (e) { throw d.fail(409, (e as Error).message); } core.store.logChange('owner', 'Chromium for tests removed', null, null); return chromium.view(); },
    });

    const room = roomCommand(), mine = (ctx?: ToolCtx) => !ctx?.remote;
    const command = () => browserTest.command ?? room;
    let line: Promise<unknown> = Promise.resolve();              // one at a time
    const inLine = <T>(fn: () => Promise<T>): Promise<T> => { const p = line.then(fn); line = p.catch(() => {}); return p; };
    const visit = async (site: Site, steps: ReturnType<typeof parseSteps>, ctx: ToolCtx) => {
      const see = !!ctx.show && site.kind === 'here';
      const t = await tryPage({ start: '', site, steps, signal: ctx.signal, command: command(), pictures: see });
      if (see && t.pictures?.length) ctx.show!(t.pictures.map(p => ({ of: of(p.step, steps), data: p.data })));
      aiLog(ctx.jobId ?? '--------', site.kind === 'here' ? 'tried a site' : 'opened a website', { steps: steps.length, faults: t.faults.reduce((n, f) => n + f.times, 0), stuck: t.stuck !== undefined, refused: t.outside.length });
      return report(site.url, steps, t, site.kind === 'web' ? 'web' : 'here', !!ctx.show);
    };

    core.tools.register({
      name: 'try_site', title: 'Start a site and try it out', group: 'Browser', risk: 'run', alwaysAsk: true,
      description: 'For a project that needs a server (React, Vite, Next.js, Flask, Express and so on). Starts the server with the command you give, opens the address in a closed browser, does the steps and tells you after each one what the page shows and which faults it reported. Then it stops the server and shows you the last of what it printed. The browser reaches only the ports you name. For a plain HTML file use try_page.',
      parameters: { type: 'object', required: ['start', 'address'], properties: {
        workspace: { type: 'string', description: 'The name or id of the workspace. Leave out to use the one this request is about.' },
        start: { type: 'string', description: 'The command that starts the server, for example "npm run dev". It must keep running until it is stopped.' },
        address: { type: 'string', description: 'What to open, with the port, for example "http://localhost:5173/".' },
        otherPorts: { type: 'array', items: { type: 'integer' }, description: 'Other ports of the same project the page talks to, for example [3000] for its own API started by the same command.' },
        steps: STEPS,
        waitSeconds: { type: 'integer', description: `How long the server may take to answer for the first time. ${WAIT} if left out, 180 at most.` },
      } },
      available: ctx => !!room && mine(ctx) && term.where().some((w: any) => w.allowed),
      summary(args, ctx) {
        const w = terminal.find(args.workspace, ctx), rights = terminal.rights(w.id, ctx);
        return `${rights === 'reduced' ? 'Run with reduced rights in' : rights === 'full' ? 'Run with FULL rights in' : 'Will NOT run in'} "${w.name}": ${String(args.start)}   Then open ${String(args.address)} in a closed browser, and stop the command again.`;
      },
      detail: args => Array.isArray(args.steps) && args.steps.length ? `What it does in the browser:\n\n${args.steps.map(String).join('\n')}` : 'It only opens the page.',
      trustKey(args, ctx) { try { return typeof args.start === 'string' && args.start.trim() ? `${terminal.find(args.workspace, ctx).id}\n${args.start}` : null; } catch { return null; } },
      free(args, ctx) { const w = terminal.find(args.workspace, ctx); return !!w.free && terminal.rights(w.id, ctx) === 'reduced'; },
      async run(args, ctx) {
        const w = terminal.find(args.workspace, ctx), { url, ports } = sitePorts(args), steps = parseSteps(args.steps);
        if (typeof args.start !== 'string' || !args.start.trim()) throw new Error('The command that starts the server is needed.');
        if (args.start.length > 300) throw new Error('That command is too long to show the owner in full. Put the steps in a script file and run that.');
        const wait = Math.max(5, Math.min(180, args.waitSeconds ?? WAIT));
        return inLine(async () => {
          if (ctx.signal.aborted) throw new Error('Stopped.');
          // Only a server this trial started may be opened: whatever else runs on this PC is none of a model's business.
          for (const p of ports) if (await answers(p)) throw new Error(`Port ${p} is already used by another program on this PC. Let the server use another port, and give that port in the address.`);
          const run = term.start(w.id, args.start, { userId: ctx.userId, timeoutMs: (wait + 120) * 1000, ...terminal.rules(ctx) });
          const stop = () => { void term.stop(run.id).catch(() => { /* already gone */ }); };
          ctx.signal.addEventListener('abort', stop);
          let ended = false; const over = term.wait(run.id).then(() => { ended = true; });
          const printed = () => { const t = term.tail(run.id, 3000).trim(); return t ? `The last of what the server printed:\n${t}` : 'The server printed nothing.'; };
          try {
            const until = Date.now() + wait * 1000;
            while (!ended && !await answers(ports[0])) {
              if (ctx.signal.aborted) throw new Error('Stopped.');
              if (Date.now() > until) return `The server did not answer on port ${ports[0]} within ${wait} seconds, so nothing was opened. Check the port it really uses.\n\n${printed()}`;
              await sleep(300);
            }
            if (ctx.signal.aborted) throw new Error('Stopped.');
            if (ended) return `The command ended before anything answered on port ${ports[0]}, so nothing was opened.\n\n${printed()}`;
            let said: string;
            try { said = await visit({ url: url.href, kind: 'here', ports }, steps, ctx); } catch (e) { if (ctx.signal.aborted) throw e; said = (e as Error).message; }
            return `${said}\n\n${printed()}`;
          } finally {
            ctx.signal.removeEventListener('abort', stop);
            stop(); await Promise.race([over, sleep(8000)]);
          }
        });
      },
    });

    // A yes to a site counts for that site during the same answer. Scripts of the model are shown every time.
    const yes = new Map<string, Set<string>>();
    core.tools.on('job ended', (id: string) => yes.delete(id));
    const answerOf = (ctx: ToolCtx) => ctx.root ?? ctx.jobId ?? '';
    const runsScript = (args: Record<string, any>) => Array.isArray(args.steps) && args.steps.some(s => /^\s*js\b/i.test(String(s)));
    core.tools.register({
      name: 'open_website', title: 'Open a website', group: 'Browser', risk: 'outside', outside: true, reads: () => '',
      description: 'Opens a website on the internet in a closed browser that is signed in nowhere, does the steps you give and tells you what the page shows after each one. Use it to read documentation or to look at a page that needs a real browser. Never type passwords or anything private. It cannot reach this PC or the home network; for a site on this PC use try_site.',
      parameters: { type: 'object', required: ['address'], properties: { address: { type: 'string', description: 'The complete address, for example "https://example.com/docs".' }, steps: STEPS } },
      available: ctx => !!room && mine(ctx),
      // What a yes counts for is said as it is: the registry asks each time where others' words came into the answer, or where no yes can last.
      summary(args, ctx) {
        const u = address(args.address), say = (...rest: string[]) => [`Open ${u.href} in a closed browser.`, ...rest].join(' '); // whole sentences, so each can be translated
        if (runsScript(args)) return say('It runs a script of the model there, and Atlas asks you about each one.');
        if (core.tools.marks(ctx).wary) return say('This answer has read words that others wrote, so Atlas asks you each time.');
        return !answerOf(ctx) || !core.guards.mayBeFree(ctx) ? say('Atlas asks you each time.') : say(`Your yes counts for ${u.host} for the rest of this answer.`, 'Only for a script, or after an email was read, does Atlas ask again.');
      },
      detail: args => Array.isArray(args.steps) && args.steps.length ? `What it does there. Whatever it types is sent to that site:\n\n${args.steps.map(String).join('\n')}` : 'It only opens the page and reads it.',
      free: (args, ctx) => !!answerOf(ctx) && !runsScript(args) && !!yes.get(answerOf(ctx))?.has(address(args.address).host),
      async run(args, ctx) {
        const u = address(args.address), steps = parseSteps(args.steps);
        if (!/^https?:$/.test(u.protocol)) throw new Error('Only addresses that start with https:// or http:// can be opened.');
        if (answerOf(ctx)) { yes.set(answerOf(ctx), (yes.get(answerOf(ctx)) ?? new Set()).add(u.host)); }
        return inLine(() => visit({ url: u.href, kind: 'web' }, steps, ctx));
      },
    });

    core.tools.register({
      name: 'get_chromium', title: 'Install Chromium for tests', group: 'Browser', risk: 'outside', alwaysAsk: true,
      get description() {
        const how = 'Commands find it in the setting CHROME_PATH; Puppeteer finds it by itself; for Playwright give launchOptions: { executablePath: process.env.CHROME_PATH }. Start it with the argument --no-sandbox.';
        return chromium.exe() ? `Chromium for the browser tests of projects is installed. ${how} Use this only to be told so again.` : `Asks the owner to download and install a Chromium, for a project whose own tests start a browser (Playwright, Puppeteer). Not needed for try_page, try_site or open_website. ${how}`;
      },
      parameters: { type: 'object', properties: {} },
      available: ctx => mine(ctx) && chromium.view().possible && term.where().some((w: any) => w.allowed),
      free: () => !!chromium.exe(),
      summary: () => { const v = chromium.view(); return `Download Chromium ${v.version} from Google (${v.megabytes} MB) and install it for browser tests in your workspaces.`; },
      detail: () => { const v = chromium.view(); return `It is Google's "Chrome for Testing", without a window. Atlas checks that it is exactly the file it should be.\nIt goes into this folder: ${v.folder}\nYour own browser is not touched. You can remove it on the Tools screen.`; },
      async run(_args, ctx) {
        const had = !!chromium.exe(), stop = () => chromium.cancel();
        ctx.signal.addEventListener('abort', stop);
        try { await chromium.install(); } finally { ctx.signal.removeEventListener('abort', stop); }
        if (!had) core.store.logChange('owner', 'Chromium for tests installed', null, null);
        return `Chromium ${chromium.view().version} is installed. In commands, CHROME_PATH and PUPPETEER_EXECUTABLE_PATH hold where it is. For Playwright give launchOptions: { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] }, and do not run "playwright install".`;
      },
    });
  },
  state() { return {}; },
};
