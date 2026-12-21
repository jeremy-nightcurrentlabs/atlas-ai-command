// Puts the model engines inside the application (the `engines` folder beside `src`), so Atlas
// needs no download when it runs. Run by `npm install`, and by `npm run engines`.
//   node tools/setup-engines.ts [cuda|vulkan|cpu|metal ...]   which kinds; default: the best one for this machine
//   node tools/setup-engines.ts --lock                         maintainers: also record every file's fingerprint
// Every download must match the fingerprint written in src/core/engines/manifest.ts or it is refused.
import fs from 'node:fs';
import path from 'node:path';
import { makePaths, defaultDataDir } from '../src/core/paths.ts';
import { findBuild, backendOrder, type Backend } from '../src/core/engines/manifest.ts';
import { installBuild, bundledEnginesDir, engineFolder, lockEngineFiles } from '../src/core/engines/fetch.ts';
import { SystemGpu } from '../src/core/gpu.ts';

if (process.env.ATLAS_SKIP_ENGINES === '1' || process.env.CI) { console.log('Atlas: engine setup skipped.'); process.exit(0); }
const args = process.argv.slice(2);
const lock = args.includes('--lock');
const wanted = args.filter(a => !a.startsWith('--')) as Backend[];
const dest = bundledEnginesDir();
try {
  fs.mkdirSync(dest, { recursive: true });
  // Downloads are kept in the engines folder's own cache while working, then removed.
  const paths = { ...makePaths(defaultDataDir()) };
  const gpu = await new SystemGpu().measure().catch(() => ({ kind: 'system' as const }));
  for (const engine of ['llama', 'sd'] as const) {
    const label = engine === 'llama' ? 'text engine' : 'picture engine';
    const list = wanted.length ? wanted : [backendOrder(gpu.kind, engine)[0]];
    for (const backend of list) {
      const b = findBuild(engine, backend);
      if (!b) { console.log(`Atlas: no ${label} (${backend}) is published for this kind of computer.`); continue; }
      const dir = path.join(dest, engineFolder(b));
      const had = fs.existsSync(path.join(dir, '.installed'));
      if (!had) console.log(`Atlas: getting the ${label} (${backend}). This is a large download the first time.`);
      await installBuild(paths, b, m => console.log(`  ${m}`), dest);
      console.log(`Atlas: ${label} (${backend}) is in place.`);
      if (lock) console.log(`  fingerprints recorded for ${await lockEngineFiles(dir)} files`);
    }
  }
} catch (e) {
  // Never fail the install: Atlas can still fetch an engine the first time it is needed.
  console.log(`Atlas: the engines could not be set up now (${(e as Error).message}). Atlas will fetch them when first needed, or run "npm run engines" later.`);
}
