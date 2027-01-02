// Downloads a pinned engine build, checks its fingerprint, and unpacks it.
// A file whose fingerprint does not match is refused and deleted.
import fs from '../rooms/fs.ts';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from '../programs.ts';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import type { EngineBuild } from './manifest.ts';
import type { Paths } from '../paths.ts';
import { fileURLToPath } from 'node:url';

/**
 * Engines shipped inside the application: `engines/` beside `src/`. Atlas looks here first, so an
 * installed copy needs no download. The data folder is used only if an engine is missing here.
 */
export function bundledEnginesDir(): string {
  return process.env.ATLAS_ENGINES_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'engines');
}
export const engineFolder = (b: EngineBuild) => `${b.engine}-${b.build}-${b.backend}`;

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    // Only when the file is closed again: Windows does not move a folder with an open file in it.
    fs.createReadStream(file).on('data', d => h.update(d)).on('close', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

function exec(cmd: string, args: string[], cwd?: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { cwd, windowsHide: true, stdio: 'ignore' });
    c.on('error', reject);
    c.on('exit', code => code === 0 ? resolve() : reject(new Error(`${cmd} exited with ${code}`)));
  });
}

export async function unpack(archive: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  if (/\.zip$/i.test(archive) && process.platform === 'linux') {
    // Linux's usual tar cannot read zip files. Try the tools a Linux machine may have, in turn.
    for (const [cmd, args] of [['unzip', ['-o', '-q', archive, '-d', dest]], ['bsdtar', ['-xf', archive, '-C', dest]], ['python3', ['-m', 'zipfile', '-e', archive, dest]]] as [string, string[]][]) {
      try { await exec(cmd, args); return; } catch { /* try the next one */ }
    }
    throw new Error('This engine comes as a zip file and no tool to open it was found. Install "unzip" and try again.');
  }
  // Windows and macOS ship a tar that also reads zip files.
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  await exec(tar, ['-xf', archive, '-C', dest]);
}

export function findFile(dir: string, name: string, depth = 4): string | null {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name === name) return p;
    if (e.isDirectory() && depth > 0) { const f = findFile(p, name, depth - 1); if (f) return f; }
  }
  return null;
}

export function engineDir(paths: Paths, b: EngineBuild): string {
  return path.join(paths.engines, engineFolder(b));
}

/** Path of the engine program if this build is installed, otherwise null. */
export function installedExe(paths: Paths, b: EngineBuild): string | null {
  for (const dir of [path.join(bundledEnginesDir(), engineFolder(b)), engineDir(paths, b)]) {
    if (!fs.existsSync(path.join(dir, '.installed'))) continue;
    const exe = findFile(dir, b.exe);
    if (exe) return exe;
  }
  return null;
}

/** into: the folder to install under (the application's own `engines` folder when shipping; the data folder otherwise). */
export async function installBuild(paths: Paths, b: EngineBuild, onProgress: (msg: string) => void = () => {}, into?: string, signal?: AbortSignal): Promise<string> {
  const dir = into ? path.join(into, engineFolder(b)) : engineDir(paths, b);
  const have = into ? (fs.existsSync(path.join(dir, '.installed')) ? findFile(dir, b.exe) : null) : installedExe(paths, b);
  if (have) return have;
  for (const f of b.files) {
    const name = path.basename(new URL(f.url).pathname);
    const cached = path.join(paths.engineCache, name);
    if (!fs.existsSync(cached) || (await sha256File(cached)) !== f.sha256) {
      onProgress(`downloading ${name}`);
      const res = await fetch(f.url, { headers: { 'User-Agent': 'atlas-ai-command' }, redirect: 'follow', signal });
      if (!res.ok || !res.body) throw new Error(`download failed (${res.status}) for ${name}`);
      await pipeline(Readable.fromWeb(res.body as any), fs.createWriteStream(cached + '.part'), { signal });
      fs.renameSync(cached + '.part', cached);
      const got = await sha256File(cached);
      if (got !== f.sha256) { fs.rmSync(cached); throw new Error(`fingerprint mismatch for ${name}: refused`); }
    }
    onProgress(`unpacking ${name}`);
    await unpack(cached, dir);
  }
  const exe = findFile(dir, b.exe);
  if (!exe) throw new Error(`${b.exe} not found after unpacking`);
  if (process.platform !== 'win32') fs.chmodSync(exe, 0o755);
  await recordEngineFiles(dir);
  fs.writeFileSync(path.join(dir, '.installed'), JSON.stringify({ build: b.build, backend: b.backend, files: b.files.map(f => f.sha256), at: new Date().toISOString() }));
  return exe;
}

// ---------- a record of every installed engine file, to notice later if one has been changed

const RECORD = '.files.json';
function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p, base));
    else if (e.isFile() && e.name !== RECORD && e.name !== '.installed') out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}
export async function recordEngineFiles(dir: string): Promise<void> {
  const rec: Record<string, string> = {};
  for (const f of listFiles(dir)) rec[f] = await sha256File(path.join(dir, f));
  fs.writeFileSync(path.join(dir, RECORD), JSON.stringify(rec));
}
/**
 * Compares every installed engine file with the record made at install. The record's own
 * fingerprint is kept in the database, so the record cannot be quietly rewritten together with
 * the files. An engine installed before records were kept gets one now.
 */
export async function verifyEngineFiles(paths: Paths, kept: { get(name: string): string | null; set(name: string, sum: string): void }): Promise<{ checked: number; changed: string[]; firstRecord: number }> {
  let checked = 0, firstRecord = 0; const changed: string[] = [];
  const lock = engineLock();
  const roots = [bundledEnginesDir(), paths.engines].filter(r => fs.existsSync(r));
  for (const root of roots) for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    const dir = path.join(root, e.name);
    if (!e.isDirectory() || !fs.existsSync(path.join(dir, '.installed'))) continue;
    // Best: fingerprints of every file, written in the source code of this version of Atlas.
    const pinned = lock[`${process.platform}-${process.arch}/${e.name}`];
    if (pinned) {
      const now = new Set(listFiles(dir));
      for (const [file, want] of Object.entries(pinned)) {
        checked++;
        if (!now.has(file)) { changed.push(`${e.name}/${file} (missing)`); continue; }
        now.delete(file);
        if (await sha256File(path.join(dir, file)) !== want) changed.push(`${e.name}/${file}`);
      }
      for (const file of now) changed.push(`${e.name}/${file} (added)`);
      continue;
    }
    const recFile = path.join(dir, RECORD);
    const known = kept.get(e.name);
    if (!fs.existsSync(recFile) && !known) { await recordEngineFiles(dir); kept.set(e.name, await sha256File(recFile)); const n = listFiles(dir).length; checked += n; firstRecord += n; continue; }
    if (!fs.existsSync(recFile)) { changed.push(e.name + ' (its record is missing)'); continue; }
    const sum = await sha256File(recFile);
    if (!known) kept.set(e.name, sum);             // record made at install by this version: remember its fingerprint
    else if (known !== sum) { changed.push(e.name + ' (its record was altered)'); continue; }
    let rec: Record<string, string>;
    try { rec = JSON.parse(fs.readFileSync(recFile, 'utf8')); } catch { changed.push(e.name + ' (its record cannot be read)'); continue; }
    const now = new Set(listFiles(dir));
    for (const [file, want] of Object.entries(rec)) {
      checked++;
      if (!now.has(file)) { changed.push(`${e.name}/${file} (missing)`); continue; }
      now.delete(file);
      if (await sha256File(path.join(dir, file)) !== want) changed.push(`${e.name}/${file}`);
    }
    for (const file of now) changed.push(`${e.name}/${file} (added)`);
  }
  return { checked, changed, firstRecord };
}

// ---------- fingerprints of every engine file, kept in the source code

const LOCK_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'engines.lock.json');
export function engineLock(): Record<string, Record<string, string>> {
  try { return JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8')); } catch { return {}; }
}
/** For maintainers: write the fingerprints of one freshly installed, fingerprint-checked build into the lock. */
export async function lockEngineFiles(dir: string, platform = `${process.platform}-${process.arch}`): Promise<number> {
  const lock = engineLock();
  const rec: Record<string, string> = {};
  for (const f of listFiles(dir).sort()) rec[f] = await sha256File(path.join(dir, f));
  lock[`${platform}/${path.basename(dir)}`] = rec;
  fs.writeFileSync(LOCK_FILE, JSON.stringify(Object.fromEntries(Object.entries(lock).sort()), null, 1) + '\n');
  return Object.keys(rec).length;
}
