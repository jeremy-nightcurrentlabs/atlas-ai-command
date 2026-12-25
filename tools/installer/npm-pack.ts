// Makes the package for npm in dist/npm (or in the folder named on the command line):
//   node tools/installer/npm-pack.ts && npm pack ./dist/npm
// It has the version of the root package.json. Atlas is plain TypeScript, and Node.js does not run that from a node_modules
// folder. So the types are taken out here, by Node.js itself: they become spaces, every line stays where it was, and
// "x.ts" becomes "x.js". The engines, the desktop window and the test room (both need Electron) are not in the package.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
/** What the core needs when it runs: itself, its screens, and the two small Windows programs it makes there. */
export const FOLDERS = ['src/core', 'src/ui', 'tools/card', 'tools/confine'];

/** A TypeScript file as the JavaScript that Node.js would run. exists: is this file of the repository (with /) in the package? */
export function plain(file: string, text: string, exists: (file: string) => boolean): string {
  const js = stripTypeScriptTypes(text, { mode: 'strip' }).replace(/(['"`])(\.{1,2}\/[^'"`\n]+)\.ts\1/g, (_, q, to) => {
    const at = path.posix.join(path.posix.dirname(file), to + '.ts');
    if (!exists(at)) throw new Error(`${file} asks for ${to}.ts, which is not in the package`);
    return `${q}${to}.js${q}`;
  });
  if (file !== 'src/core/startup.ts') return js;
  const parts = js.split("'main.ts'");              // CORE_SCRIPT, for starting at sign-in
  if (parts.length !== 2) throw new Error(`${file} does not name main.ts once, so tools/installer/npm-pack.ts must be looked at`);
  return parts.join("'main.js'");
}

export function makePackage(to: string): { version: string; files: string[] } {
  const root = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')), files: string[] = [];
  const walk = (dir: string) => { for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) { if (e.name.startsWith('.')) continue; if (e.isDirectory()) walk(`${dir}/${e.name}`); else if (e.isFile()) files.push(`${dir}/${e.name}`); } };
  for (const d of FOLDERS) walk(d);
  const all = new Set(files), made: string[] = [];
  // Only a package made here earlier is thrown away, never another folder that was named by mistake.
  if (fs.existsSync(to) && fs.readdirSync(to).length) {
    let was: any = null; try { was = JSON.parse(fs.readFileSync(path.join(to, 'package.json'), 'utf8')); } catch { /* something else */ }
    if (was?.name !== 'atlas-ai-command' || was.private) throw new Error(`${to} is not empty, and no package made by this program. Name another folder.`);
  }
  fs.rmSync(to, { recursive: true, force: true });
  const put = (name: string, body: string | Buffer, mode = 0o644) => {
    if (made.includes(name)) throw new Error(`${name} would be in the package twice`);
    const at = path.join(to, name); fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, body, { mode }); made.push(name);
  };
  for (const f of files) { const body = fs.readFileSync(path.join(ROOT, f)); if (f.endsWith('.ts')) put(f.replace(/\.ts$/, '.js'), plain(f, body.toString('utf8'), x => all.has(x))); else put(f, body); }
  // LF on every system: "#!/usr/bin/env node" with a Windows line end does not start on Linux.
  put('bin/atlas-ai-command.cjs', fs.readFileSync(path.join(ROOT, 'npm', 'atlas-ai-command.cjs'), 'utf8').replace(/\r\n/g, '\n'), 0o755);
  put('README.md', fs.readFileSync(path.join(ROOT, 'npm', 'README.md')));
  for (const f of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) put(f, fs.readFileSync(path.join(ROOT, f)));
  let sourceCommit: string | undefined;
  try { sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not kept by git */ }
  const template = JSON.parse(fs.readFileSync(path.join(ROOT, 'npm', 'package.json'), 'utf8'));
  // Only encrypted chat needs these, so an install goes on without them where they cannot be had.
  put('package.json', JSON.stringify({ ...template, version: root.version, sourceCommit, optionalDependencies: root.dependencies }, null, 2) + '\n');
  return { version: root.version, files: made };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const to = path.resolve(process.argv[2] ?? path.join(ROOT, 'dist', 'npm')), r = makePackage(to);
  console.log(`atlas-ai-command ${r.version}: ${r.files.length} files in ${to}`);
}
