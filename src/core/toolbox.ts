// Which tools a brain is told about, and how much of its memory is kept free for the answer.
//
// A model can only keep so much in mind at once (its "memory"). Describing every tool and every connector to it, and
// then handing it a long web page, can fill all of that, and nothing is left to answer with. So:
//   - when all tools fit easily, all are described, as always;
//   - otherwise only the ones this request seems to need are, and one small extra tool, "more_tools", lets the model
//     fetch any of the others the moment it needs them;
//   - long answers of tools are shortened, for the model only, so that there is always room left for its own words.
// Nothing here decides what a brain MAY use. That is registry.ts, and only tools it already offers ever get here.
import type { ChatMessage } from './brains/types.ts';
import type { ToolDef } from './tools/types.ts';

export const MORE = 'more_tools';
const TOOL_SHARE = 0.4;             // at most this much of a model's memory goes to describing tools
const EASY_SHARE = 0.15;            // in a small memory, all tools are described only when they take no more than this
const ROOMY = 24_000;               // from this size on, TOOL_SHARE is the only limit
const OPEN_SHARE = 0.25;            // what one use of more_tools may add

type Want = { useTools?: boolean | string[]; workspaceId?: string; toolShare?: number; messages?: ChatMessage[]; opened?: string[] };

/** What a brain is told about one tool, kept short: long descriptions from connectors are cut. */
export function slim(t: ToolDef) {
  const short = (v: unknown, n: number) => (typeof v === 'string' && v.length > n ? v.slice(0, n - 1).trimEnd() + '…' : v);
  const properties: Record<string, any> = {};
  for (const [k, p] of Object.entries(t.parameters.properties ?? {})) properties[k] = p && typeof p === 'object' && 'description' in p ? { ...p, description: short((p as any).description, 240) } : p;
  return { name: t.name, description: short(t.description, t.group === 'Connectors' ? 400 : 1200) as string, parameters: { ...t.parameters, properties } };
}
/** Roughly how many tokens a tool's description costs: about one for every three characters. */
const cost = (t: ToolDef) => Math.ceil(JSON.stringify(slim(t)).length / 3) + 12;
const total = (l: ToolDef[]) => l.reduce((n, t) => n + cost(t), 0);

/** The tools that fit, the most useful for this request first. Tools asked for by name always come first, then `first` in its order. */
export function fitTools(all: ToolDef[], job: Want, ctx: number, first: string[] = []): ToolDef[] {
  const order = job.workspaceId ? ['Files', 'Code map', 'Commands', 'Browser', 'Everyday', 'Helpers', 'Pictures', 'Your own tools', 'Reminders', 'Lists', 'Email', 'Web', 'Connectors', 'Browser control'] : ['Everyday', 'Email', 'Pictures', 'Reminders', 'Lists', 'Your own tools', 'Web', 'Files', 'Commands', 'Browser control', 'Connectors'];
  const named = new Set(Array.isArray(job.useTools) ? job.useTools.map(s => s.toLowerCase()) : []);
  const early = new Map(first.map((n, i) => [n, i - first.length]));
  const rank = (t: ToolDef) => (named.has(t.name) ? -1e6 : early.get(t.name) ?? (order.indexOf(t.group) < 0 ? order.length - 1.5 : order.indexOf(t.group)));
  let left = Math.floor(ctx * (job.toolShare ?? TOOL_SHARE));
  const keep = new Set<ToolDef>();
  for (const t of [...all].sort((x, y) => rank(x) - rank(y))) { const c = cost(t); if (c <= left) { keep.add(t); left -= c; } }
  return all.filter(t => keep.has(t));
}

// ---------- what a request seems to need

/** Whether what somebody wrote seems to be about a set of tools. */
export const seems = (group: string, text: string) => SIGNS.some(([g, re]) => g === group && re.test(text));
const SIGNS: [string, RegExp][] = [
  ['Web', /https?:\/\/|\bwww\.|\b[\w-]+\.(?:com|org|net|edu|gov|info|tv|co|io|news|uk|de|fr|es|it|nl|ca|au|eu)\b|\b(?:web ?sites?|web ?pages?|home ?page|online|internet|headlines?|news|browse|look (?:it |this |that )?up|weather|forecast)\b/i],
  ['Email', /\b(?:e-?mails?|e-?mailed|inbox|mailbox(?:es)?|mails?|unread|repl(?:y|ies) to|write (?:back )?to|newsletters?|gmail|drafts?|archive|promised?|invoices?|bills?|(?:did|has) (?:\w+ ){1,3}(?:write|written|say|said|answer(?:ed)?|sent|send|want|promise)|write \w+ (?:that|an answer))\b|[\w.+-]+@[\w-]+\.\w/i],
  ['Reminders', /\b(?:remind(?:er|ers|s)?|alarms?|timers?|schedule[ds]?|every (?:day|week|month|morning|evening|hour)|don'?t (?:let me )?forget)\b/i],
  ['Lists', /\b(?:(?:my|the|our|a new|to-?do|todo|shopping|grocery|packing) lists?|groceries|to-?dos?)\b/i],
  ['Pictures', /\b(?:pictures?|images?|photos?|draw(?:ing)?|paint(?:ing)?|illustrat\w+|logos?|wallpapers?|sketch)\b/i],
  ['Files', /\b(?:files?|folders?|workspaces?|documents?|director(?:y|ies))\b|\b[\w-]+\.(?:txt|md|js|ts|py|html|css|json|csv|pdf|docx?)\b/i],
  ['Code map', /\b(?:code ?base|source code|functions?|class(?:es)?|refactor|call(?:s|ed|ers)|where is .{1,40} (?:defined|used))\b/i],
  ['Commands', /\b(?:commands?|terminal|run|install|build|compile|npm|git|powershell|bash|tests?)\b/i],
  ['Browser', /\b(?:browsers?|chromium|chrome|local ?host|dev server|servers?|web ?apps?|end.to.end|e2e|playwright|puppeteer|react|vue|svelte|vite|next\.?js)\b/i],
  ['Browser control', /\b(?:brave|(?:my|a|the|real) browser|in (?:chrome|edge|chromium|vivaldi)|browser window|log(?:ged)? ?in(?:to)?|sign(?:ed)? in(?:to)?|fill (?:in|out)|click(?:ing)?|(?:go|navigate) to [\w-]+\.[a-z]{2,}|(?:shopping )?(?:cart|basket)|library books?|my (?:\w+ )?(?:orders?|bookings?|appointments?|subscriptions?|accounts?)|on (?:the|their|my) (?:web ?)?(?:site|account))\b/i],
  ['GitHub', /\b(?:git ?hub|pull requests?|issues?|repo(?:sitor(?:y|ies))?|push|commits?|merge)\b/i],
  ['Helpers', /\b(?:helpers?|sub-?agents?|agents|second opinion|double.?check)\b/i],
  ['Smart home', /\b(?:smart home|lights?|lamps?|plugs?|heating|thermostat|blinds?|curtains?|garage|(?:turn|switch) (?:\w+ ){0,4}(?:on|off)|temperature (?:in|of)|unlock(?:ed)?|locked)\b/i],
  ['Your own tools', /\b(?:my (?:own )?tools?|new tool|suggest a tool)\b/i],
];
const DULL = new Set('the and for are you now can not but has had was its our out all any how who why get got let may new one two see use about after also anything back been before connector connectors could does each find first from gets give gives have here into just like list make more most need only other over please send show some something tell text than that their them then there these they thing things this tool tools used uses using want what when where which will with would your'.split(' '));
const wordsOf = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(w => !DULL.has(w)));

/** The name of a connector, from the title its tools carry ("mail: send_message"). */
const connectorOf = (t: ToolDef) => (t.group === 'Connectors' ? t.title.split(':')[0].trim() : '');
const setOf = (t: ToolDef) => connectorOf(t) || t.group;
const says = (text: string, name: string) => !!name && (' ' + text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ').includes(' ' + name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ');

/** How well a tool matches some words. 0: not at all. The set it belongs to and its own name count most. */
function match(t: ToolDef, text: string, words: Set<string>): number {
  let n = says(text, t.name) ? 20 : 0;
  if (says(text, setOf(t))) n += 10;
  const title = wordsOf(t.title), about = wordsOf(t.description.slice(0, 400));
  for (const w of words) { if (title.has(w)) n += 4; else if (about.has(w)) n += 1; }
  return n;
}

/** The names of the tools this request seems to need, best first. Only what the person wrote counts, never what a page or a tool said. */
export function wanted(all: ToolDef[], job: Want): string[] {
  const asked = (job.messages ?? []).filter(m => m.role === 'user').slice(-3).map(m => m.content.length > 6000 ? m.content.slice(0, 4000) + '\n' + m.content.slice(-2000) : m.content);
  const text = asked.join('\n'), words = wordsOf(text);
  const signs = new Set(SIGNS.filter(([, re]) => re.test(text)).map(([g]) => g));
  const always = new Set(job.workspaceId ? ['Everyday', 'Files', 'Code map', 'Commands'] : ['Everyday']);
  const used = new Set((job.messages ?? []).flatMap(m => m.toolCalls ?? []).map(c => c.name));
  const score = (t: ToolDef) => {
    if (used.has(t.name)) return 100;
    if (t.name === 'look_up') return 45;      // only there in a chat, where hardly any question says that it needs the web
    const m = match(t, text, words);
    if (signs.has(t.group)) return 50 + m;
    if (always.has(t.group)) return 30 + m;
    return m >= 4 ? m : 0;
  };
  return all.map(t => [t.name, score(t)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([n]) => n);
}

/** The sets of tools that are not described right now, in a few words each. */
function setsLine(rest: ToolDef[], most = 1100, each = 5): string {
  const sets = new Map<string, ToolDef[]>();
  for (const t of rest) sets.set(setOf(t), [...(sets.get(setOf(t)) ?? []), t]);
  const out: string[] = []; let size = 0, missed = 0;
  for (const [name, l] of sets) {
    const titles = l.map(t => (connectorOf(t) ? t.title.slice(t.title.indexOf(':') + 1).trim() : t.title));
    let line = titles.slice(0, each).join(', ').slice(0, 130);
    if (titles.length > each) line += ', and more';
    const s = `${connectorOf(l[0]) ? 'connector ' : ''}"${name}" (${line})`;
    if (size + s.length > most) { missed++; continue; }
    out.push(s); size += s.length;
  }
  return out.join('; ') + (missed ? `; and ${missed} more, to be found by saying what is needed` : '');
}

/**
 * What to tell the brain about in this round. left: sets this request seems to need that found no room, for the person
 * to know about. Tools that are only waiting to be fetched are not "left out".
 */
export function choose(all: ToolDef[], job: Want, ctx: number): { tools: ToolDef[]; left: string[] } {
  if (!all.length) return { tools: [], left: [] };
  const room = ctx * (job.toolShare ?? TOOL_SHARE);
  if (Array.isArray(job.useTools) || all.some(t => t.name === MORE)) return cut(all, fitTools(all, job, ctx));
  if (total(all) <= Math.min(room, ctx * (ctx >= ROOMY ? TOOL_SHARE : EASY_SHARE))) return { tools: all, left: [] };
  const first = [...new Set([...(job.opened ?? []), ...wanted(all, job)])], pick = new Set(first);
  const need = all.filter(t => pick.has(t.name));
  // The extra tool is paid for first: without it, everything not described here would be out of reach.
  const most = cost(moreTool(all));
  if (most > room) return cut(need, fitTools(need, job, ctx, first));
  const tools = fitTools(need, { ...job, toolShare: (room - most) / ctx }, ctx, first);
  const rest = all.filter(t => !tools.includes(t));
  return { tools: rest.length ? [...tools, moreTool(rest)] : tools, left: cut(need, tools).left };
}
const cut = (need: ToolDef[], tools: ToolDef[]) => ({ tools, left: [...new Set(need.filter(t => !tools.includes(t)).map(setOf))] });

/** short: for a small model, which gets few tools and reads little (small.ts). */
export function moreTool(rest: ToolDef[], short = false): ToolDef {
  return {
    name: MORE, title: 'Get more tools', group: 'Everyday', risk: 'look', everyone: true,
    description: short ? `Gets you a tool that is not listed here. There are: ${setsLine(rest, 600, 2)}.` : `Gets you tools that are not listed here yet. If the tool you need is missing, use this first and then use the tool; never say you cannot do something before trying this. Not listed yet: ${setsLine(rest)}.`,
    parameters: { type: 'object', required: ['need'], properties: { need: { type: 'string', description: 'The name of a set from the list, or a few words saying what you need to do.' } } },
    run: async () => '',      // never run through the registry: see open() below
  };
}

/** The brain used more_tools. Gives the names to describe from now on (newest first) and what the brain is told. */
export function open(all: ToolDef[], need: unknown, opened: string[], ctx: number): { opened: string[]; text: string } {
  const text = typeof need === 'string' ? need.slice(0, 400) : '', words = wordsOf(text);
  const signs = new Set(SIGNS.filter(([, re]) => re.test(text)).map(([g]) => g));
  let hits = all.map(t => [t, match(t, text, words) + (signs.has(t.group) ? 5 : 0)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]);
  // A clear match (a set or a tool by its name) is not mixed with tools that merely share a word with it.
  if (hits.length && hits[0][1] >= 10) hits = hits.filter(([, s]) => s >= 5);
  if (!hits.length) return { opened, text: `No tool matches that. There is: ${setsLine(all)}. Ask again with one of these names, or answer without a tool.` };
  let left = Math.floor(ctx * OPEN_SHARE); const got: ToolDef[] = [], also: ToolDef[] = [];
  for (const [t] of hits) { const c = cost(t); if (c <= left || !got.length) { got.push(t); left -= c; } else also.push(t); }
  const names = got.map(t => t.name);
  return { opened: [...names, ...opened.filter(n => !names.includes(n))].slice(0, 64),
    text: `You can use these now: ${got.map(t => `${t.name} (${t.title})`).join(', ')}.` + (also.length ? ` There was no room for: ${also.slice(0, 20).map(t => t.name).join(', ')}. Ask for one by its name if you need it.` : '') };
}

// ---------- room for the answer

/** Roughly how many tokens a text takes. Letters outside plain English take about one each. */
export function tokens(text: string): number {
  let far = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 0x24f) far++;
  return Math.ceil((text.length - far) / 3.2 + far);
}
const weigh = (m: ChatMessage) => tokens(m.content ?? '') + (m.thought ? tokens(m.thought) : 0) + (m.toolCalls?.length ? tokens(JSON.stringify(m.toolCalls)) : 0) + 8;
/** Roughly how many tokens a conversation takes, what the model wrote into its requests for tools included. */
export const weightAll = (l: ChatMessage[]) => l.reduce((n, m) => n + weigh(m), 0);
/** Kept free for the answer, hidden thinking included. own: what the owner chose for this model, at most half of its memory. */
export const answerRoom = (ctx: number, maxTokens?: number, own?: unknown) => Math.min(maxTokens ?? Infinity, Math.max(256, typeof own === 'number' ? Math.min(own, Math.floor(ctx / 2)) : Math.min(12_288, Math.floor(ctx * 0.3))));

const CUT = '\n[The rest was left out here to save room. Use the tool again if you need it.]';
const KEEP = 300;                   // what is left of an older answer of a tool, at the least
const clip = (s: string, n: number) => (s.length <= n + CUT.length ? s : s.slice(0, n) + CUT);
const AGAIN = '[Left out here to save room: the same was read once more. If you do not see it, read it again.]', OLD = '[Left out here to save room: you wrote this file anew after reading it.]';
/** Answers of tools that say nothing the conversation does not have elsewhere: a sheet or a part of a file that was read again, and a file that was written anew since. Which note takes their place, by their number. */
function twice(msgs: ChatMessage[], newest: number): Map<number, string> {
  const calls = new Map(msgs.flatMap(m => m.toolCalls ?? []).map(c => [c.id, c])), gone = new Map<number, string>(), clean = (p: unknown) => String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  const about = msgs.map((m, i) => {
    const c = m.role === 'tool' ? calls.get(m.toolCallId!) : undefined; if (!c) return null;
    if (c.name === 'how_to') return { i, file: '', key: 'how_to ' + m.content, from: 0, to: 0, how: 'read' };
    if (c.name === 'write_file' || c.name === 'edit_file') return /^(?:Created|Replaced|Changed) /.test(m.content) ? { i, file: clean(c.args?.path), key: '', from: 0, to: 0, how: c.name } : null;
    const lines = c.name === 'read_file' ? /^[^\n]*, lines? (\d+)(?: to (\d+))? of \d+:/.exec(m.content) : null;
    return lines ? { i, file: clean(c.args?.path), key: 'file ' + clean(c.args?.path), from: Number(lines[1]), to: Number(lines[2] ?? lines[1]), how: 'read' } : null;
  }).filter(a => !!a);
  const reads = about.filter(a => a.how === 'read'), changed = (file: string, a: number, b: number) => !!file && about.some(w => w.how !== 'read' && w.file === file && w.i > a && w.i < b);
  for (const a of reads) {
    if (a.i >= newest) continue;
    if (a.file && about.some(w => w.how === 'write_file' && w.file === a.file && w.i > a.i)) { gone.set(a.i, OLD); continue; }
    // An earlier one that has it all stays where it is, as long as the file did not change; else the later one is the one to keep.
    if (reads.some(b => b !== a && b.key === a.key && b.from <= a.from && b.to >= a.to && !gone.has(b.i) && (b.i > a.i || !changed(a.file, b.i, a.i)))) gone.set(a.i, AGAIN);
  }
  return gone;
}
/** Stands where a long text was taken out of an older change to a file. A change that carries it was copied from here and is refused (see workspace tools). */
export const LEFT = '[Atlas left out the rest of this text here to save room. The file itself is complete: read it with read_file.]';
/** What a model wrote into a file earlier stands in the file. One wrote its page anew, carried all of it along for 17 rounds, and had no room left to finish. null: nothing long in it. */
function shortCalls(m: ChatMessage): ChatMessage | null {
  let cut = false; const less = (v: unknown) => (typeof v === 'string' && v.length > KEEP * 3 ? (cut = true, `${v.slice(0, KEEP / 2)}\n${LEFT}`) : v);
  const toolCalls = m.toolCalls?.map(c => (c.name === 'write_file' || c.name === 'edit_file' ? { ...c, args: Object.fromEntries(Object.entries(c.args ?? {}).map(([k, v]) => [k, k === 'path' ? v : less(v)])) } : c));
  return cut ? { ...m, toolCalls } : null;
}
const THOUGHTS = 4;                 // the thinking of this many rounds stays until nearly everything else has gone
const NEWEST = 6, AT_ONCE = 6, STEPS = 40;      // rounds that are never folded up; how many more there must be before it is done again, so that the start of the conversation stays the same for a while; how many lines are kept
const FOLDED = '\n\n[Atlas] Steps you already took for this request, shortened to save room. What you read then is gone, so read it again when you need it:\n', LOOKED = '- only looked at files';
/** Rounds of the present request that are over, folded into one line each. After 70 rounds the remains of old tries and
 *  readings filled the memory, and the page that had just been read was thrown out for them: a model read it 41 times and
 *  changed it from memory. A round with a file or a sheet that is still whole stays as it is. */
function fold(out: ChatMessage[], keep?: ChatMessage): ChatMessage[] {
  const on = out.findLastIndex(m => m.role === 'user' && !m.own); if (on < 0) return out;
  const rounds = out.map((m, i) => (i > on && m.role === 'assistant' && m.toolCalls?.length ? i : -1)).filter(i => i >= 0), old = Math.floor((rounds.length - NEWEST) / AT_ONCE) * AT_ONCE;
  if (old <= 0) return out;
  const lines: string[] = [], gone = new Set<number>();
  for (const [k, at] of rounds.slice(0, old).entries()) {
    const to = rounds[k + 1], answers = out.slice(at + 1, to).filter(m => m.role === 'tool');
    if (out[at] === keep || answers.some(m => worth(m.name) && m.content.length > KEEP + CUT.length)) continue;
    for (let i = at; i < to; i++) if (out[i].role === 'tool' || i === at || out[i].own) gone.add(i);
    // What was read is gone, and the list is said anew: only what was done and tried is worth a line.
    for (const c of out[at].toolCalls!) if (!worth(c.name) && !['keep_plan', 'search_files', 'list_files', 'code_outline'].includes(c.name)) {
      const said = answers.find(m => m.toolCallId === c.id)?.content.split('\n')[0].replace(/ (?:A copy of|This has not been tried yet)[^]*$/, '').slice(0, 160) ?? '', did = Array.isArray(c.args?.steps) ? `: ${c.args.steps.join(', ').slice(0, 120)}` : '';
      if (!said.startsWith('That did not work')) lines.push(`- ${c.name}${did}: ${said}`);
    }
  }
  if (!gone.size) return out;
  const at = out[on].content.indexOf(FOLDED), said = at < 0 ? out[on].content : out[on].content.slice(0, at), had = at < 0 ? [] : out[on].content.slice(at + FOLDED.length).split('\n').filter(l => l && l !== LOOKED);
  const note = FOLDED + ([...had, ...lines].slice(-STEPS).join('\n') || LOOKED);
  return out.map((m, i) => (i === on ? { ...m, content: said + note } : m)).filter((_, i) => !gone.has(i));
}
/** What goes first when room is short. The file that is being worked on was read first, so it went first, and a model read it again and again, twelve rounds long. */
const worth = (name?: string) => (name === 'read_file' ? 2 : name === 'how_to' ? 1 : 0);
/**
 * The conversation as the model gets it: when it would leave too little room for an answer, the answers of tools are
 * shortened: first what stands there twice, then trials and the like, then know-how, then files, each time older ones first. The list handed in is never changed. What people wrote is never shortened.
 */
export function makeRoom(msgs: ChatMessage[], limit: number): ChatMessage[] {
  const sum = (l: ChatMessage[]) => l.reduce((n, m) => n + weigh(m), 0);
  if (sum(msgs) <= limit || !msgs.some(m => m.role === 'tool')) return msgs;
  let out = [...msgs], over = sum(out) - limit, newest = out.findLastIndex(m => m.role === 'assistant' && !!m.toolCalls?.length);
  const set = (i: number, m: ChatMessage) => { over -= weigh(out[i]) - weigh(m); out[i] = m; };
  const shorten = (i: number, n: number, from: string) => { if (out[i].role === 'tool') set(i, { ...out[i], content: clip(from, n) }); };
  for (const [i, note] of twice(msgs, newest)) { if (over <= 0) break; if (msgs[i].content.length > note.length) set(i, { ...out[i], content: note }); }
  // What it thought goes next, but not the newest: that is why it does what it does now.
  const mind = out.map((m, i) => (m.thought ? i : -1)).filter(i => i >= 0), forget = (list: number[]) => { for (const i of list) { if (over <= 0) break; const { thought: _, ...rest } = out[i]; set(i, rest); } };
  forget(mind.slice(0, -THOUGHTS));
  // A page the model wrote and has not read since is the only copy it sees, so that one goes last.
  const lastly = out.findLastIndex((m, i) => i < newest && !!m.toolCalls?.some(c => c.name === 'write_file' && !out.slice(i).some(x => x.toolCalls?.some(r => r.name === 'read_file' && r.args?.path === c.args?.path)))), page = out[lastly];
  for (let i = 0; i < newest && over > 0; i++) { const s = i === lastly ? null : shortCalls(out[i]); if (s) set(i, s); }
  const pack = () => { if (over <= 0) return; out = fold(out, page); over = sum(out) - limit; newest = out.findLastIndex(m => m.role === 'assistant' && !!m.toolCalls?.length); };
  pack();
  // What the last three rounds found out is needed longer than a sheet that was read long ago.
  const late = out.map((m, i) => (m.role === 'assistant' && m.toolCalls?.length ? i : -1)).filter(i => i >= 0).at(-4) ?? 0, need = (i: number) => worth(out[i].name) + (i > late && late > 0 && !worth(out[i].name) ? 1 : 0);
  for (const i of out.slice(0, Math.max(0, newest)).map((m, i) => i).filter(i => out[i].role === 'tool').sort((a, b) => need(a) - need(b) || a - b)) { if (over <= 0) break; if (out[i].content.length > KEEP + CUT.length) shorten(i, KEEP, out[i].content); }
  const at = page ? out.indexOf(page) : -1, less = at >= 0 && over > 0 ? shortCalls(page) : null; if (less) set(at, less);
  if (over > 0) forget(out.map((m, i) => (m.thought ? i : -1)).filter(i => i >= 0).slice(0, -1));
  // Rounds whose files had to go as well have nothing left in them.
  pack();
  if (over <= 0) return out;
  // The newest answers share what is left: the largest length that still fits, the same for each.
  const full = out.map(m => m.content); let lo = KEEP, hi = Math.max(KEEP, ...full.slice(newest).map(c => c.length));
  while (hi - lo > 50) {
    const mid = (lo + hi) >> 1;
    for (let i = newest; i < out.length; i++) shorten(i, mid, full[i]);
    if (sum(out) <= limit) lo = mid; else hi = mid;
  }
  for (let i = newest; i < out.length; i++) shorten(i, lo, full[i]);
  return out;
}

/** What makeRoom left of the first messages of a conversation. */
export type Kept = { of: ChatMessage[]; out: ChatMessage[] };
const LESS = 0.75;
/**
 * makeRoom for a conversation that goes on. When something has to go, a good part goes at once, and that shorter version then
 * stands until the room is full again. Shortening a little more in every round changed the early part of the conversation each
 * time, and the model had to read all of it anew: about seven seconds a round, in long work half of all the time.
 */
export function steadyRoom(msgs: ChatMessage[], limit: number, kept?: Kept, less = LESS): { out: ChatMessage[]; kept?: Kept } {
  if (weightAll(msgs) <= limit || !msgs.some(m => m.role === 'tool')) return { out: makeRoom(msgs, limit) };
  if (kept && kept.of.length <= msgs.length && kept.of.every((m, i) => m === msgs[i])) {
    const out = [...kept.out, ...msgs.slice(kept.of.length)];
    if (weightAll(out) <= limit) return { out, kept };
  }
  // What the last round found out is not cut for that: then only as much goes as has to.
  const newest = msgs.findLastIndex(m => m.role === 'assistant' && !!m.toolCalls?.length), fresh = msgs.slice(newest + 1);
  let out = makeRoom(msgs, Math.floor(limit * less));
  if (weightAll(out) > limit * less || fresh.some((m, i) => out[out.length - fresh.length + i] !== m)) out = makeRoom(msgs, limit);
  return { out, kept: { of: [...msgs], out } };
}
