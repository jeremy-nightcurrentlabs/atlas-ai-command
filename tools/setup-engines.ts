// Puts the model engines inside the application (the `engines` folder beside `src`), so Atlas
// needs no download when it runs. Run by `npm install`, and by `npm run engines`.
//   node tools/setup-engines.ts [cuda|vulkan|cpu|metal ...]   which kinds; default: the best one for this machine
//   node tools/setup-engines.ts --lock                         maintainers: also record every file's fingerprint
//   node tools/setup-engines.ts --lock-for darwin-x64 ...      the same for other kinds of computers, from here. Installs nothing.
// Every download must match the fingerprint written in src/core/engines/manifest.ts or it is refused.
import fs from 'node:fs';
import path from 'node:path';
import { makePaths, defaultDataDir } from '../src/core/paths.ts';
import { BACKENDS, BUILDS, findBuild, backendOrder, type Backend, type EngineBuild } from '../src/core/engines/manifest.ts';
import { installBuild, bundledEnginesDir, engineFolder, lockEngineFiles } from '../src/core/engines/fetch.ts';
import { SystemGpu } from '../src/core/gpu.ts';

const MADE_FOR: Record<Backend, string> = { cuda: 'for NVIDIA cards', vulkan: 'that works with AMD, Intel and most other cards', metal: 'for Apple chips', cpu: 'for the processor only' };
/** What the download weighs, asked from the place it comes from. Files that are here already are not counted twice. Empty when it does not say. */
const counted = new Set<string>();
async function sizeWords(b: EngineBuild): Promise<string> {
  let n = 0;
  for (const f of b.files) if (!counted.has(f.url)) {
    const r = await fetch(f.url, { method: 'HEAD', redirect: 'follow', headers: { 'User-Agent': 'atlas-ai-command' }, signal: AbortSignal.timeout(8000) }).catch(() => null);
    const size = Number(r?.ok ? r.headers.get('content-length') : NaN);
    if (!(size > 0)) return ' This can be a large download the first time.';
    counted.add(f.url); n += size;
  }
  return n > 0 ? ` The download is about ${n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`}, once.` : '';
}

if (process.env.ATLAS_SKIP_ENGINES === '1' || (process.env.CI && process.env.ATLAS_ALL_ENGINES !== '1')) { console.log('Atlas: engine setup skipped.'); process.exit(0); }
const args = process.argv.slice(2);
const lock = args.includes('--lock');
if (args[0] === '--lock-for') {
  const paths = { ...makePaths(defaultDataDir()) }, dest = fs.mkdtempSync(path.join(paths.engineCache, 'lock-'));
  try {
    for (const b of BUILDS.filter(x => args.slice(1).includes(x.platform))) {
      const into = path.join(dest, b.platform);
      await installBuild(paths, b, m => console.log(`  ${m}`), into);
      console.log(`${b.platform} ${engineFolder(b)}: ${await lockEngineFiles(path.join(into, engineFolder(b)), b.platform)} files`);
    }
  } finally { fs.rmSync(dest, { recursive: true, force: true }); }
  process.exit(0);
}
// ATLAS_ALL_ENGINES=1: every kind for this system, for making an installer.
const wanted = (process.env.ATLAS_ALL_ENGINES === '1' ? BACKENDS.filter(b => findBuild('llama', b) || findBuild('sd', b)) : args.filter(a => !a.startsWith('--'))) as Backend[];
const dest = bundledEnginesDir();
try {
  fs.mkdirSync(dest, { recursive: true });
  // Downloads are kept in the engines folder's own cache while working, then removed.
  const paths = { ...makePaths(defaultDataDir()) };
  const gpu = await new SystemGpu().measure().catch(() => null), kind = gpu?.kind ?? 'system';
  console.log(!gpu || kind === 'system' ? 'Atlas: no graphics card was recognized. Atlas gets the engines that work with most cards, and with the processor alone.' : `Atlas: found ${gpu.name}.`);
  for (const engine of ['llama', 'sd', 'speech'] as const) {
    const label = engine === 'llama' ? 'text engine' : engine === 'sd' ? 'picture engine' : 'speech engine';
    const list: Backend[] = engine === 'speech' ? ['cpu'] : wanted.length ? wanted : [backendOrder(kind, engine)[0]];
    for (const backend of list) {
      const b = findBuild(engine, backend);
      if (!b) { console.log(`Atlas: no ${label} ${MADE_FOR[backend] ?? backend} is published for this kind of computer.`); continue; }
      const dir = path.join(dest, engineFolder(b));
      const had = fs.existsSync(path.join(dir, '.installed'));
      if (!had) console.log(`Atlas: getting the ${label} ${MADE_FOR[backend]}.${await sizeWords(b)}`);
      await installBuild(paths, b, m => console.log(`  ${m}`), dest);
      console.log(`Atlas: ${label} ${MADE_FOR[backend]} is in place.`);
      if (lock) console.log(`  fingerprints recorded for ${await lockEngineFiles(dir)} files`);
    }
  }
} catch (e) {
  // Never fail the install: Atlas can still fetch an engine the first time it is needed.
  console.log(`Atlas: the engines could not be set up now (${(e as Error).message}). Atlas will fetch them when first needed, or run "npm run engines" later.`);
}
