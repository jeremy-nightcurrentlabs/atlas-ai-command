// Atlas Proof: plans, exams and the words the models are given. Pure: nothing here asks a model or opens a file.
//
// Everything a model writes is read leniently (a small model wraps its JSON in talk, forgets a comma, runs out of room)
// and then rebuilt from the known fields only, inside the limits. What does not fit is dropped, never guessed at.
import crypto from 'node:crypto';
import { LIMITS, NAME, type Check, type Exam, type Kind, type Marked, type Name, type Plan, type Step, type Work } from './types.ts';

// ---------- fingerprints

/** JSON with the keys in order, so the same content always gives the same text. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(x => canonical(x === undefined ? null : x)).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).filter(k => (v as any)[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canonical((v as any)[k])).join(',') + '}';
  return JSON.stringify(v) ?? 'null';
}
export const print = (v: unknown): string => crypto.createHash('sha256').update(canonical(v)).digest('hex');

// ---------- reading what a model wrote

/** Without the hidden thinking some models write into their answer. An opening mark without an end: all of it was thinking. */
export function noThinking(text: string): string {
  // Mark by mark and never back again: an answer can hold a hundred thousand opening marks.
  const marks = [...text.matchAll(/<(\/?)think(?:ing)?>/gi)], out: string[] = []; let from = 0, open = -1;
  for (const m of marks) if (!m[1]) { if (open < 0) open = m.index; } else if (open >= 0) { out.push(text.slice(from, open)); from = m.index + m[0].length; open = -1; }
  const s = out.join('') + text.slice(from);
  const end = s.search(/<\/think(?:ing)?>/i);                         // the opening mark is often left out
  return (end >= 0 ? s.slice(end).replace(/^<\/think(?:ing)?>/i, '') : s.replace(/^\s*<think(?:ing)?>[\s\S]*$/i, '')).trim();
}

const CUT = Symbol('cut');
/**
 * One value from s[from] on, forgiving: comments, single quotes, names without quotes, missing or extra commas, line breaks inside
 * words, and an end that never came (then what was complete is kept). Throws when it makes no sense.
 */
function loose(s: string, from: number): unknown {
  let i = from;
  const gap = () => { for (;;) { while (i < s.length && /[\s,]/.test(s[i])) i++; if (s.startsWith('//', i)) { while (i < s.length && s[i] !== '\n') i++; } else if (s.startsWith('/*', i)) { const e = s.indexOf('*/', i); i = e < 0 ? s.length : e + 2; } else return; } };
  const words = (): string | typeof CUT => {
    const q = s[i++]; let out = '';
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === q) { i++; return out; }
      if (c !== '\\') { out += c; continue; }
      const n = s[++i];
      if (n === 'u' && /^[0-9a-f]{4}$/i.test(s.slice(i + 1, i + 5))) { out += String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16)); i += 4; }
      else out += ({ n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' } as Record<string, string>)[n] ?? n ?? '';
    }
    return CUT;
  };
  const value = (depth: number): unknown => {
    if (depth > 20) throw new Error('too deep');
    gap();
    if (i >= s.length) return CUT;
    const c = s[i];
    if (c === '"' || c === "'") return words();
    if (c === '[') {
      i++; const out: unknown[] = [];
      for (;;) { gap(); if (i >= s.length) return out; if (s[i] === ']') { i++; return out; } const v = value(depth + 1); if (v === CUT) return out; out.push(v); }
    }
    if (c === '{') {
      i++; const out: Record<string, unknown> = {};
      for (;;) {
        gap(); if (i >= s.length) return depth > 1 ? CUT : out;      // half an object inside a list is not kept
        if (s[i] === '}') { i++; return out; }
        let key: string | typeof CUT;
        if (s[i] === '"' || s[i] === "'") key = words(); else { const m = /^[\w$-]+/.exec(s.slice(i, i + 60)); if (!m) throw new Error('not a name'); key = m[0]; i += key.length; }
        gap(); if (key === CUT || i >= s.length) return depth > 1 ? CUT : out;
        if (s[i] !== ':') throw new Error('no value');
        i++;
        const v = value(depth + 1);
        if (v === CUT) return depth > 1 ? CUT : out;
        if (key !== '__proto__') out[key] = v;
      }
    }
    const m = /^[^\s,\]}:]+/.exec(s.slice(i, i + 60)); if (!m) throw new Error('not a value');
    i += m[0].length;
    const w = m[0], l = w.toLowerCase();
    if (l === 'true') return true; if (l === 'false') return false; if (l === 'null' || l === 'none' || l === 'undefined') return null;
    if (w !== '' && Number.isFinite(Number(w))) return Number(w);
    throw new Error('not a value');
  };
  const v = value(0);
  if (v === CUT) throw new Error('nothing');
  return v;
}
/** The first thing in the answer that looks like what was asked for. */
function find(text: string, want: (v: any) => unknown): any {
  const s = noThinking(String(text)).slice(0, 200_000);
  for (let i = 0, tries = 0; tries < 60; tries++) {
    const at = s.slice(i).search(/[{[]/); if (at < 0) return undefined;
    i += at;
    try { const v = loose(s, i); if (want(v)) return v; } catch { /* not here */ }
    i++;
  }
  return undefined;
}

// ---------- rebuilding from the known fields

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** One line of words without control characters, cut to the limit. */
export const line = (v: unknown, max: number = LIMITS.text): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').toWellFormed().replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).toWellFormed().trim();
/** One name, also when only its capitals differ and no other name fits. */
const nameIn = (n: string, names: Iterable<string>): string | undefined => { const l = [...names]; if (l.includes(n)) return n; const near = l.filter(x => x.toLowerCase() === n.toLowerCase()); return near.length === 1 ? near[0] : undefined; };
const whole = (v: unknown, lo: number, hi: number): number | undefined => { const n = typeof v === 'string' && v.trim() ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) && Math.round(n) >= lo && Math.round(n) <= hi ? Math.round(n) : undefined; };
const nameOf = (v: unknown): string => (typeof v === 'string' ? v.trim().replace(/^#/, '').replace(/\(\)$/, '') : '');

const KINDS_OF: Record<string, Name['is']> = {
  button: 'button', btn: 'button', link: 'button', field: 'field', input: 'field', textarea: 'field', textbox: 'field', number: 'field', slider: 'field', range: 'field', choice: 'choice', select: 'choice', dropdown: 'choice',
  output: 'output', display: 'output', text: 'output', label: 'output', span: 'output', status: 'output', result: 'output', area: 'area', list: 'area', canvas: 'area', div: 'area', table: 'area', board: 'area', function: 'function', func: 'function', method: 'function',
};
const RESERVED = /^(?:await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|function|if|import|in|instanceof|let|new|null|return|static|super|switch|this|throw|true|try|typeof|var|void|while|with|yield|eval|arguments|window|document|constructor|prototype)$/;
/** On a page a name is only a label: a button may well be called new or delete. */
const NO_LABEL = /^(?:window|document|constructor|prototype)$/;

/** A plan with nothing in it but what a plan may hold. Throws in words the planner (or the owner) can act on. */
export function cleanPlan(v: unknown): Plan {
  const p = isObj(v) && isObj(v.plan) ? v.plan : v;
  if (!isObj(p)) throw new Error('There is no plan in it.');
  const kind: Kind = /^func/i.test(String(p.kind ?? '')) ? 'functions' : 'page';
  const done = (Array.isArray(p.done) ? p.done : []).map(x => line(isObj(x) ? x.says ?? x.text : x)).filter(Boolean).slice(0, LIMITS.done);
  if (!done.length) throw new Error('"done" needs at least one sentence.');
  const seen = new Set<string>(), names: Name[] = [];
  for (const x of Array.isArray(p.names) ? p.names : []) {
    if (!isObj(x) || names.length >= LIMITS.names) continue;
    const name = nameOf(x.name ?? x.id), is = kind === 'functions' ? 'function' : KINDS_OF[String(x.is ?? x.type ?? '').toLowerCase()];
    if (!NAME.test(name) || (kind === 'functions' ? RESERVED : NO_LABEL).test(name) || !is || (is === 'function') !== (kind === 'functions') || (is === 'function' && name.includes('-')) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    names.push({ name, is, means: line(x.means ?? x.description) || name });
  }
  if (!names.length) throw new Error(kind === 'functions' ? '"names" needs at least one function, with a name made of letters.' : '"names" needs the parts of the page: the buttons, the fields and the places that show a result, each with a name made of letters.');
  if (kind === 'page' && !names.some(n => n.is === 'output' || n.is === 'area')) throw new Error('"names" needs at least one "output": a place that shows a result, so that somebody can see whether it works.');
  return { title: line(p.title, 80) || 'Untitled', kind, done, names };
}
export function readPlan(text: string): Plan {
  const v = find(text, x => isObj(x) && (Array.isArray(x.names) || Array.isArray(x.done) || isObj(x.plan)));
  if (v === undefined) throw new Error('There is no JSON object with "title", "kind", "done" and "names" in it.');
  return cleanPlan(v);
}

const VALUE_ROOM = 2000;
/** Any JSON value, copied piece by piece. undefined when it is too large or too deep. */
function cleanValue(v: unknown, depth = 0): unknown {
  if (depth > 8) return undefined;
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string') return v.toWellFormed();
  if (Array.isArray(v)) { const out = v.map(x => cleanValue(x, depth + 1)); return out.includes(undefined) ? undefined : out; }
  if (!isObj(v)) return undefined;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v)) { if (k === '__proto__') return undefined; const x = cleanValue(v[k], depth + 1); if (x === undefined) return undefined; out[k] = x; }
  return out;
}
const fits = (v: unknown) => v !== undefined && JSON.stringify(v).length <= VALUE_ROOM;

const KEYS: Record<string, string> = { space: ' ', spacebar: ' ', 'space bar': ' ', 'the space bar': ' ', left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', leftarrow: 'ArrowLeft', rightarrow: 'ArrowRight', uparrow: 'ArrowUp', downarrow: 'ArrowDown', 'left arrow': 'ArrowLeft', 'right arrow': 'ArrowRight', 'up arrow': 'ArrowUp', 'down arrow': 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', enter: 'Enter', escape: 'Escape', tab: 'Tab', backspace: 'Backspace', delete: 'Delete', esc: 'Escape', return: 'Enter', del: 'Delete' };
/** The keys the test room knows, besides single letters. "press Lend" is a button by mistake: no work could ever pass it. */
const KEY = /^(?:[^\s\p{C}]| |Arrow(?:Left|Right|Up|Down)|Escape|Enter|Delete|Tab|Backspace|Home|End|PageUp|PageDown|Insert|Shift|Control|Alt|F(?:[1-9]|1[0-2])|Key[A-Z]|Digit\d)$/u;
const HOW: Record<string, 'equal' | 'more' | 'less'> = { equal: 'equal', equals: 'equal', '=': 'equal', '==': 'equal', '===': 'equal', more: 'more', greater: 'more', '>': 'more', less: 'less', fewer: 'less', '<': 'less' };

/** One step, or why it cannot be used. */
function cleanStep(v: unknown, names: Map<string, Name>, kind: Kind): Step | string {
  if (!isObj(v)) return 'a step is not an object';
  let s = v;
  // Short forms small models like to write: {"click": "start"}, {"press": "Enter"}, {"wait": 500}
  if (s.do === undefined && s.see === undefined && s.call === undefined) {
    if (typeof s.click === 'string') s = { ...s, do: 'click', on: s.click };
    else if (typeof s.press === 'string') s = { ...s, do: 'press', key: s.press };
    else if (typeof s.wait === 'number') s = { ...s, do: 'wait', ms: s.wait };
  }
  const part = (need = true): string | undefined | null => { const n = nameIn(nameOf(s.on), names.keys()); return n ? n : !need && (s.on === undefined || s.on === null || s.on === '') ? undefined : null; };
  const unknown = () => `it uses a part "${line(s.on, 40)}" that is not in the plan`;
  if (kind === 'functions') {
    const f = nameOf(s.call);
    if (s.call === undefined) return 'for functions only "call" steps can be used';
    if (!names.has(f)) return `it calls "${line(f, 40)}", which is not in the plan`;
    if (!('gives' in s)) return 'a "call" step needs "gives"';
    const w = cleanValue(s.with === undefined ? [] : Array.isArray(s.with) ? s.with : [s.with]), g = cleanValue(s.gives);
    return fits(w) && fits(g) ? { call: f, with: w as unknown[], gives: g } : 'a value in a "call" step is too large';
  }
  if (s.call !== undefined) return '"call" cannot be used on a page';
  if (s.do !== undefined) {
    // A number over a limit is no smaller number: the check would mean something else.
    const times = s.times === undefined || s.times === null ? undefined : whole(s.times, 1, LIMITS.times); if (s.times !== undefined && s.times !== null && !times) return `something can be done 1 to ${LIMITS.times} times`;
    switch (s.do) {
      case 'click': {
        const on = part(); if (!on) return unknown();
        const there = (v: unknown) => v !== undefined && v !== null, item = there(s.item) ? whole(s.item, 1, 200) : undefined, says = there(s.says) ? line(s.says, 80) : undefined;
        if (there(s.item) && !item) return 'the things in an area are counted from 1 to 200'; if (there(s.says) && !says) return 'the words on the thing to click are missing';
        if ((item || says) && names.get(on)!.is !== 'area') return `"${on}" is not an area, so there is nothing in it to click`;
        return { do: 'click', on, ...(times && times > 1 ? { times } : {}), ...(item ? { item } : {}), ...(says ? { says } : {}) };
      }
      case 'type': { const on = part(); if (!on) return unknown(); if (names.get(on)!.is !== 'field') return `"${on}" is not a field, so nothing can be typed in it`; if (typeof s.text !== 'string' && typeof s.text !== 'number') return 'a "type" step needs "text"'; const text = String(s.text).toWellFormed(); return text.length > LIMITS.text ? `at most ${LIMITS.text} letters can be typed at once` : { do: 'type', on, text }; }
      case 'choose': { const on = part(); if (!on) return unknown(); const option = line(s.option ?? s.text ?? s.value); return names.get(on)!.is !== 'choice' ? `"${on}" is not a choice` : option ? { do: 'choose', on, option } : 'a "choose" step needs "option"'; }
      case 'press': {
        const raw = typeof s.key === 'string' ? s.key : '', key = raw === ' ' ? ' ' : KEYS[raw.trim().toLowerCase()] ?? raw.trim();
        if (!KEY.test(key)) return `there is no key "${line(raw, 40)}". A key is for example ArrowLeft, Enter or a. To press a button of the page, use click`;
        const holdMs = s.holdMs === undefined || s.holdMs === null ? undefined : whole(s.holdMs, 0, LIMITS.holdMs); if (s.holdMs !== undefined && s.holdMs !== null && holdMs === undefined) return `a key can be held for at most ${LIMITS.holdMs} ms`;
        return { do: 'press', key, ...(times && times > 1 ? { times } : {}), ...(holdMs ? { holdMs } : {}) };
      }
      case 'double': case 'right': { const on = part(); return on ? { do: s.do, on } : unknown(); }
      case 'drag': {
        const on = part(); if (!on) return unknown();
        const far = typeof s.to === 'string' ? /^\s*(\d{1,3}(?:\.\d+)?)\s*%\s*$/.exec(s.to)?.[1] : s.to;
        if (typeof far === 'number' || typeof far === 'string') return Number(far) >= 0 && Number(far) <= 100 ? { do: 'drag', on, to: Math.round(Number(far)) } : 'a part can be dragged to 0% up to 100% of its width';
        const to = nameIn(nameOf(s.to), names.keys()); if (!to) return `it drags to "${line(s.to, 40)}", which is not a part in the plan and not a share like 80%`;
        return to === on ? `it drags "${on}" to itself` : { do: 'drag', on, to };
      }
      case 'reopen': return { do: 'reopen' };
      case 'wait': { const ms = whole(s.ms, 0, LIMITS.waitMs); return ms === undefined ? `a "wait" step needs "ms", at most ${LIMITS.waitMs}` : { do: 'wait', ms }; }
    }
    return `there is no step "${line(String(s.do), 30)}"`;
  }
  const not = s.not === true ? { not: true } : {}, long = s.within === undefined || s.within === null ? undefined : whole(s.within, 100, LIMITS.withinMs);
  if (s.within !== undefined && s.within !== null && (long === undefined || s.see === 'changed' || s.see === 'moved')) return s.see === 'changed' || s.see === 'moved' ? `"within" cannot be used with "${s.see}"` : `a look can wait for at most ${LIMITS.withinMs / 1000} seconds`;
  const within = long ? { within: long } : {};
  switch (s.see) {
    case 'text': { const on = part(false); if (on === null) return unknown(); const has = line(s.has ?? s.text); return has ? { see: 'text', ...(on ? { on } : {}), has, ...not, ...within } : 'a "text" step needs "has"'; }
    case 'empty': { const on = part(); return on ? { see: 'empty', on, ...not, ...within } : unknown(); }
    case 'number': case 'count': {
      const on = part(); if (!on) return unknown();
      const is = HOW[String(s.is ?? 'equal').toLowerCase()], raw = s.than ?? s.equal ?? s.value, than = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;
      return is && typeof than === 'number' && Number.isFinite(than) ? { see: s.see, on, is, than, ...within } : `a "${s.see}" step needs "is" (equal, more or less) and "than" (a number)`;
    }
    case 'changed': { const on = part(); return on ? { see: 'changed', on, ...not } : unknown(); }
    case 'moved': {
      const on = part(), way = s.way === undefined || s.way === null ? undefined : (['left', 'right', 'up', 'down'] as const).find(w => w === s.way); if (!on) return unknown();
      return way || s.way === undefined || s.way === null ? { see: 'moved', on, ...(way ? { way } : {}), ...not } : 'a part can move left, right, up or down';
    }
  }
  return s.see === undefined ? 'a step has neither "do" nor "see"' : `there is nothing called "${line(String(s.see), 30)}" to see`;
}
/** About how long the steps take, at least. Two people's exams can hold any steps, and the test room is there for one at a time. */
const lasts = (s: Step) => ('do' in s ? s.do === 'wait' ? s.ms : s.do === 'press' ? (s.times ?? 1) * ((s.holdMs ?? 0) + 30) : s.do === 'click' ? (s.times ?? 1) * 30 : s.do === 'reopen' ? 1000 : s.do === 'drag' ? 300 : s.do === 'double' ? 100 : 0 : 'see' in s && s.see !== 'changed' && s.see !== 'moved' ? s.within ?? 0 : 0);
const MOST_MS = 60_000;
/** One check, or why it is dropped. A check that never looks at anything proves nothing. */
export function cleanCheck(v: unknown, plan: Plan, id: string): Check | string {
  if (!isObj(v)) return 'it is not an object';
  const says = line(v.says ?? v.name ?? v.description, 200), raw = Array.isArray(v.steps) ? v.steps : [];
  if (!says) return 'it has no "says"';
  if (!raw.length) return 'it has no steps';
  if (raw.length > LIMITS.steps) return `it has more than ${LIMITS.steps} steps`;
  const names = new Map(plan.names.map(n => [n.name, n])), steps: Step[] = [];
  for (const x of raw) { const s = cleanStep(x, names, plan.kind); if (typeof s === 'string') return s; steps.push(s); }
  if (steps.reduce((n, s) => n + lasts(s), 0) > MOST_MS) return `its steps take longer than ${MOST_MS / 1000} seconds`;
  const of = [...new Set((Array.isArray(v.of) ? v.of : []).filter((n): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= plan.done.length))].sort((a, b) => a - b);
  return steps.some(s => 'see' in s || 'call' in s) ? { id, says, steps, ...(of.length ? { of } : {}) } : 'it never looks at anything: it needs a "see" step';
}

// The examiner writes one line for each step. A small model gets such lines right where it breaks JSON, a line that makes no sense
// costs one check and not the whole answer, and an answer that was cut off keeps all but its last check.
const unquote = (v: string) => { const t = v.trim(), m = /^(["'`\u201c])([\s\S]*)(["'`\u201d])$/.exec(t); return m ? m[2] : t; };
/** One complete JSON value and nothing after it. undefined when it is not one: "36.67 or so" is no answer. */
function oneValue(v: string): unknown {
  const t = v.trim().replace(/^`+|`+$/g, '').trim();
  for (const x of [t, t.replace(/[.;]$/, ''), t.replace(/\s#[^#]*$/, '')]) try { return JSON.parse(x); } catch { /* perhaps with single quotes or names without quotes */ }
  if (/\/\/|\/\*|\d,\d{3}(?!\d)/.test(t.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')) || /\bundefined\b/.test(t)) return undefined;
  const quotes = /^'(?:[^'\\]|\\.)*'$/.test(t), nest = /^[[{]/.test(t) && balanced(t) === t.length;
  if (quotes || nest) try { return loose(t, 0); } catch { /* no value */ }
  return undefined;
}
/** Where the bracket that s begins with is closed again, just past it. -1: never. */
function balanced(s: string): number {
  let deep = 0, q = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
    if (c === '"' || (c === "'" && !/\w/.test(s[i - 1] ?? ''))) q = c; else if ('([{'.includes(c)) deep++; else if (')]}'.includes(c) && --deep === 0) return i + 1;
  }
  return -1;
}
/** What a look expects, without its quotes. known: the words of the plan, so "No books yet" counts when the plan says so. undefined: it says more than one thing, or nothing Atlas can be sure of ("not Dune", "(empty)", "2 books"). */
function expected(v: string, known = ''): string | undefined {
  const t = v.trim(), out = unquote(t);
  if (out !== t) return out.includes(t[0]) ? undefined : out;
  if (!t || /["\u201c\u201d`]|^\(.*\)$|\s(?:\/\/|#)|^(?:increased|decreased|unchanged|changed|previous)\b/i.test(t)) return undefined;
  return /^(?:not|no|empty|nothing|blank)\b/i.test(t) && !(/\s/.test(t) && known.includes(t.replace(/\.$/, ''))) ? undefined : t;
}
/** The full stop of the examiner's own sentence is no part of what is shown. Without it the check also passes when it is. */
const ended = (v: string | undefined) => v?.replace(/([\p{L}\d])\.$/u, '$1');
/** A step written as a line, as the loose object cleanStep takes. A string: why not. */
function lineStep(l: string, all: string[], known: string): Record<string, unknown> | string {
  const no = `"${line(l, 80)}" is not one of the steps`; if (l.length > 1000) return no;
  const names = { has: (n: string) => nameIn(n, all) !== undefined };
  // "on the add button" can only mean add, when there is such a part.
  const part = (t: string) => { const u = unquote(t), v = u.replace(/^(?:on )?(?:the )?/i, '').replace(/ button$|\.$/i, ''); return !names.has(nameOf(u)) && names.has(nameOf(unquote(v))) ? unquote(v) : u; };
  const ms = (n: string, unit = '') => Math.round(Number(n) * (/^s/i.test(unit) ? 1000 : 1));
  if (/^(?:(?:close and )?reopen(?: (?:the )?page)?|close the page and open it again)[.:]?$/i.test(l)) return { do: 'reopen' };
  const w = /^(?:(see|count)|wait (?:until|for))\s+(\S.*?)(?:,?\s+(?:within|(?:for |in )?at most|(?:for )?up to)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds|s|sec|seconds?))?[.]?$/i.exec(l);
  if (w && (!w[1] || w[3])) {
    const s = lineStep(w[1] ? `${w[1]} ${w[2]}` : /^(?:see|count)\s/i.test(w[2]) ? w[2] : 'see ' + w[2], all, known); if (typeof s === 'string') return s;
    return { ...s, within: w[3] ? ms(w[3], w[4]) : 15_000 };
  }
  const c2 = /^(double|dbl|right)[\s-]?click\s*:?\s+(.*)$/i.exec(l); if (c2) return { do: /^r/i.test(c2[1]) ? 'right' : 'double', on: part(c2[2]) };
  if (/^(?:reload|refresh)\b/i.test(l)) return `${no}. To open the page again, write: reopen`;
  const m = /^(\w+)\s*:?\s+(.*)$/s.exec(l); if (!m) return no;
  const word = m[1].toLowerCase(), rest = m[2].trim();
  const many = /^(.*?)\s*(?:\bx\s*(\d+)|(\d+)\s*(?:x|times)|\b(twice))$/i.exec(rest), times = many ? Number(many[2] ?? many[3] ?? 2) : undefined, body = many?.[1].trim() || rest;
  const named = (t: string) => /^#?([A-Za-z][\w-]*)\s*(?::|=)\s*([\s\S]*)$/.exec(t);
  switch (word) {
    case 'click': {
      if (names.has(nameOf(unquote(rest)))) return { do: 'click', on: unquote(rest) };
      const whom = part(body); if (names.has(nameOf(whom))) return { do: 'click', on: whom, times };
      // A thing in an area: "item 2 of list", "Delete in list", "Delete in item 2 of list".
      const at = /^(?:(.+?)\s+(?:in|on|of)\s+)?(?:the\s+)?(?:item|thing|line|card)\s*#?(\d{1,3})\s+(?:of|in|on)\s+(?:the\s+)?#?([\w-]+)\.?$/i.exec(body), by = at ? null : /^(.+?)\s+(?:in|on|of)\s+(?:the\s+)?#?([\w-]+)\.?$/i.exec(body), area = at?.[3] ?? by?.[2], says = at?.[1] ?? by?.[1];
      return area && names.has(area) ? { do: 'click', on: area, times, item: at ? Number(at[2]) : undefined, says: says === undefined ? undefined : unquote(says) } : { do: 'click', on: whom, times };
    }
    case 'type': case 'choose': {
      const a = named(rest), b = /^(.*\S)\s+in(?:to)?\s+#?([\w-]+)$/s.exec(rest); if (!a && !b) return no;
      const on = a ? a[1] : b![2], raw = (a ? a[2] : b![1]).trim(), text = unquote(raw);
      if (text === raw && (/\s(?:\/\/|#)\s/.test(raw) || (/^\(.*\)$/.test(raw) && !/^\((?:empty|nothing|blank|leave (?:it )?empty|leave blank)\)$/i.test(raw)))) return no;
      // Two steps on one line would be typed as one text.
      if (text === raw && (/\bthen (?:click|type|press|choose|see|wait)\b/i.test(raw) || [...raw.matchAll(/[,;]\s*#?([A-Za-z][\w-]*)\s*[:=]/g)].some(x => names.has(x[1])))) return `${no}. Write one step on each line`;
      if (word === 'type' && /^(?:<(?:empty|nothing|blank)>|empty|blank)$/i.test(raw)) { if (raw[0] !== '<') return `${no}. To empty a field, write: type NAME: (empty)`; return { do: 'type', on, text: '' }; }
      return word === 'type' ? { do: 'type', on, text: /^\((?:empty|nothing|blank|leave (?:it )?empty|leave blank)\)$/i.test(raw) ? '' : text } : { do: 'choose', on, option: text };
    }
    case 'drag': {
      const d = /^(["'`]?)#?([\w-]+)\1\s+(?:(?:on|in)?to|->|=>)\s+(?:(["'`]?)#?([A-Za-z][\w-]*)\3|(\d{1,3}(?:\.\d+)?)\s*%(?: of (?:its|the) width)?)[.]?$/i.exec(rest);
      if (!d && /\bto\s+\d+$/.test(rest)) return `${no}. A share of the width needs its %, like 80%`;
      return d ? { do: 'drag', on: d[2], to: d[4] ?? Number(d[5]) } : no;
    }
    case 'press': { const h = /^(.*?)\s+(?:hold|for)\s+(\d+(?:\.\d+)?)\s*(ms|milliseconds|s|sec|seconds?)?$/i.exec(body); return { do: 'press', key: unquote(h ? h[1] : body), times, holdMs: h ? ms(h[2], h[3]) : undefined }; }
    case 'wait': { const w = /^(\d+(?:\.\d+)?)\s*(ms|milliseconds|s|sec|seconds?)?$/i.exec(rest); return w ? { do: 'wait', ms: ms(w[1], w[2]) } : no; }
    case 'count': { const c = /^#?([\w-]+)\s*(={1,3}|<|>|\sis\s)\s*(-?\d+)\.?$/.exec(rest); return c ? { see: 'count', on: c[1], is: c[2].trim() === 'is' ? '=' : c[2], than: Number(c[3]) } : no; }
    case 'see': {
      const e = /^#?([\w-]+)\s*(?:={1,3}|\s(?:is|shows|has)\s)?\s*(not\s+)?(?:\(?(?:empty|blank|nothing)\)?|"")[.]?$/i.exec(rest) ?? /^#?([\w-]+)\s*={1,3}$/.exec(rest); if (e && names.has(e[1])) return { see: 'empty', on: e[1], ...(e[2] ? { not: true } : {}) };
      const c = /^#?([\w-]+)\s+(?:(?:has\s+|is\s+)?(not\s+|un)?changed|(did\s+not)\s+change)[.]?$/i.exec(rest); if (c) return { see: 'changed', on: c[1], ...(c[2] || c[3] ? { not: true } : {}) };
      const w = /^#?([\w-]+)\s+(?:(?:has\s+)?(not\s+)?moved|(did\s+not)\s+move)(?:\s+(?:to\s+the\s+)?(left|right|up|down))?[.]?$/i.exec(rest); if (w) return { see: 'moved', on: w[1], way: w[4]?.toLowerCase(), ...(w[2] || w[3] ? { not: true } : {}) };
      const h = /^#?([\w-]+)\s+(not\s+|does\s+not\s+|doesn't\s+)?ha(?:s|ve)\s+(.+)$/is.exec(rest), says = h && (h[2] ? expected(h[3], known) : ended(expected(h[3], known))); if (h && !says) return `${no}. Words that begin with No, Not or Empty need quotes`; if (h) return { see: 'text', ...(h[1].toLowerCase() === 'page' ? {} : { on: h[1] }), has: says, ...(h[2] ? { not: true } : {}) };
      const is = /^#?([\w-]+)\s+is\s+(?!(?:not|visible|shown|hidden|gone|enabled|disabled|there|more|less|greater|at|still|now|about|around|roughly|nearly|almost)\b)(.+)$/is.exec(rest), n = is ? [is[0], is[1], '=', is[2]] : /^#?([\w-]+)\s*(=|<|>)=?\s*(.+)$/s.exec(rest); if (!n || (!is && /[<>]=/.test(rest))) return no;
      const u = ended(expected(n[3], known)), v = u && /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(u) && unquote(n[3]) === n[3].trim() ? u.replace(/,/g, '') : u; if (v && /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:\s?%)?$/.test(v)) return { see: 'number', on: n[1], is: n[2], than: parseFloat(v) };
      return n[2] === '=' && v && (unquote(n[3]) !== n[3].trim() || !/^-?\d/.test(v) || /^\d+(?::\d\d)+$/.test(v)) ? { see: 'text', on: n[1], has: v } : no;
    }
    case 'call': {
      const f = /^([A-Za-z]\w*)\s*(?=\()/.exec(rest); if (!f) return no;
      const from = f[0].length, end = balanced(rest.slice(from)); if (end < 0) return no;
      const given = oneValue('[' + rest.slice(from + 1, from + end - 1) + ']'), g = /^\s*(?:={1,3}|gives|returns|->|=>)\s*(.+)$/s.exec(rest.slice(from + end)), gives = g ? oneValue(g[1]) : undefined;
      return Array.isArray(given) && gives !== undefined ? { call: f[1], with: given, gives } : `"${line(l, 80)}" needs values and one exact answer`;
    }
  }
  return no;
}
/** "FOR 1, 3", also as "For sentences 1-3 and 5." undefined: the line is no such line. */
function sentences(l: string): number[] | undefined {
  if (!/^for\b/i.test(l) || l.length > 200) return;
  const rest = l.slice(3).replace(/\([^()]*\)/g, ' '), nums = rest.match(/\d+/g); if (!nums || nums.some(n => n.length > 2)) return;
  if (rest.replace(/\d+|\b(?:sentences?|numbers?|no|points?|of|the|plan|and|to)\b/gi, '').replace(/[\s,;:.&#+\u2013-]/g, '')) return;
  return [...rest.matchAll(/(\d+)(?:\s*(?:-|\u2013|to)\s*(\d+))?/g)].flatMap(m => (m[2] && Number(m[2]) >= Number(m[1]) ? Array.from({ length: Number(m[2]) - Number(m[1]) + 1 }, (_, i) => Number(m[1]) + i) : [m[1], ...(m[2] ? [m[2]] : [])].map(Number)));
}
/** The checks in an answer made of lines, as loose objects, with what was wrong in their lines. */
function lineChecks(text: string, plan: Plan): { says: string; steps: unknown[]; of: number[]; no?: string }[] {
  const out: { says: string; steps: unknown[]; of: number[]; no?: string }[] = [], names = plan.names.map(n => n.name), known = [...plan.done, ...plan.names.map(n => n.means)].join('\n'); let apart = false, working = false;
  for (const raw of noThinking(text).slice(0, 200_000).split('\n')) {
    let l = raw.replace(/^[\s>*#\u2022-]+/, '').replace(/^\d{1,2}[.)]\s+/, '').replace(/\*\*/g, '').trim(); if (!l || /^`{3}/.test(l)) { apart = true; continue; }
    if (/^`[^`]+`$/.test(l)) l = l.slice(1, -1).trim();
    l = l.replace(/^(?:and )?then,? (?=(?:click|type|choose|press|wait|see|count|call|drag|reopen)\b)/i, '');
    const after = apart;
    const head = /^(?:CHECK\b\s*\d*\s*[:.)]?|check\s*\d+\s*[:.)]|check\s*:)\s*(.*)$/i.exec(l), real = head && (/^CHECK/.test(l) || /^check\s*[\d:]/i.test(l));
    if (real) { apart = working = false; out.push({ says: line(head[1], 200), steps: [], of: [] }); continue; }
    const now = out.at(-1); if (!now) continue;
    const about = sentences(l); if (about) { now.of.push(...about); continue; }
    if (/^work\b/i.test(l)) { working = !now.steps.length; continue; }
    // Its working and talk may stand before the first step, and after an empty line. Among the steps a line that is none could be one Atlas does not know: without it the check would mean something else.
    if (!/^(?:click|type|choose|press|wait|see|count|call|drag|reopen|reload|refresh|(?:double|dbl|right)[\s-]?click|close (?:and reopen|the page))\b/i.test(l)) { if (/^(?:work|wrong|reason|note|expected|steps?)\b/i.test(l) || (!now.steps.length && /^(?:then|if|check|so)\b/i.test(l))) continue; if ((now.steps.length && !after) || /^(?:select|enter|clear|open|close|move|hold|drop|scroll|then|if|check|set|fill|submit|tap|hover|repeat|write|pause|release|hit|restart|expect)\b/i.test(l)) now.no ??= `"${line(l, 80)}" is not one of the steps`; continue; }
    const s = lineStep(l, names, known);
    // "count starts at 0. Dune makes 1." is still its working, not a step gone wrong.
    if (typeof s === 'string') { if (!working || !/[.:]$|\b(?:that|starts?|stays?|goes|becomes?|adds?|makes?)\b/i.test(l)) now.no ??= s; } else { apart = working = false; now.steps.push(s); }
  }
  return out;
}
/** Things drawn on a canvas are no parts of the page: they cannot be counted. */
export const isCanvas = (n: Name) => n.is === 'area' && /\bcanvas\b|\bdrawn\b/i.test(n.means);
/** What a check of a page must have besides being well formed. Atlas looks at the freshly opened page itself. */
function pointless(c: Check, plan: Plan): string | undefined {
  if (plan.kind !== 'page') return;
  if (!c.steps.some(s => 'do' in s && s.do !== 'wait') && !(c.steps.some(s => 'do' in s) && c.steps.some(s => 'see' in s && (s.see === 'changed' || s.see === 'moved')))) return 'it does nothing before it looks';
  // "changed" is measured from the last look at that part. Right after another look, with nothing done in between, no work could pass it.
  const looked = new Set<string>();
  for (const s of c.steps) if ('do' in s) looked.clear(); else if ('see' in s && s.on) { if ((s.see === 'changed' || s.see === 'moved') && !s.not && looked.has(s.on)) return `it asks whether "${s.on}" ${s.see} right after another look at it, with nothing done in between. Leave that line out`; looked.add(s.on); }
  const drawn = c.steps.find(s => 'see' in s && s.see === 'count' && plan.names.some(n => n.name === s.on && isCanvas(n)));
  return drawn ? 'things drawn on a canvas cannot be counted' : undefined;
}
/** The numbers of the sentences of the plan that none of these checks is about. Nothing unless the examiner said it of every check. */
export const untouched = (plan: Plan, l: Check[]): number[] => (l.length && l.every(c => c.of) ? plan.done.map((_, i) => i + 1).filter(n => !l.some(c => c.of!.includes(n))) : []);
export const sameSteps = (a: Check, b: Check) => canonical(a.steps) === canonical(b.steps);
/** The usable checks in an answer, and for each of the others why not, in words for the examiner. */
export function readExam(text: string, plan: Plan): { checks: Check[]; bad: string[] } {
  const v = find(text, x => (isObj(x) && Array.isArray(x.checks)) || (Array.isArray(x) && x.some(y => isObj(y) && Array.isArray(y.steps))));
  const l: unknown[] = v === undefined ? lineChecks(text, plan) : Array.isArray(v) ? v : v.checks;
  if (!l.length) return { checks: [], bad: ['There was no line that begins with CHECK in the answer.'] };
  const checks: Check[] = [], bad: string[] = [];
  for (const x of l.slice(0, 60)) {
    const c = isObj(x) && typeof x.no === 'string' ? x.no : cleanCheck(x, plan, 'c' + (checks.length + 1)), no = typeof c === 'string' ? c : pointless(c, plan);
    if (typeof c === 'string' || no) { if (bad.length < 10) bad.push(`"${line(isObj(x) ? x.says : '', 80)}": ${no}.`); }
    else if (checks.length < LIMITS.checks && !checks.some(o => sameSteps(o, c) || o.says.toLowerCase() === c.says.toLowerCase())) checks.push(c);
  }
  return { checks, bad };
}

// ---------- the second answer: the examiner works out what must happen once more, without seeing what it wrote before

type Look = { id: string; expect: (answer: string) => boolean };
const yes = (want: boolean) => (a: string) => (want ? /^yes\b/i : /^no\b/i).test(a);
const close = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => close(x, b[i]));
  if (isObj(a) && isObj(b)) { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every(x => Object.hasOwn(b, x) && close(a[x], b[x])); }
  return a === b;
};
/** The checks as questions. What the examiner expected is not in them, nor the sentence that would give it away. */
function questions(l: Check[]): { text: string; looks: Look[][] } {
  const looks: Look[][] = [], text = l.map((c, i) => {
    const mine: Look[] = [], out: string[] = [], seen = new Set<string>(); let did: string[] = [], since = 'when the page opened';
    for (const s of c.steps) {
      // What "changed" is measured against is the same here as in the test room.
      if ('do' in s && s.do === 'reopen') { seen.clear(); since = 'right before the page was closed'; } else if ('do' in s && since.startsWith('right')) since = 'when the page was opened again';
      if ('do' in s) { did.push(stepWords(s)); continue; }
      const id = `${i + 1}${String.fromCharCode(97 + mine.length)}`; let ask: string, expect: Look['expect'];
      if ('call' in s) { ask = `${s.call}(${s.with.map(x => JSON.stringify(x)).join(', ')})`; expect = a => { const v = oneValue(a); return v !== undefined && close(v, s.gives); }; }
      else if (s.see !== 'changed' && s.see !== 'moved' && s.within) { ask = `If nobody does anything now, does this surely come true within ${s.within / 1000} seconds: ${stepWords({ ...s, within: undefined })}? yes or no`; expect = yes(true); }
      else if (s.see === 'empty') { ask = `Is ${s.on} empty? yes or no`; expect = yes(!s.not); }
      else if (s.see === 'text') { ask = `Does ${s.on ?? 'the page'} show ${q(s.has)}? yes or no`; expect = yes(!s.not); }
      else if (s.see === 'moved') { ask = `Is ${s.on} ${s.way ? { left: 'further left', right: 'further right', up: 'higher up', down: 'lower down' }[s.way] : 'at another place'} than ${seen.has(s.on) ? 'at the last question about it' : since}? yes or no`; expect = yes(!s.not); }
      else if (s.see === 'changed') { ask = `Does ${s.on} look different than ${seen.has(s.on) ? 'at the last question about it' : since}? yes or no`; expect = yes(!s.not); }
      else {
        const what = s.see === 'number' ? `the number in ${s.on}` : `the number of things in ${s.on}`;
        if (s.is === 'equal') { ask = `What is ${what}?`; expect = a => { const m = /^[^\d.-]{0,3}(-?(?:\d[\d,]*(?:\.\d+)?|\.\d+))\D*$/.exec(a); return !!m && Math.abs(Number(m[1].replace(/,/g, '')) - s.than) <= 0.005; }; }
        else { ask = `Is ${what} ${s.is} than ${s.than}? yes or no`; expect = yes(true); }
      }
      if ('see' in s && s.on) seen.add(s.on);
      mine.push({ id, expect });
      out.push(`${did.length ? did.join(', then ') + '\n' : ''}${id}: ${ask}`); did = [];
    }
    looks.push(mine);
    return plan1(i, out);
  }).join('\n');
  return { text, looks };
}
const plan1 = (i: number, out: string[]) => (out[0].includes('\n') || !/^\w+: \w+\(/.test(out[0]) ? `Case ${i + 1}, starting afresh:\n${out.join('\n')}` : out.join('\n'));
export function secondPrompt(plan: Plan, l: Check[]): Turn[] {
  const page = plan.kind === 'page';
  return ask('You work out exactly what a finished thing must do, from its plan alone.',
`The plan:
${planWords(plan)}
The names:
${plan.names.map(n => `- ${n.name} (${n.is}): ${n.means}`).join('\n')}

Somebody made exactly what the plan says, without mistakes. ${page ? 'It is used as described below. Follow the steps one after another, and work out what is seen at each question. What was typed counts only after the button that takes it in was pressed, unless the plan says that it counts at once.' : 'Its functions are called as below. Work out what each call gives back.'}

${questions(l).text}

Answer each question on one line: its number, your short working, then "=>" and the answer alone. ${page ? 'The answer is a number, or yes or no.' : 'The answer is a value as JSON, exactly as the function gives it back: a text in "quotes", a list in [ ].'} If the plan does not settle it, the answer is unknown.${page ? ' It is also unknown when it depends on what a button leaves in the fields and the plan does not say so, when it depends on luck, or on how fast something moves, unless the plan says how long it takes at most: nobody steers while a step waits, so a game may already be lost by then.' : ''}
For example:
${page ? '1a: two books were lent, then one more, 2 + 1 = 3 => 3\n1b: Clear empties the list, so Dune is gone => no' : '1a: b, a, n, a, n, a: the vowels are a, a, a => 3\n2a: an empty text has no letters => 0'}`);
}
/** Do the steps do what the sentence of the check says? The owner reads the sentence on the card, not the steps. */
export function sentencePrompt(plan: Plan, l: Check[]): Turn[] {
  return ask('You compare what a test says it checks with what it really does.',
`The plan of what is tested:
${planWords(plan)}
The names:
${plan.names.map(n => `- ${n.name} (${n.is}): ${n.means}`).join('\n')}

The tests. Each has a sentence, and the steps that are really done. Nothing else is done in between, and each test starts afresh:
${l.map((c, i) => `${i + 1}. ${q(c.says)}\n   Steps: ${c.steps.map(stepWords).join(', then ')}`).join('\n')}

For each test: do these steps bring about what the sentence speaks of, and look at it? For example "Start works again after the game is over" is a no when no step makes the game end. Small differences in the wording do not matter.
Answer each on one line: its number, a few words why, then "=>" and yes or no.`);
}
/** The checks whose steps do something else than their sentence says. Only a plain no counts. */
export function astray(text: string, l: Check[]): Set<string> {
  const out = new Set<string>();
  for (const raw of noThinking(text).slice(0, 400_000).split('\n')) { const m = /^[\s>*#`-]*(\d{1,2})\b/.exec(raw), at = raw.lastIndexOf('=>'), c = m && l[Number(m[1]) - 1]; if (c && at >= 0 && /^[\s*"]*no\b/i.test(raw.slice(at + 2, at + 40))) out.add(c.id); }
  return out;
}
const answers = (text: string) => {
  const said = new Map<string, string>();
  for (const long of noThinking(text).slice(0, 400_000).split('\n')) {
    const raw = long.length > 3000 ? long.slice(0, 200) + long.slice(-2000) : long;      // a long working: the answer stands at the end
    const m = /^[\s>*#`-]*(\d+\s*[a-z])\b[\s:.)*`]*(.*)$/i.exec(raw), at = m ? m[2].lastIndexOf('=>') : -1; if (!m) continue;
    said.set(m[1].toLowerCase().replace(/\s/g, ''), (at < 0 ? m[2] : m[2].slice(at + 2)).replace(/\*\*/g, '').trim());
  }
  return said;
};
/** A check that no sample answer passed: what it wants to see at one step, and what was there instead. */
export type Dispute = { check: Check; at: number; saw: string };
/** Who is right, by the plan alone? Which of the two is the check is not said. flip: for each dispute, the check is B and not A. */
export function settlePrompt(plan: Plan, l: Dispute[], flip: boolean[]): Turn[] {
  const cases = l.map((d, i) => {
    const step = d.check.steps[d.at], want = 'do' in step ? `it is possible to ${stepWords(step)}` : 'call' in step ? `it gives ${JSON.stringify(step.gives)}` : stepWords(step)
      , before = d.check.steps.slice(0, d.at), turns = 'see' in step && (step.see === 'changed' || step.see === 'moved') ? step.on : '';
    // "changed" and "moved" are measured from the last look at that part, so that look is told too.
    const did = before.flatMap(s => ('do' in s ? [stepWords(s)] : turns && 'see' in s && s.on === turns ? [`look at ${turns}`] : [])), last = before.at(-1), opened = before.findLastIndex(s => 'do' in s && s.do === 'reopen'), looked = before.findLastIndex(s => 'see' in s && s.on === turns);
    const since = !turns ? '' : opened >= 0 && last && 'do' in last && last.do === 'reopen' ? ', compared with right before the page was closed' : looked > opened ? ', compared with the last look at it' : opened >= 0 ? ', compared with when the page was opened again' : ', compared with when the page opened';
    const saw = d.saw.replace(/^the part "([^"]+)"/, '$1').replace(/^[A-Za-z]\w*\([^]*\) gave (?=[^)]*$)/, 'it gives '), [a, b] = (flip[i] ? [saw, want] : [want, saw]).map(x => x.replace(/[.]$/, '') + since);
    return `Case ${i + 1}. ${'call' in step ? `Called: ${step.call}(${step.with.map(x => JSON.stringify(x)).join(', ')})` : `Done with the page freshly opened: ${did.join(', then ') || 'nothing'}`}\n   A: ${a}\n   B: ${b}`;
  }).join('\n');
  return ask('You settle disputes about what a plan says. Only the words of the plan count, not what is usual or nice.',
`The plan:
${planWords(plan)}
The names:
${plan.names.map(n => `- ${n.name} (${n.is}): ${n.means}`).join('\n')}

Two people made exactly what the plan says, and used it in the same way. At one moment A and B differ:

${cases}

For each case: follow what was done step by step through the sentences of the plan. What was typed counts only after the button that takes it in was pressed. Then decide:
- A or B, if the sentences or the meanings of the names say so, or it follows from them for certain.
- open, if the plan does not say it. Then a careful maker could do either. What is left in a field after a press, what a result shows when nothing was worked out, or exact words that are not in the plan are often open.
Answer each case on one line: its number, the words of the plan that decide it, your short working, then "=>" and A, B or open.
For example:
1: "adds one line to the list", two books were lent, so 2 lines => B
2: the plan does not say what is in the field after Lend => open`);
}
/** Who is right in each dispute, as far as the answer says so readably. */
export function settled(text: string, l: Dispute[], flip: boolean[]): Map<string, 'check' | 'work' | 'open'> {
  const out = new Map<string, 'check' | 'work' | 'open'>();
  for (const raw of noThinking(text).slice(0, 400_000).replace(/=>\s*\n\s*/g, '=> ').split('\n')) {
    const m = /^[\s>*#`-]*(?:case\s*)?(\d{1,2})\b/i.exec(raw), at = raw.lastIndexOf('=>'), i = m ? Number(m[1]) - 1 : -1, d = l[i]; if (!d || at < 0) continue;
    const said = /^[\s*"`([]*(A|B|open)\b/i.exec(raw.slice(at + 2))?.[1].toUpperCase(); if (said) out.set(d.check.id, said === 'OPEN' ? 'open' : (said === 'A') !== flip[i] ? 'check' : 'work');
  }
  return out;
}
/** The checks for which the second answer says the same. */
export function agreed(text: string, l: Check[]): Set<string> {
  const said = answers(text), { looks } = questions(l);
  return new Set(l.filter((_, i) => looks[i].every(k => { const a = said.get(k.id); return a !== undefined && k.expect(a); })).map(c => c.id));
}
/** The checks an answer that was cut off never came to the end of. */
export function unreached(text: string, l: Check[]): Check[] { const said = [...answers(text).keys()], { looks } = questions(l); return l.filter((_, i) => looks[i].some(k => !said.slice(0, -1).includes(k.id))); }
/** An exam from a file: strict. Null when anything about it is not as Atlas writes it. */
export function cleanExam(v: unknown, plan: Plan): Exam | null {
  if (!isObj(v) || v.v !== 1 || typeof v.planPrint !== 'string' || !/^[0-9a-f]{64}$/.test(v.planPrint) || typeof v.seal !== 'string' || !/^[\w-]{16,64}$/.test(v.seal)) return null;
  if (!Array.isArray(v.checks) || !v.checks.length || v.checks.length > LIMITS.checks || !Array.isArray(v.open)) return null;
  const checks: Check[] = [];
  for (const x of v.checks) {
    const id = isObj(x) && typeof x.id === 'string' && /^[a-z0-9]{1,8}$/.test(x.id) ? x.id : ''; if (!id || checks.some(c => c.id === id)) return null;
    const c = cleanCheck(x, plan, id); if (typeof c === 'string' || checks.some(o => o.says === c.says)) return null;
    checks.push(c);
  }
  if (v.open.length > checks.length || v.open.some(id => !checks.some(c => c.id === id)) || new Set(v.open).size !== v.open.length) return null;
  return { v: 1, planPrint: v.planPrint, seal: v.seal, checks, open: [...v.open] as string[] };
}

/** The work out of an answer, or what is wrong with it in words for the model. */
export function readWork(answer: string, kind: Kind, cut = false): { work: Work } | { problem: string; cut: boolean } {
  const text = noThinking(String(answer).slice(0, 4_000_000)).replace(/\r\n?/g, '\n');
  const blocks: { lang: string; body: string; ended: boolean }[] = [];
  let now: { lang: string; body: string[] } | null = null;
  for (const l of text.split('\n')) {
    const f = l.length < 200 ? /^\s*(?:```+|~~~+)\s*([\w+-]*)[^`]*$/.exec(l) : null;
    if (!f) { now?.body.push(l); continue; }
    if (now) { blocks.push({ lang: now.lang, body: now.body.join('\n'), ended: true }); now = null; } else now = { lang: f[1].toLowerCase(), body: [] };
  }
  if (now) blocks.push({ lang: now.lang, body: now.body.join('\n'), ended: false });
  const long = (l: typeof blocks) => l.reduce<(typeof blocks)[number] | undefined>((a, b) => (!a || b.body.length > a.body.length ? b : a), undefined);
  const WAS_CUT = { problem: 'The answer stopped before the end of the file, because it was too long.', cut: true };
  const size = (content: string) => (Buffer.byteLength(content) > LIMITS.fileBytes ? { problem: 'The file is too large.', cut: false } : { work: { kind, content: content.toWellFormed() } });
  if (kind === 'functions') {
    const b = long(blocks.filter(x => !/^(?:json|html|css|bash|sh|text)$/.test(x.lang))), body = (b ? b.body : /\bfunction\b|=>/.test(text) && !blocks.length ? text : '').trim();
    if (!body) return cut ? WAS_CUT : { problem: 'There was no JavaScript in a code block in the answer.', cut: false };
    if (cut && (!b || !b.ended)) return WAS_CUT;
    // The functions have to be there for everyone: "export" belongs to another kind of file.
    return size(body.replace(/^export\s+default\s+(?=(?:async\s+)?function\b)|^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, ''));
  }
  const page = (x: { lang: string; body: string }) => /<(?:!doctype|html|body|head|script|div|button|input|canvas|main|style)\b/i.test(x.body) && !/^(?:js|javascript|css|json)$/.test(x.lang);
  const b = long(blocks.filter(page));
  let body = b?.body ?? '';
  if (!b) { const at = text.search(/<!doctype html|<html\b/i); if (at >= 0) body = text.slice(at); }
  if (!body) return cut ? WAS_CUT : { problem: 'There was no HTML file in a code block in the answer.', cut: false };
  const end = body.toLowerCase().lastIndexOf('</html>');
  if (end >= 0) body = body.slice(0, end + 7);
  const count = (re: RegExp) => (body.match(re) ?? []).length;
  if (end < 0 && (cut || (b && !b.ended) || /<!doctype html|<html\b/i.test(body)) || count(/<script\b/gi) > count(/<\/script\s*>/gi)) return WAS_CUT;
  // The style and the script in blocks of their own, as files beside the page: put where the page asks for them.
  const beside = (re: RegExp) => blocks.filter(x => x !== b && x.ended && re.test(x.lang)).map(x => x.body).join('\n');
  const css = beside(/^css$/), js = beside(/^(?:js|javascript)$/);
  if (css) body = body.replace(/<link\b[^>]*\bhref=["']?(?!https?:|\/\/)[^"'\s>]+\.css["']?[^>]*>/i, () => `<style>\n${css}\n</style>`);
  if (js) body = body.replace(/<script\b[^>]*\bsrc=["']?(?!https?:|\/\/)[^"'\s>]+\.js["']?[^>]*>\s*<\/script\s*>/i, () => `<script>\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`);
  return size(body.trim() + '\n');
}

// ---------- the page that does nothing

/** What each part shows when the page has just been opened, so that a page can be made that shows just that and does nothing. */
export function startPrompt(plan: Plan): Turn[] {
  return ask('You say what a page shows at the start, from its plan alone.',
`The plan:
${planWords(plan)}
The names:
${plan.names.map(n => `- ${n.name} (${n.is}): ${n.means}`).join('\n')}

The page has just been opened and nobody has done anything. What does each output and each field show, and how many things are in each area? One line for each: its name, "=>" and only what it shows, or the number of things. (empty) when it shows nothing. Leave out what the plan does not say.`);
}
export function readStart(text: string, plan: Plan): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of noThinking(text).slice(0, 50_000).split('\n')) { const m = /^[\s>*#`"-]*([A-Za-z][\w-]*)[`"*]*(?:\s*\([^()]*\))?\s*=>\s*(.*)$/.exec(raw.slice(0, 400)), n = m && plan.names.find(x => x.name === m[1] && ['output', 'field', 'area'].includes(x.is)); if (n) out.set(n.name, /^\(?empty\)?\.?$/i.test(m![2].trim()) ? '' : line(unquote(m![2]), 100)); }
  return out;
}

const html = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/** Every agreed part is there and none does anything. A check this passes says nothing about the work. */
export function skeleton(plan: Plan, starts: Map<string, string> = new Map()): Work {
  if (plan.kind === 'functions') return { kind: 'functions', content: plan.names.map(n => `function ${n.name}() { return undefined; }`).join('\n') + '\n' };
  const one = (n: Name) => {
    const id = `id="${n.name}"`;
    switch (n.is) {
      case 'button': return `<button type="button" ${id}>${html(n.name)}</button>`;
      case 'field': return `<label>${html(n.name)} <input ${id} value="${html(starts.get(n.name) ?? '')}"></label>`;
      case 'choice': return `<label>${html(n.name)} <select ${id}><option></option></select></label>`;
      case 'output': return `<p>${html(n.name)}: <span ${id}>${html(starts.get(n.name) ?? '0')}</span></p>`;       // most results start at 0, and a page that only shows a 0 does nothing
      default: return `<div ${id} style="min-height:40px;border:1px solid #888">${/^\d{1,3}$/.test(starts.get(n.name) ?? '') ? '<p>x</p>'.repeat(Number(starts.get(n.name))) : ''}</div>`;
    }
  };
  return { kind: 'page', content: `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${html(plan.title)}</title></head><body>\n<h1>${html(plan.title)}</h1>\n${plan.names.map(one).join('\n')}\n</body></html>\n` };
}

// ---------- steps in words

const q = (s: string) => JSON.stringify(s);
const KEY_WORDS: Record<string, string> = { ' ': 'the space bar' };
export function stepWords(s: Step): string {
  if ('call' in s) return `${s.call}(${s.with.map(x => JSON.stringify(x)).join(', ')}) gives ${JSON.stringify(s.gives)}`;
  if ('do' in s) switch (s.do) {
    case 'click': return `click ${s.says ? `${q(s.says)} in ` : ''}${s.item ? `item ${s.item} of ` : ''}${s.on}${s.times ? ` ${s.times} times` : ''}`;
    case 'type': return `type ${q(s.text)} in ${s.on}`;
    case 'choose': return `choose ${q(s.option)} in ${s.on}`;
    case 'press': return `press ${KEY_WORDS[s.key] ?? s.key}${s.times ? ` ${s.times} times` : ''}${s.holdMs ? `, holding it for ${s.holdMs} ms` : ''}`;
    case 'wait': return `wait ${s.ms} ms`;
    case 'double': return `double-click ${s.on}`;
    case 'right': return `click ${s.on} with the right mouse button`;
    case 'drag': return typeof s.to === 'number' ? `drag ${s.on} to ${s.to}% of its width` : `drag ${s.on} onto ${s.to}`;
    case 'reopen': return 'close the page and open it again (only what it stored is still there)';
  }
  const than = (x: { is: string; than: number }) => (x.is === 'equal' ? `${x.than}` : `${x.is} than ${x.than}`), soon = s.see !== 'changed' && s.see !== 'moved' && s.within ? `, at the latest after ${s.within / 1000} seconds` : '';
  switch (s.see) {
    case 'text': return `${s.on ?? 'the page'} ${s.not ? 'does not show' : 'shows'} ${q(s.has)}${soon}`;
    case 'empty': return `${s.on} is ${s.not ? 'not ' : ''}empty${soon}`;
    case 'number': return `the number in ${s.on} is ${than(s)}${soon}`;
    case 'count': return `the number of things in ${s.on} is ${than(s)}${soon}`;
    case 'moved': return `${s.on} has ${s.not ? 'not ' : ''}moved${s.way ? ' ' + s.way : ''}`;
    case 'changed': return `${s.on} ${s.not ? 'has not changed' : 'has changed'}`;
  }
}
export const checkWords = (c: Check) => `${c.says} (${c.steps.map(stepWords).join(', then ')})`;

// ---------- the prompts. Always one system and one user message: a conversation in turns could be summed up by Atlas and lose the file.

export type Turn = { role: 'system' | 'user' | 'assistant'; content: string };
const ask = (system: string, user: string): Turn[] => [{ role: 'system', content: system }, { role: 'user', content: user }];
const planWords = (p: Plan, numbers = false) => `Title: ${p.title}\nIt is done when:\n${p.done.map((d, i) => (numbers ? `${i + 1}. ` : '- ') + d).join('\n')}`;

const EXAMPLE_PLAN = `{
  "title": "Lent books",
  "kind": "page",
  "done": [
    "Writing a book and a person and pressing Lend adds one line to the list",
    "The line shows the book and the person",
    "The counter shows how many books are lent, and starts at 0",
    "Pressing Lend with no book written adds nothing and the message shows \\"Write a book first\\"",
    "Pressing Clear empties the list and the counter shows 0 again"
  ],
  "names": [
    { "name": "book", "is": "field", "means": "the name of the book" },
    { "name": "person", "is": "field", "means": "who has it" },
    { "name": "lend", "is": "button", "means": "adds the book to the list" },
    { "name": "clear", "is": "button", "means": "empties the list" },
    { "name": "count", "is": "output", "means": "how many books are lent, only the number, starts at 0" },
    { "name": "message", "is": "output", "means": "empty, or \\"Write a book first\\"" },
    { "name": "list", "is": "area", "means": "one line (one child element) for each lent book" }
  ]
}`;

export function planPrompt(request: string, problem = ''): Turn[] {
  return ask('You turn a wish into a short plan that can be checked. You answer with one JSON object and nothing else.',
`Somebody wants this made:
<wish>
${request.trim()}
</wish>

Write down what "done" means, and name every part. Somebody else will test the result by clicking, dragging, typing, pressing keys, opening the page again and reading, using only your names. They will not see how it was made.

Rules:
- "kind" is "page" (one web page, for anything a person uses: a game, a tool, a form). Only if the wish asks for JavaScript functions, it is "functions".
- "done": 4 to 8 short sentences. Each says what happens when somebody does something, so that it can be tried. Write exact words, numbers and keys. Nothing about colours or looks.
- "names": every button, every field, every choice and every place that shows a result. "is" is one of: button, field, choice, output, area. ("function" for kind "functions".) A name is one word of letters.
- Things that come up while it is used (lines, cards) have no names. Name the area they lie in, and "means" says that each is one child element, and the exact words on a button that each of them has, like "Delete".
- An output shows only its value. "means" says exactly what it shows and what it shows at the start.
- If something moves, runs or can end (a game, a timer), it needs an output named "state" that shows one word, and "means" lists the words, for example "ready", "playing" or "over". Points need an output "score". It needs a button to start, and "done" says which keys do what.
- If something moves by itself, nobody steers while it is tested, except for single keys. So one or two sentences say what surely happens when nobody touches anything, and within how many seconds, so that points, a lost life and the end can be waited for. For example: "If nobody steers, the first ball breaks at least one brick within 5 seconds and is lost within 10 seconds, and the game is over within 30 seconds". Choose the way things begin so that this is always true, and never leave it to luck.
- What a person steers with keys or the mouse is a part of its own on the page ("is": "area"), like "paddle", so that anybody can see it move left or right. Only if the wish needs everything drawn in one picture, an output says instead where it is or which way it goes.
- For "functions", "means" says what goes in, in which order, and what comes back, with one example call, like: share(100, 10, 3) gives 36.67. Work the example out carefully.

An example, for the wish "keep track of the books I lent to friends":
${EXAMPLE_PLAN}
${problem ? `\nYour last answer could not be used: ${problem}\n` : ''}
Now the JSON for the wish at the top. Only the JSON.`);
}

/** The plan, read once more for what does not fit together. A plan that says two different things makes an exam that asks for the wrong one. */
export function planReviewPrompt(request: string, plan: Plan): Turn[] {
  return ask('You look for mistakes in a plan before anything is made from it.',
`Somebody wants this made:
<wish>
${request.trim()}
</wish>

This is the plan for it:
${JSON.stringify(plan, null, 1)}

Follow the sentences to the letter, as a machine would, and write down what happens:
- For every way it can end and every word a part can show (won, over, empty): one way there from the start, step by step, with every number on the way. For example, with three lives: Start, lives 3. Ball lost, lives 2. Now the person presses the only button that goes on. What does the plan say it does to lives and score? If it sets them back to the start, the end can never be reached, and the plan is wrong.
- For everything that can happen: how does the person go on from there, and what stays as it was? If one button does two different things (it begins, and it goes on after a lost life), the sentence must say what it does in which state, and what it does not touch. "means" must say the same.
- If something moves by itself: do the sentences say what surely happens within how many seconds when nobody steers, for points, a lost life and the end?
- If the plan says how many things are in an area: count everything that the plan puts into it. If other things lie there too (a ball, a paddle), the number is wrong. Then they get an area of their own.
- Everything the wish asks for must be in a sentence.

Keep this to about fifteen short lines. If something does not fit together or is missing, then write the whole corrected plan as one JSON object of the same form. Change only what is needed, add nothing the wish does not ask for, and keep to 4 to 8 short sentences. If everything fits together, end with the word FINE and write no JSON.`);
}

const PAGE_STEPS = `Lines that do something:
click NAME                  or: click NAME x3
click item 2 of NAME        a thing in an area, counted from 1. By the words on it: click "Delete" in item 2 of NAME, click "Delete" in NAME
type NAME: hello            replaces what is in a field. To empty it: type NAME: (empty)
choose NAME: Large
press ArrowLeft             a key on the keyboard, like Enter, Escape, a, Space. Also: press ArrowLeft x3, or: press ArrowLeft hold 500
wait 500                    milliseconds, at most ${LIMITS.waitMs}
double click NAME           or: right click NAME
drag NAME to NAME           from one part to another. A slider: drag NAME to 80%
reopen                      close the page and open it again: only what it stored is still there
Lines that look:
see NAME = 3                the number it shows. Also: see NAME > 3, see NAME < 3
see NAME has hello          exactly these words, one thing on a line, are in it. Also: see NAME not has hello, see NAME has "No books"
see NAME is empty           it shows nothing. Also: see NAME is not empty
count NAME = 2              how many things are in an area. Also > and <
see NAME changed            it looks different than when this check last looked at it, or began. Also: see NAME not changed
see NAME moved left         or right, up, down: it is at another place than then. Also: see NAME not moved
see NAME = 2 within 15 s    waits until it is so, at most ${LIMITS.withinMs / 1000} s, for what comes by itself. Also with: has, >, <, count`;
const PAGE_EXAMPLE = `CHECK Lending two books counts to 2
FOR 1, 3
WORK count starts at 0. Dune makes 1, Emma makes 2. The list has 2 lines.
type book: Dune
type person: Ann
click lend
type book: Emma
click lend
see count = 2
count list = 2

CHECK Lending without a book adds nothing
FOR 4
WORK No book is written, so nothing is added and count stays 0. The message says so.
type book: (empty)
click lend
see message has Write a book first
see count = 0

CHECK Clear empties the list
FOR 5
WORK Dune is in the list, then Clear takes it out.
type book: Dune
click lend
see list has Dune
click clear
see list not has Dune`;
const CALL_EXAMPLE = `CHECK Counts the vowels in a word
FOR 1
WORK b, a, n, a, n, a: the vowels are a, a, a. That is 3.
call countVowels("banana") = 3

CHECK An empty text has none
FOR 2
WORK No letters, so 0.
call countVowels("") = 0

CHECK Capital letters count too
FOR 3
WORK A and E are vowels, b is not: 2. X, Y and Z are not: 0.
call countVowels("AbE") = 2
call countVowels("XYZ") = 0`;

/** had: what the checks that are kept say, so that new ones are different. */
export function examPrompt(plan: Plan, want: number, had: string[] = [], bad: string[] = [], strict = false, missing: number[] = []): Turn[] {
  const page = plan.kind === 'page';
  return ask('You write tests for something that somebody else will make. You never see their work, only the plan.',
`The plan:
${planWords(plan, true)}
The names:
${plan.names.map(n => `- ${n.name} (${n.is}): ${n.means}`).join('\n')}

Write ${want} different checks. Each one is a few lines:
CHECK and one plain sentence that says what is checked
FOR and the numbers of the sentences of the plan that it is about
WORK and your working: what the plan says must happen, with every sum written out
then the steps, one on each line. ${page ? `Each check starts with the page freshly opened.

${PAGE_STEPS}` : `A step calls a function and says exactly what it must give back. Values are written as JSON:
call NAME(1, "two", [3, 4]) = 5`}

Rules:
- Use only the names above. 
- Each check first does something${page ? ', then looks at what must have happened. A check that a page passes without doing anything is thrown away' : ' real: use different values, and the unusual ones too (empty, zero, negative, very long)'}.
- Check only what the plan says. If the plan does not say it, do not check it.
- Write WORK before the steps, and expect only what comes out of it. A wrong check throws away good work.
${page ? `- To press a button of the page, use click. press is only for keys on the keyboard.
- Do not check what is there when the page opens. That is checked already. Every check first does something.
- Nothing that depends on luck, or on how fast something moves. If something moves by itself, press start, wait a moment, and see that it changed.
- Nobody steers while a check waits. A game can be lost after a second, so never expect it to be still going after a wait. If the plan says what surely happens when nobody steers, wait for that with "within": points, a lost life, the end. All waiting of one check together takes at most ${MOST_MS / 1000} seconds.
- If keys steer something: press the key with hold 500 and see that it moved that way. A look at the whole field shows nothing, because other things move there too.
- After a click that starts something, wait a little before looking.
- What is typed counts only after the button that takes it in was pressed. So type it, press that button, and only then go on with the next field and button.
- The plan may not say what is left in a field after its button was pressed. So before you press the same button once more, type its fields again. Leave the fields of other buttons alone, and do not check what is in a field.
- Look for something empty only if the plan says that it is empty then.
` : `- Hand over the values exactly as the names above describe them: the same order, a list as a list.
`}- Most checks must see something become different from what it was at the start. At most three may be about something that stays the same.
- Another sentence for each check.

An example, for ${page ? 'a page that keeps track of lent books' : 'a function countVowels'}:
${page ? PAGE_EXAMPLE : CALL_EXAMPLE}
${plan.done.length > 1 ? 'Together the checks must be about every sentence of the plan that can be checked this way.\n' : ''}${had.length ? `\nThese checks are there already. Write different ones:\n${had.map(s => '- ' + s).join('\n')}\n` : ''}${bad.length ? `\nThese could not be used:\n${bad.slice(0, 8).map(s => '- ' + s).join('\n')}\n` : ''}${strict ? `
The checks above find work that plainly does not do it. Now find work that looks right and is not. First choose the ${want} sentences of the plan that are easiest to get wrong without noticing, and write for each one short line that begins with WRONG and says how. Do not think long: the first good idea is enough. Think of: a limit that is passed, something done a second time or after the end, something done at a moment when it must do nothing, an old value that stays, two parts that must agree, the wrong way to work something out that gives nearly the same. Then write a check for each that such work fails and right work passes.
${missing.length ? `No check is about these sentences yet. Begin with them, if they can be checked without luck:\n${missing.map(n => `${n}. ${plan.done[n - 1]}`).join('\n')}\n` : ''}` : ''}
Now ${want} checks for "${plan.title}", in just this form.`);
}

const TAGS: Record<Name['is'], string> = { button: 'button', field: 'input', choice: 'select', output: 'span', area: 'div', function: '' };
const PAGE_WORK = `<!doctype html>
<html><head><meta charset="utf-8"><title>Hello</title></head><body>
<input id="who"> <button id="greet">Greet</button> <p>Says: <span id="words"></span></p>
<script>
document.getElementById('greet').addEventListener('click', () => {
  document.getElementById('words').textContent = 'Hello ' + document.getElementById('who').value;
});
</script></body></html>`;
const JS_WORK = `function initials(name) {
  return name.split(' ').filter(Boolean).map(w => w[0].toUpperCase()).join('');
}`;
const partsFor = (plan: Plan) => (plan.kind === 'page'
  ? `The page must have these parts. They are found by their id, so use exactly these ids, each one once:\n${plan.names.map(n => `- <${n.name === 'list' ? 'ul' : isCanvas(n) ? 'canvas' : TAGS[n.is]} id="${n.name}"> (${n.is}): ${n.means}`).join('\n')}`
  : `Write these functions, with exactly these names:\n${plan.names.map(n => `- ${n.name}: ${n.means}`).join('\n')}`);
const rulesFor = (kind: Kind) => (kind === 'page' ? `Rules:
- One HTML file with everything in it: the style in <style>, the program in <script>. Nothing from the internet, no libraries, no picture files.
- Every part above is in the page from the start and can be seen. An output holds only its value: no other words inside that element. What it shows at the start is there as soon as the page opens.
- An area may be a canvas if you draw in it. Keep the id.
- Keys: listen on document for "keydown" and compare event.key, for example "ArrowLeft".
- A button that was clicked keeps the focus, and then Space or Enter presses it again. In something played with keys, call blur() on the button when it is clicked.
- Do not use alert, confirm or prompt. Show words in the page.
- Write the whole file, finished and working. No "..." and nothing left for later.` : `Rules:
- Plain JavaScript in one file, no import, no export, no libraries.
- Each function gives its answer back with return and prints nothing.
- Write all of it, finished and working. No "..." and nothing left for later.`);

export type Asked = { plan: Plan; open: Check[]; request?: string };
/** A fresh answer. note: what went wrong the last time, when there is no file to give back. */
export function workPrompt({ plan, open, request }: Asked, note = ''): Turn[] {
  const page = plan.kind === 'page';
  return ask(page ? 'You write complete, working web pages in one HTML file. You answer with the whole file in one code block.' : 'You write complete, working JavaScript functions. You answer with the whole file in one code block.',
`Make this.
${planWords(plan)}
${request ? `In the words of the person who wants it: ${request.trim()}\n` : ''}
${partsFor(plan)}
${open.length ? `\nFor example, this must work${page ? ', starting with the page freshly opened' : ''}:\n${open.map(c => '- ' + checkWords(c)).join('\n')}\n` : ''}
${rulesFor(plan.kind)}

This is how an answer looks (for something else, much smaller):
\`\`\`${page ? 'html' : 'js'}
${page ? PAGE_WORK : JS_WORK}
\`\`\`
${note ? `\n${note}\n` : ''}
Now write the whole file for "${plan.title}". Think about what each part does, then write only the code block.`);
}
/** The model gets its own work back with what went wrong. Only open checks, basics and errors of the work itself ever come in here. */
export function mendPrompt({ plan }: Asked, work: Work, wrong: string[]): Turn[] {
  const page = plan.kind === 'page';
  return ask(page ? 'You repair web pages. You answer with the whole corrected HTML file in one code block.' : 'You repair JavaScript. You answer with the whole corrected file in one code block.',
`This file was tried and does not work yet.
${planWords(plan)}

${partsFor(plan)}

What went wrong when it was tried:
${wrong.map(w => '- ' + w).join('\n')}

The file:
\`\`\`${page ? 'html' : 'js'}
${work.content.trim()}
\`\`\`

${rulesFor(plan.kind)}

Find the cause of each problem and repair it. Keep what works. Now write the whole corrected file, from the first line to the last, in one code block.`);
}
/** What went wrong, for a mend: failed basics, the work's own errors, failed open checks. */
export function wrongs(basics: Marked[], errors: string[], failed: { check: Check; why?: string }[]): string[] {
  const out: string[] = [];
  for (const e of [...new Set(errors)].slice(0, 5)) out.push(`Error: ${line(e, 300)}`);
  for (const b of basics) if (!b.ok) out.push(`${line(b.why, 300) || `The basic check "${b.id}" failed`}`);
  for (const { check, why } of failed) out.push(`${check.says}: this failed. What was done: ${check.steps.map(stepWords).join(', then ')}.${why ? ` What happened: ${line(why, 300)}` : ''}`);
  return out;
}
