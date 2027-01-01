// The words and rules around the list of an answer (parts/plan.ts runs it): how a line reads, which line the model means, which check
// it gave with it, and what it is told while lines are open. Nothing here runs or opens anything.
//
// At the end every line stands as one of five: Atlas tried it and it works (by), Atlas tried it and it does not (failed), only the
// model says so (done without by), open, or no wish at all (skip, with a reason the person sees).
import type { PlanLine, Ran } from './jobs.ts';
import { checkOf, type Check } from './proof.ts';
import { addressOf } from './served.ts';
import { asksTests } from './wishes.ts';

export const LONG = 220, MOST_ROWS = 40;
export const flat = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n) : '');
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** The lines that ask for something: background does not count, neither as done nor as open. */
export const wishes = (p: readonly PlanLine[]) => p.filter(l => !l.skip);
export const openIn = (p: readonly PlanLine[]) => p.filter(l => !l.done && !l.skip);

/** What the newest run of the tests says about the code as it is now. null: nobody ran them since the last change. */
export function testsRan(ran: readonly Ran[] | undefined): { ok: boolean; says: string } | null {
  const fresh = (ran ?? []).filter(r => r.what === 'tests' && !r.stale).sort((a, b) => a.at - b.at), r = fresh.findLast(x => x.scope === 'all') ?? fresh.at(-1);
  if (!r || (r.state === 'passed' && r.passed === 0)) return null;      // all were skipped, or there was none
  const n = (r.passed ?? 0) + (r.failed ?? 0);
  return r.state === 'passed' ? { ok: true, says: `the tests were run, and ${r.passed === undefined ? 'they' : r.passed} passed` } : { ok: false, says: r.state === 'never ended' ? 'the tests never came to an end' : r.failed ? `${r.failed} of ${n} tests failed${r.names?.length ? `: ${r.names.slice(0, 3).join('; ')}` : ''}` : 'the tests failed' };
}
/** A wish for tests that no check by Atlas stands for: what counts for it is a run of the tests. */
export const byRun = (l: Pick<PlanLine, 'what' | 'skip' | 'check'>) => !l.skip && !l.check?.program && asksTests(l.what);
/** Said to a model that is about to write its answer. */
export const NOT_RUN = 'Nobody has run the tests. Say so plainly in your answer, in a sentence of its own, and say how the person runs them. Do not say that they pass.';

const wordsOf = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);
const both = (a: Set<string>, b: Set<string>) => [...a].filter(w => b.has(w)).length;
/** Two lines that say the same in other words: most of the words of the shorter one are in both. */
export function alike(a: string, b: string): boolean { const x = wordsOf(a), y = wordsOf(b); return both(x, y) >= Math.max(1, Math.min(x.size, y.size) * 0.6); }

/** One line as the model reads it, with its number in the whole list. tried: also what Atlas measured when it did not work. */
export const lineText = (l: PlanLine, i: number, tried = false) => `${i + 1}. [${l.done ? 'x' : l.skip ? '-' : ' '}] ${l.what}${l.skip ? ` (background: ${l.skip})` : l.done && l.by === 'atlas' ? ' (Atlas checked it)' : l.done && l.seen ? ` (seen: ${l.seen})` : tried && l.failed ? ` (Atlas tried it: ${l.failed.slice(0, 240)})` : ''}`;
export const planText = (p: readonly PlanLine[], show: (l: PlanLine) => boolean = () => true, tried = false) => p.map((l, i) => (show(l) ? lineText(l, i, tried) : '')).filter(Boolean).join('\n');

// ---------- what a model sends

export const PAGE_FORM = '"page", "steps" and "expect"', PROGRAM_FORM = '"try", such as ["run node tool.mjs add 2 3", "says 5", "exit 0"] or ["start node server.mjs", "GET /items", "status 200"]';
const VERB = String.raw`(?:file|run|start|stop|says|exit|error says|status|json|keep|GET|POST|PUT|PATCH|DELETE|HEAD)\b`;
const texts = (v: unknown, cut: RegExp): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(cut) : []).filter((x): x is string => typeof x === 'string' && !!x.trim()).map(x => x.trim().slice(0, 4000));
/** The check that came with a line: of a page (proof.ts), or of a program or server (trials.ts). */
export function checkFrom(l: any): Check | null {
  const c = l?.check && typeof l.check === 'object' ? l.check : {}, cut = new RegExp(String.raw`\n+(?=\s*${VERB})`), page = l?.page ?? c.page;
  let program = texts(l?.try ?? c.try ?? l?.program ?? c.program, cut);
  // A small model puts the lines of a program where the steps of a page belong.
  if (!program.length && !page) { const s = texts(l?.steps ?? c.steps, cut); if (/^(?:run|start|file) \S|^(?:GET|POST|PUT|PATCH|DELETE) \//.test(s[0] ?? '')) program = s; }
  if (!program.length) return checkOf(l);
  // Lines of a program beside a page of a server: they prepare what the page shows.
  if (typeof page === 'string' && addressOf(page) !== null && (l?.steps ?? c.steps ?? l?.expect ?? c.expect)) return checkOf({ ...c, ...l, before: [...texts(l?.before ?? c.before, cut), ...program] });
  const expect = texts(l?.expect ?? c.expect, cut).map(e => e.replace(/^text\s*:\s*/i, 'says '));
  return { page: '', steps: [], expect: [], program: [...program, ...expect.filter(e => !program.includes(e))].slice(0, 40) };
}

export type Row = { what: string; was?: PlanLine; done: boolean; seen: string; check: Check | null; skip: string };
/** The line of the old list that is meant: by its number, by its words, or in nearly the same words. A line Atlas made is never replaced by a shorter wording of it. */
function meant(n: number, what: string, old: readonly PlanLine[]): PlanLine | undefined {
  const at = old[n - 1]; if (at && (!what || same(what, at.what) || alike(what, at.what))) return at;
  const plain = /^\d{1,2}[.)]\s*(?:\[.?\]\s*)?(.+)$/.exec(what)?.[1] ?? what, exact = old.find(o => same(o.what, what) || same(o.what, plain)); if (exact) return exact;
  const own = old.filter(o => o.own), cut = plain.length >= 24 ? own.filter(o => o.what.toLowerCase().startsWith(plain.toLowerCase())) : []; if (cut.length === 1) return cut[0];
  const x = wordsOf(plain), near = own.map(o => { const y = wordsOf(o.what), k = both(x, y); return { o, share: x.size && y.size && k >= x.size * 0.6 && k >= y.size * 0.5 ? k / Math.max(x.size, y.size) : 0 }; }).filter(r => r.share).sort((a, b) => b.share - a.share);
  return near.length && near[0].share > (near[1]?.share ?? 0) ? near[0].o : undefined;
}
/** What the model sent, line by line. says: what is wrong with it, for the model. */
export function rowsFrom(lines: unknown, old: readonly PlanLine[], says: string[]): Row[] {
  const out: Row[] = [];
  for (const l of (Array.isArray(lines) ? lines : []).slice(0, MOST_ROWS) as any[]) {
    const n = Number(typeof l === 'number' ? l : l?.n), given = flat(l?.what ?? l, LONG), was = meant(n, given, old), what = was?.what ?? given;
    if (!what) { if (Number.isFinite(n)) says.push(old.length ? `There is no line ${n}: the list has ${old.length}.` : `There is no list yet, so "n" means nothing. Send "what".`); continue; }
    const row = { what, ...(was ? { was } : {}), done: l?.done === true, seen: flat(l?.seen, LONG), check: checkFrom(l), skip: l?.skip === true ? '?' : flat(l?.skip, 160) };
    if (out.some(r => same(r.what, what))) { if (row.done || row.check) says.push(`"${flat(what, 80)}" came twice, and only the first counts. Put everything one line needs into one check.`); continue; }
    // Only said again in other words, before any work: it stands there already.
    if (!was && !row.done && !row.check && old.some(o => o.own && alike(o.what, what))) continue;
    out.push(row);
  }
  return out;
}
/** Which lines the model may set aside as mere background. The others stay open, with a word why. */
export function setAside(rows: Row[], old: readonly PlanLine[], says: string[]): PlanLine[] {
  const most = Math.floor(old.filter(l => l.own).length / 3), out: PlanLine[] = []; let n = old.filter(l => l.skip).length;
  for (const r of rows) {
    const no = !r.was?.own ? 'only a line of the list Atlas made can be background' : r.was.done || r.was.failed ? 'Atlas or you tried it already, so it is a wish' : count(r.skip) < 2 ? 'say in "skip" why it asks for nothing' : !r.was.skip && n >= most ? `no more than ${most} of these lines can be background` : '';
    if (no) { says.push(`"${flat(r.what, 80)}" stays open: ${no}.`); continue; }
    if (!r.was!.skip) n++;
    out.push({ what: r.what, done: false, own: true, ...(r.was!.part === undefined ? {} : { part: r.was!.part }), skip: r.skip });
  }
  return out;
}
const count = (s: string) => s.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;

// ---------- what a model is told

const MOST_NAMED = 8;
/** Which kinds of checks Atlas can run for this work. */
export type Forms = { page: boolean; program: boolean; /** pages come from a server of the project */ served?: boolean };
export const formOf = (f: Forms) => [f.page ? `for the page ${PAGE_FORM}${f.served ? ' (with "page": "/" or another address, because it comes from the server)' : ''}` : '', f.program ? `for a program or server ${PROGRAM_FORM}` : ''].filter(Boolean).join(', ');
/** The list Atlas made, as it is given to the model. most: about how many letters there is room for. */
export function given(p: readonly PlanLine[], most = 6000): string {
  const each = Math.max(50, Math.floor(most / Math.max(1, p.length)));
  return `Atlas made this list from the request, word for word, and the person sees it. Do not make another one. Work through it, and send finished lines with keep_plan by their number "n", each with its check:\n${p.map((l, i) => { const t = lineText(l, i, true); return t.length > each ? `${t.slice(0, each)}...` : t; }).join('\n')}`;
}
/** An answer wants to end with open lines: those to work on now, by number. mute: the tests cannot be run here, so their line stays open. */
export function openWords(p: readonly PlanLine[], f: Forms, mute = false): string {
  const open = openIn(p).filter(l => !(mute && byRun(l))), now = new Set(open.slice(0, MOST_NAMED)), form = formOf(f);
  return `Your list still has open lines:\n${planText(p, l => now.has(l), true)}${open.length > now.size ? `\nand ${open.length - now.size} more after these.` : ''}\nFor each of them: finish it, try it, and tick it with keep_plan by its number${form ? `, with a check that Atlas runs (${form})` : ''}. If one cannot be done or tried, leave it open and say so plainly in your answer.${mute ? ` ${NOT_RUN}` : ''} Then write your answer.`;
}
