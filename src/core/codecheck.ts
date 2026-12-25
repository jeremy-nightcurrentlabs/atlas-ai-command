// Can this file be read as what it is? Looked at right after a model wrote it, so that a missing bracket is repaired in the
// next step and not found by the person. The code is only read here, never run.
import vm from 'node:vm';
import path from 'node:path';
import * as nodeModule from 'node:module';
import { execFile } from 'node:child_process';

const MOST = 1_000_000;
type Fault = { line?: number; what: string };
const strip = (nodeModule as any).stripTypeScriptTypes as undefined | ((code: string, o?: object) => string);
const plain = (s: unknown) => String(s ?? '').split('\n')[0].replace(/^\s*(?:SyntaxError:|x|×)\s*/, '').slice(0, 160);
/** "Unexpected end" names the last line, where nothing is wrong. */
const told = (f: Fault): Fault => (/end of input|got '<eof>'/i.test(f.what) ? { what: 'a bracket that was opened somewhere is never closed (found out only at the end). Look for a function or block without its "}" or ")"' } : f);

/** As a module or as TypeScript. undefined: this cannot be judged here. */
function asModule(code: string): Fault | null | undefined {
  if (!strip) return undefined;
  const warn = process.emitWarning; process.emitWarning = (() => {}) as typeof warn;       // "this is experimental", once for each start
  try { strip(code, { mode: 'strip' }); return null; }
  catch (e: any) {
    if (e?.code !== 'ERR_INVALID_TYPESCRIPT_SYNTAX') return undefined;                     // correct, but more than this can read
    const line = typeof e.startLine === 'number' ? e.startLine : Number(/:(\d+)(?::\d+)?\n/.exec(String(e.stack))?.[1]) || undefined;
    return { line, what: plain(e.message) };
  } finally { process.emitWarning = warn; }
}
/** Tags in a script (JSX): a build step reads that, and this cannot. */
const TAGS = /(?:\breturn|\byield|\bdefault|=>|[=(,?:&|[])(?:\s|\(|\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*<(?:[A-Za-z][\w.]*[\s/>]|>)/;
/** Kinds of types and marks ("@bound") that a build step takes out. */
const BUILT = /@flow\b|^\s*@[\w.]+(?:\([^\n]*\))?\s*(?:export |class |\w+\(|$)/m;
/** Marks another program fills in before the page is used. */
const MARKS = /\{\{|\{%|<%|<\?/;
function script(code: string, module: boolean): Fault | null {
  if (TAGS.test(code) || BUILT.test(code)) return null;
  let first: Fault;
  if (!module) {
    try { new vm.Script(code, { filename: 'checked' }); return null; }
    catch (e: any) { if (!(e instanceof SyntaxError) && e?.name !== 'SyntaxError') return null; first = { line: Number(/^checked:(\d+)/.exec(String(e.stack))?.[1]) || undefined, what: plain(e.message) }; }
    if (/Illegal return/.test(first.what)) return classic(`(function () {${code.replace(/^#!.*/, '')}\n})`);          // Node allows it at the top of a file
    if (!/^\s*(?:import|export)\b|\bawait\b/m.test(code) && !/import statement|import\.meta|'export'/.test(first.what)) return first;
  }
  return asModule(code) ?? null;
}
function json(text: string): Fault | null {
  try { JSON.parse(text.replace(/^\uFEFF/, '')); return null; }
  catch (e) {
    const m = String((e as Error).message), at = Number(/position (\d+)/.exec(m)?.[1]);
    return { line: Number(/line (\d+)/.exec(m)?.[1]) || (Number.isFinite(at) ? text.slice(0, at).split('\n').length : undefined), what: plain(m.replace(/, (?:\.\.\.)?"[\s\S]*$/, '').replace(/ in JSON at position.*$/s, '')) };
  }
}
/** Settings of many programs may have comments, and then also a comma too many. Plain data may not. */
function notes(file: string, text: string): boolean {
  const known = /^(?:[tj]sconfig.*|\..*|devcontainer|settings|launch|tasks|extensions|keybindings|renovate|deno|turbo|wrangler|biome)\.json$/i.test(path.basename(file)) || /(?:^|[\\/])\.[\w-]+[\\/][^\\/]*$/.test(file);
  const bare = text.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, m => (m[0] === '"' ? m : ' '));
  return (known || bare !== text) && json(bare.replace(/"(?:[^"\\\n]|\\.)*"|,(?=\s*[}\]])/g, m => (m === ',' ? ' ' : m))) === null;
}
/** Brackets of a style sheet, with comments and quoted text left out. */
function css(text: string): Fault | null {
  let line = 1; const open: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    else if (c === '\\') { if (text[i + 1] === '\n') line++; i++; }
    else if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); if (e < 0) return { line, what: 'a comment is never closed' }; line += text.slice(i, e).split('\n').length - 1; i = e + 1; }
    else if (c === '"' || c === "'") { let k = i + 1; while (k < text.length && text[k] !== c && text[k] !== '\n') k += text[k] === '\\' ? 2 : 1; if (text[k] === c) i = k; }
    else if (/url\($/i.test(text.slice(Math.max(0, i - 3), i + 1))) { const e = text.indexOf(')', i); if (e > 0 && !/["'\n]/.test(text.slice(i, e))) i = e; }
    else if (c === '{') open.push(line);
    else if (c === '}' && open.pop() === undefined) return { line, what: 'there is a "}" too many' };
  }
  return open.length ? { line: open[open.length - 1], what: 'the "{" on this line is never closed' } : null;
}
/** A tag from "<" to ">", where a ">" in quotes does not count. */
const TAG = /<([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/gi;
function html(text: string): Fault | null {
  const lineAt = (i: number) => text.slice(0, i).split('\n').length - 1;
  // Comments are blanked out, not cut, so that the lines keep their numbers.
  const page = text.replace(/<script(?![\w-])[\s\S]*?<\/script\s*>|<!--[\s\S]*?-->/gi, m => (m.startsWith('<!--') ? m.replace(/[^\n]/g, ' ') : m));
  const tag = new RegExp(TAG); let m: RegExpExecArray | null;
  while ((m = tag.exec(page))) {
    const name = m[1].toLowerCase(), about = m[2], start = tag.lastIndex;
    // What stands in these is not read as tags.
    if (!/^(?:script|style|textarea|title)$/.test(name) || about.endsWith('/')) continue;
    const close = new RegExp(`</${name}\\s*>`, 'gi'); close.lastIndex = start;
    const end = close.exec(page);
    if (!end) { if (name === 'textarea' || name === 'title') continue; return { line: lineAt(m.index) + 1, what: `<${name}> is never closed` }; }
    tag.lastIndex = close.lastIndex;
    if (name === 'textarea' || name === 'title') continue;
    const body = page.slice(start, end.index), type = /(?<![\w-])type\s*=\s*["']?([^"'\s>]+)/i.exec(about)?.[1].toLowerCase() ?? '';
    if (/(?<![\w-])src\s*=/i.test(about) || !body.trim() || MARKS.test(body)) continue;
    const f = name === 'style' ? ((type && type !== 'text/css') || /(?<![\w-])lang\s*=/i.test(about) ? null : css(body)) : type === 'module' ? script(body, true) : !type || /javascript|ecmascript/.test(type) ? classic(body) : /json$|importmap/.test(type) ? json(body) : null;
    if (f) return { what: f.what, line: f.line === undefined ? undefined : f.line + lineAt(start) };
  }
  return null;
}
/** A script in a page without type="module" may not import, so it is read as it stands. */
function classic(code: string): Fault | null {
  try { new vm.Script(code, { filename: 'checked' }); return null; }
  catch (e: any) { return e?.name === 'SyntaxError' ? { line: Number(/^checked:(\d+)/.exec(String(e.stack))?.[1]) || undefined, what: plain(e.message) } : null; }
}

/** Python reads the text itself and answers in one line. It runs nothing of it. No Python here: nothing is said. */
const READ_PY = 'import ast,sys\ntry:\n ast.parse(sys.stdin.buffer.read())\n print("FINE")\nexcept SyntaxError as e:\n print("FAULT",e.lineno or 0,sys.version_info[1],e.msg)';
/** Ways to write that came with a later Python than the one here. Then it cannot be judged. */
const LATER: [number, RegExp][] = [[10, /^\s*match\s.+:\s*(?:#.*)?$/m], [11, /\bexcept\s*\*/], [12, /^\s*type\s+\w+.*=|\b(?:def|class)\s+\w+\[|\bf["'].*\{/m], [14, /\b(?:t|rt|tr)["']|^\s*except\s+[\w.]+\s*,/im]];
let snakes: string[] | null = null;
async function python(text: string): Promise<Fault | null> {
  snakes ??= process.platform === 'win32' ? ['py', 'python'] : ['python3', 'python'];
  for (const cmd of [...snakes]) {
    const said = await new Promise<string>(done => {
      // Started in the folder of this program, never in the workspace: a file there must not pass for Python.
      const p = execFile(cmd, ['-I', '-c', READ_PY], { timeout: 5000, windowsHide: true, cwd: path.dirname(process.execPath), env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }, (_e, out) => done(String(out ?? '')));
      p.stdin?.on('error', () => {}); p.stdin?.end(text);
    });
    const m = /^FAULT (\d+) (\d+) (.*)$/m.exec(said);
    if (m) return LATER.some(([since, form]) => Number(m[2]) < since && form.test(text)) ? null : { line: Number(m[1]) || undefined, what: plain(m[3]) };
    if (/^FINE/m.test(said)) return null;
    snakes = snakes.filter(s => s !== cmd);
  }
  return null;
}

/** What keeps this file from being read, in a few words, or null: nothing found, or nothing known about this kind of file. */
export async function faultIn(file: string, text: string): Promise<string | null> {
  if (!text.trim() || text.length > MOST) return null;
  text = text.replace(/^\uFEFF/, '');
  const name = path.basename(file).toLowerCase(), ext = path.extname(name); let f: Fault | null | undefined = null;
  try {
    if (ext === '.js') f = script(text, false);
    else if (ext === '.cjs') f = TAGS.test(text) ? null : classic(`(function () {${text.replace(/^#!.*/, '')}\n})`);
    else if (ext === '.mjs') f = script(text, true);
    else if (ext === '.ts' || ext === '.mts' || ext === '.cts') f = /^\s*</.test(text) ? null : asModule(text);      // a list of translations has this ending too
    else if (ext === '.json') f = json(text) && notes(file, text) ? null : json(text);
    else if (ext === '.css') f = css(text);
    else if (ext === '.html' || ext === '.htm') f = html(text);
    else if (ext === '.py') f = await python(text);
  } catch { return null; }
  if (f) f = told(f);
  return f ? `${f.line ? `line ${f.line}: ` : ''}${f.what}` : null;
}
