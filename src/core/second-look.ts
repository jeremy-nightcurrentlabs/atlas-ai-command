// The second look: the model solves the same request once more without seeing its first code, and both are called with the same values.
// This file knows which functions can be called, how they are called, and what may not be tried this way. When it is done, and what
// happens with the result, is in parts/codeforge.ts. The result is only ever shown to the person.
import type { Offer } from './blind.ts';

export type Target = { path: string; fn: string; params?: string[] };
export type Call = { path: string; fn: string; args: unknown[] };
export type Seen = { ok: true; value: unknown } | { ok: false; threw?: boolean };

/** Code that works with files, other programs, the internet or a page. It would be called with values a model made up, so it is not tried. It is no fence: the rights of the command are. */
const REACHES = /\b(?:fetch|eval|XMLHttpRequest|WebSocket|EventSource|Function)\s*\(|\b(?:require|import)\s*\(\s*(?!["'])|\b(?:document|window|localStorage|process|globalThis|Deno|Bun)\b\s*\??[.[]/;
/** What it may load: files of the project, and the few parts of Node that only work out values. */
const LOADS = /\b(?:from|import|require\s*\(|import\s*\()\s*(["'])([^"'\n]+)\1/g, PLAIN = /^(?:\.{1,2}\/|(?:node:)?(?:util|assert|assert\/strict|url|path|crypto|events|buffer|string_decoder|perf_hooks|querystring)$)/;
const REACHES_PY = /^\s*(?:import|from)\s+(?:os|sys|subprocess|shutil|socket|pathlib|io|glob|tempfile|ctypes|multiprocessing|threading|signal|http|urllib|requests|sqlite3|ftplib|smtplib|importlib|builtins|webbrowser)\b|\b(?:open|exec|eval|__import__|compile|input|breakpoint)\s*\(|\bimport\b[^\n]*\b(?:os|sys|subprocess|shutil|socket|pathlib)\b/m;
export const reaches = (file: string, text: string): boolean => (/\.py$/i.test(file) ? REACHES_PY.test(text) : REACHES.test(text) || [...text.matchAll(LOADS)].some(m => !PLAIN.test(m[2])));

const NAME = /^[A-Za-z_$][\w$]{0,79}$/;
/** The names of what goes in, when that is plain from the first line of the function. Undefined: some may be left out, or it cannot be told. */
export function paramsOf(head: string): string[] | undefined {
  const start = head.indexOf('('); if (start < 0) return undefined;
  const out: string[] = []; let deep = 0, from = start + 1;
  for (let i = start; i < head.length; i++) {
    const c = head[i], arrow = c === '>' && head[i - 1] === '=';
    if ('([{<'.includes(c)) deep++;
    else if (')]}>'.includes(c) && !arrow) deep--;
    if (deep && !(c === ',' && deep === 1)) continue;
    const p = head.slice(from, i).trim(); from = i + 1;
    if (p) { const m = /^([A-Za-z_$][\w$]*)\s*(?::(.*))?$/s.exec(p); if (!m || (m[2] ?? '').replaceAll('=>', '').includes('=')) return undefined; out.push(m[1]); }
    if (!deep) return new Set(out).size === out.length && out.length <= 16 ? out : undefined;
  }
  return undefined;
}

/** What can be called with plain values: functions by a name of their own, not classes. */
export function targetsOf(offers: Offer[]): Target[] {
  const out = new Map<string, Target>();
  for (const o of offers) for (const [i, x] of o.names.entries()) {
    if (x.of || (o.whole && i === o.names.length - 1) || !NAME.test(x.n) || out.has(x.n) || /^\s*export\s+(?:const|let|var)\s+[\w$]+\s*(?::[^=]*)?=\s*(?:["'`\d[{]|new\b)/.test(x.s)) continue;
    const params = paramsOf(x.s); out.set(x.n, { path: o.file, fn: x.n, ...(params ? { params } : {}) });
  }
  return [...out.values()].slice(0, 32);
}

/** What the model made up as values for a call, looked at once more before anything is called. */
export const fair = (calls: unknown, targets: Target[]): calls is Call[] => Array.isArray(calls) && calls.length > 0 && calls.length <= 128
  && calls.every(c => targets.some(t => t.fn === c?.fn && t.path === c?.path) && Array.isArray(c.args) && JSON.stringify(c.args).length <= 4096);

const MOST = 3000;
const JS = `import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { pathToFileURL } from 'node:url';
const { calls, mark } = JSON.parse(fs.readFileSync(process.env.CALLS_BY_ATLAS, 'utf8')), have = new Map(), out = [];
const load = async f => { const m = await import(pathToFileURL(path.join(process.env.PROJECT_FOLDER, f)).href), d = m.default; return { ...(d && /^(?:object|function)$/.test(typeof d) ? d : {}), ...m }; };
for (const c of calls) {
  let fn; try { if (!have.has(c.path)) have.set(c.path, await load(c.path)); fn = have.get(c.path)[c.fn]; } catch { have.set(c.path, {}); }
  if (typeof fn !== 'function') { out.push({ ok: false }); continue; }
  let value; try { value = await fn(...structuredClone(c.args)); } catch { out.push({ ok: false, threw: true }); continue; }
  try { const t = JSON.stringify(value); out.push(t !== undefined && t.length <= ${MOST} && same(JSON.parse(t), value) ? { ok: true, value } : { ok: false }); } catch { out.push({ ok: false }); }
}
fs.writeSync(1, '\\n' + mark + JSON.stringify(out) + mark + '\\n');
process.exit(0);
`;
const PY = `import copy, importlib, json, os, sys
root = os.environ["PROJECT_FOLDER"]
sys.path.insert(0, root)
with open(os.environ["CALLS_BY_ATLAS"], encoding="utf-8") as f: job = json.load(f)
have, out = {}, []
def load(p):
    parts = p[:-3].split("/")
    sys.path.insert(0, os.path.join(root, *parts[:-1]))
    return importlib.import_module(".".join(parts))
def plain(v): return [plain(x) for x in v] if isinstance(v, (list, tuple)) else {k: plain(x) for k, x in v.items()} if isinstance(v, dict) else v
for c in job["calls"]:
    try:
        if c["path"] not in have: have[c["path"]] = load(c["path"])
        fn = getattr(have[c["path"]], c["fn"])
    except Exception: have[c["path"]] = None; fn = None
    if not callable(fn): out.append({"ok": False}); continue
    try: value = plain(fn(*copy.deepcopy(c["args"])))
    except Exception: out.append({"ok": False, "threw": True}); continue
    try:
        t = json.dumps(value, allow_nan=False)
        out.append({"ok": True, "value": value} if len(t) <= ${MOST} and json.loads(t) == value else {"ok": False})
    except Exception: out.append({"ok": False})
print("\\n" + job["mark"] + json.dumps(out) + job["mark"], flush=True)
`;
/** The program that does the calls, and its list. mark: only the line between two of these counts, because the project's code may print too. */
export const runner = (py: boolean, calls: Call[], mark: string): { name: string; files: Record<string, string> } => {
  const name = py ? 'calls_by_atlas.py' : 'calls-by-atlas.mjs'; return { name, files: { [name]: py ? PY : JS, 'calls.json': JSON.stringify({ calls, mark }) } };
};
/** What came back, one for each call. Anything else counts as nothing known. */
export function seenIn(out: string, mark: string, calls: Call[]): Seen[] {
  const none = (): Seen[] => calls.map(() => ({ ok: false })), text = out.split(mark)[1]; if (!text) return none();
  // A narrow terminal may have broken the line.
  try { const l = JSON.parse(text.replace(/[\r\n]/g, '')); return Array.isArray(l) && l.length === calls.length ? l.map(x => (x?.ok === true ? { ok: true, value: x.value } : { ok: false, threw: x?.threw === true })) : none(); } catch { return none(); }
}
/** "slug("a b")", for the person. */
export const shownCall = (c: Call): string => `${c.fn}(${c.args.map(a => JSON.stringify(a)).join(', ')})`.slice(0, 300);
export const shownValue = (s: Seen | undefined): string => (s?.ok ? JSON.stringify(s.value).slice(0, 300) : '');
