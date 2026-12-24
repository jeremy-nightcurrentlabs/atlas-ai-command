// Gives the next beta its number. Everything under "Next" in CHANGELOG.md becomes the notes of that version.
//   npm run new-version -- 0.1.0-beta.2     make it: change the number everywhere, then commit and push to main
//   node tools/installer/new-version.ts --check [tags...]   used by the workflow: everything fits, and the number is new
//   node tools/installer/new-version.ts --notes             the text for the release page
// Pushing the changed tools/installer/RELEASE to main builds and tries the installers. Only if all is well does the
// workflow make the git tag and the release. A number that was published is never used again.
import fs from 'node:fs';
import path from 'node:path';

const NUMBER = /^\d+\.\d+\.\d+(-beta\.\d+)?$/;
/** The notes of one version, or of "Next". null: there is no such part. */
export function part(changelog: string, version: string): string | null {
  const parts = changelog.split(/^## /m).slice(1), p = parts.find(x => x.split(/[ \n]/, 1)[0] === version);
  return p === undefined ? null : p.slice(p.indexOf('\n') + 1).trim();
}
/** Is a newer than b? A beta comes before the version it leads to. */
export function newer(a: string, b: string): boolean {
  const n = (v: string) => { const [main, beta] = v.split('-beta.'); return [...main.split('.').map(Number), beta === undefined ? Infinity : Number(beta)]; };
  const x = n(a), y = n(b), i = x.findIndex((v, k) => v !== y[k]);
  return i >= 0 && x[i] > y[i];
}
/** What is wrong with a version that is about to be published. Empty: nothing. tags: the versions published before, as git names them. */
export function problems(v: { release: string; app: string; package: string; lock: string; changelog: string }, tags: string[]): string[] {
  const out: string[] = [], r = v.release;
  if (!NUMBER.test(r)) out.push(`"${r}" is not a version number such as 0.1.0-beta.2`);
  for (const [name, x] of [['src/core/app.ts', v.app], ['package.json', v.package], ['package-lock.json', v.lock]]) if (x !== r) out.push(`${name} says ${x}, RELEASE says ${r}`);
  if (!part(v.changelog, r)) out.push(`CHANGELOG.md does not say what changed in ${r}`);
  if (tags.includes('v' + r)) out.push(`${r} was published already`);
  const later = tags.map(t => t.slice(1)).filter(t => NUMBER.test(t) && newer(t, r));
  if (later.length) out.push(`${later[0]} is newer and was published already`);
  return out;
}

if (import.meta.main) {
  const root = path.join(import.meta.dirname, '..', '..'), at = (f: string) => path.join(root, f), read = (f: string) => fs.readFileSync(at(f), 'utf8');
  const release = () => read('tools/installer/RELEASE').trim();
  const state = () => ({ release: release(), app: /APP_VERSION = '([^']+)'/.exec(read('src/core/app.ts'))?.[1] ?? '', package: JSON.parse(read('package.json')).version, lock: JSON.parse(read('package-lock.json')).version, changelog: read('CHANGELOG.md') });
  const stop = (why: string[]) => { console.error(why.join('\n')); process.exit(1); };
  const [what, ...rest] = process.argv.slice(2);
  if (what === '--check') { const p = problems(state(), rest); if (p.length) stop(p); console.log(`${release()} is ready to be made.`); }
  else if (what === '--notes') console.log(`## What changed\n\n${part(read('CHANGELOG.md'), release()) ?? stop(['CHANGELOG.md has no notes for this version.'])}\n\n${read('tools/installer/NOTES.md')}`);
  else {
    const old = state();
    if (!NUMBER.test(what ?? '')) stop(['Say the new number, for example: npm run new-version -- 0.1.0-beta.2']);
    if (!newer(what, old.release)) stop([`${what} is not newer than ${old.release}.`]);
    if (!part(old.changelog, 'Next')) stop(['There is nothing under "Next" in CHANGELOG.md.']);
    const put = (f: string, from: string | RegExp, to: string) => { const s = read(f), n = s.replace(from, () => to); if (n === s) stop([`${f} could not be changed.`]); fs.writeFileSync(at(f), n); };
    put('src/core/app.ts', `APP_VERSION = '${old.app}'`, `APP_VERSION = '${what}'`);
    put('package.json', `"version": "${old.package}"`, `"version": "${what}"`);
    const lock = JSON.parse(read('package-lock.json')); lock.version = lock.packages[''].version = what; fs.writeFileSync(at('package-lock.json'), JSON.stringify(lock, null, 2) + '\n');
    put('CHANGELOG.md', /^## Next\n/m, `## Next\n\n## ${what} (${new Date().toISOString().slice(0, 10)})\n`);
    fs.writeFileSync(at('tools/installer/RELEASE'), what + '\n');
    console.log(`This is ${what} now. Commit, and push to main to build, try and publish it.`);
  }
}
