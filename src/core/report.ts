// The short report at the end of an answer that changed code: what changed, what passed, what failed, and what nobody checked.
// Atlas makes it from what it saw itself. No model is asked, and nothing is run for it.
//
// It never says more than was seen. A part of the tests is called a part. What was checked before the last change counts as not
// checked. A build that works, or a page nobody tried, says nothing about whether the work does what was asked.
import type { Job, Ran } from './jobs.ts';
import type { Reviewed } from './answers.ts';
import { mereTry } from './test-trail.ts';
import { byRun, wishes } from './gate.ts';
import { isTest } from './codemap.ts';
import { scratch } from './parts/plan.ts';

/** One thing in the report. names: which ones. command: how it was checked. list: the list of what was asked for says it line by line. */
export type ReportLine = { text: string; names?: string[]; command?: string; list?: true };
/**
 * result: failed, something was seen to be wrong. open: things on the list are not confirmed. checked: all tests passed, or the whole list
 * was tried on the page, or a helper tried the work. partly: only a part of that. unchecked: nobody tried it. none: there was nothing to check.
 */
export type Report = { result: 'failed' | 'open' | 'checked' | 'partly' | 'unchecked' | 'none'; head: string; blocker?: string; missing?: ReportLine;      // missing: pictures the person stopped
  changed: Pick<Reviewed, 'path' | 'change' | 'was' | 'dir'>[]; more?: number; commands?: true; passed: ReportLine[]; failed: ReportLine[]; unchecked: ReportLine[] };
type Of = Partial<Pick<Job, 'ran' | 'commandAt' | 'plan' | 'notes' | 'verdict' | 'byTrying' | 'faults' | 'changed' | 'unmade' | 'pagesSeen' | 'result' | 'messages'>>;

// A .txt file is a note only by its name: many programs read their data or their packages from one.
const NOTES = /\.(?:md|markdown|rst|adoc|log)$|(?:^|\/)(?:license|licence|notice|authors|changelog|readme|notes|todo)(?:\.txt)?$/i, PAGE = /\.html?$/i;
/** Does a change to this file make an earlier check out of date? Notes do not, and neither does a file made only to try something. */
export const counts = (file: string, job?: Of): boolean => { const f = file.replace(/\\/g, '/'); return !NOTES.test(f) && !mereTry(f) && !scratch(f, job); };

const MOST_FILES = 60, ALL_WORK = 'Everything on the list works on the page. Atlas tried it.', ALL_RUN = 'Everything on the list works. Atlas tried it.', LATER = 'Files changed after the last check.';
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const NAME = { types: 'Type check', lint: 'Lint check', build: 'The build' };

/** How the tests went, in one sentence. */
function testWords(r: Ran): string {
  const { passed: p, failed: f, skipped: s } = r;
  if (r.state === 'never ended') return `The tests never came to an end.${p || f ? ` Until then ${p ?? 0} passed and ${f ?? 0} failed.` : ''}`;
  if (r.state === 'failed') return !f ? (f === 0 ? 'No test failed, but the test command ended with an error.' : 'The tests failed.') : p === undefined ? `${many(f, 'test')} failed.` : `${f} of ${many(f + p, 'test')} failed.`;
  if (r.scope === 'failed before') return 'The tests that failed before pass now.';
  if (p === undefined) return r.scope === 'all' ? 'The tests passed.' : 'Some of the tests passed.';
  return r.scope === 'some' ? `${many(p, 'test')} passed.` : s ? `${many(p, 'test')} passed, and ${s} ${s === 1 ? 'was' : 'were'} skipped.` : p === 1 ? 'The only test passed.' : p === 2 ? 'Both tests passed.' : `All ${p} tests passed.`;
}
/** A check that is older than the last change. */
const before = (what: string, state: Ran['state']) => `${what}: ${state === 'passed' ? 'passed' : state === 'failed' ? 'failed' : 'did not come to an end'} before the last change, and not run again since.`;

/** everyFile: what the answer changed, as Answers.review() gives it. null: there is nothing to report. */
export function reportOf(job: Of, everyFile: readonly Reviewed[]): Report | null {
  // What a command changed and nobody can restore may be a whole folder or the version history. The line about commands stands for it.
  const files = everyFile.filter(f => !f.lost);
  const ran = [...(job.ran ?? [])].sort((a, b) => a.at - b.at), plan = wishes(job.plan ?? []), notes = job.notes ?? [], said = (re: RegExp) => notes.some(n => re.test(n));
  if (!files.length && !ran.length && !job.commandAt && !plan.length) return null;
  const passed: ReportLine[] = [], failed: ReportLine[] = [], unchecked: ReportLine[] = [], strong: string[] = [];
  // A .txt file makes an earlier check out of date, but alone it is no code that somebody has to try.
  const code = files.filter(f => counts(f.path, job) && !/\.txt$/i.test(f.path)), line = (text: string, r?: Ran, names = r?.names): ReportLine => ({ text, ...(names?.length ? { names } : {}), ...(r?.command ? { command: r.command } : {}) });
  let part = '', stale = false;
  // Tests were asked for or written. That nobody ran them belongs in the first line: in the folded list nobody saw it.
  const wanted = plan.some(byRun) || files.some(f => f.change !== 'deleted' && isTest(f.path) && /\.[a-z]+$/i.test(f.path) && counts(f.path, job)); let unrun = '';

  // ---- the tests: the newest run of all of them counts, and runs of a few only beside it
  const tests = ran.filter(r => r.what === 'tests'), fresh = tests.filter(r => !r.stale), whole = fresh.findLast(r => r.scope === 'all'), old = tests.findLast(r => r.stale && r.scope === 'all');
  // Once all of them passed, an earlier run of a few that failed is over, whatever repaired it.
  const few = fresh.filter(r => r.scope !== 'all' && !(whole && (r.state === 'passed' || (whole.state === 'passed' && r.at < whole.at))));
  const none = whole?.state === 'passed' && whole.passed === 0;      // all were skipped
  if (none) unchecked.push(line(whole.skipped ? testWords(whole) : 'No tests were run.', whole));
  for (const r of whole && !none ? [whole, ...few] : few) (r.state === 'passed' ? passed : failed).push(line(testWords(r), r));
  if (whole?.state === 'passed' && !none && !few.length) strong.push(testWords(whole));
  if (!whole) {
    const last = old ?? (few.length ? undefined : tests.at(-1));
    if (last) { stale = true; unchecked.push(line(before(last.scope === 'all' ? 'All tests' : 'Some of the tests', last.state), last, last === tests.at(-1) ? last.names : [])); }
    else if (few.length) unchecked.push({ text: 'Not all tests of the project were run.' });
    else if (said(/some tests of the project still fail/)) failed.push({ text: 'Some tests of the project still fail.' });
    else if (said(/all tests of the project passed/)) { passed.push({ text: 'All tests of the project passed.' }); strong.push('All tests of the project passed.'); }
    else if (code.length || wanted) { unchecked.push({ text: 'No tests were run.' }); if (wanted) unrun = ' No tests were run.'; }
    if (few.length && few.every(r => r.state === 'passed')) part = few.some(r => r.scope === 'some') ? 'Only some of the tests were run, and they passed.' : 'Only the tests that failed before were run again. They pass now.';
  }
  if (said(/a test that failed was taken out/)) failed.push({ text: 'A test that failed was taken out, and it has not passed since.' });

  // ---- what says only that the code is well formed
  let form = '';
  for (const what of ['types', 'lint', 'build'] as const) {
    const r = ran.findLast(x => x.what === what); if (!r) continue;
    if (r.stale) { stale = true; unchecked.push(line(before(NAME[what], r.state), r)); continue; }
    const text = `${NAME[what]}: ${r.state === 'passed' ? 'passed' : r.state === 'never ended' ? 'never came to an end' : r.failed ? `${many(r.failed, 'problem')} found` : 'failed'}.`;
    (r.state === 'passed' ? passed : failed).push(line(text, r)); if (r.state === 'passed') form ||= text;
  }

  // ---- the list of what was asked for. It stands beside the report with a word for each line, so here are only numbers.
  const page = ran.findLast(r => r.what === 'page'), all = plan.length, mine = plan.filter(l => l.done && l.by === 'atlas'), bad = plan.filter(l => !l.done && l.failed), open = plan.filter(l => !l.done && !l.failed).length;
  const good = page ? (page.stale ? 0 : Math.min(page.passed ?? 0, mine.length)) : mine.filter(l => !/^before the last change: /.test(l.seen ?? '')).length, was = mine.length - good, word = plan.filter(l => l.done && l.by !== 'atlas').length;
  const list = (what: string, n: number) => `${what}: ${n} of ${all} on the list.`, tell = (to: ReportLine[], what: string, n: number) => { to.push({ text: list(what, n), list: true }); };
  const works = mine.some(l => l.check?.program) ? ALL_RUN : ALL_WORK;
  if (good === all && good) { passed.push({ text: works, list: true }); strong.push(works); }
  else if (good) { tell(passed, 'Atlas tried it and it works', good); part ||= list('Atlas tried it and it works', good); }
  if (bad.length && !page?.stale) tell(failed, 'Does not work', bad.length);
  else if (bad.length) { stale = true; unchecked.push({ text: list('Did not work before the last change, and not tried again since', bad.length) }); }
  if (was) { stale = true; unchecked.push({ text: list('Worked before the last change, and not tried again since', was) }); }
  if (word) tell(unchecked, 'Only the model says that it works', word);
  if (open) tell(unchecked, 'Not confirmed', open);

  // ---- a helper that looked for mistakes
  if (job.verdict === 'problems') failed.push({ text: !job.faults?.length ? 'The last check by a helper found problems, but it did not say clearly which.' : job.changed?.length ? 'The last check by a helper found problems. Files were changed after it, but nobody checked again.' : 'The last check by a helper found problems that may still be there.', ...(job.faults?.length ? { names: job.faults } : {}) });
  const tried = job.verdict === 'good' && !!job.byTrying;
  if (tried) { passed.push({ text: 'A helper tried the work and found nothing wrong.' }); strong.push('A helper tried the work and found nothing wrong.'); }
  else if (job.verdict === 'good') { passed.push({ text: 'A helper read the work and found nothing wrong.' }); unchecked.push({ text: 'The helper only read the work, and did not try it.' }); part ||= code.some(f => PAGE.test(f.path) && f.change !== 'deleted') ? 'Checked by reading only. Open the page to see if it works.' : 'Checked by reading only. Try it to see if it works.'; }
  if (said(/it also passed tests written from your request/)) passed.push({ text: 'It also passed tests that a helper wrote from your request alone.' });
  if (said(/check of the work did not finish/)) unchecked.push({ text: 'A helper was to check the work, but did not finish.' });

  const seen = new Set([page?.command.split(', ') ?? [], plan.map(l => l.check?.page ?? '')].flat()), alone = tried ? [] : code.filter(f => PAGE.test(f.path) && f.change !== 'deleted' && !f.dir && !seen.has(f.path)).map(f => f.path);
  // Opened and used by the model or a helper. That is more than nothing, and less than a check of what was asked for.
  const opened = new Map((job.pagesSeen ?? []).map(p => [p.page.toLowerCase(), p])), group = (text: string, those: string[]) => { if (those.length) unchecked.push({ text, names: those.slice(0, 5) }); };
  const clean = alone.filter(f => { const o = opened.get(f.toLowerCase()); return o && !o.stale && !o.errors; }), faulty = alone.filter(f => { const o = opened.get(f.toLowerCase()); return o && !o.stale && o.errors; });
  const older = alone.filter(f => opened.get(f.toLowerCase())?.stale), never = alone.filter(f => !opened.has(f.toLowerCase()));
  group('Opened without errors, but nobody compared it with everything you asked for:', clean);
  group('Opened, and the page reported errors:', faulty);
  group('Opened before the last change, and not again since:', older);
  group(never.length === 1 ? 'Nobody opened this page:' : 'Nobody opened these pages:', never);
  if (!stale && said(/changed code after it last tried it/)) { stale = true; unchecked.push({ text: 'Code changed after it was last tried.' }); }
  // Tests or a try on the page count here. A build after the command does not say that the work still does what it should.
  const last = Math.max(0, ...(fresh.length || (page && !page.stale) ? ran.filter(r => r.what === 'tests' || r.what === 'page') : ran).filter(r => !r.stale).map(r => r.at)), since = !!last && (job.commandAt ?? 0) > last;
  if (since) unchecked.push({ text: 'A command ran after the last check. If it changed files, nobody checked that.' });
  const early = !!job.result && job.result !== 'ok'; if (early) unchecked.push({ text: 'The answer ended early, so the work may not be finished.' });

  // ---- all of it in one line
  const cut = early ? ' The answer ended early.' : '';
  const [result, head]: [Report['result'], string] = failed.length ? ['failed', failed[0].text]
    : open || (bad.length && page?.stale) ? ['open', open ? list('Not confirmed', open) : 'Some things on the list did not work, and were not tried again.']
      : strong.length ? [early || since || unrun ? 'partly' : 'checked', strong.slice(0, 2).join(' ') + (since ? ' A command ran after that.' : '') + cut]
        : part ? ['partly', part + cut]
          : stale ? ['unchecked', LATER + cut]
            : code.length || (job.commandAt && !files.length) || word ? ['unchecked', (form ? form + ' Nobody tried the work yet.' : said(/check of the work did not finish/) ? 'The check did not finish.' : clean.length && clean.length === alone.length ? 'The page opens without errors. Nobody compared it with everything you asked for.' : older.length ? LATER : 'Nobody checked this yet.') + cut]
              : passed.length ? ['partly', passed[0].text + cut] : ['none', files.length ? 'No code changed, so there was nothing to check.' : 'Nothing was changed.'];
  const top = head.includes('tests were run') ? head : head + unrun;
  const blocker = blockerOf(tests.filter(r => !(whole?.state === 'passed' && r.at < whole.at)), failed.length > 0 || stale, bad.length ? bad[0].what : '') || (job.verdict === 'problems' && job.faults?.length ? `The helper said: "${job.faults[0]}"` : '');
  const missing: ReportLine | undefined = job.unmade?.files.length ? { text: 'You stopped these pictures, so they are missing. You can have them made under "Pictures".', names: job.unmade.files.slice(0, 12) } : undefined;
  return { result, head: top, ...(blocker ? { blocker } : {}), ...(missing ? { missing } : {}), changed: files.slice(0, MOST_FILES).map(({ path, change, was, dir }) => ({ path, change, ...(was ? { was } : {}), ...(dir ? { dir } : {}) })), ...(files.length > MOST_FILES ? { more: files.length - MOST_FILES } : {}), ...(job.commandAt ? { commands: true as const } : {}), passed, failed, unchecked };
}

/** What stands in the way when a repair ended without success: which test, how often it was tried, and what was changed for it. */
function blockerOf(tests: Ran[], wrong: boolean, line: string): string {
  const last = tests.at(-1), r = tests.findLast(x => !x.stale && x.state !== 'passed') ?? (last?.stale && last.state !== 'passed' ? last : undefined);
  if (!wrong) return '';
  if (r?.stuck) { const { name, times, files } = r.stuck; return `"${name}" failed ${times} times in a row, each time after a change.${files.length ? ` Changed in between: ${files.map(f => f.file).join(', ')}.` : ''}`; }
  if (r?.names?.length) { const more = Math.max(r.failed ?? 0, r.names.length) - 1; return more ? `What fails: "${r.names[0]}" and ${more} more.` : `What fails: "${r.names[0]}".`; }
  return line ? `What does not work: "${line.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 160)}".` : '';
}
