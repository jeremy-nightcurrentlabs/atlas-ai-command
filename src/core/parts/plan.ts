// The list an answer works through: one line for each thing the person asked for. A model likes to say that everything works
// after trying the first two things. So a line can only be ticked together with what was seen, and not while a change is still
// untried; an answer that ends with open lines is sent back; and the person sees which lines nobody confirmed.
// A line about a web page, a program or a server is not ticked on the model's word: Atlas runs the check given with it (proof.ts,
// trials.ts), and runs the checks of ticked lines again when code changed after them.
// For work with more than two wishes Atlas makes the list itself, out of the words of the request (wishes.ts): a model forgets the
// small ones. gate.ts holds the words and rules, and here is what runs.
import fs from '../rooms/fs.ts';
import type { Part, PartDeps } from '../parts.ts';
import type { Job, PlanLine } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { aiLog } from '../log.ts';
import { FORMS, judge, ownCheck, ready, sameCheck, type Check, type Verdict } from '../proof.ts';
import { PAGE_FORM, PROGRAM_FORM, alike, byRun, flat, formOf, given, NOT_RUN, openIn, openWords, planText, rowsFrom, same, setAside, testsRan, wishes, type Forms, type Row } from '../gate.ts';
import { ASKS, HTML, addressOf, served } from '../served.ts';
import { MOST_WISHES, asksTests, kindOf, lineOf, noTestRan, oneChange, testRun, wishesOf } from '../wishes.ts';
import { odd } from '../trials.ts';
import { asked as wordsOf } from './first-look.ts';

/** Begins what is said when Atlas ran the checks of the list by itself after a change. */
export const CHECKED_AGAIN = 'Atlas ran the checks of your list again';
const MOST_LINES = 20;
// How often an answer that wants to end is sent back: twice, and after that only while something moved since the last time.
const MOST_BACK = 5, STILL_BACK = 2;
// How many checks of one line may be unreadable. By its third list a model had learned to write good ones, and with a limit of two nobody read them.
const MOST_VAIN = 4;
// How often the checks are run again after a change without the model asking: each time takes some seconds.
// After that only after every third change: a song was broken again by one of the last changes, and nobody looked any more.
const MOST_AGAIN = 14, MOST_LATER = 60;
// One check may take this long, and all checks of one go together that long: a page caught in a loop must not hold up the answer.
const ONE_CHECK = 60_000, ALL_CHECKS = 150_000;
// Programs are tried in a copy of the folder each, and servers take a port: only a few at once.
const AT_ONCE = 3;
const TRIES = new Set(['try_page', 'try_site', 'try_program', 'run_command', 'check_project']);
const CODE = /\.(html?|css|m?[jt]sx?|cjs|py|java|cs|c|cc|cpp|go|rs|rb|php|vue|svelte|sh|ps1)$/i;
const SEEN = /\b(?:colou?rs?|patterns?|animat\w*|flash\w*|lights?|lamps?|bulbs?)\b/i;
/** Steps of the newest try that changed nothing one can see. See try-page.ts for the words. */
function still(job: Job, lines: PlanLine[]): string[] {
  const said = (job.messages ?? []).findLast(m => m.role === 'tool' && (m.name === 'try_page' || m.name === 'try_site'))?.content ?? '';
  const drawn = /This page draws on a canvas/.test(said) || lines.some(l => SEEN.test(l.what));      // where words are what a page is about, a changed text is a change
  return said.split(/\n+(?=STEP \d+: )/).filter(p => /^STEP \d+: (?:press|click|hold)\b/.test(p) && (/NOTHING CHANGED/.test(p) || (/ONLY THE TEXT CHANGED/.test(p) && drawn)) && !/a small change can be missed/.test(p)).map(p => p.split('\n')[0].replace(/ NOTHING CHANGED.*$/, '').replace(/\.$/, '').slice(0, 90)).slice(0, 6);
}

/** A page the model made only to try something with, such as verify.html. Taken for the work itself, it kept a finished repair of a small library going for ten more minutes: every line of the list was to be proved on it. */
const SCRATCH = /(?:^|[\\/._-])(?:verify|check|tests?|try|tmp|temp|scratch|debug|probe|smoke)(?:[\d._-][^\\/]*)?\.html?$/i;
/** Unless the person named it: then it is the work. */
export const scratch = (p: string, job?: { messages?: { role: string; own?: boolean; content: string }[] }) => SCRATCH.test(p) && !job?.messages?.some(m => m.role === 'user' && !m.own && m.content.toLowerCase().includes(p.split(/[\\/]/).pop()!.toLowerCase()));
function install(d: PartDeps) {
  const { core } = d, { tools, jobs } = core;
  /** Changes nobody has tried yet, for each answer. */
  const untried = new Set<string>(), hard = new Set<string>(), tested = new Set<string>(), back = new Map<string, number>(), redone = new Map<string, number>();
  /** A change is announced only when the tool has ended. Checks that ran before that belong to the changed code already. */
  const counted = new Set<string>();
  // How often code changed in each answer, so that a check is known to be older than the code; and the lines a model was asked once to give a check for.
  const rev = new Map<string, number>(), asked = new Map<string, Set<string>>();
  /** How often a check of a line could not be carried out. After MOST_VAIN times the line goes by the model's word, so that nobody is kept busy with a check that never works. */
  const vain = new Map<string, Map<string, number>>();
  /** What the model was told about once: how lines are checked, and that some stand on its word alone. moved: how things stood when it was sent back last. */
  const taught = new Set<string>(), doubted = new Set<string>(), moved = new Map<string, string>(), heard = new Map<string, number>(), told = new Set<string>();
  /** How often in a row no page could be opened at all, in each answer. After the third time nobody is asked for checks of pages any more. */
  const shut = new Map<string, number>();
  const canProve = (ctx: ToolCtx) => !!core.parts.pages?.room && (shut.get(ctx.jobId ?? '') ?? 0) < 3 && tools.offer(ctx, ['try_page']).length > 0;
  const mayRun = (ctx: ToolCtx) => { try { return !!core.parts.trials?.may(ctx); } catch { return false; } };
  const able = (check: Check, ctx: ToolCtx) => (check.program ? mayRun(ctx) : canProve(ctx));
  const maySite = (ctx: ToolCtx) => !!core.parts.served?.may(ctx);
  /** What starts the server of this work, as far as the list knows. */
  const startsOf = (job: Job): string[] => (job.plan ?? []).flatMap(l => [l.check?.start ?? '', ...(l.check?.program ?? []).map(p => /^start\s+(?!again\b)(.+)/i.exec(p)?.[1] ?? '')]).filter(Boolean);
  /** A check whose page comes from a server of the project gets its address and the command that starts it. Others stay as they are. */
  const placed = <T extends Check | null | undefined>(check: T, job: Job, ctx: ToolCtx, more: string[] = []): T => (check ? (core.parts.served?.of(check, ctx, [...more, ...startsOf(job)]) as T | null) ?? check : check);
  /** Some lines say themselves how they are checked. The page stays the one it was, with its server. */
  const own = (what: string, check: Check | null | undefined, page?: string): Check | null => { const c = ownCheck(what, check?.page || page); return c && check && served(check) ? { ...c, ...(check.start ? { start: check.start } : {}), ...(check.before ? { before: check.before } : {}) } : c; };
  let running = 0; const line: (() => void)[] = [];
  /** Runs the check of a program or server, or of a page that comes from one. The same answers as for a page. */
  async function tryProgram(job: Job, ctx: ToolCtx, what: string, check: Check, until: number, again: boolean): Promise<Verdict & { cannot?: boolean; late?: boolean }> {
    while (running >= AT_ONCE) await new Promise<void>(r => { line.push(r); });
    running++;
    try {
      if (ctx.signal.aborted) throw ctx.signal.reason ?? new Error('aborted');
      if (until - Date.now() < 3000) return { ok: false, late: true, facts: 'there was no time left to check this one. Send it again' };
      const end = Math.min(until, Date.now() + ONE_CHECK), v = check.program ? await core.parts.trials.run({ program: check.program }, ctx, { until: end }) : await core.parts.served.prove(what, check, ctx, end);
      aiLog(job.id, 'checked a line of the list', { holds: v.ok, steps: (check.program ?? check.steps).length, again, program: true });
      if (v.ok && check.program && asksTests(what) && noTestRan(v.facts)) return { ok: false, facts: `there was not one test in that run. ${v.facts}` };
      const strange = v.ok && check.program ? odd(v.facts, `${what}\n${said(job).join('\n')}`) : ''; return strange ? { ok: false, facts: `${strange}. ${v.facts}` } : v;
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      return { ok: false, hint: true, facts: `the check could not be carried out: ${String((e as Error).message ?? '').slice(0, 300)}` };
    } finally { running--; line.shift()?.(); }
  }
  /** Runs one check on a freshly opened page. hint: the check itself was not good enough. cannot: no page can be opened here after all. */
  async function prove(job: Job, ctx: ToolCtx, what: string, check: Check, until: number, again: boolean): Promise<Verdict & { hint?: boolean; cannot?: boolean; late?: boolean }> {
    if (check.program) return tryProgram(job, ctx, what, check, until, again);
    if (served(check)) return maySite(ctx) ? tryProgram(job, ctx, what, check, until, again) : { ok: false, hint: true, facts: 'give "page", the page to open, for example "index.html"' };
    if (!isThere(check.page, ctx) && /\.html?$/i.test(check.page)) return { ok: false, late: true, facts: `${check.page} could not be tried: there is no such file yet. Write it first, then send this line again` };
    let r; try { r = ready(what, check); } catch (e) { return { ok: false, hint: true, facts: String((e as Error).message) }; }
    if (until - Date.now() < 3000) return { ok: false, late: true, facts: 'there was no time left to check this one. Send it again' };
    try {
      const w = core.parts.pages.find(undefined, ctx);
      const v = judge(r, (await core.parts.pages.trial(w, check.page, r.steps, ctx, false, Math.min(ONE_CHECK, until - Date.now()), true, r.wants.some(x => x.kind === 'looks' || x.kind === 'each'))).trial);
      aiLog(job.id, 'checked a line of the list', { holds: v.ok, steps: r.steps.length, again });
      shut.delete(job.id); return v;
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      const why = String((e as Error).message ?? '').slice(0, 200);
      if (/closed room/.test(why)) shut.set(job.id, (shut.get(job.id) ?? 0) + 1);
      return { ok: false, cannot: /closed room/.test(why), facts: `${check.page} could not be tried: ${why}` };
    }
  }
  /** Can the tests be run in this answer at all? In a folder without the right to run commands they cannot. */
  const runnable = (ctx: ToolCtx) => mayRun(ctx) || tools.offer(ctx, ['check_project', 'run_command']).length > 0;
  /** Lines that ask for tests stand as the newest run of them does, whatever a model or a check of a page says. */
  const byTests = (job: Job) => {
    const t = testsRan(job.ran), now = rev.get(job.id) ?? 0;
    for (const l of job.plan ?? []) {
      if (!byRun(l) || (!t && !l.done && !l.failed)) continue;
      l.done = !!t?.ok; delete l.by; delete l.seen; delete l.rev; delete l.failed; delete l.check;
      if (t?.ok) Object.assign(l, { by: 'atlas', seen: t.says, rev: now }); else if (t) l.failed = t.says;
    }
  };
  const isThere = (page: string, ctx: ToolCtx) => { if (addressOf(page) !== null) return true; try { return fs.existsSync(core.workspaces.resolve(core.parts.pages.find(undefined, ctx), page)); } catch { return false; } };
  const canTry = (ctx: ToolCtx) => tools.offer(ctx, [...TRIES]).length > 0;
  const fields = (c: Check) => (c.program ? '"try"' : PAGE_FORM);
  const tell = (job: Job) => d.send('plan', { jobId: job.id, plan: job.plan });
  /** For the report at the end of the answer (report.ts): how the lines stand that Atlas tried on a page, all in one. proved: something was measured just now. */
  const note = (job: Job, proved: boolean) => {
    if (!proved) return;
    const l = wishes(job.plan ?? []), now = rev.get(job.id) ?? 0, good = l.filter(x => x.done && x.by === 'atlas' && x.rev === now), bad = l.filter(x => !x.done && x.failed);
    if (!good.length && !bad.length) return;
    jobs.saw(job.id, { what: 'page', command: [...new Set([...good, ...bad].map(x => x.check?.page).filter(Boolean))].join(', '), scope: good.length + bad.length === wishes(l).length ? 'all' : 'some', state: bad.length ? 'failed' : 'passed', passed: good.length, failed: bad.length, names: bad.map(x => x.what) });
  };
  const measured = (v?: { hint?: boolean; cannot?: boolean; late?: boolean }) => !!v && !v.hint && !v.cannot && !v.late;
  tools.on('used', (u: { tool: string; ok: boolean; jobId?: string; root?: string }) => {
    const id = u.root ?? u.jobId; if (!id || !u.ok) return;
    if (TRIES.has(u.tool)) untried.delete(id);
  });
  // Only what runs or is shown has to be tried. Notes and lists are finished when they are written.
  jobs.on('touched', (job: Job, files: string[]) => { if (files.some(f => CODE.test(f) && !scratch(f, job))) { const id = job.helperOf ?? job.id; if (counted.delete(id)) return; untried.add(id); rev.set(id, (rev.get(id) ?? 0) + 1); const main = jobs.live.get(id); if (main) put(main); } });
  // What the person adds while the work goes on has wishes too.
  jobs.on('heard', (job: Job) => {
    const n = (job.added ?? 0) - (heard.get(job.id) ?? 0); heard.set(job.id, job.added ?? 0);
    if (n <= 0 || !job.plan?.some(l => l.own)) return;
    const text = said(job).slice(-n).join('\n\n'), more = kindOf(text) === 'talk' ? [] : wishesOf(text).map(lineOf).filter(w => !job.plan!.some(l => same(l.what, w)));
    if (more.length) { job.plan = [...job.plan, ...more.map(ownLine)]; tell(job); }
  });
  tools.on('job ended', (id: string) => { untried.delete(id); hard.delete(id); tested.delete(id); back.delete(id); redone.delete(id); counted.delete(id); rev.delete(id); asked.delete(id); vain.delete(id); taught.delete(id); doubted.delete(id); moved.delete(id); heard.delete(id); told.delete(id); shut.delete(id); });

  /** How to find out whether a line is really finished. Said when the list is made, because that is when it is read. */
  const LET = 'You need not try each line yourself first: send all lines in one go, each with its check, and Atlas tries them all at once. ';
  const HOW = (can: boolean, l: PlanLine[], f: Forms) => f.program && !f.page ? `Give each finished line a check with ${PROGRAM_FORM}. Atlas runs it in a copy of the folder and tells you what came out. Check the result itself: the right numbers, the right entries, still there after a restart, and what happens with empty or wrong input.` : `Before you tick a line, try it as the person would: open the page anew, with nothing pressed before, and do only what the line says. Check the result itself, not a message that says it is done: the right numbers, the right entries, still there after a reload, and what happens with empty or wrong input. What starts must also stop, sound included. ${LET}When a try reports ${l.some(x => SEEN.test(x.what)) ? '"ONLY THE TEXT CHANGED" or ' : ''}"NOTHING CHANGED" for the step that should show it, the line is not finished. ${l.some(x => /\b(?:notes?|tune|melody|song|music)\b/i.test(x.what)) ? 'Compare the notes it lists with the tune that was asked for. ' : ''}A line such as "repair what is wrong" is finished only when you have gone through all other lines and looked for faults in each.`.replace(LET, can ? LET : '');
  tools.register({
    name: 'keep_plan', title: 'Keep the list of what was asked', group: 'Everyday', risk: 'look',
    description: 'Keeps the list of what the person asked for, so that nothing is forgotten. The person sees it. When Atlas made the list already, use the number of a line in "n" and leave "what" out. Else, for more than two wishes, begin with one line for each single thing asked for, in the person\'s words. Send only the lines that are new or finished or have another check; the others stay as they are. For each finished line set "done" and say in "seen" what you saw that proves it, such as "added two tasks and ticked one: the page says 1 open". Reading the code is not seeing. For a line about a program or server, give "try" instead of "seen": Atlas runs it and ticks the line itself, or tells you what came out. Example: {"n": 3, "done": true, "try": ["run node tool.mjs add 2 3", "says 5", "exit 0"]}.' + (core.parts.pages?.room ? ' For a line about a web page, give "page", "steps" and "expect" with it instead of "seen": Atlas then opens the page anew, does the steps and ticks the line itself, or tells you what it measured. Example: {"what": "a ticked task counts as done", "done": true, "page": "index.html", "steps": ["type Milk in #new", "press Enter", "click #list input"], "expect": "text: 0 open"}.' : ''),
    parameters: { type: 'object', required: ['lines'], properties: { lines: { type: 'array', description: `The lines of the list, up to ${MOST_LINES}. Later only those that change.`, items: { type: 'object', properties: {
      n: { type: 'number', description: 'The number of a line that is on the list.' }, what: { type: 'string', description: 'For a new line: one thing the person asked for.' }, done: { type: 'boolean', description: 'true when it is finished and was seen to work.' }, seen: { type: 'string', description: 'For a finished line: what you did and what you saw.' },
      page: { type: 'string', description: 'For a line about a web page: the page Atlas opens to check it, for example "index.html", or "/" when it comes from a server of the project.' }, start: { type: 'string', description: 'For a page that comes from a server: the command that starts it, for example "node server.mjs". Leave out when package.json says it.' }, before: { type: 'array', items: { type: 'string' }, description: 'For a page that comes from a server: what is done first, such as ["POST /api/items {"name":"Milk"}"].' }, steps: { type: 'array', items: { type: 'string' }, description: 'What Atlas does on the freshly opened page, as in try_page, for example ["press Space", "click Stop"] or ["drag Milk to #done", "press Ctrl+Z"]. Only what this line needs.' },
      expect: { type: 'string', description: `What must be true after the steps: ${FORMS}. Several: separate them with commas.` },
      try: { type: 'array', items: { type: 'string' }, description: 'For a line about a program or server: what Atlas does and what must come out, in order. "file NAME: content", "run COMMAND", "start COMMAND" for a server, "GET /path", "POST /path {json}", then "says TEXT", "exit 0", "status 200", "json a.b = VALUE".' },
      skip: { type: 'string', description: 'Only for a line Atlas made that asks for nothing: why it is mere background. The person sees it.' } } } } } },
    available: ctx => ctx.isOwner && !!ctx.workspaceId && !ctx.root,
    summary: () => 'Keep the list of what was asked',
    async run(a, ctx) {
      const job = ctx.jobId ? jobs.live.get(ctx.jobId) : undefined;
      if (!job) throw new Error('A list can only be kept by an answer in a workspace.');
      const old = job.plan ?? [], says: string[] = [], all = rowsFrom(a.lines, old, says), rows = all.filter(r => !r.skip), aside = setAside(all.filter(r => r.skip), old, says);
      if (!all.length) throw new Error(says.join(' ') || '"lines" must have at least one line, each with "what", or with "n" for a line that is on the list.');
      const stale = untried.has(job.id) && canTry(ctx), can = canProve(ctx), now = rev.get(job.id) ?? 0, until = Date.now() + ALL_CHECKS;
      // An answer that changed a web page is asked once, for each line, to let Atlas check it.
      const page = pageOf(job), forms = formsFor(job, ctx);
      const ask = forms.page || forms.program, was1 = asked.get(job.id) ?? new Set<string>(), word: string[] = []; asked.set(job.id, was1);
      const tries = vain.get(job.id) ?? new Map<string, number>(); vain.set(job.id, tries);
      for (const l of rows) if (l.check && !l.check.program && !l.check.page && page) l.check.page = page;      // left out: the page that is being made is meant
      // Only a run of the tests says something about tests. That a page opens does not.
      for (const l of rows) if (asksTests(l.what)) { const program = testRun(l.check?.program); l.check = program ? { ...l.check!, program } : null; }
      const starts = rows.flatMap(l => (l.check?.program ?? []).map(p => /^start\s+(?!again\b)(.+)/i.exec(p)?.[1] ?? '')).filter(Boolean); for (const l of rows) l.check = placed(l.check, job, ctx, starts);
      const times = (key: string) => { const n = (tries.get('failed ' + key) ?? 0) + 1; tries.set('failed ' + key, n); return n; };
      const failed = (key: string) => tries.get('failed ' + key) ?? 0;
      // A model sent its first list with every line ticked, and told what it had seen, before it had done anything at all.
      if (rows.some(l => l.done && !l.check) && !job.touchedAny?.length && !job.messages?.some(m => m.role === 'tool' && !/^(?:keep_plan|how_to|read_|list_|search_|code_|find_)/.test(m.name ?? '')) ) { for (const l of rows) if (!l.check) { l.done = false; l.seen = ''; } says.push('Nothing was ticked: in this answer nothing was changed or tried yet. A line is ticked only after the work is done and was seen to work. Do the first line now'); }
      const next: PlanLine[] = [];
      /** The line keeps where it comes from, whatever happens to it. */
      const add = (l: PlanLine, was?: PlanLine) => { next.push(was?.own && l !== was ? { ...l, own: true, ...(was.part === undefined ? {} : { part: was.part }) } : l); };
      // All checks of this list start together, so that the model waits only as long as the slowest few take.
      const checkFor = (l: Row, was?: PlanLine) => {
        const key = l.what.toLowerCase(); if ((tries.get(key) ?? 0) >= MOST_VAIN || (!l.check && l.done && l.seen && failed(key) >= 3)) return undefined;
        if (asksTests(l.what)) { const c = l.check ?? (was?.check?.program ? was.check : undefined); return c && able(c, ctx) ? c : undefined; }
        const c = l.check?.program ? l.check : placed(own(l.what, l.check ?? (served(was?.check) ? was!.check : null), page), job, ctx) ?? l.check ?? was?.check;      // some lines say themselves how they are checked, better than a model thinks of it
        return c && able(c, ctx) ? c : undefined;
      };
      const holds = (was: PlanLine | undefined, check: Check) => !!was?.done && was.by === 'atlas' && was.rev === now && sameCheck(check, was.check);
      // A line Atlas confirmed that comes back open, without a word why, is looked at again: one that worked was left open to the end.
      for (const l of rows) { const { was } = l; if (!l.done && !l.check && !l.seen && was?.done && was.by === 'atlas' && was.check) l.done = true; }
      const idle = !job.touchedAny?.length && job.commandAt === undefined;      // a check of a program that is still to be written waits until it is
      const results: (Awaited<ReturnType<typeof prove>> | undefined)[] = await Promise.all(rows.map(l => { const { was } = l, check = checkFor(l, was); return (check?.program || served(check)) && idle && !l.done ? { ok: false, late: true, facts: 'nothing is written yet' } : check && (l.done || l.check) && !holds(was, check) ? prove(job, ctx, l.what, check, until, false) : undefined; }));
      for (const [i, l] of rows.entries()) {
        const { was } = l, open: PlanLine = { what: l.what, done: false, ...(was?.check ? { check: was.check } : {}), ...(was?.failed ? { failed: was.failed } : {}) };
        // A line that once had a check keeps it: only Atlas's result confirms such a line, also when the model leaves the check out later.
        const key = l.what.toLowerCase(), check = checkFor(l, was);
        if (asksTests(l.what) && !check) {
          add(was ?? open, was);
          if (l.done && !testsRan(job.ran)) says.push(`"${l.what}" was not ticked: nobody has run the tests since the last change. ${runnable(ctx) ? 'Run all of them now with check_project: Atlas ticks the line itself when they pass.' : `They cannot be run in this folder, so leave the line open. ${NOT_RUN}`}`);
          continue;
        }
        // A check that comes without "done" is run all the same: 24 of them were passed over in silence, and the model got no further. One for a page that is not there yet is kept for later.
        if (l.check && results[i]?.late && usable(l.what, l.check)) open.check = l.check;
        if (!l.done && (!l.check || !check || (results[i]?.late && (check.program || served(check) ? idle : !isThere(check.page, ctx))))) { add(was?.done && was.by === 'atlas' && was.rev === now ? was : open, was); if (l.check && !check && able(l.check, ctx)) says.push(`"${l.what}" was not checked: Atlas does not check this line any more. If you tried it and it works, tick it without ${fields(l.check)}, and say in "seen" what you did and what you saw.`); continue; }
        if (check) {
          if (holds(was, check)) { next.push(was!); continue; }
          const v = results[i]!;
          if (v.ok) { add({ what: l.what, done: true, seen: v.facts, by: 'atlas', check, rev: now }, was); continue; }
          if (!v.cannot) {
            // It was confirmed on this very code, and only the new check cannot be read.
            if (v.hint && was?.done && was.by === 'atlas' && was.rev === now) { next.push(was); continue; }
            if (v.hint) tries.set(key, (tries.get(key) ?? 0) + 1);
            const n = tries.get(key) ?? 0;
            if (v.hint && n > 1) { says.push(`"${l.what}" was not checked: ${v.facts}. ${n >= MOST_VAIN ? 'Atlas does not check this line any more. If' : 'Repair the check, or, if'} you tried it and it works, send the line without ${fields(check)}, and say in "seen" what you did and what you saw.`); add(open, was); }
            else if (v.hint || v.late) { says.push(`"${l.what}" was not checked: ${v.facts}`); add(open, was); }
            else { says.push(`"${l.what}" does NOT work yet. ${check.program ? 'Atlas ran the check in a copy of the folder, and this came out' : `Atlas ${served(check) ? 'started the server and ' : ''}opened ${check.page} anew, did the steps and measured`}: ${v.facts}. ${times(key) >= 3 ? `That was the third time. If the check is wrong and you saw it done right, send the line without ${fields(check)}, and say in "seen" what you did and what you saw. If ${check.program ? 'the program' : 'the page'} is wrong, leave the line open, go on with the others, and say so in your answer.` : `Repair ${check.program ? 'the program' : 'the page'}, or the check if that asks for the wrong thing, then tick it again.`}`); add({ what: l.what, done: false, check, failed: v.facts }, was); }
            continue;
          }
        }
        if (was?.done && (!l.seen || same(l.seen, was.seen ?? ''))) next.push(was);
        else if (!l.seen) {
          // The same sentence four lists running kept a finished page from ending. So the second time it says why no check runs, and how to go on.
          const n = (tries.get('seen ' + key) ?? 0) + 1; tries.set('seen ' + key, n);
          says.push(`"${l.what}" was not ticked: ${n < 2 ? '' : `Atlas ${(tries.get(key) ?? 0) >= MOST_VAIN ? 'does not run a check for this line any more' : 'has no check for this line'}, so the tick alone is not enough. `}say in "seen" what you did and what you saw.${n < 2 ? '' : ' If you did not see it work, leave it open and name it in your answer. Do not send it like this again.'}`); add(open, was);
        }
        else if (ask && !tries.get(key) && failed(key) < 3 && !was1.has(l.what.toLowerCase())) { was1.add(l.what.toLowerCase()); word.push(`"${l.what}"`); add(open, was); }
        else if (stale) { says.push(`"${l.what}" was not ticked: you changed files since you last tried the work. Try it again first.`); add(open, was); }
        else add({ what: l.what, done: true, seen: l.seen }, was);
      }
      if (word.length) says.push(`Not ticked yet: ${word.join(', ')}. ${forms.program ? `Nobody but you has seen these work. Send each with a check, ${formOf(forms)}, and Atlas runs it. If one cannot be checked like that, send it again as it is.` : `If a line is about the page, send it with ${PAGE_FORM}, so that Atlas checks it. If it cannot be checked on a page, send it again as it is.`}`);
      // A line that is still open does not go away because the model stopped naming it. The same line in other words may take its place.
      next.push(...aside);
      const fresh = next.filter(n => !old.some(o => same(o.what, n.what))), took = new Map<PlanLine, number>(), room = MOST_LINES + old.filter(l => l.own).length;
      for (const [at, o] of old.entries()) if (!o.done && !next.some(n => same(n.what, o.what))) {
        // A line Atlas made stays under its number, and nothing takes its place.
        if (o.own) { next.push(o); continue; }
        const k = fresh.findIndex(n => alike(n.what, o.what));
        if (k >= 0) { took.set(fresh[k], at); fresh.splice(k, 1); continue; }
        if (next.length < room) { next.push(o); says.push(`"${o.what}" is still open, so it stays on the list.`); }
        else says.push(`"${o.what}" is still open, but the list is full. Do not forget it.`);
      }
      // Nor does one that is finished, unless it stands there in other words. So the model sends only what changes: writing nine lines anew for the check of one took 20 seconds each time.
      for (const [at, o] of old.entries()) if (o.done && !next.some(n => same(n.what, o.what))) { const k = o.own ? -1 : fresh.findIndex(n => alike(n.what, o.what)); if (k >= 0) took.set(fresh[k], at); else if (o.own || next.length < room) next.push(o); }
      const place = (l: PlanLine) => { const k = old.findIndex(o => same(o.what, l.what)); return k < 0 ? took.get(l) ?? old.length : k; };
      next.sort((a, b) => place(a) - place(b));
      const doubt = next.some(l => l.done && l.by !== 'atlas' && !old.some(o => o.done && same(o.what, l.what))) ? still(job, next) : [];
      if (doubt.length) says.push(`In your last try these steps changed nothing on the page that one can see: ${doubt.join('; ')}. If a line you ticked is about one of them, it does not work yet: send that line again, open, and repair it.`);
      job.plan = next; byTests(job); tell(job); note(job, results.some(measured));
      const open = openIn(next).length, first = !taught.has(job.id) && !old.some(l => !l.own), long = next.length > MOST_LINES, sent = new Set(all.map(l => l.what)); taught.add(job.id);
      return `The list now, ${open ? `${open} open` : 'all done'}${long ? ', without the finished lines you did not send' : ''}:\n${planText(next, l => !long || (!l.done && !l.skip) || sent.has(l.what))}${says.length ? '\n\n' + says.join('\n') : ''}${!open && next.some(l => l.by === 'atlas') ? '\n\nEverything is ticked. If the request asks for nothing more, do not try or change anything else: write your answer now, in a few sentences.' : ''}${first ? '\n\n' + HOW(can, next, forms) : ''}`;
    },
  });

  /** The model wants to end its answer. What it still has to do, or null. */
  /** Code changed after lines were confirmed by Atlas: their checks are run again. Gives back what no longer holds, with what was measured. */
  async function recheck(job: Job, ctx: ToolCtx): Promise<string[]> {
    byTests(job);
    const now = rev.get(job.id) ?? 0, due = (job.plan ?? []).filter(l => l.done && l.by === 'atlas' && l.check && l.rev !== now && able(l.check, ctx)), broke: string[] = [];
    if (!due.length) return broke;
    const until = Date.now() + ALL_CHECKS;
    let all; try { all = await Promise.all(due.map(l => prove(job, ctx, l.what, l.check!, until, true))); } catch { return broke; }      // stopped
    for (const [i, l] of due.entries()) {
      const v = all[i];
      if (v.ok) { l.rev = now; l.seen = v.facts; }
      else if (v.cannot || v.late || v.hint) { if (!/^before the last change: /.test(l.seen ?? '')) l.seen = `before the last change: ${l.seen ?? ''}`.slice(0, 600); }
      else { l.done = false; l.failed = v.facts; delete l.seen; delete l.by; delete l.rev; broke.push(`"${l.what}": ${v.facts}`); }
    }
    tell(job); note(job, all.some(measured));
    return broke;
  }
  /** The page was changed: the checks the model gave earlier are run by Atlas itself, so that the list need not be sent again for it. A model that repaired everything wrote its own tries for minutes instead, and ran out of time with one line ticked. '' : nothing to say. */
  async function again(job: Job, ctx: ToolCtx, page?: string): Promise<string> {
    // After a page was written its checks run, and after a program was written those of programs. A page that comes from a server is both.
    const checks = new Map(wishes(job.plan ?? []).flatMap(l => { const was = placed(l.check, job, ctx), site = served(was); if (!page && !was?.program && !site) return []; if (page && was?.program) return []; if (was?.program) return [[l, was] as const]; const c = l.done && l.by !== 'atlas' ? null : placed(own(l.what, was, page), job, ctx) ?? was; return c ? [[l, c] as const] : []; }));
    const now = (rev.get(job.id) ?? 0) + 1, due = [...checks.keys()].filter(l => able(checks.get(l)!, ctx)), n = redone.get(job.id) ?? 0;
    if (due.length < (page ? 2 : 1) || n >= MOST_LATER || job.helperOf || ctx.remote || !(page ? canProve(ctx) : mayRun(ctx))) return '';
    redone.set(job.id, n + 1); if (n >= MOST_AGAIN && (n - MOST_AGAIN) % 3) return '';
    const until = Date.now() + ALL_CHECKS, bad: string[] = [], good: string[] = [];
    let all; try { all = await Promise.all(due.map(l => prove(job, ctx, l.what, checks.get(l)!, until, true))); } catch { return ''; }      // stopped
    rev.set(job.id, now); counted.add(job.id);
    for (const [i, l] of due.entries()) {
      const v = all[i];
      if (v.ok) { Object.assign(l, { done: true, by: 'atlas', rev: now, seen: v.facts, check: checks.get(l) }); delete l.failed; good.push(`"${l.what}"`); }
      else if (v.cannot || v.late || v.hint) continue;      // it says nothing about the page, and a line keeps what it had
      else { l.done = false; l.failed = v.facts; delete l.seen; delete l.by; delete l.rev; bad.push(`- "${l.what}": ${v.facts}`); }
    }
    if (!good.length && !bad.length) return '';
    tell(job); note(job, true);
    const open = openIn(job.plan!).filter(l => !bad.some(b => b.startsWith(`- "${l.what}"`)));
    untried.delete(job.id);
    return `${CHECKED_AGAIN}, each ${page ? 'on a freshly opened page' : 'in a fresh copy of the folder'}.${good.length ? ` These work, and are ticked: ${good.join(', ')}.` : ''}${bad.length ? `\nThese do NOT work yet:\n${bad.join('\n')}` : ''}${open.length ? `\nStill open, send a check for them with keep_plan: ${open.slice(0, 8).map(l => `"${l.what}"`).join(', ')}${open.length > 8 ? ` and ${open.length - 8} more` : ''}.` : ''}${!bad.length && !open.length ? '\nEverything is ticked. If the request asks for nothing more, do not try or change anything else: write your answer now, in a few sentences.' : ''}`;
  }
  /** The last rounds have come: what was confirmed on older code is tried once more, while something can still be done about it. '' : nothing to say. */
  const late = async (job: Job, ctx: ToolCtx): Promise<string> => { if (job.helperOf || !job.plan) return ''; const broke = await recheck(job, ctx); return broke.length ? `[Atlas] You changed code after these lines were ticked, and they no longer work. Repair this first, with small changes:\n${broke.map(b => `- ${b}`).join('\n')}` : ''; };
  const usable = (what: string, check: Check) => { if (check.program) return true; try { ready(what, check); return true; } catch { return false; } };
  const current = (job: Job) => { const now = rev.get(job.id) ?? 0; return !!job.plan?.every(l => !l.done || (l.by === 'atlas' && l.rev === now)); };
  const nudge = async (job: Job, ctx: ToolCtx): Promise<string | null> => {
    if (job.helperOf || !job.workspaceId || !tools.offer(ctx, ['keep_plan']).length) return null;
    const broke = await recheck(job, ctx);
    if (ctx.signal.aborted) return null;
    const n = back.get(job.id) ?? 0, stands = JSON.stringify([rev.get(job.id) ?? 0, job.plan?.map(l => [l.done, l.by, l.failed, l.skip])]);
    if (n >= MOST_BACK || (n >= STILL_BACK && stands === moved.get(job.id))) return null;
    const again = (text: string) => { back.set(job.id, n + 1); moved.set(job.id, stands); return `[Atlas] ${text}`; };
    if (broke.length) return again(`You changed code after these lines were ticked, so Atlas ran their checks again. ${broke.length === 1 ? 'This one no longer works' : 'These no longer work'}:\n${broke.map(b => `- ${b}`).join('\n')}\nRepair that, then tick ${broke.length === 1 ? 'the line' : 'each line'} again with keep_plan: Atlas checks it again. If you cannot repair it, leave it open and say so plainly in your answer.`);
    const touched = !!job.touchedAny?.length || job.commandAt !== undefined, forms = formsFor(job, ctx);
    // Nothing was done yet, and the answer asks the person something: that is for them to say.
    if (!touched && /[?？؟]["”»)*\s]*$/u.test(job.partial)) return null;
    const mute = !runnable(ctx), left = openIn(job.plan ?? []), todo = mute ? left.filter(l => !byRun(l)) : left;
    if (todo.length) { if (left.length > todo.length) told.add(job.id); return again(openWords(job.plan!, forms, left.length > todo.length)); }
    // Nothing more can be done about the tests here. The person must read it in the answer, and not only in the list.
    if (left.length && touched && !told.has(job.id)) { told.add(job.id); return again(`${NOT_RUN} They cannot be run in this folder, because the person has not allowed commands here. Everything else is done, so change nothing more: write your answer now.`); }
    // Ticked on the word of the model, where Atlas could have run it: asked for once.
    const word = forms.program && !doubted.has(job.id) ? (job.plan ?? []).filter(l => l.done && l.by !== 'atlas' && !asked.get(job.id)?.has(l.what.toLowerCase()) && !vain.get(job.id)?.has(l.what.toLowerCase()) && !vain.get(job.id)?.has('failed ' + l.what.toLowerCase())) : [];
    if (word.length) { doubted.add(job.id); return again(`Nobody but you has seen these lines work:\n${planText(job.plan!, l => word.includes(l))}\nSend each with a check, ${formOf(forms)}, and Atlas runs it. Leave out what cannot be checked like that. Then write your answer.`); }
    // Ticked, and then changed once more: what was seen is not what is there now.
    if (job.plan && untried.has(job.id) && canTry(ctx) && !current(job)) return again('You changed code after you last tried it, so nobody knows whether the lines you ticked still work. Try it once more the way the person would, repair what is wrong, and then write your answer.');
    // Code of a project with tests was changed, and they were not run since (see check-project.ts).
    const tests = !n && untried.has(job.id) ? core.parts.checks?.nudge(job, ctx) : null; if (tests) return again(tests);
    const none = tested.has(job.id) ? null : core.parts.checks?.unwritten(job, ctx); if (none) { tested.add(job.id); return `[Atlas] ${none}`; }
    // Ticked by Atlas's own checks, so no checker comes. Those checks try what the model thought of: the case it did not think of is asked for once.
    if (job.plan && job.check && job.changed?.some(f => CODE.test(f)) && settled(job) && !hard.has(job.id)) { hard.add(job.id); return again('Every line is ticked, and those checks try the usual case. Before you finish, read the request once more, word by word. For each rule in it, think of the hardest case it allows that nothing has tried yet: two rules at once, the first and the last one, the same thing twice, a choice in a form left as it shows, "all" with things that differ, nothing there, wrong input, a very large or negative value, the other direction. Write down what must come out, then try the three to six cases that are most likely to go wrong, in as few trials as you can. Repair only what is really wrong according to the request, and then write your answer.'); }
    return null;
  };

  // ---------- the list Atlas makes itself
  const ownLine = (what: string): PlanLine => ({ what: flat(what, 600), done: false, own: true });
  /** What the person said in this answer: the request, and what they added since. Without the file the screen sends along, and without the plan of a flow, whose words are a model's. */
  const said = (job: Job) => (job.messages ?? []).filter(m => m.role === 'user' && !m.own).slice(-1 - (job.added ?? 0)).map(m => wordsOf(m.content).words.split('\n\nWe agreed on this plan:\n')[0]);
  /** Puts the list there, when the request has more than two wishes and is work. sure: only when its words say so; else a file of code was just changed, and that says it. True when it is new. */
  const put = (job: Job, sure = false): boolean => {
    if (job.plan || job.helperOf || job.role || job.userId !== 'owner' || !job.workspaceId || !(job.useTools === true || (Array.isArray(job.useTools) && job.useTools.includes('keep_plan')))) return false;
    try { if (!core.workspaces.get(job.workspaceId).write) return false; } catch { return false; }
    const text = said(job).join('\n\n'), kind = kindOf(text), list = kind === 'talk' || (sure && kind !== 'work') || oneChange(text) ? [] : wishesOf(text); if (list.length < 3) return false;
    job.plan = list.slice(0, MOST_WISHES).map(w => ownLine(lineOf(w))); heard.set(job.id, job.added ?? 0); tell(job);
    aiLog(job.id, 'made the list of wishes from the request', { lines: job.plan.length });
    return true;
  };
  /** When the work begins, and again after a break: the list, numbered. '' : there is none by Atlas. share: about how many letters there is room for. */
  const begin = (job: Job, ctx: ToolCtx, share = 12_000): string => {
    if (!tools.offer(ctx, ['keep_plan']).length) return '';
    put(job, true);
    return job.plan?.some(l => l.own) ? given(job.plan, Math.min(8000, share / 2)) : '';
  };
  /** A file was written, and the model reads this with the answer of its tool: the list, when it begins only now, or what the checks of its programs say. */
  const written = async (ctx: ToolCtx, file: string): Promise<string> => {
    const job = ctx.jobId && !ctx.root ? jobs.live.get(ctx.jobId) as Job | undefined : undefined; if (!job?.workspaceId || !CODE.test(file) || scratch(file, job)) return '';
    if (put(job) && tools.offer(ctx, ['keep_plan']).length) return given(job.plan!);
    if (/\.(?:html?|css)$/i.test(file) || !job.plan) return '';
    // Several changes in one go: only after the last of them.
    const msgs = job.messages ?? [], at = msgs.findLastIndex(m => m.role === 'assistant' && m.toolCalls?.length), done = new Set(msgs.slice(at + 1).map(m => m.toolCallId));
    if (at >= 0 && msgs[at].toolCalls!.filter(c => !done.has(c.id)).slice(1).some(c => !c.bad && (c.name === 'edit_file' || c.name === 'write_file'))) return '';
    return again(job, ctx);
  };
  const NODE = /\bprocess\.(?:argv|env|stdin|stdout|exit)\b|\brequire\(|\bfrom\s+['"]node:|\bcreateServer\b/;
  /** Which checks fit this work: of a page, once there is one, and of a program where Atlas may run it. A script beside a page counts as part of the page, unless it can only run on its own. */
  const formsFor = (job: Job, ctx: ToolCtx): Forms => {
    const page = !!pageOf(job), full = (f: string) => core.workspaces.resolve(core.workspaces.get(job.workspaceId!), f);
    const program = mayRun(ctx) && !!job.touchedAny?.some(f => { try { return CODE.test(f) && !/\.(?:html?|css|vue|svelte)$/i.test(f) && !scratch(f, job) && fs.existsSync(full(f)) && (!page || !/\.[cm]?[jt]sx?$/i.test(f) || NODE.test(fs.readFileSync(full(f), 'utf8').slice(0, 200_000))); } catch { return false; } });
    // A server that has a page: also one that writes it itself, with no file for it.
    const site = maySite(ctx) && !!core.parts.served.of({ page: '/', steps: [], expect: [] }, ctx, startsOf(job))?.start && !!job.touchedAny?.some(f => { try { const t = CODE.test(f) && !scratch(f, job) ? fs.readFileSync(full(f), 'utf8').slice(0, 400_000) : ''; return /\.html?$/i.test(f) ? ASKS.test(t) : program && HTML.test(t); } catch { return false; } });
    return { page: (page && canProve(ctx)) || site, program, ...(site ? { served: true } : {}) };
  };
  /** Everything is ticked, and most of it by Atlas's own checks of the code as it is now: a checker would only try the same things once more, for minutes. */
  const settled = (job: Job): boolean => { const p = wishes(job.plan ?? []).filter(l => l.done || l.failed || !byRun(l)), now = rev.get(job.id) ?? 0, mine = p.filter(l => l.by === 'atlas' && l.rev === now).length; return p.every(l => l.done && (l.by !== 'atlas' || l.rev === now)) && mine >= 3 && mine * 2 >= p.length; };
  /** The web page this answer made or changed last, and which is still there. */
  const pageOf = (job: Job): string | undefined => job.touchedAny?.findLast(f => { try { return /\.html?$/i.test(f) && !scratch(f, job) && fs.existsSync(core.workspaces.resolve(core.workspaces.get(job.workspaceId!), f)); } catch { return false; } });
  const page = (job: Job): string | undefined => pageOf(job) ?? job.plan?.find(l => l.check?.page && !served(l.check))?.check!.page;
  core.parts.plan = { nudge, late, begin, put, written, settled, page, again, text: planText, /** for conduct.ts, which ticks lines itself */ rev: (job: Job) => rev.get(job.id) ?? 0, told: (job: Job) => { tell(job); note(job, !!job.plan?.some(l => l.check?.page)); }, stale: (job: Job) => !!job.plan?.some(l => l.done) && untried.has(job.id) && !current(job) };
}

export const part: Part = { name: 'plan', install };
