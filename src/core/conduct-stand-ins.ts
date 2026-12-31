// Stand-ins for the pieces that are built beside the conductor (docs: wishes.ts, strength.ts, trials.ts). When those are there,
// conduct.ts and parts/conduct.ts import from them, and this file goes.
import type { Brain } from './brains/types.ts';

// ---- wishes.ts
export type Wish = { n: number; what: string; from: string; under?: string };
/** Every list item, and every sentence outside of lists, headings and code. */
export function wishesOf(request: string): Wish[] {
  const out: Wish[] = []; let under: string | undefined, code = false;
  const add = (from: string) => { const what = from.replace(/[*_`]{2,}/g, '').replace(/\s+/g, ' ').trim(); if (what.split(' ').length >= 2 && !out.some(w => w.what === what)) out.push({ n: out.length + 1, what: what.slice(0, 220), from, ...(under ? { under } : {}) }); };
  for (const raw of request.split('\n')) {
    const l = raw.trim(); if (/^(?:```|~~~)/.test(l)) { code = !code; continue; } if (code || !l) continue;
    const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(l) ?? /^([^.!?:]{2,80}):$/.exec(l); if (h) { under = h[1]; continue; }
    const item = /^(?:[-*•]|\d{1,3}[.)])\s+(.+)$/.exec(l); if (item) add(item[1]); else for (const s of l.split(/(?<=[.!?])\s+/)) add(s);
  }
  return out;
}

/** The words of a wish on the list: with the heading where it needs that. */
export const lineOf = (w: Wish): string => (w.under && !w.what.toLowerCase().startsWith(w.under.toLowerCase()) ? `${w.under}: ${w.what}` : w.what);
/** Is something to be done, or is it a question? */
export function kindOf(request: string): 'work' | 'talk' | 'unsure' {
  const ends = request.match(/[.!?？。](?=\s|$)/g) ?? [], asks = ends.filter(e => /[?？]/.test(e)).length; return asks && asks * 2 >= Math.max(ends.length, wishesOf(request).length) ? 'talk' : 'work';
}

// ---- strength.ts
export type Strength = 'small' | 'usual';
export function strengthOf(brain: Brain): Strength {
  const c = brain.row.config ?? {}; if (c.strength === 'small' || c.strength === 'usual') return c.strength;
  const n = /(?<![\w.])(\d{1,3}(?:\.\d+)?)b(?!\w)/i.exec(`${c.modelPath ?? c.model ?? ''} ${brain.row.name}`)?.[1]; return n && Number(n) <= 13 ? 'small' : 'usual';
}

// ---- trials.ts
export type Outcome = { ok: boolean; facts: string; hint?: boolean; cannot?: boolean };
/** Throws in words a model can act on when the lines cannot be read. */
export function parseProgram(lines: string[]): unknown[] {
  for (const l of lines) if (!/^(?:file|run|start|stop|GET|POST|PUT|PATCH|DELETE|HEAD|says|exit|error|status|json|keep)\b/.test(l)) throw new Error(`"${l.slice(0, 80)}" is not one of the forms`);
  if (!lines.some(l => /^(?:says|exit|error|status|json)\b/.test(l))) throw new Error('nothing says what must come out');
  return lines;
}
export const HOW = '"file data.csv: a,b\\n1,2" (makes a file in a scratch copy of the project, \\n is a line break), "run node app.mjs list" (one command; add " with input: ..." for what is typed), "start node server.mjs" (a server; Atlas picks PORT and waits until it answers), "stop", "GET /people", "POST /people {"name":"Al"}" (add " as TOKEN" or " header Name: value"). '
  + 'After any of these, what must come out: "says TEXT", "says not TEXT", "exit 0", "exit not 0", "error says TEXT", "status 201", "json path.to[0].x = VALUE" (also !=, >, <, contains, length N), "keep json token as T" and later {T} in any line';
