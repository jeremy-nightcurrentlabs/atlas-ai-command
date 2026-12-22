// What kind of request is this? Worked out on this PC with plain rules, in well under a millisecond, before
// anything is queued. No model is asked, nothing is sent anywhere, and only the kind is ever kept.
import type { ChatMessage } from '../brains/types.ts';

export type Task = 'chat' | 'quick' | 'coding' | 'reasoning' | 'writing' | 'translate' | 'picture';
export const TASKS: Task[] = ['chat', 'quick', 'coding', 'reasoning', 'writing', 'translate', 'picture'];
export const TASK_WORDS: Record<Task, string> = { chat: 'Everyday question', quick: 'Quick question', coding: 'Writing code', reasoning: 'Careful thinking', writing: 'Writing and summing up', translate: 'Translating', picture: 'Making a picture' };
/** hard: 0 easy to 1 demanding. The numbers of tokens are estimates (a token is a piece of a word). */
export type Sized = { task: Task; hard: number; tokensIn: number; tokensOut: number };

export const isTask = (v: unknown): v is Task => typeof v === 'string' && (TASKS as string[]).includes(v);
export const tokensOf = (text: string) => Math.ceil(text.length / 3.6);

// Each sign adds its weight. Signs are words people really use, not only English ones where that is easy.
type Sign = [Exclude<Task, 'chat' | 'quick' | 'picture'>, number, RegExp];
const SIGNS: Sign[] = [
  ['coding', 4, /```/],
  ['coding', 3, /\b(?:javascript|typescript|python|c\+\+|c#|golang|rustlang|kotlin|powershell|bash script|sql query|regex|html|css|react|node\.?js|dockerfile|json schema|api endpoint)\b/i],
  ['coding', 3, /\b(?:refactor|debug|unit tests?|stack trace|traceback|compile[rs]?|codebase|pull request|git (?:commit|merge|rebase))\b/i],
  ['coding', 2, /\b(?:code|coding|program(?:me|ming)?|script|function|class|variable|algorithm|bug|exception|syntax)\b/i],
  ['coding', 3, /(?:^|\n)\s*(?:def |class |import |from \w+ import|function |const |let |var |#include|public |SELECT |<\w+[^>]{0,80}>)/],
  ['coding', 2, /[\w)\]]\s*(?:=>|===|!==|&&|\|\||\+=|::)\s*[\w([]/],
  ['reasoning', 3, /\b(?:step[- ]by[- ]step|prove|proof|theorem|derive|logic puzzle|riddle|think (?:carefully|hard|it through))\b/i],
  ['reasoning', 3, /\b(?:calculate|solve|equation|integral|derivative|probability|percentage of|how many (?:ways|different))\b/i],
  ['reasoning', 2, /\b(?:pros and cons|trade-?offs?|compare|analy[sz]e|evaluate|strategy|root cause|plan (?:for|out)|which is better|decide between)\b/i],
  ['reasoning', 2, /\d\s*[-+*/^=]\s*\d/],
  ['writing', 3, /\b(?:write|draft|compose|rewrite|reword|proofread)\b[^.\n]{0,60}\b(?:email|e-mail|letter|essay|story|poem|article|blog|speech|post|report|message|review|song|invitation|paragraph)\b/i],
  ['writing', 3, /\b(?:summar(?:y|i[sz]e)|sum up|tl;?dr|shorten this|key points|proofread|fix (?:the |my )?(?:grammar|spelling))\b/i],
  ['writing', 2, /\b(?:tell|write|make up) (?:me |us )?(?:a|an|another) (?:\w+ )?(?:story|poem|tale|limerick)\b/i],
  ['writing', 1, /\b(?:write|draft|tone|formal|friendlier|poem|story|essay)\b/i],
  ['translate', 5, /\b(?:translate|translation|übersetze?|traduc(?:e|ir|ción|tion)|traduire|traduci)\b/i],
  ['translate', 4, /\b(?:in|into|to) (?:english|german|french|spanish|italian|dutch|portuguese|polish|russian|ukrainian|chinese|japanese|korean|arabic|hindi|turkish|swedish)\s*[:?.!]?\s*$/i],
];

const OUT: Record<Task, number> = { chat: 300, quick: 80, coding: 900, reasoning: 800, writing: 650, translate: 250, picture: 0 };
const HARD: Record<Task, number> = { chat: 0.35, quick: 0.1, coding: 0.65, reasoning: 0.75, writing: 0.45, translate: 0.35, picture: 0.5 };

/**
 * Only the start and the end of a long text are looked at: what is wanted is nearly always said there. Long runs of
 * blanks are made short, so that no text anyone sends can make the patterns below slow.
 */
const gist = (text: string) => (text.length > 10_000 ? text.slice(0, 7000) + '\n' + text.slice(-3000) : text).replace(/\s{3,}/g, m => (m.includes('\n') ? '\n' : '  '));

function marks(text: string): Map<Task, number> {
  const t = gist(text);
  const m = new Map<Task, number>();
  for (const [task, w, re] of SIGNS) if (re.test(t)) m.set(task, (m.get(task) ?? 0) + w);
  return m;
}

export function sizeUp(messages: ChatMessage[], maxTokens?: number): Sized {
  const asked = messages.filter(m => m.role === 'user');
  const last = asked[asked.length - 1]?.content ?? '';
  const total = marks(last);
  const words = last.trim().split(/\s+/).filter(Boolean).length;
  // "Make it shorter" says little by itself: a short follow-up leans on what the conversation was about.
  if (words <= 25 && ![...total.values()].some(v => v >= 3)) {
    let lean = 0.6;
    for (const m of asked.slice(-4, -1).reverse()) { for (const [k, v] of marks(m.content)) total.set(k, (total.get(k) ?? 0) + v * lean); lean *= 0.6; }
  }
  let task: Task = 'chat', best = 1.5;
  for (const [k, v] of total) if (v > best) { task = k; best = v; }
  if (task === 'chat' && words <= 12 && asked.length <= 2) task = 'quick';
  const tokensIn = messages.reduce((n, m) => n + tokensOf(m.content) + 4, 0);
  const inLast = tokensOf(last);
  const lines = (gist(last).match(/^[ \t]*(?:[-*]|\d{1,3}[.)])[ \t]/gm) ?? []).length;       // a list of wishes is more to get right
  const hard = task === 'quick' ? 0.1 : Math.min(1, HARD[task] + Math.min(0.15, inLast / 6000) + Math.min(0.1, lines * 0.02));
  const out = task === 'translate' ? Math.max(40, inLast) : OUT[task];
  return { task, hard, tokensIn, tokensOut: Math.max(8, Math.min(maxTokens ?? Infinity, out)) };
}
export const pictureSize = (): Sized => ({ task: 'picture', hard: HARD.picture, tokensIn: 0, tokensOut: 0 });
