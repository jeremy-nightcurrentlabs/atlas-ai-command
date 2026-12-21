// Operational log. Rules: no message content, and anything that looks like a key is masked.
import fs from 'node:fs';
import path from 'node:path';

let stream: fs.WriteStream | null = null;
let echo = process.env.ATLAS_LOG_ECHO === '1';

export function openLog(dir: string, opts: { echo?: boolean } = {}) {
  echo = opts.echo ?? true;
  const file = path.join(dir, 'core.log');
  // One older file is kept; the log cannot grow without end.
  try { if (fs.statSync(file).size > 5_000_000) fs.renameSync(file, file + '.1'); } catch { /* no log yet */ }
  stream = fs.createWriteStream(file, { flags: 'a' });
}

export function closeLog() { stream?.end(); stream = null; }

const SECRET = /\b(sk-[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]{8,}|[A-Fa-f0-9]{40,})\b/g;
export function mask(s: string): string { return s.replace(SECRET, '[hidden]'); }

export function log(area: string, msg: string, data?: Record<string, unknown>) {
  const line = mask(`${new Date().toISOString()} [${area}] ${msg}${data ? ' ' + JSON.stringify(data) : ''}`);
  stream?.write(line + '\n');
  if (echo) console.log(line);
}
