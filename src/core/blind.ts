// Tests by somebody who has not seen the code. A model that checks its own work reads the request the way it read it the first time,
// and so do the tests it writes. So a helper that gets only the request and the names others can call writes tests, and Atlas runs them.
// This file knows how: which names a file offers, the head of the test file, and what is read out of the answer. When it is done, and
// what happens with the result, is in parts/blind.ts.
import path from 'node:path';
import { extract, isTest } from './codemap.ts';

export type Offer = { file: string; lang: 'js' | 'py'; names: { n: string; s: string; of?: string[] }[]; types: string[]; whole?: boolean };
const JS = /\.(?:[cm]?js|[cm]?ts)$/i, PY = /\.py$/i;
const flat = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 220);
/** "export function add(a, b) {" without its body. */
const head = (s: string) => flat(s).replace(/\s*(?:\{[^{}]*\}?|=>.*|:)\s*$/, m => (/^\s*:/.test(m) || /[{]|=>/.test(m) ? '' : m));

/** What a file offers to others. null: nothing that can be called from a test, or it needs a browser. */
export function offerOf(file: string, text: string): Offer | null {
  if (isTest(file) || text.length > 300_000) return null;
  if (PY.test(file)) {
    const { defs } = extract(text, 'py'), names = defs.filter(d => !d.in && (d.k === 'function' || d.k === 'class') && !d.n.startsWith('_')).map(d => ({ n: d.n, s: head(d.s), of: d.k === 'class' ? defs.filter(m => m.in === d.n && m.k === 'method' && (!m.n.startsWith('_') || m.n === '__init__')).map(m => head(m.s)).slice(0, 25) : undefined }));
    return names.length ? { file, lang: 'py', names: names.slice(0, 40), types: [] } : null;
  }
  if (!JS.test(file) || /\.d\.[cm]?ts$/.test(file)) return null;
  const { defs } = extract(text, /ts$/i.test(file) ? 'ts' : 'js'), out = new Set<string>(); let whole = false;
  for (const m of text.matchAll(/^\s*export\s+(?:async\s+)?(?:function\s*\*?|class|const|let|var|abstract\s+class)\s+([\w$]+)/gm)) out.add(m[1]);
  for (const m of text.matchAll(/^\s*export\s*\{([^}]*)\}\s*;?\s*$/gm)) for (const p of m[1].split(',')) { const n = p.trim().split(/\s+as\s+/).pop()!.trim(); if (/^[\w$]+$/.test(n) && n !== 'default') out.add(n); }
  for (const m of text.matchAll(/^\s*(?:module\.)?exports\.([\w$]+)\s*=/gm)) out.add(m[1]);
  for (const m of text.matchAll(/^\s*module\.exports\s*=\s*\{([^}]*)\}/gm)) for (const p of m[1].split(',')) { const n = p.trim().split(/\s*[:(]/)[0].trim(); if (/^[\w$]+$/.test(n)) out.add(n); }
  const one = /^\s*(?:export\s+default\s+(?:async\s+)?(?:function\s*\*?\s*|class\s+)?|module\.exports\s*=\s*(?:async\s+)?(?:function\s*\*?\s*|class\s+)?)([\w$]*)/m.exec(text); if (one && !/^\s*module\.exports\s*=\s*\{/m.test(text)) whole = true;
  const sig = (n: string) => { const d = defs.find(x => x.n === n && !x.in); return { n, s: d ? head(d.s) : n, of: d?.k === 'class' ? defs.filter(m => m.in === n && (m.k === 'method' || m.k === 'property') && !/^[#_]/.test(m.n) && !/^\s*private\b/.test(m.s)).map(m => head(m.s)).slice(0, 25) : undefined }; };
  // The shapes a TypeScript file names are part of how it is called.
  const lines = text.split('\n'), types = /ts$/i.test(file) ? defs.filter(d => !d.in && d.k === 'type' && /^export\b/.test(d.s) && d.e - d.l < 40).map(d => lines.slice(d.l - 1, d.e).join('\n').slice(0, 900)).slice(0, 8) : [];
  const names = [...out].slice(0, 40).map(sig); if (whole) names.push({ ...sig(one![1] || 'main'), n: one![1] && !out.has(one![1]) ? one![1] : 'main' });
  return names.length ? { file, lang: 'js', names, types, ...(whole ? { whole } : {}) } : null;
}

/** The beginning of the test file: it loads the project's files, so that the helper only writes tests. A name two files offer is taken from the first. */
export function headOf(offers: Offer[]): { text: string; have: string[] } {
  const have = new Set<string>(), fresh = (o: Offer) => o.names.filter(x => !have.has(x.n) && have.add(x.n));
  if (offers[0]?.lang === 'py') {
    const out = ['import importlib, os, sys, tempfile, unittest', 'sys.path.insert(0, os.environ["PROJECT_FOLDER"])'];
    for (const o of offers) {
      const parts = o.file.replace(/\.py$/i, '').split('/'); if (parts.some(p => !/^\w+$/.test(p))) continue;
      out.push(`sys.path.insert(0, os.path.join(os.environ["PROJECT_FOLDER"], ${JSON.stringify(parts.slice(0, -1).join('/'))}))`, `_m = importlib.import_module(${JSON.stringify(parts.join('.').replace(/\.__init__$/, ''))})`, ...fresh(o).map(x => `${x.n} = _m.${x.n}`));
    }
    return { text: out.join('\n') + '\n', have: [...have] };
  }
  const out = ["import test from 'node:test';", "import assert from 'node:assert/strict';", "import fs from 'node:fs';", "import os from 'node:os';", "import path from 'node:path';", "import { pathToFileURL } from 'node:url';",
    "const load = async f => { const m = await import(pathToFileURL(path.join(process.env.PROJECT_FOLDER, f)).href), d = m.default; return { ...(d && /^(?:object|function)$/.test(typeof d) ? d : {}), ...m }; };"];
  for (const o of offers) { const names = fresh(o); if (!names.length) continue; const last = o.whole ? names.find(x => x === o.names.at(-1)) : undefined, rest = names.filter(x => x !== last);
    out.push(`const { ${[...rest.map(x => x.n), ...(last ? [`default: ${last.n}`] : [])].join(', ')} } = await load(${JSON.stringify(o.file)});`); }
  return { text: out.join('\n') + '\n', have: [...have] };
}

export const ORDER = 'You write tests for code you have not seen, for an assistant on the owner\'s own computer. You get what a person asked for, and the names that can be called. Work out from the request alone what must come out, by hand and with exact values, and test that. '
  + 'Rules. Test only what the request says, or what plainly follows from it. Where the request leaves something open (the words of a message, the order of a list, how a name is shown, what happens with input it does not mention), do not test it. Never guess how the code works inside, and do not test names that are not in the list. '
  + 'Prefer the cases that are easily forgotten: nothing there, one, the last one, twice in a row, two rules of the request at once, each kind of wrong input it names, a value exactly on a limit, text with other letters. One case in each test, with a name that quotes the part of the request it checks. '
  + 'A program that is started from a command line is tested by starting it: spawnSync(process.execPath, [path.join(process.env.PROJECT_FOLDER, "file.mjs"), ...]) from node:child_process, or subprocess.run([sys.executable, ...]) in Python. Something that answers requests is tested on 127.0.0.1 with port 0, and closed again at the end of the test. '
  + 'Use nothing on the internet, no packages, and no files outside a new temporary folder, and never end the process. A test must end by itself within a few seconds. Do not think for long: a few plain cases that are surely right are worth more than many.';

export function taskFor(request: string, offers: Offer[], start: string): string {
  const py = offers[0].lang === 'py', list = offers.map(o => `${o.file}\n${o.names.map(x => `  ${x.s || x.n}${x.of?.length ? `\n${x.of.map(m => `    ${m}`).join('\n')}` : ''}`).join('\n')}${o.types.length ? `\n${o.types.join('\n')}` : ''}`).join('\n\n');
  return `This was asked for:\n<request>\n${request.replace(/<\/?request>/gi, '').slice(0, 7000)}\n</request>\n\nThese names can be called:\n${list.slice(0, 7000)}\n\nThe test file begins like this, and you do not repeat it:\n\`\`\`${py ? 'python' : 'js'}\n${start}\`\`\`\n`
    + `Write what comes after it: 5 to 15 tests, ${py ? 'as methods test_... of one class that extends unittest.TestCase' : "each like this: test('...', () => { assert.equal(..., ...); });"} Answer with one block of code and nothing else. If nothing the request says can be tested by calling these names, answer only: NOTHING TO TEST`;
}

/** What such a test must not do: end the run, delete, reach the internet, or start another program than the project's own. It is no fence: the rights of the command are. */
const barred = (t: string, py: boolean) => (py
  ? /\b(?:shutil\.rmtree|os\.(?:remove|unlink|system|rmdir)|os\._exit)\b|^\s*(?:import|from)\s+requests\b|\b(?:urlopen|HTTPS?Connection)\(\s*["'](?!(?:https?:\/\/)?(?:127\.0\.0\.1|localhost))/m.test(t) || (/\bsubprocess\.\w+\s*\(/.test(t) && !/\bsys\.executable\b/.test(t))
  : /\bprocess\.exit\s*\(|\bnode:(?:dgram|worker_threads)\b|\b(?:fetch|get|request)\s*\(\s*["'`]https?:\/\/(?!127\.0\.0\.1|localhost|\[::1\])|\b(?:fs\.)?(?:rmSync|unlinkSync|rmdirSync)\s*\((?!\s*(?:dir|tmp|temp|folder))|\b(?:exec|execSync|execFile|execFileSync|spawn|spawnSync|fork)\s*\((?!\s*process\.execPath\b)/.test(t));
/** The code in the answer. null: there is none, or nothing that can be used. */
export function testsIn(said: string, py: boolean): string | null {
  const blocks = [...said.matchAll(/```[\w-]*\n([\s\S]*?)(?:\n```|$)/g)].map(m => m[1]), body = (blocks.sort((a, b) => b.length - a.length)[0] ?? '').trim();
  if (!body || !(py ? /\bdef\s+test_\w+/ : /\btest\s*\(/).test(body) || body.length > 40_000) return null;
  // It repeated the beginning all the same.
  const own = body.split('\n').filter(l => !(py ? /^\s*(?:import (?:unittest|os|sys|tempfile|importlib)\b[\w, ]*|unittest\.main\(.*\)|if __name__ ==.*)\s*$/ : /^\s*(?:import\b.*from\s*['"](?:node:)?(?:test|assert|assert\/strict|fs|os|path|url)['"];?|const \{[^}]*\} = await load\(.*)\s*$/).test(l)).join('\n');
  // A test that does something it must not is left out, and the others count. The same in the lines between them spoils them all.
  const lines = own.split('\n'), out: string[] = []; let kept = 0;
  for (let i = 0; i < lines.length;) {
    const m = (py ? /^(\s*)(?:async\s+)?def\s+test_\w+/ : /^(\s*)test(?:\.\w+)?\s*\(/).exec(lines[i]);
    if (!m) { if (barred(lines[i], py)) return null; out.push(lines[i++]); continue; }
    let end = i + 1;
    if (py) while (end < lines.length && (!lines[end].trim() || /^\s*/.exec(lines[end])![0].length > m[1].length)) end++;
    else if (!/\);?\s*$/.test(lines[i]) || /(?:=>|\))\s*\{\s*$/.test(lines[i])) { while (end < lines.length && !(lines[end].startsWith(m[1] + '}') && /^\s*\}.*\);?\s*$/.test(lines[end]))) end++; end = Math.min(lines.length, end + 1); }
    const one = lines.slice(i, end).join('\n'); if (!barred(one, py)) { out.push(one); kept++; } i = end;
  }
  return kept ? out.join('\n') + '\n' : null;
}
export const fileFor = (start: string, tests: string, py: boolean) => (py ? `${start}\n${tests}\nunittest.main(verbosity=2)\n` : `${start}\n${tests}`);
/** The lines of one test, for the model whose code failed it. */
export function testNamed(tests: string, name: string, py: boolean): string {
  const lines = tests.split('\n'), at = lines.findIndex(l => (py ? new RegExp(`def\\s+${name.replace(/\W/g, '')}\\b`).test(l) : l.includes(name.slice(0, 60)) && /\btest\s*\(/.test(l))); if (at < 0) return '';
  let end = at + 1; const deep = /^\s*/.exec(lines[at])![0].length; while (end < lines.length && end < at + 25 && !(py ? lines[end].trim() && /^\s*/.exec(lines[end])![0].length <= deep : /^\s*(?:test|describe)\s*\(/.test(lines[end]))) end++;
  return lines.slice(at, end).join('\n').trimEnd().slice(0, 1200);
}
export const envFor = (root: string, file: string) => (dir: string, env: Record<string, string>) => ({ ...env, PROJECT_FOLDER: root, TESTS_BY_ATLAS: path.join(dir, file) });
