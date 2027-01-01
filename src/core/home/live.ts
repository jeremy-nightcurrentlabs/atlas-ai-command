// A live conversation with the home assistant: the answer as pieces that can be said aloud while the rest is still being written, and what
// was really heard of it when the person talks over it. Nothing here makes a sound: the page asks for the sound of each piece (parts/voice.ts).
//
//   - What is said is the same as `speakable` in ui/home-voice-say.js gives for a whole answer, only that here the text still grows. So a
//     piece ends only where it is certain that a sentence ends: never in 3.5, "e.g.", a link, or a block of code that is still open.
//   - A model may take back what it wrote, for example before it uses a tool. What was said by then is not said again.
//   - Words live in memory only, like the conversation itself, and none of them is logged.
import crypto from 'node:crypto';

/** The longest piece, and from how many letters on a part of the very first sentence is enough to begin with. */
export const MOST_PIECE = 220, FIRST = 40;
const CODE = 'There is code here. It is on the screen.', LONG_LINE = 240, OPEN_MOST = 400;

// ---------- a growing text, as sentences to be said

/** One finished part of an answer without web addresses, marks of formatting and small pictures. begins: it begins a line. ends: it ends one, and the end of a line is a pause. */
function plainly(t: string, begins: boolean, ends: boolean): string {
  // A longer line than this, such as a huge row of a table, is not said to its end.
  let s = t.slice(0, 4000).replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').replace(/<?\b(?:https?:\/\/|www\.)[^\s<>"']+>?/g, ' ').replace(/`+([^`\n]*)`+/g, '$1');
  if (begins) s = s.replace(/^ {0,3}(?:#{1,6}|>+|[-*+•])\s+/, '').replace(/^\s*(?:[-*_=]\s*){3,}$/, '').replace(/^[\s|:-]*$/, '').replace(/^\s*\|(.*)\|\s*$/, '$1');
  s = s.replace(/(\*\*|__|~~)(\S(?:.*?\S)?)\1/g, '$2').replace(/(^|[^\p{L}\p{N}*_])([*_])(\S(?:[^*_]*\S)?)\2(?![\p{L}\p{N}])/gu, '$1$3')
    // Bold words that go on over more than one sentence: here only one of the marks is in sight.
    .replace(/(^|[\s("'“‘])(?:[*_]{1,3}|~~|`+)(?=[\p{L}\p{N}"“(])/gu, '$1').replace(/(?<=[\p{L}\p{N}.!?…,:;)"”])(?:[*_]{1,3}|~~|`+)(?=$|[\s.,:;!?)"”])/gu, '')
    .replace(/\s*\|\s*/g, ', ').replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|\uFE0F|\u200D/gu, '').replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim();
  if (!/[\p{L}\p{N}]/u.test(s)) return '';
  return !ends || /[.!?…:;,。！？।؟]["')\]”’」]?$/.test(s) ? s : s + '.';
}

/** Short forms with a dot that hardly ever end a sentence, and those that may, when a capital letter follows. */
const NEVER = new Set('mr mrs ms dr prof st vs nr approx ca blvd capt sgt bzw inkl exkl evtl ggf mme mlle sr sra srta dott jan feb apr aug sept oct nov'.split(' '));
const SOMETIMES = new Set(['no', 'etc', 'usw', 'jr', 'inc', 'ltd', 'co', 'corp', 'fig', 'max', 'min', 'mar', 'jun', 'jul', 'sep', 'dec', 'str', 'tel', 'a.m', 'p.m', 'u.s', 'u.k', 'e.u', 'd.c']);
const END = /[.!?…؟]+["')\]*_”’»]*(?=\s)|[。！？।]["」』”）]*|[,:;](?=\s)|[，、；：]/g;

/** Takes a text as it grows and gives back what can be said, one sentence (or a line without an end) at a time. */
export class Growing {
  private raw = ''; private at = 0; private begins = true; private fence = ''; private over = false; private last = false; private given = false; private still = false;
  /** early: may the next one be only the first part of a sentence? code: was it said that there is code? */
  private o: { early: () => boolean; code: () => boolean };
  constructor(o: { early: () => boolean; code: () => boolean }) { this.o = o; }
  get all() { return this.raw; }
  add(text: string): string[] { this.raw += text.replace(/\r/g, ''); return this.take(); }
  /** The text ends in another way than it was written: what was not said yet of the old end is dropped. */
  become(text: string) { let p = 0; while (p < this.raw.length && this.raw[p] === text[p]) p++; this.raw = this.raw.slice(0, Math.max(p, this.at)) + text.slice(p); }
  /** Nothing more comes: the rest is said too. */
  end(): string[] { this.last = true; return this.take(); }
  /** Nothing has come for a moment: a sentence that looks finished is taken as finished. */
  settle(): string[] { this.still = true; const out = this.take(); this.still = false; return out; }

  private take(): string[] { const out: string[] = []; for (let s; (s = this.next()) !== null;) if (s) { this.given = true; out.push(s); } return out; }
  private code(): string { return this.o.code() ? CODE : ''; }
  /** '': nothing to say, but it went on. null: it has to wait for more. */
  private next(): string | null {
    if (this.over || this.at >= this.raw.length) return null;
    const rest = this.raw.slice(this.at), nl = rest.indexOf('\n'), whole = nl >= 0 || this.last, line = nl < 0 ? rest : rest.slice(0, nl), pass = () => { this.at += line.length + (nl < 0 ? 0 : 1); this.begins = true; };
    if (this.fence) {
      if (!whole) return null;
      if (new RegExp(`^ {0,3}${this.fence}`).test(line)) this.fence = '';
      pass(); return '';
    }
    if (this.begins) {
      const f = /^ {0,3}(```|~~~)/.exec(line);
      if (f) { if (!whole) return null; this.fence = f[1]; pass(); return this.code(); }
      if (/^\s*<(?:!doctype html|html)\b/i.test(line)) { this.over = true; return this.code(); }
      if (/^Pages I read for this:\s*$/.test(line)) { if (!whole) return null; this.over = true; return ''; }
      // What a row of a table says is known at its end.
      if (/^\s*\|/.test(line) && !whole) return null;
    }
    const cut = this.begins && /^\s*\|/.test(line) ? 0 : this.still && !whole ? Math.min(line.length, this.cut(`${line} A`, false)) : this.cut(line, whole);
    if (cut) { const s = plainly(line.slice(0, cut), this.begins, false); this.at += cut; this.begins = false; return s; }
    if (!whole) return null;
    const s = plainly(line, this.begins, true); pass(); return s;
  }
  /** Where the first sentence of this line ends, or 0. */
  private cut(all: string, ended: boolean): number {
    const line = all.slice(0, OPEN_MOST * 2), whole = ended && line === all;
    const early = !this.given && this.o.early(), soft: number[] = [];
    for (const m of line.matchAll(END)) {
      const e = m.index + m[0].length, head = line.slice(0, e); if (e >= line.trimEnd().length && whole) break;
      if (open(head)) continue;
      if (/^[,:;，、；：]/.test(m[0])) {
        const said = early && e >= FIRST / 2 && e <= OPEN_MOST ? plainly(head, this.begins, false) : '';
        if (said.length >= (/[，、；：]/.test(m[0]) ? FIRST / 2 : FIRST)) return e;
        if (e <= MOST_PIECE) soft.push(e); continue;
      }
      if (/^[。！？।]/.test(m[0])) return e;
      const after = line.slice(e).trimStart()[0]; if (after === undefined) { if (line.length <= LONG_LINE) return 0; break; }      // it may still go on
      if (ends(line.slice(0, m.index), m[0], after)) return e;
    }
    if (line.length <= LONG_LINE) return 0;
    // A sentence without an end: at a comma, else between two words.
    const at = soft.findLast(e => e > MOST_PIECE / 3) ?? line.lastIndexOf(' ', MOST_PIECE);
    return at > 0 && (!open(line.slice(0, at)) || line.length > OPEN_MOST) ? at : line.length > OPEN_MOST ? MOST_PIECE : 0;
  }
}
/** Is a link or a bit of code still open at the end of this? One that never closes does not hold up the rest. */
function open(head: string): boolean {
  if (head.length > OPEN_MOST) return false;
  if ((head.match(/`/g)?.length ?? 0) % 2) return true;
  const from = head.lastIndexOf('['); return from >= 0 && /^\[[^\]]*(?:\]\([^)]*)?$/.test(head.slice(from));
}
function ends(before: string, mark: string, after: string): boolean {
  if (/\p{Ll}/u.test(after)) return false;
  if (!/^\.(?!\.)/.test(mark)) return true;
  const word = (/\S+$/.exec(before)?.[0] ?? '').replace(/^[^\p{L}\p{N}]+/u, '').toLowerCase();
  // "3. Oktober", "1. Soup": a real end after such a number is found with the next sentence.
  if (/^\d{1,2}$/.test(word)) return false;
  if (NEVER.has(word)) return false; if (SOMETIMES.has(word)) return /\p{Lu}/u.test(after);
  return !/^(?:\p{L}\.)*\p{L}$/u.test(word) || word === 'i';
}
/** Too long for one piece: at a comma, else between two words. */
function parts(s: string): string[] {
  const out: string[] = [];
  while (s.length > MOST_PIECE) {
    const head = s.slice(0, MOST_PIECE), at = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; ')), cut = at > MOST_PIECE / 3 ? at + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : /[\ud800-\udbff]$/.test(head) ? MOST_PIECE - 1 : MOST_PIECE;
    out.push(s.slice(0, cut).trim()); s = s.slice(cut).trim();
  }
  if (s) out.push(s); return out;
}

// ---------- one turn of the conversation

export type LiveEvent = { turn: string; n?: number; text?: string; reset?: true; from?: number; working?: true; asks?: true; done?: true; stopped?: true; bad?: true };
/** Letters and numbers alone: two texts are compared without marks and spaces. */
const bare = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** The beginning of a text that holds so many letters and numbers, or what comes after that. */
function atLetter(s: string, n: number): number { let i = 0; for (const c of s) { if (n <= 0) break; n -= bare(c).length; i += c.length; } return i; }

type Piece = { text: string; key: string; at: number; answer: boolean; round: number; gone?: true };      // gone: taken back before it was said
/** About how long a voice needs: until it begins, and for each letter. Only for a guess at what was said when the model starts over. */
const BEGIN_MS = 700, LETTER_MS = 65;
/** After this long without a new word a finished sentence is said, whatever comes next. */
const STILL_MS = 250;

export class LiveTurn {
  id = crypto.randomUUID(); jobs = new Set<string>();
  /** Set when the person stopped it: what they really heard, when the page knows. */
  heard: string | undefined; stopping = false;
  private send: (e: LiveEvent) => void; private now: () => number; private closed: () => void;
  private busy = 1; private over = false; private n = 0; private round = 0; private worked = false; private quiet = false; private slow: NodeJS.Timeout;
  private stopped = false; private bad = false; private coded = false;
  private sent: Piece[] = []; private wait = ''; private waitAnswer = true; private stream = this.anew(); private streaming = false; private pause: NodeJS.Timeout | undefined;
  /** After the model started over: what was said before, and how far the new text has only repeated it. null: it says something else by now. */
  private old: { all: string; at: number } | null = null; private had = new Set<string>();
  /** Work that may take many steps: what the model says first, such as what it is going to do, is said at once. Then it is quiet until the work is done, because what it writes in between is no result yet. */
  private work: boolean; private later = false;

  constructor(o: { send: (e: LiveEvent) => void; closed?: () => void; now?: () => number; slowMs?: number; work?: boolean }) {
    this.work = !!o.work; this.send = o.send; this.now = o.now ?? Date.now; this.closed = o.closed ?? (() => {});
    this.slow = setTimeout(() => { if (!this.here().length) this.working(); }, o.slowMs ?? 6000); this.slow.unref();
  }
  get open() { return !this.over; }
  private here() { return this.sent.filter(p => !p.gone); }
  private anew() { return new Growing({ early: () => !this.here().length && !this.wait, code: () => !this.coded && (this.coded = true) }); }

  // ---------- what the model writes

  delta(text: string) { if (this.over || this.quiet || this.later) return; this.streaming = true; for (const s of this.stream.add(text)) this.put(s, true);
    // The model writes something else now, such as what it wants from a tool: what is finished is not held back for that.
    clearTimeout(this.pause); this.pause = setTimeout(() => { if (this.over || this.quiet) return; for (const s of this.stream.settle()) this.put(s, true); this.flush(); }, STILL_MS); this.pause.unref();
  }
  /** The model starts over. The page forgets what was not said yet, and what was said by now is not said again. */
  reset() {
    if (this.over) return; if (this.work) { this.first(); return; }
    clearTimeout(this.pause); const had = this.streaming; this.streaming = false; this.stream = this.anew(); this.wait = '';
    if (!had || !this.sent.some(p => p.round === this.round)) return;
    let at = 0; const now = this.now();
    for (const p of this.sent) if (p.round === this.round) { at = Math.max(at, p.at + BEGIN_MS); if (at >= now) p.gone = true; at += p.text.length * LETTER_MS; }
    this.round++; const said = this.here(); this.old = { all: said.map(p => p.key).join(''), at: 0 }; this.had = new Set(said.map(p => p.key));
    if (!this.quiet) { const from = this.sent.findIndex(p => p.gone && p.round === this.round - 1); this.send({ turn: this.id, reset: true, from: from < 0 ? this.n : from }); }
  }
  /** The first words of work are over: a tool is used, or the model begins anew. They stay said. */
  private first() {
    if (this.later) return; this.later = true; clearTimeout(this.pause); if (this.quiet) return;
    for (const s of this.stream.settle()) this.put(s, true); this.flush(); this.stream = this.anew();
    const said = this.here(); this.old = { all: said.map(p => p.key).join(''), at: 0 }; this.had = new Set(said.map(p => p.key));
  }
  /** The model uses a tool. */
  tool() { if (this.over) return; if (this.work) this.first(); this.working(); }
  /** The answer is complete. more: what Atlas itself adds to it. After this the same words are only written in the chat. */
  answered(text: string, more = '') {
    if (this.over || this.quiet) return;
    if (text.endsWith(GO_ON) && this.stream.all) this.stream.become(text);
    // What the model wrote is known already. Else (it came in another way) all of it is new.
    const rest = text.startsWith(this.stream.all) ? text.slice(this.stream.all.length) : '';
    for (const s of [...this.stream.add(rest + more), ...this.stream.end()]) this.put(s, true);
    this.flush(); this.hush();
  }
  /** Something Atlas says itself: that a reminder is set, or that something did not work. */
  tell(text: string) {
    if (this.over || this.quiet) return;
    this.flush(); const g = this.anew(); for (const s of [...g.add(text), ...g.end()]) this.put(s, false); this.flush();
  }
  working() { if (this.over || this.worked || this.quiet) return; this.worked = true; this.send({ turn: this.id, working: true }); }
  asks() { if (!this.over && !this.quiet) this.send({ turn: this.id, asks: true }); }

  private put(said: string, answer: boolean) {
    const s = answer ? this.fresh(said) : said; if (!s) return;
    this.waitAnswer = answer;
    for (const p of parts(s)) {
      if (this.wait && this.wait.length + p.length + 1 > MOST_PIECE) this.flush();
      this.wait += (this.wait ? ' ' : '') + p;
      // The first words go out at once. Later ones may be a little longer, so that the voice has more to go by.
      if (this.wait.length >= [1, 30][this.here().length] || this.wait.length >= 60) this.flush();
    }
  }
  /** Without what was said already before the model started over. */
  private fresh(s: string): string {
    const k = bare(s), o = this.old;
    if (o) {
      const rest = o.all.slice(o.at);
      if (rest.startsWith(k)) { o.at += k.length; return ''; }
      this.old = null;
      if (rest.length >= 12 && k.startsWith(rest)) return s.slice(atLetter(s, rest.length)).replace(/^[^\p{L}\p{N}]+/u, '');
    }
    return this.had.has(k) ? '' : s;
  }
  private flush() {
    const text = this.wait; this.wait = ''; if (!text || this.over) return;
    this.sent.push({ text, key: bare(text), at: this.now(), answer: this.waitAnswer, round: this.round }); this.send({ turn: this.id, n: this.n++, text });
  }

  // ---------- its beginning and end

  /** Something works for this turn. It ends when nothing does any more. */
  enter(job?: string) { this.busy++; if (job) this.jobs.add(job); }
  leave(how: { stopped?: boolean; bad?: boolean } = {}) { if (how.stopped) this.stopped = true; if (how.bad) this.bad = true; if (--this.busy <= 0) this.end(); }
  wrong() { this.bad = true; }
  /** Nothing more is said from here on. */
  hush() { this.quiet = true; this.wait = ''; clearTimeout(this.pause); }
  end(how: { stopped?: boolean } = {}) {
    if (this.over) return; if (how.stopped) this.stopped = true;
    if (!this.quiet) this.flush();
    this.over = true; clearTimeout(this.slow); clearTimeout(this.pause); this.send({ turn: this.id, done: true, ...(this.stopped ? { stopped: true as const } : {}), ...(this.bad && !this.stopped ? { bad: true as const } : {}) }); this.closed();
  }

  /**
   * What the person heard of the answer. heard: what the page says was said aloud. It counts only when it is the beginning of what was sent;
   * pieces of an earlier start may be missing in it, because the page forgets those. all: it was heard to the end.
   */
  kept(heard = this.heard): { text: string; all: boolean } {
    const all = { text: this.here().filter(p => p.answer).map(p => p.text).join(' '), all: true }; if (heard === undefined) return all;
    let rest = bare(heard); const out: string[] = []; let whole = true;
    for (const p of this.sent) {
      if (!rest) { if (p.round === this.round) whole = false; continue; }
      if (rest.startsWith(p.key)) { rest = rest.slice(p.key.length); if (p.answer) out.push(p.text); continue; }
      if (p.key.startsWith(rest)) { if (p.answer) out.push(p.text.slice(0, atLetter(p.text, rest.length)).trim()); rest = ''; whole = false; continue; }
      if (p.round === this.round) return all;
    }
    return rest ? all : { text: out.join(' '), all: whole };
  }
}

// ---------- the turns, one at a time

/** A model that was offered no tools said it had looked at a website and that the site was down. It had done nothing. */
const PAGES = 'Never say that you looked something up, opened a page or tried to, unless a tool did it for this answer, and never guess that a site is down. When a tool says that a page could not be opened, say which address it was and the reason the tool gives. Ask the person to spell it only when there is no website with that name. When they correct an address, the new one takes the place of the old one.';
const GO_ON = 'There is more to say about this. Shall I go on?';
/** An answer that ran out of room ends with its last whole sentence, and the person is asked whether to go on. */
export function endWell(text: string): string {
  const open = (text.match(/^\s*```/gm) ?? []).length % 2 === 1, t = text.trimEnd(), at = open ? null : [...t.matchAll(/[.!?\u2026]["')\]*_\u201d\u2019]*(?=\s)|[\u3002\uff01\uff1f]|[.!?]["')\]*_\u201d\u2019]*$/g)].at(-1);
  return `${open ? `${t}\n\`\`\`` : at ? t.slice(0, at.index + at[0].length) : t}\n\n${GO_ON}`;
}
/** What the conversation (channels/conversations.ts) does with a turn that is spoken. */
/** How long a spoken answer may get at the most, about twenty minutes of speech: only so that a model that runs away ends. What keeps answers short is the words below. */
export const LIVE = { maxTokens: 4000,
  /** Instead of the words about how a chat looks. */
  words: ' This is a live conversation: your answer is spoken aloud while you write it, and the person hears it and does not read it. Talk the way people talk: a few short sentences, the most important thing first, in the language the person speaks. Only when they ask for more, for details or for depth, say as much as that needs, and come to an end by yourself. No lists, no headings, no tables, no emoji, and no code or web addresses unless the person asks for them. You may ask a short question back. What the person said was written down by a machine, so a word may be wrong: go by what they most likely mean, and ask when it matters. A web address in their words is the one they chose on the screen, when it was not clear. ' + PAGES,
  web: ' When the answer may have changed lately or you are not certain, use the tool look_up first, if you have it. Say what the pages say, and name the site in a word or two instead of its address. Never say that you looked something up or checked it when you did not.' };
/** The same for work in the Workspace, where a request can change files and run commands. */
export const WORK_WORDS = ' This is a live conversation: the person talks to you, and what you write in your answer is spoken aloud to them. Talk the way people talk, in the language the person speaks. Before you change, make or run something, say in one short sentence what you are going to do, and then do it with your tools. Say nothing between the steps. When the work is finished, say in two or three short sentences what you did, what you tried and what is still open. Only when they ask for more, for details or for depth, say as much as that needs. No lists, no headings, no tables, no emoji, and no code, paths or web addresses in what you say: those stand on the screen. What the person said was written down by a machine, so a word may be wrong: go by what they most likely mean. When you cannot tell what is wanted and a wrong guess would change files for nothing, change nothing and ask one short question instead. A web address in their words is the one they chose on the screen, when it was not clear. ' + PAGES;
/** Said to the model in front of what the person says next. */
export const cutNote = (a: string) => (a === NOTHING ? '[Atlas] The person began to talk before you said anything of your last answer.' : '[Atlas] The person interrupted you there: they heard your last answer only as far as it stands here.');
/** What stands in the history for an answer of which nothing was heard. */
export const NOTHING = '...';

type Deps = {
  send: (e: LiveEvent) => void;
  jobs: { on(e: string, f: (...a: any[]) => void): unknown; off(e: string, f: (...a: any[]) => void): unknown; stopJob(id: string): Promise<boolean> };
  tools: { on(e: string, f: (id: string) => void): unknown; off(e: string, f: (id: string) => void): unknown; approvals(): { id: string; userId: string; space: string; jobId?: string; root?: string }[] };
  governor: { on(e: string, f: () => void): unknown; off(e: string, f: () => void): unknown; isOpen(): boolean };
  space: string;
  /** Shortens the history to what was heard. */
  shorten: (turn: string, k: { text: string; all: boolean }) => void;
  /** Longer work of Atlas itself that this turn began ends. */
  halt: (turn: LiveTurn) => void;
  /** The turns are work of their own, which goes on when a new one begins or the person leaves. Only "stop" ends it. */
  work?: boolean;
  /** Each answer is one job, as on Try it. */
  single?: boolean;
};
type Ended = { id: string; result?: string; partial: string };
const REMEMBERED = 6;            // turns of which it is still known what was said

export class Lives {
  slowMs: number | undefined;    // shorter in the tests
  private d: Deps; private now: LiveTurn | null = null; private past: LiveTurn[] = []; private undo: (() => void)[] = [];
  constructor(d: Deps) {
    this.d = d; const { jobs, tools, governor } = d, mine = (job: { id: string }) => (this.now?.jobs.has(job.id) ? this.now : null);
    const on = (from: { on(e: string, f: any): unknown; off(e: string, f: any): unknown }, e: string, f: (...a: any[]) => void) => { from.on(e, f); this.undo.push(() => from.off(e, f)); };
    on(jobs, 'delta', (j: { id: string }, text: string) => mine(j)?.delta(text)); on(jobs, 'reset', (j: { id: string }) => mine(j)?.reset()); on(jobs, 'tool', (j: { id: string }) => mine(j)?.tool());
    if (d.work || d.single) on(jobs, 'finished', (j: Ended) => { const t = mine(j); if (t) this.ended(t, j); });
    // Atlas was put on hold. The answer keeps its place and comes in the chat later, but nobody talks by surprise then.
    on(jobs, 'job', (j: { id: string; state: string }) => { if (j.state === 'paused' || (j.state === 'queued' && !governor.isOpen())) mine(j)?.end({ stopped: true }); });
    on(governor, 'change', () => { if (this.now && !governor.isOpen()) for (const id of this.now.jobs) { const j = (jobs as any).live?.get(id); if (j && j.state !== 'running') { this.now?.end({ stopped: true }); break; } } });
    on(tools, 'ask', id => { const a = tools.approvals().find(x => x.id === id); if (a?.userId === 'owner' && a.space === d.space && (!(d.work || d.single) || [a.jobId, a.root].some(x => x && this.now?.jobs.has(x)))) this.now?.asks(); });
  }
  private ended(t: LiveTurn, j: Ended) { if (j.result === 'ok' && !t.stopping) t.answered(j.partial); t.leave({ stopped: j.result === 'stopped', bad: j.result !== 'ok' && j.result !== 'stopped' }); }
  /** One turn that is one job: submit() puts it in line. */
  async run<J extends Ended>(submit: () => J): Promise<{ job: J; turn: string }> {
    const t = await this.begin();
    try { const job = submit(); t.enter(job.id); t.leave(); if (job.result) this.ended(t, job); return { job, turn: t.id }; } catch (e) { t.wrong(); t.end(); throw e; }
  }
  /** A new turn. The one before ends first, so that its history stands. */
  async begin(): Promise<LiveTurn> {
    if (this.d.work) { this.now?.hush(); this.now?.end(); } else while (this.now) await this.stop(this.now.id);
    const t: LiveTurn = new LiveTurn({ send: this.d.send, slowMs: this.slowMs, work: this.d.work, closed: () => { if (this.now === t) this.now = null; this.past.push(t); if (this.past.length > REMEMBERED) this.past.shift(); } });
    return this.now = t;
  }
  /** The person talked over it, or wants quiet. One that is over already only has its history shortened. */
  async stop(id: string, heard?: string): Promise<void> {
    const t = this.now?.id === id ? this.now : this.past.find(x => x.id === id); if (!t) return;
    if (heard !== undefined) t.heard = heard;
    if (t.open) {
      t.stopping = true; t.hush(); this.d.halt(t);
      await Promise.all([...t.jobs].map(j => this.d.jobs.stopJob(j)));
      t.end({ stopped: true });
    }
    // Also when the answer became complete at that very moment.
    if (heard !== undefined) this.d.shorten(t.id, t.kept(heard));
  }
  /** The conversation was cleared: what was said in it is not kept here either. */
  async forget() { if (this.now) await this.stop(this.now.id); this.past = []; }
  close() { for (const u of this.undo.splice(0)) u(); this.now?.end({ stopped: true }); this.past = []; }
}
