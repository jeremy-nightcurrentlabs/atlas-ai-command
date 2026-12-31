// How much a model may think about a piece of work in a workspace. A small wish is done quicker and no worse with little thinking, a
// hard one needs room, and work whose tests keep failing gets more than it began with. Two things follow from the level: how many
// tokens of hidden thinking one round may have before it is stopped, and, for a model that knows levels itself, the one it is told.
//
// The level is chosen once, at the start, and goes up at most once: a model that is told another level reads the whole conversation
// anew, and on a home PC that costs as long as several steps.
export type Level = 'easy' | 'usual' | 'hard';
/** up: its tests kept failing, or a checker kept finding faults. */
export type Effort = { level: Level; up?: boolean };

const SMALL = /\b(?:rename|typo|spelling|spelled|misspelled|wording|reword|text|label|title|heading|colou?r|font|bold|bigger|smaller|margin|padding|icon|comment|placeholder|version number|link|swap|remove the|delete the|change .{1,60} (?:to|from|into)|replace .{1,60} (?:with|by))\b/i;
const HARD = /\b(?:algorithm|parser?|compiler|interpreter|tokeni[sz]er|grammar|solver|scheduler|concurren\w*|parallel|threads?|mutex|deadlock|race condition|async(?:hronous)?|websockets?|protocol|encrypt\w*|crypto\w*|auth(?:entication|orization)|security|migrat\w+|refactor\w*|rewrite|architecture|optimi[sz]\w*|performance|memory leak|cache|undo|redo|physics|collision|path ?finding|recursi\w+|dynamic programming|graph|tree|queue|state machine|simulation|engine|database|transactions?|time ?zones?|daylight|floating|rounding|unicode|streaming|incremental|diff|merge|sync\w*|offline|plug-?ins?)\b/gi;
const PUZZLE = /\b(?:why|sometimes|randomly|intermittent\w*|crash\w*|hangs?|freez\w+|flaky|wrong (?:result|answer|number|value)s?|does(?:n't| not) work|broken|cannot find|root cause)\b/i;

/** words: the person's request without the file the screen sends along. files: how many files of code the project has, 0 when that is not known. */
export function levelOf(words: string, files = 0): Level {
  const t = words.trim().slice(0, 12_000), n = t.split(/\s+/).filter(Boolean).length, wishes = (t.match(/^[ \t]*(?:[-*•]|\d{1,3}[.)])[ \t]/gm) ?? []).length, sentences = (t.match(/[.!?](?:\s|$)/g) ?? []).length || 1;
  const hard = new Set((t.match(HARD) ?? []).map(w => w.toLowerCase())).size, points = Math.min(3, hard) + Number(n > 120) + Number(n > 300) + Number(wishes >= 4) + Number(wishes >= 9) + Number(files > 60) + Number(files > 400) + Number(PUZZLE.test(t));
  if (n <= 30 && sentences <= 2 && !wishes && !hard && !PUZZLE.test(t) && SMALL.test(t)) return 'easy';
  return points >= 3 ? 'hard' : 'usual';
}

/** How much of the usual room for thinking one round gets. */
export const thinkShare = (e: Effort): number => (e.level === 'easy' ? 0.5 : e.level === 'hard' ? 1.5 : 1) + (e.up ? 0.5 : 0);

/** How much of the usual room for one round of thinking a small model gets, whatever its memory: 1,500 tokens for usual work. What it has not found by
 *  then it seldom finds: it goes round in circles, and each circle costs the person half a minute and leads it further away from the request. */
export const SMALL_THINKS = 0.375;

/** The levels a model's own template knows, from the least to the most. Empty: it knows none, or says so in a way that is not known here. */
export function levelsIn(template: unknown): string[] {
  if (typeof template !== 'string' || !/\breasoning_effort\b/.test(template)) return [];
  const list = /reasoning_effort\s+not\s+in\s*[([]([^)\]]{3,200})[)\]]/.exec(template)?.[1].match(/['"](\w+)['"]/g)?.map(s => s.slice(1, -1));
  const known = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']; return known.filter(l => (list ? list.includes(l) : ['low', 'medium', 'high'].includes(l)));
}
/** Which of its levels a model is told. undefined: nothing is said, and its own usual one counts. */
export function toldAs(e: Effort | undefined, levels: string[]): string | undefined {
  if (!e || levels.length < 2) return undefined;
  const at = (...names: string[]) => names.find(n => levels.includes(n)), step = (e.level === 'easy' ? 0 : e.level === 'usual' ? 1 : 2) + (e.up ? 1 : 0);
  return step === 0 ? at('low') : step === 1 ? undefined : at('xhigh', 'high');
}
