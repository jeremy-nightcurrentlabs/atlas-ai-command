// Checks that Atlas runs itself, for lines of the list (parts/plan.ts) that are about a program on the command line or a server.
// proof.ts does the same for web pages. A small model writes the check as a few short lines, each one thing: a file, a command, a
// request, or what must come out. This file reads them, in whichever of the many forms such a model writes, and judges what came
// out. It starts nothing: that is parts/trials.ts, in a copy of the project.

/** What Atlas does and what must come out, in order. */
export type ProgramCheck = { program: string[] };
export type Outcome = { ok: boolean; facts: string; /** the check itself could not be carried out */ hint?: boolean; /** it could not be run here */ cannot?: boolean };
type Op = '=' | '!=' | '>' | '<' | '>=' | '<=' | 'has' | 'has not' | 'there' | 'gone' | 'like';
export type Want =
  | { kind: 'says'; texts: string[]; not?: boolean; /** nothing else may come out */ whole?: boolean; /** it stood in quotes: capitals count */ exact?: boolean; err?: boolean }
  | { kind: 'nothing'; not?: boolean; err?: boolean }
  | { kind: 'lines'; n: number }
  | { kind: 'exit' | 'status'; codes: number[]; not?: boolean }      // a status below 10 stands for all of its kind: 4 is 400 to 499
  | { kind: 'json'; path: string; op: Op; value: string }
  | { kind: 'header' | 'file'; name: string; op: 'has' | 'has not' | 'there' | 'gone'; text: string };
export type Step = { line: string } & (
  | { do: 'file'; path: string; text: string }
  | { do: 'run'; command: string; input?: string }
  | { do: 'start'; command: string }
  | { do: 'stop' }
  | { do: 'wait'; ms: number }
  | { do: 'ask'; method: string; path: string; /** the port the check named, if it did */ port?: number; body?: string; headers: [string, string][]; /** the sign-in it goes with */ as?: string }
  | { do: 'want'; want: Want }
  | { do: 'keep'; from: 'json' | 'header' | 'text'; path: string; name: string });
type Ask = Extract<Step, { do: 'ask' }>;
/** What came out of a command, a request or a server. For a request `out` is the body, and `err` what the server printed meanwhile. */
export type Came = { of: 'run' | 'start' | 'ask' | 'stop'; out: string; err: string; outAll?: number; errAll?: number; code?: number | null; status?: number; headers?: Record<string, string>; /** null: there is no such file */ file?: (path: string) => string | null };

export const MOST_LINES = 60;
export const HOW = 'Write one thing on each line, in order: "file NAME: its text" (\\n is a line break), "run COMMAND" (and "with input: ..." for what is typed), "start COMMAND" for a server, "GET /path", "POST /path {json}", "stop". '
  + 'After it, what must come out: "says TEXT", "says not TEXT", "exit 0", "error says TEXT", "status 201", "json path.to[0].name = VALUE", "json length 3" (how many things are in the list). "keep json token as T" keeps a value, and {T} puts it into a later line.';
const no = (why: string): never => { throw new Error(`${why} ${HOW}`); };

// ---------- small helpers

const cutShort = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n)}...` : s);
/** Where something matches outside quotes. */
function outside(s: string, re: RegExp): RegExpExecArray | null {
  // What is in quotes is covered, so that the places stay the same.
  const bare = s.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'(?!\w)|`[^`]*`/g, m => '\u0001'.repeat(m.length)); return re.exec(bare);
}
/** "a\nb" as a model writes it in one line. When real line breaks are there, a "\n" belongs to the text itself. */
const breaks = (s: string) => (/\n/.test(s) ? s : s.replace(/\\r\\n|\\n/g, '\n').replace(/\\t/g, '\t'));
/** The text without quotes round all of it, and whether there were any. */
function unquote(s: string): { text: string; quoted: boolean } {
  const t = s.trim(), m = /^(["'`“‘«])([\s\S]*)(["'`”’»])$/.exec(t);
  if (!m || m[2].replace(/\\./g, '').includes(m[1]) || { '“': '”', '‘': '’', '«': '»' }[m[1]] !== (m[1] === m[3] ? undefined : m[3])) return { text: t, quoted: false };
  return { text: m[2].replace(/\\(["'`])/g, '$1'), quoted: true };
}
/** Are all brackets and quotes of a JSON text closed? */
function whole(s: string): boolean {
  let deep = 0, text = false;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (text) { if (c === '\\') i++; else if (c === '"') text = false; } else if (c === '"') text = true; else if (c === '{' || c === '[') deep++; else if (c === '}' || c === ']') deep--; }
  return deep <= 0 && !text;
}
/** Where the JSON at the beginning of a text ends. -1: it is never closed. */
function endOfJson(s: string): number { for (let i = 1; i <= s.length; i++) if (/[}\]]/.test(s[i - 1]) && whole(s.slice(0, i))) return i; return -1; }
/** {name: 'Al'} is meant as {"name": "Al"}. What cannot be mended is sent as it is: a check may well send a broken one. */
function mendJson(s: string): string {
  try { JSON.parse(s); return s; } catch { /* mended below */ }
  const t = s.replace(/'((?:[^'\\]|\\.)*)'/g, (_, x: string) => JSON.stringify(x.replace(/\\'/g, '\''))).replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":').replace(/\\"/g, m => (s.includes('{\\"') ? '"' : m));
  try { JSON.parse(t); return t; } catch { return s; }
}

// ---------- one line that says what must come out

const VERB = '(?:says?|said|prints?|printed|shows?|shown|displays?|outputs?(?!\\s*(?:is\\b|equals?\\b|=|!=|:))|returns?|contains?|containing|includes?|including|has|have|mentions?|lists?|writes?|gives?|answers?|responds?|matches|(?:starts?|begins?|ends?)(?= with))(?:\\s+(?:with|back|out|also))?';
const SUBJECT = '(?:(?:the|its?)\\s+)?(?:stdout|std ?out|standard output|output|console|body|response(?: body)?|answer|text|page|program|server|reply|it)';
/** Words before the thing itself: "then expect that it should ...". */
const LEAD = /^(?:(?:and|then|now|also|expect(?:s|ed|ation|ations)?|assert|checks?|verify|ensure|make sure|that|should|must|will|to|result)\b\s*:?\s*|(?:->|=>|==>|→|:)\s*)+/i;
/** "says not found" wants these words, "says not Milk" wants no Milk. */
const SAID_NOT = /^not (?:found|allowed|valid|authori[sz]ed|permitted|supported|enough|available|possible|logged in|signed in|implemented|empty|a|an|the|in|yet|exist\w*|recogni[sz]ed|known|numeric|unique)\b/i;

/** Every number a line names: "404", "not 0", "4xx", "400 or 422". */
function codesIn(s: string): { codes: number[]; not?: boolean } | null {
  const not = /\bnot\b|!=|\bnon\b|\bnever\b|n't\b|other than/i.test(s) ? { not: true } : {};
  if (/\bnon-?\s?zero\b/i.test(s) || (/^\W*(?:>|above)\s*0\b/.test(s))) return { codes: [0], not: true };
  const codes = [...s.matchAll(/(?<![\w.])(?:([1-5])xx|(\d{1,3}))(?![\w.]*\w)/gi)].map(m => Number(m[1] ?? m[2])); if (codes.length) return { codes, ...not };
  return /\bzero\b/i.test(s) ? { codes: [0], ...not } : null;
}
/** The texts of "says A": several in quotes are several wants, and "A" or "B" is one that either fulfils. */
function textsOf(rest: string, more: Pick<Extract<Want, { kind: 'says' }>, 'not' | 'whole' | 'err'>): Want[] {
  const said = rest.trim().replace(/^:\s*/, '');
  const many = /^(?:"(?:[^"\\]|\\.)*"|'[^']*')(?:\s*(?:,|\band\b|\bor\b|,\s*and\b)\s*(?:"(?:[^"\\]|\\.)*"|'[^']*'))+$/i.test(said) ? said.match(/"(?:[^"\\]|\\.)*"|'[^']*'/g)!.map(x => breaks(unquote(x).text)) : null;
  if (many) return outside(said, /\bor\b/i) && !more.not ? [{ kind: 'says', texts: many, exact: true, ...more }] : many.map(t => ({ kind: 'says', texts: [t], exact: true, ...more }));
  if (/^(?:nothing|empty|no output|an? empty (?:text|string|body))\.?$/.test(said) || said === '""' || said === '\'\'') return [{ kind: 'nothing', ...(more.not ? { not: true } : {}), ...(more.err ? { err: true } : {}) }];
  const { text, quoted } = unquote(said); if (!text.trim()) return [];
  return [{ kind: 'says', texts: [breaks(text)], ...(quoted ? { exact: true } : {}), ...more }];
}
const OPS: [RegExp, Op][] = [[/^(?:!==?|is not|isn't|does not equal|not equals?|<>)\s*/i, '!='], [/^(?:>=)\s*/, '>='], [/^(?:<=)\s*/, '<='], [/^(?:===?|=|is|equals?|equal to|(?:to|should|must) be|:)\s*(?!>)/i, '='], [/^(?:>|more than|greater than|above)\s*/i, '>'], [/^(?:<|less than|below|under)\s*/i, '<']];
/** "people[0].name = Al", "list length 3", "token exists", {"ok": true}. */
function jsonWant(s: string): Want[] {
  const t = s.trim(), j = (path: string, op: Op, value = ''): Want[] => [{ kind: 'json', path: path.trim().replace(/^["'`](.*)["'`]$/, '$1').replace(/^\$\.?/, '').replace(/^\.(?!\.)/, ''), op, value: value.trim() }];
  if (/^[{[]\s*(?:["{[\]}]|-?\d|true|false|null)/.test(t) && !/^\[\d+\]\s*(?:[.\w[=!<>]|$)/.test(t) && whole(t)) return j('', 'like', mendJson(t));
  if (!t) return j('', 'there');
  let m = outside(t, /\s+(?:is missing|is gone|is absent|does not exist|doesn't exist|is not (?:there|present|set|defined)|not exists?|missing|absent)\.?$/i); if (m) return j(t.slice(0, m.index), 'gone');
  m = outside(t, /\s+(?:exists|is there|is present|is set|is defined|present)\.?$/i); if (m) return j(t.slice(0, m.index), 'there');
  m = outside(t, /\s+is (not )?empty\.?$/i); if (m) return j(`${t.slice(0, m.index).trim()}.length`, m[1] ? '>' : '=', '0');
  if (/^is (?:not )?empty\.?$/i.test(t)) return j('length', /not/i.test(t) ? '>' : '=', '0');
  // "count = 3" is a field of that name, "items count 3" is how many there are.
  m = outside(t, /(?:^|\s+|\.)length(?=\s*(?:[=!<>:]|\bis\b|\bequals\b|\d))\s*|(?<=\S)\s+(?:count|size)(?=\s+\d+$)\s*/i);
  const measured = m && !/\.$/.test(t.slice(0, m.index)) && /^(?:[=!<>:\s]|is\b|not\b|equals?\b|more than\b|less than\b|greater than\b)*\d+$/i.test(t.slice(m.index + m[0].length)) ? m : null;
  if (measured) { const left = t.slice(0, measured.index), right = t.slice(measured.index + measured[0].length), op = OPS.find(([re]) => re.test(right)); return j(`${left.trim()}.length`, op?.[1] ?? '=', op ? right.replace(op[0], '') : right); }
  m = outside(t, /\s+(?:(does not|doesn't|not)\s+)?(?:contains?|includes?|has|have|says?|(?:starts?|begins?|ends?) with)\s+/i); if (m) return j(t.slice(0, m.index), m[1] ? 'has not' : 'has', t.slice(m.index + m[0].length));
  m = outside(t, /\s*(?:!==?|>=|<=|<>|===?|=(?!>)|>|<|(?<=\s)(?:is not|isn't|does not equal|not equals?|is|equals?|equal to|(?:to|should|must) be|more than|greater than|less than|above|below)(?=\s))|:\s/i);
  if (!m) return /^[\w$.[\]"'-]+$/.test(t) ? j(t, 'there') : [];
  const right = t.slice(m.index).trim(), op = OPS.find(([re]) => re.test(right))!, value = right.replace(op[0], '');
  return value.trim() ? j(t.slice(0, m.index), op[1], value) : [];
}
/** What must come out, or nothing when the line says no such thing. after: what was done last. */
function wantsIn(raw: string, after: Step['do'] | undefined): Want[] {
  const s = raw.trim().replace(LEAD, ''), pushed = s !== raw.trim(), ask = after === 'ask', code = (c: { codes: number[]; not?: boolean } | null, kind: 'exit' | 'status'): Want[] => (c ? [{ kind, ...c }] : []);
  if (!s) return [];
  let m = /^json\b\s*:?\s*([\s\S]*)$/i.exec(s) ?? /^(?:response|body|output|stdout|answer)\s+json\b\s*:?\s*([\s\S]*)$/i.exec(s); if (m) return jsonWant(m[1]);
  if (/^(?:is\s+)?(?:valid\s+)?json$/i.test(s)) return jsonWant('');
  m = /^(?:the\s+)?(?:program\s+)?(?:exit(?:s|ed)?(?:[ -]?(?:code|status|value))?|return ?code)\b([\s\S]*)$/i.exec(s);
  if (m) return code(codesIn(m[1]) ?? (/\b(?:fail|error)/i.test(m[1]) ? { codes: [0], not: true } : /^\s*$|\b(?:ok|success\w*|clean\w*|normal\w*)\b/i.test(m[1]) ? { codes: [0] } : null), 'exit');
  m = /^(?:the\s+)?(?:(?:response|http)\s+)?(?:(?:http\s+)?status(?:[ -]?code)?|http(?:\/[\d.]+)?|code)\b([\s\S]*)$/i.exec(s); if (m && /^\W*(?:is|not|of|equals?|must|be|should|or|\d|[1-5]xx|\W|zero|non-?zero)+/i.test(m[1])) return code(codesIn(m[1]), ask ? 'status' : 'exit');
  m = /^((?:[1-5]\d\d|[1-5]xx)(?:(?:\s+or\s+|\s*[,/]\s*)(?:[1-5]\d\d|[1-5]xx))*)(?:\s+[A-Z][\w ]*)?\.?$/i.exec(s); if (m && ask) return code(codesIn(m[1]), 'status');
  if (/^returns? 0$/i.test(s) && !ask) return code({ codes: [0] }, 'exit');
  if (/^non-?\s?zero\b[\w ]*$/i.test(s)) return code({ codes: [0], not: true }, 'exit');
  if (/^(?:it\s+)?(?:succeeds?|works?|ok|okay|success|no (?:errors?|faults?|crash))\.?$/i.test(s)) return code({ codes: [ask ? 2 : 0] }, ask ? 'status' : 'exit');
  if (/^(?:it\s+)?(?:fails?|(?:is )?(?:refused|rejected)|(?:an )?error)\.?$/i.test(s)) return code(ask ? { codes: [4, 5] } : { codes: [0], not: true }, ask ? 'status' : 'exit');
  m = /^(?:response\s+)?header\s+([\w-]+)\s*(is not there|is missing|exists|is there|(?:does not|doesn't|not)\s+(?:contain|say|include)s?|contains?|says?|includes?|starts with|is|=+|:|$)\s*([\s\S]*)$/i.exec(s);
  if (m) return [{ kind: 'header', name: m[1].toLowerCase(), op: /missing|not there/i.test(m[2]) ? 'gone' : /not|n't/i.test(m[2]) ? 'has not' : m[3].trim() ? 'has' : 'there', text: unquote(m[3]).text }];
  m = /^(no\s+)?(?:the\s+)?file\s+(["'`]?)([^\s"'`:]+)\2\s*(?:(is there|exists|is made|is created)|(is not there|is gone|is missing|does not exist|doesn't exist|not exists?)|((?:does not|doesn't|not)\s+(?:contain|say|include|have)s?|says not)\s+([\s\S]+)|(?:contains?|says?|includes?|has|have)\s+([\s\S]+)|$)\.?$/i.exec(s);
  if (m && (m[1] || /\s/.test(s.slice(s.indexOf(m[3]) + m[3].length)))) return [{ kind: 'file', name: m[3], op: m[1] || m[5] ? 'gone' : m[4] ? 'there' : m[6] ? 'has not' : 'has', text: breaks(unquote(m[7] ?? m[8] ?? '').text) }];
  const err = /^(?:the\s+)?(?:error(?:s| output| message| text)?|std ?err|standard error)\b\s*/i.exec(s), rest = err ? s.slice(err[0].length) : s, where = err ? { err: true } : {};
  // "returns 404" is a status when a request was made.
  m = new RegExp(`^(?:${SUBJECT}\\s+)?(?:returns?|answers?|responds?|gives?|is)(?:\\s+with)?\\s+(?:an?\\s+)?(?:(?:http\\s+)?(?:status|code)(?:\\s+code)?\\s+)?((?:[1-5]\\d\\d|[1-5]xx)(?:\\s+or\\s+[1-5]\\d\\d)*)(?:\\s+\\w+){0,3}\\.?$`, 'i').exec(rest); if (m && ask && !err) return code(codesIn(m[1]), 'status');
  m = new RegExp(`^(?:${SUBJECT}\\s+)?(?:has|have|prints?|shows?|is|with)?\\s*(?:exactly\\s+)?(\\d{1,6})\\s+lines?\\.?$`, 'i').exec(rest); if (m && !err) return [{ kind: 'lines', n: Number(m[1]) }];
  if (/^no\s+(?:output|text)\.?$/i.test(rest)) return [{ kind: 'nothing', ...where }];
  m = new RegExp(`^(?:${SUBJECT}\\s+)?(?:(?:does|do|did|should|must)\\s+not|doesn't|don't|didn't|not|never)\\s+(?:be\\s+)?${VERB}\\b\\s*([\\s\\S]*)$`, 'i').exec(rest); if (m) return textsOf(m[1], { not: true, ...where });
  m = new RegExp(`^(?:${SUBJECT}\\s+)?(?:(?:should|must|to)\\s+)?${VERB}(?![\\w-])\\s*:?\\s*([\\s\\S]*)$`, 'i').exec(rest);
  if (m) {
    const t = m[1], exactly = /^exactly:?\s+/i.exec(t), n = /^(?:not\b|no longer\b)\s*:?\s*/i.exec(t);
    if (n && !SAID_NOT.test(t)) return textsOf(t.slice(n[0].length), { not: true, ...where });
    return textsOf(exactly ? t.slice(exactly[0].length) : t, { ...(exactly ? { whole: true } : {}), ...where });
  }
  m = new RegExp(`^(?:${err ? '' : SUBJECT})\\s*(?:(is not|!==?)|(is|equals?|===?|=)|:)\\s*([\\s\\S]+)$`, 'i').exec(rest);
  if (m) { if (/^(?:valid )?json\.?$/i.test(m[3])) return jsonWant(''); const e = /^exactly:?\s+/i.exec(m[3]), none = /^(?:not )?empty\.?$/i.test(m[3]); if (none) return [{ kind: 'nothing', ...(m[1] || /^not/i.test(m[3]) ? { not: true } : {}), ...where }]; if (m[2] && /^[{[]/.test(m[3]) && whole(m[3])) return [{ kind: 'json', path: '', op: '=', value: mendJson(m[3]) }]; return textsOf(e ? m[3].slice(e[0].length) : m[3], { ...(m[1] ? { not: true } : m[2] ? { whole: true } : {}), ...where }); }
  // "expect "Total: 5"": the quotes say that these words are meant.
  return pushed && /^["'“`]/.test(s) && (unquote(s).quoted || textsOf(s, {}).length > 1) ? textsOf(s, {}) : [];
}
/** "exit 0 and says hello, status 201": more than one on a line, but only when each piece is one. */
function wantsOn(raw: string, after: Step['do'] | undefined): Want[] {
  const cut = outside(raw, /(?:\s*[,;]\s*(?:and\s+)?|\s+and\s+)(?=(?:it\s+)?(?:says?|prints?|shows?|contains?|status|exits?|json|errors?\s+says?|stderr|stdout|output|body|header|file|(?:does )?not|no)\b)/i);
  if (cut) { const a = wantsIn(raw.slice(0, cut.index), after), b = a.length ? wantsOn(raw.slice(cut.index + cut[0].length), after) : []; if (b.length) return [...a, ...b]; }
  return wantsIn(raw, after);
}

// ---------- one line that does something

const PROGRAMS = /^(?:node|npm|npx|pnpm|yarn|python3?|py|deno|bun|go|cargo|dotnet|java|ruby|php|perl|bash|sh|pwsh|make|cat|echo|type|ls|dir|sqlite3|tsx|ts-node|uvicorn|flask|printf|grep|\.{1,2}[\\/][\w.\\/-]+)(?:\s|$)/;
/** "server.mjs --port 1" without the program that runs it. */
const command = (s: string) => { const t = unquote(s.trim()).text.trim().replace(/^(?:[$>]|PS>)\s+/, '').replace(/^run\s+(?=\S)/i, ''), f = /^[\w/-][\w./-]*\.(?:([cm]?js|[cm]?ts)|py)(?=\s|$)/.exec(t); return f ? `${f[1] ? 'node' : 'python3'} ${t}` : t; };
const HERE = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::(\d+|\{PORT\}|\$PORT))?(?=[/?#]|$)/i;
/** The path of an address, and its port when it names one. Only the server of the check is ever asked, so any other place is refused. */
function pathOf(raw: string): { path: string; port?: number } {
  let p = raw.replace(/^[<"'`]+|[>"'`]+$/g, ''); const here = HERE.exec(p);
  if (here) p = p.slice(here[0].length); else if (/^[a-z][a-z\d+.-]*:\/\//i.test(p) || p.startsWith('//')) no(`"${cutShort(raw)}" is not the server this check starts, and Atlas asks no other. Write only the path, such as "GET /people".`);
  p = p.replace(/#.*$/, ''); if (!p.startsWith('/')) p = `/${p}`;
  const open = /\/(:[a-z_]\w*|<[^>]*>)(?=[/?]|$)/i.exec(p); if (open) no(`"${open[1]}" in "${cutShort(p)}" stands for a value and was never filled in. Write a real one, or keep it from an earlier answer with "keep json id as ID" and write {ID}.`);
  const port = Number(here?.[1]); return { path: p.replace(/[^\u0021-\u007E]+/g, encodeURIComponent), ...(port ? { port } : {}) };
}
/** What comes after the address of a request: a body, "as TOKEN", "header Name: value". */
function restOf(ask: Ask, raw: string): string | null {
  let s = raw.trim();
  while (s) {
    let m = /^,?\s*(?:and\s+)?(?:with\s+)?(?:(?:the\s+)?headers?)\s*:?\s+["']?([\w-]+)["']?\s*[:=]\s*/i.exec(s);
    if (m) {
      const left = s.slice(m[0].length), next = outside(left, /,?\s+(?:and\s+)?(?:with\s+)?(?:headers?\s+["']?[\w-]+["']?\s*[:=]|as\s+\S+$|(?:body|data|json)\s*:?\s*[{[]|\{(?!\w+\}))/i), value = left.slice(0, next?.index ?? left.length); ask.headers.push([m[1], unquote(value).text]); s = left.slice(value.length).trim(); continue; }
    m = /^,?\s*as\s+(?:bearer\s+|token\s+)?(["'`]?)([^\s"'`]+)\1/i.exec(s); if (m) { ask.as = m[2]; s = s.slice(m[0].length).trim(); continue; }
    m = /^,?\s*(?:and\s+)?(?:with\s+)?(?:the\s+)?(?:(?:json\s+)?body|data|json|payload)\s*[:=]?\s*/i.exec(s) ?? /^,?\s*with\s+(?=[{["'])/i.exec(s); if (m) s = s.slice(m[0].length);
    if (!s) break;
    if (ask.body !== undefined) return s;
    const inQuotes = /^(['`])([{[][\s\S]*)\1/.exec(s); if (inQuotes) { ask.body = mendJson(inQuotes[2]); s = s.slice(inQuotes[0].length).trim(); continue; }
    if (/^[{[]/.test(s)) { const end = endOfJson(s), at = end < 0 ? outside(s, /\s+(?=as\s+\S+$|(?:with\s+)?header\s+[\w-]+:)/i)?.index ?? s.length : end; ask.body = mendJson(s.slice(0, at)); s = s.slice(at).trim(); continue; }
    if (!m && !/=/.test(s) && !/^["']/.test(s)) return s;
    const at = outside(s, /\s+(?=as\s+\S+$|(?:with\s+)?header\s+[\w-]+:)/i)?.index ?? s.length; ask.body = breaks(unquote(s.slice(0, at)).text); s = s.slice(at).trim();
  }
  return null;
}
/** "curl -X POST http://localhost:3000/people -d '{...}'" is a request like any other. null: more than Atlas reads here. */
function curl(s: string): Ask | null {
  const words = [...s.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].slice(1).map(m => m[1]?.replace(/\\(["\\])/g, '$1') ?? m[2] ?? m[3]), ask: Ask = { line: s, do: 'ask', method: '', path: '', headers: [] }; let to = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^(?:-X|--request)$/.test(w)) ask.method = words[++i] ?? ''; else if (/^(?:-H|--header)$/.test(w)) { const m = /^([\w-]+)\s*:\s*(.*)$/.exec(words[++i] ?? ''); if (m) ask.headers.push([m[1], m[2]]); }
    else if (/^(?:-d|--data(?:-raw|-binary|-ascii)?|--json)$/.test(w)) ask.body = words[++i]; else if (/^(?:-o|--output|-w|--write-out|-m|--max-time)$/.test(w)) i++;
    else if (/^-[siSvLfkI]+$|^--(?:silent|include|show-error|fail|location|verbose)$/.test(w)) { if (w.includes('I')) ask.method = 'HEAD'; } else if (w.startsWith('-')) return null; else if (to) return null; else to = w;
  }
  if (!to || !HERE.test(to)) return null;
  return { ...ask, ...pathOf(to), method: (ask.method || (ask.body === undefined ? 'GET' : 'POST')).toUpperCase() };
}
/** What a line does. null: nothing Atlas knows. */
function doing(s: string, all: Step[]): Step | null {
  const acted = all.some(x => x.do === 'run' || x.do === 'start' || x.do === 'ask');
  let m = /^(?:(?:create|make|write|add|with|a|new|the)\s+)*file\s*:?\s+(?:(?:named|called)\s+)?(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s"'`:=]+))\s*(:|=|(?:with\s+)?(?:the\s+)?(?:content|text)s?\s*:?|with\s*:?|containing\s*:?|contains\s*:?|$)\s*([\s\S]*)$/i.exec(s) ?? /^(?:create|write)\s+(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s"'`:=]+\.\w+))\s*(:|with(?:\s+content)?\s*:?)\s*([\s\S]*)$/i.exec(s);
  // "file out.csv contains x" after a command is what must have come out.
  if (m && !(acted && /^contains/i.test(m[5])) && !(acted && !m[5])) { const t = m[6], q = unquote(t); return { line: s, do: 'file', path: m[1] ?? m[2] ?? m[3] ?? m[4], text: q.quoted ? q.text : t.includes('\\"') && !/(?<!\\)"/.test(t) ? t.replace(/\\"/g, '"') : t }; }
  if (/^(?:stop|end|kill|quit|shut ?down|close)(?:\s+(?:it|the|server|program|app))*\.?$/i.test(s)) return { line: s, do: 'stop' };
  m = /^(?:wait|sleep|pause)\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(ms|milli\w*|s|sec\w*)?\.?$/i.exec(s); if (m) { const n = Number(m[1]); return { line: s, do: 'wait', ms: Math.min(10_000, Math.round(/^m/i.test(m[2] ?? '') || (!m[2] && n >= 20) ? n : n * 1000)) }; }
  if (/^curl(?:\.exe)?\s/.test(s)) { const c = curl(s); if (c) return c; if (/https?:\/\/|localhost/.test(s)) no(`Atlas does not run "${cutShort(s)}". It asks the server itself: write "GET /path" or "POST /path {json}".`); }
  m = /^(?:(?:then|request|send|call|fetch|make|do|visit|open|an?)\s+)*(?:(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*:?\s+|(get|post|put|patch|delete|head|options)\s+(?=\/|https?:|localhost))(\S+)([\s\S]*)$/i.exec(s);
  if (m && (m[1] === m[1]?.toUpperCase() || /^(?:\/|https?:|localhost|["'`<]\/)/i.test(m[3]))) {
    let address = m[3], rest = m[4];
    // "GET /search?q=two words"
    if (address.includes('?')) { const w = /^(?:\s+(?!as\s|with\s|header\s|body\s|data\s|->|=>|[{["'])[^\s{["]+)+/i.exec(rest); if (w) { address += w[0].replace(/\s+/g, '%20'); rest = rest.slice(w[0].length); } }
    const ask: Ask = { line: s, do: 'ask', method: (m[1] ?? m[2]).toUpperCase(), ...pathOf(address), headers: [] }, left = restOf(ask, rest);
    if (left) no(`Atlas cannot read "${cutShort(left)}" in "${cutShort(s)}". A request is "POST /path {json}", with "as TOKEN" or "header Name: value" after it.`);
    return ask;
  }
  m = /^(re)?start(?:s|ed)?\b\s*(?:(?:it|up|the|again|server|program|app)(?![\w./-])\s*)*(?::|with\b|using\b|by\s+running\b|again\b)?\s*([\s\S]*)$/i.exec(s) ?? /^()(?:launch|boot|server)\s*:?\s+([\s\S]*)$/i.exec(s);
  if (m) {
    const had = all.findLast(x => x.do === 'start') ?? all.findLast(x => x.do === 'run'), c = m[2].trim() ? command(m[2]) : (had as any)?.command as string | undefined;
    if (!c) no(`"${cutShort(s)}" does not say what to start. Write the command, such as "start node server.mjs".`);
    return { line: s, do: 'start', command: c! };
  }
  m = /^(?:(?:run|runs|execute|exec|command|cmd|type|call)\s*:\s*|(?:run|runs|execute|exec)\s+(?:(?:the\s+)?(?:command|program)\s*:?\s+)?|(?:[$>]|PS>)\s+)([\s\S]+)$/i.exec(s);
  const line = m ? m[1] : PROGRAMS.test(s) || /^[\w/-]+\.(?:[cm]?js|py)(?:\s|$)/.test(s) ? s : ''; if (!line) return null;
  const typed = outside(line, /\s*,?\s+(?:with|and)?\s*(?:the\s+)?(?:input|stdin)\s*(?::|=|(?=\u0001))\s*/i) ?? outside(line, /\s+with (?:input|stdin)\s+/i);
  const step: Step = { line: s, do: 'run', command: command(typed ? line.slice(0, typed.index) : line).replace(/\s+&$/, '') };
  if (typed) step.input = inputOf(line.slice(typed.index + typed[0].length));
  return step;
}
/** What is typed ends with Enter. */
const inputOf = (s: string) => { const t = breaks(unquote(s).text); return t && !t.endsWith('\n') ? `${t}\n` : t; };

// ---------- all lines

/** One text or a list, also a list of small objects like {run: "...", expect: "..."}: as single lines. */
function linesOf(v: unknown): string[] {
  if (typeof v === 'string') { if (/^\s*\[/.test(v)) { try { return linesOf(JSON.parse(v)); } catch { /* it is only a text */ } } return v.replace(/\r\n?/g, '\n').split('\n'); }
  if (Array.isArray(v)) return v.flatMap(linesOf);
  if (v && typeof v === 'object') return Object.entries(v).flatMap(([k, x]) => (Array.isArray(x) ? x.flatMap(y => linesOf(y).map(l => `${k}: ${l}`)) : x && typeof x === 'object' ? linesOf(x) : [`${k}: ${String(x)}`]));
  return typeof v === 'number' ? [String(v)] : [];
}
const tidy = (s: string) => { const t = s.trim().replace(/^(?:[*•-]|\d{1,2}[.)])\s+/, '').replace(/^step\s+\d+\s*[:.)-]\s*/i, ''); return /^`[^`]+`$/.test(t) ? t.slice(1, -1).trim() : t; };
const HELD = /(?<![$\w])\{([A-Z_a-z]\w*)\}/g;

/** Reads the lines of a check. Throws in words a model can act on. */
export function parseProgram(given: string[], /** these lines only prepare something */ prepares = false): Step[] {
  const raw = linesOf(given), out: Step[] = [], kept = new Set(['port']); let unread = '', rows = null as string[] | null, last: Step | undefined, wanted = false;
  if (raw.filter(l => l.trim()).length > MOST_LINES * 5) no(`This check is too long: ${MOST_LINES} lines are enough for one wish.`);
  // What a file holds may go on over the next lines.
  const texts = new Map<Step, string[]>();
  const push = (s: Step) => { out.push(s); rows = null; if (s.do === 'file') texts.set(s, rows = s.text ? [s.text] : []); if (s.do !== 'want' && s.do !== 'keep' && s.do !== 'wait' && s.do !== 'file') { last = s; wanted = false; } else if (s.do === 'want') wanted = true; };
  const want = (words: string, line: string): boolean => {
    const all = wantsOn(words, last?.do); if (!all.length) return false;
    for (const w of all) {
      if (!last) no(`"${cutShort(line)}" says what must come out, but nothing was done before it.`);
      // "exit 404" after a request and "status 1" after a command mean the other one.
      if ((w.kind === 'exit' || w.kind === 'status') && last!.do !== (w.kind === 'exit' ? 'run' : 'ask')) {
        if (last!.do === 'ask' && w.codes.every(c => c >= 100)) w.kind = 'status'; else if (last!.do === 'run' && w.codes.every(c => c < 256)) w.kind = 'exit';
        else no(`"${cutShort(line)}" does not fit "${cutShort(last!.line)}". ${last!.do === 'ask' ? 'After a request write "status 200".' : 'A server that is running has no exit code, and a status belongs after a request such as "GET /".'}`);
      }
      push({ line, do: 'want', want: w });
    }
    return true;
  };
  for (let i = 0; i < raw.length; i++) {
    let s = tidy(raw[i]);
    // A body or a text in quotes that goes on over the next lines.
    const open = (t: string) => { const at = /^[^{["']*?(?:POST|PUT|PATCH|DELETE|body|json)\b[^{[]*([{[][\s\S]*)$/i.exec(t); return at ? !whole(at[1]) : /^(?:run|start|[$>])\s/i.test(t) && (t.replace(/\\./g, '').match(/"/g)?.length ?? 0) % 2 === 1; };
    if (open(s)) for (let n = i + 1, t = s; n < raw.length && n < i + 200; n++) { t += `\n${raw[n]}`; if (!open(t)) { s = t.replace(/\s+$/, ''); i = n; break; } if (/^\s*(?:run|start|GET|POST|PUT|PATCH|DELETE|says|status|exit)\s/.test(raw[n])) break; }
    const here = /<<-?\s*(["']?)(\w+)\1/.exec(s); if (here) { const end = raw.findIndex((l, n) => n > i && l.trim() === here[2]); if (end > 0) { s = [s, ...raw.slice(i + 1, end + 1)].join('\n'); i = end; } }
    if (/^`{3}/.test(s)) continue;
    if (!s || /^(?:#|\/\/)(?:\s|$)/.test(s)) { if (rows?.length) rows.push(raw[i]); continue; }
    // "run node a.mjs -> says hi": the end is what must come out.
    const act = (words: string) => { const t = words.replace(/^(?:(?:and\s+)?then|and|next|first|finally|now)[:,]?\s+/i, ''); return doing(t, out); };
    const l: Step | undefined = last;
    if (l?.do === 'run' && l.input === undefined && !wanted) { const m = /^(?:and\s+)?(?:with\s+)?(?:the\s+)?(?:input|stdin)\s*[:=]?\s+([\s\S]+)$/i.exec(s) ?? /^(?:and\s+)?(?:type|enter)\s*:\s*([\s\S]+)$/i.exec(s); if (m) { l.input = inputOf(m[1]); l.line += ` with input: ${m[1]}`; continue; } }
    if (l?.do === 'ask' && !wanted) {
      const h = /^(?:with\s+)?header\s+["']?([\w-]+)["']?\s*:\s*(.+)$/i.exec(s); if (h && !/^(?:content-disposition|location|set-cookie|cache-control|etag|access-control-.*)$/i.test(h[1]) && !(/^content-type$/i.test(h[1]) && l.body === undefined)) { l.headers.push([h[1], unquote(h[2]).text]); l.line += `, header ${h[1]}`; continue; }
      if (l.body === undefined && /^P/.test(l.method)) { const b = /^(?:with\s+)?(?:(?:json\s+)?(?:body|data|payload)|json)\s*[:=]?\s*([{[][\s\S]*)$/i.exec(s) ?? /^([{[][\s\S]*)$/.exec(s); if (b) { l.body = mendJson(b[1]); l.line += ` ${b[1]}`; continue; } }
    }
    let m = /^(?:keep|save|store|remember|let|set|use)\s+(?:the\s+)?(?:(json|header|cookie|text|body|output|response)\s+)?(?:(?:value\s+)?(?:of\s+)?([\w$.[\]"'-]+)\s+)?(?:as|in|into|to)\s+\{?([A-Za-z_]\w*)\}?\.?$/i.exec(s) ?? null, k = m ? { from: (m[1] ?? 'json').toLowerCase(), path: m[2] ?? '', name: m[3] } : null;
    if (!k) { m = /^(?:keep|save|let|set)\s+\{?([A-Za-z_]\w*)\}?\s*=\s*(?:(json|header)\s+)?([\w$.[\]"'-]+)$/i.exec(s); if (m) k = { from: (m[2] ?? 'json').toLowerCase(), path: m[3], name: m[1] }; }
    if (k) {
      if (!last) no(`"${cutShort(s)}" keeps something, but nothing was done before it.`);
      const cookie = k.from === 'cookie', from = cookie || k.from === 'header' ? 'header' as const : k.path && !/^(?:text|output)$/.test(k.from) ? 'json' as const : 'text' as const;
      push({ line: s, do: 'keep', from, path: cookie ? 'set-cookie' : k.path.replace(/^\$\.?|^["']|["']$/g, ''), name: k.name.toLowerCase() }); kept.add(k.name.toLowerCase()); continue;
    }
    // Only what is in capitals, or stands in an address, is surely a place to fill in: a file or a text may hold {name} itself.
    const never = (t: string, all: boolean) => { for (const x of t.matchAll(HELD)) if (!kept.has(x[1].toLowerCase()) && (all || /^(?:T|(?:[A-Z\d]+_)*(?:ID|TOKEN|KEY))$/.test(x[1]))) no(`{${x[1]}} was never set. Keep it first from an earlier answer, such as "keep json ${x[1].toLowerCase()} as ${x[1]}".`); };
    const parts = splitAt(s), done = parts ? act(parts[0]) : null;
    if (parts && done) {
      const before = last; push(done); const end = parts[1].trim(), bare = done.do === 'run' && !/^(?:0|[1-5]xx)$/.test(end) && !wantsOn(end, 'run').length && parts[2];
      if (bare ? want(`says ${end}`, s) : want(done.do === 'run' && end === '0' ? 'exit 0' : end, s)) { done.line = parts[0]; check(done); continue; }
      out.pop(); last = before; rows = null;
    }
    const step = /^(?:expect|should|must|->|=>|→)/i.test(s) ? null : act(s); if (step) { check(step); push(step); continue; }
    // "-> 5" on a line of its own, after a command.
    const arrow = last?.do === 'run' && /^(?:->|=>|==>|→)\s*(\S[\s\S]*)$/.exec(s), at = out.length;
    if (want(s, s) || (arrow && want(arrow[1] === '0' ? 'exit 0' : `says ${arrow[1]}`, s))) { for (const w of out.slice(at)) never(JSON.stringify((w as any).want).replace(/^\{/, ''), false); continue; }
    if (rows) { rows.push(raw[i]); continue; }
    unread ||= s;

    function check(x: Step) { if (x.do === 'ask') { never([x.path, x.as ?? '', ...x.headers.map(h => h[1])].join(' '), true); never(x.body ?? '', false); } else if (x.do === 'run' || x.do === 'start') never(x.command, false); }
  }
  for (const [s, l] of texts) { while (l.length && !l.at(-1)!.trim()) l.pop(); if (s.do === 'file') s.text = breaks(l.join('\n')); }
  // A server that was started with "run": there is a request after it, and nothing else started one.
  const first = out.findIndex(s => s.do === 'ask');
  if (first >= 0) {
    if (!out.slice(0, first).some(s => s.do === 'start')) { const at = out.slice(0, first).findLastIndex(s => s.do === 'run'), s = out[at]; if (s?.do !== 'run' || out.slice(at, first).some(x => x.do === 'want' && x.want.kind === 'exit')) no(`"${cutShort(out[first].line)}" needs a server. Write "start" and the command that starts it before the first request, such as "start node server.mjs".`); else out[at] = { line: s.line, do: 'start', command: s.command }; }
    let on = false; for (const s of out) { if (s.do === 'start') on = true; else if (s.do === 'stop') on = false; else if (s.do === 'ask' && !on) no(`"${cutShort(s.line)}" comes when the server is stopped. Write "start again" before it.`); }
  }
  if (unread) no(`Atlas cannot read "${cutShort(unread)}".`);
  if (!out.some(s => s.do === 'run' || s.do === 'start' || s.do === 'ask')) no('This check does nothing yet: it needs a line with "run" and a command, or "start" and a request.');
  if (!prepares && !out.some(s => s.do === 'want')) no('This check does not say what must come out, so it would prove nothing. Add a line such as "says TEXT" or "exit 0" after the command, or "status 200" after the request.');
  if (out.length > MOST_LINES) no(`This check is too long: ${MOST_LINES} lines are enough for one wish.`);
  return out;
}
/** What is done before a page of a server is opened: files and commands first, then the server, then what is asked of it. The server may also be started among the lines themselves. */
export function parseBefore(start: string, before: string[]): Step[] {
  const [mine, ...rest] = parseProgram([`start ${start}`, ...before], true), first = rest.findIndex(s => s.do === 'ask' || s.do === 'start' || s.do === 'stop'), at = first < 0 ? rest.length : first;
  if (rest[at]?.do !== 'start') rest.splice(at, 0, mine);
  if (rest.findLastIndex(s => s.do === 'start') < rest.findLastIndex(s => s.do === 'stop')) no('The server is stopped before the page is opened. Write "start again" after "stop".');
  return rest;
}
/** What is done, what must come out, and whether an arrow stood between them. */
function splitAt(s: string): [string, string, boolean] | null {
  if (!/^(?:run|start|\$|>|GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|get|post|put|delete|patch)\b|^[$>]\s/i.test(s) && !PROGRAMS.test(s)) return null;
  const m = outside(s, /\s+(?:(->|=>|→|==>)|(?:[,;]\s*|and\s+)?(?:expects?|should)\b:?|(?:[,;]\s*|and\s+)(?=(?:says|prints|status|exits?)\s))\s*/i); return m && m.index ? [s.slice(0, m.index).replace(/[,;]$/, ''), s.slice(m.index + m[0].length), !!m[1]] : null;
}

/** Puts kept values into a line. They were checked to be there when it was read, or belong to the text. */
export function fill<T>(v: T, kept: Map<string, string>): T {
  if (typeof v === 'string') return v.replace(HELD, (all, name: string) => kept.get(name.toLowerCase()) ?? all) as T;
  if (Array.isArray(v)) return v.map(x => fill(x, kept)) as T;
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'line' || k === 'do' || k === 'kind' ? x : fill(x, kept)])) as T : v;
}

// ---------- judging

/** Colours and other signs for a screen are no text. */
export const plain = (s: string) => s.replace(/\u001B\[[\d;?]*[ -/]*[@-~]|\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)|\u001B[@-Z\\-_]/g, '').replace(/\r\n?/g, '\n').replace(/[\0-\u0008\u000B-\u001F\u007F]/g, '');
const flat = (s: string) => plain(s).replace(/\s+/g, ' ').trim();
const holds = (all: string, t: string, exact?: boolean) => { const a = flat(all), b = flat(t), low = (x: string) => (exact ? x : x.toLowerCase()), tight = (x: string) => low(x).replace(/\s+/g, ''); return low(a).includes(low(b)) || (/["{[]/.test(b) && /[:,{}[\]]/.test(b) && tight(a).includes(tight(b))); };

/** The JSON a program printed, also when words stand before it. undefined: there is none. */
export function jsonOf(text: string): unknown {
  const t = plain(text).trim(); try { return JSON.parse(t); } catch { /* it may begin further down */ }
  let n = 0; for (const m of t.matchAll(/^\s*[{[]/gm)) { if (++n > 20) break; const rest = t.slice(m.index).trim(), end = rest.length > 200_000 ? -1 : endOfJson(rest); for (const x of [rest, end > 0 ? rest.slice(0, end) : '']) { try { if (x) return JSON.parse(x); } catch { /* the next one */ } } }
  return undefined;
}
const keysOf = (path: string) => [...path.matchAll(/\[\s*(?:"([^"]*)"|'([^']*)'|(-?\d+))\s*\]|([^.[\]]+)/g)].map(m => m[1] ?? m[2] ?? m[3] ?? m[4].trim());
export function at(v: unknown, path: string): unknown {
  const keys = keysOf(path); let x: any = v;
  for (const [i, k] of keys.entries()) {
    if (x === null || x === undefined) return undefined;
    // "length" of an object is how many things are in it. "body.name": the whole was named first.
    if (k === 'length' && typeof x === 'object' && !Object.hasOwn(x, k)) x = Array.isArray(x) ? x.length : Object.keys(x).length;
    else if (Array.isArray(x) && /^-\d+$/.test(k)) x = x.at(Number(k)); else if (typeof x === 'string' && k === 'length') x = x.length;
    else if (typeof x === 'object' && Object.hasOwn(x, k)) x = x[k]; // The answer is a list itself, and "list" or "items" was written before what is meant.
    else if (!i && (/^(?:body|response|json|output|root)$/.test(k) || (Array.isArray(x) && !/^\d+$/.test(k) && /^[a-z]+$/i.test(k) && !x.some(y => y && typeof y === 'object' && Object.hasOwn(y, k)) && (keys[1] === 'length' || /^\d+$/.test(keys[1] ?? ''))))) continue; else return undefined;
  }
  return x;
}
const sorted = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? 'nothing';
/** The value a line names. Without quotes 5 may also be written "5" by the program. */
const valueOf = (s: string): { v: unknown; loose: boolean } => { const q = unquote(s); if (q.quoted) return { v: breaks(q.text), loose: false }; try { return { v: JSON.parse(/^[{[]/.test(s) ? mendJson(s) : s), loose: true }; } catch { return { v: s, loose: true }; } };
const same = (is: unknown, s: string) => { const { v, loose } = valueOf(s); return sorted(is) === sorted(v) || (loose && is !== null && typeof is !== 'object' && String(is).trim() === s.trim()); };
const like = (is: any, v: any): boolean => (Array.isArray(v) ? Array.isArray(is) && is.length === v.length && v.every((x, i) => like(is[i], x)) : v && typeof v === 'object' ? !!is && typeof is === 'object' && Object.entries(v).every(([k, x]) => Object.hasOwn(is, k) && like(is[k], x)) : is === v);

const show = (v: unknown, n = 120) => cutShort(typeof v === 'string' ? JSON.stringify(v) : sorted(v), n);
const OPWORD: Record<string, string> = { '=': 'to be', '!=': 'not to be', '>': 'to be more than', '<': 'to be less than', '>=': 'to be at least', '<=': 'to be at most', has: 'to contain', 'has not': 'not to contain' };
const code = (c: number) => (c < 10 ? `${c}xx` : String(c));
/** The line that comes nearest to words that did not come out. */
function nearest(all: string, t: string): string {
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []), mine = words(t); let best = '', most = 0; if (!mine.size) return '';
  for (const l of plain(all).slice(0, 200_000).split('\n')) { const n = [...words(l)].filter(w => mine.has(w)).length; if (n > most) { most = n; best = l.trim(); } }
  return most * 2 >= mine.size ? best : '';
}

/** The check asked for no more than a good end, and not a word came out: a command that does nothing at all would pass it. */
export const proves = (steps: Step[], done: { came: Came }[]) => steps.some(s => s.do === 'want' && !(s.want.kind === 'exit' && !s.want.not && s.want.codes.every(c => c === 0))) || done.some(d => d.came.of !== 'run' || d.came.out.trim() || d.came.err.trim());
/** Words no person is meant to read: a value was missing, or was put into a text as it is. Whatever the check asked for, a line with one shows a fault. '' : none, or the request speaks of them itself. */
export function odd(facts: string, asked = ''): string {
  const m = /^.*(?<![\w.'"`])(undefined|NaN|\[object \w+\])(?![\w'"`-]).*$/m.exec(facts); return m && !/\b(?:undefined|NaN|object)\b/i.test(asked) ? `"${m[0].replace(/^printed: /, '').trim().slice(0, 160)}" came out, with ${m[1]} in it: a value is missing there, or was never turned into words` : '';
}
export const EMPTY = 'It ended well, but nothing came out, so this proves nothing. First make what the sentence speaks of, and then write what must come out, such as "says ..." or "file NAME says ...".';

/** null: it is as it must be. Otherwise a sentence that says what was wanted and what came. */
export function judge(w: Want, c: Came): string | null {
  const it = c.of === 'ask' ? 'the answer' : 'it';
  switch (w.kind) {
    case 'exit': return w.codes.includes(c.code ?? -1) !== !!w.not ? null : `Wanted exit code ${w.not ? 'not ' : ''}${w.codes.join(' or ')}, but it was ${c.code ?? 'none'}.`;
    case 'status': return w.codes.some(x => (x < 10 ? Math.floor((c.status ?? 0) / 100) === x : c.status === x)) !== !!w.not ? null : `Wanted status ${w.not ? 'not ' : ''}${w.codes.map(code).join(' or ')}, but it was ${c.status ?? 'none'}.`;
    case 'nothing': { const s = flat(w.err ? c.err : c.out); return (s === '') !== !!w.not ? null : w.not ? `Wanted ${it} to say something${w.err ? ' as an error' : ''}, but there was nothing.` : `Wanted ${it} to say nothing${w.err ? ' as an error' : ''}, but there was something.`; }
    case 'lines': { const n = plain(c.out).split('\n').filter(l => l.trim()).length; return n === w.n ? null : `Wanted ${w.n} line${w.n === 1 ? '' : 's'}, but there ${n === 1 ? 'is 1' : `are ${n}`}.`; }
    case 'says': {
      // What a program says to a person may come out either way, unless the check names the way.
      const all = w.err ? c.err : c.of === 'ask' ? c.out : `${c.out}\n${c.err}`, one = (t: string, exact = w.exact) => (w.whole ? [all, c.out].some(a => (exact ? flat(a) === flat(t) : flat(a).toLowerCase() === flat(t).toLowerCase())) : holds(all, t, exact)), words = w.texts.map(t => show(flat(t), 160)).join(' or ');
      if (w.texts.some(t => one(t)) !== !!w.not) return null;
      if (w.not) return `Wanted ${it} not to say ${words}, but it does.`;
      const near = w.texts.some(t => one(t, false)) ? ' It is there, but with other capital letters.' : w.err && w.texts.some(t => holds(c.out, t, w.exact)) ? ' It came out as ordinary output, not as an error.' : (n => (n && plain(all).indexOf(n) > 200 ? ` The nearest line is: ${cutShort(n, 160)}` : ''))(nearest(all, w.texts[0]));
      return `Wanted ${it} to say ${w.whole ? 'exactly ' : ''}${words}${w.err ? ' as an error' : ''}, but it does not.${near}`;
    }
    case 'header': { const v = c.headers?.[w.name], ok = w.op === 'there' ? v !== undefined : w.op === 'gone' ? v === undefined : (v !== undefined && v.toLowerCase().includes(w.text.toLowerCase())) !== (w.op === 'has not'); return ok ? null : `Wanted the header ${w.name} ${w.op === 'there' ? 'to be there' : w.op === 'gone' ? 'not to be there' : `${OPWORD[w.op]} ${show(w.text)}`}, but ${v === undefined ? 'there is no such header' : `it is ${show(v)}`}.`; }
    case 'file': { const t = c.file?.(w.name) ?? null, ok = w.op === 'there' ? t !== null : w.op === 'gone' ? t === null : t !== null && holds(t, w.text) !== (w.op === 'has not'); return ok ? null : `Wanted the file ${w.name} ${w.op === 'there' ? 'to be there' : w.op === 'gone' ? 'not to be there' : `${OPWORD[w.op]} ${show(w.text)}`}, but ${t === null ? 'there is no such file' : w.op === 'gone' ? 'it is there' : `it begins with: ${show(t, 200)}`}.`; }
    case 'json': {
      const all = jsonOf(c.out), name = w.path ? `json ${w.path}` : 'the JSON'; if (all === undefined) return `Wanted ${name} ${w.op === 'there' ? 'to be there' : w.op === 'gone' ? 'not to be there' : w.op === 'like' ? `to be like ${cutShort(w.value, 120)}` : `${OPWORD[w.op]} ${cutShort(w.value, 120)}`}, but what came out is not JSON.`;
      const is: any = at(all, w.path), n = Number(is), v = Number(w.value.replace(/^["']|["']$/g, '')), sized = is !== null && is !== '' && !Number.isNaN(n) && !Number.isNaN(v);
      const more = sized ? n - v : typeof is === 'string' ? (is > unquote(w.value).text ? 1 : is < unquote(w.value).text ? -1 : 0) : NaN;      // dates are compared as texts
      const has = () => (typeof is === 'string' ? holds(is, unquote(w.value).text) : Array.isArray(is) ? is.some(x => same(x, w.value) || (x && typeof x === 'object' && (like(x, valueOf(w.value).v) ? /^[{[]/.test(w.value) : Object.values(x).some(y => same(y, w.value))))) : !!is && typeof is === 'object' && Object.hasOwn(is, unquote(w.value).text));
      const ok = { '=': () => same(is, w.value), '!=': () => !same(is, w.value), '>': () => more > 0, '<': () => more < 0, '>=': () => more >= 0, '<=': () => more <= 0, has, 'has not': () => is !== undefined && !has(), there: () => is !== undefined, gone: () => is === undefined, like: () => like(is, valueOf(w.value).v) }[w.op]();
      return ok ? null : `Wanted ${name} ${w.op === 'there' ? 'to be there' : w.op === 'gone' ? 'not to be there' : w.op === 'like' ? `to be like ${cutShort(w.value, 160)}` : `${OPWORD[w.op]} ${cutShort(w.value, 160)}`}, but ${is === undefined ? 'there is no such thing in it' : `it is ${show(is, 160)}`}.`;
    }
  }
}

// ---------- telling

const FACTS = 900;
/** The start of a text and how long all of it was. Of an error the line that names it, which stands below the code in Node and at the end in Python. */
function start(text: string, n: number, all = text.length, error = false): string {
  const t = plain(text).trim(); if (t.length <= n) return t;
  const named = error ? [...t.matchAll(/^[\w.]*(?:Error|Exception)\b.*$/gm)].at(-1) : undefined, line = named && named.index + 40 > n * 0.6 ? named[0].slice(0, Math.floor(n * 0.6)) : '';
  return `${t.slice(0, n - line.length).trimEnd()} ...${line ? `\n${line}` : ''} (${Math.max(all, t.length).toLocaleString('en-US')} characters in all)`;
}
/** What was done and what came out of it, in at most about n letters. */
export function tellOne(line: string, c: Came, n: number): string {
  const head = cutShort(line.replace(/\s+/g, ' '), Math.min(200, Math.max(60, Math.floor(n * 0.4)))), room = Math.max(60, n - head.length - 40), err = plain(c.err).trim(), out = plain(c.out).trim();
  const forErr = err ? out ? Math.min(Math.floor(room * 0.45), err.length + 60) : room : 0;
  const how = c.of === 'ask' ? c.status === undefined ? 'no answer' : `status ${c.status}` : c.of === 'run' ? c.code === null || c.code === undefined ? 'it never ended' : `exit code ${c.code}` : c.of === 'stop' ? 'stopped' : 'the server runs';
  return [`${head}\n${how}`, out ? `${c.of === 'ask' ? 'body' : 'printed'}: ${start(c.out, room - forErr, c.outAll)}` : c.of === 'run' ? 'printed: nothing' : c.of === 'ask' && c.status !== undefined ? 'body: empty' : '', err ? `${c.of === 'ask' ? 'the server printed' : 'errors'}: ${start(c.err, forErr, c.errAll, true)}` : ''].filter(Boolean).join('\n');
}
/** Everything a small memory needs to know: first what is wrong, then what came out there, then what went wrong before it. */
export function tell(wrong: string[], done: { line: string; came: Came }[], note = ''): string {
  const said = cutShort(wrong.join('\n'), 420), last = done.at(-1), bad = done.slice(0, -1).filter(d => (d.came.of === 'run' && d.came.code) || (d.came.status ?? 0) >= 400), left = FACTS - said.length - note.length;
  if (wrong.length) return [said, last ? tellOne(last.line, last.came, bad.length ? left - 180 : left) : '', bad.length ? `Before that: ${tellOne(bad.at(-1)!.line, bad.at(-1)!.came, 170).replace(/\n/g, ', ')}` : '', note].filter(Boolean).join('\n');
  // All is well: the last things say most, and each gets its share.
  const few = done.filter(d => d.came.of !== 'stop').slice(-4), out = few.map(d => tellOne(d.line, d.came, Math.floor(left / few.length))); return [...out, note].filter(Boolean).join('\n');
}
