// What searching in a workspace needs besides walking through the folders (workspace.ts does that, and decides which files count):
//   - which files are meant by something like "src/**/*.js";
//   - looking for a pattern (a regular expression) without the risk that it never ends. A badly made pattern can keep a
//     program busy for years, and nothing inside that program can interrupt it, not even one that runs it in a thread. So it
//     runs in a program of its own, which is ended when it takes too long. That program is only handed text: it opens no files.
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';

// ---------- which files

export type Glob = { test(path: string): boolean; enter(dir: string): boolean; named: Set<string> };
const MOST_FORMS = 64;            // what "{a,b}" may be written out to

/** Do the parts of p, where a star stands for any number of parts, fit all of s? It goes back to the last star only, so it is always quick. */
function fits<T>(p: ArrayLike<T>, s: ArrayLike<T>, star: T, same: (a: T, b: T) => boolean): boolean {
  let i = 0, j = 0, back = -1, from = 0;
  while (j < s.length) {
    if (i < p.length && p[i] === star) { back = i++; from = j; }
    else if (i < p.length && same(p[i], s[j])) { i++; j++; }
    else if (back >= 0) { i = back + 1; j = ++from; }
    else return false;
  }
  while (i < p.length && p[i] === star) i++;
  return i === p.length;
}
const nameFits = (p: string, s: string) => fits(p, s, '*', (a, b) => a === '?' || a === b);

/**
 * "*.js" is any file with such a name, "src/*.js" only those directly in src, "src/**" everything below it, "*.{js,ts}" and
 * "*.js, *.ts" are either. A folder or file by its plain name works too. Capitals do not matter. Square brackets stand for
 * themselves, because names such as [id].tsx are common.
 */
export function globOf(text: string): Glob {
  if (!text.trim() || text.length > 200) throw new Error('Say which files in up to 200 characters, for example "src/**/*.js".');
  let forms = [text.toLowerCase().replace(/\\/g, '/')];
  for (let m; (m = forms.map(f => /\{([^{}]*,[^{}]*)\}/.exec(f)).find(Boolean));) {
    const hit = m; forms = forms.flatMap(f => (f.includes(hit[0]) ? hit[1].split(',').map(x => f.replace(hit[0], () => x.trim())) : [f]));
    if (forms.length > MOST_FORMS) throw new Error('That names too many kinds of files at once. Use something simpler, for example "src/**/*.js".');
  }
  const globs = [...new Set(forms.flatMap(f => f.split(',')).map(f => f.trim()).filter(Boolean))].map(f => {
    const whole = f.replace(/\/+$/, ''), parts = whole.split('/').filter(x => x && x !== '.');
    if (parts.includes('..')) throw new Error('"files" cannot lead outside the workspace.');
    const p = parts.flatMap(x => (/^\*\*+./.test(x) && /[^*]/.test(x) ? ['**', x.replace(/^\*+/, '*')] : [/^\*\*+$/.test(x) ? '**' : x]));
    const lead = whole.includes('/') ? p.slice(0, p.findIndex(x => /[*?]/.test(x)) < 0 ? p.length : p.findIndex(x => /[*?]/.test(x))) : [];
    if (!whole.includes('/')) p.unshift('**');                  // only a name: wherever it is
    if (!/[*?]/.test(p[p.length - 1])) p.push('**');            // a plain name may be a folder: then everything in it
    return { p, lead };
  });
  return {
    test: path => { const s = path.toLowerCase().split('/'); return globs.some(g => fits(g.p, s, '**', nameFits)); },
    // Folders that cannot hold any of them are not walked through at all.
    enter: dir => { const s = dir.toLowerCase().split('/'); return globs.some(g => g.lead.every((x, i) => i >= s.length || x === s[i])); },
    named: new Set(globs.flatMap(g => g.p)),
  };
}

// ---------- patterns

/** Where the matches are: the line (from 0) and the place in that line, and how many lines match in all. */
export type Found = { at: [number, number][]; total: number };
export const NONE: Found = { at: [], total: 0 };
export const linesOf = (text: string) => text.split(/\r?\n/);
/** Which lines match, at most `most` of them. where: the place in the line, or -1. */
export function linesWith(text: string, where: (line: string) => number, most: number): Found {
  const at: [number, number][] = []; let total = 0;
  linesOf(text).forEach((l, i) => { const x = where(l); if (x >= 0 && ++total <= most) at.push([i, x]); });
  return { at, total };
}

const BATCH_MS = 2000, START_MS = 10_000;
// The other program. Plain JavaScript in a text, so that it starts the same way in the window of Atlas as without it.
const PROGRAM = `
const say = m => process.send(m), bad = e => say({ bad: String(e && e.message) });
process.on('disconnect', () => process.exit());
let re, most;
process.on('message', m => { try {
  if (m.source !== undefined) { most = m.most; re = new RegExp(m.source, m.flags); re.test(''); return say({ ready: true }); }
  for (const f of m) {
    const name = re.test(f.name), at = []; let total = 0;
    if (f.text !== undefined) f.text.split(/\\r?\\n/).forEach((l, i) => { const x = re.exec(l); if (x && ++total <= most) at.push([i, x.index]); });
    say({ name, at, total });
  }
} catch (e) { bad(e); } });`;
/** Those that run now. They end with Atlas, also in the middle of their work. */
const running = new Set<ChildProcess>();
process.on('exit', () => { for (const p of running) p.kill('SIGKILL'); });

export type Asked = { name: string; text?: string };
/** A pattern, ready to be tried on texts. Always call stop() at the end. */
export class Pattern {
  private other: ChildProcess; private signal?: AbortSignal;
  private constructor(other: ChildProcess, signal?: AbortSignal) {
    this.other = other; this.signal = signal; running.add(other);
    other.on('error', () => running.delete(other)); other.on('exit', () => running.delete(other));
  }

  static async start(source: string, o: { matchCase?: boolean; most: number; signal?: AbortSignal }): Promise<Pattern> {
    // "(?i)" in front is how other languages say that capitals do not matter.
    const own = /^\(\?([ims]+)\)/.exec(source), flags = !o.matchCase || own?.[1].includes('i') ? 'i' : '';
    // It gets nothing of what Atlas knows: only what Windows needs to start a program at all.
    const env = { ELECTRON_RUN_AS_NODE: '1', NODE_NO_WARNINGS: '1', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
    const p = new Pattern(spawn(process.execPath, ['--max-old-space-size=256', '-e', PROGRAM], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env, cwd: path.dirname(process.execPath), windowsHide: true }), o.signal);
    p.tell({ source: own ? source.slice(own[0].length) : source, flags, most: o.most });
    try { if ((await p.hear(1, START_MS)).slow) throw new Error('The search could not be started. Try again.'); return p; }
    catch (e) { p.stop(); throw e; }
  }
  /** Tries the pattern on some files. slow: it took too long and was ended, and `found` holds only the files it got through. */
  look(files: Asked[]): Promise<{ found: (Found & { name: boolean })[]; slow: boolean }> { const all = this.hear(files.length, BATCH_MS); this.tell(files); return all; }
  stop() { this.other.kill('SIGKILL'); }
  private tell(m: object) { if (this.other.connected) this.other.send(m, () => { /* it is gone: hear() notices */ }); }

  /** Waits for n answers of the other program, but no longer than ms. */
  private hear(n: number, ms: number): Promise<{ found: any[]; slow: boolean }> {
    return new Promise((resolve, reject) => {
      const found: any[] = [], w = this.other;
      const end = (done: () => void) => { clearTimeout(timer); w.off('message', heard); w.off('exit', gone); w.off('error', gone); this.signal?.removeEventListener('abort', halt); done(); };
      const heard = (m: any) => {
        // The reason comes after the pattern itself, which the model knows already.
        if (m.bad !== undefined) return end(() => reject(new Error(`That pattern cannot be read (${String(m.bad).replace(/^[\s\S]*\/[a-z]*: /, '').slice(0, 100)}). Put a backslash before signs such as ( [ { that are meant as they are, or leave out "pattern" to look for exactly this text.`)));
        found.push(m); if (found.length >= n) end(() => resolve({ found, slow: false }));
      };
      const gone = () => end(() => resolve({ found, slow: true }));        // it ran out of memory, or was ended
      const halt = () => { this.stop(); end(() => reject(new Error('Stopped.'))); };
      // A moment more at the end: when Atlas itself was busy, the answers may be here and only not read yet.
      let timer = setTimeout(() => { timer = setTimeout(() => { this.stop(); gone(); }, 50); }, ms);
      w.on('message', heard); w.on('exit', gone); w.on('error', gone); this.signal?.addEventListener('abort', halt);
      if (this.signal?.aborted) halt(); else if (w.exitCode !== null || w.signalCode !== null) gone();
    });
  }
}
