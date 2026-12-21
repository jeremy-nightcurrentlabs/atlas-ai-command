import { startCore } from '../../src/core/core.ts';
import { defaultDataDir } from '../../src/core/paths.ts';
import { setupBrains } from './setup-brains.ts';
const core = await startCore({ dataDir: defaultDataDir(), port: 0 });
const ids = await setupBrains(core);
console.log(ids);
const what = process.argv[2] ?? 'text';
const wait = (id: string) => new Promise<any>(res => core.jobs.on('finished', j => { if (j.id === id) res(j); }));
try {
  if (what === 'text') {
    const job = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: 'In two sentences, why is the sky blue?' }], maxTokens: 300 });
    const j = await wait(job.id);
    console.log('RESULT', j.result, j.detail, { in: j.tokensIn, out: j.tokensOut, waitMs: j.waitMs, runMs: j.runMs });
    console.log('TEXT', JSON.stringify(j.partial));
  } else {
    const job = core.jobs.submitImage({ brainId: ids.pic!, prompt: 'a red fox sitting in fresh snow, morning light, photograph', seed: 42 });
    core.jobs.on('job', j => { if (j.id === job.id && j.progress) process.stdout.write(`\r${j.progress.stage} ${j.progress.done}/${j.progress.total}   `); });
    const j = await wait(job.id);
    console.log('\nRESULT', j.result, j.detail, { waitMs: j.waitMs, runMs: j.runMs, file: j.pictureFile });
  }
  console.log(core.governor.snapshot().events.map(e => e.what).join('\n'));
} finally { await core.stop(); }
