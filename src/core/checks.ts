// A project's own checks: how this project is tested, type-checked, linted and built, and what a run of them said.
// Nothing here starts a program. It reads a few files of the project to find the command, and reads what a test
// program printed to tell a model with a small memory, in a few lines, what passed and what failed where.
// The readers were written against real output of node --test, unittest, pytest, vitest, jest, mocha, cargo, go and tsc.
// The one for dotnet was written from its documentation and has never seen a real run.
import { isTest } from './codemap.ts';

export type What = 'tests' | 'types' | 'lint' | 'build';
export const WHATS: What[] = ['tests', 'types', 'lint', 'build'];
export type Kind = 'node' | 'vitest' | 'jest' | 'mocha' | 'pytest' | 'unittest' | 'cargo' | 'go' | 'dotnet' | 'other';
/** from: shown to the person after the command, when the command or what it starts came from a file of the project. needs: why it cannot run yet. */
export type Check = { what: What; command: string; kind: Kind; from: string; needs?: string };
export type Project = { checks: Check[]; hint: string };
/** How the project's files are looked at: the names in one folder, and the text of one file ('' when it cannot be read). */
export type Look = { names(dir: string): { name: string; dir: boolean }[]; text(file: string): string };
/** code: the first line of the project's own code in what was printed, when the failure names one that is not in a test. */
export type Failure = { name: string; file?: string; line?: number; message: string; id?: string; code?: Place };
type Place = { file: string; line: number };
export type Result = { runner: string; found: boolean; passed?: number; failed: number; skipped?: number; failures: Failure[] };

const SCRIPT = /^[\w:.-]{1,40}$/;
const NOTES = ['AGENTS.md', 'ATLAS.md', 'CLAUDE.md'];
const JS_TEST = /[._-](test|spec)\.[cm]?[jt]sx?$/i, PY_TEST = /^test_.*\.py$|_test\.py$/i;
// A command named in the project's notes is taken only when it starts with a program that tests or builds, and is made of plain
// characters: nothing that joins commands, redirects, or lets a shell work something out.
const STARTS = /^(npm|pnpm|yarn|npx|bun|deno|node|python3?|py|pytest|tox|cargo|go|dotnet|make|mvn|gradle|\.\/gradlew|tsc|eslint|ruff|mypy|composer|bundle|rake) /;
const PLAIN = /^[\w .:=@\/"',*+-]{3,160}$/;
const NOT_A_CHECK = /(^| )(install|i|ci|add|remove|publish|deploy|push|login|init|start|dev|serve|watch|update|upgrade|clean)( |$)/;

const kindOf = (cmd: string): Kind => /\bvitest\b/.test(cmd) ? 'vitest' : /\bjest\b/.test(cmd) ? 'jest' : /\bmocha\b/.test(cmd) ? 'mocha' : /\bpytest\b|\btox\b/.test(cmd) ? 'pytest'
  : /\bunittest\b/.test(cmd) ? 'unittest' : /^cargo\b/.test(cmd) ? 'cargo' : /^go (test|vet|build)\b/.test(cmd) ? 'go' : /^dotnet\b/.test(cmd) ? 'dotnet' : /\bnode\b.* --test\b/.test(cmd) ? 'node' : 'other';
const whatOf = (cmd: string): What | null => /type-?check|check-types|\btsc\b|\bmypy\b|^cargo check\b|^go vet\b/.test(cmd) ? 'types' : /\blint|\beslint\b|\bruff\b|\bclippy\b/.test(cmd) ? 'lint'
  : /\btest|\bspec\b|\btox\b/.test(cmd) ? 'tests' : /\bbuild\b/.test(cmd) ? 'build' : null;

/** Commands the project's notes name, such as "Run the tests with `npm test`". */
function fromNotes(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(/`([^`\n]{3,170})`/g)) found.push(m[1]);
  for (const block of text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)) found.push(...block[1].split('\n'));
  return [...new Set(found.map(s => s.trim().replace(/^[$>] +/, '')))].filter(s => STARTS.test(s) && PLAIN.test(s) && !NOT_A_CHECK.test(s));
}

/**
 * How this project is checked. `python` is the Python on this PC (py, python or python3).
 * A command from the project's notes comes before one Atlas worked out, because the people of the project wrote it down.
 */
export function findChecks(look: Look, python: string): Project {
  const top = look.names(''), has = (n: string) => top.some(e => !e.dir && e.name.toLowerCase() === n.toLowerCase()), dir = (n: string) => top.some(e => e.dir && e.name === n);
  const files = (d: string) => (d === '' || dir(d) ? look.names(d).filter(e => !e.dir).map(e => e.name) : []);
  const checks: Check[] = [], add = (c: Check) => { if (!checks.some(x => x.what === c.what)) checks.push(c); };
  let pkg: any = null;
  if (has('package.json')) { try { pkg = JSON.parse(look.text('package.json')); } catch { /* not readable: treated as a project without scripts */ } }
  const scripts: Record<string, string> = pkg && pkg.scripts && typeof pkg.scripts === 'object' ? Object.fromEntries(Object.entries(pkg.scripts).filter(([k, v]) => SCRIPT.test(k) && typeof v === 'string')) as any : {};
  const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : 'npm';
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies }, installed = dir('node_modules');
  const NOT_INSTALLED = `The packages of this project are not installed (there is no node_modules folder), and this check needs them. check_project never installs anything. Tell the person, and run "${pm} install" with run_command only if they want it.`;
  const needs = (kind: Kind, cmd: string) => (!installed && Object.keys(deps).length && (kind !== 'node' || /\b(tsx|ts-node|--import|--require|-r)\b/.test(cmd)) ? NOT_INSTALLED : undefined);
  /** A script of package.json, with every word of what it starts, the steps npm adds before and after it included. */
  const script = (name: string, what: What, named = '') => {
    const parts = [`pre${name}`, name, `post${name}`].filter(k => scripts[k]);
    const kind = kindOf(scripts[name]);
    add({ what, kind, command: name === 'test' ? `${pm} test` : `${pm} run ${name}`, needs: needs(kind === 'other' && /^(node|echo|exit)\b/.test(scripts[name]) ? 'node' : kind, scripts[name]),
      from: ` (${named}package.json says ${parts.map(k => `"${k}" is: ${scripts[k]}`).join(' and ')})` });
  };

  const notes = NOTES.find(has);
  if (notes) for (const cmd of fromNotes(look.text(top.find(e => e.name.toLowerCase() === notes.toLowerCase())!.name))) {
    const what = whatOf(cmd), viaScript = /^(?:npm|pnpm|yarn)(?: run)? ([\w:.-]+)$/.exec(cmd)?.[1];
    if (!what) continue;
    if (viaScript && scripts[viaScript]) { if (!checks.some(c => c.what === what)) script(viaScript, what, `named in ${notes}; `); }
    else if (!viaScript) add({ what, kind: kindOf(cmd), command: cmd, from: ` (this command is named in ${notes})`, needs: /^(npx|tsc|eslint)\b/.test(cmd) ? needs('other', cmd) : undefined });
  }

  if (pkg) {
    if (scripts.test && !/no test specified/.test(scripts.test)) script('test', 'tests');
    for (const [what, names] of [['types', ['typecheck', 'type-check', 'check-types', 'types', 'tsc']], ['lint', ['lint']], ['build', ['build']]] as const) { const n = names.find(k => scripts[k]); if (n) script(n, what); }
    const own = (kind: Kind, command: string) => add({ what: 'tests', kind, command, from: '', needs: needs(kind, command) });
    if (deps.vitest) own('vitest', 'npx --no-install vitest run');
    else if (deps.jest) own('jest', 'npx --no-install jest');
    else if (deps.mocha) own('mocha', 'npx --no-install mocha');
    if (has('tsconfig.json') && deps.typescript) add({ what: 'types', kind: 'other', command: 'npx --no-install tsc --noEmit', from: '', needs: needs('other', '') });
  }
  const js = ['', 'test', 'tests', '__tests__', 'src'].some(d => files(d).some(f => JS_TEST.test(f) || (d === 'test' && /\.[cm]?js$/i.test(f))));
  if (js) add({ what: 'tests', kind: 'node', command: 'node --test', from: '' });

  const pyTests = ['', 'tests', 'test'].flatMap(d => files(d).filter(f => PY_TEST.test(f)).map(f => (d ? `${d}/${f}` : f)));
  const isPython = ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'pytest.ini', 'tox.ini'].some(has) || top.some(e => !e.dir && /\.py$/i.test(e.name));
  if (pyTests.length) {
    const marks = has('pytest.ini') || has('conftest.py') || files('tests').includes('conftest.py') || ['pyproject.toml', 'requirements.txt', 'requirements-dev.txt', 'setup.cfg', 'tox.ini'].some(f => has(f) && /\bpytest\b/.test(look.text(f)));
    // Tests written as plain functions are for pytest: unittest would run none of them.
    const plain = pyTests.slice(0, 6).some(f => { const t = look.text(f); return !!t && !/\bunittest\b/.test(t); });
    const inFolder = pyTests[0].includes('/') ? pyTests[0].split('/')[0] : '';
    if (marks || plain) add({ what: 'tests', kind: 'pytest', command: `${python} -m pytest -q`, from: '' });
    else add({ what: 'tests', kind: 'unittest', command: inFolder && !files(inFolder).includes('__init__.py') ? `${python} -m unittest discover -s ${inFolder}` : `${python} -m unittest`, from: '' });
  }
  if (has('Cargo.toml')) { add({ what: 'tests', kind: 'cargo', command: 'cargo test', from: '' }); add({ what: 'types', kind: 'cargo', command: 'cargo check', from: '' }); add({ what: 'build', kind: 'cargo', command: 'cargo build', from: '' }); }
  if (has('go.mod')) { add({ what: 'tests', kind: 'go', command: 'go test ./...', from: '' }); add({ what: 'types', kind: 'go', command: 'go vet ./...', from: '' }); add({ what: 'build', kind: 'go', command: 'go build ./...', from: '' }); }
  const net = top.some(e => !e.dir && /\.(sln|slnx|csproj|fsproj)$/i.test(e.name));
  if (net) { add({ what: 'tests', kind: 'dotnet', command: 'dotnet test', from: '' }); add({ what: 'build', kind: 'dotnet', command: 'dotnet build', from: '' }); }
  const make = top.find(e => !e.dir && /^(GNUmakefile|makefile)$/i.test(e.name));
  if (make) {
    const text = look.text(make.name);
    for (const [what, target] of [['tests', 'test'], ['tests', 'check'], ['lint', 'lint'], ['build', 'build'], ['build', 'all']] as const) {
      const body = new RegExp(`^${target}:.*(?:\\n\\t.*)*`, 'm').exec(text)?.[0];
      if (body && body.length < 200) add({ what, kind: 'other', command: `make ${target}`, from: ` (${make.name} says: ${body.replace(/\n\t/g, ' ; ')})` });
    }
  }

  const web = top.some(e => !e.dir && /\.html?$/i.test(e.name));
  const hint = pkg || top.some(e => !e.dir && /\.[cm]?[jt]s$/i.test(e.name))
    ? `How to add a small one with what is here, installing nothing: Node has a test runner built in. Write a file test/<name>.test.${pkg?.type === 'module' ? 'mjs' : 'js'} that loads "node:test" and "node:assert" and the code to test, with one test('what it should do', () => { assert.equal(got, wanted); }) for each thing. check_project then runs it with "node --test". Code that only works inside a web page cannot be loaded this way${web ? ': try the page with try_page' : ''}.`
    : isPython ? 'How to add a small one with what is here, installing nothing: Python has unittest built in. Write tests/test_<name>.py with "import unittest", a class from unittest.TestCase and methods whose names start with test_, and an empty file tests/__init__.py. check_project then runs it.'
    : has('Cargo.toml') ? 'How to add a small one: in the file of the code, add "#[cfg(test)] mod tests { use super::*; #[test] fn it_works() { assert_eq!(got, wanted); } }".'
    : has('go.mod') ? 'How to add a small one: beside the code, write <name>_test.go in the same package with "func TestXxx(t *testing.T)" that calls t.Errorf when a result is wrong.'
    : net ? 'A test project for .NET needs packages from the internet, so do not add one by yourself. Tell the person.'
    : web ? 'This looks like a web page: try it with try_page instead.'
    : 'Atlas found nothing here that it knows how to test. If the project has a command for it, name it in AGENTS.md in backticks, or run it with run_command.';
  return { checks, hint };
}

// ---- running only a part ----

const WORD = /^[\p{L}\p{N} _.,:=+@\/()\[\]#>-]{1,120}$/u;
const q = (s: string) => `"${s}"`;

/**
 * The command for one file, one name, or what failed last time. These are fixed commands of Atlas with the file or name set in:
 * the text is held to plain characters, so that it cannot end the quotes or start anything. A sentence instead when it cannot be done.
 */
export function narrow(c: Check, o: { file?: string; name?: string; failed?: Failure[] }, python: string): Check | string {
  const bad = [o.file, o.name].find(s => s !== undefined && (!WORD.test(s) || s.startsWith('-')));
  if (bad !== undefined) return '"only" may hold letters, digits, spaces and . , : = + @ / ( ) [ ] # > - only, and at most 120 of them.';
  const lost = o.failed ?? [], uniq = (l: (string | undefined)[], ok: RegExp) => [...new Set(l.filter((s): s is string => !!s && ok.test(s) && !s.startsWith('-')))].slice(0, 10);
  const failedFiles = uniq(lost.map(f => f.id ?? f.file), WORD);
  const files = o.file ? [o.file] : o.failed ? failedFiles : [], npx = 'npx --no-install';
  const made = (command: string): Check => ({ ...c, command, from: '' });
  const noFile = (lang: string) => `For ${lang}, give the name of a test in "only", not a file.`;
  switch (c.kind) {
    case 'node': return files.length ? made(`node --test ${files.map(q).join(' ')}`) : o.name ? made(`node --test --test-name-pattern=${q(o.name)}`) : 'Atlas does not know which files failed last time. Leave out "failed".';
    case 'vitest': case 'jest': case 'mocha': { const run = c.kind === 'vitest' ? `${npx} vitest run` : `${npx} ${c.kind}`;
      return files.length ? made(`${run} ${files.map(q).join(' ')}`) : o.name ? made(`${run} ${c.kind === 'mocha' ? '-g' : '-t'} ${q(o.name)}`) : 'Atlas does not know which files failed last time. Leave out "failed".'; }
    case 'pytest': return o.failed ? made(`${python} -m pytest -q --lf`) : made(`${python} -m pytest -q ${o.file ? q(o.file) : `-k ${q(o.name!)}`}`);
    case 'unittest': {
      // Tests in a folder that is not a package are found by looking through it, so a part of them is chosen by name there too.
      const folder = / discover -s (\w+)$/.exec(c.command)?.[1], base = `${python} -m unittest${folder ? ` discover -s ${folder}` : ''}`, n = uniq(lost.map(f => f.name), /^\w+$/);
      if (o.failed) return n.length ? made(`${base} ${n.map(x => `-k ${x}`).join(' ')}`) : 'Atlas does not know the names of what failed last time. Leave out "failed".';
      return made(o.file ? (folder ? `${base} -p ${q(o.file.split('/').pop()!)}` : `${base} ${q(o.file)}`) : `${base} -k ${q(o.name!)}`);
    }
    case 'cargo': { const n = uniq(lost.map(f => f.name), /^[\w:]+$/); return o.file ? noFile('Rust') : o.failed ? (n.length ? made(`cargo test -- ${n.join(' ')}`) : 'Atlas does not know the names of what failed last time. Leave out "failed".') : made(`cargo test ${q(o.name!)}`); }
    case 'go': { const n = uniq(lost.map(f => f.name.split('/')[0]), /^\w+$/); return o.file ? noFile('Go') : o.failed ? (n.length ? made(`go test ./... -run ${q(n.join('|'))}`) : 'Atlas does not know the names of what failed last time. Leave out "failed".') : made(`go test ./... -run ${q(o.name!)}`); }
    case 'dotnet': return o.name ? made(`dotnet test --filter ${q(o.name)}`) : 'For .NET, give the name of a test in "only".';
    default: return 'Atlas does not know how to run only a part of this project\'s tests, because it does not know the program behind its test command. Leave out "only" and "failed" to run all of them.';
  }
}

// ---- reading what a test program printed ----

const num = (s: string | undefined) => (s === undefined ? 0 : Number(s));
const count = (text: string, re: RegExp) => { const m = re.exec(text); return m ? Number(m[1]) : undefined; };
/** Colours and cursor moves taken out, line ends made the same. */
export const clean = (s: string) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\r\n?/g, '\n');

/** A path as the file tools want it: inside the project, with forward slashes. Null for a file outside (the test program's own, a library's). */
function inside(root: string, file: string): string | null {
  let f = file.trim();
  if (f.startsWith('file:')) { try { f = decodeURIComponent(f); } catch { /* not written that way */ } }      // "Atlas%20Work%20Folder"
  f = f.replace(/^file:\/\/\/?(?=[A-Za-z]:)/, '').replace(/^file:\/\//, '').replace(/\\/g, '/');
  const r = root.replace(/\\/g, '/').replace(/\/+$/, '');
  if (r && f.toLowerCase().startsWith(r.toLowerCase() + '/')) f = f.slice(r.length + 1);
  else if (/^([A-Za-z]:)?\//.test(f) || f.startsWith('node:')) return null;
  f = f.replace(/^\.\//, '');
  return /(^|\/)(node_modules|site-packages)\//.test(f) || f.startsWith('../') ? null : f;
}
/** The first place in these lines that is a file of the project. `re` must give the file and the line. */
function place(root: string, text: string, re: RegExp, last = false): { file?: string; line?: number; code?: Place } {
  let hit: Place | undefined, code: Place | undefined;
  for (const m of text.matchAll(re)) { const file = inside(root, m[1]); if (!file) continue; const at = { file, line: Number(m[2]) }; if (last || !hit) hit = at; if (!isTest(file) && (last || !code)) code = at; }
  return { ...hit, ...(code && { code }) };
}
/** One line of a stack: "at f (C:\\My Work\\a.js:3:7)" or "at C:\\My Work\\a.js:3:7". A folder's name may have spaces. */
const FRAME = /(?:\(|^\s*at (?:async )?|(?<![\w:%./\\-]))((?:file:\/\/\/?)?(?:[A-Za-z]:(?=[\\/]))?[^\n():]+):(\d+):\d+\)?$/gm;
const firstLine = (s: string) => s.split('\n').map(l => l.trim()).find(l => l) ?? '';

type Reader = (out: string, root: string) => Result | null;

const nodeSpec: Reader = (out, root) => {
  const tests = count(out, /^\W{0,3} ?tests (\d+)$/m), fail = count(out, /^\W{0,3} ?fail (\d+)$/m);
  if (tests === undefined || fail === undefined) return null;
  const part = out.split(/^\W{0,3} ?failing tests:$/m)[1] ?? '', failures: Failure[] = [];
  for (const b of part.split(/^(?=test at )/m)) {
    const m = /^test at (.+):(\d+):\d+\n\W{0,3} ?(.+?)(?: \([\d.]+ms\))?\n([\s\S]*)$/.exec(b);
    if (!m) continue;
    const at = place(root, m[4], FRAME), file = inside(root, m[1]) ?? undefined;
    failures.push({ name: m[3], file: at.file ?? file, line: at.line ?? Number(m[2]), message: firstLine(m[4]), id: file, ...(at.code && { code: at.code }) });
  }
  // A group counts as failed when a test in it failed. Only the tests themselves are listed.
  return { runner: 'node --test', found: true, passed: count(out, /^\W{0,3} ?pass (\d+)$/m), failed: fail + num(/^\W{0,3} ?cancelled (\d+)$/m.exec(out)?.[1]), skipped: num(/^\W{0,3} ?skipped (\d+)$/m.exec(out)?.[1]) + num(/^\W{0,3} ?todo (\d+)$/m.exec(out)?.[1]), failures };
};

const nodeTap: Reader = (out, root) => {
  const tests = count(out, /^# tests (\d+)$/m), fail = count(out, /^# fail (\d+)$/m);
  if (tests === undefined || fail === undefined) return null;
  const failures: Failure[] = [];
  for (const m of out.matchAll(/^( *)not ok \d+ - (.+)\n\1  ---\n([\s\S]*?)\n\1  \.\.\.$/gm)) {
    if (/^\s*type: 'suite'/m.test(m[3]) || /subtests? failed/.test(m[3])) continue;
    const loc = /location: '(.+):(\d+):\d+'/.exec(m[3]), at = place(root, m[3], FRAME), file = loc ? inside(root, loc[1]) ?? undefined : undefined;
    const said = /^\s*error: (?:'(.*)'|"(.*)")$/m.exec(m[3]), long = /^\s*error: \|-\n\s*(.+)$/m.exec(m[3]), kind = /^\s*name: '(.+)'$/m.exec(m[3])?.[1];
    failures.push({ name: m[2].replace(/ # .*$/, ''), file: at.file ?? file, line: at.line ?? (loc ? Number(loc[2]) : undefined), message: `${kind ? `${kind}: ` : ''}${said?.[1] ?? said?.[2] ?? long?.[1] ?? ''}`, id: file, ...(at.code && { code: at.code }) });
  }
  return { runner: 'node --test', found: true, passed: count(out, /^# pass (\d+)$/m), failed: fail + num(/^# cancelled (\d+)$/m.exec(out)?.[1]), skipped: num(/^# skipped (\d+)$/m.exec(out)?.[1]) + num(/^# todo (\d+)$/m.exec(out)?.[1]), failures };
};

const unittest: Reader = (out, root) => {
  const ran = count(out, /^Ran (\d+) tests? in /m);
  if (ran === undefined) return null;
  const end = /^(?:FAILED|OK)(?: \((.*)\))?$/m.exec(out)?.[1] ?? '', n = (k: string) => num(new RegExp(`${k}=(\\d+)`).exec(end)?.[1]);
  const failed = n('failures') + n('errors') + n('unexpected successes'), skipped = n('skipped') + n('expected failures'), failures: Failure[] = [];
  for (const b of out.split(/^={30,}\n/m).slice(1)) {
    const m = /^(?:FAIL|ERROR): (\S+) \((.+?)\)(?: \[.*\])?\n-{30,}\n([\s\S]*?)(?=\n-{30,}\n|$)/.exec(b);
    if (!m) continue;
    // The deepest line of the project's own code is where it went wrong: for a failed comparison that is the test's line.
    const at = place(root, m[3], /^ *File "(.+)", line (\d+)/gm, true);
    const message = m[3].split('\n').findLast(l => /^[A-Za-z_][\w.]*(Error|Exception|Exit|Interrupt|Warning)?\b.*:|^[A-Za-z_][\w.]*(Error|Exception)$/.test(l) && !/^Traceback/.test(l)) ?? firstLine(m[3]);
    failures.push({ name: m[1], ...at, message, id: m[2].endsWith(`.${m[1]}`) || m[2].startsWith('unittest.') ? m[2].replace(/^unittest\.loader\._FailedTest\./, '') : `${m[2]}.${m[1]}` });
  }
  return { runner: 'unittest', found: true, passed: Math.max(0, ran - failed - skipped), failed, skipped, failures };
};

const pytest: Reader = (out, root) => {
  const end = /^=* ?((?:\d+ [a-z]+,? ?)+) in [\d.]+s(?: \([\d:]+\))? ?=*$/m.exec(out)?.[1], none = /^=* ?no tests ran in [\d.]+s ?=*$/m.test(out);
  if (!end && !none) return null;
  const n = (k: string) => num(new RegExp(`(\\d+) ${k}\\b`).exec(end ?? '')?.[1]), failures: Failure[] = [];
  const parts = new Map<string, string>();
  for (const s of out.split(/^(?=_{3,} .+ _{3,}$)/m)) { const m = /^_{3,} (.+?) _{3,}\n([\s\S]*)$/.exec(s); if (m) parts.set(m[1].replace(/^ERROR collecting /, ''), m[2].split(/^=+ .* =+$/m)[0]); }
  for (const m of out.matchAll(/^(FAILED|ERROR) (\S+?)(?: - (.*))?$/gm)) {
    const [file, ...rest] = m[2].split('::'), body = parts.get(rest.join('.') || file) ?? parts.get(rest.at(-1) ?? '') ?? '';
    const at = place(root, body, /^(\S+?):(\d+): /gm, true), said = /^E +(.+)$/m.exec(body)?.[1];
    failures.push({ name: rest.join('.') || file, file: at.file ?? inside(root, file) ?? undefined, line: at.line, message: said ?? m[3] ?? '', id: m[2], ...(at.code && { code: at.code }) });
  }
  return { runner: 'pytest', found: true, passed: n('passed'), failed: n('failed') + n('errors?'), skipped: n('skipped') + n('xfailed') + n('deselected'), failures };
};

const vitest: Reader = (out, root) => {
  const end = /^ +Tests +(.+) \((\d+)\)$/m.exec(out), noTests = /^No test files found/m.test(out);
  if (!end && !/^ +Test Files +.+\(\d+\)$/m.test(out)) return noTests ? { runner: 'vitest', found: true, passed: 0, failed: 0, failures: [] } : null;
  const n = (k: string) => num(new RegExp(`(\\d+) ${k}`).exec(end?.[1] ?? '')?.[1]), failures: Failure[] = [], seen = new Set<string>();
  for (const b of out.split(/^(?= FAIL  )/m).slice(1)) {
    const m = /^ FAIL  (.+)\n([\s\S]*)$/.exec(b);
    if (!m || seen.has(m[1])) continue;
    const [file, ...rest] = m[1].replace(/ \[ .* \]$/, '').split(' > '), body = m[2].split(/^\S{0,3}(?:⎯|-){5,}/m)[0];
    seen.add(m[1]);
    failures.push({ name: rest.join(' > ') || file, ...place(root, body, /^ \S{1,3} (?:\S+ )?(\S+?):(\d+):\d+$/gm), message: firstLine(body), id: file });
    if (failures.at(-1)!.file === undefined) failures.at(-1)!.file = inside(root, file) ?? undefined;
  }
  // A file that could not be loaded has no tests to count, but it failed.
  return { runner: 'vitest', found: true, passed: n('passed'), failed: Math.max(n('failed'), failures.length), skipped: n('skipped') + n('todo'), failures };
};

const jest: Reader = (out, root) => {
  const end = /^Tests: +(.+), (\d+) total$/m.exec(out);
  if (!end) return /^No tests found, exiting with code/m.test(out) ? { runner: 'jest', found: true, passed: 0, failed: 0, failures: [] } : null;
  const n = (k: string) => num(new RegExp(`(\\d+) ${k}`).exec(end[1])?.[1]), failures: Failure[] = [];
  let suite: string | undefined;
  for (const b of out.split(/^(?=FAIL |  \S (?=.+\n\n))/m)) {
    const f = /^FAIL (\S+)/.exec(b); if (f) { suite = inside(root, f[1]) ?? undefined; continue; }
    const m = /^  \S (.+)\n\n([\s\S]*)$/.exec(b);
    if (!m || /^(Test Suites|Tests):/.test(m[1])) continue;
    const body = m[2].split(/^Test Suites:/m)[0], got = ['Expected', 'Received'].map(k => new RegExp(`^ +${k}.*: +(.+)$`, 'm').exec(body)?.[0].trim()).filter(Boolean);
    failures.push({ name: m[1].replace(/ › /g, ' > '), ...place(root, body, FRAME), message: [firstLine(body), ...got].join('; '), id: suite });
    if (failures.at(-1)!.file === undefined) failures.at(-1)!.file = suite;
  }
  return { runner: 'jest', found: true, passed: n('passed'), failed: n('failed'), skipped: n('skipped') + n('todo'), failures };
};

const mocha: Reader = (out, root) => {
  const passed = count(out, /^ +(\d+) passing\b/m), failed = count(out, /^ +(\d+) failing$/m);
  if (passed === undefined && failed === undefined) return null;
  const tail = failed === undefined ? '' : out.slice(out.search(/^ +\d+ failing$/m)), failures: Failure[] = [];
  for (const b of tail.split(/^(?= +\d+\) )/m).slice(1)) {
    const m = /^ +\d+\) ([\s\S]+?):\n([\s\S]*)$/.exec(b);
    if (!m) continue;
    const at = place(root, m[2], FRAME);
    failures.push({ name: m[1].split('\n').map(s => s.trim()).join(' > '), ...at, message: firstLine(m[2]), id: place(root, m[2], FRAME, true).file });
  }
  return { runner: 'mocha', found: true, passed: passed ?? 0, failed: failed ?? 0, skipped: num(/^ +(\d+) pending$/m.exec(out)?.[1]), failures };
};

const cargo: Reader = (out, root) => {
  const ends = [...out.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored;/gm)];
  if (!ends.length) return null;
  const sum = (i: number) => ends.reduce((a, m) => a + Number(m[i]), 0), failures: Failure[] = [];
  for (const m of out.matchAll(/^---- (\S+) stdout ----\n([\s\S]*?)(?=\n---- \S+ stdout ----\n|\n\nfailures:\n|(?![\s\S]))/gm)) {
    const now = /panicked at (\S+?):(\d+):\d+:\n([\s\S]*?)(?=\nnote: |\n\n|$)/.exec(m[2].trim()), old = /panicked at '([\s\S]*?)', (\S+?):(\d+):\d+/.exec(m[2]);
    const file = inside(root, now?.[1] ?? old?.[2] ?? '') ?? undefined;
    failures.push({ name: m[1], file, line: file ? Number(now?.[2] ?? old?.[3]) : undefined, message: (now?.[3] ?? old?.[1] ?? firstLine(m[2])).split('\n').map(s => s.trim()).join(' ') });
  }
  return { runner: 'cargo test', found: true, passed: sum(1), failed: sum(2), skipped: sum(3), failures };
};

const go: Reader = (out, root) => {
  if (!/^(ok|FAIL|\?) *\t\S+|^--- (FAIL|PASS): /m.test(out)) return null;
  const failures: Failure[] = [], verbose = /^=== RUN /m.test(out), any = /^(ok|FAIL) *\t|^ *--- /m.test(out);
  for (const m of out.matchAll(/^ *--- FAIL: (\S+) \(.*\)\n((?: {4,}.*\n|panic: .*\n|\n|goroutine .*\n|\t.*\n|[\w.()*\/]+\(.*\)\n|created by .*\n)*)/gm)) {
    if (failures.some(f => m[1].startsWith(`${f.name}/`) || f.name.startsWith(`${m[1]}/`))) continue;
    // With -v, what a test said stands above its FAIL line; without, below it.
    const above = verbose ? new RegExp(`^=== RUN +${m[1].replace(/[^\w\/]/g, '.')}\\n((?: {4,}.*\\n)+)`, 'm').exec(out)?.[1] ?? '' : '';
    const said = /^ {4,}(\S+\.go):(\d+): (.*)$/m.exec(m[2] + above), panic = /^panic: (.*)$/m.exec(m[2]);
    // Go names a test's own file without its folder, and a panic's with the whole path.
    const at = panic ? place(root, m[2], /^\t(\S+\.go):(\d+)/gm) : said ? { file: said[1], line: Number(said[2]) } : {};
    failures.push({ name: m[1], ...at, message: panic ? `panic: ${panic[1]}` : said?.[3] ?? firstLine(m[2]) });
  }
  const built = [...out.matchAll(/^FAIL\t(\S+) \[build failed\]$/gm)].length;
  return { runner: 'go test', found: true, passed: verbose ? [...out.matchAll(/^ *--- PASS: /gm)].length : any ? undefined : 0, failed: failures.length + built, skipped: verbose ? [...out.matchAll(/^ *--- SKIP: /gm)].length : undefined, failures };
};

/** Written from the documentation of dotnet test. It has never been tried on a real run. */
const dotnet: Reader = (out, root) => {
  const end = /^\s*(?:Failed|Passed)! +- +Failed: +(\d+), Passed: +(\d+), Skipped: +(\d+), Total: +(\d+)/m.exec(out) ?? /^Test summary: total: (\d+), failed: (\d+), succeeded: (\d+), skipped: (\d+)/m.exec(out);
  if (!end) return null;
  const old = /Failed: /.test(end[0]), failures: Failure[] = [];
  for (const m of out.matchAll(/^\s*Failed (\S+) \[.*\]\n([\s\S]*?)(?=^\s*(?:Failed|Passed|Skipped) \S+ \[|^\s*(?:Failed|Passed)! |$(?![\s\S]))/gm)) {
    const at = /in (.+?):line (\d+)/.exec(m[2]), file = at ? inside(root, at[1]) ?? undefined : undefined;
    failures.push({ name: m[1], file, line: file ? Number(at![2]) : undefined, message: firstLine(/Error Message:\n([\s\S]*?)(?=\n\s*Stack Trace:|$)/.exec(m[2])?.[1] ?? m[2]) });
  }
  return { runner: 'dotnet test', found: true, failed: Number(end[old ? 1 : 2]), passed: Number(end[old ? 2 : 3]), skipped: Number(end[old ? 3 : 4]), failures };
};

const READERS: Reader[] = [vitest, jest, pytest, unittest, cargo, nodeTap, nodeSpec, dotnet, mocha, go];

/** Lines that name a place in a file with a fault, for output no reader knows: a compiler's, a type checker's, a linter's. */
export function problems(outIn: string, root: string): Failure[] {
  const out = clean(outIn), found: Failure[] = [], lines = out.split('\n');
  for (let i = 0; i < lines.length && found.length < 40; i++) {
    const l = lines[i];
    const m = /^(?:vet: )?([^\s:()]+\.\w{1,6})(?:\((\d+),\d+\)|:(\d+)(?::\d+)?):? (?:- )?(.+)$/.exec(l)                       // tsc, go, gcc, mypy, ruff
      ?? /^ *--> ([^\s:]+):(\d+)():\d+()$/.exec(l);                                                                           // rustc: the message is the line above
    if (m) {
      const file = inside(root, m[1]); if (!file || /^\s*(warning|note)\b/i.test(m[4] ?? '')) continue;
      const message = m[4] || lines.slice(Math.max(0, i - 3), i).findLast(x => /^error/.test(x)) || '';
      if (message && !found.some(f => f.file === file && f.line === Number(m[2] || m[3]))) found.push({ name: '', file, line: Number(m[2] || m[3]), message });
      continue;
    }
    // eslint names the file on a line of its own, and the places under it.
    const e = /^ +(\d+):\d+ +error +(.+?)(?:  +\S+)?$/.exec(l);
    if (e) { const head = lines.slice(0, i).findLast(x => /^\S.*\.\w{1,6}$/.test(x)), file = head ? inside(root, head) : null; if (file) found.push({ name: '', file, line: Number(e[1]), message: e[2] }); }
  }
  return found;
}

/** What a test program printed, read by the first reader that knows it. */
export function read(outIn: string, root: string): Result {
  const out = clean(outIn);
  for (const r of READERS) { const got = r(out, root); if (got) return got; }
  return { runner: '', found: false, failed: 0, failures: [] };
}

/** A sentence when the run failed because a program or package is not there, and the line that says so. */
export function missing(outIn: string, exitCode: number | null): string | null {
  const out = clean(outIn);
  const line = /^.*(command not found|: not found$|is not recognized as (?:an internal|the name of a cmdlet)|No module named ['"]?[\w.]+|Cannot find (?:module|package) '[^']+'|ERR_MODULE_NOT_FOUND|npx canceled due to missing packages|could not determine executable to run|No such file or directory \(os error 2\)|missing script: ).*$/m.exec(out)?.[0];
  return line && exitCode !== 0 ? line.trim().slice(0, 240) : null;
}

// ---- a run in which nothing was tried ----

/** The name a command asks for, as node, vitest, jest, mocha, pytest and go take it. */
const ASKED = /(?:--test-name-pattern|--testNamePattern|--grep|\s-(?:t|g|k|run))(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/;
/**
 * A run for tests of one name in which no test has that name. Node counts the file as one test that passed then, others skip all
 * and call it good. A model looked for "timed out" where the test said "times out", took five such runs for a test that passed
 * alone, and hunted for a fault between the tests that was not there. Null when something was tried, or it cannot be told.
 */
export function noneTried(command: string, res: Result, outIn: string, look: Look): string | null {
  const m = ASKED.exec(command), asked = (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
  if (!asked || !res.found || res.failed) return null;
  const files = testFiles(look), seen = [...clean(outIn).matchAll(ENDED)].map(e => (e[2] ?? e[4] ?? '').trim()).filter(Boolean);
  // Node: every line that ended is a file, not a test.
  const onlyFiles = res.runner === 'node --test' && seen.length > 0 && seen.every(n => JS_TEST.test(n.replace(/\\/g, '/')) || files.some(f => n.replace(/\\/g, '/').endsWith(f)));
  if (!onlyFiles && res.passed !== 0) return null;
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [], want = words(asked);
  const near = files.flatMap(f => [...look.text(f).matchAll(DEFINED)].map(t => (t[1] ?? t[2] ?? t[3] ?? t[4]).replace(/\\(.)/g, '$1')))
    .map(name => ({ name, n: words(name).filter(w => want.some(x => x.startsWith(w) || w.startsWith(x))).length })).filter(t => t.n).sort((a, b) => b.n - a.n).slice(0, 3);
  return `RESULT: NO TEST RAN. No test has "${cut(asked, 80)}" in its name, so nothing is known: this is not a test that passed.${near.length ? ` The names nearest to it:\n${near.map(t => `- ${cut(t.name, 120)}`).join('\n')}` : ''}`;
}

// ---- a run that never came to its end ----

/** One test that has ended, as the test programs print it: "✔ name (3ms)", "ok 1 - name", "test_a.py::test_b PASSED". */
const ENDED = /^[ \t]*(?:([✔✓✖✗×]) (.+?)(?: \(?[\d.]+ ?m?s\)?)?|(not ok|ok) \d+ - (.+?)|(\S+::\S+) (PASSED|FAILED|ERROR)\b.*)[ \t]*$/gm;
export const ONE_ENDED = new RegExp(ENDED.source, 'm');
/** A command that runs all tests, not a chosen one: for one alone the time that was asked for counts, however silent it is. */
export const allTests = (command: string) => TESTS.test(command) && !/name-pattern|--grep|--filter| -(k|t|g|run) /.test(command);
/** Tests whose output is cut down or put away before anybody has read it, so that the reasons of the failures are lost. */
export const cutsTests = (command: string) => /\b(node --test|(npm|pnpm|yarn)(\.cmd)? (run )?test|vitest|jest|mocha|pytest|unittest)\b[^;&\n]*(&1)?[^;&\n]*\| *(select(-object|-string)?|out-file|out-null|findstr|grep|head|tail|more)\b/i.test(command) && !/(^|[;&] *)(cd|pushd|set-location) /i.test(command);
export const QUIET_MS = 30_000;
const DEFINED = /(?:^|[^\w.])(?:test|it)(?:\.\w+)?\(\s*(?:'((?:[^'\\]|\\.)+)'|"((?:[^"\\]|\\.)+)"|`((?:[^`\\]|\\.)+)`)|^[ \t]*(?:async )?def (test_\w+)/gm;

/** The names of the tests a file defines. Those that are skipped, or stand in a comment, are not run, so they are left out. */
export const testsIn = (text: string): string[] => [...text.matchAll(DEFINED)].filter(m => !/\.(?:skip|todo)\(/.test(m[0]) && !/^\s*(?:\/\/|\*|#)/.test(text.slice(text.lastIndexOf('\n', m.index! + (m[0][0] === '\n' ? 1 : 0)) + 1, m.index! + m[0].length)))
  .filter(m => !m[4] || !/@(?:[\w.]+\.)?skip\w*(?:\([^\n]*\))?\s*$/.test(text.slice(0, m.index))).map(m => (m[1] ?? m[2] ?? m[3] ?? m[4]).replace(/\\(.)/g, '$1'));

/** A command that runs tests, all or some. */
export const TESTS = /\b(tests?|vitest|jest|mocha|pytest|unittest)\b/i;
/** Which of the tests in the files a command runs, as far as its words say. */
function chosen(command: string, look: Look): { file: string; tests: string[] }[] {
  const said = command.replace(/\\/g, '/'), files = testFiles(look), named = files.filter(f => said.includes(f)), m = ASKED.exec(command), asked = m?.[1] ?? m?.[2] ?? m?.[3];
  let re: RegExp | undefined; try { if (asked) re = new RegExp(asked, /--test-name-pattern|--grep/.test(command) ? '' : 'i'); } catch { /* not a pattern: its letters count */ }
  return (named.length ? named : files).map(file => ({ file, tests: testsIn(look.text(file)).filter(n => !asked || (re ? re.test(n) : n.includes(asked))) }));
}
/**
 * Has every test this command runs ended, by what was printed? Then a program that goes on has something left open, and waiting longer
 * shows nothing new. false when in doubt: a name put together by the program cannot be told, nor a file in which no test was found.
 * Two tests of one name must both have ended.
 */
export function allOver(command: string, outIn: string, look: Look): boolean {
  if (!TESTS.test(command)) return false;
  const run = chosen(command, look), left = new Map<string, number>(); for (const e of ended(outIn)) left.set(e.name, (left.get(e.name) ?? 0) + 1);
  if (run.some(f => MADE.test(look.text(f.file)) || !f.tests.length && !ASKED.test(command))) return false;
  const all = run.flatMap(f => f.tests);
  return all.length > 0 && all.every(n => { const c = left.get(n) ?? 0; left.set(n, c - 1); return c > 0; });
}
/** A test whose name is not written out: test(name, ...), test.each(...), or a text with ${...} in it. */
const MADE = /(?:^|[^\w.])(?:test|it)(?:\.(?:each|for)\b|(?:\.\w+)?\(\s*(?:[^\s'"`)]|`[^`]*\$\{))/m;
/** How long to wait then: a server that is closed at the very end, or a last line, still gets its time. */
export const OVER_MS = 5000;

/** The project's test files, as far as they are where tests usually are. */
export function testFiles(look: Look): string[] {
  const files: string[] = [];
  const walk = (dir: string, deep: number, inTests: boolean) => {
    for (const e of look.names(dir)) {
      if (files.length >= 60) return;
      const at = dir ? `${dir}/${e.name}` : e.name;
      if (e.dir) { if (deep < 4 && !/^(node_modules|\.|dist$|build$|out$|venv$)/.test(e.name)) walk(at, deep + 1, inTests || /^(tests?|__tests__|spec)$/i.test(e.name)); }
      else if (JS_TEST.test(e.name) || PY_TEST.test(e.name) || inTests && /\.[cm]?[jt]sx?$/.test(e.name)) files.push(at);
    }
  };
  walk('', 0, false);
  return files;
}

/** The tests that had ended, as they were printed. Node sums up when it is told to end, and would count whole files as tests there. */
export const ended = (outIn: string) => [...clean(outIn).split(/^\W*(?:Interrupted while running|failing tests):/m)[0].matchAll(ENDED)].map(m => ({ name: (m[2] ?? m[4] ?? m[5].split('::').at(-1)!).trim(), ok: m[1] ? /[✔✓]/.test(m[1]) : m[3] ? m[3] === 'ok' : m[6] === 'PASSED' }));

/**
 * What is known of a test run that was stopped because it did not end: what had passed and failed until then, and which test
 * it hangs in, which is the one that stands after the last one that ended. Null when no test had ended yet.
 */
export function unfinished(outIn: string, look: Look, command = ''): string | null {
  const done = ended(outIn);
  if (!done.length) return null;
  const names = new Set(done.map(e => e.name)), bad = [...new Set(done.filter(e => !e.ok).map(e => e.name))], good = done.filter(e => e.ok).length;
  const said = [`RESULT: IT NEVER CAME TO ITS END. Until then ${plural(good, 'test')} passed and ${bad.length} failed.`];
  let hangs: Failure | undefined, home = '';
  // Of a few chosen tests, the next one in the file was not run at all. It was named all the same, and a model went looking there.
  const runs = ASKED.test(command) ? new Set(chosen(command, look).flatMap(f => f.tests)) : null;
  for (const e of [...done].reverse()) {
    for (const file of testFiles(look)) {
      const text = look.text(file), all = [...text.matchAll(DEFINED)].map(m => ({ name: (m[1] ?? m[2] ?? m[3] ?? m[4]).replace(/\\(.)/g, '$1'), line: text.slice(0, m.index! + m[0].length).split('\n').length }));
      const i = all.findIndex(t => t.name === e.name);
      if (i < 0) continue;
      const next = all.slice(i + 1).find(t => !names.has(t.name) && (!runs || runs.has(t.name)));
      home = file; if (next) hangs = { name: next.name, file, line: next.line, message: '' };
      break;
    }
    if (home) break;
  }
  if (hangs) said.push(`The test that did not end is most likely "${cut(hangs.name, 120)}" (${hangs.file}:${hangs.line}), because it is the next one in the file:`, near(look, hangs), 'Something it waits for never happens. Find out what, in the code first and then in the test, before you run all tests again.');
  else said.push(`${home ? `${runs ? 'All tests that were chosen' : `All tests of ${home}`} ended, but the program did not` : 'Atlas could not see which test it hangs in'}: something may still be running, such as a timer, a server or an open connection that is never closed.`);
  if (bad.length) said.push(`These failed before that:\n${bad.slice(0, MOST_SHOWN).map(n => `- ${cut(n, 120)}`).join('\n')}`);
  const one = hangs?.name ?? bad[0];
  if (one) said.push(`To see why one of them goes wrong, run it alone: check_project with "only" set to words from its name.`);
  return said.join('\n');
}

// ---- the answer for the model ----

const MOST_SHOWN = 8, MOST_TEXT = 3600;
const cut = (s: string, n: number) => { const t = s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim(); return t.length > n ? `${t.slice(0, n)}...` : t; };

/** The line of a failure with the one before and after, as the file is now. */
export function near(look: Look, f: Failure): string {
  if (!f.file || !f.line) return '';
  const lines = look.text(f.file).split('\n');
  if (f.line > lines.length) return '';
  const from = Math.max(1, f.line - 1), to = Math.min(lines.length, f.line + 1), out: string[] = [];
  for (let n = from; n <= to; n++) out.push(`   ${n === f.line ? '>' : ' '}${String(n).padStart(4)}| ${lines[n - 1].replace(/\r$/, '').slice(0, 140)}`);
  return out.join('\n');
}
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The few lines the model gets. `out` is everything that was printed, `exitCode` how the command ended. */
export function report(c: Check, res: Result, out: string, exitCode: number, look: Look, root: string): string {
  const said: string[] = [`Ran: ${c.command}`], tests = c.what === 'tests';
  // No reader knew it, or the tests never started (a build that failed): the places a compiler or a checker named.
  const list = res.failures.length || exitCode === 0 ? res.failures : problems(out, root);
  if (res.found) {
    const all = res.failed === 0 && exitCode === 0, also = [res.passed !== undefined && res.failed ? `${res.passed} passed` : '', res.skipped ? `${res.skipped} skipped` : ''].filter(Boolean).join(', ');
    said.push(all ? `RESULT: ALL PASSED. ${res.passed === undefined ? 'Nothing failed' : plural(res.passed, 'test')}${res.skipped ? `, ${res.skipped} skipped` : ''}.`
      : res.failed ? `RESULT: ${plural(res.failed, 'test')} FAILED${also ? `, ${also}` : ''}.`
      : `RESULT: no test failed${res.passed === undefined ? '' : ` (${res.passed} passed)`}, but the command ended with exit code ${exitCode}, which means it reported a problem.`);
  } else {
    said.push(exitCode === 0 ? `RESULT: IT WORKED. The command ended with exit code 0${tests ? ', but Atlas could not read how many tests ran' : ''}.` : `RESULT: IT REPORTED ${list.length ? plural(list.length, 'PROBLEM') : 'A PROBLEM'} (exit code ${exitCode}).`);
  }
  list.slice(0, MOST_SHOWN).forEach((f, i) => {
    const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : '';
    said.push(`${i + 1}. ${[cut(f.name, 120), where && (f.name ? `(${where})` : where)].filter(Boolean).join('  ')}\n   ${cut(f.message, 300) || 'It gave no message.'}`);
    const code = near(look, f); if (code) said.push(code);
  });
  if (list.length > MOST_SHOWN) said.push(`... and ${list.length - MOST_SHOWN} more that are not shown.`);
  // Nothing could be read out of it: the end of what was printed is the best there is.
  if (exitCode !== 0 && !list.length) said.push(`The end of what it printed:\n${clean(out).trim().split('\n').slice(-25).join('\n').slice(-1800)}`);
  if (tests && res.found && res.failed) said.push('Repair the code (or the test, if the test is wrong), then use check_project with "failed": true to run only these again, and once without it at the end.');
  const text = said.join('\n');
  return text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)}\n[The rest was left out because it is too long.]` : text;
}
