// Finds the English that people see in Atlas, and keeps the translations in src/ui/words/ in step with it.
//   node tools/words.ts                 says how much of each language is there, and checks every translation
//   node tools/words.ts list            prints every English piece, with the place it comes from
//   node tools/words.ts todo de         prints the pieces that German still needs, as JSON
//   node tools/words.ts add de FILE...  checks translated pieces ({"English": "translation"}) and puts them into src/ui/words/de.json
//   node tools/words.ts tidy            takes out what no longer stands in the code, and writes the short lists for invited people
// The code is read, not run. A sentence with changing parts becomes one piece with {1}, {2} in their places.
// docs/TRANSLATING.md says how to translate. src/ui/words.js puts the words on the screen.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { LANGS } from '../src/ui/words.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = (...p: string[]) => path.join(ROOT, ...p);
export type Said = string | Record<string, string>;
export type Dict = Record<string, Said>;

// ---------------- which files, and what in them ----------------

// The core answers in English too: errors, reasons and settings. What it tells a model is not for people, so of the files that do
// both only the titles are taken.
const CORE = ['adapters', 'parts/adapters', 'amd', 'api', 'asks', 'catalog', 'chromium', 'connector-signin', 'connectors', 'content', 'core', 'door', 'email', 'github', 'governor', 'gpu', 'guards', 'heat', 'jobs', 'link', 'own-tools', 'people', 'phones', 'pool', 'reminders', 'safety', 'sealed',
  'split', 'startup', 'switch', 'talks', 'tools/covers', 'tools/session', 'terminal', 'updates', 'workspace', 'brains/adapters', 'brains/chatgpt', 'brains/grok', 'brains/registry', 'brains/types', 'engines/fetch', 'engines/watch', 'parts/channels', 'parts/proof', 'parts/self-check', 'parts/talks', 'parts/together', 'parts/tuning', 'home/finds', 'home/lists', 'home/page', 'home/when', 'mail/check', 'mesh/mesh', 'mesh/router',
  'mesh/scores', 'mesh/tasks', 'proof/card', 'proof/marker', 'proof/proof', 'proof/run', 'project-pictures-said', 'proof/strength', 'quiet', 'report', 'speech/speech', 'speech/talker'];
// These tell people things on the screens, and also hold what a model is told or what Atlas writes in a chat. NOT_SHOWN takes that out.
const MIXED = ['channels/apps', 'channels/discord', 'channels/telegram', 'answers', 'before-command', 'brains/online', 'brains/online-shared', 'flows', 'home/checkins', 'home/devices', 'home/memory', 'home/papers', 'home/pdf', 'home/routines', 'home/setup', 'home/voice',
  ...['chat-apps', 'checkins', 'devices', 'files', 'flows', 'home-setup', 'ide', 'memory', 'online', 'online-review', 'routines', 'tasks', 'team', 'voice'].map(f => 'parts/' + f)];
const NOT_SHOWN = new RegExp([String.raw`(?:^|\s)\.(?!\.)[a-z]+\b`, String.raw`^(?:\[|- |\{%|\{1\}\(|\{1\} In this step|\{1\} Tell me|\{1\}: \{2\} \(switched)`, String.raw`\b(?:list_routines|home_devices|home_device_set|show_changes|read_file)\b`,
  '^(?:Before this, something was read |You are |You see |You keep |You can see and use |What files and pages |First look |Find the cause first|Look for what |Find out how |Read only what |The person |Repair the cause|Change how |Write tests, in |Explain this project to |Explain a hard |Nothing has changed since |'
  + 'Look over this |Go through |Think through |Name (?:only|at most) |End with |Use plain |Your answer was cut |Asks a stronger |The expert |There is no expert |Write the question |Up to \\{1\\} files|The whole question|Files cannot be read here|A scheduled request may |When something has to |'
  + 'What of this does |It is \\{1\\}\\.$|You asked me to |Your summary (?:for|comes) |I (?:will remember|remember|keep an eye|look|say it|do not (?:remember|look|keep)|know|see no|only turn|did not do)\\b|What I remember|For the whole household|Only the owner can (?:choose|delete|make)|'
  + 'Lists |Reads the |Saves a |Searches what |Keeps one |Sets several |Changes a device |A few words, |The fact in |The name of the |A short name, |The steps, one |Give the |Only devices |For dim|Local date |All day: |Until \\{|Today \\{|Tomorrow \\{|Weather in |Shall I |Which (?:one|light|device)|'
  + 'Run the routine|Atlas routine$|Coldest|Warmest|Strongest|Official|No rain|And \\{1\\} more|A carrier|Somebody: |Deleted: |Done\\.|This deletes all|Hello \\{|Bot \\{|internet \\{|network \\{|heating \\{|device \\{|server \\{|Lights on|All lights|Plugs on|Every door|Temperatures|Everyone here may|Only for you again|'
  + 'light lamp|plug outlet|heating heat|blind curtain|the a an|morning start|weekly meal|trip packing|weekend ideas|house tidy|big purchase|user_id|too (?:many|deep|much)|nested|unpacks|drawn too|out of time|nothing (?:on your|new in|wrong)|no (?:reminders|parcels|unread|word yet|news)|thing(?:s)? ha|'
  + 'a (?:message|group) could|listening failed|the line was|the rooms could|left a group|Discord named|Discord lets a bot)'].join('|'));
/** Pieces of the same files that only stand in a chat, or are too general to be a text of their own ("{1} to {2}" would change what somebody wrote). */
const NOT_THESE = new Set(JSON.parse(fs.readFileSync(at('tools/words-left-out.json'), 'utf8')) as string[]);
/** These are mostly for a model or for a chat. Only what fits here stands on a screen: answers to a press, and what Atlas asks a yes for. */
const PICKED: Record<string, RegExp> = {
  'home/paper': /^(?:I need the stock symbol|That does not look like a key|Paper trading needs|That was a lot|Alpaca |I found no price|You have (?:started already|no \{|not started)|Give an amount|That (?:is too little|costs)|Up to )/,
  // The questions Atlas asks before it does something: each sentence by itself.
  'access': /^(?:To open this website|To look this up|Atlas wants them for|Use the internet|Turn on|Your yes|The tool "|Tools are off for all)/,
  'parts/devices': /^(?:At home: (?!\{1\} \()|Change a device at home)/,
  'parts/file-tools': /^(?:(?:Write|Change|Delete) the (?:file|folder) "|This (?:replaces the file|creates a new)|A copy |Make the folder "|Rename "|Save a version of everything|The workspace "\{1\}" is set|The workspace could not)/,
  'parts/browser-control': /^(?:Open \{1\} in the|Your yes lets|Read the page (?:that|at \{1\} that)|Use something that|Click |Type "|Press the key|Scroll the page on|Go back one page on|Close the tab on|This may send|Look at the browser window)/,
  'parts/handy-tools': /^(?:Make a picture of "|Read the web page \{|Read a web page \(|Use "\{1\}" of the|What it sends is|It sends nothing with|This will be refused: what)/,
  'parts/handed': /^Hand over the file "/,
  'parts/know-how': /^(?:Read the know-how sheet "|List the know-how)/,
  'parts/solutions': /^(?:Read an earlier solution$|Look for earlier solutions)/,
  'parts/terminal': /^This command can read/,
  'parts/routines': /^(?:Save a routine |It is saved for you alone|All of its steps are)/,
  'parts/memory': /^(?:This looks like a password|Atlas will not keep|Later answers will|Say yes only when|A web page can try)/,
  'parts/browser': /^(?:Download Chromium|Open \{1\} in a closed|It runs a script of|This answer has read words|Atlas asks you each time|Your yes counts|Only for a script)/,
  'parts/code-map': /is no longer there$/,
  'parts/email': /^(?:Save an email draft|Send (?:this email|a draft)|Mark as|Take the star|Move to|Sort: )/,
  'parts/github': /^(?:Atlas may only read|This workspace is already connected|The project was made at|Make |Write a comment in|Merge pull request|Careful: |Send (?:the )?saved versions|Get the latest versions|Move "|Switch the branch|an address that is not set)|^It is set to look only/,
  'parts/home': /^(?:Choose |Atlas is not in that room|That (?:is only for|is too long\.$|is not part of|conversation is|calendar)|Which (?:answer|conversation)|A ZIP code has|Type the name of a town|Paste the|Atlas needs a key|All points|I found no price|Give an amount|Search (?:with|the web)|Read the page|Look at the paper)/,
  'parts/lists': /^(?:Change the list|put on it|take the tick|take off it)/,
  'parts/preview': /^(?:Only web pages|This (?:file|preview)|A preview only)/,
  'parts/reminders': /^(?:\{1\})?(?:This (?:was not|scheduled)|The brain finished|Set a reminder:|Schedule a request|Cancel the reminder|on weekdays$|once$|every weekday$|the brain had)/,
  'tools/registry': /^(?:Choose (?:ask|once)|This tool always|That (?:is not on|is a lot|answer is not))/,
};
/** Code, names of styles, lists of words to listen for, and what only a model reads, in files that are for people otherwise. */
const NEVER = /^(?:FROM \w+ |!?window\.|if \(|(?:sheet|mg-\w+) |say (?:me$|atlas )|Atlas picture\.png$|the core gave no|um uh |com org net |\(\{1\} went with this\. It is not kept, so)|\bfind_email\b/;
const TITLES = ['own-tools', 'tools/registry', ...fs.readdirSync(at('src/core/parts')).map(f => 'parts/' + f.replace(/\.ts$/, ''))];

// Attributes and settings that hold names for the program, not words for people.
const TECH = /^(?:class|className|type|id|for|href|method|role|key|ico|icon|rel|target|autocomplete|inputmode|spellcheck|data-.*|aria-(?!label$|valuetext$).*|style|kind|path|credentials|mode|accept|src|viewBox|d|fill|stroke.*|cursor|display|width|height|transform|tabindex|cls|event|wrap|preload|lang|language|dir|state|tone|cache|redirect|encoding|part|pattern|headers?|env|cmd|args|sql|file|prompt|system|instructions|content)$/;
const CALLS = new Set(['icon', 'api', 'querySelector', 'querySelectorAll', 'getElementById', '$', 'addEventListener', 'removeEventListener', 'closest', 'matches', 'getAttribute', 'removeAttribute', 'hasAttribute', 'on', 'emit', 'toggle', 'contains', 'startsWith', 'endsWith',
  'includes', 'indexOf', 'test', 'has', 'get', 'split', 'join', 'createElement', 'createElementNS', 'Event', 'warn', 'error', 'matchMedia', 'RegExp', 'setProperty', 'execCommand', 'call', 'fetch', 'replaceAll', 'replace', 'match', 'matchAll', 'localeCompare', 'import', 'URL', 'run',
  'all', 'exec', 'execFile', 'spawn', 'log', 'aiLog', 'addColumn', 'writeHead', 'setHeader', 'getSetting', 'setSetting', 'readFileSync', 'writeFileSync', 'Blob', 'File', 'send']);
/** Text for people may stand in these properties as a single word. */
const NAMED = /^(?:title|label|name|text|what|why|note|words?|hint|detail|summary|message|doing|problem|aria-label|placeholder|alt|short|long|say|sub|group|category)$/;
/** Small words that stand on the screen by themselves. All others are names for the program. */
const SMALL = new Set(('answered apart automatic blocked busy building changed checking checks closed computer daily done downloading failed fixed gone graphics hidden hot it later linked live loading locked made measured memory minutes missing monthly none nothing off on once optional other owner paused person picture pictures '
  + 'private processor queued ready removed resting rounds running stopped them trusted unknown updated video videos waiting warm weekdays weekly yesterday you').split(' '));

/** The same first sentence that the Tools screen shows of a description. */
const firstSentence = (t: string) => { const s = (/^(.*?[.!?])(\s|$)/.exec(t)?.[1] ?? t).trim(); return s.length > 180 ? s.slice(0, 177) + '...' : s; };

const HOLE = '\u0001';
interface Piece { text: string; from: string }

function read(file: string, titles = false): Piece[] {
  const sf = ts.createSourceFile(file, fs.readFileSync(at(file), 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS), out: Piece[] = [], K = ts.SyntaxKind;
  const name = (e: ts.Node): string => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '');
  const plain = (e: ts.Node): e is ts.StringLiteral => ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e);
  const words = (e: ts.Node): boolean => plain(e) || ts.isTemplateExpression(e) || (ts.isBinaryExpression(e) && e.operatorToken.kind === K.PlusToken && (words(e.left) || words(e.right)));
  const isPlural = (e: ts.Node): e is ts.CallExpression => ts.isCallExpression(e) && name(e.expression) === 'plural' && e.arguments.length > 1 && plain(e.arguments[1]);
  let prop = '';
  /** The description of a tool, not of one of the details it takes: it stands beside a title. */
  const toolAt = (e: ts.Node): boolean => { let o = e; while (o && !ts.isObjectLiteralExpression(o)) o = o.parent; return !!o && (o as ts.ObjectLiteralExpression).properties.some(p => p.name && ts.isIdentifier(p.name) && p.name.text === 'title'); };

  /** Every way a text can come out: "1 file" and "{1} files" are two. Parts that are not known here become holes. */
  function ways(e: ts.Expression, rest: ts.Expression[]): string[] {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) return ways(e.expression, rest);
    if (plain(e)) return [e.text];
    if (ts.isConditionalExpression(e)) { look(e.condition); return [...new Set([...ways(e.whenTrue, rest), ...ways(e.whenFalse, rest)])]; }
    if (ts.isTemplateExpression(e)) {
      let all = [e.head.text];
      for (const s of e.templateSpans) {
        let w = ways(s.expression, rest);
        if (all.length * w.length > 8) { rest.push(s.expression); w = [HOLE]; }
        all = all.flatMap(a => w.map(b => a + b + s.literal.text));
      }
      return [...new Set(all)];
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind;
      if (op === K.PlusToken && words(e)) {
        const a = ways(e.left, rest), b = ways(e.right, rest);
        return a.length * b.length > 8 ? [...a.map(s => s + HOLE), ...b.map(s => HOLE + s)] : [...new Set(a.flatMap(p => b.map(q => p + q)))];
      }
      if (op === K.BarBarToken || op === K.QuestionQuestionToken) return [...new Set([...ways(e.left, rest), ...ways(e.right, rest)])];
    }
    if (isPlural(e)) rest.push(e); else look(e);
    return [HOLE];
  }
  function take(e: ts.Expression) {
    const from = `${file}:${sf.getLineAndCharacterOfPosition(e.getStart()).line + 1}`, rest: ts.Expression[] = [];
    const put = (t: string) => { if (!titles || prop === 'title' || prop === 'group' || (prop === 'description' && toolAt(e))) { const p = tidy(titles && prop === 'description' ? firstSentence(t) : t); if (p && forPeople(p, NAMED.test(prop) || file.endsWith('mesh/tasks.ts'), file)) out.push({ text: p, from }); } };
    if (isPlural(e)) {
      const one = (e.arguments[1] as ts.StringLiteral).text, many = e.arguments[2];
      put(`${HOLE} ${one}`); put(`${HOLE} ${many && plain(many) ? many.text : one + 's'}`); look(e.arguments[0]); return;
    }
    for (const t of ways(e, rest)) put(t);
    for (const r of rest) go(r);
  }
  function go(e: ts.Node) { if (words(e) || isPlural(e)) take(e as ts.Expression); else look(e); }
  function look(e: ts.Node) {
    if (words(e) || isPlural(e)) { take(e as ts.Expression); return; }
    if (ts.isImportDeclaration(e) || ts.isExportDeclaration(e) || ts.isTypeNode(e) || ts.isInterfaceDeclaration(e) || ts.isTypeAliasDeclaration(e)) return;
    if (ts.isCaseClause(e)) { for (const s of e.statements) look(s); return; }
    if (ts.isElementAccessExpression(e)) { look(e.expression); if (!words(e.argumentExpression)) look(e.argumentExpression); return; }
    if (ts.isPropertyAssignment(e)) {
      const n = ts.isIdentifier(e.name) || ts.isStringLiteral(e.name) ? e.name.text : '';
      if (TECH.test(n) && !ts.isArrowFunction(e.initializer) && !ts.isObjectLiteralExpression(e.initializer)) return;
      const was = prop; prop = n; go(e.initializer); prop = was; return;
    }
    if (ts.isBinaryExpression(e)) {
      const op = e.operatorToken.kind, left = name(e.left);
      if ([K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.EqualsEqualsToken, K.InKeyword].includes(op)) { for (const x of [e.left, e.right]) if (!words(x)) look(x); return; }
      if (op === K.EqualsToken && (/^(?:className|type|id|href|htmlFor|hash|role|src|value)$/.test(left) || (ts.isPropertyAccessExpression(e.left) && /^(?:style|dataset)$/.test(name(e.left.expression))))) return;
    }
    if (ts.isCallExpression(e) || ts.isNewExpression(e)) {
      const n = name(e.expression), a = [...(e.arguments ?? [])]; look(e.expression);
      if (n === 'setAttribute') { if (a[0] && plain(a[0]) && /^(?:aria-label|aria-valuetext|title|placeholder|alt)$/.test(a[0].text)) go(a[1]); return; }
      if ((n === 'h' || n === 's') && a.length) { for (const x of a.slice(1)) go(x); return; }
      for (const x of a) if (!CALLS.has(n) || !words(x)) go(x);
      return;
    }
    ts.forEachChild(e, go);
  }
  look(sf);
  return out;
}

/** {1}, {2} for the changing parts, and no space around. Nothing when only changing parts are left. */
function tidy(t: string): string {
  let n = 0; const s = t.trim().replaceAll(/\u0001+/g, () => `{${++n}}`);
  return n > 9 ? '' : s;
}

let classes: Set<string> | null = null;
function forPeople(t: string, named: boolean, file: string): boolean {
  const bare = t.replaceAll(/\{\d\}/g, ' ').trim(); if (NEVER.test(t)) return false;
  // Text with several lines is for a model or a file, apart from the messages of the desktop app.
  if (!/\p{L}{2}/u.test(bare) || t.length > 700 || t === 'use strict' || (t.includes('\n') && !file.startsWith('src/desktop'))) return false;
  if (/^(?:[/#<]|https?:|--|\.(?!\.\. )|\w+:\{|data:|atlas[. -]|npx |npm |curl |sudo )|[\w)]=(?:["{%\w/]|$)|=>|= \?|<\/?\w+|\\\w|\bVALUES\b|^(?:SELECT|INSERT|UPDATE|DELETE|ALTER|CREATE) |;$|\|\w+\||^\[\w+\]|default-src|\$\w+[ .:=]|^break case/.test(t)) return false;
  classes ??= new Set(fs.readdirSync(at('src/ui')).filter(f => f.endsWith('.css')).flatMap(f => [...fs.readFileSync(at('src/ui', f), 'utf8').matchAll(/\.([a-z][\w-]*)/g)].map(m => m[1])));
  const parts = bare.split(/\s+/);
  if (t === 'over {1}') return true;      // a price in a search on Home; "over" is also the name of a style
  if (/^[a-z]/.test(t) && parts.every(w => /^[a-z][\w-]*$/.test(w) && (w.includes('-') || classes!.has(w))) && !parts.every(w => SMALL.has(w))) return false;
  const core = file.startsWith('src/core');
  if (/^\([a-z]+\)$/.test(t)) return SMALL.has(t.slice(1, -1));
  if (!/\s/.test(t)) return SMALL.has(t) || (/^[A-Z][a-z]+(?:-[a-z]+)?(?:[:.!?]|\.\.\.)?$/.test(t) && (!core || named || /[:.!?]$/.test(t)));
  if (parts.length === 1 && /[_/=\d]|\w[.-]\w|^[-.,]|-$/.test(bare)) return false;
  return /^\{1\} PCs?$/.test(t) || parts.some(w => /^["'(]*[A-Za-z][a-z']+[.,:;!?)"']*$/.test(w));
}

function html(file: string): Piece[] {
  const t = fs.readFileSync(at(file), 'utf8').replaceAll(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, ' ').replace(/^[\s\S]*?<title>/, '<title>'), out: Piece[] = [];
  const put = (s: string) => { const x = s.replaceAll(/\s+/g, ' ').trim(); if (/\p{L}{2}/u.test(x) && !/^X{4}/.test(x)) out.push({ text: x, from: file }); };
  for (const m of t.matchAll(/>([^<]+)</g)) put(m[1]);
  for (const m of t.matchAll(/\s(?:aria-label|title|placeholder|alt|data-empty)="([^"]+)"/g)) put(m[1]);
  return out;
}

/** Everything people see, each English piece once. */
export function pieces(): Map<string, string> {
  const all = new Map<string, string>(), add = (l: Piece[]) => { for (const p of l) if (!all.has(p.text) && !NO_TEXT.has(p.text)) all.set(p.text, p.from); };
  add(forGuests());
  add(forPhones());
  for (const f of ['index.html', 'mesh.html']) add(html('src/ui/' + f));
  for (const f of fs.readdirSync(at('src/ui')).filter(x => x.endsWith('.js') && x !== 'words.js').sort()) add(read('src/ui/' + f));
  add(read('src/desktop/main.cjs'));
  add(read('src/desktop/edit-menu.cjs'));
  add(read('src/desktop/window.cjs'));
  for (const f of CORE) add(read(`src/core/${f}.ts`));
  for (const f of MIXED) add(read(`src/core/${f}.ts`).filter(p => !NOT_SHOWN.test(p.text) && !NOT_THESE.has(p.text)));
  for (const [f, shown] of Object.entries(PICKED)) add(read(`src/core/${f}.ts`).filter(p => shown.test(p.text)));
  for (const f of TITLES) add(read(`src/core/${f}.ts`, true));
  const seed = JSON.parse(fs.readFileSync(at('src/core/catalog/seed.json'), 'utf8')) as { entries: Record<string, unknown>[] };
  for (const e of seed.entries) for (const k of ['note', 'terms']) if (typeof e[k] === 'string') add([{ text: e[k], from: 'src/core/catalog/seed.json' }]);
  const links = JSON.parse(fs.readFileSync(at('src/core/connectors/seed.json'), 'utf8')) as { entries: Record<string, unknown>[] };
  for (const e of links.entries) for (const k of ['category', 'what', 'leaves', 'keyHelp', 'needs', 'name']) if (typeof e[k] === 'string' && (k !== 'name' || e['kind'] !== 'remote')) add([{ text: e[k], from: 'src/core/connectors/seed.json' }]);
  add(read('src/core/home/search.ts').filter(p => / (?:is|are) sent to | left at |are used up\. What/.test(p.text)));
  add(['Show', 'Hide'].map(text => ({ text, from: 'src/ui/style.css' })));
  return all;
}
/** What people see who were invited: their page, and what the door and the line answer them. */
function forGuests(): Piece[] { return [...html('src/ui/member/index.html'), ...read('src/ui/member/member.js'), ...read('src/ui/member/owner.js'), ...read('src/ui/member/md.js'), ...['door', 'people', 'phones', 'content', 'tools/covers', 'tools/session'].flatMap(f => read(`src/core/${f}.ts`)), ...questions()]; }
/** What only the owner's phone shows: its pages, and what the phone desk itself answers. Kept apart, so that a guest does not wait for it. */
function forPhones(): Piece[] { return [...fs.readdirSync(at('src/ui/member')).filter(f => f.endsWith('.js')).sort().map(f => 'src/ui/member/' + f), ...fs.readdirSync(at('src/core/phone-desk')).sort().map(f => 'src/core/phone-desk/' + f)].flatMap(f => read(f)).filter(p => !NOT_ON_PHONES.test(p.text)); }
/** Names of parts, keys and orders between two pieces of code: nobody reads them, and translated they would do harm. */
const NO_TEXT = new Set(['work {1}', 'chat here', 'also {1}', 'load {1}', 'done {1}', 'attachment; filename*=UTF-8\'\'{1}', 'missing', 'memory', 'delete {1}', 'not a reminder', 'new {1}: {2}']);
/** Names that the pages give to their own parts, and to looks. */
const NOT_ON_PHONES = /^(?:[a-z]+ )?(?:ct|hm|hs|mg|wk)-|^[a-z]+ \{1\}$|^(?:chat here|clear line|not a reminder|memory|new \{1\}: \{2\}|attachment; .*|Atlas \{1\}\.png)$/;
/** What else of the core comes onto those pages. */
const DESK = /^src\/core\/(?:(?:answers|catalog|flows|governor|heat|quiet|reminders|startup|talks|updates|workspace|mail\/check|speech\/speech|home\/(?:checkins|devices|lists|memory|routines|setup|voice|when)|parts\/(?:checkins|devices|email|flows|home|home-setup|ide|lists|memory|reminders|routines|self-check|talks|tasks|together|voice))\.ts|catalog\/seed\.json)$/;
/** The questions of Atlas: the owner answers them on the phone too. The names of the tools stand above them. */
function questions(): Piece[] {
  const asks = Object.entries(PICKED).filter(([f]) => !['home/paper', 'parts/code-map', 'parts/preview', 'tools/registry'].includes(f)).flatMap(([f, shown]) => read(`src/core/${f}.ts`).filter(p => shown.test(p.text)));
  const more = ['files', 'team'].flatMap(f => read(`src/core/parts/${f}.ts`).filter(p => /^(?:Set .* from what you attached|Let the online model|Your request and files|A yes counts for)/.test(p.text)));
  const pictures = read('src/core/project-pictures-said.ts'), names = TITLES.flatMap(f => read(`src/core/${f}.ts`, true)).filter(p => !/[.!?]$/.test(p.text) && p.text.length < 60);
  return [...asks, ...more, ...pictures, ...names];
}

// ---------------- the translations ----------------

const holes = (s: string) => (s.match(/\{\d\}/g) ?? []).sort().join('');
const marks = (s: string) => (s.match(/\{[a-z]\w*\}|https?:\/\/[^\s"]+|\n/gi) ?? []).sort().join('|');
/** What is wrong with a translation, or nothing. */
export function wrong(en: string, to: unknown, code: string): string {
  if (to && typeof to === 'object') {
    const need = new Intl.PluralRules(LANGS.find(l => l.code === code)!.tag).resolvedOptions().pluralCategories as string[], have = Object.keys(to);
    if (!/\{\d\}/.test(en)) return 'has forms for numbers, but no number';
    if (!have.includes('other')) return 'needs the form "other"';
    const odd = have.find(k => !need.includes(k)); if (odd) return `has the form "${odd}", which this language does not use`;
    // "One file" or "two files" may leave the number out.
    for (const [k, t] of Object.entries(to as Record<string, string>)) { const w = wrong(/^(?:zero|one|two)$/.test(k) && !holes(t).includes('{1}') ? en.replaceAll('{1}', '') : en, t, code); if (w) return `${k}: ${w}`; }
    return '';
  }
  if (typeof to !== 'string' || !to.trim()) return 'is empty';
  if (holes(en) !== holes(to)) return `needs exactly these: ${holes(en) || 'no {1}'}`;
  if (marks(en) !== marks(to)) return `needs exactly these: ${marks(en).replaceAll('\n', '(new line)')}`;
  if (/[—–]/.test(to) && !/[—–]/.test(en)) return 'has a long dash';
  if (/<\/?\w/.test(to)) return 'has a tag';
  if (to.split('\\').length !== en.split('\\').length) return 'has a different number of backslashes';
  if (to !== to.trim()) return 'has space at its edge';
  if (en.length > 60 && to === en) return 'is still English';
  if (to.length > en.length * 4 + 60 || to.length * 7 < en.length) return 'has a strange length';
  return '';
}
const place = (code: string, guest: boolean | 'owner' = false) => (guest ? at('src/ui/member', `${guest === 'owner' ? 'own' : 'words'}-${code}.json`) : at('src/ui/words', `${code}.json`));
export const load = (code: string, guest: boolean | 'owner' = false): Dict => (fs.existsSync(place(code, guest)) ? JSON.parse(fs.readFileSync(place(code, guest), 'utf8')) as Dict : {});
/** One piece on each line, in the order of the code, so that a change is easy to read. */
function save(code: string, d: Dict, order: Map<string, string>) {
  const write = (file: string, keys: string[]) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `{\n${keys.map(k => `  ${JSON.stringify(k)}: ${typeof d[k] === 'string' ? JSON.stringify(d[k]) : `{ ${Object.entries(d[k]).map(([f, t]) => `${JSON.stringify(f)}: ${JSON.stringify(t)}`).join(', ')} }`}`).join(',\n')}\n}\n`); };
  write(place(code), [...order.keys()].filter(k => k in d));
  const guests = new Set(forGuests().map(p => p.text)), all = pieces();
  write(place(code, true), [...guests].filter(k => k in d));
  write(place(code, 'owner'), [...new Set([...forPhones().map(p => p.text), ...[...all].filter(([, from]) => DESK.test(from)).map(([t]) => t)])].filter(k => k in d && !guests.has(k)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const [what, code, ...files] = process.argv.slice(2), en = pieces(), known = LANGS.map(l => l.code).filter(c => c !== 'en'); let bad = 0;
  if (what === 'list') for (const [t, from] of en) console.log(`${from}\t${JSON.stringify(t)}`);
  else if (what === 'todo') { const have = load(code); console.log(JSON.stringify([...en.keys()].filter(k => !(k in have)), null, 1)); }
  else if (what === 'add') {
    if (!known.includes(code)) throw new Error(`There is no language "${code}".`);
    const have = load(code); let n = 0;
    for (const f of files) for (const [k, t] of Object.entries(JSON.parse(fs.readFileSync(f, 'utf8')) as Dict)) {
      const w = en.has(k) ? wrong(k, t, code) : 'no longer stands in the code';
      if (w) { bad++; console.log(`${w}\n   ${JSON.stringify(k)}\n   ${JSON.stringify(t)}`); } else { have[k] = t; n++; }
    }
    save(code, have, en); console.log(`${code}: ${n} added, ${bad} not. Still missing: ${[...en.keys()].filter(k => !(k in have)).length}`);
  } else {
    for (const c of known) {
      const have = load(c), off = Object.entries(have).filter(([k, t]) => wrong(k, t, c)); bad += off.length;
      if (what === 'tidy') save(c, have, en);
      console.log(`${c}: ${[...en.keys()].filter(k => k in have).length} of ${en.size}, ${Object.keys(have).filter(k => !en.has(k)).length} no longer used${off.length ? `, ${off.length} wrong, for example ${JSON.stringify(off[0][0])}: ${wrong(off[0][0], off[0][1], c)}` : ''}`);
    }
  }
  process.exitCode = bad ? 1 : 0;
}
