// Tries the real Claude Code on this PC as a brain of Atlas, with two made-up files in a folder of its own.
// It uses the owner's own sign-in, and so a little of their plan.   node tools/dev/try-claude-code.ts [model]
import fs from 'node:fs';
import path from 'node:path';
import { finished, makeRig, tmpDir } from '../../test/helpers.ts';
import { claudeStatus, findClaude } from '../../src/core/brains/claude-code.ts';

const exe = findClaude(), status = await claudeStatus(true);
console.log('Program found:', exe ? path.basename(exe) : 'no', '| Status:', JSON.stringify(status));
if (status.state !== 'ready') process.exit(1);
const rig = await makeRig(), { core } = rig, dir = tmpDir('try-claude');
fs.writeFileSync(path.join(dir, 'basket.txt'), 'three apples and four pears\n');
const ws = core.workspaces.add(dir, true).id;
core.store.setSetting('safety.reach', 'internet');
core.tools.setPolicy('write_file', 'allow');
const brainId = core.brains.add({ name: 'My Claude Code', kind: 'claude-code', config: { model: process.argv[2] ?? 'haiku', ctx: 200_000, agreedAt: Date.now() } }).row.id;
const ask = async (messages: any[]) => {
  const began = Date.now(), j = await finished(core, core.jobs.submitText({ brainId, messages, tools: ['Files'], workspaceId: ws }).id, 180_000);
  console.log(`\n${j.result} in ${((Date.now() - began) / 1000).toFixed(1)} s, ${j.toolSteps} step(s) with tools, ${j.tokensIn} tokens in, ${j.tokensOut} out. ${j.detail}\n> ${j.partial}`);
  return j.partial as string;
};
const first = { role: 'user', content: 'Read basket.txt, then write a file total.txt that holds only the total number of pieces of fruit as digits. Answer in one short sentence.' };
const said = await ask([first]);
let total = 'missing'; try { total = fs.readFileSync(path.join(dir, 'total.txt'), 'utf8').trim(); } catch { /* not written */ }
console.log('total.txt:', total, total === '7' ? 'RIGHT' : 'WRONG');
await ask([first, { role: 'assistant', content: said }, { role: 'user', content: 'Which fruit was there more of? One word, without looking again.' }]);
await rig.close();
