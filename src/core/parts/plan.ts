// The list an answer works through: one line for each thing the person asked for. A model likes to say that everything works
// after trying the first two things. So a line can only be ticked together with what was seen, and not while a change is still
// untried; an answer that ends with open lines is sent back; and the person sees which lines nobody confirmed.
// A line about a web page is not ticked on the model's word at all: Atlas runs the check given with it (proof.ts), and runs the
// checks of ticked lines again when code changed after them.
import fs from 'node:fs';
import type { Part, PartDeps } from '../parts.ts';
import type { Job, PlanLine } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { aiLog } from '../log.ts';
import { FORMS, checkOf, judge, ownCheck, ready, sameCheck, type Check, type Verdict } from '../proof.ts';

/** Begins what is said when Atlas ran the checks of the list by itself after a change. */
export const CHECKED_AGAIN = 'Atlas ran the checks of your list again';
const MOST_LINES = 20, LONG = 220, MOST_BACK = 2;
// How many checks of one line may be unreadable. By its third list a model had learned to write good ones, and with a limit of two nobody read them.
const MOST_VAIN = 4;
// How often the checks are run again after a change without the model asking: each time takes some seconds.
// After that only after every third change: a song was broken again by one of the last changes, and nobody looked any more.
const MOST_AGAIN = 14, MOST_LATER = 60;
// One check may take this long, and all checks of one go together that long: a page caught in a loop must not hold up the answer.
const ONE_CHECK = 60_000, ALL_CHECKS = 150_000;
const TRIES = new Set(['try_page', 'try_site', 'run_command', 'check_project']);
const CODE = /\.(html?|css|m?[jt]sx?|cjs|py|java|cs|c|cc|cpp|go|rs|rb|php|vue|svelte|sh|ps1)$/i;
const flat = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** Two lines that say the same in other words: most of the words of the shorter one are in both. */
function alike(a: string, b: string): boolean {
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []), x = words(a), y = words(b);
  return [...x].filter(w => y.has(w)).length >= Math.max(1, Math.min(x.size, y.size) * 0.6);
}
const SEEN = /\b(?:colou?rs?|patterns?|animat\w*|flash\w*|lights?|lamps?|bulbs?)\b/i;
/** Steps of the newest try that changed nothing one can see. See try-page.ts for the words. */
function still(job: Job, lines: PlanLine[]): string[] {
  const said = (job.messages ?? []).findLast(m => m.role === 'tool' && (m.name === 'try_page' || m.name === 'try_site'))?.content ?? '';
  const drawn = /This page draws on a canvas/.test(said) || lines.some(l => SEEN.test(l.what));      // where words are what a page is about, a changed text is a change
  return said.split(/\n+(?=STEP \d+: )/).filter(p => /^STEP \d+: (?:press|click|hold)\b/.test(p) && (/NOTHING CHANGED/.test(p) || (/ONLY THE TEXT CHANGED/.test(p) && drawn)) && !/a small change can be missed/.test(p)).map(p => p.split('\n')[0].replace(/ NOTHING CHANGED.*$/, '').replace(/\.$/, '').slice(0, 90)).slice(0, 6);
}
/** The list as the model reads it. */
export const planText = (p: PlanLine[]) => p.map((l, i) => `${i + 1}. [${l.done ? 'x' : ' '}] ${l.what}${l.done && l.by === 'atlas' ? ' (Atlas checked it)' : l.done && l.seen ? ` (seen: ${l.seen})` : ''}`).join('\n');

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
  const canProve = (ctx: ToolCtx) => !!core.parts.pages?.room && tools.offer(ctx, ['try_page']).length > 0;
  /** Runs one check on a freshly opened page. hint: the check itself was not good enough. cannot: no page can be opened here after all. */
  async function prove(job: Job, ctx: ToolCtx, what: string, check: Check, until: number, again: boolean): Promise<Verdict & { hint?: boolean; cannot?: boolean; late?: boolean }> {
    if (!isThere(check.page, ctx) && /\.html?$/i.test(check.page)) return { ok: false, late: true, facts: `${check.page} could not be tried: there is no such file yet. Write it first, then send this line again` };
    let r; try { r = ready(what, check); } catch (e) { return { ok: false, hint: true, facts: String((e as Error).message) }; }
    if (until - Date.now() < 3000) return { ok: false, late: true, facts: 'there was no time left to check this one. Send it again' };
    try {
      const w = core.parts.pages.find(undefined, ctx);
      const v = judge(r, (await core.parts.pages.trial(w, check.page, r.steps, ctx, false, Math.min(ONE_CHECK, until - Date.now()), true, r.wants.some(x => x.kind === 'looks' || x.kind === 'each'))).trial);
      aiLog(job.id, 'checked a line of the list', { holds: v.ok, steps: r.steps.length, again });
      return v;
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      const why = String((e as Error).message ?? '').slice(0, 200);
      return { ok: false, cannot: /closed room/.test(why), facts: `${check.page} could not be tried: ${why}` };
    }
  }
  const isThere = (page: string, ctx: ToolCtx) => { try { return fs.existsSync(core.workspaces.resolve(core.parts.pages.find(undefined, ctx), page)); } catch { return false; } };
  const canTry = (ctx: ToolCtx) => tools.offer(ctx, [...TRIES]).length > 0;
  const tell = (job: Job) => d.send('plan', { jobId: job.id, plan: job.plan });
  /** For the report at the end of the answer (report.ts): how the lines stand that Atlas tried on a page, all in one. proved: something was measured just now. */
  const note = (job: Job, proved: boolean) => {
    if (!proved) return;
    const l = job.plan ?? [], now = rev.get(job.id) ?? 0, good = l.filter(x => x.done && x.by === 'atlas' && x.rev === now), bad = l.filter(x => !x.done && x.failed);
    if (!good.length && !bad.length) return;
    jobs.saw(job.id, { what: 'page', command: [...new Set([...good, ...bad].map(x => x.check?.page).filter(Boolean))].join(', '), scope: good.length + bad.length === l.length ? 'all' : 'some', state: bad.length ? 'failed' : 'passed', passed: good.length, failed: bad.length, names: bad.map(x => x.what) });
  };
  const measured = (v?: { hint?: boolean; cannot?: boolean; late?: boolean }) => !!v && !v.hint && !v.cannot && !v.late;
  tools.on('used', (u: { tool: string; ok: boolean; jobId?: string; root?: string }) => {
    const id = u.root ?? u.jobId; if (!id || !u.ok) return;
    if (TRIES.has(u.tool)) untried.delete(id);
  });
  // Only what runs or is shown has to be tried. Notes and lists are finished when they are written.
  jobs.on('touched', (job: Job, files: string[]) => { if (files.some(f => CODE.test(f) && !scratch(f, job))) { const id = job.helperOf ?? job.id; if (counted.delete(id)) return; untried.add(id); rev.set(id, (rev.get(id) ?? 0) + 1); } });
  tools.on('job ended', (id: string) => { untried.delete(id); hard.delete(id); tested.delete(id); back.delete(id); redone.delete(id); counted.delete(id); rev.delete(id); asked.delete(id); vain.delete(id); });

  /** How to find out whether a line is really finished. Said when the list is made, because that is when it is read. */
  const LET = 'You need not try each line yourself first: send all lines in one go, each with its check, and Atlas tries them all at once. ';
  const HOW = (can: boolean, l: PlanLine[]) => `Before you tick a line, try it as the person would: open the page anew, with nothing pressed before, and do only what the line says. Check the result itself, not a message that says it is done: the right numbers, the right entries, still there after a reload, and what happens with empty or wrong input. What starts must also stop, sound included. ${LET}When a try reports ${l.some(x => SEEN.test(x.what)) ? '"ONLY THE TEXT CHANGED" or ' : ''}"NOTHING CHANGED" for the step that should show it, the line is not finished. ${l.some(x => /\b(?:notes?|tune|melody|song|music)\b/i.test(x.what)) ? 'Compare the notes it lists with the tune that was asked for. ' : ''}A line such as "repair what is wrong" is finished only when you have gone through all other lines and looked for faults in each.`.replace(LET, can ? LET : '');
  tools.register({
    name: 'keep_plan', title: 'Keep the list of what was asked', group: 'Everyday', risk: 'look',
    description: 'Keeps the list of what the person asked for, so that nothing is forgotten. The person sees it. Use it at the start of a job with more than two wishes: one line for each single thing asked for, in the person\'s words, each of which can be checked by itself. Use it again when lines are finished: send only the lines that are new or finished or have another check, with the same "what" as before; the others stay as they are. For each finished line set "done" and say in "seen" what you saw that proves it, such as "added two tasks and ticked one: the page says 1 open". Reading the code is not seeing.' + (core.parts.pages?.room ? ' For a line about a web page, give "page", "steps" and "expect" with it instead of "seen": Atlas then opens the page anew, does the steps and ticks the line itself, or tells you what it measured. Example: {"what": "a ticked task counts as done", "done": true, "page": "index.html", "steps": ["type Milk in #new", "press Enter", "click #list input"], "expect": "text: 0 open"}.' : ''),
    parameters: { type: 'object', required: ['lines'], properties: { lines: { type: 'array', description: `The lines of the list, up to ${MOST_LINES}. Later only those that change.`, items: { type: 'object', required: ['what'], properties: {
      what: { type: 'string', description: 'One thing the person asked for.' }, done: { type: 'boolean', description: 'true when it is finished and was seen to work.' }, seen: { type: 'string', description: 'For a finished line: what you did and what you saw.' },
      page: { type: 'string', description: 'For a line about a web page: the page Atlas opens to check it, for example "index.html".' }, steps: { type: 'array', items: { type: 'string' }, description: 'What Atlas does on the freshly opened page, as in try_page, for example ["press Space", "click Stop"] or ["drag Milk to #done", "press Ctrl+Z"]. Only what this line needs.' },
      expect: { type: 'string', description: `What must be true after the steps: ${FORMS}. Several: separate them with commas.` } } } } } },
    available: ctx => ctx.isOwner && !!ctx.workspaceId && !ctx.root,
    summary: () => 'Keep the list of what was asked',
    async run(a, ctx) {
      const job = ctx.jobId ? jobs.live.get(ctx.jobId) : undefined;
      if (!job) throw new Error('A list can only be kept by an answer in a workspace.');
      const rows = (Array.isArray(a.lines) ? a.lines : []).slice(0, MOST_LINES).map((l: any) => ({ what: flat(l?.what ?? l, LONG), done: l?.done === true, seen: flat(l?.seen, LONG), check: checkOf(l) })).filter((l: { what: string }) => l.what);
      if (!rows.length) throw new Error('"lines" must have at least one line, each with "what".');
      const old = job.plan ?? [], same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
      const says: string[] = [], stale = untried.has(job.id) && canTry(ctx), can = canProve(ctx), now = rev.get(job.id) ?? 0, until = Date.now() + ALL_CHECKS;
      // An answer that changed a web page is asked once, for each line, to let Atlas check it.
      const here = (f: string) => { try { return fs.existsSync(core.workspaces.resolve(core.workspaces.get(job.workspaceId!), f)); } catch { return false; } };
      const page = job.touchedAny?.findLast(f => /\.html?$/i.test(f) && !scratch(f, job) && here(f));
      const ask = can && !!page, was1 = asked.get(job.id) ?? new Set<string>(), word: string[] = []; asked.set(job.id, was1);
      const tries = vain.get(job.id) ?? new Map<string, number>(); vain.set(job.id, tries);
      for (const l of rows) if (l.check && !l.check.page && page) l.check.page = page;      // left out: the page that is being made is meant
      const times = (key: string) => { const n = (tries.get('failed ' + key) ?? 0) + 1; tries.set('failed ' + key, n); return n; };
      const failed = (key: string) => tries.get('failed ' + key) ?? 0;
      // A model sent its first list with every line ticked, and told what it had seen, before it had done anything at all.
      if (rows.some(l => l.done && !l.check) && !job.touchedAny?.length && !job.messages?.some(m => m.role === 'tool' && !/^(?:keep_plan|how_to|read_|list_|search_|code_|find_)/.test(m.name ?? '')) ) { for (const l of rows) if (!l.check) { l.done = false; l.seen = ''; } says.push('Nothing was ticked: in this answer nothing was changed or tried yet. A line is ticked only after the work is done and was seen to work. Do the first line now'); }
      const next: PlanLine[] = [];
      // All checks of this list start together, so that the model waits only as long as the slowest few take.
      const checkFor = (l: typeof rows[number], was?: PlanLine) => !can || (tries.get(l.what.toLowerCase()) ?? 0) >= MOST_VAIN || (!l.check && l.done && l.seen && failed(l.what.toLowerCase()) >= 3) ? undefined : ownCheck(l.what, l.check?.page || page) ?? l.check ?? was?.check;      // some lines say themselves how they are checked, better than a model thinks of it
      const holds = (was: PlanLine | undefined, check: Check) => !!was?.done && was.by === 'atlas' && was.rev === now && sameCheck(check, was.check);
      // A line Atlas confirmed that comes back open, without a word why, is looked at again: one that worked was left open to the end.
      for (const l of rows) { const was = old.find(o => same(o.what, l.what)); if (!l.done && !l.check && !l.seen && was?.done && was.by === 'atlas' && was.check) l.done = true; }
      const results = await Promise.all(rows.map(l => { const was = old.find(o => same(o.what, l.what)), check = checkFor(l, was); return check && (l.done || l.check) && !holds(was, check) ? prove(job, ctx, l.what, check, until, false) : undefined; }));
      for (const [i, l] of rows.entries()) {
        const was = old.find(o => same(o.what, l.what)), open = { what: l.what, done: false, ...(was?.check ? { check: was.check } : {}), ...(was?.failed ? { failed: was.failed } : {}) };
        // A line that once had a check keeps it: only Atlas's result confirms such a line, also when the model leaves the check out later.
        const key = l.what.toLowerCase(), check = checkFor(l, was);
        // A check that comes without "done" is run all the same: 24 of them were passed over in silence, and the model got no further. One for a page that is not there yet is kept for later.
        if (l.check && results[i]?.late && usable(l.what, l.check)) open.check = l.check;
        if (!l.done && (!l.check || !check || (results[i]?.late && !isThere(check.page, ctx)))) { next.push(was?.done && was.by === 'atlas' && was.rev === now ? was : open); if (l.check && !check && can) says.push(`"${l.what}" was not checked: Atlas does not check this line any more. If you tried it and it works, tick it without "page", "steps" and "expect", and say in "seen" what you did and what you saw.`); continue; }
        if (check) {
          if (holds(was, check)) { next.push(was!); continue; }
          const v = results[i]!;
          if (v.ok) { next.push({ what: l.what, done: true, seen: v.facts, by: 'atlas', check, rev: now }); continue; }
          if (!v.cannot) {
            // It was confirmed on this very code, and only the new check cannot be read.
            if (v.hint && was?.done && was.by === 'atlas' && was.rev === now) { next.push(was); continue; }
            if (v.hint) tries.set(key, (tries.get(key) ?? 0) + 1);
            const n = tries.get(key) ?? 0;
            if (v.hint && n > 1) { says.push(`"${l.what}" was not checked: ${v.facts}. ${n >= MOST_VAIN ? 'Atlas does not check this line any more. If' : 'Repair the check, or, if'} you tried it and it works, send the line without "page", "steps" and "expect", and say in "seen" what you did and what you saw.`); next.push(open); }
            else if (v.hint || v.late) { says.push(`"${l.what}" was not checked: ${v.facts}`); next.push(open); }
            else { says.push(`"${l.what}" does NOT work yet. Atlas opened ${check.page} anew, did the steps and measured: ${v.facts}. ${times(key) >= 3 ? 'That was the third time. If the check is wrong and you saw the page do it right, send the line without "page", "steps" and "expect", and say in "seen" what you did and what you saw. If the page is wrong, leave the line open, go on with the others, and say so in your answer.' : 'Repair the page, or the check if that asks for the wrong thing, then tick it again.'}`); next.push({ what: l.what, done: false, check, failed: v.facts }); }
            continue;
          }
        }
        if (was?.done && (!l.seen || same(l.seen, was.seen ?? ''))) next.push(was);
        else if (!l.seen) {
          // The same sentence four lists running kept a finished page from ending. So the second time it says why no check runs, and how to go on.
          const n = (tries.get('seen ' + key) ?? 0) + 1; tries.set('seen ' + key, n);
          says.push(`"${l.what}" was not ticked: ${n < 2 ? '' : `Atlas ${(tries.get(key) ?? 0) >= MOST_VAIN ? 'does not run a check for this line any more' : 'has no check for this line'}, so the tick alone is not enough. `}say in "seen" what you did and what you saw.${n < 2 ? '' : ' If you did not see it work, leave it open and name it in your answer. Do not send it like this again.'}`); next.push(open);
        }
        else if (ask && !tries.get(key) && failed(key) < 3 && !was1.has(l.what.toLowerCase())) { was1.add(l.what.toLowerCase()); word.push(`"${l.what}"`); next.push(open); }
        else if (stale) { says.push(`"${l.what}" was not ticked: you changed files since you last tried the work. Try it again first.`); next.push(open); }
        else next.push({ what: l.what, done: true, seen: l.seen });
      }
      if (word.length) says.push(`Not ticked yet: ${word.join(', ')}. If a line is about the page, send it with "page", "steps" and "expect", so that Atlas checks it. If it cannot be checked on a page, send it again as it is.`);
      // A line that is still open does not go away because the model stopped naming it. The same line in other words may take its place.
      const fresh = next.filter(n => !old.some(o => same(o.what, n.what)));
      for (const o of old) if (!o.done && !next.some(n => same(n.what, o.what))) {
        const k = fresh.findIndex(n => alike(n.what, o.what));
        if (k >= 0) { fresh.splice(k, 1); continue; }
        if (next.length < MOST_LINES) { next.push(o); says.push(`"${o.what}" is still open, so it stays on the list.`); }
        else says.push(`"${o.what}" is still open, but the list is full. Do not forget it.`);
      }
      // Nor does one that is finished, unless it stands there in other words. So the model sends only what changes: writing nine lines anew for the check of one took 20 seconds each time.
      for (const o of old) if (o.done && next.length < MOST_LINES && !next.some(n => same(n.what, o.what)) && !fresh.some(n => alike(n.what, o.what))) next.push(o);
      const place = (l: PlanLine) => { const k = old.findIndex(o => same(o.what, l.what)); return k < 0 ? (old.findIndex(o => alike(o.what, l.what)) + 1 || old.length + 1) - 1 : k; };
      next.sort((a, b) => place(a) - place(b));
      const doubt = next.some(l => l.done && l.by !== 'atlas' && !old.some(o => o.done && same(o.what, l.what))) ? still(job, next) : [];
      if (doubt.length) says.push(`In your last try these steps changed nothing on the page that one can see: ${doubt.join('; ')}. If a line you ticked is about one of them, it does not work yet: send that line again, open, and repair it.`);
      job.plan = next; tell(job); note(job, results.some(measured));
      const open = next.filter(l => !l.done).length;
      return `The list now, ${open ? `${open} open` : 'all done'}:\n${planText(next)}${says.length ? '\n\n' + says.join('\n') : ''}${!open && next.some(l => l.by === 'atlas') ? '\n\nEverything is ticked. If the request asks for nothing more, do not try or change anything else: write your answer now, in a few sentences.' : ''}${old.length ? '' : '\n\n' + HOW(can, next)}`;
    },
  });

  /** The model wants to end its answer. What it still has to do, or null. */
  /** Code changed after lines were confirmed by Atlas: their checks are run again. Gives back what no longer holds, with what was measured. */
  async function recheck(job: Job, ctx: ToolCtx): Promise<string[]> {
    const now = rev.get(job.id) ?? 0, due = (job.plan ?? []).filter(l => l.done && l.by === 'atlas' && l.check && l.rev !== now), broke: string[] = [];
    if (!due.length || !canProve(ctx)) return broke;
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
  async function again(job: Job, ctx: ToolCtx, page: string): Promise<string> {
    const checks = new Map((job.plan ?? []).flatMap(l => { const c = l.done && l.by !== 'atlas' ? null : ownCheck(l.what, l.check?.page || page) ?? l.check; return c ? [[l, c] as const] : []; }));
    const now = (rev.get(job.id) ?? 0) + 1, due = [...checks.keys()], n = redone.get(job.id) ?? 0;
    if (due.length < 2 || n >= MOST_LATER || job.helperOf || ctx.remote || !canProve(ctx)) return '';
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
    const open = job.plan!.filter(l => !l.done && !bad.some(b => b.startsWith(`- "${l.what}"`)));
    untried.delete(job.id);
    return `${CHECKED_AGAIN}, each on a freshly opened page.${good.length ? ` These work, and are ticked: ${good.join(', ')}.` : ''}${bad.length ? `\nThese do NOT work yet:\n${bad.join('\n')}` : ''}${open.length ? `\nStill open, send a check for them with keep_plan: ${open.map(l => `"${l.what}"`).join(', ')}.` : ''}${!bad.length && !open.length ? '\nEverything is ticked. If the request asks for nothing more, do not try or change anything else: write your answer now, in a few sentences.' : ''}`;
  }
  /** The last rounds have come: what was confirmed on older code is tried once more, while something can still be done about it. '' : nothing to say. */
  const late = async (job: Job, ctx: ToolCtx): Promise<string> => { if (job.helperOf || !job.plan) return ''; const broke = await recheck(job, ctx); return broke.length ? `[Atlas] You changed code after these lines were ticked, and they no longer work. Repair this first, with small changes:\n${broke.map(b => `- ${b}`).join('\n')}` : ''; };
  const usable = (what: string, check: Check) => { try { ready(what, check); return true; } catch { return false; } };
  const current = (job: Job) => { const now = rev.get(job.id) ?? 0; return !!job.plan?.every(l => !l.done || (l.by === 'atlas' && l.rev === now)); };
  const nudge = async (job: Job, ctx: ToolCtx): Promise<string | null> => {
    if (job.helperOf || !job.workspaceId || !tools.offer(ctx, ['keep_plan']).length) return null;
    const broke = await recheck(job, ctx);
    if (ctx.signal.aborted) return null;
    const n = back.get(job.id) ?? 0; if (n >= MOST_BACK) return null;
    const again = (text: string) => { back.set(job.id, n + 1); return `[Atlas] ${text}`; };
    if (broke.length) return again(`You changed code after these lines were ticked, so Atlas ran their checks again, each on a freshly opened page. ${broke.length === 1 ? 'This one no longer works' : 'These no longer work'}:\n${broke.map(b => `- ${b}`).join('\n')}\nRepair that, then tick ${broke.length === 1 ? 'the line' : 'each line'} again with keep_plan: Atlas checks it again. If you cannot repair it, leave it open and say so plainly in your answer.`);
    const open = job.plan?.filter(l => !l.done) ?? [];
    if (open.length) return again(`Your list still has open lines:\n${planText(open)}\nFor each of them: finish it, try it, and tick it with keep_plan. If one cannot be done or tried, leave it open and say so plainly in your answer. Then write your answer.`);
    // Ticked, and then changed once more: what was seen is not what is there now.
    if (job.plan && untried.has(job.id) && canTry(ctx) && !current(job)) return again('You changed code after you last tried it, so nobody knows whether the lines you ticked still work. Try it once more the way the person would, repair what is wrong, and then write your answer.');
    // Code of a project with tests was changed, and they were not run since (see check-project.ts).
    const tests = !n && untried.has(job.id) ? core.parts.checks?.nudge(job, ctx) : null; if (tests) return again(tests);
    const none = tested.has(job.id) ? null : core.parts.checks?.unwritten(job, ctx); if (none) { tested.add(job.id); return `[Atlas] ${none}`; }
    // Ticked by Atlas's own checks, so no checker comes. Those checks try what the model thought of: the case it did not think of is asked for once.
    if (job.plan && job.check && job.changed?.some(f => CODE.test(f)) && settled(job) && !hard.has(job.id)) { hard.add(job.id); return again('Every line is ticked, and those checks try the usual case. Before you finish, read the request once more, word by word. For each rule in it, think of the hardest case it allows that nothing has tried yet: two rules at once, the first and the last one, the same thing twice, nothing there, wrong input, a very large or negative value, the other direction. Write down what must come out, then try the three to six cases that are most likely to go wrong, in as few trials as you can. Repair only what is really wrong according to the request, and then write your answer.'); }
    if (job.plan || n) return null;
    // A long request whose code was changed, and no list was ever made: small wishes are what gets forgotten.
    const asked = (job.messages ?? []).findLast(m => m.role === 'user' && !m.own)?.content ?? '';
    if (asked.length < 250 || /\n```/.test(asked) || !job.touchedAny?.some(f => CODE.test(f))) return null;
    return again(`Before you finish, read the request once more and make a list with keep_plan: one line for each single thing that was asked for, also the small ones. Then ${canTry(ctx) ? 'try' : 'check'} each line the way the person would, starting from a freshly opened page or a fresh start. Look at whether the person really gets what was meant, not only at whether something reacts. Repair what is missing, tick what you saw, and then write your answer.`);
  };
  /** Said with a long request: with the list made first, nothing small is forgotten, and the checks can all run as soon as the page is there. */
  const begin = (job: Job, ctx: ToolCtx): string => {
    const asked = (job.messages ?? []).findLast(m => m.role === 'user' && !m.own)?.content ?? '';
    return job.plan || asked.length < 250 || /\n```/.test(asked) || !tools.offer(ctx, ['keep_plan']).length || !core.workspaces.get(job.workspaceId!).write ? '' : 'This request may have several wishes. If so, begin with keep_plan: one line for each.';
  };
  /** Everything is ticked, and most of it by Atlas's own checks of the code as it is now: a checker would only try the same things once more, for minutes. */
  const settled = (job: Job): boolean => { const p = job.plan ?? [], now = rev.get(job.id) ?? 0, mine = p.filter(l => l.by === 'atlas' && l.rev === now).length; return p.every(l => l.done && (l.by !== 'atlas' || l.rev === now)) && mine >= 3 && mine * 2 >= p.length; };
  /** The web page this answer made or changed last, and which is still there. */
  const page = (job: Job): string | undefined => job.touchedAny?.findLast(f => { try { return /\.html?$/i.test(f) && !scratch(f, job) && fs.existsSync(core.workspaces.resolve(core.workspaces.get(job.workspaceId!), f)); } catch { return false; } }) ?? job.plan?.find(l => l.check?.page)?.check!.page;
  core.parts.plan = { nudge, late, begin, settled, page, again, text: planText, /** for conduct.ts, which ticks lines itself */ rev: (job: Job) => rev.get(job.id) ?? 0, told: (job: Job) => { tell(job); note(job, !!job.plan?.some(l => l.check?.page)); }, stale: (job: Job) => !!job.plan?.some(l => l.done) && untried.has(job.id) && !current(job) };
}

export const part: Part = { name: 'plan', install };
