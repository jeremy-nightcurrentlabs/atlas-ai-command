// Two logs in the "logs" folder. Rules for both: no message content, and anything that looks like a key is masked.
//   core.log   what Atlas itself does: engines, memory, the network.
//   ai.log     what happens to each request to an AI model: sizes, times, why it stopped, which tools were used and what
//              went wrong. Never what was asked or answered, and no file names: only numbers, names of models and tools,
//              and Atlas's own words.
import fs from './rooms/fs.ts';
import path from 'node:path';

let stream: fs.WriteStream | null = null, ai: fs.WriteStream | null = null;
let aiFile = '';
let echo = process.env.ATLAS_LOG_ECHO === '1';

export function openLog(dir: string, opts: { echo?: boolean } = {}) {
  echo = opts.echo ?? true;
  stream = openOne(path.join(dir, 'core.log'));
  ai = openOne(aiFile = path.join(dir, 'ai.log'));
}
function openOne(file: string) {
  // One older file is kept; the log cannot grow without end.
  try { if (fs.statSync(file).size > 5_000_000) fs.renameSync(file, file + '.1'); } catch { /* no log yet */ }
  return fs.createWriteStream(file, { flags: 'a' });
}

export function closeLog() { stream?.end(); ai?.end(); stream = ai = null; }

const SECRET = /\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,}|[A-Fa-f0-9]{40,}|(?:bot)?\d{5,20}:[A-Za-z0-9_-]{30,})\b/g;
export function mask(s: string): string { return s.replace(SECRET, '[hidden]'); }

export function log(area: string, msg: string, data?: Record<string, unknown>) {
  const line = mask(`${new Date().toISOString()} [${area}] ${msg}${data ? ' ' + JSON.stringify(data) : ''}`);
  stream?.write(line + '\n');
  if (echo) console.log(line);
}

/** The owner deletes the records of activity: what the AI log says about past requests goes with them. */
export function clearAiLog(gone?: (at: number) => boolean) {
  if (!aiFile) return;
  // Only some of them: every line begins with its time.
  if (gone) {
    for (const f of [aiFile, aiFile + '.1']) try {
      const all = fs.readFileSync(f, 'utf8').split('\n'), left = all.filter(l => !gone(Date.parse(l.slice(0, 24))));
      if (left.length < all.length) fs.writeFileSync(f, left.join('\n'));
    } catch { /* there is none */ }
    return;
  }
  try { fs.rmSync(aiFile + '.1', { force: true }); fs.truncateSync(aiFile); } catch { /* there is none */ }
}

/** One line about a request to an AI model. id: the job, so the lines of one request can be found together. */
export function aiLog(id: string, msg: string, data?: Record<string, unknown>) {
  ai?.write(mask(`${new Date().toISOString()} ${id.slice(0, 8)} ${msg}${data ? ' ' + JSON.stringify(data) : ''}`) + '\n');
}

/**
 * Why a tool did not work, without anything the model or the person wrote: the values it was handed become the name of
 * their setting, and quoted words and full paths are taken out. settings: the names of the tool's settings, which may stay.
 */
export function plainReason(reason: string, args: Record<string, unknown>, settings: string[] = []): string {
  let s = reason;
  const given = Object.entries(args).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim().length > 0).sort((a, b) => b[1].length - a[1].length);
  for (const [k, v] of given) for (const form of new Set([v, v.replace(/\\/g, '/').replace(/^(\.?\/)+/, ''), v.slice(0, 80)])) if (form.length > 1) s = s.split(form).join(`<${k}>`);
  return s.replace(/"([^"]*)"/g, (all, w) => (settings.includes(w) ? all : '"…"')).replace(/'[^']*'/g, "'…'").replace(/(?:[A-Za-z]:[\\/]|\/(?=\w))\S*/g, '<path>').replace(/\s+/g, ' ').slice(0, 300);
}
