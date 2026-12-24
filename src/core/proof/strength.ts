// Atlas Proof: how much an exam notices, found out without a model.
//
// After work has passed, Atlas makes small deliberate faults in copies of it (a + becomes a -, a number is one off, a button does
// nothing) and marks each copy with the same exam. An exam that lets most of them through would have let such mistakes of a model
// through too. It is a rough measure and never says anything against the work: some of these faults change nothing anybody could see.
//
// Where a fault may go is found by a small reader of HTML and JavaScript. It does not have to understand everything: what it is not sure
// of it leaves alone, and a copy that does not even parse is thrown away. The work is only read here, never run: that is for the test room.
import crypto from 'node:crypto';
import vm from 'node:vm';
import { STRENGTH, type Check, type Marker, type Name, type Strength, type Work } from './types.ts';

const BUDGET_MS = 120_000, COPY_MS = 15_000, LONGEST = 200_000;      // LONGEST: letters. More than a model writes, and it is read on the thread that answers the screen

// ---------- reading JavaScript

/** name: anything a program calls its own. word: a word of the language. text: a string, or the plain part of a template. */
type Token = { k: 'name' | 'word' | 'number' | 'text' | 'regex' | 'sign'; s: string; at: number; end: number };
const WORDS = new Set('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof let new return super switch this throw try typeof var void while with yield await true false null of'.split(' '));
const VALUES = new Set(['this', 'super', 'true', 'false', 'null']);      // words that stand for a value: a / after them divides
const SIGNS = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**'];
const NAME = /[\p{ID_Start}$_#][\p{ID_Continue}$\u200c\u200d]*/uy, NUMBER = /0[xXbBoO][\da-fA-F_]+n?|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?n?/y, SPACE = /[\s\ufeff]+/y;
const isValue = (t: Token | undefined) => !!t && (t.k === 'word' ? VALUES.has(t.s) : t.k !== 'sign' || t.s === ')' || t.s === ']' || t.s === '}');

/** The pieces of a program, up to the first place where it is not clear how to read on. pair: the other bracket. inside: the bracket around it, or -1. */
export function tokens(code: string): { list: Token[]; pair: number[]; inside: number[] } {
  const list: Token[] = [], pair: number[] = [], inside: number[] = [], open: number[] = [];
  let i = 0;
  const add = (k: Token['k'], end: number) => {
    const s = code.slice(i, end), n = list.length;
    list.push({ k, s, at: i, end }); pair.push(-1); inside.push(open.at(-1) ?? -1); i = end;
    if (k !== 'sign') return true;
    if (s === '(' || s === '[' || s === '{' || s === '${') open.push(n);
    else if (s === ')' || s === ']' || s === '}') {
      const o = open.pop(); if (o === undefined || { '(': ')', '[': ']', '{': '}', '${': '}' }[list[o].s] !== s) return false;
      pair[o] = n; pair[n] = o; inside[n] = inside[o];
    }
    return true;
  };
  const match = (r: RegExp) => { r.lastIndex = i; return r.test(code) ? r.lastIndex : 0; };
  // The plain part of a template, up to its end or to the next ${, whose content is code like any other.
  const template = (from: number): boolean => {
    let j = from; while (j < code.length && code[j] !== '`' && !(code[j] === '$' && code[j + 1] === '{')) j += code[j] === '\\' ? 2 : 1;
    if (j >= code.length) return false;
    if (code[j] === '`') return add('text', j + 1);
    return add('text', j) && add('sign', j + 2);
  };
  while (i < code.length) {
    const space = match(SPACE); if (space) { i = space; continue; }
    const c = code[i], next = code[i + 1], last = list.at(-1);
    if (c === '/' && next === '/') { while (i < code.length && !/[\n\r\u2028\u2029]/.test(code[i])) i++; continue; }
    if (c === '/' && next === '*') { const e = code.indexOf('*/', i + 2); if (e < 0) break; i = e + 2; continue; }
    if (c === '<' && code.startsWith('<!--', i)) break;                                   // an old way to write a comment
    if (c === '"' || c === "'") {
      let j = i + 1; while (j < code.length && code[j] !== c && code[j] !== '\n') j += code[j] === '\\' ? 2 : 1;
      if (code[j] !== c) break;
      add('text', j + 1); continue;
    }
    if (c === '`') { if (!template(i + 1)) break; continue; }
    if (c === '}' && open.length && list[open.at(-1)!].s === '${') { add('sign', i + 1); if (!template(i)) break; continue; }
    const number = match(NUMBER); if (number) { add('number', number); continue; }
    const name = match(NAME); if (name) { add(WORDS.has(code.slice(i, name)) && last?.s !== '.' && last?.s !== '?.' ? 'word' : 'name', name); continue; }
    if (c === '/') {
      if (last?.s === '}' && last.k === 'sign') break;                                    // after a block it begins a pattern, after an object it divides
      const head = last?.s === ')' && last.k === 'sign' ? list[pair[list.length - 1] - 1] : undefined;
      if (!isValue(last) && last?.s !== '++' && last?.s !== '--' || head?.k === 'word' && /^(if|while|for|with)$/.test(head.s)) {
        let j = i + 1, set = false; while (j < code.length && code[j] !== '\n' && (set || code[j] !== '/')) { if (code[j] === '\\') j++; else if (code[j] === '[') set = true; else if (code[j] === ']') set = false; j++; }
        if (code[j] !== '/') break;
        j++; while (/[a-z]/.test(code[j] ?? '')) j++;
        add('regex', j); continue;
      }
    }
    if (!'(){}[];,<>+-*/%&|^!~?:=.'.includes(c)) break;
    if (!add('sign', i + (SIGNS.find(s => code.startsWith(s, i))?.length ?? 1))) break;
  }
  return { list, pair, inside };
}

// ---------- reading a page

/** The programs in a page, and what its parts do when they are used (onclick="..."). */
export function programs(work: Work): { scripts: { at: number; end: number }[]; handlers: { at: number; end: number }[] } {
  const s = work.content, scripts: { at: number; end: number }[] = [], handlers: typeof scripts = [];
  if (work.kind === 'functions') return { scripts: [{ at: 0, end: s.length }], handlers };
  const tag = /<([a-zA-Z][^\s/>]*)/y, attr = /[\s/]*([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/y, end = /[\s/]*>/y;
  for (let i = s.indexOf('<'); i >= 0; i = s.indexOf('<', i)) {
    if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i + 4); if (e < 0) break; i = e + 3; continue; }
    tag.lastIndex = i; const t = tag.exec(s); if (!t) { i++; continue; }
    const name = t[1].toLowerCase(), found: typeof scripts = []; let src = false, type = '', m;
    for (i = attr.lastIndex = tag.lastIndex; (m = attr.exec(s)); i = attr.lastIndex) {
      const a = m[1].toLowerCase(), v = m[2] ?? '', bare = v.replace(/^["']|["']$/g, '').trim();
      if (a === 'src') src = true; else if (a === 'type') type = bare.toLowerCase(); else if (/^on[a-z]+$/.test(a) && bare) found.push({ at: attr.lastIndex - v.length, end: attr.lastIndex });
    }
    end.lastIndex = i; if (!end.test(s)) break;                                           // a tag that is written in a way this does not know
    i = end.lastIndex; handlers.push(...found);
    if (!/^(script|style|textarea|title|xmp|iframe|noembed|noframes)$/.test(name)) continue;
    const close = new RegExp(`</${name}[\\s/>]`, 'gi'); close.lastIndex = i; const c = close.exec(s); if (!c) break;
    if (name === 'script' && !src && /^(|module|(text|application)\/javascript)$/.test(type) && !s.slice(i, c.index).includes('<!--')) scripts.push({ at: i, end: c.index });
    i = c.index;
  }
  return { scripts, handlers };
}

// ---------- the faults

export const FAULTS = {
  sum: 'a sum works the other way', edge: 'a limit is one step off', turned: 'a condition is turned round', both: '"and" became "or", or the other way',
  number: 'a number is one off', gone: 'one step is left out', dead: 'something that should react does nothing',
} as const;
export type Fault = { kind: keyof typeof FAULTS; at: number; end: number; to: string; script?: { at: number; end: number } };
const SWAPS: Record<string, [Fault['kind'], string]> = {
  '+': ['sum', '-'], '-': ['sum', '+'], '*': ['sum', '/'], '/': ['sum', '*'], '%': ['sum', '*'], '+=': ['sum', '-='], '-=': ['sum', '+='], '*=': ['sum', '/='], '++': ['sum', '--'], '--': ['sum', '++'],
  '<': ['edge', '<='], '<=': ['edge', '<'], '>': ['edge', '>='], '>=': ['edge', '>'], '===': ['turned', '!=='], '!==': ['turned', '==='], '==': ['turned', '!='], '!=': ['turned', '=='], '&&': ['both', '||'], '||': ['both', '&&'],
};
const STEP = 200;                                                                         // letters. Leaving out more than that is no small fault

function faultsOf(code: string): Omit<Fault, 'script'>[] {
  const out: Omit<Fault, 'script'>[] = [], { list, pair, inside } = tokens(code);
  const sign = (n: number, s: string) => list[n]?.k === 'sign' && list[n].s === s, word = (n: number, w: RegExp) => list[n]?.k === 'word' && w.test(list[n].s);
  const headOf = (n: number, w: RegExp) => sign(n, ')') && word(pair[n] - 1, w);          // the ) of an if ( ... )
  const step = (n: number) => sign(n, '++') || sign(n, '--');
  const newLine = (n: number) => (isValue(list[n - 1]) || step(n - 1)) && !!list[n] && (list[n].k !== 'sign' || step(n)) && !word(n, /^(in|instanceof|of)$/) && /[\n\r]/.test(code.slice(list[n - 1].end, list[n].at));   // a line that ends without a ;
  const block = (n: number) => sign(n, '{') && (n === 0 || sign(n - 1, ')') || sign(n - 1, '=>') || word(n - 1, /^(else|try|do|finally|catch)$/));
  /** The place after the statement that begins at n, or -1 when it is long or not clear. */
  const endOf = (n: number): number => {
    for (let j = n; j < list.length && list[j].at - list[n].at <= STEP; j++) {
      if (sign(j, ';') || sign(j, '}') || (j > n && newLine(j))) return list[j - 1].end - list[n].at <= STEP ? j : -1;
      if (sign(j, '(') || sign(j, '[') || sign(j, '{') || sign(j, '${')) { if (pair[j] < 0) return -1; j = pair[j]; }
      if (j === list.length - 1 && list[j].end === code.trimEnd().length) return j + 1;
    }
    return -1;
  };
  for (let n = 0; n < list.length; n++) {
    const t = list[n], swap = t.k === 'sign' ? SWAPS[t.s] : undefined, around = [list[n - 1], list[n + 1]];
    // Turning the counting of a loop round only makes it run for ever: that is noticed by anybody and says nothing about the exam.
    const loop = sign(inside[n], '(') && word(inside[n] - 1, /^for$/);
    if (swap && (step(n) ? !loop : isValue(list[n - 1])) && !(loop && /=$/.test(t.s) && swap[0] === 'sum') && !(/^\+=?$/.test(t.s) && around.some(a => a?.k === 'text'))) out.push({ kind: swap[0], at: t.at, end: t.end, to: swap[1] });   // + next to words puts them together: that is no sum
    if (t.k === 'number' && /^(\d{1,9}|\d{0,9}\.\d{1,6})$/.test(t.s) && !/^0\d/.test(t.s)) out.push({ kind: 'number', at: t.at, end: t.end, to: (Number(t.s) + 1).toFixed(t.s.split('.')[1]?.length ?? 0) });
    if (word(n, /^if$/) && sign(n + 1, '(') && pair[n + 1] > 0) { const a = list[n + 1], b = list[pair[n + 1]]; out.push({ kind: 'turned', at: a.at, end: b.end, to: `(!${code.slice(a.at, b.end)})` }); }
    const starts = (n === 0 || sign(n - 1, ';') || sign(n - 1, '}') || block(n - 1) || (newLine(n) && !headOf(n - 1, /^(if|while|for|with)$/))) && (inside[n] < 0 || sign(inside[n], '{'));
    if (starts && (t.k === 'name' ? !sign(n + 1, ':') && !word(n + 1, /^function$/) : word(n, /^(this|return|await|break|continue|delete)$/))) { const e = endOf(n); if (e > n) out.push({ kind: 'gone', at: t.at, end: list[e - 1].end, to: '' }); }
    if (t.k === 'name' && t.s === 'addEventListener' && sign(n + 1, '(') && list[n + 2]?.k === 'text' && sign(n + 3, ',') && pair[n + 1] > n + 4) {
      let e = n + 4; while (e < pair[n + 1] && !sign(e, ',')) e = pair[e] > e ? pair[e] + 1 : e + 1;
      out.push({ kind: 'dead', at: list[n + 4].at, end: list[e - 1].end, to: '() => {}' });
    }
    if (t.k === 'name' && /^on[a-z]+$/.test(t.s) && sign(n - 1, '.') && sign(n + 1, '=') && !word(n + 2, /^null$/)) {
      let e = n + 2; while (e < list.length && !sign(e, ';') && !sign(e, '}') && !sign(e, ',') && !sign(e, ')') && !(e > n + 2 && newLine(e))) e = pair[e] > e ? pair[e] + 1 : e + 1;
      if (e > n + 2 && e < list.length) out.push({ kind: 'dead', at: list[n + 2].at, end: list[e - 1].end, to: '() => {}' });
    }
  }
  return out;
}

const parses = (code: string) => { try { new vm.Script(code); return true; } catch { return false; } };      // reads it, and runs nothing
/** Every place where a small fault can be made. */
export function faultsIn(work: Work): Fault[] {
  if (work.content.length > LONGEST) return [];
  const { scripts, handlers } = programs(work), s = work.content;
  return [...scripts.filter(p => parses(s.slice(p.at, p.end))).flatMap(p => faultsOf(s.slice(p.at, p.end)).map(f => ({ ...f, at: f.at + p.at, end: f.end + p.at, script: p }))),
    ...handlers.map(h => ({ kind: 'dead' as const, ...h, to: '""' }))];
}
/** The work with this one fault in it, or nothing when that does not parse or changes nothing. */
export function withFault(work: Work, f: Fault): Work | null {
  const s = work.content, content = s.slice(0, f.at) + f.to + s.slice(f.end);
  if (content === s || (f.script && !parses(s.slice(f.script.at, f.at) + f.to + s.slice(f.end, f.script.end)))) return null;
  return { kind: work.kind, content };
}

/** Always the same numbers for the same seed, so that a measurement can be repeated. */
function dice(seed: string): (below: number) => number {
  let a = crypto.createHash('sha256').update(seed).digest().readUInt32LE(0);
  return below => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor(((t ^ (t >>> 14)) >>> 0) / 2 ** 32 * below); };
}
/** Up to `most` broken copies, taking turns between the kinds of fault: otherwise nearly all would be numbers. */
export function brokenCopies(work: Work, seed: string, most: number = STRENGTH.most): { fault: Fault; work: Work }[] {
  const roll = dice(seed), all = faultsIn(work), out: { fault: Fault; work: Work }[] = [], had = new Set<string>();
  const mix = <T>(l: T[]) => { for (let i = l.length - 1; i > 0; i--) { const j = roll(i + 1); [l[i], l[j]] = [l[j], l[i]]; } return l; };
  let piles = mix((Object.keys(FAULTS) as Fault['kind'][]).map(k => mix(all.filter(f => f.kind === k))));
  for (let left = most * 5; out.length < most && left > 0 && (piles = piles.filter(p => p.length)).length;) for (const p of piles) {
    if (out.length >= most || left-- <= 0) break;
    const fault = p.pop(), w = fault && withFault(work, fault);
    if (w && !had.has(w.content)) { had.add(w.content); out.push({ fault: fault!, work: w }); }
  }
  return mix(out);                                                                        // when the time runs out, what was tried is still a fair mixture
}

// ---------- trying them

/**
 * How many small faults the exam notices, or null when that cannot be said: too few places for a fault, too little time, or the work does
 * not pass a second time. Throws when it is stopped or the test room fails. onCopy: hears of each copy; noticed is undefined when it was not finished in time and does not count.
 */
export async function measure(o: { work: Work; names: Name[]; checks: Check[]; marker: Marker; seed: string; signal?: AbortSignal; budgetMs?: number; onCopy?: (c: { fault: Fault; work: Work; noticed?: boolean; ms: number }) => void }): Promise<Strength | null> {
  const end = Date.now() + (o.budgetMs ?? BUDGET_MS), copies = brokenCopies(o.work, o.seed);
  if (copies.length < STRENGTH.fewest) return null;
  /** Whether it passes everything, or undefined when it took longer than it may. */
  const passes = async (work: Work, ms: number): Promise<boolean | undefined> => {
    const late = new AbortController(), t = setTimeout(() => late.abort(new Error('too slow')), ms), signal = o.signal ? AbortSignal.any([o.signal, late.signal]) : late.signal;
    try {
      const r = await o.marker.mark({ work, names: o.names, checks: o.checks, firstFail: true }, signal);
      return r.basics.length > 0 && r.basics.every(m => m.ok) && o.checks.every(c => r.checks.find(m => m.id === c.id)?.ok);
    } catch (e) { o.signal?.throwIfAborted(); if (late.signal.aborted) return undefined; throw e; } finally { clearTimeout(t); }
  };
  o.signal?.throwIfAborted();
  // The work itself once more: work that passes only sometimes would make the exam look sharper than it is. It also shows how long a whole exam takes.
  let from = Date.now();
  if (await passes(o.work, end - from) !== true) return null;
  const whole = Date.now() - from, limit = Math.max(COPY_MS, whole * 2 + 5000);
  let made = 0, noticed = 0;
  for (const c of copies) {
    from = Date.now();
    // Not begun when a copy that passes could not be finished: only quick ones would be counted then, and those are the noticed ones.
    if (end - from < Math.max(50, whole * 1.5)) break;
    const ok = await passes(c.work, Math.min(limit, end - from));
    if (ok !== undefined) { made++; if (!ok) noticed++; }
    o.onCopy?.({ ...c, ...(ok === undefined ? {} : { noticed: !ok }), ms: Date.now() - from });
  }
  return made < STRENGTH.fewest ? null : { made, noticed };
}
