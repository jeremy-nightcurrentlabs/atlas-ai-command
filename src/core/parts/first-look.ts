// Atlas looks first. Asked to repair a page, a small model spent all its rounds on small things and never found out that the
// number keys changed only a label. So before the model's first round Atlas opens the page itself in the closed room and
// tries what the request names without a model having to think of it: the page as it opens, the named keys, the space bar
// and each button, each on a freshly opened page. The model then begins with what was measured.
// Facts only: the words are those of the checks of the list (proof.ts), and nothing is said about the cause.
import fs from 'node:fs';
import type { Part, PartDeps } from '../parts.ts';
import type { Job } from '../jobs.ts';
import type { ToolCtx } from '../tools/types.ts';
import { aiLog } from '../log.ts';
import { BROKE, judge, ownCheck, ready } from '../proof.ts';
import { compareTune, tuneSays } from '../tunes.ts';
import { NO_SNOW, inAir, oneColor, parseSteps, type Trial } from '../try-page.ts';

// All trials together may take this long. One that would start with less than a fifth of it left is not started: opening a page alone takes a few seconds.
export const LIMIT = 20_000;
// Five number keys need about 15 seconds with a PC that has nothing else to do, and much longer while a model is being loaded. They are what the person asked about, so they get the time.
const KEYS_LIMIT = 60_000;
// After a change only what the request names is tried, a few times in one answer: the model waits for it.
const AFTER_LIMIT = 15_000, AFTER_KEYS = 50_000, MOST_AFTER = 4, MOST_QUICK = 8, MOST_NAMED = 2;
const MOST = 1200, MOST_BUTTONS = 6;
/** The page said what it should do, in the person's words; and that something is wrong with it. The lists are small on purpose: a look that was not wanted costs the person 20 seconds. */
const DO = /\b(?:repair|fix|mend|debug|find out (?:what|why)|check (?:that|whether|if)|make (?:it|them|this|that) work)\b/i;
const FAULT = /\b(?:does|do|did|is|are)(?:n't|n’t| not) (?:work|right)|\b(?:broken|wrong|not working|stopped working|nothing happens)\b/i;
const QUESTION = /^\s*(?:what|why|how|which|who|where|when|is|are|does|do|did|should|would|will)\b/i;
const NEW = /\b(?:new|another|second) (?:web ?)?(?:page|site|file)\b|\bfrom scratch\b|\bstart(?:ing)? over\b/i;
const RANGE = /\bkeys?\s+(\d)\s*(?:to|-|–|through|till|until)\s*(\d)\b/i;
const SPACE = /\bspace ?bar\b|\bspace key\b|\b(?:press(?:es|ed|ing)?|hit|the) space\b/i;
const ARROW = /\b(?:arrow keys|arrows)\b|\b(left|right|up|down) arrow\b|\barrow (left|right|up|down)\b/gi;
// Not pressed. The room keeps nothing and has no internet, so no harm could come of it: but a page that was emptied or left says nothing true about itself.
const RISKY = /\b(?:delete|remove|erase|clear|reset|send|submit|download|export|print|share)\b/i;
/** Nothing runs yet on a freshly opened page, so that these do nothing there says nothing. */
const ENDS = /\b(?:stop|pause|mute|unmute|quiet)\b/i;
// "The lights": what proof.ts needs to hear so that a button that only looks pressed does not count as a change.
const STRICT = 'the lights';
const flat = (v: unknown, n: number) => String(v ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** The person's own words, without the file the screen sends along (src/ui/workspace.js), and the file that is open there. */
export function asked(content: string): { words: string; open: string } {
  const at = content.search(/\n\nThis is the file [^\n]{1,300}:\n/);
  return at < 0 ? { words: content, open: '' } : { words: content.slice(0, at), open: /^\n\nThis is the file ([^\n]+):\n/.exec(content.slice(at))![1].trim() };
}
/** Is this a request to repair or check something that is there? Not a new page, and not a question. */
export const wanted = (words: string) => !QUESTION.test(words) && !NEW.test(words) && (DO.test(words) || FAULT.test(words));
/** The page meant: the one that is open, else the one that is named, else the only one there is. Two names: nobody knows which. */
export function pageOf(words: string, open: string, there: string[], exists: (p: string) => boolean): string | null {
  const html = (p: string) => /\.html?$/i.test(p);
  if (html(open)) return exists(open) ? open : null;
  const named = [...new Set((words.match(/(?:[\w.-]+[\\/])*[\w.-]+\.html?\b/gi) ?? []).map(n => n.replace(/\\/g, '/').replace(/^\.\//, '')))];
  if (named.length) return named.length === 1 && exists(named[0]) ? named[0] : null;
  const only = there.filter(html);
  return only.length === 1 && exists(only[0]) ? only[0] : null;
}
/** The keys a request names. range: the sentence that names it, for ownCheck. */
export function keysOf(words: string): { range?: { what: string; from: number; to: number }; space: boolean; arrows: string[] } {
  const what = words.split(/(?<=[.!?])\s+|\n+/).find(s => RANGE.test(s)), m = what ? RANGE.exec(what)! : null;
  const arrows = new Set<string>();
  for (const a of words.matchAll(ARROW)) { const one = a[1] ?? a[2]; for (const d of one ? [one] : ['left', 'right', 'up', 'down']) arrows.add('Arrow' + d[0].toUpperCase() + d.slice(1).toLowerCase()); }
  return { ...(m && Number(m[2]) > Number(m[1]) ? { range: { what: what!, from: Number(m[1]), to: Number(m[2]) } } : {}), space: SPACE.test(words), arrows: [...arrows] };
}
/** Which buttons are pressed: those the request names first. left: what is not pressed, and why. */
export function buttonsOf(buttons: string[], words: string): { press: string[]; named: string[]; risky: string[]; ends: string[]; more: number } {
  const all = [...new Set(buttons.map(b => flat(b, 40)).filter(b => b && !/^#|^\d+\s*,\s*\d+$|"/.test(b)))];
  const named = (b: string) => new RegExp(`(?<![\\p{L}\\p{N}])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(words);
  const risky = all.filter(b => RISKY.test(b)), ends = all.filter(b => !RISKY.test(b) && ENDS.test(b)), rest = all.filter(b => !RISKY.test(b) && !ENDS.test(b));
  const press = [...rest.filter(named), ...rest.filter(b => !named(b))];
  return { press: press.slice(0, MOST_BUTTONS), named: rest.filter(named).slice(0, MOST_NAMED), risky, ends, more: Math.max(0, press.length - MOST_BUTTONS) };
}

/** One thing that was tried on a freshly opened page. facts: the words of judge. */
export type Tried = { did: string; ok: boolean; facts: string; heard?: boolean; /** the keys, tried again after the space bar */ then?: string };
export type Seen = { page: string; /** a look after a change, not before the first round */ after?: boolean; open: Trial; tried: Tried[]; risky: string[]; ends: string[]; late: string[] };
const quoted = (l: string[]) => l.map(b => `"${b}"`).join(', ');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What the model reads. most: how many letters it may take. */
export function section(s: Seen, most = MOST): string {
  const t = s.open, lines: string[] = [], count = t.faults.reduce((n, f) => n + f.times, 0);
  if (t.stuck !== undefined) return `Atlas opened ${s.page} ${s.after ? 'as it is now' : 'before you began'}, in the closed room where pages are tried: ${flat(t.dead, 200) || 'the page stopped answering while it was opening'}. Nothing else could be tried.`.slice(0, most);
  if (count) lines.push(`While it opened, the page reported ${count} fault${count === 1 ? '' : 's'}: ${t.faults.slice(0, 2).map(f => flat(f.text, 160)).join('; ')}.`);
  if (t.missing.length) lines.push(`Files the page wanted and did not get: ${t.missing.slice(0, 3).map(m => flat(m, 80)).join(', ')}.`);
  if (t.outside.length) lines.push(`The page wanted these from the internet, which is never loaded there: ${t.outside.slice(0, 2).map(m => flat(m, 80)).join(', ')}.`);
  if (oneColor(t.seen[0]?.air)) lines.push(`${cap(oneColor(t.seen[0].air))}. If several colors are wanted, give each its own from a list, one after the other.`);
  if (t.seen[0]?.falls === false) lines.push(`${cap(NO_SNOW)}. Look whether the function that draws it is called.`);
  if (inAir(t.seen[0]?.air)) lines.push(`${inAir(t.seen[0].air)}. Work out their places from the same numbers as the roof or the tree they belong to.`);
  const opened = lines.length > 0, bad = s.tried.filter(x => !x.ok), good = s.tried.filter(x => x.ok);
  for (const x of bad) lines.push(`${cap(x.facts)}${x.heard ? '; sound could be heard' : ''}.`);
  const names = good.map(x => x.did + (x.heard ? ' (sound could be heard)' : '')).join('; ');
  const left = [s.risky.length ? `Not pressed, because it may empty or leave the page: ${quoted(s.risky)}.` : '', s.ends.length ? `Not pressed, because nothing runs yet on a freshly opened page: ${quoted(s.ends)}.` : '', s.late.length ? `No time was left to try: ${s.late.join('; ')}.` : ''].filter(Boolean);
  const where = `Atlas tried ${s.page} ${s.after ? 'as it is now' : 'before you began'}, each time on a freshly opened page with nothing pressed before, in the closed room where try_page tries pages`;
  // Nothing stands out: one line that says what was tried, so that the model does not try the same again first.
  if (!opened && !bad.length) return `${where}. It opened without faults${names ? `, and each of these changed what one sees: ${names}. That something changed does not prove that it is right` : ''}. ${left.join(' ')}${left.length ? ' ' : ''}Nothing else was tried.`.slice(0, most);
  if (!count && !t.missing.length && !t.outside.length) lines.unshift('It opened without faults.');
  if (names) lines.push(`Each of these changed what one sees: ${names}.`);
  lines.push(...left);
  const head = `${where}. This was measured, not guessed:`, tail = s.after ? 'Repair what did nothing or reported a fault before anything else. Nothing else was tried.' : 'Begin with what did nothing or reported a fault. That something changed does not prove that it is right. Nothing else was tried.';
  const text = () => [head, ...lines.map(l => `- ${l}`), tail].join('\n');
  while (text().length > most && lines.length > 1) lines.pop();
  return text().slice(0, most);
}

function install(d: PartDeps) {
  const { core } = d, { tools, jobs } = core;
  // What was found for an answer that is still going on, so that a pause does not cost a second look. In memory only.
  const found = new Map<string, string>();
  /** Looks after a change: how many there were, and whether the last look found something that does nothing. */
  const later = new Map<string, { n: number; bad: boolean; /** quick looks only for breaks, and whether the last one found one */ quick: number; broke: boolean; /** the buttons the request names, as found on the page */ named: string[] }>();
  tools.on('job ended', (id: string) => { found.delete(id); later.delete(id); });
  const about = (id: string) => { let l = later.get(id); if (!l) later.set(id, l = { n: 0, bad: false, quick: 0, broke: false, named: [] }); return l; };

  /** The page to look at for this request, or null: most requests are not about repairing a page. */
  function pageFor(job: Job, ctx: ToolCtx): { page: string; words: string } | null {
    const last = job.messages?.at(-1), w = core.workspaces.get(job.workspaceId!);
    if (job.toolSteps || job.partial || last?.role !== 'user' || last.own || typeof last.content !== 'string') return null;      // only before the first round
    if (!w.write || !core.parts.pages?.room || ctx.remote || tools.wouldAsk('try_page', ctx)) return null;
    const { words, open } = asked(last.content);
    if (!wanted(words)) return null;
    const exists = (p: string) => { try { const s = fs.statSync(core.workspaces.resolve(w, p)); return s.isFile() && s.size > 0; } catch { return false; } };
    const there = (core.workspaces.tree(w.id, '').entries as { path: string; dir: boolean; sensitive?: boolean }[]).filter(e => !e.dir && !e.sensitive).map(e => e.path);
    const page = pageOf(words, open, there, exists);
    return page ? { page, words } : null;
  }

  /** Opens the page and tries it. doing: tells the person what is going on meanwhile. Never throws: without a result there is no section. */
  async function look(job: Job, ctx: ToolCtx, share: number, doing: (title?: string) => void): Promise<string> {
    const kept = found.get(job.id); if (kept !== undefined) return kept;
    const most = Math.min(MOST, Math.floor(share * 0.4));
    const at = most < 300 ? null : (() => { try { return pageFor(job, ctx); } catch { return null; } })(); if (!at) return '';
    try {
      doing('Atlas is trying the page first');
      const text = await tryNamed(job, ctx, at.page, at.words, keysOf(at.words).range ? Math.max(me.limit, me.keysLimit) : me.limit, most, false);
      if (text) found.set(job.id, text);
      return text;
    } finally { doing(); }
  }

  /** The page was written anew, or changed after a look that found something dead. What the request names is tried again, and
   *  the model reads the result with the answer of its tool: asked to do this itself, a small model did not. '' : nothing to say. */
  async function after(ctx: ToolCtx, page: string, whole: boolean): Promise<string> {
    const job = ctx.jobId && !ctx.root ? jobs.live.get(ctx.jobId) as Job | undefined : undefined;
    if (!job?.workspaceId || !/\.html?$/i.test(page) || !job.plan || more(job, page) || tools.wouldAsk('try_page', ctx)) return named(ctx, page, whole);
    const l = about(job.id), list = async () => await core.parts.plan?.again?.(job, ctx, page) ?? '';
    // A small change to a page that worked: the checks of the list say more than pressing everything once more.
    if (!whole && !l.bad && !l.broke) { const s = await list(); if (s) return s; }
    // First what the person named has to react at all. When those looks are used up, the list goes on without them: one page kept a dead key, and 40 more steps went by with nothing measured.
    const n = l.n, stuck = l.bad, said = await named(ctx, page, whole); if (l.broke || (l.bad && l.n > n)) return said;
    return [said, whole || stuck || l.n > n ? await list() : ''].filter(Boolean).join('\n\n');
  }
  async function named(ctx: ToolCtx, page: string, whole: boolean): Promise<string> {
    const job = ctx.jobId && !ctx.root ? jobs.live.get(ctx.jobId) as Job | undefined : undefined;
    if (!job?.workspaceId || !core.parts.pages?.room || ctx.remote || !/\.html?$/i.test(page) || tools.wouldAsk('try_page', ctx)) return '';
    const l = about(job.id); const full = l.n < MOST_AFTER && (whole || l.bad);
    const last = job.messages?.findLast(m => m.role === 'user' && !m.own)?.content, { words } = asked(typeof last === 'string' ? last : ''), k = keysOf(words);
    if (!k.range && !k.space && !k.arrows.length) return '';
    if (more(job, page)) { if (whole) l.bad = true; return ''; }      // a page written anew is still tried, after the last change
    if (!full) return l.quick++ < MOST_QUICK ? quick(job, ctx, page, k, l) : '';
    l.n++;
    return tryNamed(job, ctx, page, words, Math.min(k.range ? AFTER_KEYS : AFTER_LIMIT, k.range ? Math.max(me.limit, me.keysLimit) : me.limit), 900, true);
  }

  /** Everything worked at the last look, and then a small change was made: keys, space bar and buttons one after the other on one page, and only a break is told. A page that worked broke with such a change, and nobody saw it. */
  async function quick(job: Job, ctx: ToolCtx, page: string, k: ReturnType<typeof keysOf>, l: ReturnType<typeof about>): Promise<string> {
    const steps = [...(k.range ? Array.from({ length: k.range.to - k.range.from + 1 }, (_, i) => `press ${k.range!.from + i}`) : k.arrows.map(a => `press ${a}`)).slice(0, 6), ...(k.space ? ['press Space'] : []), ...l.named.map(b => `click "${b}"`)], began = Date.now();
    try {
      const t = (await core.parts.pages.trial(core.parts.pages.find(undefined, ctx), page, parseSteps(steps), ctx, false, AFTER_LIMIT, 'glance')).trial as Trial;
      const f = t.faults.find(x => !x.text.startsWith('console.')), was = l.broke; l.broke = !!f || t.stuck !== undefined;
      aiLog(job.id, 'tried the page for breaks after a change', { steps: steps.length, broke: l.broke, ms: Date.now() - began });
      const c = compareTune(t.seen.at(-1)?.sound?.notes ?? []), tune = c && c.wrong.length > 2 ? `Atlas listened to ${page} as it is now. ${tuneSays(c)}.` : '';
      if (!l.broke) return [was ? `Atlas pressed ${steps.join(', ')} again, one after the other: the page does not break any more.` : '', tune].filter(Boolean).join(' ');
      const at = f ? f.step : t.stuck!;
      return `Atlas tried ${page} as it is now, one step after the other: ${steps.join(', ')}. THE PAGE BREAKS ${at ? `at ${steps[at - 1]}` : 'while it is opening'}: ${flat(f?.text ?? t.dead, 240)}. ${was ? '' : 'It did not at the last look, before you changed it. '}Repair that before anything else.`;
    } catch { if (!ctx.signal.aborted) aiLog(job.id, 'could not try the page after a change', { steps: steps.length, ms: Date.now() - began }); return ''; }
  }

  /** Several changes asked for in one go: the page is tried once, after the last of them. */
  function more(job: Job, page: string): boolean {
    const msgs = job.messages ?? [], at = msgs.findLastIndex(m => m.role === 'assistant' && m.toolCalls?.length); if (at < 0) return false;
    const done = new Set(msgs.slice(at + 1).map(m => m.toolCallId)), flatPath = (p: unknown) => String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    // The first one without an answer is the one that has just been made.
    return msgs[at].toolCalls!.filter(c => !done.has(c.id)).slice(1).some(c => !c.bad && (c.name === 'edit_file' || c.name === 'write_file') && flatPath(c.args?.path) === flatPath(page));
  }

  async function tryNamed(job: Job, ctx: ToolCtx, page: string, words: string, limit: number, most: number, after: boolean): Promise<string> {
    let text = '', trials = 0; const began = Date.now(), until = began + limit, left = () => until - Date.now();
    try {
      const pages = core.parts.pages, w = pages.find(undefined, ctx);
      const seen: Seen = { page, after, open: null as unknown as Trial, tried: [], risky: [], ends: [], late: [] };
      /** One trial on a freshly opened page. null: there was no time for it, or it could not be done. */
      const go = async (did: string, steps: string[], each = false) => {
        let r; try { r = ready(STRICT, { page, steps, expect: [each ? 'each step looks changed' : 'looks changed'] }); } catch { return null; }      // more steps than a check may have
        if (ctx.signal.aborted) return null;
        if (left() < limit / 5) { if (did) seen.late.push(did); return null; }
        trials++;
        try { return { r, t: (await pages.trial(w, page, r.steps, ctx, false, left(), after ? true : 'whole')).trial as Trial }; } catch { if (did && !ctx.signal.aborted && left() < 500) seen.late.push(did); return null; }
      };
      const hint = (f: string) => f.replace(/^the check could not be carried out: /, '').replace(/\. Either the page lacks this[\s\S]*$/, '');
      const one = async (did: string, steps: string[], each = false) => { const g = await go(did, steps, each); if (!g) return; const v = judge(g.r, g.t);
        // A tune with wrong notes is something to repair, although it can be heard.
        const c = compareTune(g.t.seen.at(-1)?.sound?.notes ?? []), off = !!c && c.wrong.length > 2;
        seen.tried.push({ did, ok: v.ok && !off, facts: [v.ok && off ? `${did} changed what one sees` : hint(v.facts), off ? tuneSays(c) : ''].filter(Boolean).join('. '), heard: g.t.seen.slice(1).some(x => x.sound?.heard) }); };
      const keys = keysOf(words), range = keys.range, order = range ? Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i) : [];
      // The first key comes last, because the page may open with its pattern (see ownCheck).
      const presses = range ? ownCheck(range.what, page)?.steps ?? [...order.slice(1), range.from].map(k => `press ${k}`) : [], name = range ? `keys ${range.from} to ${range.to}` : '';
      const opening = (async () => { trials++; return (await pages.trial(w, page, [], ctx, false, left(), true)).trial as Trial; })();
      const work: Promise<unknown>[] = [];
      if (range) work.push(one(name, presses, true));
      // With the space bar pressed first, the keys are tried once more: "the keys do nothing until Space" is one fault, not five.
      if (keys.space) work.push((async () => {
        const g = await go('press Space', ['press Space', ...(presses.length < 10 ? presses : [])], true); if (!g) return;
        const whole = g.t.stuck === undefined && g.t.seen.length >= g.r.steps.length + 1, cut = (from: number, n: number): Trial => ({ ...g.t, seen: g.t.seen.slice(from, from + n + 1), faults: g.t.faults.filter(f => f.step > from && f.step <= from + n).map(f => ({ ...f, step: f.step - from })) });
        if (!whole) { const v = judge(g.r, g.t); return void seen.tried.push({ did: 'press Space', ok: false, facts: hint(v.facts) }); }
        const v = judge(ready(STRICT, { page, steps: ['press Space'], expect: ['looks changed'] }), cut(0, 1));
        const after = g.r.steps.length > 1 ? judge(ready(STRICT, { page, steps: presses, expect: ['each step looks changed'] }), cut(1, presses.length)) : null;
        seen.tried.push({ did: 'press Space', ok: v.ok, facts: hint(v.facts), heard: !!g.t.seen[1].sound?.heard, ...(after ? { then: after.ok ? `With Space pressed first, each of the ${name} changed what one sees` : `With Space pressed first: ${hint(after.facts).replace(/, on a freshly opened page.*$/, '')}` } : {}) });
      })());
      if (keys.arrows.length) work.push(one(keys.arrows.length > 1 ? 'the arrow keys' : `press ${keys.arrows[0]}`, keys.arrows.map(a => `press ${a}`), keys.arrows.length > 1));
      work.push(opening.then(t => { seen.open = t; if (t.stuck !== undefined) return; const b = buttonsOf(t.seen[0]?.buttons ?? [], words); about(job.id).named = b.named; if (!after) { seen.risky = b.risky; seen.ends = b.ends; } return Promise.all((after ? b.named : b.press).map(n => one(`click "${n}"`, [`click "${n}"`]))); }));
      // Whatever is there at the limit is used. Stop ends it at once: the room is closed by the signal itself.
      let timer: NodeJS.Timeout | undefined; const stop = new Promise<void>(r => { timer = setTimeout(r, limit + 500); ctx.signal.addEventListener('abort', () => r(), { once: true }); });
      try { await Promise.race([Promise.all(work), stop]); } finally { clearTimeout(timer); }
      if (ctx.signal.aborted || !seen.open) return '';
      // What the keys did with nothing pressed before is said together with what they did after Space.
      const sp = seen.tried.find(x => x.did === 'press Space'), alone = seen.tried.find(x => x.did === name);
      if (sp?.then && alone && !alone.ok) alone.facts += `. ${sp.then}`;
      const first = (x: Tried) => (x.did === name ? 0 : x.did === 'press Space' ? 1 : /arrow/i.test(x.did) ? 2 : 3);
      seen.tried.sort((a, b) => first(a) - first(b));
      // Broken before anything could be pressed: that is one fault, said once.
      if (seen.tried.some(x => x.facts.startsWith(BROKE)) && seen.open.faults.length) seen.tried = seen.tried.filter(x => !x.facts.startsWith(BROKE));
      about(job.id).bad = seen.open.stuck !== undefined || seen.open.faults.length > 0 || seen.tried.some(x => !x.ok);
      return text = section(seen, most);
    } catch { return ''; } finally {
      // Counts only: nothing of the request or the page.
      if (trials) aiLog(job.id, after ? 'tried the page after a change' : 'tried the page first', { trials, told: text.length, ms: Date.now() - began, stopped: ctx.signal.aborted });
    }
  }
  /** limit: shorter in the tests. */
  const me = core.parts.firstLook = { look, after, limit: LIMIT, keysLimit: KEYS_LIMIT };
}

export const part: Part = { name: 'firstLook', install };
