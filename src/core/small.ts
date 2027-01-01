// What makes work in a workspace easier for a small model (which ones those are: strength.ts). Such a model got 29 tools and about
// 10,000 tokens before its first word, looked for files by guessing their paths, and tried to copy text it cannot copy. So it gets few
// tools in few words, the files the request is about whole and with their paths, and may give a whole file where others change a line.
// Only pure functions here; parts/small.ts puts them to work.
import { fitTools, MORE, moreTool, slim } from './toolbox.ts';
import type { ToolDef } from './tools/types.ts';
import { extract, langOf } from './codemap.ts';

/** A file of up to so many lines (and letters) is written anew rather than changed in one place. */
export const WHOLE_LINES = 250, WHOLE_LETTERS = 12_000;
/** more_tools brings a small model tools as if its memory were no larger than this: about three at a time, not a whole set. */
export const OPENS = 5000;

/** What a tool is, in few words. args: what is said of its settings, '' for the tool's own words cut a little; a setting that is not named here is left out, and still works for a model that knows it. */
const WORDS: Record<string, { is: string; args: Record<string, string> }> = {
  list_files: { is: 'Lists the files in a folder.', args: { path: 'The folder. Leave out for the top folder.' } },
  read_file: { is: 'Reads a file. The line numbers it shows are not part of the file.', args: { path: 'The file, such as "src/app.js".', fromLine: 'First line, for a long file.', toLine: 'Last line.' } },
  search_files: { is: 'Finds text in all files, with file and line.', args: { query: 'The exact text to look for.', files: 'Only in these files, such as "*.css".' } },
  write_file: { is: `Creates a file, or replaces a whole file. For new files and files of up to ${WHOLE_LINES} lines.`, args: { path: 'The file, such as "src/app.js".', content: 'The whole text of the file, nothing left out.' } },
  edit_file: { is: 'Changes one place in a long file. For a short file use write_file.', args: { path: 'The file.', find: 'The text that is there now, copied exactly. Or lines by number: "lines 12-18".', replace: 'The new text for that place. It must be different.' } },
  check_project: { is: 'Runs the tests of the project and says what failed and where.', args: { only: 'One test file, or part of a test\'s name.', failed: 'true: only what failed last time.' } },
  run_command: { is: 'Runs one command in the workspace and gives what it printed. It must end by itself and ask nothing.', args: { command: 'The command, such as "node app.mjs --help".' } },
  try_page: { is: 'Opens a web page anew, does the steps and says after each one what the page shows and which errors came.', args: { path: 'The page, such as "index.html".', steps: 'In order, for example ["click New game", "press ArrowLeft x3", "type hello in #name", "wait 500", "js score"].' } },
  keep_plan: { is: 'The list of what was asked for. Send only lines that are new or finished. Give a check with a line, and Atlas does it and ticks the line.', args: { lines: '' } },
  how_to: { is: 'Reads a sheet with tested code.', args: { name: 'The name of the sheet.' } },
  make_pictures: { is: 'Has photos and other pictures made by a picture model and saved as PNG files in the workspace. Ask for all of them in one call, before you write the page.', args: { pictures: '' } },
  delete_file: { is: 'Deletes a file. Only when the person asked for that.', args: { path: 'The file.' } },
  rename_file: { is: 'Renames or moves a file.', args: { from: 'The file now.', to: 'Its new path.' } },
};
/** The first sentences of a description, up to n letters. */
const start = (s: unknown, n: number) => { const t = String(s ?? ''); if (t.length <= n) return t; const at = Math.max(t.lastIndexOf('. ', n), t.lastIndexOf(': ', n) > n * 0.8 ? -1 : t.lastIndexOf(', ', n)); return at > n / 3 ? `${t.slice(0, at)}.` : `${t.slice(0, n - 1).trimEnd()}…`; };
/** Every description inside a setting made short, however deep. */
const shorter = (v: any, n = 100): any => (Array.isArray(v) ? v.map(x => shorter(x, n)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'description' && typeof x === 'string' ? start(x, n) : shorter(x, n)])) : v);

/** A tool as a small model is told about it. What the tool does and takes stays the same. */
export function inShort(t: ToolDef): ReturnType<typeof slim> {
  // The one that brings the others is short already, and a connector's words are not Atlas's to choose.
  if (t.name === MORE) return slim(t);
  const w = Object.hasOwn(WORDS, t.name) ? WORDS[t.name] : undefined, { workspace: _, ...all } = t.parameters.properties ?? {}, properties: Record<string, any> = {};
  for (const [k, p] of Object.entries(all)) {
    if (!w) properties[k] = shorter(p);
    else if (Object.hasOwn(w.args, k)) properties[k] = w.args[k] ? { ...p, description: w.args[k] } : shorter(p, 420);
  }
  return { name: t.name, description: w?.is ?? start(t.description, 220), parameters: { type: 'object', ...(t.parameters.required ? { required: t.parameters.required } : {}), properties } };
}

const FIRST = ['list_files', 'read_file', 'search_files', 'write_file', 'edit_file', 'check_project', 'run_command'];
/** Is the request about something that is opened in a browser? */
export const aboutPage = (words: string) => /\b(?:html?|web ?(?:page|site|app)s?|pages?|sites?|browser|games?|canvas|css|buttons?|screen)\b/i.test(words);
/** Is the request about something that shows pictures? A website mostly does, a program with a window mostly does not. */
export const aboutPictures = (words: string) => /\b(?:pictures?|photos?|images?|illustrations?|portraits?|galler(?:y|ies)|banners?|backgrounds?|web ?sites?|home ?pages?|landing pages?)\b/i.test(words);
/**
 * The tools a small model is told about: the few every job needs, those Atlas itself speaks of (said), those it fetched (opened), and the one that gets the others.
 * said: what Atlas tells it, without the text of files. Named there and not offered, a tool would be guessed.
 */
export function fewTools(all: ToolDef[], o: { page: boolean; pictures?: boolean; said: string; opened?: string[]; plan?: boolean }, memory: number, share = 0.4): ToolDef[] {
  if (!all.length) return [];
  const names = new Set([...FIRST, ...(o.page ? ['try_page'] : []), ...(o.pictures ? ['make_pictures'] : []), ...(o.plan ? ['keep_plan'] : []), ...(o.opened ?? []).slice(0, 8), ...(o.said.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])]);
  const few = fitTools(all.filter(t => names.has(t.name)).map(t => ({ ...t, ...inShort(t) })), {}, Math.floor(memory * share / 0.4), FIRST), rest = all.filter(t => !few.some(f => f.name === t.name));
  const real = all.filter(t => few.some(f => f.name === t.name));
  return rest.length ? [...real, moreTool(rest, true)] : real;
}

/** The names a file is known by to the rest of the program and to the person: functions, classes, what it exports, ids and headings of a page. */
function marks(text: string, file: string): Map<string, string> {
  const lang = langOf(file), out = new Map<string, string>();
  if (lang) for (const d of extract(text, lang).defs) if (['function', 'method', 'class', 'type'].includes(d.k) || /^\s*export\b/.test(d.s)) out.set(`${d.in ?? ''}.${d.n}`, d.in ? `${d.in}.${d.n}` : d.n);
  if (/\.(?:html?|vue|svelte)$/i.test(file)) for (const m of text.matchAll(/\bid\s*=\s*["']([\w-]{1,60})["']/g)) out.set(`#${m[1]}`, `#${m[1]}`);
  if (/\.css$/i.test(file)) for (const m of text.matchAll(/^\s*([.#][\w-]{2,60})[^{};]*\{/gm)) out.set(m[1], m[1]);
  return out;
}
/**
 * A file that was written anew: what was in it and is gone. much: so much that it was hardly meant. A small model that is asked for one
 * more button gives back a page with that button and half of the rest. null: nothing is missing.
 */
export function lost(before: string, after: string, file: string): { gone: string[]; much: boolean } | null {
  const was = marks(before, file), now = marks(after, file), gone = [...was].filter(([k]) => !now.has(k)).map(([, n]) => n), rows = (s: string) => s.split('\n').filter(l => l.trim()).length;
  // Without names to go by, only the length tells.
  const less = rows(after) < rows(before) * 0.5 && rows(before) >= 20; if (!gone.length && !less) return null;
  return { gone, much: less || (gone.length >= 3 && gone.length >= was.size * 0.3) };
}
