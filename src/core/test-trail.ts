// What became of each test that failed in one answer: how often it failed again after a change, what was changed in between,
// and whether it is still there. A small model forgets this within a few rounds. One changed the same number in its own test
// seventeen times while the test kept failing, and others took the failing tests away, so that the last thing known was lost.
// Nothing here starts a program. It is told what a run printed, and looks at the project's test files.
import { ended, testFiles, testsIn, type Failure, type Look } from './checks.ts';
import { isTest } from './codemap.ts';

/** From this many failures in a row, with a change before each, the model is told what it has tried. Then at every second one: said every time, it is only read over. */
const OFTEN = 3;
/** file: the test file it stood in when it failed. '' : Atlas did not find it there (a name put together by the program), so it is never called gone. beside: the tests that stood there then. */
type Red = { file: string; beside: string[]; fail: Failure; n: number; tries: string[]; open: string[]; told: boolean };
/** What one run said: the tests that failed, and what it printed. failed: how many it counted. all: every test of the project was run, to the end. */
export type Ran = { failures: Failure[]; failed?: number; out: string; all: boolean };
const A_FILE = /\.(?:[cm]?[jt]sx?|py)$/i;

const TRY = '(?:debug|tmp|temp|scratch|trial|probe|repro)(?:[\\d_-][\\w-]*)?', MERE_TRY = new RegExp(`(?:^|/)[._]?${TRY}(?:\\.(?:test|spec))?\\.\\w+$|(?:^|/)test_${TRY}\\.py$|[_-](?:debug|scratch|probe)(?:\\.(?:test|spec))?\\.\\w+$`, 'i');
/** A file that only looks at something for a moment. It may fail, and go, without a word. */
export const mereTry = (p: string) => MERE_TRY.test(p);

const words = (s: string) => [...new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
/** The same test under a new name: half of the words of the shorter name are in the other one. */
const alike = (a: string, b: string) => { const [x, y] = [words(a), words(b)].sort((p, q) => p.length - q.length); return x.length > 1 && x.filter(w => y.some(v => v.startsWith(w) || w.startsWith(v))).length * 2 >= x.length; };
/** The name as it stands in the file: without the groups around it and the values it was run with. */
const bare = (name: string) => name.split(' > ').at(-1)!.split('::').at(-1)!.replace(/\[.*\]$/, '').split(/\.(?=test_\w+$)/).at(-1)!;
const quoted = (l: string[]) => `${l.slice(0, 4).map(n => `"${n.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 100)}"`).join(', ')}${l.length > 4 ? ` and ${l.length - 4} more` : ''}`;

export class Trail {
  private red = new Map<string, Red>();

  /** The answer changed a file. at: the line, or what it did to it. */
  changed(file: string, at = '') { for (const r of this.red.values()) r.open.push(`${file}|${at}`); }

  /** A run of tests has ended. Gives back what the model is told about those that fail again and again, or ''. */
  ran(run: Ran, look: Look): string {
    this.follow(look);
    const bad = new Map(run.failures.filter(f => f.name && !A_FILE.test(f.name)).map(f => [f.name, f])), good = new Set(ended(run.out).filter(e => e.ok).map(e => e.name));
    let files: { file: string; tests: string[] }[] | undefined, cured = false;
    const all = () => files ??= testFiles(look).map(file => ({ file, tests: testsIn(look.text(file)) }));
    // Many test programs do not name what passed. Then a test that is still there and is not among the failures of a whole run
    // has passed, unless a file could not even be loaded: that hides all tests in it.
    const quiet = run.all && !good.size && (run.failed ?? 0) <= bad.size && ![...bad.keys()].some(n => /^test\w*$/.test(bare(n)) && !all().some(f => f.tests.includes(bare(n))));
    for (const [name, r] of this.red) {
      if (bad.has(name)) continue;
      if (good.has(name) || (quiet && (!r.file || this.has(look, r.file, name)))) { this.red.delete(name); cured = true; }
    }
    const again: string[] = [];
    for (const [name, fail] of bad) {
      const was = this.red.get(name);
      if (!was) {
        const home = [...all()].sort((a, b) => Number(b.file === (fail.id ?? fail.file)) - Number(a.file === (fail.id ?? fail.file))).find(f => f.tests.includes(bare(name)));
        this.red.set(name, { file: home?.file ?? '', beside: home?.tests ?? [], fail, n: 1, tries: [], open: [], told: false });
        continue;
      }
      was.fail = fail;
      if (!was.open.length) continue;
      // What was changed cured another test: that is a way forward, not a circle.
      if (cured) { was.n = 1; was.tries = []; } else { was.n++; was.tries.push(...was.open); }
      was.open = [];
      if (!cured && was.n >= OFTEN && (was.n - OFTEN) % 2 === 0) again.push(name);
    }
    return again.length ? this.circle(again) : '';
  }

  /** The tests that failed, have not passed since, and are no longer in the project, or are set to be skipped. */
  gone(look: Look): string[] { this.follow(look); return [...this.red].filter(([name, r]) => r.file && !mereTry(r.file) && !this.has(look, r.file, name)).map(([name]) => name); }
  /** Those among them that the model has not been told about. Said once for each, unless it comes back and goes again. */
  lost(look: Look): string {
    const gone = this.gone(look); for (const [name, r] of this.red) if (r.told && !gone.includes(name)) r.told = false;
    const news = gone.filter(n => !this.red.get(n)!.told); for (const n of news) this.red.get(n)!.told = true;
    return news.length ? `${news.length === 1 ? 'A test that failed when it last ran is' : `${news.length} tests that failed when they last ran are`} no longer there, and nobody has seen ${news.length === 1 ? 'it' : 'them'} pass: ${quoted(news)}. Taking a failing test away repairs nothing, and what it found is forgotten. ${WAY_OUT}` : '';
  }
  /** The tests in this file that failed when they last ran. */
  failing(file: string): string[] { return [...this.red].filter(([, r]) => r.file === file && !mereTry(file)).map(([name]) => name); }

  /** For the person: the test that failed most often in a row, and which files were changed in between. null: none failed twice. */
  worst(): { name: string; times: number; files: { file: string; times: number }[] } | null {
    const [name, r] = [...this.red].filter(([, x]) => x.n > 1 && !mereTry(x.file)).sort((a, b) => b[1].n - a[1].n)[0] ?? []; if (!name || !r) return null;
    const by = new Map<string, number>(); for (const t of r.tries) { const file = t.split('|')[0]; by.set(file, (by.get(file) ?? 0) + 1); }
    return { name: name.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 120), times: r.n, files: [...by].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([file, times]) => ({ file, times })) };
  }

  private has(look: Look, file: string, name: string): boolean { return testsIn(look.text(file)).includes(bare(name)); }
  /** A test that got a new name, or went to another file, is still the same test. */
  private follow(look: Look) {
    let files: string[] | undefined;
    for (const [name, r] of [...this.red]) {
      if (!r.file || this.has(look, r.file, name)) continue;
      const moved = (files ??= testFiles(look)).find(f => f !== r.file && !mereTry(f) && this.has(look, f, name));
      if (moved) { r.file = moved; continue; }
      const now = testsIn(look.text(r.file)), next = now.find(t => !r.beside.includes(t) && !this.red.has(t) && alike(t, bare(name)));
      if (next) { this.red.delete(name); this.red.set(next, { ...r, beside: now, told: false }); }
    }
  }

  private circle(names: string[]): string {
    const name = names.sort((a, b) => this.red.get(b)!.n - this.red.get(a)!.n)[0], r = this.red.get(name)!, by = new Map<string, string[]>();
    for (const t of r.tries) { const [file, at] = t.split('|'); by.set(file, [...by.get(file) ?? [], at]); }
    const tried = [...by].slice(-6).map(([file, at]) => { const lines = [...new Set(at.filter(a => /^\d+$/.test(a)))]; return `- ${file}: changed ${at.length === 1 ? 'once' : `${at.length} times`}${lines.length ? `, at line ${lines.slice(-6).join(', ')}` : ''}`; });
    const tests = [...by.keys()].every(isTest), code = r.fail.code;
    return `[Atlas] ${names.length === 1 ? `"${name.slice(0, 120)}" has` : `${quoted(names)} have`} now failed ${r.n} times in a row, with a change before each run. Tried since the first time${names.length > 1 ? ` for "${name.slice(0, 80)}"` : ''}, and it did not help:\n${tried.join('\n')}\n`
      + `${tests ? 'All of these changes were in tests, and none in the code they test. Do not change the test again before you know which of the two is wrong. ' : by.size === 1 ? `All of these changes were in ${[...by.keys()][0]}, so the cause may be somewhere else. ` : ''}`
      + `${code ? `The first line of the project's own code in this failure is ${code.file}:${code.line}. Begin there.` : `The failure names no line of the code itself${r.fail.file && r.fail.line ? `, only the test's own (${r.fail.file}:${r.fail.line})` : ''}, so follow the wrong value back from there.`}`
      + ' Work out from the request, by hand and step by step, what must come out. If that is not what the test expects, the test is wrong: correct it once, and say so in your answer. If it is, look at the real values on the way with "watch" in check_project, and change what they show.';
  }
}

export const WAY_OUT = 'If the test was right, put it back and repair the code. If the test itself was wrong, write it anew with what the request really asks for. If it is not needed at all, say in your answer which test you took out and why.';
