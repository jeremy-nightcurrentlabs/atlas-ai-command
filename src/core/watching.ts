// Watching a program from the inside while a command runs it: the values at chosen lines each time they run, and the variables at
// the moment something was thrown. For Node and Python, tests included. Nothing of the project is changed for it: a small helper is
// loaded beside the program (NODE_OPTIONS, PYTHONPATH) and writes what it sees into a file in a folder of its own.
//
//   - Node: a breakpoint whose condition notes the values. Nobody waits in it, so the program goes straight on. What is thrown is
//     looked at by the debugger in the same moment. Both work in TypeScript files too, because Node keeps their lines.
//   - Python: a trace function, for the project's own files only.
// Only the project's own code is looked at. The start of the command must let the environment through, as npm, npx and node --test do.
import path from 'node:path';
import type { Beside } from './terminal.ts';
import { apart } from './try-page.ts';

export type Watch = { file: string; line: number; list: string[] };
export type Seen = { at?: number; hit?: number; values?: [string, string][]; count?: number; thrown?: { what: string; where: string; line: number; fn: string; vars: [string, string][]; calls: string[] }; n?: number; gone?: string };
export const SPEC = 'spec.json', OUT = 'seen.jsonl';
const MOST_WATCHES = 6, MOST_VALUES = 8;

/** "src/cart.js:12 total, items.length" */
export function parseWatch(raw: unknown): Watch[] {
  const list = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).slice(0, MOST_WATCHES);
  return list.map(s => {
    const m = typeof s === 'string' ? /^\s*(?:watch\s+)?([^\s:]+\.\w{1,4})[:\s]+(?:line\s+)?(\d{1,6})\s*[:,\s]\s*(\S[\s\S]*)$/i.exec(s.slice(0, 600)) : null;
    if (!m) throw new Error('Each entry of "watch" names a file, a line and the values to see there each time it runs, for example "src/cart.js:12 total, items.length".');
    return { file: m[1].replace(/\\/g, '/').replace(/^\.\//, ''), line: Number(m[2]), list: apart(m[3]).slice(0, MOST_VALUES) };
  });
}

/** The files the helper consists of, and the environment that loads it. `dir` is a folder both sides can reach. */
export function helperFiles(root: string, watch: Watch[]): Record<string, string> {
  return { [SPEC]: JSON.stringify({ root, watch }), [OUT]: '', 'watch.mjs': NODE, 'sitecustomize.py': PYTHON };
}
/** Loads the helper by reading it, not by its address: to load a file, Node looks at every folder above it, and on Windows a command with reduced rights may not look at Atlas's own. */
const LOAD = `data:text/javascript;base64,${Buffer.from("import fs from 'node:fs'; await import('data:text/javascript;base64,' + fs.readFileSync(process.env.WATCH_BY_ATLAS + '/watch.mjs').toString('base64'));").toString('base64')}`;
export function helperEnv(dir: string, env: Record<string, string>, sep: string): Record<string, string> {
  return { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS ? env.NODE_OPTIONS + ' ' : ''}--import ${LOAD}`, PYTHONPATH: dir + (env.PYTHONPATH ? sep + env.PYTHONPATH : ''), PYTHONDONTWRITEBYTECODE: '1', WATCH_BY_ATLAS: dir };
}

/** What a command gets put beside it, so that `watch` is seen in it, and what is thrown. */
export const beside = (root: string, watch: Watch[]): Beside => ({ files: helperFiles(root, watch), env: (dir, env) => helperEnv(dir, env, path.delimiter), read: OUT });
/** A Node too old for the helper says this and runs nothing. */
export const TOO_OLD = /--import(?:=\S+)? is not allowed in NODE_OPTIONS|bad option: --import/;
export const WATCH_SAYS = 'Up to 6 places in the project\'s own Node or Python code whose values you want to see each time they run, without changing any file: "file:line value, value", for example "src/cart.js:12 total, items.length". What each line shows is how it stood just before that line ran. The variables at the moment something was thrown are shown too.';

// Runs inside the program that is watched, on whatever Node the project uses (18 or newer): plain JavaScript, no imports of Atlas.
const NODE = String.raw`import { Session } from 'node:inspector'; import fs from 'node:fs'; import path from 'node:path'; import { inspect } from 'node:util';
try {
  const dir = process.env.WATCH_BY_ATLAS, { root, watch } = JSON.parse(fs.readFileSync(path.join(dir, 'spec.json'), 'utf8')), fold = process.platform === 'win32';
  let lines = 0; const put = o => { if (lines++ < 3000) try { fs.appendFileSync(path.join(dir, 'seen.jsonl'), JSON.stringify(o) + '\n'); } catch {} };
  const show = v => { try { return inspect(v, { depth: 2, breakLength: Infinity, maxArrayLength: 12, maxStringLength: 160, compact: true, getters: false, customInspect: false }).slice(0, 400); } catch { return '(cannot be shown)'; } };
  // It answers yes: after a no, the debugger would also be silent about what is thrown at that very line. The stop lasts no time, nobody waits in it.
  const hits = watch.map(() => 0), last = watch.map(() => []);
  // Hidden from the program's own loops over globalThis.
  Object.defineProperty(globalThis, '__atlasSaw', { enumerable: false, value: (i, l) => { try { const n = ++hits[i], values = l.map((v, k) => [watch[i].list[k], v && v.__atlasBad ? '(not there: ' + v.__atlasBad + ')' : show(v)]); if (n <= 40) put({ at: i, hit: n, values }); else { last[i].push([n, values]); if (last[i].length > 5) last[i].shift(); } } catch {} return true; } });
  Object.defineProperty(globalThis, '__atlasShow', { enumerable: false, value: l => l.map(f => { try { return show(f()).slice(0, 240); } catch { return null; } }) });
  const s = new Session(), urls = new Map(); s.connect(); s.on('Debugger.scriptParsed', m => { if (m.params.url) urls.set(m.params.scriptId, m.params.url); }); s.post('Debugger.enable'); s.post('Debugger.setPauseOnExceptions', { state: 'all' });
  const esc = t => t.replace(/[.*+?^$` + '{}' + String.raw`()|[\]\\]/g, '\\$&'), enc = p => p.split('/').map((x, i) => i === 0 && /^[A-Za-z]:$/.test(x) ? x : encodeURIComponent(x)).join('/');
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '');
  watch.forEach((w, i) => {
    const full = base + '/' + w.file, any = [...new Set([full, full.replace(/\//g, '\\'), 'file://' + (full.startsWith('/') ? '' : '/') + enc(full), 'file://' + (full.startsWith('/') ? '' : '/') + full])].map(esc).join('|');
    const flags = fold ? any.replace(/[A-Za-z]/g, (c, at, all) => all[at - 1] === '\\' ? c : '[' + c.toLowerCase() + c.toUpperCase() + ']') : any;
    const cond = '__atlasSaw(' + i + ', [' + w.list.map(x => '(() => { try { return (' + x + '\n); } catch (e) { return { __atlasBad: String(e && e.message) }; } })()').join(', ') + '])';
    s.post('Debugger.setBreakpointByUrl', { lineNumber: w.line - 1, urlRegex: '^(?:' + flags + ')(?:\\?.*)?$', condition: cond }, e => { if (e) put({ at: i, gone: e.message }); });
  });
  const mine = c => { const u = c.url || urls.get(c.location.scriptId) || ''; let f = u; try { if (u.startsWith('file:')) f = decodeURIComponent(new URL(u).pathname).replace(/^\/(?=[A-Za-z]:)/, ''); } catch {} f = f.replace(/\\/g, '/'); const a = fold ? f.toLowerCase() : f, b = (fold ? base.toLowerCase() : base) + '/'; return a.startsWith(b) && !a.includes('/node_modules/') ? f.slice(b.length) : null; };
  let stops = 0; const seen = new Map();
  s.on('Debugger.paused', m => { try {
    if (m.params.reason !== 'exception' && m.params.reason !== 'promiseRejection') return;
    if (++stops === 4000) s.post('Debugger.setPauseOnExceptions', { state: 'none' });  // a program that throws all the time would crawl
    const all = m.params.callFrames, at = all.findIndex(f => mine(f)); if (at < 0 || at > 12) return;
    const f = all[at], where = mine(f), line = f.location.lineNumber + 1, key = where + ':' + line, was = seen.get(key) || 0; seen.set(key, was + 1); if (was >= 2) return;
    // The names come from the debugger, and the program itself shows what they hold.
    const names = []; let vars = []; for (const sc of f.scopeChain) { if (['global', 'module', 'script'].includes(sc.type) || (sc.type === 'closure' && names.length >= 10)) continue;
      s.post('Runtime.getProperties', { objectId: sc.object.objectId, ownProperties: true }, (e, r) => { for (const p of (r && r.result) || []) if (names.length < 16 && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(p.name) && !/^(?:exports|require|module|__filename|__dirname|arguments|this)$/.test(p.name) && !(p.value && p.value.type === 'function') && !names.includes(p.name)) names.push(p.name); }); }
    const own = f.this && f.this.type === 'object' && f.this.className !== 'Object' && f.this.subtype !== 'null' ? ['this', ...names] : names;
    s.post('Debugger.evaluateOnCallFrame', { callFrameId: f.callFrameId, returnByValue: true, expression: '__atlasShow([' + own.map(x => '() => ' + x).join(', ') + '])' }, (e, r) => { if (r && r.result && Array.isArray(r.result.value)) vars = own.map((x, i) => [x, r.result.value[i]]).filter(x => x[1] !== null); });
    const d = m.params.data || {}, what = String(d.description || (d.value === undefined ? d.className : show(d.value)) || 'something').split(/\n\s+at /)[0].split('\n').slice(0, 4).join(' ').slice(0, 300);
    put({ n: was + 1, thrown: { what, where, line, fn: f.functionName || '', vars, calls: all.slice(at + 1).map(x => [mine(x), x]).filter(x => x[0]).slice(0, 5).map(x => (x[1].functionName || '(top)') + ' at ' + x[0] + ':' + (x[1].location.lineNumber + 1)) } });
  } catch {} });
  process.on('exit', () => { hits.forEach((n, i) => { for (const [h, values] of last[i]) put({ at: i, hit: h, values }); if (n) put({ at: i, count: n }); }); });
} catch {}
`;
const PYTHON = String.raw`import sys, os, json, threading, atexit
def _atlas():
    here = os.environ.get('WATCH_BY_ATLAS')
    if not here: return
    with open(os.path.join(here, 'spec.json'), encoding='utf-8') as f: spec = json.load(f)
    root = os.path.normcase(os.path.realpath(spec['root'])) + os.sep
    out = open(os.path.join(here, 'seen.jsonl'), 'a', encoding='utf-8'); lines = [0]; own = threading.local()
    def put(o):
        if lines[0] < 3000:
            lines[0] += 1; out.write(json.dumps(o) + '\n'); out.flush()
    def show(v):
        try: return ' '.join(repr(v).split())[:400]
        except Exception: return '(cannot be shown)'
    names = {}
    def mine(p):
        if p not in names:
            r = os.path.normcase(os.path.realpath(p)); ok = r.startswith(root) and 'site-packages' not in r and not p.startswith('<')
            names[p] = os.path.realpath(p)[len(root):].replace(os.sep, '/') if ok else None
        return names[p]
    at = {}
    for i, w in enumerate(spec['watch']): at.setdefault((os.path.normcase(w['file'].replace('/', os.sep)), w['line']), []).append(i)
    files = {k[0] for k in at}; hits = {}; last = {}; seen = {}; told = []
    def line(frame, f):
        for i in at.get((os.path.normcase(f.replace('/', os.sep)), frame.f_lineno), ()):
            hits[i] = n = hits.get(i, 0) + 1; values = []
            for x in spec['watch'][i]['list']:
                try: values.append([x, show(eval(x, frame.f_globals, frame.f_locals))])
                except Exception as e: values.append([x, '(not there: %s)' % e])
            if n <= 40: put({'at': i, 'hit': n, 'values': values})
            else: last[i] = (last.get(i, []) + [(n, values)])[-5:]
    def trace(frame, event, arg):
        f = mine(frame.f_code.co_filename)
        if f is None: return None
        watched = os.path.normcase(f.replace('/', os.sep)) in files
        frame.f_trace_lines = watched
        def inner(frame, event, arg):
            if getattr(own, 'busy', False): return inner
            own.busy = True
            try:
                if event == 'line' and watched: line(frame, f)
                elif event == 'exception' and not isinstance(arg[1], (StopIteration, GeneratorExit)) and arg[0] not in (StopIteration, GeneratorExit) and not any(e is arg[1] for e in told):
                    told.append(arg[1]); del told[:-20]
                    key = (f, frame.f_lineno); was = seen.get(key, 0); seen[key] = was + 1
                    if was < 2:
                        calls = []; b = frame.f_back
                        while b and len(calls) < 5:
                            g = mine(b.f_code.co_filename)
                            if g: calls.append('%s at %s:%d' % (b.f_code.co_name, g, b.f_lineno))
                            b = b.f_back
                        put({'n': was + 1, 'thrown': {'what': (arg[0].__name__ + ': ' + str(arg[1]))[:300], 'where': f, 'line': frame.f_lineno, 'fn': frame.f_code.co_name.replace('<module>', ''),
                             'vars': [[k, show(v)[:240]] for k, v in list(frame.f_locals.items()) if not k.startswith('__') and not callable(v) and type(v).__name__ != 'module'][:16], 'calls': calls}})
            except Exception: pass
            finally: own.busy = False
            return inner
        return inner
    def end():
        for i, n in hits.items():
            for h, values in last.get(i, []): put({'at': i, 'hit': h, 'values': values})
            put({'at': i, 'count': n})
    atexit.register(end); threading.settrace(trace); sys.settrace(trace)
try: _atlas()
except Exception: pass
`;

/** What was seen, for the model: first the values line by line, then what was thrown last. */
export function tellSeen(raw: string, watch: Watch[], o: { most?: number; onlyThrown?: boolean } = {}): string {
  const all: Seen[] = []; for (const l of raw.split('\n')) { try { const s = JSON.parse(l); if (s && typeof s === 'object') all.push(s); } catch { /* half a line: the program was ended */ } }
  const out: string[] = [], cut = (s: unknown, n: number) => { const t = String(s ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' '); return t.length > n ? t.slice(0, n) + '...' : t; };
  if (!o.onlyThrown) for (const [i, w] of watch.entries()) {
    const rows = all.filter(s => s.at === i && Array.isArray(s.values)), n = all.filter(s => s.at === i && typeof s.count === 'number').reduce((a, s) => a + s.count!, 0) || rows.length;
    const gone = all.find(s => s.at === i && s.gone)?.gone;
    if (!rows.length) { out.push(`WATCH ${w.file}:${w.line}: ${gone ? `could not be watched: ${cut(gone, 160)}` : 'this line never ran. Is it the right file and line, does the command get that far, and is it a line that does something?'}`); continue; }
    const first = rows.slice(0, 12), end = rows.length > 15 ? rows.slice(-3) : rows.slice(12);
    const say = (s: Seen) => `  ${s.hit}. ${s.values!.map(([k, v]) => `${cut(k, 80)} = ${cut(v, 300)}`).join('; ')}`;
    out.push(`WATCH ${w.file}:${w.line}, just before this line ran (${n === 1 ? 'once' : `${n} times`}):\n${first.map(say).join('\n')}${rows.length > 15 ? `\n  ...\n` : end.length ? '\n' : ''}${end.map(say).join('\n')}`);
  }
  const thrown = all.filter(s => s.thrown && Array.isArray(s.thrown.vars)).slice(-(o.most ?? 4));
  for (const { thrown: t } of thrown) out.push(`THROWN ${cut(t!.where, 200)}:${t!.line}${t!.fn ? ` in ${cut(t!.fn, 80)}` : ''}: ${cut(t!.what, 300)}\n${t!.vars.length ? `  the variables at that moment: ${t!.vars.map(([k, v]) => `${cut(k, 60)} = ${cut(v, 240)}`).join('; ')}` : '  no variables there'}${t!.calls?.length ? `\n  called by: ${t!.calls.map(c => cut(c, 160)).join(', by ')}` : ''}`);
  const text = out.join('\n'); return text.length > 7000 ? text.slice(0, 7000) + '\n[The rest was left out.]' : text;
}
