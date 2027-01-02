// Gives the next version its number, by the rules of semver.org. Everything under "Next" in CHANGELOG.md becomes the notes
// of that version. When nothing is written there, the first line of every change since the last version is used.
//   npm run release -- beta                 the next beta: 0.1.0-beta.4 becomes 0.1.0-beta.5, and 0.1.0 becomes 0.1.1-beta.1
//   npm run release -- patch | minor | major   a finished version: repairs only, new things, or something old no longer works
//   npm run new-version -- 0.2.0-beta.1     a number of your own choice
//   Then commit, and push to main. With --push at the end it does both by itself, which publishes the version if every check passes.
//   On GitHub the same is a button: Actions, "New version", "Run workflow".
//   node tools/installer/new-version.ts --check [tags...]   used by the workflow: everything fits, and the number is new
//   node tools/installer/new-version.ts --notes             the text for the release page
// Pushing the changed tools/installer/RELEASE to main builds and tries the installers. Only if all is well does the
// workflow make the git tag and the release. A number that was published is never used again.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { NUMBER, newer } from '../../src/core/app.ts';
// @ts-ignore: plain JavaScript, run by the builds of the phone apps
import { storeNumber } from '../../mobile/prepare.mjs';

/** The notes of one version, or of "Next". null: there is no such part. */
export function part(changelog: string, version: string): string | null {
  const parts = changelog.split(/^## /m).slice(1), p = parts.find(x => x.split(/[ \n]/, 1)[0] === version);
  return p === undefined ? null : p.slice(p.indexOf('\n') + 1).trim();
}
/** The number after this one. A finished version ends the betas before it: after 0.2.0-beta.3 both patch and minor give 0.2.0. */
export function next(now: string, kind: string): string | null {
  const m = NUMBER.exec(now) && /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(now); if (!m) return null;
  const [major, minor, patch] = m.slice(1, 4).map(Number), beta = m[4] === undefined ? null : Number(m[4]);
  if (kind === 'beta') return beta === null ? `${major}.${minor}.${patch + 1}-beta.1` : `${major}.${minor}.${patch}-beta.${beta + 1}`;
  if (kind === 'patch') return `${major}.${minor}.${beta === null ? patch + 1 : patch}`;
  if (kind === 'minor') return beta !== null && patch === 0 ? `${major}.${minor}.0` : `${major}.${minor + 1}.0`;
  if (kind === 'major') return beta !== null && patch === 0 && minor === 0 ? `${major}.0.0` : `${major + 1}.0.0`;
  return null;
}
/** Lines for the changelog from the first lines of changes, for when nobody wrote any. Each once, without the ones that say nothing to an owner. */
export function lines(subjects: string[]): string {
  const say = subjects.map(s => s.trim().replace(/\.$/, '')).filter(s => s && !/^(Merge |Take in |Version \d|Bump |(build|chore|ci|docs|refactor|style|test)(\(.*?\))?!?: )/.test(s))
    .map(s => s.replace(/^[a-z]+(\(.*?\))?!?: /, '')).map(s => s[0].toUpperCase() + s.slice(1));
  return [...new Set(say)].map(s => `- ${s}.`).join('\n');
}
/** What F-Droid shows under "What's new": the first words of each change, as many as fit in the 500 characters it takes. */
export function short(notes: string, link: string): string {
  const end = `\nEverything that changed: ${link}\n`; let out = '';
  for (const line of notes.split('\n').filter(l => l.startsWith('- '))) {
    const say = line.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'), one = (/^- .+?[.:](?=\s|$)/.exec(say)?.[0] ?? say).replace(/:$/, '.') + '\n';
    if (out.length + one.length + end.length <= 500) out += one;
  }
  return out + end;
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
  // The version published before this one: the text for the release page links to everything that changed since.
  const before = (v: string) => [...read('CHANGELOG.md').matchAll(/^## (\d\S*)/gm)].map(m => m[1]).find(x => newer(v, x));
  const since = (v: string) => { const b = before(v); return b ? `\n\n[Every change since ${b}](https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/compare/v${b}...v${v})` : ''; };
  const beta = release().includes('-');
  if (what === '--check') { const p = problems(state(), rest); if (p.length) stop(p); console.log(`${release()} is ready to be made.`); }
  else if (what === '--notes') console.log(`## What changed\n\n${part(read('CHANGELOG.md'), release()) ?? stop(['CHANGELOG.md has no notes for this version.'])}\n\n${beta ? '**This is a beta.** Expect rough edges, and please report what breaks.\n\n' : ''}${read('tools/installer/NOTES.md').trim()}${since(release())}`);
  else {
    const push = rest.includes('--push'), git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
    if (push) {
      if (git('branch', '--show-current') !== 'main') stop(['A version is made on main. Type: git switch main']);
      if (git('status', '--porcelain')) stop(['There are changes that are not committed yet. Commit them first, or put them away.']);
      git('fetch', '--quiet', '--tags', 'origin', 'main');
      if (git('rev-parse', 'HEAD') !== git('rev-parse', 'FETCH_HEAD')) stop(['This is not the same as main on GitHub. Pull or push first.']);
    }
    const old = state(), v = next(old.release, what ?? '') ?? what ?? '';
    if (!NUMBER.test(v)) stop(['Say which one: npm run release -- beta, patch, minor or major. Or a number: npm run new-version -- 0.1.0-beta.2']);
    if (!newer(v, old.release)) stop([`${v} is not newer than ${old.release}.`]);
    const put = (f: string, from: string | RegExp, to: string) => { const s = read(f), n = s.replace(from, () => to); if (n === s) stop([`${f} could not be changed.`]); fs.writeFileSync(at(f), n); };
    if (!part(old.changelog, 'Next')) {
      let said = ''; try { said = lines(execFileSync('git', ['log', '--no-merges', '--reverse', '--format=%s', `v${old.release}..HEAD`], { cwd: root, encoding: 'utf8' }).split('\n')); } catch { /* the tag is not here */ }
      if (!said) stop([`There is nothing under "Next" in CHANGELOG.md, and git knows of no change since v${old.release}. (Is the tag here? git fetch --tags)`]);
      put('CHANGELOG.md', /^## Next\n/m, `## Next\n\n${said}\n`);
    }
    put('src/core/app.ts', `APP_VERSION = '${old.app}'`, `APP_VERSION = '${v}'`);
    put('package.json', `"version": "${old.package}"`, `"version": "${v}"`);
    const lock = JSON.parse(read('package-lock.json')); lock.version = lock.packages[''].version = v; fs.writeFileSync(at('package-lock.json'), JSON.stringify(lock, null, 2) + '\n');
    put('CHANGELOG.md', /^## Next\n/m, `## Next\n\n## ${v} (${new Date().toISOString().slice(0, 10)})\n`);
    fs.writeFileSync(at('tools/installer/RELEASE'), v + '\n');
    // F-Droid reads both: which version is the newest, and what it says about it.
    const number = storeNumber(v), page = `https://github.com/jeremy-nightcurrentlabs/atlas-ai-command/releases/tag/v${v}`, words = `mobile/fastlane/metadata/android/en-US/changelogs/${number}.txt`;
    fs.writeFileSync(at('mobile/fdroid/version.txt'), `name=${v}\ncode=${number}\n`);
    fs.writeFileSync(at(words), short(part(read('CHANGELOG.md'), v) ?? '', page));
    if (!push) console.log(`This is ${v} now. Commit, and push to main to build, try and publish it.`);
    else {
      git('add', words); git('commit', '--all', '--quiet', '--message', `chore(release): ${v}`); git('push', '--quiet', 'origin', 'HEAD:main');
      console.log(`${v} is on its way. GitHub builds and tries it, and publishes it only if every check passes.`);
    }
  }
}
