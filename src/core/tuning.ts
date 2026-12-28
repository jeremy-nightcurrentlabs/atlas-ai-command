// Finding the right size for a model on this very computer. The sums in context.ts say what should fit. These quick tests say how it
// really goes: how fast the model reads and writes with little and with much to keep in mind, how much memory is left for other
// programs meanwhile, and whether it can use tools. What they find counts on this computer only, and until it changes.
import crypto from 'node:crypto';
import { BASIC, sizes } from './context.ts';
import { Pace } from './pace.ts';
import { tokens } from './toolbox.ts';
import type { Brain, ChatMessage, ToolSpec } from './brains/types.ts';
import type { ToolCall } from './tools/types.ts';

/** What the tests measured with one size. Speeds are in tokens a second. */
export type Measured = {
  ctx: number;
  readPerSec: number | null;
  write: number | null;          // with almost nothing in mind
  writeFull: number | null;      // with the memory nearly full
  filled: number;                // how much was in its mind then
  ramFreeMb: number | null;      // the least ordinary memory that was free meanwhile
  cardFreeMb: number | null;     // the least on the card, where that is told exactly
  tools: 'yes' | 'no' | 'unsure';
  recalled: boolean | null;      // did it find what stood at the start of a long text
  late?: true;                   // a part was not finished in the time there is
  failed?: string;               // it stopped or gave an error
};
export type Reason = 'good' | 'failed' | 'ram' | 'card' | 'slow' | 'reading';
/** What is kept with a model. key: the computer and the model file it holds for. */
export type Tuned = Measured & { at: number; key: string; reason: Reason; use: number; done: boolean; tries: number };

/** Work on files needs this much, so slowness alone never takes it away. */
const WORK = 16_384;
/** Reading everything once takes this long at most, in seconds. A model has to do that when it goes back to older work. */
const READ_MOST = 300;
/** Below this share of its first speed a full memory costs too much, unless it still writes quickly. */
const DROP = 0.6, QUICK = 45;
/** From this share on its memory counts as nearly full. */
const FULL = 0.55;
const TIGHT = { part: 0.03, least: 600, most: 1500 }, ROOMY = { part: 0.08, least: 2000 }, CARD_TIGHT = 100;
/** Taking less in mind has to give at least this much ordinary memory back, in MB. Otherwise something else fills it. */
export const GAIN_MB = 250;

/** Is this size right on a computer with so much ordinary memory? */
export function judge(m: Measured, ramMb: number): { reason: Reason; roomy: boolean } {
  const ratio = m.write && m.writeFull ? m.writeFull / m.write : null, tight = Math.min(TIGHT.most, Math.max(TIGHT.least, ramMb * TIGHT.part));
  if (m.failed) return { reason: 'failed', roomy: false };
  if (m.ctx > BASIC && m.ramFreeMb !== null && m.ramFreeMb < tight) return { reason: 'ram', roomy: false };
  if (m.ctx > BASIC && m.cardFreeMb !== null && m.cardFreeMb < CARD_TIGHT) return { reason: 'card', roomy: false };
  if (m.ctx > WORK && m.readPerSec && m.ctx / m.readPerSec > READ_MOST) return { reason: 'reading', roomy: false };
  if (m.ctx > WORK && ratio !== null && ratio < DROP && m.writeFull! < QUICK) return { reason: 'slow', roomy: false };
  return { reason: 'good', roomy: !m.late && ratio !== null && ratio >= 0.75 && m.recalled !== false && (m.ramFreeMb ?? 0) >= Math.max(ROOMY.least, ramMb * ROOMY.part) };
}
/** The next size to use after this one was not right. */
export function lower(m: Measured, reason: Reason): number {
  const least = reason === 'reading' || reason === 'slow' ? WORK : BASIC, most = reason === 'reading' && m.readPerSec ? m.readPerSec * READ_MOST : Infinity;
  return Math.max(least, sizes(m.ctx - 1).findLast(n => n <= most) ?? least);
}

const LINES = ['The shop in Harbor Street sold {n} blue lamps on day {d}.', 'A boat with {n} boxes of apples came in on day {d}.', 'On day {d} the baker made {n} loaves and gave the rest away.', 'The school bus stopped {n} times on day {d}, and nobody was late.'];
/** Plain text of about this many tokens, made up anew each time. The word to find stands near the start. */
export function longText(size: number, word: string): string {
  const out = [`These are the notes of house ${crypto.randomBytes(3).toString('hex')}.`, `The secret word is ${word}.`]; let n = out.reduce((s, l) => s + tokens(l), 0);
  for (let i = 0; n < size; i++) { const l = LINES[i % 4].replace('{n}', String(crypto.randomInt(10, 99))).replace('{d}', String(i + 1)); out.push(l); n += tokens(l) + 1; }
  return out.join('\n');
}
const WORDS = ['walnut', 'violin', 'glacier', 'lantern', 'tractor', 'saffron', 'harvest', 'compass'];
const NOTE: ToolSpec = { name: 'save_note', description: 'Saves a short note for the person.', parameters: { type: 'object', properties: { title: { type: 'string', description: 'The title of the note.' }, count: { type: 'integer', description: 'How many things the note is about.' } }, required: ['title', 'count'] } };
const STORY = 'Write a story of about 200 words about a lighthouse keeper and a storm.';

export type Probe = {
  signal: AbortSignal; engineUrl?: string;
  free(): Promise<{ ramMb: number | null; cardMb: number | null }>;
  /** The longest one test may take, in seconds. */
  longest: number;
  step?(done: number, of: number): void;
};

/** Puts one model through the tests, with the size it is loaded with. Throws only when it was stopped from outside. */
export async function measure(b: Brain, ctx: number, p: Probe): Promise<Measured> {
  const m: Measured = { ctx, readPerSec: null, write: null, writeFull: null, filled: 0, ramFreeMb: null, cardFreeMb: null, tools: 'unsure', recalled: null };
  const least = (a: number | null, n: number | null) => (n === null ? a : a === null ? n : Math.min(a, n));
  let looking = false;
  const look = async () => { if (looking) return; looking = true; try { const f = await p.free(); m.ramFreeMb = least(m.ramFreeMb, f.ramMb); m.cardFreeMb = least(m.cardFreeMb, f.cardMb); } catch { /* not measured just now */ } finally { looking = false; } };
  const ask = async (messages: ChatMessage[], maxTokens: number, tools?: ToolSpec[]) => {
    const pace = new Pace(), late = AbortSignal.timeout(p.longest * 2000); let text = '', calls: ToolCall[] = [], tin = 0;
    pace.begin();
    try {
      await b.chat!({ messages, partial: '', think: false, temperature: 0.3, maxTokens, tools }, { signal: AbortSignal.any([p.signal, late]), engineUrl: p.engineUrl,
        onDelta: t => { text += t; }, onPace: (n, about) => pace.tick(n, about), onPaceTotal: (n, ms) => pace.total(n, ms), onUsage: i => { tin = i; }, onToolCalls: c => { calls = c; } });
    } catch (e) { if (late.aborted && !p.signal.aborted) throw Object.assign(new Error('it took too long'), { late: true }); throw e; } finally { pace.end(); }
    const v = pace.view(); return { text, calls, tin, perSec: v.average, readMs: v.readMs };
  };
  const user = (content: string): ChatMessage[] => [{ role: 'user', content }], word = () => WORDS[crypto.randomInt(WORDS.length)];
  const timer = setInterval(() => void look(), 700), STEPS = 4; timer.unref?.();
  try {
    await look();
    await ask(user(STORY), 40); p.step?.(1, STEPS);                                  // to warm up
    // A short text first: how fast it reads, and how many tokens it really counts for a text like this.
    const size = Math.min(2000, Math.floor(ctx * 0.3)), first = longText(size, word()), a = await ask(user(`${first}\n\nSay "ready".`), 24), real = a.tin > size * 0.3 && a.tin < size * 3 ? a.tin / tokens(first) : 1.4;
    if (a.readMs > 0 && a.tin > 0) m.readPerSec = Math.round(a.tin / a.readMs * 1000);
    p.step?.(2, STEPS);
    for (let i = 0; i < 2 && m.tools !== 'yes'; i++) {
      try {
        const t = await ask([{ role: 'system', content: 'You have tools. Use a tool when it does the job.' }, ...user('Save a note with the title "Milk" and the count 3. Use the tool save_note.')], 400, [NOTE]), c = t.calls[0];
        m.tools = c?.name === 'save_note' && /milk/i.test(String(c.args?.title)) && Number(c.args?.count) === 3 ? 'yes' : i ? 'no' : 'unsure';
      } catch (e) { if (p.signal.aborted || (e as any).late || !/\(code (400|404|422|500|501)\)/.test((e as Error).message)) throw e; m.tools = 'no'; break; }
    }
    p.step?.(3, STEPS);
    m.write = (await ask(user(STORY), 160)).perSec;
    p.step?.(3, STEPS);
    // Then nearly full, as far as that can be read in the time there is. The first readings are slow, because a big model still comes
    // off the disk then. So when the time allows less than full, it is worked out again from what was read just now.
    let most = Math.floor((ctx - 400) * 0.85);
    const allowed = () => Math.min(most, m.readPerSec ? Math.floor(m.readPerSec * p.longest * 0.8) : most);
    for (let i = 0, fill = allowed(); i < 4; i++) {
      const w = word();
      try {
        const f = await ask(user(`${longText(Math.floor(fill / real), w)}\n\nFirst say the secret word from the start of these notes. Then write a story of about 100 words with it.`), 160);
        m.writeFull = f.perSec; m.filled = f.tin || fill; m.recalled = f.text.trim() ? f.text.toLowerCase().includes(w) : null;
        if (f.readMs > 0 && f.tin > size) m.readPerSec = Math.round(f.tin / f.readMs * 1000);
        const next = allowed(); if (fill >= most || next < fill * 1.3) break;
        fill = next;
      } catch (e) { if (!(e as any).tooLong) throw e; most = fill = Math.floor(fill * 0.7); }
    }
    if (m.filled < ctx * FULL) m.late = true;
    p.step?.(4, STEPS); await look();
  } catch (e) {
    if (p.signal.aborted) throw e;
    // It answers, but reading takes for ever: that is slowness, not a fault.
    if ((e as any).late) { m.late = true; m.readPerSec = Math.min(m.readPerSec ?? Infinity, Math.max(1, Math.floor(Math.floor(ctx * 0.8) / (p.longest * 2)))); }
    else m.failed = (e as Error).message.slice(0, 200);
  } finally { clearInterval(timer); }
  return m;
}
