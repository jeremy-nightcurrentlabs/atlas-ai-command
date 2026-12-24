import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_NAME = 'Atlas AI Command';
export const APP_VERSION = '0.1.0-beta.3';

/**
 * Which copy of the code this is, in seven letters, when it runs from a folder kept by git: it tells two copies of the
 * same version apart. Read from git's own small files, without starting git. Empty when it is not known.
 */
export function buildId(root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')): string {
  const read = (...p: string[]) => { try { return fs.readFileSync(path.join(...p), 'utf8').trim(); } catch { return ''; } };
  let git = path.join(root, '.git');
  const link = /^gitdir: (.+)$/.exec(read(git));                 // a second working folder of the same repository
  if (link) git = path.resolve(root, link[1]);
  const head = read(git, 'HEAD'), ref = /^ref: (refs\/[\w./-]+)$/.exec(head)?.[1];
  const common = path.resolve(git, read(git, 'commondir') || '.');
  const id = !ref ? head : read(git, ref) || read(common, ref) || read(common, 'packed-refs').split('\n').find(l => l.endsWith(' ' + ref))?.split(' ')[0] || '';
  if (/^[0-9a-f]{40,64}$/.test(id)) return id.slice(0, 7);
  // An installed copy has no git folder: the installer wrote it down (tools/installer/config.cjs).
  try { const b = JSON.parse(read(root, 'package.json')).sourceCommit; return /^[0-9a-f]{40,64}$/.test(b) ? b.slice(0, 7) : ''; } catch { return ''; }
}
