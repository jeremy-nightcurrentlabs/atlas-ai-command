// Puts another version of CodeForge into Atlas.
//   node tools/codeforge.ts             says which version is there, and whether it is whole
//   node tools/codeforge.ts FOLDER      looks at a new version (the unpacked zip) and puts it in the place of the old one
// It goes in unchanged. What is looked at first: both of its folders and licenses are there, it is readable code only, and it loads
// nothing but its own files and parts of Node that cannot touch files, other programs or the internet. The one place in Atlas that
// loads it is src/core/parts/codeforge.ts. Afterwards run: node --test test/codeforge.test.ts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = fileURLToPath(new URL('../src/core/codeforge', import.meta.url)), NOTICES = fileURLToPath(new URL('../THIRD-PARTY-NOTICES.md', import.meta.url));
const MAY = new Set(['node:util', 'node:crypto', 'node:assert', 'node:buffer', 'node:url', 'node:path']), KINDS = /(?:\.mjs|\.d\.mts|\.md|\.json|^LICENSE)$/;
const NEEDS = ['embedded/LICENSE', 'embedded/v2/index.mjs', 'workflow/LICENSE', 'workflow/index.mjs'];

/** What is in a folder with CodeForge, and what speaks against it. Reads only, and runs nothing of it. */
export function look(root: string): { version: string | null; problems: string[] } {
  const problems = NEEDS.filter(f => !fs.existsSync(path.join(root, f))).map(f => `${f} is missing.`);
  for (const e of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (e.isDirectory()) continue;
    const full = path.join(e.parentPath, e.name), rel = path.relative(root, full);
    if (!e.isFile() || !KINDS.test(e.name)) { problems.push(`${rel} does not belong in it.`); continue; }
    if (!e.name.endsWith('.mjs')) continue;
    const text = fs.readFileSync(full, 'utf8');
    for (const m of text.matchAll(/^\s*(?:import\s*|(?:import|export)\b[\w\s{},*$]*\bfrom\s*)["']([^"'\n]+)["']/gm)) {
      const to = m[1], own = to.startsWith('.') && !path.relative(root, path.resolve(path.dirname(full), to)).startsWith('..');
      if (!own && !MAY.has(to)) problems.push(`${rel} loads "${to}".`);
    }
    if (/\bimport\s*\(|\brequire\s*\(|\bprocess\.(?!hrtime)|\bfetch\s*\(|\beval\s*\(|\bnew Function\b/.test(text)) problems.push(`${rel} loads or runs something in a way that has to be read first.`);
  }
  let version: string | null = null;
  try { version = /\bVERSION\s*=\s*['"]([\w.-]+)['"]/.exec(fs.readFileSync(path.join(root, 'workflow/index.mjs'), 'utf8'))?.[1] ?? null; } catch { /* said above */ }
  if (!version) problems.push('It does not say which version it is.');
  return { version, problems };
}

async function main(from?: string) {
  if (!from) { const { version, problems } = look(HERE); console.log(`CodeForge ${version}${problems.length ? `\n${problems.join('\n')}` : ', whole'}`); return; }
  const src = fs.existsSync(path.join(from, 'codeforge')) ? path.join(from, 'codeforge') : from, { version, problems } = look(src), old = look(HERE).version;
  if (problems.length) { console.error(`Nothing was changed.\n${problems.join('\n')}`); process.exitCode = 1; return; }
  const it = await import(pathToFileURL(path.resolve(src, 'workflow/index.mjs')).href), lost = ['repairInAtlas', 'repairFromRequest'].filter(n => typeof it[n] !== 'function');
  if (lost.length || it.API_VERSION !== 1) { console.error(`Nothing was changed. This version works in another way (${lost.length ? `it has no ${lost.join(', ')}` : `API ${it.API_VERSION} instead of 1`}), so src/core/parts/codeforge.ts has to be changed with it.`); process.exitCode = 1; return; }
  fs.rmSync(HERE, { recursive: true, force: true }); fs.cpSync(src, HERE, { recursive: true });
  fs.writeFileSync(NOTICES, fs.readFileSync(NOTICES, 'utf8').replace(/\| CodeForge [\w.-]+ /, `| CodeForge ${version} `));
  console.log(`CodeForge ${old} was replaced by ${version}. Now run: node --test test/codeforge.test.ts`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2]);
