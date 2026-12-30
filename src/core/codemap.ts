// The code map: a small index of the code in each workspace, kept on this PC, so a brain with little
// memory can ask "where is this defined, who uses it, what would break" instead of reading files one by one.
//
//   - It holds names, line numbers and one-line signatures only, never whole files. It is never sent anywhere.
//   - It is built by looking at the text with careful patterns for each language, not by a compiler.
//     Two different things with the same name are told apart by what a file imports, by the class a piece of code stands
//     in, and by what a variable was made from. Where that says nothing, the answer says that it is not certain.
//   - Files that usually hold passwords, git's own folder, generated and package folders, links and very
//     large files are left out, the same way the file tools leave them out.
//   - It is kept up to date lazily: when asked, files whose size and time changed are read again.
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './paths.ts';
import { Workspaces, type Workspace } from './workspace.ts';

export const MAP_VERSION = 3;
export const MAX_FILE_BYTES = 400 * 1024;
export const MAX_FILES = 20_000;
export const FRESH_MS = 10_000;
const SLICE = 50;                       // files looked at between pauses that let the rest of Atlas run
const MAX_DEPTH = 30;
const MAX_LINES_PER_NAME = 100;          // uses of one name kept per file
const SIG = 120;                         // characters of a signature kept; a longer constant keeps none

export type Kind = 'function' | 'method' | 'class' | 'type' | 'constant' | 'variable' | 'module' | 'property' | 'macro';
/** One definition: name, kind, first and last line (1-based), the one-line signature, and what it is inside. */
export type Def = { n: string; k: Kind; l: number; e: number; s: string; in?: string };
/** One import: what was written, its line, and the workspace file (or folder, ending in /) it leads to when known. x: the names it brings ("*": all of them, "*util": all of them under that name). */
export type Imp = { s: string; l: number; x?: string[]; to?: string };
/** on: for a name after a dot, "line:what stands before the dot". ty: what a variable is, when the text says so ("cart = new Cart()"). */
export type FileRec = { lang: string; size: number; mt: number; defs: Def[]; imps: Imp[]; ids: Record<string, number[]>; on?: Record<string, string[]>; ty?: Record<string, string>; main?: boolean };
export type CodeMap = {
  v: number; workspaceId: string; updatedAt: number; checkedAt: number; builtMs: number;
  files: Record<string, FileRec>; notes: string[]; capped: boolean; skipped?: string[]; goModule?: string;
};

// ---------- languages

const EXT: Record<string, string> = {
  '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'js', '.ts': 'ts', '.tsx': 'ts', '.mts': 'ts', '.cts': 'ts',
  '.py': 'py', '.pyi': 'py', '.go': 'go', '.rs': 'rust', '.java': 'java', '.cs': 'cs',
  '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.hxx': 'cpp',
  '.php': 'php', '.rb': 'ruby',
  '.kt': 'other', '.kts': 'other', '.swift': 'other', '.scala': 'other', '.dart': 'other', '.lua': 'other', '.groovy': 'other',
  '.html': 'html', '.htm': 'html',
  '.sh': 'other', '.bash': 'other', '.ps1': 'other', '.psm1': 'other', '.vue': 'other', '.svelte': 'other',
};
export const LANG_NAMES: Record<string, string> = { js: 'JavaScript', ts: 'TypeScript', py: 'Python', go: 'Go', rust: 'Rust', java: 'Java', cs: 'C#', c: 'C', cpp: 'C++', php: 'PHP', ruby: 'Ruby', html: 'Web pages', other: 'Other code' };
export const langOf = (name: string): string | undefined => EXT[path.extname(name).toLowerCase()];

/** Folders never mapped: package, build and tool folders. Hidden folders (starting with a dot) are left out too. */
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'dist', 'build', 'target', 'out', 'coverage', 'bin', 'obj', 'vendor',
  'bower_components', 'site-packages', 'pods', 'deriveddata', 'git~1']);
export const skipDir = (name: string) => name.startsWith('.') || SKIP_DIRS.has(name.toLowerCase()) || Workspaces.inGit(name);

/** Is this file one of the usual places for tests? */
export function isTest(p: string): boolean {
  const parts = p.toLowerCase().split('/');
  const base = parts[parts.length - 1];
  if (parts.slice(0, -1).some(s => s === 'test' || s === 'tests' || s === '__tests__' || s === 'spec' || s === 'specs')) return true;
  return /\.(test|spec)\.[^.]+$/.test(base) || /_test\.go$/.test(base) || /^test_.*\.py$/.test(base) || /_test\.py$/.test(base) || /^[A-Z]\w*Tests?\.(java|cs|kt)$/.test(p.split('/').pop()!);
}

const KEYWORDS = new Set(('abstract and as assert async await bool boolean break byte case catch char class const continue def del delete do double elif else '
  + 'enum except extends extern false final finally float for foreach from func function goto if impl implements import in instanceof int interface is lambda let long '
  + 'namespace new nil none not null of or override package pass private protected pub public raise readonly ref return self short static struct super switch '
  + 'synchronized this throw throws trait true try typeof uint undefined union unsafe using var virtual void volatile while with yield None True False elsif unless '
  + 'until rescue ensure echo fn crate dyn sizeof typedef signed unsigned auto register template typename constexpr nullptr friend inline explicit noexcept defer '
  + 'chan fallthrough let mut where export default').split(' '));

// ---------- taking comments and strings out (same length, line breaks kept, so positions still match the file)

const blank = (s: string) => s.replace(/[^\r\n]/g, ' ');
type StripOpts = { hash?: boolean; regex?: boolean; template?: boolean; rawBacktick?: boolean; sq: 'string' | 'char' | 'rust'; multi?: boolean; verbatim?: boolean; rustRaw?: boolean };
const REGEX_BEFORE = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_WORDS = new Set(['return', 'typeof', 'case', 'do', 'else', 'in', 'of', 'void', 'yield', 'await', 'delete', 'throw', 'new', 'instanceof']);
const CHAR_LIT = /'(?:\\(?:u\{[0-9a-fA-F]{1,6}\}|x[0-9a-fA-F]{2}|[^\n]{1,6}?)|[^'\\\n])'/y;

function stripBraces(src: string, o: StripOpts): string {
  const out: string[] = []; let last = 0, i = 0; const n = src.length;
  const cut = (from: number, to: number) => { if (to <= from) return; if (from > last) out.push(src.slice(last, from)); out.push(blank(src.slice(from, to))); last = to; };
  const stack: boolean[] = [];       // true: this "}" closes a ${ ... } inside a template
  let prev = '', word = '';
  const template = (j: number): number => {
    const start = j;
    while (j < n) {
      const c = src[j];
      if (c === '\\') { j += 2; continue; }
      if (c === '`') { cut(start, j); return j + 1; }
      if (c === '$' && src[j + 1] === '{') { cut(start, j); stack.push(true); return j + 2; }
      j++;
    }
    cut(start, n); return n;
  };
  const str = (at: number, q: string, multi: boolean): number => {
    let j = at + 1;
    while (j < n) { const x = src[j]; if (x === '\\') { j += 2; continue; } if (x === q || (x === '\n' && !multi)) break; j++; }
    j = Math.min(j, n); cut(at + 1, j); prev = '0';
    return src[j] === q ? j + 1 : j;
  };
  const W = /[A-Za-z_$][\w$]*/y;
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { const e = src.indexOf('\n', i); const end = e < 0 ? n : e; cut(i, end); i = end; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; cut(i, end); i = end; continue; }
    if (o.hash && c === '#' && d !== '[' && (i === 0 || /[\s;]/.test(src[i - 1]))) { const e = src.indexOf('\n', i); const end = e < 0 ? n : e; cut(i, end); i = end; continue; }
    if (o.verbatim && c === '@' && d === '"') {
      let j = i + 2; while (j < n) { if (src[j] === '"') { if (src[j + 1] === '"') { j += 2; continue; } break; } j++; }
      cut(i + 2, Math.min(j, n)); i = j + 1; prev = '0'; continue;
    }
    if (o.rustRaw && c === 'r' && (d === '"' || d === '#') && !/[\w]/.test(src[i - 1] ?? '')) {
      const m = /r(#*)"/y; m.lastIndex = i; const r = m.exec(src);
      if (r) { const close = '"' + r[1]; const e = src.indexOf(close, i + r[0].length); const end = e < 0 ? n : e; cut(i + r[0].length, end); i = end + close.length; prev = '0'; continue; }
    }
    if (c === '"' || (c === "'" && o.sq === 'string')) { i = str(i, c, !!o.multi); continue; }
    if (c === "'") {                    // a character, or in Rust perhaps a lifetime such as 'a
      CHAR_LIT.lastIndex = i; const m = CHAR_LIT.exec(src);
      if (m) { cut(i + 1, i + m[0].length - 1); i += m[0].length; prev = '0'; continue; }
      i++; continue;
    }
    if (c === '`' && o.template) { i = template(i + 1); prev = '0'; continue; }
    if (c === '`' && o.rawBacktick) { const e = src.indexOf('`', i + 1); const end = e < 0 ? n : e; cut(i + 1, end); i = end + 1; prev = '0'; continue; }
    if (o.regex && c === '/' && (prev === '' || REGEX_BEFORE.has(prev) || (prev === 'a' && REGEX_WORDS.has(word)))) {
      let j = i + 1, cls = false, ok = false;
      while (j < n && src[j] !== '\n') {
        const x = src[j];
        if (x === '\\') { j += 2; continue; }
        if (cls) { if (x === ']') cls = false; } else if (x === '[') cls = true; else if (x === '/') { ok = true; break; }
        j++;
      }
      if (ok) { cut(i + 1, j); i = j + 1; while (i < n && /[a-z]/i.test(src[i])) i++; prev = '0'; continue; }
    }
    if (o.template && c === '{') stack.push(false);
    if (o.template && c === '}' && stack.pop()) { i = template(i + 1); prev = '0'; continue; }
    W.lastIndex = i; const w = /[A-Za-z_$]/.test(c) ? W.exec(src) : null;
    if (w) { word = w[0]; prev = 'a'; i += w[0].length; continue; }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  if (last < n) out.push(src.slice(last));
  return out.join('');
}

function stripPython(src: string): string {
  const out: string[] = []; let last = 0, i = 0; const n = src.length;
  const cut = (from: number, to: number) => { if (to <= from) return; if (from > last) out.push(src.slice(last, from)); out.push(blank(src.slice(from, to))); last = to; };
  while (i < n) {
    const c = src[i];
    if (c === '#') { const e = src.indexOf('\n', i); const end = e < 0 ? n : e; cut(i, end); i = end; continue; }
    if (c === '"' || c === "'") {
      const triple = src.startsWith(c + c + c, i);
      const q = triple ? c + c + c : c;
      let j = i + q.length;
      while (j < n) { if (src[j] === '\\') { j += 2; continue; } if (src.startsWith(q, j)) break; if (!triple && src[j] === '\n') break; j++; }
      j = Math.min(j, n); cut(i + q.length, j);
      i = src.startsWith(q, j) ? j + q.length : j; continue;
    }
    i++;
  }
  if (last < n) out.push(src.slice(last));
  return out.join('');
}

function stripRuby(src: string): string {
  const out: string[] = []; let last = 0, i = 0; const n = src.length;
  const cut = (from: number, to: number) => { if (to <= from) return; if (from > last) out.push(src.slice(last, from)); out.push(blank(src.slice(from, to))); last = to; };
  while (i < n) {
    const c = src[i];
    if (c === '=' && (i === 0 || src[i - 1] === '\n') && src.startsWith('=begin', i)) { const e = src.indexOf('\n=end', i); const end = e < 0 ? n : e + 5; cut(i, end); i = end; continue; }
    if (c === '#') { const e = src.indexOf('\n', i); const end = e < 0 ? n : e; cut(i, end); i = end; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1; while (j < n) { if (src[j] === '\\') { j += 2; continue; } if (src[j] === c) break; j++; }
      j = Math.min(j, n); cut(i + 1, j); i = j + 1; continue;
    }
    i++;
  }
  if (last < n) out.push(src.slice(last));
  return out.join('');
}

/** Of a page: what its scripts say, and what its buttons call (onclick="start()"). All the rest is blanked. */
function stripPage(src: string): string {
  const out: string[] = []; let last = 0;
  for (const m of src.matchAll(/<!--[\s\S]*?-->|(<script\b[^>]*>)([\s\S]*?)<\/script\s*>|\son\w+\s*=\s*("[^"]*"|'[^']*')/gi)) {
    if (m[0].startsWith('<!--')) continue;
    const code = m[3] !== undefined ? m[3].slice(1, -1) : m[2]; if (!code || (m[1] && /\btype\s*=\s*["']?(?!module|text\/javascript|application\/javascript|text\/babel)[\w/+-]+/i.test(m[1]))) continue;
    const at = m[3] !== undefined ? m.index! + m[0].length - m[3].length + 1 : m.index! + m[1].length;
    out.push(blank(src.slice(last, at)), stripBraces(code, { sq: 'string', regex: true, template: true })); last = at + code.length;
  }
  out.push(blank(src.slice(last))); return out.join('');
}

export function stripText(src: string, lang: string): string {
  switch (lang) {
    case 'html': return stripPage(src);
    case 'js': case 'ts': return stripBraces(src, { sq: 'string', regex: true, template: true });
    case 'py': return stripPython(src);
    case 'ruby': return stripRuby(src);
    case 'go': return stripBraces(src, { sq: 'char', rawBacktick: true });
    case 'rust': return stripBraces(src, { sq: 'rust', multi: true, rustRaw: true });
    case 'cs': return stripBraces(src, { sq: 'char', verbatim: true });
    case 'php': return stripBraces(src, { sq: 'string', multi: true, hash: true });
    case 'other': return stripBraces(src, { sq: 'string', hash: true, template: true });
    default: return stripBraces(src, { sq: 'char' });         // C, C++, Java
  }
}

// ---------- finding definitions

type Body = 'need' | 'opt' | 'line' | 'one' | 'indent';
type Raw = { n: string; k: Kind | 'impl'; l: number; col: number; body: Body; in?: string; classOnly?: boolean };
type Ctx = { s: string[]; o: string[]; depth: Int32Array; raw: Raw[]; imps: Imp[]; main: boolean };

const add = (c: Ctx, l: number, n: string, k: Raw['k'], body: Body, extra: Partial<Raw> = {}) => {
  if (!n || n.length > 120 || KEYWORDS.has(n)) return;
  c.raw.push({ n, k, l, col: (c.s[l].length - c.s[l].trimStart().length), body, ...extra });
};

/** Every quoted text on a line: where it starts (the quote) and what it says, from the real file. */
function quoted(s: string, o: string): { at: number; text: string }[] {
  const res: { at: number; text: string }[] = [];
  for (let i = 0; i < s.length; i++) {
    const q = s[i];
    if (q !== '"' && q !== "'" && q !== '`') continue;
    const j = s.indexOf(q, i + 1);
    if (j < 0) break;
    res.push({ at: i, text: o.slice(i + 1, j) });
    i = j;
  }
  return res;
}

const JS_NOT_METHOD = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'typeof', 'new', 'else', 'do', 'with', 'await', 'yield', 'super', 'this',
  'import', 'require', 'constructor', 'delete', 'void', 'throw', 'case', 'in', 'of', 'instanceof']);
const ARROWISH = /^(?:async\s+)?(?:function\b|[A-Za-z_$][\w$]*\s*=>|\([^]*=>|\(\s*$|<[^>]*>\s*\()/;

function jsDefs(c: Ctx) {
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if (!s.trim()) continue;
    for (const q of quoted(s, c.o[l])) {
      const before = s.slice(0, q.at);
      if (/(\bfrom|^\s*import|\bexport\s*\*|\brequire\s*\(|\bimport\s*\()\s*$/.test(before)) c.imps.push({ s: q.text.slice(0, 300), l: l + 1 });
    }
    if ((m = /^\s*(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(s))) add(c, l, m[1], 'function', 'opt');
    else if ((m = /^\s*(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(s))) add(c, l, m[1], 'class', 'opt');
    else if ((m = /^\s*(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:const\s+)?(interface|enum|namespace)\s+([A-Za-z_$][\w$.]*)/.exec(s))) add(c, l, m[2], m[1] === 'namespace' ? 'module' : 'type', 'opt');
    else if ((m = /^\s*(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/.exec(s))) add(c, l, m[1], 'type', 'line');
    else if ((m = /^\s*(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]*)?=(?![=>])\s*(.*)$/.exec(s))) {
      if (ARROWISH.test(m[2])) add(c, l, m[1], 'function', 'opt');
      else if (c.depth[l] === 0) add(c, l, m[1], 'constant', 'line');
    }
    else if ((m = /^\s*(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=\s*(.*)$/.exec(s))) add(c, l, m[1], ARROWISH.test(m[2]) ? 'function' : 'constant', ARROWISH.test(m[2]) ? 'opt' : 'line');
    else if ((m = /^\s*([A-Za-z_$][\w$]*)\.prototype\.([A-Za-z_$][\w$]*)\s*=/.exec(s))) add(c, l, m[2], 'method', 'opt', { in: m[1] });
    else if ((m = /^\s*(?:(?:public|private|protected|static|readonly|override|declare)\s+)*(#?[A-Za-z_$][\w$]*)\s*(?::[^=]*)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]*)?=>/.exec(s))) add(c, l, m[1], 'method', 'opt', { classOnly: true });
    else if ((m = /^\s*([A-Za-z_$][\w$]*)\s*:\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]*)?=>|[A-Za-z_$][\w$]*\s*=>)/.exec(s))) add(c, l, m[1], 'function', 'opt');
    else if ((m = /^\s*(?:(?:public|private|protected|static|readonly|abstract|override|async|get|set|declare|accessor)\s+)*\*?\s*(#?[A-Za-z_$][\w$]*)\s*\??\s*(?:<[^>()]*>)?\s*\(/.exec(s))) {
      if (!JS_NOT_METHOD.has(m[1])) add(c, l, m[1], 'function', 'need');
    }
  }
}

function pyDefs(c: Ctx) {
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if ((m = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/.exec(s))) add(c, l, m[1], 'function', 'indent');
    else if ((m = /^\s*class\s+([A-Za-z_]\w*)/.exec(s))) add(c, l, m[1], 'class', 'indent');
    else if ((m = /^([A-Za-z_]\w*)\s*(?::[^=]*)?=(?!=)/.exec(s))) add(c, l, m[1], /^[A-Z][A-Z0-9_]*$/.test(m[1]) ? 'constant' : 'variable', 'one');
    if (/^if\s+__name__\s*==/.test(s)) c.main = true;
    if ((m = /^\s*import\s+(.+)$/.exec(s))) {
      for (const part of m[1].split(',')) { const mod = part.trim().split(/\s+as\s+/)[0].trim(); if (/^[\w.]+$/.test(mod)) c.imps.push({ s: mod, l: l + 1 }); }
    } else if ((m = /^\s*from\s+(\.*[\w.]*)\s+import\s+(.+)$/.exec(s))) {
      const names = m[2].replace(/[()\\]/g, ' ').split(',').map(x => x.trim().split(/\s+as\s+/)[0].trim()).filter(x => /^\w+$/.test(x)).slice(0, 10);
      c.imps.push({ s: m[1], l: l + 1, x: names });
    }
  }
}

function goDefs(c: Ctx) {
  let block = '';
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if (block) {
      if (/^\s*\)/.test(s)) { block = ''; continue; }
      if (block === 'import') { for (const q of quoted(s, c.o[l])) c.imps.push({ s: q.text, l: l + 1 }); continue; }
      if (c.depth[l] !== 0) continue;
      if ((m = /^\s+([A-Za-z_]\w*)\b/.exec(s))) add(c, l, m[1], block === 'type' ? 'type' : block === 'const' ? 'constant' : 'variable', block === 'type' ? 'opt' : 'one');
      continue;
    }
    if ((m = /^(const|var|type|import)\s*\(\s*$/.exec(s))) { block = m[1]; continue; }
    if (/^import\s/.test(s)) { for (const q of quoted(s, c.o[l])) c.imps.push({ s: q.text, l: l + 1 }); continue; }
    if ((m = /^func\s*\(\s*(?:\w+\s+)?\*?\s*([A-Za-z_]\w*)(?:\[[^\]]*\])?\s*\)\s*([A-Za-z_]\w*)/.exec(s))) add(c, l, m[2], 'method', 'opt', { in: m[1] });
    else if ((m = /^func\s+([A-Za-z_]\w*)/.exec(s))) { add(c, l, m[1], 'function', 'opt'); if (m[1] === 'main') c.main = true; }
    else if ((m = /^type\s+([A-Za-z_]\w*)/.exec(s))) add(c, l, m[1], 'type', 'opt');
    else if ((m = /^(const|var)\s+([A-Za-z_]\w*)/.exec(s))) add(c, l, m[2], m[1] === 'const' ? 'constant' : 'variable', 'line');
  }
}

const RUST_VIS = '(?:pub(?:\\s*\\([^)]*\\))?\\s+)?';
const RX_RUST_FN = new RegExp(`^\\s*${RUST_VIS}(?:default\\s+)?(?:const\\s+)?(?:async\\s+)?(?:unsafe\\s+)?(?:extern\\s+(?:"\\s*"\\s+)?)?fn\\s+([A-Za-z_]\\w*)`);
const RX_RUST_TYPE = new RegExp(`^\\s*${RUST_VIS}(?:unsafe\\s+)?(struct|enum|union|trait|type)\\s+([A-Za-z_]\\w*)`);
const RX_RUST_CONST = new RegExp(`^\\s*${RUST_VIS}(?:const|static)\\s+(?:mut\\s+)?([A-Za-z_]\\w*)\\s*:`);
const RX_RUST_MOD = new RegExp(`^\\s*${RUST_VIS}mod\\s+([A-Za-z_]\\w*)\\s*(;?)`);
const RX_RUST_USE = new RegExp(`^\\s*${RUST_VIS}use\\s+([\\w:]+)`);

function rustDefs(c: Ctx) {
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if ((m = RX_RUST_FN.exec(s))) { add(c, l, m[1], 'function', 'opt'); if (m[1] === 'main') c.main = true; }
    else if ((m = RX_RUST_TYPE.exec(s))) add(c, l, m[2], m[1] === 'type' ? 'type' : 'type', m[1] === 'type' ? 'line' : 'opt');
    else if ((m = RX_RUST_CONST.exec(s))) add(c, l, m[1], 'constant', 'line');
    else if ((m = RX_RUST_MOD.exec(s))) { if (m[2]) c.imps.push({ s: 'mod:' + m[1], l: l + 1 }); else add(c, l, m[1], 'module', 'opt'); }
    else if ((m = /^\s*macro_rules!\s*([A-Za-z_]\w*)/.exec(s))) add(c, l, m[1], 'macro', 'opt');
    else if ((m = /^\s*(?:unsafe\s+)?impl\b(.*)$/.exec(s))) {
      let rest = m[1].replace(/^\s*<[^{]*?>(?=\s)/, ' ').split('{')[0];
      const f = /\bfor\s+(.*)$/.exec(rest); if (f) rest = f[1];
      const t = /([A-Za-z_]\w*)\s*(?:<.*)?$/.exec(rest.replace(/\bwhere\b.*$/, '').trim().replace(/<.*$/, '').trim());
      if (t) add(c, l, t[1], 'impl', 'opt');
    }
    if ((m = RX_RUST_USE.exec(s))) c.imps.push({ s: 'use:' + m[1].replace(/::$/, ''), l: l + 1 });
  }
}

const J_REJECT = new Set(['return', 'new', 'else', 'throw', 'if', 'for', 'while', 'switch', 'case', 'catch', 'using', 'lock', 'await', 'yield', 'var', 'goto', 'synchronized',
  'fixed', 'foreach', 'when', 'typeof', 'sizeof', 'nameof', 'do', 'try', 'finally', 'checked', 'unchecked', 'assert', 'delete', 'operator', 'super', 'this', 'base', 'static_assert', 'decltype', 'alignof', 'defined', 'elif']);
const J_MODS = '(?:(?:public|private|protected|internal|static|final|abstract|sealed|partial|readonly|unsafe|new|strictfp|non-sealed|file|open|data)\\s+)*';
const RX_J_TYPE = new RegExp(`^\\s*(?:@\\w+(?:\\([^)]*\\))?\\s+)*${J_MODS}(record\\s+struct|record\\s+class|@interface|class|interface|enum|record|struct)\\s+([A-Za-z_]\\w*)`);

function javaLikeDefs(c: Ctx, cs: boolean) {
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if (!s.trim()) continue;
    if (cs && (m = /^\s*(?:global\s+)?using\s+(?:static\s+)?([\w.]+)\s*;/.exec(s))) { c.imps.push({ s: m[1], l: l + 1 }); continue; }
    if (!cs && (m = /^\s*import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;/.exec(s))) { c.imps.push({ s: m[1], l: l + 1 }); continue; }
    if ((m = RX_J_TYPE.exec(s))) { add(c, l, m[2], /class|record/.test(m[1]) && !/struct/.test(m[1]) ? 'class' : 'type', 'opt'); continue; }
    if (cs && (m = /^\s*(?:(?:public|private|protected|internal|static|virtual|override|abstract|sealed|new|readonly|required)\s+)+[\w<>\[\],.?]+\s+([A-Za-z_]\w*)\s*(?:\{\s*(?:get|set|init)\b|=>)/.exec(s))) { add(c, l, m[1], 'property', 'line'); continue; }
    if (/\b(const|static\s+final|final\s+static|static\s+readonly)\b/.test(s.split('=')[0]) && (m = /([A-Za-z_]\w*)\s*=(?!=)/.exec(s)) && !s.includes('(')) { add(c, l, m[1], 'constant', 'line'); continue; }
    if ((m = /^\s*((?:[\w<>\[\],.?@]+\s+)*?)([A-Za-z_]\w*)\s*(?:<[^>()]*>)?\s*\(/.exec(s))) {
      const words = m[1].trim().split(/\s+/).filter(Boolean);
      if (J_REJECT.has(m[2]) || (words.length && J_REJECT.has(words[0])) || (!words.length && !/^[A-Z]/.test(m[2]))) continue;
      add(c, l, m[2], 'function', 'need');
      if (/^main$/i.test(m[2]) && words.includes('static')) c.main = true;
    }
  }
}

function cDefs(c: Ctx) {
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if (!s.trim()) continue;
    if ((m = /^\s*#\s*include\s*(.*)$/.exec(s))) {
      const q = quoted(s, c.o[l])[0]; const a = /<([^>]+)>/.exec(m[1]);
      if (q) c.imps.push({ s: q.text, l: l + 1 }); else if (a) c.imps.push({ s: '<' + a[1].trim(), l: l + 1 });
      continue;
    }
    if ((m = /^\s*#\s*define\s+([A-Za-z_]\w*)(\()?/.exec(s))) { add(c, l, m[1], m[2] ? 'macro' : 'constant', 'one'); continue; }
    if (/^\s*#/.test(s)) continue;
    if ((m = /^\s*(?:typedef\s+)?(?:template\s*<[^>]*>\s*)?(struct|class|union|enum(?:\s+class|\s+struct)?)\s+(?:[A-Z_][A-Z0-9_]*\s+)*([A-Za-z_]\w*)\s*(?:final\s*)?(?::[^;]*)?(?:\{.*)?$/.exec(s)) && !/;\s*$/.test(s.replace(/\{.*$/, ''))) {
      add(c, l, m[2], m[1] === 'class' ? 'class' : 'type', 'opt'); continue;
    }
    if ((m = /^\s*typedef\b.*?\b([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*;\s*$/.exec(s)) || (m = /^\s*}\s*([A-Za-z_]\w*)\s*;/.exec(s))) { add(c, l, m[1], 'type', 'one'); continue; }
    if ((m = /^(\s*)((?:[\w:<>,]+[\s*&]+)*)(~?[A-Za-z_]\w*(?:::~?[A-Za-z_]\w*)*)\s*\(/.exec(s))) {
      const words = m[2].trim().split(/[\s*&]+/).filter(Boolean);
      const parts = m[3].split('::'); const name = parts[parts.length - 1];
      if (J_REJECT.has(name) || (words.length && J_REJECT.has(words[0]))) continue;
      if (!words.length && parts.length < 2 && !(m[1] === '' && c.depth[l] === 0)) continue;
      add(c, l, name, parts.length > 1 ? 'method' : 'function', 'need', parts.length > 1 ? { in: parts[parts.length - 2] } : {});
      if (name === 'main' && c.depth[l] === 0) c.main = true;
    }
  }
}

function phpDefs(c: Ctx) {
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if ((m = /^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?\s*([A-Za-z_]\w*)/.exec(s))) add(c, l, m[1], 'function', 'opt');
    else if ((m = /^\s*(?:(?:final|abstract|readonly)\s+)*(class|interface|trait|enum)\s+([A-Za-z_]\w*)/.exec(s))) add(c, l, m[2], m[1] === 'class' ? 'class' : 'type', 'opt');
    else if ((m = /^\s*(?:(?:public|private|protected|final)\s+)*const\s+([A-Za-z_]\w*)\s*=/.exec(s))) add(c, l, m[1], 'constant', 'line');
    if ((m = /^\s*use\s+([\w\\]+)/.exec(s))) c.imps.push({ s: 'ns:' + m[1], l: l + 1 });
    else if (/\b(require|include)(_once)?\b/.test(s)) { const q = quoted(s, c.o[l])[0]; if (q) c.imps.push({ s: q.text, l: l + 1 }); }
  }
}

function rubyDefs(c: Ctx) {
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if ((m = /^\s*def\s+(?:self\.)?([A-Za-z_]\w*)/.exec(s))) add(c, l, m[1], 'function', 'indent');
    else if ((m = /^\s*class\s+(?!<<)(?:[A-Z]\w*::)*([A-Z]\w*)/.exec(s))) add(c, l, m[1], 'class', 'indent');
    else if ((m = /^\s*module\s+(?:[A-Z]\w*::)*([A-Z]\w*)/.exec(s))) add(c, l, m[1], 'module', 'indent');
    else if ((m = /^\s*([A-Z][A-Z0-9_]*)\s*=(?!=)/.exec(s))) add(c, l, m[1], 'constant', 'one');
    if ((m = /^\s*require(_relative)?\b/.exec(s))) { const q = quoted(s, c.o[l])[0]; if (q) c.imps.push({ s: (m[1] ? 'rel:' : '') + q.text, l: l + 1 }); }
  }
}

function otherDefs(c: Ctx) {
  for (let l = 0; l < c.s.length; l++) {
    const s = c.s[l]; let m: RegExpExecArray | null;
    if ((m = /^\s*(?:(?:export|public|private|internal|protected|open|local|static|override|suspend|inline|async)\s+)*(?:function|def|fn|func|fun|sub|proc)\s+(?:<[^>]*>\s*)?(?:[A-Za-z_][\w]*[.:])*([A-Za-z_][\w]*)/.exec(s))) add(c, l, m[1], 'function', 'opt');
    else if ((m = /^\s*(?:(?:export|public|private|internal|open|abstract|final|data|sealed)\s+)*(class|struct|interface|object|trait|enum|protocol|extension)\s+([A-Za-z_]\w*)/.exec(s))) add(c, l, m[2], m[1] === 'class' || m[1] === 'object' ? 'class' : 'type', 'opt');
    else if ((m = /^\s*([A-Za-z_]\w*)\s*\(\s*\)\s*\{/.exec(s)) && !J_REJECT.has(m[1])) add(c, l, m[1], 'function', 'opt');
  }
}

/** A page: the functions in its scripts, and the files it loads. */
function pageDefs(c: Ctx) {
  jsDefs(c);
  for (let l = 0; l < c.o.length; l++) for (const m of c.o[l].matchAll(/<(?:script|link|iframe)\b[^>]*?\s(?:src|href)\s*=\s*["']([^"'#?]+)/gi)) if (!/^(?:[a-z]+:|\/\/)/i.test(m[1])) c.imps.push({ s: './' + m[1].replace(/^\.?\//, ''), l: l + 1, x: ['*'] });
}
/** Which names an import brings, also when it stands on several lines. */
function jsNames(stripped: string, lineOf: (at: number) => number, imps: Imp[]) {
  const put = (end: number, x: string[]) => { const l = lineOf(end) + 1; for (const i of imps) if (i.l === l && !i.x) i.x = x; };
  const list = (t: string) => t.split(',').map(p => p.trim().replace(/^type\s+/, '').split(/\s+as\s+|\s*:\s*/)[0].trim()).filter(p => /^[\w$]+$/.test(p));
  for (const m of stripped.matchAll(/\b(?:import|export)\s+(?:type\s+)?([\w$*{][^;'"`()=]*?)\s*\bfrom\s*['"`]/g)) {
    const all = /\*\s*(?:as\s+([\w$]+))?/.exec(m[1]), braces = /\{([^}]*)\}/.exec(m[1]), one = /^([\w$]+)\s*(?:,|$)/.exec(m[1].trim());
    put(m.index! + m[0].length - 1, [...(all ? ['*' + (all[1] ?? '')] : []), ...(braces ? list(braces[1]) : []), ...(one ? [one[1]] : [])]);
  }
  for (const m of stripped.matchAll(/\b(?:const|let|var)\s+(?:\{([^}]*)\}|([\w$]+))\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*['"`]/g)) put(m.index! + m[0].length - 1, m[1] !== undefined ? list(m[1]) : ['*' + m[2], m[2]]);
}

const EXTRACT: Record<string, (c: Ctx) => void> = {
  js: jsDefs, ts: jsDefs, html: pageDefs, py: pyDefs, go: goDefs, rust: rustDefs, java: c => javaLikeDefs(c, false), cs: c => javaLikeDefs(c, true),
  c: cDefs, cpp: cDefs, php: phpDefs, ruby: rubyDefs, other: otherDefs,
};

/** What a variable is, where the text says it: "cart = new Cart()", "cart: Cart", "Cart cart". Two different answers for one name: none. */
function typesIn(s: string, lang: string): Record<string, string> {
  const out: Record<string, string> = {}, put = (v: string, t: string) => { if (KEYWORDS.has(v)) return; out[v] = Object.hasOwn(out, v) && out[v] !== t ? '' : t; };
  const T = '([A-Z]\\w*)', V = '([A-Za-z_$][\\w$]*)', find = (re: RegExp, v = 1, t = 2) => { for (const m of s.matchAll(re)) put(m[v], m[t]); };
  find(new RegExp(`${V}\\s*(?::[^=;\\n]*)?=\\s*(?:await\\s+)?new\\s+(?:\\w+\\.)*${T}`, 'g'));
  if (lang === 'py' || lang === 'ruby' || lang === 'other') find(new RegExp(`${V}\\s*=\\s*(?:\\w+\\.)*${T}(?:\\(|\\.new\\b)`, 'g'));
  if (['ts', 'py', 'rust', 'other'].includes(lang)) find(new RegExp(`${V}\\s*[?!]?:\\s*(?:&\\s*)?(?:mut\\s+)?${T}\\b(?!\\s*[:(])`, 'g'));
  if (lang === 'rust') find(new RegExp(`let\\s+(?:mut\\s+)?${V}\\s*=\\s*(?:\\w+::)*${T}\\s*(?:::|\\{)`, 'g'));
  if (lang === 'go') { find(new RegExp(`${V}\\s*:?=\\s*&?(?:\\w+\\.)?${T}\\{`, 'g')); find(new RegExp(`${V}\\s+\\*?(?:\\w+\\.)?${T}\\s*[,)=\\n]`, 'g')); find(new RegExp(`${V}\\s*:=\\s*(?:\\w+\\.)?New${T}\\(`, 'g')); }
  if (['java', 'cs', 'c', 'cpp', 'php'].includes(lang)) find(new RegExp(`\\b${T}(?:<[^>;\\n]*>)?\\s*[*&]?\\s+[*&$]?${V}\\s*[=;,)({]`, 'g'), 2, 1);
  return out;
}

/** Reads one file's text: its definitions, imports and the names it mentions. Comments and strings are taken out first. */
export function extract(text: string, lang: string): Pick<FileRec, 'defs' | 'imps' | 'ids' | 'main'> {
  if (text.charCodeAt(0) === 0xfeff) text = ' ' + text.slice(1);
  const stripped = stripText(text, lang);
  const s = stripped.split('\n'), o = text.split('\n');
  const n = stripped.length;
  const starts: number[] = [0]; for (let i = 0; i < n; i++) if (stripped.charCodeAt(i) === 10) starts.push(i + 1);
  const lineOf = (pos: number) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; } return lo; };

  // Braces: which closes which, and how deep each line starts.
  const brace = lang !== 'py' && lang !== 'ruby';
  const depth = new Int32Array(s.length);
  const close = new Map<number, number>();
  if (brace) {
    const st: number[] = []; let line = 0;
    for (let i = 0; i < n; i++) {
      const ch = stripped.charCodeAt(i);
      if (ch === 10) { line++; depth[line] = st.length; }
      else if (ch === 123) st.push(i);
      else if (ch === 125) { const a = st.pop(); if (a !== undefined) close.set(a, i); }
    }
  }
  const c: Ctx = { s, o, depth, raw: [], imps: [], main: false };
  EXTRACT[lang]?.(c);
  if (lang === 'js' || lang === 'ts' || lang === 'html') jsNames(stripped, lineOf, c.imps);

  // Where each definition ends.
  const indentOf = (l: number) => s[l].length - s[l].trimStart().length;
  const lastSig = (from: number, to: number) => { const t = stripped.slice(from, to).trimEnd(); return t; };
  const findBody = (pos: number, sameLine: boolean): number => {
    let paren = 0;
    for (let j = pos, lim = Math.min(n, pos + 3000); j < lim; j++) {
      const ch = stripped[j];
      if (ch === '(' || ch === '[') paren++;
      else if (ch === ')' || ch === ']') paren--;
      else if (paren <= 0 && ch === '{') return j;
      else if (paren <= 0 && (ch === ';' || ch === '}')) return -1;
      else if (ch === '\n' && paren <= 0) {
        if (sameLine) return -1;
        const t = lastSig(starts[lineOf(j)], j);
        if (/(?:[,(=:[{|&+\-*?]|=>|->)$/.test(t)) continue;
        let k = lineOf(j) + 1; while (k < s.length && !s[k].trim()) k++;
        if (k < s.length && /^\s*(?:\{|:|throws\b|where\b|->|=>|extends\b|implements\b|\))/.test(s[k])) continue;
        return -1;
      }
    }
    return -1;
  };
  const defs: (Raw & { e: number })[] = [];
  for (const r of c.raw) {
    let e = r.l;
    if (r.body === 'indent') {
      const ind = indentOf(r.l); let k = r.l + 1, endL = r.l;
      while (k < s.length) { if (s[k].trim()) { if (indentOf(k) <= ind && !/^\s*[)\]}]/.test(s[k])) break; endL = k; } k++; }
      if (lang === 'ruby' && k < s.length && /^\s*end\b/.test(s[k]) && indentOf(k) === ind) endL = k;
      e = endL;
    } else if (r.body !== 'one') {
      const b = findBody(starts[r.l] + r.col, r.body === 'line');
      if (b < 0) { if (r.body === 'need') continue; }
      else { const cl = close.get(b); e = cl === undefined ? s.length - 1 : lineOf(cl); }
    }
    defs.push({ ...r, e });
  }

  // What each definition is inside of.
  defs.sort((a, b) => a.l - b.l || b.e - a.e);
  const stack: (Raw & { e: number })[] = [];
  const kept: Def[] = [];
  for (const d of defs) {
    while (stack.length && stack[stack.length - 1].e < d.l) stack.pop();
    const parent = [...stack].reverse().find(p => p.l < d.l || (p.l === d.l && p.e > d.e));
    let k = d.k;
    if (parent && (parent.k === 'class' || parent.k === 'type' || parent.k === 'impl')) { if (k === 'function') k = 'method'; }
    else if (d.classOnly) { if (d.e > d.l) stack.push(d); continue; }
    if (k === 'method' && !parent && !d.in) k = 'function';
    const inName = d.in ?? parent?.n;
    if (d.e > d.l) stack.push(d);
    if (k === 'impl') continue;
    const sig = (o[d.l] ?? '').trim().replace(/\s+/g, ' ');
    kept.push({ n: d.n, k: k as Kind, l: d.l + 1, e: d.e + 1, s: sig.length <= SIG ? sig : k === 'constant' || k === 'variable' ? '' : sig.slice(0, SIG - 3) + '...', ...(inName && inName !== d.n ? { in: inName } : {}) });
  }

  // The names mentioned on each line.
  const ids: Record<string, number[]> = {}, on: Record<string, string[]> = {};
  const W = /[A-Za-z_$][\w$]*/g;
  for (let l = 0; l < s.length; l++) {
    const line = s[l]; if (!line.trim()) continue;
    W.lastIndex = 0; let m: RegExpExecArray | null;
    while ((m = W.exec(line))) {
      const w = m[0];
      if (w.length < 2 || KEYWORDS.has(w) || w[0] === '$') continue;
      const list = Object.hasOwn(ids, w) ? ids[w] : (ids[w] = []);
      const again = list[list.length - 1] === l + 1;
      if (again || list.length < MAX_LINES_PER_NAME) {
        if (!again) list.push(l + 1);
        const before = line.slice(Math.max(0, m.index - 90), m.index);
        if (/(?:\.|->|::)\s*$/.test(before) && !/\.\.\.$/.test(before)) {
          const who = /\bnew\s+(?:\w+\.)*([A-Z]\w*)\([^()]*\)\s*\.\s*$/.exec(before) ?? /([A-Za-z_$][\w$]*)\s*(?:[?!]?\.|->|::)\s*$/.exec(before), at = `${l + 1}:${who?.[1] ?? '?'}`, l2 = Object.hasOwn(on, w) ? on[w] : (on[w] = []);
          if (!l2.includes(at)) l2.push(at);
        }
      }
    }
  }
  return { defs: kept, imps: c.imps.slice(0, 500), ids, ...(Object.keys(on).length ? { on } : {}), ty: typesIn(stripped, lang), ...(c.main ? { main: true } : {}) };
}

// ---------- imports: which workspace file each one leads to

const JS_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.d.ts', '.vue', '.svelte'];

export function resolveImports(map: CodeMap) {
  const paths = Object.keys(map.files);
  const has = new Set(paths);
  const byBase = new Map<string, string[]>();
  for (const p of paths) { const b = p.slice(p.lastIndexOf('/') + 1).toLowerCase(); (byBase.get(b) ?? byBase.set(b, []).get(b)!).push(p); }
  const dirs = new Set<string>(); for (const p of paths) { const d = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''; dirs.add(d); }
  const suffix = (tail: string): string | undefined => {
    const t = tail.replace(/^\/+/, ''); if (has.has(t)) return t;
    const list = byBase.get(t.slice(t.lastIndexOf('/') + 1).toLowerCase()) ?? [];
    return list.filter(p => p.toLowerCase().endsWith('/' + t.toLowerCase())).sort((a, b) => a.length - b.length)[0];
  };
  const dirSuffix = (tail: string): string | undefined => {
    if (dirs.has(tail)) return tail + '/';
    let best: string | undefined; for (const d of dirs) if (d.endsWith('/' + tail) && (!best || d.length < best.length)) best = d;
    return best === undefined ? undefined : best + '/';
  };
  const pyMods = new Map<string, string>();
  for (const p of paths) if (map.files[p].lang === 'py') pyMods.set(p.replace(/\.pyi?$/, '').replace(/\/__init__$/, '').split('/').join('.'), p);
  const pyFind = (mod: string): string | undefined => {
    if (pyMods.has(mod)) return pyMods.get(mod);
    let best: string | undefined; for (const [k, v] of pyMods) if (k.endsWith('.' + mod) && (!best || v.length < best.length)) best = v;
    return best;
  };
  const rustRoot = (f: string): string => {
    let d = path.posix.dirname(f);
    while (true) { if (has.has(d === '.' ? 'lib.rs' : `${d}/lib.rs`) || has.has(d === '.' ? 'main.rs' : `${d}/main.rs`)) return d === '.' ? '' : d; const up = path.posix.dirname(d); if (up === d) return ''; d = up; }
  };
  const join = (...a: string[]) => path.posix.normalize(path.posix.join(...a)).replace(/^\.\//, '').replace(/^\.$/, '');

  for (const [f, rec] of Object.entries(map.files)) {
    const dir = path.posix.dirname(f) === '.' ? '' : path.posix.dirname(f);
    for (const imp of rec.imps) {
      let to: string | undefined; const sp = imp.s;
      try {
        switch (rec.lang) {
          case 'js': case 'ts': case 'html': case 'other': {
            let base: string | null = null;
            if (sp.startsWith('.')) base = join(dir, sp);
            else if (sp.startsWith('@/') || sp.startsWith('~/')) base = 'src/' + sp.slice(2);
            if (base === null || base.startsWith('..')) break;
            const tries = [base, ...JS_EXTS.map(e => base + e), ...JS_EXTS.map(e => base + '/index' + e)];
            const m = /\.(m|c)?jsx?$/.exec(base); if (m) for (const e of ['.ts', '.tsx', '.mts', '.cts']) tries.push(base.slice(0, -m[0].length) + e);
            to = tries.find(t => has.has(t));
            if (!to && sp.startsWith('@/')) to = [sp.slice(2), ...JS_EXTS.map(e => sp.slice(2) + e)].find(t => has.has(t));
            break;
          }
          case 'py': {
            const dots = /^\.*/.exec(sp)![0].length; const rest = sp.slice(dots);
            if (dots) {
              let d = dir.split('/').filter(Boolean); d = d.slice(0, Math.max(0, d.length - (dots - 1)));
              const prefix = d.join('.');
              const mk = (m: string) => [prefix, m].filter(Boolean).join('.');
              for (const x of imp.x ?? []) { to = pyMods.get(mk(rest ? `${rest}.${x}` : x)); if (to) break; }
              to ??= pyMods.get(mk(rest));
            } else {
              for (const x of imp.x ?? []) { to = pyFind(`${rest}.${x}`); if (to) break; }
              to ??= pyFind(rest);
            }
            break;
          }
          case 'go': {
            if (map.goModule && (sp === map.goModule || sp.startsWith(map.goModule + '/'))) { const d = sp.slice(map.goModule.length).replace(/^\//, ''); if (dirs.has(d)) to = d + '/'; }
            else to = dirSuffix(sp);
            break;
          }
          case 'rust': {
            if (sp.startsWith('mod:')) {
              const name = sp.slice(4); const stem = path.posix.basename(f, '.rs');
              const base = ['main', 'lib', 'mod'].includes(stem) ? dir : join(dir, stem);
              to = [join(base, name + '.rs'), join(base, name, 'mod.rs')].find(t => has.has(t));
            } else if (sp.startsWith('use:')) {
              const segs = sp.slice(4).split('::').filter(Boolean);
              let root: string | null = null;
              if (segs[0] === 'crate') { root = rustRoot(f); segs.shift(); }
              else if (segs[0] === 'super') { root = path.posix.dirname(dir) === '.' ? '' : path.posix.dirname(dir); segs.shift(); }
              else if (segs[0] === 'self') { root = dir; segs.shift(); }
              if (root === null) break;
              for (let k = segs.length; k > 0 && !to; k--) { const p = join(root, ...segs.slice(0, k)); to = [p + '.rs', p + '/mod.rs'].find(t => has.has(t)); }
            }
            break;
          }
          case 'java': {
            const segs = sp.split('.');
            if (segs[segs.length - 1] === '*') to = dirSuffix(segs.slice(0, -1).join('/'));
            else for (let k = segs.length; k > 1 && !to; k--) to = suffix(segs.slice(0, k).join('/') + '.java');
            break;
          }
          case 'c': case 'cpp': {
            if (sp.startsWith('<')) { to = suffix(sp.slice(1)); break; }
            const local = join(dir, sp); to = has.has(local) ? local : suffix(sp);
            break;
          }
          case 'php': {
            if (sp.startsWith('ns:')) { const segs = sp.slice(3).split('\\').filter(Boolean); to = suffix(segs.slice(-2).join('/') + '.php') ?? suffix(segs.slice(-1).join('/') + '.php'); }
            else { const local = join(dir, sp.replace(/^\/+/, '')); to = has.has(local) ? local : suffix(sp); }
            break;
          }
          case 'ruby': {
            if (sp.startsWith('rel:')) { const p = join(dir, sp.slice(4)); to = [p, p + '.rb'].find(t => has.has(t)); }
            else to = suffix(sp.endsWith('.rb') ? sp : sp + '.rb');
            break;
          }
        }
      } catch { to = undefined; }
      if (to && to !== f) imp.to = to; else delete imp.to;
    }
  }
}

// ---------- building and keeping the maps

const tick = () => new Promise<void>(r => setImmediate(r));
export type MapEvent = { workspaceId: string; state: 'building' | 'ready' | 'failed'; files?: number; names?: number };

export class CodeMaps {
  private d: { workspaces: Workspaces; root: string; onEvent?: (e: MapEvent) => void };
  private cache = new Map<string, CodeMap>();
  private running = new Map<string, Promise<CodeMap>>();
  private stopper = new AbortController();
  constructor(d: { workspaces: Workspaces; root: string; onEvent?: (e: MapEvent) => void }) { this.d = d; }

  get dir() { return path.join(this.d.root, 'codemap'); }
  private file(id: string) { if (!/^[\w-]{1,64}$/.test(id)) throw new Error('That workspace does not exist.'); return path.join(this.dir, `${id}.json`); }
  building(id: string) { return this.running.has(id); }
  get stopped() { return this.stopper.signal.aborted; }
  buildingCount() { return this.running.size; }

  /** Takes away the maps of workspaces the owner has removed. */
  prune() {
    const ids = new Set(this.d.workspaces.all().map(w => w.id));
    let names: string[] = []; try { names = fs.readdirSync(this.dir); } catch { return; }
    for (const n of names) {
      const id = n.replace(/\.json$/, '').replace(/\.\d+\.tmp$/, '');
      if (n.endsWith('.tmp') || (n.endsWith('.json') && !ids.has(id))) { try { fs.rmSync(path.join(this.dir, n), { force: true }); } catch { /* tried again next time */ } this.cache.delete(id); }
    }
    for (const id of [...this.cache.keys()]) if (!ids.has(id)) this.cache.delete(id);
  }

  /** Other files lie there now: what was known of them does not count any more. */
  async forget(id: string) { await this.running.get(id)?.catch(() => null); this.cache.delete(id); fs.rmSync(this.file(id), { force: true }); }

  /** The map as last saved, without looking at the files again. */
  peek(id: string): CodeMap | null {
    const c = this.cache.get(id); if (c) return c;
    try {
      const m = JSON.parse(fs.readFileSync(this.file(id), 'utf8')) as CodeMap;
      if (m?.v !== MAP_VERSION || m.workspaceId !== id || typeof m.files !== 'object') return null;
      this.cache.set(id, m); return m;
    } catch { return null; }
  }

  /** The map, brought up to date first when it was last checked more than about ten seconds ago. */
  async get(w: Workspace, o: { signal?: AbortSignal; force?: boolean } = {}): Promise<CodeMap> {
    const now = this.peek(w.id);
    if (!o.force && now && Date.now() - now.checkedAt < FRESH_MS && !this.running.has(w.id)) return now;
    let job = this.running.get(w.id);
    if (job && o.force) { await job.catch(() => null); job = undefined; }
    if (!job) {
      job = this.build(w, !!o.force).finally(() => this.running.delete(w.id));
      this.running.set(w.id, job);
    }
    if (!o.signal) return job;
    const signal = o.signal;
    if (signal.aborted) throw new Error('Stopped.');
    return new Promise<CodeMap>((resolve, reject) => {
      const onAbort = () => reject(new Error('Stopped.'));
      signal.addEventListener('abort', onAbort, { once: true });
      job!.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
  }

  private async build(w: Workspace, force: boolean): Promise<CodeMap> {
    const started = Date.now();
    this.prune();
    const prev = force ? null : this.peek(w.id);
    if (force) { this.cache.delete(w.id); try { fs.rmSync(this.file(w.id), { force: true }); } catch { /* replaced below */ } }
    const loud = !prev;
    if (loud) this.d.onEvent?.({ workspaceId: w.id, state: 'building' });
    try {
      const files: Record<string, FileRec> = {};
      let seen = 0, large = 0, generated = 0, changed = !prev, capped = false; const skipped: string[] = [];
      const stack: [string, number][] = [['', 0]];
      const root = w.path;
      const own = fs.realpathSync.native(this.d.root).toLowerCase();
      walk: while (stack.length) {
        const [rel, depth] = stack.pop()!;
        let list: fs.Dirent[];
        try { list = fs.readdirSync(rel ? path.join(root, rel) : root, { withFileTypes: true }); } catch { continue; }
        list.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
        for (const e of list) {
          const r = rel ? `${rel}/${e.name}` : e.name;
          if (e.isSymbolicLink()) continue;                 // links (and Windows junctions) can lead out of the workspace
          if (e.isDirectory()) {
            if (e.name.toLowerCase() === path.basename(own) && fs.realpathSync.native(path.join(root, r)).toLowerCase() === own) continue;      // Atlas's own data, in a very wide workspace
            // A Python environment is known by its pyvenv.cfg file, whatever the folder is called.
            const out = skipDir(e.name) || fs.existsSync(path.join(root, r, 'pyvenv.cfg'));
            if (out) { if (!rel && !e.name.startsWith('.')) skipped.push(e.name + '/'); } else if (depth < MAX_DEPTH) stack.push([r, depth + 1]);
            continue;
          }
          if (!e.isFile()) continue;
          const lang = langOf(e.name);
          if (!lang || Workspaces.describe(e.name, 0).sensitive || /\.(min|bundle)\.[cm]?js$/i.test(e.name)) continue;
          if (seen >= MAX_FILES) { capped = true; break walk; }
          seen++;
          if (seen % SLICE === 0) { await tick(); if (this.stopper.signal.aborted) throw new Error('Stopped.'); }
          let st: fs.Stats; try { st = fs.statSync(path.join(root, r)); } catch { continue; }
          if (st.size > MAX_FILE_BYTES) { large++; continue; }
          const old = prev?.files[r];
          if (old && old.size === st.size && old.mt === st.mtimeMs && old.lang === lang) { files[r] = old; continue; }
          let buf: Buffer; try { buf = fs.readFileSync(path.join(root, r)); } catch { continue; }
          if (buf.subarray(0, 8000).includes(0)) continue;
          const text = buf.toString('utf8');
          let nl = 0; for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) nl++;
          if (text.length > 20_000 && text.length / (nl + 1) > 1000) { generated++; continue; }       // one enormous line: made by a tool
          files[r] = { lang, size: st.size, mt: st.mtimeMs, ...extract(text, lang) };
          changed = true;
        }
      }
      if (prev && !changed) for (const k of Object.keys(prev.files)) if (!files[k]) { changed = true; break; }
      if (prev && !changed && (prev.capped !== capped)) changed = true;
      // Only mentions of names defined somewhere in the workspace are kept, which keeps the map small. So when a new
      // name appears, files that were not read again are checked for it, and read again only if they mention it.
      const names = defNames(files);
      if (prev && changed) {
        const had = defNames(prev.files);
        const fresh = [...names].filter(x => !had.has(x));
        let k = 0;
        if (fresh.length) for (const [r, rec] of Object.entries(files)) {
          if (rec !== prev.files[r]) continue;
          if (++k % SLICE === 0) { await tick(); if (this.stopper.signal.aborted) throw new Error('Stopped.'); }
          let text: string; try { text = fs.readFileSync(path.join(root, r), 'utf8'); } catch { continue; }
          if (fresh.some(x => text.includes(x))) files[r] = { ...rec, ...extract(text, rec.lang) };
        }
      }
      for (const [r, rec] of Object.entries(files)) {
        if (Object.keys(rec.ids).every(x => names.has(x))) continue;
        const ids: Record<string, number[]> = {};
        for (const [x, ls] of Object.entries(rec.ids)) if (names.has(x)) ids[x] = ls;
        const only = <T>(o: Record<string, T> | undefined, ok: (k: string, v: T) => boolean) => Object.fromEntries(Object.entries(o ?? {}).filter(([k, v]) => ok(k, v)));
        files[r] = { ...rec, ids, on: only(rec.on, k => names.has(k)), ty: only(rec.ty, (_k, v) => names.has(v)) };
      }
      const notes: string[] = [];
      if (capped) notes.push(`Only the first ${MAX_FILES.toLocaleString('en-US')} code files were mapped. The rest were left out.`);
      if (large) notes.push(`${large} ${large === 1 ? 'file is' : 'files are'} over ${MAX_FILE_BYTES / 1024} KB and ${large === 1 ? 'was' : 'were'} left out.`);
      if (generated) notes.push(`${generated} ${generated === 1 ? 'file looks' : 'files look'} made by a tool (very long lines) and ${generated === 1 ? 'was' : 'were'} left out.`);
      if (!changed && prev) {
        // Nothing changed: the same map (and its quick lookups) stays in use. Only the time of the check moves on.
        prev.checkedAt = Date.now(); prev.notes = notes; prev.skipped = skipped.sort();
        this.cache.set(w.id, prev);
        return prev;
      }
      let goModule: string | undefined;
      if (Object.values(files).some(f => f.lang === 'go')) { try { goModule = /^module\s+(\S+)/m.exec(fs.readFileSync(path.join(root, 'go.mod'), 'utf8').slice(0, 4000))?.[1]; } catch { /* no go.mod */ } }
      const map: CodeMap = { v: MAP_VERSION, workspaceId: w.id, updatedAt: Date.now(), checkedAt: Date.now(), builtMs: Date.now() - started, files, notes, capped, skipped: skipped.sort(), ...(goModule ? { goModule } : {}) };
      resolveImports(map);
      if (this.stopper.signal.aborted) throw new Error('Stopped.');
      // The workspace may have been removed while this was being built.
      if (this.d.workspaces.guest?.id === w.id) this.cache.set(w.id, map);
      else if (this.d.workspaces.list().some(x => x.id === w.id)) {
        fs.mkdirSync(this.dir, { recursive: true });
        writeFileAtomic(this.file(w.id), JSON.stringify(map));
        this.cache.set(w.id, map);
      }
      this.d.onEvent?.({ workspaceId: w.id, state: 'ready', files: Object.keys(files).length, names: countNames(map) });
      return map;
    } catch (e) {
      if (loud) this.d.onEvent?.({ workspaceId: w.id, state: 'failed' });
      throw e;
    }
  }

  async stop() {
    this.stopper.abort();
    await Promise.allSettled([...this.running.values()]);
  }
}

const defNames = (files: Record<string, FileRec>) => { const s = new Set<string>(); for (const f of Object.values(files)) for (const d of f.defs) s.add(d.n); return s; };
export const countNames = (m: CodeMap) => { let n = 0; for (const f of Object.values(m.files)) n += f.defs.length; return n; };
export function languages(m: CodeMap): Record<string, number> {
  const r: Record<string, number> = {};
  for (const f of Object.values(m.files)) { const n = LANG_NAMES[f.lang] ?? f.lang; r[n] = (r[n] ?? 0) + 1; }
  return r;
}

// ---------- asking the map

type Hit = { f: string; d: Def };
type Use = { f: string; l: number; inside: Def | null };

/** Quick lookups over one map, made once per version of the map. */
class View {
  m: CodeMap;
  byName = new Map<string, Hit[]>();
  byLower = new Map<string, string[]>();
  importers = new Map<string, { f: string; l: number }[]>();
  private sorted = new Map<string, Def[]>();
  constructor(m: CodeMap) {
    this.m = m;
    for (const [f, r] of Object.entries(m.files)) {
      for (const d of r.defs) {
        const list = this.byName.get(d.n); if (list) list.push({ f, d }); else { this.byName.set(d.n, [{ f, d }]); const lo = d.n.toLowerCase(); (this.byLower.get(lo) ?? this.byLower.set(lo, []).get(lo)!).push(d.n); }
      }
      for (const i of r.imps) if (i.to) (this.importers.get(i.to) ?? this.importers.set(i.to, []).get(i.to)!).push({ f, l: i.l });
    }
  }
  /** Files that import this file (directly, or through its folder for Go and Java). */
  importersOf(f: string): { f: string; l: number }[] {
    const dir = f.includes('/') ? f.slice(0, f.lastIndexOf('/') + 1) : '/';
    const all = [...(this.importers.get(f) ?? []), ...(this.importers.get(dir) ?? [])];
    const seen = new Set<string>(); return all.filter(x => x.f !== f && !seen.has(x.f) && seen.add(x.f));
  }
  /** The innermost definition a line is in. */
  inside(f: string, line: number): Def | null {
    let defs = this.sorted.get(f);
    if (!defs) { defs = this.m.files[f].defs.filter(d => d.e > d.l || d.k === 'function' || d.k === 'method').sort((a, b) => a.l - b.l); this.sorted.set(f, defs); }
    let best: Def | null = null;
    for (const d of defs) { if (d.l > line) break; if (d.e >= line && (!best || d.l >= best.l)) best = d; }
    return best;
  }
  /** Every line where this name is mentioned, other than where it is defined. */
  uses(name: string): Use[] {
    const out: Use[] = [];
    for (const [f, r] of Object.entries(this.m.files)) {
      const lines = Object.hasOwn(r.ids, name) ? r.ids[name] : undefined; if (!lines) continue;
      const defLines = new Set(r.defs.filter(d => d.n === name).map(d => d.l));
      for (const l of lines) if (!defLines.has(l)) out.push({ f, l, inside: this.inside(f, l) });
    }
    return out;
  }
  /** The files a file can mean when it says this name: those it imports, and what they pass on ("export * from"). */
  private reach(f: string, name: string): Set<string> {
    const out = new Set<string>(), seen = new Set([f]); let at = [f];
    for (let hop = 0; hop < 4 && at.length; hop++) {
      const next: string[] = [];
      for (const x of at) for (const i of this.m.files[x]?.imps ?? []) {
        if (!i.to || (hop && !i.x?.some(n => n[0] === '*' || n === name)) || seen.has(i.to)) continue;
        seen.add(i.to);
        const there = i.to.endsWith('/') ? (this.byName.get(name) ?? []).filter(h => h.f.slice(0, h.f.lastIndexOf('/') + 1) === i.to).map(h => h.f) : this.m.files[i.to]?.defs.some(d => d.n === name) ? [i.to] : [];
        if (there.length) for (const t of there) out.add(t); else if (!i.to.endsWith('/')) next.push(i.to);
      }
      at = next;
    }
    return out;
  }
  /**
   * Which of the things with this name a line means. sure: only one can be meant, and there is a reason for it; otherwise all that
   * may be meant. By what stands before the dot, the class around the line, the file itself, and what the file imports.
   */
  who(f: string, line: number, name: string): { hits: Hit[]; sure: boolean } {
    const all = this.byName.get(name) ?? []; if (all.length < 2) return { hits: all, sure: true };
    const r = this.m.files[f], on = Object.hasOwn(r.on ?? {}, name) ? r.on![name].filter(x => x.startsWith(`${line}:`)).map(x => x.slice(x.indexOf(':') + 1)) : [];
    if (on.length < 2) return this.one(f, line, name, all, on[0]);
    const each = on.map(o => this.one(f, line, name, all, o)); return { hits: [...new Set(each.flatMap(e => e.hits))], sure: each.every(e => e.sure) };
  }
  private one(f: string, line: number, name: string, all: Hit[], on?: string): { hits: Hit[]; sure: boolean } {
    const r = this.m.files[f];
    const pick = (l: Hit[]) => (l.length === 1 ? { hits: l, sure: true } : l.length ? { hits: l, sure: false } : null);
    const here = (l: Hit[]) => { const own = l.filter(h => h.f === f); if (own.length) return own; const far = this.reach(f, name), got = l.filter(h => far.has(h.f)); return got.length ? got : l; };
    let around: string | undefined; for (const d of r.defs) if ((d.k === 'class' || d.k === 'type' || d.in) && d.l <= line && d.e >= line) around = d.k === 'class' || d.k === 'type' ? d.n : d.in;
    if (on !== undefined) {
      const type = Object.hasOwn(r.ty ?? {}, on) ? r.ty![on] : this.byName.get(on)?.some(h => h.d.k === 'class' || h.d.k === 'type' || h.d.k === 'module') ? on : undefined;
      if (/^(?:this|self|cls|Self|\$this)$/.test(on)) { const p = pick(here(all.filter(h => h.d.in && h.d.in === around))); if (p) return p; }
      else if (type) { const p = pick(here(all.filter(h => h.d.in === type))); if (p) return p; }
      const lent = r.imps.filter(i => i.to && i.x?.includes('*' + on)); if (lent.length) { const p = pick(all.filter(h => !h.d.in && lent.some(i => i.to === h.f || (i.to!.endsWith('/') && h.f.startsWith(i.to!))))); if (p) return p; }
      const alike = pick(here(all.filter(h => h.d.in?.toLowerCase() === on.toLowerCase()))); if (alike) return alike;
      return { hits: all, sure: false };
    }
    const top = all.filter(h => !h.d.in), own = pick(top.filter(h => h.f === f)); if (own) return own;
    const inside = around && !['js', 'ts', 'html', 'py', 'rust', 'go'].includes(r.lang) ? pick(here(all.filter(h => h.d.in === around))) : null; if (inside) return inside;
    const far = this.reach(f, name), seen = pick(top.filter(h => far.has(h.f))); if (seen) return seen;
    if (r.lang === 'go') { const dir = f.slice(0, f.lastIndexOf('/') + 1), p = pick(top.filter(h => h.f.slice(0, h.f.lastIndexOf('/') + 1) === dir)); if (p) return p; }
    return { hits: top.length ? top : all, sure: false };
  }
  /** The uses of one definition. Those that may as well mean another one are marked. */
  usesOf(h: Hit): (Use & { maybe?: boolean })[] {
    return this.uses(h.d.n).flatMap(u => { const w = this.who(u.f, u.l, h.d.n); return w.hits.some(x => x.d === h.d) ? [{ ...u, ...(w.sure ? {} : { maybe: true }) }] : []; });
  }
  /** Names asked for: exact first, then the same whatever the capitals, then names that contain it. */
  match(q: string): { names: string[]; how: 'exact' | 'capitals' | 'partial' | 'none' } {
    if (this.byName.has(q)) return { names: [q], how: 'exact' };
    const lo = q.toLowerCase();
    const ci = this.byLower.get(lo); if (ci?.length) return { names: ci, how: 'capitals' };
    const part = [...this.byName.keys()].filter(n => n.toLowerCase().includes(lo))
      .sort((a, b) => Number(!a.toLowerCase().startsWith(lo)) - Number(!b.toLowerCase().startsWith(lo)) || a.length - b.length || a.localeCompare(b));
    return part.length ? { names: part, how: 'partial' } : { names: [], how: 'none' };
  }
  /** Files asked for by path, end of path or file name. */
  files(q: string): string[] {
    const t = q.replace(/\\/g, '/').replace(/^\.?\/+/, '').toLowerCase();
    if (!t) return [];
    const all = Object.keys(this.m.files);
    const exact = all.filter(p => p.toLowerCase() === t); if (exact.length) return exact;
    const tail = all.filter(p => p.toLowerCase().endsWith('/' + t)); if (tail.length) return tail.sort();
    if (!t.includes('/')) { const stem = all.filter(p => { const b = p.slice(p.lastIndexOf('/') + 1).toLowerCase(); return b.slice(0, b.lastIndexOf('.')) === t; }); if (stem.length) return stem.sort(); }
    return [];
  }
}
const views = new WeakMap<CodeMap, View>();
export const viewOf = (m: CodeMap) => { let v = views.get(m); if (!v) { v = new View(m); views.set(m, v); } return v; };

/** Builds an answer that stays under a size, and says honestly what was left out. */
class Answer {
  private lines: string[] = []; private used = 0; private max: number; full = false;
  constructor(max: number) { this.max = max; }
  add(s: string): boolean { if (this.full || this.used + s.length + 1 > this.max) { this.full = true; return false; } this.lines.push(s); this.used += s.length + 1; return true; }
  text() { return this.lines.join('\n'); }
}
export const MAX_ANSWER = 3000;
const BODY = MAX_ANSWER - 260;
const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const BY_NAME = 'Things with the same name are told apart by classes and imports; where that is not certain, it says so.';
const label = (d: Def | null) => d ? (d.in ? `${d.in}.${d.n}` : d.n) : 'top level';

/** Uses grouped by file and then by the definition they are in, as short lines. Returns how many places did not fit. */
function writeUses(a: Answer, uses: Use[]): number {
  const byFile = new Map<string, Use[]>();
  for (const u of uses) (byFile.get(u.f) ?? byFile.set(u.f, []).get(u.f)!).push(u);
  const files = [...byFile.entries()].sort((x, y) => Number(isTest(x[0])) - Number(isTest(y[0])) || y[1].length - x[1].length || x[0].localeCompare(y[0]));
  let left = uses.length;
  for (const [f, list] of files) {
    const groups = new Map<string, number[]>();
    for (const u of list) { const k = label(u.inside); (groups.get(k) ?? groups.set(k, []).get(k)!).push(u.l); }
    const parts = [...groups.entries()].map(([k, ls]) => `${k === 'top level' ? k : `in ${k}`} (${ls.slice(0, 6).join(', ')}${ls.length > 6 ? `, +${ls.length - 6}` : ''})`);
    let row = `- ${f}: ${parts.join(', ')}`;
    if (row.length > 300) row = row.slice(0, 297) + '...';
    if (!a.add(row)) break;
    left -= list.length;
  }
  return left;
}

export function answerFind(m: CodeMap, wsName: string, q: string): string {
  const v = viewOf(m);
  let name = q.trim().replace(/\(\)$/, '');
  const a = new Answer(BODY); const tail: string[] = [];
  a.add(`Code map of "${wsName}". ${BY_NAME}`);
  // A file asked for by its path or name (src/app.ts, app.ts). "Class.method" is not a file unless such a file exists.
  const files = v.files(name);
  if (files.length && /[/\\]|\.\w{1,5}$/.test(name)) {
    for (const f of files.slice(0, 5)) {
      const r = m.files[f]; const imp = v.importersOf(f);
      a.add(`File ${f} (${LANG_NAMES[r.lang]}): ${plural(r.defs.length, 'name')} defined. Imported by ${imp.length ? `${plural(imp.length, 'file')}: ${imp.slice(0, 8).map(x => x.f).join(', ')}${imp.length > 8 ? ', ...' : ''}` : 'no file in the map'}.`);
    }
    if (files.length > 5) tail.push(`${files.length - 5} more files match; give more of the path.`);
    a.add('Use code_outline with the file to see what is in it.');
    return a.text() + (tail.length ? '\n' + tail.join('\n') : '');
  }
  // Class.method or Class::method
  let owner: string | undefined;
  const dotted = /^([A-Za-z_$][\w$]*)(?:\.|::)([A-Za-z_$][\w$]*)$/.exec(name);
  if (dotted && !v.byName.has(name)) { owner = dotted[1]; name = dotted[2]; }
  const found = v.match(name);
  if (found.how === 'none') {
    a.add(`Nothing called "${name.slice(0, 80)}" is defined in the code files of "${wsName}".${files.length ? '' : ' Try part of the name, or search_files for other text.'}`);
    if (files.length) a.add(`Files with that name: ${files.slice(0, 8).join(', ')}. Use code_outline with one of them.`);
    return a.text();
  }
  if (files.length) tail.push(`There is also a file called that: ${files.slice(0, 5).join(', ')}.`);
  let hits: Hit[] = found.names.flatMap(n => v.byName.get(n) ?? []);
  if (owner) { const narrowed = hits.filter(h => h.d.in?.toLowerCase() === owner!.toLowerCase()); if (narrowed.length) hits = narrowed; }
  const exactish = found.how !== 'partial';
  const shownNames = exactish ? found.names : found.names.slice(0, 1);
  if (found.how === 'capitals') a.add(`No name is exactly "${name}", but this one differs only in capitals.`);
  if (found.how === 'partial') a.add(`No name is exactly "${name}". ${plural(found.names.length, 'name')} contain it${found.names.length > 1 ? `; the closest is "${found.names[0]}"` : ''}.`);
  const defsShown = exactish ? hits : hits.slice(0, 12);
  a.add(exactish ? `Defined in ${plural(defsShown.length, 'place')}:` : 'Definitions of the names that contain it:');
  let defsLeft = defsShown.length;
  for (const h of defsShown.slice(0, 15)) { if (!a.add(`- ${h.f}:${h.d.l} ${h.d.k}${h.d.in ? ` in ${h.d.in}` : ''}${h.d.s ? `: ${h.d.s}` : ''}`)) break; defsLeft--; }
  if (!exactish && found.names.length > 1) { tail.push(`${found.names.length - 1} other names contain "${name}"${found.names.length > 1 ? ` (such as ${found.names.slice(1, 6).join(', ')})` : ''}; ask with the exact name.`); }
  const uses = shownNames.flatMap(n => v.uses(n));
  if (exactish && hits.length > 1 && hits.length <= 12 && uses.length) {
    // Several things with this name: each with its own uses, and then those that nobody can tell apart from the text.
    const open = new Set<string>(), mark = (u: Use) => `${u.f}:${u.l}`; let left = 0;
    for (const h of hits) {
      const mine = v.usesOf(h), sure = mine.filter(u => !u.maybe); for (const u of mine) if (u.maybe) open.add(mark(u));
      a.add(`The one in ${h.f}:${h.d.l}${h.d.in ? ` (${h.d.in})` : ''} is ${sure.length ? `used in ${plural(sure.length, 'place')}:` : 'not used anywhere that is certain.'}`);
      if (sure.length) left += writeUses(a, sure);
    }
    const unclear = uses.filter(u => open.has(mark(u)));
    if (unclear.length) { a.add(`Not certain which one is meant in ${plural(unclear.length, 'place')}:`); left += writeUses(a, unclear); }
    if (left > 0) tail.push(`${plural(left, 'more use')} not shown; ask for one of them, such as Class.name.`);
  } else if (!uses.length) a.add(`"${shownNames[0]}" is not used anywhere else in the mapped files.`);
  else {
    const nFiles = new Set(uses.map(u => u.f)).size;
    a.add(`Used in ${plural(nFiles, 'file')} (${plural(uses.length, 'place')}), with the line numbers and the function each use is in:`);
    const left = writeUses(a, uses);
    if (left > 0) tail.push(`${plural(left, 'more use')} not shown; ask about a narrower name, or use code_outline on one file.`);
  }
  if (defsLeft > 0) tail.unshift(`${plural(defsLeft, 'more definition')} not shown.`);
  if (m.notes.length) tail.push('Note: ' + m.notes.join(' '));
  return a.text() + (tail.length ? '\n' + tail.join('\n') : '');
}

export function answerImpact(m: CodeMap, wsName: string, o: { name?: string; file?: string }): string {
  const v = viewOf(m);
  const a = new Answer(BODY); const tail: string[] = [];
  let targets: Hit[] = []; let targetFiles: string[] = []; let title: string;
  if (o.file && !o.name) {
    const fs1 = v.files(o.file);
    if (!fs1.length) return `The file "${o.file.slice(0, 150)}" is not in the code map of "${wsName}". It may not be code, may be too large, may be private, or may be in a folder that is skipped. Use code_outline without a file to see what is mapped.`;
    if (fs1.length > 1) return `More than one file matches "${o.file.slice(0, 150)}": ${fs1.slice(0, 10).join(', ')}${fs1.length > 10 ? ', ...' : ''}. Give more of the path.`;
    targetFiles = fs1;
    targets = m.files[fs1[0]].defs.filter(d => !d.in).map(d => ({ f: fs1[0], d }));
    title = `What could be affected if the file ${fs1[0]} changes`;
  } else {
    let q = (o.name ?? '').trim().replace(/\(\)$/, ''), part: string | undefined;
    const dotted = /^([A-Za-z_$][\w$]*)(?:\.|::)([A-Za-z_$][\w$]*)$/.exec(q); if (dotted && !v.byName.has(q)) { part = dotted[1]; q = dotted[2]; }
    const found = v.match(q);
    if (found.how === 'none' || found.how === 'partial') {
      return `Nothing called exactly "${q.slice(0, 80)}" is defined in the code of "${wsName}".${found.how === 'partial' ? ` Names that contain it: ${found.names.slice(0, 8).join(', ')}${found.names.length > 8 ? ', ...' : ''}. Ask again with one of them.` : ' Use code_find with part of the name.'}`;
    }
    targets = found.names.flatMap(n => v.byName.get(n) ?? []);
    if (part) { const own = targets.filter(t => t.d.in?.toLowerCase() === part!.toLowerCase()); if (own.length) targets = own; }
    if (o.file) { const fs2 = v.files(o.file), own = targets.filter(t => fs2.includes(t.f)); if (!own.length) return `"${q.slice(0, 80)}" is not defined in ${o.file.slice(0, 150)}. It is defined in: ${targets.slice(0, 8).map(t => `${t.f}:${t.d.l}`).join(', ')}.`; targets = own; }
    if (targets.length > 1) tail.push(`${plural(targets.length, 'thing')} with this name ${targets.length === 1 ? 'is' : 'are'} counted together. For one alone, give its "file" too, or ask for Class.name.`);
    targetFiles = [...new Set(targets.map(t => t.f))];
    title = `What could be affected if "${found.names[0]}" changes`;
  }
  a.add(`${title}, in "${wsName}". ${BY_NAME}`);
  if (o.name) a.add(`Defined in: ${targets.slice(0, 6).map(t => `${t.f}:${t.d.l}`).join(', ')}${targets.length > 6 ? `, and ${targets.length - 6} more` : ''}.`);

  const targetNames = new Set(targets.map(t => t.d.n));
  const key = (f: string, d: Def | null) => `${f}\0${d ? `${d.l}` : 'top'}`;
  // Level one: the code that uses the target directly.
  const level1 = new Map<string, { f: string; d: Def | null; lines: number[]; maybe?: boolean }>();
  for (const t of targets.slice(0, 300)) for (const u of v.usesOf(t)) {
    if (o.file && !o.name && targetFiles.includes(u.f)) continue;                   // a file's own use of its names is not a risk elsewhere
    if (u.inside && targetNames.has(u.inside.n) && targetFiles.includes(u.f)) continue;
    const k = key(u.f, u.inside); const e = level1.get(k); if (e) { if (!e.lines.includes(u.l)) e.lines.push(u.l); e.maybe &&= u.maybe; } else level1.set(k, { f: u.f, d: u.inside, lines: [u.l], maybe: u.maybe });
  }
  // Level two: the code that uses those.
  const allL1 = new Set([...level1.values()].map(x => x.d?.n).filter((n): n is string => !!n && !targetNames.has(n)));
  // A name defined in many places (such as "run" or "get") would pull in half the project by name alone: it is not followed.
  const common = [...allL1].filter(n => (v.byName.get(n)?.length ?? 0) > 3);
  const l1Names = new Set([...allL1].filter(n => !common.includes(n)));
  if (common.length) tail.push(`Not followed further because ${common.length === 1 ? 'its name is' : 'their names are'} defined in many places: ${common.slice(0, 6).join(', ')}${common.length > 6 ? ', ...' : ''}.`);
  const level2 = new Map<string, { f: string; d: Def | null; via: string }>();
  for (const { f, d } of [...level1.values()].filter(x => x.d && l1Names.has(x.d.n)).slice(0, 60)) for (const u of v.usesOf({ f, d: d! })) {
    const n = d!.n;
    const k = key(u.f, u.inside); if (level1.has(k) || level2.has(k)) continue;
    if (u.inside && (targetNames.has(u.inside.n) || u.inside.n === n)) continue;
    level2.set(k, { f: u.f, d: u.inside, via: n });
  }
  const importers = targetFiles.flatMap(f => v.importersOf(f).map(x => x.f));
  // Tests: test files among all of these, and test files that mention the names or import the files.
  const touchedFiles = new Set([...targetFiles, ...[...level1.values()].map(x => x.f)]);
  const tests = new Set<string>();
  for (const x of [...level1.values(), ...level2.values()]) if (isTest(x.f)) tests.add(x.f);
  for (const f of importers) if (isTest(f)) tests.add(f);
  for (const [f, r] of Object.entries(m.files)) {
    if (!isTest(f) || tests.has(f)) continue;
    if (r.imps.some(i => i.to && (touchedFiles.has(i.to) || [...touchedFiles].some(t => i.to!.endsWith('/') && t.startsWith(i.to!))))) tests.add(f);
    else if ([...targetNames, ...l1Names].some(n => Object.hasOwn(r.ids, n))) tests.add(f);
  }

  let left = 0;
  const section = (head: string, rows: string[]) => {
    if (!a.add(head)) { left += rows.length; return; }
    for (let i = 0; i < rows.length; i++) if (!a.add(rows[i])) { left += rows.length - i; return; }
  };
  const group = (list: { f: string; d: Def | null; extra: string }[]) => {
    const byFile = new Map<string, string[]>();
    for (const x of list) (byFile.get(x.f) ?? byFile.set(x.f, []).get(x.f)!).push(`${label(x.d)}${x.extra}`);
    return [...byFile.entries()].sort((p, q) => Number(isTest(p[0])) - Number(isTest(q[0])) || q[1].length - p[1].length || p[0].localeCompare(q[0]))
      .map(([f, items]) => { const row = `- ${f}: ${items.slice(0, 8).join(', ')}${items.length > 8 ? `, +${items.length - 8} more` : ''}`; return row.length > 300 ? row.slice(0, 297) + '...' : row; });
  };
  const l1 = [...level1.values()];
  section(`1. Used directly by ${plural(l1.length, 'piece')} of code in ${plural(new Set(l1.map(x => x.f)).size, 'file')}:`, l1.length ? group(l1.map(x => ({ f: x.f, d: x.d, extra: ` (line${x.lines.length > 1 ? 's' : ''} ${x.lines.slice(0, 3).join(', ')}${x.lines.length > 3 ? ', ...' : ''}${x.maybe ? ', not certain' : ''})` }))) : ['- nothing else uses it']);
  const l2 = [...level2.values()];
  section(`2. Used by those in turn: ${plural(l2.length, 'piece')} of code in ${plural(new Set(l2.map(x => x.f)).size, 'file')}:`, l2.length ? group(l2.map(x => ({ f: x.f, d: x.d, extra: ` (via ${x.via})` }))) : ['- none']);
  const imp = [...new Set(importers)];
  section(`3. Files that import ${targetFiles.length === 1 ? targetFiles[0] : 'the files it is defined in'} (${imp.length}):`, imp.length ? [`- ${imp.join(', ')}`.slice(0, 600)] : ['- none found']);
  const t = [...tests].sort();
  section(`4. Test files that touch any of these (${t.length}):`, t.length ? [`- ${t.join(', ')}`.slice(0, 600)] : ['- none found, so a change here may not be checked by any test']);
  if (left > 0) tail.push(`${plural(left, 'more line')} not shown; ask about a narrower name or one file.`);
  if (m.notes.length) tail.push('Note: ' + m.notes.join(' '));
  return a.text() + (tail.length ? '\n' + tail.join('\n') : '');
}

export function answerOutline(m: CodeMap, wsName: string, file?: string): string {
  const v = viewOf(m);
  const a = new Answer(BODY); const tail: string[] = [];
  if (file) {
    const fs1 = v.files(file);
    if (!fs1.length) return `The file "${file.slice(0, 150)}" is not in the code map of "${wsName}". It may not be code, may be too large, may be private, or may be in a folder that is skipped.`;
    if (fs1.length > 1) return `More than one file matches "${file.slice(0, 150)}": ${fs1.slice(0, 10).join(', ')}${fs1.length > 10 ? ', ...' : ''}. Give more of the path.`;
    const f = fs1[0]; const r = m.files[f];
    a.add(`${f} in "${wsName}" (${LANG_NAMES[r.lang]}): ${plural(r.defs.length, 'name')} defined, in order, with line numbers:`);
    const defs = [...r.defs].sort((x, y) => x.l - y.l);
    let shown = 0;
    for (const d of defs) {
      const deep = d.in ? '  ' : '';
      const sig = d.s.length > 110 ? d.s.slice(0, 107) + '...' : d.s;
      if (!a.add(`${deep}${d.l}: ${d.k} ${d.in ? `${d.in}.` : ''}${d.n}${sig ? `: ${sig}` : ''}`)) break;
      shown++;
    }
    const imps = r.imps.filter(i => i.to).map(i => i.to!); const outside = r.imps.filter(i => !i.to).length;
    const by = v.importersOf(f).map(x => x.f);
    a.add(`Imports ${imps.length ? [...new Set(imps)].slice(0, 12).join(', ') : 'no file in this workspace'}${outside ? ` (and ${plural(outside, 'thing')} from outside it)` : ''}.`);
    a.add(`Imported by ${by.length ? `${plural(by.length, 'file')}: ${by.slice(0, 10).join(', ')}${by.length > 10 ? ', ...' : ''}` : 'no file in the map'}.`);
    if (shown < defs.length) tail.push(`${plural(defs.length - shown, 'more name')} not shown; use read_file with fromLine ${defs[shown].l} to see the rest of the file.`);
    return a.text() + (tail.length ? '\n' + tail.join('\n') : '');
  }
  const files = Object.keys(m.files);
  if (!files.length) return `No code files were found in "${wsName}". The map covers ${Object.values(LANG_NAMES).filter(x => x !== 'Other code').join(', ')} and some other languages.${m.notes.length ? ' ' + m.notes.join(' ') : ''}`;
  a.add(`Code map of "${wsName}": ${plural(files.length, 'code file')}, ${plural(countNames(m), 'name')} defined.`);
  const langs = Object.entries(languages(m)).sort((x, y) => y[1] - x[1]);
  a.add(`Languages: ${langs.map(([k, n]) => `${k} ${n}`).join(', ')}.`);
  // Top folders.
  const tops = new Map<string, { n: number; names: number; subs: Map<string, number> }>();
  for (const f of files) {
    const parts = f.split('/'); const top = parts.length > 1 ? parts[0] + '/' : '(top folder)';
    const t = tops.get(top) ?? tops.set(top, { n: 0, names: 0, subs: new Map() }).get(top)!;
    t.n++; t.names += m.files[f].defs.length;
    if (parts.length > 2) t.subs.set(parts[1] + '/', (t.subs.get(parts[1] + '/') ?? 0) + 1);
  }
  a.add('Main folders:');
  for (const [k, t] of [...tops.entries()].sort((x, y) => y[1].n - x[1].n).slice(0, 12)) {
    const subs = [...t.subs.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([s, n]) => `${s} ${n}`);
    const tests = files.filter(f => (k === '(top folder)' ? !f.includes('/') : f.startsWith(k)) && isTest(f)).length;
    a.add(`- ${k}: ${plural(t.n, 'file')}, ${plural(t.names, 'name')}${tests ? `, ${tests} test` : ''}${subs.length ? `; most in ${subs.join(', ')}` : ''}`);
  }
  // Most-used names (by mentions in other places).
  const counts: { n: string; files: number; where: string }[] = [];
  // Languages where one file sees another without an import this map can follow.
  const shared = new Set(['go', 'cs', 'java', 'c', 'cpp', 'php', 'ruby', 'other']);
  for (const [n, hits] of v.byName) {
    // Only names defined once at the top of a file, and not just a copy of something imported.
    if (n.length < 3 || hits.length > 1 || hits[0].d.in || hits[0].d.k === 'variable' || /\b(require|import)\s*\(/.test(hits[0].d.s)) continue;
    const home = hits[0].f; const lang = m.files[home].lang;
    // A mention counts only in a file that can see the definition: its own file, or one that imports it.
    const near = new Set(v.importersOf(home).map(x => x.f)); near.add(home);
    let files = 0;
    for (const [f, r] of Object.entries(m.files)) if (Object.hasOwn(r.ids, n) && (near.has(f) || (shared.has(lang) && r.lang === lang)) && (f !== home || r.ids[n].some(l => l !== hits[0].d.l))) files++;
    if (files >= 2) counts.push({ n, files, where: `${home}:${hits[0].d.l}` });
  }
  counts.sort((x, y) => y.files - x.files || x.n.localeCompare(y.n));
  a.add('Most-used names (used in the most files):');
  for (const c of counts.slice(0, 10)) a.add(`- ${c.n}: ${plural(c.files, 'file')}, defined at ${c.where}`);
  // Likely starting points.
  const entry = files.filter(f => !isTest(f) && (m.files[f].main || /^(main|index|app|server|cli|program|__main__|manage|start|run)\.\w+$/i.test(f.slice(f.lastIndexOf('/') + 1))))
    .map(f => ({ f, by: v.importersOf(f).length, depth: f.split('/').length }))
    .filter(x => m.files[x.f].main || x.by === 0)          // a file other files import is not where things start
    .sort((x, y) => Number(!!m.files[y.f].main) - Number(!!m.files[x.f].main) || x.by - y.by || x.depth - y.depth).slice(0, 6);
  if (m.skipped?.length) a.add(`Folders left out as build output, packages or Python environments: ${m.skipped.slice(0, 12).join(', ')}${m.skipped.length > 12 ? ', ...' : ''}.`);
  a.add(`Likely starting points: ${entry.length ? entry.map(e => e.f).join(', ') : 'none found by the usual names'}.`);
  if (a.full) tail.push('Some of the overview did not fit; use code_outline with a file for detail.');
  if (m.notes.length) tail.push('Note: ' + m.notes.join(' '));
  return a.text() + (tail.length ? '\n' + tail.join('\n') : '');
}
