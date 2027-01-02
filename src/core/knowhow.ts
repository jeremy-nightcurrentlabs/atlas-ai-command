// Know-how sheets: short, tested notes on how a thing is done right, read by a model at the moment it needs them. A small
// model knows the outline of most things and gets details wrong: a wrong note in a tune, a Stop button that stops nothing,
// snow that races on a fast screen. The built-in sheets are the files in know-how/ and the tunes in tunes.ts; the code in
// them is run by test/know-how.test.ts. A project may add its own: Markdown files in .atlas/know-how/ (first line = what the
// sheet is for), or skills as other tools keep them, in .agents/skills/<name>/SKILL.md.
import fs from './rooms/fs.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Workspaces } from './workspace.ts';
import { TUNES, tuneSheet } from './tunes.ts';

export type Sheet = { name: string; about: string; text: string; own?: string };

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'know-how');
/** Where a project's own sheets are looked for. */
export const OWN = '.atlas/know-how', SKILLS = '.agents/skills';
const MOST_OWN = 24, MOST_TEXT = 8000, MOST_ABOUT = 90;
const oneLine = (s: string, n: number) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/** A name as a model may write it: "Jingle Bells", "play_tune.md" and "play-tune" are the same. */
export const plainName = (s: unknown) => (typeof s === 'string' ? s : '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\.md$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

let shipped: Sheet[] | null = null;
/** The sheets that come with Atlas. Read once. */
export function builtIn(): Sheet[] {
  if (shipped) return shipped;
  const out: Sheet[] = [];
  for (const f of fs.readdirSync(DIR).filter(f => f.endsWith('.md')).sort()) {
    const text = fs.readFileSync(path.join(DIR, f), 'utf8').replace(/\r\n/g, '\n').trim();
    out.push({ name: f.slice(0, -3), about: text.split('\n')[0], text });
  }
  for (const t of TUNES) out.push({ name: `tune-${t.name}`, about: `the correct notes of ${t.title}`, text: tuneSheet(t) });
  return shipped = out;
}

/** The first line says what a sheet is for. A skill of another tool says it in "description:" at its top. */
function read(text: string, name: string): Sheet | null {
  let body = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'), about = '';
  const top = /^---\n([\s\S]*?)\n---\n?/.exec(body);
  if (top) { about = /^description:\s*(.+)$/m.exec(top[1])?.[1].replace(/^["']|["']$/g, '') ?? ''; body = body.slice(top[0].length); }
  body = body.trim(); about = oneLine(about || body.split('\n')[0].replace(/^#+\s*/, ''), MOST_ABOUT);
  return body && about ? { name, about, text: body.length > MOST_TEXT ? `${body.slice(0, MOST_TEXT)}\n[The sheet is longer. The rest was left out.]` : body } : null;
}

/** The project's own sheets. A file that is private by Atlas's rules is never read, and a link that leads out of the workspace is not followed. */
export function ownSheets(ws: Workspaces, id: string): Sheet[] {
  const out: Sheet[] = [];
  let w: ReturnType<Workspaces['get']>, root: string;
  try { w = ws.get(id); root = fs.realpathSync.native(w.path); } catch { return out; }
  const take = (rel: string, called: string) => {
    const name = plainName(called);
    if (!name || out.length >= MOST_OWN || out.some(s => s.name === name)) return;
    try {
      const full = ws.resolve(w, rel, { mustExist: true }), real = fs.realpathSync.native(full);     // resolve refuses what lies outside
      if ([full, real].some(p => Workspaces.describe(path.basename(p), 0).sensitive) || Workspaces.inGit(rel) || Workspaces.inGit(path.relative(root, real))) return;
      const st = fs.statSync(real);
      if (!st.isFile() || st.size > 400_000) return;
      const buf = fs.readFileSync(real);
      if (buf.subarray(0, 8000).includes(0)) return;
      const sheet = read(buf.toString('utf8'), name);
      if (sheet) out.push({ ...sheet, own: rel });
    } catch { /* gone, a link that leads out, or not readable: it is no sheet */ }
  };
  const names = (rel: string) => { try { return fs.readdirSync(ws.resolve(w, rel, { mustExist: true }), { withFileTypes: true }).map(e => e.name).sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)).slice(0, 200); } catch { return []; } };
  for (const n of names(OWN)) if (/\.md$/i.test(n)) take(`${OWN}/${n}`, n);
  for (const n of names(SKILLS)) take(`${SKILLS}/${n}/SKILL.md`, n);
  return out;
}

/** Every sheet for a workspace. One of the project's own takes the place of a built-in one with the same name. */
export function sheetsFor(ws: Workspaces | null, id?: string): Sheet[] {
  const own = ws && id ? ownSheets(ws, id) : [];
  return [...own, ...builtIn().filter(s => !own.some(o => o.name === s.name))];
}

/** The sheet a model means. An exact name first, then the one name that holds all its words ("jingle bells" finds tune-jingle-bells). */
export function findSheet(sheets: Sheet[], asked: unknown): Sheet | null {
  const name = plainName(asked); if (!name) return null;
  const exact = sheets.find(s => s.name === name); if (exact) return exact;
  const words = name.split('-').filter(w => !['tune', 'tunes', 'the', 'a', 'sheet', 'song'].includes(w));
  const near = words.length ? sheets.filter(s => words.every(w => s.name.split('-').includes(w))) : [];
  return near.length === 1 ? near[0] : null;
}

const COMMON = new Set(['with', 'that', 'this', 'from', 'like', 'such', 'page', 'file', 'work', 'once', 'every', 'make', 'thing', 'corre', 'notes']);
const stems = (s: string) => new Set((s.toLowerCase().match(/[a-z]{4,}/g) ?? []).map(w => w.replace(/s$/, '').slice(0, 5)).filter(w => !COMMON.has(w)));
/** Languages as a request or a sheet names them. The last ones have no sheet of their own. */
const TONGUES: [string, RegExp][] = [['python', /\bpython ?\d?\b|\.py\b/i], ['node', /\bnode(?:\.?js)?\b|\b(?:java|type)script\b|\bnpm\b|\.[mc]?[jt]s\b/i], ['other', /\b(?:golang|rust|php|ruby|java|kotlin|bash|powershell|perl|lua|swift)\b|\bc(?:#|\+\+)|\bin go\b/i]];
const tonguesIn = (s: string) => TONGUES.filter(([, re]) => re.test(s)).map(([t]) => t);
/** The language a sheet is for, if it is for one. */
export const tongueOf = (s: Sheet): string | undefined => tonguesIn(`${s.name.replace(/-/g, ' ')} ${s.about}`)[0];
/** The sheets that fit a request: they share two words with it, or it names the tune. A model with the whole list read five sheets and never the one for its house and its tree.
 *  A request that names its language gets no sheet for another one: "in Node without packages" brought up two for Python, because they too were about a command line and files. */
export function fitting(sheets: Sheet[], request: string): string[] {
  const words = stems(request), named = tonguesIn(request), all = request.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return sheets.filter(s => { const t = tongueOf(s); return !t || !named.length || named.includes(t); }).map(s => ({ s, n: s.name.startsWith('tune-') ? (all.includes(s.name.slice(5)) ? 9 : 0) : [...stems(`${s.name} ${s.about}`)].filter(w => words.has(w)).length })).filter(x => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 5).map(x => x.s.name);
}

/** The "Rules that are often broken" of the first sheets named that have some. Qwen4 was told to read the sheet for its house and its tree, and went on without opening it: the rules now come to the model by themselves. Not those of a project's own sheets, which are read on purpose. */
export function rulesOf(sheets: Sheet[], names: string[], most = 3): string {
  const rules = names.map(n => sheets.find(s => s.name === n && !s.own)).map(s => ({ n: s?.name, r: /^Rules that are often broken:\n((?:- .+(?:\n|$))+)/m.exec(s?.text ?? '')?.[1].trimEnd() }));
  return rules.filter(x => x.r).slice(0, most).map(x => `Rules from ${x.n}:\n${x.r}`).join('\n');
}

/** The list: one line a sheet, the tunes together in one line. short: names only, for a model with little memory. */
export function listSheets(sheets: Sheet[], short = false): string {
  const tunes = sheets.filter(s => !s.own && s.name.startsWith('tune-')), rest = sheets.filter(s => !tunes.includes(s));
  const line = (s: Sheet) => (short ? s.name : `${s.name}: ${s.about}`);
  const out = [...rest.filter(s => s.own), ...rest.filter(s => !s.own)].map(line);
  if (tunes.length) out.push(`tune-NAME: the correct notes of a tune. NAME is one of ${tunes.map(s => s.name.slice(5)).join(', ')}`);
  return short ? out.join('; ') : out.map(l => `- ${l}`).join('\n');
}
